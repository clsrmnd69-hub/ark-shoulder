import { useEffect, useState } from "react";
import { useStreamStore, type StreamPhase } from "../stores/streamStore";
import { useAgentStore } from "../stores/agentStore";
import { useT } from "../i18n";

const PHASE_KEYS: Record<Exclude<StreamPhase, "idle">, string> = {
  sending: "responseProgress.phase.sending",
  waiting: "responseProgress.phase.waiting",
  thinking: "responseProgress.phase.thinking",
  writing: "responseProgress.phase.writing",
};

/** After this long without a word, the line says it is taking longer than usual and what one can do. */
export const SLOW_AFTER_MS = 12_000;

/** Elapsed ms since `start`, ticking every half second while `running`. */
function useElapsed(start: number | null, running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [running, start]);
  return start === null ? 0 : now - start;
}

/**
 * The calm line above an answer in progress: what is happening, in plain words, and the seconds
 * gone by. Which model answers and what was sent to it are in the AI request log, not here.
 */
export function ResponseProgress() {
  const t = useT("overlay");
  const phase = useStreamStore((s) => s.phase);
  const startedAt = useStreamStore((s) => s.requestStartedAt);
  const asked = useStreamStore((s) => s.requestSources);
  // An answer with a pill on waits for the with-sources session while it starts
  // (the Fast one, or the Deep one a Recap uses).
  const sourcesStarting = useAgentStore((s) =>
    Object.values(s.sessions).some((x) => x.with_sources && x.scope === "live" && x.state === "starting"),
  );
  const running = phase !== "idle";
  const elapsed = useElapsed(startedAt, running);

  if (!running) return null;

  const loadingSources =
    !!asked && (asked.library || asked.tools) && sourcesStarting && (phase === "sending" || phase === "waiting");
  const phaseText = loadingSources ? t("responseProgress.loadingSources") : t(PHASE_KEYS[phase]);
  const slow = phase !== "writing" && elapsed >= SLOW_AFTER_MS;
  const seconds = Math.floor(elapsed / 1000);

  return (
    <div className="space-y-1" role="status" aria-live="polite" aria-label={phaseText}>
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className={`h-2 w-2 shrink-0 rounded-full bg-primary ${phase === "writing" ? "opacity-80" : "progress-breathe"}`}
        />
        <span className="progress-phase-enter min-w-0 text-sm font-medium text-foreground/85" key={phaseText}>
          {phaseText}
        </span>
        {seconds >= 3 && (
          <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground" aria-hidden="true">
            {t("responseProgress.elapsed", { seconds })}
          </span>
        )}
      </div>
      {slow && <p className="ui-body text-muted-foreground">{t("responseProgress.slow", { button: t("modeButtons.stop") })}</p>}
    </div>
  );
}
