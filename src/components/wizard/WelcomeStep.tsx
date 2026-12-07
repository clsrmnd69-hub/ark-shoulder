import { useEffect, useState } from "react";
import { listAudioDevices } from "../../lib/ipc";
import type { AudioDeviceList } from "../../lib/types";
import { useT } from "../../i18n";
import { Button, Tooltip } from "../../ui";
import {
  Mic,
  Cpu,
  CheckCircle,
  AlertCircle,
  MinusCircle,
  Loader2,
  RotateCcw,
} from "lucide-react";

interface DetectionResult {
  audioDevices: AudioDeviceList | null;
  ollamaRunning: boolean;
  ollamaModels: string[];
  lmStudioRunning: boolean;
  lmStudioModels: string[];
}

interface WelcomeStepProps {
  onDetectionComplete: (result: DetectionResult) => void;
}

type DetectionPhase =
  | "starting"
  | "audio"
  | "ollama"
  | "lmstudio"
  | "complete";

export function WelcomeStep({ onDetectionComplete }: WelcomeStepProps) {
  const t = useT("wizard");
  const [phase, setPhase] = useState<DetectionPhase>("starting");
  /** Counts "Try again": each one runs the checks once more. */
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<DetectionResult>({
    audioDevices: null,
    ollamaRunning: false,
    ollamaModels: [],
    lmStudioRunning: false,
    lmStudioModels: [],
  });

  useEffect(() => {
    let cancelled = false;

    async function runDetection() {
      const detection: DetectionResult = {
        audioDevices: null,
        ollamaRunning: false,
        ollamaModels: [],
        lmStudioRunning: false,
        lmStudioModels: [],
      };

      // Brief pause for the animation
      await sleep(400);
      if (cancelled) return;

      // Phase 1: Audio devices
      setPhase("audio");
      try {
        const devices = await listAudioDevices();
        detection.audioDevices = devices;
      } catch (err) {
        console.warn("[WelcomeStep] Failed to detect audio devices:", err);
      }
      if (cancelled) return;
      setResult({ ...detection });

      await sleep(300);
      if (cancelled) return;

      // Phase 2: Check Ollama
      setPhase("ollama");
      try {
        const resp = await fetch("http://localhost:11434/api/tags", {
          signal: AbortSignal.timeout(3000),
        });
        if (resp.ok) {
          const data = await resp.json();
          detection.ollamaRunning = true;
          if (data.models && Array.isArray(data.models)) {
            detection.ollamaModels = data.models.map(
              (m: { name: string }) => m.name
            );
          }
        }
      } catch {
        // Ollama not running — that's fine
      }
      if (cancelled) return;
      setResult({ ...detection });

      await sleep(300);
      if (cancelled) return;

      // Phase 3: Check LM Studio
      setPhase("lmstudio");
      try {
        const resp = await fetch("http://localhost:1234/v1/models", {
          signal: AbortSignal.timeout(3000),
        });
        if (resp.ok) {
          const data = await resp.json();
          detection.lmStudioRunning = true;
          if (data.data && Array.isArray(data.data)) {
            detection.lmStudioModels = data.data.map(
              (m: { id: string }) => m.id
            );
          }
        }
      } catch {
        // LM Studio not running — that's fine
      }
      if (cancelled) return;
      setResult({ ...detection });

      await sleep(400);
      if (cancelled) return;

      // Done
      setPhase("complete");
      onDetectionComplete(detection);
    }

    runDetection();

    return () => {
      cancelled = true;
    };
  }, [attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const inputCount = result.audioDevices?.inputs.length ?? 0;
  const outputCount = result.audioDevices?.outputs.length ?? 0;
  const localFound = result.ollamaRunning || result.lmStudioRunning;

  const phaseIndex = (
    { starting: 0, audio: 1, ollama: 2, lmstudio: 3, complete: 4 } as Record<
      DetectionPhase,
      number
    >
  )[phase];
  const audioDone = phaseIndex > 1;
  const noMic = audioDone && inputCount === 0;

  return (
    <div className="flex flex-col items-center text-center">
      {/* Welcome header: the logo alone, no box */}
      <div className="mb-10">
        <img src="/ark-shoulder-logo.png" alt="" aria-hidden="true" className="ark-logo-breath mx-auto mb-5 h-14 w-14" />
        <h2 className="text-2xl font-semibold text-foreground">
          {t("welcome.title")}
        </h2>
        <p className="mt-3 text-base text-muted-foreground leading-relaxed">
          {t("welcome.intro")}
        </p>
      </div>

      {/* What we check: the audio, and whether an assistant already runs on this PC */}
      <div className="w-full max-w-md space-y-3">
        <DetectionRow
          icon={<Mic className="h-5 w-5" aria-hidden="true" />}
          label={t("welcome.audioRow")}
          status={phaseIndex < 1 ? "pending" : phaseIndex === 1 ? "detecting" : "done"}
          detail={
            audioDone
              ? noMic
                ? t("welcome.noMic")
                : t("welcome.audioSummary", {
                    microphones: t("welcome.microphones", { count: inputCount }),
                    speakers: t("welcome.speakers", { count: outputCount }),
                  })
              : undefined
          }
          found={audioDone && !noMic}
          warn={noMic}
          action={
            noMic && phase === "complete" ? (
              <Tooltip content={t("welcome.retryHelp")}>
                <Button variant="quiet" size="sm" onClick={() => setAttempt((n) => n + 1)}>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("welcome.retry")}
                </Button>
              </Tooltip>
            ) : null
          }
        />

        {/* One row for the assistant on this PC, whatever program runs it (the names are in Settings). */}
        <DetectionRow
          icon={<Cpu className="h-5 w-5" aria-hidden="true" />}
          label={t("welcome.localAi")}
          status={phaseIndex < 2 ? "pending" : phaseIndex <= 3 ? "detecting" : "done"}
          detail={phaseIndex > 3 ? (localFound ? t("welcome.localReady") : t("welcome.localMissing")) : undefined}
          found={phaseIndex > 3 && localFound}
        />
      </div>

      {/* Summary */}
      {phase === "complete" && (
        <div className="mt-8 w-full max-w-md animate-in fade-in slide-in-from-bottom-2 duration-300">
          <div className="rounded-xl border border-border bg-secondary/20 px-5 py-4">
            <p className="text-sm text-foreground leading-relaxed">
              {localFound ? t("welcome.localFound") : t("welcome.noLocal")}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function DetectionRow({
  icon,
  label,
  status,
  detail,
  found,
  warn,
  action,
}: {
  icon: React.ReactNode;
  label: string;
  status: "pending" | "detecting" | "done";
  detail?: string;
  found?: boolean;
  /** Something to fix (no microphone): the detail is a warning. */
  warn?: boolean;
  action?: React.ReactNode;
}) {
  return (
    <div
      className={`flex items-center gap-4 rounded-xl border px-5 py-4 transition-all duration-300 ${
        status === "detecting"
          ? "border-primary/40 bg-primary/5"
          : status === "done"
            ? "border-border bg-secondary/20"
            : "border-border bg-secondary/5 opacity-60"
      }`}
    >
      <div className="flex h-10 w-10 shrink-0 items-center justify-center text-muted-foreground">
        {icon}
      </div>
      <div className="min-w-0 flex-1 text-left">
        <p className="text-sm font-semibold text-foreground">{label}</p>
        {detail && (
          <p className={`text-sm ${warn ? "text-warning" : "text-muted-foreground"}`}>{detail}</p>
        )}
        {action && <div className="mt-2">{action}</div>}
      </div>
      <div className="shrink-0">
        {status === "pending" && (
          <div className="h-4 w-4 rounded-full border-2 border-border" />
        )}
        {status === "detecting" && (
          <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
        )}
        {status === "done" &&
          (found ? (
            <CheckCircle className="h-5 w-5 text-success" aria-hidden="true" />
          ) : warn ? (
            <AlertCircle className="h-5 w-5 text-warning" aria-hidden="true" />
          ) : (
            <MinusCircle className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
          ))}
      </div>
    </div>
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
