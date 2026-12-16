import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = vi.hoisted(() => ({ saved: undefined as unknown, write: undefined as ((value: unknown) => void) | undefined }));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ get: async () => disk.saved, set: async (_key: string, value: unknown) => disk.write?.(value) }),
}));
vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  updateActionConfigs: vi.fn(() => Promise.resolve()),
  getActionConfigs: vi.fn(() => Promise.reject(new Error("no backend"))),
  setCustomInstructions: vi.fn(() => Promise.resolve()),
}));

import promptTemplates from "../../src-tauri/src/intelligence/prompt_templates.rs?raw";
import { ORDER_RULE, PRECISE_PROMPTS, assistPromptIsBuiltIn, configsForBackend, precisePrompt, preciseHintsEffective, useAIActionsStore, withOrderRule } from "./aiActionsStore";
import { useConfigStore } from "./configStore";
import { getActionConfigs, updateActionConfigs } from "../lib/ipc";
import type { AllActionConfigs } from "../lib/types";

// A prompt constant of prompt_templates.rs, as the Rust compiler reads its literal.
function rustPrompt(name: string): string {
  const literal = promptTemplates.split(`pub const ${name}: &str = "`)[1].split('";')[0];
  return literal.replace(/\\\r?\n\s*/g, "").replace(/\\n/g, "\n").replace(/\\"/g, '"');
}

describe("the answer instructions", () => {
  const prompt = () => useAIActionsStore.getState().configs.actions.Assist.systemPrompt;

  it("are the same text in the window and in the backend", () => {
    expect(prompt()).toBe(rustPrompt("ASSIST_PROMPT"));
    const actions = useAIActionsStore.getState().configs.actions;
    expect(actions.WhatToSay.systemPrompt).toBe(rustPrompt("WHAT_TO_SAY_PROMPT"));
    expect(actions.Shorten.systemPrompt).toBe(rustPrompt("SHORTEN_PROMPT"));
    expect(actions.FollowUp.systemPrompt).toBe(rustPrompt("FOLLOW_UP_PROMPT"));
    expect(actions.Recap.systemPrompt).toBe(rustPrompt("RECAP_PROMPT"));
  });

  it("ask for a sentence to say, then a few points, in the language of the question", () => {
    expect(prompt()).toMatch(/first one or two sentences/);
    expect(prompt()).toMatch(/2 to 4 bullet points/);
    expect(prompt()).toMatch(/in the language of the question/);
  });

  it("answer knowledge questions and never make up sources", () => {
    expect(prompt()).toMatch(/answer knowledge questions from what is well established/);
    expect(prompt()).toMatch(/Never invent authors, studies, dates, figures or quotations/);
    expect(prompt()).toMatch(/without attributing it to them/);
  });

  it("stay short: the instructions are sent with every answer", () => {
    expect(prompt().length).toBeLessThan(2200);
    expect(prompt()).not.toMatch(/nexq/i);
  });
});

describe("a new install", () => {
  it("detects questions and starts the answer by itself", () => {
    expect(useAIActionsStore.getState().configs.globalDefaults).toMatchObject({
      questionDetection: true,
      autoTrigger: true,
    });
    expect(useAIActionsStore.getState().configs.defaultsVersion).toBe(2);
  });
});

describe("settings saved by an older version", () => {
  it("turn the automatic answer on once, and take the new built-in prompt", async () => {
    disk.saved = {
      actions: { Assist: { id: "Assist", isDefaultPrompt: true, systemPrompt: "You are an AI meeting assistant." } },
      globalDefaults: { autoTrigger: false },
    };
    await useAIActionsStore.getState().loadConfigs();
    const c = useAIActionsStore.getState().configs;
    expect(c.globalDefaults.autoTrigger).toBe(true);
    expect(c.actions.Assist.systemPrompt).toMatch(/^You help the user answer, aloud and right away/);
    expect(c.defaultsVersion).toBe(2);
  });

  it("keep a prompt the user wrote", async () => {
    disk.saved = {
      actions: { Assist: { id: "Assist", isDefaultPrompt: false, systemPrompt: "Mine." } },
      globalDefaults: {},
    };
    await useAIActionsStore.getState().loadConfigs();
    expect(useAIActionsStore.getState().configs.actions.Assist.systemPrompt).toBe("Mine.");
  });

  it("keep the automatic answer off once the user chose it with the new version", async () => {
    disk.saved = { actions: {}, globalDefaults: { autoTrigger: false }, defaultsVersion: 2 };
    await useAIActionsStore.getState().loadConfigs();
    expect(useAIActionsStore.getState().configs.globalDefaults.autoTrigger).toBe(false);
  });
});

describe("loadConfigs with saved settings", () => {
  beforeEach(() => {
    // The shape versions before Question Detection saved.
    disk.saved = {
      actions: {},
      globalDefaults: { autoTrigger: false, ragTopK: 9, temperature: 0.7, transcriptWindowSeconds: 120 },
    };
  });

  it("turns on a setting that didn't exist when they were saved", async () => {
    await useAIActionsStore.getState().loadConfigs();
    expect(useAIActionsStore.getState().configs.globalDefaults.questionDetection).toBe(true);
  });

  it("keeps what was saved", async () => {
    await useAIActionsStore.getState().loadConfigs();
    expect(useAIActionsStore.getState().configs.globalDefaults).toMatchObject({
      ragTopK: 9,
      temperature: 0.7,
      transcriptWindowSeconds: 120,
    });
  });

  it("keeps Auto-Answer on when it was saved on", async () => {
    disk.saved = { actions: {}, globalDefaults: { autoTrigger: true } };
    await useAIActionsStore.getState().loadConfigs();
    expect(useAIActionsStore.getState().configs.globalDefaults.autoTrigger).toBe(true);
  });

  it("keeps Question Detection off when it was saved off", async () => {
    disk.saved = { actions: {}, globalDefaults: { questionDetection: false, autoTrigger: false } };
    await useAIActionsStore.getState().loadConfigs();
    expect(useAIActionsStore.getState().configs.globalDefaults.questionDetection).toBe(false);
  });
});

describe("the more precise suggestions trial (off by default)", () => {
  const sent = () => vi.mocked(updateActionConfigs).mock.calls.slice(-1)[0][0];
  const today = { Assist: rustPrompt("ASSIST_PROMPT"), Recap: rustPrompt("RECAP_PROMPT") };

  // What is sent while there is no "Read the screen" button (screen reading is off by default).
  const NO_BUTTON = precisePrompt("Assist", false)!;

  beforeEach(async () => {
    useConfigStore.setState({ preciseHints: false, screenReading: false, llmProvider: "ollama" });
    disk.saved = { actions: {}, globalDefaults: {}, defaultsVersion: 2 };
    await useAIActionsStore.getState().loadConfigs();
    vi.mocked(updateActionConfigs).mockClear();
  });

  it("off: the backend gets the very settings of the window, with today's prompts", async () => {
    const { configs } = useAIActionsStore.getState();
    expect(configsForBackend(configs, false)).toBe(configs);
    await useAIActionsStore.getState().saveConfigs();
    expect(sent()).toBe(configs);
    expect(sent().actions.Assist.systemPrompt).toBe(today.Assist);
    expect(sent().actions.Recap.systemPrompt).toBe(today.Recap);
  });

  it("the new texts are not today's, and say what they are for", () => {
    expect(PRECISE_PROMPTS.Assist).not.toBe(today.Assist);
    // The recap stays today's, with the trial on too.
    expect(Object.keys(PRECISE_PROMPTS)).toEqual(["Assist"]);
    expect(PRECISE_PROMPTS.Assist.split("\n")).toHaveLength(7);
    expect(PRECISE_PROMPTS.Assist).toMatch(/the first sentence holds the whole answer in at most 18 words/);
    expect(PRECISE_PROMPTS.Assist).toMatch(/write only - \(a single hyphen\) and nothing else\. You are not told the user's name/);
    expect(PRECISE_PROMPTS.Assist).toMatch(/in the language of the question/);
    expect(PRECISE_PROMPTS.Assist.length).toBeLessThan(4900);
  });

  it("turned on while the app runs: the backend gets the new prompts at once, the window keeps today's", () => {
    const before = useAIActionsStore.getState().configs;
    useConfigStore.getState().setPreciseHints(true);
    expect(updateActionConfigs).toHaveBeenCalledTimes(1);
    expect(sent().actions.Assist.systemPrompt).toBe(NO_BUTTON);
    expect(sent().actions.Recap).toBe(before.actions.Recap);
    expect(sent().actions.Recap.systemPrompt).toBe(today.Recap);
    expect(sent().actions.Assist.isDefaultPrompt).toBe(true);
    // Everything else is as it was.
    expect(sent().actions.WhatToSay).toBe(before.actions.WhatToSay);
    expect(sent().globalDefaults).toBe(before.globalDefaults);
    expect(useAIActionsStore.getState().configs).toBe(before);
    expect(before.actions.Assist.systemPrompt).toBe(today.Assist);
  });

  it("turned off again: the backend gets exactly today's prompts back", () => {
    useConfigStore.getState().setPreciseHints(true);
    useConfigStore.getState().setPreciseHints(false);
    expect(updateActionConfigs).toHaveBeenCalledTimes(2);
    expect(sent()).toBe(useAIActionsStore.getState().configs);
    expect(sent().actions.Assist.systemPrompt).toBe(today.Assist);
    expect(sent().actions.Recap.systemPrompt).toBe(today.Recap);
  });

  it("on: what is saved to disk is still today's text, what is sent is the new one", async () => {
    const written: unknown[] = [];
    disk.write = (value) => written.push(value);
    useConfigStore.setState({ preciseHints: true });
    vi.mocked(updateActionConfigs).mockClear();
    await useAIActionsStore.getState().saveConfigs();
    disk.write = undefined;
    expect(written).toHaveLength(1);
    expect((written[0] as AllActionConfigs).actions.Assist.systemPrompt).toBe(today.Assist);
    expect((written[0] as AllActionConfigs).actions.Recap.systemPrompt).toBe(today.Recap);
    expect(sent().actions.Assist.systemPrompt).toBe(NO_BUTTON);
  });

  it("on already when the settings load: the new prompts go with the first sync", async () => {
    useConfigStore.setState({ preciseHints: true });
    vi.mocked(updateActionConfigs).mockClear();
    await useAIActionsStore.getState().loadConfigs();
    expect(sent().actions.Assist.systemPrompt).toBe(NO_BUTTON);
    expect(useAIActionsStore.getState().configs.actions.Assist.systemPrompt).toBe(today.Assist);
  });

  it("a prompt the user wrote stays theirs, on and off", async () => {
    disk.saved = {
      actions: { Assist: { id: "Assist", isDefaultPrompt: false, systemPrompt: "Mine." } },
      globalDefaults: {},
      defaultsVersion: 2,
    };
    await useAIActionsStore.getState().loadConfigs();
    useConfigStore.getState().setPreciseHints(true);
    expect(sent().actions.Assist.systemPrompt).toBe("Mine.");
    expect(sent().actions.Recap.systemPrompt).toBe(today.Recap);
    useConfigStore.getState().setPreciseHints(false);
    expect(sent().actions.Assist.systemPrompt).toBe("Mine.");
    expect(sent().actions.Recap.systemPrompt).toBe(today.Recap);
  });

  it("going back to the built-in prompt while it is on sends the new text and keeps today's in the window", async () => {
    useConfigStore.setState({ preciseHints: true });
    useAIActionsStore.getState().updateActionConfig("Assist", { systemPrompt: "Mine.", isDefaultPrompt: false });
    useAIActionsStore.getState().resetActionPrompt("Assist");
    vi.mocked(updateActionConfigs).mockClear();
    await useAIActionsStore.getState().saveConfigs();
    expect(useAIActionsStore.getState().configs.actions.Assist.systemPrompt).toBe(today.Assist);
    expect(sent().actions.Assist.systemPrompt).toBe(NO_BUTTON);
  });

  it("the Screen rule names the Read the screen button only while the button is there", () => {
    const { configs } = useAIActionsStore.getState();
    expect(PRECISE_PROMPTS.Assist).toContain("[premi «Leggi lo schermo»]");
    expect(precisePrompt("Assist", true)).toBe(PRECISE_PROMPTS.Assist);
    expect(NO_BUTTON).not.toMatch(/Leggi lo schermo|screen-reading button/);
    expect(NO_BUTTON).toMatch(/do not guess: the answer is one short sentence the user says to ask which item is meant\./);
    expect(NO_BUTTON.split("\n")).toHaveLength(7);
    // Only that rule differs.
    const differing = NO_BUTTON.split("\n").filter((line, i) => line !== PRECISE_PROMPTS.Assist.split("\n")[i]);
    expect(differing).toHaveLength(1);
    expect(differing[0].startsWith("Screen: ")).toBe(true);
    expect(configsForBackend(configs, true, true).actions.Assist.systemPrompt).toBe(PRECISE_PROMPTS.Assist);
    expect(configsForBackend(configs, true, false).actions.Assist.systemPrompt).toBe(NO_BUTTON);
  });

  it("on: the button coming or going (screen reading, the answer model) sends the settings again", () => {
    useConfigStore.getState().setPreciseHints(true);
    expect(sent().actions.Assist.systemPrompt).toBe(NO_BUTTON);
    // Screen reading on, but a model that reads no pictures: still no button, nothing more is sent.
    useConfigStore.setState({ screenReading: true });
    expect(updateActionConfigs).toHaveBeenCalledTimes(1);
    useConfigStore.setState({ llmProvider: "anthropic" });
    expect(updateActionConfigs).toHaveBeenCalledTimes(2);
    expect(sent().actions.Assist.systemPrompt).toBe(PRECISE_PROMPTS.Assist);
    useConfigStore.setState({ llmProvider: "gemini" });
    expect(updateActionConfigs).toHaveBeenCalledTimes(2);
    useConfigStore.setState({ llmProvider: "ollama" });
    expect(updateActionConfigs).toHaveBeenCalledTimes(3);
    expect(sent().actions.Assist.systemPrompt).toBe(NO_BUTTON);
    useConfigStore.setState({ llmProvider: "anthropic" });
    useConfigStore.setState({ screenReading: false });
    expect(updateActionConfigs).toHaveBeenCalledTimes(5);
    expect(sent().actions.Assist.systemPrompt).toBe(NO_BUTTON);
  });

  it("off: screen reading and the answer model changing send nothing", () => {
    useConfigStore.setState({ screenReading: true });
    useConfigStore.setState({ llmProvider: "anthropic" });
    useConfigStore.setState({ screenReading: false, llmProvider: "ollama" });
    expect(updateActionConfigs).not.toHaveBeenCalled();
  });

  it("nothing saved yet, off: nothing is sent to the backend, as before the trial existed", async () => {
    disk.saved = undefined;
    await useAIActionsStore.getState().loadConfigs();
    expect(useAIActionsStore.getState().isLoaded).toBe(true);
    expect(updateActionConfigs).not.toHaveBeenCalled();
  });

  it("nothing saved yet, on already: the backend gets the new prompt all the same", async () => {
    disk.saved = undefined;
    useConfigStore.setState({ preciseHints: true });
    vi.mocked(updateActionConfigs).mockClear();
    // The backend cannot be read: the built-in settings go.
    await useAIActionsStore.getState().loadConfigs();
    expect(updateActionConfigs).toHaveBeenCalledTimes(1);
    expect(sent().actions.Assist.systemPrompt).toBe(NO_BUTTON);
    // The backend answers with a text of the trial it was sent earlier: the window keeps today's.
    const backend = configsForBackend(useAIActionsStore.getState().configs, true, false);
    vi.mocked(getActionConfigs).mockResolvedValueOnce(backend);
    vi.mocked(updateActionConfigs).mockClear();
    await useAIActionsStore.getState().loadConfigs();
    expect(useAIActionsStore.getState().configs.actions.Assist.systemPrompt).toBe(today.Assist);
    expect(updateActionConfigs).toHaveBeenCalledTimes(1);
    expect(sent().actions.Assist.systemPrompt).toBe(NO_BUTTON);
  });

  it("acts only with the built-in Assist prompt: with one of the user's it is on but has no effect", () => {
    expect(preciseHintsEffective()).toBe(false);
    useConfigStore.setState({ preciseHints: true });
    expect(preciseHintsEffective()).toBe(true);
    expect(assistPromptIsBuiltIn(useAIActionsStore.getState().configs.actions)).toBe(true);
    useAIActionsStore.getState().updateActionConfig("Assist", { systemPrompt: "Mine.", isDefaultPrompt: false });
    expect(assistPromptIsBuiltIn(useAIActionsStore.getState().configs.actions)).toBe(false);
    expect(preciseHintsEffective()).toBe(false);
    useAIActionsStore.getState().resetActionPrompt("Assist");
    expect(preciseHintsEffective()).toBe(true);
    useConfigStore.setState({ preciseHints: false });
    expect(preciseHintsEffective()).toBe(false);
  });
});

describe("the order rule of the spoken requests trial (off by default)", () => {
  const sent = () => vi.mocked(updateActionConfigs).mock.calls.slice(-1)[0][0];
  const today = rustPrompt("ASSIST_PROMPT");
  const NO_BUTTON = precisePrompt("Assist", false)!;

  beforeEach(async () => {
    useConfigStore.setState({ preciseHints: false, spokenRequests: false, screenReading: false, llmProvider: "ollama" });
    disk.saved = { actions: {}, globalDefaults: {}, defaultsVersion: 2 };
    await useAIActionsStore.getState().loadConfigs();
    vi.mocked(updateActionConfigs).mockClear();
  });

  it("goes just before the Language rule and asks for the text to copy, with [dillo tu: …] for what is missing", () => {
    const withRule = withOrderRule(today).split("\n");
    expect(withRule).toHaveLength(today.split("\n").length + 1);
    expect(withRule[withRule.length - 2]).toBe(ORDER_RULE);
    expect(withRule[withRule.length - 1].startsWith("Language:")).toBe(true);
    expect(ORDER_RULE).toMatch(/write only that text, ready to copy and paste as it is/);
    expect(ORDER_RULE).toMatch(/\[dillo tu: what is missing\]/);
    expect(ORDER_RULE).toMatch(/only the steps, numbered/);
    // "Fammi vedere…" while showing something stays a question: no steps instead of the sentence to say.
    expect(ORDER_RULE).toMatch(/'fammi vedere', 'mostrami', 'spiegami', 'parlami di'\) is a question, not an instruction/);
    expect(withOrderRule(PRECISE_PROMPTS.Assist).split("\n")).toHaveLength(8);
  });

  it("off: nothing changes, nothing more is sent", async () => {
    const { configs } = useAIActionsStore.getState();
    expect(configsForBackend(configs, false, true, false)).toBe(configs);
    await useAIActionsStore.getState().saveConfigs();
    expect(sent().actions.Assist.systemPrompt).toBe(today);
  });

  it("on: the built-in prompt goes with the rule, precise or not, and the window keeps today's", () => {
    useConfigStore.getState().setSpokenRequests(true);
    expect(updateActionConfigs).toHaveBeenCalledTimes(1);
    expect(sent().actions.Assist.systemPrompt).toBe(withOrderRule(today));
    expect(sent().actions.Recap.systemPrompt).toBe(rustPrompt("RECAP_PROMPT"));
    useConfigStore.getState().setPreciseHints(true);
    expect(sent().actions.Assist.systemPrompt).toBe(withOrderRule(NO_BUTTON));
    expect(useAIActionsStore.getState().configs.actions.Assist.systemPrompt).toBe(today);
    useConfigStore.getState().setSpokenRequests(false);
    expect(sent().actions.Assist.systemPrompt).toBe(NO_BUTTON);
    useConfigStore.getState().setPreciseHints(false);
    expect(sent().actions.Assist.systemPrompt).toBe(today);
  });

  it("with a prompt of the user's the rule is never added", () => {
    useAIActionsStore.getState().updateActionConfig("Assist", { systemPrompt: "Mine.", isDefaultPrompt: false });
    const { configs } = useAIActionsStore.getState();
    expect(configsForBackend(configs, false, true, true).actions.Assist.systemPrompt).toBe("Mine.");
    expect(configsForBackend(configs, true, true, true).actions.Assist.systemPrompt).toBe("Mine.");
  });

  it("nothing saved yet, on already: sent; and a text with the rule read back is today's prompt in the window", async () => {
    disk.saved = undefined;
    useConfigStore.setState({ spokenRequests: true });
    vi.mocked(updateActionConfigs).mockClear();
    await useAIActionsStore.getState().loadConfigs();
    expect(updateActionConfigs).toHaveBeenCalledTimes(1);
    expect(sent().actions.Assist.systemPrompt).toBe(withOrderRule(today));
    for (const precise of [false, true]) {
      const backend = configsForBackend(useAIActionsStore.getState().configs, precise, false, true);
      vi.mocked(getActionConfigs).mockResolvedValueOnce(backend);
      await useAIActionsStore.getState().loadConfigs();
      expect(useAIActionsStore.getState().configs.actions.Assist.systemPrompt).toBe(today);
    }
  });
});
