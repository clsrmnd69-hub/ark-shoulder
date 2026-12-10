// ARK Shoulder: Gemini as an optional engine, switched on with a Google key.
// ChatGPT (OpenAI) stays the engine of the first run. With Gemini on, the same Google key
// writes the answers and transcribes the meeting (one key, one provider); one click goes
// back to ChatGPT (answers and transcription) with the OpenAI key already saved.
import { hasApiKey, listModels, storeApiKey } from "./ipc";
import { classifyOpenAiError, OPENAI_LLM, type OpenAiKeyProblem } from "./openaiConnect";
import { useConfigStore } from "../stores/configStore";
import type { ModelInfo, STTProviderType } from "./types";

/** Both sides of the meeting transcribed by `engine` (the backend reads its key from the store). */
export function setMeetingTranscription(engine: STTProviderType): void {
  const store = useConfigStore.getState();
  const cfg = store.meetingAudioConfig;
  if (cfg && (cfg.you?.stt_provider !== engine || cfg.them?.stt_provider !== engine)) {
    store.setMeetingAudioConfig({
      ...cfg,
      you: { ...cfg.you, stt_provider: engine, local_model_id: undefined },
      them: { ...cfg.them, stt_provider: engine, local_model_id: undefined },
      preset_name: null,
    });
  }
  if (store.sttProvider !== engine) store.setSTTProvider(engine);
}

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

/** Checks the key with Google, saves it and makes Gemini write the answers. */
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
  await useConfigStore.getState().activateLLMProvider(GEMINI_LLM, { model, providerConfig });
  setMeetingTranscription("gemini_stt");
  return { model };
}

/** Gemini already saved: use it again with the last model. */
export async function useSavedGemini(): Promise<boolean> {
  if (!(await hasApiKey(GEMINI_LLM).catch(() => false))) return false;
  await useConfigStore.getState().activateLLMProvider(GEMINI_LLM);
  setMeetingTranscription("gemini_stt");
  return true;
}

/** Back to ChatGPT with the OpenAI key already saved (and its last model). */
export async function backToChatGpt(): Promise<boolean> {
  if (!(await hasApiKey(OPENAI_LLM).catch(() => false))) return false;
  await useConfigStore.getState().activateLLMProvider(OPENAI_LLM);
  setMeetingTranscription("whisper_api");
  return true;
}
