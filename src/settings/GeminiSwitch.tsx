// ARK Shoulder: "Usa Gemini", inside a closed section of the ChatGPT page. Paste a Google key
// and Gemini writes the answers and transcribes the meeting with that one key; "Torna a ChatGPT"
// puts ChatGPT back for both (answers and OpenAI transcription).
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle, KeyRound } from "lucide-react";
import { backToChatGpt, connectGeminiKey, GEMINI_LLM, GeminiKeyError, useSavedGemini } from "../lib/geminiConnect";
import type { OpenAiKeyProblem } from "../lib/openaiConnect";
import { open as openExternal } from "@tauri-apps/plugin-shell";
import { hasApiKey } from "../lib/ipc";
import { useConfigStore } from "../stores/configStore";
import { useT } from "../i18n";
import { Button } from "../ui";

export function GeminiSwitch() {
  const t = useT("wizard");
  const llmProvider = useConfigStore((s) => s.llmProvider);
  const inUse = llmProvider === GEMINI_LLM;
  const [saved, setSaved] = useState(false);
  const [changing, setChanging] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<OpenAiKeyProblem | "noOpenAi" | null>(null);

  useEffect(() => {
    let alive = true;
    hasApiKey(GEMINI_LLM).then((h) => alive && setSaved(h)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [inUse]);

  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await fn();
    } catch (e) {
      setProblem(e instanceof GeminiKeyError ? e.problem : "unknown");
    } finally {
      setBusy(false);
    }
  }

  const connect = () =>
    run(async () => {
      await connectGeminiKey(key);
      setKey("");
      setSaved(true);
      setChanging(false);
    });

  const showForm = !saved || changing;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("gemini.intro")}</p>

      {inUse ? (
        <div className="flex items-start gap-3 rounded-lg border border-border/40 bg-card p-4" role="status">
          <CheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
          <div className="space-y-2">
            <p className="font-semibold text-foreground">{t("gemini.inUse")}</p>
            <Button
              variant="primary"
              onClick={() =>
                void run(async () => {
                  if (!(await backToChatGpt())) setProblem("noOpenAi");
                })
              }
              disabled={busy}
            >
              {t("gemini.back")}
            </Button>
          </div>
        </div>
      ) : (
        saved &&
        !changing && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="quiet" onClick={() => void run(useSavedGemini)} disabled={busy}>
              {t("gemini.use")}
            </Button>
          </div>
        )
      )}

      {saved && !changing && (
        <Button variant="quiet" size="sm" onClick={() => setChanging(true)}>
          {t("gemini.changeKey")}
        </Button>
      )}

      {showForm && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void connect();
          }}
        >
          <label htmlFor="gemini-key" className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <KeyRound className="h-4 w-4" aria-hidden />
            {t("gemini.keyLabel")}
          </label>
          <input
            id="gemini-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              setProblem(null);
            }}
            placeholder="AIza..."
            className="ui-focus w-full rounded-md border border-[hsl(var(--control-edge))] bg-background px-3 py-2 font-mono text-sm text-foreground"
            aria-invalid={problem ? true : undefined}
          />
          <p className="text-sm text-muted-foreground">
            {t("gemini.where")}{" "}
            <button
              type="button"
              onClick={() => void openExternal("https://aistudio.google.com/apikey").catch(() => {})}
              className="ui-focus rounded text-foreground underline underline-offset-2 hover:text-primary"
            >
              {t("gemini.getKey")}
            </button>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="quiet" disabled={busy || !key.trim()}>
              {busy ? t("openai.checking") : t("gemini.connect")}
            </Button>
            {changing && (
              <Button type="button" variant="quiet" onClick={() => setChanging(false)}>
                {t("gemini.cancel")}
              </Button>
            )}
          </div>
        </form>
      )}

      {problem && (
        <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-foreground" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
          <span>{problem === "noOpenAi" ? t("gemini.noOpenAi") : t(`gemini.problem.${problem}`)}</span>
        </div>
      )}
    </div>
  );
}
