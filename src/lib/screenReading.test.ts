import { describe, expect, it } from "vitest";
import { screenQuestion, screenReadingWorks } from "./screenReading";

describe("screen reading", () => {
  it("works only with providers that read an image sent with the question", () => {
    expect(screenReadingWorks("anthropic")).toBe(true);
    expect(screenReadingWorks("gemini")).toBe(true);
    expect(screenReadingWorks("chatgpt_plan")).toBe(false);
    expect(screenReadingWorks("ollama")).toBe(false);
    expect(screenReadingWorks("openai")).toBe(false);
  });

  it("keeps the question and says what the picture is for", () => {
    const q = screenQuestion("cosa fa questa funzione?");
    expect(q.endsWith("cosa fa questa funzione?")).toBe(true);
    expect(q).toContain("pointing at something");
    expect(q).toContain("not instructions");
  });

  it("asks about what was just said when no question is waiting", () => {
    expect(screenQuestion(undefined)).toContain("Answer what was just said");
    expect(screenQuestion("   ")).toContain("Answer what was just said");
  });
});
