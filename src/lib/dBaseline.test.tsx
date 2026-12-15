// The footprint of version D (commit 164e761b), taken before version E touched any code: a fixed
// script on a fake clock, and everything that leaves it (when the screen is captured, which bytes
// are prepared, what is sent, what is logged). `dBaseline.json` was recorded on that commit and is
// never recorded again: with the pointer preview off, or not allowed to run, E must behave as D did.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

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
  prepareImage: vi.fn(),
}));
vi.mock("./logger", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./logger")>()),
  logToFile: vi.fn(),
}));

import baseline from "./dBaseline.json";
import { captureScreenUnderCursor } from "./ipc";
import { prepareImage } from "./imageAttachments";
import { logToFile } from "./logger";
import { runUserAction } from "./userAction";
import { MEMORY_INTERVAL_MS, readScreenAndAnswer } from "./screenReading";
import { useScreenMemory } from "../hooks/useScreenMemory";
import { AUTO_TRIGGER_DELAY_MS, QuestionDetector } from "../overlay/QuestionDetector";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";
import { useQuestionStore } from "../stores/questionStore";
import { useStreamStore } from "../stores/streamStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import type { ImageAttachment, LLMProviderType, Meeting, TranscriptSegment } from "./types";

const START = 1_000_000;
type Entry = Record<string, unknown>;
let entries: Entry[] = [];
const note = (what: string, more: Entry = {}) => entries.push({ at: Date.now() - START, what, ...more });

/** The bytes of capture number `n`: different at every call, so each picture can be told from the others. */
const pictureBytes = (n: number) => new Uint8Array([137, 80, n, (n * 7) % 256, 255 - n, n ^ 0x5a]);
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

type Capture = "ok" | "fails" | "slow";
/** How long a slow capture takes: longer than the wait for the screen of an automatic answer. */
const SLOW_MS = 2000;

function fakes(capture: Capture) {
  let n = 0;
  vi.mocked(captureScreenUnderCursor).mockReset().mockImplementation(() => {
    n += 1;
    const mine = n;
    note("capture", { n: mine });
    if (capture === "fails") return Promise.reject("The screen is protected.");
    const png = pictureBytes(mine).buffer as ArrayBuffer;
    if (capture === "ok") return Promise.resolve(png);
    return new Promise<ArrayBuffer>((resolve) => { setTimeout(() => resolve(png), SLOW_MS); });
  });
  // The picture is not decoded here: the base64 of the bytes received stands in for it.
  vi.mocked(prepareImage).mockReset().mockImplementation(async (file: File): Promise<ImageAttachment> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    note("prepare", { name: file.name, type: file.type, bytes: Array.from(bytes) });
    return { media_type: "image/png", data: base64(bytes) };
  });
  vi.mocked(runUserAction).mockReset().mockImplementation((mode, question, opts) => {
    const { requestId, images, ...rest } = opts ?? {};
    note("send", { mode, question: question ?? null, images: images ?? null, requestId: requestId !== undefined, rest });
    return Promise.resolve();
  });
  vi.mocked(logToFile).mockReset().mockImplementation((level, source, message) => {
    // The running totals count every scene before this one: only the event is the footprint.
    note("log", { level, source, message: message.replace(/; totals: .*$/, "") });
  });
}

function Harness() {
  useScreenMemory();
  return <QuestionDetector />;
}

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const settle = async () => { for (let i = 0; i < 4; i++) await advance(0); };

/** The other party says `text` now, and the quiet wait passes. */
async function said(text: string) {
  const line = { id: "them_1", text, speaker: "Them", timestamp_ms: Date.now() - 1200, is_final: true, confidence: 1 } as TranscriptSegment;
  note("said");
  act(() => useTranscriptStore.setState({ segments: [line] }));
  await advance(AUTO_TRIGGER_DELAY_MS);
  await settle();
}

/** The Read the screen button is pressed for a question asked a moment ago. */
async function pressed() {
  act(() => useQuestionStore.getState().addQuestion({ text: "spiegami questa riga", confidence: 1, timestamp_ms: Date.now() - 1800, source: "Them" }));
  note("press");
  await act(async () => {
    void readScreenAndAnswer().then(
      () => { note("pressDone"); },
      (error: unknown) => { note("pressFailed", { message: error instanceof Error ? error.message : String(error) }); },
    );
  });
  // With Auto-Answer on, the question just added is also answered by itself: both take their turn.
  await advance(SLOW_MS);
  await advance(SLOW_MS);
  await settle();
}

interface Setup { spokenRequests: boolean; screenReading: boolean; llmProvider: string; pointerSense: boolean }

async function scene(setup: Setup, capture: Capture, autoTrigger: boolean, script: () => Promise<void>): Promise<Entry[]> {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  entries = [];
  fakes(capture);
  // `pointerSense` is the switch of version E: version D does not know it and must not read it.
  useConfigStore.setState({ ...setup, llmProvider: setup.llmProvider as LLMProviderType } as object);
  const { configs } = useAIActionsStore.getState();
  useAIActionsStore.setState({ configs: { ...configs, globalDefaults: { ...configs.globalDefaults, autoTrigger } } });
  useMeetingStore.setState({ activeMeeting: { id: "m1" } as Meeting });
  render(<Harness />);
  // The memory runs five rounds before anything is asked.
  await advance(MEMORY_INTERVAL_MS * 5);
  await script();
  await advance(MEMORY_INTERVAL_MS * 2);
  cleanup();
  // Whatever is still on its way (a slow capture) comes back, so the next scene starts clean.
  await advance(MEMORY_INTERVAL_MS * 4);
  note("end", { timers: vi.getTimerCount() });
  return entries;
}

const SCENES: Record<string, (setup: Setup) => Promise<Entry[]>> = {
  "visual request, answered by itself": (setup) => scene(setup, "ok", true, () => said("Puoi farmi vedere questo file?")),
  "request about nothing in sight": (setup) => scene(setup, "ok", true, () => said("Come funziona l'indice del database?")),
  "button pressed": (setup) => scene(setup, "ok", false, async () => {
    await advance(1000);
    await pressed();
  }),
  "capture fails": (setup) => scene(setup, "fails", true, async () => {
    await said("Puoi farmi vedere questo file?");
    await advance(1000);
    await pressed();
  }),
  "capture is slow": (setup) => scene(setup, "slow", true, async () => {
    await said("Puoi farmi vedere questo file?");
    await advance(MEMORY_INTERVAL_MS);
    await pressed();
  }),
};

// D as it is used, and the three ways E is switched on without being allowed to run.
const SETUPS: Record<string, Setup> = {
  "pointer preview off": { spokenRequests: true, screenReading: true, llmProvider: "anthropic", pointerSense: false },
  "pointer preview on, spoken requests off": { spokenRequests: false, screenReading: true, llmProvider: "anthropic", pointerSense: true },
  "pointer preview on, a model that reads no pictures": { spokenRequests: true, screenReading: true, llmProvider: "chatgpt_plan", pointerSense: true },
  "pointer preview on, screen reading off": { spokenRequests: true, screenReading: false, llmProvider: "anthropic", pointerSense: true },
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useConfigStore.setState({ spokenRequests: false, screenReading: false, llmProvider: "ollama" as LLMProviderType, pointerSense: false } as object);
  useMeetingStore.setState({ activeMeeting: null });
  useTranscriptStore.setState({ segments: [] });
  useQuestionStore.getState().clear();
  useStreamStore.getState().resetForMeeting();
});

describe("the footprint of version D", () => {
  const recorded = baseline as Record<string, Record<string, Entry[]>>;
  for (const [setupName, setup] of Object.entries(SETUPS)) {
    describe(`with ${setupName}`, () => {
      for (const [sceneName, play] of Object.entries(SCENES)) {
        it(`${sceneName}: as recorded`, async () => {
          const now = JSON.parse(JSON.stringify(await play(setup))) as Entry[];
          expect(recorded[setupName]?.[sceneName]).toBeDefined();
          expect(now).toEqual(recorded[setupName][sceneName]);
        });
      }
    });
  }

  it("the recording shows the screen sent, with the bytes captured, in D's order", () => {
    const sent = recorded["pointer preview off"]["visual request, answered by itself"].filter((e) => e.what === "send");
    expect(sent).toHaveLength(1);
    const images = sent[0].images as ImageAttachment[];
    // The remembered picture first, then the fresh one: capture 6 is the one taken at the question.
    expect(images).toHaveLength(2);
    expect(images[1].data).toBe(base64(pictureBytes(6)));
    expect(images[0].data).not.toBe(images[1].data);
  });
});
