// ARK Shoulder: one OpenAI key for everything. The same key transcribes the meeting
// (OpenAI transcription, Italian) and writes the answers (OpenAI's newest full model),
// so the person does one thing only: paste the key. ChatGPT sign-in cannot be used for
// transcription (OpenAI's Sign in with ChatGPT does not cover the transcription API).
import { listModels, storeApiKey } from "./ipc";
import { pickChatGptModel } from "./chatgptModel";
import { useConfigStore } from "../stores/configStore";
import type { MeetingAudioConfig, ModelInfo } from "./types";

/** The transcription engine of ARK Shoulder: OpenAI's transcription API. */
export const OPENAI_STT = "whisper_api" as const;
/** The answers engine of ARK Shoulder when a key is used. */
export const OPENAI_LLM = "openai" as const;

/** Why the key could not be used, in words the person understands. */
export type OpenAiKeyProblem = "empty" | "format" | "invalid" | "noCredit" | "rateLimited" | "offline" | "noModel" | "unknown";

export class OpenAiKeyError extends Error {
  constructor(public problem: OpenAiKeyProblem, detail = "") {
    super(`openai key: ${problem}${detail ? ` (${detail})` : ""}`);
    this.name = "OpenAiKeyError";
  }
}

/** Reads the real cause out of what the connection said. */
export function classifyOpenAiError(raw: unknown): OpenAiKeyProblem {
  const text = (raw instanceof Error ? raw.message : typeof raw === "string" ? raw : JSON.stringify(raw ?? "")).toLowerCase();
  if (/insufficient_quota|billing|credit|quota|payment/.test(text)) return "noCredit";
  if (/401|invalid_api_key|incorrect api key|unauthori[sz]ed|invalid.*key|chiave/.test(text)) return "invalid";
  if (/429|rate.?limit|too many/.test(text)) return "rateLimited";
  if (/network|connect|dns|timed? ?out|timeout|unreachable|offline|resolve|tls|certificate|proxy/.test(text)) return "offline";
  return "unknown";
}

/** Models not right for a live answer through the API (on top of the ChatGPT rules): slow or costly variants. */
const NOT_FOR_API_ANSWERS = /(pro|preview|deep-research|instruct|chat-latest|\d{4}-\d{2}-\d{2})/i;

export function pickOpenAiModel(models: ModelInfo[]): string | null {
  const usable = models.filter((m) => !NOT_FOR_API_ANSWERS.test(m.id));
  return pickChatGptModel(usable.length > 0 ? usable : models);
}

/** Both sides of the meeting transcribed by OpenAI. */
export function openAiAudioConfig(current: MeetingAudioConfig): MeetingAudioConfig {
  return {
    ...current,
    you: { ...current.you, stt_provider: OPENAI_STT, local_model_id: undefined },
    them: { ...current.them, stt_provider: OPENAI_STT, local_model_id: undefined },
    preset_name: null,
  };
}

/**
 * Checks the key with OpenAI, then makes it the engine of both transcription and answers.
 * Throws `OpenAiKeyError` with the real cause when it cannot be used.
 */
export async function connectOpenAiKey(rawKey: string): Promise<{ model: string }> {
  const key = rawKey.trim();
  if (!key) throw new OpenAiKeyError("empty");
  if (!/^sk-[A-Za-z0-9_-]{20,}$/.test(key)) throw new OpenAiKeyError("format");
  const providerConfig = JSON.stringify({ provider_type: OPENAI_LLM, api_key: key });
  let models: ModelInfo[];
  try {
    models = await listModels(providerConfig);
  } catch (e) {
    throw new OpenAiKeyError(classifyOpenAiError(e), String(e));
  }
  const model = pickOpenAiModel(models);
  if (!model) throw new OpenAiKeyError("noModel");
  await storeApiKey(OPENAI_LLM, key);
  await storeApiKey(OPENAI_STT, key);
  const store = useConfigStore.getState();
  await store.activateLLMProvider(OPENAI_LLM, { model, providerConfig });
  const audio = useConfigStore.getState().meetingAudioConfig;
  if (audio) store.setMeetingAudioConfig(openAiAudioConfig(audio));
  store.setSTTProvider(OPENAI_STT);
  return { model };
}
