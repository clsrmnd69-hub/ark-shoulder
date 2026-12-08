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

// ARK Shoulder: CLI agents (Claude Code, Codex, Antigravity, OpenCode) removed from the wizard. Its
// main way, already chosen, is "Sign in with ChatGPT": the model is picked by the app. Every other
// provider (and the model list) is under "Other options", closed at first.
describe("LLMSetupStep (first-run wizard)", () => {
  const activate = vi.fn(async (provider: string, options?: { model?: string }) => {
    useConfigStore.setState({ llmProvider: provider as never, llmModel: options?.model ?? "" });
  });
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

  it("Sign in with ChatGPT is the whole step: the plan is activated with its best model, with no choice to make", async () => {
    siwc.siwcSignIn.mockResolvedValue({ signed_in: true, account: "me@example.com" });
    ipc.listModels.mockResolvedValue([
      { id: "gpt-5-mini", name: "GPT-5 mini", provider: "chatgpt_plan" },
      { id: "gpt-5", name: "GPT-5", provider: "chatgpt_plan" },
    ]);
    const onReady = vi.fn();
    render(<LLMSetupStep ollamaRunning={false} ollamaModels={[]} lmStudioRunning={false} lmStudioModels={[]} onReadyChange={onReady} />);
    // Nothing technical on the screen before the sign-in: no model list, no provider, no API key.
    expect(screen.queryByLabelText("AI version to use")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("API key")).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with ChatGPT" }));
    expect(await screen.findByText("Connected as me@example.com")).toBeInTheDocument();
    await waitFor(() => expect(ipc.listModels).toHaveBeenCalledWith(JSON.stringify({ provider_type: "chatgpt_plan" })));
    await waitFor(() =>
      expect(activate).toHaveBeenCalledWith("chatgpt_plan", { model: "gpt-5", providerConfig: JSON.stringify({ provider_type: "chatgpt_plan" }) }),
    );
    // The step says it is done, and tells the wizard so (its footer turns to the red "Next").
    expect(await screen.findByText("ChatGPT is connected.")).toBeInTheDocument();
    expect(onReady).toHaveBeenLastCalledWith(true);
    // The model can still be changed, under "Other options".
    expect(screen.queryByLabelText("AI version to use")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Other options" }));
    expect(((await screen.findByLabelText("AI version to use")) as HTMLSelectElement).value).toBe("gpt-5");
  });

  it("signed in but the model list fails: the step does not say done, it says what happened and offers Try again", async () => {
    siwc.siwcSignIn.mockResolvedValue({ signed_in: true, account: "me@example.com" });
    ipc.listModels.mockRejectedValue(new Error("403 Forbidden"));
    const onReady = vi.fn();
    render(<LLMSetupStep ollamaRunning={false} ollamaModels={[]} lmStudioRunning={false} lmStudioModels={[]} onReadyChange={onReady} />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with ChatGPT" }));
    // Out in the open (not under "Other options"), in plain words, with the button.
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("ChatGPT is not ready yet.");
    expect(alert).not.toHaveTextContent("403");
    expect(screen.queryByText("ChatGPT is connected.")).not.toBeInTheDocument();
    expect(activate).not.toHaveBeenCalled();
    expect(onReady).toHaveBeenLastCalledWith(false);
    // Try again, this time the list arrives: now it is done.
    ipc.listModels.mockResolvedValue([{ id: "gpt-5", name: "GPT-5", provider: "chatgpt_plan" }]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("ChatGPT is connected.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(onReady).toHaveBeenLastCalledWith(true);
  });

  it("an empty model list is a failure too, never a silent done", async () => {
    siwc.siwcSignIn.mockResolvedValue({ signed_in: true, account: "me@example.com" });
    ipc.listModels.mockResolvedValue([]);
    const onReady = vi.fn();
    render(<LLMSetupStep ollamaRunning={false} ollamaModels={[]} lmStudioRunning={false} lmStudioModels={[]} onReadyChange={onReady} />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with ChatGPT" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("ChatGPT is not ready yet.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(onReady).toHaveBeenLastCalledWith(false);
  });

  it("the step opens with the account connected but not in use: it finishes the job by itself", async () => {
    siwc.siwcStatus.mockResolvedValue({ signed_in: true, account: "me@example.com" });
    ipc.listModels.mockResolvedValue([{ id: "gpt-5", name: "GPT-5", provider: "chatgpt_plan" }]);
    const onReady = vi.fn();
    render(<LLMSetupStep ollamaRunning={false} ollamaModels={[]} lmStudioRunning={false} lmStudioModels={[]} onReadyChange={onReady} />);
    await waitFor(() =>
      expect(activate).toHaveBeenCalledWith("chatgpt_plan", { model: "gpt-5", providerConfig: JSON.stringify({ provider_type: "chatgpt_plan" }) }),
    );
    expect(activate).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("ChatGPT is connected.")).toBeInTheDocument();
    expect(onReady).toHaveBeenLastCalledWith(true);
  });

  it("without a sign-in the step is not ready, and a local AI found on this PC is not chosen in its place", async () => {
    const onReady = vi.fn();
    render(<LLMSetupStep ollamaRunning ollamaModels={["llama3.2"]} lmStudioRunning={false} lmStudioModels={[]} onReadyChange={onReady} />);
    await screen.findByRole("button", { name: "Sign in with ChatGPT" });
    expect(onReady).toHaveBeenLastCalledWith(false);
    expect(activate).not.toHaveBeenCalled();
    // The AI on this PC is offered under "Other options", not on the main screen of the step.
    expect(screen.queryByRole("button", { name: /^AI on your PC/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Other options" }));
    expect(screen.getByRole("button", { name: /^AI on your PC/ })).toHaveAttribute("aria-pressed", "false");
  });

  it("an API key provider is activated through the shared activation action once a model is picked", async () => {
    ipc.listModels.mockResolvedValue([{ id: "gpt-4o", name: "GPT-4o", provider: "openai" }]);
    wizard();
    // The first run says nothing about access keys: the OpenAI API key is under "Other options".
    await screen.findByRole("button", { name: "Sign in with ChatGPT" });
    expect(screen.queryByRole("button", { name: "Use an OpenAI access key" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Other options" }));
    fireEvent.click(screen.getByRole("button", { name: /^OpenAI/ }));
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
    // The API key services sit under "Other options", closed at first.
    expect(screen.queryByRole("button", { name: /^Anthropic/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Other options" }));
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
    fireEvent.click(screen.getByRole("button", { name: "Other options" }));
    fireEvent.click(screen.getByRole("button", { name: /^OpenAI/ }));
    expect(controlsWithoutHelp(container), "online").toEqual([]);
  });
});
