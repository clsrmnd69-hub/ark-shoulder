import { useCallback, useEffect, useState } from "react";
import { showToast } from "../stores/toastStore";
import { useT } from "../i18n";
import { acceleratorFromEvent, formatShortcut, normalizeAccelerator, reservedShortcutAction } from "../lib/shortcutLabel";
import { localizeKeys } from "./keyNames";

interface ShortcutButtonProps {
  value: string;
  defaultValue: string;
  onChange: (accelerator: string) => void;
  /** Other user shortcuts this one must not take, with the action each belongs to. */
  others?: Record<string, string>;
}

/**
 * A rebindable global shortcut: click, then the next Ctrl/Cmd/Alt combination
 * becomes the shortcut; Esc cancels. Always used inside a SettingRow, which gives it its help.
 */
export function ShortcutButton({ value, defaultValue, onChange, others = {} }: ShortcutButtonProps) {
  const t = useT("settings");
  const [recording, setRecording] = useState(false);

  /** The action that already uses `accel`, if any (a built-in shortcut or another binding). */
  const takenBy = useCallback(
    (accel: string) =>
      reservedShortcutAction(accel) ??
      Object.entries(others).find(([other]) => normalizeAccelerator(other) === normalizeAccelerator(accel))?.[1],
    [others],
  );

  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecording(false);
        return;
      }
      const accel = acceleratorFromEvent(e);
      if (!accel) return;
      const taken = takenBy(accel);
      if (taken) {
        // Keep listening: the current binding (and the other action) stay as they are.
        showToast(t("shortcut.alreadyUsed", { keys: localizeKeys(formatShortcut(accel)), action: taken }), "error");
        return;
      }
      onChange(accel);
      setRecording(false);
      showToast(t("shortcut.set", { keys: localizeKeys(formatShortcut(accel)) }), "success");
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [recording, onChange, takenBy, t]);

  return (
    <div className="flex items-center gap-2">
      {value !== defaultValue && !recording && (
        <button
          type="button"
          onClick={() => {
            // Same rule as recording: the default may be in use by another action by now.
            const taken = takenBy(defaultValue);
            if (taken) {
              showToast(t("shortcut.alreadyUsed", { keys: localizeKeys(formatShortcut(defaultValue)), action: taken }), "error");
              return;
            }
            onChange(defaultValue);
          }}
          className="ui-focus cursor-pointer rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {t("shortcut.reset")}
        </button>
      )}
      <button
        type="button"
        onClick={() => setRecording((r) => !r)}
        aria-label={recording ? t("shortcut.recordingLabel") : t("shortcut.changeLabel", { keys: localizeKeys(formatShortcut(value)) })}
        className="ui-focus inline-flex cursor-pointer items-center gap-2 rounded-lg"
      >
        {recording ? (
          <span className="block rounded-lg bg-primary/15 px-2.5 py-1 text-sm text-primary ring-1 ring-primary/30">{t("shortcut.pressKeys")}</span>
        ) : (
          <>
            <kbd className="block rounded-lg border border-border bg-secondary px-2.5 py-1 font-mono text-sm text-foreground">{localizeKeys(formatShortcut(value))}</kbd>
            <span className="rounded-lg border border-border/60 px-2.5 py-1 text-sm text-foreground hover:bg-accent">{t("hotkeys.change")}</span>
          </>
        )}
      </button>
    </div>
  );
}
