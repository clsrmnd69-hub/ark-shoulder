import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/events", () => ({
  onQuestionDetected: () => Promise.resolve(() => {}),
  onTranscriptUpdate: () => Promise.resolve(() => {}),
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
// The picture is not decoded here: its size stands in for it.
vi.mock("../lib/imageAttachments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/imageAttachments")>()),
  prepareImage: vi.fn(async (file: File) => ({ media_type: "image/png", data: `size:${file.size}` })),
}));

import { ModeButtons } from "./ModeButtons";
import { AUTO_TRIGGER_DELAY_MS, QuestionDetector, SCREEN_WAIT_MS } from "./QuestionDetector";
import { runUserAction } from "../lib/userAction";
import { captureScreenUnderCursor } from "../lib/ipc";
import { useStreamStore } from "../stores/streamStore";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { useQuestionStore } from "../stores/questionStore";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import type { LLMProviderType, Meeting, TranscriptSegment } from "../lib/types";

const capture = vi.mocked(captureScreenUnderCursor);
const seg = (text: string): TranscriptSegment =>
  ({ id: "them_1", text, speaker: "Them", timestamp_ms: 1, is_final: true, confidence: 1 }) as TranscriptSegment;

function setUp(spokenRequests: boolean, screenReading: boolean, provider = "anthropic") {
  useConfigStore.setState({ spokenRequests, screenReading, llmProvider: provider as LLMProviderType });
  const { configs } = useAIActionsStore.getState();
  useAIActionsStore.setState({ configs: { ...configs, globalDefaults: { ...configs.globalDefaults, autoTrigger: true } } });
}

/** The other party says `text`, and the quiet wait passes. */
async function said(text: string) {
  useTranscriptStore.setState({ segments: [seg(text)] });
  render(<QuestionDetector />);
  await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_TRIGGER_DELAY_MS); });
}
const settle = async (ms = 0) => {
  for (let i = 0; i < 4; i++) await act(async () => { await vi.advanceTimersByTimeAsync(i === 0 ? ms : 0); });
};

beforeEach(() => {
  vi.useFakeTimers();
  capture.mockReset().mockResolvedValue(new ArrayBuffer(7));
  vi.mocked(runUserAction).mockReset().mockImplementation(() => Promise.resolve());
  useMeetingStore.setState({ activeMeeting: { id: "m1" } as Meeting });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useConfigStore.setState({ spokenRequests: false, screenReading: false, llmProvider: "ollama" as LLMProviderType });
  useMeetingStore.setState({ activeMeeting: null });
  useTranscriptStore.setState({ segments: [] });
  useQuestionStore.getState().clear();
  useStreamStore.getState().resetForMeeting();
});

describe("A spoken request about something in sight", () => {
  it("is answered with the screen when both previews are on, once and not also without it", async () => {
    setUp(true, true);
    await said("Allora fammi vedere il file di configurazione.");
    await settle();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(runUserAction).toHaveBeenCalledTimes(1);
    const [mode, question, opts] = vi.mocked(runUserAction).mock.calls[0];
    expect(mode).toBe("Assist");
    expect(question).toContain("captured at this moment");
    expect(question?.endsWith("Allora fammi vedere il file di configurazione.")).toBe(true);
    expect(opts?.images).toEqual([{ media_type: "image/png", data: "size:7" }]);
    expect(opts?.requestId).toBe(useQuestionStore.getState().autoAnswer?.requestId);
    expect(screen.getByText("Answered")).toBeTruthy();
    await settle(AUTO_TRIGGER_DELAY_MS * 3);
    expect(runUserAction).toHaveBeenCalledTimes(1);
  });

  it("is answered without the screen when the request is about nothing in sight", async () => {
    setUp(true, true);
    await said("Spiegami come funziona l'indice.");
    await settle();
    expect(capture).not.toHaveBeenCalled();
    expect(runUserAction).toHaveBeenCalledWith("Assist", "Spiegami come funziona l'indice.", { requestId: expect.any(String) });
  });

  it.each([
    ["screen reading is off", true, false, "anthropic"],
    ["the answer model reads no pictures", true, true, "chatgpt_plan"],
  ])("is answered without the screen when %s", async (_why, spoken, reading, provider) => {
    setUp(spoken, reading, provider);
    await said("Allora fammi vedere il file di configurazione.");
    await settle();
    expect(capture).not.toHaveBeenCalled();
    expect(runUserAction).toHaveBeenCalledTimes(1);
    expect(runUserAction).toHaveBeenCalledWith("Assist", "Allora fammi vedere il file di configurazione.", { requestId: expect.any(String) });
  });

  it("with both previews off nothing is captured, and a question is answered as before", async () => {
    setUp(false, false);
    await said("Puoi farmi vedere questo file?");
    await settle();
    expect(capture).not.toHaveBeenCalled();
    expect(runUserAction).toHaveBeenCalledTimes(1);
    expect(runUserAction).toHaveBeenCalledWith("Assist", "Puoi farmi vedere questo file?", { requestId: expect.any(String) });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gets the plain answer when the screen cannot be captured", async () => {
    setUp(true, true);
    capture.mockRejectedValue("The screen is protected.");
    await said("Mostrami il log degli errori.");
    await settle();
    expect(runUserAction).toHaveBeenCalledTimes(1);
    expect(runUserAction).toHaveBeenCalledWith("Assist", "Mostrami il log degli errori.", { requestId: expect.any(String) });
  });

  it("gets the plain answer when the capture takes too long", async () => {
    setUp(true, true);
    let finish: (value: ArrayBuffer) => void = () => {};
    capture.mockImplementation(() => new Promise<ArrayBuffer>((resolve) => { finish = resolve; }));
    await said("Mostrami il log degli errori.");
    await settle(SCREEN_WAIT_MS - 100);
    expect(runUserAction).not.toHaveBeenCalled();
    await settle(100);
    expect(runUserAction).toHaveBeenCalledTimes(1);
    expect(runUserAction).toHaveBeenCalledWith("Assist", "Mostrami il log degli errori.", { requestId: expect.any(String) });
    // The late picture is dropped: no second answer.
    finish(new ArrayBuffer(7));
    await settle();
    expect(runUserAction).toHaveBeenCalledTimes(1);
  });

  it("gets the plain answer when the answer model changes to one that reads no pictures while the screen is read", async () => {
    setUp(true, true);
    let finish: (value: ArrayBuffer) => void = () => {};
    capture.mockImplementation(() => new Promise<ArrayBuffer>((resolve) => { finish = resolve; }));
    await said("Mostrami il log degli errori.");
    act(() => useConfigStore.setState({ llmProvider: "ollama" as LLMProviderType }));
    finish(new ArrayBuffer(7));
    await settle();
    expect(runUserAction).toHaveBeenCalledTimes(1);
    expect(runUserAction).toHaveBeenCalledWith("Assist", "Mostrami il log degli errori.", { requestId: expect.any(String) });
  });

  it("is not answered when the meeting ends while the screen is read", async () => {
    setUp(true, true);
    let finish: (value: ArrayBuffer) => void = () => {};
    capture.mockImplementation(() => new Promise<ArrayBuffer>((resolve) => { finish = resolve; }));
    await said("Mostrami il log degli errori.");
    act(() => {
      useMeetingStore.setState({ activeMeeting: null });
      useQuestionStore.getState().clear();
    });
    finish(new ArrayBuffer(7));
    await settle();
    expect(runUserAction).not.toHaveBeenCalled();
  });
});

describe("The Read the screen button", () => {
  const readButton = () => screen.getByRole("button", { name: /Read(ing)? the screen/ }) as HTMLButtonElement;

  it("is busy and cannot be pressed while the screen is captured, then goes back", async () => {
    setUp(false, true);
    let finish: (value: ArrayBuffer) => void = () => {};
    capture.mockImplementation(() => new Promise<ArrayBuffer>((resolve) => { finish = resolve; }));
    render(<ModeButtons />);
    expect(readButton().disabled).toBe(false);
    expect(readButton().textContent).toBe("Read the screen");
    await act(async () => { readButton().click(); });
    expect(readButton().disabled).toBe(true);
    expect(readButton().textContent).toBe("Reading the screen…");
    await act(async () => { readButton().click(); });
    expect(capture).toHaveBeenCalledTimes(1);
    finish(new ArrayBuffer(7));
    await settle();
    expect(readButton().disabled).toBe(false);
    expect(readButton().textContent).toBe("Read the screen");
    expect(runUserAction).toHaveBeenCalledTimes(1);
    expect(vi.mocked(runUserAction).mock.calls[0][2]?.images).toHaveLength(1);
  });

  it("is not there with screen reading off", () => {
    setUp(false, false);
    render(<ModeButtons />);
    expect(screen.queryByRole("button", { name: /Read(ing)? the screen/ })).toBeNull();
  });
});
