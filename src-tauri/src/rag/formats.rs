//! Readers for the document kinds beyond PDF, text, Markdown and Word:
//! Excel (`.xlsx`), PowerPoint (`.pptx`), OpenDocument (`.odt` `.ods` `.odp`),
//! CSV/TSV, web pages (`.html` `.htm`) and Rich Text (`.rtf`).
//!
//! Every reader works on bytes, so the library (a copied file) and the folder
//! indexer (bytes read once, confined) share it. The zipped formats get the
//! same bounds as the Word reader: entry count, declared size and compression
//! ratio of each part, and a hard cap on what is actually read.

use std::io::Read;

use crate::user_error::UserError;

/// The extensions read here (lower case, without the dot).
pub const EXTRA_EXTENSIONS: &[&str] = &["xlsx", "pptx", "odt", "ods", "odp", "csv", "tsv", "html", "htm", "rtf"];

/// Most entries a zipped document may hold.
const MAX_ENTRIES: usize = 4000;
/// Longest XML part we unpack (bytes).
const MAX_PART: u64 = 16 * 1024 * 1024;
/// Total unpacked XML across all the parts of one document (bytes).
const MAX_TOTAL: u64 = 48 * 1024 * 1024;
/// Largest believable compression ratio of a part.
const MAX_RATIO: u64 = 400;
/// Most slides or sheets read from one file.
const MAX_PARTS: usize = 500;

/// Whether `ext` (lower case, no dot) is one of the kinds read here.
pub fn is_extra(ext: &str) -> bool {
    EXTRA_EXTENSIONS.contains(&ext)
}

/// The name the user knows the kind by, for messages ("Excel").
pub fn kind_name(ext: &str) -> &'static str {
    match ext {
        "xlsx" => "Excel",
        "pptx" => "PowerPoint",
        "odt" | "ods" | "odp" => "OpenDocument",
        "csv" | "tsv" => "CSV",
        "html" | "htm" => "HTML",
        "rtf" => "RTF",
        _ => "",
    }
}

/// Read the text of a file of one of the kinds above.
pub fn extract_path(file_path: &str, ext: &str) -> Result<String, UserError> {
    let bytes = std::fs::read(file_path).map_err(|e| UserError::because("library.readFailed", e))?;
    extract_bytes(ext, &bytes)
}

/// Read the text of the bytes of a file of one of the kinds above.
pub fn extract_bytes(ext: &str, bytes: &[u8]) -> Result<String, UserError> {
    let text = match ext {
        "xlsx" => xlsx_text(bytes)?,
        "pptx" => pptx_text(bytes)?,
        "odt" | "ods" | "odp" => odf_text(bytes, ext)?,
        "csv" | "tsv" => decode_text(bytes),
        "html" | "htm" => html_text(&decode_text(bytes)),
        "rtf" => rtf_text(bytes),
        other => return Err(UserError::new("library.unsupportedType").with("extension", other)),
    };
    Ok(tidy(&text))
}

/// UTF-8 (BOM stripped), else Windows-1252, like the text loader.
pub fn decode_text(bytes: &[u8]) -> String {
    let payload = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    match std::str::from_utf8(payload) {
        Ok(s) => s.to_string(),
        Err(_) => encoding_rs::WINDOWS_1252.decode(payload).0.into_owned(),
    }
}

// ---------------------------------------------------------------- zip parts

struct Parts<R: Read + std::io::Seek> {
    archive: zip::ZipArchive<R>,
    names: Vec<String>,
    kind: &'static str,
    read_total: u64,
}

impl<'a> Parts<std::io::Cursor<&'a [u8]>> {
    fn open(bytes: &'a [u8], kind: &'static str) -> Result<Self, UserError> {
        let archive = zip::ZipArchive::new(std::io::Cursor::new(bytes))
            .map_err(|e| UserError::because("library.fileUnreadable", e).with("kind", kind))?;
        if archive.len() > MAX_ENTRIES {
            return Err(UserError::new("library.fileTooBig").with("kind", kind));
        }
        // zip 9 yields each name as a Result: a name that does not decode is left out
        let names = archive.file_names().filter_map(|n| n.ok().map(|n| n.into_owned())).collect();
        Ok(Self { archive, names, kind, read_total: 0 })
    }
}

impl<R: Read + std::io::Seek> Parts<R> {
    fn names(&self) -> Vec<String> {
        self.names.clone()
    }

    /// The text of one part, or `None` when the archive has no such part.
    fn read(&mut self, name: &str) -> Result<Option<String>, UserError> {
        let kind = self.kind;
        if !self.names.iter().any(|n| n == name) {
            return Ok(None);
        }
        let part = self
            .archive
            .by_name(name)
            .map_err(|e| UserError::because("library.fileUnreadable", e).with("kind", kind))?;
        let (size, packed) = (part.size(), part.compressed_size().max(1));
        if size > MAX_PART || (size > 1024 * 1024 && size / packed > MAX_RATIO) {
            return Err(UserError::new("library.fileTooBig").with("kind", kind));
        }
        let mut raw = Vec::new();
        part.take(MAX_PART + 1)
            .read_to_end(&mut raw)
            .map_err(|e| UserError::because("library.fileUnreadable", e).with("kind", kind))?;
        self.read_total += raw.len() as u64;
        if raw.len() as u64 > MAX_PART || self.read_total > MAX_TOTAL {
            return Err(UserError::new("library.fileTooBig").with("kind", kind));
        }
        Ok(Some(String::from_utf8_lossy(&raw).into_owned()))
    }

    fn require(&mut self, name: &str) -> Result<String, UserError> {
        let kind = self.kind;
        self.read(name)?
            .ok_or_else(|| UserError::new("library.fileUnreadable").with("kind", kind).with("reason", name))
    }
}

/// Numbered parts like `ppt/slides/slide12.xml`, in number order.
fn numbered(names: &[String], prefix: &str, suffix: &str) -> Vec<String> {
    let mut found: Vec<(u32, String)> = names
        .iter()
        .filter_map(|n| {
            let middle = n.strip_prefix(prefix)?.strip_suffix(suffix)?;
            middle.parse::<u32>().ok().map(|k| (k, n.clone()))
        })
        .collect();
    found.sort();
    found.into_iter().take(MAX_PARTS).map(|(_, n)| n).collect()
}

// ---------------------------------------------------------------- XML text

/// `&amp;` and friends, numeric references included.
pub fn unescape(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(pos) = rest.find('&') {
        out.push_str(&rest[..pos]);
        let tail = &rest[pos..];
        let end = tail.find(';').filter(|&e| e <= 10);
        let decoded = end.and_then(|e| {
            let name = &tail[1..e];
            let ch = match name {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some(' '),
                // the named ones Italian and office pages use most
                "euro" => Some('\u{20AC}'),
                "pound" => Some('\u{A3}'),
                "copy" => Some('\u{A9}'),
                "reg" => Some('\u{AE}'),
                "trade" => Some('\u{2122}'),
                "deg" => Some('\u{B0}'),
                "laquo" => Some('\u{AB}'),
                "raquo" => Some('\u{BB}'),
                "lsquo" => Some('\u{2018}'),
                "rsquo" => Some('\u{2019}'),
                "ldquo" => Some('\u{201C}'),
                "rdquo" => Some('\u{201D}'),
                "ndash" => Some('\u{2013}'),
                "mdash" => Some('\u{2014}'),
                "hellip" => Some('\u{2026}'),
                "middot" => Some('\u{B7}'),
                "agrave" => Some('\u{E0}'),
                "aacute" => Some('\u{E1}'),
                "egrave" => Some('\u{E8}'),
                "eacute" => Some('\u{E9}'),
                "igrave" => Some('\u{EC}'),
                "iacute" => Some('\u{ED}'),
                "ograve" => Some('\u{F2}'),
                "oacute" => Some('\u{F3}'),
                "ugrave" => Some('\u{F9}'),
                "uacute" => Some('\u{FA}'),
                "Agrave" => Some('\u{C0}'),
                "Egrave" => Some('\u{C8}'),
                "Eacute" => Some('\u{C9}'),
                "Igrave" => Some('\u{CC}'),
                "Ograve" => Some('\u{D2}'),
                "Ugrave" => Some('\u{D9}'),
                "ccedil" => Some('\u{E7}'),
                "ntilde" => Some('\u{F1}'),
                "uuml" => Some('\u{FC}'),
                "ouml" => Some('\u{F6}'),
                "auml" => Some('\u{E4}'),
                "szlig" => Some('\u{DF}'),
                _ if name.starts_with("#x") || name.starts_with("#X") => {
                    u32::from_str_radix(&name[2..], 16).ok().and_then(char::from_u32)
                }
                _ if name.starts_with('#') => name[1..].parse::<u32>().ok().and_then(char::from_u32),
                _ => None,
            };
            ch.map(|c| (c, e))
        });
        match decoded {
            Some((c, e)) => {
                out.push(c);
                rest = &tail[e + 1..];
            }
            None => {
                out.push('&');
                rest = &tail[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// The element name of a tag fragment (what follows `<`): `a:t` for `a:t x="1">..`.
fn tag_name(fragment: &str) -> &str {
    let end = fragment.find(|c: char| c.is_whitespace() || c == '>' || c == '/').unwrap_or(fragment.len());
    &fragment[..end]
}

/// Text of the elements named in `text_tags`, a line break at the end of the
/// elements in `line_tags` and a tab at the end of those in `cell_tags`.
/// `text_tags` empty means every text node counts.
fn xml_text(xml: &str, text_tags: &[&str], line_tags: &[&str], cell_tags: &[&str]) -> String {
    let mut out = String::new();
    let mut depth_in_text = 0usize;
    for fragment in xml.split('<') {
        if fragment.is_empty() {
            continue;
        }
        let (tag_part, text_part) = match fragment.find('>') {
            Some(p) => (&fragment[..p], &fragment[p + 1..]),
            None => (fragment, ""),
        };
        if let Some(closing) = tag_part.strip_prefix('/') {
            let name = tag_name(closing);
            if text_tags.contains(&name) {
                depth_in_text = depth_in_text.saturating_sub(1);
            }
            if line_tags.contains(&name) {
                out.push('\n');
            } else if cell_tags.contains(&name) {
                out.push('\t');
            }
        } else if !tag_part.starts_with('?') && !tag_part.starts_with('!') {
            let name = tag_name(tag_part);
            let self_closing = tag_part.ends_with('/');
            if text_tags.contains(&name) && !self_closing {
                depth_in_text += 1;
            }
            // ODF spacing and breaks inside a paragraph
            match name {
                "text:s" => out.push(' '),
                "text:tab" | "w:tab" | "a:tab" => out.push('\t'),
                "text:line-break" | "a:br" | "w:br" => out.push('\n'),
                _ => {}
            }
            if self_closing && line_tags.contains(&name) {
                out.push('\n');
            }
        }
        if !text_part.is_empty() && (text_tags.is_empty() || depth_in_text > 0) {
            out.push_str(&unescape(text_part));
        }
    }
    out
}

// ---------------------------------------------------------------- Excel

fn xlsx_text(bytes: &[u8]) -> Result<String, UserError> {
    let mut parts = Parts::open(bytes, "Excel")?;
    let names = parts.names();
    // shared strings: one entry per <si>, its text the <t> runs inside
    let shared: Vec<String> = match parts.read("xl/sharedStrings.xml")? {
        Some(xml) => xml
            .split("<si")
            .skip(1)
            .map(|si| {
                let si = si.split("</si>").next().unwrap_or(si);
                xml_text(&format!("<si{si}"), &["t"], &[], &[]).trim().to_string()
            })
            .collect(),
        None => Vec::new(),
    };
    let sheet_names = sheet_names(parts.read("xl/workbook.xml")?.as_deref().unwrap_or(""));
    let sheets = numbered(&names, "xl/worksheets/sheet", ".xml");
    if sheets.is_empty() {
        return Err(UserError::new("library.fileUnreadable").with("kind", "Excel").with("reason", "no sheets"));
    }
    let mut out = String::new();
    for (i, sheet) in sheets.iter().enumerate() {
        let xml = parts.require(sheet)?;
        let title = sheet_names.get(i).cloned().unwrap_or_else(|| format!("Foglio {}", i + 1));
        out.push_str(&format!("## {title}\n"));
        for row in xml.split("<row").skip(1) {
            let row = row.split("</row>").next().unwrap_or(row);
            let cells: Vec<String> = row.split("<c").skip(1).filter_map(|c| cell_value(c, &shared)).collect();
            if cells.iter().any(|c| !c.is_empty()) {
                out.push_str(&cells.join("\t"));
                out.push('\n');
            }
        }
        out.push('\n');
    }
    Ok(out)
}

fn sheet_names(workbook: &str) -> Vec<String> {
    workbook
        .split("<sheet ")
        .skip(1)
        .filter_map(|s| attr(s, "name"))
        .map(|n| unescape(&n))
        .collect()
}

fn attr(fragment: &str, name: &str) -> Option<String> {
    let head = fragment.split('>').next().unwrap_or(fragment);
    let key = format!(" {name}=\"");
    let start = format!(" {head}").find(&key)? + key.len() - 1;
    let rest = &head[start..];
    Some(rest[..rest.find('"')?].to_string())
}

/// The shown value of one `<c ...>...</c>` fragment (text after `<c`).
fn cell_value(c: &str, shared: &[String]) -> Option<String> {
    // `<c` also starts `<col`, `<cols`: a cell fragment begins with a space or `>`
    if !(c.starts_with(' ') || c.starts_with('>') || c.starts_with('/')) {
        return None;
    }
    let body = c.split("</c>").next().unwrap_or(c);
    let kind = attr(c, "t").unwrap_or_default();
    let value = body
        .split("<v>")
        .nth(1)
        .and_then(|v| v.split("</v>").next())
        .map(unescape)
        .unwrap_or_default();
    Some(match kind.as_str() {
        "s" => value.trim().parse::<usize>().ok().and_then(|i| shared.get(i).cloned()).unwrap_or_default(),
        "inlineStr" => xml_text(body, &["t"], &[], &[]).trim().to_string(),
        "b" => if value == "1" { "VERO".into() } else { "FALSO".into() },
        _ => value,
    })
}

// ---------------------------------------------------------------- PowerPoint

fn pptx_text(bytes: &[u8]) -> Result<String, UserError> {
    let mut parts = Parts::open(bytes, "PowerPoint")?;
    let names = parts.names();
    let slides = numbered(&names, "ppt/slides/slide", ".xml");
    if slides.is_empty() {
        return Err(UserError::new("library.fileUnreadable").with("kind", "PowerPoint").with("reason", "no slides"));
    }
    let mut out = String::new();
    for (i, slide) in slides.iter().enumerate() {
        let xml = parts.require(slide)?;
        out.push_str(&format!("## Diapositiva {}\n", i + 1));
        out.push_str(&xml_text(&xml, &["a:t"], &["a:p"], &[]));
        // speaker notes, when the deck has them
        let notes_name = format!("ppt/notesSlides/notesSlide{}.xml", slide_number(slide));
        if let Some(notes) = parts.read(&notes_name)? {
            let notes = xml_text(&notes, &["a:t"], &["a:p"], &[]);
            let notes = notes.trim();
            // the notes page repeats the slide number as text; skip a bare number
            if !notes.is_empty() && notes.parse::<u32>().is_err() {
                out.push_str("Note: ");
                out.push_str(notes);
                out.push('\n');
            }
        }
        out.push('\n');
    }
    Ok(out)
}

fn slide_number(name: &str) -> String {
    name.trim_start_matches("ppt/slides/slide").trim_end_matches(".xml").to_string()
}

// ---------------------------------------------------------------- OpenDocument

fn odf_text(bytes: &[u8], ext: &str) -> Result<String, UserError> {
    let mut parts = Parts::open(bytes, "OpenDocument")?;
    let xml = parts.require("content.xml")?;
    let body = xml.split("<office:body").nth(1).unwrap_or(&xml);
    let text = match ext {
        "ods" => xml_text(body, &[], &["table:table-row", "text:p", "text:h"], &["table:table-cell"]),
        _ => xml_text(body, &[], &["text:p", "text:h", "table:table-row"], &["table:table-cell"]),
    };
    Ok(text)
}

// ---------------------------------------------------------------- HTML

fn html_text(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    // drop what never shows: scripts, styles, head, comments, templates
    let mut kept = String::with_capacity(html.len());
    let mut i = 0;
    let skip_blocks = [("<script", "</script>"), ("<style", "</style>"), ("<head", "</head>"), ("<!--", "-->"), ("<template", "</template>"), ("<noscript", "</noscript>")];
    while i < html.len() {
        let next = skip_blocks
            .iter()
            .filter_map(|(open, close)| lower[i..].find(open).map(|p| (i + p, *close)))
            .min_by_key(|(p, _)| *p);
        match next {
            Some((start, close)) => {
                kept.push_str(&html[i..start]);
                i = match lower[start..].find(close) {
                    Some(e) => start + e + close.len(),
                    None => html.len(),
                };
            }
            None => {
                kept.push_str(&html[i..]);
                break;
            }
        }
    }
    const BLOCKS: &[&str] = &["p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article", "table", "ul", "ol", "header", "footer", "blockquote", "pre", "title"];
    let mut out = String::with_capacity(kept.len());
    for (n, fragment) in kept.split('<').enumerate() {
        if n == 0 {
            out.push_str(&unescape(&collapse_ws(fragment)));
            continue;
        }
        let (tag, text) = match fragment.find('>') {
            Some(p) => (&fragment[..p], &fragment[p + 1..]),
            None => ("", fragment),
        };
        let name = tag_name(tag.trim_start_matches('/')).to_ascii_lowercase();
        if BLOCKS.contains(&name.as_str()) {
            // an end tag and the next start tag make one line break, not two
            while out.ends_with(' ') {
                out.pop();
            }
            if !out.ends_with('\n') {
                out.push('\n');
            }
        } else if name == "td" || name == "th" {
            out.push('\t');
        }
        let piece = unescape(&collapse_ws(text));
        // the indentation between tags is not text: no line starts with a space
        if out.is_empty() || out.ends_with('\n') {
            out.push_str(piece.trim_start());
        } else {
            out.push_str(&piece);
        }
    }
    out
}

fn collapse_ws(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev_space = false;
    for c in s.chars() {
        if c.is_whitespace() {
            if !prev_space {
                out.push(' ');
            }
            prev_space = true;
        } else {
            out.push(c);
            prev_space = false;
        }
    }
    out
}

// ---------------------------------------------------------------- RTF

fn rtf_text(bytes: &[u8]) -> String {
    let src = String::from_utf8_lossy(bytes);
    let chars: Vec<char> = src.chars().collect();
    let mut out = String::new();
    // per group: is it skipped (destination like fonttbl, \*\...)
    let mut skip_stack: Vec<bool> = vec![false];
    let mut uc_skip = 0usize; // characters to drop after \uN
    let mut i = 0;
    const SKIP_DEST: &[&str] = &["fonttbl", "colortbl", "stylesheet", "info", "pict", "header", "footer", "headerl", "headerr", "footerl", "footerr", "object", "themedata", "datastore", "listtable", "listoverridetable", "rsidtbl", "generator", "xmlnstbl", "latentstyles", "fldinst"];
    while i < chars.len() {
        let skipping = *skip_stack.last().unwrap_or(&false);
        let c = chars[i];
        match c {
            '{' => {
                skip_stack.push(skipping);
                i += 1;
            }
            '}' => {
                if skip_stack.len() > 1 {
                    skip_stack.pop();
                }
                i += 1;
            }
            '\\' => {
                i += 1;
                if i >= chars.len() {
                    break;
                }
                let n = chars[i];
                if n == '\\' || n == '{' || n == '}' {
                    if !skipping { out.push(n); }
                    i += 1;
                } else if n == '*' {
                    if let Some(top) = skip_stack.last_mut() { *top = true; }
                    i += 1;
                } else if n == '\'' {
                    let hex: String = chars.iter().skip(i + 1).take(2).collect();
                    if let Ok(b) = u8::from_str_radix(&hex, 16) {
                        if !skipping && uc_skip == 0 {
                            out.push_str(&encoding_rs::WINDOWS_1252.decode(&[b]).0);
                        }
                        uc_skip = uc_skip.saturating_sub(1);
                    }
                    i += 3;
                } else if n.is_ascii_alphabetic() {
                    let start = i;
                    while i < chars.len() && chars[i].is_ascii_alphabetic() { i += 1; }
                    let word: String = chars[start..i].iter().collect();
                    let num_start = i;
                    if i < chars.len() && chars[i] == '-' { i += 1; }
                    while i < chars.len() && chars[i].is_ascii_digit() { i += 1; }
                    let num: Option<i32> = chars[num_start..i].iter().collect::<String>().parse().ok();
                    if i < chars.len() && chars[i] == ' ' { i += 1; }
                    if SKIP_DEST.contains(&word.as_str()) {
                        if let Some(top) = skip_stack.last_mut() { *top = true; }
                        continue;
                    }
                    if skipping { continue; }
                    match word.as_str() {
                        "par" | "line" | "row" | "sect" | "page" => out.push('\n'),
                        "tab" | "cell" => out.push('\t'),
                        "u" => {
                            if let Some(v) = num {
                                let code = if v < 0 { (v + 65536) as u32 } else { v as u32 };
                                if let Some(ch) = char::from_u32(code) { out.push(ch); }
                                uc_skip = 1;
                            }
                        }
                        "emdash" => out.push('—'),
                        "endash" => out.push('–'),
                        "lquote" | "rquote" => out.push('\''),
                        "ldblquote" | "rdblquote" => out.push('"'),
                        "bullet" => out.push('•'),
                        _ => {}
                    }
                } else {
                    // \~ \- \_ and other control symbols
                    if !skipping && n == '~' { out.push(' '); }
                    i += 1;
                }
            }
            '\r' | '\n' => i += 1,
            _ => {
                if !skipping {
                    if uc_skip > 0 { uc_skip -= 1; } else { out.push(c); }
                }
                i += 1;
            }
        }
    }
    out
}

// ---------------------------------------------------------------- common

/// Trim lines, drop runs of more than one blank line.
fn tidy(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut blank = 0;
    for line in text.lines() {
        let line = line.trim_end();
        if line.trim().is_empty() {
            blank += 1;
            if blank > 1 { continue; }
        } else {
            blank = 0;
        }
        out.push_str(line);
        out.push('\n');
    }
    out.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn zip_with(entries: &[(&str, &str)]) -> Vec<u8> {
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut zip = zip::ZipWriter::new(&mut buf);
            let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
            for (name, body) in entries {
                zip.start_file(*name, options).unwrap();
                zip.write_all(body.as_bytes()).unwrap();
            }
            zip.finish().unwrap();
        }
        buf.into_inner()
    }

    #[test]
    fn excel_reads_shared_inline_and_number_cells_with_sheet_names() {
        let bytes = zip_with(&[
            ("xl/workbook.xml", r#"<workbook><sheets><sheet name="Prezzi &amp; costi" sheetId="1"/><sheet name="Fornitori" sheetId="2"/></sheets></workbook>"#),
            ("xl/sharedStrings.xml", r#"<sst><si><t>Prodotto</t></si><si><r><t>Pre</t></r><r><t>zzo</t></r></si><si><t>Caffè</t></si></sst>"#),
            ("xl/worksheets/sheet1.xml", r#"<worksheet><cols><col min="1"/></cols><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>2.5</v></c></row></sheetData></worksheet>"#),
            ("xl/worksheets/sheet2.xml", r#"<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Rossi srl</t></is></c><c r="B1" t="b"><v>1</v></c></row></sheetData></worksheet>"#),
        ]);
        let text = extract_bytes("xlsx", &bytes).unwrap();
        assert!(text.contains("## Prezzi & costi"), "{text}");
        assert!(text.contains("Prodotto\tPrezzo"), "{text}");
        assert!(text.contains("Caffè\t2.5"), "{text}");
        assert!(text.contains("## Fornitori"), "{text}");
        assert!(text.contains("Rossi srl\tVERO"), "{text}");
    }

    #[test]
    fn powerpoint_reads_slides_in_order_with_notes() {
        let bytes = zip_with(&[
            ("ppt/slides/slide10.xml", r#"<p:sld><a:p><a:r><a:t>Decima</a:t></a:r></a:p></p:sld>"#),
            ("ppt/slides/slide2.xml", r#"<p:sld><a:p><a:r><a:t>Seconda</a:t></a:r></a:p></p:sld>"#),
            ("ppt/slides/slide1.xml", r#"<p:sld><a:p><a:r><a:t>Titolo</a:t></a:r></a:p><a:p><a:r><a:t>Punto &lt;uno&gt;</a:t></a:r></a:p></p:sld>"#),
            ("ppt/notesSlides/notesSlide1.xml", r#"<p:notes><a:p><a:r><a:t>Ricorda il prezzo</a:t></a:r></a:p><a:p><a:r><a:t>1</a:t></a:r></a:p></p:notes>"#),
        ]);
        let text = extract_bytes("pptx", &bytes).unwrap();
        let (a, b, c) = (text.find("Titolo").unwrap(), text.find("Seconda").unwrap(), text.find("Decima").unwrap());
        assert!(a < b && b < c, "{text}");
        assert!(text.contains("Punto <uno>"), "{text}");
        assert!(text.contains("Note: Ricorda il prezzo"), "{text}");
    }

    #[test]
    fn opendocument_text_and_sheet() {
        let odt = zip_with(&[("content.xml", r#"<office:document-content><office:body><office:text><text:h>Capitolo</text:h><text:p>Uno<text:s/>due<text:tab/>tre</text:p></office:text></office:body></office:document-content>"#)]);
        let text = extract_bytes("odt", &odt).unwrap();
        assert!(text.contains("Capitolo\nUno due\ttre"), "{text}");
        let ods = zip_with(&[("content.xml", r#"<office:body><table:table><table:table-row><table:table-cell><text:p>A</text:p></table:table-cell><table:table-cell><text:p>B</text:p></table:table-cell></table:table-row></table:table></office:body>"#)]);
        let text = extract_bytes("ods", &ods).unwrap();
        assert!(text.contains('A') && text.contains('B'), "{text}");
    }

    #[test]
    fn html_drops_scripts_and_keeps_blocks() {
        let html = "<html><head><title>x</title><style>p{}</style></head><body><h1>Offerta</h1><script>alert(1)</script><p>Prezzo &euro; 10 &amp; IVA</p><!-- nascosto --><ul><li>uno</li><li>due</li></ul></body></html>";
        let text = extract_bytes("html", html.as_bytes()).unwrap();
        assert!(text.contains("Offerta"), "{text}");
        assert!(!text.contains("alert") && !text.contains("nascosto") && !text.contains("p{}"), "{text}");
        assert!(text.contains("Prezzo \u{20AC} 10 & IVA") && text.contains("uno\ndue"), "{text}");
        let indented = "<ul>\n  <li>uno</li>\n  <li>due</li>\n</ul>";
        assert_eq!(extract_bytes("html", indented.as_bytes()).unwrap().trim(), "uno\ndue");
    }

    #[test]
    fn rtf_keeps_text_and_accents() {
        let rtf = br"{\rtf1\ansi{\fonttbl{\f0 Arial;}}{\*\generator Word;}\f0 Perch\'e8 il \b prezzo\b0  \u8364?10\par Seconda riga}";
        let text = extract_bytes("rtf", rtf).unwrap();
        assert!(text.contains("Perchè il prezzo €10"), "{text}");
        assert!(text.contains("\nSeconda riga"), "{text}");
        assert!(!text.contains("Arial") && !text.contains("Word;"), "{text}");
    }

    #[test]
    fn csv_in_windows_1252_is_decoded() {
        let text = extract_bytes("csv", b"nome;citt\xe0\nRossi;Napoli").unwrap();
        assert!(text.contains("città"), "{text}");
    }

    #[test]
    fn broken_zip_is_an_error_not_a_crash() {
        for ext in ["xlsx", "pptx", "odt"] {
            let err = extract_bytes(ext, b"PK\x03\x04 garbage").unwrap_err();
            assert_eq!(err.code, "library.fileUnreadable");
        }
        let err = extract_bytes("pptx", &zip_with(&[("other.xml", "<a/>")])).unwrap_err();
        assert_eq!(err.code, "library.fileUnreadable");
    }

    #[test]
    fn a_zip_bomb_part_is_refused() {
        let big = "a".repeat(40 * 1024 * 1024);
        let bytes = zip_with(&[("content.xml", &big)]);
        assert_eq!(extract_bytes("odt", &bytes).unwrap_err().code, "library.fileTooBig");
    }

    #[test]
    fn unescape_handles_numeric_and_unknown() {
        assert_eq!(unescape("a &#233; &#x20AC; &foo; &amp;"), "a é € &foo; &");
    }
}
