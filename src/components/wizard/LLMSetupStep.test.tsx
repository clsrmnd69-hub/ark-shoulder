import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClaudeCliStatus } from "../../lib/types";
import { controlsWithoutHelp } from "../../test/helpCoverage";

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ set: async () => {}, get: async () => undefined, onKeyChange: async () => () => {} }),
}));

const ipc = vi.hoisted(() => ({ cliAgentStatus: vi.fn(), cliAgentModels: vi.fn(), openCliLoginTerminal: vi.fn(), listModels: vi.fn() }));
vi.mock("../../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/ipc")>()),
  cliAgentStatus: (kind: string) => ipc.cliAgentStatus(kind),
  cliAgentModels: (...a: unknown[]) => ipc.cliAgentModels(...a),
  openCliLoginTerminal: (...a: unknown[]) => ipc.openCliLoginTerminal(...a),
  listModels: (configJson: string) => ipc.listModels(configJson),
}));

const siwc = vi.hoisted(() => ({ siwcStatus: vi.fn(), siwcSignIn: vi.fn(), siwcSignOut: vi.fn() }));
vi.mock("../../lib/siwc", () => ({
  siwcStatus: () => siwc.siwcStatus(),
  siwcSignIn: () => siwc.siwcSignIn(),
  siwcSignOut: () => siwc.siwcSignOut(),
  siwcCancelSignIn: async () => undefined,
  onSiwcLoginLink: async () => () => {},
}));

import { LLMSetupStep } from "./LLMSetupStep";
import { resetAgentStoreForTests } from "../../stores/agentStore";
import { DEFAULT_CLI_AGENT_CONFIGS, useConfigStore } from "../../stores/configStore";

const LOGGED_IN: ClaudeCliStatus = {
  installed: true,
  binary_path: "claude.exe",
  version: "2.1.0",
  auth: { logged_in: true, auth_method: "claude.ai", subscription_type: "max", email: "me@example.com", login: "subscription" },
  npm_only: false, required_version: null,
};

// ARK Shoulder: CLI agents (Claude Code, Codex, Antigravity, OpenCode) removed from the wizard; its
// first and easiest way is "Sign in with ChatGPT", next to the providers with an API key.
describe("LLMSetupStep (first-run wizard)", () => {
  const activate = vi.fn(async () => {});
  const wizard = () => render(<LLMSetupStep ollamaRunning={false} ollamaModels={[]} lmStudioRunning={false} lmStudioModels={[]} />);

  beforeEach(() => {
    resetAgentStoreForTests();
    ipc.cliAgentStatus.mockReset().mockResolvedValue(LOGGED_IN);
    ipc.cliAgentModels.mockReset().mockResolvedValue([]);
    ipc.listModels.mockReset().mockResolvedValue([]);
    activate.mockClear();
    ipc.openCliLoginTerminal.mockReset().mockResolvedValue(undefined);
    siwc.siwcStatus.mockReset().mockResolvedValue({ signed_in: false, account: null });
    siwc.siwcSignIn.mockReset();
    siwc.siwcSignOut.mockReset();
    useConfigStore.setState({ llmProvider: "ollama", llmModel: "", activateLLMProvider: activate, cliAgentConfigs: DEFAULT_CLI_AGENT_CONFIGS, cliAgentModels: {} });
  });

  afterEach(() => cleanup());

  it("Sign in with ChatGPT uses the plan, lists its models, and one pick activates it through the shared action", async () => {
    siwc.siwcSignIn.mockResolvedValue({ signed_in: true, account: "me@example.com" });
    ipc.listModels.mockResolvedValue([{ id: "gpt-5", name: "GPT-5", provider: "chatgpt_plan" }]);
    wizard();
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with ChatGPT" }));
    expect(await screen.findByText("Connected as me@example.com")).toBeInTheDocument();
    await waitFor(() => expect(ipc.listModels).toHaveBeenCalledWith(JSON.stringify({ provider_type: "chatgpt_plan" })));
    const model = (await screen.findByLabelText("AI version to use")) as HTMLSelectElement;
    fireEvent.change(model, { target: { value: "gpt-5" } });
    await waitFor(() =>
      expect(activate).toHaveBeenCalledWith("chatgpt_plan", { model: "gpt-5", providerConfig: JSON.stringify({ provider_type: "chatgpt_plan" }) }),
    );
  });

  it("an API key provider is activated through the shared activation action once a model is picked", async () => {
    ipc.listModels.mockResolvedValue([{ id: "gpt-4o", name: "GPT-4o", provider: "openai" }]);
    wizard();
    // The ChatGPT card's own link switches to the OpenAI API key.
    fireEvent.click(await screen.findByRole("button", { name: "Use an OpenAI access key" }));
    expect(screen.getByRole("button", { name: /^OpenAI/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(screen.getByLabelText("API key"), { target: { value: "sk-test" } });
    fireEvent.click(screen.getByRole("button", { name: "Load models" }));
    const model = (await screen.findByLabelText("AI version to use")) as HTMLSelectElement;
    fireEvent.change(model, { target: { value: "gpt-4o" } });
    await waitFor(() =>
      expect(activate).toHaveBeenCalledWith("openai", { model: "gpt-4o", providerConfig: JSON.stringify({ provider_type: "openai", api_key: "sk-test" }) }),
    );
  });

  it("offers Grok and the other API key providers, and no CLI agent even when one is installed and logged in", async () => {
    wizard();
    expect(await screen.findByRole("button", { name: "Sign in with ChatGPT" })).toBeInTheDocument();
    // The API key services sit under "Other services", closed at first.
    expect(screen.queryByRole("button", { name: /^Anthropic/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Other services and advanced options" }));
    for (const name of [/^Anthropic/, /^OpenAI/, /^xAI Grok/, /^Groq/]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    for (const name of [/^Claude/, /^Codex/, /^Antigravity/, /^OpenCode/]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("every control has hover help: local providers, the ChatGPT plan, and the online providers", async () => {
    const { container } = render(<LLMSetupStep ollamaRunning lmStudioRunning ollamaModels={["llama3.2"]} lmStudioModels={[]} />);
    await screen.findByRole("button", { name: "Sign in with ChatGPT" });
    expect(controlsWithoutHelp(container), "local").toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Other services and advanced options" }));
    fireEvent.click(screen.getByRole("button", { name: /^OpenAI/ }));
    expect(controlsWithoutHelp(container), "online").toEqual([]);
  });
});
