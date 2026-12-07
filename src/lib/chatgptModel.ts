import type { ModelInfo } from "./types";

// Models of the ChatGPT catalog that are not for a live answer: small/fast
// variants, code agents, audio, images, embeddings, search.
const NOT_FOR_ANSWERS = /(mini|nano|codex|audio|realtime|image|embed|tts|transcribe|whisper|search|moderation|oss|dall)/i;

function version(id: string): number {
  const m = /gpt-(\d+)(?:\.(\d+))?/i.exec(id);
  if (!m) return -1;
  return Number(m[1]) * 1000 + Number(m[2] ?? 0);
}

/**
 * The model used right after "Accedi con ChatGPT", so the user never has to
 * pick one: the newest full GPT model of the account. The catalog is the
 * account's own list, so when nothing matches its first entry is used.
 */
export function pickChatGptModel(models: ModelInfo[]): string | null {
  if (models.length === 0) return null;
  const candidates = models.filter((m) => !NOT_FOR_ANSWERS.test(m.id) && version(m.id) >= 0);
  if (candidates.length === 0) return models[0].id;
  return [...candidates].sort((a, b) => version(b.id) - version(a.id) || a.id.length - b.id.length)[0].id;
}
