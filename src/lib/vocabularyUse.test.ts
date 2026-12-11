import { describe, expect, it } from "vitest";
import { sideUse } from "./vocabularyUse";

describe("sideUse", () => {
  it("Gemini transcription gets the list in its instruction, like the Whisper-style engines", () => {
    const usage = { whisper: 3, total: 4 } as never;
    expect(sideUse("gemini_stt", "nova-3", usage)).toMatchObject({ key: "used.whisper", values: { engine: "Gemini", n: 3, total: 4 } });
    expect(sideUse("whisper_api", "nova-3", usage).key).toBe("used.whisper");
    expect(sideUse("web_speech", "nova-3", usage).key).toBe("used.noList");
  });
});
