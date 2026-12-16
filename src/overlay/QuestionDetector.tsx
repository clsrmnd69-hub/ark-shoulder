import { useEffect, useRef, useCallback } from "react";
import { useElementSize, NARROW_CARD_PX } from "./useElementSize";
import { HelpCircle, Sparkles, Check, Clock, X } from "lucide-react";
import { onQuestionDetected, onTranscriptFinal, onTranscriptUpdate } from "../lib/events";
import { runUserAction } from "../lib/userAction";
import {
  isRefused, answerRunning, autoAnswerRunning, decideTurnStep, inTurn, logAutoAnswer, runYourAction, sameQuestion,
  stopAutoAnswer,
} from "../lib/autoAnswer";
import { useMeetingStore } from "../stores/meetingStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import { preciseHintsEffective, useAIActionsStore } from "../stores/aiActionsStore";
import { isQueued, useQuestionStore } from "../stores/questionStore";
import { allowSilence, useStreamStore } from "../stores/streamStore";
import { showToast } from "../stores/toastStore";
import type { DetectedQuestion, ImageAttachment, TranscriptSegment, TranscriptUpdateEvent } from "../lib/types";
import i18n, { useT } from "../i18n";
import { Tooltip } from "../ui/Tooltip";
import { ActionTip } from "./ActionTip";
import { TruncatedText } from "../ui/TruncatedText";
import { AskedBy, AskerDot } from "./AskedBy";
import { askerDisplayName, askerKeyOf, resolveAsker } from "../lib/questionAsker";
import { remoteSpeakerId } from "../lib/speakerLabels";
import { useSpeakerStore } from "../stores/speakerStore";
import { isItalianQuestion, ITALIAN_LEAD_INS, ITALIAN_TAGS, normalized, wordsOf } from "../lib/italianQuestions";
import { isSpokenRequest, isVisualRequest, pointsAtSomething } from "../lib/spokenRequests";
import { pointerRequest, screenReadingWorks, screenRequest } from "../lib/screenReading";
import { pointerSenseOn, pointingFor } from "../lib/pointerSense";
import { useConfigStore } from "../stores/configStore";

/**
 * Quiet time after the other party's last words before Auto-Trigger answers
 * their question, so a question still being asked isn't answered half-way.
 * It comes on top of the pause the speech engine waits for before it closes a
 * line (0.3 to 0.8 s), so the 1.5 s it used to be made the answer start about
 * 2.5 s after the question. A line that grows into another question still
 * replaces the answer it got too early.
 */
export const AUTO_TRIGGER_DELAY_MS = 800;

const isOtherParty = (speaker: string) => speaker === "Them" || speaker === "Interviewer";

// Chinese and Japanese question signals, kept in step with
// src-tauri/src/intelligence/question_detector.rs.
const CHINESE_QUESTION_WORDS = ["什么", "什麼", "怎么", "怎麼", "为什么", "為什麼", "哪", "谁", "誰", "多少", "如何"];
// A question word meaning "any" or "no matter" (没什么问题, 无论如何) doesn't ask anything.
const CHINESE_NON_QUESTION_PHRASES = [
  "没什么", "沒什麼", "什么都", "什麼都", "什么也", "什麼也", "不怎么", "不怎麼",
  "哪怕", "谁都", "誰都", "谁也", "誰也", "无论", "無論", "不管", "多多少少",
];
// A bare か also ends ordinary words (静か, 確か, とか).
const JAPANESE_QUESTION_ENDINGS = ["ですか", "ますか", "ませんか", "でしたか", "ましたか", "でしょうか", "ましょうか", "のか", "ないか"];

// A tag on its own ("Right?", "You know?", "Mi sente?") asks nothing the AI could answer.
// The Italian ones come from src-tauri/resources/question-packs/it.toml (see lib/italianQuestions).
const TAG_QUESTIONS = new Set([
  "right", "okay", "ok", "yeah", "yep", "yes", "no", "nope", "sure", "correct", "true", "really",
  "agreed", "alright", "all right", "huh", "hmm", "hm", "eh", "see", "you see", "you know",
  "isn't it", "sorry", "pardon", "hello", "cool", "good",
  ...ITALIAN_TAGS,
]);
const TAG_LEAD_INS = new Set([
  "and", "so", "but", "well", "oh", "um", "uh", "okay", "ok", "yeah", "yes", "no",
  ...ITALIAN_LEAD_INS,
]);

function isTagQuestion(sentence: string): boolean {
  const words = wordsOf(normalized(sentence));
  // Also as it stands: "allora" leads into a tag and is one on its own.
  if (TAG_QUESTIONS.has(words.join(" "))) return true;
  while (words.length > 1 && TAG_LEAD_INS.has(words[0])) words.shift();
  return TAG_QUESTIONS.has(words.join(" "));
}

function isCjkQuestion(sentence: string): boolean {
  const body = sentence.replace(/[.!。！…]+$/u, "");
  return /[吗嗎呢]$/u.test(body)
    || JAPANESE_QUESTION_ENDINGS.some((ending) => body.endsWith(ending))
    || (CHINESE_QUESTION_WORDS.some((word) => body.includes(word))
      && !CHINESE_NON_QUESTION_PHRASES.some((phrase) => body.includes(phrase)));
}

export function looksLikeQuestion(text: string): boolean {
  const trimmed = text.trim();
  if (isTagQuestion(trimmed)) return false;
  if (/[?？]$/u.test(trimmed) || isCjkQuestion(trimmed)) return true;
  const lower = trimmed.toLowerCase();
  const qWords = [
    "what ", "how ", "why ", "when ", "where ", "who ", "which ",
    "can you", "could you", "would you", "do you", "are you",
    "is there", "have you", "tell me", "explain",
  ];
  return qWords.some((w) => lower.startsWith(w)) || isItalianQuestion(lower)
    || (useConfigStore.getState().spokenRequests && isSpokenRequest(lower));
}

/**
 * The newest sentence of a transcript line. Lines grow into paragraphs, so a
 * question is usually the last sentence, not the whole line. A tag after it
 * ("Is that what you meant? Right?") doesn't count as the newest sentence.
 */
export function lastSentence(text: string): string {
  const sentences = text.trim().match(/[^.?!。？！\n]+[.?!。？！]*/gu) ?? [];
  let last = sentences.length - 1;
  while (last > 0 && isTagQuestion(sentences[last])) last--;
  return (sentences[last] ?? "").trim();
}

/** How many words may follow a question in its line for it to still be the question asked. */
const QUESTION_TAIL_WORDS = 20;

/**
 * The question a transcript line asks now: its newest sentence that reads as a
 * question, also when a few words follow it in the same line ("Qual è la
 * differenza tra ansia e paura? Grazie."). With `before` (the line as it was
 * checked last) only the sentences said since then count, so a question that
 * was found, answered or dismissed is not found again when the line goes on.
 */
export function newestQuestion(text: string, before?: string): string | null {
  const split = (line: string) => (line.trim().match(/[^.?!。？！\n]+[.?!。？！]*/gu) ?? []).map((s) => s.trim());
  const sentences = split(text);
  const old = before === undefined ? [] : split(before);
  let from = 0;
  while (from < old.length && from < sentences.length && old[from] === sentences[from]) from++;
  let tail = 0;
  for (let i = sentences.length - 1; i >= from && tail <= QUESTION_TAIL_WORDS; i--) {
    if (looksLikeQuestion(sentences[i])) return sentences[i];
    tail += wordsOf(normalized(sentences[i])).length;
  }
  return null;
}

/** Longest wait for the screen before a spoken request is answered without it. */
export const SCREEN_WAIT_MS = 1500;

/** With the pointer preview, the screen goes by itself for a pointing word no more often than this. */
export const SCREEN_AUTO_GAP_MS = 4000;

// The last time the screen went for a pointing word, and in which meeting.
let lastPointing: { meeting: string | undefined; at: number } | null = null;

/**
 * Whether the automatic answer to `question` goes with the screen, and why. "request": both previews
 * on (spoken requests and screen reading), an answer model that reads pictures, and a request about
 * something in sight. "pointing" (only with the pointer preview on): the sentence points at something
 * and the speaker's pointer moved while it was said, and the screen did not just go for that reason.
 */
function answersWithScreen(question: DetectedQuestion, segmentId?: string): false | "request" | "pointing" {
  const config = useConfigStore.getState();
  if (config.spokenRequests && config.screenReading && screenReadingWorks(config.llmProvider) && isVisualRequest(question.text)) return "request";
  if (!pointerSenseOn(config) || !pointsAtSomething(question.text)) return false;
  const now = Date.now();
  const meeting = useMeetingStore.getState().activeMeeting?.id;
  if (lastPointing && lastPointing.meeting === meeting && now >= lastPointing.at && now - lastPointing.at < SCREEN_AUTO_GAP_MS) return false;
  if (!pointingFor(segmentId, question.text, now).moved) return false;
  lastPointing = { meeting, at: now };
  return "pointing";
}

/**
 * Starts an automatic answer to `question` (a line's question), unless another
 * answer is running: that one isn't interrupted, and the question waits for it
 * to finish (see `answerQueued`). A guess made on "probably done" doesn't wait:
 * it stays a card to click until the turn's end settles the question.
 *
 * A request about something in sight (see `answersWithScreen`) is answered with
 * the screen: then this returns a promise that settles once the request is on
 * its way, for the caller to hold its Auto-Answer step until then.
 */
function startAutoAnswer(question: DetectedQuestion, segmentId: string | undefined, early: boolean, detail?: string): void | Promise<void> {
  const store = useQuestionStore.getState();
  if (answerRunning()) {
    // Not answered yet, and the quiet wait leaves it alone.
    store.holdBack(segmentId, question.text);
    if (!early) store.enqueue(question, segmentId);
    logAutoAnswer(early ? "held" : "queued");
    return;
  }
  if (segmentId !== undefined) store.answerLine(question, segmentId);
  const requestId = crypto.randomUUID();
  // With the "more precise suggestions" preview the model may answer that there is nothing to say.
  // Only while it really acts: with an Assist prompt of the user's, a hyphen is an answer like any other.
  if (preciseHintsEffective()) allowSilence(requestId);
  const refused = (err: unknown) => {
    // Refused: an answer started elsewhere in the meantime.
    if (!isRefused(err)) return;
    const now = useQuestionStore.getState();
    now.holdBack(segmentId, question.text);
    if (now.autoAnswer?.requestId === requestId) now.setAutoAnswer(null);
    logAutoAnswer("held");
  };
  // An early guess is never answered with the screen: it may be stopped a moment later.
  const why = early ? false : answersWithScreen(question, segmentId);
  if (why) {
    // With the pointer preview on, the pictures may carry a circle where the speaker's pointer stopped.
    const pointer = pointerSenseOn();
    const asked = () => ({ text: question.text, at: question.timestamp_ms });
    let onItsWay = () => {};
    const sent = new Promise<void>((resolve) => { onItsWay = resolve; });
    const meeting = useMeetingStore.getState().activeMeeting?.id;
    const answer = async () => {
      let running: Promise<void> | undefined;
      try {
        let giveUp: ReturnType<typeof setTimeout> | undefined;
        const captured = await Promise.race<{ question: string; images: ImageAttachment[]; circles?: number } | null>([
          pointer
            ? pointerRequest(() => ({ ...asked(), segmentId }), "auto")
            : screenRequest(asked),
          new Promise<null>((resolve) => { giveUp = setTimeout(() => resolve(null), SCREEN_WAIT_MS); }),
        ])
          // No picture (the capture failed or took too long): the plain answer.
          .catch(() => null)
          .finally(() => clearTimeout(giveUp));
        // The answer model changed while the screen was read: one that reads no pictures gets none.
        const withScreen = captured && screenReadingWorks(useConfigStore.getState().llmProvider) ? captured : null;
        const now = useQuestionStore.getState();
        // Given up while the screen was read: the line grew into another question, or the meeting changed.
        const gone = useMeetingStore.getState().activeMeeting?.id !== meeting
          || (segmentId !== undefined && now.autoAnswer?.requestId !== requestId);
        if (gone) return;
        // An answer started meanwhile, outside the Auto-Answer steps: the question stays a card to click.
        if (answerRunning()) {
          now.holdBack(segmentId, question.text);
          if (now.autoAnswer?.requestId === requestId) now.setAutoAnswer(null);
          logAutoAnswer("held");
          return;
        }
        // `runUserAction` marks the request as sending at once, so the next step finds it running.
        running = withScreen
          ? runUserAction("Assist", withScreen.question, { requestId, images: withScreen.images }).catch(refused)
          : runUserAction("Assist", question.text, { requestId }).catch(refused);
        if (pointer) {
          // The screen went by itself: said in the overlay, and logged with the reason and the count of circles only.
          const circles = withScreen?.circles ?? 0;
          const how = withScreen ? `with the screen, ${why}${circles > 0 ? `, circles ${circles}` : ""}` : "the screen did not come";
          logAutoAnswer("answered", detail ? `${detail}, ${how}` : how);
          if (withScreen) showToast(i18n.t("overlay:questions.screenSent"), "info");
        }
      } finally {
        onItsWay();
      }
      await running;
    };
    const done = answer().catch(() => {});
    if (segmentId !== undefined) store.setAutoAnswer({ requestId, segmentId, question: question.text, early, done });
    // With the pointer preview the line is written once the request leaves: only then is the count of circles known.
    if (!pointer) logAutoAnswer("answered", detail ? `${detail}, with the screen` : "with the screen");
    return sent;
  }
  const done = runUserAction("Assist", question.text, { requestId }).catch(refused);
  if (segmentId !== undefined) store.setAutoAnswer({ requestId, segmentId, question: question.text, early, done });
  logAutoAnswer(early ? "early" : "answered", detail);
}

/** The running answer finished (or failed): the question that waited for it is answered now. */
function answerQueued() {
  const store = useQuestionStore.getState();
  const next = store.queued;
  // Another answer started meanwhile: it keeps waiting.
  if (!next || answerRunning()) return;
  store.clearQueue();
  if (!useAIActionsStore.getState().configs.globalDefaults.autoTrigger) return;
  const index = store.questions.findIndex((q) => isQueued(q, next));
  // A question without a line has no card for `startAutoAnswer` to mark.
  if (index >= 0 && next.segmentId === undefined) store.markAssisted(index);
  return startAutoAnswer(next.question, next.segmentId, false, "after the answer before it");
}

/** Auto-Answer for a line that carries the provider's turn signal. */
async function onTurnSignal(seg: TranscriptSegment, signalAt: number) {
  if (!seg.turn || !useAIActionsStore.getState().configs.globalDefaults.autoTrigger) return;
  const store = useQuestionStore.getState();
  const question = newestQuestion(seg.text);
  const current = store.autoAnswer;
  const step = decideTurnStep(seg.turn, seg.id, question, current);
  if (step.kind === "none") return;
  if (step.kind === "confirm") {
    if (current) store.setAutoAnswer({ ...current, early: false });
    logAutoAnswer("kept");
    return;
  }
  // The early answer was premature: it gives way.
  if (current && (step.kind === "withdraw" || step.replaces)) {
    store.setAutoAnswer(null);
    if (step.kind === "withdraw") store.holdBack(seg.id, current.question);
    logAutoAnswer("withdrawn");
    await stopAutoAnswer(current);
  }
  if (step.kind === "answer") {
    // The line as the store has it (its speaker settled), else the event's own copy.
    const stored = useTranscriptStore.getState().segments.find((s) => s.id === seg.id) ?? seg;
    const q = { text: step.question, confidence: 0.9, timestamp_ms: seg.timestamp_ms, source: seg.speaker, speakerKey: askerKeyOf(stored) };
    const sent = startAutoAnswer(q, seg.id, step.early, `${seg.turn}, ${Date.now() - signalAt} ms after the signal`);
    if (sent) await sent;
  }
}

/** The overlay's question card, unless question detection is off. */
export function QuestionPanel() {
  const questionDetection = useAIActionsStore((s) => s.configs.globalDefaults.questionDetection);
  if (!questionDetection) return null;
  return (
    <div className="shrink-0 rounded-xl border border-border/30 bg-white/[0.03] px-4 py-3">
      <QuestionDetector />
    </div>
  );
}

export function QuestionDetector() {
  const t = useT("overlay");
  const aiScenario = useMeetingStore((s) => s.aiScenario);
  const questions = useQuestionStore((s) => s.questions);
  const addQuestion = useQuestionStore((s) => s.addQuestion);
  const justMountedRef = useRef(true);
  const segments = useTranscriptStore((s) => s.segments);
  const autoTrigger = useAIActionsStore((s) => s.configs.globalDefaults.autoTrigger);
  // Changes whenever the other party says more (a new line, or a line growing).
  const otherPartyActivity = useTranscriptStore((s) => {
    for (let i = s.segments.length - 1; i >= 0; i--) {
      const seg = s.segments[i];
      if (isOtherParty(seg.speaker)) return `${seg.id}:${seg.text.length}`;
    }
    return "";
  });

  useEffect(() => {
    const p = onQuestionDetected((event) => {
      if (isOtherParty(event.source)) {
        addQuestion({ ...event, speakerKey: event.speaker_tag ? remoteSpeakerId(event.speaker_tag) : null });
      }
    });
    return () => { p.then((u) => u()); };
  }, [addQuestion]);

  // Providers that detect turns (Cartesia, Deepgram Flux): answer on their
  // "done", or early on "probably done", instead of waiting for quiet.
  useEffect(() => {
    if (!autoTrigger) return;
    const onLine = ({ segment }: TranscriptUpdateEvent) => {
      if (!segment.turn || !isOtherParty(segment.speaker)) return;
      useQuestionStore.getState().markTurnLine(segment.id);
      const at = Date.now();
      void inTurn(() => onTurnSignal(segment, at));
    };
    const updates = onTranscriptUpdate(onLine);
    const finals = onTranscriptFinal(onLine);
    return () => {
      updates.then((u) => u());
      finals.then((u) => u());
    };
  }, [autoTrigger]);

  // A question that came while an answer was running is answered as soon as
  // that answer has finished or failed, with no click.
  useEffect(() => {
    if (!autoTrigger) return;
    const unsubscribe = useStreamStore.subscribe((now, before) => {
      const wasRunning = before.isStreaming || before.phase === "sending";
      if (wasRunning && !(now.isStreaming || now.phase === "sending")) void inTurn(answerQueued);
    });
    return () => {
      unsubscribe();
      // The panel went away or Auto-Answer was turned off: nothing waits.
      useQuestionStore.getState().clearQueue();
    };
  }, [autoTrigger]);

  useEffect(() => {
    const store = useQuestionStore.getState();
    const { checkLine, checkedLine, panelSeen, setPanelSeen, holdBackUnanswered } = store;
    for (const seg of segments) {
      if (!seg.is_final) continue;
      const before = checkedLine(seg.id);
      if (!checkLine(seg.id, seg.text)) continue;
      if (!isOtherParty(seg.speaker)) continue;
      const sentence = newestQuestion(seg.text, before);
      if (sentence) {
        addQuestion({ text: sentence, confidence: 0.8, timestamp_ms: seg.timestamp_ms, source: seg.speaker, speakerKey: askerKeyOf(seg) }, seg.id);
        // The line grew into another question after Auto-Answer answered it:
        // that answer was for an incomplete question and gives way. (Lines
        // with turn signals are handled on those signals.)
        const ref = store.autoAnswer;
        if (autoTrigger && ref && ref.segmentId === seg.id && !sameQuestion(ref.question, sentence) && !store.isTurnLine(seg.id)) {
          store.setAutoAnswer(null);
          store.reviseLine(seg.id, sentence);
          logAutoAnswer("withdrawn");
          void inTurn(() => stopAutoAnswer(ref));
        }
      }
    }
    // Back from a layout switch or Settings: what is unanswered now can be
    // minutes old, so it stays a card to click rather than getting answered.
    if (justMountedRef.current && panelSeen) holdBackUnanswered();
    justMountedRef.current = false;
    setPanelSeen();
  }, [segments, addQuestion, autoTrigger]);

  const handleAssist = useCallback((index: number) => {
    const question = questions[index];
    if (!question) return;
    // Its automatic answer is on the way: a click doesn't restart it.
    const store = useQuestionStore.getState();
    if (autoAnswerRunning() && sameQuestion(store.autoAnswer?.question, question.text)) return;
    // You answer it yourself, so it stops waiting for its turn.
    if (isQueued(question, store.queued)) store.clearQueue();
    store.markAssisted(index);
    runYourAction("Assist", question.text).catch((err) => {
      // No answer came, so it stays a card to click.
      useQuestionStore.getState().holdBack(question.segmentId, question.text);
      showToast(isRefused(err) ? t("questions.stillRunning") : t("questions.generateFailed"), "error");
    });
  }, [questions, t]);

  const handleDismiss = useCallback((index: number, e: React.MouseEvent) => {
    e.stopPropagation();
    const store = useQuestionStore.getState();
    const question = store.questions[index];
    if (question && isQueued(question, store.queued)) store.clearQueue();
    store.dismiss(index);
  }, []);

  const latest = questions.length > 0 ? questions[0] : null;
  const latestQueued = useQuestionStore((s) => !!latest && isQueued(latest, s.queued));
  // The asker's name for the card's spoken label (a screen reader reads the card as one button).
  const speakers = useSpeakerStore((s) => s.speakers);
  const latestAsker = resolveAsker(latest?.speakerKey, speakers);
  const asked = latestAsker ? t("questions.askedBy", { name: askerDisplayName(latestAsker, t) }) : null;
  const previousQuestions = questions.slice(1, 4);

  // Auto-Trigger: answer the newest question once the other party has been
  // quiet for a moment. More words from them restart the wait. Lines from a
  // provider that detects turns are answered on its signals instead.
  const waiting = autoTrigger && !!latest && !latest.assisted && !latest.heldBack
    && !useQuestionStore.getState().isTurnLine(latest.segmentId);
  const autoAssist = useCallback(() => {
    const q = useQuestionStore.getState().questions[0];
    if (!q || q.assisted || q.heldBack) return;
    useQuestionStore.getState().markAssisted(0);
    return startAutoAnswer(q, q.segmentId, false, "after the quiet wait");
  }, []);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => void inTurn(autoAssist), AUTO_TRIGGER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [waiting, latest?.text, otherPartyActivity, autoAssist]);

  // A narrow card (a narrow dock column) puts the Assist button on its own line.
  const [cardRef, card] = useElementSize<HTMLDivElement>();
  const narrow = card.w > 0 && card.w < NARROW_CARD_PX;

  return (
    <div className="flex flex-col gap-2.5" role="region" aria-label={t("questions.region")}>
      {/* Latest question — prominent card */}
      <div
        ref={cardRef}
        className={`group flex items-start gap-3 rounded-lg transition-all duration-200 ${narrow ? "flex-wrap" : ""} ${
          latest ? "cursor-pointer hover:bg-white/5 question-card-enter" : ""
        }`}
        onClick={() => latest && handleAssist(0)}
        onKeyDown={(e) => { if (latest && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); handleAssist(0); } }}
        role={latest ? "button" : undefined}
        tabIndex={latest ? 0 : undefined}
        aria-label={latest ? t(latest.assisted ? "questions.cardAnswered" : "questions.cardAssist", { text: asked ? `${asked}: ${latest.text}` : latest.text }) : undefined}
      >
        <div className="relative mt-0.5 shrink-0" aria-hidden="true">
          <HelpCircle className={`h-5 w-5 transition-colors ${latest ? "text-foreground/85" : "text-muted-foreground/70"}`} />
          {latest && !latest.assisted && (
            <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-primary animate-pulse" />
          )}
          {latest?.assisted && (
            <span className="absolute -top-0.5 -right-0.5 flex h-3 w-3 items-center justify-center rounded-full bg-success">
              <Check className="h-2 w-2 text-white" />
            </span>
          )}
        </div>

        <div className="flex-1 min-w-0">
          {latest ? (
            <>
              <AskedBy speakerKey={latest.speakerKey} />
              <p className="text-sm leading-relaxed font-medium text-foreground/90">
                &ldquo;{latest.text}&rdquo;
              </p>
              {latestQueued && (
                <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground" role="status">
                  <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  {t("questions.queued")}
                </p>
              )}
            </>
          ) : (
            <p className="text-[13px] text-muted-foreground">
              {aiScenario === "lecture" ? t("questions.listeningLecture") : t("questions.listening")}
            </p>
          )}
        </div>

        {latest && (
          <div className={`flex shrink-0 items-center gap-1 ${narrow ? "basis-full justify-end" : ""}`}>
            <Tooltip content={<ActionTip name={t("questions.assist")} help={t("questions.help.assist")} />}>
              <button
                onClick={(e) => { e.stopPropagation(); handleAssist(0); }}
                aria-label={latest.assisted ? t("questions.alreadyAnswered") : t("questions.getAssistance")}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all duration-150 cursor-pointer ${
                  latest.assisted
                    ? "bg-success/10 border border-success/20 text-success"
                    : "bg-primary/15 border border-primary/30 text-foreground hover:bg-primary/25"
                }`}
              >
                {latest.assisted ? (
                  <><Check className="h-3.5 w-3.5" aria-hidden="true" />{t("questions.answered")}</>
                ) : (
                  <><Sparkles className="h-3.5 w-3.5" aria-hidden="true" />{t("questions.assist")}</>
                )}
              </button>
            </Tooltip>
            <Tooltip content={<ActionTip name={t("questions.dismiss")} help={t("questions.help.dismiss")} />}>
              <button
                onClick={(e) => handleDismiss(0, e)}
                aria-label={t("questions.dismiss")}
                className="rounded-lg p-1.5 text-muted-foreground/30 opacity-0 transition-all duration-150 hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        )}
      </div>

      {/* Previous questions — compact list */}
      {previousQuestions.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="px-1 text-xs font-medium text-muted-foreground">{t("questions.previous")}</p>
          {previousQuestions.map((q, idx) => {
            const realIdx = idx + 1;
            return (
              <div
                key={`q-${realIdx}-${q.timestamp_ms}`}
                className={`group/q flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-all duration-150 question-card-enter ${
                  q.assisted
                    ? "bg-success/5 border border-success/10"
                    : "bg-card/20 hover:bg-card/40 hover:border-border/20 cursor-pointer"
                }`}
                onClick={() => !q.assisted && handleAssist(realIdx)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); handleAssist(realIdx); } }}
              >
                <div className="shrink-0">
                  {q.assisted ? (
                    <div className="flex h-4 w-4 items-center justify-center rounded-full bg-success/20">
                      <Check className="h-2.5 w-2.5 text-success" />
                    </div>
                  ) : (
                    <div className="flex h-4 w-4 items-center justify-center rounded-full bg-muted/30">
                      <Clock className="h-2.5 w-2.5 text-muted-foreground/60" />
                    </div>
                  )}
                </div>

                <AskerDot speakerKey={q.speakerKey} />
                <TruncatedText text={q.text} className={`flex-1 text-xs leading-snug transition-colors ${
 q.assisted
 ?"text-success/70 font-medium"
 :"text-muted-foreground group-hover/q:text-foreground/90"
 }`} />

                {!q.assisted && (
                  <Sparkles className="h-3 w-3 shrink-0 text-primary/0 group-hover/q:text-primary/70 transition-colors" />
                )}
                <Tooltip content={t("questions.dismiss")}>
                  <button
                    onClick={(e) => handleDismiss(realIdx, e)}
                    aria-label={t("questions.dismiss")}
                    className="rounded p-0.5 text-muted-foreground/0 opacity-0 transition-all duration-150 hover:bg-destructive/10 hover:text-destructive group-hover/q:opacity-100 group-hover/q:text-muted-foreground/30 cursor-pointer"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </Tooltip>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
