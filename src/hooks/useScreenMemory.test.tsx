import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  captureScreenUnderCursor: vi.fn(async () => new ArrayBuffer(1)),
}));

import { useScreenMemory } from "./useScreenMemory";
import { captureScreenUnderCursor } from "../lib/ipc";
import { MEMORY_INTERVAL_MS, screenMemoryFrames, screenMemoryRunning } from "../lib/screenReading";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";
import type { LLMProviderType, Meeting } from "../lib/types";

const set = (screenReading: boolean, provider: string, meeting: string | null) => {
  useConfigStore.setState({ screenReading, llmProvider: provider as LLMProviderType });
  useMeetingStore.setState({ activeMeeting: meeting ? ({ id: meeting } as Meeting) : null });
};
const wait = (ticks: number) => act(async () => { await vi.advanceTimersByTimeAsync(MEMORY_INTERVAL_MS * ticks); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(captureScreenUnderCursor).mockClear();
});

afterEach(() => {
  cleanup();
  set(false, "ollama", null);
  vi.useRealTimers();
});

describe("useScreenMemory", () => {
  it("with the toggle off sets no timer and takes no picture, also in a meeting with a model that reads pictures", async () => {
    set(false, "anthropic", "m1");
    renderHook(() => useScreenMemory());
    expect(vi.getTimerCount()).toBe(0);
    await wait(5);
    expect(captureScreenUnderCursor).not.toHaveBeenCalled();
    expect(screenMemoryRunning()).toBe(false);
  });

  it("does nothing with a model that reads no pictures, or outside a meeting", async () => {
    set(true, "chatgpt_plan", "m1");
    const { unmount } = renderHook(() => useScreenMemory());
    await wait(3);
    unmount();
    set(true, "gemini", null);
    renderHook(() => useScreenMemory());
    await wait(3);
    expect(captureScreenUnderCursor).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("remembers the screen while on in a meeting, and forgets when the toggle goes off", async () => {
    set(true, "anthropic", "m1");
    renderHook(() => useScreenMemory());
    await wait(2);
    expect(screenMemoryFrames()).toHaveLength(2);
    act(() => useConfigStore.setState({ screenReading: false }));
    expect(screenMemoryFrames()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    await wait(3);
    expect(captureScreenUnderCursor).toHaveBeenCalledTimes(2);
  });

  it("forgets when the meeting ends, the model changes to one that reads no pictures, or the view goes away", async () => {
    set(true, "gemini", "m1");
    const { unmount } = renderHook(() => useScreenMemory());
    await wait(1);
    expect(screenMemoryFrames()).toHaveLength(1);
    act(() => useMeetingStore.setState({ activeMeeting: null }));
    expect(screenMemoryFrames()).toHaveLength(0);
    expect(screenMemoryRunning()).toBe(false);

    act(() => useMeetingStore.setState({ activeMeeting: { id: "m2" } as Meeting }));
    await wait(1);
    expect(screenMemoryFrames()).toHaveLength(1);
    act(() => useConfigStore.setState({ llmProvider: "ollama" as LLMProviderType }));
    expect(screenMemoryFrames()).toHaveLength(0);
    expect(screenMemoryRunning()).toBe(false);

    act(() => useConfigStore.setState({ llmProvider: "anthropic" as LLMProviderType }));
    await wait(1);
    expect(screenMemoryFrames()).toHaveLength(1);
    unmount();
    expect(screenMemoryFrames()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
