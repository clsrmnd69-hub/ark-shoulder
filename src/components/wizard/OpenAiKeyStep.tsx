// ARK Shoulder first run: "Collega ChatGPT" is one field. The OpenAI key transcribes the
// meeting and writes the answers; nothing else to choose.
import { useEffect, useState } from "react";
import { CheckCircle, AlertTriangle, KeyRound } from "lucide-react";
import { connectOpenAiKey, OpenAiKeyError, OPENAI_LLM, type OpenAiKeyProblem } from "../../lib/openaiConnect";
import { hasApiKey } from "../../lib/ipc";
import { useConfigStore } from "../../stores/configStore";
import { useT } from "../../i18n";
import { Button } from "../../ui";

interface OpenAiKeyStepProps {
  onReadyChange?: (ready: boolean) => void;
  /** Inside a dialog or a card: no title and intro (the container says them). */
  bare?: boolean;
  /** Called once the key works. */
  onConnected?: () => void;
}

export function OpenAiKeyStep({ onReadyChange, bare, onConnected }: OpenAiKeyStepProps) {
  const t = useT("wizard");
  const llmProvider = useConfigStore((s) => s.llmProvider);
  const llmModel = useConfigStore((s) => s.llmModel);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<OpenAiKeyProblem | null>(null);
  const [connected, setConnected] = useState(false);

  // Opening the step with a key already saved and in use: already done.
  useEffect(() => {
    let alive = true;
    if (llmProvider === OPENAI_LLM && llmModel) {
      hasApiKey(OPENAI_LLM)
        .then((has) => alive && has && setConnected(true))
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [llmProvider, llmModel]);

  useEffect(() => {
    onReadyChange?.(connected);
  }, [connected, onReadyChange]);

  async function connect() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await connectOpenAiKey(key);
      setKey("");
      setConnected(true);
      onConnected?.();
    } catch (e) {
      setProblem(e instanceof OpenAiKeyError ? e.problem : "unknown");
      setConnected(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {!bare && (
      <div className="space-y-2">
        <h2 className="text-2xl font-bold tracking-tight text-foreground">{t("openai.title")}</h2>
        <p className="text-base text-muted-foreground">{t("openai.intro")}</p>
      </div>
      )}

      {connected ? (
        <div className="flex items-start gap-3 rounded-lg border border-border/40 bg-card p-4" role="status">
          <CheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
          <div className="space-y-1">
            <p className="font-semibold text-foreground">{t("openai.connected")}</p>
            <p className="text-sm text-muted-foreground">{t("openai.connectedHint")}</p>
            <Button variant="quiet" size="sm" onClick={() => setConnected(false)}>
              {t("openai.change")}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void connect();
          }}
        >
          <label htmlFor="openai-key" className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <KeyRound className="h-4 w-4" aria-hidden />
            {t("openai.keyLabel")}
          </label>
          <input
            id="openai-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              setProblem(null);
            }}
            placeholder="sk-..."
            className="ui-focus w-full rounded-md border border-[hsl(var(--control-edge))] bg-background px-3 py-2 font-mono text-sm text-foreground"
            aria-invalid={problem ? true : undefined}
            aria-describedby="openai-key-hint"
          />
          <p id="openai-key-hint" className="text-sm text-muted-foreground">
            {t("openai.where")}
          </p>
          {problem && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-foreground" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
              <span>{t(`openai.problem.${problem}`)}</span>
            </div>
          )}
          <Button type="submit" variant="primary" size="lg" disabled={busy || !key.trim()}>
            {busy ? t("openai.checking") : t("openai.connect")}
          </Button>
        </form>
      )}
    </div>
  );
}
