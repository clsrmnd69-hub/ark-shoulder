// Which answer providers read a picture sent with the question. On its own, so the settings
// stores can ask without loading the screen-reading code.

/** The answer providers that read an image sent with the question. */
export const SCREEN_READING_PROVIDERS = ["anthropic", "gemini"] as const;

export function screenReadingWorks(provider: string): boolean {
  return (SCREEN_READING_PROVIDERS as readonly string[]).includes(provider);
}
