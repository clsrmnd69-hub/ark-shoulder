import { ITALIAN_LEAD_INS, normalized, wordsOf } from "./italianQuestions";

// Only forms with a pronoun or "puoi/può + infinitive": bare verbs ("scrivi", "apri", "fai") and "dammi" stay out.
const REQUESTS = ["fammi vedere", "facci vedere", "fammi capire", "fammi un esempio", "spiegami", "spiegaci",
  "spiegamelo", "mostrami", "mostraci", "mostramelo", "scrivimi", "descrivimi", "raccontami", "dimmi", "dicci",
  "puoi spiegarmi", "puoi mostrarmi", "puoi farmi vedere", "puoi dirmi", "puoi scrivermi", "può spiegarmi",
  "può mostrarmi", "può farmi vedere", "può dirmi"];
// The polite tu-forms the question lists do not know ("mi spieghi" is already a question there). They ask only
// when the sentence starts with them: later in a line they state something ("domani mi fai vedere la casa").
const OPENING_REQUESTS = ["mi fai vedere", "ci fai vedere", "mi mostri", "mi dici come", "mi dici cosa",
  "mi dici perché", "mi dici perche"];
const NOT = ["dimmi pure", "dimmi tutto", "dimmi tu", "dimmi se", "dimmi quando", "fammi sapere", "fammi pensare",
  "fammi controllare", "fammi vedere un attimo", "fammi vedere se", "aspetta fammi vedere",
  // The tu-forms that put something off or check something ask nothing to answer now.
  "non mi fai vedere", "mi fai vedere dopo", "mi fai vedere con calma", "mi mostri dopo", "mi fai vedere se",
  "ci fai vedere se"];
const LEAD_INS = new Set(ITALIAN_LEAD_INS);

// Requests to show or look at something: the answer needs what is on the screen.
const VISUAL = ["fammi vedere", "facci vedere", "mostrami", "mostraci", "mostramelo", "puoi mostrarmi",
  "puoi farmi vedere", "può mostrarmi", "può farmi vedere", "guarda qui", "guarda qua", "guardate qui", "guardate qua"];
// The same in the tu-form, only at the start of the sentence.
const OPENING_VISUAL = ["mi fai vedere", "ci fai vedere", "mi mostri"];
// Words that point at something in sight ("spiegami questa funzione").
const DEICTICS = new Set(["questo", "questa", "questi", "queste", "qui", "qua"]);

/** The sentence without its lead-ins, padded to match whole words; null when it is too short or one of the non-requests. */
function requestText(sentence: string): Request | null {
  const words = wordsOf(normalized(sentence));
  let from = 0;
  while (from < words.length && LEAD_INS.has(words[from])) from++;
  const core = words.slice(from);
  if (core.length < 3) return null; // "dimmi", "sì, dimmi", "spiegami meglio" ask nothing to answer
  const text = ` ${core.join(" ")} `;
  if (NOT.some((p) => text.includes(` ${p} `))) return null;
  return { text, core };
}

type Request = { text: string; core: string[] };
const says = (request: Request, phrases: string[]) => phrases.some((p) => request.text.includes(` ${p} `));
const opensWith = (request: Request, phrases: string[]) => phrases.some((p) => request.text.startsWith(` ${p} `));
const asks = (request: Request) => says(request, REQUESTS) || opensWith(request, OPENING_REQUESTS);

/** Whether a sentence is a spoken request ("fammi vedere il file", "spiegami questa funzione"). */
export function isSpokenRequest(sentence: string): boolean {
  const request = requestText(sentence);
  return !!request && asks(request);
}

/**
 * Whether a sentence asks about something in sight ("fammi vedere il log", "guarda qui, cosa manca",
 * "spiegami questa funzione"): a request to show or look, or a spoken request that points at something.
 */
export function isVisualRequest(sentence: string): boolean {
  const request = requestText(sentence);
  if (!request) return false;
  if (says(request, VISUAL) || opensWith(request, OPENING_VISUAL)) return true;
  return asks(request) && request.core.some((w) => DEICTICS.has(w));
}

// Words that point at something in sight. No "lì / là": transcripts often drop the accent and they become "li / la".
const POINTERS = new Set(["questo", "questa", "questi", "queste", "quello", "quella", "quelli", "quelle", "qui",
  "qua", "ecco"]);
const TIMES = ["settimana", "mese", "anno", "volta", "mattina", "sera"];
// Ways of speaking where the same words point at nothing: they come out, as whole words, before looking.
const NOT_POINTING = ["per questo", "detto questo", "con questo", "questo perché", "questo perche",
  "in questo momento", "in questo caso", "in questo senso",
  // "quella volta che…" tells of the past as "questa volta" tells of now.
  ...["questo", "questa", "quella"].flatMap((w) => TIMES.map((t) => `${w} ${t}`)),
  "quello che", "quella che", "quelli che", "quelle che", "quello di cui", "da questa parte", "in questa parte",
  "fin qui", "da qui a", "qui da noi", "di qua e di là", "di qua e di la", "ecco perché", "ecco perche",
  "ecco fatto"].sort((a, b) => b.length - a.length);

/** Whether the sentence has a word that points at something in sight ("questo numero", "qui", "ecco"). */
export function pointsAtSomething(sentence: string): boolean {
  let text = ` ${wordsOf(normalized(sentence)).join(" ")} `;
  // The gap left behind is marked, so that the words around it do not join into another phrase.
  for (const phrase of NOT_POINTING) text = text.split(` ${phrase} `).join(" | ");
  return text.split(" ").some((word) => POINTERS.has(word));
}
