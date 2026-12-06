//! Opens a web link in the default browser (ARK Shoulder replacement for
//! tauri-plugin-shell). Only `https` links with a host are accepted: no
//! programs, no files, no other schemes.

use crate::user_error::UserError;

/// Opens `raw` in the default browser if it is an `https` link with a host.
/// `code` is the error code the window translates if it fails.
pub fn open_https(raw: &str, code: &str) -> Result<(), UserError> {
    let url = url::Url::parse(raw).map_err(|e| UserError::because(code, e))?;
    if url.scheme() != "https" || url.host_str().is_none() {
        return Err(UserError::because(code, "only https links can be opened"));
    }
    let root = std::env::var_os("SystemRoot").unwrap_or_else(|| std::ffi::OsString::from(r"C:\Windows"));
    std::process::Command::new(std::path::PathBuf::from(root).join("explorer.exe"))
        .arg(url.as_str())
        .spawn()
        .map(|_| ())
        .map_err(|e| UserError::because(code, e))
}

/// The window's "open this link" (help pages, model pages, links in answers
/// after the user confirmed them).
#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), UserError> {
    open_https(&url, "calendar.openFailed")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_https_links_with_a_host_are_opened() {
        for bad in ["http://example.com", "file:///C:/Windows/system32/calc.exe", "javascript:alert(1)", "https:", "not a url", "ms-settings:privacy"] {
            assert!(open_https(bad, "calendar.openFailed").is_err(), "{bad} must be refused");
        }
    }
}
