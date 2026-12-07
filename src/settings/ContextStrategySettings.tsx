import { useState, useEffect, useCallback } from "react";
import { RangeInput } from "../ui/RangeInput";
import { useConfigStore } from "../stores/configStore";
import { useRagStore } from "../stores/ragStore";
import { useRagEvents } from "../hooks/useRagEvents";
import type { ContextStrategy, RagConfig } from "../lib/types";
import {
  createGeminiContextCache,
  deleteGeminiContextCache,
  getGeminiCacheStatus,
  type GeminiCacheInfo,
} from "../lib/ipc";
import { showToast } from "../stores/toastStore";
import { formatDateTime, formatNumber, formatTime, useT } from "../i18n";
import { Button, SettingRow, Select, Tooltip } from "../ui";
import { SettingsSection } from "./SettingsSection";
import { ChoiceCards } from "./ChoiceCards";
import {
  Database,
  Cloud,
  Wifi,
  WifiOff,
  Download,
  RefreshCw,
  Trash2,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  FlameKindling,
} from "lucide-react";
import { TruncatedText } from "../ui/TruncatedText";

// ─── Preset Definitions ───────────────────────────────────────────────────────
// Names and descriptions are in the catalog under presets.<id>.
const PRESETS = [
  {
    id: "fastest",
    ms: "~10ms",
    config: {
      search_mode: "keyword",
      top_k: 3,
      chunk_size: 256,
      chunk_overlap: 16,
      embedding_model: "all-minilm",
      semantic_weight: 0.3,
      batch_size: 32,
      similarity_threshold: 0.1,
    },
  },
  {
    id: "faster",
    ms: "~80ms",
    config: {
      search_mode: "hybrid",
      top_k: 3,
      chunk_size: 512,
      chunk_overlap: 64,
      embedding_model: "all-minilm",
      semantic_weight: 0.7,
      batch_size: 32,
      similarity_threshold: 0.2,
    },
  },
  {
    id: "default",
    ms: "~200ms",
    config: {
      search_mode: "hybrid",
      top_k: 5,
      chunk_size: 512,
      chunk_overlap: 64,
      embedding_model: "nomic-embed-text",
      semantic_weight: 0.7,
      batch_size: 32,
      similarity_threshold: 0.3,
    },
  },
  {
    id: "accurate",
    ms: "~350ms",
    config: {
      search_mode: "hybrid",
      top_k: 10,
      chunk_size: 256,
      chunk_overlap: 64,
      embedding_model: "nomic-embed-text",
      semantic_weight: 0.7,
      batch_size: 32,
      similarity_threshold: 0.2,
    },
  },
  {
    id: "most_accurate",
    ms: "~600ms",
    config: {
      search_mode: "hybrid",
      top_k: 15,
      chunk_size: 256,
      chunk_overlap: 128,
      embedding_model: "mxbai-embed-large",
      semantic_weight: 0.7,
      batch_size: 32,
      similarity_threshold: 0.2,
    },
  },
] as const;

const PRESET_KEYS: (keyof RagConfig)[] = [
  "search_mode", "top_k", "chunk_size", "chunk_overlap",
  "embedding_model", "semantic_weight", "batch_size", "similarity_threshold",
];

function getActivePresetId(config: RagConfig): string | null {
  for (const p of PRESETS) {
    const match = PRESET_KEYS.every(
      (k) => (config as any)[k] === (p.config as any)[k]
    );
    if (match) return p.id;
  }
  return null;
}

// ─── Default Config ───────────────────────────────────────────────────────────
const DEFAULT_RAG_CONFIG: RagConfig = {
  enabled: true,
  embedding_model: "nomic-embed-text",
  ollama_url: "http://localhost:11434",
  batch_size: 32,
  chunk_size: 512,
  chunk_overlap: 64,
  splitting_strategy: "recursive",
  top_k: 5,
  search_mode: "hybrid",
  similarity_threshold: 0.3,
  semantic_weight: 0.7,
  include_transcript: false, // Transcript is sent as context window, not indexed
  embedding_dimensions: 768,
};

const MODEL_DIMS: Record<string, number> = {
  "nomic-embed-text": 768,
  "mxbai-embed-large": 1024,
  "all-minilm": 384,
};

const EMBEDDING_MODELS = [
  { value: "nomic-embed-text", label: "nomic-embed-text (768d)" },
  { value: "mxbai-embed-large", label: "mxbai-embed-large (1024d)" },
  { value: "all-minilm", label: "all-minilm (384d)" },
];

const TOP_K_VALUES = [3, 5, 7, 10, 15, 20];
const BATCH_SIZES = [8, 16, 32, 64];
const GEMINI_MODELS = ["gemini-2.0-flash-001", "gemini-1.5-flash-001", "gemini-1.5-pro-001"];
const GEMINI_TTLS: Array<{ value: number; key: string }> = [
  { value: 1800, key: "gemini.ttl.min30" },
  { value: 3600, key: "gemini.ttl.hour1" },
  { value: 7200, key: "gemini.ttl.hour2" },
  { value: 86400, key: "gemini.ttl.hour24" },
];

// ─── Sub-components ───────────────────────────────────────────────────────────

function RebuildBadge({ show }: { show: boolean }) {
  const t = useT("settings-context");
  if (!show) return null;
  return (
    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
      {t("badge.rebuild")}
    </span>
  );
}

function OnlyBadge({ children }: { children: string }) {
  return <span className="rounded-full bg-muted/60 px-2 py-0.5 text-xs text-muted-foreground">{children}</span>;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** A slider with its current value above and its two ends below. */
function RangeField({
  id,
  value,
  min,
  max,
  step,
  readout,
  low,
  high,
  onChange,
  onCommit,
}: {
  id: string;
  value: number;
  min: number;
  max: number;
  step: number;
  readout: string;
  low: string;
  high: string;
  onChange: (v: number) => void;
  onCommit: () => void;
}) {
  return (
    <div>
      <div className="ui-body mb-1 text-right tabular-nums text-muted-foreground">{readout}</div>
      <RangeInput
        id={id}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onMouseUp={onCommit}
        onTouchEnd={onCommit}
        onKeyUp={onCommit}
        className="w-full accent-primary"
      />
      <div className="ui-body flex justify-between text-muted-foreground">
        <span>{low}</span>
        <span>{high}</span>
      </div>
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────
export function ContextStrategySettings() {
  const t = useT("settings-context");
  const contextStrategy = useConfigStore((s) => s.contextStrategy);
  const setContextStrategy = useConfigStore((s) => s.setContextStrategy);

  const ragConfig = useRagStore((s) => s.ragConfig);
  const indexStatus = useRagStore((s) => s.indexStatus);
  const ollamaStatus = useRagStore((s) => s.ollamaStatus);
  const isIndexing = useRagStore((s) => s.isIndexing);
  const indexProgress = useRagStore((s) => s.indexProgress);
  const isPullingModel = useRagStore((s) => s.isPullingModel);
  const pullProgress = useRagStore((s) => s.pullProgress);
  const isCheckingConnection = useRagStore((s) => s.isCheckingConnection);
  const indexStale = useRagStore((s) => s.indexStale);

  const loadRagConfig = useRagStore((s) => s.loadRagConfig);
  const saveRagConfig = useRagStore((s) => s.saveRagConfig);
  const saveRagConfigWithStaleCheck = useRagStore((s) => s.saveRagConfigWithStaleCheck);
  const refreshIndexStatus = useRagStore((s) => s.refreshIndexStatus);
  const checkOllamaStatus = useRagStore((s) => s.checkOllamaStatus);
  const rebuildIndex = useRagStore((s) => s.rebuildIndex);
  const clearIndex = useRagStore((s) => s.clearIndex);
  const pullModel = useRagStore((s) => s.pullModel);

  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmRebuild, setConfirmRebuild] = useState(false);
  const [localConfig, setLocalConfig] = useState<RagConfig>(DEFAULT_RAG_CONFIG);

  useRagEvents();

  useEffect(() => {
    loadRagConfig();
    refreshIndexStatus();
    checkOllamaStatus();
  }, [loadRagConfig, refreshIndexStatus, checkOllamaStatus]);

  useEffect(() => {
    if (ragConfig) {
      setLocalConfig({ ...ragConfig, include_transcript: false });
    }
  }, [ragConfig]);

  const handleStrategyChange = (strategy: ContextStrategy) => {
    setContextStrategy(strategy);
    const enabled = strategy === "local_rag";
    const updated = { ...localConfig, enabled, include_transcript: false };
    setLocalConfig(updated);
    saveRagConfig(updated);
  };

  const updateField = useCallback(
    <K extends keyof RagConfig>(key: K, value: RagConfig[K]) => {
      setLocalConfig((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const saveWithStaleCheck = useCallback(() => {
    if (ragConfig) {
      saveRagConfigWithStaleCheck({ ...localConfig, include_transcript: false }, ragConfig);
    } else {
      saveRagConfig({ ...localConfig, include_transcript: false });
    }
  }, [saveRagConfig, saveRagConfigWithStaleCheck, localConfig, ragConfig]);

  const handleFieldBlur = useCallback(() => {
    saveWithStaleCheck();
  }, [saveWithStaleCheck]);

  const handleSelectChange = useCallback(
    <K extends keyof RagConfig>(key: K, value: RagConfig[K]) => {
      const extraFields: Partial<RagConfig> = {};
      if (key === "embedding_model") {
        const dims = MODEL_DIMS[value as string] ?? 768;
        extraFields.embedding_dimensions = dims;
      }
      const updated = { ...localConfig, [key]: value, ...extraFields, include_transcript: false };
      setLocalConfig(updated);
      if (ragConfig) {
        saveRagConfigWithStaleCheck(updated, ragConfig);
      } else {
        saveRagConfig(updated);
      }
    },
    [localConfig, ragConfig, saveRagConfig, saveRagConfigWithStaleCheck]
  );

  const applyPreset = useCallback(
    (preset: (typeof PRESETS)[number]) => {
      const updated: RagConfig = {
        ...localConfig,
        ...preset.config,
        include_transcript: false,
        embedding_dimensions: MODEL_DIMS[preset.config.embedding_model] ?? 768,
      };
      setLocalConfig(updated);
      if (ragConfig) {
        saveRagConfigWithStaleCheck(updated, ragConfig);
      } else {
        saveRagConfig(updated);
      }
    },
    [localConfig, ragConfig, saveRagConfig, saveRagConfigWithStaleCheck]
  );

  const handleClearIndex = () => {
    if (confirmClear) {
      clearIndex();
      setConfirmClear(false);
    } else {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 3000);
    }
  };

  const handleRebuild = () => {
    if (indexStale && !confirmRebuild) {
      setConfirmRebuild(true);
      setTimeout(() => setConfirmRebuild(false), 4000);
      return;
    }
    setConfirmRebuild(false);
    rebuildIndex();
  };

  const handleResetDefaults = () => {
    const config = { ...DEFAULT_RAG_CONFIG, enabled: localConfig.enabled };
    setLocalConfig(config);
    saveRagConfig(config);
  };

  const selectedModelAvailable = ollamaStatus?.connected
    ? ollamaStatus.models.some(
        (m) =>
          m === localConfig.embedding_model ||
          m.startsWith(`${localConfig.embedding_model}:`)
      )
    : false;

  const totalChunks = indexStatus?.total_chunks ?? 0;
  const hasIndex = totalChunks > 0;
  const activePresetId = getActivePresetId(localConfig);
  const pullPercent =
    pullProgress && pullProgress.total > 0 ? Math.round((pullProgress.completed / pullProgress.total) * 100) : null;

  return (
    <div className="space-y-6">
      {/* ── Strategy Selector ── */}
      <SettingsSection>
        <SettingRow
          label={t("strategy.label")}
          description={t("strategy.description")}
          help={{ body: t("strategy.help") }}
          layout="stacked"
        >
          <ChoiceCards<ContextStrategy>
            label={t("strategy.label")}
            columns={2}
            value={contextStrategy}
            onChange={handleStrategyChange}
            options={[
              {
                value: "local_rag",
                icon: <Database className="h-4 w-4" />,
                label: t("strategy.localRag.title"),
                description: t("strategy.localRag.description"),
              },
              {
                value: "gemini_cache",
                icon: <Cloud className="h-4 w-4" />,
                label: t("strategy.geminiCache.title"),
                description: t("strategy.geminiCache.description"),
              },
            ]}
          />
        </SettingRow>
      </SettingsSection>

      {contextStrategy === "local_rag" && (
        <>
          {/* ── Quick Presets ── */}
          <SettingsSection title={t("presets.title")} description={t("presets.subtitle")}>
            <SettingRow
              label={t("presets.label")}
              help={{ body: t("presets.help"), defaultValue: t("presets.default.label") }}
              layout="stacked"
            >
              <div>
                <div role="group" aria-label={t("presets.label")} className="grid grid-cols-5 gap-2">
                  {PRESETS.map((preset) => {
                    const isActive = activePresetId === preset.id;
                    return (
                      <Tooltip key={preset.id} content={t(`presets.${preset.id}.description`)}>
                        <button
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => applyPreset(preset)}
                          className={`ui-focus flex flex-col items-center gap-1 rounded-lg border px-2 py-2.5 text-center outline-none transition-all ${
                            isActive
                              ? "border-primary bg-foreground/[0.08]"
                              : "border-border/30 bg-background hover:border-border/60 hover:bg-accent/40"
                          }`}
                        >
                          <span className="ui-body font-semibold text-foreground">
                            {t(`presets.${preset.id}.label`)}
                          </span>
                          <span
                            className={`rounded-full px-1.5 py-0.5 font-mono text-meta font-medium ${
                              isActive ? "bg-primary/20 text-foreground" : "bg-muted/50 text-muted-foreground"
                            }`}
                          >
                            {preset.ms}
                          </span>
                        </button>
                      </Tooltip>
                    );
                  })}
                </div>
                <p className="ui-body mt-2.5 text-muted-foreground">{t("presets.note")}</p>
              </div>
            </SettingRow>
          </SettingsSection>

          {/* ── Connection ── */}
          <SettingsSection title={t("connection.title")}>
            {/* Ollama status */}
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                {ollamaStatus?.connected ? (
                  <>
                    <div className="h-2.5 w-2.5 rounded-full bg-success" />
                    <Wifi className="h-3.5 w-3.5 text-success" />
                    <span className="ui-body text-success">{t("connection.connected")}</span>
                    <span className="ui-body text-muted-foreground">
                      {t("connection.models", { count: ollamaStatus.models.length })}
                    </span>
                  </>
                ) : (
                  <>
                    <div className="h-2.5 w-2.5 rounded-full bg-primary" />
                    <WifiOff className="h-3.5 w-3.5 text-primary" />
                    <span className="ui-body text-primary">{t("connection.disconnected")}</span>
                    <span className="ui-body text-muted-foreground">{t("connection.startOllama")}</span>
                  </>
                )}
              </div>

              {ollamaStatus?.connected && (
                <div className="ui-body flex items-center gap-2">
                  {selectedModelAvailable ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                      <span className="text-success">{t("connection.modelAvailable", { model: localConfig.embedding_model })}</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5 text-primary" />
                      <span className="text-primary">{t("connection.modelMissing", { model: localConfig.embedding_model })}</span>
                    </>
                  )}
                </div>
              )}
            </div>

            <SettingRow
              label={t("connection.embeddingModel.label")}
              description={
                hasIndex && localConfig.embedding_model !== (ragConfig?.embedding_model ?? "nomic-embed-text") ? (
                  <RebuildBadge show />
                ) : undefined
              }
              help={{ term: "embeddings", body: t("connection.embeddingModel.help"), defaultValue: "nomic-embed-text (768d)" }}
            >
              <Select
                value={localConfig.embedding_model}
                onChange={(v) => handleSelectChange("embedding_model", v)}
                options={EMBEDDING_MODELS}
                label={t("connection.embeddingModel.label")}
                className="w-56"
              />
            </SettingRow>

            <SettingRow
              label={t("connection.test.label")}
              description={t("connection.test.description")}
              help={{ body: t("connection.test.help") }}
            >
              <Button onClick={checkOllamaStatus} disabled={isCheckingConnection}>
                {isCheckingConnection ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wifi className="h-3.5 w-3.5" />}
                {t("connection.test.button")}
              </Button>
            </SettingRow>

            <SettingRow
              label={t("connection.pull.label")}
              description={t("connection.pull.description")}
              help={{ body: t("connection.pull.help") }}
            >
              <Button onClick={() => pullModel(localConfig.embedding_model)} disabled={isPullingModel}>
                {isPullingModel ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                {isPullingModel ? t("connection.pull.pulling") : t("connection.pull.button")}
              </Button>
            </SettingRow>

            {isPullingModel && (
              <div className="space-y-1.5 rounded-lg border border-border/20 bg-background/50 p-3">
                <div className="ui-body flex items-center justify-between text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="h-3 w-3 animate-spin text-primary" />
                    {pullProgress?.status || t("connection.pull.connecting")}
                  </span>
                  {pullProgress && pullProgress.total > 0 && (
                    <span className="font-mono">
                      {pullPercent}%
                      <span className="ml-1 text-muted-foreground/70">
                        ({formatBytes(pullProgress.completed)} / {formatBytes(pullProgress.total)})
                      </span>
                    </span>
                  )}
                </div>
                {pullProgress && pullProgress.total > 0 && (
                  <div className="h-1.5 rounded-full bg-muted/40">
                    <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pullPercent}%` }} />
                  </div>
                )}
              </div>
            )}
          </SettingsSection>

          {/* ── Search Settings ── */}
          <SettingsSection title={t("search.title")}>
            <SettingRow
              label={t("search.topK.label")}
              help={{ term: "tokens", body: t("search.topK.help"), defaultValue: t("search.topK.option", { count: 5 }) }}
            >
              <Select
                value={String(localConfig.top_k)}
                onChange={(v) => handleSelectChange("top_k", Number(v))}
                options={TOP_K_VALUES.map((v) => ({ value: String(v), label: t("search.topK.option", { count: v }) }))}
                label={t("search.topK.label")}
                className="w-40"
              />
            </SettingRow>

            <SettingRow
              label={t("search.mode.label")}
              help={{ body: t("search.mode.help"), defaultValue: t("search.mode.hybrid") }}
            >
              <Select
                value={localConfig.search_mode}
                onChange={(v) => handleSelectChange("search_mode", v)}
                options={[
                  { value: "hybrid", label: t("search.mode.hybrid") },
                  { value: "semantic", label: t("search.mode.semantic") },
                  { value: "keyword", label: t("search.mode.keyword") },
                ]}
                label={t("search.mode.label")}
                className="w-56"
              />
            </SettingRow>
          </SettingsSection>

          {/* ── Index Status ── */}
          <SettingsSection
            title={t("index.title")}
            className={indexStale ? "border-primary/40" : undefined}
            action={
              indexStale ? (
                <div className="flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                  <AlertTriangle className="h-3 w-3" />
                  {t("index.stale")}
                </div>
              ) : undefined
            }
          >
            <div className="ui-body grid grid-cols-2 gap-3">
              <div className="rounded-lg bg-accent/20 px-3 py-2.5">
                <span className="text-muted-foreground">{t("index.files")}</span>
                <p className="mt-0.5 text-sm font-medium text-foreground">
                  {indexStatus?.indexed_files ?? 0} / {indexStatus?.total_files ?? 0}
                </p>
              </div>
              <div className="rounded-lg bg-accent/20 px-3 py-2.5">
                <span className="text-muted-foreground">{t("index.chunks")}</span>
                <p className="mt-0.5 text-sm font-medium text-foreground">{indexStatus?.total_chunks ?? 0}</p>
              </div>
              <div className="rounded-lg bg-accent/20 px-3 py-2.5">
                <span className="text-muted-foreground">{t("index.tokens")}</span>
                <p className="mt-0.5 text-sm font-medium text-foreground">
                  {indexStatus?.total_tokens ? t("index.tokensValue", { k: formatNumber(Math.round(indexStatus.total_tokens / 1000)) }) : "0"}
                </p>
              </div>
              <div className="rounded-lg bg-accent/20 px-3 py-2.5">
                <span className="text-muted-foreground">{t("index.lastIndexed")}</span>
                <TruncatedText as="p" text={indexStatus?.last_indexed_at ? formatDateTime(indexStatus.last_indexed_at) : t("index.never")} className="mt-0.5 text-sm font-medium text-foreground" />
              </div>
            </div>

            {isIndexing && indexProgress && (
              <div className="space-y-1.5">
                <div className="ui-body flex items-center justify-between text-muted-foreground">
                  <span>{indexProgress.status}</span>
                  <span>{t("index.progress", { done: indexProgress.filesDone, total: indexProgress.filesTotal })}</span>
                </div>
                <div className="h-1.5 rounded-full bg-muted/40">
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{
                      width: indexProgress.filesTotal > 0
                        ? `${Math.round((indexProgress.filesDone / indexProgress.filesTotal) * 100)}%`
                        : "0%",
                    }}
                  />
                </div>
              </div>
            )}

            <SettingRow
              label={t("index.build.label")}
              description={t("index.build.description")}
              help={{ body: t("index.build.help") }}
            >
              <Button
                onClick={handleRebuild}
                disabled={isIndexing}
                variant={indexStale ? "primary" : "quiet"}
              >
                {isIndexing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                {confirmRebuild
                  ? t("index.build.confirm")
                  : indexStale
                    ? t("index.build.required")
                    : hasIndex
                      ? t("index.build.rebuild")
                      : t("index.build.build")}
              </Button>
            </SettingRow>

            <SettingRow
              label={t("index.clear.label")}
              description={t("index.clear.description")}
              help={{ body: t("index.clear.help") }}
            >
              <Button
                onClick={handleClearIndex}
                variant={confirmClear ? "danger" : "quiet"}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {confirmClear ? t("index.clear.confirm") : t("index.clear.button")}
              </Button>
            </SettingRow>
          </SettingsSection>

          {/* ── Advanced Settings ── */}
          <section className="rounded-xl border border-border/30 bg-card/50">
            <Tooltip content={t("advanced.help")}>
              <button
                type="button"
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen(!advancedOpen)}
                className="ui-focus flex w-full items-center justify-between rounded-xl px-5 py-3.5 text-sm font-semibold text-foreground outline-none transition-colors hover:bg-accent/20"
              >
                <span>{t("advanced.title")}</span>
                {advancedOpen
                  ? <ChevronDown className="h-4 w-4 text-muted-foreground" />
                  : <ChevronRight className="h-4 w-4 text-muted-foreground" />
                }
              </button>
            </Tooltip>

            {advancedOpen && (
              <div className="divide-y divide-border/20 border-t border-border/20 px-5 [&>*]:py-3">
                <SettingRow
                  label={t("advanced.chunkSize.label")}
                  description={
                    hasIndex && localConfig.chunk_size !== (ragConfig?.chunk_size ?? 512) ? <RebuildBadge show /> : undefined
                  }
                  help={{ term: "tokens", body: t("advanced.chunkSize.help"), defaultValue: t("advanced.tokens", { count: 512 }) }}
                  layout="stacked"
                >
                  {({ controlId }) => (
                    <RangeField
                      id={controlId}
                      value={localConfig.chunk_size}
                      min={128}
                      max={2048}
                      step={64}
                      readout={t("advanced.tokens", { count: localConfig.chunk_size })}
                      low={t("advanced.chunkSize.low")}
                      high={t("advanced.chunkSize.high")}
                      onChange={(v) => updateField("chunk_size", v)}
                      onCommit={handleFieldBlur}
                    />
                  )}
                </SettingRow>

                <SettingRow
                  label={t("advanced.overlap.label")}
                  description={
                    hasIndex && localConfig.chunk_overlap !== (ragConfig?.chunk_overlap ?? 64) ? <RebuildBadge show /> : undefined
                  }
                  help={{ body: t("advanced.overlap.help"), defaultValue: t("advanced.tokens", { count: 64 }) }}
                  layout="stacked"
                >
                  {({ controlId }) => (
                    <RangeField
                      id={controlId}
                      value={localConfig.chunk_overlap}
                      min={0}
                      max={512}
                      step={16}
                      readout={t("advanced.tokens", { count: localConfig.chunk_overlap })}
                      low={t("advanced.overlap.low")}
                      high={t("advanced.overlap.high")}
                      onChange={(v) => updateField("chunk_overlap", v)}
                      onCommit={handleFieldBlur}
                    />
                  )}
                </SettingRow>

                <SettingRow
                  label={t("advanced.threshold.label")}
                  description={localConfig.search_mode !== "semantic" ? <OnlyBadge>{t("advanced.threshold.only")}</OnlyBadge> : undefined}
                  help={{ body: t("advanced.threshold.help"), defaultValue: "0.30" }}
                  layout="stacked"
                >
                  {({ controlId }) => (
                    <RangeField
                      id={controlId}
                      value={localConfig.similarity_threshold}
                      min={0}
                      max={0.9}
                      step={0.05}
                      readout={formatNumber(localConfig.similarity_threshold, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      low={t("advanced.threshold.low")}
                      high={t("advanced.threshold.high")}
                      onChange={(v) => updateField("similarity_threshold", v)}
                      onCommit={handleFieldBlur}
                    />
                  )}
                </SettingRow>

                <SettingRow
                  label={t("advanced.weight.label")}
                  description={localConfig.search_mode !== "hybrid" ? <OnlyBadge>{t("advanced.weight.only")}</OnlyBadge> : undefined}
                  help={{ body: t("advanced.weight.help"), defaultValue: t("advanced.weight.readout", { semantic: 70, keyword: 30 }) }}
                  layout="stacked"
                >
                  {({ controlId }) => (
                    <RangeField
                      id={controlId}
                      value={localConfig.semantic_weight}
                      min={0}
                      max={1}
                      step={0.05}
                      readout={t("advanced.weight.readout", {
                        semantic: Math.round(localConfig.semantic_weight * 100),
                        keyword: Math.round((1 - localConfig.semantic_weight) * 100),
                      })}
                      low={t("advanced.weight.low")}
                      high={t("advanced.weight.high")}
                      onChange={(v) => updateField("semantic_weight", v)}
                      onCommit={handleFieldBlur}
                    />
                  )}
                </SettingRow>

                <SettingRow
                  label={t("advanced.url.label")}
                  help={{ body: t("advanced.url.help"), defaultValue: "http://localhost:11434" }}
                  layout="stacked"
                >
                  {({ controlId }) => (
                    <input
                      id={controlId}
                      type="text"
                      value={localConfig.ollama_url}
                      onChange={(e) => updateField("ollama_url", e.target.value)}
                      onBlur={handleFieldBlur}
                      placeholder="http://localhost:11434"
                      className="ui-field ui-focus w-full rounded-lg px-3.5 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground"
                    />
                  )}
                </SettingRow>

                <SettingRow
                  label={t("advanced.batch.label")}
                  help={{ body: t("advanced.batch.help"), defaultValue: t("advanced.batch.option", { count: 32 }) }}
                >
                  <Select
                    value={String(localConfig.batch_size)}
                    onChange={(v) => handleSelectChange("batch_size", Number(v))}
                    options={BATCH_SIZES.map((v) => ({ value: String(v), label: t("advanced.batch.option", { count: v }) }))}
                    label={t("advanced.batch.label")}
                    className="w-48"
                  />
                </SettingRow>

                <SettingRow
                  label={t("advanced.reset.label")}
                  description={t("advanced.reset.description")}
                  help={{ body: t("advanced.reset.help") }}
                >
                  <Button onClick={handleResetDefaults}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    {t("advanced.reset.button")}
                  </Button>
                </SettingRow>
              </div>
            )}
          </section>

          {/* ── How it works during meetings ── */}
          <div className="rounded-xl border border-border/20 bg-accent/10 px-4 py-3">
            <p className="ui-body text-muted-foreground">
              <span className="font-semibold text-foreground">{t("meetingNote.lead")} </span>
              {t("meetingNote.body", { count: localConfig.top_k })}
            </p>
          </div>
        </>
      )}

      <GeminiCachePanel />
    </div>
  );
}

// ─── Gemini Context Cache Panel ───────────────────────────────────────────────
function GeminiCachePanel() {
  const t = useT("settings-context");
  const contextStrategy = useConfigStore((s) => s.contextStrategy);
  const [cache, setCache] = useState<GeminiCacheInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [model, setModel] = useState("gemini-2.0-flash-001");
  const [ttl, setTtl] = useState(3600);

  useEffect(() => {
    if (contextStrategy !== "gemini_cache") return;
    getGeminiCacheStatus().then(setCache).catch(() => {});
  }, [contextStrategy]);

  if (contextStrategy !== "gemini_cache") return null;

  async function handleCreate() {
    setLoading(true);
    try {
      const info = await createGeminiContextCache(model, ttl);
      setCache(info);
      showToast(t("gemini.created", { tokens: formatNumber(info.total_token_count) }), "success");
    } catch (e: any) {
      showToast(String(e), "error");
    } finally {
      setLoading(false);
    }
  }

  async function handleDelete() {
    setLoading(true);
    try {
      await deleteGeminiContextCache();
      setCache(null);
      showToast(t("gemini.cleared"), "success");
    } catch (e: any) {
      showToast(String(e), "error");
    } finally {
      setLoading(false);
    }
  }

  const expireLabel = cache ? formatTime(cache.expire_time) : null;

  return (
    <SettingsSection
      title={t("gemini.title")}
      description={t("gemini.description")}
      action={
        cache ? (
          <span className="flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
            <CheckCircle2 className="h-3 w-3" /> {t("gemini.active", { time: expireLabel })}
          </span>
        ) : (
          <FlameKindling className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        )
      }
    >
      {!cache ? (
        <>
          <SettingRow
            label={t("gemini.model.label")}
            help={{ body: t("gemini.model.help"), defaultValue: "gemini-2.0-flash-001" }}
          >
            <Select
              value={model}
              onChange={setModel}
              options={GEMINI_MODELS.map((m) => ({ value: m, label: m }))}
              label={t("gemini.model.label")}
              className="w-56"
            />
          </SettingRow>
          <SettingRow
            label={t("gemini.ttl.label")}
            help={{ body: t("gemini.ttl.help"), defaultValue: t("gemini.ttl.hour1") }}
          >
            <Select
              value={String(ttl)}
              onChange={(v) => setTtl(Number(v))}
              options={GEMINI_TTLS.map((o) => ({ value: String(o.value), label: t(o.key) }))}
              label={t("gemini.ttl.label")}
              className="w-40"
            />
          </SettingRow>
          <SettingRow
            label={t("gemini.create.label")}
            description={t("gemini.create.description")}
            help={{ body: t("gemini.create.help") }}
          >
            <Button variant="primary" onClick={handleCreate} disabled={loading}>
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Cloud className="h-3.5 w-3.5" />}
              {t("gemini.create.button")}
            </Button>
          </SettingRow>
        </>
      ) : (
        <SettingRow
          label={t("gemini.cached.label")}
          description={
            <span className="block space-y-0.5">
              <span className="block">
                <span className="font-medium text-foreground">{t("gemini.cached.model")}</span> {cache.model.replace("models/", "")}
              </span>
              <span className="block">
                <span className="font-medium text-foreground">{t("gemini.cached.tokens")}</span> {formatNumber(cache.total_token_count)}
              </span>
            </span>
          }
          help={{ term: "tokens", body: t("gemini.cached.help") }}
        >
          <Button onClick={handleDelete} disabled={loading}>
            {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
            {t("gemini.cached.clear")}
          </Button>
        </SettingRow>
      )}
    </SettingsSection>
  );
}
