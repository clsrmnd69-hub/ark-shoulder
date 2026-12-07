import { useCallback, useEffect, useId, useState } from "react";
import { CalendarDays, Trash2 } from "lucide-react";
import { addCalendarFeed, getCalendarStatus, refreshCalendar, removeCalendarFeed } from "../lib/ipc";
import { onCalendarUpdated } from "../lib/events";
import { feedStatusLine, MAX_CALENDARS } from "../lib/calendar";
import type { CalendarStatus } from "../lib/types";
import { useT } from "../i18n";
import { useSecretStore } from "../lib/secretStore";
import { Button, HelpTip, SettingRow } from "../ui";
import { TruncatedText } from "../ui/TruncatedText";

const INPUT =
  "w-full rounded-lg border border-border/50 bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/20 disabled:opacity-60";

/**
 * Settings > Meeting > Calendar. A calendar is added by pasting its secret ICS link (no sign-in).
 * The link goes straight to the system credential store (Credential Manager, Keychain or keyring): this page
 * never gets it back, only a masked form, so removing and pasting again is the way to change it.
 */
/** The numbered steps shown for each calendar (their text is `calendar:where.<app>Steps.<n>`). */
const WHERE_STEPS = { google: ["1", "2", "3", "4"], outlook: ["1", "2", "3", "4"] } as const;

export function CalendarSettings() {
  const t = useT("calendar");
  const secretStore = useSecretStore();
  const [status, setStatus] = useState<CalendarStatus | null>(null);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState<"add" | "refresh" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();

  useEffect(() => {
    let gone = false;
    const load = () => {
      getCalendarStatus()
        .then((s) => !gone && setStatus(s))
        .catch(() => {});
    };
    load();
    let off: (() => void) | undefined;
    onCalendarUpdated(load)
      .then((u) => (gone ? u() : (off = u)))
      .catch(() => {});
    return () => {
      gone = true;
      off?.();
    };
  }, []);

  const feeds = status?.feeds ?? [];
  const max = status?.max_feeds ?? MAX_CALENDARS;
  const full = feeds.length >= max;

  const add = useCallback(async () => {
    const value = link.trim();
    if (!value) return;
    setBusy("add");
    setError(null);
    try {
      setStatus(await addCalendarFeed(value));
      setLink("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }, [link]);

  const remove = useCallback(async (slot: number) => {
    setError(null);
    try {
      setStatus(await removeCalendarFeed(slot));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const refresh = useCallback(async () => {
    setBusy("refresh");
    setError(null);
    try {
      setStatus(await refreshCalendar());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }, []);

  return (
    <div className="flex flex-col gap-6">
    <div className="space-y-3 rounded-xl border border-border/30 bg-card/50 p-5">
      <div className="flex gap-2.5">
        <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="ui-body text-foreground">{t("intro")}</p>
          <p className="ui-body mt-1 text-muted-foreground">{t("safe")}</p>
        </div>
      </div>

      {feeds.length > 0 && (
        <ul className="divide-y divide-border/30 rounded-lg border border-border/40" aria-label={t("list")}>
          {feeds.map((feed) => (
            <li key={feed.slot} data-help-row="" className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <TruncatedText as="p" text={feed.masked} className="text-sm text-foreground" />
                <p className={`ui-body ${feed.error ? "text-destructive" : "text-muted-foreground"}`}>{feedStatusLine(feed)}</p>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <Button variant="ghost" size="sm" onClick={() => void remove(feed.slot)} aria-label={t("removeNamed", { name: feed.masked })}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("remove")}
                </Button>
                <HelpTip label={t("removeHelpLabel")} body={t("removeHelp", secretStore)} />
              </div>
            </li>
          ))}
        </ul>
      )}

      <SettingRow
        layout="stacked"
        label={t("link.label")}
        description={full ? t("link.full", { max }) : t("link.description")}
        help={{ body: t("link.help", secretStore), defaultValue: t("link.default") }}
        disabled={full}
      >
        {({ controlId, describedBy }) => (
          <div>
            <div className="flex gap-2">
              <input
                id={controlId}
                type="text"
                value={link}
                onChange={(e) => {
                  setLink(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => e.key === "Enter" && void add()}
                placeholder={t("link.placeholder")}
                spellCheck={false}
                autoComplete="off"
                disabled={full || busy === "add"}
                aria-describedby={[describedBy, error ? errorId : null].filter(Boolean).join(" ") || undefined}
                aria-invalid={error ? true : undefined}
                className={INPUT}
              />
              <Button variant="primary" onClick={() => void add()} disabled={!link.trim() || full || busy === "add"}>
                {busy === "add" ? t("adding") : t("add")}
              </Button>
            </div>
            {error && (
              <p id={errorId} role="alert" className="ui-body mt-1.5 text-destructive">
                {error}
              </p>
            )}
          </div>
        )}
      </SettingRow>

      {feeds.length > 0 && (
        <SettingRow label={t("refresh.label")} description={t("refresh.description")} help={{ body: t("refresh.help") }}>
          {() => (
            <Button size="sm" onClick={() => void refresh()} disabled={busy !== null}>
              {busy === "refresh" ? t("refresh.updating") : t("refresh.button")}
            </Button>
          )}
        </SettingRow>
      )}

    </div>

      {/* Where the address is: the hardest step, so it is open and split into steps for each calendar. */}
      <section aria-labelledby="calendar-where" className="space-y-4 rounded-xl border border-border/30 bg-card/50 p-5">
        <h3 id="calendar-where" className="text-sm font-semibold text-foreground">{t("where.summary")}</h3>
        {(["google", "outlook"] as const).map((app) => (
          <div key={app}>
            <p className="ui-body font-medium text-foreground">{t(`where.${app}Name`)}</p>
            <ol className="ui-body mt-1 list-decimal space-y-0.5 pl-5 text-muted-foreground">
              {WHERE_STEPS[app].map((n) => (
                <li key={n}>{t(`where.${app}Steps.${n}`)}</li>
              ))}
            </ol>
          </div>
        ))}
        <p className="ui-body text-muted-foreground">{t("where.secret")}</p>
      </section>
    </div>
  );
}
