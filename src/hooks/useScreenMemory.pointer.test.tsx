// The hook with "Follow the pointer": one effect owns the screen memory and the pointer tracker.
// Turning the preview on or off in a running meeting restarts the memory at the right pace, and
// whatever ends it forgets everything.

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  captureScreenUnderCursor: vi.fn(async () => new ArrayBuffer(1)),
}));
vi.mock("../lib/pointerTrack", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/pointerTrack")>();
  return { ...real, forget: vi.fn(real.forget), newTracker: vi.fn(real.newTracker) };
});

import { useScreenMemory } from "./useScreenMemory";
import { captureScreenUnderCursor } from "../lib/ipc";
import { pointerSenseRunning, pointingFor } from "../lib/pointerSense";
import { forget, newTracker } from "../lib/pointerTrack";
import {
  MEMORY_FRAMES, MEMORY_INTERVAL_MS, POINTER_INTERVAL_MS,
  latestFrame, memoryPace, screenMemoryFrames, screenMemoryRunning, setPace,
} from "../lib/screenReading";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import type { LLMProviderType, Meeting, TranscriptSegment } from "../lib/types";

const capture = vi.mocked(captureScreenUnderCursor);
const set = (pointerSense: boolean, meeting: string | null = "m1") => {
  useConfigStore.setState({ pointerSense, screenReading: true, spokenRequests: true, llmProvider: "anthropic" as LLMProviderType });
  useMeetingStore.setState({ activeMeeting: meeting ? ({ id: meeting } as Meeting) : null });
};
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const line = (id: string, text: string): TranscriptSegment => ({ id, text, speaker: "Them", timestamp_ms: 0, is_final: true, confidence: 1 });
const LINE = "questo numero qui come lo giustificate voi adesso";
const lineKnown = (id: string) => pointingFor(id, LINE, Date.now()).window.known;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  capture.mockClear();
  vi.mocked(forget).mockClear();
  vi.mocked(newTracker).mockClear();
});

afterEach(() => {
  cleanup();
  useConfigStore.setState({ pointerSense: false, screenReading: false, spokenRequests: false, llmProvider: "ollama" as LLMProviderType });
  useMeetingStore.setState({ activeMeeting: null });
  useTranscriptStore.getState().clearSegments();
  vi.useRealTimers();
});

describe("useScreenMemory with the pointer preview", () => {
  it("on from the start: a picture a second, the tracker running, one timer", async () => {
    set(true);
    renderHook(() => useScreenMemory());
    expect(pointerSenseRunning()).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
    await wait(POINTER_INTERVAL_MS * 5);
    expect(capture).toHaveBeenCalledTimes(5);
    expect(latestFrame()).not.toBeNull();
  });

  it("off: the plain memory, and nothing of the pointer is started", async () => {
    set(false);
    const subscribe = vi.spyOn(useTranscriptStore, "subscribe");
    renderHook(() => useScreenMemory());
    expect(pointerSenseRunning()).toBe(false);
    expect(newTracker).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    await wait(MEMORY_INTERVAL_MS * 5);
    expect(capture).toHaveBeenCalledTimes(5);
    expect(screenMemoryFrames()).toHaveLength(MEMORY_FRAMES);
    expect(latestFrame()).toBeNull();
    expect(forget).not.toHaveBeenCalled();
    subscribe.mockRestore();
  });

  it.each([
    ["spoken requests are off", { spokenRequests: false }],
    ["the answer model reads no pictures", { llmProvider: "chatgpt_plan" as LLMProviderType }],
    ["screen reading is off", { screenReading: false }],
  ])("its toggle on but %s: nothing of the pointer is started", async (_why, change) => {
    set(true);
    useConfigStore.setState(change);
    renderHook(() => useScreenMemory());
    await wait(MEMORY_INTERVAL_MS * 2);
    expect(pointerSenseRunning()).toBe(false);
    expect(newTracker).not.toHaveBeenCalled();
    expect(latestFrame()).toBeNull();
    // With spoken requests off the plain memory still runs, every three seconds.
    expect(capture).toHaveBeenCalledTimes("spokenRequests" in change ? 2 : 0);
  });

  it("turned on in a running meeting, the memory starts again at a picture a second", async () => {
    set(false);
    renderHook(() => useScreenMemory());
    await wait(MEMORY_INTERVAL_MS * 2);
    expect(capture).toHaveBeenCalledTimes(2);
    expect(screenMemoryFrames()).toHaveLength(2);
    act(() => useConfigStore.setState({ pointerSense: true }));
    expect(pointerSenseRunning()).toBe(true);
    // A new start: what the plain memory had is gone.
    expect(screenMemoryFrames()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(1);
    capture.mockClear();
    await wait(POINTER_INTERVAL_MS * 6);
    expect(capture).toHaveBeenCalledTimes(6);
  });

  it("turned off, it goes back to three seconds and four pictures, and the track is forgotten", async () => {
    set(true);
    renderHook(() => useScreenMemory());
    act(() => useTranscriptStore.getState().appendSegment(line("s1", LINE)));
    await wait(POINTER_INTERVAL_MS * 4);
    expect(lineKnown("s1")).toBe(true);
    act(() => useConfigStore.setState({ pointerSense: false }));
    expect(forget).toHaveBeenCalledTimes(1);
    expect(pointerSenseRunning()).toBe(false);
    expect(latestFrame()).toBeNull();
    expect(screenMemoryFrames()).toHaveLength(0);
    expect(lineKnown("s1")).toBe(false);
    expect(vi.getTimerCount()).toBe(1);
    capture.mockClear();
    await wait(MEMORY_INTERVAL_MS * 6);
    expect(capture).toHaveBeenCalledTimes(6);
    expect(screenMemoryFrames()).toHaveLength(MEMORY_FRAMES);
    // Lines that come now are noted by nobody.
    act(() => useTranscriptStore.getState().appendSegment(line("s2", LINE)));
    expect(lineKnown("s2")).toBe(false);
  });

  it.each([
    ["spoken requests go off", () => useConfigStore.setState({ spokenRequests: false }), true],
    ["the model changes to one that reads no pictures", () => useConfigStore.setState({ llmProvider: "ollama" as LLMProviderType }), false],
    ["screen reading goes off", () => useConfigStore.setState({ screenReading: false }), false],
    ["the meeting ends", () => useMeetingStore.setState({ activeMeeting: null }), false],
  ])("when %s the pointer part stops and forgets", async (_why, change, plainMemoryGoesOn) => {
    set(true);
    renderHook(() => useScreenMemory());
    await wait(POINTER_INTERVAL_MS * 3);
    act(() => { change(); });
    expect(forget).toHaveBeenCalledTimes(1);
    expect(pointerSenseRunning()).toBe(false);
    expect(latestFrame()).toBeNull();
    expect(screenMemoryFrames()).toHaveLength(0);
    expect(screenMemoryRunning()).toBe(plainMemoryGoesOn);
    expect(vi.getTimerCount()).toBe(plainMemoryGoesOn ? 1 : 0);
  });

  it("another meeting: a new tracker, nothing carried over", async () => {
    set(true);
    renderHook(() => useScreenMemory());
    act(() => useTranscriptStore.getState().appendSegment(line("s1", LINE)));
    await wait(POINTER_INTERVAL_MS * 3);
    act(() => useMeetingStore.setState({ activeMeeting: { id: "m2" } as Meeting }));
    expect(forget).toHaveBeenCalledTimes(1);
    expect(newTracker).toHaveBeenCalledTimes(2);
    expect(pointerSenseRunning()).toBe(true);
    expect(screenMemoryFrames()).toHaveLength(0);
    expect(latestFrame()).toBeNull();
  });

  it("a slowed-down pace does not outlive the preview", async () => {
    set(true);
    renderHook(() => useScreenMemory());
    setPace(3000);
    act(() => useConfigStore.setState({ pointerSense: false }));
    expect(memoryPace()).toBe(POINTER_INTERVAL_MS);
    act(() => useConfigStore.setState({ pointerSense: true }));
    capture.mockClear();
    await wait(POINTER_INTERVAL_MS * 3);
    expect(capture).toHaveBeenCalledTimes(3);
  });

  it("unmounted, everything is thrown away: no timer, no picture, no track, no subscription", async () => {
    set(true);
    const { unmount } = renderHook(() => useScreenMemory());
    act(() => useTranscriptStore.getState().appendSegment(line("s1", LINE)));
    await wait(POINTER_INTERVAL_MS * 4);
    unmount();
    expect(forget).toHaveBeenCalledTimes(1);
    expect(pointerSenseRunning()).toBe(false);
    expect(screenMemoryFrames()).toHaveLength(0);
    expect(latestFrame()).toBeNull();
    expect(screenMemoryRunning()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(lineKnown("s1")).toBe(false);
    capture.mockClear();
    await wait(MEMORY_INTERVAL_MS * 3);
    expect(capture).not.toHaveBeenCalled();
  });
});
