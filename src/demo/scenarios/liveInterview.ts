import type { DemoScenario } from './types';
import type { TranscriptSegment, Speaker, LogEntry } from '../../lib/types';
import { useMeetingStore } from '../../stores/meetingStore';
import { useSpeakerStore } from '../../stores/speakerStore';
import { useTranscriptStore } from '../../stores/transcriptStore';
import { useQuestionStore } from '../../stores/questionStore';
import { useAnswerSubjectStore } from '../../overlay/answerFocus';
import { useStreamStore } from '../../stores/streamStore';
import { useCallLogStore } from '../../stores/callLogStore';

// ---------------------------------------------------------------------------
// Transcript data
// ---------------------------------------------------------------------------

/** One line of a scripted meeting. `question`: what the detector lists for it, when the line has no question mark (speech as it is recognised). */
export interface DemoLine { id: string; speaker: Speaker; speakerId: string; ms: number; text: string; question?: string }

/** A scripted live meeting: seven lines, the other party first and last, then the answer to the last question. */
export interface LiveScript {
  id: string;
  name: string;
  description: string;
  meetingTitle: string;
  /** How the other party is called in the transcript. */
  otherName: string;
  segments: DemoLine[];
  answer: string;
}

const SEGMENTS: DemoLine[] = [
  {
    id: 'demo-seg-101',
    speaker: 'Interviewer',
    speakerId: 'them',
    ms: 134000,
    text: "Let's move on to the technical portion. Can you walk me through how you'd design a real-time data pipeline?",
  },
  {
    id: 'demo-seg-102',
    speaker: 'User',
    speakerId: 'you',
    ms: 142000,
    text: "Sure. I'd start with an event-driven architecture using Kafka as the message broker.",
  },
  {
    id: 'demo-seg-103',
    speaker: 'Interviewer',
    speakerId: 'them',
    ms: 151000,
    text: 'Good. How would you handle backpressure if the consumers can\'t keep up?',
  },
  {
    id: 'demo-seg-104',
    speaker: 'User',
    speakerId: 'you',
    ms: 158000,
    text: "I'd implement consumer group scaling combined with a dead letter queue for failures.",
  },
  {
    id: 'demo-seg-105',
    speaker: 'Interviewer',
    speakerId: 'them',
    ms: 167000,
    text: 'What about exactly-once delivery guarantees? How would you approach that?',
  },
  {
    id: 'demo-seg-106',
    speaker: 'User',
    speakerId: 'you',
    ms: 175000,
    text: 'Kafka supports idempotent producers and transactional writes. Combined with consumer offset commits within the same transaction, you get exactly-once semantics end-to-end.',
  },
  {
    id: 'demo-seg-107',
    speaker: 'Interviewer',
    speakerId: 'them',
    ms: 184000,
    text: 'And how do you monitor the health of such a pipeline in production?',
  },
];

// ---------------------------------------------------------------------------
// AI response content
// ---------------------------------------------------------------------------

const AI_RESPONSE = `**Pipeline Monitoring Strategy**

For production monitoring of a Kafka-based data pipeline, I'd recommend a layered approach:

1. **Metrics layer** — Prometheus + Grafana dashboards tracking consumer lag, throughput (messages/sec), error rates, and partition health across all topics.

2. **Alerting** — PagerDuty integration with tiered alerts: P1 for consumer lag exceeding 5 minutes, P2 for error rate spikes above 1%, P3 for throughput anomalies.

3. **Distributed tracing** — Jaeger or OpenTelemetry spans across producer → broker → consumer to identify latency bottlenecks and trace individual messages through the pipeline.

4. **Health checks** — Liveness and readiness probes on each service. Dead letter queue depth monitored separately with auto-alerts when DLQ grows beyond threshold.

5. **Schema registry monitoring** — Track schema evolution and compatibility checks to catch serialization issues before they cascade.`;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// A demo line at its offset from the meeting start. Transcript times are epoch ms, as in a real
// meeting: the line's clock shows (timestamp - meeting start), so a bare offset showed 0:00 everywhere.
function makeSegment(data: DemoLine, meetingStartMs: number): TranscriptSegment {
  return {
    id: data.id,
    text: data.text,
    speaker: data.speaker,
    speaker_id: data.speakerId,
    timestamp_ms: meetingStartMs + data.ms,
    is_final: true,
    confidence: 0.95,
  };
}

/** The newest sentence of a line when it asks something (the demo's own, simple test). */
function questionOf(text: string): string | null {
  const sentences = text.match(/[^.?!]+[.?!]*/g) ?? [];
  const last = (sentences[sentences.length - 1] ?? '').trim();
  return last.endsWith('?') ? last : null;
}

const asked = (line: DemoLine): string | null => line.question ?? questionOf(line.text);

const lastQuestion = (script: LiveScript): string => asked(script.segments[script.segments.length - 1]) ?? '';

/** A question of the other party goes to the question list, as the detector would put it there. */
function hearQuestion(data: DemoLine, meetingStartMs: number, answered = true): void {
  const text = data.speaker === 'Interviewer' ? asked(data) : null;
  if (!text) return;
  const store = useQuestionStore.getState();
  store.checkLine(data.id, data.text);
  store.addQuestion({ text, confidence: 0.9, timestamp_ms: meetingStartMs + data.ms, source: data.speaker, speakerKey: null }, data.id);
  if (answered) useQuestionStore.getState().markAssisted(0);
}

function makeLogEntry(script: LiveScript): LogEntry {
  const AI_RESPONSE = script.answer;
  const now = Date.now();
  return {
    id: 'demo-log-interview-001',
    timestamp: now,
    mode: 'Assist',
    provider: 'openai',
    model: 'gpt-4o',
    status: 'complete',
    startedAt: now - 1200,
    firstTokenAt: now - 1100,
    completedAt: now,
    totalTokens: 420,
    latencyMs: 1200,
    responseContent: AI_RESPONSE,
    responseContentClean: AI_RESPONSE,
    actualSystemPrompt: '',
    actualUserPrompt: lastQuestion(script),
    includeTranscript: true,
    includeRag: false,
    includeInstructions: false,
    includeQuestion: true,
    temperature: null,
    ragQuery: null,
    ragChunks: [],
    ragChunksFiltered: 0,
    ragTotalCandidates: 0,
    transcriptWindowSeconds: 120,
    transcriptSegmentsCount: 7,
    transcriptSegmentsTotal: 7,
    snapshotTranscript: '',
    snapshotContext: '',
    reconstructedSystemPrompt: '',
    errorMessage: null,
  };
}

// ---------------------------------------------------------------------------
// populate() — instant final state for screenshot mode
// ---------------------------------------------------------------------------

function populate(script: LiveScript): void {
  const { segments: SEGMENTS, answer: AI_RESPONSE } = script;
  const now = Date.now();

  // 1. Meeting state
  useMeetingStore.setState({
    activeMeeting: {
      id: 'demo-interview-001',
      title: script.meetingTitle,
      start_time: new Date(now - 180000).toISOString(),
      end_time: null,
      duration_seconds: null,
      transcript: [],
      ai_interactions: [],
      summary: null,
      config_snapshot: null,
      audio_mode: 'online',
      ai_scenario: 'interview',
    },
    currentView: 'overlay',
    isRecording: true,
    audioMode: 'online',
    aiScenario: 'interview',
    elapsedMs: 180000,
    meetingStartTime: now - 180000,
  });

  // 2. Speakers
  useSpeakerStore.getState().initForOnline();
  useSpeakerStore.getState().renameSpeaker('them', script.otherName);
  // Update stats for both speakers
  useSpeakerStore.getState().updateStats('them', 48, 22000); // 4 segments worth
  useSpeakerStore.getState().updateStats('them', 0, 0);
  useSpeakerStore.getState().updateStats('them', 0, 0);
  useSpeakerStore.getState().updateStats('them', 0, 0);
  useSpeakerStore.getState().updateStats('you', 36, 18000); // 3 segments worth
  useSpeakerStore.getState().updateStats('you', 0, 0);
  useSpeakerStore.getState().updateStats('you', 0, 0);

  // 3. Transcript — 7 segments
  const { appendSegment } = useTranscriptStore.getState();
  for (const seg of SEGMENTS) {
    appendSegment(makeSegment(seg, now - 180000));
  }

  // 4. The questions heard, each already answered: the demo never asks the real AI.
  for (const seg of SEGMENTS) hearQuestion(seg, now - 180000);
  useAnswerSubjectStore.setState({ byRequest: {}, byResponse: { '': lastQuestion(script) }, last: null, next: null });

  // 5. AI response
  useStreamStore.setState({
    isStreaming: false,
    currentContent: AI_RESPONSE,
    _rawContent: AI_RESPONSE,
    currentMode: 'Assist',
    currentModel: 'gpt-4o',
    currentProvider: 'openai',
    latencyMs: 1200,
    error: null,
  });

  // 6. Call log
  const entry = makeLogEntry(script);
  useCallLogStore.getState().beginEntry(entry);
  useCallLogStore.getState().completeEntry(entry.id, 420, 1200);
}

// ---------------------------------------------------------------------------
// play() — 15-second animated timeline
// ---------------------------------------------------------------------------

function play(script: LiveScript): () => void {
  const { segments: SEGMENTS, answer: AI_RESPONSE } = script;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const now = Date.now();

  // Helper to schedule a timeout and track it
  function schedule(fn: () => void, delayMs: number) {
    timers.push(setTimeout(fn, delayMs));
  }

  // 0s — Set up meeting state (empty transcript/translation/AI)
  useMeetingStore.setState({
    activeMeeting: {
      id: 'demo-interview-001',
      title: script.meetingTitle,
      start_time: new Date(now - 134000).toISOString(),
      end_time: null,
      duration_seconds: null,
      transcript: [],
      ai_interactions: [],
      summary: null,
      config_snapshot: null,
      audio_mode: 'online',
      ai_scenario: 'interview',
    },
    currentView: 'overlay',
    isRecording: true,
    audioMode: 'online',
    aiScenario: 'interview',
    elapsedMs: 134000,
    meetingStartTime: now - 134000,
  });
  useSpeakerStore.getState().initForOnline();
  useSpeakerStore.getState().renameSpeaker('them', script.otherName);

  const { appendSegment } = useTranscriptStore.getState();

  // 0.5s — First Them line
  schedule(() => {
    appendSegment(makeSegment(SEGMENTS[0], now - 134000));
    hearQuestion(SEGMENTS[0], now - 134000);
    useSpeakerStore.getState().updateStats('them', 18, 8000);
    useMeetingStore.setState({ elapsedMs: 142000 });
  }, 500);

  // 2s — First You line
  schedule(() => {
    appendSegment(makeSegment(SEGMENTS[1], now - 134000));
    useSpeakerStore.getState().updateStats('you', 14, 6000);
    useMeetingStore.setState({ elapsedMs: 151000 });
  }, 2000);

  // 3.5s — Second Them line
  schedule(() => {
    appendSegment(makeSegment(SEGMENTS[2], now - 134000));
    hearQuestion(SEGMENTS[2], now - 134000);
    useSpeakerStore.getState().updateStats('them', 12, 5000);
    useMeetingStore.setState({ elapsedMs: 158000 });
  }, 3500);

  // 5s — Second You line
  schedule(() => {
    appendSegment(makeSegment(SEGMENTS[3], now - 134000));
    useSpeakerStore.getState().updateStats('you', 14, 5000);
    useMeetingStore.setState({ elapsedMs: 167000 });
  }, 5000);

  // 8s — Third Them line
  schedule(() => {
    appendSegment(makeSegment(SEGMENTS[4], now - 134000));
    hearQuestion(SEGMENTS[4], now - 134000);
    useSpeakerStore.getState().updateStats('them', 12, 5000);
    useMeetingStore.setState({ elapsedMs: 175000 });
  }, 8000);

  // 9.5s — Third You line
  schedule(() => {
    appendSegment(makeSegment(SEGMENTS[5], now - 134000));
    useSpeakerStore.getState().updateStats('you', 22, 7000);
    useMeetingStore.setState({ elapsedMs: 184000 });
  }, 9500);

  // 11s — Final Them question
  schedule(() => {
    appendSegment(makeSegment(SEGMENTS[6], now - 134000));
    hearQuestion(SEGMENTS[6], now - 134000, false);
    useSpeakerStore.getState().updateStats('them', 12, 5000);
    useMeetingStore.setState({ elapsedMs: 186000 });
  }, 11000);

  // 11.5s — Show question detection via stream store "thinking" state
  schedule(() => {
    useAnswerSubjectStore.setState({ byRequest: { '': lastQuestion(script) }, byResponse: {}, last: lastQuestion(script), next: null });
    useQuestionStore.getState().markAssisted(0);
    useStreamStore.getState().startStream('Assist', 'gpt-4o', 'openai');
  }, 11500);

  // 13s — Start streaming AI response
  const tokens = AI_RESPONSE.split(' ');
  const tokenDelay = 1400 / tokens.length; // Spread over ~1.4 seconds

  schedule(() => {
    // Begin call log entry
    const entry = makeLogEntry(script);
    entry.status = 'sending';
    entry.completedAt = null;
    entry.totalTokens = null;
    entry.latencyMs = null;
    entry.responseContent = '';
    entry.responseContentClean = '';
    useCallLogStore.getState().beginEntry(entry);

    // Stream tokens
    tokens.forEach((token, i) => {
      schedule(() => {
        useStreamStore.getState().appendToken((i === 0 ? '' : ' ') + token);
      }, i * tokenDelay);
    });

    // End stream after all tokens
    schedule(() => {
      useStreamStore.getState().endStream(1200);
      useCallLogStore.getState().completeEntry(entry.id, 420, 1200);
    }, tokens.length * tokenDelay + 100);
  }, 13000);

  // Cleanup function — cancel all timers
  return () => {
    for (const id of timers) {
      clearTimeout(id);
    }
  };
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/** The demo of a live meeting that plays `script`. */
export function liveScenario(script: LiveScript): DemoScenario {
  return {
    id: script.id,
    name: script.name,
    description: script.description,
    icon: '🎤',
    supportsPlay: true,
    window: 'overlay',
    populate: () => populate(script),
    play: () => play(script),
  };
}

export const liveInterviewScenario: DemoScenario = liveScenario({
  id: 'live-interview',
  name: 'Technical Interview',
  description: 'Live interview with real-time transcript, translation, and AI assist',
  meetingTitle: 'Technical Interview',
  otherName: 'Interviewer',
  segments: SEGMENTS,
  answer: AI_RESPONSE,
});
