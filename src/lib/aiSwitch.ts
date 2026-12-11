// ARK Shoulder: the service in use (ChatGPT or Gemini) writes the answers AND transcribes the
// meeting. The two always move together: if any step of a switch fails, answers and
// transcription both go back to where they were, so they never end up on two services.
import { useConfigStore } from "../stores/configStore";
import type { LLMProviderType, STTProviderType } from "./types";

/** Credential-store slot of the Gemini model used for transcription (read by the backend). */
export const GEMINI_STT_MODEL_KEY = "gemini_stt_model";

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

/**
 * Answers on `llm` (with `options.model`) and transcription on `engine`, together. On any
 * failure the provider, its model and the transcription of both sides are put back as they
 * were, then the error is thrown again.
 */
export async function switchTogether(
  llm: LLMProviderType,
  options: { model: string; providerConfig?: string },
  engine: STTProviderType,
): Promise<void> {
  const before = useConfigStore.getState();
  const prev = {
    llmProvider: before.llmProvider,
    llmModel: before.llmModel,
    meetingAudioConfig: before.meetingAudioConfig,
    sttProvider: before.sttProvider,
  };
  try {
    await before.activateLLMProvider(llm, options);
    setMeetingTranscription(engine);
  } catch (e) {
    const now = useConfigStore.getState();
    if (now.llmProvider !== prev.llmProvider || now.llmModel !== prev.llmModel) {
      await now
        .activateLLMProvider(prev.llmProvider, { model: prev.llmModel })
        .catch((err) => console.warn("[aiSwitch] could not put the previous AI back:", err));
    }
    const after = useConfigStore.getState();
    if (prev.meetingAudioConfig && after.meetingAudioConfig !== prev.meetingAudioConfig) {
      after.setMeetingAudioConfig(prev.meetingAudioConfig);
    }
    if (after.sttProvider !== prev.sttProvider) after.setSTTProvider(prev.sttProvider);
    throw e;
  }
}
