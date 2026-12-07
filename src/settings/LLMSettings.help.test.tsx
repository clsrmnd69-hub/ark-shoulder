// Every control on the AI providers tab and the OpenRouter catalog has hover help (no allowlist).
// CliAgentSettings (subscription cards) and ThinkingSettings are other screens with their own tests,
// so they are stubbed out here.

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll, afterAll } from "vitest";
import type { ModelInfo, OpenRouterModel } from "../lib/types";

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ set: async () => {}, get: async () => undefined, onKeyChange: async () => () => {} }),
}));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("./CliAgentSettings", () => ({ CliAgentSettings: () => null }));
vi.mock("./ThinkingSettings", () => ({ ThinkingSettings: () => null }));

const MODELS: ModelInfo[] = Array.from({ length: 12 }, (_, i) => ({
  id: `model-${i}`,
  name: `Model ${i}`,
  context_window: 128000,
})) as ModelInfo[];

const ipc = vi.hoisted(() => ({ listModels: vi.fn(), listOpenRouterModels: vi.fn() }));

vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  testLLMConnection: async () => false,
  hasApiKey: async () => false,
  getApiKey: async () => "fake-test-key",
  storeApiKey: async () => {},
  listModels: (...a: unknown[]) => ipc.listModels(...a),
  listOpenRouterModels: (...a: unknown[]) => ipc.listOpenRouterModels(...a),
  setActiveModel: async () => {},
  getLLMProviders: async () => [],
}));

import { LLMSettings } from "./LLMSettings";
import { OpenRouterModelCatalog } from "./openrouter/OpenRouterModelCatalog";
import { resetAgentStoreForTests } from "../stores/agentStore";
import { DEFAULT_CLI_AGENT_CONFIGS, useConfigStore } from "../stores/configStore";
import { expectHelpOnEveryControl } from "../test/helpCoverage";
import { setShowAdvanced } from "./AdvancedSection";

// The expert parts of the page are in closed "Advanced" sections: these tests look at every control, so they open them.
beforeAll(() => setShowAdvanced(true));
afterAll(() => setShowAdvanced(false));

function orModel(i: number, over: Partial<OpenRouterModel> = {}): OpenRouterModel {
  return {
    id: `vendor/model-${i}`,
    name: `Vendor Model ${i}`,
    provider_name: "Vendor",
    description: "A model for tests",
    created: Math.floor(Date.now() / 1000) - 3600,
    context_length: 128000,
    max_completion_tokens: 8000,
    pricing: { prompt: 1.5, completion: 6 },
    is_free: false,
    modality: "text->text",
    input_modalities: ["text"],
    output_modalities: ["text"],
    tokenizer: "x",
    supports_tools: true,
    supports_reasoning: true,
    supports_web_search: true,
    ...over,
  };
}

beforeEach(() => {
  resetAgentStoreForTests();
  useConfigStore.setState({
    llmProvider: "groq",
    llmModel: "llama-3.3-70b",
    lastModelByProvider: { groq: "llama-3.3-70b" },
    cliAgentConfigs: DEFAULT_CLI_AGENT_CONFIGS,
    verifiedCloudProviders: [],
    customLlmBaseUrl: "https://api.example.com",
    customLlmAuthType: "bearer",
    openrouterFavorites: ["vendor/model-1"],
    openrouterRecentlyUsed: ["vendor/model-2", "vendor/model-3"],
  });
  ipc.listModels.mockReset().mockResolvedValue(MODELS);
  ipc.listOpenRouterModels.mockReset().mockResolvedValue([0, 1, 2, 3, 4].map((i) => orModel(i, i === 3 ? { is_free: true } : {})));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// The header of a closed "Advanced" section explains itself on its second line: it needs no hover help.
const ADVANCED_HEADERS = { allow: [/^(Advanced|Other services \(advanced\))/] };

function pick(name: RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
}

describe("LLM providers: help on every control", () => {
  it("API provider in use (key, connection, model)", async () => {
    const { container } = render(<LLMSettings />);
    await screen.findByPlaceholderText(/access key here$/);
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);
  });

  it("a cloud provider that is only viewed (adds the Use buttons) with its models loaded", async () => {
    const { container } = render(<LLMSettings />);
    pick(/^Claude \(Anthropic\)/);
    await screen.findByPlaceholderText(/access key here$/);
    fireEvent.click(screen.getByRole("button", { name: /Refresh the list/ }));
    await screen.findByRole("combobox", { name: "AI version" });
    expect(screen.getByRole("button", { name: "Use Claude (Anthropic)" })).toBeInTheDocument();
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);
  });

  it("a local provider", async () => {
    const { container } = render(<LLMSettings />);
    pick(/^Ollama\b/);
    await screen.findByText(/^Ollama (runs on this PC|is off)/);
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);
  });

  it("Custom, with a token", async () => {
    const { container } = render(<LLMSettings />);
    pick(/^Custom\b/);
    await screen.findByPlaceholderText("Bearer token…");
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);
    // Auth type None hides the token box and stays covered.
    fireEvent.click(screen.getByRole("combobox", { name: "Auth Type" }));
    fireEvent.click(await screen.findByRole("option", { name: "None" }));
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);
  });

  it("OpenRouter with the model catalog open", async () => {
    const { container } = render(<LLMSettings />);
    pick(/^OpenRouter\b/);
    await screen.findByPlaceholderText(/access key here$/);
    fireEvent.click(screen.getByRole("button", { name: /Refresh the list/ }));
    await screen.findByPlaceholderText("Search models…");
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);
  });
});

describe("OpenRouter catalog: help on every control", () => {
  const models = Array.from({ length: 60 }, (_, i) => orModel(i, i === 3 ? { is_free: true } : {}));

  it("shows favorites, recently used, filters, cards and Show more, all with help", () => {
    const { container } = render(<OpenRouterModelCatalog models={models} />);
    expect(screen.getByText("★ Favorites")).toBeInTheDocument();
    expect(screen.getByText("Recently Used")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Show more/ })).toBeInTheDocument();
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);
  });

  it("the empty state offers a Reset filters button with help", async () => {
    const { container } = render(<OpenRouterModelCatalog models={models} />);
    fireEvent.change(screen.getByPlaceholderText("Search models…"), { target: { value: "zzz-no-such-model" } });
    await waitFor(() => expect(screen.getByText("No models match your filters")).toBeInTheDocument());
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);
  });

  it("uses a translated count with a plural", () => {
    render(<OpenRouterModelCatalog models={[orModel(1)]} />);
    expect(screen.getByText("1 model")).toBeInTheDocument();
  });
});
