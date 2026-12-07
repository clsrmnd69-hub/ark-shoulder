// Review only (see sweepStub.ts). Imported first by main.tsx so the stub is in place before any
// other module reads the Tauri bridge. In a release build the condition is false and this is empty.
import { installSweepStub } from "./sweepStub";
import { getLanguage, setLanguage } from "../i18n";

if (import.meta.env.DEV && new URLSearchParams(window.location.search).has("stub")) {
  installSweepStub();
  // The review scripts set a meeting up through the app's own stores (window.__nexqStores.meeting.setState(...)).
  void Promise.all([
    import("../stores/meetingStore"),
    import("../stores/transcriptStore"),
    import("../stores/speakerStore"),
    import("../stores/streamStore"),
    import("../stores/questionStore"),
    import("../stores/configStore"),
    import("../demo/scenarios"),
    import("../demo/demoEngine"),
  ]).then(([meeting, transcript, speaker, stream, question, config, scenarios, engine]) => {
    (window as unknown as Record<string, unknown>).__nexqDemo = (id: string, mode: "play" | "screenshot" = "screenshot") => {
      const scenario = scenarios.demoScenarios.find((s) => s.id === id);
      if (scenario) engine.launchDemo(scenario, mode);
    };
    (window as unknown as Record<string, unknown>).__nexqStores = {
      meeting: meeting.useMeetingStore,
      transcript: transcript.useTranscriptStore,
      speaker: speaker.useSpeakerStore,
      stream: stream.useStreamStore,
      question: question.useQuestionStore,
      config: config.useConfigStore,
    };
  });
  const lang = new URLSearchParams(window.location.search).get("lang");
  if (lang) {
    // The saved language only knows the real ones, and the config load sets it after it finishes:
    // keep the review language on top (a no-op while it already is).
    window.setInterval(() => {
      if (getLanguage() !== lang) void setLanguage(lang);
    }, 250);
  }
}
