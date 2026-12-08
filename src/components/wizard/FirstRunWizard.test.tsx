// The whole first run, from empty app data: nothing online is reached without a click, the Start
// button explains itself until the speech model is there, and the download finishes the setup.
import { expectHelpOnEveryControl, controlsWithoutHelp } from "../../test/helpCoverage";
import { expectNoAxeViolations } from "../../test/axe";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalSTTEngineInfo, ModelDownloadProgress } from "../../lib/types";

const saved = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({
    get: async (key: string) => saved.get(key),
    set: async (key: string, value: unknown) => void saved.set(key, value),
    onKeyChange: async () => () => {},
  }),
}));

const calls = vi.hoisted(() => ({ invoked: [] as string[] }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string) => {
    calls.invoked.push(command);
    return null;
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

const net = vi.hoisted(() => ({
  downloaded: false,
  download: vi.fn(async (_engine: string, _id: string) => {}),
  handlers: new Set<(e: unknown) => void>(),
}));
vi.mock("../../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/ipc")>()),
  listAudioDevices: async () => ({ inputs: [], outputs: [] }),
  hasApiKey: async () => false,
  listModels: async () => [],
  cliAgentStatus: async () => ({ installed: false, binary_path: null, version: null, auth: null, npm_only: false, required_version: null }),
  cliAgentModels: async () => [],
  listLocalSTTEngines: async () => engines(net.downloaded),
  downloadLocalSTTModel: (e: string, id: string) => net.download(e, id),
  stopAudioTest: async () => null,
}));
vi.mock("../../lib/events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/events")>()),
  onModelDownloadProgress: async (handler: (e: unknown) => void) => {
    net.handlers.add(handler);
    return () => void net.handlers.delete(handler);
  },
}));

import { FirstRunWizard, SPEECH_UNKNOWN_MS } from "./FirstRunWizard";
import { useConfigStore } from "../../stores/configStore";
import { useMeetingStore } from "../../stores/meetingStore";
import { useSttSetupStore } from "../../stores/sttSetupStore";
import { resetListeningForTests, useLocalDownloadStore } from "../../stores/localDownloadStore";

const LARGE = "parakeet-tdt-0.6b-v3-int8";

function engines(downloaded: boolean): LocalSTTEngineInfo[] {
  return [
    {
      engine: "parakeet_tdt",
      name: "Parakeet TDT",
      description: "",
      models: [
        { id: LARGE, engine: "parakeet_tdt", name: "Parakeet TDT 0.6B v3", size_bytes: 487_587_840, accuracy_rating: 5, speed_rating: 3, is_streaming: false, is_downloaded: downloaded },
      ],
    },
  ];
}

const emit = (e: ModelDownloadProgress) => act(async () => net.handlers.forEach((h) => h(e)));

const fetched: string[] = [];

beforeEach(async () => {
  saved.clear();
  calls.invoked.length = 0;
  fetched.length = 0;
  net.downloaded = false;
  net.download.mockClear();
  net.handlers.clear();
  resetListeningForTests();
  useLocalDownloadStore.getState().reset();
  useSttSetupStore.setState({ engines: null });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
    fetched.push(String(input));
    throw new Error("nothing is running here");
  });
  // empty app data: nothing saved, nothing loaded, except English, as in App.test.tsx (the default is Italian)
  saved.set("uiLanguage", "en");
  useConfigStore.setState({ meetingAudioConfig: null, _loaded: false, firstRunCompleted: false });
  await useConfigStore.getState().loadConfig();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const START_NOW = "I am already in a call: start the meeting now";

/** Presses a footer button until the wanted step is the current one (a press during the slide is ignored). */
const goTo = async (step: number, button: string | RegExp = /^(Next|Download and continue)$/) => {
  const dot = () => screen.getByRole("button", { name: new RegExp("^Step " + step + ":") });
  await waitFor(
    () => {
      if (dot().getAttribute("aria-current") !== "step") {
        const b = screen.getByRole("button", { name: button });
        if (!b.hasAttribute("disabled")) fireEvent.click(b);
      }
      expect(dot()).toHaveAttribute("aria-current", "step");
    },
    { timeout: 8000, interval: 150 },
  );
};

describe("the first run, from empty app data", () => {
  // ARK Shoulder: comportamento sostituito dalla scelta "solo ChatGPT" (trascrizione e risposte OpenAI, nessun altro motore).
  it.skip("walks every step with no online engine reached, and Start waits for the model", async () => {
    const startMeeting = vi.fn(async () => {});
    useMeetingStore.setState({ startMeetingFlow: startMeeting });
    render(<FirstRunWizard />);

    // 1 Welcome: detection finishes (only this PC is asked: Ollama and LM Studio on localhost)
    await goTo(2);
    // 2 ChatGPT: the one red button is "Sign in with ChatGPT". Not connected: the footer has no red "Next"
    // and no "Skip", only a quiet "I'll do it later".
    expect(await screen.findByRole("button", { name: "Sign in with ChatGPT" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    await goTo(3, "I'll do it later");
    // 3 Audio: already chosen, nothing to decide
    await goTo(4);
    // The speech step's main action says it downloads (the model is not on this PC yet)
    expect(await screen.findByRole("button", { name: "Download and continue" })).toBeEnabled();
    // 4 Speech: on this PC leads, both sides already on Parakeet, nothing downloaded or sent
    const local = await screen.findByRole("region", { name: /On this PC \(recommended\)/ });
    expect(local).toHaveTextContent("Transcribes both you and the others.");
    expect(net.download).not.toHaveBeenCalled();
    const cfg = useConfigStore.getState().meetingAudioConfig!;
    expect([cfg.you.stt_provider, cfg.them.stt_provider]).toEqual(["parakeet_tdt", "parakeet_tdt"]);

    // Skip keeps "needs setup": the last step names it and Start is off, with the reason
    await goTo(5, "Skip");
    const start = await screen.findByRole("button", { name: START_NOW }, { timeout: 4000 });
    expect(start).toBeDisabled();
    // The last step is honest: "Almost there", and the red button goes to the main screen (the three steps are there).
    expect(screen.getByRole("heading", { name: "Almost there" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go to the main screen" })).toBeEnabled();
    const why = await screen.findByText("Start is off until the speech model for You and Them is downloaded.");
    expect(start).toHaveAttribute("aria-describedby", why.closest("[role=status]")!.id);
    // You, Them, and the answers (ChatGPT was left for later).
    expect(screen.getAllByText("Needs setup")).toHaveLength(3);
    expect(screen.getByText("ChatGPT is not connected yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go back and connect ChatGPT" })).toBeInTheDocument();
    fireEvent.click(start);
    expect(startMeeting).not.toHaveBeenCalled();

    // Back to the speech step from the note, download it, and the last step unlocks
    await goTo(4, "Go back to the speech step");
    fireEvent.click(await screen.findByRole("button", { name: "Download 465 MB" }, { timeout: 4000 }));
    await waitFor(() => expect(net.download).toHaveBeenCalledWith("parakeet_tdt", LARGE));
    await emit({ engine: "parakeet_tdt", model_id: LARGE, downloaded_bytes: 100 * 1024 * 1024, total_bytes: 487_587_840, percent: 21, status: "downloading" });
    expect(await screen.findByRole("progressbar", { name: "Download progress" })).toHaveAttribute("aria-valuenow", "21");
    net.downloaded = true;
    await emit({ engine: "parakeet_tdt", model_id: LARGE, downloaded_bytes: 487_587_840, total_bytes: 487_587_840, percent: 100, status: "complete" });
    expect(await screen.findByText("Downloaded and ready. Works offline.")).toBeInTheDocument();

    await goTo(5);
    const ready = await screen.findByRole("button", { name: START_NOW }, { timeout: 4000 });
    await waitFor(() => expect(ready).toBeEnabled());
    // Only the answers still need setup: both voices are ready.
    expect(screen.getAllByText("Needs setup")).toHaveLength(1);
    fireEvent.click(ready);
    await waitFor(() => expect(startMeeting).toHaveBeenCalledTimes(1));
    expect(useConfigStore.getState().firstRunCompleted).toBe(true);

    // The whole way: nothing but this PC was asked, and no online engine was touched
    expect(fetched.every((url) => /^http:\/\/localhost:/.test(url))).toBe(true);
    // Saving a provider's settings (update_*_config) only writes to this PC; anything that starts, tests or checks a service would reach out.
    const online = /^(start|test|validate|verify|check|connect|stream|transcribe|download)_/i;
    expect(calls.invoked.filter((c) => online.test(c))).toEqual([]);
    const saved3 = useConfigStore.getState().meetingAudioConfig!;
    expect([saved3.you.stt_provider, saved3.them.stt_provider]).toEqual(["parakeet_tdt", "parakeet_tdt"]);
  }, 30000);

  // ARK Shoulder: online speech engines tolti: the speech step has no online engine to choose.

  // ARK Shoulder: comportamento sostituito dalla scelta "solo ChatGPT" (trascrizione e risposte OpenAI, nessun altro motore).
  it.skip("speech step, component state unknown: the main button is never a silent Next", async () => {
    // The read of the local engines fails for good: the step cannot know whether the component is there.
    const refresh = vi.fn(async () => null);
    useSttSetupStore.setState({ engines: null, refresh });
    render(<FirstRunWizard />);
    await goTo(2);
    await goTo(3, "I'll do it later");
    await goTo(4, "Next");
    // First it waits and asks again, saying so...
    const checking = await screen.findByRole("button", { name: "Checking…" });
    expect(checking).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    // ...then it takes the component as missing: the red button downloads it and goes on.
    const download = await screen.findByRole("button", { name: "Download and continue" }, { timeout: SPEECH_UNKNOWN_MS + 3000 });
    expect(download).toBeEnabled();
    expect(refresh.mock.calls.length).toBeGreaterThan(1);
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    fireEvent.click(download);
    await waitFor(() => expect(net.download).toHaveBeenCalledWith("parakeet_tdt", LARGE));
  }, 30000);

  // ARK Shoulder: comportamento sostituito dalla scelta "solo ChatGPT" (trascrizione e risposte OpenAI, nessun altro motore).
  it.skip("every control of every step has help (what each button does) and passes axe", async () => {
    const { container } = render(<FirstRunWizard />);
    await goTo(2);
    expect(controlsWithoutHelp(container), "step 2").toEqual([]);
    await goTo(3, "I'll do it later");
    expect(controlsWithoutHelp(container), "step 3").toEqual([]);
    expectHelpOnEveryControl(container);
    await goTo(4);
    expect(controlsWithoutHelp(container), "step 4").toEqual([]);
    await goTo(5);
    expect(controlsWithoutHelp(container), "step 5").toEqual([]);
    expectHelpOnEveryControl(container);
    await expectNoAxeViolations(container);
  }, 30000);
});
