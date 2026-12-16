// The pointer tracker on synthetic pictures (800 x 450): a gradient background, rows that look like
// text, an arrow of 4 x 6 pixels, light with a dark border. Green tests prove the logic, not the
// thresholds: those are confirmed only on a real call.

import { describe, expect, it } from "vitest";
import {
  BLIND_MAX_MS, DWELL_MIN_MS, MOVE_MIN, STILL_MAX_MS, TRACK_KEEP_MS,
  dwells, feed, forget, moved, newTracker, objectSide, restored, samples, stats, toGray,
  type Blob, type Gray, type Tracker,
} from "./pointerTrack";

const W = 800;
const H = 450;
const T0 = 100_000;
type Draw = (g: Gray) => void;
type Point = { x: number; y: number };

const blankGray = (width: number, height: number, value = 0): Gray => ({ width, height, data: new Uint8Array(width * height).fill(value) });

function rect(g: Gray, x: number, y: number, w: number, h: number, value: number) {
  for (let yy = Math.max(0, y); yy < Math.min(g.height, y + h); yy++) {
    for (let xx = Math.max(0, x); xx < Math.min(g.width, x + w); xx++) g.data[yy * g.width + xx] = value;
  }
}

const WORDS = [22, 12, 30, 16, 26];
/** Rows of dark "words" inside a box, moved up by `shift` pixels. */
function textRows(g: Gray, x0: number, y0: number, x1: number, y1: number, shift = 0, scale = 1) {
  for (let row = 0, y = y0 - shift; y < y1; row++, y += 12 * scale) {
    let word = row;
    for (let x = x0; x < x1;) {
      const w = WORDS[word++ % WORDS.length] * scale;
      if (y >= y0 && y + 5 * scale <= y1) rect(g, x, y, Math.min(w, x1 - x), 5 * scale, 40);
      x += w + 4 * scale;
    }
  }
}

const gradient = (x: number, y: number, width: number, height: number) => 120 + Math.round((60 * x) / width + (30 * y) / height);

/** A slide: a gradient with a block of text at the top left; the pointer moves over the clear part. */
function page(): Gray {
  const g = blankGray(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g.data[y * W + x] = gradient(x, y, W, H);
  textRows(g, 40, 40, 360, 200);
  return g;
}

/** A page full of text, scrolled up by `shift` pixels between `from` and `to` (the whole width by default). */
function document(shift = 0, from = 0, to = W): Gray {
  const g = blankGray(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g.data[y * W + x] = gradient(x, y, W, H);
  textRows(g, 20, 20, 780, 430);
  if (shift !== 0) {
    const moved = blankGray(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) moved.data[y * W + x] = gradient(x, y, W, H);
    textRows(moved, 20, 20, 780, 430, shift);
    for (let y = 0; y < H; y++) for (let x = from; x < to; x++) g.data[y * W + x] = moved.data[y * W + x];
  }
  return g;
}

/** The arrow with its top left corner at (x, y): 4 x 6, light with a dark border. */
const arrow = (x: number, y: number, scale = 1): Draw => (g) => {
  rect(g, x, y, 4 * scale, 6 * scale, 20);
  rect(g, x + scale, y + scale, 2 * scale, 4 * scale, 250);
};
const centre = (p: Point): Point => ({ x: p.x + 2, y: p.y + 3 });
const both = (...draws: Draw[]): Draw => (g) => draws.forEach((draw) => draw(g));

type Make = (draw?: Draw) => Gray;
const clean: Make = (draw) => {
  const g = page();
  draw?.(g);
  return g;
};

function randomFrom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** The same pictures with uniform noise of up to 6 either way on every pixel, different in every picture. */
function noisyMaker(): Make {
  const random = randomFrom(7);
  return (draw) => {
    const g = clean(draw);
    for (let i = 0; i < g.data.length; i++) g.data[i] = Math.max(0, Math.min(255, g.data[i] + Math.round(random() * 12 - 6)));
    return g;
  };
}

/** Feeds the pictures one second apart (or `stepMs`), starting at `at`. Returns the time after the last one. */
function play(t: Tracker, frames: Gray[], at = T0, stepMs = 1000): number {
  for (const frame of frames) {
    feed(t, frame, at);
    at += stepMs;
  }
  return at;
}

const inPixels = (s: { x: number; y: number }): Point => ({ x: s.x * W, y: s.y * H });
const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const last = (t: Tracker) => samples(t)[samples(t).length - 1];

const A: Point = { x: 500, y: 100 };
const B: Point = { x: 560, y: 140 };
const C: Point = { x: 620, y: 120 };
const at = (p: Point, dx = 0, dy = 0) => arrow(p.x + dx, p.y + dy);

/** A tracker that knows the pointer is at B (it jumped there from A). Returns the time of the next picture. */
function knownAtB(make: Make = clean): { t: Tracker; next: number } {
  const t = newTracker();
  const next = play(t, [make(at(A)), make(at(B))]);
  expect(stats(t).present).toBe(true);
  expect(apart(inPixels(last(t)), centre(B))).toBeLessThanOrEqual(3);
  return { t, next };
}

describe("grey copy", () => {
  it("is the luminance of each pixel", () => {
    const g = toGray(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255]), 2, 2);
    expect(g.width).toBe(2);
    expect(g.height).toBe(2);
    expect(Array.from(g.data)).toEqual([255, 0, (77 * 255) >> 8, (150 * 255) >> 8]);
  });
});

describe("object on a background", () => {
  const blobAt = (g: Gray, x: number, y: number, w: number, h: number): Blob => {
    const pixels: number[] = [];
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) pixels.push(yy * g.width + xx);
    return { x0: x, y0: y, x1: x + w - 1, y1: y + h - 1, pixels };
  };

  it("says in which picture the small object lies", () => {
    const empty = clean();
    const withArrow = clean(at(A));
    const blob = blobAt(empty, A.x, A.y, 4, 6);
    expect(objectSide(empty, withArrow, blob)).toBe("after");
    expect(objectSide(withArrow, empty, blob)).toBe("before");
    expect(objectSide(empty, empty, blob)).toBe("unclear");
    expect(objectSide(withArrow, withArrow, blob)).toBe("unclear");
  });

  it("is unclear on a striped background, where nothing stands out more than before", () => {
    const stripes = blankGray(60, 60);
    for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) stripes.data[y * 60 + x] = x % 2 === 0 ? 30 : 230;
    const other = blankGray(60, 60);
    for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) other.data[y * 60 + x] = x % 2 === 0 ? 230 : 30;
    expect(objectSide(stripes, other, blobAt(stripes, 20, 20, 6, 6))).toBe("unclear");
  });

  it("knows a place left as it was from one that changed", () => {
    const empty = clean();
    const blob = blobAt(empty, A.x, A.y, 4, 6);
    expect(restored(empty, clean(), blob)).toBe(true);
    expect(restored(empty, clean(at(A)), blob)).toBe(false);
    expect(restored(empty, blankGray(10, 10), blob)).toBe(false);
  });
});

// Cases 1 to 5 give a position, with and without noise (case 22).
describe.each([["clean pictures", () => clean], ["uniform noise of 6 either way on every pixel", noisyMaker]])("a pointer that moves, %s", (_name, maker) => {
  it("1: an arrow that comes in and moves over three places is born as a chain, at the right place", () => {
    const make = maker();
    const t = newTracker();
    play(t, [make(), make(at(A))]);
    // One spot alone, however much it looks like a pointer, is no position.
    expect(stats(t).present).toBe(false);
    expect(samples(t)).toHaveLength(0);
    play(t, [make(at(B))], T0 + 2000);
    expect(stats(t).born).toBe(1);
    // The chain also knows where it was a picture ago.
    expect(samples(t).map((s) => s.at)).toEqual([T0 + 1000, T0 + 2000]);
    expect(apart(inPixels(samples(t)[0]), centre(A))).toBeLessThanOrEqual(3);
    expect(apart(inPixels(samples(t)[1]), centre(B))).toBeLessThanOrEqual(3);
    play(t, [make(at(C))], T0 + 3000);
    expect(samples(t)).toHaveLength(3);
    expect(apart(inPixels(last(t)), centre(C))).toBeLessThanOrEqual(3);
    expect(stats(t)).toMatchObject({ born: 1, lost: 0, present: true });
    expect(moved(t, T0, T0 + 3000)).toBe(true);
  });

  it("1b: an arrow in sight from the start is followed over its three places", () => {
    const make = maker();
    const t = newTracker();
    play(t, [make(at(A)), make(at(B)), make(at(C))]);
    expect(stats(t)).toMatchObject({ born: 1, lost: 0, present: true });
    expect(samples(t).map((s) => s.at)).toEqual([T0 + 1000, T0 + 2000]);
    expect(apart(inPixels(samples(t)[0]), centre(B))).toBeLessThanOrEqual(3);
    expect(apart(inPixels(samples(t)[1]), centre(C))).toBeLessThanOrEqual(3);
  });

  it("2: one jump from A to B, then still: born as a pair, in B and not in A", () => {
    const make = maker();
    const t = newTracker();
    play(t, [make(at(A)), make(at(B)), make(at(B)), make(at(B)), make(at(B))]);
    expect(stats(t)).toMatchObject({ born: 1, lost: 0, present: true });
    expect(samples(t)).toHaveLength(4);
    for (const s of samples(t)) {
      expect(apart(inPixels(s), centre(B))).toBeLessThanOrEqual(3);
      expect(apart(inPixels(s), centre(A))).toBeGreaterThan(30);
    }
    // No two samples apart: nothing says it moved.
    expect(moved(t, T0, T0 + 10_000)).toBe(false);
  });

  it("3: an arrow that wobbles 3 pixels over one cell stays known, makes no cell live, and is one rest", () => {
    const make = maker();
    const { t, next } = knownAtB(make);
    const wobble = [[3, 0], [0, 0], [0, 3], [0, 0], [-3, 0], [0, 0]];
    const end = play(t, wobble.map(([dx, dy]) => make(at(B, dx, dy))), next);
    expect(stats(t)).toMatchObject({ born: 1, lost: 0, present: true, liveCells: 0 });
    expect(samples(t)).toHaveLength(7);
    for (const s of samples(t)) expect(apart(inPixels(s), centre(B))).toBeLessThanOrEqual(4);
    const found = dwells(t, T0, end);
    expect(found).toHaveLength(1);
    expect(found[0].to - found[0].from).toBe(6000);
    // Many more of the same: still no live cell under the pointer.
    play(t, Array.from({ length: 12 }, (_, i) => make(at(B, i % 2 === 0 ? 3 : 0, 0))), end);
    expect(stats(t)).toMatchObject({ lost: 0, present: true, liveCells: 0 });
  });

  it("4: a still arrow is 'still there' for 10 s, one rest; after 20 s with nothing stirring it is no longer a position", () => {
    const make = maker();
    const { t, next } = knownAtB(make);
    const arrived = next - 1000;
    play(t, Array.from({ length: 10 }, () => make(at(B))), next);
    expect(samples(t)).toHaveLength(11);
    const found = dwells(t, arrived, arrived + 10_000);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ from: arrived, to: arrived + 10_000, arrivedAt: arrived });
    expect(apart(inPixels(found[0]), centre(B))).toBeLessThanOrEqual(3);
    // Up to 20 s after it last stirred it is still there; at 21 s it is not.
    play(t, Array.from({ length: 10 }, () => make(at(B))), arrived + 11_000);
    expect(last(t).at).toBe(arrived + STILL_MAX_MS);
    expect(stats(t).present).toBe(true);
    play(t, Array.from({ length: 3 }, () => make(at(B))), arrived + 21_000);
    expect(last(t).at).toBe(arrived + STILL_MAX_MS);
    expect(stats(t)).toMatchObject({ present: false, lost: 1 });
  });

  it("5: a small round (radius 10 pixels) about a number is one rest", () => {
    const make = maker();
    const { t, next } = knownAtB(make);
    const middle = { x: B.x + 10, y: B.y };
    const round = Array.from({ length: 9 }, (_, i) => {
      const angle = Math.PI + (i * Math.PI) / 4;
      return make(arrow(Math.round(middle.x + 10 * Math.cos(angle)), Math.round(middle.y + 10 * Math.sin(angle))));
    });
    const end = play(t, round, next);
    expect(stats(t)).toMatchObject({ born: 1, lost: 0, present: true });
    const found = dwells(t, T0, end);
    expect(found).toHaveLength(1);
    expect(apart(inPixels(found[0]), centre(middle))).toBeLessThanOrEqual(12);
    expect(found[0].to - found[0].from).toBeGreaterThanOrEqual(8000);
  });
});

describe("what is not a pointer gives no position", () => {
  const still = (t: Tracker) => {
    expect(stats(t).born).toBe(0);
    expect(samples(t)).toHaveLength(0);
  };

  it.each([["high", 30], ["low", 70]])("6: a video thumbnail with small spots that come and go (%s contrast): no track, and its cells go live", (_name, value) => {
    const face = (mouth: boolean, eyes: boolean, wink = false): Draw => (g) => {
      rect(g, 680, 20, 100, 56, 100);
      if (mouth) rect(g, 724, 56, 8, 3, value);
      if (eyes || wink) rect(g, 716, 36, 3, 2, value);
      if (eyes) rect(g, 738, 36, 3, 2, value);
    };
    const t = newTracker();
    const next = play(t, Array.from({ length: 12 }, (_, i) => clean(face(i % 2 === 1, i % 3 === 0))));
    still(t);
    expect(stats(t).liveCells).toBeGreaterThan(0);
    // Once live, also a mouth and one eye taking turns (which alone would look like a spot that jumps) are left out.
    play(t, Array.from({ length: 8 }, (_, i) => clean(face(i % 2 === 0, false, i % 2 === 1))), next);
    still(t);
  });

  it("6: the thumbnail's cells are live after four pairs, not before", () => {
    const face = (mouth: boolean): Draw => (g) => {
      rect(g, 680, 20, 100, 56, 100);
      if (mouth) rect(g, 724, 56, 8, 3, 30);
    };
    const t = newTracker();
    const next = play(t, [clean(face(false)), clean(face(true)), clean(face(false)), clean(face(true))]);
    expect(stats(t).liveCells).toBe(0);
    play(t, [clean(face(false))], next);
    expect(stats(t).liveCells).toBeGreaterThan(0);
  });

  it("7: a caption word (40 x 10) that comes and goes is a large spot: no track, and its strip goes live", () => {
    const t = newTracker();
    play(t, Array.from({ length: 10 }, (_, i) => clean(i % 2 === 1 ? (g) => rect(g, 380, 400, 40, 10, 250) : undefined)));
    still(t);
    expect(stats(t).liveCells).toBeGreaterThan(0);
  });

  it("8: a 'speaking' dot that pulses in place gives no track", () => {
    const dot: Draw = (g) => {
      for (let y = -4; y < 4; y++) for (let x = -4; x < 4; x++) if (x * x + y * y < 16) g.data[(300 + y) * W + 700 + x] = 250;
    };
    const t = newTracker();
    play(t, Array.from({ length: 10 }, (_, i) => clean(i % 2 === 1 ? dot : undefined)));
    still(t);
  });

  it("9: a text caret (1 x 7) that blinks in place gives no track", () => {
    const t = newTracker();
    play(t, Array.from({ length: 12 }, (_, i) => clean(i % 2 === 1 ? (g) => rect(g, 450, 250, 1, 7, 20) : undefined)));
    still(t);
  });

  it("10: a typed character (one spot that stays) gives no track, nor do characters typed one after the other", () => {
    const typed = (n: number): Draw => (g) => {
      for (let i = 0; i < n; i++) rect(g, 452 + i * 6, 250, 4, 6, 30);
    };
    const t = newTracker();
    const next = play(t, [clean(), clean(), clean(typed(1)), clean(typed(1)), clean(typed(1))]);
    still(t);
    play(t, Array.from({ length: 8 }, (_, i) => clean(typed(2 + i))), next);
    still(t);
  });

  it("11: a line of text that scrolls in a narrow panel on white gives no track", () => {
    const line = (y: number): Draw => (g) => {
      rect(g, 600, 250, 120, 150, 245);
      let x = 606;
      for (const w of [22, 12, 30, 16]) {
        rect(g, x, y, w, 5, 40);
        x += w + 4;
      }
    };
    const t = newTracker();
    play(t, Array.from({ length: 10 }, (_, i) => clean(line(380 - i * 6))));
    still(t);
    // In longer steps the short word leaves one place and arrives at another, like a pointer: but it
    // is the fringe of the large words next to it.
    const jumping = newTracker();
    play(jumping, Array.from({ length: 8 }, (_, i) => clean(line(380 - i * 16))));
    still(jumping);
  });

  it("12: seven small spots at once are no decision, and end a known position", () => {
    const seven: Draw = (g) => {
      for (let i = 0; i < 7; i++) rect(g, 420 + i * 40, 300, 4, 4, 20);
    };
    const fresh = newTracker();
    play(fresh, [clean(), clean(seven), clean(), clean(seven)]);
    still(fresh);
    const { t, next } = knownAtB();
    play(t, [clean(both(at(B), seven))], next);
    expect(stats(t)).toMatchObject({ present: false, lost: 1 });
    expect(samples(t)).toHaveLength(1);
  });
});

describe("when a position ends", () => {
  it("13: it left without arriving: gone from that picture on", () => {
    const { t, next } = knownAtB();
    play(t, [clean(), clean(), clean()], next);
    expect(samples(t)).toHaveLength(1);
    expect(stats(t)).toMatchObject({ present: false, lost: 1 });
  });

  it("14: something arrives elsewhere with nothing stirring at the pointer: the pointer stays where it was", () => {
    const { t, next } = knownAtB();
    play(t, [clean(both(at(B), arrow(300, 300)))], next);
    expect(stats(t)).toMatchObject({ present: true, lost: 0 });
    expect(samples(t)).toHaveLength(2);
    expect(apart(inPixels(last(t)), centre(B))).toBeLessThanOrEqual(3);
    expect(moved(t, T0, next)).toBe(false);
  });

  it("15: it left and two things arrived: gone", () => {
    const { t, next } = knownAtB();
    play(t, [clean(both(at(C), arrow(300, 300)))], next);
    expect(stats(t)).toMatchObject({ present: false, lost: 1 });
    expect(samples(t)).toHaveLength(1);
  });

  it("16: something large covers the place: gone", () => {
    const { t, next } = knownAtB();
    play(t, [clean((g) => rect(g, B.x - 30, B.y - 20, 60, 40, 30))], next);
    expect(stats(t)).toMatchObject({ present: false, lost: 1 });
    expect(samples(t)).toHaveLength(1);
  });

  it("16: a live zone over the place: gone", () => {
    const { t, next } = knownAtB();
    // A caption that flickers right by the pointer makes the cells there live.
    const caption: Draw = (g) => rect(g, B.x + 24, B.y - 2, 40, 10, 250);
    play(t, Array.from({ length: 8 }, (_, i) => clean(both(at(B), i % 2 === 0 ? caption : () => {}))), next);
    expect(stats(t).liveCells).toBeGreaterThan(0);
    expect(stats(t)).toMatchObject({ present: false, lost: 1 });
  });

  it("17: a gap of 5 s between two pictures: gone", () => {
    const { t, next } = knownAtB();
    play(t, [clean(at(B))], next - 1000 + BLIND_MAX_MS + 1000);
    expect(stats(t)).toMatchObject({ present: false, lost: 1 });
    expect(samples(t)).toHaveLength(1);
    // A gap of exactly the limit is still looked across.
    const again = knownAtB();
    play(again.t, [clean(at(B))], again.next - 1000 + BLIND_MAX_MS);
    expect(stats(again.t).present).toBe(true);
  });

  it("18: a picture of another size is a new scene, and the live zones start again", () => {
    const t = newTracker();
    const next = play(t, Array.from({ length: 10 }, (_, i) => clean(i % 2 === 1 ? (g) => rect(g, 380, 400, 40, 10, 250) : undefined)));
    expect(stats(t).liveCells).toBeGreaterThan(0);
    const before = feed(t, clean(), next);
    const after = feed(t, blankGray(450, 800, 128), next + 1000);
    expect(after).toBe(before + 1);
    expect(stats(t).liveCells).toBe(0);
    expect(feed(t, blankGray(450, 800, 128), next + 2000)).toBe(after);
  });

  it("19: the whole page scrolls: a new scene", () => {
    const t = newTracker();
    expect(feed(t, document(0), T0)).toBe(0);
    expect(feed(t, document(0), T0 + 1000)).toBe(0);
    expect(feed(t, document(5), T0 + 2000)).toBe(1);
    expect(feed(t, document(5), T0 + 3000)).toBe(1);
  });

  it("20: only the middle half of the picture scrolls, the rest is still: a new scene", () => {
    const t = newTracker();
    expect(feed(t, document(0), T0)).toBe(0);
    expect(feed(t, document(5, 200, 600), T0 + 1000)).toBe(1);
  });

  it("21: the same size with wholly different content (another screen like it): a new scene, and no position", () => {
    const { t, next } = knownAtB();
    const other = document(0);
    arrow(B.x, B.y)(other);
    expect(feed(t, other, next)).toBe(1);
    expect(stats(t)).toMatchObject({ present: false, lost: 1 });
    expect(samples(t)).toHaveLength(1);
    // The pointer is found again only once it has moved there.
    const moving = document(0);
    arrow(C.x, C.y)(moving);
    feed(t, moving, next + 1000);
    expect(stats(t)).toMatchObject({ present: true, born: 2 });
    expect(last(t).scene).toBe(1);
    expect(samples(t)[0].scene).toBe(0);
  });

  it("forgets everything when told to", () => {
    const { t } = knownAtB();
    forget(t);
    expect(samples(t)).toHaveLength(0);
    expect(stats(t)).toEqual({ frames: 0, scenes: 0, born: 0, lost: 0, samples: 0, liveCells: 0, present: false });
    expect(dwells(t, 0, Number.MAX_SAFE_INTEGER)).toEqual([]);
    expect(moved(t, 0, Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it("never throws, whatever it is fed", () => {
    const t = newTracker();
    expect(() => feed(t, { width: 10, height: 10, data: new Uint8Array(3) }, T0)).not.toThrow();
    expect(() => feed(t, { width: 0, height: 0, data: new Uint8Array(0) }, T0)).not.toThrow();
    expect(() => feed(t, null as unknown as Gray, T0)).not.toThrow();
    expect(stats(t).frames).toBe(0);
    expect(feed(t, clean(), T0)).toBe(0);
    expect(feed(t, clean(), T0 - 5000)).toBe(0);
  });

  it("keeps the samples of the last 90 s only", () => {
    const { t, next } = knownAtB();
    // It wobbles every second, so it stays known.
    play(t, Array.from({ length: 100 }, (_, i) => clean(at(B, i % 2 === 0 ? 3 : 0, 0))), next);
    const kept = samples(t);
    expect(kept[kept.length - 1].at - kept[0].at).toBeLessThanOrEqual(TRACK_KEEP_MS);
    expect(kept.length).toBe(TRACK_KEEP_MS / 1000 + 1);
  });
});

describe("noise", () => {
  // 23: blocks of 8 x 8 at full size (1600 x 900), up to 25 either way on the edges of the text, then reduced to 800.
  function compressed(random: () => number, draw?: Draw): Gray {
    const full = blankGray(W * 2, H * 2);
    for (let y = 0; y < full.height; y++) for (let x = 0; x < full.width; x++) full.data[y * full.width + x] = gradient(x, y, full.width, full.height);
    textRows(full, 80, 80, 720, 400, 0, 2);
    draw?.(full);
    const sharp = full.data.slice();
    const isEdge = (x: number, y: number) => {
      const v = sharp[y * full.width + x];
      return Math.abs(v - sharp[y * full.width + x + 1]) > 40 || Math.abs(v - sharp[(y + 1) * full.width + x]) > 40
        || Math.abs(v - sharp[y * full.width + x - 1]) > 40 || Math.abs(v - sharp[(y - 1) * full.width + x]) > 40;
    };
    for (let by = 80; by < 400; by += 8) {
      for (let bx = 80; bx < 720; bx += 8) {
        if (random() > 0.12) continue;
        const delta = Math.round(random() * 50 - 25);
        for (let y = by; y < by + 8; y++) {
          for (let x = bx; x < bx + 8; x++) {
            if (isEdge(x, y)) full.data[y * full.width + x] = Math.max(0, Math.min(255, sharp[y * full.width + x] + delta));
          }
        }
      }
    }
    const g = blankGray(W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * 2 * full.width + x * 2;
        g.data[y * W + x] = (full.data[i] + full.data[i + 1] + full.data[i + full.width] + full.data[i + full.width + 1] + 2) >> 2;
      }
    }
    return g;
  }
  const big = (p: Point) => arrow(p.x * 2, p.y * 2, 2);

  it("23: block noise on the edges of the text makes no false track", () => {
    const random = randomFrom(23);
    const t = newTracker();
    play(t, Array.from({ length: 20 }, () => compressed(random)));
    expect(stats(t).born).toBe(0);
    expect(samples(t)).toHaveLength(0);
    expect(stats(t).scenes).toBe(1);
  });

  it("23: with that noise the arrow of case 1 is still found", () => {
    const random = randomFrom(23);
    const t = newTracker();
    play(t, [compressed(random), compressed(random, big(A)), compressed(random, big(B)), compressed(random, big(C))]);
    expect(stats(t)).toMatchObject({ born: 1, present: true });
    expect(samples(t).map((s) => s.at)).toEqual([T0 + 1000, T0 + 2000, T0 + 3000]);
    expect(apart(inPixels(samples(t)[0]), centre(A))).toBeLessThanOrEqual(3);
    expect(apart(inPixels(samples(t)[1]), centre(B))).toBeLessThanOrEqual(3);
    expect(apart(inPixels(last(t)), centre(C))).toBeLessThanOrEqual(3);
  });

  it("24: a picture that sharpens after a scene change (everything 12 lighter or darker for three pictures) makes no false track", () => {
    const shifted = (by: number): Gray => {
      const g = document(0);
      arrow(B.x, B.y)(g);
      for (let i = 0; i < g.data.length; i++) g.data[i] = Math.max(0, Math.min(255, g.data[i] + by));
      return g;
    };
    const { t, next } = knownAtB();
    expect(feed(t, shifted(0), next)).toBe(1);
    play(t, [shifted(12), shifted(0), shifted(-12), shifted(0)], next + 1000);
    expect(stats(t)).toMatchObject({ born: 1, present: false, scenes: 2 });
    expect(samples(t)).toHaveLength(1);
  });
});

describe("rests and movement", () => {
  const stay = (p: Point, seconds: number, dx = 0) => Array.from({ length: seconds }, () => clean(at(p, dx)));

  it("25: two rests in two places are two", () => {
    const { t, next } = knownAtB();
    const arrived = next - 1000;
    const afterB = play(t, stay(B, 3), next);
    const end = play(t, stay(C, 4), afterB);
    const found = dwells(t, T0, end);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ from: arrived, to: arrived + 3000, arrivedAt: arrived, scene: 0 });
    expect(found[1]).toMatchObject({ from: arrived + 4000, to: arrived + 7000, arrivedAt: arrived + 4000 });
    expect(apart(inPixels(found[0]), centre(B))).toBeLessThanOrEqual(3);
    expect(apart(inPixels(found[1]), centre(C))).toBeLessThanOrEqual(3);
    // Only the rests that overlap the stretch asked about.
    expect(dwells(t, arrived + 4500, end)).toHaveLength(1);
    expect(dwells(t, arrived + 4500, end)[0].from).toBe(arrived + 4000);
    expect(dwells(t, T0 - 10_000, T0 - 1)).toHaveLength(0);
    expect(dwells(t, arrived + 3000, arrived + 4000)).toHaveLength(2);
  });

  it("25: two rests next to each other (36 pixels apart) are one", () => {
    const { t, next } = knownAtB();
    const arrived = next - 1000;
    const afterB = play(t, stay(B, 3), next);
    const end = play(t, stay(B, 4, 36), afterB);
    const found = dwells(t, T0, end);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ from: arrived, to: arrived + 7000, arrivedAt: arrived });
    expect(inPixels(found[0]).x).toBeGreaterThan(centre(B).x + 10);
    expect(inPixels(found[0]).x).toBeLessThan(centre(B).x + 26);
  });

  it("25: a rest shorter than 800 ms does not count", () => {
    const t = newTracker();
    // Pictures 300 ms apart: at B for two samples (300 ms), then at C.
    const next = play(t, [clean(at(A)), clean(at(B)), clean(at(B))], T0, 300);
    const end = play(t, Array.from({ length: 5 }, () => clean(at(C))), next, 300);
    const found = dwells(t, T0, end);
    expect(found).toHaveLength(1);
    expect(apart(inPixels(found[0]), centre(C))).toBeLessThanOrEqual(3);
    expect(found[0].to - found[0].from).toBeGreaterThanOrEqual(DWELL_MIN_MS);
  });

  it("25: a rest across a scene change is two, one for each scene", () => {
    const { t, next } = knownAtB();
    const afterB = play(t, stay(B, 3), next);
    const onDocument = (p: Point) => {
      const g = document(0);
      arrow(p.x, p.y)(g);
      return g;
    };
    // The page changes and the pointer is found again at once in the same place: its samples there are
    // 2 s apart, in one box, but of two scenes.
    const end = play(t, [onDocument(A), onDocument(B), onDocument(B), onDocument(B), onDocument(B)], afterB);
    expect(samples(t).map((s) => s.scene)).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    const found = dwells(t, T0, end);
    expect(found.map((d) => d.scene)).toEqual([0, 1]);
    expect(apart(inPixels(found[0]), inPixels(found[1]))).toBeLessThanOrEqual(3);
    expect(found[0].to).toBeLessThan(found[1].from);
  });

  it("26: it moved only when two samples in a row, of the same scene, are far enough apart", () => {
    const { t, next } = knownAtB();
    const arrived = next - 1000;
    // Born as a pair: one sample, in B. A wobble of 3 pixels is not a movement.
    play(t, [clean(at(B, 3, 0)), clean(at(B))], next);
    expect(moved(t, T0, next + 2000)).toBe(false);
    play(t, [clean(at(C))], next + 2000);
    expect(apart(centre(B), centre(C)) / W).toBeGreaterThanOrEqual(MOVE_MIN);
    expect(moved(t, T0, next + 2000)).toBe(true);
    expect(moved(t, next + 1000, next + 2000)).toBe(true);
    // Only one of the two samples falls in the stretch asked about.
    expect(moved(t, next + 1500, next + 5000)).toBe(false);
    expect(moved(t, arrived, next + 1000)).toBe(false);
  });

  it("26: the last sample of a scene and the first of the next are not a movement", () => {
    const { t, next } = knownAtB();
    const onDocument = (p: Point) => {
      const g = document(0);
      arrow(p.x, p.y)(g);
      return g;
    };
    // New scene; then the pointer is born again far from where it was, by a pair (one sample).
    play(t, [onDocument(A), onDocument({ x: 300, y: 300 })], next);
    expect(samples(t).map((s) => s.scene)).toEqual([0, 1]);
    expect(moved(t, T0, next + 5000)).toBe(false);
  });
});
