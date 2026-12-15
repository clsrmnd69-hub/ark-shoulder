import { ITALIAN_LEAD_INS, normalized, wordsOf } from "./italianQuestions";

// Only forms with a pronoun or "puoi/può + infinitive": bare verbs ("scrivi", "apri", "fai") and "dammi" stay out.
const REQUESTS = ["fammi vedere", "facci vedere", "fammi capire", "fammi un esempio", "spiegami", "spiegaci",
  "spiegamelo", "mostrami", "mostraci", "mostramelo", "scrivimi", "descrivimi", "raccontami", "dimmi", "dicci",
  "puoi spiegarmi", "puoi mostrarmi", "puoi farmi vedere", "puoi dirmi", "puoi scrivermi", "può spiegarmi",
  "può mostrarmi", "può farmi vedere", "può dirmi"];
const NOT = ["dimmi pure", "dimmi tutto", "dimmi tu", "dimmi se", "dimmi quando", "fammi sapere", "fammi pensare",
  "fammi controllare", "fammi vedere un attimo", "fammi vedere se", "aspetta fammi vedere"];
const LEAD_INS = new Set(ITALIAN_LEAD_INS);

/** Whether a sentence is a spoken request ("fammi vedere il file", "spiegami questa funzione"). */
export function isSpokenRequest(sentence: string): boolean {
  const words = wordsOf(normalized(sentence));
  let from = 0;
  while (from < words.length && LEAD_INS.has(words[from])) from++;
  const core = words.slice(from);
  if (core.length < 3) return false; // "dimmi", "sì, dimmi", "spiegami meglio" ask nothing to answer
  const text = ` ${core.join(" ")} `;
  if (NOT.some((p) => text.includes(` ${p} `))) return false;
  return REQUESTS.some((p) => text.includes(` ${p} `));
}
