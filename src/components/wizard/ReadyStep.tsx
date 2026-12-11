import { useState } from "react";
import { Mic, Keyboard, Home, ArrowRight, CheckCircle, Volume2, ChevronDown, ShieldAlert, Sparkles } from "lucide-react";
import { useAiConnection } from "../../lib/planConnect";
import { useConfigStore } from "../../stores/configStore";
import { formatShortcut } from "../../lib/shortcutLabel";
import { STT_LABELS } from "../ServiceStatusBar";
import { useSttSetupIssues } from "../../hooks/useSttSetupIssues";
import { MODEL_ENGINES } from "../../lib/sttSetup";
import { FRESH_INSTALL_ENGINE } from "../../lib/freshInstall";
import { isBusy, selectDownload, useLocalDownloadStore } from "../../stores/localDownloadStore";
import { useT } from "../../i18n";
import { Button, HelpTip, Tooltip } from "../../ui";
import type { STTProviderType } from "../../lib/types";

interface ReadyStepProps {
  onStartMeeting: () => void;
  onGoToLauncher: () => void;
  /** Takes the person back to the speech step ("Go back to the speech step"). */
  onFixSetup?: () => void;
  /** Takes the person back to the step where ChatGPT is connected. */
  onFixAi?: () => void;
}

/** Key names said in the reader's language ("Space" is a word on the key, not a symbol). */
function useKeyLabel(t: ReturnType<typeof useT>) {
  const space = t("ready.keys.space");
  return (keys: string) => keys.replace(/\bSpace\b/g, space);
}

function useShortcuts(t: ReturnType<typeof useT>) {
  const hotkeys = useConfigStore((s) => s.hotkeys);
  const assistShortcut = useConfigStore((s) => s.assistShortcut);
  const label = useKeyLabel(t);
  const during = t("ready.shortcutList.during");
  const everywhere = t("ready.shortcutList.global");
  return [
    // The two to remember first: shown at once.
    { id: "startEnd", keys: formatShortcut("CmdOrCtrl+M"), action: t("ready.shortcutList.startEnd"), context: everywhere, main: true },
    { id: "assist", keys: label(hotkeys.mode_assist), action: t("ready.shortcutList.assist"), context: during, main: true },
    // The rest: behind "Show all the shortcuts".
    { id: "assistAnywhere", keys: label(formatShortcut(assistShortcut)), action: t("ready.shortcutList.assistAnywhere"), context: during },
    { id: "switchView", keys: formatShortcut("CmdOrCtrl+B"), action: t("ready.shortcutList.switchView"), context: everywhere },
    { id: "say", keys: label(hotkeys.mode_say), action: t("ready.shortcutList.say"), context: during },
    { id: "shorten", keys: label(hotkeys.mode_shorten), action: t("ready.shortcutList.shorten"), context: during },
    { id: "followUp", keys: label(hotkeys.mode_followup), action: t("ready.shortcutList.followUp"), context: during },
    { id: "recap", keys: label(hotkeys.mode_recap), action: t("ready.shortcutList.recap"), context: during },
    { id: "ask", keys: label(hotkeys.mode_ask), action: t("ready.shortcutList.ask"), context: during },
    { id: "settings", keys: formatShortcut("CmdOrCtrl+,"), action: t("ready.shortcutList.settings"), context: everywhere },
  ];
}

export function ReadyStep({ onStartMeeting, onGoToLauncher, onFixSetup, onFixAi }: ReadyStepProps) {
  const t = useT("wizard");
  const SHORTCUTS = useShortcuts(t);
  const [allShortcuts, setAllShortcuts] = useState(false);
  const meetingAudioConfig = useConfigStore((s) => s.meetingAudioConfig);
  const issues = useSttSetupIssues();
  const ai = useAiConnection();
  const byKey = useLocalDownloadStore((s) => s.byKey);

  // A side that cannot run (no model yet, or an engine that cannot hear that audio): Start says why.
  const blockedSides = (["you", "them"] as const).filter((side) => issues[side]);
  const blocked = blockedSides.length > 0;
  const reason = blockedSides.some((side) => issues[side]?.reason === "model") ? "model" : "other";
  const sides = t(`ready.blocked.sides.${blockedSides.length === 2 ? "both" : (blockedSides[0] ?? "both")}`);
  const running = (["you", "them"] as const)
    .map((side) => meetingAudioConfig?.[side])
    .filter((p) => p?.stt_provider === FRESH_INSTALL_ENGINE)
    .map((p) => selectDownload(byKey, FRESH_INSTALL_ENGINE, p?.local_model_id ?? ""))
    .find(isBusy);

  // "Transcribed on this PC" (the engine's name is a detail for Settings); an online engine is named, since the audio goes there.
  const sideLabel = (provider: STTProviderType) => {
    if (MODEL_ENGINES.includes(provider)) return t("ready.onThisPc");
    // ARK Shoulder: the OpenAI transcription is ChatGPT's, the Google one Gemini's, as the person connected them.
    const name = provider === "whisper_api" ? "ChatGPT" : provider === "gemini_stt" ? "Gemini" : provider === "web_speech" ? "Web Speech API" : STT_LABELS[provider] || provider.replaceAll("_", " ");
    return t("ready.online", { name });
  };
  const needsSetup = (
    <span className="rounded-md border border-warning/30 bg-warning/10 px-1.5 py-0.5 text-xs font-semibold text-warning">{t("ready.needsSetup")}</span>
  );
  // Something is still missing (ChatGPT not connected, or the speech download not finished): say "almost".
  const incomplete = blocked || ai.state === "missing";
  const shown = allShortcuts ? SHORTCUTS : SHORTCUTS.filter((s) => s.main);

  return (
    <div className="flex flex-col items-center">
      {/* Success header */}
      <div className="mb-6 text-center">
        <CheckCircle className={`mx-auto mb-4 h-10 w-10 ${incomplete ? "text-muted-foreground" : "text-success"}`} aria-hidden="true" />
        <h2 className="text-2xl font-semibold text-foreground">{incomplete ? t("ready.titleAlmost") : t("ready.title")}</h2>
        <p className="mt-3 text-base leading-relaxed text-muted-foreground">{incomplete ? t("ready.subtitleAlmost") : t("ready.subtitle")}</p>
      </div>

      <div className="w-full max-w-lg space-y-5">
        {/* Configured Parties Summary */}
        {meetingAudioConfig && (
          <div className="space-y-2.5 rounded-xl border border-border bg-secondary/20 p-4">
            <p className="text-sm font-semibold text-foreground">{t("ready.audioHeading")}</p>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Sparkles className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <span className="font-medium text-foreground">{t("ready.ai")}</span>
              <span className="text-muted-foreground">
                {ai.state === "chatgpt" || ai.state === "gemini" ? t("ready.aiInUse", { name: ai.state === "gemini" ? "Gemini" : "ChatGPT" }) : ai.state === "other" ? t("ready.aiOther") : ai.state === "missing" ? t("ready.aiMissing") : "…"}
              </span>
              {ai.state === "missing" && needsSetup}
              {ai.state === "missing" && onFixAi && (
                <span data-help-row="" className="inline-flex items-center">
                  <Button variant="quiet" size="sm" onClick={onFixAi}>
                    {t("ready.aiFix")}
                  </Button>
                  <HelpTip label={t("ready.aiFix")} body={t("ready.aiFixHelp")} className="ml-0.5" />
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Mic className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <span className="font-medium text-foreground">{t("ready.you")}</span>
              <span className="text-muted-foreground">{sideLabel(meetingAudioConfig.you.stt_provider)}</span>
              {issues.you && needsSetup}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Volume2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <span className="font-medium text-foreground">{t("ready.them")}</span>
              <span className="text-muted-foreground">{sideLabel(meetingAudioConfig.them.stt_provider)}</span>
              {issues.them && needsSetup}
            </div>
          </div>
        )}

        {/* Why Start is off */}
        {blocked && (
          <div id="wizard-start-blocked" role="status" className="rounded-xl border border-warning/30 bg-warning/5 px-4 py-3 text-sm leading-relaxed text-foreground">
            <p>{running ? t("ready.blocked.downloading", { percent: Math.round(running.percent) }) : t(`ready.blocked.${reason}`, { sides })}</p>
            {onFixSetup && (
              <span data-help-row="" className="mt-2 inline-flex items-center">
                <Button variant="quiet" size="sm" onClick={onFixSetup}>
                  {t("ready.blocked.fix")}
                </Button>
                <HelpTip label={t("ready.blocked.fix")} body={t("ready.blocked.fixHelp")} className="ml-0.5" />
              </span>
            )}
          </div>
        )}

        {/* The two ways out. The red one goes to the main screen, where the three steps are; starting at once is the quiet one. */}
        <div className="flex flex-col gap-3">
          <Tooltip content={t("ready.launcherHelp")}>
            <button
              type="button"
              onClick={onGoToLauncher}
              className="ui-focus group flex w-full items-center justify-center gap-2.5 rounded-xl bg-primary px-5 py-3.5 text-base font-semibold text-primary-foreground shadow-md shadow-primary/20 outline-none transition-all duration-200 hover:bg-primary/90"
            >
              <Home className="h-5 w-5" aria-hidden="true" />
              {t("ready.launcher")}
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </button>
          </Tooltip>
          {/* The bubble sits on a wrapper: the button keeps its own description (why Start is off), and a disabled button still shows the help. */}
          <Tooltip content={blocked ? t("ready.startBlockedHelp") : t("ready.startHelp")}>
            <span className="block">
            <button
              type="button"
              onClick={onStartMeeting}
              disabled={blocked}
              aria-describedby={blocked ? "wizard-start-blocked" : undefined}
              className="ui-focus flex w-full items-center justify-center gap-2.5 rounded-xl border border-[hsl(var(--control-edge))] bg-transparent px-5 py-3 text-sm font-semibold text-foreground outline-none transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Mic className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              {t("ready.start")}
            </button>
            </span>
          </Tooltip>
        </div>

        {/* The law: say it where it is seen, not in small grey print. */}
        <div role="note" className="flex items-start gap-3 rounded-xl border border-[hsl(var(--control-edge))] bg-secondary/30 px-4 py-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <p className="text-sm leading-relaxed text-foreground">
            <span className="font-semibold">{t("ready.consentTitle")}</span> {t("ready.consent")}
          </p>
        </div>


        {/* Keyboard shortcuts: the two to remember, the others one click away */}
        <div className="overflow-hidden rounded-xl border border-border bg-secondary/20">
          <div className="flex items-center gap-2.5 border-b border-border px-5 py-3">
            <Keyboard className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm font-semibold text-foreground">{t(allShortcuts ? "ready.shortcuts" : "ready.shortcutsMain")}</p>
          </div>
          <div id="wizard-shortcuts" className="p-1.5">
            <table className="w-full">
              <tbody>
                {shown.map((s) => (
                  <tr key={s.id} className="border-b border-border last:border-0">
                    <td className="whitespace-nowrap px-3 py-2 align-top">
                      <kbd className="inline-flex items-center rounded border border-[hsl(var(--control-edge))] bg-background px-1.5 py-0.5 font-mono text-sm text-foreground">{s.keys}</kbd>
                    </td>
                    <td className="px-2 py-2 text-sm text-foreground">{s.action}</td>
                    <td className="px-3 py-2 text-right text-xs text-muted-foreground">{s.context}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Tooltip content={t("ready.showAllHelp")}>
          <button
            type="button"
            onClick={() => setAllShortcuts((v) => !v)}
            aria-expanded={allShortcuts}
            aria-controls="wizard-shortcuts"
            className="ui-focus flex w-full items-center justify-center gap-1.5 border-t border-border px-4 py-2.5 text-sm font-medium text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground"
          >
            {allShortcuts ? t("ready.showFewer") : t("ready.showAll", { n: SHORTCUTS.length })}
            <ChevronDown className={`h-4 w-4 transition-transform ${allShortcuts ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
          </Tooltip>
        </div>

      </div>
    </div>
  );
}
