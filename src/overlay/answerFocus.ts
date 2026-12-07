// Which question the answer on screen answers, and what the assistant panel should show now.
//
// The answer panel shows one thing at a time: the newest question with its answer. For that it needs
// to know the question each request was for. An automatic answer carries it (questionStore.autoAnswer);
// an answer the user asks for about a question names it here just before asking (`askAbout`). The
// question stays with the finished answer, so History and "the answer from before" can say it too.

import { useMemo } from "react";
import { create } from "zustand";
import { isRefused, runYourAction, sameQuestion } from "../lib/autoAnswer";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { useQuestionStore, type TrackedQuestion } from "../stores/questionStore";
import { useStreamStore } from "../stores/streamStore";

/** How long a named question waits for its request to start (a refused request never does). */
const NEXT_SUBJECT_MS = 5000;

interface AnswerSubjectState {
  /** Request id -> the question it answers. "" is a request without an id (the demo). */
  byRequest: Record<string, string>;
  /** History answer id -> the question it answered. "" is an answer without an id (the demo). */
  byResponse: Record<string, string>;
  /** The question of the request that ran last (a failed request has no id left to look it up by). */
  last: string | null;
  /** The question of the request about to start. */
  next: { question: string; at: number } | null;
  setNext: (question: string | null) => void;
  reset: () => void;
}

export const useAnswerSubjectStore = create<AnswerSubjectState>((set) => ({
  byRequest: {},
  byResponse: {},
  last: null,
  next: null,
  setNext: (question) => set({ next: question ? { question, at: Date.now() } : null }),
  reset: () => set({ byRequest: {}, byResponse: {}, last: null, next: null }),
}));

const runIdOf = (s: { pendingRequestId: string | null; streamRequestId: string | null }) => s.pendingRequestId ?? s.streamRequestId;
const isRunning = (s: { isStreaming: boolean; phase: string }) => s.isStreaming || s.phase !== "idle";

// An automatic answer says which question it is for.
useQuestionStore.subscribe((state) => {
  const auto = state.autoAnswer;
  if (!auto) return;
  const subjects = useAnswerSubjectStore.getState();
  if (subjects.byRequest[auto.requestId] === auto.question) return;
  useAnswerSubjectStore.setState({ byRequest: { ...subjects.byRequest, [auto.requestId]: auto.question }, last: auto.question });
});

useStreamStore.subscribe((state, prev) => {
  const subjects = useAnswerSubjectStore.getState();
  const id = runIdOf(state);
  const prevId = runIdOf(prev);
  // A new meeting: nothing of the last one is left.
  if (prev.responseHistory.length > 0 && state.responseHistory.length === 0 && !state.currentContent) {
    subjects.reset();
    return;
  }
  // A request starts: it takes the question named for it, if any; else it is about no question in particular.
  if (isRunning(state) && (!isRunning(prev) || id !== prevId)) {
    const next = subjects.next && Date.now() - subjects.next.at < NEXT_SUBJECT_MS ? subjects.next.question : null;
    const known = subjects.byRequest[id ?? ""];
    const auto = useQuestionStore.getState().autoAnswer;
    const question = known ?? (auto && id && auto.requestId === id ? auto.question : next);
    useAnswerSubjectStore.setState({
      byRequest: question ? { ...subjects.byRequest, [id ?? ""]: question } : subjects.byRequest,
      last: question ?? null,
      next: null,
    });
    return;
  }
  // The answer is kept: its question goes with it.
  if (state.currentId && state.currentId !== prev.currentId) {
    const question = subjects.byRequest[prevId ?? ""];
    if (question) useAnswerSubjectStore.setState({ byResponse: { ...subjects.byResponse, [state.currentId]: question } });
  }
});

/**
 * Asks for an answer to `question` (the user pressed the button): a running automatic answer gives
 * way, the question is marked as answered, and it goes back to waiting when no answer could start.
 */
export function askAbout(question: Pick<TrackedQuestion, "text" | "segmentId">, mode = "Assist"): Promise<void> {
  const store = useQuestionStore.getState();
  const index = store.questions.findIndex((q) => q.text === question.text && q.segmentId === question.segmentId);
  if (index >= 0) store.markAssisted(index);
  useAnswerSubjectStore.getState().setNext(question.text);
  return runYourAction(mode, mode === "Assist" ? question.text : undefined).catch((err) => {
    useAnswerSubjectStore.getState().setNext(null);
    // Refused (your own earlier answer is still running): the question keeps waiting.
    if (isRefused(err)) useQuestionStore.getState().holdBack(question.segmentId, question.text);
    throw err;
  });
}

/**
 * "Suggest the answer" (its button, the Assist key): the answer to the newest question when that has none on
 * screen, else a suggestion on what was just said. The same rule wherever it is asked from, so the question on
 * top and the answer under it always go together.
 */
export function suggestAnswer(): Promise<void> {
  const newest = useQuestionStore.getState().questions[0];
  const stream = useStreamStore.getState();
  const answerOnScreen = !stream.isStreaming && stream.phase === "idle" && !stream.error && stream.currentContent.trim().length > 0;
  if (newest && (!newest.assisted || newest.heldBack || !answerOnScreen)) return askAbout(newest);
  return runYourAction("Assist");
}

/** Runs `mode` again, or another action on the same subject ("shorter"), keeping the question it is about. */
export function askAgain(mode: string, subject: string | null): Promise<void> {
  useAnswerSubjectStore.getState().setNext(subject);
  return runYourAction(mode, mode === "Assist" && subject ? subject : undefined).catch((err) => {
    useAnswerSubjectStore.getState().setNext(null);
    throw err;
  });
}

export interface AnswerFocus {
  /** A request is being sent or its answer is arriving. */
  running: boolean;
  /** The last request failed: its message is on screen. */
  failed: boolean;
  /** A finished answer is on screen. */
  hasAnswer: boolean;
  /** The question the request running now, the failed one, or the answer on screen is about (null: no question in particular). */
  subject: string | null;
  /** The newest question, when it has no answer yet and is not what `subject` is about. */
  waiting: TrackedQuestion | null;
  /** `waiting` will be answered by itself in a moment (Auto-Answer is on and nothing holds it back). */
  answersItself: boolean;
  /** The newest question heard, answered or not. */
  newest: TrackedQuestion | null;
}

/** What the assistant panel is about right now. */
export function useAnswerFocus(): AnswerFocus {
  const newest = useQuestionStore((s) => s.questions[0] ?? null);
  const auto = useQuestionStore((s) => s.autoAnswer);
  const isStreaming = useStreamStore((s) => s.isStreaming);
  const phase = useStreamStore((s) => s.phase);
  const runId = useStreamStore((s) => s.pendingRequestId ?? s.streamRequestId);
  const currentId = useStreamStore((s) => s.currentId);
  const hasContent = useStreamStore((s) => s.currentContent.trim().length > 0);
  const error = useStreamStore((s) => s.error);
  const byRequest = useAnswerSubjectStore((s) => s.byRequest);
  const byResponse = useAnswerSubjectStore((s) => s.byResponse);
  const last = useAnswerSubjectStore((s) => s.last);
  const autoTrigger = useAIActionsStore((s) => s.configs.globalDefaults.autoTrigger);

  return useMemo(() => {
    const running = isStreaming || phase !== "idle";
    const failed = !running && !!error;
    const hasAnswer = !running && !failed && hasContent;
    const subject = running
      ? byRequest[runId ?? ""] ?? (auto && runId && auto.requestId === runId ? auto.question : null)
      : failed
        ? last
        : hasAnswer
          ? byResponse[currentId ?? ""] ?? null
          : null;
    const unanswered = !!newest && (!newest.assisted || !!newest.heldBack);
    const waiting = newest && unanswered && !(running && sameQuestion(newest.text, subject)) ? newest : null;
    return {
      running,
      failed,
      hasAnswer,
      subject,
      waiting,
      answersItself: autoTrigger && !running && !!waiting && !waiting.assisted && !waiting.heldBack,
      newest,
    };
  }, [newest, auto, isStreaming, phase, runId, currentId, hasContent, error, byRequest, byResponse, last, autoTrigger]);
}
