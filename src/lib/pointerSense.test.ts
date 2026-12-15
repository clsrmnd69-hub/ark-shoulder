import { afterEach, describe, expect, it } from "vitest";

import { pointerSenseOn } from "./pointerSense";
import { useConfigStore } from "../stores/configStore";
import type { LLMProviderType } from "./types";

const config = (pointerSense: boolean, screenReading: boolean, spokenRequests: boolean, provider = "anthropic") =>
  ({ pointerSense, screenReading, spokenRequests, llmProvider: provider as LLMProviderType });

afterEach(() => {
  useConfigStore.setState(config(false, false, false, "ollama"));
});

describe("pointerSenseOn", () => {
  it("is on with its toggle, the two previews it builds on and a model that reads pictures", () => {
    expect(pointerSenseOn(config(true, true, true, "anthropic"))).toBe(true);
    expect(pointerSenseOn(config(true, true, true, "gemini"))).toBe(true);
  });

  it.each([
    ["its own toggle is off", config(false, true, true)],
    ["screen reading is off", config(true, false, true)],
    ["spoken requests are off", config(true, true, false)],
    ["the answer model reads no pictures", config(true, true, true, "chatgpt_plan")],
    ["everything is off", config(false, false, false, "ollama")],
  ])("is off when %s", (_why, c) => {
    expect(pointerSenseOn(c)).toBe(false);
  });

  it("is off for a saved value that is not exactly true", () => {
    expect(pointerSenseOn({ ...config(true, true, true), pointerSense: undefined as unknown as boolean })).toBe(false);
    expect(pointerSenseOn({ ...config(true, true, true), pointerSense: "yes" as unknown as boolean })).toBe(false);
  });

  it("reads the settings as they are when given none", () => {
    expect(pointerSenseOn()).toBe(false);
    useConfigStore.setState(config(true, true, true));
    expect(pointerSenseOn()).toBe(true);
    useConfigStore.setState({ spokenRequests: false });
    expect(pointerSenseOn()).toBe(false);
  });
});
