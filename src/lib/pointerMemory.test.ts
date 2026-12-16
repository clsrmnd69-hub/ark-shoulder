// The faster screen memory of the pointer preview (`startScreenMemory({ pointer: true })`): its
// pace, the time of each picture, what is kept, who is told, the brake and the rest after failures.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ipc")>()),
  captureScreenUnderCursor: vi.fn(),
}));

import {
  MEMORY_FRAMES, MEMORY_INTERVAL_MS, MEMORY_MAX_FAILURES, MEMORY_RETRY_MS, POINTER_FRAMES, POINTER_INTERVAL_MAX_MS,
  POINTER_INTERVAL_MS, POINTER_KEEP_GAP_MS,
  latestFrame, memoryPace, screenMemoryFrames, screenMemoryRunning, setFrameListener, setPace, setTurnListener,
  startScreenMemory, stopScreenMemory,
} from "./screenReading";
import { captureScreenUnderCursor } from "./ipc";
import { useMeetingStore } from "../stores/meetingStore";
import type { Meeting } from "./types";

const START = 1_000_000;
const capture = vi.mocked(captureScreenUnderCursor);
const png = (bytes: number) => new ArrayBuffer(bytes);
const tick = (ms = POINTER_INTERVAL_MS) => vi.advanceTimersByTimeAsync(ms);
/** Each capture gives a picture one byte larger than the one before, after `ms`. */
const captureTaking = (ms: number) => {
  let n = 0;
  capture.mockImplementation(() => new Promise<ArrayBuffer>((resolve) => { setTimeout(() => resolve(png(++n)), ms); }));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  capture.mockReset();
  useMeetingStore.setState({ activeMeeting: { id: "m1" } as Meeting });
});

afterEach(() => {
  stopScreenMemory();
  setFrameListener(null);
  setTurnListener(null);
  setPace(POINTER_INTERVAL_MS);
  useMeetingStore.setState({ activeMeeting: null });
  vi.useRealTimers();
});

describe("the faster screen memory", () => {
  it("has the constants of the design", () => {
    expect(POINTER_INTERVAL_MS).toBe(1000);
    expect(POINTER_INTERVAL_MAX_MS).toBe(MEMORY_INTERVAL_MS);
    expect(POINTER_FRAMES).toBe(6);
    expect(POINTER_KEEP_GAP_MS).toBe(2500);
  });

  it("takes a picture a second, with one timer", async () => {
    let n = 0;
    capture.mockImplementation(async () => png(++n));
    startScreenMemory({ pointer: true });
    expect(screenMemoryRunning()).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
    await tick(999);
    expect(capture).not.toHaveBeenCalled();
    await tick(1);
    expect(capture).toHaveBeenCalledTimes(1);
    await tick(POINTER_INTERVAL_MS * 9);
    expect(capture).toHaveBeenCalledTimes(10);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("without the option it is the plain memory: every three seconds, four pictures, no listener", async () => {
    let n = 0;
    capture.mockImplementation(async () => png(++n));
    const listener = vi.fn();
    const turns = vi.fn();
    setFrameListener(listener);
    setTurnListener(turns);
    startScreenMemory();
    await tick(MEMORY_INTERVAL_MS * 6);
    expect(capture).toHaveBeenCalledTimes(6);
    expect(screenMemoryFrames()).toHaveLength(MEMORY_FRAMES);
    expect(latestFrame()).toBeNull();
    expect(listener).not.toHaveBeenCalled();
    expect(turns).not.toHaveBeenCalled();
  });

  it("gives each picture the time from before its capture", async () => {
    captureTaking(300);
    const seen: Array<[number, number, number]> = [];
    setFrameListener((picture, at, captureMs) => { seen.push([picture.byteLength, at, captureMs]); });
    startScreenMemory({ pointer: true });
    await tick(POINTER_INTERVAL_MS + 300);
    expect(latestFrame()?.at).toBe(START + POINTER_INTERVAL_MS);
    expect(screenMemoryFrames()[0].at).toBe(START + POINTER_INTERVAL_MS);
    expect(seen).toEqual([[1, START + POINTER_INTERVAL_MS, 300]]);
  });

  it("keeps a picture only 2.5 s after the last kept one, six in all, and always knows the newest", async () => {
    let n = 0;
    capture.mockImplementation(async () => png(++n));
    startScreenMemory({ pointer: true });
    await tick(POINTER_INTERVAL_MS * 4);
    // Pictures at 1, 2, 3, 4 s: the first is kept, then the one 3 s after it.
    expect(screenMemoryFrames().map((f) => f.at - START)).toEqual([1000, 4000]);
    expect(latestFrame()?.png.byteLength).toBe(4);
    await tick(POINTER_INTERVAL_MS);
    expect(screenMemoryFrames()).toHaveLength(2);
    expect(latestFrame()?.at).toBe(START + 5000);
    expect(latestFrame()?.png.byteLength).toBe(5);
    await tick(POINTER_INTERVAL_MS * 20);
    const kept = screenMemoryFrames();
    expect(kept).toHaveLength(POINTER_FRAMES);
    expect(kept.map((f) => f.at - START)).toEqual([10_000, 13_000, 16_000, 19_000, 22_000, 25_000]);
    for (let i = 1; i < kept.length; i++) expect(kept[i].at - kept[i - 1].at).toBeGreaterThanOrEqual(POINTER_KEEP_GAP_MS);
    // What is kept covers about 15 s.
    expect(kept[kept.length - 1].at - kept[0].at).toBe(15_000);
  });

  it("tells the listener of every picture, kept or not, and of every turn", async () => {
    let n = 0;
    capture.mockImplementation(async () => png(++n));
    const listener = vi.fn();
    const turns = vi.fn();
    setFrameListener(listener);
    setTurnListener(turns);
    startScreenMemory({ pointer: true });
    await tick(POINTER_INTERVAL_MS * 5);
    expect(listener).toHaveBeenCalledTimes(5);
    expect(listener.mock.calls.map((call) => call[1] - START)).toEqual([1000, 2000, 3000, 4000, 5000]);
    expect(listener.mock.calls[4][0]).toBe(latestFrame()?.png);
    expect(turns.mock.calls.map((call) => call[0] - START)).toEqual([1000, 2000, 3000, 4000, 5000]);
  });

  it("goes on when a listener throws or rejects", async () => {
    capture.mockImplementation(async () => png(1));
    setFrameListener(() => Promise.reject(new Error("analysis")));
    setTurnListener(() => { throw new Error("turn"); });
    startScreenMemory({ pointer: true });
    await tick(POINTER_INTERVAL_MS * 3);
    expect(capture).toHaveBeenCalledTimes(3);
    expect(latestFrame()).not.toBeNull();
  });

  it("takes no second picture while a capture or its analysis is still running", async () => {
    capture.mockImplementation(async () => png(1));
    let done: () => void = () => {};
    setFrameListener(() => new Promise<void>((resolve) => { done = resolve; }));
    const turns = vi.fn();
    setTurnListener(turns);
    startScreenMemory({ pointer: true });
    await tick(POINTER_INTERVAL_MS * 3);
    expect(capture).toHaveBeenCalledTimes(1);
    // The turns go on (they forget what is old) even when no picture is taken.
    expect(turns).toHaveBeenCalledTimes(3);
    done();
    await tick(POINTER_INTERVAL_MS);
    expect(capture).toHaveBeenCalledTimes(2);
    done();
  });

  it("the brake makes the turn longer from the next one, and shorter again", async () => {
    capture.mockImplementation(async () => png(1));
    startScreenMemory({ pointer: true });
    await tick(POINTER_INTERVAL_MS * 2);
    expect(capture).toHaveBeenCalledTimes(2);
    setPace(2000);
    expect(memoryPace()).toBe(2000);
    // The turn already set comes at its time; the ones after it at the new pace.
    await tick(1000);
    expect(capture).toHaveBeenCalledTimes(3);
    await tick(1999);
    expect(capture).toHaveBeenCalledTimes(3);
    await tick(1);
    expect(capture).toHaveBeenCalledTimes(4);
    setPace(1000);
    await tick(2000);
    expect(capture).toHaveBeenCalledTimes(5);
    await tick(3000);
    expect(capture).toHaveBeenCalledTimes(8);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("keeps the pace between the fastest and the plain memory's", () => {
    setPace(200);
    expect(memoryPace()).toBe(POINTER_INTERVAL_MS);
    setPace(9000);
    expect(memoryPace()).toBe(POINTER_INTERVAL_MAX_MS);
    setPace(Number.NaN);
    expect(memoryPace()).toBe(POINTER_INTERVAL_MAX_MS);
    setPace(1500);
    expect(memoryPace()).toBe(1500);
  });

  it("after failures in a row forgets, rests, then starts again at the pace of that moment", async () => {
    capture.mockResolvedValueOnce(png(1)).mockRejectedValue(new Error("black screen"));
    startScreenMemory({ pointer: true });
    await tick();
    expect(screenMemoryFrames()).toHaveLength(1);
    await tick(POINTER_INTERVAL_MS * MEMORY_MAX_FAILURES);
    expect(capture).toHaveBeenCalledTimes(1 + MEMORY_MAX_FAILURES);
    expect(screenMemoryFrames()).toHaveLength(0);
    expect(latestFrame()).toBeNull();
    expect(screenMemoryRunning()).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
    // The brake moves while it rests.
    setPace(2000);
    capture.mockReset().mockResolvedValue(png(2));
    await tick(MEMORY_RETRY_MS + 1999);
    expect(capture).not.toHaveBeenCalled();
    await tick(1);
    expect(capture).toHaveBeenCalledTimes(1);
    await tick(2000);
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it("stopped, it sets no timer and forgets everything, also a capture that comes back late", async () => {
    let finish: (value: ArrayBuffer) => void = () => {};
    capture.mockResolvedValueOnce(png(1)).mockImplementationOnce(() => new Promise<ArrayBuffer>((resolve) => { finish = resolve; }));
    const listener = vi.fn();
    setFrameListener(listener);
    startScreenMemory({ pointer: true });
    await tick(POINTER_INTERVAL_MS * 2);
    expect(latestFrame()).not.toBeNull();
    stopScreenMemory();
    expect(screenMemoryFrames()).toHaveLength(0);
    expect(latestFrame()).toBeNull();
    expect(screenMemoryRunning()).toBe(false);
    finish(png(2));
    await tick(0);
    expect(vi.getTimerCount()).toBe(0);
    await tick(POINTER_INTERVAL_MS * 3);
    expect(latestFrame()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it("takes no picture outside a meeting", async () => {
    capture.mockResolvedValue(png(1));
    useMeetingStore.setState({ activeMeeting: null });
    startScreenMemory({ pointer: true });
    await tick(POINTER_INTERVAL_MS * 3);
    expect(capture).not.toHaveBeenCalled();
  });

  it("started again as the plain memory, it goes back to three seconds and four pictures", async () => {
    let n = 0;
    capture.mockImplementation(async () => png(++n));
    startScreenMemory({ pointer: true });
    await tick(POINTER_INTERVAL_MS * 3);
    startScreenMemory();
    expect(latestFrame()).toBeNull();
    expect(screenMemoryFrames()).toHaveLength(0);
    capture.mockClear();
    await tick(MEMORY_INTERVAL_MS * 5);
    expect(capture).toHaveBeenCalledTimes(5);
    expect(screenMemoryFrames()).toHaveLength(MEMORY_FRAMES);
  });
});
