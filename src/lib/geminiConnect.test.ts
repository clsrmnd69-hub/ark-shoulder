import { describe, expect, it } from "vitest";
import { pickGeminiModel } from "./geminiConnect";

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
