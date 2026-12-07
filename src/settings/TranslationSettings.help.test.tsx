// Every control on the Translation tab has hover help. No allowlist.
// The OPUS-MT model manager is its own component (W3's files), so it is stubbed here.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ set: async () => {}, get: async () => undefined, onKeyChange: async () => () => {} }),
}));

const ipc = vi.hoisted(() => ({
  hasApiKey: vi.fn(),
  getApiKey: vi.fn(),
  getTranslationLanguages: vi.fn(),
  listOpusMtModels: vi.fn(),
  setTranslationProvider: vi.fn(),
  testTranslationConnection: vi.fn(),
  storeApiKey: vi.fn(),
  deleteApiKey: vi.fn(),
}));
vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  ...ipc,
}));
vi.mock("./OpusMtModelManager", () => ({ OpusMtModelManager: () => <div data-testid="opus-mt-manager" /> }));

import { TranslationSettings } from "./TranslationSettings";
import { useTranslationStore } from "../stores/translationStore";
import { expectHelpOnEveryControl } from "../test/helpCoverage";
import { setShowAdvanced } from "./AdvancedSection";

// The "Advanced" opener is a disclosure button: the line under it says what is inside.
const ALLOW = { allow: [/^Advanced/] };

async function renderTab() {
  let utils!: ReturnType<typeof render>;
  await act(async () => {
    utils = render(<TranslationSettings />);
  });
  return utils;
}

beforeEach(() => {
  ipc.hasApiKey.mockResolvedValue(false);
  ipc.getApiKey.mockResolvedValue(null);
  ipc.getTranslationLanguages.mockResolvedValue([]);
  ipc.listOpusMtModels.mockResolvedValue([]);
  ipc.setTranslationProvider.mockResolvedValue(undefined);
  ipc.testTranslationConnection.mockResolvedValue({ connected: true, language_count: 30, response_ms: 120, error: null });
  // ARK Shoulder: cloud translation tolta (Microsoft, Google, DeepL); OPUS-MT is the active provider here.
  useTranslationStore.setState({ provider: "opus-mt" });
});
afterEach(() => {
  cleanup();
  setShowAdvanced(false);
});

describe("Translation settings help coverage", () => {
  it("the local providers, with no key to ask for", async () => {
    const { container } = await renderTab();
    expect(container.querySelector("input[type=password]")).toBeNull();
    expectHelpOnEveryControl(container, ALLOW);
  });

  it("the LLM provider with Make Active offered", async () => {
    const { container } = await renderTab();
    fireEvent.click(screen.getByRole("button", { name: /Translation with the AI/ }));
    expect(screen.getByRole("button", { name: /Use Translation with the AI to translate/ })).toBeInTheDocument();
    expectHelpOnEveryControl(container, ALLOW);
  });

  it("OPUS-MT selected", async () => {
    const { container } = await renderTab();
    fireEvent.click(screen.getByRole("button", { name: /On-PC translator/ }));
    expect(screen.getByTestId("opus-mt-manager")).toBeInTheDocument();
    expectHelpOnEveryControl(container, ALLOW);
  });

  it("asks for the spoken language before the one to translate into", async () => {
    await renderTab();
    const names = screen.getAllByRole("combobox").map((c) => c.getAttribute("aria-label") ?? c.textContent);
    const spoken = names.findIndex((n) => /Spoken language/.test(n ?? ""));
    const into = names.findIndex((n) => /Translate into/.test(n ?? ""));
    expect(spoken).toBeGreaterThan(-1);
    expect(into).toBeGreaterThan(spoken);
  });

  it("keeps the expert options in Advanced, reachable", async () => {
    useTranslationStore.setState({ provider: "llm" });
    const { container } = await renderTab();
    expect(screen.queryByRole("switch", { name: "Keep translations" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Advanced/ }));
    expect(screen.getByRole("switch", { name: "Keep translations" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Test connection/ })).toBeInTheDocument();
    expectHelpOnEveryControl(container, ALLOW);
  });

  it("has no title attributes", async () => {
    const { container } = await renderTab();
    expect(container.querySelectorAll("[title]")).toHaveLength(0);
  });
});
