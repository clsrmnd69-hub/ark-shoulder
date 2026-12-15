// ARK Shoulder: ChatGPT and Gemini side by side, same weight, each with its own state; the
// chosen one connects with its key or, already saved, is put in use with one symmetric click.
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ set: async () => {}, get: async () => undefined, onKeyChange: async () => () => {} }),
}));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn(async () => undefined) }));

const keys = vi.hoisted(() => ({ saved: {} as Record<string, string> }));
const ipc = vi.hoisted(() => ({
  listModels: vi.fn(),
  storeApiKey: vi.fn(async (p: string, k: string) => {
    keys.saved[p] = k;
  }),
  getApiKey: vi.fn(async (p: string) => keys.saved[p] ?? null),
  hasApiKey: vi.fn(async (p: string) => p in keys.saved),
}));
vi.mock("../lib/ipc", async (orig) => ({
  ...(await orig<typeof import("../lib/ipc")>()),
  setLocalDiarization: vi.fn(async () => undefined),
  setSpeakerMemory: vi.fn(async () => undefined),
  ...ipc,
}));

import { ProviderChoice } from "./ProviderChoice";
import { useConfigStore } from "../stores/configStore";
import { loadNamespaces } from "../i18n";
import type { MeetingAudioConfig } from "../lib/types";

const OPENAI_KEY = "sk-proj-abcdefghijklmnopqrstuvwxyz0123";
const GOOGLE_KEY = "A".repeat(39);

const activate = vi.fn(async (provider: string, options?: { model?: string }) => {
  useConfigStore.setState({ llmProvider: provider as never, llmModel: options?.model ?? "" });
});

function config(llmProvider: string, llmModel: string, engine = "whisper_api") {
  const base = { stt_provider: engine, device_id: "" } as unknown as MeetingAudioConfig["you"];
  useConfigStore.setState({
    activateLLMProvider: activate as never,
    llmProvider: llmProvider as never,
    llmModel,
    lastModelByProvider: {},
    meetingAudioConfig: { you: { ...base }, them: { ...base }, recording_enabled: false, preset_name: null } as unknown as MeetingAudioConfig,
    sttProvider: engine as never,
  });
}

const card = (name: "ChatGPT" | "Gemini" | "Claude") => screen.getByRole("radio", { name: new RegExp(name) });

beforeEach(async () => {
  await loadNamespaces(["wizard"]);
  vi.clearAllMocks();
  keys.saved = {};
  ipc.listModels.mockImplementation(async (c: string) =>
    JSON.parse(c).provider_type === "gemini" ? [{ id: "models/gemini-2.5-flash", name: "gemini-2.5-flash" }] : [{ id: "gpt-5.5", name: "gpt-5.5" }],
  );
});
afterEach(() => cleanup());

describe("ProviderChoice", () => {
  it("fresh install: three equal choices, ChatGPT preselected, each with its own key field", async () => {
    config("ollama", "");
    const onReady = vi.fn();
    render(<ProviderChoice onReadyChange={onReady} />);
    expect(screen.getByRole("heading", { name: "Connect the AI" })).toBeInTheDocument();
    const group = screen.getByRole("radiogroup", { name: "AI service" });
    expect(within(group).getAllByRole("radio")).toHaveLength(3);
    expect(card("ChatGPT")).toHaveAttribute("aria-checked", "true");
    expect(card("Gemini")).toHaveAttribute("aria-checked", "false");
    expect(card("Claude")).toHaveAttribute("aria-checked", "false");
    await waitFor(() => expect(card("ChatGPT")).toHaveTextContent("Not connected"));
    expect(card("Gemini")).toHaveTextContent("Not connected");
    expect(await screen.findByLabelText("OpenAI key")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect and use ChatGPT" })).toBeDisabled();

    fireEvent.click(card("Gemini"));
    expect(card("Gemini")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText("Google Gemini key")).toBeInTheDocument();
    expect(screen.queryByLabelText("OpenAI key")).toBeNull();
    expect(screen.getByRole("button", { name: "Open Google AI Studio" })).toBeInTheDocument();
    expect(onReady).not.toHaveBeenCalledWith(true);
  });

  it("a new Google key: checked, then Gemini in use for answers and transcription, and the step is ready", async () => {
    config("ollama", "");
    const onReady = vi.fn();
    const onConnected = vi.fn();
    render(<ProviderChoice onReadyChange={onReady} onConnected={onConnected} />);
    fireEvent.click(card("Gemini"));
    fireEvent.change(await screen.findByLabelText("Google Gemini key"), { target: { value: GOOGLE_KEY } });
    fireEvent.click(screen.getByRole("button", { name: "Connect and use Gemini" }));
    await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    expect(activate).toHaveBeenCalledWith("gemini", expect.objectContaining({ model: "gemini-2.5-flash" }));
    const s = useConfigStore.getState();
    expect([s.meetingAudioConfig!.you.stt_provider, s.meetingAudioConfig!.them.stt_provider, s.sttProvider]).toEqual(["gemini_stt", "gemini_stt", "gemini_stt"]);
    expect(await screen.findByText("Gemini is in use")).toBeInTheDocument();
    await waitFor(() => expect(onReady).toHaveBeenLastCalledWith(true));
    expect(card("Gemini")).toHaveTextContent("In use");
  });

  it("both keys saved: one symmetric click each way, and no 'back to' button", async () => {
    keys.saved = { openai: OPENAI_KEY, whisper_api: OPENAI_KEY, gemini: GOOGLE_KEY };
    config("openai", "gpt-5.5");
    render(<ProviderChoice bare />);
    expect(screen.queryByRole("heading")).toBeNull();
    await waitFor(() => expect(card("Gemini")).toHaveTextContent("Connected"));
    expect(card("ChatGPT")).toHaveTextContent("In use");
    expect(screen.getByText("ChatGPT is in use")).toBeInTheDocument();
    expect(screen.queryByText(/back to/i)).toBeNull();

    fireEvent.click(card("Gemini"));
    fireEvent.click(screen.getByRole("button", { name: "Use Gemini" }));
    await waitFor(() => expect(card("Gemini")).toHaveTextContent("In use"));
    expect(activate).toHaveBeenLastCalledWith("gemini", { model: "gemini-2.5-flash" });
    expect(useConfigStore.getState().sttProvider).toBe("gemini_stt");
    await waitFor(() => expect(card("ChatGPT")).toHaveTextContent("Connected"));

    fireEvent.click(card("ChatGPT"));
    fireEvent.click(screen.getByRole("button", { name: "Use ChatGPT" }));
    await waitFor(() => expect(card("ChatGPT")).toHaveTextContent("In use"));
    expect(activate).toHaveBeenLastCalledWith("openai", { model: "gpt-5.5" });
    expect(useConfigStore.getState().sttProvider).toBe("whisper_api");
    expect(useConfigStore.getState().meetingAudioConfig!.them.stt_provider).toBe("whisper_api");
  });

  it("the strong mark is on the service IN USE, not on the one only selected; only 'In use' is green", async () => {
    keys.saved = { openai: OPENAI_KEY, whisper_api: OPENAI_KEY, gemini: GOOGLE_KEY };
    config("openai", "gpt-5.5");
    render(<ProviderChoice bare />);
    await waitFor(() => expect(card("Gemini")).toHaveTextContent("Connected"));
    fireEvent.click(card("Gemini"));
    expect(card("Gemini")).toHaveAttribute("aria-checked", "true");
    // The ring stays on ChatGPT, in use; Gemini, only looked at, gets a light outline.
    expect(card("ChatGPT")).toHaveAttribute("data-in-use", "true");
    expect(card("ChatGPT").className).toContain("ring-primary");
    expect(card("Gemini")).not.toHaveAttribute("data-in-use");
    expect(card("Gemini").className).not.toContain("ring-primary");
    expect(card("Gemini").className).toContain("border-foreground/40");
    // "In use" green, "Connected" neutral.
    expect(within(card("ChatGPT")).getByText("In use").className).toContain("text-success");
    const connected = within(card("Gemini")).getByText("Connected");
    expect(connected.className).toContain("text-muted-foreground");
    expect(connected.className).not.toContain("text-success");
  });

  it("a saved key that is refused: says why and leaves the service in use", async () => {
    keys.saved = { openai: OPENAI_KEY, whisper_api: OPENAI_KEY, gemini: GOOGLE_KEY };
    config("openai", "gpt-5.5");
    ipc.listModels.mockRejectedValueOnce(new Error("400 API_KEY_INVALID"));
    render(<ProviderChoice bare />);
    await waitFor(() => expect(card("Gemini")).toHaveTextContent("Connected"));
    fireEvent.click(card("Gemini"));
    fireEvent.click(screen.getByRole("button", { name: "Use Gemini" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Google rejected the key/);
    expect(activate).not.toHaveBeenCalled();
    expect(useConfigStore.getState().llmProvider).toBe("openai");
    expect(card("ChatGPT")).toHaveTextContent("In use");
  });
});
