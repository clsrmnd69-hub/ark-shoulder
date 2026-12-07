import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentSessionStatus } from "../lib/types";

vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ set: async () => {}, get: async () => undefined, onKeyChange: async () => () => {} }),
}));

import { ResponseProgress, SLOW_AFTER_MS } from "./ResponseProgress";
import { useStreamStore } from "../stores/streamStore";
import { agentSessionKey, useAgentStore } from "../stores/agentStore";
import { EMPTY_USAGE } from "../lib/agentUsage";

const sourcesSession = (state: AgentSessionStatus["state"]): AgentSessionStatus => ({
  scope: "live",
  meeting_id: "m1",
  tier: "fast",
  state,
  model: "haiku",
  detail: null,
  error_kind: null,
  with_sources: true,
  sources_notice: null,
  usage: EMPTY_USAGE,
});

function setSession(s: AgentSessionStatus) {
  useAgentStore.setState({ sessions: { [agentSessionKey(s)]: s } });
}

afterEach(() => {
  cleanup();
  useStreamStore.getState().resetForMeeting();
  useAgentStore.setState({ sessions: {} });
});

describe("ResponseProgress and your sources", () => {
  it("says Loading your sources while a pill-on answer waits for a starting session", () => {
    setSession(sourcesSession("starting"));
    useStreamStore.getState().setPending("Assist", "r1", { library: true, tools: false });
    render(<ResponseProgress />);
    expect(screen.getByText("Loading your sources")).toBeInTheDocument();
  });

  it("says it for a Deep answer (Recap) waiting on its sources session too", () => {
    setSession({ ...sourcesSession("starting"), tier: "deep" });
    useStreamStore.getState().setPending("Recap", "r2", { library: false, tools: true });
    render(<ResponseProgress />);
    expect(screen.getByText("Loading your sources")).toBeInTheDocument();
  });

  it("says it is preparing the answer when the answer asked for no sources", () => {
    setSession(sourcesSession("starting"));
    useStreamStore.getState().setPending("Assist", "r1", { library: false, tools: false });
    render(<ResponseProgress />);
    expect(screen.queryByText("Loading your sources")).toBeNull();
    expect(screen.getByText("Preparing the answer…")).toBeInTheDocument();
  });

  it("names no model and no provider, and after a long wait says what one can do", () => {
    vi.useFakeTimers();
    try {
      useStreamStore.getState().setPending("Assist", "r1");
      useStreamStore.getState().startStream("Assist", "gpt-5", "chatgpt_plan", { requestId: "r1", newLines: 3 });
      const { container } = render(<ResponseProgress />);
      expect(container.textContent).not.toMatch(/gpt-5|chatgpt_plan|transcript line/);
      expect(screen.queryByText(/longer than usual/)).toBeNull();
      act(() => {
        vi.advanceTimersByTime(SLOW_AFTER_MS + 600);
      });
      expect(screen.getByText("It is taking longer than usual. You can wait, or press “Stop” and try again.")).toBeInTheDocument();
      // Once the words arrive it is not slow any more.
      act(() => useStreamStore.getState().appendToken("Hello"));
      expect(screen.queryByText(/longer than usual/)).toBeNull();
      expect(screen.getByText("The answer is arriving…")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes back to the normal wording once the session is ready", () => {
    setSession(sourcesSession("ready"));
    useStreamStore.getState().setPending("Assist", "r1", { library: true, tools: true });
    render(<ResponseProgress />);
    expect(screen.queryByText("Loading your sources")).toBeNull();
  });
});
