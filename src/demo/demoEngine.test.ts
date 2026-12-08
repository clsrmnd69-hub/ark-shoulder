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
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { DemoPicker } from "./DemoPicker";
import { demoScenarios, demoScenariosFor } from "./scenarios";
import { italianDemoScenarios } from "./scenarios/liveItalian";
import { isItalianQuestion } from "../lib/italianQuestions";
import { splitAnswer } from "../overlay/responseFormat";
import { setLanguage } from "../i18n";
import { useTranscriptStore } from "../stores/transcriptStore";
import { useMeetingStore } from "../stores/meetingStore";
import { useSpeakerStore } from "../stores/speakerStore";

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

describe("the demo in Italian", () => {
  afterEach(async () => {
    cleanup();
    useDemoStore.getState().closePicker();
    await setLanguage("en");
  });

  it("offers the Italian scenarios when the app is in Italian, the English ones otherwise", () => {
    expect(demoScenariosFor("it")).toBe(italianDemoScenarios);
    expect(italianDemoScenarios.map((s) => s.id)).toEqual(["live-colloquio-psicologia", "live-riunione-motivazione"]);
    for (const language of ["en", "de", "fr"]) expect(demoScenariosFor(language)).toBe(demoScenarios);
  });

  it.each(italianDemoScenarios)("$id: the script is spoken Italian and its questions are ones the detector hears", (scenario) => {
    launchDemo(scenario, "screenshot");
    const lines = useTranscriptStore.getState().segments;
    expect(lines).toHaveLength(7);
    // As speech recognition writes it: no capitals, no punctuation, so no question mark either.
    for (const line of lines) expect(line.text).toMatch(/^[a-zàèéìòù' ]+$/);
    const { questions } = useQuestionStore.getState();
    expect(questions).toHaveLength(4);
    expect(questions.every((q) => q.assisted && isItalianQuestion(q.text))).toBe(true);
    // The other party's lines, newest first; none of ours is taken for a question.
    expect(questions.map((q) => q.text)).toEqual([6, 4, 2, 0].map((i) => lines[i].text));
    expect(useAnswerSubjectStore.getState().byResponse[""]).toBe(lines[6].text);
    expect(useMeetingStore.getState().activeMeeting?.title).toMatch(/^(Colloquio|Riunione di gruppo)$/);
    expect(useSpeakerStore.getState().getSpeakerDisplayName("them")).toMatch(/^(Selezionatrice|Responsabile)$/);
  });

  it.each(italianDemoScenarios)("$id: the answer is what to say, then two to four key points, with nothing made up", (scenario) => {
    launchDemo(scenario, "screenshot");
    const answer = useStreamStore.getState().currentContent;
    const { say, points } = splitAnswer(answer);
    // One spoken sentence or two, no markdown and no list in it.
    expect(say).not.toBe("");
    expect(say).not.toMatch(/[\n*#]/);
    const bullets = points.split("\n").filter((line) => line.trim() !== "");
    expect(bullets.length).toBeGreaterThanOrEqual(2);
    expect(bullets.length).toBeLessThanOrEqual(4);
    expect(bullets.every((line) => /^- \S/.test(line))).toBe(true);
    // No figures, no studies, no authors.
    expect(answer).not.toMatch(/\d|%|studi|ricerc|secondo (?!me\b)|et al/i);
    expect(answer).not.toMatch(/\b(the|and|with|pipeline)\b/i);
  });

  it("the picker is in Italian: its labels and the scenarios it lists", async () => {
    await setLanguage("it");
    useDemoStore.getState().openPicker();
    render(createElement(DemoPicker));
    expect(await screen.findByRole("dialog", { name: "Modo prova" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Avvia la prova" })).toBeTruthy();
    expect(screen.getByText("Colloquio con domande di psicologia")).toBeTruthy();
    expect(screen.getByText("Riunione sulla motivazione del gruppo")).toBeTruthy();
    expect(screen.queryByText("Technical Interview")).toBeNull();
    expect(screen.queryByText(/Demo Mode|Start Demo|Screenshot|Overlay/)).toBeNull();
    // Start runs the first Italian scenario.
    screen.getByRole("button", { name: "Avvia la prova" }).click();
    expect(useDemoStore.getState().activeScenario).toBe("live-colloquio-psicologia");
  });
});
