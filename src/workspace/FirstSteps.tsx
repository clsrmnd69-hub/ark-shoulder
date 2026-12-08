import { useEffect, useState, type ReactNode } from "react";
import { CheckCircle, Download, Loader2, Play } from "lucide-react";
import { Button, Dialog, Tooltip, TruncatedText } from "../ui";
import { cn } from "../lib/utils";
import { useT } from "../i18n";
import { formatShortcut } from "../lib/shortcutLabel";
import { useAiConnection, useChatGptPlanConnect } from "../lib/planConnect";
import { ChatGptPlanCard } from "../settings/ChatGptPlanCard";
import { FileUpload } from "../context/FileUpload";
import { useLocalModel } from "../lib/localSpeechModel";
import { ensureListening } from "../stores/localDownloadStore";
import { useSttSetupStore } from "../stores/sttSetupStore";
import { useWorkspaceStore } from "../stores/workspaceStore";
import type { WorkspaceSummary } from "../lib/types";

/** Under this width (of the middle pane) the three steps stand one under the other. */
export const STEPS_STACK_BELOW = 600;

/**
 * The three things the main screen is for, in order and with their state:
 * 1 ChatGPT connected, 2 your documents (optional), 3 Start meeting.
 * The red button is always the next thing to do: "Accedi con ChatGPT" until an AI is connected, then Start.
 */
export function FirstSteps({
  workspace,
  width,
  starting,
  onStart,
}: {
  workspace: WorkspaceSummary;
  width: number;
  starting: boolean;
  onStart: () => void;
}) {
  const t = useT("workspace");
  // The button and the account line say what the ChatGPT card says, word for word.
  const tl = useT("settings-llm");
  const ai = useAiConnection();
  const [signIn, setSignIn] = useState(false);
  const items = useWorkspaceStore((s) => s.details[workspace.id]?.items);
  const documents = items ? items.length : workspace.item_count;
  const speech = useLocalModel();

  useEffect(() => {
    void ensureListening();
    void useSttSetupStore.getState().refresh();
  }, []);

  // After the sign-in (or when the account is already signed in but not in use): ChatGPT becomes the AI, with its best model.
  // A failure stays written in the step, with "Riprova": the step never looks done when it is not.
  const plan = useChatGptPlanConnect(ai.refresh);
  const connecting = plan.connecting;
  const connectPlan = async () => {
    setSignIn(false);
    await plan.connect();
  };

  const aiDone = ai.state === "chatgpt" || ai.state === "other";
  const aiMissing = ai.state === "missing";
  const stacked = width > 0 && width < STEPS_STACK_BELOW;

  return (
    <section aria-label={t("steps.label")} className={cn("shrink-0 border-t border-border py-4", width < 700 ? "px-4" : "px-6")}>
      <ol className={cn("grid gap-3", stacked ? "grid-cols-1" : "grid-cols-3")}>
        <Step n={1} title={t("steps.ai.title")} done={aiDone}>
          {ai.state === "checking" ? (
            <p className="ui-body text-muted-foreground">{t("steps.ai.checking")}</p>
          ) : ai.state === "chatgpt" ? (
            <>
              <p className="ui-body text-muted-foreground">{t("steps.ai.done")}</p>
              {ai.account && <TruncatedText as="p" className="ui-meta mt-1 text-muted-foreground" text={tl("chatgpt.signedInAs", { account: ai.account })} />}
            </>
          ) : ai.state === "other" ? (
            <p className="ui-body text-muted-foreground">{t("steps.ai.other")}</p>
          ) : (
            <>
              <p className="ui-body text-muted-foreground">{t("steps.ai.missing")}</p>
              <Tooltip content={t("steps.ai.signInHelp")}>
                <Button
                  variant="primary"
                  size="lg"
                  className="mt-3 w-full"
                  disabled={connecting}
                  aria-busy={connecting}
                  onClick={() => (ai.signedIn ? void connectPlan() : setSignIn(true))}
                >
                  {connecting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  {plan.failed && ai.signedIn ? tl("chatgpt.retry") : tl("chatgpt.signIn")}
                </Button>
              </Tooltip>
              {plan.failed && (
                <p role="alert" className="ui-meta mt-2 text-warning">
                  {tl("chatgpt.modelFailed")}
                </p>
              )}
            </>
          )}
        </Step>

        <Step n={2} title={t("steps.docs.title")} optional={t("steps.optional")} done={documents > 0}>
          <p className="ui-body text-muted-foreground">{documents > 0 ? t("steps.docs.count", { count: documents }) : t("steps.docs.none")}</p>
          <FileUpload workspaceId={workspace.id} compact className="mt-3" />
        </Step>

        <Step n={3} title={t("steps.start.title")}>
          <p className="ui-body text-muted-foreground">{t("header.startBefore")}</p>
          <Tooltip content={t("help.startMeeting", { shortcut: formatShortcut("CmdOrCtrl+M") })}>
            <Button variant={aiMissing ? "quiet" : "primary"} size="lg" className="mt-3 w-full" onClick={onStart} disabled={starting} aria-busy={starting}>
              {starting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" fill="currentColor" aria-hidden="true" />}
              {starting ? t("header.starting") : t("header.start")}
            </Button>
          </Tooltip>
          {aiMissing ? (
            <p className="ui-meta mt-2 text-warning">{t("steps.start.needsAi")}</p>
          ) : (
            <p className="ui-meta mt-2 text-center text-muted-foreground">{t("header.orPress", { shortcut: formatShortcut("CmdOrCtrl+M") })}</p>
          )}
          {/* The speech download of the first run, when it was skipped or is still going: said here, with its button. */}
          {speech.busy ? (
            <p role="status" className="ui-meta mt-2 text-muted-foreground">
              {t("steps.start.downloading", { percent: Math.round(speech.download.percent) })}
            </p>
          ) : speech.needsDownload ? (
            <div className="mt-2">
              <p className="ui-meta text-warning">{t("steps.start.needsSpeech")}</p>
              <Tooltip content={t("steps.start.downloadHelp")}>
                <Button size="sm" className="mt-1.5" onClick={speech.start}>
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("steps.start.download")}
                </Button>
              </Tooltip>
            </div>
          ) : null}
        </Step>
      </ol>

      <Dialog open={signIn} onClose={() => setSignIn(false)} title={t("steps.ai.title")} description={t("steps.ai.dialogBody")}>
        {/* `onStatus`: the card found the account already connected (signed in elsewhere meanwhile): go on from there. */}
        <ChatGptPlanCard plain autoStart onConnected={() => void connectPlan()} onStatus={(signedIn) => signedIn && void connectPlan()} />
      </Dialog>
    </section>
  );
}

/** One step: its number (a check when done), its name, and what to do. */
function Step({ n, title, optional, done, children }: { n: number; title: string; optional?: string; done?: boolean; children: ReactNode }) {
  return (
    <li className="flex min-w-0 flex-col rounded-xl border border-border bg-card/40 p-4">
      <div className="mb-1.5 flex min-w-0 items-center gap-2.5">
        {done ? (
          <CheckCircle className="h-6 w-6 shrink-0 text-success" aria-hidden="true" />
        ) : (
          <span aria-hidden="true" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-primary/50 text-sm font-semibold text-foreground">
            {n}
          </span>
        )}
        <h2 className="ui-section min-w-0 text-foreground">
          <span className="sr-only">{n}. </span>
          {title}
          {optional && <span className="ml-1.5 font-normal text-muted-foreground">{optional}</span>}
        </h2>
      </div>
      {children}
    </li>
  );
}
