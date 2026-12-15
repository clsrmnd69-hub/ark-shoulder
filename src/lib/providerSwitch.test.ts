// ARK Shoulder: ChatGPT and Gemini are equals. Switching with a saved key goes both ways the
// same way: the key is checked first, then answers and transcription move together.
import { beforeEach, describe, expect, it, vi } from "vitest";

const keys = vi.hoisted(() => ({ saved: {} as Record<string, string> }));
const ipc = vi.hoisted(() => ({
  listModels: vi.fn(),
  storeApiKey: vi.fn(async (p: string, k: string) => {
    keys.saved[p] = k;
  }),
  getApiKey: vi.fn(async (p: string) => keys.saved[p] ?? null),
  hasApiKey: vi.fn(async (p: string) => p in keys.saved),
}));
vi.mock("./ipc", async (orig) => ({
  ...(await orig<typeof import("./ipc")>()),
  setLocalDiarization: vi.fn(async () => undefined),
  setSpeakerMemory: vi.fn(async () => undefined),
  ...ipc,
}));

import { activateChatGpt, activateGemini, hasSavedKey, serviceInUse, SwitchError } from "./providerSwitch";
import { useConfigStore } from "../stores/configStore";
import type { MeetingAudioConfig } from "./types";

const OPENAI_KEY = "sk-proj-abcdefghijklmnopqrstuvwxyz0123";
const GOOGLE_KEY = "A".repeat(39);

function sides() {
  const s = useConfigStore.getState();
  return [s.meetingAudioConfig!.you.stt_provider, s.meetingAudioConfig!.them.stt_provider, s.sttProvider];
}

const activate = vi.fn(async (provider: string, options?: { model?: string }) => {
  useConfigStore.setState({ llmProvider: provider as never, llmModel: options?.model ?? "" });
});

function startOn(engine: "whisper_api" | "gemini_stt", llm: "openai" | "gemini") {
  const base = { stt_provider: engine, device_id: "" } as unknown as MeetingAudioConfig["you"];
  useConfigStore.setState({
    activateLLMProvider: activate as never,
    llmProvider: llm,
    llmModel: llm === "openai" ? "gpt-5.5" : "gemini-2.5-flash",
    lastModelByProvider: {},
    meetingAudioConfig: { you: { ...base }, them: { ...base }, recording_enabled: false, preset_name: null } as unknown as MeetingAudioConfig,
    sttProvider: engine,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  keys.saved = { openai: OPENAI_KEY, whisper_api: OPENAI_KEY, gemini: GOOGLE_KEY };
  ipc.listModels.mockImplementation(async (config: string) =>
    JSON.parse(config).provider_type === "gemini"
      ? [{ id: "models/gemini-2.5-flash", name: "gemini-2.5-flash" }]
      : [{ id: "gpt-5.5", name: "gpt-5.5" }],
  );
});

describe("serviceInUse", () => {
  it("names ChatGPT or Gemini only when a model is set, nothing for other AIs", () => {
    expect(serviceInUse("openai", "gpt-5.5")).toBe("chatgpt");
    expect(serviceInUse("gemini", "gemini-2.5-flash")).toBe("gemini");
    expect(serviceInUse("gemini", "")).toBeNull();
    expect(serviceInUse("anthropic", "claude-sonnet-5-5")).toBe("claude");
    expect(serviceInUse("anthropic", null)).toBeNull();
  });
});

describe("switching with the saved key, both ways", () => {
  it("ChatGPT -> Gemini: checks the Google key, then answers and transcription move to Gemini", async () => {
    startOn("whisper_api", "openai");
    await activateGemini();
    expect(ipc.listModels).toHaveBeenCalledWith(JSON.stringify({ provider_type: "gemini", api_key: GOOGLE_KEY }));
    expect(activate).toHaveBeenCalledWith("gemini", { model: "gemini-2.5-flash" });
    expect(sides()).toEqual(["gemini_stt", "gemini_stt", "gemini_stt"]);
  });

  it("Gemini -> ChatGPT: checks the OpenAI key, then answers and transcription move to ChatGPT", async () => {
    startOn("gemini_stt", "gemini");
    await activateChatGpt();
    expect(ipc.listModels).toHaveBeenCalledWith(JSON.stringify({ provider_type: "openai", api_key: OPENAI_KEY }));
    expect(activate).toHaveBeenCalledWith("openai", { model: "gpt-5.5" });
    expect(sides()).toEqual(["whisper_api", "whisper_api", "whisper_api"]);
  });

  it("keeps the last model used when the service still offers it", async () => {
    startOn("gemini_stt", "gemini");
    ipc.listModels.mockResolvedValueOnce([{ id: "gpt-5.5" }, { id: "gpt-5" }]);
    useConfigStore.setState({ lastModelByProvider: { openai: "gpt-5" } });
    await activateChatGpt();
    expect(activate).toHaveBeenCalledWith("openai", { model: "gpt-5" });
  });

  it("ChatGPT transcribes with the OpenAI key: it is saved for transcription too when missing", async () => {
    delete keys.saved.whisper_api;
    startOn("gemini_stt", "gemini");
    await activateChatGpt();
    expect(ipc.storeApiKey).toHaveBeenCalledWith("whisper_api", OPENAI_KEY);
  });

  it("a saved key that no longer works leaves the service in use untouched", async () => {
    startOn("whisper_api", "openai");
    ipc.listModels.mockRejectedValueOnce(new Error("400 API_KEY_INVALID"));
    const err = await activateGemini().catch((e) => e);
    expect(err).toBeInstanceOf(SwitchError);
    expect(err.problem).toBe("invalid");
    expect(activate).not.toHaveBeenCalled();
    expect(useConfigStore.getState().llmProvider).toBe("openai");
    expect(sides()).toEqual(["whisper_api", "whisper_api", "whisper_api"]);
  });

  it("Gemini transcription gets the flash model picked for it", async () => {
    startOn("whisper_api", "openai");
    await activateGemini();
    expect(ipc.storeApiKey).toHaveBeenCalledWith("gemini_stt_model", "gemini-2.5-flash");
  });

  it("the answers switch fails half way: answers and transcription both stay on ChatGPT", async () => {
    startOn("whisper_api", "openai");
    // The backend took the provider, then refused the model.
    activate.mockImplementationOnce(async (provider: string) => {
      useConfigStore.setState({ llmProvider: provider as never });
      throw new Error("model gemini-2.5-flash not applied");
    });
    await expect(activateGemini()).rejects.toThrow(/not applied/);
    expect(activate).toHaveBeenLastCalledWith("openai", { model: "gpt-5.5" });
    expect(useConfigStore.getState().llmProvider).toBe("openai");
    expect(useConfigStore.getState().llmModel).toBe("gpt-5.5");
    expect(sides()).toEqual(["whisper_api", "whisper_api", "whisper_api"]);
  });

  it("the transcription switch fails: the answers go back to Gemini too", async () => {
    startOn("gemini_stt", "gemini");
    const original = useConfigStore.getState().setMeetingAudioConfig;
    useConfigStore.setState({
      setMeetingAudioConfig: () => {
        throw new Error("settings not saved");
      },
    });
    try {
      await expect(activateChatGpt()).rejects.toThrow(/settings not saved/);
    } finally {
      useConfigStore.setState({ setMeetingAudioConfig: original });
    }
    expect(activate).toHaveBeenCalledWith("openai", { model: "gpt-5.5" });
    expect(activate).toHaveBeenLastCalledWith("gemini", { model: "gemini-2.5-flash" });
    expect(useConfigStore.getState().llmProvider).toBe("gemini");
    expect(sides()).toEqual(["gemini_stt", "gemini_stt", "gemini_stt"]);
  });

  it("no key saved: says so and changes nothing", async () => {
    delete keys.saved.openai;
    startOn("gemini_stt", "gemini");
    await expect(activateChatGpt()).rejects.toMatchObject({ problem: "notSaved" });
    expect(await hasSavedKey("chatgpt")).toBe(false);
    expect(ipc.listModels).not.toHaveBeenCalled();
    expect(sides()).toEqual(["gemini_stt", "gemini_stt", "gemini_stt"]);
  });
});
