// The language of the app's own screens (General > Language). ARK Shoulder: Italian is the default,
// whatever the Windows language; the other languages are opt-in.
import { LANGUAGES } from "../i18n/languages";

/** Every language the app can show: one per folder in src/i18n/locales (read from the language.json files). */
export const UI_LANGUAGES: readonly string[] = LANGUAGES.map((l) => l.code);
export type UiLanguage = string;

export const DEFAULT_UI_LANGUAGE: UiLanguage = "it";

/** A saved value that is not a known language is read as the default (Italian). */
export function normalizeUiLanguage(value: unknown): UiLanguage {
  return typeof value === "string" && UI_LANGUAGES.includes(value) ? value : DEFAULT_UI_LANGUAGE;
}
