// Settings ↔ footer: one source of truth for the active LLM provider.
//
// Reported bug: "activating" Claude in Settings left the footer on the old
// provider until Claude was picked again in the footer.
// ARK Shoulder: CLI agents (Claude Code...) removed; the same paths are checked with
// "Sign in with ChatGPT" (chatgpt_plan).

import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll, afterAll } from "vitest";
import type { ClaudeCliStatus } from "../lib/types";

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ set: async () => {}, get: async () => undefined, onKeyChange: async () => () => {} }),
}));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("../lib/siwc", () => ({
  siwcStatus: async () => ({ signed_in: true, account: "me@example.com" }),
  siwcSignIn: async () => ({ signed_in: true, account: "me@example.com" }),
  siwcSignOut: async () => ({ signed_in: false, account: null }),
  siwcCancelSignIn: async () => undefined,
  onSiwcLoginLink: async () => () => {},
}));

const ipc = vi.hoisted(() => ({
  cliAgentStatus: vi.fn(),
  cliAgentModels: vi.fn(),
  getAgentSessions: vi.fn(),
  setLLMProvider: vi.fn(),
  setActiveModel: vi.fn(),
  setCliAgentConfig: vi.fn(),
  storeApiKey: vi.fn(),
}));

vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  cliAgentStatus: (kind: string) => ipc.cliAgentStatus(kind),
  cliAgentModels: (...a: unknown[]) => ipc.cliAgentModels(...a),
  getAgentSessions: () => ipc.getAgentSessions(),
  setLLMProvider: (...a: unknown[]) => ipc.setLLMProvider(...a),
  setActiveModel: (...a: unknown[]) => ipc.setActiveModel(...a),
  setCliAgentConfig: (...a: unknown[]) => ipc.setCliAgentConfig(...a),
  storeApiKey: (...a: unknown[]) => ipc.storeApiKey(...a),
  getApiKey: async () => null,
  hasApiKey: async () => false,
  listModels: async () => [],
  listLocalSTTEngines: async () => [],
  getLLMProviders: async () => [],
}));

import { LLMSettings } from "./LLMSettings";
import { ServiceStatusBar } from "../components/ServiceStatusBar";
import { resetAgentStoreForTests } from "../stores/agentStore";
import { useStreamStore } from "../stores/streamStore";
import { DEFAULT_CLI_AGENT_CONFIGS, useConfigStore } from "../stores/configStore";
import { setShowAdvanced } from "./AdvancedSection";

// The expert parts of the page are in closed "Advanced" sections: these tests look at every control, so they open them.
beforeAll(() => setShowAdvanced(true));
afterAll(() => setShowAdvanced(false));

const LOGGED_IN: ClaudeCliStatus = {
  installed: true,
  binary_path: "C:\\Users\\me\\.local\\bin\\claude.exe",
  version: "2.1.288",
  auth: { logged_in: true, auth_method: "claude.ai", subscription_type: "max", email: "me@example.com", login: "subscription" },
  npm_only: false, required_version: null,
};

/** The footer's LLM chip names the provider in use. */
function footerShowsChatGpt(): boolean {
  return /ChatGPT/.test(screen.getByRole("button", { name: /^AI:/ }).getAttribute("aria-label") ?? "");
}

function chatGptCard(): HTMLElement {
  return screen.getByRole("button", { name: /^ChatGPT\b/ });
}

/** The provider each setLLMProvider call activated. */
const activatedProviders = () => ipc.setLLMProvider.mock.calls.map(([json]) => JSON.parse(json as string).provider_type);

describe("Settings ↔ footer sync of the active LLM", () => {
  beforeEach(() => {
    resetAgentStoreForTests();
    useConfigStore.setState({
      llmProvider: "ollama",
      llmModel: "llama3.2",
      lastModelByProvider: { ollama: "llama3.2", chatgpt_plan: "gpt-5" },
      cliAgentConfigs: DEFAULT_CLI_AGENT_CONFIGS,
      cliFallbackPinned: {},
      verifiedCloudProviders: [],
    });
    ipc.cliAgentStatus.mockReset().mockResolvedValue(LOGGED_IN);
    ipc.cliAgentModels.mockReset().mockResolvedValue([]);
    ipc.getAgentSessions.mockReset().mockResolvedValue([]);
    ipc.setLLMProvider.mockReset().mockResolvedValue(undefined);
    ipc.setActiveModel.mockReset().mockResolvedValue(undefined);
    ipc.setCliAgentConfig.mockReset().mockResolvedValue(undefined);
    ipc.storeApiKey.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  // ARK Shoulder: comportamento sostituito dalla scelta "solo ChatGPT" (trascrizione e risposte OpenAI, nessun altro motore).
  it.skip("the ChatGPT panel in Settings activates ChatGPT, and the footer follows", async () => {
    render(
      <>
        <LLMSettings />
        <ServiceStatusBar />
      </>,
    );
    expect(footerShowsChatGpt()).toBe(false);

    // Open ChatGPT in Settings: its panel shows the account...
    fireEvent.click(chatGptCard());
    await screen.findByText("Connected as me@example.com");
    // ...and offers activation right there, not only at the bottom of the page.
    fireEvent.click(screen.getByRole("button", { name: "Use ChatGPT" }));

    await waitFor(() => expect(footerShowsChatGpt()).toBe(true));
    expect(useConfigStore.getState().llmProvider).toBe("chatgpt_plan");
    expect(activatedProviders()).toEqual(["chatgpt_plan"]);
    expect(ipc.setActiveModel).toHaveBeenCalledWith("chatgpt_plan", "gpt-5");
    expect(within(chatGptCard()).getByText("In use")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use ChatGPT" })).not.toBeInTheDocument();
    // Same side effects as every other activation path.
    expect(useConfigStore.getState().verifiedCloudProviders).toContain("chatgpt_plan");
  });

  describe("Custom endpoint", () => {
    const OLLAMA_CLOUD = { provider_type: "custom", base_url: "https://ollama.com/v1" };

    beforeEach(() => {
      useConfigStore.setState({
        llmProvider: "custom",
        llmModel: "gemma4:31b-cloud",
        lastModelByProvider: { custom: "gemma4:31b-cloud" },
        customLlmBaseUrl: OLLAMA_CLOUD.base_url,
        customLlmAuthType: "bearer",
      });
    });

    // Reported: a new token was saved but the custom endpoint in use kept
    // the old one (401) until ARK Shoulder restarted; the pasted key had spaces too.
    it("a token changed while Custom is in use applies at once, without spaces around it", async () => {
      render(<LLMSettings />);
      const token = await screen.findByPlaceholderText("Bearer token…");
      fireEvent.change(token, { target: { value: "  the-key \t" } });
      fireEvent.blur(token);
      await waitFor(() =>
        expect(ipc.setLLMProvider).toHaveBeenLastCalledWith(
          JSON.stringify({ ...OLLAMA_CLOUD, auth_type: "bearer", auth_value: "the-key" }),
        ),
      );
      expect(ipc.storeApiKey).toHaveBeenCalledWith("custom", "the-key");
      expect(token).toHaveValue("the-key");
    });

    it("a changed auth type applies at once", async () => {
      render(<LLMSettings />);
      await screen.findByPlaceholderText("Bearer token…");
      fireEvent.click(screen.getByRole("combobox", { name: "Auth Type" }));
      fireEvent.click(await screen.findByRole("option", { name: "None" }));
      await waitFor(() => expect(ipc.setLLMProvider).toHaveBeenLastCalledWith(JSON.stringify(OLLAMA_CLOUD)));
    });

    it("while another provider is in use, a token is only saved", async () => {
      useConfigStore.setState({ llmProvider: "ollama", llmModel: "llama3.2" });
      render(<LLMSettings />);
      fireEvent.click(screen.getByRole("button", { name: /^Custom\b/ }));
      const token = await screen.findByPlaceholderText("Bearer token…");
      fireEvent.change(token, { target: { value: "the-key" } });
      fireEvent.blur(token);
      await waitFor(() => expect(ipc.storeApiKey).toHaveBeenCalledWith("custom", "the-key"));
      expect(ipc.setLLMProvider).not.toHaveBeenCalled();
    });
  });

  // ARK Shoulder: comportamento sostituito dalla scelta "solo ChatGPT" (trascrizione e risposte OpenAI, nessun altro motore).
  it.skip("the bottom Use button takes the same path", async () => {
    render(
      <>
        <LLMSettings />
        <ServiceStatusBar />
      </>,
    );
    fireEvent.click(chatGptCard());
    await screen.findByText("Connected as me@example.com");
    fireEvent.click(screen.getByRole("button", { name: /use chatgpt for ai responses/i }));
    await waitFor(() => expect(footerShowsChatGpt()).toBe(true));
    expect(ipc.setActiveModel).toHaveBeenCalledWith("chatgpt_plan", "gpt-5");
  });

  // ARK Shoulder: comportamento sostituito dalla scelta "solo ChatGPT" (trascrizione e risposte OpenAI, nessun altro motore).
  it.skip("after an answer has streamed, the footer shows the newly activated provider, not the last stream's", async () => {
    // An answer streamed with Groq earlier in the meeting; the stream store
    // keeps its provider/model until the meeting ends.
    useConfigStore.setState({ llmProvider: "groq", llmModel: "llama-3.3-70b", lastModelByProvider: { groq: "llama-3.3-70b", openai: "gpt-4o" } });
    useStreamStore.setState({ isStreaming: false, currentProvider: "groq", currentModel: "llama-3.3-70b" });
    render(<ServiceStatusBar />);

    await act(async () => {
      await useConfigStore.getState().activateLLMProvider("openai");
    });
    const chip = screen.getByRole("button", { name: /^AI:/ });
    expect(chip).toHaveAttribute("aria-label", expect.stringContaining("OpenAI"));
    expect(chip).not.toHaveAttribute("aria-label", expect.stringContaining("Groq"));

    // While an answer streams, the chip names what actually serves it.
    act(() => useStreamStore.setState({ isStreaming: true, currentProvider: "ollama", currentModel: "llama3.2" }));
    expect(screen.getByRole("button", { name: /^AI:/ })).toHaveAttribute("aria-label", expect.stringContaining("Ollama"));
    act(() => useStreamStore.setState({ isStreaming: false, currentProvider: "", currentModel: "" }));
  });

  it("a provider switched in the footer is reflected in open Settings", async () => {
    render(<LLMSettings />);
    // Settings opened while Ollama is active: Ollama is the selected card.
    expect(screen.getByRole("button", { name: /^Ollama/ })).toHaveAttribute("aria-pressed", "true");

    // The footer in the other window switches to ChatGPT; the store's
    // cross-window sync (onKeyChange) applies it here.
    act(() => useConfigStore.setState({ llmProvider: "chatgpt_plan", llmModel: "gpt-5" }));

    expect(screen.getByText(/In use: ChatGPT · gpt-5/)).toBeInTheDocument();
    // Settings shows the provider that is actually active...
    expect(chatGptCard()).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^Ollama/ })).toHaveAttribute("aria-pressed", "false");
    // ...and doesn't offer to "activate" the provider that was just replaced.
    expect(screen.queryByRole("button", { name: /for ai responses$/i })).not.toBeInTheDocument();
  });
});
