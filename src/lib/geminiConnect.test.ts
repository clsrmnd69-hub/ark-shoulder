import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./ipc", async (orig) => ({
  ...(await orig<typeof import("./ipc")>()),
  setLocalDiarization: vi.fn(async () => undefined),
  setSpeakerMemory: vi.fn(async () => undefined),
  hasApiKey: vi.fn(async () => true),
  listModels: vi.fn(async () => [{ id: "models/gemini-2.5-flash", name: "gemini-2.5-flash" }]),
  storeApiKey: vi.fn(async () => undefined),
}));

import { connectGeminiKey, pickGeminiModel } from "./geminiConnect";
import { listModels } from "./ipc";
import { useConfigStore } from "../stores/configStore";
import type { MeetingAudioConfig } from "./types";

const m = (...ids: string[]) => ids.map((id) => ({ id, name: id }) as never);

describe("pickGeminiModel", () => {
  it("takes the newest stable flash, not pro, preview or lite", () => {
    expect(
      pickGeminiModel(m("models/gemini-2.0-flash", "models/gemini-2.5-flash", "models/gemini-2.5-pro", "models/gemini-3.0-flash-preview", "models/gemini-2.5-flash-lite", "models/text-embedding-004")),
    ).toBe("gemini-2.5-flash");
  });
  it("falls back to lite, then to any gemini", () => {
    expect(pickGeminiModel(m("gemini-2.5-flash-lite"))).toBe("gemini-2.5-flash-lite");
    expect(pickGeminiModel(m("gemini-1.0"))).toBe("gemini-1.0");
    expect(pickGeminiModel(m("text-embedding-004"))).toBeNull();
  });
});

describe("one provider for answers and transcription", () => {
  const sides = () => {
    const c = useConfigStore.getState().meetingAudioConfig!;
    return [c.you.stt_provider, c.them.stt_provider, useConfigStore.getState().sttProvider];
  };

  beforeEach(() => {
    const base = { stt_provider: "whisper_api", device_id: "" } as unknown as MeetingAudioConfig["you"];
    useConfigStore.setState({
      activateLLMProvider: vi.fn(async () => undefined) as never,
      meetingAudioConfig: { you: { ...base }, them: { ...base }, recording_enabled: false, preset_name: null } as unknown as MeetingAudioConfig,
      sttProvider: "whisper_api",
    });
  });

  it("a new Google key moves both sides to Gemini transcription", async () => {
    await connectGeminiKey("A".repeat(39));
    expect(sides()).toEqual(["gemini_stt", "gemini_stt", "gemini_stt"]);
  });

  it("a refused Google key changes nothing: answers and transcription stay where they were", async () => {
    vi.mocked(listModels).mockRejectedValueOnce(new Error("400 API_KEY_INVALID"));
    await expect(connectGeminiKey("B".repeat(39))).rejects.toMatchObject({ problem: "invalid" });
    expect(useConfigStore.getState().activateLLMProvider).not.toHaveBeenCalled();
    expect(sides()).toEqual(["whisper_api", "whisper_api", "whisper_api"]);
  });
});
