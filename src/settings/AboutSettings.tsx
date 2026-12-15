import { FileText, AlertCircle, HelpCircle, FolderOpen, Copy, Check } from "lucide-react";
import { GithubMark } from "../components/icons/GithubMark";
import { NEXQ_VERSION, NEXQ_BUILD_DATE, NEXQ_BUILD_TIME, NEXQ_DEVELOPER } from "../lib/version";
import { useEffect, useState, type ReactNode } from "react";
import { getLogInfo, getRecentLogs, openLogFolder, setVerboseLogging } from "../lib/ipc";
import type { LogInfo } from "../lib/types";
import { persistValue } from "../stores/configStore";
import { showToast } from "../stores/toastStore";
import { useUpdaterStore } from "../stores/updaterStore";
import {
  checkForUpdates,
  downloadUpdateNow,
  hydrateUpdater,
  openUpdateDialog,
  setAutoUpdate,
  skipVersion,
} from "../hooks/useUpdater";
import { open } from "@tauri-apps/plugin-shell";
import { formatDate, formatRelative, useT } from "../i18n";
import { Button, SettingRow, Switch, Tooltip } from "../ui";
import { SettingsSection } from "./SettingsSection";
import { AdvancedSection } from "./AdvancedSection";
import { TruncatedText } from "../ui/TruncatedText";

import { NEXQ_REPO_URL } from "../lib/links";

// ARK Shoulder: the public repository address (empty until it exists: then no links are shown).
const GITHUB_URL = NEXQ_REPO_URL;
const BASED_ON_NEXQ = "Basato su NexQ (licenza MIT).";

function formatBuildDate(dateStr: string): string {
  try {
    return formatDate(dateStr, { year: "numeric", month: "short", day: "numeric" });
  } catch {
    return dateStr;
  }
}

/** Date and local time of the build when Vite set it; otherwise the release day. */
function formatBuildTime(iso: string, fallbackDay: string): string {
  if (!iso) return formatBuildDate(fallbackDay);
  try {
    return formatDate(iso, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  } catch {
    return formatBuildDate(fallbackDay);
  }
}

/** The app log: where it is, a copy of its end for bug reports, verbose mode. */
/** `help`: the "Need help?" card (report a problem). `log`: the log folder and the verbose log, for Advanced. */
function Diagnostics({ part }: { part: "help" | "log" }) {
  const t = useT("settings");
  const [info, setInfo] = useState<LogInfo | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    getLogInfo().then(setInfo).catch(() => setInfo(null));
  }, []);

  const copyRecent = async () => {
    try {
      await navigator.clipboard.writeText(await getRecentLogs(400));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      showToast(t("about.diagnostics.copyFailed", { error: err instanceof Error ? err.message : String(err) }), "error");
    }
  };

  const toggleVerbose = async () => {
    if (!info) return;
    const verbose = !info.verbose;
    await setVerboseLogging(verbose);
    persistValue("verboseLogging", verbose);
    setInfo({ ...info, verbose });
  };

  const openFolder = () => openLogFolder().catch((err) => showToast(String(err), "error"));

  if (part === "help") {
    return (
      <SettingsSection title={t("about.help.title")} description={t("about.help.description")}>
        <SettingRow label={t("about.help.report.label")} description={t("about.help.report.description")} help={{ body: t("about.diagnostics.copy.help") }}>
          <Button variant="primary" onClick={copyRecent} disabled={!info}>
            {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
            {copied ? t("about.help.report.done") : t("about.help.report.action")}
          </Button>
        </SettingRow>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection title={t("about.diagnostics.title")} description={t("about.diagnostics.description")}>
      <SettingRow
        label={t("about.diagnostics.folder.label")}
        description={info ? <TruncatedText text={info.file} className="block font-mono text-sm text-muted-foreground" /> : undefined}
        help={{ body: t("about.diagnostics.folder.help") }}
      >
        <Button onClick={openFolder} disabled={!info}>
          <FolderOpen className="h-3.5 w-3.5" aria-hidden />
          {t("about.diagnostics.folder.open")}
        </Button>
      </SettingRow>

      <SettingRow
        label={t("about.diagnostics.verbose.label")}
        description={t("about.diagnostics.verbose.description")}
        help={{ body: t("about.diagnostics.verbose.help"), defaultValue: t("common:off") }}
      >
        <Switch checked={!!info?.verbose} onChange={() => void toggleVerbose()} disabled={!info} aria-label={t("about.diagnostics.verbose.label")} />
      </SettingRow>
    </SettingsSection>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-border/30 bg-card/50 p-4">
      <p className="ui-body text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-medium text-foreground">{children}</p>
    </div>
  );
}

export function AboutSettings() {
  const t = useT("settings");
  const phase = useUpdaterStore((s) => s.phase);
  const version = useUpdaterStore((s) => s.version);
  const progress = useUpdaterStore((s) => s.progress);
  const error = useUpdaterStore((s) => s.error);
  const lastChecked = useUpdaterStore((s) => s.lastChecked);
  const autoUpdate = useUpdaterStore((s) => s.autoUpdate);
  const skippedVersion = useUpdaterStore((s) => s.skippedVersion);

  // The update loop lives in the launcher; this page may open in either window.
  useEffect(() => {
    hydrateUpdater();
  }, []);

  const pct = progress.total && progress.total > 0 ? Math.min(100, Math.round((progress.received / progress.total) * 100)) : null;
  const since = (ms: number) => (Date.now() - ms < 60_000 ? t("about.updates.justNow") : formatRelative(ms));

  let dotClass = lastChecked ? "bg-success" : "bg-muted-foreground/50";
  let title = lastChecked ? t("about.updates.upToDate") : t("about.updates.notCheckedTitle");
  let detail = lastChecked ? t("about.updates.lastChecked", { when: since(lastChecked) }) : t("about.updates.notChecked");
  let action: { label: string; help: string; onClick: () => void; primary?: boolean; disabled?: boolean } | null = {
    label: t("about.updates.check"),
    help: t("about.updates.checkHelp"),
    onClick: () => checkForUpdates({ manual: true }),
  };

  if (phase === "checking") {
    dotClass = "animate-pulse bg-warning";
    title = t("about.updates.checking");
    detail = t("about.updates.connecting");
    action = { ...action, disabled: true };
  } else if (phase === "downloading") {
    dotClass = "animate-pulse bg-warning";
    title = version ? t("about.updates.downloadingVersion", { version }) : t("about.updates.downloading");
    detail = pct !== null ? `${pct}%` : t("about.updates.inBackground");
    action = null;
  } else if (phase === "ready" && version) {
    dotClass = "bg-primary";
    title = t("about.updates.ready", { version });
    detail = autoUpdate ? t("about.updates.installsOnQuit") : t("about.updates.openToInstall");
    action = { label: t("about.updates.whatsNew"), help: t("about.updates.whatsNewHelp"), onClick: () => openUpdateDialog(), primary: true };
  } else if (phase === "error") {
    dotClass = "bg-destructive";
    title = version ? t("about.updates.downloadFailed") : t("about.updates.checkFailed");
    detail = error ?? t("about.updates.unknownError");
    if (version) action = { label: t("about.updates.retry"), help: t("about.updates.retryHelp"), onClick: () => downloadUpdateNow({ explicit: true }) };
  } else if (version) {
    dotClass = "bg-primary";
    title = t("about.updates.available", { version });
    detail = t("about.updates.autoOff");
    action = { label: t("about.updates.download"), help: t("about.updates.downloadHelp"), onClick: () => downloadUpdateNow({ explicit: true }), primary: true };
  }

  const canSkip = !!version && phase !== "checking" && phase !== "downloading" && skippedVersion !== version;

  const links: Array<{ id: string; icon: ReactNode; url: string }> = !GITHUB_URL ? [] : [
    { id: "github", icon: <GithubMark className="h-4 w-4 text-muted-foreground" />, url: GITHUB_URL },
    { id: "changelog", icon: <FileText className="h-4 w-4 text-muted-foreground" aria-hidden />, url: `${GITHUB_URL}/blob/main/CHANGELOG.md` },
    { id: "issue", icon: <AlertCircle className="h-4 w-4 text-muted-foreground" aria-hidden />, url: `${GITHUB_URL}/issues/new/choose` },
    { id: "docs", icon: <HelpCircle className="h-4 w-4 text-muted-foreground" aria-hidden />, url: `${GITHUB_URL}#readme` },
  ];

  return (
    <div className="space-y-6">
      {/* App identity */}
      <div className="rounded-xl border border-border/30 bg-card/50 p-6">
        <div className="flex items-start gap-5">
          <img src="/ark-shoulder-logo.png" alt="ARK Shoulder" className="h-14 w-14 shrink-0 object-contain" />
          <div>
            <h3 className="text-lg font-bold text-foreground">ARK Shoulder</h3>
            <p className="ui-body text-muted-foreground">{t("about.version", { version: NEXQ_VERSION })}</p>
            <p className="ui-body mt-2 text-foreground">{t("about.tagline")}</p>
          </div>
        </div>
      </div>

      {/* Updates */}
      <SettingsSection title={t("about.updates.title")}>
        <SettingRow
          label={title}
          description={detail}
          help={{ body: t("about.updates.help"), defaultValue: t("common:on") }}
        >
          <span className="flex items-center gap-3">
            <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${dotClass}`} aria-hidden />
            {action && (
              <Button variant={action.primary ? "primary" : "quiet"} onClick={action.onClick} disabled={action.disabled}>
                {action.label}
              </Button>
            )}
          </span>
        </SettingRow>

        {canSkip && version && (
          <SettingRow label={t("about.updates.skip.label")} help={{ body: t("about.updates.skip.help") }}>
            <Button variant="ghost" onClick={() => skipVersion(version)}>
              {t("about.updates.skip.action")}
            </Button>
          </SettingRow>
        )}

        <SettingRow
          label={t("about.updates.auto.label")}
          description={t("about.updates.auto.description")}
          help={{ body: t("about.updates.auto.help"), defaultValue: t("common:on") }}
        >
          <Switch checked={autoUpdate} onChange={setAutoUpdate} aria-label={t("about.updates.auto.label")} />
        </SettingRow>
      </SettingsSection>

      <Diagnostics part="help" />

      {/* Quick links */}
      {links.length > 0 && (
      <div className="grid grid-cols-4 gap-3">
        {links.map(({ id, icon, url }) => (
          <Tooltip key={id} content={t(`about.links.${id}.help`)}>
            <button
              type="button"
              onClick={() => open(url)}
              className="ui-focus flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-border/30 bg-card/50 p-4 transition-colors hover:bg-secondary/30"
            >
              {icon}
              <span className="ui-body font-medium text-muted-foreground">{t(`about.links.${id}.label`)}</span>
            </button>
          </Tooltip>
        ))}
      </div>
      )}

      <AdvancedSection title={t("about.technical.title")} description={t("about.technical.description")}>
        <div className="flex flex-wrap items-center gap-2">
          {(["tauri", "stack", "platform"] as const).map((k) => (
            <span key={k} className="inline-flex items-center rounded-full bg-secondary/50 px-3 py-1 text-sm font-medium text-muted-foreground">
              {t(`about.chips.${k}`)}
            </span>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Fact label={t("about.facts.buildDate")}>{formatBuildTime(NEXQ_BUILD_TIME, NEXQ_BUILD_DATE)}</Fact>
          <Fact label={t("about.facts.developer")}>{NEXQ_DEVELOPER}</Fact>
          <Fact label={t("about.facts.architecture")}>{t("about.facts.architectureValue")}</Fact>
          <Fact label={t("about.facts.license")}>{t("about.facts.licenseValue")}</Fact>
        </div>

        <Diagnostics part="log" />

        <div className="rounded-xl border border-border/30 bg-card/50 p-5">
          <p className="ui-body text-muted-foreground">{t("about.footer")}</p>
          <p className="ui-body mt-1 text-muted-foreground">{BASED_ON_NEXQ}</p>
          {GITHUB_URL && (
          <Tooltip content={t("about.licenses.help")}>
            <button
              type="button"
              onClick={() => open(`${GITHUB_URL}/blob/main/THIRD_PARTY_NOTICES.md`)}
              className="ui-focus mt-2 cursor-pointer rounded text-sm text-muted-foreground underline underline-offset-2 transition-colors hover:text-foreground"
            >
              {t("about.licenses.label")}
            </button>
          </Tooltip>
          )}
        </div>
      </AdvancedSection>
    </div>
  );
}
