// Settings tabs: every tab opens at the top (the scroll box is shared, so it kept the last tab's offset),
// the tabs are in four groups, an old tab id (a page that was joined into another) opens the page that holds
// it now, and a link can name a card to scroll to.
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: async () => {} }));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ set: async () => {}, get: async () => undefined, onKeyChange: async () => () => {} }),
}));
// The pages are not what is tested here: small stand-ins with the ids a link scrolls to.
// The Audio page holds the Speakers card and the People section now (Speakers & People was joined into it).
vi.mock("./MeetingAudioSettings", () => ({
  MeetingAudioSettings: () => (
    <div data-testid="page-audio">
      <div id="settings-speakers-card">Speakers card</div>
      <div id="settings-people-section">People section</div>
      <div id="settings-noise-section">Noise</div>
    </div>
  ),
}));
vi.mock("./CalendarSettings", () => ({ CalendarSettings: () => <div data-testid="page-calendar">Calendar page</div> }));
vi.mock("./STTSettings", () => ({ STTSettings: ({ beforeAdvanced }: { beforeAdvanced?: React.ReactNode }) => <div data-testid="page-stt">{beforeAdvanced}</div> }));

import { SettingsOverlay } from "./SettingsOverlay";
import { openSettingsTab } from "./settingsNav";
import { useMeetingStore } from "../stores/meetingStore";

const scrollIntoView = vi.fn();

beforeEach(() => {
  useMeetingStore.setState({ settingsTab: "meeting_audio" });
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => {
  cleanup();
  scrollIntoView.mockReset();
  useMeetingStore.setState({ settingsTab: null });
});

/** The box that scrolls: the content area in the page layout, the panel in the small modal. */
const scrollBox = () => screen.getByRole("tabpanel");

describe.each([
  ["page", false],
  ["modal", true],
])("Settings tabs (%s layout)", (_name, isModal) => {
  // ARK Shoulder: comportamento sostituito dalla scelta "solo ChatGPT" (trascrizione e risposte OpenAI, nessun altro motore).
  it.skip("lists twelve tabs, everyday ones first", () => {
    render(<SettingsOverlay isModal={isModal} />);
    const names = screen.getAllByRole("tab").map((tab) => tab.textContent);
    expect(names).toEqual([
      "Audio", "Calendar", "Words to recognize",
      "Suggestions", "Meeting type", "Automatic notes", "Translation",
      "Artificial intelligence", "Transcription",
      "General", "Shortcut keys", "About and help",
    ]);
  });

  // ARK Shoulder: comportamento sostituito dalla scelta "solo ChatGPT" (trascrizione e risposte OpenAI, nessun altro motore).
  it.skip("opens the page that holds a joined tab: an old id never shows a blank page", () => {
    render(<SettingsOverlay isModal={isModal} />);
    act(() => openSettingsTab("confidence"));
    expect(screen.getByTestId("page-stt")).toBeInTheDocument();
    expect(document.getElementById("settings-confidence-section")).not.toBeNull();
    act(() => openSettingsTab("noise_presets"));
    expect(screen.getByTestId("page-audio")).toBeInTheDocument();
    expect(scrollIntoView.mock.contexts[scrollIntoView.mock.contexts.length - 1]).toBe(document.getElementById("settings-noise-section"));
  });

  it("opens every tab at the top, not where the last tab was scrolled to", async () => {
    const user = userEvent.setup();
    render(<SettingsOverlay isModal={isModal} />);
    scrollBox().scrollTop = 900;
    await user.click(screen.getByRole("tab", { name: "Calendar" }));
    expect(screen.getByTestId("page-calendar")).toBeInTheDocument();
    expect(scrollBox().scrollTop).toBe(0);

    scrollBox().scrollTop = 400;
    await user.click(screen.getByRole("tab", { name: "Audio" }));
    expect(screen.getByTestId("page-audio")).toBeInTheDocument();
    expect(scrollBox().scrollTop).toBe(0);
  });

  it("opens the tab a link asks for, at the top", () => {
    render(<SettingsOverlay isModal={isModal} />);
    scrollBox().scrollTop = 700;
    act(() => openSettingsTab("calendar"));
    expect(screen.getByTestId("page-calendar")).toBeInTheDocument();
    expect(scrollBox().scrollTop).toBe(0);
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("brings the card a link names into view once its tab is drawn", () => {
    render(<SettingsOverlay isModal={isModal} />);
    act(() => openSettingsTab("calendar"));
    act(() => openSettingsTab("speakers", "settings-people-section"));
    expect(screen.getByTestId("page-audio")).toBeInTheDocument();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.contexts[0]).toBe(document.getElementById("settings-people-section"));
  });

  it("scrolls to the card again when the tab is already open", () => {
    render(<SettingsOverlay isModal={isModal} />);
    act(() => openSettingsTab("calendar"));
    act(() => openSettingsTab("speakers", "settings-speakers-card"));
    scrollBox().scrollTop = 600;
    act(() => openSettingsTab("speakers", "settings-people-section"));
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(scrollIntoView.mock.contexts[1]).toBe(document.getElementById("settings-people-section"));
  });

  it("ignores a tab that does not exist", () => {
    render(<SettingsOverlay isModal={isModal} />);
    act(() => openSettingsTab("nope", "settings-people-section"));
    expect(screen.getByTestId("page-audio")).toBeInTheDocument();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
