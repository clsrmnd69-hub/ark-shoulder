import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/userAction", () => ({
  runUserAction: vi.fn(() => Promise.resolve()),
  actionLabel: (mode: string) => mode,
}));
vi.mock("../lib/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/ipc")>()),
  cancelGeneration: vi.fn(() => Promise.resolve()),
}));

import { ModeButtons } from "./ModeButtons";
import { useAnswerSubjectStore } from "./answerFocus";
import { cancelGeneration } from "../lib/ipc";
import { runUserAction } from "../lib/userAction";
import { useQuestionStore } from "../stores/questionStore";
import { useStreamStore } from "../stores/streamStore";
import { useConfigStore } from "../stores/configStore";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { useMeetingStore } from "../stores/meetingStore";
import { useToastStore } from "../stores/toastStore";
import { DEFAULT_IMAGE_QUESTION } from "./sendAsk";
import { DEFAULT_HOTKEYS } from "../lib/hotkeys";

const button = (name: RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
/** An action of the "More actions" menu (the menu is opened for it). */
const action = (name: RegExp) => {
  if (!screen.queryByRole("menu")) fireEvent.click(button(/^More actions/));
  return within(screen.getByRole("menu")).getByText(name).closest('[role^="menuitem"]') as HTMLElement;
};

function automaticAnswerRunning() {
  useStreamStore.getState().startStream("Assist", "m", "p", { requestId: "auto-1" });
  useQuestionStore.getState().setAutoAnswer({
    requestId: "auto-1", segmentId: "line", question: "Why?", early: false, done: Promise.resolve(),
  });
  vi.mocked(cancelGeneration).mockImplementation(async () => useStreamStore.getState().endStream(0));
}

beforeEach(() => {
  vi.mocked(runUserAction).mockClear();
  vi.mocked(cancelGeneration).mockReset().mockImplementation(() => Promise.resolve());
});

afterEach(() => {
  cleanup();
  useStreamStore.getState().resetForMeeting();
  useQuestionStore.getState().clear();
  useAnswerSubjectStore.getState().reset();
});

describe("ModeButtons Ask box with a pasted image", () => {
  const input = () => screen.getByLabelText("Ask a question") as HTMLInputElement;
  const openAsk = () => fireEvent.click(action(/^Type a question/));
  const chips = () => screen.queryByRole("group", { name: "Attached images" });

  async function pasteImage(content = "a") {
    const file = new File([content], "shot.png", { type: "image/png" });
    fireEvent.paste(input(), {
      clipboardData: {
        items: [{ kind: "file", type: "image/png", getAsFile: () => file }],
        getData: () => "",
      },
    });
    await screen.findByRole("group", { name: "Attached images" });
  }

  beforeEach(() => {
    useConfigStore.setState({ llmProvider: "claude_cli" });
    useToastStore.setState({ toasts: [] });
    vi.stubGlobal("createImageBitmap", async () => ({ width: 100, height: 100, close: () => {} }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("a captured screenshot opens the Ask box with the image attached, and sends nothing", async () => {
    const { deliverScreenshot } = await import("../lib/screenCapture");
    render(<ModeButtons />);
    expect(screen.queryByLabelText("Ask a question")).toBeNull();
    act(() => deliverScreenshot(new File(["shot"], "screen.png", { type: "image/png" })));
    await screen.findByRole("group", { name: "Attached images" });
    expect(input()).toBeTruthy();
    expect(vi.mocked(runUserAction)).not.toHaveBeenCalled();
  });

  it("puts the cursor in the Ask box for a screenshot, also when the box was already open", async () => {
    const { deliverScreenshot } = await import("../lib/screenCapture");
    render(<ModeButtons />);
    openAsk();
    // Focus is somewhere else (the user clicked away, or the window was behind).
    input().blur();
    expect(document.activeElement).not.toBe(input());
    act(() => deliverScreenshot(new File(["shot"], "screen.png", { type: "image/png" })));
    await screen.findByRole("group", { name: "Attached images" });
    expect(document.activeElement).toBe(input());
  });

  it("takes a screenshot that arrived before the Ask box existed", async () => {
    const { SCREENSHOT_EVENT, deliverScreenshot } = await import("../lib/screenCapture");
    // Something (e.g. the overlay switching layouts) claimed it while the Ask box was on its way.
    const claim = (e: Event) => e.preventDefault();
    window.addEventListener(SCREENSHOT_EVENT, claim);
    deliverScreenshot(new File(["shot"], "screen.png", { type: "image/png" }));
    window.removeEventListener(SCREENSHOT_EVENT, claim);
    render(<ModeButtons />);
    await screen.findByRole("group", { name: "Attached images" });
    expect(input()).toBeTruthy();
  });

  it("keeps a screenshot taken while the question is on its way, and drops only what was sent", async () => {
    const { deliverScreenshot } = await import("../lib/screenCapture");
    let resolveAnswer!: () => void;
    vi.mocked(runUserAction).mockImplementationOnce(() => new Promise<void>((resolve) => (resolveAnswer = resolve)));
    render(<ModeButtons />);
    openAsk();
    fireEvent.change(input(), { target: { value: "what is this?" } });
    await pasteImage("sent");
    fireEvent.click(button(/^Send question/));
    await waitFor(() => expect(runUserAction).toHaveBeenCalled());
    expect(vi.mocked(runUserAction).mock.calls[0][2]).toMatchObject({ images: [{ media_type: "image/png", data: btoa("sent") }] });

    // A screenshot arrives while the answer is still pending.
    act(() => deliverScreenshot(new File(["shot"], "screen.png", { type: "image/png" })));
    await act(async () => resolveAnswer());

    const group = await screen.findByRole("group", { name: "Attached images" });
    const sources = [...group.querySelectorAll("img")].map((img) => img.getAttribute("src"));
    expect(sources).toEqual([`data:image/png;base64,${btoa("shot")}`]);
  });

  it("says the Ask box opens later while the user's own answer is running, then shows the screenshot with the cursor in it", async () => {
    const { deliverScreenshot } = await import("../lib/screenCapture");
    useStreamStore.getState().startStream("AskQuestion", "m", "p", { requestId: "mine-1" });
    render(<ModeButtons />);
    act(() => deliverScreenshot(new File(["shot"], "screen.png", { type: "image/png" })));
    expect(useToastStore.getState().toasts).toEqual([
      expect.objectContaining({ message: "Screenshot added. Ask opens when this answer finishes.", type: "info" }),
    ]);
    expect(screen.queryByLabelText("Ask a question")).toBeNull();

    act(() => useStreamStore.getState().endStream(0));
    expect(await screen.findByRole("group", { name: "Attached images" })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(input()));
  });

  it("refuses a screenshot when the running Ask request holds every image slot, with no false 'added'", async () => {
    const { deliverScreenshot } = await import("../lib/screenCapture");
    let resolveAnswer!: () => void;
    vi.mocked(runUserAction).mockImplementationOnce(() => new Promise<void>((resolve) => (resolveAnswer = resolve)));
    render(<ModeButtons />);
    openAsk();
    fireEvent.change(input(), { target: { value: "what are these?" } });
    for (const name of ["a", "b", "c"]) await pasteImage(name);
    await waitFor(() => expect(chips()!.querySelectorAll("img")).toHaveLength(3));
    fireEvent.click(button(/^Send question/));
    await waitFor(() => expect(runUserAction).toHaveBeenCalled());

    useToastStore.setState({ toasts: [] });
    act(() => deliverScreenshot(new File(["shot"], "screen.png", { type: "image/png" })));
    const messages = useToastStore.getState().toasts.map((t) => t.message);
    expect(messages).toEqual(["You can attach up to 3 images"]);
    expect(messages.join()).not.toMatch(/Screenshot added/);

    // Once the answer is in, its slots are free again.
    await act(async () => resolveAnswer());
    expect(chips()).toBeNull();
    act(() => deliverScreenshot(new File(["shot2"], "screen.png", { type: "image/png" })));
    expect(await screen.findByRole("group", { name: "Attached images" })).toBeTruthy();
  });

  it("an empty box with an image sends the default question with the image", async () => {
    render(<ModeButtons />);
    openAsk();
    await pasteImage("a");
    fireEvent.click(button(/^Send question/));
    await waitFor(() =>
      expect(runUserAction).toHaveBeenCalledWith("AskQuestion", DEFAULT_IMAGE_QUESTION, expect.objectContaining({
        images: [{ media_type: "image/png", data: btoa("a") }],
      })),
    );
  });

  it("clears the text and the image once the answer came", async () => {
    render(<ModeButtons />);
    openAsk();
    fireEvent.change(input(), { target: { value: "what is this?" } });
    await pasteImage();
    fireEvent.click(button(/^Send question/));
    await waitFor(() => expect(runUserAction).toHaveBeenCalled());
    await act(async () => {});
    openAsk();
    expect(input().value).toBe("");
    expect(chips()).toBeNull();
  });

  it("keeps the typed text and the image when the send fails", async () => {
    vi.mocked(runUserAction).mockRejectedValueOnce("Images work only with Claude (subscription).");
    render(<ModeButtons />);
    openAsk();
    fireEvent.change(input(), { target: { value: "what is this?" } });
    await pasteImage();
    fireEvent.click(button(/^Send question/));
    await waitFor(() =>
      expect(useToastStore.getState().toasts.map((t) => t.message)).toContain(
        "Images work only with Claude (subscription).",
      ),
    );
    openAsk();
    expect(input().value).toBe("what is this?");
    expect(chips()).not.toBeNull();
  });

  it("doesn't show the images of a request that is still running", async () => {
    let finish!: () => void;
    vi.mocked(runUserAction).mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)));
    render(<ModeButtons />);
    openAsk();
    await pasteImage();
    fireEvent.click(button(/^Send question/));
    await waitFor(() => expect(runUserAction).toHaveBeenCalled());
    openAsk();
    expect(chips()).toBeNull();
    await act(async () => finish());
    expect(chips()).toBeNull();
  });

  it("starts each meeting with an empty Ask box", async () => {
    useMeetingStore.setState({ activeMeeting: { id: "m1" } as never });
    render(<ModeButtons />);
    openAsk();
    fireEvent.change(input(), { target: { value: "left over" } });
    await pasteImage();
    act(() => useMeetingStore.setState({ activeMeeting: { id: "m2" } as never }));
    expect(screen.queryByLabelText("Ask a question")).toBeNull();
    openAsk();
    expect(input().value).toBe("");
    expect(chips()).toBeNull();
    act(() => useMeetingStore.setState({ activeMeeting: null }));
  });

  it("keeps keys pressed on a thumbnail's remove button from the meeting shortcuts", async () => {
    render(<ModeButtons />);
    openAsk();
    await pasteImage();
    const onWindowKey = vi.fn();
    window.addEventListener("keydown", onWindowKey);
    fireEvent.keyDown(screen.getByRole("button", { name: "Remove image 1" }), { key: " ", code: "Space" });
    expect(onWindowKey).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("button", { name: "Remove image 1" }), { key: "Escape" });
    expect(screen.queryByLabelText("Ask a question")).toBeNull();
    window.removeEventListener("keydown", onWindowKey);
  });

  it("names the paste shortcut only with Claude (subscription)", () => {
    const { unmount } = render(<ModeButtons />);
    openAsk();
    expect(input().placeholder).toBe("Ask or paste a screenshot");
    unmount();
    useConfigStore.setState({ llmProvider: "openai" });
    render(<ModeButtons />);
    openAsk();
    expect(input().placeholder).toBe("Ask about the meeting…");
  });
});

describe("ModeButtons while an answer runs", () => {
  it("another action stops an automatic answer and runs", async () => {
    automaticAnswerRunning();
    render(<ModeButtons />);
    const recap = action(/^Recap/);
    expect(recap.getAttribute("aria-disabled")).toBeNull();

    fireEvent.click(recap);
    await waitFor(() => expect(runUserAction).toHaveBeenCalledWith("Recap", undefined, expect.objectContaining({ sources: expect.any(Object) })));
    expect(cancelGeneration).toHaveBeenCalledWith("auto-1");
  });

  it("Stop is the one button while an answer is written, and it only stops", async () => {
    automaticAnswerRunning();
    render(<ModeButtons />);
    expect(screen.queryByRole("button", { name: /^Suggest the answer/ })).toBeNull();
    fireEvent.click(button(/^Stop/));
    await waitFor(() => expect(cancelGeneration).toHaveBeenCalledWith("auto-1"));
    expect(runUserAction).not.toHaveBeenCalled();
  });

  it("Stop also lets go of a request that never started", async () => {
    useStreamStore.getState().setPending("Assist", "stuck");
    render(<ModeButtons />);
    fireEvent.click(button(/^Stop/));
    await waitFor(() => expect(useStreamStore.getState().phase).toBe("idle"));
    expect(cancelGeneration).toHaveBeenCalledWith("stuck");
  });

  it("an answer you asked for keeps the other actions locked", () => {
    useStreamStore.getState().startStream("Assist", "m", "p", { requestId: "yours" });
    render(<ModeButtons />);
    expect(action(/^Recap/).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(action(/^Recap/));
    expect(runUserAction).not.toHaveBeenCalled();
    expect(cancelGeneration).not.toHaveBeenCalled();
  });
});

describe("ModeButtons: one main button, by what the meeting needs", () => {
  const hear = (text: string, id: string) => useQuestionStore.getState().addQuestion({ text, confidence: 0.9, timestamp_ms: 1, source: "Them" }, id);
  const answered = (mode: string, text: string, id: string) => {
    const s = useStreamStore.getState();
    s.setPending(mode, id);
    s.startStream(mode as never, "m", "p", { requestId: id });
    useStreamStore.getState().appendToken(text);
    useStreamStore.getState().endStream(5);
  };

  it("with nothing asked yet, Suggest is there for when an answer does not start by itself", async () => {
    render(<ModeButtons />);
    fireEvent.click(button(/^Suggest the answer/));
    await waitFor(() => expect(runUserAction).toHaveBeenCalled());
    expect(vi.mocked(runUserAction).mock.calls[0].slice(0, 2)).toEqual(["Assist", undefined]);
    expect(screen.queryByRole("button", { name: /^Shorter/ })).toBeNull();
  });

  it("a question that waits is what Suggest answers, and it counts as answered", async () => {
    hear("How do you treat anxiety?", "line-1");
    render(<ModeButtons />);
    fireEvent.click(button(/^Suggest the answer/));
    await waitFor(() => expect(runUserAction).toHaveBeenCalled());
    expect(vi.mocked(runUserAction).mock.calls[0].slice(0, 2)).toEqual(["Assist", "How do you treat anxiety?"]);
    expect(useQuestionStore.getState().questions[0].assisted).toBe(true);
  });

  it("after an answer nothing needs pressing: Shorter and Redo, about the same question", async () => {
    hear("How do you treat anxiety?", "line-1");
    render(<ModeButtons />);
    fireEvent.click(button(/^Suggest the answer/));
    await waitFor(() => expect(runUserAction).toHaveBeenCalledTimes(1));
    act(() => answered("Assist", "I start from what keeps it going.", "a1"));
    expect(screen.queryByRole("button", { name: /^Suggest the answer/ })).toBeNull();

    fireEvent.click(button(/^Redo the answer/));
    await waitFor(() => expect(runUserAction).toHaveBeenCalledTimes(2));
    expect(vi.mocked(runUserAction).mock.calls[1].slice(0, 2)).toEqual(["Assist", "How do you treat anxiety?"]);

    fireEvent.click(button(/^Shorter/));
    await waitFor(() => expect(runUserAction).toHaveBeenCalledTimes(3));
    expect(vi.mocked(runUserAction).mock.calls[2].slice(0, 2)).toEqual(["Shorten", undefined]);
  });

  it("a newer question while an automatic answer runs: answer the new one, or stop", async () => {
    hear("What is attachment theory?", "line-1");
    act(() => useQuestionStore.getState().markAssisted(0));
    automaticAnswerRunning();
    hear("And how do you treat anxiety?", "line-2");
    render(<ModeButtons />);
    expect(button(/^Stop/)).toBeTruthy();
    fireEvent.click(button(/^Answer the new question/));
    await waitFor(() => expect(runUserAction).toHaveBeenCalled());
    expect(cancelGeneration).toHaveBeenCalledWith("auto-1");
    expect(vi.mocked(runUserAction).mock.calls[0].slice(0, 2)).toEqual(["Assist", "And how do you treat anxiety?"]);
  });

  it("ChatGPT not connected: Connect opens the AI settings, Try again asks once more", async () => {
    hear("How do you treat anxiety?", "line-1");
    act(() => {
      useQuestionStore.getState().markAssisted(0);
      useStreamStore.getState().setError("ChatGPT is not connected yet.", "siwc.notSignedIn");
    });
    const openSettings = vi.spyOn(useMeetingStore.getState(), "openSettings").mockImplementation(() => {});
    render(<ModeButtons />);
    fireEvent.click(button(/^Connect the AI/));
    expect(openSettings).toHaveBeenCalledWith("llm");
    fireEvent.click(button(/^Try again/));
    await waitFor(() => expect(runUserAction).toHaveBeenCalled());
    expect(vi.mocked(runUserAction).mock.calls[0].slice(0, 2)).toEqual(["Assist", "How do you treat anxiety?"]);
    openSettings.mockRestore();
  });

  it("no AI connected at all: Connect the AI is offered, not only Try again", () => {
    act(() => useStreamStore.getState().setError("No AI model is chosen.", "ai.noActiveModel"));
    const openSettings = vi.spyOn(useMeetingStore.getState(), "openSettings").mockImplementation(() => {});
    render(<ModeButtons />);
    fireEvent.click(button(/^Connect the AI/));
    expect(openSettings).toHaveBeenCalledWith("llm");
    expect(button(/^Try again/)).toBeTruthy();
    openSettings.mockRestore();
  });

  it("any other failure: Try again is the one lit button", () => {
    act(() => useStreamStore.getState().setError("The quota ran out.", "siwc.quotaExceeded"));
    render(<ModeButtons />);
    expect(button(/^Try again/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Connect the AI/ })).toBeNull();
  });

  it("the scope chip and the source pills stay behind Advanced options until asked for", () => {
    render(<ModeButtons />);
    expect(screen.queryByRole("button", { name: /^Transcript scope/ })).toBeNull();
    fireEvent.click(action(/^Advanced options/));
    expect(screen.getByRole("button", { name: /^Transcript scope/ })).toBeTruthy();
  });
});

describe("ModeButtons hints follow the hotkey bindings", () => {
  afterEach(() => {
    useConfigStore.getState().setHotkeys(DEFAULT_HOTKEYS);
  });

  it("shows the default keys, and a rebinding changes them", () => {
    render(<ModeButtons />);
    expect(action(/^Suggestion/).textContent).toContain("Space");
    expect(action(/^Recap/).textContent).toContain("4");
    act(() => useConfigStore.getState().setHotkeys({ ...useConfigStore.getState().hotkeys, mode_assist: "Q" }));
    expect(action(/^Suggestion/).textContent).toContain("Q");
    expect(action(/^Suggestion/).textContent).not.toContain("Space");
  });
});

describe("ModeButtons with transcript lines picked", () => {
  beforeEach(async () => {
    const { useTranscriptStore } = await import("../stores/transcriptStore");
    useTranscriptStore.getState().clearSegments();
    useTranscriptStore.setState({
      segments: [{ id: "a", text: "A question?", speaker: "Them", speaker_id: "them", timestamp_ms: 1000, is_final: true, confidence: 1 }],
      selectedSegmentIds: ["a"],
    });
  });
  afterEach(async () => {
    const { useTranscriptStore } = await import("../stores/transcriptStore");
    useTranscriptStore.getState().clearSegments();
  });

  it("an Assist click is about those lines, like the Assist key", () => {
    render(<ModeButtons />);
    fireEvent.click(button(/^Suggest the answer/));
    expect(vi.mocked(runUserAction).mock.calls[0][2]).toMatchObject({ about: { segmentIds: ["a"], count: 1 } });
    expect(vi.mocked(runUserAction).mock.calls[0][1]).toBeUndefined();
  });

  it("Recap stays about the meeting", () => {
    render(<ModeButtons />);
    fireEvent.click(action(/^Recap/));
    expect(vi.mocked(runUserAction).mock.calls[0][2]?.about).toBeUndefined();
  });

  it("the Ask key leaves the Ask box closed: the selection bar has its own", () => {
    render(<ModeButtons />);
    act(() => { window.dispatchEvent(new Event("nexq:toggle-ask-input")); });
    expect(screen.queryByLabelText("Ask a question")).toBeNull();
  });
});

describe("ModeButtons: the pointer trial in the menu", () => {
  const trials = (spokenRequests: boolean, screenReading: boolean, pointerSense = false) =>
    useConfigStore.setState({ spokenRequests, screenReading, pointerSense });
  const item = () => action(/^Trial: follow the pointer/);

  afterEach(() => {
    trials(false, false);
  });

  it.each([
    ["both other trials are off", false, false],
    ["spoken requests are off", false, true],
    ["screen reading is off", true, false],
  ])("cannot be turned on while %s", (_why, spoken, reading) => {
    trials(spoken, reading);
    render(<ModeButtons />);
    expect(item().getAttribute("aria-disabled")).toBe("true");
    expect(item().getAttribute("aria-checked")).toBe("false");
    fireEvent.click(item());
    expect(useConfigStore.getState().pointerSense).toBe(false);
  });

  it("comes after the screen reading trial and turns on and off once the other two are on", () => {
    trials(true, true);
    render(<ModeButtons />);
    expect(item().getAttribute("aria-disabled")).toBeNull();
    const names = within(screen.getByRole("menu")).getAllByRole("menuitemcheckbox").map((el) => el.textContent ?? "");
    const at = names.findIndex((name) => name.startsWith("Trial: follow the pointer"));
    expect(names[at - 1]).toMatch(/^Trial: read the screen/);
    fireEvent.click(item());
    expect(useConfigStore.getState().pointerSense).toBe(true);
    expect(item().getAttribute("aria-checked")).toBe("true");
    fireEvent.click(item());
    expect(useConfigStore.getState().pointerSense).toBe(false);
  });

  it("says in the menu that the screen is sent by itself", () => {
    trials(true, true);
    render(<ModeButtons />);
    fireEvent.mouseMove(item());
    fireEvent.focus(item());
    expect(document.body.textContent).toContain("the screen is sent by itself to the answer model");
  });
});

describe("ModeButtons: the more precise suggestions trial in the menu", () => {
  const item = () => action(/^Trial: more precise suggestions/);

  afterEach(() => {
    useConfigStore.setState({ preciseHints: false });
  });

  it("is off at first, comes after the pointer trial, and turns on and off by itself", () => {
    render(<ModeButtons />);
    expect(item().getAttribute("aria-checked")).toBe("false");
    expect(item().getAttribute("aria-disabled")).toBeNull();
    const names = within(screen.getByRole("menu")).getAllByRole("menuitemcheckbox").map((el) => el.textContent ?? "");
    const at = names.findIndex((name) => name.startsWith("Trial: more precise suggestions"));
    expect(names[at - 1]).toMatch(/^Trial: follow the pointer/);
    fireEvent.click(item());
    expect(useConfigStore.getState().preciseHints).toBe(true);
    expect(item().getAttribute("aria-checked")).toBe("true");
    fireEvent.click(item());
    expect(useConfigStore.getState().preciseHints).toBe(false);
    // The other trials are left alone.
    expect(useConfigStore.getState()).toMatchObject({ spokenRequests: false, screenReading: false, pointerSense: false });
  });
});

describe("ModeButtons: the more precise suggestions trial and an Assist prompt of the user's", () => {
  const item = () => action(/^Trial: more precise suggestions/);
  const builtIn = useAIActionsStore.getState().configs;
  const help = () => {
    fireEvent.mouseMove(item());
    fireEvent.focus(item());
    return document.body.textContent ?? "";
  };

  afterEach(() => {
    useConfigStore.setState({ preciseHints: false });
    useAIActionsStore.setState({ configs: builtIn });
  });

  it("with the built-in prompt the help says what the trial does", () => {
    render(<ModeButtons />);
    expect(help()).toContain("Shorter answers that keep to your documents");
    expect(help()).not.toContain("Has no effect now");
  });

  it("with a prompt of the user's it can still be picked, and the help says it has no effect", () => {
    useAIActionsStore.setState({
      configs: { ...builtIn, actions: { ...builtIn.actions, Assist: { ...builtIn.actions.Assist, systemPrompt: "Mine.", isDefaultPrompt: false } } },
    });
    render(<ModeButtons />);
    expect(item().getAttribute("aria-disabled")).toBeNull();
    expect(help()).toContain("Has no effect now: your Suggest prompt is your own text.");
    expect(help()).not.toContain("Shorter answers that keep to your documents");
    fireEvent.click(item());
    expect(useConfigStore.getState().preciseHints).toBe(true);
  });

  it("the no-effect help is there in each of the nine languages", () => {
    const files = import.meta.glob("../i18n/locales/*/overlay.json", { eager: true, import: "default" }) as Record<
      string,
      { modeButtons: { help: Record<string, string> } }
    >;
    const texts = Object.values(files).map((f) => f.modeButtons.help.tryPreciseHintsCustom);
    expect(texts).toHaveLength(9);
    expect(texts.every((text) => typeof text === "string" && text.length > 10)).toBe(true);
    expect(new Set(texts).size).toBe(9);
  });
});
