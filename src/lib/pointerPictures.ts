// The pictures sent when the pointer preview has found where the speaker's pointer stopped: the
// screen reduced, with a red circle on each stop, and the area around the main stop enlarged.
// The geometry is plain arithmetic; only `pointerPictures` draws, through a `Drawing` that tests
// replace. Everything lives in memory: nothing here writes to disk or to any store.

import { MAX_IMAGE_BASE64_LEN, base64Length, fitWithin, readImage } from "./imageAttachments";
import type { Pointing } from "./pointerSense";
import type { ImageAttachment } from "./types";

/** Long edge of the picture with the circles. */
export const OVERVIEW_EDGE = 1280;
/** JPEG quality of the picture with the circles. */
export const OVERVIEW_QUALITY = 0.8;
/** The area cut around the main circle, in pixels of the captured frame (long edge 1568). */
export const CROP_SRC = { width: 448, height: 336 };
/** How much the cut area is enlarged: 896 x 672 are sent. */
export const CROP_ZOOM = 2;
/** JPEG quality of the enlarged area. */
export const CROP_QUALITY = 0.85;

/** Smallest circle radius, in pixels of the picture it is drawn on. */
export const CIRCLE_MIN_RADIUS = 28;
/** The radius as a share of the long edge, when that is more than the minimum. */
export const CIRCLE_EDGE_SHARE = 0.022;
/** Line widths: a circle, the main circle, and the white halo on each side of the line. */
export const CIRCLE_LINE = 3;
export const MAIN_CIRCLE_LINE = 5;
export const HALO = 1;
export const CIRCLE_COLOR = "#e11d1d";
export const HALO_COLOR = "#ffffff";

/** A circle to draw: `x`, `y` are fractions (0..1) of the width and of the height. */
export interface Mark { x: number; y: number; label?: string; main: boolean }

/**
 * What `marksFor` reads of the `Pointing` of `pointerSense.ts` (the one place that defines it):
 * where and when each stop was, and `main`, the index in `marks` of the longest stop.
 */
type Stops = Pick<Pointing, "main"> & { marks: ReadonlyArray<Pick<Pointing["marks"][number], "x" | "y" | "at">> };

export interface Rect { x: number; y: number; width: number; height: number }

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const fraction = (value: number): number => (Number.isFinite(value) ? clamp(value, 0, 1) : 0.5);
const pixels = (value: number): number => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);

/**
 * The area to enlarge around `focus` (fractions) in a frame of `width` x `height` pixels: `CROP_SRC`
 * centred on it, moved to stay inside the frame. A frame smaller than the area gives the frame's
 * own side. Whole pixels.
 */
export function cropRect(focus: { x: number; y: number }, width: number, height: number): Rect {
  const frameWidth = pixels(width);
  const frameHeight = pixels(height);
  const cropWidth = Math.min(CROP_SRC.width, frameWidth);
  const cropHeight = Math.min(CROP_SRC.height, frameHeight);
  const x = clamp(Math.round(fraction(focus.x) * frameWidth - cropWidth / 2), 0, frameWidth - cropWidth);
  const y = clamp(Math.round(fraction(focus.y) * frameHeight - cropHeight / 2), 0, frameHeight - cropHeight);
  return { x, y, width: cropWidth, height: cropHeight };
}

/** The radius of a circle on a picture of `width` x `height` pixels: 2.2% of the long edge, at least 28. */
export function circleRadius(width: number, height: number): number {
  const longest = Math.max(pixels(width), pixels(height));
  return Math.max(CIRCLE_MIN_RADIUS, Math.round(longest * CIRCLE_EDGE_SHARE));
}

/**
 * The circles for the chosen stops, in order of time. One stop: no number. Two or more: "1", "2",
 * "3" by time. Exactly one is the main one: `p.main`, or the last when that index is not a stop.
 */
export function marksFor(p: Stops): Mark[] {
  const stops = p.marks
    .map((stop, index) => ({ stop, index }))
    .filter(({ stop }) => Number.isFinite(stop.x) && Number.isFinite(stop.y));
  if (stops.length === 0) return [];
  // A stable sort: stops with the same time keep the order they came in.
  stops.sort((a, b) => a.stop.at - b.stop.at);
  let main = stops.findIndex(({ index }) => index === p.main);
  if (main < 0) main = stops.length - 1;
  const numbered = stops.length > 1;
  return stops.map(({ stop }, i) => ({
    x: fraction(stop.x),
    y: fraction(stop.y),
    ...(numbered ? { label: String(i + 1) } : {}),
    main: i === main,
  }));
}

/**
 * Where a circle's number goes on a picture of `width` x `height`: outside the circle, up and to
 * the right; on the other side when that would leave the picture. The point is the middle of the
 * number, `size` is its height in pixels.
 */
export function labelSpot(
  centre: { x: number; y: number },
  radius: number,
  width: number,
  height: number,
): { x: number; y: number; size: number } {
  const size = Math.max(18, Math.round(radius * 0.8));
  // On the diagonal, clear of the line and of its halo.
  const away = (radius + MAIN_CIRCLE_LINE + size * 0.75) * Math.SQRT1_2;
  const right = centre.x + away + size / 2 <= width;
  const up = centre.y - away - size / 2 >= 0;
  return {
    x: Math.round(centre.x + (right ? away : -away)),
    y: Math.round(centre.y + (up ? -away : away)),
    size,
  };
}

// ---------------------------------------------------------------- drawing

/** The part of a 2D canvas context the drawing uses. */
export type Pen = Pick<
  CanvasRenderingContext2D,
  | "fillStyle" | "strokeStyle" | "lineWidth" | "lineJoin" | "font" | "textAlign" | "textBaseline"
  | "fillRect" | "drawImage" | "beginPath" | "arc" | "stroke" | "strokeText" | "fillText"
>;

/** A surface to draw on, and its JPEG (null when it cannot be encoded). */
export interface Surface { pen: Pen; toJpeg(quality: number): Promise<Blob | null> }

/** The decoded frame. */
export interface Decoded { width: number; height: number; source: CanvasImageSource; close(): void }

/** What drawing needs from the browser. Tests pass their own. */
export interface Drawing {
  decode(png: ArrayBuffer): Promise<Decoded>;
  /** Null when there is no canvas to draw on. */
  surface(width: number, height: number): Surface | null;
}

/** The browser's own canvas. Outside a browser (tests) `decode` rejects and `surface` gives null. */
export const browserDrawing: Drawing = {
  async decode(png) {
    if (typeof createImageBitmap !== "function") throw new Error("no image decoder");
    const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }));
    return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close?.() };
  },
  surface(width, height) {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    let pen: CanvasRenderingContext2D | null = null;
    try {
      pen = canvas.getContext("2d");
    } catch {
      pen = null;
    }
    if (!pen || typeof canvas.toBlob !== "function") return null;
    return { pen, toJpeg: (quality) => new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality)) };
  },
};

function drawCircle(pen: Pen, x: number, y: number, radius: number, line: number): void {
  // The halo first, wider than the line by one pixel on each side, then the red line over it.
  for (const [color, width] of [[HALO_COLOR, line + 2 * HALO], [CIRCLE_COLOR, line]] as const) {
    pen.beginPath();
    pen.arc(x, y, radius, 0, Math.PI * 2);
    pen.strokeStyle = color;
    pen.lineWidth = width;
    pen.stroke();
  }
}

function drawLabel(pen: Pen, label: string, spot: { x: number; y: number; size: number }): void {
  pen.font = `bold ${spot.size}px sans-serif`;
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.lineJoin = "round";
  pen.strokeStyle = HALO_COLOR;
  pen.lineWidth = Math.max(3, Math.round(spot.size / 5));
  pen.strokeText(label, spot.x, spot.y);
  pen.fillStyle = CIRCLE_COLOR;
  pen.fillText(label, spot.x, spot.y);
}

async function toAttachment(surface: Surface, quality: number): Promise<ImageAttachment> {
  const blob = await surface.toJpeg(quality);
  if (!blob || blob.size === 0) throw new Error("the picture could not be encoded");
  if (base64Length(blob.size) > MAX_IMAGE_BASE64_LEN) throw new Error("the picture is too large");
  return readImage(new File([blob], "screen.jpg", { type: "image/jpeg" }));
}

/**
 * The two pictures for a frame and its circles: the frame reduced to `OVERVIEW_EDGE` with the
 * circles drawn, then the area around the main circle enlarged, without a circle. Rejects when
 * there is nothing to mark or the pictures cannot be drawn: the caller then sends the plain
 * screen. The messages are for the code, not for the user.
 */
export async function pointerPictures(
  png: ArrayBuffer,
  marks: Mark[],
  drawing: Drawing = browserDrawing,
): Promise<ImageAttachment[]> {
  if (marks.length === 0) throw new Error("no marks to draw");
  const main = marks.find((mark) => mark.main) ?? marks[marks.length - 1];
  const frame = await drawing.decode(png);
  try {
    if (!(frame.width > 0 && frame.height > 0)) throw new Error("the frame is empty");

    // Picture 1: the whole screen, reduced, with the circles.
    const size = fitWithin(frame.width, frame.height, OVERVIEW_EDGE);
    const overview = drawing.surface(size.width, size.height);
    if (!overview) throw new Error("no canvas");
    overview.pen.fillStyle = "#fff";
    overview.pen.fillRect(0, 0, size.width, size.height);
    overview.pen.drawImage(frame.source, 0, 0, size.width, size.height);
    const radius = circleRadius(size.width, size.height);
    // The main circle last: where two overlap, it stays on top.
    for (const mark of [...marks.filter((m) => m !== main), main]) {
      const centre = { x: fraction(mark.x) * size.width, y: fraction(mark.y) * size.height };
      drawCircle(overview.pen, centre.x, centre.y, radius, mark === main ? MAIN_CIRCLE_LINE : CIRCLE_LINE);
      if (mark.label) drawLabel(overview.pen, mark.label, labelSpot(centre, radius, size.width, size.height));
    }

    // Picture 2: the area around the main circle, enlarged, as it is on the screen.
    const cut = cropRect(main, frame.width, frame.height);
    const closeUp = drawing.surface(cut.width * CROP_ZOOM, cut.height * CROP_ZOOM);
    if (!closeUp) throw new Error("no canvas");
    closeUp.pen.fillStyle = "#fff";
    closeUp.pen.fillRect(0, 0, cut.width * CROP_ZOOM, cut.height * CROP_ZOOM);
    closeUp.pen.drawImage(frame.source, cut.x, cut.y, cut.width, cut.height, 0, 0, cut.width * CROP_ZOOM, cut.height * CROP_ZOOM);

    return [await toAttachment(overview, OVERVIEW_QUALITY), await toAttachment(closeUp, CROP_QUALITY)];
  } finally {
    frame.close();
  }
}
