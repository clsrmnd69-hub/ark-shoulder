// ARK Shoulder: the plain path "connect ChatGPT and you are done", shared by the first run and the
// three steps of the main screen. After "Accedi con ChatGPT" the plan becomes the AI in use with its
// best model, so the person never picks a provider or a model.
import { useCallback, useEffect, useState } from "react";
import { listModels } from "./ipc";
import { pickChatGptModel } from "./chatgptModel";
import { siwcStatus } from "./siwc";
import { useConfigStore } from "../stores/configStore";
import type { ModelInfo } from "./types";

const PLAN = "chatgpt_plan" as const;
const PLAN_CONFIG = JSON.stringify({ provider_type: PLAN });

/**
 * Makes the ChatGPT plan the AI in use, with the newest full model of the account.
 * Returns the account's models and the one chosen (null when the list came back empty).
 */
export async function activateChatGptPlan(): Promise<{ models: ModelInfo[]; model: string | null }> {
  const models = await listModels(PLAN_CONFIG);
  const model = pickChatGptModel(models);
  if (model) await useConfigStore.getState().activateLLMProvider(PLAN, { model, providerConfig: PLAN_CONFIG });
  return { models, model };
}

/**
 * Who writes the answers right now, in the three words the main screen needs:
 * "chatgpt" (plan connected and in use), "other" (another AI was set up in Settings),
 * "missing" (nothing usable yet), "checking" (not known yet).
 */
export type AiConnection = "checking" | "chatgpt" | "other" | "missing";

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
  if (llmProvider === PLAN) state = plan === null ? "checking" : plan.signedIn ? "chatgpt" : "missing";
  // Another AI counts as set up once a model was chosen for it (a fresh install has none).
  else state = llmModel ? "other" : plan === null ? "checking" : "missing";
  return { state, account: plan?.account ?? null, signedIn: !!plan?.signedIn, refresh };
}
