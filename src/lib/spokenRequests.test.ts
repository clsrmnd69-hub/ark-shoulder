import { describe, expect, it } from "vitest";
import { isSpokenOrder, isSpokenRequest, isVisualRequest, pointsAtSomething } from "./spokenRequests";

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

describe("isSpokenOrder", () => {
  it.each([
    "Scrivi in chat il link della demo.",
    "scrivi la mail per il cliente con il riepilogo",
    "Scriva lei il verbale di oggi",
    "scrivete i prossimi passi nel documento",
    "allora scrivi tu il verbale",
    "Marco, scrivi in chat il prezzo del pacchetto",
    "Segna che il Mac è da verificare",
    "Mandami in chat il listino",
    "Traduci in inglese questa frase per il cliente",
    "Elencami i vantaggi",
    "fai il conto delle ore di questo mese",
    "ok perfetto, mandami il preventivo",
    "Mi mandi il riepilogo della riunione",
    "me lo mandi in chat il link",
    "mi scriva i tre punti principali",
    "manda a tutti il link della cartella",
    "mandate la convocazione per giovedì",
    "fai un riepilogo dei costi",
    "faccia una stima dei tempi",
    "fate una lista delle cose da fare",
    "fammi un elenco dei rischi",
    "fammi avere il file aggiornato",
    "apri il file del preventivo",
    "apra la cartella condivisa",
    "aprite il documento dei requisiti",
    "metti in chat il numero dell'ordine",
    "metta nel verbale la decisione sul prezzo",
    "mettete il link nella mail",
    "per favore scrivi la risposta al fornitore",
    "senta dottore, mi prepari una bozza del contratto",
    "invia a Luca il riepilogo delle attività",
    "traduci in inglese questa frase per il cliente",
    "copia in chat la formula del totale",
    "segnati la data della consegna",
    "aggiungi una riga per la manutenzione",
    "Scrivi in chat il link.",
    "scrivi in chat il link?",
  ])("counts %j as an order", (sentence) => {
    expect(isSpokenOrder(sentence)).toBe(true);
    expect(isSpokenRequest(sentence)).toBe(true);
  });

  it.each([
    "scrivi tu dopo",
    "scrivi tu dopo la riunione il verbale",
    "fai pure",
    "fai pure con calma",
    "fai con calma",
    "fai con calma il preventivo",
    "Fai conto che siamo in trenta",
    "fate conto di avere tre sedi",
    "Metti su un caffè",
    "Apri bene le orecchie",
    "Scrivimi pure con calma stasera",
    "faccia pure lei",
    "fate pure come volete",
    "apri la finestra che fa caldo",
    "apri il microfono",
    "metti in muto il telefono",
    "metti la musica di sottofondo",
    "fai attenzione",
    "fai attenzione al gradino",
    "fai una pausa se sei stanco",
    "fai bene a chiedere",
    "fai sempre così tu",
    "ieri ho scritto al cliente",
    "ieri gli ho mandato il file",
    "ho messo il link nella mail",
    "se mi scrivi ti rispondo subito",
    "quando apri il file vedi il totale",
    "lei manda sempre le mail di notte",
    "scrivi in chat il",
    "allora mandami il",
    "scrivi bene i numeri",
    "fammi pensare un attimo",
    "fammi parlare un secondo",
    "fammi sapere com'è andata",
    "fammi un favore",
    "manda un bacio a tua moglie",
    "mandami la mail domani mattina",
    "fai come vuoi tu",
    "metti caso che il cliente rifiuti",
    "mi scrivi una query per i clienti",
    "mi scrivi dopo",
    "non scrivere niente in chat",
    "scrivi",
    "",
  ])("does not count %j", (sentence) => {
    expect(isSpokenOrder(sentence)).toBe(false);
    expect(isSpokenRequest(sentence)).toBe(false);
  });

  // An order and a request in one sentence: a call before the verb is short, a sentence before it is not.
  it("finds the order after a short call, not after a story", () => {
    expect(isSpokenOrder("Marco, per favore, scrivi in chat il link")).toBe(true);
    expect(isSpokenOrder("fammi un favore, manda il file a Luca")).toBe(true);
    expect(isSpokenOrder("ieri sera quando ci siamo sentiti, scrivi il link mi hai detto")).toBe(false);
  });

  // Sentences written after the rules, never used to tune them (bench check of the critic).
  it.each([
    "Giulia, mandami il file del contratto su Teams",
    "Scriva nella chat il numero d'ordine",
    "Prepara una mail per il fornitore con le date di consegna",
    "Metti nel documento condiviso i tre punti di oggi",
    "Dai, apri il gestionale e cerca la fattura di marzo",
    "Traduci in inglese questa frase per il cliente tedesco",
    "Ok, allora annota che la consegna slitta a febbraio",
    "Fate una lista delle cose da comprare per il cantiere",
    "Copia il link della riunione nella chat",
    "Aggiungi in agenda la riunione di giovedì alle dieci",
    "Segnati il nome del referente: Paolo Rinaldi",
  ])("counts the unseen order %j", (sentence) => {
    expect(isSpokenRequest(sentence)).toBe(true);
  });

  it.each([
    "Scrivimi quando arrivi",
    "Fai tu, mi fido",
    "Fate voi, per me va bene",
    "Apri pure la porta che arriva il corriere",
    "Mandami un bacio alla nonna",
    "Prepara il caffè che arrivo",
    "Metti su il caffè",
    "Fai che domani piova, cosa facciamo",
    "Ieri gli ho mandato tutto",
    "Se scrivi così non capisce nessuno",
    "Manda pure avanti la presentazione",
    "Aspetta, metti in pausa un attimo",
    "Scrivi tu, dopo, il riassunto",
  ])("does not count the unseen chatter %j", (sentence) => {
    expect(isSpokenRequest(sentence)).toBe(false);
  });
});

describe("parlami di", () => {
  it.each([
    "parlami del progetto",
    "parlaci di come lavorate",
    "Ci parli di questa soluzione.",
    "mi parli di lei e della sua esperienza",
    "allora parlami dei costi",
    "puoi parlarmi del contratto",
    "potrebbe parlarci dei tempi di consegna",
    "parlaci un po' del vostro team",
    // Articulated prepositions and the Lei form.
    "Ci parli dei costi",
    "mi parli delle scadenze",
    "ci parli dell'integrazione con Meet",
    "Mi parla del piano Studio",
    "ci parla degli altri clienti",
  ])("counts %j as a request", (sentence) => {
    expect(isSpokenRequest(sentence)).toBe(true);
  });

  it.each([
    "parlami dopo del progetto",
    "parlami pure",
    "parlami con calma domani",
    "quando mi parli di soldi mi agito",
    "ne parliamo dopo",
    "mi parli dopo della demo",
    "mi parla dopo dei costi",
    "ieri mi parlava dei costi",
  ])("does not count %j", (sentence) => {
    expect(isSpokenRequest(sentence)).toBe(false);
  });

  it("asks with the screen when it points at something in sight", () => {
    expect(isVisualRequest("parlami di questa tabella")).toBe(true);
    expect(isVisualRequest("parlami del progetto")).toBe(false);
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
