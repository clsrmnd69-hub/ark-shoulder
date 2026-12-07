import { useEffect, useMemo, useState } from "react";
import { DEFAULT_ASSIST_SHORTCUT, DEFAULT_CAPTURE_SHORTCUT, DEFAULT_STEALTH_SHORTCUT, useConfigStore } from "../stores/configStore";
import { showToast } from "../stores/toastStore";
import { getStealthSupport } from "../lib/ipc";
import { providerReadsImages } from "../lib/imageAttachments";
import { formatShortcut, screenCaptureSupported } from "../lib/shortcutLabel";
import { hotkeysAsTaken } from "../lib/hotkeys";
import { useT } from "../i18n";
import { backendTextNow } from "../lib/backendMessage";
import { SettingRow, Switch } from "../ui";
import { SettingsSection } from "./SettingsSection";
import { ShortcutButton } from "./ShortcutButton";
import type { StealthSupport } from "../lib/types";

/** The keys that go with "Hide from screen share", Assist and capture: on the Shortcut keys page. */
export function StealthShortcutRows() {
  const t = useT("settings");
  const shortcut = useConfigStore((s) => s.stealthShortcut);
  const setShortcut = useConfigStore((s) => s.setStealthShortcut);
  const assistShortcut = useConfigStore((s) => s.assistShortcut);
  const setAssistShortcut = useConfigStore((s) => s.setAssistShortcut);
  const captureShortcut = useConfigStore((s) => s.captureShortcut);
  const setCaptureShortcut = useConfigStore((s) => s.setCaptureShortcut);
  const canReadImages = useConfigStore((s) => providerReadsImages(s.llmProvider));
  // The capture shortcut doesn't exist where capturing isn't supported: its key stays free there.
  const captureSupported = screenCaptureSupported();
  // The in-meeting action keys (Settings > Hotkeys) are taken too, e.g. Alt+K.
  const hotkeys = useConfigStore((s) => s.hotkeys);
  const actionKeys = useMemo(() => hotkeysAsTaken(hotkeys), [hotkeys]);
  const assistName = t("stealth.names.assist");
  const captureName = t("stealth.names.capture");
  const stealthName = t("stealth.names.stealth");
  const stealthTaken = useMemo(
    () => ({ ...actionKeys, [assistShortcut]: assistName, ...(captureSupported ? { [captureShortcut]: captureName } : {}) }),
    [actionKeys, assistShortcut, captureShortcut, captureSupported, assistName, captureName],
  );
  const assistTaken = useMemo(
    () => ({ ...actionKeys, [shortcut]: stealthName, ...(captureSupported ? { [captureShortcut]: captureName } : {}) }),
    [actionKeys, shortcut, captureShortcut, captureSupported, stealthName, captureName],
  );
  const captureTaken = useMemo(
    () => ({ ...actionKeys, [shortcut]: stealthName, [assistShortcut]: assistName }),
    [actionKeys, shortcut, assistShortcut, stealthName, assistName],
  );

  return (
    <>
      <SettingRow
        label={t("stealth.shortcut.label")}
        description={t("stealth.shortcut.description")}
        help={{ body: t("stealth.shortcut.help"), defaultValue: formatShortcut(DEFAULT_STEALTH_SHORTCUT) }}
      >
        <ShortcutButton value={shortcut} defaultValue={DEFAULT_STEALTH_SHORTCUT} onChange={setShortcut} others={stealthTaken} />
      </SettingRow>

      <SettingRow
        label={t("stealth.assist.label")}
        description={t("stealth.assist.description")}
        help={{ body: t("stealth.assist.help"), defaultValue: formatShortcut(DEFAULT_ASSIST_SHORTCUT) }}
      >
        <ShortcutButton value={assistShortcut} defaultValue={DEFAULT_ASSIST_SHORTCUT} onChange={setAssistShortcut} others={assistTaken} />
      </SettingRow>

      {captureSupported && (
        <SettingRow
          label={t("stealth.capture.label")}
          description={
            <>
              {t("stealth.capture.description")}
              {!canReadImages && <span className="mt-0.5 block text-primary">{t("stealth.capture.noImages")}</span>}
            </>
          }
          help={{ body: t("stealth.capture.help"), defaultValue: formatShortcut(DEFAULT_CAPTURE_SHORTCUT) }}
        >
          <ShortcutButton value={captureShortcut} defaultValue={DEFAULT_CAPTURE_SHORTCUT} onChange={setCaptureShortcut} others={captureTaken} />
        </SettingRow>
      )}
    </>
  );
}

/**
 * Settings → General: stealth mode ("Invisible when you share your screen"). Its shortcut, the Assist
 * shortcut and the capture shortcut are on the Shortcut keys page (StealthShortcutRows).
 */
export function StealthSettings() {
  const t = useT("settings");
  const stealthMode = useConfigStore((s) => s.stealthMode);
  const setStealthMode = useConfigStore((s) => s.setStealthMode);
  const [support, setSupport] = useState<StealthSupport | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getStealthSupport().then(setSupport).catch(() => setSupport(null));
  }, []);

  const unsupported = support?.supported === false;
  const supportNote = support?.note ? (support.note_code ? backendTextNow({ code: support.note_code, params: {}, message: support.note }) : support.note) : null;

  const toggle = async () => {
    setBusy(true);
    try {
      await setStealthMode(!stealthMode);
    } catch (e) {
      showToast(t("stealth.toggleFailed", { error: e instanceof Error ? e.message : String(e) }), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsSection>
      <SettingRow
        label={t("stealth.hide.label")}
        description={t("stealth.hide.description")}
        help={{ term: "hideFromScreenShare", body: t("stealth.hide.help"), defaultValue: t("common:off") }}
        disabledReason={unsupported ? supportNote ?? t("stealth.hide.unsupported") : undefined}
      >
        <Switch checked={stealthMode} onChange={() => void toggle()} disabled={busy || unsupported} aria-label={t("stealth.hide.label")} />
      </SettingRow>

      {supportNote && !unsupported && <p className="ui-body text-muted-foreground">{supportNote}</p>}
    </SettingsSection>
  );
}
