import { describe, expect, it } from "vitest";
import { pickOpenAiKeyModel } from "./openaiKeyModel";
import type { ModelInfo } from "./types";

const m = (id: string): ModelInfo => ({ id, name: id, provider: "openai", context_window: null });
const pick = (...ids: string[]) => pickOpenAiKeyModel(ids.map(m));

describe("pickOpenAiKeyModel", () => {
  it("takes the newest mini of gpt-5 or later, by its plain name", () => {
    expect(
      pick("gpt-4o", "gpt-5", "gpt-5-mini-2025-08-07", "gpt-5-mini", "gpt-5-nano", "gpt-5.1", "gpt-5.1-codex-mini", "o4-mini", "gpt-4.1-mini"),
    ).toBe("gpt-5-mini");
    expect(pick("gpt-5-mini", "gpt-5.2-mini", "gpt-5.2", "gpt-5.2-pro")).toBe("gpt-5.2-mini");
  });

  it("never takes a model that is not for a live answer", () => {
    expect(
      pick("gpt-5-mini-tts", "gpt-5-search-api", "gpt-audio-mini", "gpt-realtime-mini", "gpt-image-1-mini", "gpt-5-chat-latest", "gpt-5-pro", "gpt-4.1"),
    ).toBe("gpt-4.1");
  });

  it("falls back to a fast older model, then to the newest full one", () => {
    expect(pick("gpt-3.5-turbo", "gpt-4o", "gpt-4o-mini", "gpt-4.1")).toBe("gpt-4.1");
    expect(pick("gpt-4o", "gpt-4o-mini", "o3")).toBe("gpt-4o-mini");
    expect(pick("gpt-5", "gpt-5.1", "gpt-5.1-2025-11-13", "o3")).toBe("gpt-5.1");
    expect(pick("gpt-4-turbo", "text-embedding-3-small")).toBe("gpt-4-turbo");
  });

  it("uses the first entry of an unknown list and nothing for an empty one", () => {
    expect(pick("house-model", "other")).toBe("house-model");
    expect(pickOpenAiKeyModel([])).toBeNull();
  });
});
