// What the pointer preview writes in the log during a whole meeting with everything on: times and
// counts only. Never where the pointer was, never a picture, never a word of what was asked; and
// one line of counts a minute, not one for each picture.
//
// The tracker's answers are set by hand, with positions that would be easy to spot in a line
// (0.4321, 0.8765...), and so are the pictures (base64 that would be easy to spot too).

import { createElement } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./events", () => ({
  onQuestionDetected: () => Promise.resolve(() => {}),
  onTranscriptUpdate: () => Promise.resolve(() => {}),
  onTranscriptFinal: () => Promise.resolve(() => {}),
}));
vi.mock("./userAction", () => ({
  runUserAction: vi.fn(() => Promise.resolve()),
  actionLabel: (mode: string) => mode,
}));
vi.mock("./ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ipc")>()),
  cancelGeneration: vi.fn(() => Promise.resolve()),
  captureScreenUnderCursor: vi.fn(),
}));
vi.mock("./imageAttachments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./imageAttachments")>()),
  prepareImage: vi.fn(),
}));
vi.mock("./logger", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./logger")>()),
  logToFile: vi.fn(),
}));
vi.mock("./pointerTrack", async (importOriginal) => {
  const real = await importOriginal<typeof import("./pointerTrack")>();
  return { ...real, feed: vi.fn(), dwells: vi.fn(), moved: vi.fn(), samples: vi.fn(), stats: vi.fn() };
});
vi.mock("./pointerPictures", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./pointerPictures")>()),
  pointerPictures: vi.fn(),
}));

import { captureScreenUnderCursor } from "./ipc";
import { prepareImage } from "./imageAttachments";
import { logToFile } from "./logger";
import { pointerPictures } from "./pointerPictures";
import { LOG_EVERY_MS } from "./pointerSense";
import { dwells, feed, moved, samples, stats, type Dwell, type Sample } from "./pointerTrack";
import { readScreenAndAnswer } from "./screenReading";
import { runUserAction } from "./userAction";
import { useScreenMemory } from "../hooks/useScreenMemory";
import { AUTO_TRIGGER_DELAY_MS, QuestionDetector } from "../overlay/QuestionDetector";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";
import { useQuestionStore } from "../stores/questionStore";
import { useStreamStore } from "../stores/streamStore";
import { useToastStore } from "../stores/toastStore";
import { useTranscriptStore } from "../stores/transcriptStore";
import type { ImageAttachment, LLMProviderType, Meeting, TranscriptSegment } from "./types";

const START = 3_000_000;
const VISUAL = "Puoi farmi vedere questo file?";
const POINTING = "Quanto vale questo numero qui?";
const PRESSED = "spiegami questa riga";
/** Every word of what is asked in the script. */
const WORDS = [...new Set(`${VISUAL} ${POINTING} ${PRESSED}`.toLowerCase().match(/[a-zà-ù]{2,}/g) ?? [])];

// The three lines the preview may write, and nothing else.
const PACE = /^pace \d+ ms \(capture \d+ ms, analysis \d+ ms\)$/;
const MINUTE = /^frames \d+(, analysis median \d+ ms max \d+ ms, capture median \d+ ms)?, scenes \d+, tracks born \d+ lost \d+, live cells \d+$/;
const REQUEST = /^request (auto|press): window \d+ ms (known|fallback), samples \d+, dwells \d+, marks \d+, main \d+ ms, moved (yes|no)$/;

// What must never be in a line, of any source.
const POSITION = /\d[.,]\d|\bx\b|\by\b|\bat\s*\d|4321|8765|1234|5678/i;
const PICTURE = /data:|base64|image\/|[A-Za-z0-9+/]{20,}={0,2}/;
const SAID = new RegExp(`(^|[^a-zà-ù])(${WORDS.join("|")})([^a-zà-ù]|$)`, "i");

interface Logged { at: number; source: string; message: string }
let lines: Logged[] = [];
let captureMs = 0;
let pointerThere = false;

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const settle = async () => { for (let i = 0; i < 4; i++) await advance(0); };
const line = (id: string, text: string) =>
  ({ id, text, speaker: "Them", timestamp_ms: Date.now() - 1200, is_final: true, confidence: 1 }) as TranscriptSegment;
const said = (...segments: TranscriptSegment[]) => act(() => useTranscriptStore.setState({ segments }));
const ofPointer = () => lines.filter((entry) => entry.source === "pointer");
const minutes = () => ofPointer().filter((entry) => entry.message.startsWith("frames "));
const requests = () => ofPointer().filter((entry) => entry.message.startsWith("request "));

function Harness() {
  useScreenMemory();
  return createElement(QuestionDetector);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  lines = [];
  captureMs = 0;
  pointerThere = false;
  let n = 0;
  vi.mocked(captureScreenUnderCursor).mockReset().mockImplementation(() => {
    n += 1;
    const png = new Uint8Array(48).fill(n % 251).buffer as ArrayBuffer;
    if (captureMs === 0) return Promise.resolve(png);
    return new Promise<ArrayBuffer>((resolve) => { setTimeout(() => resolve(png), captureMs); });
  });
  vi.mocked(prepareImage).mockReset().mockImplementation(async (file: File): Promise<ImageAttachment> => (
    { media_type: "image/png", data: base64(new Uint8Array(await file.arrayBuffer())) }
  ));
  vi.mocked(pointerPictures).mockReset().mockImplementation(async (png) => {
    const data = base64(new Uint8Array(png));
    return [{ media_type: "image/jpeg", data: `OVERVIEW${data}` }, { media_type: "image/jpeg", data: `DETAIL${data}` }];
  });
  vi.mocked(runUserAction).mockReset().mockImplementation(() => Promise.resolve());
  vi.mocked(logToFile).mockReset().mockImplementation((_level, source, message) => {
    lines.push({ at: Date.now(), source, message });
  });
  // The tracker: one scene, and (when the pointer is there) two stops in the window it is asked about.
  vi.mocked(feed).mockReset().mockReturnValue(0);
  vi.mocked(stats).mockReset().mockImplementation(() => (
    { frames: vi.mocked(feed).mock.calls.length, scenes: 2, born: 3, lost: 2, samples: 40, liveCells: 41, present: pointerThere }
  ));
  vi.mocked(samples).mockReset().mockImplementation((): Sample[] => (
    pointerThere ? Array.from({ length: 40 }, (_, i) => ({ at: Date.now() - i * 1000, x: 0.4321, y: 0.8765, scene: 0 })) : []
  ));
  vi.mocked(dwells).mockReset().mockImplementation((_tracker, from, to): Dwell[] => (pointerThere ? [
    { from: from + 400, to: from + 1900, x: 0.1234, y: 0.5678, scene: 0, arrivedAt: from + 300 },
    { from: to - 2600, to: to - 100, x: 0.4321, y: 0.8765, scene: 0, arrivedAt: to - 2700 },
  ] : []));
  vi.mocked(moved).mockReset().mockImplementation(() => pointerThere);
  // A browser that decodes any picture, so that each one is analysed and its scene known.
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 80, height: 45, close: () => {} })));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: () => {},
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(128) }),
  } as unknown as CanvasRenderingContext2D);

  useConfigStore.setState({ spokenRequests: true, screenReading: true, pointerSense: true, llmProvider: "anthropic" as LLMProviderType });
  const { configs } = useAIActionsStore.getState();
  useAIActionsStore.setState({ configs: { ...configs, globalDefaults: { ...configs.globalDefaults, autoTrigger: true } } });
  useMeetingStore.setState({ activeMeeting: { id: crypto.randomUUID() } as Meeting });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  useConfigStore.setState({ spokenRequests: false, screenReading: false, pointerSense: false, llmProvider: "ollama" as LLMProviderType });
  useMeetingStore.setState({ activeMeeting: null });
  useTranscriptStore.setState({ segments: [] });
  useToastStore.setState({ toasts: [] });
  useQuestionStore.getState().clear();
  useStreamStore.getState().resetForMeeting();
});

/**
 * The whole meeting: quiet, a sentence said while pointing, a request to see something, the button,
 * a slow stretch of captures (the brake), a pause without pictures, minutes of quiet. Gives back how
 * long it lasted.
 */
async function meeting(): Promise<number> {
  render(createElement(Harness));
  await advance(20_000);

  // Said while the pointer rests on something: the line grows, then the quiet wait passes.
  pointerThere = true;
  said(line("them_1", "Quanto vale"));
  await advance(600);
  said(line("them_1", POINTING));
  await advance(AUTO_TRIGGER_DELAY_MS);
  await settle();
  await advance(8000);

  // A request to see something, with the pointer gone.
  pointerThere = false;
  said(line("them_1", POINTING), line("them_2", VISUAL));
  await advance(AUTO_TRIGGER_DELAY_MS);
  await settle();
  await advance(12_000);

  // The button, while the pointer is on something again.
  pointerThere = true;
  act(() => useQuestionStore.getState().addQuestion({ text: PRESSED, confidence: 1, timestamp_ms: Date.now() - 1800, source: "Them" }));
  await act(async () => { void readScreenAndAnswer().catch(() => {}); });
  await advance(4000);
  await settle();
  pointerThere = false;

  // Captures get slow, then quick again: the brake says so each time.
  captureMs = 250;
  await advance(15_000);
  captureMs = 0;
  await advance(15_000);

  // Minutes in which nothing is asked.
  await advance(5 * LOG_EVERY_MS);
  return Date.now() - START;
}

describe("The log of the pointer preview, over a whole meeting with everything on", () => {
  it("the script does what it is meant to: circles sent, a request, a press, the brake", async () => {
    await meeting();
    const sent = vi.mocked(runUserAction).mock.calls.map(([, question, opts]) => ({ question: String(question), images: opts?.images ?? [] }));
    // The sentence said while pointing went with the picture drawn on and its detail.
    const pointed = sent.find((answer) => answer.question.endsWith(POINTING));
    expect(pointed?.images.map((image) => /^(OVERVIEW|DETAIL)/.exec(image.data)?.[0])).toEqual(["OVERVIEW", "DETAIL"]);
    expect(sent.some((answer) => answer.question.endsWith(VISUAL) && answer.images.length > 0)).toBe(true);
    expect(sent.some((answer) => answer.question.endsWith(PRESSED) && answer.images.length === 2)).toBe(true);
    expect(vi.mocked(feed).mock.calls.length).toBeGreaterThan(300);
    const kinds = requests().map((entry) => entry.message);
    expect(kinds.some((message) => /^request auto: window \d+ ms known, samples [1-9]\d*, dwells 2, marks 2, main [1-9]\d* ms, moved yes$/.test(message))).toBe(true);
    expect(kinds.some((message) => /^request press: .* dwells 2, marks 2, .* moved yes$/.test(message))).toBe(true);
    expect(kinds.some((message) => /^request auto: .* dwells 0, marks 0, main 0 ms, moved no$/.test(message))).toBe(true);
    expect(ofPointer().filter((entry) => PACE.test(entry.message)).length).toBeGreaterThanOrEqual(2);
    expect(lines.some((entry) => entry.source === "auto-answer" && /pointing/.test(entry.message))).toBe(true);
  });

  it("every line of the preview is one of three: the pace, the minute, a request", async () => {
    await meeting();
    expect(ofPointer().length).toBeGreaterThan(8);
    for (const { message } of ofPointer()) {
      expect([PACE, MINUTE, REQUEST].filter((shape) => shape.test(message)), message).toHaveLength(1);
    }
  });

  it("no line, of any source, has a position, a picture or a word of what was asked", async () => {
    await meeting();
    expect(lines.length).toBeGreaterThan(ofPointer().length);
    for (const { message } of lines) {
      expect(message, message).not.toMatch(POSITION);
      expect(message, message).not.toMatch(PICTURE);
      expect(message, message).not.toMatch(SAID);
    }
    // The checks do see what they look for.
    expect("stop 0.4321").toMatch(POSITION);
    expect("x 412").toMatch(POSITION);
    expect(`sent ${base64(new Uint8Array(48).fill(7))}`).toMatch(PICTURE);
    expect("asked: quanto vale").toMatch(SAID);
  });

  it("one line of counts a minute, not one for each picture", async () => {
    const lasted = await meeting();
    const counted = minutes();
    expect(counted).toHaveLength(Math.floor(lasted / LOG_EVERY_MS));
    expect(counted[0].at - START).toBeGreaterThanOrEqual(LOG_EVERY_MS);
    for (let i = 1; i < counted.length; i++) expect(counted[i].at - counted[i - 1].at).toBeGreaterThanOrEqual(LOG_EVERY_MS);
    // A picture a second all the while: the lines are far fewer than the pictures.
    const frames = counted.map((entry) => Number(/^frames (\d+)/.exec(entry.message)?.[1]));
    expect(frames[frames.length - 1]).toBeGreaterThanOrEqual(58);
    expect(vi.mocked(feed).mock.calls.length).toBeGreaterThan(counted.length * 40);
    // Requests are written when they happen, a few in the whole meeting; the pace only when it changes.
    expect(requests().length).toBeLessThanOrEqual(6);
    expect(ofPointer().length).toBeLessThan(vi.mocked(feed).mock.calls.length / 10);
  });

  it("the rule and the request that follows it write one line, not two, for the same sentence", async () => {
    render(createElement(Harness));
    await advance(5000);
    pointerThere = true;
    said(line("them_1", POINTING));
    await advance(AUTO_TRIGGER_DELAY_MS);
    await settle();
    expect(vi.mocked(dwells).mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(requests()).toHaveLength(1);
  });

  it("a minute without pictures still gets its line, with no cost in it", async () => {
    // Every capture fails: the memory rests half a minute after three, and the line waits for its next turn.
    vi.mocked(captureScreenUnderCursor).mockReset().mockImplementation(() => Promise.reject("The screen is protected."));
    render(createElement(Harness));
    await advance(LOG_EVERY_MS + 10_000);
    expect(minutes().map((entry) => entry.message)).toEqual(["frames 0, scenes 2, tracks born 3 lost 2, live cells 41"]);
  });

  it("nothing is written once the preview has stopped", async () => {
    render(createElement(Harness));
    await advance(30_000);
    act(() => useConfigStore.setState({ pointerSense: false }));
    const before = ofPointer().length;
    await advance(3 * LOG_EVERY_MS);
    expect(ofPointer()).toHaveLength(before);
  });
});
