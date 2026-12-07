import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({
    get: async () => undefined,
    set: async () => {},
    save: async () => {},
    onKeyChange: async () => () => {},
  }),
}));
vi.mock("../lib/ipc", async (orig) => ({
  ...(await orig<typeof import("../lib/ipc")>()),
  getActionConfigs: vi.fn(async () => {
    throw new Error("no backend in tests");
  }),
  updateActionConfigs: vi.fn(async () => {}),
  setCustomInstructions: vi.fn(async () => {}),
}));

import { AIActionsSettings } from "./AIActionsSettings";
import { PromptPreviewDialog } from "./PromptPreviewDialog";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { useConfigStore } from "../stores/configStore";
import { expectHelpOnEveryControl } from "../test/helpCoverage";
import { expectNoAxeViolations } from "../test/axe";
import { setShowAdvanced } from "./AdvancedSection";

// The "Advanced" opener is a disclosure button, its own explanation is the line under it.
const ALLOW = { allow: [/^Advanced/] };

function withCustomAction() {
  const { configs } = useAIActionsStore.getState();
  useAIActionsStore.setState({
    isLoaded: true,
    configs: {
      ...configs,
      instructionPresets: { tone: "Casual", format: "bullets", length: null, opinion: "add" },
      customInstructions: "I am a product manager.",
      actions: {
        ...configs.actions,
        Mine: {
          id: "Mine",
          name: "Mine",
          mode: "Mine",
          visible: true,
          systemPrompt: "Do my thing.",
          isDefaultPrompt: false,
          includeTranscript: true,
          includeRagChunks: true,
          includeCustomInstructions: true,
          includeDetectedQuestion: false,
          webSearch: true,
          transcriptWindowSeconds: 90,
          ragTopK: 7,
          temperature: 0.5,
          isBuiltIn: false,
        },
      },
    },
  });
}

beforeEach(() => {
  useConfigStore.setState({ llmProvider: "openai" });
  withCustomAction();
});

afterEach(() => {
  cleanup();
  setShowAdvanced(false);
});

describe("AI Actions settings: help on every control", () => {
  it("collapsed page: the everyday choices only, the expert ones behind Advanced", () => {
    const { container } = render(<AIActionsSettings />);
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByText("Panel buttons")).toBeNull();
    expect(screen.getByRole("radio", { name: /Also AI advice/ })).toBeTruthy();
    expectHelpOnEveryControl(container, ALLOW);
  });

  it("opens Advanced from its button", () => {
    render(<AIActionsSettings />);
    fireEvent.click(screen.getByRole("button", { name: /^Advanced/ }));
    expect(screen.getByText("Panel buttons")).toBeTruthy();
    expect(screen.getAllByRole("slider").length).toBe(2);
  });

  it("with an action open, its overrides open and the new action form", () => {
    setShowAdvanced(true);
    const { container } = render(<AIActionsSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Show settings for Mine" }));
    fireEvent.click(screen.getByRole("button", { name: "Override Defaults" }));
    fireEvent.click(screen.getByRole("button", { name: "Show settings for Suggestion" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Custom Action" }));
    expect(screen.getByRole("combobox", { name: "Passages to use" })).toBeTruthy();
    expectHelpOnEveryControl(container, ALLOW);
  });

  it("with Claude CLI active (controls that do not apply are disabled)", () => {
    useConfigStore.setState({ llmProvider: "claude_cli" });
    setShowAdvanced(true);
    const { container } = render(<AIActionsSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Show settings for Mine" }));
    expectHelpOnEveryControl(container, ALLOW);
    expect(screen.getAllByText("Not used with Claude CLI").length).toBeGreaterThan(0);
  });

  it("has no axe violations", async () => {
    setShowAdvanced(true);
    const { container } = render(<AIActionsSettings />);
    await expectNoAxeViolations(container);
  });
});

describe("Prompt preview dialog", () => {
  it("has help on its close button and shows English from the catalog", () => {
    const action = useAIActionsStore.getState().configs.actions.Assist;
    render(<PromptPreviewDialog isOpen onClose={() => {}} actionConfig={action} composedInstructions="Be brief." />);
    expect(screen.getByText("Prompt Preview")).toBeTruthy();
    expectHelpOnEveryControl(document.body, {});
  });
});
