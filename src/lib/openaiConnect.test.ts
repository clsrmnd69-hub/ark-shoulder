// ARK Shoulder: "Collega ChatGPT" with one OpenAI key, used for transcription and answers.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  listModels: vi.fn(),
  storeApiKey: vi.fn(),
}));
vi.mock("./ipc", async (orig) => ({ ...(await orig<typeof import("./ipc")>()), ...ipc }));

const store = vi.hoisted(() => ({
  activateLLMProvider: vi.fn(),
  setMeetingAudioConfig: vi.fn(),
  setSTTProvider: vi.fn(),
  meetingAudioConfig: {
    you: { role: "You", device_id: "default", is_input_device: true, stt_provider: "parakeet_tdt", local_model_id: "m" },
    them: { role: "Them", device_id: "default", is_input_device: false, stt_provider: "parakeet_tdt", local_model_id: "m" },
    recording_enabled: false,
    preset_name: "x",
  },
}));
vi.mock("../stores/configStore", () => ({ useConfigStore: { getState: () => store } }));

import { classifyOpenAiError, connectOpenAiKey, OpenAiKeyError, openAiAudioConfig, OPENAI_STT } from "./openaiConnect";

const KEY = "sk-proj-abcdefghijklmnopqrstuvwxyz0123";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the real cause of a refused key", () => {
  it.each([
    ["401 Unauthorized: Incorrect API key provided", "invalid"],
    ["429 insufficient_quota: You exceeded your current quota", "noCredit"],
    ["429 Too Many Requests: rate limit reached", "rateLimited"],
    ["error sending request: dns error: failed to lookup address", "offline"],
    ["something else", "unknown"],
  ])("%s -> %s", (raw, cause) => {
    expect(classifyOpenAiError(new Error(raw))).toBe(cause);
  });
});

describe("connectOpenAiKey", () => {
  it("refuses an empty field or something that is not a key, without calling OpenAI", async () => {
    await expect(connectOpenAiKey("  ")).rejects.toMatchObject({ problem: "empty" });
    await expect(connectOpenAiKey("ciao")).rejects.toMatchObject({ problem: "format" });
    expect(ipc.listModels).not.toHaveBeenCalled();
  });

  it("says the real cause when OpenAI refuses the key, and saves nothing", async () => {
    ipc.listModels.mockRejectedValueOnce("401 Incorrect API key provided");
    const err = await connectOpenAiKey(KEY).catch((e) => e);
    expect(err).toBeInstanceOf(OpenAiKeyError);
    expect(err.problem).toBe("invalid");
    expect(ipc.storeApiKey).not.toHaveBeenCalled();
  });

  it("a good key becomes the engine of the answers and of the transcription on both sides", async () => {
    ipc.listModels.mockResolvedValueOnce([{ id: "gpt-5.5" }, { id: "gpt-5.5-pro" }, { id: "whisper-1" }]);
    await connectOpenAiKey(` ${KEY} `);
    expect(ipc.storeApiKey).toHaveBeenCalledWith("openai", KEY);
    expect(ipc.storeApiKey).toHaveBeenCalledWith(OPENAI_STT, KEY);
    expect(store.activateLLMProvider).toHaveBeenCalledWith("openai", expect.objectContaining({ model: expect.any(String) }));
    const audio = store.setMeetingAudioConfig.mock.calls[0][0];
    expect(audio.you.stt_provider).toBe(OPENAI_STT);
    expect(audio.them.stt_provider).toBe(OPENAI_STT);
    expect(store.setSTTProvider).toHaveBeenCalledWith(OPENAI_STT);
  });
});

describe("openAiAudioConfig", () => {
  it("keeps the devices and drops the local model", () => {
    const c = openAiAudioConfig(store.meetingAudioConfig as never);
    expect(c.you.device_id).toBe("default");
    expect(c.them.is_input_device).toBe(false);
    expect(c.you.local_model_id).toBeUndefined();
    expect(c.preset_name).toBeNull();
  });
});
