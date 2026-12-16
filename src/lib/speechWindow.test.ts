// The window of time of a spoken sentence, worked out from when the pieces of its line arrived.
// The clock is a number passed in: no timers here.

import { describe, expect, it } from "vitest";
import {
  FALLBACK_END_MS, FALLBACK_WINDOW_MS, LAG_MAX_MS, LAG_MIN_MS, MAX_LINES, MS_PER_WORD, PIECES_KEEP_MS,
  PIECE_MAX_MS, PIECE_MIN_MS, WINDOW_MAX_MS,
  forgetPieces, newPieces, noteLine, pieceWindow, prunePieces, speechWindow,
  type Pieces,
} from "./speechWindow";

const T0 = 1_000_000;
const EIGHT = "Allora guardiamo insieme questo grafico qui a destra.";
const words = (n: number, word = "parola") => Array.from({ length: n }, () => word).join(" ");
const piecesOf = (p: Pieces, id: string) => p.byLine.get(id)?.pieces ?? [];

describe("noteLine", () => {
  it("takes a new line as one piece", () => {
    const p = newPieces();
    noteLine(p, "a", EIGHT, T0);
    expect(piecesOf(p, "a")).toEqual([{ segmentId: "a", from: 0, to: EIGHT.length, arrivedAt: T0, words: 8 }]);
    expect(p.byLine.get("a")?.text).toBe(EIGHT);
  });

  it("takes the growth of a line as a piece on its tail", () => {
    const p = newPieces();
    const grown = `${EIGHT} Vedete il picco?`;
    noteLine(p, "a", EIGHT, T0);
    noteLine(p, "a", grown, T0 + 5000);
    expect(piecesOf(p, "a")).toEqual([
      { segmentId: "a", from: 0, to: EIGHT.length, arrivedAt: T0, words: 8 },
      { segmentId: "a", from: EIGHT.length, to: grown.length, arrivedAt: T0 + 5000, words: 3 },
    ]);
  });

  it("adds nothing when the line has not changed", () => {
    const p = newPieces();
    noteLine(p, "a", EIGHT, T0);
    noteLine(p, "a", EIGHT, T0 + 3000);
    expect(piecesOf(p, "a")).toHaveLength(1);
    expect(piecesOf(p, "a")[0].arrivedAt).toBe(T0);
  });

  it("takes a rewritten line as one piece that arrived now", () => {
    const p = newPieces();
    const rewritten = "Allora, guardiamo insieme quel grafico.";
    noteLine(p, "a", EIGHT, T0);
    noteLine(p, "a", `${EIGHT} Vedete?`, T0 + 4000);
    noteLine(p, "a", rewritten, T0 + 6000);
    expect(piecesOf(p, "a")).toEqual([{ segmentId: "a", from: 0, to: rewritten.length, arrivedAt: T0 + 6000, words: 5 }]);
  });

  it("takes a line that got shorter as rewritten", () => {
    const p = newPieces();
    noteLine(p, "a", EIGHT, T0);
    noteLine(p, "a", EIGHT.slice(0, 10), T0 + 2000);
    expect(piecesOf(p, "a")).toEqual([{ segmentId: "a", from: 0, to: 10, arrivedAt: T0 + 2000, words: 2 }]);
  });

  it("gives closing punctuation to the piece it closes", () => {
    const p = newPieces();
    const open = "Vedete il picco";
    noteLine(p, "a", open, T0);
    noteLine(p, "a", `${open}? `, T0 + 3000);
    expect(piecesOf(p, "a")).toEqual([{ segmentId: "a", from: 0, to: open.length + 2, arrivedAt: T0, words: 3 }]);
    expect(speechWindow(p, "a", "Vedete il picco?", T0 + 3000)).toEqual({ ...pieceWindow({ arrivedAt: T0, words: 3 }), known: true });
  });

  it("keeps the lines apart", () => {
    const p = newPieces();
    noteLine(p, "a", EIGHT, T0);
    noteLine(p, "b", "Un'altra riga.", T0 + 1000);
    expect(piecesOf(p, "a")).toHaveLength(1);
    expect(piecesOf(p, "b")).toEqual([{ segmentId: "b", from: 0, to: 14, arrivedAt: T0 + 1000, words: 2 }]);
  });

  it("makes no piece of an empty line", () => {
    const p = newPieces();
    noteLine(p, "a", "", T0);
    expect(piecesOf(p, "a")).toEqual([]);
    noteLine(p, "a", EIGHT, T0 + 2000);
    expect(piecesOf(p, "a")).toEqual([{ segmentId: "a", from: 0, to: EIGHT.length, arrivedAt: T0 + 2000, words: 8 }]);
  });
});

describe("speechWindow", () => {
  it("gives eight words the window [arrival - 7200, arrival - 1000]", () => {
    const p = newPieces();
    noteLine(p, "a", EIGHT, T0);
    expect(speechWindow(p, "a", EIGHT, T0 + 300)).toEqual({ from: T0 - 7200, to: T0 - 1000, known: true });
  });

  it("gives the four sentences of one piece the same window", () => {
    const p = newPieces();
    const sentences = ["Partiamo da qui.", "Questo è il fatturato.", "Vedete il calo di marzo?", "Poi risale."];
    noteLine(p, "a", sentences.join(" "), T0);
    const windows = sentences.map((s) => speechWindow(p, "a", s, T0 + 200));
    const expected = { from: T0 - LAG_MAX_MS - 14 * MS_PER_WORD, to: T0 - LAG_MIN_MS, known: true };
    for (const w of windows) expect(w).toEqual(expected);
  });

  it("gives a sentence across two pieces the union of their windows", () => {
    const p = newPieces();
    const first = "Bene. Se guardate questa colonna";
    const second = " vedete che il margine scende. Chiaro?";
    noteLine(p, "a", first, T0);
    noteLine(p, "a", first + second, T0 + 6000);
    const a = pieceWindow({ arrivedAt: T0, words: 5 });
    const b = pieceWindow({ arrivedAt: T0 + 6000, words: 6 });
    expect(speechWindow(p, "a", "Se guardate questa colonna vedete che il margine scende.", T0 + 6100))
      .toEqual({ from: a.from, to: b.to, known: true });
    // A sentence wholly inside one piece gets that piece alone.
    expect(speechWindow(p, "a", "Bene.", T0 + 6100)).toEqual({ ...a, known: true });
    expect(speechWindow(p, "a", "Chiaro?", T0 + 6100)).toEqual({ ...b, known: true });
  });

  it("cuts a window to 25 s from its end", () => {
    const p = newPieces();
    const first = words(60);
    noteLine(p, "a", first, T0);
    noteLine(p, "a", `${first} ${words(60)}`, T0 + 21_000);
    const w = speechWindow(p, "a", `${first} ${words(60)}`, T0 + 21_500);
    expect(w).toEqual({ from: T0 + 21_000 - LAG_MIN_MS - WINDOW_MAX_MS, to: T0 + 21_000 - LAG_MIN_MS, known: true });
    expect(w.to - w.from).toBe(WINDOW_MAX_MS);
  });

  it("never takes a piece to have lasted more than 20 s or less than 1 s", () => {
    expect(pieceWindow({ arrivedAt: T0, words: 500 })).toEqual({ from: T0 - LAG_MAX_MS - PIECE_MAX_MS, to: T0 - LAG_MIN_MS });
    expect(pieceWindow({ arrivedAt: T0, words: 1 })).toEqual({ from: T0 - LAG_MAX_MS - PIECE_MIN_MS, to: T0 - LAG_MIN_MS });
    expect(pieceWindow({ arrivedAt: T0, words: 0 })).toEqual({ from: T0 - LAG_MAX_MS - PIECE_MIN_MS, to: T0 - LAG_MIN_MS });
  });

  it("falls back, with known false, for a line it has never seen", () => {
    const p = newPieces();
    noteLine(p, "a", EIGHT, T0);
    const expected = { from: T0 + 400 - FALLBACK_WINDOW_MS, to: T0 + 400 - FALLBACK_END_MS, known: false };
    expect(speechWindow(p, "zz", EIGHT, T0 + 400)).toEqual(expected);
    expect(speechWindow(p, undefined, EIGHT, T0 + 400)).toEqual(expected);
    expect(speechWindow(newPieces(), "a", EIGHT, T0 + 400)).toEqual(expected);
  });

  it("falls back for a sentence that is not in the line, or for none", () => {
    const p = newPieces();
    noteLine(p, "a", EIGHT, T0);
    const expected = { from: T0 + 400 - 8000, to: T0 + 400 - 500, known: false };
    expect(speechWindow(p, "a", "Una frase mai detta.", T0 + 400)).toEqual(expected);
    expect(speechWindow(p, "a", undefined, T0 + 400)).toEqual(expected);
    expect(speechWindow(p, "a", "   ", T0 + 400)).toEqual(expected);
  });

  it("finds a sentence given with spaces around it", () => {
    const p = newPieces();
    noteLine(p, "a", EIGHT, T0);
    expect(speechWindow(p, "a", `  ${EIGHT} `, T0 + 300).known).toBe(true);
  });

  it("takes the newest of two identical sentences", () => {
    const p = newPieces();
    noteLine(p, "a", "Vedete questo?", T0);
    noteLine(p, "a", "Vedete questo? Vedete questo?", T0 + 9000);
    expect(speechWindow(p, "a", "Vedete questo?", T0 + 9100)).toEqual({ ...pieceWindow({ arrivedAt: T0 + 9000, words: 2 }), known: true });
  });

  it("places a rewritten line at the moment it was rewritten", () => {
    const p = newPieces();
    noteLine(p, "a", EIGHT, T0);
    noteLine(p, "a", "Guardiamo quel grafico.", T0 + 6000);
    expect(speechWindow(p, "a", "Guardiamo quel grafico.", T0 + 6100)).toEqual({ ...pieceWindow({ arrivedAt: T0 + 6000, words: 3 }), known: true });
    expect(speechWindow(p, "a", EIGHT, T0 + 6100).known).toBe(false);
  });

  it("is the same in every call for the same pieces", () => {
    const p = newPieces();
    noteLine(p, "a", EIGHT, T0);
    expect(speechWindow(p, "a", EIGHT, T0 + 100)).toEqual(speechWindow(p, "a", EIGHT, T0 + 50_000));
  });
});

describe("what is kept", () => {
  it("throws away the pieces older than 90 s, and their words", () => {
    const p = newPieces();
    const old = "Una frase vecchia di due minuti.";
    const recent = " E una appena detta.";
    noteLine(p, "a", old, T0);
    noteLine(p, "a", old + recent, T0 + 60_000);
    noteLine(p, "b", "Riga ferma.", T0);
    expect(speechWindow(p, "a", old, T0 + PIECES_KEEP_MS).known).toBe(true);

    const later = T0 + PIECES_KEEP_MS + 1;
    expect(speechWindow(p, "a", old, later)).toEqual({ from: later - 8000, to: later - 500, known: false });
    expect(piecesOf(p, "a")).toEqual([{ segmentId: "a", from: old.length, to: old.length + recent.length, arrivedAt: T0 + 60_000, words: 4 }]);
    expect(speechWindow(p, "a", "E una appena detta.", later)).toEqual({ ...pieceWindow({ arrivedAt: T0 + 60_000, words: 4 }), known: true });
    // No word of the expired pieces is left anywhere in the structure.
    expect(JSON.stringify([...p.byLine.values()])).not.toMatch(/vecchia|ferma/);
    expect(piecesOf(p, "b")).toEqual([]);
  });

  it("still sees a line grow after its old words were thrown away", () => {
    const p = newPieces();
    const old = "Una frase vecchia.";
    noteLine(p, "a", old, T0);
    const later = T0 + PIECES_KEEP_MS + 5000;
    prunePieces(p, later);
    expect(p.byLine.get("a")).toMatchObject({ text: "", pieces: [], base: old.length });

    const grown = `${old} Guardate qui.`;
    noteLine(p, "a", grown, later);
    expect(piecesOf(p, "a")).toEqual([{ segmentId: "a", from: old.length, to: grown.length, arrivedAt: later, words: 2 }]);
    expect(speechWindow(p, "a", "Guardate qui.", later + 100)).toEqual({ ...pieceWindow({ arrivedAt: later, words: 2 }), known: true });
    expect(p.byLine.get("a")?.text).not.toContain("vecchia");
  });

  it("sees that a line was rewritten in the part it no longer holds", () => {
    const p = newPieces();
    const old = "Una frase vecchia.";
    noteLine(p, "a", old, T0);
    const later = T0 + PIECES_KEEP_MS + 5000;
    const other = "Una frase diversa. Guardate qui.";
    noteLine(p, "a", other, later);
    expect(piecesOf(p, "a")).toEqual([{ segmentId: "a", from: 0, to: other.length, arrivedAt: later, words: 5 }]);
  });

  it("prunes on its own clock when asked", () => {
    const p = newPieces();
    noteLine(p, "a", EIGHT, T0);
    prunePieces(p, T0 + PIECES_KEEP_MS);
    expect(p.byLine.get("a")?.text).toBe(EIGHT);
    prunePieces(p, T0 + PIECES_KEEP_MS + 1);
    expect(p.byLine.get("a")?.text).toBe("");
  });

  it("remembers a bounded number of lines", () => {
    const p = newPieces();
    for (let i = 0; i < MAX_LINES + 50; i++) noteLine(p, `line-${i}`, "Ciao.", T0 + i);
    expect(p.byLine.size).toBe(MAX_LINES);
    expect(p.byLine.has("line-0")).toBe(false);
    expect(p.byLine.has(`line-${MAX_LINES + 49}`)).toBe(true);
  });

  it("forgets everything", () => {
    const p = newPieces();
    noteLine(p, "a", EIGHT, T0);
    noteLine(p, "b", EIGHT, T0);
    forgetPieces(p);
    expect(p.byLine.size).toBe(0);
    expect(speechWindow(p, "a", EIGHT, T0 + 100).known).toBe(false);
  });
});

describe("never throws", () => {
  it("answers with the fallback whatever it is given", () => {
    const p = newPieces();
    const bad = [undefined, null, 12, {}, NaN] as unknown as string[];
    for (const value of bad) {
      expect(() => noteLine(p, value, value, T0)).not.toThrow();
      expect(() => noteLine(p, "a", value, T0)).not.toThrow();
      expect(speechWindow(p, value, value, T0).known).toBe(false);
    }
    expect(p.byLine.size).toBe(0);
    expect(() => noteLine(p, "a", EIGHT, NaN)).not.toThrow();
    expect(p.byLine.size).toBe(0);
    expect(speechWindow(p, "a", EIGHT, NaN)).toEqual({ from: -FALLBACK_WINDOW_MS, to: -FALLBACK_END_MS, known: false });
    expect(() => prunePieces(p, NaN)).not.toThrow();
  });

  it("survives a broken structure", () => {
    const broken = { byLine: null } as unknown as Pieces;
    expect(() => noteLine(broken, "a", EIGHT, T0)).not.toThrow();
    expect(speechWindow(broken, "a", EIGHT, T0)).toEqual({ from: T0 - 8000, to: T0 - 500, known: false });
    expect(() => forgetPieces(broken)).not.toThrow();
    expect(() => prunePieces(broken, T0)).not.toThrow();
  });
});
