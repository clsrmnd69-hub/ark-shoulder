// The first choice on the speech step: turn speech into text on this PC (Parakeet), with the download
// right here (progress, cancel, try again). Choosing a model puts both sides on it.
import { useEffect, useMemo, useState } from "react";
import { CheckCircle, ChevronDown, Cpu, Download, RotateCcw, X } from "lucide-react";
import { useConfigStore } from "../../stores/configStore";
import { useSttSetupStore } from "../../stores/sttSetupStore";
import { ensureListening, useLocalDownloadStore } from "../../stores/localDownloadStore";
import { FRESH_INSTALL_ENGINE } from "../../lib/freshInstall";
import { useT } from "../../i18n";
import { Button, HelpTip, Tooltip } from "../../ui";
import { cn } from "../../lib/utils";
import { radioArrowKeys } from "./radioKeys";
import { LARGE_MODEL, MODELS, SMALL_MODEL, useLocalModel } from "../../lib/localSpeechModel";

export { SMALL_MODEL, LARGE_MODEL, useLocalModel };

const mb = (bytes: number) => Math.max(1, Math.round(bytes / (1024 * 1024)));

/** Which side(s) run on Parakeet right now. */
export function localSides(you: string | undefined, them: string | undefined): "both" | "you" | "them" | "none" {
  const y = you === FRESH_INSTALL_ENGINE;
  const t = them === FRESH_INSTALL_ENGINE;
  return y && t ? "both" : y ? "you" : t ? "them" : "none";
}

export function LocalSpeechCard() {
  const t = useT("wizard");
  const config = useConfigStore((s) => s.meetingAudioConfig);
  const setMeetingAudioConfig = useConfigStore((s) => s.setMeetingAudioConfig);
  const setActiveModelForEngine = useConfigStore((s) => s.setActiveModelForEngine);

  useEffect(() => {
    void ensureListening();
    void useSttSetupStore.getState().refresh();
  }, []);

  const used = localSides(config?.you.stt_provider, config?.them.stt_provider);
  const { modelId, info, downloaded, download, busy, ready, start } = useLocalModel();
  // "Other options" holds the choice of version: closed at first (the full one is right for Italian),
  // open when the lighter one is already in use.
  const [moreOpen, setMoreOpen] = useState(modelId !== LARGE_MODEL);
  const size = mb(info?.size_bytes ?? (MODELS.find((m) => m.id === modelId)?.fallbackMb ?? 465) * 1024 * 1024);

  // A finished download: read the models again, so "needs setup" goes away everywhere.
  useEffect(() => {
    if (download.phase === "complete") void useSttSetupStore.getState().refresh();
  }, [download.phase]);

  const choose = useMemo(
    () => (id: string) => {
      const current = useConfigStore.getState().meetingAudioConfig;
      if (!current) return;
      setMeetingAudioConfig({
        ...current,
        you: { ...current.you, stt_provider: FRESH_INSTALL_ENGINE, local_model_id: id },
        them: { ...current.them, stt_provider: FRESH_INSTALL_ENGINE, local_model_id: id },
        preset_name: null,
      });
      setActiveModelForEngine(FRESH_INSTALL_ENGINE, id);
    },
    [setMeetingAudioConfig, setActiveModelForEngine],
  );

  const cancel = () => void useLocalDownloadStore.getState().cancel(FRESH_INSTALL_ENGINE, modelId);
  const sizeLabel = `${size} MB`;

  let status: string | null = null;
  let tone: "ok" | "warn" | "plain" = "plain";
  if (ready) {
    status = t("stt.local.status.ready");
    tone = "ok";
  } else if (download.phase === "error") {
    status = download.message ? t("stt.local.status.failedReason", { reason: download.message }) : t("stt.local.status.failed");
    tone = "warn";
  } else if (download.phase === "cancelled") {
    status = t("stt.local.status.cancelled");
  } else if (download.phase === "starting") {
    status = t("stt.local.status.starting");
  } else if (download.phase === "verifying") {
    status = t("stt.local.status.verifying");
  } else if (download.phase === "extracting") {
    status = t("stt.local.status.extracting");
  } else if (downloaded === false && !busy) {
    status = t("stt.local.status.needsDownload");
  }

  return (
    <section
      aria-labelledby="wizard-local-heading"
      className={cn(
        "rounded-2xl border p-5 transition-colors",
        used === "both" ? "border-primary/50 bg-primary/5" : "border-border/40 bg-secondary/10",
      )}
    >
      <div className="flex items-start gap-3">
        <Cpu className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="wizard-local-heading" className="text-base font-semibold text-foreground">
              {t("stt.local.heading")}
            </h3>
            <HelpTip label={t("stt.local.heading")} body={t("stt.local.help")} />
          </div>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t("stt.local.blurb")}</p>
        </div>
      </div>

      <div className="mt-4 space-y-2">
        {download.phase === "downloading" && (
          <div>
            <div
              role="progressbar"
              aria-label={t("stt.local.progressLabel")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(download.percent)}
              className="relative h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div className="absolute inset-y-0 left-0 rounded-full bg-primary transition-all duration-200" style={{ width: `${download.percent}%` }} />
            </div>
            <div className="mt-1 flex items-center justify-between text-meta text-muted-foreground">
              <span>{download.totalBytes > 0 ? t("stt.local.progress", { done: `${mb(download.downloadedBytes)} MB`, total: `${mb(download.totalBytes)} MB` }) : ""}</span>
              <span>{Math.round(download.percent)}%</span>
            </div>
          </div>
        )}
        {busy && download.phase !== "downloading" && (
          <div role="progressbar" aria-label={t("stt.local.progressLabel")} aria-busy="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full w-full rounded-full bg-primary/60" />
          </div>
        )}

        {status && (
          <p role="status" className={cn("flex items-center gap-1.5 text-sm leading-relaxed", tone === "ok" ? "text-success" : tone === "warn" ? "text-amber-700 dark:text-warning" : "text-muted-foreground")}>
            {tone === "ok" && <CheckCircle className="h-4 w-4 shrink-0" aria-hidden="true" />}
            {status}
          </p>
        )}
        {downloaded === false && !busy && !ready && <p className="text-sm text-muted-foreground">{t("stt.local.downloadTime")}</p>}
        {download.cancelling && <p role="status" className="text-sm text-muted-foreground">{t("stt.local.status.cancelling")}</p>}
        {busy && <p className="text-sm text-muted-foreground">{t("stt.local.keepsGoing")}</p>}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {busy ? (
            <HelpedButton help={t("stt.local.cancelHelp")} name={t("stt.local.cancel")}>
              <Button variant="quiet" size="sm" onClick={cancel} disabled={download.cancelling}>
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                {t("stt.local.cancel")}
              </Button>
            </HelpedButton>
          ) : ready ? null : download.phase === "error" || download.phase === "cancelled" ? (
            <HelpedButton help={t("stt.local.retryHelp")} name={t("stt.local.retry")}>
              <Button variant="quiet" size="sm" onClick={start}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                {t("stt.local.retry")}
              </Button>
            </HelpedButton>
          ) : (
            <HelpedButton help={t("stt.local.downloadHelp")} name={t("stt.local.download", { size: sizeLabel })}>
              <Button variant="quiet" size="sm" onClick={start} disabled={downloaded === null}>
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                {t("stt.local.download", { size: sizeLabel })}
              </Button>
            </HelpedButton>
          )}
          {used !== "both" && (
            <HelpedButton help={t("stt.local.useHelp")} name={t("stt.local.use")}>
              <Button variant="quiet" size="sm" onClick={() => choose(modelId)}>
                {t("stt.local.use")}
              </Button>
            </HelpedButton>
          )}
        </div>
        <p className="text-sm text-muted-foreground">{t(`stt.local.usedFor.${used}`)}</p>
      </div>

      {/* Other options: the lighter, English-only version. Nothing to decide for a meeting in Italian. */}
      <div className="mt-5 rounded-xl border border-border">
        <Tooltip content={t("stt.local.moreHelp")}>
          <button
            type="button"
            onClick={() => setMoreOpen((o) => !o)}
            aria-expanded={moreOpen}
            aria-controls="wizard-local-more"
            aria-describedby="wizard-local-more-hint"
            className="ui-focus flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left outline-none hover:bg-accent/40"
          >
            <span>
              <span className="block text-sm font-semibold text-foreground">{t("stt.local.more")}</span>
              <span id="wizard-local-more-hint" aria-hidden="true" className="block text-sm text-muted-foreground">{t("stt.local.moreHint")}</span>
            </span>
            <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", moreOpen && "rotate-180")} aria-hidden="true" />
          </button>
        </Tooltip>
        {moreOpen && (
          <div id="wizard-local-more" className="border-t border-border px-4 pb-4">
      {/* The help next to the label covers both choices (their technical names are in it). */}
      <div data-help-row="" className="mt-4">
        <p id="wizard-local-models" className="mb-2 flex items-center text-sm font-semibold text-foreground">
          {t("stt.local.modelsLabel")}
          <HelpTip label={t("stt.local.modelsLabel")} body={t("stt.local.modelsHelp")} className="ml-0.5" />
        </p>
        {/* One column: the names are sentences ("Full version: understands Italian and 24 more languages"). */}
        <div role="radiogroup" aria-labelledby="wizard-local-models" onKeyDown={radioArrowKeys} className="grid grid-cols-1 gap-2">
          {MODELS.map((m) => {
            const selected = modelId === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={selected ? 0 : -1}
                aria-labelledby={`wizard-model-${m.key}`}
                aria-describedby={`wizard-model-${m.key}-detail`}
                onClick={() => choose(m.id)}
                className={cn(
                  "ui-focus flex min-w-0 items-start gap-3 rounded-xl border px-4 py-3 text-left outline-none transition-colors",
                  selected ? "border-primary bg-primary/10" : "border-border hover:border-[hsl(var(--control-edge))]",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn("mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2", selected ? "border-primary" : "border-[hsl(var(--control-edge))]")}
                >
                  {selected && <span className="h-2 w-2 rounded-full bg-primary" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground">
                    <span id={`wizard-model-${m.key}`}>{t(`stt.local.model.${m.key}.name`)}</span>
                    {m.key === "large" && (
                      <span className="ml-2 rounded-md border border-border px-1.5 py-0.5 align-middle text-xs font-medium text-foreground">{t("stt.local.recommended")}</span>
                    )}
                  </span>
                  <span id={`wizard-model-${m.key}-detail`} className={cn("mt-0.5 block text-sm", m.key === "small" ? "text-destructive" : "text-muted-foreground")}>{t(`stt.local.model.${m.key}.detail`)}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

          </div>
        )}
      </div>
    </section>
  );
}

/** A button with its help right after it (hover help on actions: what it does, in one line). */
function HelpedButton({ help, name, children }: { help: string; name: string; children: React.ReactNode }) {
  return (
    <span data-help-row="" className="inline-flex items-center">
      {children}
      <HelpTip label={name} body={help} className="ml-0.5" />
    </span>
  );
}
