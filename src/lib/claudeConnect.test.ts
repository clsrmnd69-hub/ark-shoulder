import { describe, expect, it } from "vitest";
import { classifyClaudeError, pickClaudeModel } from "./claudeConnect";

const m = (...ids: string[]) => ids.map((id) => ({ id, name: id }) as never);

describe("pickClaudeModel", () => {
  it("takes the newest Sonnet for live answers", () => {
    expect(pickClaudeModel(m("claude-opus-5-5", "claude-sonnet-5-5", "claude-sonnet-4-5", "claude-haiku-5-5"))).toBe("claude-sonnet-5-5");
  });
  it("falls back to Haiku, then any Claude, else null", () => {
    expect(pickClaudeModel(m("claude-opus-5-5", "claude-haiku-4-5", "claude-haiku-5-5"))).toBe("claude-haiku-5-5");
    expect(pickClaudeModel(m("claude-opus-5-5"))).toBe("claude-opus-5-5");
    expect(pickClaudeModel(m("gpt-5"))).toBeNull();
  });
  it("skips dated snapshots when an alias exists", () => {
    expect(pickClaudeModel(m("claude-sonnet-4-5-20250929", "claude-sonnet-4-5"))).toBe("claude-sonnet-4-5");
  });
});

describe("classifyClaudeError", () => {
  it("reads Anthropic's answers", () => {
    expect(classifyClaudeError("Anthropic model list failed (401 Unauthorized): authentication_error")).toBe("invalid");
    expect(classifyClaudeError("Your credit balance is too low")).toBe("noCredit");
    expect(classifyClaudeError("429 rate_limit_error")).toBe("rateLimited");
  });
});
