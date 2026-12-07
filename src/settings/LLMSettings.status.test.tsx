// Settings > LLM providers: which provider is in use, which one is being
// viewed, and which are ready are three different things on screen.

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll, afterAll } from "vitest";
import type { ClaudeCliStatus } from "../lib/types";

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ set: async () => {}, get: async () => undefined, onKeyChange: async () => () => {} }),
}));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));

// ARK Shoulder: "Sign in with ChatGPT" (chatgpt_plan) is the subscription provider; CLI agents are removed.
const siwc = vi.hoisted(() => ({ signedIn: true }));
vi.mock("../lib/siwc", () => ({
  siwcStatus: async () => ({ signed_in: siwc.signedIn, account: siwc.signedIn ? "me@example.com" : null }),
  siwcSignIn: async () => ({ signed_in: true, account: "me@example.com" }),
  siwcSignOut: async () => ({ signed_in: false, account: null }),
  siwcCancelSignIn: async () => undefined,
  onSiwcLoginLink: async () => () => {},
}));

const ipc = vi.hoisted(() => ({
  cliAgentStatus: vi.fn(),
  testLLMConnection: vi.fn(),
  hasApiKey: vi.fn(),
}));

vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  cliAgentStatus: (kind: string) => ipc.cliAgentStatus(kind),
  cliAgentModels: async () => [],
  getAgentSessions: async () => [],
  testLLMConnection: (...a: unknown[]) => ipc.testLLMConnection(...a),
  hasApiKey: (...a: unknown[]) => ipc.hasApiKey(...a),
  getApiKey: async () => null,
  listModels: async () => [],
  listLocalSTTEngines: async () => [],
  getLLMProviders: async () => [],
}));

import { LLMSettings } from "./LLMSettings";
import { resetAgentStoreForTests } from "../stores/agentStore";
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

/** Which local servers answer, by provider_type. */
let localUp: Record<string, boolean>;

function card(name: RegExp): HTMLElement {
  return screen.getByRole("button", { name });
}

describe("LLM provider cards: in use, viewing, status", () => {
  beforeEach(() => {
    resetAgentStoreForTests();
    localUp = { ollama: true, lm_studio: false };
    useConfigStore.setState({
      llmProvider: "groq",
      llmModel: "llama-3.3-70b",
      lastModelByProvider: { groq: "llama-3.3-70b" },
      cliAgentConfigs: DEFAULT_CLI_AGENT_CONFIGS,
      verifiedCloudProviders: [],
      customLlmBaseUrl: "",
    });
    ipc.cliAgentStatus.mockReset().mockResolvedValue(LOGGED_IN);
    siwc.signedIn = true;
    ipc.testLLMConnection
      .mockReset()
      .mockImplementation(async (json: string) => localUp[JSON.parse(json).provider_type] ?? false);
    ipc.hasApiKey.mockReset().mockImplementation(async (p: string) => p === "groq");
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("marks exactly the provider in use with an In use pill (API provider)", async () => {
    render(<LLMSettings />);
    await screen.findByText("Off");
    expect(screen.getAllByText("In use")).toHaveLength(1);
    expect(within(card(/^Groq\b/)).getByText("In use")).toBeInTheDocument();
    expect(card(/^Groq\b/)).toHaveAttribute("aria-label", "Groq, ready, in use");
    expect(screen.getByText(/In use: Groq · llama-3\.3-70b/)).toBeInTheDocument();
  });

  it("marks exactly the provider in use with an In use pill (ChatGPT plan)", async () => {
    useConfigStore.setState({ llmProvider: "chatgpt_plan", llmModel: "gpt-5" });
    render(<LLMSettings />);
    await screen.findByText("Off");
    expect(screen.getAllByText("In use")).toHaveLength(1);
    expect(within(card(/^ChatGPT\b/)).getByText("In use")).toBeInTheDocument();
    await waitFor(() => expect(card(/^ChatGPT\b/)).toHaveAttribute("aria-label", "ChatGPT, ready, in use"));
    expect(card(/^Groq\b/)).toHaveAttribute("aria-label", "Groq, ready, not in use");
    expect(screen.getByText(/In use: ChatGPT · gpt-5/)).toBeInTheDocument();
  });

  it("never uses the word Active", async () => {
    render(<LLMSettings />);
    await screen.findByText("Off");
    fireEvent.click(card(/^Ollama\b/));
    expect(screen.queryByText(/\bActive\b/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /\bactive\b/i })).not.toBeInTheDocument();
  });

  it("viewing a provider that isn't in use says what ARK Shoulder is using, with the switch right there", async () => {
    useConfigStore.setState({ llmProvider: "chatgpt_plan", llmModel: "gpt-5" });
    render(<LLMSettings />);
    fireEvent.click(card(/^Ollama\b/));
    expect(screen.getByText("Viewing Ollama. ARK Shoulder is using ChatGPT.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use Ollama" })).toBeEnabled();
    // Viewing is a quiet ring, not the In use pill.
    expect(card(/^Ollama\b/)).toHaveAttribute("aria-pressed", "true");
    expect(within(card(/^Ollama\b/)).queryByText("In use")).not.toBeInTheDocument();
    expect(screen.getAllByText("In use")).toHaveLength(1);
  });

  it("viewing the provider in use shows no Viewing line", async () => {
    render(<LLMSettings />);
    expect(screen.queryByText(/^Viewing /)).not.toBeInTheDocument();
  });

  it("viewing ChatGPT while another provider is in use says so, with its sign-in card", async () => {
    siwc.signedIn = false;
    render(<LLMSettings />);
    fireEvent.click(card(/^ChatGPT\b/));
    expect(await screen.findByText("Viewing ChatGPT. ARK Shoulder is using Groq.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use ChatGPT" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Sign in with ChatGPT" })).toBeInTheDocument();
  });

  it("shows No key, Ready, Not running and Not set up from the provider itself", async () => {
    render(<LLMSettings />);
    await waitFor(() => expect(within(card(/^LM Studio\b/)).getByText("Off")).toBeInTheDocument());
    expect(within(card(/^OpenAI\b/)).getByText("Needs the access key")).toBeInTheDocument();
    expect(within(card(/^Groq\b/)).getByText("Ready")).toBeInTheDocument();
    expect(within(card(/^Ollama\b/)).getByText("Ready")).toBeInTheDocument();
    expect(within(card(/^Custom\b/)).getByText("Not set up")).toBeInTheDocument();
    expect(card(/^OpenAI\b/)).toHaveAttribute("aria-label", "OpenAI, needs the access key, not in use");
    expect(card(/^LM Studio\b/)).toHaveAttribute("aria-label", "LM Studio, off, not in use");
    // "Local" is not a status.
    expect(within(card(/^Ollama\b/)).queryByText(/^Local$/)).not.toBeInTheDocument();
  });

  it("probes each local server once when the panel opens, and doesn't repeat", async () => {
    const { rerender } = render(<LLMSettings />);
    await screen.findByText("Off");
    fireEvent.click(card(/^OpenAI\b/));
    rerender(<LLMSettings />);
    expect(ipc.testLLMConnection).toHaveBeenCalledTimes(2);
  });

  it("a local server that doesn't answer in time is Not running", async () => {
    vi.useFakeTimers();
    try {
      ipc.testLLMConnection.mockImplementation(() => new Promise(() => {}));
      render(<LLMSettings />);
      expect(within(card(/^Ollama\b/)).getByText("Checking…")).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(3500);
      expect(within(card(/^Ollama\b/)).getByText("Off")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a manual Test Connection result isn't overwritten by the opening check timing out", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      // The two opening probes never answer; the manual test (third call) succeeds.
      ipc.testLLMConnection.mockImplementation(() => (++calls <= 2 ? new Promise(() => {}) : Promise.resolve(true)));
      render(<LLMSettings />);
      fireEvent.click(card(/^Ollama\b/));
      fireEvent.click(screen.getByRole("button", { name: /Check that it works/ }));
      await vi.advanceTimersByTimeAsync(100);
      expect(within(card(/^Ollama\b/)).getByText("Ready")).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(3500);
      expect(within(card(/^Ollama\b/)).getByText("Ready")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ChatGPT signed in but not in use is Ready, not In use", async () => {
    render(<LLMSettings />);
    await waitFor(() => expect(within(card(/^ChatGPT\b/)).getByText("Ready")).toBeInTheDocument());
    expect(card(/^ChatGPT\b/)).toHaveAttribute("aria-label", "ChatGPT, ready, not in use");
    expect(within(card(/^ChatGPT\b/)).queryByText("In use")).not.toBeInTheDocument();
  });

  it("ChatGPT not signed in and in use says it is chosen but not working, and the banner says to sign in", async () => {
    siwc.signedIn = false;
    useConfigStore.setState({ llmProvider: "chatgpt_plan", llmModel: "gpt-5" });
    render(<LLMSettings />);
    await waitFor(() => expect(within(card(/^ChatGPT\b/)).getByText("Chosen, but not working")).toBeInTheDocument());
    expect(card(/^ChatGPT\b/)).toHaveAttribute("aria-label", "ChatGPT, chosen, but not working, in use");
    expect(screen.getByText("The AI is not ready yet")).toBeInTheDocument();
    expect(screen.getByText("Sign in with ChatGPT below.")).toBeInTheDocument();
  });

  // ARK Shoulder: CLI agents (Claude Code, Codex, Antigravity, OpenCode) removed: no tiles, no Fast/Deep banner.
  it("offers no CLI agent tile, even when one is installed and logged in", async () => {
    render(<LLMSettings />);
    await screen.findByText("Off");
    for (const name of [/^Claude(?! \(Anthropic\))/, /^Codex\b/, /^Antigravity\b/, /^OpenCode\b/]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });
});

describe("Custom Test Connection errors", () => {
  beforeEach(() => {
    resetAgentStoreForTests();
    useConfigStore.setState({
      llmProvider: "groq",
      llmModel: "llama-3.3-70b",
      lastModelByProvider: {},
      cliAgentConfigs: DEFAULT_CLI_AGENT_CONFIGS,
      verifiedCloudProviders: [],
      customLlmBaseUrl: "https://api.example.com",
      customLlmAuthType: "none",
    });
    ipc.cliAgentStatus.mockReset().mockResolvedValue(LOGGED_IN);
    ipc.hasApiKey.mockReset().mockResolvedValue(false);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  async function testCustom() {
    render(<LLMSettings />);
    fireEvent.click(card(/^Custom\b/));
    ipc.testLLMConnection.mockReset().mockRejectedValue(
      "Connection test failed: Authentication failed: the server refused the request (HTTP 401). Cloud APIs usually need Auth Type Bearer Token.",
    );
    fireEvent.click(await screen.findByRole("button", { name: /Check that it works/ }));
  }

  it("shows why the server refused it, from the backend's plain-string error", async () => {
    await testCustom();
    expect(await screen.findByText(/the server refused the request \(HTTP 401\)/)).toBeInTheDocument();
    expect(screen.getByText(/Auth Type Bearer Token/)).toBeInTheDocument();
    expect(screen.queryByText("Connection failed")).not.toBeInTheDocument();
    expect(screen.queryByText(/Connection test failed/)).not.toBeInTheDocument();
  });
});
