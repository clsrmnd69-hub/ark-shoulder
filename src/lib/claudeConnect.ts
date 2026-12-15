// ARK Shoulder: Claude (Anthropic), a third choice next to ChatGPT and Gemini. Claude writes
// the answers; Anthropic has no speech-to-text, so the meeting keeps being transcribed by the
// service whose key is already on this PC (OpenAI first, then Gemini). Without one of those
// keys Claude cannot be used: nothing changes and the person is told why.
import { getApiKey, hasApiKey, listModels, storeApiKey } from "./ipc";
import { classifyOpenAiError, OPENAI_STT, type OpenAiKeyProblem } from "./openaiConnect";
import { switchTogether } from "./aiSwitch";
import type { ModelInfo, STTProviderType } from "./types";

export const CLAUDE_LLM = "anthropic" as const;

export type ClaudeKeyProblem = OpenAiKeyProblem | "noTranscription";

export class ClaudeKeyError extends Error {
  constructor(public problem: ClaudeKeyProblem, detail = "") {
    super(`claude key: ${problem}${detail ? ` (${detail})` : ""}`);
    this.name = "ClaudeKeyError";
  }
}

function version(id: string): number {
  const m = /claude-(?:[a-z]+-)?(\d+)(?:[-.](\d))?/i.exec(id);
  return m ? parseFloat(`${m[1]}.${m[2] ?? 0}`) : 0;
}

/** Live answers need speed: the newest Sonnet, then the newest Haiku, then whatever is there. */
export function pickClaudeModel(models: ModelInfo[]): string | null {
  const ids = models.map((m) => m.id).filter((id) => /^claude-/i.test(id) && !/\d{8}$/.test(id));
  const all = ids.length > 0 ? ids : models.map((m) => m.id).filter((id) => /^claude-/i.test(id));
  const byNewest = (a: string, b: string) => version(b) - version(a) || a.length - b.length;
  const sonnet = all.filter((id) => /sonnet/i.test(id)).sort(byNewest);
  if (sonnet[0]) return sonnet[0];
  const haiku = all.filter((id) => /haiku/i.test(id)).sort(byNewest);
  if (haiku[0]) return haiku[0];
  return all.sort(byNewest)[0] ?? null;
}

/** Anthropic answers a wrong key with 401 authentication_error. */
export function classifyClaudeError(e: unknown): OpenAiKeyProblem {
  if (/authentication_error|invalid x-api-key|\(401|\(403/i.test(String(e))) return "invalid";
  if (/credit balance|billing/i.test(String(e))) return "noCredit";
  return classifyOpenAiError(e);
}

/** Which engine transcribes the meeting while Claude answers: OpenAI, then Gemini; null = none. */
export async function claudeTranscription(): Promise<STTProviderType | null> {
  if (await hasApiKey(OPENAI_STT).catch(() => false)) return OPENAI_STT;
  if (await hasApiKey("openai").catch(() => false)) return OPENAI_STT;
  if (await hasApiKey("gemini").catch(() => false)) return "gemini_stt";
  return null;
}

/** Copies the OpenAI key under the transcription name when only the answers slot has it. */
async function ensureOpenAiStt(engine: STTProviderType): Promise<void> {
  if (engine !== OPENAI_STT || (await hasApiKey(OPENAI_STT).catch(() => false))) return;
  const k = await getApiKey("openai").catch(() => null);
  if (k) await storeApiKey(OPENAI_STT, k);
}

/** Switches to Claude for the answers with `key`, keeping the transcription on a saved service. */
export async function useClaude(key: string, providerConfig?: string, keepModel?: string | null): Promise<{ model: string }> {
  const engine = await claudeTranscription();
  if (!engine) throw new ClaudeKeyError("noTranscription");
  const config = providerConfig ?? JSON.stringify({ provider_type: CLAUDE_LLM, api_key: key });
  let models: ModelInfo[];
  try {
    models = await listModels(config);
  } catch (e) {
    throw new ClaudeKeyError(classifyClaudeError(e), String(e));
  }
  const ids = new Set(models.map((m) => m.id));
  const model = keepModel && ids.has(keepModel) ? keepModel : pickClaudeModel(models);
  if (!model) throw new ClaudeKeyError("noModel");
  await ensureOpenAiStt(engine);
  await switchTogether(CLAUDE_LLM, { model, providerConfig: config }, engine);
  return { model };
}

/** Checks the key with Anthropic first; only then saves it and makes Claude write the answers. */
export async function connectClaudeKey(rawKey: string): Promise<{ model: string }> {
  const key = rawKey.trim();
  if (!key) throw new ClaudeKeyError("empty");
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) throw new ClaudeKeyError("format");
  if (!(await claudeTranscription())) throw new ClaudeKeyError("noTranscription");
  const providerConfig = JSON.stringify({ provider_type: CLAUDE_LLM, api_key: key });
  let models: ModelInfo[];
  try {
    models = await listModels(providerConfig);
  } catch (e) {
    throw new ClaudeKeyError(classifyClaudeError(e), String(e));
  }
  if (!pickClaudeModel(models)) throw new ClaudeKeyError("noModel");
  await storeApiKey(CLAUDE_LLM, key);
  return useClaude(key, providerConfig);
}

