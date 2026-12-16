// When a sentence of the other party was said, as far as that can be known. The transcript has no
// time for a sentence: it arrives in pieces (up to 20 s of speech, several sentences at once, a few
// seconds after they ended). So each piece gets an estimated window of time, with a margin, and a
// sentence gets the windows of the pieces it lies in. Pure numbers and strings: this file knows no
// React, no Tauri and no store.
//
// Nothing here throws, and no words are kept past PIECES_KEEP_MS: a line keeps only the characters
// of the pieces that are still recent. What came before them is a length and a checksum.
//
// The timings are starting values, not tuned on a real call.

import { normalized, wordsOf } from "./italianQuestions";

/** Spoken Italian: about 2.5 words a second. */
export const MS_PER_WORD = 400;
/** The pause that closes a piece (0.7-1.2 s) plus a quick transcription. */
export const LAG_MIN_MS = 1000;
/** The pause plus a slow or queued transcription. */
export const LAG_MAX_MS = 4000;
/** The longest piece the engine sends (its MAX_SEGMENT_MS). */
export const PIECE_MAX_MS = 20_000;
/** Shortest time a piece is taken to have lasted. */
export const PIECE_MIN_MS = 1000;
/** The longest window of a sentence, counted back from its end. */
export const WINDOW_MAX_MS = 25_000;
/** The window when nothing is known about the sentence. */
export const FALLBACK_WINDOW_MS = 8000;
/** The fallback window ends this long before now. */
export const FALLBACK_END_MS = 500;
/** How long pieces, and the words they cover, are kept. */
export const PIECES_KEEP_MS = 90_000;
/** Most lines remembered (the least recently changed go first). */
export const MAX_LINES = 200;

/** A part of a line that arrived at once. `from`/`to` are characters of the line (`to` excluded). */
export interface Piece { segmentId: string; from: number; to: number; arrivedAt: number; words: number }
/**
 * A line as it was last seen. `text` holds only the characters from `base` on (those of the pieces
 * still kept); the `base` characters before it are gone, and `head` is their checksum, enough to
 * tell whether the line still begins the same way.
 */
export interface Line { text: string; pieces: Piece[]; base: number; head: number; notedAt: number }
export interface Pieces { byLine: Map<string, Line> }
export interface SpeechWindow { from: number; to: number; known: boolean }

const HASH_START = 0x811c9dc5;

/** FNV-1a over the characters `from..to` of `text`, continuing from `hash`. */
function hashed(hash: number, text: string, from: number, to: number): number {
  let h = hash;
  for (let i = from; i < to; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

function countWords(text: string): number {
  return wordsOf(normalized(text)).length;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The stretch of time in which a piece was said, estimated from its length and from when it arrived. */
export function pieceWindow(piece: Pick<Piece, "arrivedAt" | "words">): { from: number; to: number } {
  const duration = clamp(piece.words * MS_PER_WORD, PIECE_MIN_MS, PIECE_MAX_MS);
  return { from: piece.arrivedAt - LAG_MAX_MS - duration, to: piece.arrivedAt - LAG_MIN_MS };
}

function fallback(now: number): SpeechWindow {
  const at = Number.isFinite(now) ? now : 0;
  return { from: at - FALLBACK_WINDOW_MS, to: at - FALLBACK_END_MS, known: false };
}

/** Drops the pieces older than PIECES_KEEP_MS and the characters only they covered. */
function pruneLine(line: Line, now: number): void {
  const cutoff = now - PIECES_KEEP_MS;
  if (line.pieces.every((piece) => piece.arrivedAt >= cutoff)) return;
  line.pieces = line.pieces.filter((piece) => piece.arrivedAt >= cutoff);
  const end = line.base + line.text.length;
  // Pieces are in order of place: the kept text starts where the first kept piece starts.
  const keepFrom = clamp(line.pieces.length > 0 ? line.pieces[0].from : end, line.base, end);
  line.head = hashed(line.head, line.text, 0, keepFrom - line.base);
  line.text = line.text.slice(keepFrom - line.base);
  line.base = keepFrom;
}

function prune(p: Pieces, now: number): void {
  for (const line of p.byLine.values()) pruneLine(line, now);
  if (p.byLine.size <= MAX_LINES) return;
  const oldestFirst = [...p.byLine.entries()].sort((a, b) => a[1].notedAt - b[1].notedAt);
  for (const [id] of oldestFirst.slice(0, p.byLine.size - MAX_LINES)) p.byLine.delete(id);
}

export function newPieces(): Pieces {
  return { byLine: new Map() };
}

/**
 * Forgets what is older than PIECES_KEEP_MS. `noteLine` and `speechWindow` do it on their own; a
 * caller with a clock of its own calls this so that nothing outlives the limit while nobody speaks.
 */
export function prunePieces(p: Pieces, now: number): void {
  try {
    if (Number.isFinite(now)) prune(p, now);
  } catch {
    forgetPieces(p);
  }
}

/** A line of the other party as it is now: if it has grown, the new part is a piece that arrived at `now`. */
export function noteLine(p: Pieces, segmentId: string, text: string, now: number): void {
  try {
    if (typeof segmentId !== "string" || typeof text !== "string" || !Number.isFinite(now)) return;
    prune(p, now);
    const line = p.byLine.get(segmentId);
    const whole = (): Line => ({
      text,
      pieces: text.length > 0 ? [{ segmentId, from: 0, to: text.length, arrivedAt: now, words: countWords(text) }] : [],
      base: 0,
      head: HASH_START,
      notedAt: now,
    });
    if (!line) {
      p.byLine.set(segmentId, whole());
      prune(p, now);
      return;
    }
    const oldLength = line.base + line.text.length;
    const sameStart = text.length >= oldLength
      && text.startsWith(line.text, line.base)
      && hashed(HASH_START, text, 0, line.base) === line.head;
    if (!sameStart) {
      // Rewritten: nothing is known about its parts any more.
      p.byLine.set(segmentId, whole());
      return;
    }
    if (text.length === oldLength) return;
    const words = countWords(text.slice(oldLength));
    const last = line.pieces[line.pieces.length - 1];
    if (words === 0 && last && last.to === oldLength) {
      // Only punctuation or spaces: they belong to the piece they close, not to a new moment.
      last.to = text.length;
    } else {
      line.pieces.push({ segmentId, from: oldLength, to: text.length, arrivedAt: now, words });
    }
    line.text = text.slice(line.base);
    line.notedAt = now;
  } catch {
    // Never in the way of the transcript.
  }
}

/** The window in which `sentence` (a sentence of the line) was said, or the fallback one. */
export function speechWindow(p: Pieces, segmentId: string | undefined, sentence: string | undefined, now: number): SpeechWindow {
  try {
    if (typeof segmentId !== "string" || typeof sentence !== "string" || !Number.isFinite(now)) return fallback(now);
    prune(p, now);
    const line = p.byLine.get(segmentId);
    const wanted = sentence.trim();
    if (!line || wanted.length === 0) return fallback(now);
    const found = line.text.lastIndexOf(wanted);
    if (found < 0) return fallback(now);
    const start = line.base + found;
    const end = start + wanted.length;
    let from = Infinity;
    let to = -Infinity;
    for (const piece of line.pieces) {
      if (piece.from >= end || piece.to <= start) continue;
      const window = pieceWindow(piece);
      from = Math.min(from, window.from);
      to = Math.max(to, window.to);
    }
    if (!Number.isFinite(from) || !Number.isFinite(to)) return fallback(now);
    return { from: Math.max(from, to - WINDOW_MAX_MS), to, known: true };
  } catch {
    return fallback(now);
  }
}

export function forgetPieces(p: Pieces): void {
  try {
    p.byLine.clear();
  } catch {
    // Nothing to forget.
  }
}
