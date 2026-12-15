import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OVERLAY_MOTION_CSS } from "./overlayMotion";
import { useIsLight } from "../lib/themeText";
import { nextOpacityLevel, overlayAlphas, readThemeColours, transparencyFor, transparencyVars } from "./backing";
import { OpacityLevelIndicator } from "./OpacityLevelIndicator";
import { useMeetingStore } from "../stores/meetingStore";
import { scenarioDisplayName, useScenarioStore } from "../stores/scenarioStore";
import { useTranslationStore } from "../stores/translationStore";
import { showToast } from "../stores/toastStore";
import { translateBatch } from "../lib/ipc";
import { TranscriptPanel } from "./TranscriptPanel";
import { QuestionDetector } from "./QuestionDetector";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { AIResponsePanel } from "./AIResponsePanel";
import { ModeButtons } from "./ModeButtons";
import { ServiceStatusBar } from "../components/ServiceStatusBar";
import { DevLogEmbedded } from "../components/DevLogPanel";
import { CallLogPanel } from "../calllog/CallLogPanel";
import { SpeakerStatsPanel } from "./SpeakerStatsPanel";
import { BookmarkToast } from "./BookmarkToast";
import { BookmarkPanel } from "./BookmarkPanel";
import { useBookmarkHotkey } from "../hooks/useBookmarkHotkey";
import { useMeetingShortcuts } from "../hooks/useMeetingShortcuts";
import { useConfigStore } from "../stores/configStore";
import { useSpeakerDetection } from "../hooks/useSpeakerDetection";
import { useTopicDetection } from "../hooks/useTopicDetection";
import { useTranslation } from "../hooks/useTranslation";
import { useScreenMemory } from "../hooks/useScreenMemory";
import { showLauncherWindow } from "../lib/windows";
import { SCREENSHOT_EVENT } from "../lib/screenCapture";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useDemoStore } from "../demo/demoStore";
import {
  Dock,
  LayoutMenu,
  DEFAULT_PANELS,
  type DockPanelDef,
  type DockState,
  type LayoutStorage,
  type PanelId,
  useDockState,
} from "./dock";
import { focusTooltip, focusMode, isShowing, nextFocus, toggleAction } from "./dockControl";
import { hideTransient, readDock } from "./dockPersistence";
import { TranscriptTabMeters } from "./TranscriptPanel";
import { SHORT_ASSISTANT_PX, SHORT_TRANSCRIPT_PX, useElementSize } from "./useElementSize";
import { NotesPanel } from "./panels/NotesPanel";
import { BriefPanel } from "./panels/BriefPanel";
import { PointsPanel } from "./panels/PointsPanel";
import {
  AArrowDown,
  AArrowUp,
  ChevronDown,
  GripHorizontal,
  Square,
  Globe,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  MoreHorizontal,
} from "lucide-react";
import { Kbd, Menu, Popover, Tooltip, type MenuItemSpec } from "../ui";
import { toggleStealthMode } from "../hooks/useGlobalShortcut";
import { formatShortcut, isMacPlatform } from "../lib/shortcutLabel";
import { formatDuration } from "../lib/utils";
import { MeetingWorkspaceChip } from "../workspace/MeetingWorkspaceChip";
import { useT } from "../i18n";
import { ActionTip } from "./ActionTip";
import { TruncatedText } from "../ui/TruncatedText";
import { AppearancePanel, bumpTextSize } from "./AppearancePanel";
import i18n from "../i18n";

/** Only a demo shows it: loaded then, so the demo scenarios stay out of the meeting window's code. */
const DemoExitChip = lazy(() => import("../demo/DemoBadge").then((m) => ({ default: m.DemoExitChip })));

/** Panels the header buttons and keys open on the fly; Escape closes the last of them. */
/** Below this header width the chips that only inform (meeting type, folder) and the text-size pair leave the header. */
const COMPACT_HEADER_PX = 720;
/** Below this header width the microphone and audio buttons show their icon only (the name stays in the tooltip). */
const ICONS_ONLY_PX = 440;
const AUXILIARY: PanelId[] = ["stats", "bookmarks", "calllog", "devlog"];
/** Raised by the Ask key (useGlobalShortcut): the Ask box must be on screen. */
const ASK_TOGGLE_EVENT = "nexq:toggle-ask-input";
/** The meeting the dock was last set up for in this window, so a remount of the same meeting keeps its panels. */
let lastDockMeeting: string | null = null;
/** Settings opened from this header's More menu replaces the meeting view; when it closes, focus goes back to More. */
let returnFocusToSettings = false;

// ════════════════════════════════════════════════════════════════
export function OverlayView() {
  const t = useT("overlay");
  const activeMeeting = useMeetingStore((s) => s.activeMeeting);
  const recordingEnabled = useConfigStore((s) => s.recordingEnabled);
  const audioMode = useMeetingStore((s) => s.audioMode);
  const endMeetingFlow = useMeetingStore((s) => s.endMeetingFlow);
  const setCurrentView = useMeetingStore((s) => s.setCurrentView);
  // The type of THIS meeting (saved with it when it started), else the one picked for new meetings.
  // (The one picked for new meetings carries a renamed built-in's own name, so it wins when it is the same.)
  const meetingScenario = activeMeeting?.ai_scenario;
  const customScenarios = useScenarioStore((s) => s.customScenarios);
  const activeScenarioId = useScenarioStore((s) => s.activeScenarioId);
  const activeTemplateName = useScenarioStore((s) => s.getActiveTemplate().name);
  const scenarioName =
    meetingScenario && meetingScenario !== activeScenarioId ? scenarioDisplayName(meetingScenario, customScenarios) : activeTemplateName;
  const demoActive = useDemoStore((s) => s.isDemoActive);
  const meetingId = activeMeeting?.id ?? "";
  const isLight = useIsLight();
  const overlayOpacity = useConfigStore((s) => s.overlayOpacity);
  // Every level is really see-through (window and panels both take their alpha from it); text and icons
  // stay readable through a halo of the window colour behind them (see backing.ts). Where the theme's
  // colours cannot be read (no CSS), nothing is added.
  const transparency = useMemo(() => {
    const c = readThemeColours();
    return c.background[0] + c.background[1] + c.background[2] === 0 && c.foreground[0] === 0 ? null : transparencyFor(c, overlayOpacity);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overlayOpacity, isLight]);
  const windowAlpha = overlayAlphas(overlayOpacity).window;
  const transparencyStyle = transparency ? (transparencyVars(transparency) as React.CSSProperties) : undefined;

  useEffect(() => {
    if (!returnFocusToSettings) return;
    returnFocusToSettings = false;
    document.querySelector<HTMLElement>('button[data-header-btn="more"]')?.focus();
  }, []);

  // ── Dock: every panel of the window lives in one dock, mounted once ──
  // Only the overlay window saves the layout; the launcher's demo mode shows the
  // same view but never writes it (or anything else of the user's).
  const writable = useMemo(() => {
    try {
      return getCurrentWebviewWindow().label === "overlay" && !useDemoStore.getState().isDemoActive;
    } catch {
      return false;
    }
  }, []);
  const startup = useMemo(() => {
    const cfg = useConfigStore.getState();
    // A new meeting starts with the panels the last one opened on the fly closed again.
    const fresh = writable && lastDockMeeting !== meetingId;
    const saved = readDock(DEFAULT_PANELS, cfg.overlayDock);
    return {
      dock: fresh ? hideTransient(saved, cfg.overlayDockTransient) : saved,
      opened: fresh ? [] : cfg.overlayDockTransient.filter((p) => AUXILIARY.includes(p)),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const storage = useMemo<LayoutStorage | undefined>(
    () => (writable ? { save: (st: DockState) => useConfigStore.getState().setOverlayDock(st) } : undefined),
    [writable],
  );
  const { state: dock, dispatch: dockDispatch } = useDockState(DEFAULT_PANELS, storage, 500, startup.dock);
  const layout = dock.layout;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  // Panels opened on the fly (S, K, Ctrl+Shift+L, the header): Escape closes the last one.
  const openedRef = useRef<PanelId[]>(startup.opened);
  const rememberOpened = useCallback(() => {
    if (writable) useConfigStore.getState().setOverlayDockTransient([...openedRef.current]);
  }, [writable]);
  useEffect(() => {
    if (!writable) return;
    lastDockMeeting = meetingId;
    if (useConfigStore.getState().overlayDockTransient.length && openedRef.current.length === 0) {
      useConfigStore.getState().setOverlayDockTransient([]);
    }
  }, [writable, meetingId]);

  const togglePanel = useCallback(
    (panel: PanelId) => {
      const l = layoutRef.current;
      if (isShowing(l, panel)) {
        openedRef.current = openedRef.current.filter((p) => p !== panel);
      } else if (AUXILIARY.includes(panel) && l.hidden.includes(panel)) {
        openedRef.current = [...openedRef.current.filter((p) => p !== panel), panel];
      }
      dockDispatch(toggleAction(l, panel));
      rememberOpened();
    },
    [dockDispatch, rememberOpened],
  );
  const openPanel = useCallback(
    (panel: PanelId) => {
      const l = layoutRef.current;
      if (AUXILIARY.includes(panel) && l.hidden.includes(panel)) {
        openedRef.current = [...openedRef.current.filter((p) => p !== panel), panel];
        rememberOpened();
      }
      dockDispatch({ type: "reveal", panel });
    },
    [dockDispatch, rememberOpened],
  );
  /** Escape: put away every panel opened on the fly, as before. The assistant is never one of them. */
  const closeLastPanel = useCallback(() => {
    for (const panel of openedRef.current) {
      if (!layoutRef.current.hidden.includes(panel)) dockDispatch({ type: "hide", panel });
    }
    openedRef.current = [];
    rememberOpened();
  }, [dockDispatch, rememberOpened]);

  // The overlay window stays mounted between meetings: a new meeting closes the panels
  // the last one opened on the fly (the arrangement itself stays).
  const seenMeeting = useRef(meetingId);
  useEffect(() => {
    if (seenMeeting.current === meetingId) return;
    seenMeeting.current = meetingId;
    for (const panel of openedRef.current) dockDispatch({ type: "hide", panel });
    openedRef.current = [];
    rememberOpened();
  }, [meetingId, dockDispatch, rememberOpened]);

  // A panel asks for another one (a note's time reveals the transcript).
  useEffect(() => {
    const on = (e: Event) => {
      const panel = (e as CustomEvent<{ panel?: PanelId }>).detail?.panel;
      if (panel) openPanel(panel);
    };
    window.addEventListener("nexq:reveal-panel", on);
    return () => window.removeEventListener("nexq:reveal-panel", on);
  }, [openPanel]);

  // A captured screenshot, or the Ask key, needs the Ask box: bring the assistant into
  // view whether it is hidden, behind another tab, a strip or locked in place.
  useEffect(() => {
    const reveal = () => dockDispatch({ type: "reveal", panel: "assistant" });
    window.addEventListener(SCREENSHOT_EVENT, reveal);
    window.addEventListener(ASK_TOGGLE_EVENT, reveal);
    return () => {
      window.removeEventListener(SCREENSHOT_EVENT, reveal);
      window.removeEventListener(ASK_TOGGLE_EVENT, reveal);
    };
  }, [dockDispatch]);

  // The old three-way button: split -> focus AI -> focus transcript, as strip collapse.
  const mode = focusMode(layout);
  const cycleLayout = () => {
    for (const a of nextFocus(layoutRef.current).actions) dockDispatch(a);
  };
  const statsOpen = isShowing(layout, "stats");
  const bookmarksOpen = isShowing(layout, "bookmarks");
  const logOpen = isShowing(layout, "calllog");
  const devLogOpen = isShowing(layout, "devlog");

  const mutedYou = useConfigStore((s) => s.mutedYou);
  const mutedThem = useConfigStore((s) => s.mutedThem);
  const toggleMuteYou = useConfigStore((s) => s.toggleMuteYou);
  const toggleMuteThem = useConfigStore((s) => s.toggleMuteThem);
  const stealthMode = useConfigStore((s) => s.stealthMode);
  const stealthShortcut = useConfigStore((s) => s.stealthShortcut);
  const setOverlayOpacity = useConfigStore((s) => s.setOverlayOpacity);
  // A click moves to the next level and shows it for a moment.
  const [levelShownAt, setLevelShownAt] = useState(0);
  const cycleOpacity = () => {
    setOverlayOpacity(nextOpacityLevel(overlayOpacity));
    setLevelShownAt(Date.now());
  };

  const autoTranslateActive = useTranslationStore((s) => s.autoTranslateActive);
  const setAutoTranslateActive = useTranslationStore((s) => s.setAutoTranslateActive);
  const displayMode = useTranslationStore((s) => s.displayMode);
  const setDisplayMode = useTranslationStore((s) => s.setDisplayMode);
  const targetLang = useTranslationStore((s) => s.targetLang);
  const batchProgress = useTranslationStore((s) => s.batchProgress);
  const isBatchTranslating = batchProgress !== null;

  // addBookmarkAtNow: used by the B key (useMeetingShortcuts) and the toolbar button
  const addBookmarkAtNow = useBookmarkHotkey();

  // Consolidated keyboard shortcuts for live meeting
  const shortcutActions = useMemo(
    () => ({
      addBookmark: addBookmarkAtNow,
      toggleStats: () => togglePanel("stats"),
      toggleBookmarks: () => togglePanel("bookmarks"),
      toggleMute: () => useConfigStore.getState().toggleMuteYou(),
      closeAllPanels: closeLastPanel,
      toggleDevLog: () => togglePanel("devlog"),
    }),
    [addBookmarkAtNow, togglePanel, closeLastPanel],
  );
  useMeetingShortcuts(shortcutActions);

  // Speaker detection from Deepgram diarization events
  useSpeakerDetection();

  // Live topic detection from backend events
  useTopicDetection();

  // Translation event subscriptions + auto-translate trigger
  useTranslation();

  // Short screen memory for "Read the screen" (preview; does nothing while that is off)
  useScreenMemory();

  const handleEndMeeting = useCallback(async () => {
    try { await endMeetingFlow(); showToast(t("toasts.meetingEnded"), "info"); }
    catch (err) { showToast(err instanceof Error ? err.message : t("toasts.endFailed"), "error"); }
  }, [endMeetingFlow, t]);

  const handleTranslateAll = useCallback(async () => {
    const meetingId = activeMeeting?.id;
    if (!meetingId || !targetLang) return;
    try {
      const { total, alreadyDone, newlyTranslated } = await translateBatch(meetingId, targetLang);
      if (newlyTranslated === 0) {
        showToast(t("toasts.alreadyTranslated", { total }), "info");
      } else if (alreadyDone > 0) {
        showToast(t("toasts.translatedSome", { newlyTranslated, alreadyDone, total }), "success");
      } else {
        showToast(t("toasts.translatedAll", { total }), "success");
      }
    } catch (err) {
      showToast(t("toasts.batchFailed", { error: String(err) }), "error");
    }
  }, [activeMeeting?.id, targetLang, t]);

  // Hide the overlay and show the dashboard; the overlay keeps its meeting
  // view, so RETURN, Ctrl+B or the tray bring it straight back.
  // Under stealth mode AND an active meeting, hide the overlay to the tray
  // instead of revealing the launcher — showing the dashboard full-size
  // during a meeting would leak NexQ to anyone looking at the screen.
  const stealthHide = stealthMode && !!activeMeeting;
  const handleMinimizeToDashboard = useCallback(async () => {
    if (stealthHide) {
      // Hide the overlay without revealing the launcher. If the window API
      // isn't available (should not happen inside Tauri), do nothing: under
      // stealth a silent click is better than a visible launcher.
      try {
        const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
        const overlay = await WebviewWindow.getByLabel("overlay");
        await overlay?.hide();
      } catch (e) {
        console.warn("[overlay] stealth-hide fell through, overlay stays visible:", e);
      }
      return;
    }
    showLauncherWindow().catch(() => {});
  }, [stealthHide]);

  const meetingTitle = activeMeeting?.title || "ARK Shoulder";

  // A narrow window keeps the essentials as icons (their names stay in the tooltips and for screen readers).
  const [headerRef, headerSize] = useElementSize<HTMLDivElement>();
  const compactHeader = headerSize.w > 0 && headerSize.w < COMPACT_HEADER_PX;
  const iconsOnly = headerSize.w > 0 && headerSize.w < ICONS_ONLY_PX;
  // The services bar (which AI, which speech engine, the languages heard): advanced, so off until asked for under More.
  const [servicesOpen, setServicesOpen] = useState(false);
  // The question engine (detection and Auto-Answer) runs unseen: the answer panel shows the question with its answer.
  // A demo plays its own questions and answers, so nothing must ask the real AI then.
  const questionDetection = useAIActionsStore((s) => s.configs.globalDefaults.questionDetection);
  const opacityPercent = Math.round(overlayOpacity * 100);

  // Listening: the meeting runs and at least one side is heard.
  const isRecording = useMeetingStore((s) => s.isRecording);
  const listening = isRecording && !(mutedYou && mutedThem);

  // More: what the header used to show as unnamed icons, now by name. Layout and Appearance open
  // their own boxes under the More button.
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const closeLayout = useCallback(() => setLayoutOpen(false), []);
  const closeAppearance = useCallback(() => {
    setAppearanceOpen(false);
    moreRef.current?.focus();
  }, []);
  // The layout box takes focus on its first choice, so arrows work at once.
  const focusFirst = useCallback((el: HTMLElement | null) => el?.querySelector<HTMLElement>("button:not(:disabled)")?.focus(), []);

  // The header's names (they are also the buttons' accessible names) and their help.
  const muteYouLabel = mutedYou ? t("header.unmuteYou") : t("header.muteYou");
  const muteThemLabel = mutedThem ? t("header.unmuteThem") : t("header.muteThem");
  const stealthKeys = formatShortcut(stealthShortcut);
  const backKeys = formatShortcut("CmdOrCtrl+B");
  const minimizeName = stealthHide
    ? isMacPlatform()
      ? t("header.minimize.menuBar")
      : t("header.minimize.tray")
    : t("header.minimize.dashboard");

  const translationLanguage = translationLanguageName(targetLang);
  const translationOn = autoTranslateActive;
  const moreItems: MenuItemSpec[] = [
    { id: "bookmark", label: t("header.menu.bookmark"), hint: <Kbd>B</Kbd>, help: t("header.help.bookmark"), onSelect: () => { addBookmarkAtNow(); } },
    {
      id: "translation",
      label: translationLanguage ? t("header.menu.translation", { language: translationLanguage }) : t("header.menu.translationNoLanguage"),
      help: t("header.help.translationSwitch"),
      checked: translationOn,
      onSelect: () => setAutoTranslateActive(!translationOn),
    },
    { id: "focus", label: focusTooltip(mode), help: t("header.help.focus"), separatorBefore: true, onSelect: cycleLayout },
    { id: "layout", label: t("header.menu.layout"), help: t("dock.menu.help.button"), onSelect: () => setLayoutOpen(true) },
    { id: "appearance", label: t("header.menu.appearance"), help: t("header.help.appearance"), onSelect: () => setAppearanceOpen(true) },
    ...(compactHeader
      ? [
          { id: "textLarger", label: t("header.textLarger"), help: t("header.help.textSize"), onSelect: () => bumpTextSize(1) },
          { id: "textSmaller", label: t("header.textSmaller"), help: t("header.help.textSize"), onSelect: () => bumpTextSize(-1) },
        ]
      : []),
    { id: "stats", label: t("header.menu.stats"), hint: <Kbd>S</Kbd>, help: t("header.help.stats"), checked: statsOpen, separatorBefore: true, onSelect: () => togglePanel("stats") },
    { id: "bookmarks", label: t("header.menu.bookmarks"), hint: <Kbd>K</Kbd>, help: t("header.help.bookmarks"), checked: bookmarksOpen, onSelect: () => togglePanel("bookmarks") },
    { id: "calllog", label: t("header.menu.callLog"), help: t("header.help.callLog"), checked: logOpen, onSelect: () => togglePanel("calllog") },
    {
      id: "stealth",
      label: t("header.menu.stealth"),
      hint: stealthKeys ? <Kbd>{stealthKeys}</Kbd> : undefined,
      help: stealthMode ? t("header.help.stealthHidden") : t("header.help.stealthVisible"),
      checked: stealthMode,
      separatorBefore: true,
      onSelect: () => { toggleStealthMode().catch(() => {}); },
    },
    { id: "opacity", label: t("header.menu.transparency", { percent: opacityPercent }), help: t("header.help.transparency"), onSelect: cycleOpacity },
    { id: "services", label: t("header.menu.services"), help: t("header.help.services"), checked: servicesOpen, separatorBefore: true, onSelect: () => setServicesOpen((v) => !v) },
    {
      id: "settings",
      label: t("header.settings"),
      help: t("header.help.settings"),
      onSelect: () => { returnFocusToSettings = true; setCurrentView("settings"); },
    },
    { id: "minimize", label: minimizeName, hint: <Kbd>{backKeys}</Kbd>, help: stealthHide ? t("header.help.minimizeStealth") : t("header.help.minimize"), onSelect: () => { void handleMinimizeToDashboard(); } },
    { id: "devlog", label: t("header.menu.devLog"), hint: <Kbd>Ctrl+Shift+L</Kbd>, help: t("header.help.devLog"), checked: devLogOpen, separatorBefore: true, onSelect: () => togglePanel("devlog") },
  ];

  // Translation: one button that says its state ("Translation: Chinese" / "off"), the choices inside.
  const languageName = translationLanguageName(targetLang);
  const translationText = isBatchTranslating
    ? t("header.translating")
    : autoTranslateActive
      ? t("header.translationOn", { language: languageName })
      : t("header.translationOff");
  const translationItems: MenuItemSpec[] = [
    { id: "auto", label: t("header.translate"), help: t("header.help.translateNew"), checked: autoTranslateActive, onSelect: () => setAutoTranslateActive(!autoTranslateActive) },
    { id: "inline", label: t("header.inline"), help: t("header.help.inline"), checked: displayMode === "inline", disabled: !autoTranslateActive, separatorBefore: true, onSelect: () => setDisplayMode("inline") },
    { id: "hover", label: t("header.hover"), help: t("header.help.hover"), checked: displayMode === "hover", disabled: !autoTranslateActive, onSelect: () => setDisplayMode("hover") },
    { id: "all", label: t("header.translateAll"), help: t("header.help.translateAll"), disabled: isBatchTranslating || !targetLang, separatorBefore: true, onSelect: () => { void handleTranslateAll(); } },
  ];

  // Each panel keeps its identity (a stable element at a stable place), so none of
  // them remounts when the layout changes.
  // A short area keeps the lines and drops the toolbars around them.
  const [transcriptRef, transcriptSize] = useElementSize<HTMLDivElement>();
  const [assistantRef, assistantSize] = useElementSize<HTMLDivElement>();
  const shortTranscript = transcriptSize.h > 0 && transcriptSize.h < SHORT_TRANSCRIPT_PX;
  const shortAssistant = assistantSize.h > 0 && assistantSize.h < SHORT_ASSISTANT_PX;
  const panels = {
    transcript: {
      title: t("panels.transcript"),
      reading: true,
      // At the smallest window the lines come first: a few of them stay readable beside the Assistant.
      minH: 144,
      node: (
        <div ref={transcriptRef} className="flex min-h-0 flex-1 flex-col overflow-hidden p-2.5">
          <TranscriptPanel short={shortTranscript} onOpenDevLog={() => openPanel("devlog")} />
        </div>
      ),
    },
    assistant: {
      title: t("panels.assistant"),
      reading: true,
      minH: 124,
      node: (
        <div ref={assistantRef} className="flex min-h-0 flex-1 flex-col gap-2 p-3">
          {questionDetection && !demoActive && (
            <div hidden aria-hidden="true" data-testid="question-engine">
              <QuestionDetector />
            </div>
          )}
          {/* The question and its answer: the centre of the window. */}
          <div className="flex min-h-0 flex-1 flex-col">
            <AIResponsePanel short={shortAssistant} />
          </div>
          {/* What can be pressed, always in the same place: under the answer. */}
          <div className="flex shrink-0 items-center border-t border-border/20 pt-2">
            <ModeButtons />
          </div>
        </div>
      ),
    },
    notes: { title: t("panels.notes"), reading: true, node: <NotesPanel /> },
    brief: { title: t("panels.brief"), reading: true, node: <BriefPanel /> },
    points: { title: t("panels.points"), reading: true, node: <PointsPanel /> },
    bookmarks: {
      title: t("panels.bookmarks"),
      node: (
        <div className="min-h-0 flex-1 overflow-y-auto [&>div]:max-h-none">
          <BookmarkPanel />
        </div>
      ),
    },
    stats: {
      title: t("panels.stats"),
      node: (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
          <SpeakerStatsPanel isOpen />
        </div>
      ),
    },
    calllog: { title: t("panels.calllog"), reading: true, node: <CallLogPanel embedded onClose={() => togglePanel("calllog")} /> },
    devlog: { title: t("panels.devlog"), node: <DevLogEmbedded onClose={() => togglePanel("devlog")} /> },
  } satisfies Record<string, DockPanelDef>;
  const menuPanels = useMemo(
    () => Object.fromEntries(Object.entries(panels).map(([id, p]) => [id, { title: p.title }])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t],
  );

  return (
    <div className="overlay-bg ark-lit-edge flex h-full flex-col rounded-xl border border-border/20 shadow-xl" style={{ background: `hsl(var(--background) / ${windowAlpha.toFixed(3)})`, backdropFilter: overlayOpacity > 0.9 ? "blur(12px) saturate(1.1)" : "none", ...transparencyStyle }}>

      <style>{OVERLAY_MOTION_CSS}</style>
      {/* ═══ HEADER ═══ */}
      <div
        ref={headerRef}
        className="no-select flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2 cursor-move"
        data-tauri-drag-region
        style={{ borderBottom: "1px solid hsl(var(--border) / 0.12)" }}
      >
        <div className="flex min-w-0 items-center gap-2.5" data-tauri-drag-region>
          <GripHorizontal className="h-3 w-3 text-muted-foreground/40" />
          <TruncatedText text={meetingTitle} className="text-[13px] font-semibold text-foreground max-w-[240px]" />
          {/* Always says whether the meeting is being heard, next to its clock. */}
          <Tooltip content={<ActionTip name={listening ? t("header.listening") : t("header.notListening")} help={`${listening ? t("header.help.listening") : t("header.help.notListening")} ${t("header.scenario", { name: scenarioName })}.`} />}>
            <span
              role="status"
              tabIndex={0}
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ui-focus ${
                listening ? "bg-destructive/15 text-foreground ring-1 ring-destructive/30" : "bg-white/5 text-muted-foreground"
              }`}
            >
              <span className="relative flex h-2 w-2" aria-hidden="true">
                {listening && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-60 motion-reduce:hidden" />}
                <span className={`relative inline-flex h-2 w-2 rounded-full ${listening ? "bg-destructive" : "bg-muted-foreground/60"}`} />
              </span>
              {listening ? t("header.listening") : t("header.notListening")}
              <ElapsedClock />
            </span>
          </Tooltip>
          {recordingEnabled && (
            <Tooltip content={t("header.help.recording")}>
              <span className="rounded-full bg-white/5 px-2 py-0.5 text-xs font-medium text-muted-foreground" role="status" tabIndex={0} aria-label={t("header.recording")}>
                {t("header.rec")}
              </span>
            </Tooltip>
          )}
          {/* Meeting type, with how it is heard (online or in the room) on hover */}
          {!compactHeader && (
            <Tooltip content={<ActionTip name={t("header.scenario", { name: scenarioName })} help={audioMode === "online" ? t("header.online") : t("header.inPerson")} />}>
              <span tabIndex={0} className="rounded bg-white/5 px-1.5 py-0.5 text-xs text-muted-foreground ui-focus">
                {t("header.scenario", { name: scenarioName })}
              </span>
            </Tooltip>
          )}
          {meetingId && !compactHeader && <MeetingWorkspaceChip meetingId={meetingId} />}
          {/* A demo says so here, in the header, where it covers nothing. */}
          {demoActive && (
            <Suspense fallback={null}>
              <DemoExitChip className="rounded-full border px-2 py-0.5" />
            </Suspense>
          )}
        </div>

        <div className="relative flex flex-wrap items-center justify-end gap-1">
          {/* The essentials, each with its name written: mic, the others' audio, a bookmark. */}
          <LabeledBtn
            icon={mutedYou ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            text={mutedYou ? t("header.micOff") : t("header.mic")}
            hideText={iconsOnly}
            onClick={toggleMuteYou}
            label={muteYouLabel}
            pressed={mutedYou}
            warn={mutedYou}
            tip={<ActionTip name={muteYouLabel} shortcut="M" help={mutedYou ? t("header.help.unmuteYou") : t("header.help.muteYou")} />}
          />
          <LabeledBtn
            icon={mutedThem ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            text={mutedThem ? t("header.themOff") : t("header.them")}
            hideText={iconsOnly}
            onClick={toggleMuteThem}
            label={muteThemLabel}
            pressed={mutedThem}
            warn={mutedThem}
            tip={<ActionTip name={muteThemLabel} help={mutedThem ? t("header.help.unmuteThem") : t("header.help.muteThem")} />}
          />
          {/* Translation: off by default and then out of the way (it is switched on under More); while on, one control that says its state. */}
          {(autoTranslateActive || isBatchTranslating) && <Menu
            label={t("header.translationMenu")}
            align="end"
            items={translationItems}
            renderTrigger={(props, { open }) => (
              <Tooltip content={<ActionTip name={t("header.translationMenu")} help={t("header.help.translate")} />}>
                <button
                  {...props}
                  type="button"
                  aria-label={translationText}
                  className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-all duration-150 cursor-pointer ui-focus ${
                    open ? "bg-accent text-foreground" : autoTranslateActive ? "text-foreground/90 hover:bg-accent/60" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                  {iconsOnly ? null : <span>{translationText}</span>}
                  <ChevronDown className="h-3 w-3 opacity-70" aria-hidden="true" />
                </button>
              </Tooltip>
            )}
          />}

          {/* Text size: the only typesetting left in the meeting view (the rest is under More, Appearance). */}
          {!compactHeader && (
            <div className="flex items-center" role="group" aria-label={t("header.textSize")}>
              <HeaderBtn icon={<AArrowDown className="h-4 w-4" />} onClick={() => bumpTextSize(-1)} label={t("header.textSmaller")} tip={<ActionTip name={t("header.textSmaller")} help={t("header.help.textSize")} />} />
              <HeaderBtn icon={<AArrowUp className="h-4 w-4" />} onClick={() => bumpTextSize(1)} label={t("header.textLarger")} tip={<ActionTip name={t("header.textLarger")} help={t("header.help.textSize")} />} />
            </div>
          )}

          {/* Everything else, by name, in More. */}
          <Menu
            label={t("header.more")}
            align="end"
            items={moreItems}
            renderTrigger={(props, { open }) => (
              <Tooltip content={<ActionTip name={t("header.more")} help={t("header.help.more")} />}>
                <button
                  {...props}
                  ref={mergeRefs(props.ref, moreRef)}
                  type="button"
                  data-header-btn="more"
                  aria-label={t("header.more")}
                  className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-all duration-150 cursor-pointer ui-focus ${open ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"}`}
                >
                  <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("header.more")}</span>
                  <ChevronDown className="h-3 w-3 opacity-70" aria-hidden="true" />
                </button>
              </Tooltip>
            )}
          />
          <Popover open={layoutOpen} onClose={closeLayout} anchorRef={moreRef} label={t("dock.menu.label")} align="end" className="w-[272px] p-1.5">
            <div ref={focusFirst}>
              <LayoutMenu state={dock} dispatch={dockDispatch} panels={menuPanels} onClose={closeLayout} />
            </div>
          </Popover>
          {appearanceOpen && <AppearancePanel onClose={closeAppearance} />}

          <Tooltip content={<ActionTip name={t("header.endMeeting")} help={t("header.help.end")} />}>
          <button
            onClick={handleEndMeeting}
            className="ml-1.5 flex items-center gap-1.5 rounded-lg bg-destructive/10 border border-destructive/20 px-3 py-1.5 text-xs font-semibold text-destructive transition-all duration-150 hover:bg-destructive/20 hover:border-destructive/30 hover:shadow-sm hover:shadow-destructive/10 cursor-pointer"
            aria-label={t("header.endMeeting")}
          >
            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
            {t("header.end")}
          </button>
          </Tooltip>
        </div>
      </div>

      {/* ═══ MAIN: the dock ═══ */}
      <div className="relative flex-1 min-h-0">
        <div className="absolute inset-0">
          <Dock
            panels={panels}
            state={dock}
            dispatch={dockDispatch}
            windowOpacity={overlayOpacity}
            renderTabExtra={(p) => (p === "transcript" && shortTranscript ? <TranscriptTabMeters /> : null)}
          />
        </div>
      </div>

      <OpacityLevelIndicator level={overlayOpacity} shownAt={levelShownAt} />

      {/* Bookmark toast (manages its own visibility) */}
      <BookmarkToast />

      {/* ═══ FOOTER: the services in use, shown on request (More) ═══ */}
      {servicesOpen && (
        <div className="border-t border-border/20">
          <ServiceStatusBar compact />
        </div>
      )}
    </div>
  );
}

/**
 * The meeting clock: the one thing that ticks every second. It subscribes to the
 * elapsed time itself, so only this text node updates (the window does not re-render).
 */
function ElapsedClock() {
  const elapsedMs = useMeetingStore((s) => s.elapsedMs);
  return (
    <span className="tabular-nums font-medium opacity-80">
      {elapsedMs > 0 ? formatDuration(elapsedMs) : "00:00"}
    </span>
  );
}

/** The translation language by name, in the interface language ("cinese"); the code when unknown. */
function translationLanguageName(code: string): string {
  if (!code) return "";
  try {
    return new Intl.DisplayNames([i18n.language || "en"], { type: "language" }).of(code) ?? code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

/** One ref for the Menu (focus back on close) and one of our own (boxes placed under the button). */
function mergeRefs<T>(...refs: Array<React.Ref<T> | undefined>): React.RefCallback<T> {
  return (el) => {
    for (const r of refs) {
      if (typeof r === "function") r(el);
      else if (r) (r as React.MutableRefObject<T | null>).current = el;
    }
  };
}

/** An essential header button: its icon and its name written beside it (icon only in a narrow window). */
function LabeledBtn({ icon, text, hideText, onClick, label, tip, pressed, warn }: { icon: React.ReactNode; text: string; hideText?: boolean; onClick: () => void; label: string; tip: React.ReactNode; pressed?: boolean; warn?: boolean }) {
  return (
    <Tooltip content={tip}>
      <button
        type="button"
        onClick={onClick}
        className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-all duration-150 cursor-pointer ui-focus ${
          warn ? "bg-destructive/15 text-destructive hover:bg-destructive/25" : "text-foreground/80 hover:bg-accent/60 hover:text-foreground"
        }`}
        aria-label={label}
        aria-pressed={pressed}
      >
        {icon}
        {hideText ? null : <span>{text}</span>}
      </button>
    </Tooltip>
  );
}

// ── Header Button ──
// `label` is the accessible name; `tip` is the hover help (name, key, what it does).
function HeaderBtn({ icon, active, onClick, label, tip, id }: { icon: React.ReactNode; active?: boolean; onClick: () => void; label: string; tip: React.ReactNode; id?: string }) {
  return (
    <Tooltip content={tip}>
      <button
        onClick={onClick}
        className={`rounded-lg p-2 transition-all duration-150 cursor-pointer ui-focus ${
          active ? "bg-primary/10 text-primary" : "text-muted-foreground/60 hover:bg-accent/60 hover:text-foreground"
        }`}
        aria-label={label}
        aria-pressed={active}
        data-header-btn={id}
      >
        {icon}
      </button>
    </Tooltip>
  );
}
