// The built-in action names on screen follow the interface language (checked with the pseudo-locale,
// which marks every catalog string), while a name the user typed is shown untouched. The meeting
// window and Settings show a built-in's longer meeting-window name ("What to say"); past answers keep
// the short catalog name.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({
    get: async () => undefined,
    set: async () => {},
    save: async () => {},
    onKeyChange: async () => () => {},
  }),
}));
vi.mock("./ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ipc")>()),
  getActionConfigs: vi.fn(async () => {
    throw new Error("no backend in tests");
  }),
  updateActionConfigs: vi.fn(async () => {}),
  setCustomInstructions: vi.fn(async () => {}),
}));

import { pseudoize, setLanguage } from "../i18n";
import { ModeButtons } from "../overlay/ModeButtons";
import { SelectionBar } from "../overlay/SelectionBar";
import { AIResponsePanel } from "../overlay/AIResponsePanel";
import { AIActionsSettings } from "../settings/AIActionsSettings";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { useStreamStore } from "../stores/streamStore";
import { setShowAdvanced } from "../settings/AdvancedSection";
import type { ActionConfig } from "./types";

const base = useAIActionsStore.getState().configs;

/** The default actions, with one built-in renamed and one custom action added. */
function withRenamed(mode: string, name: string) {
  const actions: Record<string, ActionConfig> = { ...base.actions, [mode]: { ...base.actions[mode], name } };
  actions.Mine = { ...base.actions.Assist, id: "Mine", mode: "Mine", name: "Mine", isBuiltIn: false };
  useAIActionsStore.setState({ isLoaded: true, configs: { ...base, actions } });
}

beforeEach(() => {
  withRenamed("Recap", "Wrap up");
});

afterEach(async () => {
  cleanup();
  useStreamStore.getState().resetForMeeting();
  useAIActionsStore.setState({ configs: base });
  await setLanguage("en");
});

const names = (container: HTMLElement) => Array.from(container.querySelectorAll("button span")).map((s) => s.textContent);
/** The names in the assistant's "More actions" menu (opened for it). */
function menuNames(): string[] {
  if (!screen.queryByRole("menu")) fireEvent.click(screen.getByRole("button", { name: new RegExp(`^(More actions|${pseudoize("More actions").replace(/[[\]]/g, "\\$&")})`) }));
  return Array.from(screen.getByRole("menu").querySelectorAll('[role^="menuitem"]')).map((i) => i.textContent ?? "");
}
const has = (shown: string[], name: string) => shown.some((s) => s.startsWith(name));

describe("the assistant's actions (More actions)", () => {
  it("read in plain English", () => {
    render(<ModeButtons />);
    const shown = menuNames();
    for (const name of ["Suggestion", "What to say", "Shorten the answer", "Questions to ask", "Wrap up", "Type a question", "Mine"]) {
      expect(has(shown, name), name).toBe(true);
    }
  });

  it("show the built-in names from the catalog and a renamed or custom one as typed", async () => {
    await setLanguage("en-XA");
    render(<ModeButtons />);
    const shown = menuNames();
    for (const name of ["Suggestion", "What to say", "Shorten the answer", "Questions to ask", "Type a question"]) expect(has(shown, pseudoize(name)), name).toBe(true);
    expect(has(shown, "Wrap up")).toBe(true);
    expect(has(shown, "Mine")).toBe(true);
    expect(has(shown, "What to say")).toBe(false);
  });

  it("the main button follows a change of language while it is on screen", async () => {
    render(<ModeButtons />);
    expect(screen.getByRole("button", { name: "Suggest the answer" })).toBeTruthy();
    await act(() => setLanguage("en-XA"));
    expect(screen.getByRole("button", { name: pseudoize("Suggest the answer") })).toBeTruthy();
  });
});

describe("the transcript's selection bar", () => {
  it("shows the built-in names from the catalog", async () => {
    await setLanguage("en-XA");
    const { container } = render(<SelectionBar count={2} />);
    const shown = names(container);
    for (const name of ["Suggestion", "What to say", "Questions to ask"]) expect(shown).toContain(pseudoize(name));
  });
});

describe("the heading of an answer that is about no question", () => {
  it("says what a built-in does from the catalog, and keeps a renamed one as typed", async () => {
    await setLanguage("en-XA");
    useStreamStore.getState().setPending("WhatToSay", "r1");
    const first = render(<AIResponsePanel />);
    expect(screen.getByTestId("answer-heading").textContent).toBe(pseudoize("What you can say now"));
    first.unmount();
    useStreamStore.getState().resetForMeeting();
    useStreamStore.getState().setPending("Recap", "r2");
    render(<AIResponsePanel />);
    expect(screen.getByTestId("answer-heading").textContent).toBe("Wrap up");
  });
});

describe("Settings > AI Actions", () => {
  it("lists the built-ins translated, a renamed one and a custom one as typed", async () => {
    await setLanguage("en-XA");
    setShowAdvanced(true);
    render(<AIActionsSettings />);
    await screen.findByText(pseudoize("What to say"));
    for (const name of ["Suggestion", "Questions to ask", "Type a question"]) expect(screen.getByText(pseudoize(name))).toBeTruthy();
    expect(screen.getByText("Wrap up")).toBeTruthy();
    expect(screen.getAllByText("Mine").length).toBeGreaterThan(0);
    expect(screen.queryByText("What to say")).toBeNull();
    setShowAdvanced(false);
  });
});
