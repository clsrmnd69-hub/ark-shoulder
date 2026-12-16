import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Transcript event handlers the component subscribes, so a test can send lines.
const listeners = vi.hoisted(() => ({
  update: [] as Array<(e: { segment: unknown }) => void>,
  final: [] as Array<(e: { segment: unknown }) => void>,
}));
vi.mock("../lib/events", () => {
  const subscribe = (list: Array<(e: { segment: unknown }) => void>) => (h: (e: { segment: unknown }) => void) => {
    list.push(h);
    return Promise.resolve(() => { list.splice(list.indexOf(h), 1); });
  };
  return {
    onQuestionDetected: () => Promise.resolve(() => {}),
    onTranscriptUpdate: subscribe(listeners.update),
    onTranscriptFinal: subscribe(listeners.final),
  };
});
vi.mock("../lib/userAction", () => ({ runUserAction: vi.fn(() => Promise.resolve()) }));
vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  cancelGeneration: vi.fn(() => Promise.resolve()),
}));

import { ModeButtons } from "./ModeButtons";
import { AUTO_TRIGGER_DELAY_MS, QuestionDetector, QuestionPanel, lastSentence, looksLikeQuestion, newestQuestion } from "./QuestionDetector";
import { packList } from "../lib/italianQuestions";
import italianPack from "../../src-tauri/resources/question-packs/it.toml?raw";
import italianCases from "../../src-tauri/resources/question-packs/it.cases.tsv?raw";
import { runUserAction } from "../lib/userAction";
import { cancelGeneration } from "../lib/ipc";
import { useStreamStore } from "../stores/streamStore";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { useQuestionStore } from "../stores/questionStore";
import { BackendError } from "../lib/backendMessage";
import { useToastStore } from "../stores/toastStore";
import { useConfigStore } from "../stores/configStore";
import { DEFAULT_SOURCES_CONFIG, useSourcesStore } from "../stores/sourcesStore";
import { resetMeetingScopedStores } from "../stores/resetMeeting";
import { useTranscriptStore } from "../stores/transcriptStore";
import { useSpeakerStore } from "../stores/speakerStore";
import type { GlobalDefaults, TranscriptSegment, TurnSignal } from "../lib/types";

const seg = (text: string, is_final = true): TranscriptSegment =>
  ({ id: "them_1", text, speaker: "Them", timestamp_ms: 1, is_final, confidence: 1 }) as TranscriptSegment;

function setDefaults(defaults: Partial<GlobalDefaults>) {
  const { configs } = useAIActionsStore.getState();
  useAIActionsStore.setState({ configs: { ...configs, globalDefaults: { ...configs.globalDefaults, ...defaults } } });
}

const setAutoTrigger = (on: boolean) => setDefaults({ autoTrigger: on });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.mocked(runUserAction).mockReset().mockImplementation(() => Promise.resolve());
  vi.mocked(cancelGeneration).mockClear();
  useQuestionStore.getState().clear();
  useStreamStore.getState().resetForMeeting();
  listeners.update.length = 0;
  listeners.final.length = 0;
});

/** A line from the other party carrying a provider turn signal. */
const turnLine = (text: string, turn: TurnSignal, id = "them_t1"): TranscriptSegment =>
  ({ id, text, speaker: "Them", timestamp_ms: 1, is_final: turn === "end", confidence: 1, turn }) as TranscriptSegment;

/** Delivers a line as the transcript events do (store first, as useTranscript does). */
function send(line: TranscriptSegment) {
  act(() => {
    if (line.is_final) useTranscriptStore.setState({ segments: [line] });
    for (const h of [...(line.is_final ? listeners.final : listeners.update)]) h({ segment: line });
  });
}

/** Lets queued Auto-Answer steps (and their stops) finish. */
async function settle() {
  for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}

/** Answers keep running until cancelled, like real streams. */
function answersRunUntilStopped() {
  const running = new Map<string, () => void>();
  vi.mocked(runUserAction).mockImplementation((_mode, _q, opts) => {
    const id = opts?.requestId ?? "?";
    useStreamStore.setState({ isStreaming: true, streamRequestId: id });
    return new Promise<void>((resolve) => running.set(id, resolve));
  });
  vi.mocked(cancelGeneration).mockImplementation(async (id) => {
    useStreamStore.setState({ isStreaming: false, streamRequestId: null });
    if (id) running.get(id)?.();
  });
}

const askedFor = () => vi.mocked(runUserAction).mock.calls.map((c) => c[1]);
const requestOf = (n: number) => vi.mocked(runUserAction).mock.calls[n][2]?.requestId;

describe("Auto-Answer with the provider's turn signals (Cartesia, Deepgram Flux)", () => {
  it("answers as soon as the provider says the speaker finished, with no quiet wait", async () => {
    vi.useFakeTimers();
    setAutoTrigger(true);
    render(<QuestionDetector />);
    send(turnLine("Thanks. What would you do first?", "end"));
    await settle();
    expect(askedFor()).toEqual(["What would you do first?"]);
    // The quiet wait doesn't answer it a second time.
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_TRIGGER_DELAY_MS * 3); });
    expect(runUserAction).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Answered")).toBeTruthy();
  });

  it("starts early on 'probably done' and keeps that answer when the turn ends the same", async () => {
    vi.useFakeTimers();
    setAutoTrigger(true);
    render(<QuestionDetector />);
    send(turnLine("What would you do first?", "eager_end"));
    await settle();
    expect(askedFor()).toEqual(["What would you do first?"]);
    send(turnLine("What would you do first?", "end"));
    await settle();
    expect(runUserAction).toHaveBeenCalledTimes(1);
    expect(cancelGeneration).not.toHaveBeenCalled();
  });

  it("stops the early answer when they keep talking, and answers the whole question at the end", async () => {
    vi.useFakeTimers();
    setAutoTrigger(true);
    answersRunUntilStopped();
    render(<QuestionDetector />);
    send(turnLine("What would you do", "eager_end"));
    await settle();
    const early = requestOf(0);
    send(turnLine("What would you do", "resumed"));
    await settle();
    expect(cancelGeneration).toHaveBeenCalledWith(early);
    expect(screen.queryByText("Answered")).toBeNull();

    send(turnLine("What would you do if the build broke?", "end"));
    await settle();
    expect(askedFor()).toEqual(["What would you do", "What would you do if the build broke?"]);
  });

  it("replaces the early answer when the turn ends with a different question", async () => {
    vi.useFakeTimers();
    setAutoTrigger(true);
    answersRunUntilStopped();
    render(<QuestionDetector />);
    send(turnLine("What would you do?", "eager_end"));
    await settle();
    send(turnLine("What would you do if the build broke?", "end"));
    await settle();
    expect(cancelGeneration).toHaveBeenCalledWith(requestOf(0));
    expect(askedFor()).toEqual(["What would you do?", "What would you do if the build broke?"]);
  });

  it("never stops an answer you asked for: the question waits as a card to click", async () => {
    vi.useFakeTimers();
    setAutoTrigger(true);
    useStreamStore.setState({ isStreaming: true, streamRequestId: "yours" });
    render(<QuestionDetector />);
    send(turnLine("What would you do first?", "end"));
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_TRIGGER_DELAY_MS * 3); });
    expect(runUserAction).not.toHaveBeenCalled();
    expect(cancelGeneration).not.toHaveBeenCalled();
    expect(screen.getByText(/What would you do first\?/)).toBeTruthy();
    expect(screen.queryByText("Answered")).toBeNull();
  });

  it("clicking another question during an automatic answer stops it and answers yours", async () => {
    vi.useFakeTimers();
    setAutoTrigger(true);
    answersRunUntilStopped();
    useQuestionStore.getState().addQuestion(
      { text: "Which database did you pick?", confidence: 1, timestamp_ms: 1, source: "Them" }, "them_old");
    useQuestionStore.getState().markAssisted(0);
    useQuestionStore.getState().holdBack("them_old", "Which database did you pick?");
    render(<QuestionDetector />);
    send(turnLine("What would you do first?", "end"));
    await settle();
    const automatic = requestOf(0);

    fireEvent.click(screen.getByText(/Which database did you pick\?/));
    await settle();
    expect(cancelGeneration).toHaveBeenCalledWith(automatic);
    expect(askedFor()).toEqual(["What would you do first?", "Which database did you pick?"]);
    // The question it stopped goes back to a card to click.
    expect(useQuestionStore.getState().questions[0]).toMatchObject({ assisted: false, heldBack: true });
  });

  it("clicking the question being answered doesn't restart its answer", async () => {
    vi.useFakeTimers();
    setAutoTrigger(true);
    answersRunUntilStopped();
    render(<QuestionDetector />);
    send(turnLine("What would you do first?", "end"));
    await settle();

    fireEvent.click(screen.getByRole("button", { name: /Question: What would you do first\?/ }));
    await settle();
    expect(cancelGeneration).not.toHaveBeenCalled();
    expect(runUserAction).toHaveBeenCalledTimes(1);
  });

  it("a click that gets no answer stays a card to click, and says why", async () => {
    vi.useFakeTimers();
    setAutoTrigger(false);
    vi.mocked(runUserAction).mockRejectedValue(new BackendError({ code: "ai.generationRunning", params: {}, message: "An answer is already being written." }));
    useQuestionStore.getState().addQuestion(
      { text: "What would you do first?", confidence: 1, timestamp_ms: 1, source: "Them" }, "them_1");
    render(<QuestionDetector />);

    fireEvent.click(screen.getByRole("button", { name: /Question: What would you do first\?/ }));
    await settle();
    expect(screen.queryByText("Answered")).toBeNull();
    expect(useToastStore.getState().toasts.map((t) => t.message)).toContain("Another answer is still running");
  });

  it("answers nothing on turn signals with Auto-Answer off", async () => {
    vi.useFakeTimers();
    setAutoTrigger(false);
    render(<QuestionDetector />);
    send(turnLine("What would you do first?", "eager_end"));
    send(turnLine("What would you do first?", "end"));
    await settle();
    expect(runUserAction).not.toHaveBeenCalled();
  });
});

describe("Auto-Answer without turn signals (Deepgram Nova and the others)", () => {
  it("a refused automatic answer leaves the question to click, not marked answered", async () => {
    vi.useFakeTimers();
    setAutoTrigger(true);
    useStreamStore.setState({ isStreaming: true, streamRequestId: "yours" });
    useTranscriptStore.setState({ segments: [seg("What would you do first?")] });
    render(<QuestionDetector />);
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_TRIGGER_DELAY_MS * 3); });
    await settle();
    expect(runUserAction).not.toHaveBeenCalled();
    expect(screen.queryByText("Answered")).toBeNull();
  });

  it("a line that grows into another question replaces the running automatic answer", async () => {
    vi.useFakeTimers();
    setAutoTrigger(true);
    answersRunUntilStopped();
    useTranscriptStore.setState({ segments: [seg("What would you do")] });
    render(<QuestionDetector />);
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_TRIGGER_DELAY_MS); });
    await settle();
    expect(askedFor()).toEqual(["What would you do"]);

    act(() => useTranscriptStore.setState({ segments: [seg("What would you do if the build broke?")] }));
    await settle();
    expect(cancelGeneration).toHaveBeenCalledWith(requestOf(0));
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_TRIGGER_DELAY_MS - 1); });
    expect(runUserAction).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await settle();
    expect(askedFor()).toEqual(["What would you do", "What would you do if the build broke?"]);
  });
});

describe("A question that comes while an answer is being written", () => {
  const first = "What would you do first?";
  const second = "Which database did you pick?";
  const third = "How long would it take?";
  // The running answer ends as a real stream does.
  const finishAnswer = () => act(() => useStreamStore.getState().endStream(0));

  async function askDuringAnswer(...questions: string[]) {
    vi.useFakeTimers();
    setAutoTrigger(true);
    answersRunUntilStopped();
    // No lines left over from the test before.
    useTranscriptStore.setState({ segments: [] });
    render(<><QuestionDetector /><ModeButtons /></>);
    send(turnLine(first, "end", "them_q1"));
    await settle();
    questions.forEach((q, i) => send(turnLine(q, "end", `them_q${i + 2}`)));
    await settle();
  }

  it("waits its turn without interrupting the answer, and says so", async () => {
    await askDuringAnswer(second);
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_TRIGGER_DELAY_MS * 3); });
    expect(askedFor()).toEqual([first]);
    expect(cancelGeneration).not.toHaveBeenCalled();
    expect(useStreamStore.getState().isRunning(requestOf(0)!)).toBe(true);
    expect(screen.getByText("Next up: answered as soon as the current answer finishes")).toBeTruthy();
  });

  it("is answered with no click as soon as that answer finishes", async () => {
    await askDuringAnswer(second);
    finishAnswer();
    await settle();
    expect(askedFor()).toEqual([first, second]);
    expect(useQuestionStore.getState().queued).toBeNull();
    expect(useQuestionStore.getState().questions[0]).toMatchObject({ text: second, assisted: true });
    expect(screen.queryByText(/^Next up/)).toBeNull();
  });

  it("is answered as well when that answer fails", async () => {
    await askDuringAnswer(second);
    act(() => useStreamStore.getState().setError("The provider did not answer"));
    await settle();
    expect(askedFor()).toEqual([first, second]);
  });

  it("only the newest one waits: an older one stays a card to click", async () => {
    await askDuringAnswer(second, third);
    finishAnswer();
    await settle();
    expect(askedFor()).toEqual([first, third]);
    // The answer to the third one finishes too: the second isn't answered late.
    finishAnswer();
    await settle();
    expect(askedFor()).toEqual([first, third]);
    expect(useQuestionStore.getState().questions.find((q) => q.text === second)).toMatchObject({ assisted: false });
  });

  it("never queues a question you asked yourself", async () => {
    await askDuringAnswer();
    send({ ...turnLine(second, "end", "you_1"), speaker: "User" });
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_TRIGGER_DELAY_MS * 3); });
    expect(useQuestionStore.getState().queued).toBeNull();
    finishAnswer();
    await settle();
    expect(askedFor()).toEqual([first]);
  });

  it("isn't answered once you stop the answer", async () => {
    await askDuringAnswer(second);
    fireEvent.click(screen.getByRole("button", { name: /^Stop/ }));
    await settle();
    expect(cancelGeneration).toHaveBeenCalledTimes(1);
    expect(useStreamStore.getState().isStreaming).toBe(false);
    expect(askedFor()).toEqual([first]);
    expect(useQuestionStore.getState().queued).toBeNull();
    // It stays a card to click.
    expect(screen.getByText(/Which database did you pick\?/)).toBeTruthy();
    expect(screen.queryByText(/^Next up/)).toBeNull();
  });

  it("isn't answered once the meeting is over", async () => {
    await askDuringAnswer(second);
    await act(async () => { await resetMeetingScopedStores(); });
    await settle();
    expect(useQuestionStore.getState().queued).toBeNull();
    expect(askedFor()).toEqual([first]);
  });
});

describe("Auto-Trigger", () => {
  it("answers a question once the other party has been quiet for a moment", () => {
    vi.useFakeTimers();
    setAutoTrigger(true);
    useTranscriptStore.setState({ segments: [seg("Thanks for joining. What would you do first?")] });
    render(<QuestionDetector />);
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS - 100));
    expect(runUserAction).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(100));
    expect(runUserAction).toHaveBeenCalledWith("Assist", "What would you do first?", expect.anything());
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS * 3));
    expect(runUserAction).toHaveBeenCalledTimes(1);
  });

  it("waits while they keep talking, and answers the finished question", () => {
    vi.useFakeTimers();
    setAutoTrigger(true);
    useTranscriptStore.setState({ segments: [seg("What would you do")] });
    render(<QuestionDetector />);
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS - 500));
    act(() => useTranscriptStore.setState({ segments: [seg("What would you do if the build broke?", false)] }));
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS - 500));
    act(() => useTranscriptStore.setState({ segments: [seg("What would you do if the build broke?")] }));
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS - 1));
    expect(runUserAction).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(runUserAction).toHaveBeenCalledWith("Assist", "What would you do if the build broke?", expect.anything());
  });

  it("only shows the question when turned off", () => {
    vi.useFakeTimers();
    setAutoTrigger(false);
    useTranscriptStore.setState({ segments: [seg("What would you do first?")] });
    render(<QuestionDetector />);
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS * 3));
    expect(runUserAction).not.toHaveBeenCalled();
    expect(screen.getByText(/What would you do first\?/)).toBeTruthy();
  });
});

describe("QuestionPanel", () => {
  it("keeps detecting with Auto-Answer off, so the user picks what to answer", () => {
    vi.useFakeTimers();
    setDefaults({ questionDetection: true, autoTrigger: false });
    useTranscriptStore.setState({ segments: [seg("What would you do first?")] });
    render(<QuestionPanel />);
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS * 3));
    expect(runUserAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Get AI assistance for this question" }));
    expect(runUserAction).toHaveBeenCalledWith("Assist", "What would you do first?", { sources: expect.objectContaining({ library: true }) });
  });

  it("shows nothing and answers nothing with detection off", () => {
    vi.useFakeTimers();
    setDefaults({ questionDetection: false, autoTrigger: true });
    useTranscriptStore.setState({ segments: [seg("What would you do first?")] });
    render(<QuestionPanel />);
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS * 3));
    expect(screen.queryByText(/What would you do first\?/)).toBeNull();
    expect(runUserAction).not.toHaveBeenCalled();
    setDefaults({ questionDetection: true });
  });
});

describe("QuestionPanel coming back (layout switch, Settings)", () => {
  const question = "What would you do first?";

  it("doesn't answer an answered question again, and still shows it as answered", () => {
    vi.useFakeTimers();
    setDefaults({ questionDetection: true, autoTrigger: true });
    useTranscriptStore.setState({ segments: [seg(question)] });
    const { unmount } = render(<QuestionPanel />);
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS));
    expect(runUserAction).toHaveBeenCalledTimes(1);

    unmount();
    render(<QuestionPanel />);
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS * 3));
    expect(runUserAction).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Already answered" })).toBeTruthy();
  });

  it("shows a question asked while away without answering it, then answers the next one", () => {
    vi.useFakeTimers();
    setDefaults({ questionDetection: true, autoTrigger: true });
    useTranscriptStore.setState({ segments: [] });
    const { unmount } = render(<QuestionPanel />);
    unmount();

    useTranscriptStore.setState({ segments: [seg(question)] });
    render(<QuestionPanel />);
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS * 3));
    expect(screen.getByText(/What would you do first\?/)).toBeTruthy();
    expect(runUserAction).not.toHaveBeenCalled();

    act(() => useTranscriptStore.setState({
      segments: [seg(question), { ...seg("And how long would it take?"), id: "them_2" }],
    }));
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS));
    expect(runUserAction).toHaveBeenCalledWith("Assist", "And how long would it take?", expect.anything());
  });

  it("doesn't answer a question still waiting when the panel went away", () => {
    vi.useFakeTimers();
    setDefaults({ questionDetection: true, autoTrigger: true });
    useTranscriptStore.setState({ segments: [seg(question)] });
    const { unmount } = render(<QuestionPanel />);
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS - 1));
    unmount();

    render(<QuestionPanel />);
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS * 3));
    expect(runUserAction).not.toHaveBeenCalled();
    expect(screen.getByText(/What would you do first\?/)).toBeTruthy();
  });

  it("keeps a dismissed question dismissed", () => {
    setDefaults({ questionDetection: true, autoTrigger: false });
    useTranscriptStore.setState({ segments: [seg(question)] });
    const { unmount } = render(<QuestionPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss question" }));
    unmount();

    render(<QuestionPanel />);
    expect(screen.queryByText(/What would you do first\?/)).toBeNull();
  });

  it("starts empty in a new meeting, and answers its first question", async () => {
    setDefaults({ questionDetection: true, autoTrigger: true });
    useTranscriptStore.setState({ segments: [seg(question)] });
    const { unmount } = render(<QuestionPanel />);
    expect(screen.getByText(/What would you do first\?/)).toBeTruthy();
    unmount();

    await resetMeetingScopedStores();
    vi.useFakeTimers();
    render(<QuestionPanel />);
    expect(screen.queryByText(/What would you do first\?/)).toBeNull();

    // Same line id as the last meeting's: the new meeting's line is still checked.
    act(() => useTranscriptStore.setState({ segments: [seg(question)] }));
    act(() => vi.advanceTimersByTime(AUTO_TRIGGER_DELAY_MS));
    expect(runUserAction).toHaveBeenCalledWith("Assist", question, expect.anything());
  });
});

describe("QuestionDetector", () => {
  it("checks the newest sentence of a line", () => {
    expect(lastSentence("So here's the situation. What would you do?")).toBe("What would you do?");
    expect(looksLikeQuestion(lastSentence("We run preview days. How many do you run"))).toBe(true);
  });

  it("finds Chinese and Japanese questions", () => {
    expect(lastSentence("今天讨论进度。计划完成了吗？")).toBe("计划完成了吗？");
    expect(lastSentence("ありがとうございます。\n準備できましたか")).toBe("準備できましたか");
    for (const q of ["计划完成了？", "准备好了吗", "你的计划呢", "這個問題怎麼解決", "准备什么时候发布", "いつ始めますか。", "一緒に行きませんか"]) {
      expect(looksLikeQuestion(q), q).toBe(true);
    }
    for (const s of ["会议结束了。", "我们开始吧", "没什么问题", "无论如何都要按时完成", "会議は終了しました。", "とても静か", "コーヒーとか"]) {
      expect(looksLikeQuestion(s), s).toBe(false);
    }
  });

  it("answers an order or a 'parlami di' only with spoken requests on", () => {
    const orders = ["Scrivi in chat il link del documento", "Scrivete i prossimi passi", "Parlami del piano di rilascio", "Ci parli del budget"];
    const chatter = ["Scrivi tu dopo", "Fai pure", "Fai con calma", "Ieri ho scritto al cliente"];
    useConfigStore.setState({ spokenRequests: false });
    for (const s of orders.slice(0, 2)) expect(looksLikeQuestion(s), s).toBe(false);
    useConfigStore.setState({ spokenRequests: true });
    try {
      for (const s of orders) expect(looksLikeQuestion(s), s).toBe(true);
      for (const s of chatter) expect(looksLikeQuestion(s), s).toBe(false);
    } finally {
      useConfigStore.setState({ spokenRequests: false });
    }
  });

  it("ignores a bare tag, which leaves nothing to answer", () => {
    for (const tag of ["Right?", "right", "Okay?", "Yeah, right?", "So, right?", "You know?", "Isn't it?", "Really?"]) {
      expect(looksLikeQuestion(tag), tag).toBe(false);
    }
    for (const q of ["Why?", "Is that right?", "Right now?", "And you?", "Can you start?"]) {
      expect(looksLikeQuestion(q), q).toBe(true);
    }
  });

  it("finds Italian meeting questions, also without a question mark", () => {
    for (const q of [
      "Quanto costa il servizio completo", "Mi può dire quando scade l'offerta", "Allora, cosa ne pensa di questa soluzione",
      "Senta, può mandarci il listino aggiornato", "Ci sono costi nascosti?", "Vorrei sapere i tempi dell'assistenza",
      "Come funziona il rinnovo", "Qual è il costo annuale", "È possibile pagare in tre rate",
    ]) {
      expect(looksLikeQuestion(q), q).toBe(true);
    }
    for (const s of [
      "Come ho detto prima, il prezzo resta invariato.", "Quanto al pagamento, possiamo fare due rate.",
      "Perfetto, ci aggiorniamo la settimana prossima.", "Le confermo che la consegna è entro fine mese.",
      "Mi sente?", "Vero?", "Scusi, come?", "Ok, d'accordo?", "Ci siete?", "Come in",
    ]) {
      expect(looksLikeQuestion(s), s).toBe(false);
    }
    expect(lastSentence("Quanto costa la versione completa? Vero?")).toBe("Quanto costa la versione completa?");
  });

  it("finds psychology questions as a speech engine writes them, and leaves the rest alone", () => {
    for (const q of [
      "cos'è il rinforzo negativo", "eh allora cos'è il rinforzo negativo", "mi spiega la differenza tra ansia e paura",
      "vorrei capire come funziona la terapia cognitivo comportamentale", "le chiedo cosa ne pensa di freud",
      "secondo lei l'intelligenza è ereditaria", "e invece per quanto riguarda l'attaccamento", "e nei bambini",
      "e nei bambini?", "perché?", "in che senso", "sì sì ho capito grazie e invece cos'è il rinforzo negativo",
      "Senta, qual è la differenza tra empatia e simpatia", "perché si sogna", "si può guarire dalla depressione",
    ]) {
      expect(looksLikeQuestion(q), q).toBe(true);
    }
    for (const s of [
      "mi sente", "si vede lo schermo?", "Può ripetere?", "aspetti un attimo", "allora le faccio una domanda",
      "grazie mille", "buonasera, tutto bene?", "perché mia madre era molto ansiosa", "prima perché ero stanco",
      "come dicevo prima ho letto un libro su jung", "ecco questo è quello che volevo sapere", "mi dica",
      "quando ero piccolo avevo paura del buio", "sa mia sorella fa la psicologa", "la domanda è questa",
    ]) {
      expect(looksLikeQuestion(s), s).toBe(false);
    }
  });

  it("reads the Italian lists of the engine's pack, and agrees with the pack's own cases", () => {
    for (const list of ["starters", "patterns", "not_questions", "tags", "lead_ins"]) {
      expect(packList(italianPack, list).length, list).toBeGreaterThan(30);
    }
    expect(packList(italianPack, "starters")).toContain("cos'è");
    // Every case of it.cases.tsv the engine gets right, the window gets right too (the engine finds a
    // question in any sentence of a case; the window checks each sentence as it becomes the newest one).
    const wrong: string[] = [];
    for (const line of italianCases.split(/\r?\n/)) {
      if (!line.trim() || line.startsWith("#")) continue;
      const [kind, text, mark] = line.split("\t");
      if (mark === "known-miss") continue;
      const sentences = text.match(/[^.?!]+[.?!]*/gu) ?? [text];
      const found = sentences.some((sentence) => looksLikeQuestion(sentence));
      if (found !== (kind === "q")) wrong.push(`${kind} ${text}`);
    }
    expect(wrong).toEqual([]);
  });

  it("looks past a trailing tag for the question before it", () => {
    expect(lastSentence("Is that what you were thinking about? Right?")).toBe("Is that what you were thinking about?");
    expect(lastSentence("Can something change? Okay? Yeah, right?")).toBe("Can something change?");
    expect(lastSentence("Right?")).toBe("Right?");
  });

  it("finds a question a line gains after its first final", () => {
    useTranscriptStore.setState({ segments: [seg("So here's the situation.")] });
    render(<QuestionDetector />);
    expect(screen.queryByText(/What would you do/)).toBeNull();

    act(() => useTranscriptStore.setState({ segments: [seg("So here's the situation. What would you do?")] }));
    expect(screen.getByText(/What would you do\?/)).toBeTruthy();
  });

  it("finds a question with a few more words after it in the same line, and answers it", async () => {
    expect(newestQuestion("Qual è la differenza tra ansia e paura? Grazie.")).toBe("Qual è la differenza tra ansia e paura?");
    expect(newestQuestion("Cosa ne pensa della terapia breve? Glielo chiedo perché ho un paziente difficile."))
      .toBe("Cosa ne pensa della terapia breve?");
    expect(newestQuestion("Che cosa ne pensa del DSM-5? Io ho qualche dubbio.")).toBe("Che cosa ne pensa del DSM-5?");
    expect(newestQuestion("lei come gestisce lo stress allora mi dica")).toBe("lei come gestisce lo stress allora mi dica");
    // The newest question wins, and a statement stays a statement.
    expect(newestQuestion("Cos'è il transfert? Ah, e come si cura l'insonnia? Grazie.")).toBe("Ah, e come si cura l'insonnia?");
    expect(newestQuestion("Come dicevo, ho letto un libro su Jung. Grazie mille.")).toBeNull();
    // A question far behind in a long line was not left for you to answer.
    const talk = "Succede che il paziente smette di venire e non si sa più niente di lui per mesi e mesi e poi un giorno torna come se nulla fosse.";
    expect(newestQuestion(`Che cosa succede? ${talk}`)).toBeNull();
    // What was there at the last check is not found again when the line goes on.
    expect(newestQuestion("Cos'è il transfert? Grazie.", "Cos'è il transfert?")).toBeNull();
    expect(newestQuestion("Cos'è il transfert? E il controtransfert?", "Cos'è il transfert?")).toBe("E il controtransfert?");

    vi.useFakeTimers();
    setAutoTrigger(true);
    useTranscriptStore.setState({ segments: [seg("Qual è la differenza tra ansia e paura? Grazie.")] });
    render(<QuestionDetector />);
    expect(screen.getByText(/Qual è la differenza tra ansia e paura\?/)).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_TRIGGER_DELAY_MS + 50); });
    expect(askedFor()).toEqual(["Qual è la differenza tra ansia e paura?"]);
  });

  it("a dismissed question does not come back when its line goes on", () => {
    useTranscriptStore.setState({ segments: [seg("Cos'è il transfert?")] });
    render(<QuestionDetector />);
    act(() => useQuestionStore.getState().dismiss(0));
    act(() => useTranscriptStore.setState({ segments: [seg("Cos'è il transfert? Grazie.")] }));
    expect(useQuestionStore.getState().questions).toEqual([]);
  });

  it("questions about the call itself are not questions to answer, and leave the answer on screen alone", async () => {
    for (const s of [
      "Che ore sono?", "Scusi, che ore sono?", "Ha finito?", "Posso condividere lo schermo?", "Mi sente?", "Si vede?",
      "La sento?", "Possiamo cominciare?", "Ci siete tutti?", "Qualcuno ha domande?", "Chi vuole intervenire?",
      "Come si chiama?", "Sbaglio?", "È d'accordo?", "Che dire?", "Come dire?", "Capisce cosa intendo?",
      "Quale onore averla qui.", "Dove c'è amore non c'è paura.",
    ]) {
      expect(looksLikeQuestion(s), s).toBe(false);
    }
    for (const q of ["Come si chiama questo disturbo?", "Che ore di sonno servono a un adulto?", "Ha finito gli studi in Italia?"]) {
      expect(looksLikeQuestion(q), q).toBe(true);
    }

    vi.useFakeTimers();
    setAutoTrigger(true);
    useTranscriptStore.setState({ segments: [seg("Scusi, posso condividere lo schermo?")] });
    render(<QuestionDetector />);
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTO_TRIGGER_DELAY_MS * 3); });
    expect(useQuestionStore.getState().questions).toEqual([]);
    expect(runUserAction).not.toHaveBeenCalled();
  });
});

describe("Personal sources and automatic answers", () => {
  const providerBefore = useConfigStore.getState().llmProvider;

  /** Claude subscription, a notes folder and a ready tool, both pills on. */
  function bothPillsOn() {
    useConfigStore.setState({ llmProvider: "claude_cli" });
    useSourcesStore.setState({
      config: {
        ...DEFAULT_SOURCES_CONFIG,
        notes_folders: [{ id: "f1", label: "Vault", path: "D:\Vault", enabled: true }],
        mcp_servers: [
          {
            id: "s1", key: "mira", label: "Mira", enabled: true, needs_sign_in: false, env: [],
            transport: { type: "stdio", command: "node", args: [] },
            tools: [{ name: "person_brief", full_name: "mcp__mira__person_brief", allowed: true }],
            last_check: { ok: true, tool_count: 1, error: null, checked_at_ms: 1 },
          },
        ],
      },
      toggles: { library: true, tools: true },
    });
  }

  afterEach(() => {
    useConfigStore.setState({ llmProvider: providerBefore });
    useSourcesStore.setState({ config: DEFAULT_SOURCES_CONFIG, toggles: { library: false, tools: false } });
  });

  it("Auto-Answer never sends sources, even with both pills on", async () => {
    vi.useFakeTimers();
    setAutoTrigger(true);
    bothPillsOn();
    render(<QuestionDetector />);
    send(turnLine("Thanks. What would you do first?", "end"));
    await settle();
    expect(askedFor()).toEqual(["What would you do first?"]);
    const opts = vi.mocked(runUserAction).mock.calls[0][2] as Record<string, unknown>;
    expect(opts).not.toHaveProperty("sources");
  });

  it("clicking a question card is your own request, so it sends the pills that are on", async () => {
    vi.useFakeTimers();
    setAutoTrigger(false);
    bothPillsOn();
    useQuestionStore.getState().addQuestion(
      { text: "Which database did you pick?", confidence: 1, timestamp_ms: 1, source: "Them" }, "them_old");
    render(<QuestionDetector />);
    fireEvent.click(screen.getByText(/Which database did you pick\?/));
    await settle();
    expect(vi.mocked(runUserAction)).toHaveBeenCalledWith(
      "Assist", "Which database did you pick?", { sources: { library: true, tools: true } },
    );
  });
});

describe("who asked", () => {
  const onlineLine = (id: string, text: string, tag: string): TranscriptSegment =>
    ({ id, text, speaker: "Them", speaker_id: "them", speaker_tag: tag, timestamp_ms: 1, is_final: true, confidence: 1 }) as TranscriptSegment;

  function twoRemotePeople() {
    const speakers = useSpeakerStore.getState();
    speakers.initForOnline();
    speakers.ensureRemoteSpeaker("S1");
    speakers.ensureRemoteSpeaker("S2");
  }

  afterEach(() => {
    useSpeakerStore.getState().reset();
    useTranscriptStore.setState({ segments: [] });
  });

  it("shows 'Alice asked' with the full question, and follows a rename made after the question", () => {
    twoRemotePeople();
    useSpeakerStore.getState().renameSpeaker("them:S1", "Alice");
    const long = "Could you walk us through how you would design the retry policy for the payment service when the upstream provider is slow?";
    render(<QuestionDetector />);
    act(() => { useTranscriptStore.setState({ segments: [onlineLine("l1", long, "S1")] }); });
    expect(screen.getByTestId("question-asker").textContent).toBe("Alice asked");
    // the whole question is on the card, not cut
    expect(screen.getByText(new RegExp(long.slice(0, 40)))).toBeTruthy();
    expect(screen.getByText(/retry policy for the payment service when the upstream provider is slow\?/)).toBeTruthy();
    act(() => { useSpeakerStore.getState().renameSpeaker("them:S1", "Alice Chen"); });
    expect(screen.getByTestId("question-asker").textContent).toBe("Alice Chen asked");
  });

  it("a name given after an unnamed question was asked shows up on the same card", () => {
    twoRemotePeople();
    render(<QuestionDetector />);
    act(() => { useTranscriptStore.setState({ segments: [onlineLine("l1", "What is your notice period?", "S2")] }); });
    expect(screen.getByTestId("question-asker").textContent).toBe("Speaker 2 asked");
    act(() => { useSpeakerStore.getState().renameSpeaker("them:S2", "Bob"); });
    expect(screen.getByTestId("question-asker").textContent).toBe("Bob asked");
  });

  it("says nothing extra when the other side is one unnamed voice", () => {
    useSpeakerStore.getState().initForOnline();
    useSpeakerStore.getState().ensureRemoteSpeaker("S1");
    render(<QuestionDetector />);
    act(() => { useTranscriptStore.setState({ segments: [onlineLine("l1", "What is your notice period?", "S1")] }); });
    expect(screen.getByText(/What is your notice period\?/)).toBeTruthy();
    expect(screen.queryByTestId("question-asker")).toBeNull();
  });

  it("an in-person question belongs to the diarized person who asked", () => {
    useSpeakerStore.getState().initForInPerson(true);
    useSpeakerStore.getState().addSpeaker("speaker_0");
    useSpeakerStore.getState().addSpeaker("speaker_1");
    useSpeakerStore.getState().renameSpeaker("speaker_1", "Carol");
    render(<QuestionDetector />);
    act(() => {
      useTranscriptStore.setState({
        segments: [{ id: "l1", text: "How big is the team?", speaker: "Them", speaker_id: "speaker_1", timestamp_ms: 1, is_final: true, confidence: 1 } as TranscriptSegment],
      });
    });
    expect(screen.getByTestId("question-asker").textContent).toBe("Carol asked");
  });

  it("the question remembers the speaker, not the name", () => {
    twoRemotePeople();
    useSpeakerStore.getState().renameSpeaker("them:S2", "Bob");
    render(<QuestionDetector />);
    act(() => { useTranscriptStore.setState({ segments: [onlineLine("l1", "What is your notice period?", "S2")] }); });
    expect(useQuestionStore.getState().questions[0]).toMatchObject({ speakerKey: "them:S2" });
    expect(JSON.stringify(useQuestionStore.getState().questions[0])).not.toContain("Bob");
  });

  it("an Auto-Answer turn line carries its speaker too", async () => {
    vi.useFakeTimers();
    setAutoTrigger(true);
    twoRemotePeople();
    const line = { ...turnLine("What would you do first?", "end"), speaker_id: "them", speaker_tag: "S1" } as TranscriptSegment;
    render(<QuestionDetector />);
    send(line);
    await settle();
    expect(useQuestionStore.getState().questions[0]).toMatchObject({ speakerKey: "them:S1", assisted: true });
  });
});

describe("Auto-Answer and the silent answer of the more precise suggestions trial", () => {
  afterEach(() => {
    useConfigStore.setState({ preciseHints: false });
  });

  /** The automatic answer to a line, then the model answering it with `text`. */
  async function autoAnswered(text: string) {
    vi.useFakeTimers();
    setAutoTrigger(true);
    render(<QuestionDetector />);
    send(turnLine("Franco, tu cosa ne pensi?", "end"));
    await settle();
    expect(vi.mocked(runUserAction).mock.calls[0][0]).toBe("Assist");
    const requestId = requestOf(0)!;
    const stream = useStreamStore.getState();
    stream.setPending("Assist", requestId);
    stream.startStream("Assist", "m", "p", { requestId });
    stream.appendToken(text);
    const whileArriving = useStreamStore.getState().currentContent;
    stream.endStream(10);
    return whileArriving;
  }

  it("off: a hyphen from the model is shown and kept, as today", async () => {
    expect(await autoAnswered("-")).toBe("-");
    expect(useStreamStore.getState().currentContent).toBe("-");
    expect(useStreamStore.getState().responseHistory.map((r) => r.content)).toEqual(["-"]);
  });

  it("on: a hyphen from the model is neither shown nor kept", async () => {
    useConfigStore.setState({ preciseHints: true });
    expect(await autoAnswered("-")).toBe("");
    expect(useStreamStore.getState().currentContent).toBe("");
    expect(useStreamStore.getState().responseHistory).toEqual([]);
  });

  it("on: an answer that starts with a bullet point stays", async () => {
    useConfigStore.setState({ preciseHints: true });
    expect(await autoAnswered("- punto")).toBe("- punto");
    expect(useStreamStore.getState().responseHistory.map((r) => r.content)).toEqual(["- punto"]);
  });
});

describe("Auto-Answer, the silent answer, and an Assist prompt of the user's", () => {
  const builtIn = useAIActionsStore.getState().configs.actions.Assist;

  afterEach(() => {
    useConfigStore.setState({ preciseHints: false });
    const { configs } = useAIActionsStore.getState();
    useAIActionsStore.setState({ configs: { ...configs, actions: { ...configs.actions, Assist: builtIn } } });
  });

  it("on, but the precise prompt is not the one sent: a hyphen from the model is shown and kept", async () => {
    useConfigStore.setState({ preciseHints: true });
    const { configs } = useAIActionsStore.getState();
    useAIActionsStore.setState({
      configs: { ...configs, actions: { ...configs.actions, Assist: { ...builtIn, systemPrompt: "Mine.", isDefaultPrompt: false } } },
    });
    vi.useFakeTimers();
    setAutoTrigger(true);
    render(<QuestionDetector />);
    send(turnLine("Franco, tu cosa ne pensi?", "end"));
    await settle();
    const requestId = requestOf(0)!;
    const stream = useStreamStore.getState();
    stream.setPending("Assist", requestId);
    stream.startStream("Assist", "m", "p", { requestId });
    stream.appendToken("-");
    expect(useStreamStore.getState().currentContent).toBe("-");
    stream.endStream(10);
    expect(useStreamStore.getState().responseHistory.map((r) => r.content)).toEqual(["-"]);
  });
});
