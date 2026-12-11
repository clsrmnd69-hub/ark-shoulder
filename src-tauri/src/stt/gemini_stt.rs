// Gemini speech-to-text (ARK Shoulder): the meeting transcription with the same
// Google key the person connects for the answers (one key, one provider).
//
// The audio is cut into pieces of speech by the Whisper API segmenter (closed at a
// pause, background never sent), with a longer pause and longer pieces, so Google
// gets few requests. The pieces of one side are sent ONE AT A TIME, in order (a
// worker task per stream): pieces that queued up while a request was running go
// together in the next request. Each request is inline WAV audio to
//   POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
// with the `x-goog-api-key` header; the text of the first candidate is the transcript.
// A 429 waits (Retry-After / retryDelay, else exponential) and tries again; a refused
// key, an exhausted quota or no network are told to the person (stt_connection_status).

use async_trait::async_trait;
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::AppHandle;
use tokio::sync::mpsc;

use crate::audio::AudioChunk;
use crate::stt::provider::{STTProvider, STTProviderType, TranscriptResult};
use crate::stt::whisper_api::{is_invented, normalize_level, Segment, Segmenter};
use crate::user_error::UserError;

/// Sample rate expected by the audio pipeline (16 kHz mono).
const SAMPLE_RATE: u32 = 16000;

/// Samples per millisecond at `SAMPLE_RATE`.
const SAMPLES_PER_MS: usize = (SAMPLE_RATE as usize) / 1000;

/// The model used when none was saved by the app: Google's alias of its current
/// stable "flash" model (fast and cheap enough for a whole meeting).
pub const DEFAULT_MODEL: &str = "gemini-flash-latest";

/// Credential-store key holding the model the app picked for Gemini (non-secret),
/// written by the window when Gemini is connected or chosen.
pub const MODEL_CREDENTIAL_KEY: &str = "gemini_stt_model";

/// A pause this long after speech closes a piece (longer than Whisper's: fewer requests).
const PAUSE_MS: usize = 1200;

/// Longest piece while someone keeps talking.
const MAX_SEGMENT_MS: usize = 20_000;

/// Pieces waiting in the queue go together in one request, up to this length.
const MAX_REQUEST_MS: usize = 45_000;

/// Silence put between two pieces sent in one request.
const JOIN_GAP_MS: usize = 300;

/// Pieces that can wait for their turn; beyond this, new ones are dropped.
const QUEUE_SEGMENTS: usize = 32;

/// Timeout of one request, so Stop and the queue never hang on the network.
const SEGMENT_TIMEOUT_SECS: u64 = 30;

/// Tries again after a 429 at most this many times for one request.
const MAX_RATE_RETRIES: u32 = 4;

/// First wait after a 429 without a hint from Google; doubled at each retry.
const FIRST_BACKOFF_MS: u64 = 2000;

/// Longest wait: a longer one asked by Google (a daily quota) is not waited for.
const MAX_BACKOFF_MS: u64 = 60_000;

/// Short phrases a model writes on near-silent audio. Compared lowercased,
/// without final punctuation.
const HALLUCINATION_PHRASES: &[&str] = &[
    "thank you",
    "thanks",
    "thanks for watching",
    "thank you for watching",
    "you",
    "bye",
    "goodbye",
    "the end",
    "subtitle",
    "subtitles",
    "please subscribe",
    "like and subscribe",
    "thanks for listening",
    "thank you for listening",
];

// ── Gemini Configuration ──

/// Settings for the Gemini STT provider.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeminiSttConfig {
    /// Model ID, the one the app picked for the answers (see `MODEL_CREDENTIAL_KEY`).
    pub model: String,
    /// Language code (e.g. "en", "it-IT"). Empty or "auto" = the spoken language.
    pub language: String,
    /// Context / vocabulary added to the instruction (names and terms to spell right).
    pub prompt: String,
}

impl Default for GeminiSttConfig {
    fn default() -> Self {
        Self {
            model: DEFAULT_MODEL.to_string(),
            language: "auto".to_string(),
            prompt: String::new(),
        }
    }
}

/// A saved model id, cleaned; empty or missing = `DEFAULT_MODEL`.
pub fn model_or_default(model: Option<&str>) -> String {
    model
        .map(|m| m.trim().trim_start_matches("models/").trim())
        .filter(|m| !m.is_empty())
        .unwrap_or(DEFAULT_MODEL)
        .to_string()
}

/// generateContent response: only the parts we read.
#[derive(Debug, Deserialize)]
struct GeminiResponse {
    #[serde(default)]
    candidates: Vec<GeminiCandidate>,
}

#[derive(Debug, Deserialize)]
struct GeminiCandidate {
    content: Option<GeminiContent>,
}

#[derive(Debug, Deserialize)]
struct GeminiContent {
    #[serde(default)]
    parts: Vec<GeminiPart>,
}

#[derive(Debug, Deserialize)]
struct GeminiPart {
    text: Option<String>,
}

/// The text of the first candidate (all its text parts joined), trimmed.
fn response_text(body: &str) -> Result<String, serde_json::Error> {
    let resp: GeminiResponse = serde_json::from_str(body)?;
    let text: String = resp
        .candidates
        .into_iter()
        .next()
        .and_then(|c| c.content)
        .map(|c| c.parts.into_iter().filter_map(|p| p.text).collect::<Vec<_>>().join(""))
        .unwrap_or_default();
    Ok(text.trim().to_string())
}

/// The instruction sent with each audio piece.
fn instruction(config: &GeminiSttConfig) -> String {
    let mut s = String::from(
        "Transcribe this audio verbatim, in the language that is spoken. \
         Output only the words spoken, with no comments, labels, timestamps or translation. \
         If there is no speech, output nothing.",
    );
    let lang = config.language.trim();
    if !lang.is_empty() && lang != "auto" {
        s.push_str(&format!(" The expected language is {}.", lang));
    }
    if !config.prompt.trim().is_empty() {
        s.push_str(&format!(" Context and spellings to use: {}", config.prompt.trim()));
    }
    s
}

/// Models that take `thinkingBudget: 0` (thinking off: faster, cheaper). Only the
/// 2.5 Flash family is sure to; for any other model the field is left out.
fn takes_thinking_off(model: &str) -> bool {
    model.trim_start_matches("models/").to_ascii_lowercase().starts_with("gemini-2.5-flash")
}

/// The generateContent body for one piece of audio (base64 WAV).
fn request_body(config: &GeminiSttConfig, audio_b64: &str) -> serde_json::Value {
    let mut body = serde_json::json!({
        "contents": [{
            "role": "user",
            "parts": [
                { "text": instruction(config) },
                { "inline_data": { "mime_type": "audio/wav", "data": audio_b64 } }
            ]
        }]
    });
    if takes_thinking_off(&config.model) {
        body["generationConfig"] = serde_json::json!({ "thinkingConfig": { "thinkingBudget": 0 } });
    }
    body
}

fn generate_url(model: &str) -> String {
    format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",
        model
    )
}

/// One shared HTTP client (connection reuse, bounded request time) for all
/// pieces; rebuilt when the proxy setting changes.
fn http_client() -> reqwest::Client {
    static CLIENT: crate::net::SharedClient = crate::net::SharedClient::new();
    CLIENT.get(|b| b.timeout(std::time::Duration::from_secs(SEGMENT_TIMEOUT_SECS)))
}

/// Server body trimmed to at most 200 characters, for logs and messages.
fn trim_body(body: &str) -> String {
    let body = body.trim();
    let mut out: String = body.chars().take(200).collect();
    if body.chars().count() > 200 {
        out.push_str("...");
    }
    out
}

// ── Failures ──

/// What a non-2xx answer means for the person.
#[derive(Debug, Clone, PartialEq)]
enum Failure {
    /// 429: too many requests or quota used up. `wait` is what Google asked
    /// for; `daily` = the daily quota, not worth waiting for.
    RateLimited { wait: Option<Duration>, daily: bool },
    /// The key is wrong, revoked, or not allowed to use the API.
    KeyRefused,
    /// The model does not exist (any more) for this key.
    ModelMissing,
    /// Anything else, with the message to show.
    Other(UserError),
}

/// Google answers a wrong or expired key with 400 and this reason.
fn key_invalid(body: &str) -> bool {
    let low = body.to_ascii_lowercase();
    low.contains("api_key_invalid") || low.contains("api key not valid") || low.contains("api key expired")
}

/// The wait in a `Retry-After` header (seconds).
fn parse_retry_after(value: &str) -> Option<Duration> {
    let secs: f64 = value.trim().parse().ok()?;
    (secs.is_finite() && secs >= 0.0).then(|| Duration::from_secs_f64(secs))
}

/// A protobuf duration as Google writes it: "37s", "1.5s".
fn parse_duration_text(text: &str) -> Option<Duration> {
    let secs: f64 = text.trim().strip_suffix('s')?.trim().parse().ok()?;
    (secs.is_finite() && secs >= 0.0).then(|| Duration::from_secs_f64(secs))
}

/// The `retryDelay` of a 429 body (`error.details[].retryDelay`), if any.
fn retry_delay(body: &str) -> Option<Duration> {
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    value
        .get("error")?
        .get("details")?
        .as_array()?
        .iter()
        .filter_map(|d| d.get("retryDelay").and_then(|r| r.as_str()))
        .find_map(parse_duration_text)
}

/// What a non-2xx status (with its body and `Retry-After` header) means.
fn classify_failure(status: u16, body: &str, retry_after: Option<&str>) -> Failure {
    match status {
        429 => Failure::RateLimited {
            wait: retry_after.and_then(parse_retry_after).or_else(|| retry_delay(body)),
            daily: body.contains("PerDay"),
        },
        401 | 403 => Failure::KeyRefused,
        400 if key_invalid(body) => Failure::KeyRefused,
        404 => Failure::ModelMissing,
        _ => {
            let body = trim_body(body);
            let reason = if body.is_empty() { format!("{}.", status) } else { format!("{}: {}", status, body) };
            Failure::Other(UserError::because("stt.serverAnswered", reason))
        }
    }
}

/// How long to wait before retry number `attempt` (1, 2, ...) after a 429:
/// what Google asked for, never less than the exponential step. None = do not
/// wait (longer than `MAX_BACKOFF_MS`).
fn backoff_delay(attempt: u32, hint: Option<Duration>) -> Option<Duration> {
    let shift = attempt.saturating_sub(1).min(10);
    let step = Duration::from_millis(FIRST_BACKOFF_MS.saturating_mul(1u64 << shift).min(MAX_BACKOFF_MS));
    let wait = hint.map_or(step, |h| h.max(step));
    (wait <= Duration::from_millis(MAX_BACKOFF_MS)).then_some(wait)
}

fn quota_message() -> UserError {
    UserError::new("stt.geminiQuota")
}

fn key_refused_message() -> UserError {
    UserError::new("stt.geminiKeyRefused")
}

fn unreachable_message() -> UserError {
    UserError::new("stt.geminiUnreachable")
}

// ── Status to the window ──

/// Reports mid-meeting failures to the UI once per run of failures
/// (`stt_connection_status` "error"), and clears it on the next success.
#[derive(Clone)]
struct StatusReporter {
    app_handle: Option<tauri::AppHandle>,
    party: String,
    failing: Arc<AtomicBool>,
}

impl StatusReporter {
    fn new() -> Self {
        Self {
            app_handle: None,
            party: "Them".to_string(),
            failing: Arc::new(AtomicBool::new(false)),
        }
    }

    fn emit(&self, status: &str, error: Option<&UserError>) {
        if let Some(ref handle) = self.app_handle {
            let event = match error {
                Some(error) => crate::stt::status_json("gemini_stt", &self.party, status, error),
                None => serde_json::json!({
                    "provider": "gemini_stt",
                    "party": self.party,
                    "status": status,
                    "message": serde_json::Value::Null,
                }),
            };
            if let Err(e) = tauri::Emitter::emit(handle, "stt_connection_status", &event) {
                log::warn!("GeminiSTT: Failed to emit status event: {}", e);
            }
        }
    }

    /// A request failed: tell the UI only for the first failure of a run.
    fn failure(&self, error: &UserError) {
        if !self.failing.swap(true, Ordering::SeqCst) {
            self.emit("error", Some(error));
        }
    }

    /// A request succeeded: clear a previously reported failure.
    fn success(&self) {
        if self.failing.swap(false, Ordering::SeqCst) {
            self.emit("connected", None);
        }
    }
}

// ── Sending, one piece at a time ──

/// One piece of speech waiting for its turn.
#[derive(Debug)]
struct Job {
    samples: Vec<i16>,
    timestamp_ms: u64,
}

/// Where and how the pieces of one stream are sent.
#[derive(Clone)]
struct Target {
    api_key: String,
    config: GeminiSttConfig,
}

/// `first` plus the pieces already waiting behind it, in order, with a short
/// silence between them, up to `MAX_REQUEST_MS`. A piece that does not fit is
/// left in `carry` for the next request.
fn join_queued(first: Job, rx: &mut mpsc::Receiver<Job>, carry: &mut Option<Job>) -> (Vec<i16>, u64) {
    let Job { mut samples, timestamp_ms } = first;
    let limit = MAX_REQUEST_MS * SAMPLES_PER_MS;
    let gap = JOIN_GAP_MS * SAMPLES_PER_MS;
    while let Ok(next) = rx.try_recv() {
        if samples.len() + gap + next.samples.len() > limit {
            *carry = Some(next);
            break;
        }
        samples.extend(std::iter::repeat_n(0i16, gap));
        samples.extend_from_slice(&next.samples);
    }
    (samples, timestamp_ms)
}

/// Encode PCM i16 samples as a WAV byte buffer (16-bit mono 16 kHz).
fn encode_wav(samples: &[i16]) -> Vec<u8> {
    let data_len = (samples.len() * 2) as u32;
    let file_len = 36 + data_len;
    let mut buf = Vec::with_capacity(44 + data_len as usize);

    // RIFF header
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&file_len.to_le_bytes());
    buf.extend_from_slice(b"WAVE");

    // fmt sub-chunk
    buf.extend_from_slice(b"fmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes()); // PCM
    buf.extend_from_slice(&1u16.to_le_bytes()); // mono
    buf.extend_from_slice(&SAMPLE_RATE.to_le_bytes());
    buf.extend_from_slice(&(SAMPLE_RATE * 2).to_le_bytes()); // byte rate
    buf.extend_from_slice(&2u16.to_le_bytes()); // block align
    buf.extend_from_slice(&16u16.to_le_bytes()); // bits per sample

    // data sub-chunk
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_len.to_le_bytes());
    for &sample in samples {
        buf.extend_from_slice(&sample.to_le_bytes());
    }

    buf
}

/// One request: the transcript (empty = silence) or why it failed.
async fn call_api(api_key: &str, config: &GeminiSttConfig, samples: &[i16]) -> Result<String, Failure> {
    let wav = encode_wav(samples);
    let audio_b64 = base64::engine::general_purpose::STANDARD.encode(&wav);
    let body = request_body(config, &audio_b64);

    let response = http_client()
        .post(generate_url(&config.model))
        .header("x-goog-api-key", api_key)
        .json(&body)
        .send()
        .await;

    let resp = match response {
        Ok(resp) => resp,
        Err(e) => {
            log::error!("GeminiSTT: Request failed: {}", e);
            return Err(Failure::Other(unreachable_message()));
        }
    };
    let status = resp.status();
    let retry_after = resp
        .headers()
        .get("retry-after")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let raw = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        log::error!("GeminiSTT: API returned status {}: {}", status, trim_body(&raw));
        return Err(classify_failure(status.as_u16(), &raw, retry_after.as_deref()));
    }
    response_text(&raw).map_err(|e| {
        log::error!("GeminiSTT: Failed to parse response: {}", e);
        Failure::Other(UserError::new("stt.serverBadReply"))
    })
}

/// Send one request, waiting and trying again on a 429. The text, or None
/// when it failed (the failure is reported to the window).
async fn transcribe(target: &mut Target, reporter: &StatusReporter, stop_flag: &AtomicBool, samples: &[i16]) -> Option<String> {
    let mut attempt: u32 = 0;
    let mut tried_default_model = false;
    loop {
        match call_api(&target.api_key, &target.config, samples).await {
            Ok(text) => {
                reporter.success();
                return Some(text);
            }
            Err(Failure::RateLimited { wait, daily }) => {
                attempt += 1;
                let delay = if daily || attempt > MAX_RATE_RETRIES || stop_flag.load(Ordering::SeqCst) {
                    None
                } else {
                    backoff_delay(attempt, wait)
                };
                match delay {
                    Some(delay) => {
                        log::warn!(
                            "GeminiSTT: 429 from Google, retry {} in {:.1}s",
                            attempt,
                            delay.as_secs_f32()
                        );
                        // A second 429 in a row: the person should know the transcription is late.
                        if attempt >= 2 {
                            reporter.failure(&quota_message());
                        }
                        tokio::time::sleep(delay).await;
                    }
                    None => {
                        log::warn!("GeminiSTT: quota exhausted (daily: {}), piece dropped", daily);
                        reporter.failure(&quota_message());
                        return None;
                    }
                }
            }
            Err(Failure::ModelMissing) if !tried_default_model && target.config.model != DEFAULT_MODEL => {
                log::warn!(
                    "GeminiSTT: model {} not found, using {}",
                    target.config.model,
                    DEFAULT_MODEL
                );
                target.config.model = DEFAULT_MODEL.to_string();
                tried_default_model = true;
            }
            Err(Failure::ModelMissing) => {
                reporter.failure(&UserError::because("stt.serverAnswered", "404 (model not found)."));
                return None;
            }
            Err(Failure::KeyRefused) => {
                reporter.failure(&key_refused_message());
                return None;
            }
            Err(Failure::Other(e)) => {
                reporter.failure(&e);
                return None;
            }
        }
    }
}

/// Text the model invented instead of hearing it.
fn is_hallucination(text: &str, prompt: &str) -> bool {
    let lower = text.to_lowercase();
    let trimmed = lower
        .trim()
        .trim_end_matches(|c: char| ".!?,…".contains(c))
        .trim();
    HALLUCINATION_PHRASES.contains(&trimmed) || is_invented(text, prompt)
}

/// The worker of one stream: takes the pieces in order, one request at a time,
/// and sends each transcript as a final line. Ends when the stream is stopped
/// and the queue is empty.
async fn run_worker(
    mut rx: mpsc::Receiver<Job>,
    mut target: Target,
    reporter: StatusReporter,
    stop_flag: Arc<AtomicBool>,
    result_tx: mpsc::Sender<TranscriptResult>,
) {
    let mut carry: Option<Job> = None;
    loop {
        let first = match carry.take() {
            Some(job) => job,
            None => match rx.recv().await {
                Some(job) => job,
                None => break,
            },
        };
        let (samples, timestamp_ms) = join_queued(first, &mut rx, &mut carry);
        let Some(text) = transcribe(&mut target, &reporter, &stop_flag, &samples).await else {
            continue;
        };
        if text.is_empty() {
            continue;
        }
        if is_hallucination(&text, &target.config.prompt) {
            log::info!("GeminiSTT: dropped text the model invented ({} chars)", text.chars().count());
            continue;
        }
        let result = TranscriptResult {
            text,
            is_final: true,
            confidence: 0.95,
            timestamp_ms,
            speaker: None,
            language: crate::stt::provider::reported_language(&target.config.language),
            segment_id: None,
            duration_ms: None,
            speaker_tag: None,
            turn: None,
        };
        if result_tx.send(result).await.is_err() {
            break;
        }
    }
    log::info!("GeminiSTT[{}]: worker finished", reporter.party);
}

// ── GeminiSTT provider ──

/// Gemini generateContent STT provider (see the top of this file).
pub struct GeminiSTT {
    api_key: String,
    config: GeminiSttConfig,
    /// A language set on this provider (one side of a meeting) beats a later `set_language`.
    language_override: Option<String>,
    /// Custom vocabulary (workspace terms first): added to the instruction of every request.
    vocabulary: Vec<String>,
    reporter: StatusReporter,
    is_streaming: bool,
    stop_flag: Arc<AtomicBool>,
    start_time: Option<Instant>,
    /// Cuts the incoming audio into pieces of speech.
    segmenter: Segmenter,
    /// The queue of the running stream's worker.
    job_tx: Option<mpsc::Sender<Job>>,
}

impl Default for GeminiSTT {
    fn default() -> Self {
        Self::new()
    }
}

impl GeminiSTT {
    pub fn new() -> Self {
        Self {
            api_key: String::new(),
            config: GeminiSttConfig::default(),
            language_override: None,
            vocabulary: Vec::new(),
            reporter: StatusReporter::new(),
            is_streaming: false,
            stop_flag: Arc::new(AtomicBool::new(false)),
            start_time: None,
            segmenter: Segmenter::with_limits(PAUSE_MS, MAX_SEGMENT_MS),
            job_tx: None,
        }
    }

    /// Create with an API key.
    pub fn with_api_key(api_key: &str) -> Self {
        Self {
            api_key: api_key.trim().to_string(),
            ..Self::new()
        }
    }

    /// Set the API key.
    pub fn set_api_key(&mut self, api_key: &str) {
        self.api_key = api_key.trim().to_string();
    }

    /// The model picked by the app (`MODEL_CREDENTIAL_KEY`); None or empty = `DEFAULT_MODEL`.
    pub fn set_model(&mut self, model: Option<&str>) {
        self.config.model = model_or_default(model);
    }

    /// App handle used to report mid-meeting failures to the UI.
    pub fn set_app_handle(&mut self, handle: AppHandle) {
        self.reporter.app_handle = Some(handle);
    }

    /// Party label ("You" / "Them") for status events.
    pub fn set_party(&mut self, party: &str) {
        self.reporter.party = party.to_string();
    }

    /// Pin the language of this side of a meeting.
    pub fn pin_language(&mut self, language: &str) {
        self.language_override = Some(language.to_string());
        self.config.language = language.to_string();
    }

    /// The custom vocabulary for this provider's meeting (see `crate::vocabulary`).
    pub fn set_vocabulary(&mut self, terms: Vec<String>) {
        self.vocabulary = terms;
    }

    /// The config each request uses: this side's language, the vocabulary in the prompt.
    fn current_config(&self) -> GeminiSttConfig {
        let mut config = self.config.clone();
        if let Some(language) = &self.language_override {
            config.language = language.clone();
        }
        // The person's own prompt stays; the vocabulary goes after it, within the token budget.
        config.prompt = crate::vocabulary::whisper_prompt(&config.prompt, &self.vocabulary);
        config
    }

    fn target(&self) -> Target {
        Target { api_key: self.api_key.clone(), config: self.current_config() }
    }

    /// Put a piece in the worker's queue (dropped, and said, when the queue is full).
    fn enqueue(&self, samples: Vec<i16>, timestamp_ms: u64) {
        let Some(ref tx) = self.job_tx else { return };
        match tx.try_send(Job { samples, timestamp_ms }) {
            Ok(()) => {}
            Err(mpsc::error::TrySendError::Full(_)) => {
                log::warn!("GeminiSTT[{}]: queue full, piece dropped", self.reporter.party);
                self.reporter.failure(&quota_message());
            }
            Err(mpsc::error::TrySendError::Closed(_)) => {}
        }
    }

    fn elapsed_ms(&self, fallback: u64) -> u64 {
        self.start_time
            .map(|t| t.elapsed().as_millis() as u64)
            .unwrap_or(fallback)
    }
}

#[async_trait]
impl STTProvider for GeminiSTT {
    fn provider_name(&self) -> &str {
        "Gemini"
    }

    fn provider_type(&self) -> STTProviderType {
        STTProviderType::GeminiStt
    }

    async fn start_stream(
        &mut self,
        result_tx: mpsc::Sender<TranscriptResult>,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        if self.is_streaming {
            return Err("Stream already active".into());
        }

        if self.api_key.is_empty() {
            return Err(UserError::new("stt.keyMissing").with("provider", "Gemini").into());
        }

        let target = self.target();
        log::info!(
            "GeminiSTT[{}]: Starting stream (model: {}, language: {})",
            self.reporter.party,
            target.config.model,
            target.config.language
        );

        // A new flag per stream: a worker still finishing an old stream keeps its own.
        self.stop_flag = Arc::new(AtomicBool::new(false));
        self.reporter.failing.store(false, Ordering::SeqCst);
        let (job_tx, job_rx) = mpsc::channel::<Job>(QUEUE_SEGMENTS);
        self.job_tx = Some(job_tx);
        tokio::spawn(run_worker(
            job_rx,
            target,
            self.reporter.clone(),
            self.stop_flag.clone(),
            result_tx,
        ));

        self.is_streaming = true;
        self.start_time = Some(Instant::now());
        self.segmenter.reset();
        Ok(())
    }

    async fn feed_audio(
        &mut self,
        chunk: AudioChunk,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        if !self.is_streaming || self.stop_flag.load(Ordering::SeqCst) {
            return Ok(());
        }

        // Only speech goes to Google, at the first pause after it.
        if let Some(Segment { mut samples, speech_rms }) = self.segmenter.push(&chunk.pcm_data) {
            normalize_level(&mut samples, speech_rms);
            let timestamp_ms = self.elapsed_ms(chunk.timestamp_ms);
            self.enqueue(samples, timestamp_ms);
        }
        Ok(())
    }

    async fn stop_stream(&mut self) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        if !self.is_streaming {
            return Ok(());
        }

        log::info!("GeminiSTT[{}]: Stopping stream", self.reporter.party);

        // The speech still being collected joins the queue; nothing is awaited
        // here, so Stop returns at once (each request has its own timeout).
        if let Some(Segment { mut samples, speech_rms }) = self.segmenter.close() {
            normalize_level(&mut samples, speech_rms);
            let timestamp_ms = self.elapsed_ms(0);
            self.enqueue(samples, timestamp_ms);
        }
        self.stop_flag.store(true, Ordering::SeqCst);
        // Dropping the sender lets the worker finish the queue and end.
        self.job_tx = None;
        self.is_streaming = false;
        self.start_time = None;

        log::info!("GeminiSTT[{}]: Stream stopped", self.reporter.party);
        Ok(())
    }

    async fn test_connection(&self) -> Result<bool, Box<dyn std::error::Error + Send + Sync>> {
        if self.api_key.is_empty() {
            return Err(UserError::new("stt.keyMissing").with("provider", "Gemini").into());
        }

        log::info!("GeminiSTT: Testing connection...");

        // List the models: a lightweight authenticated endpoint.
        let response = match http_client()
            .get("https://generativelanguage.googleapis.com/v1beta/models")
            .header("x-goog-api-key", &self.api_key)
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                log::warn!("GeminiSTT: Connection test request failed: {}", e);
                return Err(unreachable_message().into());
            }
        };

        let status = response.status();
        if status.is_success() {
            log::info!("GeminiSTT: Connection test passed");
            return Ok(true);
        }
        let body = response.text().await.unwrap_or_default();
        log::warn!("GeminiSTT: Connection test failed with status {}", status);
        match classify_failure(status.as_u16(), &body, None) {
            Failure::KeyRefused => Err(key_refused_message().into()),
            Failure::RateLimited { .. } => Err(quota_message().into()),
            _ => Ok(false),
        }
    }

    fn set_language(&mut self, language: &str) {
        self.config.language = language.to_string();
        log::info!("GeminiSTT: Language set to {}", self.config.language);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_text_of_the_first_candidate_is_the_transcript() {
        let body = r#"{"candidates":[{"content":{"parts":[{"text":" Ciao, "},{"text":"come stai?\n"}],"role":"model"}},{"content":{"parts":[{"text":"other"}]}}]}"#;
        assert_eq!(response_text(body).unwrap(), "Ciao, come stai?");
    }

    #[test]
    fn no_candidates_or_no_text_is_silence() {
        assert_eq!(response_text(r#"{"candidates":[]}"#).unwrap(), "");
        assert_eq!(response_text(r#"{}"#).unwrap(), "");
        assert_eq!(response_text(r#"{"candidates":[{"finishReason":"SAFETY"}]}"#).unwrap(), "");
        assert_eq!(response_text(r#"{"candidates":[{"content":{"parts":[{"inlineData":{}}]}}]}"#).unwrap(), "");
        assert!(response_text("not json").is_err());
    }

    #[test]
    fn the_instruction_names_the_language_only_when_set() {
        let auto = instruction(&GeminiSttConfig::default());
        assert!(auto.contains("verbatim"));
        assert!(!auto.contains("expected language"));
        let it = instruction(&GeminiSttConfig { language: "it-IT".into(), ..GeminiSttConfig::default() });
        assert!(it.contains("The expected language is it-IT."));
    }

    #[test]
    fn a_pinned_side_language_beats_a_later_set_language() {
        let mut p = GeminiSTT::new();
        p.pin_language("es-ES");
        p.set_language("en-US");
        assert_eq!(p.current_config().language, "es-ES");
    }

    #[test]
    fn the_request_body_has_the_audio_the_instruction_and_no_temperature() {
        let mut p = GeminiSTT::with_api_key("k");
        p.set_vocabulary(vec!["Rossi".into(), "Acme Corp".into()]);
        let body = request_body(&p.current_config(), "QUJD");
        let parts = &body["contents"][0]["parts"];
        assert_eq!(body["contents"][0]["role"], "user");
        let text = parts[0]["text"].as_str().unwrap();
        assert!(text.contains("verbatim"));
        assert!(text.contains("Rossi, Acme Corp"), "the vocabulary is in the prompt: {text}");
        assert_eq!(parts[1]["inline_data"]["mime_type"], "audio/wav");
        assert_eq!(parts[1]["inline_data"]["data"], "QUJD");
        assert!(!body.to_string().contains("temperature"));
        // The default alias: thinking left as it is.
        assert!(body.get("generationConfig").is_none());
    }

    #[test]
    fn thinking_is_turned_off_only_for_the_2_5_flash_family() {
        let body = |model: &str| request_body(&GeminiSttConfig { model: model.into(), ..GeminiSttConfig::default() }, "");
        assert_eq!(body("gemini-2.5-flash")["generationConfig"]["thinkingConfig"]["thinkingBudget"], 0);
        assert_eq!(body("gemini-2.5-flash-lite")["generationConfig"]["thinkingConfig"]["thinkingBudget"], 0);
        assert!(body("gemini-3-flash").get("generationConfig").is_none());
        assert!(body("gemini-2.5-pro").get("generationConfig").is_none());
        assert!(body(DEFAULT_MODEL).get("generationConfig").is_none());
    }

    #[test]
    fn the_saved_model_is_used_and_a_missing_one_falls_back() {
        assert_eq!(model_or_default(None), DEFAULT_MODEL);
        assert_eq!(model_or_default(Some("  ")), DEFAULT_MODEL);
        assert_eq!(model_or_default(Some("models/gemini-2.5-flash")), "gemini-2.5-flash");
        let mut p = GeminiSTT::new();
        assert_eq!(p.current_config().model, DEFAULT_MODEL);
        p.set_model(Some("gemini-3-flash"));
        assert_eq!(p.current_config().model, "gemini-3-flash");
        assert!(generate_url("gemini-3-flash").ends_with("/models/gemini-3-flash:generateContent"));
    }

    #[test]
    fn google_retry_delays_are_read() {
        let body = r#"{"error":{"code":429,"message":"Resource has been exhausted","status":"RESOURCE_EXHAUSTED","details":[
            {"@type":"type.googleapis.com/google.rpc.QuotaFailure","violations":[{"quotaId":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier"}]},
            {"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"37s"}]}}"#;
        assert_eq!(retry_delay(body), Some(Duration::from_secs(37)));
        assert_eq!(parse_duration_text("1.5s"), Some(Duration::from_millis(1500)));
        assert_eq!(parse_duration_text("12"), None);
        assert_eq!(parse_duration_text("-3s"), None);
        assert_eq!(retry_delay(r#"{"error":{"code":429}}"#), None);
        assert_eq!(retry_delay("not json"), None);
        assert_eq!(parse_retry_after(" 20 "), Some(Duration::from_secs(20)));
        assert_eq!(parse_retry_after("Wed, 21 Oct 2026 07:28:00 GMT"), None);
    }

    #[test]
    fn non_2xx_answers_are_told_apart() {
        // 429: the header beats the body; a daily quota is not waited for.
        let body = r#"{"error":{"details":[{"retryDelay":"9s"}]}}"#;
        assert_eq!(
            classify_failure(429, body, Some("4")),
            Failure::RateLimited { wait: Some(Duration::from_secs(4)), daily: false }
        );
        assert_eq!(
            classify_failure(429, body, None),
            Failure::RateLimited { wait: Some(Duration::from_secs(9)), daily: false }
        );
        assert_eq!(
            classify_failure(429, r#"{"error":{"details":[{"violations":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}]}}"#, None),
            Failure::RateLimited { wait: None, daily: true }
        );
        // A wrong, expired or revoked key.
        assert_eq!(classify_failure(400, r#"{"error":{"status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}"#, None), Failure::KeyRefused);
        assert_eq!(classify_failure(403, r#"{"error":{"status":"PERMISSION_DENIED"}}"#, None), Failure::KeyRefused);
        assert_eq!(classify_failure(401, "", None), Failure::KeyRefused);
        assert_eq!(classify_failure(404, "", None), Failure::ModelMissing);
        // Anything else: the status and the body, for the person.
        match classify_failure(500, "boom", None) {
            Failure::Other(e) => {
                assert_eq!(e.code, "stt.serverAnswered");
                assert!(e.message.contains("500: boom"), "{}", e.message);
            }
            other => panic!("{other:?}"),
        }
        match classify_failure(400, r#"{"error":{"message":"Invalid audio"}}"#, None) {
            Failure::Other(e) => assert_eq!(e.code, "stt.serverAnswered"),
            other => panic!("{other:?}"),
        }
        // The messages exist in the catalog.
        assert_eq!(quota_message().code, "stt.geminiQuota");
        assert_eq!(key_refused_message().code, "stt.geminiKeyRefused");
        assert_eq!(unreachable_message().code, "stt.geminiUnreachable");
    }

    #[test]
    fn the_wait_after_a_429_grows_and_honors_google() {
        assert_eq!(backoff_delay(1, None), Some(Duration::from_secs(2)));
        assert_eq!(backoff_delay(2, None), Some(Duration::from_secs(4)));
        assert_eq!(backoff_delay(3, None), Some(Duration::from_secs(8)));
        assert_eq!(backoff_delay(1, Some(Duration::from_secs(37))), Some(Duration::from_secs(37)));
        assert_eq!(backoff_delay(3, Some(Duration::from_secs(1))), Some(Duration::from_secs(8)));
        assert_eq!(backoff_delay(1, Some(Duration::from_secs(3600))), None);
        assert_eq!(backoff_delay(40, None), Some(Duration::from_millis(MAX_BACKOFF_MS)));
    }

    #[test]
    fn queued_pieces_go_in_one_request_in_order() {
        let (tx, mut rx) = mpsc::channel::<Job>(8);
        let piece = |v: i16, ms: usize| Job { samples: vec![v; ms * SAMPLES_PER_MS], timestamp_ms: v as u64 };
        tx.try_send(piece(2, 1000)).unwrap();
        tx.try_send(piece(3, 1000)).unwrap();
        let mut carry = None;
        let (samples, ts) = join_queued(piece(1, 1000), &mut rx, &mut carry);
        assert_eq!(ts, 1, "the time of the first piece");
        let gap = JOIN_GAP_MS * SAMPLES_PER_MS;
        assert_eq!(samples.len(), 3000 * SAMPLES_PER_MS + 2 * gap);
        assert_eq!(samples[0], 1);
        assert_eq!(samples[1000 * SAMPLES_PER_MS], 0, "a short silence between pieces");
        assert_eq!(samples[1000 * SAMPLES_PER_MS + gap], 2);
        assert_eq!(*samples.last().unwrap(), 3);
        assert!(carry.is_none());

        // A piece that would make the request too long waits for the next one.
        tx.try_send(piece(5, 30_000)).unwrap();
        let (samples, _) = join_queued(piece(4, 20_000), &mut rx, &mut carry);
        assert_eq!(samples.len(), 20_000 * SAMPLES_PER_MS);
        assert_eq!(carry.map(|j| j.samples[0]), Some(5));
    }

    /// `ms` milliseconds of 10 ms chunks at a steady level.
    fn feed(seg: &mut Segmenter, level: i16, ms: usize) -> usize {
        let chunk: Vec<i16> = (0..160).map(|i| if i % 2 == 0 { level } else { -level }).collect();
        (0..ms / 10).filter(|_| seg.push(&chunk).is_some()).count()
    }

    #[test]
    fn pieces_are_longer_than_whispers() {
        let mut seg = Segmenter::with_limits(PAUSE_MS, MAX_SEGMENT_MS);
        assert_eq!(feed(&mut seg, 0, 1000), 0);
        assert_eq!(feed(&mut seg, 2000, 2000), 0);
        // A breath of 0.9 s (Whisper's pause) does not close the piece.
        assert_eq!(feed(&mut seg, 0, 900), 0);
        assert_eq!(feed(&mut seg, 2000, 2000), 0);
        assert_eq!(feed(&mut seg, 0, PAUSE_MS + 20), 1);
        // A monologue goes in 20 s pieces.
        assert_eq!(feed(&mut seg, 2000, 41_000), 2);
    }

    #[test]
    fn invented_text_is_dropped() {
        assert!(is_hallucination("Thank you.", ""));
        assert!(is_hallucination("Sottotitoli creati dalla comunità Amara.org", ""));
        assert!(is_hallucination("Rossi, Acme Corp, Bianchi", "Rossi, Acme Corp, Bianchi"));
        assert!(!is_hallucination("Buongiorno a tutti, iniziamo.", "Rossi"));
    }
}
