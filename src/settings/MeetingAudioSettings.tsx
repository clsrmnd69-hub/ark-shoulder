// Settings > Audio: what ARK Shoulder hears on each side of a meeting. Ready-made setups and the meeting language,
// two panels (You and The others) with their source and volume, who is speaking and the people remembered by voice,
// the noise around you and the recording. The engine and language of each side, echo cancellation and every
// device's level are in Advanced.

import { useEffect, useState, useCallback, useRef } from "react";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";
import { freshInstallAudioConfig } from "../lib/freshInstall";
import { skipYouStt } from "../lib/audioMode";
import {
  AUTO_STT_LANGUAGE,
  SAME_AS_SHARED_LANGUAGE,
  sttLanguageName,
  sttLanguageOptions,
  sideLanguage,
  type SideLanguageHint,
} from "../lib/sttLanguages";
import { sideLanguageProblems, updatePartyConfig } from "../lib/sideLanguage";
import { listAudioDevices, setRecordingEnabled, hasApiKey, listLocalSTTEngines } from "../lib/ipc";
import { hasSttCredential } from "../lib/whisperApi";
import { showToast } from "../stores/toastStore";
import type {
  AudioDeviceList,
  LocalSTTEngineInfo,
  MeetingAudioConfig,
  PartyAudioConfig,
  STTProviderType,
} from "../lib/types";
import { STT_GROUPS, sttGroup, sttGroupMenuLabel, type SttGroupId } from "../lib/sttGroups";
import { useSttSetupIssues } from "../hooks/useSttSetupIssues";
import { sttSetupBlockMessage, sttSetupShort, type SttSetupIssue } from "../lib/sttSetup";
import { whisperLiveNote } from "../lib/whisperLive";
import i18n, { useT } from "../i18n";
import { Select, SettingRow, Switch, type SelectOption } from "../ui";
import {
  Mic,
  Volume2,
  Monitor,
  Globe,
  HardDrive,
  Cloud,
  Zap,
  ChevronDown,
  CheckCircle,
  AlertTriangle,
  Cpu,
} from "lucide-react";
import { BUILT_IN_PRESETS, type MeetingPreset, applyPreset } from "./presets";
import { ThemListenTo } from "./ThemListenTo";
import { AudioLevelsBox } from "./AudioLevelsBox";
import { changeListenTo, changeThemDevice } from "./listenTo";
import { useAudioMeters } from "../hooks/useAudioMeters";
import { useAudioApps, useThemSource } from "../hooks/useThemSource";
import { isSideDevice, isSound, meterFill, themLevel, youLevel } from "../lib/audioLevels";
import { Cell } from "./PartyCell";
import { SettingsSection } from "./SettingsSection";
import { AdvancedSection } from "./AdvancedSection";
import { ChoiceCards } from "./ChoiceCards";
import { NoisePresetSettings } from "./NoisePresetSettings";
import { SpeakersPeopleSettings } from "./SpeakersPeopleSettings";
import { NOISE_SECTION_ID } from "./settingsNav";
import { TruncatedText } from "../ui/TruncatedText";

// ARK Shoulder: transcription is ChatGPT's (OpenAI). The presets pick an on-PC engine, so they are not shown.
const SHOW_ENGINE_PRESETS = false;

// STT provider options (whisper_cpp is a live engine: voice-activity detection plus fast passes)
const STT_OPTIONS: {
  value: STTProviderType;
  label: string;
  shortLabel: string;
  icon: React.ReactNode;
  requiresKey: boolean;
  inputOnly?: boolean;
  requiresDownload?: string;
}[] = [
  {
    value: "web_speech",
    label: "Web Speech",
    shortLabel: "Web Speech",
    icon: <Globe className="h-3.5 w-3.5" />,
    requiresKey: false,
    inputOnly: true,
  },
  {
    value: "windows_native",
    label: "Windows Speech",
    shortLabel: "Windows Speech",
    icon: <Monitor className="h-3.5 w-3.5" />,
    requiresKey: false,
    inputOnly: true,
  },
  { value: "gigaam", label: "GigaAM Streaming", shortLabel: "GigaAM", icon: <Cpu className="h-3.5 w-3.5" />, requiresKey: false, requiresDownload: "gigaam" },
  {
    value: "sherpa_onnx",
    label: "Sherpa-ONNX",
    shortLabel: "Sherpa-ONNX",
    icon: <HardDrive className="h-3.5 w-3.5" />,
    requiresKey: false,
    requiresDownload: "sherpa_onnx",
  },
  {
    value: "ort_streaming",
    label: "ORT Streaming",
    shortLabel: "ORT",
    icon: <Zap className="h-3.5 w-3.5" />,
    requiresKey: false,
    requiresDownload: "ort_streaming",
  },
  {
    value: "parakeet_tdt",
    get label() {
      return i18n.t("audio:provider.parakeetBest");
    },
    shortLabel: "Parakeet",
    icon: <Cpu className="h-3.5 w-3.5" />,
    requiresKey: false,
    requiresDownload: "parakeet_tdt",
  },
  {
    value: "whisper_cpp",
    label: "Whisper.cpp",
    shortLabel: "Whisper.cpp",
    icon: <HardDrive className="h-3.5 w-3.5" />,
    requiresKey: false,
    requiresDownload: "whisper_cpp",
  },
  {
    value: "deepgram",
    label: "Deepgram",
    shortLabel: "Deepgram",
    icon: <Cloud className="h-3.5 w-3.5" />,
    requiresKey: true,
  },
  {
    value: "whisper_api",
    label: "Whisper API",
    shortLabel: "Whisper API",
    icon: <Cloud className="h-3.5 w-3.5" />,
    requiresKey: true,
  },
  {
    value: "azure_speech",
    label: "Azure Speech",
    shortLabel: "Azure",
    icon: <Cloud className="h-3.5 w-3.5" />,
    requiresKey: true,
  },
  {
    value: "azure_mai_streaming",
    label: "Azure MAI Streaming",
    shortLabel: "Azure MAI Streaming",
    icon: <Cloud className="h-3.5 w-3.5" />,
    requiresKey: true,
  },
  {
    value: "groq_whisper",
    label: "Groq Whisper",
    shortLabel: "Groq",
    icon: <Zap className="h-3.5 w-3.5" />,
    requiresKey: true,
  },
  {
    value: "cartesia",
    label: "Cartesia",
    shortLabel: "Cartesia",
    icon: <Cloud className="h-3.5 w-3.5" />,
    requiresKey: true,
  },
];

/** The group icon says where the audio goes; the colour stays quiet. */
const groupColor = (_id: SttGroupId) => "text-muted-foreground";

function GroupIcon({ id }: { id: SttGroupId }) {
  const Icon = id === "device" ? HardDrive : id === "builtin" ? Globe : Cloud;
  return <Icon className={`h-2.5 w-2.5 ${groupColor(id)}`} />;
}

// ── Web Speech / Windows Speech mutual exclusion ──
// These providers capture from the OS default mic via a single SpeechRecognition instance.
// Only one can be active across both parties at any time.
const EXCLUSIVE_PROVIDERS: STTProviderType[] = ["web_speech", "windows_native"];

const EXCLUSIVE_FALLBACK_ORDER: STTProviderType[] = [
  "deepgram", "groq_whisper", "whisper_api", "azure_speech", "azure_mai_streaming", "cartesia",
  "sherpa_onnx", "ort_streaming", "parakeet_tdt",
];


function isExclusiveProvider(provider: string): boolean {
  return EXCLUSIVE_PROVIDERS.includes(provider as STTProviderType);
}

const DEFAULT_DEVICE = "default";


// ARK Shoulder: one transcription engine (OpenAI), so the per-side engine choice is not shown.
const SHOW_ENGINE_PICKER = false;

export function MeetingAudioSettings() {
  const t = useT("audio");
  const {
    meetingAudioConfig,
    setMeetingAudioConfig,
    micDeviceId,
    systemDeviceId,
    recordingEnabled,
  } = useConfigStore();
  const echoCancellation = useConfigStore((s) => s.echoCancellation);
  const setEchoCancellation = useConfigStore((s) => s.setEchoCancellation);
  const sttLanguage = useConfigStore((s) => s.sttLanguage);
  const setSTTLanguage = useConfigStore((s) => s.setSTTLanguage);

  const [devices, setDevices] = useState<AudioDeviceList>({
    inputs: [],
    outputs: [],
  });
  const [loadingDevices, setLoadingDevices] = useState(true);
  const [apiKeyStatus, setApiKeyStatus] = useState<Record<string, boolean>>({});
  const [localEngines, setLocalEngines] = useState<LocalSTTEngineInfo[]>([]);
  const activeWhisperModel = useConfigStore((s) => s.activeWhisperModel);
  const setupIssues = useSttSetupIssues();
  const activeParakeetModel = useConfigStore((s) => s.activeModelPerEngine.parakeet_tdt);
  const activeOrtStreamingModel = useConfigStore((s) => s.activeModelPerEngine.ort_streaming);
  const deepgramModel = useConfigStore((s) => s.deepgramConfig.model);
  const inPerson = useMeetingStore((s) => skipYouStt(s.audioMode));

  // Live levels of every device and app (the device monitor runs while this screen is open), and what Them listens to.
  const { levels, peaks } = useAudioMeters();
  const { saved: themSource, status: themStatus, perApp } = useThemSource();
  const { apps, loaded: appsLoaded } = useAudioApps(true);

  const configLoaded = useConfigStore((s) => s._loaded);
  // Shown until the saved config is read: the same local default a fresh install gets, never persisted by this render.
  const config: MeetingAudioConfig = meetingAudioConfig ?? freshInstallAudioConfig({ micDeviceId, systemDeviceId, recordingEnabled });

  const autoModels = { deepgram: deepgramModel, whisperCpp: activeWhisperModel, parakeet: activeParakeetModel, ortStreaming: activeOrtStreamingModel };
  // Each side is judged by its own language: its pick, else the shared one.
  const youLanguage = sideLanguage(config.you, sttLanguage);
  const themLanguage = sideLanguage(config.them, sttLanguage);
  const youName = t("party.you");
  const themName = t("party.them");
  const roomName = t("party.room");
  const themLabel = inPerson ? roomName : themName;
  // The panel titles: "The others" (online or in the room) and "The room" in an in-person meeting.
  const youTitle = t("party.youTitle");
  const themTitle = inPerson ? t("party.roomTitle") : t("party.themTitle");
  const sharedLanguageLabel = sttLanguageName(sttLanguage);
  const sideProblems = (party: PartyAudioConfig, language: string, label: string) =>
    sideLanguageProblems(party, language, autoModels, label);
  // In an in-person meeting only the room microphone ("Them") is transcribed.
  const youProblems = inPerson ? { auto: null, hint: null } : sideProblems(config.you, youLanguage, youName);
  const themProblems = sideProblems(config.them, themLanguage, themLabel);
  const youAutoProblem = youProblems.auto;
  const themAutoProblem = themProblems.auto;
  const unsupportedAutoChannels = [
    youAutoProblem && youName,
    themAutoProblem && themLabel,
  ].filter(Boolean) as string[];

  // Until the saved config is read the controls below show a placeholder: an edit now would be saved over
  // what is on disk, so they stay disabled (see updateParty).
  const controlsDisabled = !configLoaded;

  // Only once the saved config has been read, and only if there is truly none: opening settings before the
  // load finished would otherwise save the placeholder over what is on disk.
  useEffect(() => {
    if (configLoaded && !meetingAudioConfig) {
      setMeetingAudioConfig(config);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configLoaded]);

  useEffect(() => {
    loadDevices();
    checkApiKeys();
    loadLocalEngines();
  }, []);

  async function loadDevices() {
    setLoadingDevices(true);
    try {
      const deviceList = await listAudioDevices();
      setDevices(deviceList);
    } catch (err) {
      console.error("Failed to load audio devices:", err);
    } finally {
      setLoadingDevices(false);
    }
  }

  async function checkApiKeys() {
    const providers = ["deepgram", "whisper_api", "azure_speech", "azure_mai_streaming", "groq_whisper", "cartesia"];
    const status: Record<string, boolean> = {};
    for (const p of providers) {
      try {
        status[p] = await hasSttCredential(p);
        if (p === "azure_mai_streaming" && status[p]) {
          status[p] = await hasApiKey("azure_mai_streaming_region");
        }
      } catch {
        status[p] = false;
      }
    }
    setApiKeyStatus(status);
  }

  async function loadLocalEngines() {
    try {
      const data = await listLocalSTTEngines();
      setLocalEngines(data);
    } catch (err) {
      console.error("Failed to load local STT engines:", err);
    }
  }

  const updateParty = useCallback(
    (party: "you" | "them", updates: Partial<PartyAudioConfig>) => {
      // Shared with the meeting overlay's language picker.
      setMeetingAudioConfig(updatePartyConfig(config, party, updates));
    },
    [config, setMeetingAudioConfig]
  );

  async function handleRecordingToggle(enabled: boolean) {
    const newConfig = { ...config, recording_enabled: enabled };
    setMeetingAudioConfig(newConfig);
    try {
      await setRecordingEnabled(enabled);
      showToast(enabled ? t("record.on") : t("record.off"), "success");
    } catch (err) {
      console.error("Failed to set recording:", err);
      showToast(t("record.failed"), "error");
    }
  }

  function handlePresetSelect(preset: MeetingPreset) {
    const allDevices = [...devices.inputs, ...devices.outputs];
    const resolved = applyPreset(preset, allDevices);
    // A preset picks devices and providers; the languages people chose stay.
    for (const side of ["you", "them"] as const) {
      const language = config[side].language;
      const gigaam_context_ms = config[side].gigaam_context_ms;
      if (language || gigaam_context_ms) resolved[side] = { ...resolved[side], language, gigaam_context_ms };
    }
    setMeetingAudioConfig(resolved);
    showToast(t("presets.applied", { name: t(`presets.${preset.id}.name`) }), "success");
  }

  // "You": one control for the source (a microphone, or an output a virtual cable plays on).
  const youOptions: SelectOption[] = [
    { value: `in:${DEFAULT_DEVICE}`, label: loadingDevices ? t("device.loading") : t("device.defaultMic") },
    ...devices.inputs.map((d) => ({
      value: `in:${d.id}`,
      label: d.is_default ? `${d.name} (${t("device.defaultMark")})` : d.name,
      description: t("device.microphone"),
    })),
    ...devices.outputs.map((d) => ({
      value: `out:${d.id}`,
      label: d.is_default ? `${d.name} (${t("device.defaultMark")})` : d.name,
      description: t("device.output"),
    })),
  ];
  const youValue = `${config.you.is_input_device ? "in" : "out"}:${config.you.device_id}`;
  if (!youOptions.some((o) => o.value === youValue)) {
    youOptions.push({ value: youValue, label: t("device.notConnected", { name: config.you.device_id }) });
  }
  const youDeviceRow = (
    <SettingRow
      label={t("party.source")}
      layout="stacked"
      help={{ body: t("party.sourceHelpYou"), defaultValue: t("device.defaultMic") }}
    >
      <Select
        label={t("party.sourceLabel", { side: youName })}
        value={youValue}
        disabled={loadingDevices || controlsDisabled}
        onChange={(value) => {
          const [kind, ...rest] = value.split(":");
          updateParty("you", { device_id: rest.join(":"), is_input_device: kind === "in" });
        }}
        options={youOptions}
        className="w-full"
      />
      {/* "Default" may open a headset that is on: say which microphone is really used. */}
      {youValue === `in:${DEFAULT_DEVICE}` && devices.default_mic_in_use && (
        <p className="ui-body mt-1.5 text-muted-foreground" data-testid="mic-in-use">
          {t("device.micInUse", { name: devices.default_mic_in_use })}
        </p>
      )}
    </SettingRow>
  );

  // The presets in the order an everyday user reads them: the recommended one first.
  const presetOrder = ["localOnly", "fullyOffline", "inPerson"];
  const presets = [...BUILT_IN_PRESETS].sort((a, b) => presetOrder.indexOf(a.id) - presetOrder.indexOf(b.id));
  const activePreset = presets.find((p) => p.name === config.preset_name)?.id ?? null;

  return (
    <div className="flex flex-col gap-6">
      {/* ── Quick Presets and the meeting language ── */}
      <SettingsSection>
        {SHOW_ENGINE_PRESETS && (
        <SettingRow label={t("presets.label")} description={t("presets.description")} help={{ body: t("presets.help") }} layout="stacked">
          <ChoiceCards
            label={t("presets.label")}
            columns={3}
            value={activePreset}
            disabled={controlsDisabled}
            onChange={(id) => {
              const preset = presets.find((p) => p.id === id);
              if (preset) handlePresetSelect(preset);
            }}
            options={presets.map((preset) => ({
              value: preset.id,
              label: t(`presets.${preset.id}.name`),
              description: t(`presets.${preset.id}.description`),
              badge: preset.badge ? t(`presets.${preset.id}.badge`) : undefined,
            }))}
          />
        </SettingRow>
        )}
        <SettingRow
          label={t("language.label")}
          description={t("language.description")}
          help={{ body: t("language.help"), defaultValue: sttLanguageName("en-US") }}
        >
          <Select
            label={t("language.label")}
            value={sttLanguage}
            onChange={(value) => setSTTLanguage(value)}
            options={sttLanguageOptions()}
            describedBy={sttLanguage === AUTO_STT_LANGUAGE ? "audio-stt-auto-description" : undefined}
            className="min-w-[12rem]"
          />
        </SettingRow>
        {sttLanguage === AUTO_STT_LANGUAGE && (
          <p id="audio-stt-auto-description" className={`ui-body ${unsupportedAutoChannels.length ? "text-destructive" : "text-muted-foreground"}`}>
            {unsupportedAutoChannels.length
              ? t(unsupportedAutoChannels.length > 1 ? "language.autoWontWorkMany" : "language.autoWontWorkOne", {
                  sides: unsupportedAutoChannels.join(` ${t("language.and")} `),
                })
              : (
                  (!inPerson && youLanguage === AUTO_STT_LANGUAGE && config.you.stt_provider === "azure_mai_streaming") ||
                  (themLanguage === AUTO_STT_LANGUAGE && config.them.stt_provider === "azure_mai_streaming")
                )
                ? t("language.autoMai")
                : t("language.autoSwitching")}
          </p>
        )}
      </SettingsSection>

      {/* ── Main two-panel: YOU | THE OTHERS. Each panel shows its source, then its volume right under it. ── */}
      <div className="-mb-4 grid grid-cols-[repeat(auto-fit,minmax(17rem,1fr))] gap-x-4">
        <PartyPanel
          label={youTitle}
          description={t("party.youDescription")}
          role="you"
          icon={<Mic className="h-4 w-4" />}
          level={youLevel(config.you, devices, levels)}
          peak={youLevel(config.you, devices, peaks)}
          deviceRow={<Cell row={2} className="pt-2">{youDeviceRow}</Cell>}
          setupIssue={setupIssues.you}
          autoProblem={youAutoProblem}
          meterRow={3}
        />
        <PartyPanel
          label={themTitle}
          description={t("party.themDescription")}
          role="them"
          icon={<Volume2 className="h-4 w-4" />}
          level={themLevel({ them: config.them, source: themSource, status: themStatus, devices, apps, levels })}
          peak={themLevel({ them: config.them, source: themSource, status: themStatus, devices, apps, levels: peaks })}
          deviceRow={<ThemListenTo them={config.them} devices={devices} loadingDevices={loadingDevices} inPerson={inPerson} disabled={controlsDisabled} />}
          setupIssue={setupIssues.them}
          autoProblem={themAutoProblem}
          meterRow={4}
        />
      </div>

      {/* ── Who is speaking (and the people remembered by voice), right under the others ── */}
      <SpeakersPeopleSettings />

      {/* ── The noise around you ── */}
      <div id={NOISE_SECTION_ID}>
        <NoisePresetSettings />
      </div>

      {/* ── Recording Toggle ── */}
      <SettingsSection>
        <SettingRow
          label={t("record.label")}
          description={t("record.description")}
          help={{ body: t("record.help"), defaultValue: t("common:off") }}
        >
          <Switch
            checked={config.recording_enabled}
            onChange={(enabled) => void handleRecordingToggle(enabled)}
            aria-label={t("record.label")}
            disabled={controlsDisabled}
          />
        </SettingRow>
      </SettingsSection>

      {/* ── Advanced: the engine and language of each side, echo cancellation, every device's level ── */}
      <AdvancedSection description={t("advanced.description")}>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(17rem,1fr))] gap-4">
          {(["you", "them"] as const).map((side) => (
            <PartyEngine
              key={side}
              role={side}
              title={side === "you" ? youTitle : themTitle}
              party={config[side]}
              apiKeyStatus={apiKeyStatus}
              activeWhisperModel={activeWhisperModel}
              localEngines={localEngines}
              otherPartyProvider={side === "you" ? config.them.stt_provider : config.you.stt_provider}
              otherPartyLabel={side === "you" ? themName : youName}
              languageHint={side === "you" ? youProblems.hint : themProblems.hint}
              // In-person meetings don't transcribe "You": there is nothing to set.
              showLanguage={side === "them" || !inPerson}
              sideName={side === "you" ? youName : themLabel}
              sharedLanguageLabel={sharedLanguageLabel}
              disabled={controlsDisabled}
              onChange={(updates) => updateParty(side, updates)}
            />
          ))}
        </div>

        {/* Echo Cancellation — needs the other side's output as the reference */}
        {!config.them.is_input_device && (
          <SettingsSection>
            <SettingRow
              label={t("echo.label")}
              description={t("echo.description")}
              help={{ term: "echoCancellation", defaultValue: t("common:on") }}
            >
              <Switch checked={echoCancellation} onChange={setEchoCancellation} aria-label={t("echo.label")} />
            </SettingRow>
          </SettingsSection>
        )}

        {/* Levels: every device and app, live, and which side uses it */}
        <AudioLevelsBox
          devices={devices}
          loadingDevices={loadingDevices}
          onRefresh={loadDevices}
          config={config}
          source={themSource}
          status={themStatus}
          apps={apps}
          appsLoaded={appsLoaded}
          appsReady={perApp.ready && perApp.supported}
          appsReason={perApp.ready && !perApp.supported ? (perApp.reason ?? t("listen.needsWindows11Short")) : null}
          levels={levels}
          peaks={peaks}
          inPerson={inPerson}
          disabled={controlsDisabled}
          youName={youName}
          themName={themLabel}
          onYou={(kind, id) => {
            // The device it is on already (a saved "default" included): nothing changes, nothing restarts.
            if (isSideDevice(config.you, kind, id, devices)) return;
            updateParty("you", { device_id: id, is_input_device: kind === "in" });
          }}
          onThemDevice={(kind, id) => changeThemDevice(kind, id, devices)}
          onThemApp={(app) => changeListenTo("app", { app: { mode: "app", exe: app.exe, name: app.name } })}
        />
      </AdvancedSection>
    </div>
  );
}

// ── Party Panel: who this side is, where its sound comes from, its volume, and what blocks it ──

function PartyPanel({
  label,
  description,
  role,
  icon,
  level,
  peak,
  deviceRow,
  setupIssue,
  autoProblem,
  meterRow,
}: {
  label: string;
  description: string;
  role: "you" | "them";
  icon: React.ReactNode;
  level: number;
  peak: number;
  /** The control for this side's source: a device list for You, "Listen to" for Them. */
  deviceRow: React.ReactNode;
  /** This side's saved engine cannot run: it is kept, and the meeting will not start on it. */
  setupIssue?: SttSetupIssue;
  /** Why Auto-detect won't work for this side, when it is selected. */
  autoProblem?: string | null;
  /** The row the level bar sits in: 3 under a single source control (You), 4 under two (Them). */
  meterRow: 3 | 4;
}) {
  const t = useT("audio");

  // The same fill as the Levels box (amplified, then a square root).
  const scaledLv = meterFill(level);
  const isActive = isSound(level);
  const barWidth = isActive ? Math.min(100, Math.round(scaledLv * 100)) : 0;

  return (
    <div className="mb-4 flex flex-col rounded-xl border border-border/30 bg-card/50 pb-3">
      {/* ── Header (row 1) ── */}
      <div style={{ gridRow: 1 }} className="flex items-start gap-3 border-b border-border/20 px-4 py-3">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary">
          <span className="text-foreground">{icon}</span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold uppercase tracking-wide text-foreground">{label}</p>
          <p className="ui-body mt-0.5 text-muted-foreground">{description}</p>
        </div>
      </div>

      {/* The source: rows 2 and 3 (You has one control, Them has two) */}
      {deviceRow}

      {/* Volume, right under this side's own source */}
      <Cell row={meterRow} className="pt-2">
        <div className="flex items-center justify-between gap-2">
          <span className="ui-body text-foreground">{t("party.volume")}</span>
          <span data-testid={`party-level-${role}`} className="ui-body tabular-nums text-muted-foreground">
            {isActive ? t("party.volumeValue", { percent: barWidth }) : t("party.volumeSilent")}
          </span>
        </div>
        <div className="relative mt-1.5 h-2 overflow-hidden rounded-full bg-muted/40" aria-hidden="true">
          <div
            className="absolute inset-y-0 left-0 rounded-full audio-level-gradient audio-bar-spring"
            style={{ width: `${scaledLv * 100}%` }}
          />
          {isSound(peak) && (
            <div
              className="absolute inset-y-0 w-[2px] rounded-full bg-foreground/50 transition-all duration-150"
              style={{ left: `${meterFill(peak) * 100}%` }}
            />
          )}
        </div>
      </Cell>

      {/* What stops this side from being transcribed (row 5) */}
      <Cell row={5} className="flex flex-col gap-2 pt-2">
        {setupIssue && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <p className="ui-body text-foreground">
              <span className="font-semibold">{sttSetupShort()}.</span>{" "}
              {setupIssue.short}. {sttSetupBlockMessage()}
              {setupIssue.reason === "model" ? ` ${t("party.sttProvidersTab")}` : "."}
            </p>
          </div>
        )}
        {autoProblem && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <p className="ui-body text-foreground">{autoProblem}</p>
          </div>
        )}
      </Cell>
    </div>
  );
}

// ── Advanced: the engine and the language of one side ──

function PartyEngine({
  role,
  title,
  party,
  apiKeyStatus,
  activeWhisperModel,
  localEngines,
  otherPartyProvider,
  otherPartyLabel,
  languageHint,
  showLanguage,
  sideName,
  sharedLanguageLabel,
  disabled = false,
  onChange,
}: {
  role: "you" | "them";
  title: string;
  party: PartyAudioConfig;
  apiKeyStatus: Record<string, boolean>;
  activeWhisperModel: string | null;
  localEngines: LocalSTTEngineInfo[];
  otherPartyProvider: STTProviderType | null;
  otherPartyLabel: string;
  /** What to know about this side's provider and its language, when it isn't Auto-detect. */
  languageHint?: SideLanguageHint | null;
  /** Whether this side is transcribed, so its language can be set. */
  showLanguage?: boolean;
  /** "You", "The others" or "Room": names the language picker. */
  sideName: string;
  /** The shared transcription language's name, which the "Default" option stands for. */
  sharedLanguageLabel: string;
  /** The saved config is not read yet: nothing here may be changed. */
  disabled?: boolean;
  onChange: (updates: Partial<PartyAudioConfig>) => void;
}) {
  const t = useT("audio");

  function handleProviderChange(newProvider: STTProviderType) {
    const updates: Partial<PartyAudioConfig> = { stt_provider: newProvider };
    if (newProvider === "sherpa_onnx" || newProvider === "ort_streaming" || newProvider === "parakeet_tdt") {
      // Use per-engine active model, falling back to legacy activeWhisperModel
      const activeModelPerEngine = useConfigStore.getState().activeModelPerEngine;
      const DEFAULT_MODEL_PER_ENGINE: Record<string, string> = {
        sherpa_onnx: "streaming-zipformer-en-20M",
        ort_streaming: "zipformer-en-20M",
        parakeet_tdt: "parakeet-tdt-0.6b-v3-int8",
      };
      const engineModel = activeModelPerEngine[newProvider]
        ?? DEFAULT_MODEL_PER_ENGINE[newProvider]
        ?? activeWhisperModel;
      if (engineModel) updates.local_model_id = engineModel;
    } else {
      updates.local_model_id = newProvider === "whisper_cpp" ? activeWhisperModel ?? undefined : undefined;
    }
    // Dev log: provider change
    import("../stores/devLogStore").then(({ useDevLogStore }) => {
      useDevLogStore.getState().addEntry(
        "info", "config",
        `[${party.role === "You" ? "You" : "Them"}] Provider → ${newProvider}` +
        (updates.local_model_id ? ` (model: ${updates.local_model_id})` : "")
      );
    });
    onChange(updates);
  }

  const languageOptions: SelectOption[] = [
    { value: SAME_AS_SHARED_LANGUAGE, label: t("language.defaultOption", { language: sharedLanguageLabel }) },
    ...sttLanguageOptions(),
  ];

  return (
    <SettingsSection title={t("party.engineTitle", { side: title })}>
      {/* ARK Shoulder: transcription is always ChatGPT's (OpenAI): no engine to pick. */}
      {SHOW_ENGINE_PICKER && (
      <SettingRow label={t("party.stt")} layout="stacked" help={{ term: "stt", defaultValue: undefined }}>
        <ProviderSelect
          ariaLabel={t("party.sttLabel", { side: sideName })}
          value={party.stt_provider}
          isInput={party.is_input_device}
          apiKeyStatus={apiKeyStatus}
          localEngines={localEngines}
          otherPartyProvider={otherPartyProvider}
          otherPartyLabel={otherPartyLabel}
          disabled={disabled}
          onChange={handleProviderChange}
        />
      </SettingRow>
      )}

      {/* Language for this side alone; empty follows the meeting language */}
      {showLanguage && (
        <SettingRow
          label={t("party.language")}
          layout="stacked"
          help={{ body: t("party.languageHelp"), defaultValue: t("party.languageDefault") }}
        >
          <Select
            label={t("party.languageLabel", { side: sideName })}
            value={party.language ?? SAME_AS_SHARED_LANGUAGE}
            onChange={(value) => onChange({ language: value || undefined })}
            disabled={disabled}
            options={languageOptions}
            className="w-full"
          />
        </SettingRow>
      )}

      {party.stt_provider === "gigaam" && (
        <SettingRow
          label={t("party.gigaamInterval")}
          layout="stacked"
          help={{ body: t("party.gigaamIntervalHelp"), defaultValue: t("party.gigaamIntervalDefault") }}
        >
          <Select
            label={t("party.gigaamIntervalLabel", { side: sideName })}
            value={String(party.gigaam_context_ms ?? 160)}
            onChange={(value) => onChange({ gigaam_context_ms: Number(value) as 160 | 320 | 640 })}
            disabled={disabled}
            options={[
              { value: "160", label: t("party.gigaamInterval160") },
              { value: "320", label: t("party.gigaamInterval320") },
              { value: "640", label: t("party.gigaamInterval640") },
            ]}
            className="w-full"
          />
        </SettingRow>
      )}

      {party.stt_provider === "whisper_cpp" && (
        <p data-testid={`whisper-live-note-${role}`} className="ui-body text-muted-foreground">
          {whisperLiveNote()}
        </p>
      )}

      {/* This side's provider can't handle its language well */}
      {languageHint && (
        languageHint.tone === "warning" ? (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <p className="ui-body text-foreground">{languageHint.text}</p>
          </div>
        ) : (
          <p className="ui-body text-muted-foreground">{languageHint.text}</p>
        )
      )}

      {/* Device + Provider mismatch warning */}
      {(party.stt_provider === "web_speech" || party.stt_provider === "windows_native") &&
        party.is_input_device &&
        party.device_id !== "default" && (
        <div className="flex items-start gap-2 rounded-lg border border-border/40 bg-secondary/40 px-3 py-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <p className="ui-body text-foreground">
            <span className="font-semibold">{t("party.overrideTitle")}</span>{" "}
            {t("party.overrideBody", { engine: party.stt_provider === "web_speech" ? "Web Speech" : "Windows Speech" })}
          </p>
        </div>
      )}
    </SettingsSection>
  );
}

// ── Custom STT Provider Dropdown ──

function ProviderSelect({
  ariaLabel,
  value,
  isInput,
  apiKeyStatus,
  localEngines,
  otherPartyProvider,
  otherPartyLabel,
  disabled = false,
  onChange,
}: {
  ariaLabel: string;
  value: STTProviderType;
  isInput: boolean;
  apiKeyStatus: Record<string, boolean>;
  localEngines: LocalSTTEngineInfo[];
  otherPartyProvider: STTProviderType | null;
  otherPartyLabel: string;
  disabled?: boolean;
  onChange: (val: STTProviderType) => void;
}) {
  const t = useT("audio");
  const [open, setOpen] = useState(false);
  const [stealTarget, setStealTarget] = useState<STTProviderType | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setStealTarget(null);
      }
    }
    if (open) document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  function isLocalEngineReady(engineId: string): boolean {
    if (localEngines.length === 0) return true; // Still loading — don't trigger fallback
    const eng = localEngines.find((e) => e.engine === engineId);
    if (!eng) return false;
    return eng.models.some((m) => !m.id.startsWith("binary-") && m.is_downloaded);
  }

  function isAvailable(opt: typeof STT_OPTIONS[0]): boolean {
    // Don't show providers that require downloads/keys even if currently selected
    if (opt.inputOnly && !isInput) return false;
    if (opt.requiresDownload) return isLocalEngineReady(opt.requiresDownload);
    // If API key status hasn't loaded yet, assume available to prevent false fallbacks
    if (opt.requiresKey) return apiKeyStatus[opt.value] ?? true;
    return true;
  }

  function isExclusiveLocked(opt: typeof STT_OPTIONS[0]): boolean {
    if (!isExclusiveProvider(opt.value)) return false;
    if (!otherPartyProvider) return false;
    return isExclusiveProvider(otherPartyProvider);
  }

  function findExclusiveFallback(): STTProviderType | null {
    for (const provider of EXCLUSIVE_FALLBACK_ORDER) {
      const opt = STT_OPTIONS.find(o => o.value === provider);
      if (opt && isAvailable(opt)) return provider;
    }
    return null;
  }

  function handleStealConfirm() {
    if (!stealTarget) return;
    const freshConfig = useConfigStore.getState().meetingAudioConfig;
    if (!freshConfig) return;

    const thisRole = freshConfig.you.stt_provider === otherPartyProvider ? "them" : "you";
    const otherRole = thisRole === "you" ? "them" : "you";
    const otherStillExclusive = isExclusiveProvider(freshConfig[otherRole].stt_provider);

    if (!otherStillExclusive) {
      onChange(stealTarget);
      setStealTarget(null);
      setOpen(false);
      return;
    }

    const fallback = findExclusiveFallback();
    if (!fallback) {
      showToast(t("provider.noFallback"), "error");
      setStealTarget(null);
      return;
    }

    const updatedConfig = { ...freshConfig };
    updatedConfig[thisRole] = {
      ...updatedConfig[thisRole],
      stt_provider: stealTarget,
      local_model_id: undefined,
    };
    updatedConfig[otherRole] = {
      ...updatedConfig[otherRole],
      stt_provider: fallback,
      local_model_id: undefined,
    };
    useConfigStore.getState().setMeetingAudioConfig(updatedConfig);

    const stealLabel = STT_OPTIONS.find(o => o.value === stealTarget)?.label ?? stealTarget;
    const fallbackLabel = STT_OPTIONS.find(o => o.value === fallback)?.label ?? fallback;
    showToast(
      t("provider.moved", {
        engine: stealLabel,
        side: thisRole === "you" ? t("party.you") : t("party.them"),
        other: otherRole === "you" ? t("party.you") : t("party.them"),
        fallback: fallbackLabel,
      }),
      "info"
    );

    setStealTarget(null);
    setOpen(false);
  }

  // A saved provider that cannot run now (its model was deleted, its key removed) is kept: the side
  // shows "needs setup" and the meeting does not start on it. Nothing here switches it to another
  // engine on its own, least of all an online one.

  const groups = STT_GROUPS.map((group) => ({
    ...group,
    options: STT_OPTIONS.filter((o) => sttGroup(o.value) === group.id && isAvailable(o)),
  })).filter((group) => group.options.length > 0);
  const hasAny = groups.length > 0;

  const current = STT_OPTIONS.find((o) => o.value === value);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        className={`flex w-full cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-colors disabled:cursor-default disabled:opacity-50 ${
          open
            ? "border-primary bg-background ring-1 ring-primary/20"
            : "border-border/50 bg-background hover:border-border"
        }`}
      >
        <span className="shrink-0 text-muted-foreground" aria-hidden="true">{current?.icon}</span>
        <TruncatedText text={current?.label ?? value} className="flex-1 text-left font-medium" />
        <ChevronDown className={`h-3 w-3 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-xl border border-border/50 bg-popover shadow-xl">
          {groups.map((group, i) => (
            <div key={group.id} className={i > 0 ? "border-t border-border/20" : ""}>
              <div className="flex items-center gap-1.5 border-b border-border/20 bg-muted/30 px-3 py-1.5">
                <GroupIcon id={group.id} />
                <span className="text-meta font-semibold uppercase tracking-wider text-muted-foreground">
                  {sttGroupMenuLabel(group.id)}
                </span>
              </div>
              {group.options.map((opt) => {
                const locked = isExclusiveLocked(opt);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      if (locked) {
                        setStealTarget(opt.value);
                      } else {
                        onChange(opt.value);
                        setOpen(false);
                      }
                    }}
                    className={`flex w-full cursor-pointer items-center gap-2.5 px-3 py-2.5 text-xs transition-colors hover:bg-accent ${
                      locked ? "opacity-50 hover:opacity-70" : ""
                    } ${
                      value === opt.value ? "bg-primary/5 text-primary" : "text-foreground"
                    }`}
                  >
                    <span className={`shrink-0 ${value === opt.value ? "text-primary" : groupColor(group.id)}`} aria-hidden="true">
                      {opt.icon}
                    </span>
                    <span className="flex-1 text-left">
                      {opt.label}
                      {locked && (
                        <span className="block text-meta text-muted-foreground/50">{t("provider.inUse", { side: otherPartyLabel })}</span>
                      )}
                    </span>
                    {value === opt.value && !locked && (
                      <CheckCircle className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          ))}

          {!hasAny && (
            <p className="px-3 py-3 text-meta text-muted-foreground">{t("provider.none")}</p>
          )}

          {stealTarget && (
            <div className="border-t border-border/20 bg-secondary/40 px-3 py-2.5">
              <p className="ui-body mb-2 text-foreground">
                <span className="font-semibold">
                  {STT_OPTIONS.find(o => o.value === stealTarget)?.label}
                </span>{" "}
                {t("provider.stealPrompt", {
                  fallback: (() => {
                    const fb = findExclusiveFallback();
                    return fb ? (STT_OPTIONS.find(o => o.value === fb)?.label ?? fb) : t("provider.noEngine");
                  })(),
                })}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleStealConfirm}
                  className="rounded-lg border border-primary/50 bg-primary/15 px-3 py-1 text-sm font-semibold text-foreground hover:bg-primary/25 cursor-pointer"
                >
                  {t("provider.switch")}
                </button>
                <button
                  type="button"
                  onClick={() => setStealTarget(null)}
                  className="rounded-lg bg-muted/30 px-3 py-1 text-sm font-medium text-muted-foreground hover:bg-muted/50 cursor-pointer"
                >
                  {t("provider.cancel")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
