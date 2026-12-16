import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ipc")>()),
  captureScreenUnderCursor: vi.fn(),
}));
vi.mock("./logger", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./logger")>()),
  logToFile: vi.fn(),
}));
// The tracker is tested on its own: here its answers are set by hand.
vi.mock("./pointerTrack", async (importOriginal) => {
  const real = await importOriginal<typeof import("./pointerTrack")>();
  return { ...real, dwells: vi.fn(real.dwells), moved: vi.fn(real.moved), feed: vi.fn(real.feed), forget: vi.fn(real.forget) };
});

import {
  ANALYSIS_SHARE, ARRIVE_BEFORE_MS, CAPTURE_SHARE, MAX_CIRCLES,
  analyse, frameScene, paceFor, pointerSenseOn, pointerSenseRunning, pointingFor, startPointerSense, stopPointerSense,
} from "./pointerSense";
import { captureScreenUnderCursor } from "./ipc";
import { logToFile } from "./logger";
import { ANALYSIS_EDGE, dwells, feed, forget, moved, type Dwell } from "./pointerTrack";
import { memoryPace, setPace, startScreenMemory, stopScreenMemory } from "./screenReading";
import { FALLBACK_WINDOW_MS, PIECES_KEEP_MS } from "./speechWindow";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import type { LLMProviderType, Meeting, Speaker, TranscriptSegment } from "./types";

const config = (pointerSense: boolean, screenReading: boolean, spokenRequests: boolean, provider = "anthropic") =>
  ({ pointerSense, screenReading, spokenRequests, llmProvider: provider as LLMProviderType });

afterEach(() => {
  useConfigStore.setState(config(false, false, false, "ollama"));
});

describe("pointerSenseOn", () => {
  it("is on with its toggle, the two previews it builds on and a model that reads pictures", () => {
    expect(pointerSenseOn(config(true, true, true, "anthropic"))).toBe(true);
    expect(pointerSenseOn(config(true, true, true, "gemini"))).toBe(true);
  });

  it.each([
    ["its own toggle is off", config(false, true, true)],
    ["screen reading is off", config(true, false, true)],
    ["spoken requests are off", config(true, true, false)],
    ["the answer model reads no pictures", config(true, true, true, "chatgpt_plan")],
    ["everything is off", config(false, false, false, "ollama")],
  ])("is off when %s", (_why, c) => {
    expect(pointerSenseOn(c)).toBe(false);
  });

  it("is off for a saved value that is not exactly true", () => {
    expect(pointerSenseOn({ ...config(true, true, true), pointerSense: undefined as unknown as boolean })).toBe(false);
    expect(pointerSenseOn({ ...config(true, true, true), pointerSense: "yes" as unknown as boolean })).toBe(false);
  });

  it("reads the settings as they are when given none", () => {
    expect(pointerSenseOn()).toBe(false);
    useConfigStore.setState(config(true, true, true));
    expect(pointerSenseOn()).toBe(true);
    useConfigStore.setState({ spokenRequests: false });
    expect(pointerSenseOn()).toBe(false);
  });
});

describe("paceFor (the brake)", () => {
  it("keeps the analysis within 5% and the capture within an eighth of the time", () => {
    expect(ANALYSIS_SHARE).toBe(0.05);
    expect(CAPTURE_SHARE).toBe(0.125);
  });

  it.each([
    // capture ms, analysis ms, pace ms: the table of the design
    [0, 0, 1000],
    [125, 50, 1000],
    [100, 14, 1000],
    [180, 10, 1500],
    [180, 75, 1500],
    [126, 10, 1500],
    [100, 51, 1500],
    [250, 20, 2000],
    [250, 100, 2000],
    [100, 100, 2000],
    [375, 10, 3000],
    [100, 150, 3000],
    [300, 10, 2500],
    [2000, 10, 3000],
    [10, 900, 3000],
  ])("capture %i ms, analysis %i ms: a picture every %i ms", (captureMs, analysisMs, pace) => {
    expect(paceFor(captureMs, analysisMs)).toBe(pace);
  });

  it("is never faster than a second nor slower than the plain memory, whatever it is given", () => {
    expect(paceFor(-50, -50)).toBe(1000);
    expect(paceFor(Number.NaN, 10)).toBe(3000);
    expect(paceFor(10, Number.POSITIVE_INFINITY)).toBe(3000);
  });

  it("is reversible: the same measures always give the same pace", () => {
    const slow = paceFor(260, 20);
    expect(slow).toBe(2500);
    expect(paceFor(120, 20)).toBe(1000);
    expect(paceFor(260, 20)).toBe(slow);
  });
});

// ---------------------------------------------------------------- with the preview running

const START = 2_000_000;
const rests = vi.mocked(dwells);
const hasMoved = vi.mocked(moved);
const line = (id: string, text: string, speaker: Speaker = "Them", is_final = true): TranscriptSegment =>
  ({ id, text, speaker, timestamp_ms: 0, is_final, confidence: 1 });
const rest = (from: number, to: number, x: number, more: Partial<Dwell> = {}): Dwell =>
  ({ from, to, x, y: 0.5, scene: 0, arrivedAt: from, ...more });
/** Eight words: said in the 6.2 s that end one second before they arrive. */
const EIGHT = "questo numero qui come lo giustificate voi adesso";

describe("with the preview running", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    rests.mockReset().mockReturnValue([]);
    hasMoved.mockReset().mockReturnValue(false);
    vi.mocked(feed).mockClear();
    vi.mocked(forget).mockClear();
    vi.mocked(logToFile).mockClear();
    vi.mocked(captureScreenUnderCursor).mockReset();
    useTranscriptStore.getState().clearSegments();
    useMeetingStore.setState({ activeMeeting: { id: "m1" } as Meeting });
    startPointerSense();
  });

  afterEach(() => {
    stopScreenMemory();
    stopPointerSense();
    useTranscriptStore.getState().clearSegments();
    useMeetingStore.setState({ activeMeeting: null });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** The line arrives now; the window of its eight words is `[now - 7200, now - 1000]`. */
  const say = (id = "s1", text = EIGHT) => {
    useTranscriptStore.getState().appendSegment(line(id, text));
    return { from: Date.now() - 7200, to: Date.now() - 1000 };
  };

  describe("pointingFor", () => {
    it("looks for the stops in the window in which the sentence was said", () => {
      const window = say();
      const p = pointingFor("s1", EIGHT, Date.now());
      expect(p.window).toEqual({ ...window, known: true });
      expect(rests).toHaveBeenCalledWith(expect.anything(), window.from, window.to);
      expect(hasMoved).toHaveBeenCalledWith(expect.anything(), window.from - 2000, window.to);
      expect(p).toMatchObject({ marks: [], main: -1, moved: false });
    });

    it("one stop is the main one, with its place and scene", () => {
      const w = say();
      rests.mockReturnValue([rest(w.from + 1000, w.from + 3000, 0.25, { y: 0.75, scene: 4 })]);
      hasMoved.mockReturnValue(true);
      const p = pointingFor("s1", EIGHT, Date.now());
      expect(p.marks).toEqual([{ x: 0.25, y: 0.75, at: w.from + 2000, scene: 4 }]);
      expect(p.main).toBe(0);
      expect(p.moved).toBe(true);
    });

    it("the longest stop is the main one", () => {
      const w = say();
      rests.mockReturnValue([rest(w.from, w.from + 1000, 0.1), rest(w.from + 1500, w.from + 4500, 0.2), rest(w.from + 5000, w.from + 6000, 0.3)]);
      const p = pointingFor("s1", EIGHT, Date.now());
      expect(p.marks.map((m) => m.x)).toEqual([0.1, 0.2, 0.3]);
      expect(p.main).toBe(1);
    });

    it("only the part of a stop inside the window counts for its length", () => {
      const w = say();
      // The first began 5 s before the window: only 1 s of it is inside. The second has 2 s inside.
      rests.mockReturnValue([rest(w.from - 5000, w.from + 1000, 0.1), rest(w.from + 2000, w.from + 4000, 0.2)]);
      const p = pointingFor("s1", EIGHT, Date.now());
      expect(p.main).toBe(1);
      expect(p.marks[0].at).toBe(w.from + 500);
    });

    it("two stops as long as each other within half a second: the later one is the main one", () => {
      const w = say();
      rests.mockReturnValue([rest(w.from, w.from + 2400, 0.1), rest(w.from + 3000, w.from + 5000, 0.2)]);
      expect(pointingFor("s1", EIGHT, Date.now()).main).toBe(1);
      // More than half a second longer: the first stays the main one.
      rests.mockReturnValue([rest(w.from, w.from + 2600, 0.1), rest(w.from + 3000, w.from + 5000, 0.2)]);
      expect(pointingFor("s1", EIGHT, Date.now()).main).toBe(0);
    });

    it("more than three stops: the three longest, in order of time", () => {
      const w = say();
      rests.mockReturnValue([
        rest(w.from, w.from + 900, 0.1),
        rest(w.from + 1000, w.from + 2500, 0.2),
        rest(w.from + 2600, w.from + 3400, 0.3),
        rest(w.from + 3500, w.from + 4700, 0.4),
        rest(w.from + 4800, w.from + 6200, 0.5),
      ]);
      const p = pointingFor("s1", EIGHT, Date.now());
      expect(MAX_CIRCLES).toBe(3);
      expect(p.marks.map((m) => m.x)).toEqual([0.2, 0.4, 0.5]);
      // 1500 ms and 1400 ms are a tie: the later one.
      expect(p.main).toBe(2);
    });

    it("a pointer parked in the same place for half a minute does not point", () => {
      const w = say();
      rests.mockReturnValue([rest(w.from - 30_000, w.to, 0.1), rest(w.from + 1000, w.from + 2000, 0.2)]);
      const p = pointingFor("s1", EIGHT, Date.now());
      expect(p.marks.map((m) => m.x)).toEqual([0.2]);
      expect(p.main).toBe(0);
      // Alone, it leaves no mark at all.
      rests.mockReturnValue([rest(w.from - 30_000, w.to, 0.1)]);
      expect(pointingFor("s1", EIGHT, Date.now())).toMatchObject({ marks: [], main: -1 });
    });

    it("a stop that began a little before the sentence still counts", () => {
      const w = say();
      rests.mockReturnValue([rest(w.from - ARRIVE_BEFORE_MS, w.from + 1000, 0.1)]);
      expect(pointingFor("s1", EIGHT, Date.now()).marks).toHaveLength(1);
      rests.mockReturnValue([rest(w.from - ARRIVE_BEFORE_MS - 1, w.from + 1000, 0.1)]);
      expect(pointingFor("s1", EIGHT, Date.now()).marks).toHaveLength(0);
    });

    it("with `until` (a press) the window reaches that moment", () => {
      const w = say();
      const now = Date.now();
      const p = pointingFor("s1", EIGHT, now, now);
      expect(p.window).toEqual({ from: w.from, to: now, known: true });
      expect(rests).toHaveBeenLastCalledWith(expect.anything(), w.from, now);
      expect(hasMoved).toHaveBeenLastCalledWith(expect.anything(), w.from - 2000, now);
      // A stop of the last second, after the estimated end of the sentence, is inside only with `until`.
      rests.mockImplementation((_t, from, to) => [rest(now - 900, now, 0.6)].filter((r) => r.to >= from && r.from <= to));
      expect(pointingFor("s1", EIGHT, now).marks).toHaveLength(0);
      expect(pointingFor("s1", EIGHT, now, now).marks).toEqual([{ x: 0.6, y: 0.5, at: now - 450, scene: 0 }]);
    });

    it("an unknown line or sentence gets the fallback window, said so", () => {
      say();
      const now = Date.now();
      for (const p of [pointingFor(undefined, EIGHT, now), pointingFor("other", EIGHT, now), pointingFor("s1", "mai detta", now), pointingFor("s1", undefined, now)]) {
        expect(p.window).toEqual({ from: now - FALLBACK_WINDOW_MS, to: now - 500, known: false });
      }
      expect(pointingFor(undefined, undefined, now, now).window).toEqual({ from: now - FALLBACK_WINDOW_MS, to: now, known: false });
    });

    it("never throws: a tracker that fails gives no marks and no movement", () => {
      say();
      rests.mockImplementation(() => { throw new Error("tracker"); });
      expect(pointingFor("s1", EIGHT, Date.now())).toMatchObject({ marks: [], main: -1, moved: false });
    });

    it("stopped, it asks the tracker nothing", () => {
      say();
      stopPointerSense();
      rests.mockClear();
      const now = Date.now();
      expect(pointingFor("s1", EIGHT, now)).toEqual({ marks: [], main: -1, moved: false, window: { from: now - FALLBACK_WINDOW_MS, to: now - 500, known: false } });
      expect(rests).not.toHaveBeenCalled();
      expect(hasMoved).not.toHaveBeenCalled();
    });
  });

  describe("the lines of the other party", () => {
    it("a line that grows: the new part is a piece that arrived now", async () => {
      say("s1", "prima frase di quattro.");
      await vi.advanceTimersByTimeAsync(10_000);
      useTranscriptStore.getState().updateInterimSegment(line("s1", `prima frase di quattro. ${EIGHT}`));
      const now = Date.now();
      expect(pointingFor("s1", EIGHT, now).window).toEqual({ from: now - 7200, to: now - 1000, known: true });
      // The first sentence keeps the window of when it arrived, ten seconds earlier.
      expect(pointingFor("s1", "prima frase di quattro.", now).window.to).toBe(now - 10_000 - 1000);
    });

    it("notes only final lines of the other party", () => {
      useTranscriptStore.getState().appendSegment(line("mine", EIGHT, "User"));
      useTranscriptStore.getState().appendSegment(line("draft", EIGHT, "Them", false));
      useTranscriptStore.getState().appendSegment(line("asked", EIGHT, "Interviewer"));
      const now = Date.now();
      expect(pointingFor("mine", EIGHT, now).window.known).toBe(false);
      expect(pointingFor("draft", EIGHT, now).window.known).toBe(false);
      expect(pointingFor("asked", EIGHT, now).window.known).toBe(true);
    });

    it("a line that was there before the preview started was not said now", () => {
      stopPointerSense();
      useTranscriptStore.getState().appendSegment(line("old", "una riga vecchia."));
      startPointerSense();
      const now = Date.now();
      const old = pointingFor("old", "una riga vecchia.", now).window;
      expect(old.known).toBe(true);
      expect(old.to).toBeLessThan(now - 30_000);
      // When it grows, only the new part is a piece of this moment.
      useTranscriptStore.getState().updateInterimSegment(line("old", `una riga vecchia. ${EIGHT}`));
      expect(pointingFor("old", EIGHT, now).window).toEqual({ from: now - 7200, to: now - 1000, known: true });
    });

    it("has one subscription to the transcript, gone when it stops", () => {
      const subscribe = vi.spyOn(useTranscriptStore, "subscribe");
      stopPointerSense();
      startPointerSense();
      expect(subscribe).toHaveBeenCalledTimes(1);
      stopPointerSense();
      useTranscriptStore.getState().appendSegment(line("late", EIGHT));
      startPointerSense();
      // Noted as an old line, not as one that arrived while it was stopped.
      expect(pointingFor("late", EIGHT, Date.now()).window.to).toBeLessThan(Date.now() - 30_000);
    });

    it("forgets the words after 90 s also while nobody speaks, at each turn of the memory", async () => {
      vi.mocked(captureScreenUnderCursor).mockImplementation(async () => new ArrayBuffer(1));
      say();
      startScreenMemory({ pointer: true });
      await vi.advanceTimersByTimeAsync(PIECES_KEEP_MS - 1000);
      expect(pointingFor("s1", EIGHT, Date.now()).window.known).toBe(true);
      await vi.advanceTimersByTimeAsync(3000);
      expect(pointingFor("s1", EIGHT, Date.now()).window.known).toBe(false);
    });
  });

  describe("life cycle", () => {
    it("runs between start and stop, and stop forgets the track and puts the pace back", () => {
      expect(pointerSenseRunning()).toBe(true);
      setPace(2500);
      stopPointerSense();
      expect(pointerSenseRunning()).toBe(false);
      expect(forget).toHaveBeenCalledTimes(1);
      expect(memoryPace()).toBe(1000);
      // Stopped twice: nothing more to forget.
      stopPointerSense();
      expect(forget).toHaveBeenCalledTimes(1);
    });

    it("sets no timer of its own", () => {
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe("the brake at work", () => {
    const captureTaking = (ms: () => number) => vi.mocked(captureScreenUnderCursor).mockImplementation(
      () => new Promise<ArrayBuffer>((resolve) => { setTimeout(() => resolve(new ArrayBuffer(1)), ms()); }),
    );
    const paceLines = () => vi.mocked(logToFile).mock.calls.filter((call) => call[1] === "pointer").map((call) => call[2]);

    it("slows the memory down when the capture is slow, says so in the log, and speeds up again", async () => {
      let ms = 250;
      captureTaking(() => ms);
      startScreenMemory({ pointer: true });
      await vi.advanceTimersByTimeAsync(1000 + 250);
      expect(memoryPace()).toBe(2000);
      expect(paceLines()).toEqual(["pace 2000 ms (capture 250 ms, analysis 0 ms)"]);
      // The same cost: nothing changes, nothing more is logged.
      await vi.advanceTimersByTimeAsync(6000);
      expect(memoryPace()).toBe(2000);
      expect(paceLines()).toHaveLength(1);
      // The capture gets quick again: the mean of the last five turns comes down, and so does the pace.
      ms = 10;
      await vi.advanceTimersByTimeAsync(12_000);
      expect(memoryPace()).toBe(1000);
      const lines = paceLines();
      expect(lines[lines.length - 1]).toMatch(/^pace 1000 ms \(capture \d+ ms, analysis \d+ ms\)$/);
      for (const text of lines) expect(text).toMatch(/^pace \d+ ms \(capture \d+ ms, analysis \d+ ms\)$/);
    });

    it("a quick capture leaves the pace at a second and logs nothing", async () => {
      captureTaking(() => 40);
      startScreenMemory({ pointer: true });
      await vi.advanceTimersByTimeAsync(8000);
      expect(memoryPace()).toBe(1000);
      expect(paceLines()).toEqual([]);
    });
  });

  describe("analyse", () => {
    /** A PNG header saying `width` x `height`; the rest is not read here. */
    const pngOf = (width: number, height: number) => {
      const bytes = new DataView(new ArrayBuffer(33));
      bytes.setUint32(0, 0x89504e47);
      bytes.setUint32(4, 0x0d0a1a0a);
      bytes.setUint32(8, 13);
      bytes.setUint32(12, 0x49484452);
      bytes.setUint32(16, width);
      bytes.setUint32(20, height);
      return bytes.buffer;
    };
    /** A browser that decodes to `width` x `height` and whose canvas gives back grey pixels. */
    const browser = (width: number, height: number) => {
      const close = vi.fn();
      const decode = vi.fn(async (_blob: Blob, _options?: ImageBitmapOptions) => ({ width, height, close }));
      vi.stubGlobal("createImageBitmap", decode);
      const drawImage = vi.fn();
      const getImageData = vi.fn((_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(128) }));
      const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage, getImageData } as unknown as CanvasRenderingContext2D);
      return { close, decode, drawImage, getImageData, getContext };
    };

    it("without the browser's decoder (as here) it skips the picture and does not throw", async () => {
      await expect(analyse(pngOf(1568, 882), START)).resolves.toBeUndefined();
      expect(feed).not.toHaveBeenCalled();
      expect(frameScene(START)).toBeUndefined();
    });

    it("asks the browser for the reduced picture, feeds the grey copy and remembers its scene", async () => {
      const b = browser(800, 450);
      await analyse(pngOf(1568, 882), START);
      expect(b.decode.mock.calls[0][1]).toEqual({ resizeWidth: ANALYSIS_EDGE, resizeQuality: "medium" });
      expect(feed).toHaveBeenCalledTimes(1);
      const [, gray, at] = vi.mocked(feed).mock.calls[0];
      expect([gray.width, gray.height, gray.data.length, at]).toEqual([800, 450, 800 * 450, START]);
      expect(frameScene(START)).toBe(0);
      expect(b.close).toHaveBeenCalledTimes(1);
    });

    it("a screen standing on end is reduced by its height", async () => {
      const b = browser(450, 800);
      await analyse(pngOf(882, 1568), START);
      expect(b.decode.mock.calls[0][1]).toEqual({ resizeHeight: ANALYSIS_EDGE, resizeQuality: "medium" });
      expect(vi.mocked(feed).mock.calls[0][1]).toMatchObject({ width: 450, height: 800 });
    });

    it("reduces on the canvas what the browser gave back whole", async () => {
      const b = browser(1568, 882);
      await analyse(pngOf(1568, 882), START);
      expect(b.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 800, 450);
      expect(vi.mocked(feed).mock.calls[0][1]).toMatchObject({ width: 800, height: 450 });
    });

    it("a picture older than the last one analysed is left out", async () => {
      browser(800, 450);
      await analyse(pngOf(1568, 882), START + 2000);
      await analyse(pngOf(1568, 882), START + 1000);
      expect(feed).toHaveBeenCalledTimes(1);
      expect(frameScene(START + 1000)).toBeUndefined();
    });

    it("any failure skips the picture, releases it, and never rejects", async () => {
      const b = browser(800, 450);
      b.getImageData.mockImplementation(() => { throw new Error("tainted"); });
      await expect(analyse(pngOf(1568, 882), START)).resolves.toBeUndefined();
      expect(b.close).toHaveBeenCalledTimes(1);
      b.decode.mockRejectedValue(new Error("not a picture"));
      await expect(analyse(new ArrayBuffer(4), START + 1000)).resolves.toBeUndefined();
      b.getContext.mockReturnValue(null);
      b.decode.mockResolvedValue({ width: 800, height: 450, close: b.close });
      await expect(analyse(pngOf(1568, 882), START + 2000)).resolves.toBeUndefined();
      expect(feed).not.toHaveBeenCalled();
    });

    it("stopped, it does not even decode", async () => {
      const b = browser(800, 450);
      stopPointerSense();
      await analyse(pngOf(1568, 882), START);
      expect(b.decode).not.toHaveBeenCalled();
      expect(feed).not.toHaveBeenCalled();
    });

    it("forgets the scenes when it stops", async () => {
      browser(800, 450);
      await analyse(pngOf(1568, 882), START);
      expect(frameScene(START)).toBe(0);
      stopPointerSense();
      expect(frameScene(START)).toBeUndefined();
    });
  });
});
