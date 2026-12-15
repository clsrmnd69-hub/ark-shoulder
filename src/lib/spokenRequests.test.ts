import { describe, expect, it } from "vitest";
import { isSpokenRequest } from "./spokenRequests";

describe("isSpokenRequest", () => {
  it.each([
    "fammi vedere il file di configurazione",
    "allora spiegami questa funzione",
    "puoi mostrarmi il log",
    "Spiegami come funziona l'indice.",
  ])("counts %j as a request", (sentence) => {
    expect(isSpokenRequest(sentence)).toBe(true);
  });

  it.each([
    "sì, dimmi",
    "dimmi se mi senti",
    "dammi un attimo",
    "aspetta fammi vedere",
    "apri il microfono",
    "fai attenzione",
    "dimmi",
    "spiegami meglio",
    "fammi vedere un attimo il codice",
    "",
  ])("does not count %j", (sentence) => {
    expect(isSpokenRequest(sentence)).toBe(false);
  });
});
