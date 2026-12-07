// OPUS-MT model download/management UI for the Translation settings panel.
// Shows available language pairs with download, activate, and delete controls.

import { useState, useEffect, useCallback } from "react";
import {
  Download,
  Trash2,
  CheckCircle,
  Loader2,
  X,
  Zap,
  HardDrive,
  Globe,
} from "lucide-react";
import { useModelDownload } from "../hooks/useModelDownload";
import { useT } from "../i18n";
import { Select, Tooltip } from "../ui";
import {
  listOpusMtModels,
  downloadOpusMtModel,
  deleteOpusMtModel,
  activateOpusMtModel,
  cancelOpusMtDownload,
} from "../lib/ipc";
import { useTranslationStore } from "../stores/translationStore";
import type { OpusMtModelStatus } from "../lib/types";
import { showToast } from "../stores/toastStore";
import { TruncatedText } from "../ui/TruncatedText";

/** `title`: the heading the Translation page gives this list (plain words instead of the engine's name). */
export function OpusMtModelManager({ onModelsChanged, title }: { onModelsChanged?: (models?: OpusMtModelStatus[]) => void; title?: string }) {
  const t = useT("models");
  const [models, setModels] = useState<OpusMtModelStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterLang, setFilterLang] = useState("all");
  const { downloads } = useModelDownload();
  const setStoreProvider = useTranslationStore((s) => s.setProvider);
  const setTargetLang = useTranslationStore((s) => s.setTargetLang);
  const setSourceLang = useTranslationStore((s) => s.setSourceLang);

  const loadModels = useCallback(async () => {
    try {
      const data = await listOpusMtModels();
      setModels(data);
      return data;
    } catch (err) {
      console.error("Failed to load OPUS-MT models:", err);
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadModels();
  }, [loadModels]);

  // Reload on download completion, show errors as toasts
  useEffect(() => {
    for (const [key, d] of Object.entries(downloads)) {
      if (!key.startsWith("opus_mt:")) continue;
      if (d.status === "complete") {
        loadModels();
      } else if (d.status === "error") {
        const modelId = key.replace("opus_mt:", "");
        showToast(t("opus.downloadFailedFor", { model: modelId }), "error");
      }
    }
  }, [downloads, loadModels, t]);

  const handleDownload = useCallback(
    async (modelId: string) => {
      try {
        await downloadOpusMtModel(modelId);
      } catch (err: any) {
        const msg = typeof err === "string" ? err : err?.message ?? t("opus.unknownError");
        showToast(t("opus.downloadFailed", { message: msg }), "error");
      }
    },
    [t]
  );

  const handleCancel = useCallback(
    async (modelId: string) => {
      try {
        await cancelOpusMtDownload(modelId);
      } catch (err) {
        console.error("Failed to cancel download:", err);
      }
    },
    []
  );

  const handleDelete = useCallback(
    async (modelId: string) => {
      try {
        await deleteOpusMtModel(modelId);
        showToast(t("opus.deleted"), "success");
        const fresh = await loadModels();
        onModelsChanged?.(fresh);
      } catch (err: any) {
        showToast(t("opus.deleteFailed", { error: String(err) }), "error");
      }
    },
    [loadModels, t]
  );

  const handleActivate = useCallback(
    async (modelId: string) => {
      try {
        // Activate the model and set OPUS-MT as the active provider (backend handles both)
        await activateOpusMtModel(modelId);
        setStoreProvider("opus-mt");

        // Update source/target language to match the activated model
        const model = models.find((m) => m.definition.model_id === modelId);
        if (model) {
          setSourceLang(model.definition.source_lang);
          setTargetLang(model.definition.target_lang);
        }

        showToast(t("opus.activated"), "success");
        const fresh = await loadModels();
        onModelsChanged?.(fresh);
      } catch (err: any) {
        showToast(t("opus.activationFailed", { error: String(err) }), "error");
      }
    },
    [loadModels, setStoreProvider, t]
  );

  // Get unique source languages for filter
  const sourceLanguages = (() => {
    const langs = new Map<string, string>();
    for (const m of models) {
      langs.set(m.definition.source_lang, m.definition.source_name);
    }
    return Array.from(langs.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  })();

  const filteredModels =
    filterLang === "all"
      ? models
      : models.filter((m) => m.definition.source_lang === filterLang);

  const activeModel = models.find((m) => m.is_active);
  const downloadedCount = models.filter((m) => m.is_downloaded).length;

  if (loading) {
    return (
      <div className="ui-body flex items-center gap-2 py-4 text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {t("opus.loading")}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border/30 bg-card/50 px-5 py-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">{title ?? t("opus.title")}</h3>
          <p className="ui-body mt-0.5 text-muted-foreground">
            {t("opus.count", { downloaded: downloadedCount, total: models.length })}
          </p>
        </div>
        <Tooltip content={t("opus.filterHelp")}>
          <span className="inline-flex">
            <Select
              label={t("opus.filter")}
              value={filterLang}
              onChange={setFilterLang}
              options={[
                { value: "all", label: t("opus.allLanguages") },
                ...sourceLanguages.map(([code, name]) => ({ value: code, label: t("opus.fromLanguage", { language: name }) })),
              ]}
              className="w-48"
            />
          </span>
        </Tooltip>
      </div>

      {/* Active model banner */}
      {activeModel && (
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-primary/60 bg-foreground/[0.06] px-3 py-2">
          <CheckCircle className="h-4 w-4 shrink-0 text-primary" aria-hidden />
          <span className="ui-body font-medium text-foreground">
            {t("opus.activeBanner", { name: activeModel.definition.display_name })}
          </span>
        </div>
      )}

      {/* Model list */}
      <div className="space-y-1.5 max-h-[320px] overflow-y-auto pr-1">
        {filteredModels.map((model) => {
          const downloadKey = `opus_mt:${model.definition.model_id}`;
          const downloadProgress = downloads[downloadKey];
          const isDownloading =
            downloadProgress &&
            (downloadProgress.status === "downloading" ||
              downloadProgress.status === "extracting" ||
              downloadProgress.status === "verifying");

          return (
            <ModelRow
              key={model.definition.model_id}
              model={model}
              isDownloading={!!isDownloading}
              progress={downloadProgress}
              onDownload={() => handleDownload(model.definition.model_id)}
              onCancel={() => handleCancel(model.definition.model_id)}
              onDelete={() => handleDelete(model.definition.model_id)}
              onActivate={() => handleActivate(model.definition.model_id)}
            />
          );
        })}
      </div>

      {filteredModels.length === 0 && (
        <p className="ui-body py-4 text-center text-muted-foreground">
          {t("opus.none")}
        </p>
      )}
    </div>
  );
}

function ModelRow({
  model,
  isDownloading,
  progress,
  onDownload,
  onCancel,
  onDelete,
  onActivate,
}: {
  model: OpusMtModelStatus;
  isDownloading: boolean;
  progress?: { percent: number; status: string };
  onDownload: () => void;
  onCancel: () => void;
  onDelete: () => void;
  onActivate: () => void;
}) {
  const t = useT("models");
  const def = model.definition;
  const sizeMB = Math.round(def.size_bytes / 1_000_000);

  return (
    <div
      className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 transition-colors ${
        model.is_active
          ? "border-primary/60 bg-foreground/[0.06]"
          : model.is_downloaded
          ? "border-border/40 bg-card/30"
          : "border-border/20 bg-transparent"
      }`}
    >
      {/* Language pair */}
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <Globe className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <div className="min-w-0">
          <TruncatedText as="p" text={def.display_name} className="ui-body font-medium text-foreground" />
          <p className="ui-body text-muted-foreground">
            {t("opus.size", { size: sizeMB })}
          </p>
        </div>
      </div>

      {/* Progress bar during download */}
      {isDownloading && progress && (
        <div className="flex items-center gap-2 min-w-[120px]">
          <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden">
            <div
              className="h-full rounded-full bg-primary transition-all duration-300"
              style={{ width: `${Math.min(progress.percent, 100)}%` }}
            />
          </div>
          <span className="ui-body w-10 text-right tabular-nums text-muted-foreground">
            {Math.round(progress.percent)}%
          </span>
          <Tooltip content={t("opus.cancelHelp")}>
            <button
              onClick={onCancel}
              aria-label={t("opus.cancel")}
              className="ui-focus cursor-pointer rounded p-0.5 text-muted-foreground transition-colors hover:text-destructive"
            >
              <X className="h-3 w-3" />
            </button>
          </Tooltip>
        </div>
      )}

      {/* Status badge + actions */}
      {!isDownloading && (
        <div className="flex items-center gap-1.5 shrink-0">
          {model.is_active && (
            <span className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-secondary px-2 py-0.5 text-xs font-semibold text-foreground">
              <CheckCircle className="h-3 w-3 text-primary" aria-hidden />
              {t("manager.active")}
            </span>
          )}

          {model.is_downloaded && !model.is_active && (
            <Tooltip content={t("opus.setActiveHelp")}>
              <button
                onClick={onActivate}
                aria-label={t("opus.setActive")}
                className="ui-focus inline-flex cursor-pointer items-center gap-1 rounded-md border border-primary/50 bg-primary/10 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-primary/20"
              >
                <Zap className="h-3 w-3" aria-hidden />
                {t("manager.activate")}
              </button>
            </Tooltip>
          )}

          {!model.is_downloaded && (
            <Tooltip content={t("opus.downloadHelp")}>
              <button
                onClick={onDownload}
                aria-label={t("opus.download")}
                className="ui-focus inline-flex cursor-pointer items-center gap-1 rounded-md border border-border/60 bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent"
              >
                <Download className="h-3 w-3" aria-hidden />
                {t("manager.download")}
              </button>
            </Tooltip>
          )}

          {model.is_downloaded && (
            <Tooltip content={t("opus.deleteHelp")}>
              <button
                onClick={onDelete}
                aria-label={t("opus.delete")}
                className="ui-focus cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:text-destructive"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </Tooltip>
          )}
        </div>
      )}
    </div>
  );
}
