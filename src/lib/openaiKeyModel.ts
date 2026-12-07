import type { ModelInfo } from "./types";

// Models an OpenAI key lists that are not for a live answer: code agents, audio,
// images, embeddings, search, the slow "pro" and research tiers, old completions.
const NOT_FOR_ANSWERS =
  /(nano|codex|audio|realtime|image|embed|tts|transcribe|whisper|search|moderation|oss|dall|instruct|research|preview|chat|-pro\b)/i;

// Fast models from before gpt-5, best first: used when the key has no gpt-5 mini.
const OLDER_FAST = ["gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini", "gpt-4o"];

function version(id: string): number {
  const m = /^gpt-(\d+)(?:\.(\d+))?/i.exec(id);
  if (!m) return -1;
  return Number(m[1]) * 1000 + Number(m[2] ?? 0);
}

// Newest first; the plain name before its dated snapshots.
function newest(ids: string[]): string | undefined {
  return [...ids].sort((a, b) => version(b) - version(a) || a.length - b.length)[0];
}

/**
 * The model used with an OpenAI key when the person has not picked one, so nobody
 * has to choose among names: an answer in a live meeting is waited for, so the
 * newest "mini" of gpt-5 or later (quick to start, cheap per use), else a fast
 * older model, else the newest full model, else the first of the list.
 */
export function pickOpenAiKeyModel(models: ModelInfo[]): string | null {
  if (models.length === 0) return null;
  const ids = models.map((m) => m.id).filter((id) => !NOT_FOR_ANSWERS.test(id));
  const modern = ids.filter((id) => version(id) >= 5000);
  const mini = newest(modern.filter((id) => /-mini\b/i.test(id)));
  if (mini) return mini;
  for (const fast of OLDER_FAST) {
    const found = ids.find((id) => id.toLowerCase() === fast);
    if (found) return found;
  }
  return newest(modern) ?? ids.find((id) => version(id) >= 0) ?? models[0].id;
}
