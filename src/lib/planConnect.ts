// ARK Shoulder: the plain path "connect ChatGPT and you are done", shared by the first run and the
// three steps of the main screen. After "Accedi con ChatGPT" the plan becomes the AI in use with its
// best model, so the person never picks a provider or a model.
import { useCallback, useEffect, useRef, useState } from "react";
import { listModels } from "./ipc";
import { pickChatGptModel } from "./chatgptModel";
import { siwcStatus } from "./siwc";
import { useConfigStore } from "../stores/configStore";
import type { ModelInfo } from "./types";

const PLAN = "chatgpt_plan" as const;
const PLAN_CONFIG = JSON.stringify({ provider_type: PLAN });

/** The sign-in worked but the account gave no model to use: ChatGPT is NOT the AI in use, and the screen has to say so. */
export class ChatGptNoModelError extends Error {
  constructor() {
    super("chatgpt_plan: no model to use");
    this.name = "ChatGptNoModelError";
  }
}

/**
 * Makes the ChatGPT plan the AI in use, with the newest full model of the account.
 * Returns the account's models and the one chosen. Throws when the list cannot be read
 * or has nothing to use (`ChatGptNoModelError`): the caller shows it with "Try again".
 */
export async function activateChatGptPlan(): Promise<{ models: ModelInfo[]; model: string }> {
  const models = await listModels(PLAN_CONFIG);
  const model = pickChatGptModel(models);
  if (!model) throw new ChatGptNoModelError();
  await useConfigStore.getState().activateLLMProvider(PLAN, { model, providerConfig: PLAN_CONFIG });
  return { models, model };
}

/**
 * "Make ChatGPT the AI in use" for a screen: `connect` runs it, and `failed` stays true after a
 * failure (until the next try), so the screen keeps saying what happened, with "Try again".
 */
export function useChatGptPlanConnect(onSettled?: () => void): { connect: () => Promise<boolean>; connecting: boolean; failed: boolean } {
  const [connecting, setConnecting] = useState(false);
  const [failed, setFailed] = useState(false);
  const settled = useRef(onSettled);
  settled.current = onSettled;
  const busy = useRef(false);
  const connect = useCallback(async () => {
    // One at a time: a second call while the first runs changes nothing.
    if (busy.current) return false;
    busy.current = true;
    setConnecting(true);
    setFailed(false);
    try {
      await activateChatGptPlan();
      return true;
    } catch (e) {
      console.warn("[planConnect] ChatGPT could not be made the AI in use:", e);
      setFailed(true);
      return false;
    } finally {
      busy.current = false;
      setConnecting(false);
      settled.current?.();
    }
  }, []);
  return { connect, connecting, failed };
}

/**
 * Who writes the answers right now, in the three words the main screen needs:
 * "chatgpt" (the OpenAI key in use), "gemini" (the Google key in use), "other" (another AI was set up in Settings),
 * "missing" (nothing usable yet), "checking" (not known yet).
 */
export type AiConnection = "checking" | "chatgpt" | "gemini" | "other" | "missing";

export function useAiConnection(): { state: AiConnection; account: string | null; signedIn: boolean; refresh: () => void } {
  const llmProvider = useConfigStore((s) => s.llmProvider);
  const llmModel = useConfigStore((s) => s.llmModel);
  const [plan, setPlan] = useState<{ signedIn: boolean; account: string | null } | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    siwcStatus()
      .then((s) => alive && setPlan({ signedIn: !!s?.signed_in, account: s?.account ?? null }))
      .catch(() => alive && setPlan({ signedIn: false, account: null }));
    return () => {
      alive = false;
    };
  }, [tick, llmProvider]);

  const refresh = useCallback(() => setTick((n) => n + 1), []);
  let state: AiConnection;
  // ARK Shoulder: "ChatGPT" is the OpenAI key of "Collega ChatGPT" (it also transcribes). The plan sign-in
  // alone cannot transcribe, so it does not count as connected.
  if (llmProvider === "openai") state = llmModel ? "chatgpt" : "missing";
  // Gemini is ChatGPT's equal: its Google key also transcribes.
  else if (llmProvider === "gemini") state = llmModel ? "gemini" : "missing";
  else if (llmProvider === PLAN) state = plan === null ? "checking" : "missing";
  // Another AI counts as set up once a model was chosen for it (a fresh install has none).
  else state = llmModel ? "other" : plan === null ? "checking" : "missing";
  return { state, account: plan?.account ?? null, signedIn: !!plan?.signedIn, refresh };
}
