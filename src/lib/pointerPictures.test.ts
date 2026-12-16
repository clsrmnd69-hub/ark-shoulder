// The annotated pictures of the pointer preview. The geometry and the choice of circles are plain
// arithmetic and are tested as such. jsdom has no canvas: the drawing runs on a recording stand-in,
// and with the browser's own (absent here) it must reject cleanly so the caller sends the plain screen.

import { describe, expect, it } from "vitest";
import {
  CIRCLE_COLOR, CIRCLE_LINE, CROP_QUALITY, CROP_SRC, CROP_ZOOM, HALO, HALO_COLOR, MAIN_CIRCLE_LINE,
  OVERVIEW_EDGE, OVERVIEW_QUALITY,
  browserDrawing, circleRadius, cropRect, labelSpot, marksFor, pointerPictures,
  type Drawing, type Mark, type Pen,
} from "./pointerPictures";

const W = 1568;
const H = 882;

describe("cropRect", () => {
  it("centres the area on the focus", () => {
    expect(cropRect({ x: 0.5, y: 0.5 }, W, H)).toEqual({ x: 560, y: 273, width: 448, height: 336 });
  });

  it("moves the area inside at each border", () => {
    expect(cropRect({ x: 0.01, y: 0.5 }, W, H)).toEqual({ x: 0, y: 273, width: 448, height: 336 });
    expect(cropRect({ x: 0.99, y: 0.5 }, W, H)).toEqual({ x: W - 448, y: 273, width: 448, height: 336 });
    expect(cropRect({ x: 0.5, y: 0.02 }, W, H)).toEqual({ x: 560, y: 0, width: 448, height: 336 });
    expect(cropRect({ x: 0.5, y: 0.98 }, W, H)).toEqual({ x: 560, y: H - 336, width: 448, height: 336 });
  });

  it("stays inside in the four corners", () => {
    expect(cropRect({ x: 0, y: 0 }, W, H)).toEqual({ x: 0, y: 0, width: 448, height: 336 });
    expect(cropRect({ x: 1, y: 0 }, W, H)).toEqual({ x: W - 448, y: 0, width: 448, height: 336 });
    expect(cropRect({ x: 0, y: 1 }, W, H)).toEqual({ x: 0, y: H - 336, width: 448, height: 336 });
    expect(cropRect({ x: 1, y: 1 }, W, H)).toEqual({ x: W - 448, y: H - 336, width: 448, height: 336 });
  });

  it("gives the whole frame when the frame is smaller than the area", () => {
    expect(cropRect({ x: 0.9, y: 0.1 }, 300, 200)).toEqual({ x: 0, y: 0, width: 300, height: 200 });
  });

  it("gives the frame's own side when only one side is smaller", () => {
    expect(cropRect({ x: 0.5, y: 0.5 }, 1000, 200)).toEqual({ x: 276, y: 0, width: 448, height: 200 });
    expect(cropRect({ x: 0.5, y: 0.5 }, 300, 1000)).toEqual({ x: 0, y: 332, width: 300, height: 336 });
  });

  it("always stays inside the frame, in whole pixels", () => {
    for (const [width, height] of [[W, H], [1280, 720], [449, 337], [448, 336], [100, 50], [1, 1]]) {
      for (const x of [0, 0.001, 0.25, 0.5, 0.777, 0.999, 1]) {
        for (const y of [0, 0.3, 0.5, 0.95, 1]) {
          const r = cropRect({ x, y }, width, height);
          expect(Number.isInteger(r.x) && Number.isInteger(r.y)).toBe(true);
          expect(r.x).toBeGreaterThanOrEqual(0);
          expect(r.y).toBeGreaterThanOrEqual(0);
          expect(r.x + r.width).toBeLessThanOrEqual(width);
          expect(r.y + r.height).toBeLessThanOrEqual(height);
          expect(r.width).toBe(Math.min(CROP_SRC.width, width));
          expect(r.height).toBe(Math.min(CROP_SRC.height, height));
        }
      }
    }
  });

  it("takes a focus outside 0..1, or not a number, without leaving the frame", () => {
    expect(cropRect({ x: -3, y: 7 }, W, H)).toEqual({ x: 0, y: H - 336, width: 448, height: 336 });
    expect(cropRect({ x: Number.NaN, y: Number.NaN }, W, H)).toEqual({ x: 560, y: 273, width: 448, height: 336 });
    expect(cropRect({ x: 0.5, y: 0.5 }, 0, 0)).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
});

describe("circleRadius", () => {
  it("is 2.2% of the long edge", () => {
    expect(circleRadius(1568, 882)).toBe(34);
    expect(circleRadius(882, 1568)).toBe(34);
    expect(circleRadius(2560, 1440)).toBe(56);
  });

  it("is never less than 28", () => {
    expect(circleRadius(OVERVIEW_EDGE, 720)).toBe(28);
    expect(circleRadius(640, 360)).toBe(28);
    expect(circleRadius(0, 0)).toBe(28);
  });
});

describe("marksFor", () => {
  it("one stop: one main circle, without a number", () => {
    expect(marksFor({ marks: [{ x: 0.3, y: 0.6, at: 1000 }], main: 0 })).toEqual([{ x: 0.3, y: 0.6, main: true }]);
  });

  it("two stops: numbered in order of time, the main one as told", () => {
    const marks = marksFor({ marks: [{ x: 0.1, y: 0.2, at: 1000 }, { x: 0.7, y: 0.8, at: 4000 }], main: 1 });
    expect(marks).toEqual([
      { x: 0.1, y: 0.2, label: "1", main: false },
      { x: 0.7, y: 0.8, label: "2", main: true },
    ]);
  });

  it("three stops: 1, 2, 3 by time, and only one is main", () => {
    const marks = marksFor({
      marks: [{ x: 0.1, y: 0.1, at: 1000 }, { x: 0.5, y: 0.5, at: 3000 }, { x: 0.9, y: 0.9, at: 6000 }],
      main: 1,
    });
    expect(marks.map((m) => m.label)).toEqual(["1", "2", "3"]);
    expect(marks.map((m) => m.main)).toEqual([false, true, false]);
    expect(marks.map((m) => m.x)).toEqual([0.1, 0.5, 0.9]);
  });

  it("stops given out of order are numbered by time, and the main one follows its stop", () => {
    const marks = marksFor({
      marks: [{ x: 0.9, y: 0.9, at: 6000 }, { x: 0.1, y: 0.1, at: 1000 }, { x: 0.5, y: 0.5, at: 3000 }],
      main: 0,
    });
    expect(marks.map((m) => [m.label, m.x, m.main])).toEqual([["1", 0.1, false], ["2", 0.5, false], ["3", 0.9, true]]);
  });

  it("no stops: no circles", () => {
    expect(marksFor({ marks: [], main: 0 })).toEqual([]);
  });

  it("a main index that is not a stop falls on the last one", () => {
    const marks = marksFor({ marks: [{ x: 0.1, y: 0.1, at: 1 }, { x: 0.2, y: 0.2, at: 2 }], main: 9 });
    expect(marks.map((m) => m.main)).toEqual([false, true]);
  });

  it("keeps positions inside the picture and drops the ones that are not numbers", () => {
    const marks = marksFor({ marks: [{ x: 1.4, y: -0.2, at: 1 }, { x: Number.NaN, y: 0.5, at: 2 }], main: 0 });
    expect(marks).toEqual([{ x: 1, y: 0, main: true }]);
  });

  it("accepts the full Pointing of pointerSense (extra fields are ignored)", () => {
    const pointing = {
      marks: [{ x: 0.4, y: 0.4, at: 10, scene: 2 }],
      main: 0,
      moved: true,
      window: { from: 0, to: 20, known: true },
    };
    expect(marksFor(pointing)).toEqual([{ x: 0.4, y: 0.4, main: true }]);
  });
});

describe("labelSpot", () => {
  const outside = (centre: { x: number; y: number }, radius: number, spot: { x: number; y: number; size: number }) =>
    Math.hypot(spot.x - centre.x, spot.y - centre.y) - spot.size / 2;

  it("puts the number up and to the right, outside the circle", () => {
    const centre = { x: 640, y: 360 };
    const spot = labelSpot(centre, 28, 1280, 720);
    expect(spot.x).toBeGreaterThan(centre.x);
    expect(spot.y).toBeLessThan(centre.y);
    expect(outside(centre, 28, spot)).toBeGreaterThan(28);
  });

  it("goes to the other side near the right and the top border", () => {
    const spot = labelSpot({ x: 1270, y: 8 }, 28, 1280, 720);
    expect(spot.x).toBeLessThan(1270);
    expect(spot.y).toBeGreaterThan(8);
    expect(spot.x).toBeGreaterThan(0);
    expect(spot.y).toBeLessThan(720);
  });
});

// ---------------------------------------------------------------- drawing, on a stand-in

type Call = { op: string; args: unknown[]; strokeStyle?: unknown; lineWidth?: number; fillStyle?: unknown };

function fakeDrawing(options: { frame?: { width: number; height: number }; noSurface?: boolean; noJpeg?: boolean; decodeFails?: boolean } = {}) {
  const frame = options.frame ?? { width: W, height: H };
  const surfaces: Array<{ width: number; height: number; calls: Call[]; quality?: number }> = [];
  let closed = 0;
  const drawing: Drawing = {
    async decode() {
      if (options.decodeFails) throw new Error("not a picture");
      return { ...frame, source: {} as CanvasImageSource, close: () => { closed += 1; } };
    },
    surface(width, height) {
      if (options.noSurface) return null;
      const record: (typeof surfaces)[number] = { width, height, calls: [] };
      surfaces.push(record);
      const state: Record<string, unknown> = {};
      const pen = new Proxy(state, {
        get(target, key: string) {
          if (key in target) return target[key];
          return (...args: unknown[]) => {
            record.calls.push({
              op: key, args, strokeStyle: target.strokeStyle, lineWidth: target.lineWidth as number, fillStyle: target.fillStyle,
            });
          };
        },
        set(target, key: string, value) {
          target[key] = value;
          return true;
        },
      }) as unknown as Pen;
      return {
        pen,
        async toJpeg(quality) {
          record.quality = quality;
          return options.noJpeg ? null : new Blob([`jpeg ${width}x${height}`], { type: "image/jpeg" });
        },
      };
    },
  };
  return { drawing, surfaces, closed: () => closed };
}

const png = new Uint8Array([1, 2, 3]).buffer;
const one: Mark[] = [{ x: 0.5, y: 0.5, main: true }];
const three: Mark[] = [
  { x: 0.2, y: 0.3, label: "1", main: false },
  { x: 0.5, y: 0.5, label: "2", main: true },
  { x: 0.8, y: 0.7, label: "3", main: false },
];

describe("pointerPictures", () => {
  it("gives two JPEGs: the reduced screen, then the enlarged area", async () => {
    const { drawing, surfaces, closed } = fakeDrawing();
    const images = await pointerPictures(png, one, drawing);
    expect(images).toHaveLength(2);
    expect(images.map((i) => i.media_type)).toEqual(["image/jpeg", "image/jpeg"]);
    expect(atob(images[0].data)).toBe("jpeg 1280x720");
    expect(atob(images[1].data)).toBe(`jpeg ${CROP_SRC.width * CROP_ZOOM}x${CROP_SRC.height * CROP_ZOOM}`);
    expect(surfaces.map((s) => s.quality)).toEqual([OVERVIEW_QUALITY, CROP_QUALITY]);
    expect(closed()).toBe(1);
  });

  it("one circle: red over a white halo, thick, without a number", async () => {
    const { drawing, surfaces } = fakeDrawing();
    await pointerPictures(png, one, drawing);
    const [overview] = surfaces;
    const strokes = overview.calls.filter((c) => c.op === "stroke");
    expect(strokes.map((c) => [c.strokeStyle, c.lineWidth])).toEqual([
      [HALO_COLOR, MAIN_CIRCLE_LINE + 2 * HALO],
      [CIRCLE_COLOR, MAIN_CIRCLE_LINE],
    ]);
    const arcs = overview.calls.filter((c) => c.op === "arc");
    expect(arcs[0].args.slice(0, 3)).toEqual([640, 360, 28]);
    expect(overview.calls.some((c) => c.op === "fillText")).toBe(false);
    // The screen is drawn before the circles.
    expect(overview.calls.findIndex((c) => c.op === "drawImage")).toBeLessThan(overview.calls.findIndex((c) => c.op === "arc"));
  });

  it("three circles: each with its number, the main one thicker and drawn last", async () => {
    const { drawing, surfaces } = fakeDrawing();
    await pointerPictures(png, three, drawing);
    const [overview] = surfaces;
    const red = overview.calls.filter((c) => c.op === "stroke" && c.strokeStyle === CIRCLE_COLOR);
    expect(red.map((c) => c.lineWidth)).toEqual([CIRCLE_LINE, CIRCLE_LINE, MAIN_CIRCLE_LINE]);
    expect(overview.calls.filter((c) => c.op === "fillText").map((c) => c.args[0])).toEqual(["1", "3", "2"]);
  });

  it("the enlarged area is cut around the main circle and carries no circle", async () => {
    const { drawing, surfaces } = fakeDrawing();
    await pointerPictures(png, [{ x: 0.99, y: 0.01, label: "1", main: true }, { x: 0.5, y: 0.5, label: "2", main: false }], drawing);
    const closeUp = surfaces[1];
    expect([closeUp.width, closeUp.height]).toEqual([896, 672]);
    const draw = closeUp.calls.find((c) => c.op === "drawImage");
    expect(draw?.args.slice(1)).toEqual([W - 448, 0, 448, 336, 0, 0, 896, 672]);
    expect(closeUp.calls.some((c) => ["arc", "stroke", "fillText", "strokeText"].includes(c.op))).toBe(false);
  });

  it("a small frame is not enlarged in the overview, and is cut whole", async () => {
    const { drawing, surfaces } = fakeDrawing({ frame: { width: 300, height: 200 } });
    await pointerPictures(png, one, drawing);
    expect([surfaces[0].width, surfaces[0].height]).toEqual([300, 200]);
    expect([surfaces[1].width, surfaces[1].height]).toEqual([600, 400]);
  });

  it("without a main mark the last one counts as main", async () => {
    const { drawing, surfaces } = fakeDrawing();
    await pointerPictures(png, [{ x: 0.1, y: 0.1, main: false }, { x: 0.9, y: 0.9, main: false }], drawing);
    expect(surfaces[1].calls.find((c) => c.op === "drawImage")?.args.slice(1, 3)).toEqual([W - 448, H - 336]);
  });

  it("rejects with no marks, without decoding anything", async () => {
    const { drawing, closed } = fakeDrawing();
    await expect(pointerPictures(png, [], drawing)).rejects.toThrow("no marks");
    expect(closed()).toBe(0);
  });

  it("rejects cleanly, releasing the frame, when it cannot draw or encode", async () => {
    for (const options of [{ noSurface: true }, { noJpeg: true }, { frame: { width: 0, height: 0 } }]) {
      const { drawing, closed } = fakeDrawing(options);
      await expect(pointerPictures(png, one, drawing)).rejects.toBeInstanceOf(Error);
      expect(closed()).toBe(1);
    }
    await expect(pointerPictures(png, one, fakeDrawing({ decodeFails: true }).drawing)).rejects.toThrow("not a picture");
  });

  it("with the browser's own drawing, absent in this environment, rejects instead of throwing in the caller's face", async () => {
    await expect(pointerPictures(png, one)).rejects.toBeInstanceOf(Error);
    await expect(pointerPictures(png, one, browserDrawing)).rejects.toBeInstanceOf(Error);
  });

  it("browserDrawing gives no surface where there is no canvas", () => {
    // jsdom: getContext is not implemented (it returns null, or throws in some versions).
    expect(browserDrawing.surface(10, 10)).toBeNull();
  });
});
