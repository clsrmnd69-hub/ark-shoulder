import { useState, useCallback, useEffect } from "react";
import { useConfigStore } from "../stores/configStore";
import { Switch } from "../ui/Switch";
import { showToast } from "../stores/toastStore";
import type { HotkeyConfig } from "../lib/types";
import {
  DEFAULT_HOTKEYS,
  HOTKEY_ACTIONS,
  OVERLAY_SINGLE_KEYS,
  hotkeyConflict,
  hotkeyFromEvent,
} from "../lib/hotkeys";
import { formatShortcut, screenCaptureSupported } from "../lib/shortcutLabel";
import { RotateCcw } from "lucide-react";
import { useT } from "../i18n";
import { Button, SettingRow, Tooltip } from "../ui";
import { SettingsSection } from "./SettingsSection";
import { StealthShortcutRows } from "./StealthSettings";
import { localizeKeys } from "./keyNames";

const MODIFIER_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/;

/** The words for an in-app action: its catalog text, or the name the code gives it. */
function useActionName() {
  const t = useT("settings");
  return (id: string, fallback: string) => t(`hotkeys.names.${id}`, { defaultValue: fallback });
}

export function HotkeySettings() {
  const t = useT("settings");
  const name = useActionName();
  const hotkeys = useConfigStore((s) => s.hotkeys);
  const setHotkeys = useConfigStore((s) => s.setHotkeys);
  const assistShortcut = useConfigStore((s) => s.assistShortcut);
  const captureShortcut = useConfigStore((s) => s.captureShortcut);
  const stealthShortcut = useConfigStore((s) => s.stealthShortcut);
  const globalShortcutsOff = useConfigStore((s) => s.globalShortcutsOff);
  const setGlobalShortcutOn = useConfigStore((s) => s.setGlobalShortcutOn);
  // No capture shortcut where capturing isn't supported: don't list it or treat its key as taken.
  const captureSupported = screenCaptureSupported();

  const [editingKey, setEditingKey] = useState<keyof HotkeyConfig | null>(null);

  const actionLabel = useCallback(
    (id: string) => name(id, HOTKEY_ACTIONS.find((a) => a.id === id)?.label ?? id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t],
  );

  // When a row is clicked for rebinding, listen for the next key combo
  useEffect(() => {
    if (!editingKey) return;
    const label = actionLabel(editingKey);

    const handler = (e: KeyboardEvent) => {
      // Tab can't be a hotkey and must keep moving focus: stop recording, leave the key alone.
      if (e.code === "Tab") {
        setEditingKey(null);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return; // a held key (e.g. the Enter that opened this) is not a choice
      if (e.code === "Escape") {
        setEditingKey(null);
        return;
      }
      if (MODIFIER_CODES.test(e.code)) return; // keep waiting for the real key

      const combo = hotkeyFromEvent(e);
      if (!combo) {
        showToast(t("hotkeys.badKey"), "error");
        return;
      }
      const taken = hotkeyConflict(combo, editingKey, hotkeys, {
        [assistShortcut]: t("hotkeys.names.assistAnyApp"),
        ...(captureSupported ? { [captureShortcut]: t("hotkeys.names.capture") } : {}),
        [stealthShortcut]: t("hotkeys.names.stealth"),
      });
      if (taken) {
        // Keep listening: the current binding stays as it is.
        showToast(t("hotkeys.alreadyUsed", { keys: combo, action: taken }), "error");
        return;
      }
      setHotkeys({ ...hotkeys, [editingKey]: combo });
      setEditingKey(null);
      showToast(t("hotkeys.nowIs", { action: label, keys: combo }), "success");
    };

    window.addEventListener("keydown", handler, { capture: true });
    return () => window.removeEventListener("keydown", handler, { capture: true });
  }, [editingKey, hotkeys, setHotkeys, assistShortcut, captureShortcut, captureSupported, stealthShortcut, t, actionLabel]);

  const handleResetDefaults = useCallback(() => {
    setHotkeys(DEFAULT_HOTKEYS);
    setEditingKey(null);
    showToast(t("hotkeys.resetDone"), "info");
  }, [setHotkeys, t]);

  // `global`: a system-wide key NexQ takes from every app, so it has a switch to give it back.
  const fixed: ReadonlyArray<{ id: string; keys: string; action: string; help: string; global?: string }> = [
    { id: "startEnd", keys: formatShortcut("CmdOrCtrl+M"), action: t("hotkeys.other.startEnd"), help: t("hotkeys.other.startEndHelp", { keys: formatShortcut("CmdOrCtrl+M") }), global: "CmdOrCtrl+M" },
    { id: "switchView", keys: formatShortcut("CmdOrCtrl+B"), action: t("hotkeys.other.switchView"), help: t("hotkeys.other.switchViewHelp", { keys: formatShortcut("CmdOrCtrl+B") }), global: "CmdOrCtrl+B" },
    { id: "settings", keys: formatShortcut("CmdOrCtrl+,"), action: t("hotkeys.other.settings"), help: t("hotkeys.other.settingsHelp", { keys: formatShortcut("CmdOrCtrl+,") }), global: "CmdOrCtrl+," },
    ...OVERLAY_SINGLE_KEYS.map((k) => ({
      id: k.id,
      keys: k.key,
      action: t("hotkeys.other.where", { action: name(k.id, k.label), where: t(`hotkeys.where.${k.id}`, { defaultValue: k.where }) }),
      help: t(`hotkeys.other.${k.id}Help`, { defaultValue: "" }),
    })),
  ];

  return (
    <div className="space-y-6">
      <SettingsSection
        title={t("hotkeys.title")}
        description={t("hotkeys.description")}
        action={
          <Tooltip content={t("hotkeys.reset.help")}>
            <Button size="sm" onClick={handleResetDefaults} aria-label={t("hotkeys.reset.aria")}>
              <RotateCcw className="h-3 w-3" aria-hidden />
              {t("hotkeys.reset.label")}
            </Button>
          </Tooltip>
        }
      >
        {/* Announces the recording state to screen readers (the region exists before its text changes). */}
        <p role="status" aria-live="polite" className="sr-only">
          {editingKey ? t("hotkeys.pressFor", { action: actionLabel(editingKey) }) : ""}
        </p>

        {HOTKEY_ACTIONS.map(({ id: action }) => {
          const isEditing = editingKey === action;
          const binding = hotkeys[action] || DEFAULT_HOTKEYS[action];
          const label = actionLabel(action);
          return (
            <SettingRow
              key={action}
              label={label}
              description={t(`hotkeys.actions.${action}.description`)}
              help={{ body: t(`hotkeys.actions.${action}.help`), defaultValue: localizeKeys(DEFAULT_HOTKEYS[action]) }}
            >
              <span className="inline-flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingKey(action)}
                  aria-label={t("hotkeys.changeFor", { action: label, keys: localizeKeys(binding) })}
                  className="ui-focus inline-flex cursor-pointer items-center gap-2 rounded-lg"
                >
                  {isEditing ? (
                    <span className="block animate-pulse rounded-lg bg-primary/20 px-2.5 py-1 text-sm text-primary">{t("hotkeys.pressKey")}</span>
                  ) : (
                    <>
                      <kbd className="block min-w-[2.25rem] rounded-lg border border-border bg-secondary px-2.5 py-1 text-center font-mono text-sm text-foreground">{localizeKeys(binding)}</kbd>
                      <span className="rounded-lg border border-border/60 px-2.5 py-1 text-sm text-foreground hover:bg-accent">{t("hotkeys.change")}</span>
                    </>
                  )}
                </button>
                {isEditing && (
                  <Button size="sm" variant="ghost" onClick={() => setEditingKey(null)}>
                    {t("hotkeys.cancel")}
                  </Button>
                )}
              </span>
            </SettingRow>
          );
        })}
      </SettingsSection>

      <SettingsSection title={t("hotkeys.anyApp.title")} description={t("hotkeys.anyApp.description")}>
        <StealthShortcutRows />
      </SettingsSection>

      <SettingsSection title={t("hotkeys.other.title")} description={t("hotkeys.other.description")}>
        {fixed.map(({ id, keys, action, help, global }) => {
          const on = !global || !globalShortcutsOff.includes(global);
          return (
            <SettingRow
              key={id}
              label={action}
              help={{ body: help || t("hotkeys.other.fixedHelp") }}
              // A key that is off is struck through: it no longer belongs to NexQ.
              className={on ? undefined : "[&_label]:text-muted-foreground [&_label]:line-through"}
            >
              <span className="inline-flex items-center gap-3">
                <kbd className={`rounded-lg border border-border bg-secondary px-2.5 py-1 font-mono text-sm ${on ? "text-foreground" : "text-muted-foreground line-through"}`}>{localizeKeys(keys)}</kbd>
                {global && (
                  <Tooltip content={help}>
                    <span className="inline-flex items-center gap-2">
                      <Switch checked={on} onChange={(v) => setGlobalShortcutOn(global, v)} aria-label={t("hotkeys.other.switchAria", { keys: localizeKeys(keys) })} />
                      <span className="ui-body text-muted-foreground">{on ? t("hotkeys.other.on") : t("hotkeys.other.off")}</span>
                    </span>
                  </Tooltip>
                )}
              </span>
            </SettingRow>
          );
        })}
      </SettingsSection>

      <p className="ui-body text-muted-foreground">{t("hotkeys.footer")}</p>
    </div>
  );
}
