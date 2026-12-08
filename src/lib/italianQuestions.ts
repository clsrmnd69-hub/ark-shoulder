// Italian question detection for the meeting window, read from the same word
// lists as the Rust detector: src-tauri/resources/question-packs/it.toml. One
// file decides for both, so the card and the automatic answer agree with what
// the engine finds. The rules are those of question_detector.rs: a pattern
// anywhere in the sentence, or a starter as its first words unless the sentence
// has a "not a question" phrase. Here a starter may also come after lead-ins
// ("Senta, può...").

import italianPack from "../../src-tauri/resources/question-packs/it.toml?raw";

/** The strings of the list `name` in a pack file (`name = [ "a", "b", ... ]`; comment lines are skipped). */
export function packList(toml: string, name: string): string[] {
  const body = toml.split(/\r?\n/).filter((line) => !line.trimStart().startsWith("#")).join("\n");
  const list = body.match(new RegExp(`^${name}\\s*=\\s*\\[([\\s\\S]*?)^\\]`, "m"));
  return list ? Array.from(list[1].matchAll(/"((?:[^"\\]|\\.)*)"/g), (entry) => entry[1]) : [];
}

const STARTERS = packList(italianPack, "starters").map((starter) => starter.split(" "));
const PATTERNS = packList(italianPack, "patterns");
const NOT_QUESTIONS = packList(italianPack, "not_questions");
export const ITALIAN_TAGS = packList(italianPack, "tags");
export const ITALIAN_LEAD_INS = packList(italianPack, "lead_ins");
const LEAD_INS = new Set(ITALIAN_LEAD_INS);

/** Lowercase, with the typographic apostrophe made straight, as the lists are written. */
export function normalized(sentence: string): string {
  return sentence.toLowerCase().replace(/’/g, "'");
}

/** The words of a lowercase sentence without the punctuation around them; apostrophes inside a word stay ("cos'è"). */
export function wordsOf(lower: string): string[] {
  return lower
    .split(/[\s,.?？!…;:¿¡"«»()—–]+/u)
    .map((word) => word.replace(/^['-]+|['-]+$/g, ""))
    .filter(Boolean);
}

const isWordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

/** Whether `phrase` stands in `text` as whole words ("ma perché" is not in "prima perché"). */
function containsPhrase(text: string, phrase: string): boolean {
  for (let at = text.indexOf(phrase); at >= 0; at = text.indexOf(phrase, at + 1)) {
    if (!isWordChar(text[at - 1]) && !isWordChar(text[at + phrase.length])) return true;
  }
  return false;
}

/** Whether a sentence reads as an Italian question without its question mark. */
export function isItalianQuestion(sentence: string): boolean {
  const lower = normalized(sentence);
  if (PATTERNS.some((pattern) => containsPhrase(lower, pattern))) return true;
  if (NOT_QUESTIONS.some((phrase) => containsPhrase(lower, phrase))) return false;
  const words = wordsOf(lower);
  const opens = (from: number) => STARTERS.some((starter) => starter.every((part, i) => words[from + i] === part));
  // As the first words, or after lead-ins ("Allora, cosa...", "Senta, può...").
  for (let from = 0; from < words.length; from++) {
    if (opens(from)) return true;
    if (!LEAD_INS.has(words[from])) break;
  }
  return false;
}
