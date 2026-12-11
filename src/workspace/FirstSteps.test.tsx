// The three steps of the main screen: 1 the AI (ChatGPT or Gemini), 2 documents (optional), 3 Start meeting, each with its state.
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ set: async () => {}, get: async () => undefined, onKeyChange: async () => () => {} }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => null }));

const ipc = vi.hoisted(() => ({ listModels: vi.fn(), listLocalSTTEngines: vi.fn() }));
vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  listModels: (configJson: string) => ipc.listModels(configJson),
  listLocalSTTEngines: () => ipc.listLocalSTTEngines(),
}));

const siwc = vi.hoisted(() => ({ siwcStatus: vi.fn(), siwcSignIn: vi.fn() }));
vi.mock("../lib/siwc", () => ({
  siwcStatus: () => siwc.siwcStatus(),
  siwcSignIn: () => siwc.siwcSignIn(),
  siwcSignOut: async () => ({ signed_in: false, account: null }),
  siwcCancelSignIn: async () => undefined,
  onSiwcLoginLink: async () => () => {},
}));

import { FirstSteps } from "./FirstSteps";
import { useConfigStore } from "../stores/configStore";
import { useSttSetupStore } from "../stores/sttSetupStore";
import { FALLBACK_GENERAL } from "../stores/workspaceStore";
import { loadNamespaces } from "../i18n";
import type { WorkspaceSummary } from "../lib/types";

const general = { ...FALLBACK_GENERAL, item_count: 0 } as WorkspaceSummary;
const engines = (downloaded: boolean) => [
  {
    engine: "parakeet_tdt",
    name: "Parakeet TDT",
    description: "",
    models: [{ id: "parakeet-tdt-0.6b-v3-int8", engine: "parakeet_tdt", name: "Parakeet", size_bytes: 487_587_840, accuracy_rating: 5, speed_rating: 3, is_streaming: false, is_downloaded: downloaded }],
  },
];

describe("the three steps of the main screen", () => {
  const activate = vi.fn(async (provider: string, options?: { model?: string }) => {
    useConfigStore.setState({ llmProvider: provider as never, llmModel: options?.model ?? "" });
  });
  const onStart = vi.fn();
  const steps = (workspace = general) => render(<FirstSteps workspace={workspace} width={700} starting={false} onStart={onStart} />);

  beforeEach(async () => {
    await loadNamespaces(["workspace", "settings-llm", "context", "wizard"]);
    activate.mockClear();
    onStart.mockClear();
    ipc.listModels.mockReset().mockResolvedValue([{ id: "gpt-5", name: "GPT-5", provider: "chatgpt_plan" }]);
    ipc.listLocalSTTEngines.mockReset().mockResolvedValue(engines(true));
    siwc.siwcStatus.mockReset().mockResolvedValue({ signed_in: false, account: null });
    siwc.siwcSignIn.mockReset();
    useSttSetupStore.setState({ engines: null });
    useConfigStore.setState({ llmProvider: "ollama", llmModel: "", activateLLMProvider: activate });
  });
  afterEach(() => cleanup());

  // ARK Shoulder: comportamento sostituito dalla scelta "solo ChatGPT" (trascrizione e risposte OpenAI, nessun altro motore).
  it.skip("nothing connected: step 1 asks to sign in with ChatGPT, and signing in makes it the AI with no other choice", async () => {
    siwc.siwcSignIn.mockResolvedValue({ signed_in: true, account: "me@example.com" });
    steps();
    expect(screen.getByRole("region", { name: "The three steps" })).toBeInTheDocument();
    for (const title of ["Connect ChatGPT", "Your documents", "Start the meeting"]) {
      expect(screen.getByRole("heading", { name: new RegExp(title) })).toBeInTheDocument();
    }
    expect(screen.getByText("(optional)")).toBeInTheDocument();
    // Without an AI, Start is not the red button and says why.
    expect(await screen.findByText(/Connect ChatGPT first \(step 1\)/)).toBeInTheDocument();
    // One press: the dialog opens and the sign-in starts by itself (no second "Sign in with ChatGPT" to press).
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with ChatGPT" }));
    siwc.siwcStatus.mockResolvedValue({ signed_in: true, account: "me@example.com" });
    await waitFor(() => expect(siwc.siwcSignIn).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(activate).toHaveBeenCalledWith("chatgpt_plan", { model: "gpt-5", providerConfig: JSON.stringify({ provider_type: "chatgpt_plan" }) }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  // ARK Shoulder: comportamento sostituito dalla scelta "solo ChatGPT" (trascrizione e risposte OpenAI, nessun altro motore).
  it.skip("one press on Sign in opens the dialog already waiting for the browser", async () => {
    siwc.siwcSignIn.mockReturnValue(new Promise(() => {}));
    steps();
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with ChatGPT" }));
    // The dialog holds the same card as Settings, in its plain form.
    const dialog = await screen.findByRole("dialog", { name: "Connect ChatGPT" });
    expect(dialog).not.toHaveTextContent(/access key/i);
    await waitFor(() => expect(siwc.siwcSignIn).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  // ARK Shoulder: comportamento sostituito dalla scelta "solo ChatGPT" (trascrizione e risposte OpenAI, nessun altro motore).
  it.skip("signed in but no model to use: the step stays open, says it in plain words and offers Try again", async () => {
    siwc.siwcStatus.mockResolvedValue({ signed_in: true, account: "me@example.com" });
    ipc.listModels.mockResolvedValue([]);
    steps();
    fireEvent.click(await screen.findByRole("button", { name: "Sign in with ChatGPT" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/ChatGPT is not ready to write the answers yet/);
    expect(activate).not.toHaveBeenCalled();
    expect(screen.queryByText("Done: ChatGPT writes the answers.")).toBeNull();
    ipc.listModels.mockResolvedValue([{ id: "gpt-5", name: "GPT-5", provider: "chatgpt_plan" }]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Done: ChatGPT writes the answers.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // ARK Shoulder: comportamento sostituito dalla scelta "solo ChatGPT" (trascrizione e risposte OpenAI, nessun altro motore).
  it.skip("ChatGPT connected: step 1 says done with the account, and Start is the next thing to do", async () => {
    siwc.siwcStatus.mockResolvedValue({ signed_in: true, account: "me@example.com" });
    useConfigStore.setState({ llmProvider: "chatgpt_plan", llmModel: "gpt-5" });
    steps();
    expect(await screen.findByText("Done: ChatGPT writes the answers.")).toBeInTheDocument();
    expect(screen.getByText("Connected as me@example.com")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign in with ChatGPT" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start meeting" }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("step 1 names the service actually in use: ChatGPT or Gemini", async () => {
    useConfigStore.setState({ llmProvider: "gemini", llmModel: "gemini-2.5-flash" });
    steps();
    expect(await screen.findByText("Done: Gemini transcribes and writes the answers.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Connect the AI/ })).toBeInTheDocument();
    cleanup();
    useConfigStore.setState({ llmProvider: "openai", llmModel: "gpt-5.5" });
    steps();
    expect(await screen.findByText("Done: ChatGPT transcribes and writes the answers.")).toBeInTheDocument();
  });

  it("nothing connected: the step offers both services, and its dialog holds the same choice", async () => {
    steps();
    fireEvent.click(await screen.findByRole("button", { name: "Connect ChatGPT or Gemini" }));
    const dialog = await screen.findByRole("dialog", { name: "Connect the AI" });
    expect(within(dialog).getByRole("radio", { name: /ChatGPT/ })).toHaveAttribute("aria-checked", "true");
    expect(within(dialog).getByRole("radio", { name: /Gemini/ })).toBeInTheDocument();
  });

  it("another AI set up in Settings counts as done, and documents are counted", async () => {
    useConfigStore.setState({ llmProvider: "anthropic", llmModel: "claude-sonnet" });
    steps({ ...general, item_count: 2 });
    expect(await screen.findByText("Done: the answers are written by the AI you chose in Settings.")).toBeInTheDocument();
    expect(screen.getByText("2 documents: the AI uses them to answer.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add documents" })).toBeInTheDocument();
  });

  // ARK Shoulder: comportamento sostituito dalla scelta "solo ChatGPT" (trascrizione e risposte OpenAI, nessun altro motore).
  it.skip("says when the speech download is still missing, with its own button", async () => {
    ipc.listLocalSTTEngines.mockResolvedValue(engines(false));
    useConfigStore.setState({
      meetingAudioConfig: {
        you: { role: "You", device_id: "default", is_input_device: true, stt_provider: "parakeet_tdt", local_model_id: "parakeet-tdt-0.6b-v3-int8" },
        them: { role: "Them", device_id: "default", is_input_device: false, stt_provider: "parakeet_tdt", local_model_id: "parakeet-tdt-0.6b-v3-int8" },
        recording_enabled: false,
        preset_name: null,
      },
    });
    steps();
    expect(await screen.findByText("The transcription is missing: it has to be downloaded once.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download now" })).toBeInTheDocument();
  });
});
