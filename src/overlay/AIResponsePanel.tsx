import { readingTextColor } from "../lib/themeText";
import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { useStreamStore } from "../stores/streamStore";
import { useMeetingStore } from "../stores/meetingStore";
import { isQueued, useQuestionStore } from "../stores/questionStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import { Pin, PinOff, Copy, Check, Globe, History, AlertTriangle, ArrowLeft } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { noRemoteImages } from "../lib/answerMarkdown";
import { liveActionName, liveAnswerName } from "./liveActionNames";
import { useAIActionsStore } from "../stores/aiActionsStore";
import type { AIResponse, StreamSource } from "../lib/types";
import { useConfigStore } from "../stores/configStore";
import { ResponseProgress } from "./ResponseProgress";
import { ResponseHistoryList } from "./ResponseHistoryList";
import { splitAnswer } from "./responseFormat";
import { SourceChips } from "../sources/SourceChips";
import { CHIP_BASE, CHIP_OFF } from "./chipStyles";
import { Tooltip } from "../ui/Tooltip";
import { useT } from "../i18n";
import { revealSelection, selectedLinesLabel } from "../lib/transcriptSelection";
import { SourceActivityLines, SourceNotices } from "../sources/SourceActivityLines";
import { TruncatedText } from "../ui/TruncatedText";
import { askerDisplayName, useAsker } from "../lib/questionAsker";
import { sameQuestion } from "../lib/autoAnswer";
import { useAnswerFocus, useAnswerSubjectStore } from "./answerFocus";

/** The backend's codes for "ChatGPT is not connected (any more)". */
export const SIGN_IN_CODES: ReadonlySet<string> = new Set(["siwc.notSignedIn", "siwc.signInAgain"]);
/** The backend's codes for "no AI was chosen or connected at all". */
export const NO_AI_CODES: ReadonlySet<string> = new Set(["ai.noActiveModel", "ai.noActiveProvider", "ai.noProviderSelected"]);
/** Whether a failure with this code is fixed by connecting ChatGPT, not by trying again. */
export const needsConnect = (code: string | null): boolean => !!code && (SIGN_IN_CODES.has(code) || NO_AI_CODES.has(code));
/** The backend's code for "the plan's quota ran out for now". */
export const QUOTA_CODE = "siwc.quotaExceeded";

/**
 * The centre of the meeting window: the newest question and, right under it, the answer to say.
 * One thing at a time: a question that has no answer yet takes the top, and the answer to the
 * question before it steps back under its own heading. Older answers are behind "Earlier answers".
 */
export function AIResponsePanel({ short = false }: { short?: boolean } = {}) {
  const t = useT("overlay");
  const isStreaming = useStreamStore((s) => s.isStreaming);
  const currentContent = useStreamStore((s) => s.currentContent);
  const currentMode = useStreamStore((s) => s.currentMode);
  const currentId = useStreamStore((s) => s.currentId);
  const error = useStreamStore((s) => s.error);
  const errorCode = useStreamStore((s) => s.errorCode);
  const currentSources = useStreamStore((s) => s.currentSources);
  const currentActivity = useStreamStore((s) => s.currentActivity);
  const currentNotices = useStreamStore((s) => s.currentNotices);
  const responseHistory = useStreamStore((s) => s.responseHistory);
  const pinnedResponses = useStreamStore((s) => s.pinnedResponses);
  const pinResponse = useStreamStore((s) => s.pinResponse);
  const unpinResponse = useStreamStore((s) => s.unpinResponse);
  const meetingStart = useMeetingStore((s) => s.meetingStartTime);
  const byResponse = useAnswerSubjectStore((s) => s.byResponse);
  const focus = useAnswerFocus();
  // The new question waits for the running answer to finish, then is answered by itself.
  const waitingQueued = useQuestionStore((s) => !!focus.waiting && isQueued(focus.waiting, s.queued));
  const suggest = t("modeButtons.suggest");

  // The service the answers are set on, by name (ChatGPT or Gemini), for the "not connected" messages.
  const serviceName = useConfigStore((s) => (s.llmProvider === "openai" ? "ChatGPT" : s.llmProvider === "gemini" ? "Gemini" : null));
  const aiResponseFontSize = useConfigStore((s) => s.aiResponseFontSize ?? 15);
  const aiResponseTextColor = useConfigStore((s) => s.aiResponseTextColor ?? "#d4d4d8");
  const aiResponseLineHeight = useConfigStore((s) => s.aiResponseLineHeight ?? 1.6);
  const aiResponseHPad = useConfigStore((s) => s.aiResponseHPad ?? 0);
  const aiResponseAlign = useConfigStore((s) => s.aiResponseAlign ?? "left");

  const proseStyle = useMemo(
    () => ({
      fontSize: `${aiResponseFontSize}px`,
      color: readingTextColor(aiResponseTextColor),
      lineHeight: aiResponseLineHeight,
      // The lit line sits at the left edge: the text always starts 0.75rem after it, plus the chosen margin
      // (a bare margin of 0 put the first letters under the line).
      paddingLeft: `calc(0.75rem + ${aiResponseHPad}px)`,
      paddingRight: `${aiResponseHPad}px`,
      textAlign: aiResponseAlign as React.CSSProperties["textAlign"],
    }),
    [aiResponseFontSize, aiResponseTextColor, aiResponseLineHeight, aiResponseHPad, aiResponseAlign],
  );

  /** null: the answer of now; else the id of an earlier answer opened from the list. */
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const historyButtonRef = useRef<HTMLButtonElement>(null);

  // Auto-scroll during streaming
  useEffect(() => {
    if (isStreaming && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [currentContent, isStreaming]);

  // Whatever comes next is read from its first words.
  useEffect(() => {
    if (!isStreaming && scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [isStreaming, currentId, openedId, focus.waiting?.text]);

  // A new request, or a new question, brings the view back to now.
  const waitingText = focus.waiting?.text ?? null;
  useEffect(() => {
    if (focus.running || waitingText) {
      setOpenedId(null);
      setHistoryOpen(false);
    }
  }, [focus.running, waitingText]);
  // So does an answer that has just arrived.
  useEffect(() => {
    setOpenedId(null);
    setHistoryOpen(false);
  }, [currentId]);

  const handleCopy = useCallback(async (content: string, id: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard access may fail in some contexts
    }
  }, []);

  const pinnedIds = useMemo(() => new Set(pinnedResponses.map((r) => r.id)), [pinnedResponses]);
  const handlePin = useCallback(
    (id: string) => {
      if (pinnedIds.has(id)) unpinResponse(id);
      else pinResponse(id);
    },
    [pinnedIds, pinResponse, unpinResponse],
  );

  const closeHistory = useCallback(() => {
    setHistoryOpen(false);
    historyButtonRef.current?.focus();
  }, []);

  const currentResponse = currentId ? responseHistory.find((r) => r.id === currentId) ?? null : null;
  const opened = openedId ? responseHistory.find((r) => r.id === openedId) ?? pinnedResponses.find((r) => r.id === openedId) ?? null : null;

  // The answer on screen belongs to an earlier question once a newer one waits for its own.
  const stale = focus.hasAnswer && !!focus.waiting && !sameQuestion(focus.waiting.text, focus.subject);

  // `head` stays in place (the question, what is happening); `body` scrolls under it (the answer).
  let head: React.ReactNode = null;
  let body: React.ReactNode;
  if (opened) {
    head = (
      <>
        <button
          type="button"
          onClick={() => setOpenedId(null)}
          className="ui-focus flex items-center gap-1.5 rounded-md px-1 py-0.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {t("answer.backToNow")}
        </button>
        <Heading subject={byResponse[opened.id] ?? null} mode={opened.mode} />
      </>
    );
    body = (
      <div className="space-y-2.5">
        <SourceNotices notices={opened.source_notices ?? []} />
        <AnswerText content={opened.content} style={proseStyle} />
        <AnswerTools
          response={opened}
          copied={copiedId === opened.id}
          pinned={pinnedIds.has(opened.id)}
          onCopy={() => handleCopy(opened.content, opened.id)}
          onPin={() => handlePin(opened.id)}
        />
        <SourcesList sources={opened.sources} />
        <SourceChips chips={opened.source_chips ?? []} />
      </div>
    );
  } else if (focus.running) {
    head = (
      <>
        {focus.waiting && <NewQuestion text={focus.waiting.text} speakerKey={focus.waiting.speakerKey} note={waitingQueued ? t("answer.newQuestionQueued") : t("answer.newQuestionAfter", { button: t("modeButtons.answerNew") })} compact />}
        <Heading subject={focus.subject} mode={currentMode} />
        <ResponseProgress />
      </>
    );
    body = (
      <div className="space-y-2.5" aria-atomic="false">
        <SourceActivityLines lines={currentActivity.map((a) => a.label)} />
        <SourceNotices notices={currentNotices} />
        {currentContent && <AnswerText content={currentContent} style={proseStyle} streaming />}
      </div>
    );
  } else if (focus.failed) {
    const signIn = !!errorCode && SIGN_IN_CODES.has(errorCode);
    // The real labels of the buttons on the AI page of the Settings.
    const connectLabel = (name: string) => t("wizard:provider.connect", { name });
    const connectEither = t("answer.error.connectEither", { chatgpt: connectLabel("ChatGPT"), gemini: connectLabel("Gemini") });
    const message = signIn
      ? t("answer.error.login", {
          button: t("modeButtons.connect"),
          name: serviceName ?? t("answer.error.genericAi"),
          connect: serviceName ? t("answer.error.connectOne", { label: connectLabel(serviceName) }) : connectEither,
        })
      : errorCode && NO_AI_CODES.has(errorCode)
        ? t("answer.error.noAi", { button: t("modeButtons.connect"), retry: t("modeButtons.retry"), connect: connectEither })
        : errorCode === QUOTA_CODE
          ? t("answer.error.quota", { button: t("modeButtons.retry") })
          : t("answer.error.other", { reason: error, button: t("modeButtons.retry") });
    head = <Heading subject={focus.subject ?? focus.newest?.text ?? null} mode={currentMode} />;
    body = (
      <div className="space-y-2.5">
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2.5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">{t("answer.error.title")}</p>
            <p className="ui-body mt-0.5 text-foreground/80">{message}</p>
          </div>
        </div>
      </div>
    );
  } else if (focus.waiting) {
    head = (
      <NewQuestion
        text={focus.waiting.text}
        speakerKey={focus.waiting.speakerKey}
        note={focus.answersItself ? t("answer.newQuestionSoon") : t("answer.newQuestionPress", { button: suggest })}
      />
    );
    body = (
      <div>
        {stale && (
          <div className="space-y-2 opacity-60">
            <p className="text-xs font-medium text-muted-foreground">{t("answer.previousAnswer")}</p>
            <Heading subject={focus.subject} mode={currentMode} quiet />
            <AnswerText content={currentContent} style={proseStyle} />
          </div>
        )}
      </div>
    );
  } else if (focus.hasAnswer) {
    head = <Heading subject={focus.subject} mode={currentMode} />;
    body = (
      <div className="space-y-2.5">
        <SourceNotices notices={currentResponse?.source_notices ?? []} />
        <AnswerText content={currentContent} style={proseStyle} />
        <AnswerTools
          response={currentResponse}
          copied={copiedId === "current"}
          pinned={currentResponse ? pinnedIds.has(currentResponse.id) : false}
          onCopy={() => handleCopy(currentContent, "current")}
          onPin={currentResponse ? () => handlePin(currentResponse.id) : undefined}
        />
        <SourcesList sources={currentSources} />
        <SourceChips chips={currentResponse?.source_chips ?? []} />
      </div>
    );
  } else if (focus.newest) {
    // A question was heard and nothing is on screen for it (its answer was stopped before any words).
    head = <Heading subject={focus.newest.text} mode="Assist" />;
    body = <p className="ui-body text-muted-foreground">{t("answer.noAnswer", { button: suggest })}</p>;
  } else {
    body = <EmptyState short={short} />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {head && !historyOpen && <div className="shrink-0 space-y-2 pb-2.5">{head}</div>}
      <div className="relative min-h-0 flex-1">
        {historyOpen && (
          <ResponseHistoryList
            responses={responseHistory}
            pinnedIds={pinnedIds}
            selectedId={openedId ?? currentId}
            meetingStart={meetingStart}
            subjects={byResponse}
            onSelect={(id) => {
              setOpenedId(id === currentId ? null : id);
              closeHistory();
            }}
            onClose={closeHistory}
          />
        )}
        <div ref={scrollRef} className="absolute inset-0 overflow-y-auto pr-0.5" role="region" aria-label={t("aiResponse.contentLabel")}>
          {body}
        </div>
      </div>
      {responseHistory.length > 1 && !short && (
        <div className="flex shrink-0 justify-end pt-1">
          <button
            ref={historyButtonRef}
            type="button"
            onClick={() => (historyOpen ? closeHistory() : setHistoryOpen(true))}
            aria-expanded={historyOpen}
            aria-haspopup="dialog"
            className={`ui-focus flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-xs font-medium transition-colors duration-150 ${
              historyOpen || opened ? "text-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <History className="h-3 w-3" aria-hidden="true" />
            {t("responseHistory.title", { count: responseHistory.length })}
          </button>
        </div>
      )}
    </div>
  );
}

// --- Sub-components ---

/** What the answer below is about: the question (and who asked it), or the action when it is about no question. */
function Heading({ subject, mode, quiet = false }: { subject: string | null; mode: string | null; quiet?: boolean }) {
  const t = useT("overlay");
  const actions = useAIActionsStore((s) => s.configs.actions);
  const speakerKey = useQuestionStore((s) => (subject ? s.questions.find((q) => sameQuestion(q.text, subject))?.speakerKey : null));
  const asker = useAsker(speakerKey);
  // A built-in action says what the answer is ("The meeting so far"); one the user renamed, and a custom one, keep the name typed.
  const aboutMode = (m: string) => {
    const cfg = actions[m];
    const name = cfg ? liveActionName(cfg, t) : liveAnswerName(actions, m, t);
    const renamed = name !== t(`modeButtons.label.${m}`, { defaultValue: "" });
    return renamed ? name : t(`answer.aboutMode.${m}`, { defaultValue: name });
  };
  if (!subject) {
    const about = aboutMode(mode ?? "Assist");
    return (
      <p className={`font-semibold text-foreground ${quiet ? "text-xs" : "text-sm"}`} data-testid="answer-heading">
        {about}
      </p>
    );
  }
  const asked = asker ? t("questions.askedBy", { name: askerDisplayName(asker, t) }) : t("answer.asked");
  // "Shorter version", "Follow-up questions"...: an action other than the plain answer says so before the question.
  const label = mode && mode !== "Assist" ? `${aboutMode(mode)} · ${asked}` : asked;
  return (
    <div className="min-w-0" data-testid="answer-heading">
      <p className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {asker && <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: asker.color ?? "hsl(var(--muted-foreground))" }} aria-hidden="true" />}
        <TruncatedText text={label} className="min-w-0" />
      </p>
      <p className={`mt-0.5 font-semibold leading-snug text-foreground ${quiet ? "text-xs" : "text-[0.9375rem]"}`}>&ldquo;{subject}&rdquo;</p>
    </div>
  );
}

/** A question that has no answer yet: it takes the top of the panel (or a line above a running answer). */
function NewQuestion({ text, speakerKey, note, compact = false }: { text: string; speakerKey?: string | null; note: string; compact?: boolean }) {
  const t = useT("overlay");
  const asker = useAsker(speakerKey);
  const label = asker ? `${t("answer.newQuestion")} · ${askerDisplayName(asker, t)}` : t("answer.newQuestion");
  return (
    <div className="ark-new-question question-card-enter rounded-xl px-3 py-2.5" role="status" data-testid="new-question">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <span className="relative flex h-2 w-2" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-60 motion-reduce:hidden" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-destructive" />
        </span>
        {label}
      </p>
      <p className={`mt-1 font-semibold leading-snug text-foreground ${compact ? "text-sm" : "text-base"}`}>&ldquo;{text}&rdquo;</p>
      <p className="ui-body mt-1 text-muted-foreground">{note}</p>
    </div>
  );
}

/** The answer: the words to say, large; then the key points under their own small heading. */
function AnswerText({ content, style, streaming = false }: { content: string; style: React.CSSProperties; streaming?: boolean }) {
  const t = useT("overlay");
  const { say, points } = useMemo(() => splitAnswer(content), [content]);
  return (
    <div className="ark-answer space-y-2" style={style}>
      <div className="ark-say">
        <p className="ark-answer-label">{t("answer.say")}</p>
        <div className="ark-md">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={noRemoteImages}>
            {say}
          </ReactMarkdown>
        </div>
        {streaming && !points && <span className="ark-caret ml-0.5 inline-block h-3 w-0.5 animate-pulse" />}
      </div>
      {points && (
        <div className="ark-points">
          <p className="ark-answer-label">{t("answer.points")}</p>
          <div className="ark-md">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={noRemoteImages}>
              {points}
            </ReactMarkdown>
          </div>
          {streaming && <span className="ark-caret ml-0.5 inline-block h-3 w-0.5 animate-pulse" />}
        </div>
      )}
    </div>
  );
}

/** How long a meeting may run without a word from the other side before the panel says so. */
export const NO_VOICE_AFTER_MS = 45_000;

/** The meeting has run for a while and nothing was heard from the other side yet (checked every few seconds). */
function useNoOtherVoice(): boolean {
  const isRecording = useMeetingStore((s) => s.isRecording);
  const startedAt = useMeetingStore((s) => s.meetingStartTime);
  const heard = useTranscriptStore((s) => s.segments.some((seg) => seg.speaker !== "User"));
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!isRecording || !startedAt || heard) {
      setLate(false);
      return;
    }
    const check = () => setLate(Date.now() - startedAt >= NO_VOICE_AFTER_MS);
    check();
    const id = window.setInterval(check, 5000);
    return () => window.clearInterval(id);
  }, [isRecording, startedAt, heard]);
  return late;
}

function EmptyState({ short }: { short: boolean }) {
  const t = useT("overlay");
  const detection = useAIActionsStore((s) => s.configs.globalDefaults.questionDetection);
  const autoTrigger = useAIActionsStore((s) => s.configs.globalDefaults.autoTrigger);
  const mutedThem = useConfigStore((s) => s.mutedThem);
  const inPerson = useMeetingStore((s) => s.audioMode === "in_person");
  const noVoice = useNoOtherVoice();
  const button = t("modeButtons.suggest");
  // Why no answer may come: the others' audio is off, or nothing was heard from them yet.
  const warning = mutedThem ? t("answer.empty.themMuted", { button: t("header.themOff") }) : noVoice && !inPerson ? t("answer.empty.noVoice") : null;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center">
      <p className="text-sm font-semibold text-foreground">{t("answer.empty.title")}</p>
      <p className="ui-body max-w-sm text-muted-foreground">
        {detection && autoTrigger ? t("answer.empty.auto") : t("answer.empty.manual", { button })}
      </p>
      {warning ? (
        <p role="status" className="ui-body mt-1 flex max-w-sm items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-left text-amber-200/90">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
          <span>{warning}</span>
        </p>
      ) : (
        detection && autoTrigger && !short && <p className="ui-meta max-w-sm text-muted-foreground">{t("answer.empty.fallback", { button })}</p>
      )}
    </div>
  );
}

function SourcesList({ sources }: { sources?: StreamSource[] }) {
  if (!sources || sources.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-t border-border/10 pt-2">
      <Globe className="h-3 w-3 shrink-0 text-muted-foreground/40" aria-hidden="true" />
      {sources.map((source, idx) => (
        <TruncatedText
          as="a"
          key={`${source.url}-${idx}`}
          text={source.title}
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={source.url}
          className="max-w-[14rem] rounded-full bg-accent/30 px-2 py-0.5 text-meta text-muted-foreground/70 hover:bg-accent/50 hover:text-foreground/80 transition-colors"
        />
      ))}
    </div>
  );
}

/** Under a finished answer, quiet: the lines it was about, copy, keep. (Timings are in the AI request log.) */
function AnswerTools({
  response,
  copied,
  pinned,
  onCopy,
  onPin,
}: {
  response: AIResponse | null;
  copied: boolean;
  pinned: boolean;
  onCopy: () => void;
  onPin?: () => void;
}) {
  const t = useT("overlay");
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        {response?.about && (
          // What the answer was about: the lines picked in the transcript. Press to see them again.
          <Tooltip content={t("aiResponse.showLines")}>
            <button type="button" onClick={() => revealSelection(response.about!.segmentIds)} className={`${CHIP_BASE} ${CHIP_OFF} shrink-0`}>
              {t("aiResponse.about", { lines: selectedLinesLabel(response.about.count) })}
            </button>
          </Tooltip>
        )}
        {response?.scope_label && <TruncatedText text={response.scope_label} className="min-w-0 text-xs text-muted-foreground/70" />}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <ActionButton icon={copied ? Check : Copy} label={t("aiResponse.copy")} onClick={onCopy} active={copied} />
        {onPin && <ActionButton icon={pinned ? PinOff : Pin} label={pinned ? t("aiResponse.unpin") : t("aiResponse.pin")} onClick={onPin} />}
      </div>
    </div>
  );
}

function ActionButton({
  icon: Icon,
  label,
  onClick,
  active,
}: {
  icon: typeof Copy;
  label: string;
  onClick: () => void;
  active?: boolean;
}) {
  return (
    <Tooltip content={label}>
      <button
        onClick={onClick}
        className={`ui-focus rounded-lg p-1.5 transition-colors duration-150 ${
          active ? "text-success" : "text-muted-foreground/60 hover:text-muted-foreground hover:bg-accent"
        }`}
        aria-label={label}
      >
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </Tooltip>
  );
}
