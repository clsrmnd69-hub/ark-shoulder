// Key names as the keyboard of the reader's language prints them ("Ctrl+Maiusc+Spazio" in Italian), for showing
// a shortcut. The saved shortcut never changes: only its label does. The words live in the core catalog
// (common:keys) and formatShortcut already uses them; this is the same function under its old address.
export { localizeKeys } from "../lib/shortcutLabel";
