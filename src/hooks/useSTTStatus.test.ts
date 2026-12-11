// A transcription failure in the middle of a meeting (Gemini's quota, a refused key) reaches the
// person as a toast in plain words, with the side named in their language.
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const events = vi.hoisted(() => ({ handler: null as null | ((e: unknown) => void) }));
vi.mock("../lib/events", () => ({
  onSTTConnectionStatus: async (h: (e: unknown) => void) => {
    events.handler = h;
    return () => {};
  },
}));
const toast = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock("../stores/toastStore", () => ({ showToast: toast.show }));

import { useSTTStatus } from "./useSTTStatus";
import { loadNamespaces } from "../i18n";

beforeEach(async () => {
  await loadNamespaces(["backend"]);
  toast.show.mockClear();
  events.handler = null;
});

describe("useSTTStatus", () => {
  it("Gemini's quota and a refused Google key are shown, each with its own message", async () => {
    renderHook(() => useSTTStatus());
    await waitFor(() => expect(events.handler).not.toBeNull());
    events.handler!({ provider: "gemini_stt", party: "Them", status: "error", message: "x", code: "stt.geminiQuota" });
    expect(toast.show).toHaveBeenLastCalledWith(expect.stringMatching(/Them.*Google stopped the transcription.*billing/), "error");
    events.handler!({ provider: "gemini_stt", party: "You", status: "error", message: "x", code: "stt.geminiKeyRefused" });
    expect(toast.show).toHaveBeenLastCalledWith(expect.stringMatching(/You.*Google refused the key/), "error");
    events.handler!({ provider: "gemini_stt", party: "You", status: "connected", message: null });
    expect(toast.show).toHaveBeenLastCalledWith(expect.stringContaining("Gemini"), "info");
  });
});
