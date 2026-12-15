import { describe, expect, it } from "vitest";
import { isSpokenRequest, isVisualRequest } from "./spokenRequests";

describe("isSpokenRequest", () => {
  it.each([
    "fammi vedere il file di configurazione",
    "allora spiegami questa funzione",
    "puoi mostrarmi il log",
    "Spiegami come funziona l'indice.",
    "mi fai vedere il file di log",
    "allora ci fai vedere il codice nuovo",
    "mi mostri il grafico delle vendite",
    "mi dici come funziona l'indice",
    "mi dici cosa fa questa riga",
    "Mi dici perché non funziona.",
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
    "non mi dici mai niente",
    "mi dici quando arrivi",
    "se mi scrivi ti rispondo subito",
    "quando mi scrivi ti rispondo",
    "se mi fai vedere capisco meglio",
    "domani mi fai vedere la casa",
    "così mi fai vedere",
    "se poi mi fai vedere",
    "magari mi mostri dopo la demo",
    "mi dici dove sei",
    "mi dici dove sta il file",
    "mi scrivi dopo",
    "mi scrivi una query per i clienti",
    "poi mi scrivi dopo la riunione",
    "tu mi dici come fare e io lo faccio",
    "non mi fai vedere mai niente",
    "mi fai vedere dopo la demo",
    "mi fai vedere con calma domani",
    "mi mostri dopo il grafico",
    "mi fai vedere se funziona",
    "sì, mi scrivi",
    "",
  ])("does not count %j", (sentence) => {
    expect(isSpokenRequest(sentence)).toBe(false);
  });
});

describe("isVisualRequest", () => {
  it.each([
    "fammi vedere il file di configurazione",
    "facci vedere come funziona il report",
    "mostrami il log degli errori",
    "allora mostraci la pagina dei prezzi",
    "mi fai vedere il codice nuovo",
    "puoi farmi vedere il pannello",
    "guarda qui, cosa manca",
    "ecco guarda qua che errore",
    "spiegami questa funzione",
    "dimmi cosa fa questo pulsante",
    "mi dici cosa c'è scritto qui",
    "puoi spiegarmi queste righe",
  ])("counts %j as a request about what is in sight", (sentence) => {
    expect(isVisualRequest(sentence)).toBe(true);
  });

  it.each([
    "fammi vedere se mi senti",
    "aspetta fammi vedere",
    "dimmi se mi senti",
    "fammi vedere un attimo il codice",
    "spiegami come funziona l'indice",
    "dimmi cosa ne pensi",
    "raccontami la tua esperienza",
    "questa funzione è lenta",
    "domani mi fai vedere la casa",
    "così mi fai vedere",
    "se poi mi fai vedere",
    "magari mi mostri dopo la demo",
    "mi dici dove sei",
    "mi scrivi dopo",
    "poi mi scrivi dopo la riunione",
    "tu mi dici come fare e io lo faccio",
    "tu mi dici cosa fa questo e io lo scrivo",
    "guarda qui",
    "mostrami",
    "",
  ])("does not count %j", (sentence) => {
    expect(isVisualRequest(sentence)).toBe(false);
  });
});
