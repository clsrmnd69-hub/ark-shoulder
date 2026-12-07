import { useEffect, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { useThemSource } from "../hooks/useThemSource";
import { useT } from "../i18n";
import { noAudioNotice } from "../lib/themSource";

/**
 * "No audio from Zoom · Use all system audio": the app "Them" listens to is
 * silent or closed. Nothing switches by itself; the button changes to all
 * system audio for this meeting. It goes away when sound returns, or when
 * dismissed (until the app's state changes again).
 */
export function ThemSourceNotice() {
  const t = useT("audio");
  const { status, allAudioForMeeting } = useThemSource();
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);

  const notice = noAudioNotice(status);
  const key = status ? `${status.exe ?? ""}:${status.state}` : null;

  // A new state (or app) is news again.
  useEffect(() => {
    if (!notice) setDismissedFor(null);
  }, [notice]);

  if (!notice || !key || dismissedFor === key) return null;

  const switchToAll = async () => {
    setSwitching(true);
    try {
      await allAudioForMeeting();
    } finally {
      setSwitching(false);
    }
  };

  return (
    <div
      role="status"
      className="mx-1 mb-1.5 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-2.5 py-2"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-xs leading-relaxed text-amber-200/90">
          <span className="font-semibold text-amber-400">{notice.text}</span>
          {notice.detail ? ` · ${notice.detail}` : ""}
        </p>
        <button
          type="button"
          disabled={switching}
          onClick={() => void switchToAll()}
          className="ui-focus mt-1.5 rounded-md border border-amber-500/40 px-2.5 py-1 text-xs font-semibold text-amber-300 hover:bg-amber-500/10 disabled:opacity-60"
        >
          {t("listen.useAllSound")}
        </button>
      </div>
      <button
        type="button"
        onClick={() => setDismissedFor(key)}
        className="rounded p-0.5 text-amber-200/50 hover:text-amber-200"
        aria-label={t("listen.dismiss", { text: notice.text })}
      >
        <X className="h-3 w-3" aria-hidden="true" />
      </button>
    </div>
  );
}
