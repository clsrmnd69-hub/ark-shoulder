import { afterEach, describe, expect, it } from "vitest";
import { launchDemo, exitDemo } from "./demoEngine";
import { liveInterviewScenario } from "./scenarios/liveInterview";
import { liveLectureScenario } from "./scenarios/liveLecture";
import { settingsScenario } from "./scenarios/settings";
import { useQuestionStore } from "../stores/questionStore";
import { useStreamStore } from "../stores/streamStore";
import { useAnswerSubjectStore } from "../overlay/answerFocus";
import { useDemoStore } from "./demoStore";
import type { DetectedQuestion } from "../lib/types";

const LAST = "And how do you monitor the health of such a pipeline in production?";
const question: DetectedQuestion = { text: LAST, confidence: 0.8, timestamp_ms: 184000, source: "Interviewer" };

afterEach(() => {
  if (useDemoStore.getState().isDemoActive) exitDemo();
  useQuestionStore.getState().clear();
  useAnswerSubjectStore.getState().reset();
});

describe("demo mode and the questions", () => {
  it("the live demo brings its own questions, all answered, so nothing is left to ask the real AI", () => {
    launchDemo(liveInterviewScenario, "screenshot");
    const { questions, checkLine } = useQuestionStore.getState();
    expect(questions).toHaveLength(4);
    expect(questions[0].text).toBe(LAST);
    expect(questions.every((q) => q.assisted)).toBe(true);
    // The demo's lines count as already checked: a mounted question panel would find nothing new in them.
    expect(checkLine("demo-seg-107", LAST)).toBe(false);
    // The answer on screen is there (not a request still being sent) and says which question it is for.
    expect(useStreamStore.getState().phase).toBe("idle");
    expect(useStreamStore.getState().currentContent).not.toBe("");
    expect(useAnswerSubjectStore.getState().byResponse[""]).toBe(LAST);
  });

  it("a demo's questions do not show in the next demos, nor after it", () => {
    launchDemo(liveInterviewScenario, "screenshot");
    exitDemo();
    expect(useQuestionStore.getState().questions).toEqual([]);
    expect(useAnswerSubjectStore.getState().byResponse).toEqual({});

    for (const next of [settingsScenario, liveLectureScenario]) {
      launchDemo(next, "screenshot");
      expect(useQuestionStore.getState().questions).toEqual([]);
      exitDemo();
    }
  });

  it("the question panel checks the same transcript line again after the demo", () => {
    launchDemo(liveInterviewScenario, "screenshot");
    exitDemo();
    // checkLine is false for a line it has already seen as it is
    expect(useQuestionStore.getState().checkLine("demo-seg-107", LAST)).toBe(true);
  });

  it("a demo starts without the questions that were there, and exit brings them back", () => {
    useQuestionStore.getState().addQuestion({ ...question, text: "What is your rate?" }, "real-1");
    launchDemo(liveInterviewScenario, "screenshot");
    expect(useQuestionStore.getState().questions.map((q) => q.text)).not.toContain("What is your rate?");
    exitDemo();
    expect(useQuestionStore.getState().questions.map((q) => q.text)).toEqual(["What is your rate?"]);
  });
});
