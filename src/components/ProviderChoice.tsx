// ARK Shoulder: ChatGPT (OpenAI) or Gemini (Google), two equal choices side by side. The chosen
// service transcribes the meeting and writes the answers with one key. Each choice says its own
// state (in use, connected, to connect); below, the chosen one shows what to do: use the saved
// key with one click, or paste a key. The service in use changes only once the new key works.
// Used by the first-run step, the AI page of the Settings and the "connect" dialogs.
import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle, Circle, KeyRound } from "lucide-react";
import { open as openExternal } from "@tauri-apps/plugin-shell";
import { connectOpenAiKey } from "../lib/openaiConnect";
import { connectGeminiKey } from "../lib/geminiConnect";
import { connectClaudeKey } from "../lib/claudeConnect";
import {
  activateSavedService,
  AI_SERVICES,
  hasSavedKey,
  problemOf,
  SERVICE_MAKER,
  SERVICE_NAME,
  serviceInUse,
  type AiService,
  type SwitchProblem,
} from "../lib/providerSwitch";
import { radioArrowKeys } from "./wizard/radioKeys";
import { useConfigStore } from "../stores/configStore";
import { useT } from "../i18n";
import { cn } from "../lib/utils";
import { Button } from "../ui";

/** Where each service gives out its key. */
const KEY_PAGE: Record<AiService, string> = {
  chatgpt: "https://platform.openai.com/api-keys",
  gemini: "https://aistudio.google.com/apikey",
  claude: "https://console.anthropic.com/settings/keys",
};

interface ProviderChoiceProps {
  /** Inside a dialog or a page with its own heading: no title and intro. */
  bare?: boolean;
  /** True while one of the two services is in use with its key saved. */
  onReadyChange?: (ready: boolean) => void;
  /** Called once a service has been connected or put in use. */
  onConnected?: () => void;
}

export function ProviderChoice({ bare, onReadyChange, onConnected }: ProviderChoiceProps) {
  const t = useT("wizard");
  const llmProvider = useConfigStore((s) => s.llmProvider);
  const llmModel = useConfigStore((s) => s.llmModel);
  const inUse = serviceInUse(llmProvider, llmModel);
  /** Which keys are saved on this PC (null until read). */
  const [saved, setSaved] = useState<Record<AiService, boolean> | null>(null);
  // A fresh install starts on ChatGPT: pressing on with it changes nothing.
  const [selected, setSelected] = useState<AiService>(inUse ?? "chatgpt");
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<SwitchProblem | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all(AI_SERVICES.map((s) => hasSavedKey(s)))
      .then(([chatgpt, gemini, claude]) => alive && setSaved({ chatgpt, gemini, claude }))
      .catch(() => alive && setSaved({ chatgpt: false, gemini: false, claude: false }));
    return () => {
      alive = false;
    };
  }, [inUse]);

  // The settings load after the first paint: open on the service actually in use.
  useEffect(() => {
    if (inUse) setSelected(inUse);
  }, [inUse]);

  const ready = inUse !== null && !!saved?.[inUse];
  useEffect(() => {
    onReadyChange?.(ready);
  }, [ready, onReadyChange]);

  function choose(service: AiService) {
    if (busy) return;
    setSelected(service);
    setChanging(false);
    setProblem(null);
  }

  async function run(fn: () => Promise<unknown>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setProblem(null);
    try {
      await fn();
      return true;
    } catch (e) {
      const p = problemOf(e);
      setProblem(p);
      if (p === "notSaved") setSaved((prev) => (prev ? { ...prev, [selected]: false } : prev));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function connect(key: string): Promise<boolean> {
    const service = selected;
    const ok = await run(() => (service === "chatgpt" ? connectOpenAiKey(key) : service === "gemini" ? connectGeminiKey(key) : connectClaudeKey(key)));
    if (ok) {
      setSaved((prev) => ({ chatgpt: false, gemini: false, claude: false, ...prev, [service]: true }));
      setChanging(false);
      onConnected?.();
    }
    return ok;
  }

  async function applySaved() {
    if (await run(() => activateSavedService(selected))) onConnected?.();
  }

  const name = SERVICE_NAME[selected];
  const showForm = saved !== null && (changing || !saved[selected]);
  const problemText =
    problem === null
      ? null
      : problem === "notSaved"
        ? t("provider.notSaved", { name })
        : problem === "noTranscription"
          ? t("claude.problem.noTranscription")
          : selected === "chatgpt"
            ? t(`openai.problem.${problem}`)
            : selected === "gemini"
              ? t(`gemini.problem.${problem}`)
              : t(`claude.problem.${problem}`);

  return (
    <div className="space-y-5">
      {!bare && (
        <div className="space-y-2">
          <h2 className="text-2xl font-bold tracking-tight text-foreground">{t("provider.title")}</h2>
          <p className="text-base text-muted-foreground">{t("provider.intro")}</p>
        </div>
      )}

      <div role="radiogroup" aria-label={t("provider.choiceLabel")} onKeyDown={radioArrowKeys} className="grid grid-cols-3 gap-3">
        {AI_SERVICES.map((service) => {
          const on = selected === service;
          const state = inUse === service ? "inUse" : saved?.[service] ? "saved" : "missing";
          // The strong mark (red ring) is for the service IN USE; the one only looked at gets a light outline.
          return (
            <button
              key={service}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              data-service={service}
              data-in-use={state === "inUse" ? "true" : undefined}
              onClick={() => choose(service)}
              className={cn(
                "ui-focus flex min-w-0 flex-col items-start gap-1 rounded-xl border p-4 text-left transition-colors",
                state === "inUse"
                  ? "border-primary bg-primary/5 ring-1 ring-primary"
                  : on
                    ? "border-foreground/40 bg-card"
                    : "border-border bg-card hover:bg-accent",
              )}
            >
              <span className="text-base font-semibold text-foreground">{SERVICE_NAME[service]}</span>{" "}
              <span className="text-sm text-muted-foreground">{SERVICE_MAKER[service]}</span>{" "}
              <span
                data-status={state}
                className={cn(
                  "mt-1 inline-flex items-center gap-1.5 text-sm font-medium",
                  state === "inUse" ? "text-success" : "text-muted-foreground",
                )}
              >
                {state === "inUse" ? (
                  <CheckCircle className="h-3.5 w-3.5" aria-hidden />
                ) : state === "saved" ? (
                  <KeyRound className="h-3.5 w-3.5" aria-hidden />
                ) : (
                  <Circle className="h-3.5 w-3.5" aria-hidden />
                )}
                {saved === null && state === "missing" ? "…" : t(`provider.status.${state}`)}
              </span>
            </button>
          );
        })}
      </div>

      {saved !== null && !showForm && (
        <div className="flex items-start gap-3 rounded-lg border border-border/40 bg-card p-4" role="status">
          <CheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
          <div className="space-y-2">
            {inUse === selected ? (
              <>
                <p className="font-semibold text-foreground">{t("provider.inUse", { name })}</p>
                <p className="text-sm text-muted-foreground">{selected === "claude" ? t("claude.inUseHint") : t("provider.inUseHint")}</p>
              </>
            ) : (
              <>
                <p className="font-semibold text-foreground">{t("provider.saved", { name })}</p>
                <p className="text-sm text-muted-foreground">{t("provider.savedHint", { name })}</p>
                <Button variant="primary" size="lg" onClick={() => void applySaved()} disabled={busy} aria-busy={busy}>
                  {busy ? t("provider.checking") : t("provider.use", { name })}
                </Button>
              </>
            )}
            <div>
              <Button variant="quiet" size="sm" onClick={() => setChanging(true)} disabled={busy}>
                {t("provider.changeKey")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {showForm && (
        <KeyForm
          key={selected}
          service={selected}
          busy={busy}
          invalid={problem !== null}
          onCancel={changing ? () => setChanging(false) : undefined}
          onSubmit={connect}
          onEdit={() => setProblem(null)}
        />
      )}

      {problemText && (
        <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-foreground" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
          <span>{problemText}</span>
        </div>
      )}
    </div>
  );
}

/** The key field of one service: the same form for both, with each one's words and key page. */
function KeyForm({
  service,
  busy,
  invalid,
  onSubmit,
  onCancel,
  onEdit,
}: {
  service: AiService;
  busy: boolean;
  invalid: boolean;
  onSubmit: (key: string) => Promise<boolean>;
  onCancel?: () => void;
  onEdit: () => void;
}) {
  const t = useT("wizard");
  const [key, setKey] = useState("");
  const id = `${service}-key`;
  const name = SERVICE_NAME[service];
  const words: Record<AiService, { label: string; where: string; link: string; placeholder: string }> = {
    chatgpt: { label: t("openai.keyLabel"), where: t("openai.where"), link: t("openai.getKey"), placeholder: "sk-..." },
    gemini: { label: t("gemini.keyLabel"), where: t("gemini.where"), link: t("gemini.getKey"), placeholder: "AIza..." },
    claude: { label: t("claude.keyLabel"), where: t("claude.where"), link: t("claude.getKey"), placeholder: "sk-ant-..." },
  };
  const w = words[service];
  const hint: ReactNode = (
    <>
      {w.where}{" "}
      <button
        type="button"
        onClick={() => void openExternal(KEY_PAGE[service]).catch(() => {})}
        className="ui-focus rounded text-foreground underline underline-offset-2 hover:text-primary"
      >
        {w.link}
      </button>
    </>
  );

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void onSubmit(key).then((ok) => ok && setKey(""));
      }}
    >
      <label htmlFor={id} className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <KeyRound className="h-4 w-4" aria-hidden />
        {w.label}
      </label>
      <input
        id={id}
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={key}
        onChange={(e) => {
          setKey(e.target.value);
          onEdit();
        }}
        placeholder={w.placeholder}
        className="ui-focus w-full rounded-md border border-[hsl(var(--control-edge))] bg-background px-3 py-2 font-mono text-sm text-foreground"
        aria-invalid={invalid ? true : undefined}
        aria-describedby={`${id}-hint`}
      />
      <p id={`${id}-hint`} className="text-sm text-muted-foreground">
        {hint}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" size="lg" disabled={busy || !key.trim()} aria-busy={busy}>
          {busy ? t("provider.checking") : t("provider.connect", { name })}
        </Button>
        {onCancel && (
          <Button type="button" variant="quiet" size="lg" onClick={onCancel}>
            {t("provider.cancel")}
          </Button>
        )}
      </div>
    </form>
  );
}
