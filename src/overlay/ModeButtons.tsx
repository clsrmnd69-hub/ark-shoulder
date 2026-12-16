import { Tooltip } from "../ui/Tooltip";
import { Button, Kbd, Menu, type MenuItemSpec } from "../ui";
import { useT } from "../i18n";
import { actionDisplayName } from "../lib/actionNames";
import { liveActionName } from "./liveActionNames";
import { ActionTip } from "./ActionTip";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStreamStore } from "../stores/streamStore";
import { isQueued, useQuestionStore } from "../stores/questionStore";
import { assistPromptIsBuiltIn, useAIActionsStore } from "../stores/aiActionsStore";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";
import { cancelGeneration } from "../lib/ipc";
import { isRefused, runYourAction, useAutoAnswerRunning } from "../lib/autoAnswer";
import { askAgain, suggestAnswer, useAnswerFocus } from "./answerFocus";
import { needsConnect } from "./AIResponsePanel";
import { AskImageChips, askPlaceholder, useAskImages } from "./AskImages";
import { imageRefusal } from "../lib/imageAttachments";
import { SCREENSHOT_EVENT, takePendingScreenshots } from "../lib/screenCapture";
import { sendAsk } from "./sendAsk";
import { DEFAULT_CONTEXT_SCOPE, scopeHint } from "../lib/contextScope";
import { showToast } from "../stores/toastStore";
import { POINTER_INTERVAL_MS, readScreenAndAnswer, screenReadingWorks, useMemoryPace, useScreenPreparing } from "../lib/screenReading";
import { ContextScopePicker } from "./ContextScopePicker";
import { SourcePills } from "../sources/SourcePills";
import type { IntelligenceMode } from "../lib/types";
import { modeHotkey } from "../lib/hotkeys";
import { localizeKeys } from "../lib/shortcutLabel";
import { askAboutSelection, SELECTION_MODES } from "../lib/transcriptSelection";
import { useTranscriptStore } from "../stores/transcriptStore";
import {
  Sparkles,
  MessageSquare,
  Scissors,
  CornerUpRight,
  ListChecks,
  HelpCircle,
  Wand2,
  Send,
  X,
  Square,
  RotateCcw,
  ChevronDown,
  LogIn,
  ScanEye,
} from "lucide-react";

// Icon mapping for built-in modes
export const MODE_ICONS: Record<string, typeof Sparkles> = {
  Assist: Sparkles,
  WhatToSay: MessageSquare,
  Shorten: Scissors,
  FollowUp: CornerUpRight,
  Recap: ListChecks,
  AskQuestion: HelpCircle,
};

// Ordered built-in modes — AskQuestion now included
const BUILT_IN_ORDER = ["Assist", "WhatToSay", "Shorten", "FollowUp", "Recap", "AskQuestion"];

export function ModeButtons() {
  const t = useT("overlay");
  const currentMode = useStreamStore((s) => s.currentMode);
  const streaming = useStreamStore((s) => s.isStreaming);
  // A clicked action awaiting its start counts as running.
  const sending = useStreamStore((s) => s.phase === "sending");
  const isStreaming = streaming || sending;
  // An automatic answer gives way to what you ask for; an answer you asked for doesn't.
  const autoRunning = useAutoAnswerRunning();
  const locked = isStreaming && !autoRunning;
  const contextScope = useConfigStore((s) => s.contextScope ?? DEFAULT_CONTEXT_SCOPE);
  const actions = useAIActionsStore((s) => s.configs.actions);
  const hotkeys = useConfigStore((s) => s.hotkeys);
  const spokenRequests = useConfigStore((s) => s.spokenRequests);
  const screenReading = useConfigStore((s) => s.screenReading);
  const pointerSense = useConfigStore((s) => s.pointerSense);
  const preciseHints = useConfigStore((s) => s.preciseHints);
  // The pointer trial says so when its screen memory was slowed down to spare the machine.
  const pointerSlowed = useMemoryPace() > POINTER_INTERVAL_MS && pointerSense;
  // The screen is being captured and prepared: the button says so until the request is on its way.
  const readingScreen = useScreenPreparing();
  const [askInputText, setAskInputText] = useState("");
  const [askInputVisible, setAskInputVisible] = useState(false);
  // The transcript-scope chip and the source pills: advanced, so behind "More actions" until asked for
  // (or until a scope other than the default is in use, which must stay in sight).
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const focus = useAnswerFocus();
  const errorCode = useStreamStore((s) => s.errorCode);
  const runId = useStreamStore((s) => s.pendingRequestId ?? s.streamRequestId);

  // The Ask hotkey (Settings > Hotkeys) fires this event to toggle the ask input
  useEffect(() => {
    // With transcript lines picked, the Ask key opens the box of the selection bar instead.
    const handler = () => {
      if (useTranscriptStore.getState().selectedSegmentIds.length > 0) return;
      setAskInputVisible((v) => !v);
    };
    window.addEventListener("nexq:toggle-ask-input", handler);
    return () => window.removeEventListener("nexq:toggle-ask-input", handler);
  }, []);

  // Build ordered list: built-in modes first (in order), then custom actions
  const visibleModes = useMemo(() => {
    const result: { mode: string; label: string; shortcut: string; icon: typeof Sparkles; isCustom: boolean }[] = [];

    // Add built-in modes in order
    for (const modeKey of BUILT_IN_ORDER) {
      const cfg = actions[modeKey];
      if (cfg && cfg.visible) {
        result.push({
          mode: cfg.mode,
          label: liveActionName(cfg, t),
          shortcut: modeHotkey(modeKey as IntelligenceMode, hotkeys),
          icon: MODE_ICONS[modeKey] || Wand2,
          isCustom: false,
        });
      }
    }

    // Add custom actions
    for (const cfg of Object.values(actions)) {
      if (!cfg.isBuiltIn && cfg.visible) {
        result.push({
          mode: cfg.mode,
          label: actionDisplayName(cfg, t),
          shortcut: "",
          icon: Wand2,
          isCustom: true,
        });
      }
    }

    return result;
  }, [actions, hotkeys, t]);

  // A request that could not start says why in the answer panel; only "another answer is still running" is a toast.
  const refusedToast = useCallback(
    (err: unknown) => {
      if (isRefused(err)) showToast(t("questions.stillRunning"), "error");
    },
    [t],
  );

  /** Stop: the answer being written, or the request still on its way. */
  const handleStop = useCallback(() => {
    const store = useStreamStore.getState();
    const pending = store.pendingRequestId;
    // You stopped: the question waiting for this answer to finish isn't answered on its own.
    useQuestionStore.getState().clearQueue();
    (runId ? cancelGeneration(runId) : cancelGeneration())
      .then(() => {
        // Stopped before it started: no end event will come to settle the progress.
        if (pending) useStreamStore.getState().clearPending(pending);
      })
      .catch(() => showToast(t("modeButtons.cancelFailed"), "error"));
  }, [runId, t]);

  const handleClick = useCallback(
    (mode: string) => {
      if (isStreaming && locked) return;
      // AskQuestion mode: toggle ask input instead of direct generation
      if (mode === "AskQuestion") {
        setAskInputVisible((v) => !v);
        return;
      }
      // Picked transcript lines are the subject, like when the action's key is pressed.
      if ((SELECTION_MODES as readonly string[]).includes(mode) && askAboutSelection(mode)) return;
      runYourAction(mode).catch((err) => showToast(err instanceof Error ? err.message : t("modeButtons.generateFailed"), "error"));
    },
    [isStreaming, locked, t]
  );

  /** The main button: the answer to the question that waits (or the newest one), else a suggestion on what was just said. */
  const handleSuggest = useCallback(() => {
    if (locked) return;
    if (askAboutSelection("Assist")) return;
    suggestAnswer().catch(refusedToast);
  }, [locked, refusedToast]);

  /** Read the screen (preview): the screen under the pointer goes with the newest question. */
  const handleReadScreen = useCallback(() => {
    if (locked) return;
    if (!screenReadingWorks(useConfigStore.getState().llmProvider)) {
      showToast(t("modeButtons.readScreenModelOnly"), "error");
      return;
    }
    readScreenAndAnswer().catch((err) => {
      if (isRefused(err)) refusedToast(err);
      else showToast(err instanceof Error ? err.message : t("modeButtons.generateFailed"), "error");
    });
  }, [locked, refusedToast, t]);

  /** Again: the same action on the same question (after an answer, or after a failure). */
  const handleAgain = useCallback(() => {
    if (locked) return;
    const mode = currentMode ?? "Assist";
    if (mode === "AskQuestion") {
      setAskInputVisible(true);
      return;
    }
    const subject = focus.subject ?? (mode === "Assist" ? focus.newest?.text ?? null : null);
    askAgain(mode, subject).catch(refusedToast);
  }, [locked, currentMode, focus.subject, focus.newest, refusedToast]);

  const handleShorter = useCallback(() => {
    if (locked) return;
    askAgain("Shorten", focus.subject).catch(refusedToast);
  }, [locked, focus.subject, refusedToast]);

  const {
    images: askImages,
    sending: askSending,
    setSending: setAskSending,
    canAttach: canAttachImage,
    note: askImageNote,
    announcement: askAnnouncement,
    onPaste: onAskPaste,
    attach: attachAskImages,
    remove: removeAskImage,
    removeSent: removeSentImages,
    clear: clearAskImages,
  } = useAskImages();

  // The overlay stays mounted between meetings: each meeting starts with an
  // empty Ask box (no leftover text or screenshots from the last one).
  const meetingId = useMeetingStore((s) => s.activeMeeting?.id ?? "");
  useEffect(() => {
    setAskInputText("");
    setAskInputVisible(false);
    clearAskImages();
  }, [meetingId, clearAskImages]);

  // The capture shortcut: open the Ask box with the screenshot attached, the
  // same way a paste would, and put the cursor in it (also when it was already
  // open). Also takes one that arrived before this mounted.
  const askInputRef = useRef<HTMLInputElement>(null);
  const [focusAsk, setFocusAsk] = useState(0);
  const wantsFocus = useRef(false);
  // The user's own answer is running: the Ask box stays hidden until it ends.
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  useEffect(() => {
    const take = (e?: Event) => {
      const files = takePendingScreenshots();
      if (files.length === 0) return;
      e?.preventDefault(); // taken: nobody else needs to make room for it
      setAskInputVisible(true);
      // A refused screenshot (no free slot, wrong provider) is explained by the
      // attach itself; only an accepted one is announced.
      const accepted = attachAskImages(files);
      if (accepted && lockedRef.current) showToast(t("modeButtons.screenshotQueued"), "info");
      wantsFocus.current = true;
      setFocusAsk((n) => n + 1);
    };
    take();
    window.addEventListener(SCREENSHOT_EVENT, take);
    return () => window.removeEventListener(SCREENSHOT_EVENT, take);
  }, [attachAskImages, t]);
  useEffect(() => {
    // Waits for the Ask box to exist (it is hidden while an answer runs).
    if (wantsFocus.current && askInputRef.current) {
      askInputRef.current.focus();
      wantsFocus.current = false;
    }
  }, [focusAsk, locked, askInputVisible]);

  const handleAskSubmit = useCallback(() => {
    if (locked) return;
    // A screenshot taken while this request is on its way is not part of it.
    const carried = askSending ? [] : askImages;
    // The model may have changed since the image was attached: say so before sending, not after.
    const refusal = carried.length > 0 ? imageRefusal(useConfigStore.getState()) : null;
    if (refusal) {
      showToast(refusal, "warning");
      return;
    }
    const sent = sendAsk({
      typed: askInputText,
      images: carried,
      fallbackError: t("modeButtons.sendFailed"),
      onSending: setAskSending,
      onSent: () => removeSentImages(carried),
      // A failed send keeps the typed text and the images, to send again.
      onFailed: (typed) => setAskInputText((current) => current || typed),
    });
    if (!sent) return;
    setAskInputText("");
    setAskInputVisible(false);
  }, [askInputText, askImages, askSending, locked, removeSentImages, setAskSending, t]);

  const scopeInUse = contextScope.kind !== "default";
  const signIn = focus.failed && needsConnect(errorCode);
  // The new question is answered by itself after the running answer: its button is only a shortcut.
  const waitingQueued = useQuestionStore((s) => !!focus.waiting && isQueued(focus.waiting, s.queued));
  const shortcutOf = (mode: string) => visibleModes.find((m) => m.mode === mode)?.shortcut ?? "";

  // Every action by name, behind one button: the meeting needs one thing in sight, the answer.
  const moreItems: MenuItemSpec[] = [
    ...visibleModes.map(({ mode, label, shortcut, isCustom }): MenuItemSpec => {
      const hint = scopeHint(contextScope, label);
      return {
        id: mode,
        label: hint ? `${label} · ${hint}` : label,
        hint: shortcut ? <Kbd>{localizeKeys(shortcut)}</Kbd> : undefined,
        help: isCustom ? t("modeButtons.help.custom") : t(`modeButtons.help.${mode}`, { defaultValue: t("modeButtons.help.custom") }),
        disabled: locked,
        checked: mode === "AskQuestion" && askInputVisible && !isStreaming ? true : undefined,
        onSelect: () => handleClick(mode),
      };
    }),
    {
      id: "advanced",
      label: t("modeButtons.advanced"),
      help: t("modeButtons.help.advanced"),
      checked: advancedOpen || scopeInUse,
      disabled: scopeInUse,
      separatorBefore: true,
      onSelect: () => setAdvancedOpen((v) => !v),
    },
    {
      id: "spokenRequests",
      label: t("modeButtons.trySpokenRequests"),
      checked: spokenRequests,
      separatorBefore: true,
      onSelect: () => useConfigStore.getState().setSpokenRequests(!spokenRequests),
    },
    {
      id: "screenReading",
      label: t("modeButtons.tryScreenReading"),
      checked: screenReading,
      onSelect: () => useConfigStore.getState().setScreenReading(!screenReading),
    },
    {
      id: "pointerSense",
      label: pointerSlowed ? t("modeButtons.tryPointerSenseSlow") : t("modeButtons.tryPointerSense"),
      help: t("modeButtons.help.tryPointerSense"),
      checked: pointerSense,
      // It sends the screen by itself: only with the two trials it builds on.
      disabled: !(spokenRequests && screenReading),
      onSelect: () => useConfigStore.getState().setPointerSense(!pointerSense),
    },
    {
      id: "preciseHints",
      label: t("modeButtons.tryPreciseHints"),
      // It replaces only the built-in Assist prompt: with one of the user's it can be picked, and says it does nothing.
      help: assistPromptIsBuiltIn(actions) ? t("modeButtons.help.tryPreciseHints") : t("modeButtons.help.tryPreciseHintsCustom"),
      checked: preciseHints,
      onSelect: () => useConfigStore.getState().setPreciseHints(!preciseHints),
    },
  ];

  const suggestTip = <ActionTip name={t("modeButtons.suggest")} shortcut={shortcutOf("Assist")} help={t("modeButtons.help.suggest")} />;
  let main: React.ReactNode;
  if (focus.running) {
    main = (
      <>
        {!locked && focus.waiting && (
          <Tooltip content={<ActionTip name={t("modeButtons.answerNew")} help={t("modeButtons.help.answerNew")} />}>
            <Button variant={waitingQueued ? "quiet" : "primary"} size="lg" onClick={handleSuggest}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              {t("modeButtons.answerNew")}
            </Button>
          </Tooltip>
        )}
        <Tooltip content={<ActionTip name={t("modeButtons.stop")} help={t("modeButtons.help.stop")} />}>
          <Button variant="quiet" size="lg" onClick={handleStop}>
            <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            {t("modeButtons.stop")}
          </Button>
        </Tooltip>
      </>
    );
  } else if (signIn) {
    main = (
      <>
        <Tooltip content={<ActionTip name={t("modeButtons.connect")} help={t("modeButtons.help.connect")} />}>
          <Button variant="primary" size="lg" onClick={() => useMeetingStore.getState().openSettings("llm")}>
            <LogIn className="h-4 w-4" aria-hidden="true" />
            {t("modeButtons.connect")}
          </Button>
        </Tooltip>
        <Tooltip content={<ActionTip name={t("modeButtons.retry")} help={t("modeButtons.help.retry")} />}>
          <Button variant="quiet" size="lg" onClick={handleAgain}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            {t("modeButtons.retry")}
          </Button>
        </Tooltip>
      </>
    );
  } else if (focus.failed) {
    main = (
      <Tooltip content={<ActionTip name={t("modeButtons.retry")} help={t("modeButtons.help.retry")} />}>
        <Button variant="primary" size="lg" onClick={handleAgain}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          {t("modeButtons.retry")}
        </Button>
      </Tooltip>
    );
  } else if (focus.hasAnswer && !focus.waiting) {
    // The answer is there: nothing needs pressing. Two quiet ways to change it.
    main = (
      <>
        <Tooltip content={<ActionTip name={t("modeButtons.shorter")} shortcut={shortcutOf("Shorten")} help={t("modeButtons.help.Shorten")} />}>
          <Button variant="quiet" size="lg" onClick={handleShorter}>
            <Scissors className="h-4 w-4" aria-hidden="true" />
            {t("modeButtons.shorter")}
          </Button>
        </Tooltip>
        <Tooltip content={<ActionTip name={t("modeButtons.redo")} help={t("modeButtons.help.redo")} />}>
          <Button variant="quiet" size="lg" onClick={handleAgain}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            {t("modeButtons.redo")}
          </Button>
        </Tooltip>
      </>
    );
  } else {
    // A question waits for a press: the one lit button. It stays quiet while the answer is about to start by
    // itself, and with nothing asked yet (there for when an answer did not start).
    const needed = focus.waiting ? !focus.answersItself : !!focus.newest;
    main = (
      <Tooltip content={suggestTip}>
        <Button variant={needed ? "primary" : "quiet"} size="lg" onClick={handleSuggest}>
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          {t("modeButtons.suggest")}
        </Button>
      </Tooltip>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("modeButtons.group")}>
        {main}
        {screenReading && (
          <Button variant="quiet" size="lg" onClick={handleReadScreen} disabled={readingScreen} aria-busy={readingScreen || undefined}>
            <ScanEye className="h-4 w-4" aria-hidden="true" />
            {t(readingScreen ? "modeButtons.readScreenBusy" : "modeButtons.readScreen")}
          </Button>
        )}
        <div className="ml-auto">
          <Menu
            label={t("modeButtons.more")}
            align="end"
            prefer="above"
            items={moreItems}
            renderTrigger={(props, { open }) => (
              <Tooltip content={<ActionTip name={t("modeButtons.more")} help={t("modeButtons.help.more")} />}>
                <Button {...props} variant="ghost" size="lg" className={`px-3 ${open ? "bg-accent text-foreground" : ""}`}>
                  {t("modeButtons.more")}
                  <ChevronDown className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
                </Button>
              </Tooltip>
            )}
          />
        </div>
      </div>
      {(advancedOpen || scopeInUse) && (
        <div className="flex flex-wrap items-center gap-1">
          <ContextScopePicker />
          <SourcePills scope="live" />
        </div>
      )}

      {/* Inline Ask input */}
      {askInputVisible && !locked && (
        <div
          className="flex flex-col gap-1 rounded-lg border border-border/40 bg-muted/20 px-2 py-1 slide-down-enter"
          // Keys pressed on the thumbnails' remove buttons (Space, digits) must not
          // reach the meeting shortcuts; Escape closes the box from anywhere in it.
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") {
              e.preventDefault();
              setAskInputVisible(false);
            }
          }}
        >
          <AskImageChips images={askSending ? [] : askImages} onRemove={removeAskImage} announcement={askAnnouncement} note={askImageNote} />
          <div className="flex items-center gap-1.5">
          <input
            ref={askInputRef}
            type="text"
            value={askInputText}
            onChange={(e) => setAskInputText(e.target.value)}
            onPaste={onAskPaste}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") { e.preventDefault(); handleAskSubmit(); }
              if (e.key === "Escape") { e.preventDefault(); setAskInputVisible(false); }
            }}
            placeholder={askPlaceholder(canAttachImage)}
            aria-label={t("modeButtons.ask")}
            autoFocus
            maxLength={2000}
            className="flex-1 min-w-0 bg-transparent text-xs text-foreground/90 placeholder:text-muted-foreground/50 outline-none"
          />
          <Tooltip content={<ActionTip name={t("modeButtons.send")} shortcut="Enter" help={t("modeButtons.help.send")} />}>
            <button
              onClick={handleAskSubmit}
              disabled={!askInputText.trim() && (askImages.length === 0 || askSending)}
              className="rounded-md p-1 text-foreground/70 hover:bg-accent hover:text-foreground disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              aria-label={t("modeButtons.send")}
            >
              <Send className="h-3 w-3" aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip content={<ActionTip name={t("modeButtons.close")} shortcut="Esc" help={t("modeButtons.help.close")} />}>
            <button
              onClick={() => setAskInputVisible(false)}
              className="rounded-md p-1 text-muted-foreground/60 hover:bg-accent hover:text-muted-foreground transition-colors"
              aria-label={t("modeButtons.close")}
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </Tooltip>
          </div>
        </div>
      )}
    </div>
  );
}
