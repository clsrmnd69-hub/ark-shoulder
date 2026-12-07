// Wizard Step 2: Audio Setup — two-party device selection with smart suggestion.

import { useEffect, useState, useRef, useCallback } from "react";
import { useConfigStore } from "../../stores/configStore";
import {
  listAudioDevices,
  startAudioTest,
  stopAudioTest,
} from "../../lib/ipc";
import { useAudioLevel } from "../../hooks/useAudioLevel";
import { freshInstallAudioConfig } from "../../lib/freshInstall";
import { useT } from "../../i18n";
import { Button, HelpTip, Tooltip } from "../../ui";
import type { AudioDevice, AudioDeviceList, MeetingAudioConfig } from "../../lib/types";
import {
  Mic,
  Volume2,
  RefreshCw,
  CheckCircle,
  AlertCircle,
  Loader2,
  Wand2,
  ChevronDown,
} from "lucide-react";
import { TruncatedText } from "../../ui/TruncatedText";

type Side = "you" | "them";
/** What a finished test heard: something (ok) or nothing (silent). */
type TestResult = "ok" | "silent";

/** A level over this during a test means the device is heard. */
const HEARD_LEVEL = 0.04;
const TEST_SECONDS = 5;

export function AudioSetupStep() {
  const t = useT("wizard");
  const {
    meetingAudioConfig,
    setMeetingAudioConfig,
    micDeviceId,
    systemDeviceId,
    setMicDeviceId,
    setSystemDeviceId,
  } = useConfigStore();

  const { micLevel, micPeak, systemLevel, systemPeak } = useAudioLevel();

  const [devices, setDevices] = useState<AudioDeviceList>({
    inputs: [],
    outputs: [],
  });
  const [loadingDevices, setLoadingDevices] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [scanResults, setScanResults] = useState<
    { device: AudioDevice; hasAudio: boolean }[]
  >([]);
  /** "Other options": choosing another microphone or other speakers. Closed at first: what is chosen is usually right. */
  const [moreOpen, setMoreOpen] = useState(false);
  const [testing, setTesting] = useState<Side | null>(null);
  const [testCountdown, setTestCountdown] = useState(0);
  const [results, setResults] = useState<Partial<Record<Side, TestResult>>>({});
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  /** The loudest level seen during the running test. */
  const loudestRef = useRef(0);

  // Build working config
  // (There is always a saved config by now. If there were not, the start is on this PC, never an online engine.)
  const fallback = freshInstallAudioConfig();
  const config: MeetingAudioConfig = meetingAudioConfig ?? {
    ...fallback,
    you: { ...fallback.you, device_id: micDeviceId ?? "default" },
    them: { ...fallback.them, device_id: systemDeviceId ?? "default" },
  };

  // Load devices on mount
  useEffect(() => {
    loadDevices();
  }, []);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      if (countdownRef.current) clearInterval(countdownRef.current);
      stopAudioTest().catch(() => {});
    };
  }, []);

  // Remember the loudest level of the side under test, for "I can hear you" at the end.
  useEffect(() => {
    if (!testing) return;
    const level = testing === "you" ? Math.max(micLevel, micPeak) : Math.max(systemLevel, systemPeak);
    if (level > loudestRef.current) loudestRef.current = level;
  }, [testing, micLevel, micPeak, systemLevel, systemPeak]);

  async function loadDevices() {
    setLoadingDevices(true);
    try {
      const deviceList = await listAudioDevices();
      setDevices(deviceList);

      // Auto-select defaults if nothing selected
      if (!config.you.device_id || config.you.device_id === "default") {
        const defaultInput = deviceList.inputs.find((d) => d.is_default);
        if (defaultInput) {
          updateConfig("you", defaultInput.id, true);
        }
      }
      if (!config.them.device_id || config.them.device_id === "default") {
        const defaultOutput = deviceList.outputs.find((d) => d.is_default);
        if (defaultOutput) {
          updateConfig("them", defaultOutput.id, false);
        }
      }
    } catch (err) {
      console.error("[AudioSetupStep] Failed to load devices:", err);
    } finally {
      setLoadingDevices(false);
    }
  }

  function updateConfig(party: Side, deviceId: string, isInput: boolean) {
    const updated: MeetingAudioConfig = {
      ...config,
      [party]: {
        ...config[party],
        device_id: deviceId,
        is_input_device: isInput,
      },
      preset_name: null,
    };
    setMeetingAudioConfig(updated);
    // A new device has not been tested yet.
    setResults((r) => ({ ...r, [party]: undefined }));

    // Also update legacy fields for backward compat
    if (party === "you") setMicDeviceId(deviceId);
    if (party === "them") setSystemDeviceId(deviceId);
  }

  // Smart Source Suggestion: scan each device for audio activity
  const handleSmartScan = useCallback(async () => {
    if (isScanning) return;
    setIsScanning(true);
    setScanResults([]);

    const allDevices = [...devices.inputs, ...devices.outputs];
    const results: { device: AudioDevice; hasAudio: boolean }[] = [];

    for (const device of allDevices) {
      try {
        await startAudioTest(device.id, device.is_input);
        // Wait 1.5 seconds to detect audio
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const detected = await stopAudioTest();
        results.push({ device, hasAudio: detected });
      } catch {
        results.push({ device, hasAudio: false });
      }
    }

    setScanResults(results);

    // Auto-suggest based on results
    const activeMic = results.find((r) => r.device.is_input && r.hasAudio);
    const activeOutput = results.find((r) => !r.device.is_input && r.hasAudio);

    if (activeMic) {
      updateConfig("you", activeMic.device.id, true);
    }
    if (activeOutput) {
      updateConfig("them", activeOutput.device.id, false);
    }

    setIsScanning(false);
  }, [isScanning, devices]);

  const stopTest = useCallback(async (side: Side, finished: boolean) => {
    if (countdownRef.current) clearInterval(countdownRef.current);
    countdownRef.current = null;
    await stopAudioTest().catch(() => {});
    setTesting(null);
    setTestCountdown(0);
    if (finished) setResults((r) => ({ ...r, [side]: loudestRef.current > HEARD_LEVEL ? "ok" : "silent" }));
  }, []);

  // Live audio test of one side: your microphone, or the sound of the meeting (what the PC plays).
  const handleLiveTest = useCallback(
    async (side: Side) => {
      if (testing) {
        const was = testing;
        await stopTest(was, false);
        if (was === side) return;
      }

      const party = config[side];
      if (!party.device_id) return;

      try {
        await startAudioTest(party.device_id, side === "you" ? true : party.is_input_device);
      } catch {
        return;
      }

      loudestRef.current = 0;
      setResults((r) => ({ ...r, [side]: undefined }));
      setTesting(side);
      setTestCountdown(TEST_SECONDS);

      let remaining = TEST_SECONDS;
      countdownRef.current = setInterval(() => {
        remaining -= 1;
        setTestCountdown(remaining);
        if (remaining <= 0) void stopTest(side, true);
      }, 1000);
    },
    [testing, config, stopTest],
  );

  /** The chosen device of a side, by the name Windows gives it. */
  const nameOf = (side: Side) => {
    const id = config[side].device_id;
    const list = [...devices.inputs, ...devices.outputs];
    const found = list.find((d) => d.id === id);
    if (found) return found.name;
    return side === "you" ? t("audio.defaultMic") : t("audio.defaultOutput");
  };

  const deviceOptions = (list: AudioDevice[]) =>
    list.map((d) => (
      <option key={d.id} value={JSON.stringify([d.is_input, d.id])}>
        {d.name}{d.is_default ? ` (${t("audio:device.defaultMark")})` : ""}
      </option>
    ));

  return (
    <div className="flex flex-col items-center">
      <div className="mb-8 text-center">
        <Mic className="mx-auto mb-4 h-8 w-8 text-primary" aria-hidden="true" />
        <h2 className="text-2xl font-bold text-foreground">{t("audio.title")}</h2>
        <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{t("audio.intro")}</p>
      </div>

      <div className="w-full max-w-lg space-y-6">
        {/* What is already chosen, in two lines: nothing to decide. */}
        <div className="space-y-2.5 rounded-xl border border-border bg-secondary/20 p-5">
          <p className="text-sm font-semibold text-foreground">{t("audio.chosenHeading")}</p>
          <div className="flex items-start gap-2.5 text-sm">
            <Mic className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0">
              <span className="font-medium text-foreground">{t("audio.youLabel")}:</span>{" "}
              <span className="text-muted-foreground">{loadingDevices ? t("audio.detecting") : nameOf("you")}</span>
            </span>
          </div>
          <div className="flex items-start gap-2.5 text-sm">
            <Volume2 className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0">
              <span className="font-medium text-foreground">{t("audio.themLabel")}:</span>{" "}
              <span className="text-muted-foreground">{loadingDevices ? t("audio.detecting") : nameOf("them")}</span>
            </span>
          </div>
        </div>

        {/* Live Audio Tests */}
        <div className="space-y-5 rounded-xl border border-border bg-secondary/20 p-5">
          <p className="text-sm font-semibold text-foreground">{t("audio.testHeading")}</p>
          <LevelTest
            side="you"
            label={t("audio.mic")}
            buttonLabel={t("audio.test")}
            help={t("audio.testHelp")}
            level={micLevel}
            peak={micPeak}
            testing={testing}
            countdown={testCountdown}
            result={results.you}
            disabled={!config.you.device_id}
            onTest={() => void handleLiveTest("you")}
          />
          <LevelTest
            side="them"
            label={t("audio.meetingSound")}
            buttonLabel={t("audio.testThem")}
            help={t("audio.testThemHelp")}
            level={systemLevel}
            peak={systemPeak}
            testing={testing}
            countdown={testCountdown}
            result={results.them}
            disabled={!config.them.device_id}
            onTest={() => void handleLiveTest("them")}
          />
        </div>

        {/* Other options: another microphone or other speakers. Closed at first. */}
        <div className="rounded-xl border border-border">
          <Tooltip content={t("audio.moreHelp")}>
            <button
              type="button"
              onClick={() => setMoreOpen((o) => !o)}
              aria-expanded={moreOpen}
              aria-controls="wizard-audio-more"
              aria-describedby="wizard-audio-more-hint"
              className="ui-focus flex w-full items-center justify-between gap-3 rounded-xl px-5 py-3.5 text-left outline-none hover:bg-accent/40"
            >
              <span>
                <span className="block text-sm font-semibold text-foreground">{t("audio.more")}</span>
                <span id="wizard-audio-more-hint" aria-hidden="true" className="block text-sm text-muted-foreground">{t("audio.moreHint")}</span>
              </span>
              <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${moreOpen ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>
          </Tooltip>
          {moreOpen && (
            <div id="wizard-audio-more" className="space-y-6 border-t border-border px-5 py-5">
        {/* Smart Scan Button */}
        <div data-help-row="" className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleSmartScan}
            disabled={isScanning || loadingDevices}
            className="ui-focus ui-r-lg flex w-full items-center justify-center gap-2.5 rounded-xl border border-[hsl(var(--control-edge))] bg-[hsl(var(--ui-field))] px-5 py-3 text-sm font-semibold text-foreground outline-none transition-colors hover:bg-[hsl(var(--ui-field-hover))] disabled:opacity-50"
          >
            {isScanning ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {t("audio.scanning")}
              </>
            ) : (
              <>
                <Wand2 className="h-4 w-4 text-primary" aria-hidden="true" />
                {t("audio.smartDetect")}
              </>
            )}
          </button>
          <HelpTip label={t("audio.smartDetect")} body={t("audio.smartDetectHelp")} />
        </div>

        {/* Scan Results */}
        {scanResults.length > 0 && (
          <div className="rounded-xl border border-border bg-secondary/20 p-3.5 space-y-1.5">
            <p className="mb-1.5 text-xs font-semibold text-foreground">
              {t("audio.scanResults")}
            </p>
            {scanResults.map((r) => (
              <div
                key={r.device.id}
                className="flex items-center gap-2 text-sm"
              >
                {r.device.is_input ? (
                  <Mic className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                )}
                <TruncatedText text={r.device.name} className="flex-1 text-foreground" />
                {r.hasAudio ? (
                  <span className="flex items-center gap-1 text-success">
                    <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" /> {t("audio.active")}
                  </span>
                ) : (
                  <span className="text-muted-foreground">{t("audio.silent")}</span>
                )}
              </div>
            ))}
          </div>
        )}

        {/* YOUR voice */}
        <div data-help-row="" className="space-y-2">
          <div className="flex items-center gap-1">
            <label htmlFor="wizard-you-source" className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Mic className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              {t("audio.youLabel")}
            </label>
            <HelpTip label={t("audio.youLabel")} body={t("audio.youSourceHelp")} />
          </div>
          <select
            id="wizard-you-source"
            value={JSON.stringify([config.you.is_input_device, config.you.device_id])}
            onChange={(e) => {
              const [isInput, deviceId]: [boolean, string] = JSON.parse(e.target.value);
              updateConfig("you", deviceId, isInput);
            }}
            disabled={loadingDevices}
            aria-describedby="wizard-you-hint"
            className="w-full rounded-xl border border-border/40 bg-background px-4 py-3 text-sm transition-colors focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/20"
          >
            <option value={JSON.stringify([true, "default"])}>
              {loadingDevices ? t("audio.detecting") : t("audio.defaultMic")}
            </option>
            {devices.inputs.length > 0 && <optgroup label={t("audio.microphones")}>{deviceOptions(devices.inputs)}</optgroup>}
            {devices.outputs.length > 0 && <optgroup label={t("audio.speakersOutput")}>{deviceOptions(devices.outputs)}</optgroup>}
          </select>
          <p id="wizard-you-hint" className="text-sm text-muted-foreground">{t("audio.youHint")}</p>
        </div>

        {/* THEIR voice */}
        <div data-help-row="" className="space-y-2">
          <div className="flex items-center gap-1">
            <label htmlFor="wizard-them-source" className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Volume2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              {t("audio.themLabel")}
            </label>
            <HelpTip label={t("audio.themLabel")} body={t("audio.themSourceHelp")} />
          </div>
          <select
            id="wizard-them-source"
            value={JSON.stringify([config.them.is_input_device, config.them.device_id])}
            onChange={(e) => {
              const [isInput, deviceId]: [boolean, string] = JSON.parse(e.target.value);
              updateConfig("them", deviceId, isInput);
            }}
            disabled={loadingDevices}
            aria-describedby="wizard-them-hint"
            className="w-full rounded-xl border border-border/40 bg-background px-4 py-3 text-sm transition-colors focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/20"
          >
            <option value={JSON.stringify([false, "default"])}>
              {loadingDevices ? t("audio.detecting") : t("audio.defaultOutput")}
            </option>
            {devices.outputs.length > 0 && <optgroup label={t("audio.speakersOutput")}>{deviceOptions(devices.outputs)}</optgroup>}
            {devices.inputs.length > 0 && <optgroup label={t("audio.microphones")}>{deviceOptions(devices.inputs)}</optgroup>}
          </select>
          <p id="wizard-them-hint" className="text-sm text-muted-foreground">{t("audio.themHint")}</p>
        </div>

        {/* Refresh */}
        <div data-help-row="" className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={loadDevices} disabled={loadingDevices}>
            <RefreshCw className={`h-3.5 w-3.5 ${loadingDevices ? "animate-spin" : ""}`} aria-hidden="true" />
            {t("audio.refresh")}
          </Button>
          <HelpTip label={t("audio.refresh")} body={t("audio.refreshHelp")} />
        </div>

            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** One test row: a button, a level meter with its name, and what the test heard. */
function LevelTest({
  side,
  label,
  buttonLabel,
  help,
  level,
  peak,
  testing,
  countdown,
  result,
  disabled,
  onTest,
}: {
  side: Side;
  label: string;
  buttonLabel: string;
  help: string;
  level: number;
  peak: number;
  testing: Side | null;
  countdown: number;
  result: TestResult | undefined;
  disabled: boolean;
  onTest: () => void;
}) {
  const t = useT("wizard");
  const running = testing === side;
  const shown = running ? level : 0;
  return (
    <div className="space-y-2">
      <div data-help-row="" className="flex items-center gap-1">
        <Button variant="quiet" size="sm" onClick={onTest} disabled={disabled}>
          {running ? (
            <>
              <span className="h-2 w-2 animate-pulse rounded-full bg-destructive" aria-hidden="true" />
              {t("audio.stop", { seconds: countdown })}
            </>
          ) : (
            buttonLabel
          )}
        </Button>
        <HelpTip label={buttonLabel} body={help} />
      </div>
      <div className="flex items-center gap-3">
        <span className="w-28 shrink-0 text-sm text-muted-foreground">{label}</span>
        <div
          className="relative h-3 flex-1 overflow-hidden rounded-full border border-border bg-muted"
          role="meter"
          aria-label={side === "you" ? t("audio.levelLabel") : t("audio.meetingLevelLabel")}
          aria-valuenow={Math.round(shown * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={`absolute inset-y-0 left-0 rounded-full transition-all duration-75 ${shown > 0.8 ? "bg-destructive" : "bg-success"}`}
            style={{ width: `${Math.min(shown, 1) * 100}%` }}
          />
          {running && peak > 0.01 && (
            <div className="absolute inset-y-0 w-0.5 bg-foreground/60" style={{ left: `${Math.min(peak, 1) * 100}%` }} />
          )}
        </div>
      </div>
      <p role="status" className="flex items-center gap-1.5 text-sm">
        {running ? (
          <span className="text-foreground">{side === "you" ? t("audio.speakNow") : t("audio.playNow")}</span>
        ) : result === "ok" ? (
          <span className="flex items-center gap-1.5 text-success">
            <CheckCircle className="h-4 w-4" aria-hidden="true" />
            {side === "you" ? t("audio.heardYou") : t("audio.heardThem")}
          </span>
        ) : result === "silent" ? (
          <span className="flex items-center gap-1.5 text-warning">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            {side === "you" ? t("audio.notHeardYou") : t("audio.notHeardThem")}
          </span>
        ) : (
          <span className="text-muted-foreground">{side === "you" ? t("audio.testPrompt") : t("audio.testThemPrompt")}</span>
        )}
      </p>
    </div>
  );
}
