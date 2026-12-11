// Sub-PRD 9: OpenAI Whisper REST API STT
//
// Cuts the audio into pieces of speech (closed at the first pause, at most 8 s,
// background-only audio never sent), raises quiet speech to a normal level,
// then sends each piece as a multipart form POST to {base_url}/audio/transcriptions (OpenAI by default,
// or any OpenAI-compatible server when a custom base URL is configured).
// Parses the JSON response for transcription text and emits TranscriptResults.

use async_trait::async_trait;
use serde::Deserialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::mpsc;

use crate::audio::AudioChunk;
use crate::stt::provider::{STTProvider, STTProviderType, TranscriptResult};
use crate::user_error::UserError;

/// Sample rate expected by the audio pipeline (16 kHz mono).
const SAMPLE_RATE: u32 = 16000;

/// Samples per millisecond at `SAMPLE_RATE`.
const SAMPLES_PER_MS: usize = (SAMPLE_RATE as usize) / 1000;

/// Speech is never quieter than this RMS (i16 scale, about -68 dBFS): below it
/// a chunk is silence whatever the background is.
const MIN_SPEECH_RMS: f64 = 12.0;

/// A chunk is speech when it is this many times louder than the background.
const SPEECH_OVER_NOISE: f64 = 3.0;

/// Starting guess for the background level, before any audio is heard.
const INITIAL_NOISE_FLOOR: f64 = 8.0;

/// Audio kept from before the first word, so its start is not clipped.
const PRE_ROLL_MS: usize = 300;

/// A pause this long after speech closes the segment and sends it at once.
const PAUSE_MS: usize = 700;

/// Silence kept at the end of a sent segment (the rest of the pause is dropped).
const TAIL_KEEP_MS: usize = 200;

/// A segment with less speech than this is a click or a cough: never sent.
const MIN_VOICED_MS: usize = 250;

/// Longest segment: a long sentence is sent in pieces of this length.
const MAX_SEGMENT_MS: usize = 8000;

/// Quiet speech is raised to this RMS before sending (normal speech level).
const TARGET_RMS: f64 = 3000.0;

/// Largest boost given to quiet speech (x20 is +26 dB).
const MAX_GAIN: f64 = 20.0;

/// Highest peak allowed after the boost, so the voice is never clipped.
const PEAK_CEILING: f64 = 30000.0;

/// What the transcription model writes on noise or silence instead of speech
/// (subtitle credits it learned from videos). Compared after `normalize_text`.
const HALLUCINATION_PHRASES: &[&str] = &[
    "sottotitoli creati dalla comunita amaraorg",
    "sottotitoli a cura di qtss",
    "sottotitoli e revisione a cura di qtss",
    "grazie per la visione",
    "grazie per lattenzione",
    "grazie per lascolto",
    "grazie a tutti per la visione",
    "iscriviti al canale",
    "thanks for watching",
    "thank you for watching",
    "thanks for listening",
    "thank you for listening",
    "subtitles by the amaraorg community",
    "please subscribe",
    "like and subscribe",
];

/// Pieces that mark a subtitle credit wherever they appear in the text.
const HALLUCINATION_MARKERS: &[&str] = &["amaraorg", "qtss"];

/// Lowercase letters, digits and single spaces only (accents removed), for comparisons.
fn normalize_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.to_lowercase().chars() {
        let c = match c {
            'à' | 'á' | 'â' | 'ä' => 'a',
            'è' | 'é' | 'ê' | 'ë' => 'e',
            'ì' | 'í' | 'î' | 'ï' => 'i',
            'ò' | 'ó' | 'ô' | 'ö' => 'o',
            'ù' | 'ú' | 'û' | 'ü' => 'u',
            other => other,
        };
        if c.is_alphanumeric() {
            out.push(c);
        } else if c.is_whitespace() && !out.is_empty() && !out.ends_with(' ') {
            out.push(' ');
        }
    }
    out.trim_end().to_string()
}

/// Text the model invented instead of hearing it: a subtitle credit, or the
/// prompt (names and terms sent to help spelling) repeated back on its own.
pub(crate) fn is_invented(text: &str, prompt: &str) -> bool {
    let t = normalize_text(text);
    if t.is_empty() {
        return true;
    }
    if HALLUCINATION_PHRASES.contains(&t.as_str()) {
        return true;
    }
    let joined: String = t.split(' ').collect();
    if HALLUCINATION_MARKERS.iter().any(|m| joined.contains(m)) {
        return true;
    }
    // The prompt read back: at least three of its words in a row and nothing
    // else (one or two words can be a real answer, like a name).
    let p = normalize_text(prompt);
    !p.is_empty() && t.split(' ').count() >= 3 && p.contains(&t)
}

/// RMS of i16 samples.
fn rms_of(samples: &[i16]) -> f64 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum_sq: f64 = samples.iter().map(|&s| (s as f64) * (s as f64)).sum();
    (sum_sq / samples.len() as f64).sqrt()
}

/// Raise quiet speech to a normal level (a quiet headset mic or a low call
/// volume), never past `MAX_GAIN` and never clipping. Loud audio is left as is.
pub(crate) fn normalize_level(samples: &mut [i16], speech_rms: f64) {
    let peak = samples.iter().map(|s| s.unsigned_abs() as f64).fold(0.0, f64::max);
    if speech_rms <= 0.0 || peak <= 0.0 {
        return;
    }
    let gain = (TARGET_RMS / speech_rms).min(MAX_GAIN).min(PEAK_CEILING / peak);
    if gain <= 1.05 {
        return;
    }
    for s in samples.iter_mut() {
        *s = ((*s as f64) * gain).round().clamp(i16::MIN as f64, i16::MAX as f64) as i16;
    }
}

/// One piece of speech ready to send.
#[derive(Debug)]
pub(crate) struct Segment {
    pub(crate) samples: Vec<i16>,
    /// RMS of the speech chunks only (the pauses would pull it down).
    pub(crate) speech_rms: f64,
}

/// Cuts the audio into pieces of speech: starts at the first word (with a bit
/// of audio before it), closes at the first pause after it, and drops what is
/// only background. "Speech" is measured against the background level, which
/// follows the room: it drops at once on a quieter chunk and rises slowly.
/// The pause and the longest segment are this provider's (`new`) or the
/// caller's (`with_limits`: Gemini sends longer pieces, so fewer requests).
#[derive(Debug)]
pub(crate) struct Segmenter {
    pause_ms: usize,
    max_segment_ms: usize,
    noise_floor: f64,
    in_speech: bool,
    buffer: Vec<i16>,
    pre_roll: std::collections::VecDeque<i16>,
    voiced_samples: usize,
    voiced_energy: f64,
    trailing_silence: usize,
}

impl Segmenter {
    pub(crate) fn new() -> Self {
        Self::with_limits(PAUSE_MS, MAX_SEGMENT_MS)
    }

    /// A segmenter that closes a segment after `pause_ms` of pause, or at `max_segment_ms`.
    pub(crate) fn with_limits(pause_ms: usize, max_segment_ms: usize) -> Self {
        Self {
            pause_ms,
            max_segment_ms,
            noise_floor: INITIAL_NOISE_FLOOR,
            in_speech: false,
            buffer: Vec::new(),
            pre_roll: std::collections::VecDeque::new(),
            voiced_samples: 0,
            voiced_energy: 0.0,
            trailing_silence: 0,
        }
    }

    fn is_speech(&self, rms: f64) -> bool {
        rms >= MIN_SPEECH_RMS.max(self.noise_floor * SPEECH_OVER_NOISE)
    }

    fn track_noise(&mut self, rms: f64) {
        let rate = if rms < self.noise_floor { 0.2 } else { 0.002 };
        self.noise_floor += (rms - self.noise_floor) * rate;
    }

    /// Feed one chunk; returns a finished segment when a pause (or the
    /// length limit) closes one.
    pub(crate) fn push(&mut self, chunk: &[i16]) -> Option<Segment> {
        if chunk.is_empty() {
            return None;
        }
        let rms = rms_of(chunk);
        let speech = self.is_speech(rms);
        if !speech {
            self.track_noise(rms);
        }

        if !self.in_speech {
            if !speech {
                self.pre_roll.extend(chunk.iter().copied());
                let keep = PRE_ROLL_MS * SAMPLES_PER_MS;
                let excess = self.pre_roll.len().saturating_sub(keep);
                self.pre_roll.drain(..excess);
                return None;
            }
            self.in_speech = true;
            self.buffer.extend(self.pre_roll.drain(..));
        }

        self.buffer.extend_from_slice(chunk);
        if speech {
            self.voiced_samples += chunk.len();
            self.voiced_energy += rms * rms * chunk.len() as f64;
            self.trailing_silence = 0;
        } else {
            self.trailing_silence += chunk.len();
        }

        if self.trailing_silence >= self.pause_ms * SAMPLES_PER_MS {
            let drop = self.trailing_silence.saturating_sub(TAIL_KEEP_MS * SAMPLES_PER_MS);
            let keep = self.buffer.len().saturating_sub(drop);
            self.buffer.truncate(keep);
            return self.close();
        }
        if self.buffer.len() >= self.max_segment_ms * SAMPLES_PER_MS {
            // Long speech: send this piece and keep listening without a gap.
            let segment = self.close();
            self.in_speech = true;
            return segment;
        }
        None
    }

    /// End the current segment (on a pause, at the length limit, or on stop).
    /// Returns it only if it holds enough speech to be worth sending.
    pub(crate) fn close(&mut self) -> Option<Segment> {
        let samples = std::mem::take(&mut self.buffer);
        let voiced = self.voiced_samples;
        let energy = self.voiced_energy;
        self.in_speech = false;
        self.voiced_samples = 0;
        self.voiced_energy = 0.0;
        self.trailing_silence = 0;
        self.pre_roll.clear();
        if voiced < MIN_VOICED_MS * SAMPLES_PER_MS {
            return None;
        }
        Some(Segment { samples, speech_rms: (energy / voiced as f64).sqrt() })
    }

    pub(crate) fn reset(&mut self) {
        *self = Self::with_limits(self.pause_ms, self.max_segment_ms);
    }
}

/// Default OpenAI-style base URL (used when no custom endpoint is configured).
pub const DEFAULT_BASE_URL: &str = "https://api.openai.com/v1";

/// Default transcription model (used when no custom model is configured):
/// OpenAI's most accurate transcription model, which also follows the prompt.
pub const DEFAULT_MODEL: &str = "gpt-4o-transcribe";

/// The prompt's fixed opening for a meeting language: none, for every language.
/// A fixed topic (it was "a psychology session" plus a list of terms for
/// Italian) is what the model writes back when it hears only noise, so the
/// prompt carries only the person's own vocabulary.
pub fn base_prompt(_language: &str) -> &'static str {
    ""
}

/// Credential-store key holding the optional custom base URL (non-secret).
pub const BASE_URL_CREDENTIAL_KEY: &str = "whisper_api_base_url";

/// Credential-store key holding the optional custom model name (non-secret).
pub const MODEL_CREDENTIAL_KEY: &str = "whisper_api_model";

/// Credential-store key of the OpenAI API key. It is only ever sent to the
/// default OpenAI URL, never to a custom endpoint.
pub const OPENAI_KEY_CREDENTIAL_KEY: &str = "whisper_api";

/// Credential-store key holding the optional API key for a custom endpoint.
pub const CUSTOM_KEY_CREDENTIAL_KEY: &str = "whisper_api_custom_key";

/// Timeout for one segment upload.
const SEGMENT_TIMEOUT_SECS: u64 = 30;

/// Normalize a user-entered OpenAI-style base URL.
///
/// Trims whitespace, drops trailing slashes, strips a pasted trailing
/// `/audio/transcriptions`, and requires an `http://` or `https://` scheme.
pub fn normalize_base_url(raw: &str) -> Result<String, UserError> {
    let mut url = raw.trim().trim_end_matches('/').to_string();
    if let Some(stripped) = url.strip_suffix("/audio/transcriptions") {
        url = stripped.trim_end_matches('/').to_string();
    }
    let lower = url.to_ascii_lowercase();
    let host = if lower.starts_with("http://") {
        &url["http://".len()..]
    } else if lower.starts_with("https://") {
        &url["https://".len()..]
    } else {
        return Err(UserError::new("stt.endpointScheme"));
    };
    if host.is_empty() {
        return Err(UserError::new("stt.endpointHost"));
    }
    Ok(url)
}

/// Resolve the optional endpoint/model settings into `(base_url, model)`.
/// Empty or missing values fall back to the OpenAI defaults.
pub fn resolve_endpoint(
    base_url: Option<&str>,
    model: Option<&str>,
) -> Result<(String, String), UserError> {
    let base = match base_url.map(str::trim).filter(|s| !s.is_empty()) {
        Some(b) => normalize_base_url(b)?,
        None => DEFAULT_BASE_URL.to_string(),
    };
    let model = model
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_MODEL)
        .to_string();
    Ok((base, model))
}

/// `{base}/audio/transcriptions`
fn transcriptions_url(base: &str) -> String {
    format!("{}/audio/transcriptions", base)
}

/// `{base}/models`
fn models_url(base: &str) -> String {
    format!("{}/models", base)
}

/// Attach a Bearer token only when the key is non-empty.
fn with_auth(req: reqwest::RequestBuilder, api_key: &str) -> reqwest::RequestBuilder {
    if api_key.is_empty() {
        req
    } else {
        req.header("Authorization", format!("Bearer {}", api_key))
    }
}

/// One shared HTTP client (connection reuse, bounded request time) for all
/// segments; rebuilt when the proxy setting changes.
fn http_client() -> reqwest::Client {
    static CLIENT: crate::net::SharedClient = crate::net::SharedClient::new();
    CLIENT.get(|b| b.timeout(std::time::Duration::from_secs(SEGMENT_TIMEOUT_SECS)))
}

/// Server body trimmed to at most 200 characters, for error messages.
fn trim_body(body: &str) -> String {
    let body = body.trim();
    let mut out: String = body.chars().take(200).collect();
    if body.chars().count() > 200 {
        out.push_str("...");
    }
    out
}

/// "The server answered 500: <body>" for an unexpected non-2xx status.
fn describe_http_failure(status: reqwest::StatusCode, body: &str) -> UserError {
    let body = trim_body(body);
    if body.is_empty() {
        UserError::because("stt.serverAnswered", format!("{}.", status.as_u16()))
    } else {
        UserError::because("stt.serverAnswered", format!("{}: {}", status.as_u16(), body))
    }
}

fn unreachable_message(base_url: &str) -> UserError {
    UserError::new("stt.serverUnreachable").with("url", base_url)
}

fn needs_key_message() -> UserError {
    // The sentence `user_error.rs` knows, so it keeps its code (stt.serverNeedsKey).
    UserError::from("This server needs an API key.")
}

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
                Some(error) => crate::stt::status_json("whisper_api", &self.party, status, error),
                None => serde_json::json!({
                    "provider": "whisper_api",
                    "party": self.party,
                    "status": status,
                    "message": serde_json::Value::Null,
                }),
            };
            if let Err(e) = tauri::Emitter::emit(handle, "stt_connection_status", &event) {
                log::warn!("WhisperApiSTT: Failed to emit status event: {}", e);
            }
        }
    }

    /// A segment failed: tell the UI only for the first failure of a run.
    fn failure(&self, error: &UserError) {
        if !self.failing.swap(true, Ordering::SeqCst) {
            self.emit("error", Some(error));
        }
    }

    /// A segment succeeded: clear a previously reported failure.
    fn success(&self) {
        if self.failing.swap(false, Ordering::SeqCst) {
            self.emit("connected", None);
        }
    }
}

/// Where and how one segment is sent.
#[derive(Clone)]
struct SegmentTarget {
    api_key: String,
    base_url: String,
    model: String,
    language: String,
    /// The prompt field: the custom vocabulary within Whisper's 224 tokens (empty = none sent).
    prompt: String,
}

fn refused_status(status: reqwest::StatusCode) -> bool {
    status.as_u16() == 401 || status.as_u16() == 403
}

fn refused_message(status: reqwest::StatusCode) -> UserError {
    UserError::new("stt.serverRefusedKey").with("status", status.as_u16())
}

fn openai_refused_message(status: reqwest::StatusCode) -> UserError {
    UserError::new("stt.openaiRefusedKey").with("status", status.as_u16())
}

/// OpenAI Whisper transcription API response.
#[derive(Debug, Deserialize)]
struct WhisperResponse {
    text: Option<String>,
}

/// OpenAI Whisper REST API STT provider.
///
/// Cuts PCM audio into pieces of speech (see `Segmenter`) and POSTs them as WAV files
/// to an OpenAI-style /audio/transcriptions endpoint (OpenAI unless a custom
/// base URL is set).
pub struct WhisperApiSTT {
    api_key: String,
    /// Normalized base URL, e.g. `https://api.openai.com/v1`.
    base_url: String,
    /// Model name sent in the multipart `model` field.
    model: String,
    /// Set when the configured custom base URL is invalid; reported on start/test.
    endpoint_error: Option<UserError>,
    language: String,
    /// Custom vocabulary (workspace terms first), sent as the prompt of every segment.
    vocabulary: Vec<String>,
    reporter: StatusReporter,
    is_streaming: bool,
    result_tx: Option<mpsc::Sender<TranscriptResult>>,
    stop_flag: Arc<AtomicBool>,
    start_time: Option<Instant>,
    /// Cuts the incoming audio into pieces of speech (see `Segmenter`).
    segmenter: Segmenter,
}

impl Default for WhisperApiSTT {
    fn default() -> Self {
        Self::new()
    }
}

impl WhisperApiSTT {
    pub fn new() -> Self {
        Self {
            api_key: String::new(),
            base_url: DEFAULT_BASE_URL.to_string(),
            model: DEFAULT_MODEL.to_string(),
            endpoint_error: None,
            language: "en".to_string(),
            vocabulary: Vec::new(),
            reporter: StatusReporter::new(),
            is_streaming: false,
            result_tx: None,
            stop_flag: Arc::new(AtomicBool::new(false)),
            start_time: None,
            segmenter: Segmenter::new(),
        }
    }

    /// The single factory every build site uses. Picks the API key for the
    /// resolved endpoint: the saved OpenAI key goes ONLY to the default OpenAI
    /// URL, a custom endpoint gets only its own optional key.
    pub fn from_settings(
        openai_key: Option<&str>,
        custom_key: Option<&str>,
        base_url: Option<&str>,
        model: Option<&str>,
        language: &str,
    ) -> Self {
        let mut p = Self::new();
        p.set_endpoint(base_url, model);
        let key = if p.endpoint_error.is_some() {
            None
        } else if p.is_custom_endpoint() {
            custom_key
        } else {
            openai_key
        };
        p.api_key = key.map(str::trim).unwrap_or("").to_string();
        p.language = language.to_string();
        p
    }

    /// Like `from_settings`, reading the four credential-store slots through `lookup`.
    pub fn from_store(lookup: impl Fn(&str) -> Option<String>, language: &str) -> Self {
        let openai = lookup(OPENAI_KEY_CREDENTIAL_KEY);
        let custom = lookup(CUSTOM_KEY_CREDENTIAL_KEY);
        let base = lookup(BASE_URL_CREDENTIAL_KEY);
        let model = lookup(MODEL_CREDENTIAL_KEY);
        Self::from_settings(
            openai.as_deref(),
            custom.as_deref(),
            base.as_deref(),
            model.as_deref(),
            language,
        )
    }

    /// App handle used to report mid-meeting failures to the UI.
    pub fn set_app_handle(&mut self, handle: tauri::AppHandle) {
        self.reporter.app_handle = Some(handle);
    }

    /// Party label ("You" / "Them") for status events.
    pub fn set_party(&mut self, party: &str) {
        self.reporter.party = party.to_string();
    }

    /// The custom vocabulary for this provider's meeting (see `crate::vocabulary`).
    pub fn set_vocabulary(&mut self, terms: Vec<String>) {
        self.vocabulary = terms;
    }

    fn target(&self) -> SegmentTarget {
        SegmentTarget {
            api_key: self.api_key.clone(),
            base_url: self.base_url.clone(),
            model: self.model.clone(),
            language: self.language.clone(),
            prompt: crate::vocabulary::whisper_prompt(base_prompt(&self.language), &self.vocabulary),
        }
    }

    /// Set the optional custom endpoint and model. Empty/None keeps the OpenAI
    /// defaults. An invalid URL is remembered and reported by `start_stream`
    /// and `test_connection` instead of silently falling back to OpenAI.
    pub fn set_endpoint(&mut self, base_url: Option<&str>, model: Option<&str>) {
        match resolve_endpoint(base_url, model) {
            Ok((base, model)) => {
                self.base_url = base;
                self.model = model;
                self.endpoint_error = None;
            }
            Err(e) => {
                log::warn!("WhisperApiSTT: invalid endpoint configuration: {}", e.message);
                self.endpoint_error = Some(e);
            }
        }
    }

    /// True when a non-OpenAI base URL is configured (API key becomes optional).
    pub fn is_custom_endpoint(&self) -> bool {
        !self.base_url.eq_ignore_ascii_case(DEFAULT_BASE_URL)
    }

    /// Multipart form for one transcription request.
    fn build_form(model: &str, language: &str, prompt: &str, wav_data: Vec<u8>) -> reqwest::multipart::Form {
        let file_part = reqwest::multipart::Part::bytes(wav_data)
            .file_name("audio.wav")
            .mime_str("audio/wav")
            .unwrap_or_else(|_| reqwest::multipart::Part::bytes(Vec::new()));

        let mut form = reqwest::multipart::Form::new()
            .text("model", model.to_string())
            .text("response_format", "json")
            .part("file", file_part);

        // Only add language if it's not empty
        if !language.is_empty() && !language.eq_ignore_ascii_case("auto") {
            // Whisper API uses ISO 639-1 codes (e.g., "en", "es", "fr")
            let lang_code = language.split('-').next().unwrap_or(language);
            form = form.text("language", lang_code.to_string());
        }
        // Vocabulary: names and terms the model should spell right (the API's `prompt` field).
        if !prompt.trim().is_empty() {
            form = form.text("prompt", prompt.to_string());
        }
        form
    }

    /// Encode accumulated PCM i16 samples as a WAV byte buffer (16-bit mono 16 kHz).
    fn encode_wav(samples: &[i16]) -> Vec<u8> {
        let data_len = (samples.len() * 2) as u32;
        let file_len = 36 + data_len; // RIFF header size minus 8 + data
        let mut buf = Vec::with_capacity(44 + data_len as usize);

        // RIFF header
        buf.extend_from_slice(b"RIFF");
        buf.extend_from_slice(&file_len.to_le_bytes());
        buf.extend_from_slice(b"WAVE");

        // fmt sub-chunk
        buf.extend_from_slice(b"fmt ");
        buf.extend_from_slice(&16u32.to_le_bytes()); // sub-chunk size
        buf.extend_from_slice(&1u16.to_le_bytes()); // PCM format
        buf.extend_from_slice(&1u16.to_le_bytes()); // mono
        buf.extend_from_slice(&SAMPLE_RATE.to_le_bytes()); // sample rate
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

    /// Send accumulated audio to the Whisper API and emit the result.
    async fn send_segment(
        target: &SegmentTarget,
        reporter: &StatusReporter,
        samples: Vec<i16>,
        timestamp_ms: u64,
        result_tx: mpsc::Sender<TranscriptResult>,
    ) {
        let wav_data = Self::encode_wav(&samples);
        let form = Self::build_form(&target.model, &target.language, &target.prompt, wav_data);

        let response = with_auth(
            http_client().post(transcriptions_url(&target.base_url)),
            &target.api_key,
        )
        .multipart(form)
        .send()
        .await;

        match response {
            Ok(resp) => {
                let status = resp.status();
                if status.is_success() {
                    match resp.json::<WhisperResponse>().await {
                        Ok(WhisperResponse { text: None }) => {
                            log::error!("WhisperApiSTT: 2xx response without a text field");
                            reporter.failure(&UserError::new("stt.serverNoTranscription"));
                        }
                        Ok(whisper_resp) => {
                            // An empty string is fine (silence); a missing field is not.
                            reporter.success();
                            if let Some(text) = whisper_resp.text {
                                let text = text.trim().to_string();
                                if !text.is_empty() && is_invented(&text, &target.prompt) {
                                    log::info!(
                                        "WhisperApiSTT: dropped text the model invented ({} chars)",
                                        text.chars().count()
                                    );
                                } else if !text.is_empty() {
                                    let result = TranscriptResult {
                                        text,
                                        is_final: true,
                                        confidence: 0.95, // Whisper doesn't return confidence
                                        timestamp_ms,
                                        speaker: None,
                                        language: crate::stt::provider::reported_language(
                                            &target.language,
                                        ),
                                        segment_id: None,
                                        duration_ms: None,
                                        speaker_tag: None,
                                        turn: None,
                                    };
                                    let _ = result_tx.send(result).await;
                                }
                            }
                        }
                        Err(e) => {
                            log::error!("WhisperApiSTT: Failed to parse response: {}", e);
                            reporter.failure(&UserError::new("stt.serverBadReply"));
                        }
                    }
                } else {
                    let body = resp.text().await.unwrap_or_default();
                    log::error!(
                        "WhisperApiSTT: API returned status {}: {}",
                        status,
                        trim_body(&body)
                    );
                    reporter.failure(&describe_http_failure(status, &body));
                }
            }
            Err(e) => {
                log::error!("WhisperApiSTT: Request failed: {}", e);
                reporter.failure(&unreachable_message(&target.base_url));
            }
        }
    }
}

#[async_trait]
impl STTProvider for WhisperApiSTT {
    fn provider_name(&self) -> &str {
        "Whisper API"
    }

    fn provider_type(&self) -> STTProviderType {
        STTProviderType::WhisperApi
    }

    async fn start_stream(
        &mut self,
        result_tx: mpsc::Sender<TranscriptResult>,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        if self.is_streaming {
            return Err("Stream already active".into());
        }

        if let Some(ref e) = self.endpoint_error {
            return Err(e.clone().into());
        }

        if self.api_key.is_empty() && !self.is_custom_endpoint() {
            return Err(UserError::new("stt.keyMissing").with("provider", "OpenAI").into());
        }

        log::info!(
            "WhisperApiSTT: Starting stream (language: {}, custom endpoint: {})",
            self.language,
            self.is_custom_endpoint()
        );

        self.reporter.failing.store(false, Ordering::SeqCst);
        self.result_tx = Some(result_tx);
        self.is_streaming = true;
        self.stop_flag.store(false, Ordering::SeqCst);
        self.start_time = Some(Instant::now());
        self.segmenter.reset();

        log::info!("WhisperApiSTT: Stream started");
        Ok(())
    }

    async fn feed_audio(
        &mut self,
        chunk: AudioChunk,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        if !self.is_streaming || self.stop_flag.load(Ordering::SeqCst) {
            return Ok(());
        }

        // Only speech goes to the API, sent at the first pause after it: noise
        // and silence sent as audio come back as invented sentences, and
        // fixed 5-second batches made every line late.
        if let Some(Segment { mut samples, speech_rms }) = self.segmenter.push(&chunk.pcm_data) {
            normalize_level(&mut samples, speech_rms);
            let segment = samples;
            let timestamp_ms = self
                .start_time
                .map(|t| t.elapsed().as_millis() as u64)
                .unwrap_or(chunk.timestamp_ms);

            if let Some(ref tx) = self.result_tx {
                // Send an interim result to indicate processing
                let interim = TranscriptResult {
                    text: "[transcribing...]".to_string(),
                    is_final: false,
                    confidence: 0.0,
                    timestamp_ms,
                    speaker: None,
                    language: crate::stt::provider::reported_language(&self.language),
                    segment_id: None,
                    duration_ms: None,
                    speaker_tag: None,
                    turn: None,
                };
                let _ = tx.send(interim).await;

                // Spawn the API call so it doesn't block audio feeding
                let target = self.target();
                let reporter = self.reporter.clone();
                let result_tx = tx.clone();
                tokio::spawn(async move {
                    Self::send_segment(&target, &reporter, segment, timestamp_ms, result_tx).await;
                });
            }
        }

        Ok(())
    }

    async fn stop_stream(&mut self) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        if !self.is_streaming {
            return Ok(());
        }

        log::info!("WhisperApiSTT: Stopping stream");

        self.stop_flag.store(true, Ordering::SeqCst);

        // Send the speech still being collected (nothing if it is only background).
        if let Some(Segment { mut samples, speech_rms }) = self.segmenter.close() {
            normalize_level(&mut samples, speech_rms);
            let segment = samples;
            let timestamp_ms = self
                .start_time
                .map(|t| t.elapsed().as_millis() as u64)
                .unwrap_or(0);

            if let Some(ref tx) = self.result_tx {
                let target = self.target();
                let reporter = self.reporter.clone();
                let result_tx = tx.clone();
                tokio::spawn(async move {
                    Self::send_segment(&target, &reporter, segment, timestamp_ms, result_tx).await;
                });
            }
        }

        self.is_streaming = false;
        self.result_tx = None;
        self.start_time = None;

        log::info!("WhisperApiSTT: Stream stopped");
        Ok(())
    }

    async fn test_connection(&self) -> Result<bool, Box<dyn std::error::Error + Send + Sync>> {
        if let Some(ref e) = self.endpoint_error {
            return Err(e.clone().into());
        }

        let custom = self.is_custom_endpoint();
        if self.api_key.is_empty() && !custom {
            return Err(UserError::new("stt.keyMissing").with("provider", "OpenAI").into());
        }

        log::info!(
            "WhisperApiSTT: Testing connection (custom endpoint: {})...",
            custom
        );

        let client = crate::net::builder()
            .timeout(std::time::Duration::from_secs(20))
            .build()?;

        if !custom {
            // OpenAI: list models, a lightweight authenticated endpoint.
            let response = match with_auth(client.get(models_url(&self.base_url)), &self.api_key)
                .send()
                .await
            {
                Ok(r) => r,
                Err(e) => {
                    log::warn!("WhisperApiSTT: Connection test request failed: {}", e);
                    return Err(unreachable_message(&self.base_url).into());
                }
            };
            if refused_status(response.status()) {
                return Err(openai_refused_message(response.status()).into());
            }
            let success = response.status().is_success();
            if success {
                log::info!("WhisperApiSTT: Connection test passed");
            } else {
                log::warn!(
                    "WhisperApiSTT: Connection test failed with status {}",
                    response.status()
                );
            }
            return Ok(success);
        }

        // Custom endpoint: always probe the transcription route with ~0.5 s of
        // silence. A /models 200 alone would also pass servers that cannot
        // transcribe (Ollama, LM Studio), which then fail every segment.
        let wav = Self::encode_wav(&vec![0i16; (SAMPLE_RATE / 2) as usize]);
        let form = Self::build_form(&self.model, "", "", wav);
        let probe = match with_auth(
            client.post(transcriptions_url(&self.base_url)),
            &self.api_key,
        )
        .multipart(form)
        .send()
        .await
        {
            Ok(r) => r,
            Err(e) => {
                log::warn!("WhisperApiSTT: Probe request failed: {}", e);
                return Err(unreachable_message(&self.base_url).into());
            }
        };
        let status = probe.status();
        if status.is_success() {
            // A 2xx alone is not enough: a web page, an empty 204 or a JSON error
            // with status 200 is not a transcription endpoint.
            let body = probe.text().await.unwrap_or_default();
            let has_text = serde_json::from_str::<serde_json::Value>(&body)
                .ok()
                .map(|v| v.get("text").map(|t| t.is_string()).unwrap_or(false))
                .unwrap_or(false);
            if !has_text {
                log::warn!("WhisperApiSTT: Probe answered {} without a transcription body", status);
                return Err(UserError::new("stt.serverNotWhisper").into());
            }
            log::info!("WhisperApiSTT: Connection test passed (transcription probe)");
            return Ok(true);
        }
        if refused_status(status) {
            let msg = if self.api_key.is_empty() {
                needs_key_message()
            } else {
                refused_message(status)
            };
            return Err(msg.into());
        }
        let body = probe.text().await.unwrap_or_default();
        log::warn!("WhisperApiSTT: Transcription probe failed with status {}", status);
        Err(describe_http_failure(status, &body).into())
    }

    fn set_language(&mut self, language: &str) {
        self.language = language.to_string();
        log::info!("WhisperApiSTT: Language set to {}", self.language);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_vocabulary_becomes_the_prompt_within_the_token_budget() {
        let mut p = WhisperApiSTT::new();
        assert_eq!(p.target().prompt, "", "no vocabulary: no prompt is sent");
        p.set_vocabulary(vec!["NexQ".into(), "Acme Corp".into()]);
        assert_eq!(p.target().prompt, "NexQ, Acme Corp");
        p.set_vocabulary((0..500).map(|i| format!("term{i}")).collect());
        let prompt = p.target().prompt;
        assert!(crate::vocabulary::estimate_whisper_tokens(&prompt) <= crate::vocabulary::WHISPER_PROMPT_TOKENS);
        assert!(prompt.starts_with("term0, term1"));
        // the form builds with and without a prompt
        let _ = WhisperApiSTT::build_form("whisper-1", "en", &prompt, vec![0, 0]);
        let _ = WhisperApiSTT::build_form("whisper-1", "", "", vec![0, 0]);
    }

    #[test]
    fn no_fixed_topic_is_sent_only_the_persons_vocabulary() {
        let mut p = WhisperApiSTT::new();
        for lang in ["it", "it-IT", "en"] {
            p.language = lang.into();
            p.set_vocabulary(Vec::new());
            assert_eq!(p.target().prompt, "", "{lang}: no vocabulary, no prompt");
            p.set_vocabulary(vec!["Rossi".into()]);
            assert_eq!(p.target().prompt, "Rossi", "{lang}");
        }
    }

    /// `ms` milliseconds of 10 ms chunks at a steady level (a square wave of that RMS).
    fn chunks(level: i16, ms: usize) -> Vec<Vec<i16>> {
        (0..ms / 10)
            .map(|_| (0..160).map(|i| if i % 2 == 0 { level } else { -level }).collect())
            .collect()
    }

    fn run(seg: &mut Segmenter, parts: &[(i16, usize)]) -> Vec<Segment> {
        let mut out = Vec::new();
        for &(level, ms) in parts {
            for c in chunks(level, ms) {
                if let Some(s) = seg.push(&c) {
                    out.push(s);
                }
            }
        }
        out
    }

    #[test]
    fn background_alone_is_never_sent() {
        let mut seg = Segmenter::new();
        // A minute of a quiet room and line noise: no segment, nothing at stop.
        assert!(run(&mut seg, &[(0, 20_000), (5, 20_000), (9, 20_000)]).is_empty());
        assert!(seg.close().is_none());
        // A click shorter than the minimum speech is not sent either.
        let mut seg = Segmenter::new();
        assert!(run(&mut seg, &[(0, 2000), (3000, 100), (0, 2000)]).is_empty());
    }

    #[test]
    fn a_sentence_is_sent_at_the_first_pause_with_its_start() {
        let mut seg = Segmenter::new();
        let got = run(&mut seg, &[(0, 2000), (2000, 1500), (0, 690)]);
        assert!(got.is_empty(), "not before the pause is long enough");
        let got = run(&mut seg, &[(0, 20)]);
        assert_eq!(got.len(), 1, "sent at the pause, not after 5 s of audio");
        let ms = got[0].samples.len() / SAMPLES_PER_MS;
        // 300 ms before the first word + 1500 ms of speech + 200 ms of tail.
        assert!((1990..=2010).contains(&ms), "{ms} ms");
        assert!((got[0].speech_rms - 2000.0).abs() < 1.0);
    }

    #[test]
    fn a_quiet_headset_voice_counts_as_speech() {
        // Armando's headset: background about 3, his voice about 250.
        let mut seg = Segmenter::new();
        let got = run(&mut seg, &[(3, 5000), (250, 1200), (3, 800)]);
        assert_eq!(got.len(), 1);
    }

    #[test]
    fn a_long_monologue_is_sent_in_pieces_without_losing_audio() {
        let mut seg = Segmenter::new();
        let got = run(&mut seg, &[(0, 1000), (1500, 20_000)]);
        assert_eq!(got.len(), 2, "two full pieces of 8 s while still talking");
        assert!(got.iter().all(|s| s.samples.len() == MAX_SEGMENT_MS * SAMPLES_PER_MS));
        let rest = seg.close().expect("the last 4.3 s is sent at stop");
        let total: usize = got.iter().map(|s| s.samples.len()).sum::<usize>() + rest.samples.len();
        assert_eq!(total, (300 + 20_000) * SAMPLES_PER_MS);
    }

    #[test]
    fn quiet_speech_is_raised_and_loud_speech_left_alone() {
        let mut quiet: Vec<i16> = (0..1600).map(|i| if i % 2 == 0 { 250 } else { -250 }).collect();
        normalize_level(&mut quiet, 250.0);
        assert_eq!(quiet[0], 3000, "x12 to a normal level");

        let mut whisper: Vec<i16> = (0..1600).map(|i| if i % 2 == 0 { 20 } else { -20 }).collect();
        normalize_level(&mut whisper, 20.0);
        assert_eq!(whisper[0], 400, "never more than x20");

        let mut peaky = vec![100i16; 1600];
        peaky[10] = 10_000;
        normalize_level(&mut peaky, 100.0);
        assert_eq!(peaky[10], 30_000, "never past the ceiling: no clipping");

        let mut loud: Vec<i16> = (0..1600).map(|i| if i % 2 == 0 { 5000 } else { -5000 }).collect();
        normalize_level(&mut loud, 5000.0);
        assert_eq!(loud[0], 5000);
    }

    #[test]
    fn invented_text_is_recognized_and_real_speech_kept() {
        assert!(is_invented("Sottotitoli creati dalla comunità Amara.org", ""));
        assert!(is_invented("Sottotitoli e revisione a cura di QTSS.", ""));
        assert!(is_invented("Grazie per la visione!", ""));
        assert!(is_invented("Thanks for watching.", ""));
        assert!(is_invented("  ...  ", ""));
        // The vocabulary read back on its own.
        let prompt = "Mario Rossi, Net Economy, Progress Consulting";
        assert!(is_invented("Mario Rossi, Net Economy.", prompt));
        // Real speech, even with the vocabulary in it, stays.
        assert!(!is_invented("Net Economy", prompt), "two words can be a real answer");
        assert!(!is_invented("Domani chiamo Mario Rossi per il contratto.", prompt));
        assert!(!is_invented("Grazie, ci sentiamo domani.", ""));
        assert!(!is_invented("ok", ""));
    }

    #[test]
    fn normalize_trims_and_drops_trailing_slashes() {
        assert_eq!(
            normalize_base_url("  http://127.0.0.1:8000/v1/  ").unwrap(),
            "http://127.0.0.1:8000/v1"
        );
        assert_eq!(
            normalize_base_url("https://example.com/v1///").unwrap(),
            "https://example.com/v1"
        );
    }

    #[test]
    fn normalize_strips_pasted_transcriptions_path() {
        assert_eq!(
            normalize_base_url("http://localhost:8000/v1/audio/transcriptions").unwrap(),
            "http://localhost:8000/v1"
        );
        assert_eq!(
            normalize_base_url("http://localhost:8000/v1/audio/transcriptions/").unwrap(),
            "http://localhost:8000/v1"
        );
    }

    #[test]
    fn normalize_requires_http_scheme() {
        assert!(normalize_base_url("127.0.0.1:8000/v1").is_err());
        assert!(normalize_base_url("ftp://example.com/v1").is_err());
        assert!(normalize_base_url("").is_err());
        assert!(normalize_base_url("http://").is_err());
        assert!(normalize_base_url("HTTPS://Example.com/v1").is_ok());
    }

    #[test]
    fn resolve_defaults_when_empty() {
        let expected = (DEFAULT_BASE_URL.to_string(), DEFAULT_MODEL.to_string());
        assert_eq!(resolve_endpoint(None, None).unwrap(), expected);
        assert_eq!(resolve_endpoint(Some(""), Some("  ")).unwrap(), expected);
    }

    #[test]
    fn resolve_uses_custom_values() {
        let (base, model) = resolve_endpoint(
            Some("http://127.0.0.1:8000/v1/"),
            Some(" Systran/faster-whisper-small "),
        )
        .unwrap();
        assert_eq!(base, "http://127.0.0.1:8000/v1");
        assert_eq!(model, "Systran/faster-whisper-small");
        assert!(resolve_endpoint(Some("nope"), None).is_err());
    }

    #[test]
    fn request_urls_are_built_from_base() {
        assert_eq!(
            transcriptions_url(DEFAULT_BASE_URL),
            "https://api.openai.com/v1/audio/transcriptions"
        );
        assert_eq!(models_url("http://127.0.0.1:8000/v1"), "http://127.0.0.1:8000/v1/models");
    }

    #[test]
    fn default_provider_keeps_openai_behavior() {
        let p = WhisperApiSTT::new();
        assert_eq!(p.base_url, "https://api.openai.com/v1");
        assert_eq!(p.model, "gpt-4o-transcribe");
        assert!(!p.is_custom_endpoint());
    }

    #[test]
    fn set_endpoint_applies_and_reports_invalid() {
        let mut p = WhisperApiSTT::new();
        p.set_endpoint(Some("http://127.0.0.1:8000/v1"), Some("my-model"));
        assert!(p.is_custom_endpoint());
        assert_eq!(p.model, "my-model");
        assert!(p.endpoint_error.is_none());

        p.set_endpoint(Some("bogus"), None);
        assert!(p.endpoint_error.is_some());

        p.set_endpoint(None, None);
        assert!(!p.is_custom_endpoint());
        assert_eq!(p.model, "gpt-4o-transcribe");
        assert!(p.endpoint_error.is_none());
    }

    #[tokio::test]
    async fn start_stream_key_rules() {
        let (tx, _rx) = mpsc::channel(1);

        // Default endpoint: key required.
        let mut p = WhisperApiSTT::new();
        assert!(p.start_stream(tx.clone()).await.is_err());

        // Custom endpoint: key optional.
        let mut p = WhisperApiSTT::new();
        p.set_endpoint(Some("http://127.0.0.1:8000/v1"), None);
        assert!(p.start_stream(tx.clone()).await.is_ok());

        // Invalid endpoint is an error, never a silent OpenAI fallback.
        let mut p = WhisperApiSTT::from_settings(Some("sk-test"), None, Some("bogus"), None, "en");
        assert!(p.start_stream(tx).await.is_err());
    }

    // ---- Mock HTTP server (hand-written responses, no extra crates) ----

    type Recorded = std::sync::Arc<std::sync::Mutex<Vec<String>>>;

    /// Start a one-shot-per-connection HTTP server on 127.0.0.1:0.
    /// `handler(method, path)` returns `(status line, body)`. Every raw request
    /// (headers + body, lossy UTF-8) is recorded. Returns `(base_url, recorded)`.
    async fn mock_server<F>(handler: F) -> (String, Recorded)
    where
        F: Fn(&str, &str) -> (&'static str, String) + Send + Sync + 'static,
    {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let recorded: Recorded = Default::default();
        let rec = recorded.clone();
        let handler = std::sync::Arc::new(handler);

        tokio::spawn(async move {
            loop {
                let (mut sock, _) = match listener.accept().await {
                    Ok(c) => c,
                    Err(_) => return,
                };
                let rec = rec.clone();
                let handler = handler.clone();
                tokio::spawn(async move {
                    let mut buf: Vec<u8> = Vec::new();
                    let mut tmp = [0u8; 8192];
                    let mut header_end = None;
                    loop {
                        if header_end.is_none() {
                            header_end = buf.windows(4).position(|w| w == b"\r\n\r\n").map(|i| i + 4);
                        }
                        if let Some(h) = header_end {
                            let head = String::from_utf8_lossy(&buf[..h]).to_ascii_lowercase();
                            if head.contains("transfer-encoding: chunked") {
                                if buf.ends_with(b"0\r\n\r\n") {
                                    break;
                                }
                            } else {
                                let len = head
                                    .lines()
                                    .find_map(|l| l.strip_prefix("content-length:"))
                                    .and_then(|v| v.trim().parse::<usize>().ok())
                                    .unwrap_or(0);
                                if buf.len() >= h + len {
                                    break;
                                }
                            }
                        }
                        match sock.read(&mut tmp).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => buf.extend_from_slice(&tmp[..n]),
                        }
                    }
                    let raw = String::from_utf8_lossy(&buf).to_string();
                    let mut first = raw.lines().next().unwrap_or("").split_whitespace();
                    let method = first.next().unwrap_or("").to_string();
                    let path = first.next().unwrap_or("").to_string();
                    let (status, body) = handler(&method, &path);
                    rec.lock().unwrap().push(raw);
                    let resp = format!(
                        "HTTP/1.1 {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        status,
                        body.len(),
                        body
                    );
                    let _ = sock.write_all(resp.as_bytes()).await;
                    let _ = sock.shutdown().await;
                });
            }
        });

        (format!("http://{}/v1", addr), recorded)
    }

    /// Provider pointed at the mock, using the shared factory.
    fn mock_provider(base: &str, openai: Option<&str>, custom: Option<&str>) -> WhisperApiSTT {
        WhisperApiSTT::from_settings(openai, custom, Some(base), Some("faster-whisper-small"), "en")
    }

    fn lower(raw: &str) -> String {
        raw.to_ascii_lowercase()
    }

    #[test]
    fn factory_sends_openai_key_only_to_default_url() {
        let p = WhisperApiSTT::from_settings(Some("sk-openai"), Some("custom"), None, None, "en");
        assert_eq!(p.api_key, "sk-openai");
        assert!(!p.is_custom_endpoint());

        // Explicitly typing the OpenAI URL is still the default endpoint.
        let p = WhisperApiSTT::from_settings(
            Some("sk-openai"),
            Some("custom"),
            Some("https://api.openai.com/v1/"),
            None,
            "en",
        );
        assert_eq!(p.api_key, "sk-openai");

        let p = WhisperApiSTT::from_settings(
            Some("sk-openai"),
            None,
            Some("http://127.0.0.1:8000/v1"),
            None,
            "en",
        );
        assert_eq!(p.api_key, "", "OpenAI key must never reach a custom endpoint");

        let p = WhisperApiSTT::from_settings(
            Some("sk-openai"),
            Some("custom"),
            Some("http://127.0.0.1:8000/v1"),
            None,
            "en",
        );
        assert_eq!(p.api_key, "custom");

        // Invalid endpoint: no key at all, and an error on start/test.
        let p = WhisperApiSTT::from_settings(Some("sk-openai"), Some("c"), Some("bogus"), None, "en");
        assert_eq!(p.api_key, "");
        assert!(p.endpoint_error.is_some());
    }

    #[test]
    fn from_store_reads_the_four_slots() {
        let lookup = |k: &str| match k {
            "whisper_api" => Some("sk-openai".to_string()),
            "whisper_api_custom_key" => Some("custom".to_string()),
            "whisper_api_base_url" => Some("http://127.0.0.1:8000/v1".to_string()),
            "whisper_api_model" => Some("m".to_string()),
            _ => None,
        };
        let p = WhisperApiSTT::from_store(lookup, "fr");
        assert_eq!(p.api_key, "custom");
        assert_eq!(p.model, "m");
        assert_eq!(p.language, "fr");
        let p = WhisperApiSTT::from_store(|k| (k == "whisper_api").then(|| "sk".to_string()), "en");
        assert_eq!(p.api_key, "sk");
        assert_eq!(p.base_url, DEFAULT_BASE_URL);
    }

    #[test]
    fn openai_messages_are_plain() {
        assert_eq!(
            openai_refused_message(reqwest::StatusCode::UNAUTHORIZED).message,
            "OpenAI refused the key (HTTP 401)."
        );
        let unreachable = unreachable_message(DEFAULT_BASE_URL);
        assert_eq!(unreachable.code, "stt.serverUnreachable");
        assert_eq!(unreachable.message, "Couldn't reach https://api.openai.com/v1. Is the server running?");
    }

    #[test]
    fn openai_url_is_default_regardless_of_case() {
        let p = WhisperApiSTT::from_settings(
            Some("sk-openai"),
            Some("custom"),
            Some("HTTPS://API.OPENAI.COM/v1/"),
            None,
            "en",
        );
        assert!(!p.is_custom_endpoint());
        assert_eq!(p.api_key, "sk-openai");
    }

    #[test]
    fn trim_body_caps_at_200_chars() {
        assert_eq!(trim_body("  short  "), "short");
        let long = "x".repeat(500);
        let t = trim_body(&long);
        assert!(t.starts_with(&"x".repeat(200)));
        assert!(t.len() <= 203);
    }

    #[tokio::test]
    async fn mock_custom_test_always_probes_transcriptions_even_if_models_is_200() {
        // An Ollama/LM Studio style server: /models fine, no transcription route.
        let (base, rec) = mock_server(|method, _| {
            if method == "GET" {
                ("200 OK", r#"{"data":[]}"#.to_string())
            } else {
                ("404 Not Found", "page not found".to_string())
            }
        })
        .await;
        let p = mock_provider(&base, None, None);
        let err = p.test_connection().await.unwrap_err().to_string();
        assert!(err.contains("404"), "{}", err);
        assert!(err.contains("page not found"), "{}", err);
        let reqs = rec.lock().unwrap();
        assert!(reqs.iter().all(|r| r.starts_with("POST /v1/audio/transcriptions ")));
    }

    #[tokio::test]
    async fn mock_probe_200_sends_model_and_no_authorization_without_key() {
        let (base, rec) = mock_server(|_, _| ("200 OK", r#"{"text":""}"#.to_string())).await;
        let p = mock_provider(&base, None, None);
        assert!(p.test_connection().await.unwrap());

        let reqs = rec.lock().unwrap();
        assert_eq!(reqs.len(), 1);
        let post = &reqs[0];
        assert!(post.starts_with("POST /v1/audio/transcriptions "));
        assert!(post.contains("name=\"model\""));
        assert!(post.contains("faster-whisper-small"));
        assert!(!lower(post).contains("authorization:"));
    }

    #[tokio::test]
    async fn mock_openai_key_is_not_sent_to_custom_endpoint() {
        let (base, rec) = mock_server(|_, _| ("200 OK", r#"{"text":""}"#.to_string())).await;
        let p = mock_provider(&base, Some("sk-openai-secret"), None);
        assert!(p.test_connection().await.unwrap());
        let reqs = rec.lock().unwrap();
        assert!(!lower(&reqs[0]).contains("authorization:"));
        assert!(!reqs[0].contains("sk-openai-secret"));
    }

    #[tokio::test]
    async fn mock_custom_key_is_sent_as_bearer() {
        let (base, rec) = mock_server(|_, _| ("200 OK", r#"{"text":""}"#.to_string())).await;
        let p = mock_provider(&base, Some("sk-openai-secret"), Some("custom-secret"));
        assert!(p.test_connection().await.unwrap());
        let reqs = rec.lock().unwrap();
        assert!(lower(&reqs[0]).contains("authorization: bearer custom-secret"));
        assert!(!reqs[0].contains("sk-openai-secret"));
    }

    #[tokio::test]
    async fn mock_probe_2xx_without_a_transcription_body_is_an_error() {
        const MSG: &str = "didn't return a transcription";
        for (status, body) in [
            ("204 No Content", ""),
            ("200 OK", "<html><body>Welcome</body></html>"),
            ("200 OK", r#"{"error":{"message":"model not found"}}"#),
            ("200 OK", r#"{"text":42}"#),
        ] {
            let (base, _rec) = mock_server(move |_, _| (status, body.to_string())).await;
            let err = mock_provider(&base, None, None).test_connection().await.unwrap_err().to_string();
            assert!(err.contains(MSG), "{} {:?}: {}", status, body, err);
        }
    }

    #[tokio::test]
    async fn mock_probe_empty_text_is_success() {
        let (base, _rec) = mock_server(|_, _| ("200 OK", r#"{"text":""}"#.to_string())).await;
        assert!(mock_provider(&base, None, None).test_connection().await.unwrap());
    }

    #[tokio::test]
    async fn mock_segment_without_text_counts_as_failure_and_empty_text_as_success() {
        let reply = std::sync::Arc::new(std::sync::Mutex::new(r#"{"error":"nope"}"#.to_string()));
        let r = reply.clone();
        let (base, _rec) = mock_server(move |_, _| ("200 OK", r.lock().unwrap().clone())).await;
        let p = mock_provider(&base, None, None);
        let (tx, mut rx) = mpsc::channel(4);

        WhisperApiSTT::send_segment(&p.target(), &p.reporter, vec![1; 160], 0, tx.clone()).await;
        assert!(p.reporter.failing.load(Ordering::SeqCst), "200 without text must fail");
        assert!(rx.try_recv().is_err());

        // A reply with no text must not clear an existing failure either.
        WhisperApiSTT::send_segment(&p.target(), &p.reporter, vec![1; 160], 0, tx.clone()).await;
        assert!(p.reporter.failing.load(Ordering::SeqCst));

        // Silence: empty text is a valid reply and clears the failure.
        *reply.lock().unwrap() = r#"{"text":""}"#.to_string();
        WhisperApiSTT::send_segment(&p.target(), &p.reporter, vec![1; 160], 0, tx).await;
        assert!(!p.reporter.failing.load(Ordering::SeqCst));
        assert!(rx.try_recv().is_err(), "no transcript for silence");
    }

    #[tokio::test]
    async fn mock_probe_401_without_key_says_server_needs_a_key() {
        let (base, _rec) = mock_server(|_, _| ("401 Unauthorized", "{}".to_string())).await;
        let p = mock_provider(&base, None, None);
        let err = p.test_connection().await.unwrap_err().to_string();
        assert_eq!(err, "This server needs an API key.");
    }

    #[tokio::test]
    async fn mock_probe_403_with_key_reports_refused_key() {
        let (base, _rec) = mock_server(|_, _| ("403 Forbidden", "{}".to_string())).await;
        let p = mock_provider(&base, None, Some("bad-key"));
        let err = p.test_connection().await.unwrap_err().to_string();
        assert!(err.contains("The server refused the API key"), "{}", err);
        assert!(!err.contains("bad-key"));
    }

    #[tokio::test]
    async fn mock_probe_405_and_500_report_status_and_trimmed_body() {
        let (base, _rec) = mock_server(|_, _| ("405 Method Not Allowed", "{}".to_string())).await;
        let err = mock_provider(&base, None, None).test_connection().await.unwrap_err().to_string();
        assert!(err.contains("405"), "{}", err);

        let long_body = "boom ".repeat(100);
        let (base, _rec) = mock_server(move |_, _| ("500 Internal Server Error", long_body.clone())).await;
        let err = mock_provider(&base, None, None).test_connection().await.unwrap_err().to_string();
        assert!(err.starts_with("The server answered 500: boom"), "{}", err);
        assert!(err.chars().count() < 260, "body must be trimmed: {}", err.len());
    }

    #[tokio::test]
    async fn mock_unreachable_server_says_so() {
        // Bind then drop to get a port nothing listens on.
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/v1", l.local_addr().unwrap());
        drop(l);
        let err = mock_provider(&base, None, None).test_connection().await.unwrap_err().to_string();
        assert_eq!(err, format!("Couldn't reach {}. Is the server running?", base));
    }

    #[tokio::test]
    async fn mock_send_segment_emits_transcript() {
        let (base, rec) =
            mock_server(|_, _| ("200 OK", r#"{"text":" hello "}"#.to_string())).await;
        let (tx, mut rx) = mpsc::channel(4);
        let p = mock_provider(&base, None, None);
        WhisperApiSTT::send_segment(&p.target(), &p.reporter, vec![100i16; 1600], 42, tx).await;

        let result = tokio::time::timeout(std::time::Duration::from_secs(5), rx.recv())
            .await
            .expect("timed out waiting for transcript")
            .expect("channel closed without a result");
        assert_eq!(result.text, "hello");
        assert!(result.is_final);
        assert_eq!(result.timestamp_ms, 42);

        let reqs = rec.lock().unwrap();
        assert_eq!(reqs.len(), 1);
        assert!(reqs[0].starts_with("POST /v1/audio/transcriptions "));
        assert!(reqs[0].contains("faster-whisper-small"));
        assert!(!lower(&reqs[0]).contains("authorization:"));
    }

    #[tokio::test]
    async fn mock_segment_failures_are_reported_once_and_cleared_on_success() {
        let fail = std::sync::Arc::new(AtomicBool::new(true));
        let f = fail.clone();
        let (base, _rec) = mock_server(move |_, _| {
            if f.load(Ordering::SeqCst) {
                ("500 Internal Server Error", "nope".to_string())
            } else {
                ("200 OK", r#"{"text":"ok"}"#.to_string())
            }
        })
        .await;
        let p = mock_provider(&base, None, None);
        let (tx, mut rx) = mpsc::channel(4);

        WhisperApiSTT::send_segment(&p.target(), &p.reporter, vec![1; 160], 0, tx.clone()).await;
        assert!(p.reporter.failing.load(Ordering::SeqCst));
        WhisperApiSTT::send_segment(&p.target(), &p.reporter, vec![1; 160], 0, tx.clone()).await;
        assert!(p.reporter.failing.load(Ordering::SeqCst));
        assert!(rx.try_recv().is_err(), "failed segments emit no transcript");

        fail.store(false, Ordering::SeqCst);
        WhisperApiSTT::send_segment(&p.target(), &p.reporter, vec![1; 160], 0, tx).await;
        assert!(!p.reporter.failing.load(Ordering::SeqCst));
        assert_eq!(rx.recv().await.unwrap().text, "ok");
    }
}
