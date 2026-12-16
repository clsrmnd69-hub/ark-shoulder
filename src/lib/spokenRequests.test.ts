import { describe, expect, it } from "vitest";
import { isSpokenRequest, isVisualRequest, pointsAtSomething } from "./spokenRequests";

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

describe("pointsAtSomething", () => {
  it.each([
    "questo qui",
    "quella riga",
    "qua sopra",
    "questa funzione cosa fa",
    "e questo numero da dove viene",
    "Questa cella è sbagliata.",
    "quello in alto a destra",
    "quelle due colonne non tornano",
    "quelli rossi sono i ritardi",
    "queste righe le togliamo",
    "questi valori da dove arrivano",
    "ecco, guardate il totale",
    "qui c'è un errore",
    "allora qua manca una virgola",
    "se vedete qui in basso",
    "il margine è questo",
    "Ecco il grafico delle vendite",
    "cosa vuol dire quella sigla",
    "QUESTO PULSANTE NON FUNZIONA",
    "e quella freccia cosa indica",
    // An exclusion takes out its own words only: what else points still counts.
    "per questo cliente il prezzo è questo qui",
    "in questo caso guardate questa riga",
    "quello che vedete qui è il fatturato",
    "la settimana scorsa era diverso da questo",
    "fin qui tutto bene, ma questa colonna no",
    "ecco perché questo totale non torna",
    // The words alone cannot tell a thing in sight from a topic: the cursor decides (rule E).
    "questo progetto in generale",
  ])("counts %j as pointing at something", (sentence) => {
    expect(pointsAtSomething(sentence)).toBe(true);
  });

  it.each([
    "per questo dobbiamo rimandare",
    "detto questo, passiamo oltre",
    "con questo ho finito",
    "e questo perché mancano i dati",
    "questo perche non ci hanno risposto",
    "in questo momento non posso",
    "in questo caso aspettiamo",
    "in questo senso hai ragione",
    "questa settimana chiudiamo il contratto",
    "questo mese siamo sotto budget",
    "questo anno è andata meglio",
    "questa volta non sbagliamo",
    "questa mattina ho sentito il cliente",
    "questa sera mando il verbale",
    "quello che dici è giusto",
    "quella che abbiamo scelto costa meno",
    "quelli che mancano li sentiamo domani",
    "quelle che restano le vediamo dopo",
    "è quello di cui parlavamo ieri",
    "da questa parte siamo tutti d'accordo",
    "in questa parte dell'anno si vende meno",
    "fin qui tutto chiaro",
    "da qui a venerdì chiudiamo",
    "qui da noi si fa così",
    "corre di qua e di là tutto il giorno",
    "va di qua e di la senza concludere",
    "ecco perché non funzionava",
    "ecco perche siamo in ritardo",
    "ecco fatto",
    "quella volta che abbiamo perso il cliente",
    // "lì / là" without the accent are "li / la": they never count.
    "li abbiamo già sentiti",
    "la settimana scorsa",
    "la vediamo dopo",
    "li mando io domani",
    "mettilo la in fondo",
    "quest'anno va meglio",
    "mi sentite bene",
    "la questione è la qualità",
    "",
  ])("does not count %j", (sentence) => {
    expect(pointsAtSomething(sentence)).toBe(false);
  });
});
