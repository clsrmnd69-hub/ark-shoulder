// Where the pointer of whoever shares their screen is, worked out from pictures of the screen alone:
// a small, contrasted spot that MOVES between two pictures. Pure numbers: this file knows no React,
// no Tauri and no canvas, and keeps no picture beyond the last two grey copies it compares.
//
// When in doubt there is no position: a spot counts as the pointer only if it left one place and
// arrived at another. Whatever changes in place (video thumbnails, captions, a blinking caret, a
// clock) becomes a "live" zone and is left out.
//
// The thresholds are starting values, not tuned on a real call.

/** Longest side of the grey copy the tracker works on. */
export const ANALYSIS_EDGE = 800;

/** Difference in luminance for a pixel to count as changed. */
export const PIXEL_DELTA = 22;
/** A pointer spot has at least one pixel that changes this much. */
export const STRONG_DELTA = 45;
/** Fewest changed pixels of a pointer spot (counted per spot, not per cell). */
export const POINTER_MIN_PIXELS = 3;
/** Longest side of the rectangle of a pointer spot. */
export const POINTER_MAX_PX = 14;
/** A small spot this close to a large one is its fringe: left out. */
export const BIG_MARGIN_PX = 8;
/** More candidates than this in one pair of pictures: no decision. */
export const MAX_CANDIDATES = 4;
/** Side of the cells of the live-zone map and of the scene change. */
export const CELL_PX = 16;
/** Changed pixels for a cell to be active. */
export const CELL_MIN_PIXELS = 6;
/** Share of active cells (outside the live zones) from which the scene has changed. */
export const SCENE_CELLS = 0.10;
/** Or: this many separate large spots in one pair. */
export const SCENE_BLOBS = 12;
/** A cell active in LIVE_HITS of the last LIVE_WINDOW pairs is live. */
export const LIVE_HITS = 4;
export const LIVE_WINDOW = 12;
/** How long a cell stays live after it last reached that count. */
export const LIVE_TTL_MS = 60_000;
/** A spot within this radius of the known position is about the pointer. */
export const NEAR_PX = 10;
/** Margin of the "object on a background" test. */
export const OBJECT_MARGIN = 12;
/** Smallest move (fraction of the longest side) for two samples to be a movement. */
export const MOVE_MIN = 0.015;
/** Side of the box (fraction of the longest side) inside which samples are one rest. */
export const DWELL_BOX = 0.04;
/** Shortest rest. */
export const DWELL_MIN_MS = 800;
/** Two rests closer than this (fraction of the longest side), in the same scene, are one. */
export const DWELL_MERGE = 0.05;
/** A pointer that has not stirred for longer than this is no longer a known position. */
export const STILL_MAX_MS = 20_000;
/** A gap between two analysed pictures longer than this ends the known position. */
export const BLIND_MAX_MS = 4000;
/** How long the samples (numbers only) are kept. */
export const TRACK_KEEP_MS = 90_000;

/** A picture in luminance, 0..255, row by row. */
export interface Gray { width: number; height: number; data: Uint8Array }
/** The pointer at a moment: `x`, `y` are fractions (0..1) of the width and of the height. */
export interface Sample { at: number; x: number; y: number; scene: number }
/** The pointer resting in one place from `from` to `to`; `arrivedAt` is when it got there. */
export interface Dwell { from: number; to: number; x: number; y: number; scene: number; arrivedAt: number }
/** A group of changed pixels: its rectangle (inclusive) and the indexes of its pixels. */
export interface Blob { x0: number; y0: number; x1: number; y1: number; pixels: ArrayLike<number> }
/** Counts only: nothing here says where anything is. */
export interface TrackerStats { frames: number; scenes: number; born: number; lost: number; samples: number; liveCells: number; present: boolean }
/** Opaque: only the functions of this file read it. */
export interface Tracker { readonly state: object }

interface Spot extends Blob { count: number; strong: boolean; cx: number; cy: number }
/** A sample with its place in units of the longest side, so distances do not depend on the shape of the screen. */
interface Kept extends Sample { ux: number; uy: number }

interface State {
  prev: Gray | null;
  prev2: Gray | null;
  lastAt: number;
  scene: number;
  cols: number;
  rows: number;
  /** Per cell: one bit per pair of pictures, the newest lowest. */
  history: Uint16Array;
  liveUntil: Float64Array;
  /** The known position, in pixels of the grey copy; `activeAt` is when something last stirred there. */
  track: { x: number; y: number; activeAt: number } | null;
  /** The candidates of the pair before this one. */
  candidates: Spot[];
  kept: Kept[];
  frames: number;
  born: number;
  lost: number;
  // Working buffers, as large as the picture.
  mask: Uint8Array;
  grown: Uint8Array;
  stack: Int32Array;
  counts: Uint16Array;
  zone: Uint8Array;
  exempt: Uint8Array;
}

const HISTORY_BITS = (1 << LIVE_WINDOW) - 1;
const EMPTY8 = new Uint8Array(0);

function blank(): State {
  return {
    prev: null, prev2: null, lastAt: 0, scene: 0, cols: 0, rows: 0,
    history: new Uint16Array(0), liveUntil: new Float64Array(0),
    track: null, candidates: [], kept: [], frames: 0, born: 0, lost: 0,
    mask: EMPTY8, grown: EMPTY8, stack: new Int32Array(0), counts: new Uint16Array(0), zone: EMPTY8, exempt: EMPTY8,
  };
}

const stateOf = (t: Tracker) => t.state as State;

/** Luminance of an RGBA picture. */
export function toGray(rgba: Uint8ClampedArray, width: number, height: number): Gray {
  const data = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) {
    data[i] = (77 * rgba[p] + 150 * rgba[p + 1] + 29 * rgba[p + 2]) >> 8;
  }
  return { width, height, data };
}

export function newTracker(): Tracker {
  return { state: blank() };
}

/** Forgets everything: pictures, position, samples, live zones. */
export function forget(t: Tracker): void {
  Object.assign(stateOf(t), blank());
}

export function samples(t: Tracker): readonly Sample[] {
  return stateOf(t).kept;
}

export function stats(t: Tracker): TrackerStats {
  const s = stateOf(t);
  let liveCells = 0;
  for (let c = 0; c < s.liveUntil.length; c++) if (s.liveUntil[c] > s.lastAt) liveCells++;
  return { frames: s.frames, scenes: s.frames > 0 ? s.scene + 1 : 0, born: s.born, lost: s.lost, samples: s.kept.length, liveCells, present: s.track !== null };
}

// ---------------------------------------------------------------- shape

const ringClamp = (v: number, max: number) => (v < 0 ? 0 : v > max ? max : v);

/** The median of the frame of pixels, 2 wide, around the blob's rectangle grown by 1; -1 when there is none. */
function ringMedian(g: Gray, blob: Blob): number {
  const inX0 = blob.x0 - 1, inY0 = blob.y0 - 1, inX1 = blob.x1 + 1, inY1 = blob.y1 + 1;
  const x0 = ringClamp(inX0 - 2, g.width - 1), x1 = ringClamp(inX1 + 2, g.width - 1);
  const y0 = ringClamp(inY0 - 2, g.height - 1), y1 = ringClamp(inY1 + 2, g.height - 1);
  const histogram = new Uint16Array(256);
  let n = 0;
  for (let y = y0; y <= y1; y++) {
    const inRow = y >= inY0 && y <= inY1;
    for (let x = x0; x <= x1; x++) {
      if (inRow && x >= inX0 && x <= inX1) continue;
      histogram[g.data[y * g.width + x]]++;
      n++;
    }
  }
  if (n === 0) return -1;
  let seen = 0;
  for (let v = 0; v < 256; v++) {
    seen += histogram[v];
    if (seen * 2 >= n) return v;
  }
  return 255;
}

/** How far, on average, the blob's pixels are from the background around it. */
function standsOut(g: Gray, blob: Blob): number {
  const median = ringMedian(g, blob);
  if (median < 0 || blob.pixels.length === 0) return -1;
  let sum = 0;
  for (let i = 0; i < blob.pixels.length; i++) sum += Math.abs(g.data[blob.pixels[i]] - median);
  return sum / blob.pixels.length;
}

/**
 * In which of two pictures the blob is a small object lying on the background ("after": it arrived;
 * "before": it left). "unclear" when neither stands out from the other by OBJECT_MARGIN (dense text,
 * a striped background).
 */
export function objectSide(before: Gray, after: Gray, blob: Blob): "before" | "after" | "unclear" {
  const was = standsOut(before, blob);
  const is = standsOut(after, blob);
  if (was < 0 || is < 0) return "unclear";
  if (is - was > OBJECT_MARGIN) return "after";
  if (was - is > OBJECT_MARGIN) return "before";
  return "unclear";
}

/** Whether the blob's rectangle is the same in the two pictures (mean difference under half PIXEL_DELTA). */
export function restored(a: Gray, b: Gray, blob: Blob): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  let sum = 0;
  let n = 0;
  for (let y = blob.y0; y <= blob.y1; y++) {
    for (let x = blob.x0; x <= blob.x1; x++) {
      const i = y * a.width + x;
      sum += Math.abs(a.data[i] - b.data[i]);
      n++;
    }
  }
  return n > 0 && sum / n < PIXEL_DELTA / 2;
}

// ---------------------------------------------------------------- one pair of pictures

const distance = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);

function resize(s: State, width: number, height: number) {
  const pixels = width * height;
  s.cols = Math.ceil(width / CELL_PX);
  s.rows = Math.ceil(height / CELL_PX);
  const cells = s.cols * s.rows;
  s.history = new Uint16Array(cells);
  s.liveUntil = new Float64Array(cells);
  s.counts = new Uint16Array(cells);
  s.zone = new Uint8Array(cells);
  s.exempt = new Uint8Array(cells);
  s.mask = new Uint8Array(pixels);
  s.grown = new Uint8Array(pixels);
  s.stack = new Int32Array(pixels);
}

/** The changed pixels of the pair (1, or 2 when strongly changed) and how many fall in each cell. */
function difference(s: State, before: Gray, now: Gray): number {
  const { mask, counts, cols } = s;
  const width = now.width;
  counts.fill(0);
  let changed = 0;
  for (let y = 0, i = 0; y < now.height; y++) {
    const row = Math.floor(y / CELL_PX) * cols;
    for (let x = 0; x < width; x++, i++) {
      const d = Math.abs(now.data[i] - before.data[i]);
      if (d >= PIXEL_DELTA) {
        mask[i] = d >= STRONG_DELTA ? 2 : 1;
        counts[row + Math.floor(x / CELL_PX)]++;
        changed++;
      } else {
        mask[i] = 0;
      }
    }
  }
  return changed;
}

/** Groups of changed pixels: 8-connected after growing the mask by one pixel. */
function spotsOf(s: State, width: number, height: number): Spot[] {
  const { mask, grown, stack } = s;
  grown.fill(0);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      if (mask[i] === 0) continue;
      const y0 = y > 0 ? y - 1 : y, y1 = y < height - 1 ? y + 1 : y;
      const x0 = x > 0 ? x - 1 : x, x1 = x < width - 1 ? x + 1 : x;
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) grown[yy * width + xx] = 1;
    }
  }
  const found: Spot[] = [];
  // A spot with more pixels than this is large whatever its shape: its pixels are not listed.
  const listed = POINTER_MAX_PX * POINTER_MAX_PX;
  for (let start = 0; start < grown.length; start++) {
    if (grown[start] !== 1) continue;
    let top = 0;
    stack[top++] = start;
    grown[start] = 2;
    let x0 = width, y0 = height, x1 = -1, y1 = -1, count = 0, strong = false;
    const pixels: number[] = [];
    while (top > 0) {
      const i = stack[--top];
      const x = i % width;
      const y = (i - x) / width;
      if (mask[i] !== 0) {
        count++;
        if (mask[i] === 2) strong = true;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (count <= listed) pixels.push(i);
      }
      const ya = y > 0 ? y - 1 : y, yb = y < height - 1 ? y + 1 : y;
      const xa = x > 0 ? x - 1 : x, xb = x < width - 1 ? x + 1 : x;
      for (let yy = ya; yy <= yb; yy++) {
        for (let xx = xa; xx <= xb; xx++) {
          const j = yy * width + xx;
          if (grown[j] === 1) {
            grown[j] = 2;
            stack[top++] = j;
          }
        }
      }
    }
    found.push({ x0, y0, x1, y1, count, strong, pixels, cx: (x0 + x1 + 1) / 2, cy: (y0 + y1 + 1) / 2 });
  }
  return found;
}

type Kind = "small" | "crumb" | "big";

function kindOf(spot: Spot): Kind {
  if (spot.count < POINTER_MIN_PIXELS || !spot.strong) return "crumb";
  const fits = spot.x1 - spot.x0 + 1 <= POINTER_MAX_PX && spot.y1 - spot.y0 + 1 <= POINTER_MAX_PX;
  return fits ? "small" : "big";
}

/** The gap between two rectangles (0 when they touch or overlap). */
function gap(a: Blob, b: Blob): number {
  const dx = Math.max(0, a.x0 - b.x1 - 1, b.x0 - a.x1 - 1);
  const dy = Math.max(0, a.y0 - b.y1 - 1, b.y0 - a.y1 - 1);
  return Math.max(dx, dy);
}

const cellRange = (a: number, b: number) => [Math.floor(a / CELL_PX), Math.floor(b / CELL_PX)] as const;

/** Whether any cell under the spot's rectangle is marked in `cells`. */
function touches(s: State, spot: Blob, cells: Uint8Array): boolean {
  const [cx0, cx1] = cellRange(spot.x0, spot.x1);
  const [cy0, cy1] = cellRange(spot.y0, spot.y1);
  for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) if (cells[cy * s.cols + cx]) return true;
  return false;
}

function mark(s: State, spot: Blob, cells: Uint8Array) {
  const [cx0, cx1] = cellRange(spot.x0, spot.x1);
  const [cy0, cy1] = cellRange(spot.y0, spot.y1);
  for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) cells[cy * s.cols + cx] = 1;
}

/** The live zones at `at`: live cells and their eight neighbours. Returns how many cells they take. */
function zones(s: State, at: number): number {
  const { zone, liveUntil, cols, rows } = s;
  zone.fill(0);
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      if (liveUntil[cy * cols + cx] <= at) continue;
      for (let yy = Math.max(0, cy - 1); yy <= Math.min(rows - 1, cy + 1); yy++) {
        for (let xx = Math.max(0, cx - 1); xx <= Math.min(cols - 1, cx + 1); xx++) zone[yy * cols + xx] = 1;
      }
    }
  }
  let taken = 0;
  for (let c = 0; c < zone.length; c++) taken += zone[c];
  return taken;
}

function union(spots: Spot[]): Spot {
  if (spots.length === 1) return spots[0];
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, count = 0;
  const pixels: number[] = [];
  for (const spot of spots) {
    x0 = Math.min(x0, spot.x0);
    y0 = Math.min(y0, spot.y0);
    x1 = Math.max(x1, spot.x1);
    y1 = Math.max(y1, spot.y1);
    count += spot.count;
    for (let i = 0; i < spot.pixels.length; i++) pixels.push(spot.pixels[i]);
  }
  return { x0, y0, x1, y1, count, strong: true, pixels, cx: (x0 + x1 + 1) / 2, cy: (y0 + y1 + 1) / 2 };
}

function lose(s: State) {
  if (s.track) s.lost += 1;
  s.track = null;
}

function sample(s: State, at: number, x: number, y: number, g: Gray) {
  const long = Math.max(g.width, g.height);
  s.kept.push({ at, x: x / g.width, y: y / g.height, scene: s.scene, ux: x / long, uy: y / long });
}

/** Step 6 with a known position: where the pointer is now, or that it is no longer seen. */
function follow(s: State, before: Gray, now: Gray, at: number, candidates: Spot[], bigs: Spot[], unseen: Spot[]) {
  const track = s.track!;
  const near = (spot: Spot) => distance(spot.cx, spot.cy, track.x, track.y) <= NEAR_PX;
  const cell = Math.floor(track.y / CELL_PX) * s.cols + Math.floor(track.x / CELL_PX);
  // Something large or a live zone covers the place, or something stirs there that cannot be told
  // from a large spot's fringe or a live zone: the pointer is no longer seen.
  const covered = bigs.some((big) =>
    track.x >= big.x0 - BIG_MARGIN_PX && track.x <= big.x1 + 1 + BIG_MARGIN_PX
    && track.y >= big.y0 - BIG_MARGIN_PX && track.y <= big.y1 + 1 + BIG_MARGIN_PX);
  if (covered || s.zone[cell] === 1 || unseen.some(near)) return lose(s);

  const close = candidates.filter(near);
  const far = candidates.filter((spot) => !near(spot));
  if (close.length === 0) {
    // Nothing stirs where the pointer is: it is still there. What changes elsewhere is not the pointer
    // (it does not split in two). A pointer still for too long is no longer pointing.
    if (at - track.activeAt > STILL_MAX_MS) lose(s);
    return;
  }
  if (far.length === 0) {
    const all = union(close);
    // It left without arriving anywhere (out of the shared screen, hidden).
    if (objectSide(before, now, all) === "before") return lose(s);
    // A small move, or a wobble around the same place.
    s.track = { x: all.cx, y: all.cy, activeAt: at };
    for (const spot of close) mark(s, spot, s.exempt);
    return;
  }
  const arrivals = far.filter((spot) => objectSide(before, now, spot) === "after");
  // It left and did not arrive, or may have arrived in more than one place.
  if (arrivals.length !== 1) return lose(s);
  s.track = { x: arrivals[0].cx, y: arrivals[0].cy, activeAt: at };
  for (const spot of close) mark(s, spot, s.exempt);
  mark(s, arrivals[0], s.exempt);
}

/** Step 6 with no known position: a position is born only from a spot that moved. */
function findBirth(s: State, before: Gray, now: Gray, at: number, candidates: Spot[]) {
  const born = (from: Spot, to: Spot) => {
    s.track = { x: to.cx, y: to.cy, activeAt: at };
    s.born += 1;
    mark(s, from, s.exempt);
    mark(s, to, s.exempt);
  };
  if (candidates.length < 2) return;
  // Chain: a spot that arrived in the pair before and has now left its place as it was.
  const earlier = s.prev2;
  const chained = earlier === null ? [] : candidates.filter((spot) =>
    s.candidates.some((old) => distance(spot.cx, spot.cy, old.cx, old.cy) <= NEAR_PX) && restored(earlier, now, spot));
  if (chained.length === 1) {
    const arrivals = candidates.filter((spot) => spot !== chained[0] && objectSide(before, now, spot) === "after");
    if (arrivals.length !== 1) return;
    // It was at the place it left when the picture before was taken.
    sample(s, s.lastAt, chained[0].cx, chained[0].cy, now);
    born(chained[0], arrivals[0]);
    return;
  }
  if (chained.length > 1 || candidates.length !== 2) return;
  // Pair: exactly two spots, one left and the other arrived, far enough apart.
  const [a, b] = candidates;
  const sideA = objectSide(before, now, a);
  const sideB = objectSide(before, now, b);
  const moved = distance(a.cx, a.cy, b.cx, b.cy) >= MOVE_MIN * Math.max(now.width, now.height);
  if (!moved) return;
  if (sideA === "before" && sideB === "after") born(a, b);
  else if (sideA === "after" && sideB === "before") born(b, a);
}

function step(s: State, gray: Gray, at: number) {
  s.frames += 1;
  const before = s.prev;
  // Step 0: the first picture is only kept.
  if (before === null) {
    resize(s, gray.width, gray.height);
    return;
  }
  // A stretch nobody looked at: the position is not carried across it.
  if (at - s.lastAt > BLIND_MAX_MS) {
    lose(s);
    s.candidates = [];
  }
  // Step 1: another screen.
  if (gray.width !== before.width || gray.height !== before.height) {
    s.scene += 1;
    lose(s);
    s.candidates = [];
    s.prev = null;
    resize(s, gray.width, gray.height);
    return;
  }
  // Steps 2 and 4: what changed, and whether it is a new scene.
  difference(s, before, gray);
  const taken = zones(s, at);
  const outside = s.zone.length - taken;
  let active = 0;
  for (let c = 0; c < s.counts.length; c++) if (s.counts[c] >= CELL_MIN_PIXELS && s.zone[c] === 0) active++;
  // Step 3.
  const sceneByCells = outside > 0 && active >= SCENE_CELLS * outside;
  const spots = sceneByCells ? [] : spotsOf(s, gray.width, gray.height);
  const bigs = spots.filter((spot) => kindOf(spot) === "big");
  if (sceneByCells || bigs.length >= SCENE_BLOBS) {
    // The live zones stay: the thumbnails do not move.
    s.scene += 1;
    lose(s);
    s.candidates = [];
    return;
  }
  // Step 5.
  const smalls = spots.filter((spot) => kindOf(spot) === "small");
  const candidates: Spot[] = [];
  const unseen: Spot[] = [];
  for (const spot of smalls) {
    const fringe = touches(s, spot, s.zone) || bigs.some((big) => gap(spot, big) < BIG_MARGIN_PX);
    (fringe ? unseen : candidates).push(spot);
  }
  s.exempt.fill(0);
  if (candidates.length > MAX_CANDIDATES) {
    lose(s);
    s.candidates = [];
  } else {
    // Step 6.
    if (s.track) follow(s, before, gray, at, candidates, bigs, unseen);
    else findBirth(s, before, gray, at, candidates);
    s.candidates = candidates;
  }
  // Step 7: what is active feeds the live zones, except what was the pointer.
  for (let c = 0; c < s.history.length; c++) {
    const bit = s.counts[c] >= CELL_MIN_PIXELS && s.exempt[c] === 0 ? 1 : 0;
    const history = ((s.history[c] << 1) | bit) & HISTORY_BITS;
    s.history[c] = history;
    let hits = 0;
    for (let h = history; h !== 0; h &= h - 1) hits++;
    if (hits >= LIVE_HITS) s.liveUntil[c] = at + LIVE_TTL_MS;
  }
  // Step 8.
  if (s.track) sample(s, at, s.track.x, s.track.y, gray);
}

/** A new picture, taken at `at`. Never throws. Returns the number of the scene the picture belongs to. */
export function feed(t: Tracker, gray: Gray, at: number): number {
  const s = stateOf(t);
  try {
    if (gray.width > 0 && gray.height > 0 && gray.data.length === gray.width * gray.height) {
      step(s, gray, at);
      s.prev2 = s.prev;
      s.prev = gray;
      s.lastAt = at;
      const oldest = at - TRACK_KEEP_MS;
      if (s.kept.length > 0 && s.kept[0].at < oldest) s.kept = s.kept.filter((kept) => kept.at >= oldest);
    }
  } catch {
    // A picture that cannot be worked on: the position is not trusted any more.
    lose(s);
    s.candidates = [];
  }
  return s.scene;
}

// ---------------------------------------------------------------- rests and movement

interface Rest extends Dwell { ux: number; uy: number; n: number }

/** Every rest in the samples, oldest first: consecutive samples of one scene, with no blind gap, inside one small box. */
function rests(kept: readonly Kept[]): Rest[] {
  const found: Rest[] = [];
  let from = 0;
  let minX = 0, maxX = 0, minY = 0, maxY = 0;
  const close = (to: number) => {
    const first = kept[from], last = kept[to];
    if (last.at - first.at < DWELL_MIN_MS) return;
    let x = 0, y = 0, ux = 0, uy = 0;
    const n = to - from + 1;
    for (let i = from; i <= to; i++) {
      x += kept[i].x;
      y += kept[i].y;
      ux += kept[i].ux;
      uy += kept[i].uy;
    }
    found.push({ from: first.at, to: last.at, x: x / n, y: y / n, scene: first.scene, arrivedAt: first.at, ux: ux / n, uy: uy / n, n });
  };
  const open = (i: number) => {
    from = i;
    minX = maxX = kept[i].ux;
    minY = maxY = kept[i].uy;
  };
  if (kept.length > 0) open(0);
  for (let i = 1; i < kept.length; i++) {
    const k = kept[i];
    const fits = k.scene === kept[from].scene
      && k.at - kept[i - 1].at <= BLIND_MAX_MS
      && Math.max(maxX, k.ux) - Math.min(minX, k.ux) <= DWELL_BOX
      && Math.max(maxY, k.uy) - Math.min(minY, k.uy) <= DWELL_BOX;
    if (!fits) {
      close(i - 1);
      open(i);
      continue;
    }
    minX = Math.min(minX, k.ux);
    maxX = Math.max(maxX, k.ux);
    minY = Math.min(minY, k.uy);
    maxY = Math.max(maxY, k.uy);
  }
  if (kept.length > 0) close(kept.length - 1);
  return found;
}

/** The rests that overlap `[from, to]`, oldest first; two next to each other in the same place and scene are one. */
export function dwells(t: Tracker, from: number, to: number): Dwell[] {
  const merged: Rest[] = [];
  for (const rest of rests(stateOf(t).kept)) {
    if (rest.to < from || rest.from > to) continue;
    const last = merged[merged.length - 1];
    if (last && last.scene === rest.scene && distance(last.ux, last.uy, rest.ux, rest.uy) < DWELL_MERGE) {
      const n = last.n + rest.n;
      merged[merged.length - 1] = {
        from: last.from, to: rest.to, scene: last.scene, arrivedAt: last.arrivedAt, n,
        x: (last.x * last.n + rest.x * rest.n) / n, y: (last.y * last.n + rest.y * rest.n) / n,
        ux: (last.ux * last.n + rest.ux * rest.n) / n, uy: (last.uy * last.n + rest.uy * rest.n) / n,
      };
    } else {
      merged.push(rest);
    }
  }
  return merged.map(({ from: start, to: end, x, y, scene, arrivedAt }) => ({ from: start, to: end, x, y, scene, arrivedAt }));
}

/** Whether the pointer moved in `[from, to]`: two samples in a row, of the same scene, far enough apart. */
export function moved(t: Tracker, from: number, to: number): boolean {
  const kept = stateOf(t).kept;
  for (let i = 1; i < kept.length; i++) {
    const a = kept[i - 1], b = kept[i];
    if (a.at < from || b.at > to || a.scene !== b.scene) continue;
    if (distance(a.ux, a.uy, b.ux, b.uy) >= MOVE_MIN) return true;
  }
  return false;
}
