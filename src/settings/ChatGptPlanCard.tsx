// ARK Shoulder: the "Accedi con ChatGPT" card of Settings › Models.
// One button, one clear state, the way the best apps do it: the browser opens on
// OpenAI's own page, the card waits, then shows the connected account.
import { useEffect, useRef, useState } from "react";
import { CheckCircle, Loader2, LogOut } from "lucide-react";
import { useT } from "../i18n";
import { backendTextNow } from "../lib/backendMessage";
import { siwcSignIn, siwcSignOut, siwcStatus, type SiwcStatus } from "../lib/siwc";
import { showToast } from "../stores/toastStore";
import { Button, HelpTip, TruncatedText } from "../ui";
import { SettingsSection } from "./SettingsSection";

interface Props {
  /** Called after a successful sign-in, so the screen can make ChatGPT the active provider. */
  onConnected?: () => void;
  /** Called after "Esci", so the provider list shows the new state. */
  onSignedOut?: () => void;
  /** Switches the screen to the OpenAI API key provider. */
  onUseApiKey?: () => void;
}

export function ChatGptPlanCard({ onConnected, onSignedOut, onUseApiKey }: Props) {
  const t = useT("settings-llm");
  const [status, setStatus] = useState<SiwcStatus | null>(null);
  const [waiting, setWaiting] = useState(false);
  const attempt = useRef(0);

  useEffect(() => {
    let alive = true;
    siwcStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => alive && setStatus({ signed_in: false, account: null }));
    return () => {
      alive = false;
    };
  }, []);

  const signIn = async () => {
    const mine = ++attempt.current;
    setWaiting(true);
    try {
      const s = await siwcSignIn();
      if (mine !== attempt.current) return;
      setStatus(s);
      if (s.signed_in) {
        showToast(t("chatgpt.connected"), "success");
        onConnected?.();
      }
    } catch (e) {
      if (mine === attempt.current) showToast(backendTextNow(e), "error");
    } finally {
      if (mine === attempt.current) setWaiting(false);
    }
  };

  // The browser tab may simply be closed: let the user stop waiting.
  const cancel = () => {
    attempt.current += 1;
    setWaiting(false);
  };

  const signOut = async () => {
    try {
      setStatus(await siwcSignOut());
      showToast(t("chatgpt.signedOut"), "info");
      onSignedOut?.();
    } catch (e) {
      showToast(backendTextNow(e), "error");
    }
  };

  const connected = !!status?.signed_in;

  return (
    <SettingsSection title={t("chatgpt.title")}>
      <div data-help-row="" className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-2.5">
            {connected ? (
              <CheckCircle className="h-4 w-4 shrink-0 text-primary" aria-hidden />
            ) : (
              <span className="h-2 w-2 shrink-0 rounded-full bg-muted-foreground/40" aria-hidden />
            )}
            <TruncatedText
              as="p"
              className="text-sm text-foreground"
              aria-live="polite"
              text={
                waiting
                  ? t("chatgpt.waiting")
                  : connected
                    ? status?.account
                      ? t("chatgpt.signedInAs", { account: status.account })
                      : t("chatgpt.signedIn")
                    : t("chatgpt.notSignedIn")
              }
            />
          </div>
          {waiting ? (
            <div className="flex shrink-0 items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden />
              <Button type="button" variant="ghost" onClick={cancel}>
                {t("chatgpt.cancel")}
              </Button>
            </div>
          ) : connected ? (
            <Button type="button" variant="quiet" onClick={signOut} className="shrink-0">
              <LogOut className="h-3.5 w-3.5" aria-hidden />
              {t("chatgpt.signOut")}
            </Button>
          ) : (
            <Button type="button" variant="primary" size="lg" onClick={signIn} className="shrink-0">
              {t("chatgpt.signIn")}
            </Button>
          )}
          <HelpTip label={t("chatgpt.title")} body={t("chatgpt.help")} />
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">{t("chatgpt.privacy")}</p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t("chatgpt.quotaHint")}{" "}
          {onUseApiKey && (
            <button type="button" onClick={onUseApiKey} className="ui-focus text-foreground underline-offset-2 hover:underline">
              {t("chatgpt.useApiKey")}
            </button>
          )}
        </p>
      </div>
    </SettingsSection>
  );
}
