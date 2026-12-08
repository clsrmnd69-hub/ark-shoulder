// ARK Shoulder: the "Accedi con ChatGPT" card of Settings › Models.
// One button, one clear state, the way the best apps do it: the browser opens on
// OpenAI's own page, the card waits, then shows the connected account. While it
// waits the card always shows the full sign-in link with "Copia link" (as Codex
// CLI, gh and Claude Code do), so a browser that does not open is never a dead end.
import { useEffect, useRef, useState } from "react";
import { CheckCircle, Copy, ExternalLink, Loader2, LogOut } from "lucide-react";
import { useT } from "../i18n";
import { backendTextNow } from "../lib/backendMessage";
import { invoke } from "../lib/invoke";
import { onSiwcLoginLink, siwcCancelSignIn, siwcSignIn, siwcSignOut, siwcStatus, type SiwcLoginLink, type SiwcStatus } from "../lib/siwc";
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
  /** Every time the card learns whether the plan is connected (on opening, after a sign-in or "Esci"). */
  onStatus?: (signedIn: boolean) => void;
  /** The plain form for the first run and the main screen: no heading, no word about quotas or access keys. */
  plain?: boolean;
  /** Opened by a press on "Accedi con ChatGPT" elsewhere: the sign-in starts by itself, so the button is pressed once. */
  autoStart?: boolean;
}

export function ChatGptPlanCard({ onConnected, onSignedOut, onUseApiKey, onStatus, plain = false, autoStart = false }: Props) {
  const t = useT("settings-llm");
  const [status, setStatus] = useState<SiwcStatus | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [link, setLink] = useState<SiwcLoginLink | null>(null);
  const attempt = useRef(0);
  const waitingRef = useRef(false);

  useEffect(() => {
    let alive = true;
    siwcStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => alive && setStatus({ signed_in: false, account: null }));
    return () => {
      alive = false;
    };
  }, []);

  // The backend sends the sign-in link as soon as it has it (before the wait).
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let alive = true;
    onSiwcLoginLink((l) => {
      if (waitingRef.current) setLink(l);
    })
      .then((fn) => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  const setWaitingBoth = (v: boolean) => {
    waitingRef.current = v;
    setWaiting(v);
    if (!v) setLink(null);
  };

  const signIn = async () => {
    const mine = ++attempt.current;
    setLink(null);
    setWaitingBoth(true);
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
      if (mine === attempt.current) setWaitingBoth(false);
    }
  };

  // The browser tab may simply be closed: stop the wait here and in the backend.
  const cancel = () => {
    attempt.current += 1;
    setWaitingBoth(false);
    void siwcCancelSignIn().catch(() => undefined);
  };

  const copyLink = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      showToast(t("chatgpt.linkCopied"), "success");
    } catch {
      showToast(t("chatgpt.copyFailed"), "error");
    }
  };

  const openAgain = async () => {
    if (!link) return;
    try {
      await invoke<void>("open_external_url", { url: link.url });
    } catch {
      setLink({ ...link, opened: false });
    }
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
  const signedIn = status ? !!status.signed_in : null;
  // `autoStart`: once, as soon as the card knows the account is not connected.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStart || autoStarted.current || signedIn !== false) return;
    autoStarted.current = true;
    void signIn();
  }, [autoStart, signedIn]); // eslint-disable-line react-hooks/exhaustive-deps
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;
  useEffect(() => {
    if (signedIn !== null) onStatusRef.current?.(signedIn);
  }, [signedIn]);

  return (
    <SettingsSection title={plain ? undefined : t("chatgpt.title")}>
      <div data-help-row="" className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-2.5">
            {connected ? (
              <CheckCircle className="h-4 w-4 shrink-0 text-success" aria-hidden />
            ) : waiting ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />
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
            <Button type="button" variant="quiet" onClick={cancel} className="shrink-0">
              {t("chatgpt.cancel")}
            </Button>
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
        {waiting && (
          <div data-testid="siwc-link-box" className="space-y-3 rounded-lg border border-border bg-muted/30 p-4">
            <p role={link && !link.opened ? "alert" : undefined} className={link && !link.opened ? "text-sm font-medium text-foreground" : "ui-body text-muted-foreground"}>
              {link && !link.opened ? t("chatgpt.browserNotOpened") : t("chatgpt.linkHint")}
            </p>
            {link ? (
              <>
                <label className="block">
                  <span className="sr-only">{t("chatgpt.linkLabel")}</span>
                  <input
                    readOnly
                    value={link.url}
                    aria-label={t("chatgpt.linkLabel")}
                    onFocus={(e) => e.currentTarget.select()}
                    className="ui-focus w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-xs text-foreground"
                  />
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="primary" onClick={copyLink}>
                    <Copy className="h-3.5 w-3.5" aria-hidden />
                    {t("chatgpt.copyLink")}
                  </Button>
                  <Button type="button" variant="quiet" onClick={openAgain}>
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                    {t("chatgpt.openAgain")}
                  </Button>
                </div>
              </>
            ) : (
              <p className="ui-body text-muted-foreground">{t("chatgpt.preparingLink")}</p>
            )}
          </div>
        )}
        <p className="ui-body text-muted-foreground">{t("chatgpt.privacy")}</p>
        {!plain && (
          <p className="ui-body text-muted-foreground">
            {t("chatgpt.quotaHint")}{" "}
            {onUseApiKey && (
              <button type="button" onClick={onUseApiKey} className="ui-focus text-foreground underline-offset-2 hover:underline">
                {t("chatgpt.useApiKey")}
              </button>
            )}
          </p>
        )}
      </div>
    </SettingsSection>
  );
}
