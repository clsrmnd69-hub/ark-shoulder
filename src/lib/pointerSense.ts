// "Follow the pointer" (preview, off by default): when whoever shares their screen rests the pointer
// on something while asking, the screen goes with the answer by itself, with a circle where the
// pointer stopped. It builds on "spoken requests" and "read the screen" and runs only with both.
//
// This file joins the parts: each picture of the faster screen memory is reduced and given to the
// tracker (`analyse`), the lines of the other party are noted as they grow (when was this said),
// and `pointingFor` picks the stops of the pointer that go with a sentence. A brake slows the memory
// down when capturing or analysing costs too much. Everything is numbers in memory, dropped by
// `stopPointerSense`; the log gets counts and times only, never a position or a word.

import { logToFile } from "./logger";
import {
  ANALYSIS_EDGE, dwells, feed, forget, moved, newTracker, samples, stats, toGray,
  type Tracker,
} from "./pointerTrack";
import {
  POINTER_INTERVAL_MAX_MS, POINTER_INTERVAL_MS, memoryPace, screenReadingWorks, setFrameListener, setPace, setTurnListener,
} from "./screenReading";
import {
  FALLBACK_END_MS, FALLBACK_WINDOW_MS, forgetPieces, newPieces, noteLine, prunePieces, speechWindow,
  type Pieces, type SpeechWindow,
} from "./speechWindow";
import type { TranscriptSegment } from "./types";
import { useConfigStore } from "../stores/configStore";
import { useTranscriptStore } from "../stores/transcriptStore";

type PointerSenseConfig = Pick<ReturnType<typeof useConfigStore.getState>, "pointerSense" | "screenReading" | "spokenRequests" | "llmProvider">;

/** Whether the pointer preview may run: its toggle, the two previews it builds on, and an answer model that reads pictures. */
export function pointerSenseOn(c: PointerSenseConfig = useConfigStore.getState()): boolean {
  return c.pointerSense === true && c.screenReading && c.spokenRequests && screenReadingWorks(c.llmProvider);
}

// ---------------------------------------------------------------- the brake

/** The analysis takes no more than this share of the time. */
export const ANALYSIS_SHARE = 0.05;
/** The capture takes no more than this share of the time. */
export const CAPTURE_SHARE = 0.125;
/** The pace is worked out on the mean of this many turns. */
export const PACE_TURNS = 5;
const PACE_STEP_MS = 500;

/**
 * The pace of the screen memory for a capture and an analysis that take this long: the fastest at
 * which both stay within their share, in steps of half a second, never slower than the plain memory.
 */
export function paceFor(captureMs: number, analysisMs: number): number {
  if (!Number.isFinite(captureMs) || !Number.isFinite(analysisMs)) return POINTER_INTERVAL_MAX_MS;
  const needed = Math.max(POINTER_INTERVAL_MS, analysisMs / ANALYSIS_SHARE, captureMs / CAPTURE_SHARE);
  // A hair less before rounding up: 50 / 0.05 must not land on the next step for a rounding error.
  const stepped = Math.ceil((needed - 1e-6) / PACE_STEP_MS) * PACE_STEP_MS;
  return Math.min(POINTER_INTERVAL_MAX_MS, Math.max(POINTER_INTERVAL_MS, stepped));
}

// ---------------------------------------------------------------- state (memory only)

/** How long the scene of an analysed picture is remembered (longer than any picture is kept). */
const SCENES_KEEP_MS = 30_000;
/** Lines already there when the preview starts were said before it: they count as arrived this long ago. */
const OLD_LINE_MS = 60_000;

let tracker: Tracker | null = null;
let pieces: Pieces | null = null;
let unsubscribe: (() => void) | null = null;
let scenes: Array<{ at: number; scene: number }> = [];
let lastFedAt = -Infinity;
let canvas: HTMLCanvasElement | null = null;
let captureRuns: number[] = [];
let analysisRuns: number[] = [];

// ---------------------------------------------------------------- the log (counts and times only)

/** One line of counts goes to the log this often: never one for each picture. */
export const LOG_EVERY_MS = 60_000;
/** The rule and the request ask about the same sentence one after the other: one line for both. */
export const REQUEST_LOG_GAP_MS = 10_000;
/** No more measures than this are kept for one line (a minute at the fastest pace, with room). */
const MINUTE_MOST = 120;

let minuteFrom = 0;
let minuteCapture: number[] = [];
let minuteAnalysis: number[] = [];
let lastRequest: { key: string; at: number } | null = null;

const whole = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0);
function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * The line of the minute: the pictures taken in it and what they cost, then what the tracker has
 * seen since it started (scenes, tracks born and lost) and the zones it holds as moving by
 * themselves now. Written from the turn of the memory: no timer of its own.
 */
function logMinute(now: number): void {
  if (!tracker || now - minuteFrom < LOG_EVERY_MS) return;
  try {
    const seen = stats(tracker);
    const cost = minuteCapture.length > 0
      ? `, analysis median ${whole(median(minuteAnalysis))} ms max ${whole(Math.max(...minuteAnalysis))} ms, capture median ${whole(median(minuteCapture))} ms`
      : "";
    logToFile(
      "info",
      "pointer",
      `frames ${minuteCapture.length}${cost}, scenes ${whole(seen.scenes)}, tracks born ${whole(seen.born)} lost ${whole(seen.lost)}, live cells ${whole(seen.liveCells)}`,
    );
  } catch {
    // The log is never in the way.
  }
  minuteFrom = now;
  minuteCapture = [];
  minuteAnalysis = [];
}

/**
 * The line of a request: how long the window is and whether the line was known, how many samples
 * and stops fell in it, how many stops are kept, how long the main one lasted, whether the pointer
 * moved. `how` is "press" when the window reaches the press. Never a position, never a word.
 */
function logRequest(
  how: "auto" | "press",
  segmentId: string | undefined,
  sentence: string | undefined,
  now: number,
  seen: { window: SpeechWindow; samples: number; dwells: number; marks: number; mainMs: number; moved: boolean },
): void {
  try {
    const key = `${how}|${segmentId ?? ""}|${sentence?.length ?? 0}`;
    const again = how === "auto" && lastRequest !== null && lastRequest.key === key && Math.abs(now - lastRequest.at) < REQUEST_LOG_GAP_MS;
    if (again) return;
    lastRequest = { key, at: now };
    logToFile(
      "info",
      "pointer",
      `request ${how}: window ${whole(seen.window.to - seen.window.from)} ms ${seen.window.known ? "known" : "fallback"}, `
        + `samples ${whole(seen.samples)}, dwells ${whole(seen.dwells)}, marks ${whole(seen.marks)}, main ${whole(seen.mainMs)} ms, `
        + `moved ${seen.moved ? "yes" : "no"}`,
    );
  } catch {
    // The log is never in the way.
  }
}

function countSamples(t: Tracker, from: number, to: number): number {
  try {
    let count = 0;
    for (const sample of samples(t)) if (sample.at >= from && sample.at <= to) count += 1;
    return count;
  } catch {
    return 0;
  }
}

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const theirs = (segment: TranscriptSegment) => segment.is_final && (segment.speaker === "Them" || segment.speaker === "Interviewer");

/** Whether the preview's tracker is running (between `startPointerSense` and `stopPointerSense`). */
export function pointerSenseRunning(): boolean {
  return tracker !== null;
}

/** The scene of the picture taken at `at`, if it was analysed. */
export function frameScene(at: number): number | undefined {
  for (let i = scenes.length - 1; i >= 0; i--) if (scenes[i].at === at) return scenes[i].scene;
  return undefined;
}

// ---------------------------------------------------------------- the analysis (browser only)

/** Width and height written in the header of a PNG; null when it is not one. */
function pngSize(png: ArrayBuffer): { width: number; height: number } | null {
  if (png.byteLength < 24) return null;
  const view = new DataView(png);
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(12) !== 0x49484452) return null;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

/**
 * One picture of the screen for the tracker: reduced by the browser to `ANALYSIS_EDGE`, turned to
 * grey and fed. Remembers the scene of the picture. Any failure skips the picture: never rejects.
 */
export async function analyse(png: ArrayBuffer, at: number): Promise<void> {
  const mine = tracker;
  if (!mine || !Number.isFinite(at)) return;
  let bitmap: ImageBitmap | null = null;
  try {
    if (typeof createImageBitmap !== "function" || typeof document === "undefined") return;
    const size = pngSize(png);
    // The longest side comes down to the analysis size; a smaller picture stays as it is.
    const resize: ImageBitmapOptions = !size || Math.max(size.width, size.height) <= ANALYSIS_EDGE
      ? {}
      : size.width >= size.height
        ? { resizeWidth: ANALYSIS_EDGE, resizeQuality: "medium" }
        : { resizeHeight: ANALYSIS_EDGE, resizeQuality: "medium" };
    bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }), resize);
    // Stopped, or a newer picture went in, while this one was being decoded.
    if (mine !== tracker || at <= lastFedAt) return;
    if (!(bitmap.width > 0 && bitmap.height > 0)) return;
    // Where the browser did not reduce it, the canvas does.
    const scale = Math.min(1, ANALYSIS_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    canvas ??= document.createElement("canvas");
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const pen = canvas.getContext("2d", { willReadFrequently: true });
    if (!pen) return;
    pen.drawImage(bitmap, 0, 0, width, height);
    const gray = toGray(pen.getImageData(0, 0, width, height).data, width, height);
    const scene = feed(mine, gray, at);
    lastFedAt = at;
    scenes.push({ at, scene });
    while (scenes.length > 0 && at - scenes[0].at > SCENES_KEEP_MS) scenes.shift();
  } catch {
    // This picture is skipped.
  } finally {
    try {
      bitmap?.close?.();
    } catch {
      // Nothing to release.
    }
  }
}

/** Each picture of the faster memory: analysed, timed, and the pace set by what the last turns cost. */
async function onFrame(png: ArrayBuffer, at: number, captureMs: number): Promise<void> {
  const mine = tracker;
  if (!mine) return;
  const started = Date.now();
  await analyse(png, at);
  if (mine !== tracker) return;
  const analysisMs = Math.max(0, Date.now() - started);
  captureRuns = [...captureRuns, Math.max(0, captureMs)].slice(-PACE_TURNS);
  analysisRuns = [...analysisRuns, analysisMs].slice(-PACE_TURNS);
  if (minuteCapture.length < MINUTE_MOST) {
    minuteCapture.push(Math.max(0, captureMs));
    minuteAnalysis.push(analysisMs);
  }
  const capture = mean(captureRuns);
  const analysis = mean(analysisRuns);
  const next = paceFor(capture, analysis);
  if (next === memoryPace()) return;
  setPace(next);
  logToFile("info", "pointer", `pace ${next} ms (capture ${Math.round(capture)} ms, analysis ${Math.round(analysis)} ms)`);
}

/** Each turn of the faster memory: what is too old is forgotten also while nobody speaks. */
function onTurn(now: number): void {
  if (pieces) prunePieces(pieces, now);
  logMinute(now);
}

// ---------------------------------------------------------------- life cycle

/** Starts following: a new tracker, the lines of the other party noted from now on, each picture analysed. */
export function startPointerSense(): void {
  stopPointerSense();
  const mine = newTracker();
  const lines = newPieces();
  tracker = mine;
  pieces = lines;
  const now = Date.now();
  minuteFrom = now;
  // What is already there was not said now: when such a line grows, only the new part is a piece.
  for (const segment of useTranscriptStore.getState().segments) {
    if (theirs(segment)) noteLine(lines, segment.id, segment.text, now - OLD_LINE_MS);
  }
  unsubscribe = useTranscriptStore.subscribe((state, previous) => {
    if (state.segments === previous.segments) return;
    const before = new Set(previous.segments);
    const at = Date.now();
    for (const segment of state.segments) {
      if (!before.has(segment) && theirs(segment)) noteLine(lines, segment.id, segment.text, at);
    }
  });
  setFrameListener(onFrame);
  setTurnListener(onTurn);
}

/** Stops following and forgets everything: the track, the lines, the grey copy, the measures. The pace goes back. */
export function stopPointerSense(): void {
  if (unsubscribe) unsubscribe();
  unsubscribe = null;
  if (tracker) {
    forget(tracker);
    setFrameListener(null);
    setTurnListener(null);
    setPace(POINTER_INTERVAL_MS);
  }
  tracker = null;
  if (pieces) forgetPieces(pieces);
  pieces = null;
  scenes = [];
  lastFedAt = -Infinity;
  if (canvas) canvas.width = canvas.height = 0;
  canvas = null;
  captureRuns = [];
  analysisRuns = [];
  minuteFrom = 0;
  minuteCapture = [];
  minuteAnalysis = [];
  lastRequest = null;
}

// ---------------------------------------------------------------- which stops go with a sentence

/** A stop that began long before the sentence is a parked pointer, not a pointing one. */
export const ARRIVE_BEFORE_MS = 8000;
export const MAX_CIRCLES = 3;
/** Two stops this close in length are as long as each other: the later one is the main one. */
export const MAIN_TIE_MS = 500;
/** Movement counts from this long before the sentence. */
export const MOVED_BEFORE_MS = 2000;

/**
 * Where the pointer stopped while a sentence was being said. `marks` are the stops in order of
 * time (`x`, `y` fractions of the screen, `at` the middle of the stop within the window), `main`
 * the index of the longest (-1 without stops), `moved` whether the pointer moved at all.
 */
export interface Pointing {
  marks: Array<{ x: number; y: number; at: number; scene: number }>;
  main: number;
  moved: boolean;
  window: SpeechWindow;
}

/**
 * The stops of the pointer that go with `sentence` of the line `segmentId`. With `until` (a press)
 * the window reaches that moment: whoever presses may still be pointing. Never throws; without a
 * running tracker, or in any doubt, there are no marks and no movement.
 */
export function pointingFor(segmentId: string | undefined, sentence: string | undefined, now: number, until?: number): Pointing {
  const none = (window: SpeechWindow): Pointing => ({ marks: [], main: -1, moved: false, window });
  const unknown: SpeechWindow = { from: now - FALLBACK_WINDOW_MS, to: now - FALLBACK_END_MS, known: false };
  if (!tracker || !pieces) return none(unknown);
  let window = unknown;
  try {
    const said = speechWindow(pieces, segmentId, sentence, now);
    window = until !== undefined && Number.isFinite(until) ? { ...said, to: Math.max(until, said.from) } : said;
    const within = (rest: { from: number; to: number }) => Math.min(rest.to, window.to) - Math.max(rest.from, window.from);
    const found = dwells(tracker, window.from, window.to);
    let rests = found.filter((rest) => rest.arrivedAt >= window.from - ARRIVE_BEFORE_MS);
    if (rests.length > MAX_CIRCLES) {
      rests = [...rests].sort((a, b) => within(b) - within(a)).slice(0, MAX_CIRCLES).sort((a, b) => a.from - b.from);
    }
    const longest = Math.max(...rests.map(within));
    let main = -1;
    rests.forEach((rest, index) => {
      if (within(rest) >= longest - MAIN_TIE_MS) main = index;
    });
    const pointing: Pointing = {
      marks: rests.map((rest) => ({
        x: rest.x,
        y: rest.y,
        at: (Math.max(rest.from, window.from) + Math.min(rest.to, window.to)) / 2,
        scene: rest.scene,
      })),
      main,
      moved: moved(tracker, window.from - MOVED_BEFORE_MS, window.to),
      window,
    };
    logRequest(until !== undefined && Number.isFinite(until) ? "press" : "auto", segmentId, sentence, now, {
      window,
      samples: countSamples(tracker, window.from, window.to),
      dwells: found.length,
      marks: rests.length,
      mainMs: main >= 0 ? within(rests[main]) : 0,
      moved: pointing.moved,
    });
    return pointing;
  } catch {
    return none(window);
  }
}
