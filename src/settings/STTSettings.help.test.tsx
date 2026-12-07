// Every control on the speech-to-text tab has hover help, whichever engine is picked (no
// allowlist), and the tab passes axe. The catalog also keeps the exact words the shared libraries
// (Audio & Devices, the footer chips) still carry as constants.

import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
// @ts-ignore node typings are not part of the app's tsconfig
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll, afterAll } from "vitest";
import type { MeetingAudioConfig, STTProviderType } from "../lib/types";
import type * as IPC from "../lib/ipc";

const creds = vi.hoisted(() => ({ map: new Map<string, string>() }));

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ set: async () => {}, get: async () => undefined, onKeyChange: async () => () => {} }),
}));
vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof IPC>()),
  hasApiKey: async (key: string) => creds.map.has(key),
  getApiKey: async (key: string) => creds.map.get(key) ?? null,
  storeApiKey: async () => {},
  deleteApiKey: async () => {},
  testSTTConnection: async () => true,
  testAzureMaiConnection: async () => true,
  listLocalSTTEngines: async () => [],
  getVocabularyUsage: async () => ({ total: 4, deepgram: 4, deepgram_model_supported: true, whisper: 4, ai: 4 }),
}));

import { DEEPGRAM_PRESETS, STTSettings } from "./STTSettings";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";
import { expectHelpOnEveryControl } from "../test/helpCoverage";

// The header of a closed "Advanced" section explains itself on its second line: it needs no hover help.
const ADVANCED_HEADERS = { allow: [/^Advanced/] };
import { expectNoAxeViolations } from "../test/axe";
import { findTitleAttributes } from "../test/titleAttr";
import { englishText, type Namespace } from "../i18n";
import { setShowAdvanced } from "./AdvancedSection";

// The expert parts of the page are in closed "Advanced" sections: these tests look at every control, so they open them.
beforeAll(() => setShowAdvanced(true));
afterAll(() => setShowAdvanced(false));

const GROQ_DEFAULT = {
  model: "whisper-large-v3-turbo",
  temperature: 0,
  response_format: "json" as const,
  timestamp_granularities: [] as ("segment" | "word")[],
  segment_duration_secs: 5,
};

const en = (ns: Namespace, key: string) => englishText(ns, key);

const ALL: STTProviderType[] = [
  "web_speech",
  "windows_native",
  "sherpa_onnx",
  "ort_streaming",
  "whisper_cpp",
  "parakeet_tdt",
  "deepgram",
  "whisper_api",
  "azure_speech",
  "azure_mai_streaming",
  "groq_whisper",
  "cartesia",
];

function audio(provider: STTProviderType): MeetingAudioConfig {
  return {
    you: { role: "You", device_id: "default", is_input_device: true, stt_provider: provider },
    them: { role: "Them", device_id: "default", is_input_device: false, stt_provider: "deepgram" },
    recording_enabled: false,
    preset_name: null,
  };
}

function use(provider: STTProviderType, extra: Record<string, unknown> = {}) {
  useConfigStore.setState({
    sttProvider: provider,
    sttLanguage: "en-US",
    meetingAudioConfig: audio(provider),
    verifiedCloudProviders: [],
    ...extra,
  });
}

beforeEach(() => {
  creds.map.clear();
  // The store outlives a test: start each one from the default Deepgram and Groq settings.
  useConfigStore.setState({ deepgramConfig: DEEPGRAM_PRESETS[0].config, groqConfig: { ...useConfigStore.getState().groqConfig, ...GROQ_DEFAULT } });
  useMeetingStore.setState({ audioMode: "online" });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Wait for the credential check that every cloud engine does on first render. */
async function settled() {
  await waitFor(() => expect(screen.queryByText("Checking saved credentials…")).toBeNull());
}

describe("STT settings: help on every control (no allowlist)", () => {
  for (const provider of ALL) {
    it(`${provider}`, async () => {
      use(provider);
      const { container } = render(<STTSettings />);
      await settled();
      expectHelpOnEveryControl(container, ADVANCED_HEADERS);
    });
  }

  // ARK Shoulder: API key fields of the cloud engines tolti (trascrizione in cloud).
  it("Deepgram shows every row in one flat list, and with Flux", async () => {
    use("deepgram");
    const { container } = render(<STTSettings />);
    await settled();
    await screen.findByText(/Keyterms come from your words to recognize/);
    expect(screen.getByText("Dictation")).toBeInTheDocument();
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);

    useConfigStore.setState({ deepgramConfig: { ...useConfigStore.getState().deepgramConfig, model: "flux-general-en" } });
    await waitFor(() => expect(screen.getByText(/Flux tells ARK Shoulder/)).toBeInTheDocument());
    expect(screen.queryByText("Dictation")).toBeNull();
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);
  });

  it("Deepgram has no Advanced Settings button, and Edit vocabulary has hover help", async () => {
    use("deepgram");
    const { container } = render(<STTSettings />);
    await settled();
    expect(screen.queryByRole("button", { name: "Advanced Settings" })).toBeNull();
    expect(screen.getByText("Dictation")).toBeInTheDocument();
    await screen.findByText(/Keyterms come from your words to recognize/);
    const edit = screen.getByRole("button", { name: "Edit vocabulary" });
    expect(edit).toHaveAttribute("data-has-tooltip");
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);
  });

  it("Deepgram with endpointing off", async () => {
    use("deepgram", { deepgramConfig: { ...useConfigStore.getState().deepgramConfig, endpointing: null } });
    const { container } = render(<STTSettings />);
    await settled();
    expect(screen.getByText(/the server's default endpointing/)).toBeInTheDocument();
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);
  });

  it("Groq with the Advanced settings open and Verbose JSON", async () => {
    use("groq_whisper");
    const { container } = render(<STTSettings />);
    await settled();
    await userEvent.click(screen.getByRole("button", { name: "Advanced Settings" }));
    await userEvent.click(screen.getByRole("radio", { name: "Verbose JSON" }));
    expect(useConfigStore.getState().groqConfig.response_format).toBe("verbose_json");
    await screen.findByRole("switch", { name: "Word Timestamps" });
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);
  });

  // ARK Shoulder: Whisper API (own server, key, http warning) tolto con la trascrizione in cloud.
  it("Auto-detect warnings", async () => {
    use("web_speech", { sttLanguage: "auto" });
    const { container } = render(<STTSettings />);
    await settled();
    expect(screen.getByText(/Auto-detect doesn't work with Web Speech/)).toBeInTheDocument();
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);
  });

  it("the In use box says which side cannot run, and why", async () => {
    use("windows_native", { meetingAudioConfig: { ...audio("windows_native"), you: { ...audio("windows_native").you, is_input_device: false } } });
    const { container } = render(<STTSettings />);
    await waitFor(() => expect(screen.getByText("This engine only hears a microphone")).toBeInTheDocument());
    const box = screen.getByText("In use").closest("section") as HTMLElement;
    expect(box).toHaveTextContent("Your voice");
    expect(box).toHaveTextContent("Windows, online at Microsoft");
    expect(box).toHaveTextContent("A meeting will not start until every side in use is ready");
    expectHelpOnEveryControl(container, ADVANCED_HEADERS);
  });

  it("the language list, open", async () => {
    use("deepgram");
    render(<STTSettings />);
    await settled();
    await userEvent.click(screen.getByRole("combobox", { name: "Transcription language" }));
    expect(await screen.findByRole("listbox", { name: "Transcription language" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Auto-detect" })).toBeInTheDocument();
  });
});

describe("STT settings: axe", () => {
  for (const provider of ["web_speech", "whisper_cpp", "deepgram", "whisper_api", "azure_mai_streaming", "groq_whisper"] as const) {
    it(`${provider} has no violations`, async () => {
      use(provider);
      const { container } = render(<STTSettings />);
      await settled();
      if (provider === "groq_whisper") {
        await userEvent.click(screen.getByRole("button", { name: "Advanced Settings" }));
      }
      await expectNoAxeViolations(container);
    });
  }
});

describe("STT settings: no title attribute, words in the catalog", () => {
  it("none of the STT tab files uses a title attribute", () => {
    for (const file of [
      "STTSettings.tsx",
      "SttDeepgramCard.tsx",
      "SttGroqCard.tsx",
      "SttWhisperTuning.tsx",
    ]) {
      const source = readFileSync(`src/settings/${file}`, "utf8");
      expect(findTitleAttributes(source), file).toEqual([]);
    }
  });

  it("the catalog says the same as the shared libraries' own catalog words", () => {
    expect(en("settings-stt", "whisperApi.endpointError")).toBe("Endpoint must start with http:// or https:// (for example http://127.0.0.1:8000/v1)");
    expect(en("settings-stt", "setup.reason.microphone_only")).toBe("This engine only hears a microphone");
  });

  it("every engine card has a description and a help text", () => {
    for (const provider of ALL) {
      expect(en("settings-stt", `provider.${provider}.description`), provider).toBeTruthy();
      expect(en("settings-stt", `provider.${provider}.help`), provider).toBeTruthy();
    }
  });
});
