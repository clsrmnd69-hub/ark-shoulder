// The pointer preview in the automatic answers: a sentence that points at something goes with the
// screen only when the speaker's pointer moved while it was said. `pointingFor` and `pointerRequest`
// are stand-ins here: what they do is tested where they live.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listeners = vi.hoisted(() => ({ update: [] as Array<(e: { segment: unknown }) => void> }));
vi.mock("../lib/events", () => ({
  onQuestionDetected: () => Promise.resolve(() => {}),
  onTranscriptUpdate: (h: (e: { segment: unknown }) => void) => {
    listeners.update.push(h);
    return Promise.resolve(() => { listeners.update.splice(listeners.update.indexOf(h), 1); });
  },
  onTranscriptFinal: () => Promise.resolve(() => {}),
}));
vi.mock("../lib/userAction", () => ({
  runUserAction: vi.fn(() => Promise.resolve()),
  actionLabel: (mode: string) => mode,
}));
vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  cancelGeneration: vi.fn(() => Promise.resolve()),
  captureScreenUnderCursor: vi.fn(),
}));
vi.mock("../lib/imageAttachments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/imageAttachments")>()),
  prepareImage: vi.fn(async (file: File) => ({ media_type: "image/png", data: `size:${file.size}` })),
}));
vi.mock("../lib/logger", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/logger")>()),
  logToFile: vi.fn(),
}));
vi.mock("../lib/pointerSense", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/pointerSense")>()),
  pointingFor: vi.fn(),
}));
vi.mock("../lib/screenReading", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/screenReading")>()),
  pointerRequest: vi.fn(),
}));

import { ModeButtons } from "./ModeButtons";
import { AUTO_TRIGGER_DELAY_MS, QuestionDetector, SCREEN_AUTO_GAP_MS, SCREEN_WAIT_MS } from "./QuestionDetector";
import { runUserAction } from "../lib/userAction";
import { captureScreenUnderCursor } from "../lib/ipc";
import { logToFile } from "../lib/logger";
import { pointingFor, type Pointing } from "../lib/pointerSense";
import { pointerRequest, setPace } from "../lib/screenReading";
import { useStreamStore } from "../stores/streamStore";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { useQuestionStore } from "../stores/questionStore";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";
import { useToastStore } from "../stores/toastStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import type { LLMProviderType, Meeting, TranscriptSegment } from "../lib/types";

const capture = vi.mocked(captureScreenUnderCursor);
const POINTING = "Quanto vale questo numero?";
const PLAIN = "Quanto vale il fatturato?";
const VISUAL = "Allora fammi vedere il file di configurazione.";
const PICTURE = { media_type: "image/jpeg", data: "PIXELS" };

const line = (id: string, text: string, turn?: string): TranscriptSegment =>
  ({ id, text, speaker: "Them", timestamp_ms: 1, is_final: true, confidence: 1, turn }) as TranscriptSegment;

function setUp(on: { spoken?: boolean; reading?: boolean; pointer?: boolean; provider?: string } = {}) {
  useConfigStore.setState({
    spokenRequests: on.spoken ?? true,
    screenReading: on.reading ?? true,
    pointerSense: on.pointer ?? true,
    llmProvider: (on.provider ?? "anthropic") as LLMProviderType,
  });
  const { configs } = useAIActionsStore.getState();
  useAIActionsStore.setState({ configs: { ...configs, globalDefaults: { ...configs.globalDefaults, autoTrigger: true } } });
}

/** What the tracker says of the sentence: whether the pointer moved while it was said. */
const pointer = (moved: boolean) =>
  vi.mocked(pointingFor).mockImplementation((): Pointing => ({ marks: [], main: -1, moved, window: { from: 0, to: 0, known: true } }));
/** The pictures of the pointer request come back with this many circles. */
const circles = (count: number) =>
  vi.mocked(pointerRequest).mockImplementation(async (asked) => ({ question: `[pictures] ${asked().text}`, images: [PICTURE], circles: count }));

const settle = async (ms = 0) => {
  for (let i = 0; i < 4; i++) await act(async () => { await vi.advanceTimersByTimeAsync(i === 0 ? ms : 0); });
};
/** The other party's lines are these now, and the quiet wait passes. */
async function said(...lines: TranscriptSegment[]) {
  act(() => useTranscriptStore.setState({ segments: lines }));
  await settle(AUTO_TRIGGER_DELAY_MS);
}
const answers = () => vi.mocked(runUserAction).mock.calls.map(([, question, opts]) => ({ question, images: opts?.images }));
const logged = () => vi.mocked(logToFile).mock.calls.filter(([, source]) => source === "auto-answer").map(([, , message]) => message);
const notices = () => useToastStore.getState().toasts.map((toast) => toast.message);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-16T10:00:00Z"));
  capture.mockReset().mockResolvedValue(new ArrayBuffer(7));
  vi.mocked(runUserAction).mockReset().mockImplementation(() => Promise.resolve());
  vi.mocked(logToFile).mockClear();
  pointer(false);
  circles(0);
  vi.mocked(pointingFor).mockClear();
  vi.mocked(pointerRequest).mockClear();
  // A meeting of its own for each test: the pause between two screens sent for pointing is per meeting.
  useMeetingStore.setState({ activeMeeting: { id: crypto.randomUUID() } as Meeting });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  listeners.update.length = 0;
  setPace(1000);
  useConfigStore.setState({ spokenRequests: false, screenReading: false, pointerSense: false, llmProvider: "ollama" as LLMProviderType });
  useMeetingStore.setState({ activeMeeting: null });
  useTranscriptStore.setState({ segments: [] });
  useToastStore.setState({ toasts: [] });
  useQuestionStore.getState().clear();
  useStreamStore.getState().resetForMeeting();
});

describe("With the pointer preview on, a sentence that points at something", () => {
  it("goes with the screen when the pointer moved, and the overlay says the screen was sent", async () => {
    setUp();
    pointer(true);
    circles(2);
    render(<QuestionDetector />);
    await said(line("them_1", POINTING));
    await settle();
    expect(pointingFor).toHaveBeenCalledTimes(1);
    expect(vi.mocked(pointingFor).mock.calls[0].slice(0, 3)).toEqual(["them_1", POINTING, Date.now()]);
    expect(pointerRequest).toHaveBeenCalledTimes(1);
    const [asked, how] = vi.mocked(pointerRequest).mock.calls[0];
    expect(how).toBe("auto");
    expect(asked()).toEqual({ text: POINTING, at: 1, segmentId: "them_1" });
    expect(answers()).toEqual([{ question: `[pictures] ${POINTING}`, images: [PICTURE] }]);
    expect(vi.mocked(runUserAction).mock.calls[0][2]?.requestId).toBe(useQuestionStore.getState().autoAnswer?.requestId);
    expect(notices()).toEqual(["Screen sent with the answer"]);
    expect(logged()).toHaveLength(1);
    expect(logged()[0]).toContain("answered (after the quiet wait, with the screen, pointing, circles 2)");
  });

  it("is answered without the screen when the pointer did not move", async () => {
    setUp();
    pointer(false);
    render(<QuestionDetector />);
    await said(line("them_1", POINTING));
    await settle();
    expect(pointingFor).toHaveBeenCalledTimes(1);
    expect(pointerRequest).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ question: POINTING, images: undefined }]);
    expect(notices()).toEqual([]);
    expect(logged()[0]).toContain("answered (after the quiet wait)");
  });

  it("a pointer that moves under a sentence that points at nothing sends no screen", async () => {
    setUp();
    pointer(true);
    render(<QuestionDetector />);
    await said(line("them_1", PLAIN));
    await settle();
    expect(pointingFor).not.toHaveBeenCalled();
    expect(pointerRequest).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ question: PLAIN, images: undefined }]);
    expect(notices()).toEqual([]);
  });

  it("a request about something in sight goes with the screen also when the pointer did not move", async () => {
    setUp();
    pointer(false);
    render(<QuestionDetector />);
    await said(line("them_1", VISUAL));
    await settle();
    expect(pointingFor).not.toHaveBeenCalled();
    expect(pointerRequest).toHaveBeenCalledTimes(1);
    expect(vi.mocked(pointerRequest).mock.calls[0][1]).toBe("auto");
    expect(answers()).toEqual([{ question: `[pictures] ${VISUAL}`, images: [PICTURE] }]);
    expect(notices()).toEqual(["Screen sent with the answer"]);
    // No circle was drawn: the log does not count any.
    expect(logged()[0]).toContain("answered (after the quiet wait, with the screen, request)");
    expect(logged()[0]).not.toContain("circles");
  });

  it("an early guess never takes the screen", async () => {
    setUp();
    pointer(true);
    render(<QuestionDetector />);
    await settle();
    act(() => listeners.update.forEach((h) => h({ segment: line("them_9", POINTING, "eager_end") })));
    await settle();
    expect(pointingFor).not.toHaveBeenCalled();
    expect(pointerRequest).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ question: POINTING, images: undefined }]);
    expect(notices()).toEqual([]);
  });

  it("two such questions within four seconds: the second goes without the screen, a later one with it again", async () => {
    setUp();
    pointer(true);
    render(<QuestionDetector />);
    const first = line("them_1", POINTING);
    const second = line("them_2", "E quella cella cosa contiene?");
    const third = line("them_3", "Ecco, questa riga è giusta?");
    await said(first);
    await settle();
    await said(first, second);
    await settle();
    expect(pointingFor).toHaveBeenCalledTimes(1);
    expect(pointerRequest).toHaveBeenCalledTimes(1);
    expect(answers()[1]).toEqual({ question: second.text, images: undefined });
    expect(notices()).toEqual(["Screen sent with the answer"]);
    act(() => useToastStore.setState({ toasts: [] }));
    await settle(SCREEN_AUTO_GAP_MS);
    await said(first, second, third);
    await settle();
    expect(pointerRequest).toHaveBeenCalledTimes(2);
    expect(answers()[2]).toEqual({ question: `[pictures] ${third.text}`, images: [PICTURE] });
    expect(notices()).toEqual(["Screen sent with the answer"]);
  });

  it("gets the plain answer, and no notice, when the pictures do not come in time", async () => {
    setUp();
    pointer(true);
    vi.mocked(pointerRequest).mockImplementation(() => new Promise(() => {}));
    render(<QuestionDetector />);
    await said(line("them_1", POINTING));
    await settle(SCREEN_WAIT_MS);
    expect(answers()).toEqual([{ question: POINTING, images: undefined }]);
    expect(notices()).toEqual([]);
    expect(logged()[0]).toContain("answered (after the quiet wait, the screen did not come)");
  });

  it("writes no position, picture or word of the question in the log", async () => {
    setUp();
    pointer(true);
    circles(3);
    render(<QuestionDetector />);
    await said(line("them_1", POINTING));
    await settle();
    for (const message of vi.mocked(logToFile).mock.calls.map(([, , text]) => text)) {
      expect(message).not.toMatch(/questo|numero|vale|PIXELS|base64|\d\.\d|\bx\b|\by\b/i);
    }
  });
});

describe("With the pointer preview not running", () => {
  it.each([
    ["its own toggle is off", { pointer: false }],
    ["spoken requests are off", { spoken: false }],
    ["screen reading is off", { reading: false }],
    ["the answer model reads no pictures", { provider: "chatgpt_plan" }],
  ])("nothing is asked of the tracker when %s", async (_why, off) => {
    setUp(off);
    pointer(true);
    render(<QuestionDetector />);
    await said(line("them_1", POINTING));
    await settle();
    expect(pointingFor).not.toHaveBeenCalled();
    expect(pointerRequest).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ question: POINTING, images: undefined }]);
    expect(notices()).toEqual([]);
    expect(logged()[0]).toContain("answered (after the quiet wait)");
  });

  it("a request about something in sight goes as before: the plain pictures, the old log line, no notice", async () => {
    setUp({ pointer: false });
    render(<QuestionDetector />);
    await said(line("them_1", VISUAL));
    await settle();
    expect(pointingFor).not.toHaveBeenCalled();
    expect(pointerRequest).not.toHaveBeenCalled();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(answers()[0].images).toEqual([{ media_type: "image/png", data: "size:7" }]);
    expect(notices()).toEqual([]);
    expect(logged()).toHaveLength(1);
    expect(logged()[0]).toMatch(/^answered \(after the quiet wait, with the screen\);/);
  });
});

describe("The pointer trial in the menu", () => {
  const item = () => {
    if (!screen.queryByRole("menu")) fireEvent.click(screen.getByRole("button", { name: /^More actions/ }));
    return within(screen.getByRole("menu")).getByText(/^Trial: follow the pointer/).closest('[role^="menuitem"]') as HTMLElement;
  };

  it("says when it was slowed down, and stops saying it when the pace is back", () => {
    setUp();
    render(<ModeButtons />);
    expect(item().textContent).toBe("Trial: follow the pointer");
    act(() => setPace(2000));
    expect(item().textContent).toBe("Trial: follow the pointer (slowed down)");
    act(() => setPace(1000));
    expect(item().textContent).toBe("Trial: follow the pointer");
  });

  it("does not say so while the trial is off", () => {
    setUp({ pointer: false });
    render(<ModeButtons />);
    act(() => setPace(3000));
    expect(item().textContent).toBe("Trial: follow the pointer");
  });
});
