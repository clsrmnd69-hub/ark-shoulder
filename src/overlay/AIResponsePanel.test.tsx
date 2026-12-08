import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ get: async () => undefined, set: async () => {}, onKeyChange: async () => () => {} }),
}));

import { AIResponsePanel, NO_VOICE_AFTER_MS } from "./AIResponsePanel";
import { useAnswerSubjectStore } from "./answerFocus";
import { useQuestionStore } from "../stores/questionStore";
import { useStreamStore } from "../stores/streamStore";
import { useMeetingStore } from "../stores/meetingStore";
import * as selection from "../lib/transcriptSelection";

const openSourceFile = vi.hoisted(() => vi.fn());
vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  openSourceFile: (...args: unknown[]) => openSourceFile(...args),
}));

const T0 = 1_700_000_000_000;
const s = () => useStreamStore.getState();

function answer(mode: string, text: string) {
  act(() => {
    const id = crypto.randomUUID();
    s().setPending(mode, id);
    s().startStream(mode as never, "haiku", "Claude CLI", { requestId: id });
    s().appendToken(text);
    s().endStream(5);
  });
}

describe("AIResponsePanel", () => {
  beforeEach(() => {
    s().resetForMeeting();
    useMeetingStore.setState({ meetingStartTime: T0 });
  });
  afterEach(() => vi.useRealTimers());

  it("says what an answer was about, and the chip takes you back to those lines", () => {
    const reveal = vi.spyOn(selection, "revealSelection").mockReturnValue(true);
    render(<AIResponsePanel />);
    act(() => {
      s().setPending("Assist", "r1", undefined, { segmentIds: ["a", "b", "c"], count: 3 });
      s().startStream("Assist", "haiku", "Claude CLI", { requestId: "r1" });
      s().appendToken("About those");
      s().endStream(5);
    });
    const chip = screen.getByRole("button", { name: "About 3 selected lines" });
    fireEvent.click(chip);
    expect(reveal).toHaveBeenCalledWith(["a", "b", "c"]);
    // an ordinary answer has no chip
    answer("Assist", "plain");
    expect(screen.queryByRole("button", { name: /^About / })).toBeNull();
    reveal.mockRestore();
  });

  it("the chip says 'line' for one", () => {
    render(<AIResponsePanel />);
    act(() => {
      s().setPending("Assist", "r1", undefined, { segmentIds: ["a"], count: 1 });
      s().startStream("Assist", "haiku", "Claude CLI", { requestId: "r1" });
      s().appendToken("x");
      s().endStream(5);
    });
    expect(screen.getByRole("button", { name: "About 1 selected line" })).toBeTruthy();
  });

  it("an answer never loads a remote image", () => {
    const { container } = render(<AIResponsePanel />);
    answer("Assist", "Look ![x](https://evil.test/p.png?d=1) here");
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("[Image: x]");
  });

  it("shows one answer, the newest; the others are behind All answers", () => {
    render(<AIResponsePanel />);
    answer("Assist", "first");
    expect(screen.queryByRole("button", { name: /^All answers/ })).toBeNull();
    answer("Shorten", "second");
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByText("second")).toBeInTheDocument();
    expect(screen.queryByText("first")).toBeNull();
    expect(screen.getByRole("button", { name: "All answers · 2" })).toBeInTheDocument();
  });

  it("All answers lists every answer and opens any; a new request brings back the answer of now", () => {
    render(<AIResponsePanel />);
    for (let i = 0; i < 7; i++) answer(i % 2 ? "Recap" : "Assist", `answer ${i}`);

    fireEvent.click(screen.getByRole("button", { name: "All answers · 7" }));
    const list = screen.getByRole("dialog", { name: "All answers" });
    const items = within(list).getAllByRole("button").filter((b) => b.getAttribute("aria-label") !== "Close answer history");
    expect(items).toHaveLength(7);
    expect(items[0]).toHaveAttribute("aria-current", "true"); // the answer on screen
    expect(items[6]).toHaveTextContent("answer 0");

    fireEvent.click(items[6]);
    expect(screen.queryByRole("dialog", { name: "All answers" })).toBeNull();
    expect(screen.getByText("answer 0")).toBeInTheDocument();
    expect(screen.queryByText("answer 6")).toBeNull();

    // Pin it from there.
    fireEvent.click(screen.getByRole("button", { name: "Pin response" }));
    expect(s().pinnedResponses.map((r) => r.content)).toEqual(["answer 0"]);

    fireEvent.click(screen.getByRole("button", { name: "Back to the answer of now" }));
    expect(screen.getByText("answer 6")).toBeInTheDocument();

    // Looking at an old answer when a new one starts: the view goes to the new one.
    fireEvent.click(screen.getByRole("button", { name: "All answers · 7" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "All answers" })).getAllByRole("button")[7]);
    expect(screen.getByText("answer 0")).toBeInTheDocument();
    answer("Assist", "answer 7");
    expect(screen.getByText("answer 7")).toBeInTheDocument();
  });

  it("history list: arrows move, Escape closes", () => {
    render(<AIResponsePanel />);
    answer("Assist", "a");
    answer("Recap", "b");
    fireEvent.click(screen.getByRole("button", { name: "All answers · 2" }));
    const list = screen.getByRole("dialog", { name: "All answers" });
    const [newest, older] = within(list).getAllByRole("button").slice(1);
    expect(document.activeElement).toBe(newest);
    fireEvent.keyDown(newest, { key: "ArrowDown" });
    expect(document.activeElement).toBe(older);
    fireEvent.keyDown(older, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "All answers" })).toBeNull();
  });

  it("while waiting: what is happening in plain words, no model or timings; then the answer", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const { container } = render(<AIResponsePanel />);

    act(() => s().setPending("FollowUp", "r1"));
    expect(screen.getByText("Preparing the answer…")).toBeInTheDocument();
    expect(screen.getByTestId("answer-heading")).toHaveTextContent("Questions you can ask");

    act(() => {
      vi.advanceTimersByTime(300);
      s().startStream("FollowUp", "haiku", "Claude CLI", {
        requestId: "r1",
        scopeLabel: "Last 5 min",
        newLines: 0,
        sessionKey: "live:m:fast",
      });
    });
    expect(screen.getByText("Preparing the answer…")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/haiku|Claude CLI|no new transcript/);

    act(() => s().setPhase("thinking"));
    expect(screen.getByText("Thinking it over…")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(300);
      s().appendToken("Hello");
    });
    expect(screen.getByText("The answer is arriving…")).toBeInTheDocument();
    expect(screen.getByText("Hello")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(600);
      s().endStream(1000);
    });
    expect(screen.queryByText("The answer is arriving…")).toBeNull();
    // The scope the user picked stays with the answer; the timings are in the AI request log.
    expect(screen.getByText("Last 5 min")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/first words|1\.2 s/);
  });

  it("shows activity lines while streaming and chips after; a notes chip opens the file", async () => {
    openSourceFile.mockResolvedValue(undefined);
    render(<AIResponsePanel />);
    act(() => {
      s().setPending("Assist", "r1", { library: true, tools: false });
      s().startStream("Assist", "m", "Claude CLI", { requestId: "r1" });
      s().addActivity("r1", {
        kind: "notes",
        label: "Searching notes for 'Dana'",
        chip: { kind: "notes", label: "Dana.md", path: "D:\\V\\Dana.md" },
      });
      s().appendToken("Dana owns it.");
    });
    expect(screen.getByText("Searching notes for 'Dana'")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Dana\.md/ })).toBeNull();

    act(() => s().endStream(5));
    expect(screen.queryByText("Searching notes for 'Dana'")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Dana\.md/ }));
    expect(openSourceFile).toHaveBeenCalledWith("D:\\V\\Dana.md");
  });

  it("a sources-failure notice shows above the answer, while it streams and after", () => {
    render(<AIResponsePanel />);
    act(() => {
      s().setPending("Assist", "r2");
      // Before llm_stream_start, as the backend sends it.
      s().addActivity("r2", { kind: "notice", label: "Your sources were not used: Mira did not start.", chip: null });
      s().startStream("Assist", "m", "Claude CLI", { requestId: "r2" });
      s().appendToken("Answer text");
    });
    const notice = screen.getByText("Your sources were not used: Mira did not start.");
    const text = screen.getByText("Answer text");
    expect(notice.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => s().endStream(5));
    expect(screen.getByText("Your sources were not used: Mira did not start.")).toBeInTheDocument();
  });

  it("an answer without sources shows no chip row", () => {
    render(<AIResponsePanel />);
    answer("Assist", "plain answer");
    expect(screen.queryByLabelText("Sources used")).toBeNull();
  });

  it("the empty state says the answer comes by itself, and what to press if it does not", async () => {
    const { useAIActionsStore } = await import("../stores/aiActionsStore");
    render(<AIResponsePanel />);
    expect(screen.getByText("When someone asks you a question, the answer to say appears here by itself.")).toBeInTheDocument();
    expect(screen.getByText("If it does not start, press “Suggest the answer” below.")).toBeInTheDocument();

    const configs = useAIActionsStore.getState().configs;
    act(() => useAIActionsStore.setState({ configs: { ...configs, globalDefaults: { ...configs.globalDefaults, autoTrigger: false } } }));
    expect(screen.getByText("When someone asks you a question, you see it here. For the answer, press “Suggest the answer” below.")).toBeInTheDocument();
    act(() => useAIActionsStore.setState({ configs }));
  });

  it("the empty state says so when the others' audio is off, or nobody was heard for a while", async () => {
    const { useConfigStore } = await import("../stores/configStore");
    const { useTranscriptStore } = await import("../stores/transcriptStore");
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    useMeetingStore.setState({ isRecording: true, audioMode: "online", meetingStartTime: T0 });
    render(<AIResponsePanel />);
    expect(screen.queryByText(/Nothing has been heard from the other person yet/)).toBeNull();
    act(() => {
      vi.advanceTimersByTime(NO_VOICE_AFTER_MS + 5000);
    });
    expect(screen.getByText(/Nothing has been heard from the other person yet/)).toBeInTheDocument();
    // Their first line: the hint goes.
    act(() => useTranscriptStore.getState().appendSegment({ id: "t1", text: "Hello.", speaker: "Them", speaker_id: "them", timestamp_ms: T0, is_final: true, confidence: 1 }));
    expect(screen.queryByText(/Nothing has been heard from the other person yet/)).toBeNull();

    act(() => useConfigStore.setState({ mutedThem: true }));
    expect(screen.getByText("The others' audio is off, so no question can be heard. Switch it back on with “Others' audio off” at the top.")).toBeInTheDocument();
    act(() => {
      useConfigStore.setState({ mutedThem: false });
      useTranscriptStore.getState().clearSegments();
      useMeetingStore.setState({ isRecording: false });
    });
  });
});

describe("AIResponsePanel: the question and its answer", () => {
  const hear = (text: string, id: string) =>
    act(() => useQuestionStore.getState().addQuestion({ text, confidence: 0.9, timestamp_ms: T0, source: "Them" }, id));
  /** An automatic answer to the newest question, as the question engine starts it. */
  const autoAnswer = (requestId: string, words: string | null) =>
    act(() => {
      const q = useQuestionStore.getState().questions[0];
      useQuestionStore.getState().markAssisted(0);
      s().setPending("Assist", requestId);
      useQuestionStore.getState().setAutoAnswer({ requestId, segmentId: q.segmentId!, question: q.text, early: false, done: Promise.resolve() });
      s().startStream("Assist", "m", "p", { requestId });
      if (words !== null) {
        s().appendToken(words);
        s().endStream(5);
      }
    });

  beforeEach(() => {
    s().resetForMeeting();
    useQuestionStore.getState().clear();
    useAnswerSubjectStore.getState().reset();
  });

  it("a new question takes the top and says the answer starts by itself", () => {
    render(<AIResponsePanel />);
    hear("What is attachment theory?", "l1");
    const card = screen.getByTestId("new-question");
    expect(card).toHaveTextContent("New question");
    expect(card).toHaveTextContent("What is attachment theory?");
    expect(card).toHaveTextContent("The answer starts by itself in a moment.");
  });

  it("the answer sits under the question it answers: the words to say first, then the key points as a list", () => {
    const { container } = render(<AIResponsePanel />);
    hear("What is attachment theory?", "l1");
    autoAnswer("r1", "It is about early bonds.\n\n- Bowlby\n- Ainsworth");
    expect(screen.queryByTestId("new-question")).toBeNull();
    const heading = screen.getByTestId("answer-heading");
    expect(heading).toHaveTextContent("You were asked");
    expect(heading).toHaveTextContent("What is attachment theory?");
    const say = container.querySelector(".ark-say")!;
    expect(say).toHaveTextContent("Say this");
    expect(say).toHaveTextContent("It is about early bonds.");
    expect(say).not.toHaveTextContent("Bowlby");
    const points = container.querySelector(".ark-points")!;
    expect(points).toHaveTextContent("Key points");
    expect(within(points as HTMLElement).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Bowlby", "Ainsworth"]);
    expect(heading.compareDocumentPosition(say) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a second question that waits goes on top; the answer of the first steps back under its own question", () => {
    render(<AIResponsePanel />);
    hear("What is attachment theory?", "l1");
    autoAnswer("r1", "It is about early bonds.");
    hear("And how do you treat anxiety?", "l2");
    act(() => useQuestionStore.getState().holdBack("l2", "And how do you treat anxiety?"));
    const card = screen.getByTestId("new-question");
    expect(card).toHaveTextContent("And how do you treat anxiety?");
    expect(card).toHaveTextContent("For the answer, press “Suggest the answer” below.");
    expect(screen.getByText("Answer to the question before")).toBeInTheDocument();
    expect(screen.getByTestId("answer-heading")).toHaveTextContent("What is attachment theory?");
    expect(screen.getByText("It is about early bonds.")).toBeInTheDocument();
  });

  it("a question asked while another is being answered is announced above it", () => {
    render(<AIResponsePanel />);
    hear("What is attachment theory?", "l1");
    autoAnswer("r1", null);
    act(() => s().appendToken("It is"));
    hear("And how do you treat anxiety?", "l2");
    expect(screen.getByTestId("new-question")).toHaveTextContent("And how do you treat anxiety?");
    expect(screen.getByTestId("new-question")).toHaveTextContent("To answer this one instead, press “Answer the new question”.");
    expect(screen.getByTestId("answer-heading")).toHaveTextContent("What is attachment theory?");
  });

  it("a question that waits its turn says its answer starts by itself, with no button to press", () => {
    render(<AIResponsePanel />);
    hear("What is attachment theory?", "l1");
    autoAnswer("r1", null);
    hear("And how do you treat anxiety?", "l2");
    act(() => {
      const q = useQuestionStore.getState().questions[0];
      useQuestionStore.getState().enqueue(q, q.segmentId);
    });
    const card = screen.getByTestId("new-question");
    expect(card).toHaveTextContent("The answer starts by itself as soon as this one finishes.");
    expect(card).not.toHaveTextContent("press");
  });

  it("an answer that is about no question says what it is", () => {
    render(<AIResponsePanel />);
    answer("Recap", "So far: two topics.");
    expect(screen.getByTestId("answer-heading")).toHaveTextContent("The meeting so far");
    answer("Assist", "You could mention the pilot.");
    expect(screen.getByTestId("answer-heading")).toHaveTextContent("Suggestion on what was just said");
  });

  it("ChatGPT not connected: says so in plain words, under the question that got no answer", () => {
    render(<AIResponsePanel />);
    hear("What is attachment theory?", "l1");
    act(() => {
      const q = useQuestionStore.getState().questions[0];
      useQuestionStore.getState().markAssisted(0);
      s().setPending("Assist", "r1");
      useQuestionStore.getState().setAutoAnswer({ requestId: "r1", segmentId: q.segmentId!, question: q.text, early: false, done: Promise.resolve() });
      s().setError("ChatGPT is not connected yet. Go to Settings.", "siwc.notSignedIn");
    });
    expect(screen.getByTestId("answer-heading")).toHaveTextContent("What is attachment theory?");
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("The answer did not arrive");
    expect(alert).toHaveTextContent("Press “Connect ChatGPT” below");
    expect(alert).not.toHaveTextContent("Go to Settings.");
  });

  it("no AI connected at all: says what to do in plain words, not the backend's message", () => {
    render(<AIResponsePanel />);
    for (const code of ["ai.noActiveModel", "ai.noActiveProvider", "ai.noProviderSelected"]) {
      act(() => s().setError("No AI model is chosen. Pick one in Settings, AI.", code));
      const alert = screen.getByRole("alert");
      expect(alert, code).toHaveTextContent("No AI is connected yet");
      expect(alert, code).toHaveTextContent("Press “Connect ChatGPT” below");
      expect(alert, code).not.toHaveTextContent("Pick one in Settings");
    }
  });

  it("quota used up, or any other failure: the reason and Try again", () => {
    render(<AIResponsePanel />);
    act(() => s().setError("quota", "siwc.quotaExceeded"));
    expect(screen.getByRole("alert")).toHaveTextContent("Wait a while, then press “Try again” below.");
    act(() => s().setError("The AI provider reported an error: 500."));
    expect(screen.getByRole("alert")).toHaveTextContent("The AI provider reported an error: 500. Press “Try again” below.");
  });
});
