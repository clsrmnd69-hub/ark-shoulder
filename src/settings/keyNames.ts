// Key names as the keyboard of the reader's language prints them ("Ctrl+Maiusc+Spazio" in Italian), for showing
// a shortcut. The saved shortcut never changes: only its label does.
import i18n from "../i18n";

/** The keys that have a name of their own in some languages; any other key is shown as it is. */
const NAMED = new Set(["Space", "Shift", "Enter", "Delete", "Escape", "Up", "Down", "Left", "Right", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

/** "Ctrl+Shift+Space" → "Ctrl+Maiusc+Spazio" (Italian). Splits on "+" but keeps a "+" key ("Ctrl++"). */
export function localizeKeys(keys: string): string {
  if (!keys) return keys;
  const parts = keys.split(/\+(?!$)/);
  return parts.map((p) => (NAMED.has(p) ? i18n.t(`settings:keys.${p}`, { defaultValue: p }) : p)).join("+");
}
