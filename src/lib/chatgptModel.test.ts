import { describe, expect, it } from "vitest";
import { pickChatGptModel } from "./chatgptModel";
import type { ModelInfo } from "./types";

const m = (id: string): ModelInfo => ({ id, name: id, provider: "chatgpt_plan", context_window: null });

describe("pickChatGptModel", () => {
  it("takes the newest full model, never a mini or a code agent", () => {
    expect(pickChatGptModel([m("gpt-6.1-sol"), m("gpt-6.2-mini"), m("gpt-6.2-sol"), m("gpt-6.3-codex")])).toBe("gpt-6.2-sol");
  });

  it("prefers the plain name when two share the version", () => {
    expect(pickChatGptModel([m("gpt-5.1-chat-latest"), m("gpt-5.1")])).toBe("gpt-5.1");
  });

  it("falls back to the first entry of an unknown catalog", () => {
    expect(pickChatGptModel([m("house-model"), m("other")])).toBe("house-model");
  });

  it("returns nothing for an empty catalog", () => {
    expect(pickChatGptModel([])).toBeNull();
  });
});
