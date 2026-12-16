import { ITALIAN_LEAD_INS, normalized, wordsOf } from "./italianQuestions";

// Forms with a pronoun or "puoi/può + infinitive". Bare verbs ("scrivi", "apri", "fai") are orders: see ORDER_VERBS.
const REQUESTS = ["fammi vedere", "facci vedere", "fammi capire", "fammi un esempio", "spiegami", "spiegaci",
  "spiegamelo", "mostrami", "mostraci", "mostramelo", "scrivimi", "descrivimi", "raccontami", "dimmi", "dicci",
  "puoi spiegarmi", "puoi mostrarmi", "puoi farmi vedere", "puoi dirmi", "puoi scrivermi", "può spiegarmi",
  "può mostrarmi", "può farmi vedere", "può dirmi",
  // "Tell me about…" asks as "spiegami" does.
  "parlami", "parlaci", "parlamene", "parlacene", "parlateci", "puoi parlarmi", "puoi parlarci", "può parlarmi",
  "può parlarci", "potresti parlarmi", "potresti parlarci", "potrebbe parlarmi", "potrebbe parlarci"];
// The polite tu-forms the question lists do not know ("mi spieghi" is already a question there). They ask only
// when the sentence starts with them: later in a line they state something ("domani mi fai vedere la casa").
const OPENING_REQUESTS = ["mi fai vedere", "ci fai vedere", "mi mostri", "mi dici come", "mi dici cosa",
  "mi dici perché", "mi dici perche", "mi parli di", "ci parli di", "mi parli del", "ci parli del",
  "mi parli della", "ci parli della", "mi parli dei", "ci parli dei", "mi parli delle", "ci parli delle",
  "mi parli dello", "ci parli dello", "mi parli degli", "ci parli degli",
  "mi parla di", "ci parla di", "mi parla del", "ci parla del", "mi parla della", "ci parla della",
  "mi parla dei", "ci parla dei", "mi parla delle", "ci parla delle", "mi parla dello", "ci parla dello",
  "mi parla degli", "ci parla degli", "mi faccia vedere", "ci faccia vedere"];
const NOT = ["dimmi pure", "dimmi tutto", "dimmi tu", "dimmi se", "dimmi quando", "fammi sapere", "fammi pensare",
  "fammi controllare", "fammi vedere un attimo", "fammi vedere se", "aspetta fammi vedere",
  // The tu-forms that put something off or check something ask nothing to answer now.
  "non mi fai vedere", "mi fai vedere dopo", "mi fai vedere con calma", "mi mostri dopo", "mi fai vedere se",
  "ci fai vedere se", "scrivimi quando", "scrivimi dopo", "scrivimi pure", "parlami dopo", "parlaci dopo", "parlami pure", "parlami con calma", "parlami quando",
  "parlaci quando", "mi parli dopo", "ci parli dopo", "mi parla dopo", "ci parla dopo"];
// The same before an elided article ("ci parli dell'integrazione"): the apostrophe keeps it one word.
const OPENING_ELIDED = ["mi parli dell'", "ci parli dell'", "mi parla dell'", "ci parla dell'"];
const LEAD_INS = new Set(ITALIAN_LEAD_INS);

// Requests to show or look at something: the answer needs what is on the screen.
const VISUAL = ["fammi vedere", "facci vedere", "mostrami", "mostraci", "mostramelo", "puoi mostrarmi",
  "puoi farmi vedere", "può mostrarmi", "può farmi vedere", "guarda qui", "guarda qua", "guardate qui", "guardate qua"];
// The same in the tu-form, only at the start of the sentence.
const OPENING_VISUAL = ["mi fai vedere", "ci fai vedere", "mi mostri", "mi faccia vedere", "ci faccia vedere"];

// Orders: the other person tells the user to write, send, open, put or do something now ("scrivi in chat il
// link", "mi mandi il riepilogo", "scrivete i prossimi passi"). Imperatives of tu, Lei and voi. They order only
// as the opening words of the sentence, or of a clause after a short call ("Marco, scrivi…"): later in a line
// the same words tell something ("ieri ho scritto", "se mi scrivi ti rispondo").
const ORDER_VERBS = new Set([
  "scrivi", "scriva", "scrivete", "scrivilo", "scrivila", "scrivili", "scrivile", "scrivici", "scrivetelo",
  "scriveteci", "fai", "faccia", "fate", "fallo", "falla", "fammi", "facci", "fatemi", "fateci", "apri", "apra",
  "aprite", "aprimi", "manda", "mandi", "mandate", "mandami", "mandaci", "mandalo", "mandala", "mandameli",
  "mandamelo", "mandatemi", "mandateci", "invia", "invii", "inviate", "inviami", "inviaci", "invialo", "metti",
  "metta", "mettete", "mettilo", "mettila", "mettici", "mettimi", "prepara", "prepari", "preparate", "preparami",
  "preparaci", "copia", "copiami", "incolla", "incollami", "traduci", "traduca", "traducete", "traducimi",
  "aggiungi", "aggiunga", "aggiungete", "segna", "segnati", "segnate", "segnatevi", "annota", "annoti",
  "annotate", "annotati", "elencami", "elencaci", "calcolami", "calcolaci",
]);
// The Lei-forms with the pronoun in front ("mi scriva", "me lo mandi"), as the opening words only.
const ORDER_PRONOUNS = new Set(["mi", "ci", "me", "ce"]);
const CLITICS = new Set(["lo", "la", "li", "le", "ne"]);
const LEI_ORDER_VERBS = new Set(["scriva", "mandi", "metta", "faccia", "apra", "invii", "prepari", "traduca",
  "aggiunga", "annoti", "copi"]);
// Words that may come before the verb and still leave it an order. Not "lei" or "voi": "lei manda il file"
// tells what she does.
const ORDER_OPENERS = ["per favore", "per cortesia", "per piacere", "mi raccomando", "dai", "su", "adesso", "ora",
  "intanto", "subito", "tu", "anzi", "già",
  "allora", "quindi", "e poi", "poi"];
// The verbs that let someone do something ("fammi pensare", "fammi parlare"): with an infinitive after them
// they order nothing, except "avere" ("fammi avere il file").
const LETTING = new Set(["fammi", "facci", "fatemi", "fateci", "faccia"]);
// Words after the verb that make it no order: a manner ("scrivi bene"), a permission ("fai pure"), a setting
// of the call or of the room ("apri il microfono", "metti in muto"), small talk ("fai una pausa").
const NOT_ORDERED = ["bene", "benissimo", "male", "sempre", "spesso", "mai", "ancora", "troppo", "pure",
  "come", "caso", "attenzione", "silenzio", "presto", "piano", "finta", "parte", "prima", "festa", "tardi",
  "sapere", "il bravo", "la brava", "una pausa", "pausa", "un attimo", "un secondo", "un salto", "un giro",
  "un respiro", "un favore", "colazione", "pranzo", "la spesa", "in fretta", "in tempo", "in muto", "il muto",
  "muto", "in pausa", "in vivavoce", "giù", "giu", "a posto", "la musica", "la finestra", "le finestre",
  "la porta", "il cancello", "gli occhi", "la bocca", "il microfono", "l'audio", "audio", "il video",
  "la telecamera", "la webcam", "la cam", "le cuffie", "un bacio", "un abbraccio", "i saluti", "saluti",
  "lo schermo", "a quel paese", "il caffè", "il caffe", "un caffè", "un caffe", "su il", "su un", "su la", "su lo",
  "da mangiare", "la cena", "il pranzo", "conto"];
// "Fai che…", "metti che…": a supposition, not an order ("annota che…" is one).
const SUPPOSING = new Set(["fai", "faccia", "fate", "metti", "metta", "mettete"]);
// An order put off, or left to the user's choice, asks for nothing now ("scrivi tu dopo", "fai con calma").
const PUT_OFF = ["dopo", "più tardi", "piu tardi", "domani", "dopodomani", "stasera", "con calma", "con comodo",
  "quando puoi", "quando vuoi", "quando riesci", "quando hai tempo", "quando ha tempo", "la prossima volta",
  "la prossima settimana", "come vuoi", "come vuole", "come ti pare", "come preferisci", "come preferisce"];
// A sentence that ends on one of these was cut off half-way ("scrivi in chat il").
const DANGLING = new Set(["il", "lo", "la", "i", "gli", "le", "l", "un", "uno", "una", "di", "a", "da", "in", "con",
  "su", "per", "tra", "fra", "del", "dello", "della", "dei", "degli", "delle", "al", "allo", "alla", "ai", "agli",
  "alle", "dal", "dalla", "nel", "nella", "sul", "sulla", "e", "o", "ma", "che", "mio", "mia", "tuo", "tua", "suo",
  "sua", "nostro", "nostra", "vostro", "vostra", "questo", "questa", "quel", "quella", "mi", "ci", "ti"]);

const startsAt = (words: string[], at: number, phrase: string) => phrase.split(" ").every((p, i) => words[at + i] === p);

/** Where the verb of an order starting at `at` is, past the words that may come before it; -1 when there is none. */
function orderVerbAt(words: string[], at: number): number {
  for (let skipped = true; skipped;) {
    skipped = false;
    for (const opener of ORDER_OPENERS) {
      if (startsAt(words, at, opener)) {
        at += opener.split(" ").length;
        skipped = true;
        break;
      }
    }
  }
  if (ORDER_VERBS.has(words[at])) return at;
  // "mi scriva", "me lo mandi", "ce la metta".
  if (ORDER_PRONOUNS.has(words[at])) {
    const verb = CLITICS.has(words[at + 1]) ? at + 2 : at + 1;
    if (LEI_ORDER_VERBS.has(words[verb])) return verb;
  }
  return -1;
}

/** Whether the words after the verb at `verb` make an order: something to do, not a manner, a setting or small talk. */
function orderedAfter(words: string[], verb: number, bounds: Set<number>): boolean {
  let at = verb + 1;
  // "scrivi tu il verbale", "scriva lei", "fate voi la lista": who does it, then what.
  while (["tu", "lei", "voi", "subito", "anche"].includes(words[at])) at++;
  if (at >= words.length) return false;
  // "fai tu, mi fido", "fate voi,": who does it and nothing to do, the rest is another clause.
  if (at > verb + 1 && bounds.has(at)) return false;
  if (NOT_ORDERED.some((phrase) => startsAt(words, at, phrase))) return false;
  if (SUPPOSING.has(words[verb]) && words[at] === "che") return false;
  // "fammi pensare", "fammi parlare": letting, not ordering.
  if (LETTING.has(words[verb]) && /(are|ere|ire)$/.test(words[at]) && words[at] !== "avere") return false;
  return true;
}

/** The words of a sentence with where each clause starts, for a clause after a short call ("Marco, scrivi…"). */
function clauses(sentence: string): { words: string[]; starts: number[]; bounds: Set<number> } {
  const words: string[] = [];
  const starts: number[] = [];
  const bounds = new Set<number>();
  let said = 0;
  for (const part of normalized(sentence).split(/[,;:]+/u)) {
    const partWords = wordsOf(part);
    if (partWords.length === 0) continue;
    // A clause opens an order only after a few words at most ("Marco,", "ok perfetto,", "senta dottore,").
    if (starts.length === 0 || said <= 3) starts.push(words.length);
    bounds.add(words.length);
    words.push(...partWords);
    said += partWords.filter((w) => !LEAD_INS.has(w)).length;
  }
  return { words, starts, bounds };
}

/**
 * Whether a sentence orders the user to do something now ("scrivi in chat il link", "mi mandi il preventivo",
 * "Marco, scrivete i prossimi passi"): an imperative as its opening words, with something to do after it. Not
 * an order put off ("scrivi tu dopo"), a permission ("fai pure"), a setting of the call ("apri il microfono"),
 * small talk ("fai una pausa"), a sentence cut off half-way, or a verb that tells ("ieri ho scritto").
 */
export function isSpokenOrder(sentence: string): boolean {
  const { words, starts, bounds } = clauses(sentence);
  if (words.length < 3 || DANGLING.has(words[words.length - 1])) return false;
  const text = ` ${words.join(" ")} `;
  if (PUT_OFF.some((p) => text.includes(` ${p} `))) return false;
  for (const start of starts) {
    let from = start;
    while (from < words.length && LEAD_INS.has(words[from])) from++;
    const verb = orderVerbAt(words, from);
    if (verb >= 0 && words.length - verb >= 3 && orderedAfter(words, verb, bounds)) return true;
  }
  return false;
}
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
const asks = (request: Request) =>
  says(request, REQUESTS) ||
  opensWith(request, OPENING_REQUESTS) ||
  OPENING_ELIDED.some((p) => request.text.startsWith(` ${p}`));

/** Whether a sentence is a spoken request ("fammi vedere il file", "spiegami questa funzione") or an order ("scrivi in chat il link"). */
export function isSpokenRequest(sentence: string): boolean {
  const request = requestText(sentence);
  return (!!request && asks(request)) || isSpokenOrder(sentence);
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
