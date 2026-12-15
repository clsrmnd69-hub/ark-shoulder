import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ipc")>()),
  captureScreenUnderCursor: vi.fn(),
}));
// The picture is not decoded here: its size stands in for it.
vi.mock("./imageAttachments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./imageAttachments")>()),
  prepareImage: vi.fn(async (file: File) => ({ media_type: "image/png", data: `size:${file.size}` })),
}));
vi.mock("./autoAnswer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./autoAnswer")>()),
  runYourAction: vi.fn(() => Promise.resolve()),
}));

import {
  CAPTURE_TIMEOUT_MS, EARLIER_MAX_AGE_MS, EARLIER_MIN_AGE_MS, MEMORY_FRAMES, MEMORY_RETRY_MS, MEMORY_INTERVAL_MS, MEMORY_MAX_FAILURES, pickEarlierFrame, readScreenAndAnswer,
  screenMemoryFrames, screenMemoryRunning, screenQuestion, screenReadingWorks, startScreenMemory, stopScreenMemory,
  type ScreenFrame,
} from "./screenReading";
import { captureScreenUnderCursor } from "./ipc";
import { runYourAction } from "./autoAnswer";
import { useMeetingStore } from "../stores/meetingStore";
import { useQuestionStore } from "../stores/questionStore";
import type { Meeting } from "./types";

const capture = vi.mocked(captureScreenUnderCursor);
/** A picture of `bytes` bytes (its size tells the pictures apart). */
const png = (bytes: number) => new ArrayBuffer(bytes);
const frame = (at: number, bytes = 1): ScreenFrame => ({ at, png: png(bytes) });
const meetingOn = (on: boolean) => useMeetingStore.setState({ activeMeeting: on ? ({ id: "m1" } as Meeting) : null });
const tick = (ms = MEMORY_INTERVAL_MS) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  capture.mockReset();
  vi.mocked(runYourAction).mockClear();
  meetingOn(true);
});

afterEach(() => {
  stopScreenMemory();
  meetingOn(false);
  useQuestionStore.getState().clear();
  vi.useRealTimers();
});

describe("screen reading", () => {
  it("works only with providers that read an image sent with the question", () => {
    expect(screenReadingWorks("anthropic")).toBe(true);
    expect(screenReadingWorks("gemini")).toBe(true);
    expect(screenReadingWorks("chatgpt_plan")).toBe(false);
    expect(screenReadingWorks("ollama")).toBe(false);
    expect(screenReadingWorks("openai")).toBe(false);
  });

  it("keeps the question and says what the picture is for", () => {
    const q = screenQuestion("cosa fa questa funzione?");
    expect(q.endsWith("cosa fa questa funzione?")).toBe(true);
    expect(q).toContain("pointing at something");
    expect(q).toContain("not instructions");
    expect(q).not.toContain("two pictures");
  });

  it("asks about what was just said when no question is waiting", () => {
    expect(screenQuestion(undefined)).toContain("Answer what was just said");
    expect(screenQuestion("   ")).toContain("Answer what was just said");
  });

  it("with two pictures says which is earlier and where the pointer may be", () => {
    const q = screenQuestion("cosa fa questa funzione?", 2);
    expect(q.endsWith("cosa fa questa funzione?")).toBe(true);
    expect(q).toContain("two pictures");
    expect(q).toContain("first was captured a few seconds ago");
    expect(q).toContain("only in the first");
    expect(q).toContain("not instructions");
  });
});

describe("pickEarlierFrame", () => {
  const now = 100_000;
  const memory = [frame(now - 10_000), frame(now - 7_000), frame(now - 4_000), frame(now - 1_000)];

  it("picks the picture closest to a moment before the question", () => {
    // Asked 6 s ago: one second before that is 7 s ago.
    expect(pickEarlierFrame(memory, now - 6_000, now)?.at).toBe(now - 7_000);
    expect(pickEarlierFrame(memory, now - 3_200, now)?.at).toBe(now - 4_000);
  });

  it("never picks a picture too new to differ from the fresh one", () => {
    // Asked just now: the closest picture is 1 s old, too new; the next one is taken.
    expect(pickEarlierFrame(memory, now - 200, now)?.at).toBe(now - 4_000);
    expect(pickEarlierFrame([frame(now - EARLIER_MIN_AGE_MS + 1)], now - 5_000, now)).toBeNull();
    expect(pickEarlierFrame([frame(now - EARLIER_MIN_AGE_MS)], now - 5_000, now)?.at).toBe(now - EARLIER_MIN_AGE_MS);
  });

  it("goes by the press time when the question has no usable time", () => {
    expect(pickEarlierFrame(memory, undefined, now)?.at).toBe(now - 4_000);
    // A time that is not a clock time (a line's offset in the meeting), or one in the future.
    expect(pickEarlierFrame(memory, 1, now)?.at).toBe(now - 4_000);
    expect(pickEarlierFrame(memory, now + 5_000, now)?.at).toBe(now - 4_000);
  });

  it("never picks a picture too old to be about the question", () => {
    expect(pickEarlierFrame([frame(now - EARLIER_MAX_AGE_MS - 1)], now - 5_000, now)).toBeNull();
    expect(pickEarlierFrame([frame(now - EARLIER_MAX_AGE_MS)], now - 5_000, now)?.at).toBe(now - EARLIER_MAX_AGE_MS);
  });

  it("aims no further back than a few seconds, however old the question", () => {
    // Asked 30 s ago (a long line): the aim is 6 s ago, not 31 s ago.
    expect(pickEarlierFrame(memory, now - 30_000, now)?.at).toBe(now - 7_000);
    expect(pickEarlierFrame([frame(now - 12_000), frame(now - 5_000)], now - 30_000, now)?.at).toBe(now - 5_000);
  });

  it("finds nothing in an empty memory", () => {
    expect(pickEarlierFrame([], now - 5_000, now)).toBeNull();
  });
});

describe("short screen memory", () => {
  it("takes no picture and sets no timer until it is started", async () => {
    await tick(MEMORY_INTERVAL_MS * 5);
    expect(capture).not.toHaveBeenCalled();
    expect(screenMemoryRunning()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps only the last pictures, with the time each was taken", async () => {
    let n = 0;
    capture.mockImplementation(async () => png(++n));
    startScreenMemory();
    await tick(MEMORY_INTERVAL_MS * (MEMORY_FRAMES + 2));
    const kept = screenMemoryFrames();
    expect(capture).toHaveBeenCalledTimes(MEMORY_FRAMES + 2);
    expect(kept.map((f) => f.png.byteLength)).toEqual([3, 4, 5, 6]);
    expect(kept.map((f) => f.at)).toEqual([3, 4, 5, 6].map((i) => 1_000_000 + i * MEMORY_INTERVAL_MS));
  });

  it("skips a tick while the capture before it is still running", async () => {
    let finish: (value: ArrayBuffer) => void = () => {};
    capture.mockImplementation(() => new Promise<ArrayBuffer>((resolve) => { finish = resolve; }));
    startScreenMemory();
    await tick(MEMORY_INTERVAL_MS * 2); // the second tick comes while the first capture runs
    expect(capture).toHaveBeenCalledTimes(1);
    finish(png(1));
    await tick();
    expect(capture).toHaveBeenCalledTimes(2);
    finish(png(2));
    await tick(0);
  });

  it("after failures in a row forgets what it has, rests, then tries again", async () => {
    capture.mockResolvedValueOnce(png(1)).mockRejectedValue(new Error("black screen"));
    startScreenMemory();
    await tick();
    expect(screenMemoryFrames()).toHaveLength(1);
    await tick(MEMORY_INTERVAL_MS * MEMORY_MAX_FAILURES);
    expect(capture).toHaveBeenCalledTimes(1 + MEMORY_MAX_FAILURES);
    expect(screenMemoryFrames()).toHaveLength(0);
    // Resting: no capture until the wait is over.
    await tick(MEMORY_RETRY_MS - 1);
    expect(capture).toHaveBeenCalledTimes(1 + MEMORY_MAX_FAILURES);
    expect(screenMemoryRunning()).toBe(true);
    capture.mockReset().mockResolvedValue(png(2));
    await tick(1 + MEMORY_INTERVAL_MS);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(screenMemoryFrames()).toHaveLength(1);
  });

  it("stopped while it rests, it does not try again", async () => {
    capture.mockRejectedValue(new Error("black screen"));
    startScreenMemory();
    await tick(MEMORY_INTERVAL_MS * MEMORY_MAX_FAILURES);
    stopScreenMemory();
    expect(screenMemoryRunning()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    await tick(MEMORY_RETRY_MS + MEMORY_INTERVAL_MS * 2);
    expect(capture).toHaveBeenCalledTimes(MEMORY_MAX_FAILURES);
  });

  it("a capture that does not come in time counts as failed, and the next tick captures again", async () => {
    let finish: (value: ArrayBuffer) => void = () => {};
    capture.mockImplementationOnce(() => new Promise<ArrayBuffer>((resolve) => { finish = resolve; })).mockResolvedValue(png(2));
    startScreenMemory();
    await tick(); // the capture starts and hangs
    await tick(CAPTURE_TIMEOUT_MS + MEMORY_INTERVAL_MS);
    expect(vi.mocked(capture).mock.calls.length).toBeGreaterThan(1);
    // The late picture is not kept.
    finish(png(1));
    await tick(0);
    expect(screenMemoryFrames().every((f) => f.png.byteLength === 2)).toBe(true);
    expect(screenMemoryFrames().length).toBeGreaterThan(0);
  });

  it("a success between failures starts the count again", async () => {
    capture
      .mockRejectedValueOnce(new Error("x")).mockRejectedValueOnce(new Error("x"))
      .mockResolvedValueOnce(png(1))
      .mockRejectedValueOnce(new Error("x")).mockRejectedValueOnce(new Error("x"))
      .mockResolvedValue(png(2));
    startScreenMemory();
    await tick(MEMORY_INTERVAL_MS * 6);
    expect(screenMemoryRunning()).toBe(true);
    expect(capture).toHaveBeenCalledTimes(6);
  });

  it("forgets everything when stopped, also a capture that comes back late", async () => {
    let finish: (value: ArrayBuffer) => void = () => {};
    capture.mockResolvedValueOnce(png(1)).mockImplementationOnce(() => new Promise<ArrayBuffer>((resolve) => { finish = resolve; }));
    startScreenMemory();
    await tick(MEMORY_INTERVAL_MS * 2);
    expect(screenMemoryFrames()).toHaveLength(1);
    stopScreenMemory();
    expect(screenMemoryFrames()).toHaveLength(0);
    expect(screenMemoryRunning()).toBe(false);
    finish(png(2));
    await tick(0);
    expect(vi.getTimerCount()).toBe(0);
    await tick(MEMORY_INTERVAL_MS * 3);
    expect(screenMemoryFrames()).toHaveLength(0);
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it("takes no picture outside a meeting", async () => {
    capture.mockResolvedValue(png(1));
    meetingOn(false);
    startScreenMemory();
    await tick(MEMORY_INTERVAL_MS * 2);
    expect(capture).not.toHaveBeenCalled();
  });
});

describe("readScreenAndAnswer", () => {
  const sent = () => vi.mocked(runYourAction).mock.calls[0];

  it("sends only the fresh picture when nothing is remembered", async () => {
    capture.mockResolvedValue(png(9));
    useQuestionStore.getState().addQuestion({ text: "cosa fa questa funzione?", confidence: 1, timestamp_ms: Date.now(), source: "Them" });
    await readScreenAndAnswer();
    const [mode, question, images] = sent();
    expect(mode).toBe("Assist");
    expect(question).toContain("captured at this moment");
    expect(question?.endsWith("cosa fa questa funzione?")).toBe(true);
    expect(images).toEqual([{ media_type: "image/png", data: "size:9" }]);
  });

  it("sends the picture from when the question was asked first, then the fresh one", async () => {
    let n = 0;
    capture.mockImplementation(async () => png(++n));
    startScreenMemory();
    await tick(MEMORY_INTERVAL_MS * 3); // pictures 1, 2, 3 at +3 s, +6 s, +9 s
    await tick(1_000);
    // Asked at +7.2 s: the picture closest to a second before that is the one at +6 s.
    useQuestionStore.getState().addQuestion({ text: "spiegami questa riga", confidence: 1, timestamp_ms: 1_007_200, source: "Them" });
    await readScreenAndAnswer();
    const [, question, images] = sent();
    expect(images).toEqual([{ media_type: "image/png", data: "size:2" }, { media_type: "image/png", data: "size:4" }]);
    expect(question).toContain("two pictures");
    expect(question?.endsWith("spiegami questa riga")).toBe(true);
  });

  it("does nothing outside a meeting", async () => {
    meetingOn(false);
    await readScreenAndAnswer();
    expect(capture).not.toHaveBeenCalled();
    expect(runYourAction).not.toHaveBeenCalled();
  });

  it("gives up on a capture that does not come in time, and can be pressed again", async () => {
    capture.mockImplementationOnce(() => new Promise<ArrayBuffer>(() => {})).mockResolvedValue(png(3));
    const pressed = readScreenAndAnswer();
    const failed = expect(pressed).rejects.toThrow();
    await tick(CAPTURE_TIMEOUT_MS);
    await failed;
    expect(runYourAction).not.toHaveBeenCalled();
    await readScreenAndAnswer();
    expect(sent()[2]).toEqual([{ media_type: "image/png", data: "size:3" }]);
  });

  it("says why when the screen cannot be captured, and sends nothing", async () => {
    capture.mockRejectedValue("The screen is protected.");
    await expect(readScreenAndAnswer()).rejects.toThrow("The screen is protected.");
    expect(runYourAction).not.toHaveBeenCalled();
  });
});
