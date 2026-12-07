import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ get: async () => undefined, set: async () => {}, onKeyChange: async () => () => {} }),
}));
vi.mock("../lib/userAction", () => ({
  runUserAction: vi.fn(() => Promise.resolve()),
  actionLabel: (mode: string) => mode,
}));

import { renderHook } from "@testing-library/react";
import { askAbout, askAgain, suggestAnswer, useAnswerFocus, useAnswerSubjectStore } from "./answerFocus";
import { splitAnswer } from "./responseFormat";
import { runUserAction } from "../lib/userAction";
import { useQuestionStore } from "../stores/questionStore";
import { useStreamStore } from "../stores/streamStore";

const stream = () => useStreamStore.getState();
const questions = () => useQuestionStore.getState();
const subjects = () => useAnswerSubjectStore.getState();
const hear = (text: string, id: string) => questions().addQuestion({ text, confidence: 0.9, timestamp_ms: 1, source: "Them" }, id);
const focus = () => renderHook(() => useAnswerFocus()).result.current;

function finish(requestId: string, mode: string, words: string) {
  stream().startStream(mode as never, "m", "p", { requestId });
  stream().appendToken(words);
  stream().endStream(5);
}

beforeEach(() => {
  vi.mocked(runUserAction).mockReset().mockImplementation(() => Promise.resolve());
  stream().resetForMeeting();
  questions().clear();
  subjects().reset();
});
afterEach(() => {
  questions().clear();
});

describe("which question an answer is for", () => {
  it("an automatic answer carries its question, while it runs and once it is kept", () => {
    hear("What is attachment theory?", "l1");
    questions().markAssisted(0);
    stream().setPending("Assist", "r1");
    questions().setAutoAnswer({ requestId: "r1", segmentId: "l1", question: "What is attachment theory?", early: false, done: Promise.resolve() });
    expect(focus()).toMatchObject({ running: true, subject: "What is attachment theory?", waiting: null });

    finish("r1", "Assist", "Early bonds.");
    const id = stream().currentId!;
    expect(subjects().byResponse[id]).toBe("What is attachment theory?");
    expect(focus()).toMatchObject({ running: false, hasAnswer: true, subject: "What is attachment theory?", waiting: null });
  });

  it("an answer you ask for about a question carries it too; one about nothing in particular has no question", async () => {
    hear("How do you treat anxiety?", "l1");
    vi.mocked(runUserAction).mockImplementationOnce(async (mode) => {
      stream().setPending(mode, "mine");
      finish("mine", mode, "Step by step.");
    });
    await askAbout(questions().questions[0]);
    expect(vi.mocked(runUserAction).mock.calls[0].slice(0, 2)).toEqual(["Assist", "How do you treat anxiety?"]);
    expect(questions().questions[0].assisted).toBe(true);
    expect(focus().subject).toBe("How do you treat anxiety?");

    stream().setPending("Recap", "recap");
    finish("recap", "Recap", "So far.");
    expect(focus()).toMatchObject({ hasAnswer: true, subject: null });
  });

  it("Shorter keeps the question of the answer it shortens", async () => {
    vi.mocked(runUserAction).mockImplementationOnce(async (mode) => {
      stream().setPending(mode, "short");
      finish("short", mode, "In brief.");
    });
    await askAgain("Shorten", "How do you treat anxiety?");
    expect(vi.mocked(runUserAction).mock.calls[0].slice(0, 2)).toEqual(["Shorten", undefined]);
    expect(focus().subject).toBe("How do you treat anxiety?");
  });

  it("a refused request leaves the question waiting, and does not hand its name to the next request", async () => {
    hear("How do you treat anxiety?", "l1");
    vi.mocked(runUserAction).mockRejectedValueOnce({ code: "ai.generationRunning", params: {}, message: "busy" });
    await expect(askAbout(questions().questions[0])).rejects.toBeTruthy();
    expect(questions().questions[0]).toMatchObject({ assisted: false, heldBack: true });
    expect(subjects().next).toBeNull();
    stream().setPending("Recap", "later");
    expect(focus().subject).toBeNull();
  });
});

describe("Suggest the answer (the button and the Assist key)", () => {
  const asked = () => vi.mocked(runUserAction).mock.calls.map((c) => c.slice(0, 2));

  it("answers the newest question while it has no answer on screen, and marks it answered", async () => {
    hear("How do you treat anxiety?", "l1");
    await suggestAnswer();
    expect(asked()).toEqual([["Assist", "How do you treat anxiety?"]]);
    expect(questions().questions[0].assisted).toBe(true);
    // Still nothing on screen for it (the answer failed, or was stopped): pressing again asks again.
    await suggestAnswer();
    expect(asked()).toHaveLength(2);
    expect(asked()[1]).toEqual(["Assist", "How do you treat anxiety?"]);
  });

  it("with the newest question answered, or none heard, it is a suggestion on what was just said", async () => {
    await suggestAnswer();
    expect(asked()).toEqual([["Assist", undefined]]);
    hear("How do you treat anxiety?", "l1");
    questions().markAssisted(0);
    stream().setPending("Assist", "r1");
    finish("r1", "Assist", "Step by step.");
    await suggestAnswer();
    expect(asked()[1]).toEqual(["Assist", undefined]);
  });
});

describe("what the panel is about", () => {
  it("a new question waits until its answer starts; Auto-Answer will take it unless it is held back", () => {
    hear("What is attachment theory?", "l1");
    expect(focus()).toMatchObject({ running: false, hasAnswer: false, answersItself: true });
    expect(focus().waiting?.text).toBe("What is attachment theory?");
    questions().holdBack("l1", "What is attachment theory?");
    expect(focus().answersItself).toBe(false);
    expect(focus().waiting?.text).toBe("What is attachment theory?");
  });

  it("a newer question while another is answered waits, and still waits when that answer is done", () => {
    hear("What is attachment theory?", "l1");
    questions().markAssisted(0);
    stream().setPending("Assist", "r1");
    questions().setAutoAnswer({ requestId: "r1", segmentId: "l1", question: "What is attachment theory?", early: false, done: Promise.resolve() });
    hear("And how do you treat anxiety?", "l2");
    questions().holdBack("l2", "And how do you treat anxiety?");
    expect(focus()).toMatchObject({ running: true, subject: "What is attachment theory?", answersItself: false });
    expect(focus().waiting?.text).toBe("And how do you treat anxiety?");

    finish("r1", "Assist", "Early bonds.");
    expect(focus()).toMatchObject({ running: false, hasAnswer: true, subject: "What is attachment theory?" });
    expect(focus().waiting?.text).toBe("And how do you treat anxiety?");
  });

  it("a failed request keeps its question, so Try again knows what to ask", () => {
    hear("What is attachment theory?", "l1");
    questions().markAssisted(0);
    stream().setPending("Assist", "r1");
    questions().setAutoAnswer({ requestId: "r1", segmentId: "l1", question: "What is attachment theory?", early: false, done: Promise.resolve() });
    stream().setError("ChatGPT is not connected yet.", "siwc.notSignedIn");
    expect(focus()).toMatchObject({ running: false, failed: true, hasAnswer: false, subject: "What is attachment theory?", waiting: null });
    expect(stream().errorCode).toBe("siwc.notSignedIn");
  });

  it("a new meeting forgets the questions of the last one", () => {
    stream().setPending("Assist", "r1");
    useAnswerSubjectStore.setState({ byRequest: { r1: "Old question?" } });
    finish("r1", "Assist", "Old answer.");
    expect(Object.values(subjects().byResponse)).toEqual(["Old question?"]);
    stream().resetForMeeting();
    expect(subjects().byResponse).toEqual({});
    expect(subjects().byRequest).toEqual({});
  });
});

describe("splitAnswer", () => {
  it("the words to say come before the first list; the list and what follows are the key points", () => {
    expect(splitAnswer("Say this first.\nAnd this.\n\n- one\n- two\n\nA closing line.")).toEqual({
      say: "Say this first.\nAnd this.",
      points: "- one\n- two\n\nA closing line.",
    });
    expect(splitAnswer("Intro.\n1. first\n2. second").points).toBe("1. first\n2. second");
  });

  it("an answer without a list, or that starts with one, is all to say", () => {
    expect(splitAnswer("Just two sentences. Nothing else.")).toEqual({ say: "Just two sentences. Nothing else.", points: "" });
    expect(splitAnswer("- only\n- a list")).toEqual({ say: "- only\n- a list", points: "" });
    // Bold text at the start of a line is not a list.
    expect(splitAnswer("**Title**\nBody").points).toBe("");
  });

  it("holds while the words arrive", () => {
    expect(splitAnswer("It is about").points).toBe("");
    expect(splitAnswer("It is about bonds.\n\n- Bow")).toEqual({ say: "It is about bonds.", points: "- Bow" });
  });
});
