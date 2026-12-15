// ARK Shoulder: ChatGPT (OpenAI) and Gemini (Google) are two equal choices. The chosen one
// writes the answers AND transcribes the meeting, with its one key. Switching is symmetric:
// the saved key is checked first, and only when it works does the app move over (answers and
// transcription together). A key that no longer works leaves the provider in use untouched.
import { getApiKey, hasApiKey, listModels, storeApiKey } from "./ipc";
import { classifyOpenAiError, OPENAI_LLM, OPENAI_STT, OpenAiKeyError, pickOpenAiModel, type OpenAiKeyProblem } from "./openaiConnect";
import { GEMINI_LLM, GeminiKeyError, pickGeminiModel } from "./geminiConnect";
import { GEMINI_STT_MODEL_KEY, switchTogether } from "./aiSwitch";
import { CLAUDE_LLM, ClaudeKeyError, useClaude } from "./claudeConnect";
import { useConfigStore } from "../stores/configStore";
import type { ModelInfo, STTProviderType } from "./types";

/** The two services the person chooses between. */
export type AiService = "chatgpt" | "gemini" | "claude";
export const AI_SERVICES: readonly AiService[] = ["chatgpt", "gemini", "claude"];

/** The answers engine of each service. */
export const SERVICE_LLM: Record<AiService, typeof OPENAI_LLM | typeof GEMINI_LLM | typeof CLAUDE_LLM> = { chatgpt: OPENAI_LLM, gemini: GEMINI_LLM, claude: CLAUDE_LLM };
/** The transcription engine of each service (same key). */
export const SERVICE_STT: Record<Exclude<AiService, "claude">, STTProviderType> = { chatgpt: OPENAI_STT, gemini: "gemini_stt" };
/** Brand names, the same in every language. */
export const SERVICE_NAME: Record<AiService, string> = { chatgpt: "ChatGPT", gemini: "Gemini", claude: "Claude" };
export const SERVICE_MAKER: Record<AiService, string> = { chatgpt: "OpenAI", gemini: "Google", claude: "Anthropic" };

/** The service writing the answers now (a model chosen), or null (none of the two, or not set up). */
export function serviceInUse(llmProvider: string, llmModel: string | null | undefined): AiService | null {
  if (!llmModel) return null;
  if (llmProvider === OPENAI_LLM) return "chatgpt";
  if (llmProvider === GEMINI_LLM) return "gemini";
  if (llmProvider === CLAUDE_LLM) return "claude";
  return null;
}

/** A key for `service` is saved on this PC. */
export async function hasSavedKey(service: AiService): Promise<boolean> {
  return hasApiKey(SERVICE_LLM[service]).catch(() => false);
}

/** Why a saved key could not be used: the usual causes, or no key saved at all. */
export type SwitchProblem = OpenAiKeyProblem | "notSaved" | "noTranscription";

export class SwitchError extends Error {
  constructor(public service: AiService, public problem: SwitchProblem, detail = "") {
    super(`switch to ${service}: ${problem}${detail ? ` (${detail})` : ""}`);
    this.name = "SwitchError";
  }
}

function pick(service: Exclude<AiService, "claude">, models: ModelInfo[]): string | null {
  return service === "chatgpt" ? pickOpenAiModel(models) : pickGeminiModel(models);
}

function classify(service: AiService, e: unknown): OpenAiKeyProblem {
  if (service === "gemini" && /api_key_invalid|api key not valid/i.test(String(e))) return "invalid";
  return classifyOpenAiError(e);
}

/**
 * Makes `service` the one in use with the key already saved: answers and transcription together.
 * The key is checked with its service first; on any problem nothing changes and `SwitchError` says why.
 */
export async function activateSavedService(service: AiService): Promise<{ model: string }> {
  const llm = SERVICE_LLM[service];
  const key = await getApiKey(llm).catch(() => null);
  if (!key) throw new SwitchError(service, "notSaved");
  if (service === "claude") {
    const last = useConfigStore.getState().lastModelByProvider?.[llm];
    try {
      return await useClaude(key, undefined, last);
    } catch (e) {
      if (e instanceof ClaudeKeyError) throw new SwitchError(service, e.problem, e.message);
      throw e;
    }
  }
  let models: ModelInfo[];
  try {
    models = await listModels(JSON.stringify({ provider_type: llm, api_key: key }));
  } catch (e) {
    throw new SwitchError(service, classify(service, e), String(e));
  }
  const picked = pick(service as Exclude<AiService, "claude">, models);
  const last = useConfigStore.getState().lastModelByProvider?.[llm];
  const ids = new Set(models.map((m) => m.id.replace(/^models\//, "")));
  const model = last && ids.has(last) ? last : picked;
  if (!model) throw new SwitchError(service, "noModel");
  // ChatGPT transcribes with the same OpenAI key, kept under the transcription engine's name too.
  if (service === "chatgpt" && !(await hasApiKey(OPENAI_STT).catch(() => false))) await storeApiKey(OPENAI_STT, key);
  // Gemini transcribes with the flash model picked for it (the backend reads it from the store).
  if (service === "gemini" && picked) await storeApiKey(GEMINI_STT_MODEL_KEY, picked).catch(() => {});
  // Answers and transcription move together, or neither does.
  await switchTogether(llm, { model }, SERVICE_STT[service as Exclude<AiService, "claude">]);
  return { model };
}

/** ChatGPT for answers and transcription, with the saved OpenAI key. */
export const activateChatGpt = () => activateSavedService("chatgpt");
/** Gemini for answers and transcription, with the saved Google key. */
export const activateGemini = () => activateSavedService("gemini");

/** The cause of any connect or switch failure, for the message under the key. */
export function problemOf(e: unknown): SwitchProblem {
  if (e instanceof SwitchError || e instanceof OpenAiKeyError || e instanceof GeminiKeyError || e instanceof ClaudeKeyError) return e.problem;
  return "unknown";
}
