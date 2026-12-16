// Version E switched off is version D: with the pointer preview off, or on without something it
// needs, nothing of E runs. No picture is analysed, no line of the transcript is noted, no stop of
// the pointer is looked for, nobody listens to the pictures of the memory; the transcript has as
// many listeners as in D, and there are as many timers as in D.
//
// The numbers of D below were counted on commit 164e761b (version D) with this same script, there
// without the stand-ins for the files D does not have. They are not counted again.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const listening = vi.hoisted(() => ({ added: 0, removed: 0 }));

vi.mock("./events", () => ({
  onQuestionDetected: () => Promise.resolve(() => {}),
  onTranscriptUpdate: () => Promise.resolve(() => {}),
  onTranscriptFinal: () => Promise.resolve(() => {}),
}));
vi.mock("./userAction", () => ({
  runUserAction: vi.fn(() => Promise.resolve()),
  actionLabel: (mode: string) => mode,
}));
vi.mock("./ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ipc")>()),
  cancelGeneration: vi.fn(() => Promise.resolve()),
  captureScreenUnderCursor: vi.fn(),
}));
vi.mock("./imageAttachments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./imageAttachments")>()),
  prepareImage: vi.fn(async (file: File) => ({ media_type: "image/png", data: `size:${file.size}` })),
}));
vi.mock("./logger", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./logger")>()),
  logToFile: vi.fn(),
}));
// The transcript store, with every listener counted: those of the views and those added by hand.
vi.mock("../stores/transcriptStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../stores/transcriptStore")>();
  const { useStore } = await import("zustand");
  const store = real.useTranscriptStore;
  type State = ReturnType<typeof store.getState>;
  const api = {
    getState: store.getState,
    getInitialState: store.getInitialState,
    setState: store.setState,
    subscribe: (listener: (state: State, previous: State) => void) => {
      listening.added += 1;
      const remove = store.subscribe(listener);
      let removed = false;
      return () => {
        if (!removed) listening.removed += 1;
        removed = true;
        remove();
      };
    },
  };
  const counted = Object.assign(<T,>(selector: (state: State) => T) => useStore(api, selector), api);
  return { ...real, useTranscriptStore: counted };
});
// Everything of E, watched; the real functions stay underneath. A call from inside the same file is
// not seen (analyse from the listener of the pictures, pointerRequest from the press): those show
// in what they call next (feed, pointingFor) and in setFrameListener before them.
vi.mock("./pointerSense", { spy: true });
vi.mock("./pointerTrack", { spy: true });
vi.mock("./speechWindow", { spy: true });
vi.mock("./pointerPictures", { spy: true });
vi.mock("./screenReading", { spy: true });

import { captureScreenUnderCursor } from "./ipc";
import { logToFile } from "./logger";
import { analyse, pointingFor } from "./pointerSense";
import { pointerPictures } from "./pointerPictures";
import { feed } from "./pointerTrack";
import { MEMORY_INTERVAL_MS, pointerRequest, readScreenAndAnswer, setFrameListener } from "./screenReading";
import { noteLine } from "./speechWindow";
import { runUserAction } from "./userAction";
import { useScreenMemory } from "../hooks/useScreenMemory";
import { ModeButtons } from "../overlay/ModeButtons";
import { AUTO_TRIGGER_DELAY_MS, QuestionDetector } from "../overlay/QuestionDetector";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";
import { useQuestionStore } from "../stores/questionStore";
import { useStreamStore } from "../stores/streamStore";
import { useToastStore } from "../stores/toastStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import type { LLMProviderType, Meeting, TranscriptSegment } from "./types";

const START = 1_000_000;

function Harness() {
  useScreenMemory();
  return (
    <>
      <QuestionDetector />
      <ModeButtons />
    </>
  );
}

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const settle = async () => { for (let i = 0; i < 4; i++) await advance(0); };
const line = (id: string, text: string) =>
  ({ id, text, speaker: "Them", timestamp_ms: Date.now() - 1200, is_final: true, confidence: 1 }) as TranscriptSegment;

interface Setup { spokenRequests: boolean; screenReading: boolean; llmProvider: string; pointerSense: boolean }
interface Counted {
  /** Listeners added to the transcript store from the start to the end of the meeting view. */
  added: number;
  /** Listeners still there while the view is up, and once it is gone. */
  live: number;
  left: number;
  /** Timers waiting: with the memory running, at the end of the script, with the view gone. */
  timers: [number, number, number];
}

/**
 * A meeting from start to end: the memory turns, a request to see something, a sentence that points
 * at something on a line that grows, the Read the screen button, more than a minute of quiet.
 */
async function meeting(setup: Setup): Promise<Counted> {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  let n = 0;
  vi.mocked(captureScreenUnderCursor).mockReset().mockImplementation(async () => new Uint8Array([137, 80, (n += 1) % 256]).buffer as ArrayBuffer);
  vi.mocked(runUserAction).mockReset().mockImplementation(() => Promise.resolve());
  useConfigStore.setState({ ...setup, llmProvider: setup.llmProvider as LLMProviderType } as object);
  const { configs } = useAIActionsStore.getState();
  useAIActionsStore.setState({ configs: { ...configs, globalDefaults: { ...configs.globalDefaults, autoTrigger: true } } });
  useMeetingStore.setState({ activeMeeting: { id: "m1" } as Meeting });
  listening.added = 0;
  listening.removed = 0;
  for (const spy of [analyse, feed, noteLine, pointingFor, pointerRequest, pointerPictures, setFrameListener]) vi.mocked(spy).mockClear();

  render(<Harness />);
  await advance(MEMORY_INTERVAL_MS * 5);
  const running = vi.getTimerCount();

  act(() => useTranscriptStore.setState({ segments: [line("them_1", "Puoi farmi vedere questo file?")] }));
  await advance(AUTO_TRIGGER_DELAY_MS);
  await settle();
  await advance(6000);
  act(() => useTranscriptStore.setState({
    segments: [line("them_1", "Puoi farmi vedere questo file?"), line("them_2", "Quanto vale")],
  }));
  await advance(400);
  act(() => useTranscriptStore.setState({
    segments: [line("them_1", "Puoi farmi vedere questo file?"), line("them_2", "Quanto vale questo numero qui?")],
  }));
  await advance(AUTO_TRIGGER_DELAY_MS);
  await settle();
  await advance(3000);

  act(() => useQuestionStore.getState().addQuestion({ text: "spiegami questa riga", confidence: 1, timestamp_ms: Date.now() - 1800, source: "Them" }));
  await act(async () => { void readScreenAndAnswer().catch(() => {}); });
  await advance(4000);
  await settle();
  await advance(70_000);
  await settle();

  const live = listening.added - listening.removed;
  const atEnd = vi.getTimerCount();
  cleanup();
  await advance(MEMORY_INTERVAL_MS * 4);
  return { added: listening.added, live, left: listening.added - listening.removed, timers: [running, atEnd, vi.getTimerCount()] };
}

const OFF: Record<string, Setup> = {
  "pointer preview off": { spokenRequests: true, screenReading: true, llmProvider: "anthropic", pointerSense: false },
  "pointer preview on, spoken requests off": { spokenRequests: false, screenReading: true, llmProvider: "anthropic", pointerSense: true },
  "pointer preview on, a model that reads no pictures": { spokenRequests: true, screenReading: true, llmProvider: "chatgpt_plan", pointerSense: true },
  "pointer preview on, screen reading off": { spokenRequests: true, screenReading: false, llmProvider: "anthropic", pointerSense: true },
};

// Counted on version D: the two listeners are those of the question view; the one timer is the
// screen memory, which in D does not run without a model that reads pictures or with reading off.
const D_OFF: Counted = { added: 2, live: 2, left: 0, timers: [1, 1, 0] };
const D_NO_SPOKEN: Counted = { added: 2, live: 2, left: 0, timers: [1, 1, 0] };
const D_NO_PICTURES: Counted = { added: 2, live: 2, left: 0, timers: [0, 0, 0] };
const D_NO_READING: Counted = { added: 2, live: 2, left: 0, timers: [0, 0, 0] };

/** What version D counts for the same meeting (commit 164e761b). */
const IN_D: Record<string, Counted> = {
  "pointer preview off": D_OFF,
  "pointer preview on, spoken requests off": D_NO_SPOKEN,
  "pointer preview on, a model that reads no pictures": D_NO_PICTURES,
  "pointer preview on, screen reading off": D_NO_READING,
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useConfigStore.setState({ spokenRequests: false, screenReading: false, llmProvider: "ollama" as LLMProviderType, pointerSense: false } as object);
  useMeetingStore.setState({ activeMeeting: null });
  useTranscriptStore.setState({ segments: [] });
  useToastStore.setState({ toasts: [] });
  useQuestionStore.getState().clear();
  useStreamStore.getState().resetForMeeting();
});

describe.each(Object.entries(OFF))("With %s", (name, setup) => {
  it("nothing of the pointer preview is ever called", async () => {
    await meeting(setup);
    expect(analyse).not.toHaveBeenCalled();
    expect(feed).not.toHaveBeenCalled();
    expect(noteLine).not.toHaveBeenCalled();
    expect(pointingFor).not.toHaveBeenCalled();
    expect(pointerRequest).not.toHaveBeenCalled();
    expect(pointerPictures).not.toHaveBeenCalled();
    expect(setFrameListener).not.toHaveBeenCalled();
  });

  it("the transcript has the listeners it has in D, and none is left behind", async () => {
    const counted = await meeting(setup);
    expect(counted.added).toBe(IN_D[name].added);
    expect(counted.live).toBe(IN_D[name].live);
    expect(counted.left).toBe(0);
  });

  it("there are the timers there are in D, and none once the meeting view is gone", async () => {
    const counted = await meeting(setup);
    expect(counted.timers).toEqual(IN_D[name].timers);
  });

  it("the log has no line of the pointer preview", async () => {
    vi.mocked(logToFile).mockClear();
    await meeting(setup);
    const sources = vi.mocked(logToFile).mock.calls.map(([, source]) => source);
    expect(sources).not.toContain("pointer");
    for (const [, , message] of vi.mocked(logToFile).mock.calls) expect(message).not.toMatch(/pointing|circle|pictures of the pointer/);
  });
});

describe("With the pointer preview on and everything it needs (so that the watch above is known to see)", () => {
  const on: Setup = { spokenRequests: true, screenReading: true, llmProvider: "anthropic", pointerSense: true };

  it("the same meeting does call it, with one listener more on the transcript and no timer more", async () => {
    const counted = await meeting(on);
    expect(setFrameListener).toHaveBeenCalled();
    expect(analyse).toHaveBeenCalled();
    expect(noteLine).toHaveBeenCalled();
    // For the sentence that points, for the two requests by themselves and for the press (the one with an end).
    expect(vi.mocked(pointingFor).mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(vi.mocked(pointingFor).mock.calls.filter(([, , , until]) => until !== undefined)).toHaveLength(1);
    // The press calls pointerRequest from inside its own file, where no watch sees it: it shows in pointingFor.
    expect(vi.mocked(pointerRequest).mock.calls.map(([, how]) => how)).toEqual(["auto", "auto"]);
    expect(counted.added).toBe(D_OFF.added + 1);
    expect(counted.live).toBe(D_OFF.live + 1);
    expect(counted.left).toBe(0);
    expect(counted.timers).toEqual(D_OFF.timers);
  });
});
