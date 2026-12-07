import { Suspense, useState, useCallback, useEffect, useRef } from "react";
import { formatShortcut } from "../lib/shortcutLabel";
import { useMeetingStore } from "../stores/meetingStore";
import { useConfigStore } from "../stores/configStore";
import { useWorkspaceStore } from "../stores/workspaceStore";
import { showToast } from "../stores/toastStore";
import { lazyNamed } from "../lib/lazyNamed";
import { useT } from "../i18n";

// Past meetings open in their own chunk.
const MeetingDetails = lazyNamed(() => import("./meeting-details/MeetingDetailsContainer"), "MeetingDetails");
import { MeetingSetupModal, type MeetingSetupChoice } from "./MeetingSetupModal";
import { NEXQ_VERSION } from "../lib/version";
import { ServiceStatusBar } from "../components/ServiceStatusBar";
import { showMeetingOverlay } from "../lib/windows";
import { endMeetingFromThisWindow } from "../hooks/useUpdater";
import { Dialog, Button, Tooltip } from "../ui";
import { KeyActionTip } from "./KeyActionTip";
import { WorkspaceActionsProvider } from "../workspace/WorkspaceActions";
import { WorkspaceHome } from "../workspace/WorkspaceHome";
import { SkipLinks, useRegionKeys } from "../workspace/regions";
import { DatabaseProblemScreen } from "../workspace/DatabaseProblemScreen";
import type { AudioMode, AIScenario } from "../lib/types";
import { SttSetupBlockedError } from "../lib/sttSetup";
import { Settings, Radio, CircleHelp } from "lucide-react";
import { HelpDialog } from "./HelpDialog";
import { LauncherStealthButton } from "./LauncherStealthButton";
import { ImportRecordingDialog } from "./import/ImportRecordingDialog";
import { MediaDropLayer } from "./import/MediaDropLayer";
import { NextMeetingLine } from "./NextMeetingLine";
import { TruncatedText } from "../ui/TruncatedText";

/** What the person chose in the setup dialog, kept while the running meeting is dealt with. */
interface PendingSetup extends MeetingSetupChoice {
  audioMode: AudioMode;
  scenario: AIScenario;
}

/**
 * The launcher window: a header, the workspace home (rail, chat, library) or a
 * past meeting's details, and the footer. Meetings started here are filed in
 * the workspace that is open.
 */
export function LauncherView() {
  const t = useT("launcher");
  const setCurrentView = useMeetingStore((s) => s.setCurrentView);
  const startMeetingFlow = useMeetingStore((s) => s.startMeetingFlow);
  const activeMeeting = useMeetingStore((s) => s.activeMeeting);
  const selectedMeetingId = useMeetingStore((s) => s.selectedMeetingId);
  const setSelectedMeetingId = useMeetingStore((s) => s.setSelectedMeetingId);
  const loadRecentMeetings = useMeetingStore((s) => s.loadRecentMeetings);
  const openId = useWorkspaceStore((s) => s.openId);
  const database = useWorkspaceStore((s) => s.database);

  const meetingAudioConfig = useConfigStore((s) => s.meetingAudioConfig);
  const [isStarting, setIsStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  // A start error describes the setup it failed with: changing the audio setup makes it stale.
  useEffect(() => setStartError(null), [meetingAudioConfig]);
  const [showConflictPrompt, setShowConflictPrompt] = useState(false);
  const [showMeetingSetup, setShowMeetingSetup] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  // What was chosen in the setup dialog while a meeting still runs: used when "End and start new" goes ahead.
  const pendingMeetingSetup = useRef<PendingSetup | null>(null);

  // A brief source or a chat answer asks to open something: `useWorkspaceOpenRequests` (App) listens for it,
  // for the whole life of this window, not only while this view is on screen.

  useEffect(() => {
    // Opening the app never starts a meeting. One starts from a detected call (its policy decides),
    // from a shortcut or the tray, or when the person presses Start.
    loadRecentMeetings();
  }, [loadRecentMeetings]);

  const begin = useCallback(
    async (setup: PendingSetup, toast: string) => {
      setIsStarting(true);
      setStartError(null);
      try {
        await startMeetingFlow(undefined, setup.audioMode, setup.scenario, { workspaceId: setup.workspaceId, borrowed: setup.borrowed });
        showToast(toast, "success");
      } catch (err) {
        const msg = err instanceof Error ? err.message : t("view.startFailed");
        // A side that needs setup was already told (a toast with a button to the STT settings): say it once.
        if (!(err instanceof SttSetupBlockedError)) {
          setStartError(msg);
          showToast(msg, "error");
        }
      } finally {
        setIsStarting(false);
      }
    },
    [startMeetingFlow, t],
  );

  // Start meeting: the setup dialog always opens first, so what is chosen is never lost.
  const handleStartMeeting = useCallback(() => setShowMeetingSetup(true), []);

  const handleSetupConfirm = useCallback(
    (audioMode: AudioMode, scenario: AIScenario, choice: MeetingSetupChoice) => {
      setShowMeetingSetup(false);
      const setup: PendingSetup = { audioMode, scenario, ...choice };
      if (useMeetingStore.getState().activeMeeting) {
        // A meeting still runs: keep the choice for "End current and start new".
        pendingMeetingSetup.current = setup;
        setShowConflictPrompt(true);
        return;
      }
      void begin(setup, t("view.meetingStarted"));
    },
    [begin, t],
  );

  const closeConflict = useCallback(() => {
    pendingMeetingSetup.current = null;
    setShowConflictPrompt(false);
  }, []);

  const handleEndAndStartNew = useCallback(async () => {
    setShowConflictPrompt(false);
    const setup = pendingMeetingSetup.current;
    pendingMeetingSetup.current = null;
    setIsStarting(true);
    setStartError(null);
    try {
      // The overlay saves its own data: wait until every window has ended it.
      if (!(await endMeetingFromThisWindow())) {
        throw new Error(t("view.saveFailed"));
      }
      await startMeetingFlow(undefined, setup?.audioMode, setup?.scenario, setup ? { workspaceId: setup.workspaceId, borrowed: setup.borrowed } : undefined);
      showToast(t("view.newMeetingStarted"), "success");
    } catch (err) {
      if (!(err instanceof SttSetupBlockedError)) setStartError(err instanceof Error ? err.message : t("view.startFailedShort"));
    } finally {
      setIsStarting(false);
    }
  }, [startMeetingFlow, t]);

  const handleOpenMeeting = useCallback(
    (meetingId: string, atMs?: number | null) => {
      if (activeMeeting?.id === meetingId) {
        showMeetingOverlay().catch(() => {});
        return;
      }
      if (typeof atMs === "number") useMeetingStore.getState().openMeetingAt(meetingId, atMs);
      else setSelectedMeetingId(meetingId);
    },
    [activeMeeting, setSelectedMeetingId],
  );

  useRegionKeys();

  const handleReturnToMeeting = useCallback(() => {
    showMeetingOverlay().catch(() => {});
  }, []);

  return (
    <WorkspaceActionsProvider>
      <div className="flex h-full flex-col bg-background">
        <SkipLinks />
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-2.5">
          {/* ARK style: the logo alone, no box and no wordmark, with a slow breathing glow. */}
          <div className="flex items-center">
            <img src="/ark-shoulder-logo.png" alt="ARK Shoulder" className="ark-logo-breath h-8 w-8" />
          </div>

          {activeMeeting && (
            <button
              onClick={handleReturnToMeeting}
              className="flex max-w-[24rem] cursor-pointer items-center gap-2 rounded-full border border-primary/40 bg-primary/10 py-1 pl-3 pr-1.5 outline-none transition-colors hover:bg-primary/20 ui-focus ui-focus-pill"
            >
              <Radio className="h-3 w-3 shrink-0 animate-pulse text-primary" aria-hidden="true" />
              <TruncatedText text={activeMeeting.title} className="ui-meta font-medium text-foreground" />
              <span className="ui-meta rounded-full bg-primary/20 px-2 py-0.5 font-semibold text-foreground">{t("view.returnToMeeting")}</span>
            </button>
          )}

          <div className="flex flex-wrap items-center gap-1">
            {/* Always says whether ARK is listening: grey "Not listening" at rest (the live meeting has its own pill). */}
            {!activeMeeting && (
              <Tooltip content={t("view.notListeningHelp")}>
                <span tabIndex={0} className="ui-focus ui-r-md mr-2 inline-flex items-center gap-1.5 rounded-md px-1 text-sm text-muted-foreground outline-none">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-muted-foreground/60" />
                  {t("view.notListening")}
                </span>
              </Tooltip>
            )}
            <Tooltip content={t("view.helpHelp")}>
              <button
                onClick={() => setHelpOpen(true)}
                aria-haspopup="dialog"
                className="ui-focus ui-r-lg inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-secondary hover:text-foreground"
              >
                <CircleHelp className="h-4 w-4" aria-hidden="true" />
                {t("view.help")}
              </button>
            </Tooltip>
            <LauncherStealthButton />
            <Tooltip content={<KeyActionTip name={t("view.settingsName")} shortcut={formatShortcut("CmdOrCtrl+,")} effect={t("help.settings")} />}>
              <button
                onClick={() => setCurrentView("settings")}
                className="ui-focus ui-r-lg inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-secondary hover:text-foreground"
                aria-label={t("view.settings", { shortcut: formatShortcut("CmdOrCtrl+,") })}
              >
                <Settings className="h-4 w-4" aria-hidden="true" />
                <span aria-hidden="true">{t("view.settingsName")}</span>
              </button>
            </Tooltip>
          </div>
        </header>

        <NextMeetingLine enabled={!activeMeeting && !database && !selectedMeetingId} />

        {startError && (
          <p role="alert" className="ui-body border-b border-destructive/30 bg-destructive/5 px-5 py-1.5 text-destructive">
            {startError}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-hidden">
          {database ? (
            // The meetings file can't be used: nothing to list, ask or start from. Settings and the footer stay.
            <DatabaseProblemScreen problem={database} />
          ) : selectedMeetingId ? (
            <Suspense fallback={null}>
              <MeetingDetails key={selectedMeetingId} meetingId={selectedMeetingId} onBack={() => setSelectedMeetingId(null)} />
            </Suspense>
          ) : (
            <WorkspaceHome starting={isStarting} onStart={handleStartMeeting} onOpenMeeting={handleOpenMeeting} />
          )}
        </div>

        <footer id="region-footer" data-region tabIndex={-1} aria-label={t("view.status")} className="flex items-center justify-between border-t border-border outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60">
          <ServiceStatusBar />
          <div className="flex shrink-0 items-center gap-2 whitespace-nowrap pr-5 ui-meta text-muted-foreground">
            <span className="font-medium">ARK Shoulder v{NEXQ_VERSION}</span>
          </div>
        </footer>

        <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
        <ImportRecordingDialog />
        <MediaDropLayer />

        <MeetingSetupModal
          open={showMeetingSetup}
          workspaceId={openId}
          onStart={handleSetupConfirm}
          onCancel={() => setShowMeetingSetup(false)}
        />

        <Dialog
          open={showConflictPrompt}
          onClose={closeConflict}
          title={t("view.conflict.title")}
          description={t("view.conflict.description", { title: activeMeeting?.title ?? t("view.conflict.aMeeting") })}
          size="sm"
          footer={
            <>
              <Button  onClick={closeConflict}>
                {t("view.conflict.cancel")}
              </Button>
              <Button
                
                onClick={() => {
                  closeConflict();
                  handleReturnToMeeting();
                }}>
                {t("view.conflict.return")}
              </Button>
              <Button variant="primary"  onClick={handleEndAndStartNew}>
                {t("view.conflict.endAndStart")}
              </Button>
            </>
          }
        />
      </div>
    </WorkspaceActionsProvider>
  );
}
