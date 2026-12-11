// ARK Shoulder: Gemini (Google), one of the two equal choices next to ChatGPT (OpenAI).
// With Gemini, the same Google key writes the answers and transcribes the meeting (one key,
// one provider). Switching between the two with a saved key: lib/providerSwitch.ts.
import { listModels, storeApiKey } from "./ipc";
import { classifyOpenAiError, type OpenAiKeyProblem } from "./openaiConnect";
import { GEMINI_STT_MODEL_KEY, setMeetingTranscription, switchTogether } from "./aiSwitch";
import type { ModelInfo } from "./types";

export { setMeetingTranscription };

export const GEMINI_LLM = "gemini" as const;

export class GeminiKeyError extends Error {
  constructor(public problem: OpenAiKeyProblem, detail = "") {
    super(`gemini key: ${problem}${detail ? ` (${detail})` : ""}`);
    this.name = "GeminiKeyError";
  }
}

/** Not right for a live answer: slow, experimental or not a chat model. */
const NOT_FOR_ANSWERS = /(preview|exp|tts|image|embedding|aqa|vision|live|audio|learnlm|gemma|thinking|pro|-8b|\d{3,}$)/i;

function version(id: string): number {
  const m = /gemini-(\d+(?:\.\d+)?)/i.exec(id);
  return m ? parseFloat(m[1]) : 0;
}

/** The newest stable "flash" model (fast enough for live answers); "lite" only when nothing else. */
export function pickGeminiModel(models: ModelInfo[]): string | null {
  const ids = models.map((m) => m.id.replace(/^models\//, "")).filter((id) => /^gemini-/i.test(id));
  const usable = ids.filter((id) => !NOT_FOR_ANSWERS.test(id));
  const byNewest = (a: string, b: string) => version(b) - version(a) || a.length - b.length;
  const flash = usable.filter((id) => /flash/i.test(id) && !/lite/i.test(id)).sort(byNewest);
  if (flash[0]) return flash[0];
  const lite = usable.filter((id) => /flash/i.test(id)).sort(byNewest);
  if (lite[0]) return lite[0];
  return usable.sort(byNewest)[0] ?? null;
}

/** Checks the key with Google first; only then saves it and makes Gemini write the answers and transcribe. */
export async function connectGeminiKey(rawKey: string): Promise<{ model: string }> {
  const key = rawKey.trim();
  if (!key) throw new GeminiKeyError("empty");
  if (!/^[A-Za-z0-9_-]{30,}$/.test(key)) throw new GeminiKeyError("format");
  const providerConfig = JSON.stringify({ provider_type: GEMINI_LLM, api_key: key });
  let models: ModelInfo[];
  try {
    models = await listModels(providerConfig);
  } catch (e) {
    const p = classifyOpenAiError(e);
    // Google answers a wrong key with 400 API_KEY_INVALID.
    throw new GeminiKeyError(/api_key_invalid|api key not valid/i.test(String(e)) ? "invalid" : p, String(e));
  }
  const model = pickGeminiModel(models);
  if (!model) throw new GeminiKeyError("noModel");
  await storeApiKey(GEMINI_LLM, key);
  // Transcription uses the same flash model (the backend reads it; without it, its own default).
  await storeApiKey(GEMINI_STT_MODEL_KEY, model).catch(() => {});
  await switchTogether(GEMINI_LLM, { model, providerConfig }, "gemini_stt");
  return { model };
}
