// Gemini speech-to-text (ARK Shoulder): the meeting transcription with the same
// Google key the person connects for the answers (one key, one provider).
//
// Cloned from groq_whisper.rs: accumulates audio chunks into segments (default
// 5s), skips silent segments, filters hallucinations, joins speech batches into
// one line until a pause. Each segment is sent as inline WAV audio to
//   POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
// with the `x-goog-api-key` header, and the text of the first candidate is the transcript.

use async_trait::async_trait;
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::Instant;
use tauri::AppHandle;
use tokio::sync::mpsc;

use crate::audio::AudioChunk;
use crate::stt::provider::{STTProvider, STTProviderType, TranscriptResult};
use crate::user_error::UserError;

/// Sample rate expected by the audio pipeline (16 kHz mono).
const SAMPLE_RATE: u32 = 16000;

/// RMS threshold for i16 PCM silence detection.
/// Segments with RMS below this are considered silence and skipped.
///
/// i16 range: -32768..32767. Typical values:
///   - Digital silence: 0-10
///   - Noise floor: 10-50
///   - Quiet speech: 100-500
///   - Normal speech: 500-3000
const SILENCE_RMS_THRESHOLD: f64 = 100.0;

/// Known Whisper hallucination phrases produced on silent or near-silent audio.
/// These are filtered out regardless of RMS to catch edge cases.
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
    /// Model ID, e.g. "gemini-2.5-flash".
    pub model: String,
    /// Language code (e.g. "en", "it-IT"). Empty or "auto" = the spoken language.
    pub language: String,
    /// Optional context / vocabulary added to the instruction.
    pub prompt: String,
    /// Batch segment duration in seconds (how much audio to accumulate before sending).
    pub segment_duration_secs: f32,
}

impl Default for GeminiSttConfig {
    fn default() -> Self {
        Self {
            model: "gemini-2.5-flash".to_string(),
            language: "auto".to_string(),
            prompt: String::new(),
            segment_duration_secs: 5.0,
        }
    }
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

/// The instruction sent with each audio segment.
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

// ── Internal message types ──

/// Messages sent to the utterance accumulator task.
/// The accumulator tracks speech/silence boundaries to produce
/// pause-based newlines (like Deepgram's endpointing).
enum AccumulatorMsg {
    /// A batch returned speech text — append to current utterance.
    Speech { text: String, timestamp_ms: u64 },
    /// A batch was silent or a hallucination — may trigger utterance finalization.
    Silence,
    /// Stream ending — flush any accumulated text as final.
    Flush,
}

// ── GeminiSTT provider ──

/// Gemini generateContent STT provider.
///
/// Accumulates PCM audio into configurable-length segments and POSTs them
/// as inline WAV audio to the Gemini generateContent endpoint.
///
/// Uses an utterance accumulator task to produce pause-based newlines:
/// consecutive speech batches are joined into one line, and a silent batch
/// finalizes the current utterance (starts a new line).
pub struct GeminiSTT {
    api_key: String,
    /// Local config (used as fallback when shared_config is unavailable).
    config: GeminiSttConfig,
    /// Shared config Arc for live updates from settings UI.
    /// When present, the provider reads the latest config before each API call.
    shared_config: Option<Arc<RwLock<GeminiSttConfig>>>,
    /// A language set on this provider (one side of a meeting) beats the
    /// shared config's, which every side reads.
    language_override: Option<String>,
    /// Custom vocabulary (workspace terms first): added to the prompt of every call.
    vocabulary: Vec<String>,
    is_streaming: bool,
    result_tx: Option<mpsc::Sender<TranscriptResult>>,
    stop_flag: Arc<AtomicBool>,
    start_time: Option<Instant>,
    /// Accumulated PCM samples for the current segment.
    audio_buffer: Vec<i16>,
    /// Number of consecutive silence samples at the tail of audio_buffer.
    /// Used to split segments at pause boundaries before sending to API.
    trailing_silence_samples: usize,
    /// Segment counter for diagnostics.
    segment_counter: u64,
    /// Chunks fed since stream start (for periodic diagnostics).
    chunks_fed: u64,
    /// Tauri app handle for emitting debug events.
    app_handle: Option<AppHandle>,
    /// Party role ("You" or "Them") for event attribution.
    party: String,
    /// Channel to send results to the utterance accumulator task.
    accumulator_tx: Option<mpsc::Sender<AccumulatorMsg>>,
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
            shared_config: None,
            language_override: None,
            vocabulary: Vec::new(),
            is_streaming: false,
            result_tx: None,
            stop_flag: Arc::new(AtomicBool::new(false)),
            start_time: None,
            audio_buffer: Vec::new(),
            trailing_silence_samples: 0,
            segment_counter: 0,
            chunks_fed: 0,
            app_handle: None,
            party: String::new(),
            accumulator_tx: None,
        }
    }

    /// Create with an API key.
    pub fn with_api_key(api_key: &str) -> Self {
        Self {
            api_key: api_key.to_string(),
            ..Self::new()
        }
    }

    /// Set the API key.
    pub fn set_api_key(&mut self, api_key: &str) {
        self.api_key = api_key.to_string();
    }

    /// Set the Tauri app handle for emitting debug events.
    pub fn set_app_handle(&mut self, handle: AppHandle) {
        self.app_handle = Some(handle);
    }

    /// Set the party role for event attribution.
    pub fn set_party(&mut self, party: &str) {
        self.party = party.to_string();
    }

    /// Set a shared config Arc for live updates from the settings UI.
    /// The provider reads the latest config before each API call, so
    /// settings changes take effect immediately on the next batch.
    pub fn set_shared_config(&mut self, config: Arc<RwLock<GeminiSttConfig>>) {
        // Initialize local config from the shared one
        if let Ok(cfg) = config.read() {
            self.config = cfg.clone();
        }
        if let Some(language) = &self.language_override {
            self.config.language = language.clone();
        }
        self.shared_config = Some(config);
    }

    /// Pin the language of this side of a meeting. The shared config carries
    /// one language for every side and is read on each call, so without this a
    /// side with its own language would transcribe in the shared one.
    pub fn pin_language(&mut self, language: &str) {
        self.language_override = Some(language.to_string());
        self.config.language = language.to_string();
    }

    /// The custom vocabulary for this provider's meeting (see `crate::vocabulary`).
    pub fn set_vocabulary(&mut self, terms: Vec<String>) {
        self.vocabulary = terms;
    }

    /// Apply a GeminiSttConfig directly (used in legacy single-provider path).
    pub fn set_config(&mut self, config: GeminiSttConfig) {
        self.config = config;
    }

    /// Get the current config, preferring shared (live) over local.
    fn current_config(&self) -> GeminiSttConfig {
        let mut config = self.config.clone();
        if let Some(ref arc) = self.shared_config {
            if let Ok(cfg) = arc.read() {
                config = cfg.clone();
            }
        }
        // The shared config carries one language for every side; this side's own wins.
        if let Some(language) = &self.language_override {
            config.language = language.clone();
        }
        // The person's own prompt stays; the vocabulary goes after it, within the 224 tokens.
        config.prompt = crate::vocabulary::whisper_prompt(&config.prompt, &self.vocabulary);
        config
    }

    /// Emit a debug event to both log and frontend DevLog.
    fn emit_debug(&self, level: &str, msg: &str) {
        match level {
            "error" => log::error!("GeminiSTT[{}]: {}", self.party, msg),
            "warn" => log::warn!("GeminiSTT[{}]: {}", self.party, msg),
            _ => log::info!("GeminiSTT[{}]: {}", self.party, msg),
        }
        if let Some(ref handle) = self.app_handle {
            super::emit_stt_debug(handle, level, "gemini", msg);
        }
    }

    /// Calculate RMS energy of i16 PCM samples.
    fn segment_rms(samples: &[i16]) -> f64 {
        if samples.is_empty() {
            return 0.0;
        }
        let sum_sq: f64 = samples
            .iter()
            .map(|&s| (s as f64) * (s as f64))
            .sum();
        (sum_sq / samples.len() as f64).sqrt()
    }

    /// Check if text is a known Whisper hallucination on silent audio.
    fn is_hallucination(text: &str) -> bool {
        let lower = text.to_lowercase();
        let trimmed = lower
            .trim()
            .trim_end_matches(|c: char| ".!?,…".contains(c))
            .trim();
        HALLUCINATION_PHRASES.contains(&trimmed)
    }

    /// Encode accumulated PCM i16 samples as a WAV byte buffer (16-bit mono 16 kHz).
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

    /// Make the API call and return the transcribed text (or None on error/silence).
    async fn call_api(
        api_key: &str,
        config: &GeminiSttConfig,
        samples: Vec<i16>,
        app_handle: Option<&AppHandle>,
    ) -> Option<String> {
        let duration_secs = samples.len() as f32 / SAMPLE_RATE as f32;
        let wav_data = Self::encode_wav(&samples);
        let wav_size_kb = wav_data.len() / 1024;

        if let Some(handle) = app_handle {
            super::emit_stt_debug(
                handle,
                "info",
                "gemini",
                &format!(
                    "Sending {:.1}s audio ({} KB) to {} ...",
                    duration_secs, wav_size_kb, config.model
                ),
            );
        }

        let audio_b64 = base64::engine::general_purpose::STANDARD.encode(&wav_data);
        let body = serde_json::json!({
            "contents": [{
                "parts": [
                    { "text": instruction(config) },
                    { "inline_data": { "mime_type": "audio/wav", "data": audio_b64 } }
                ]
            }],
            "generationConfig": { "temperature": 0 }
        });
        let url = format!(
            "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",
            config.model
        );

        let client = crate::net::client();
        let send_start = Instant::now();
        let response = client
            .post(url)
            .header("x-goog-api-key", api_key)
            .json(&body)
            .send()
            .await;

        let latency_ms = send_start.elapsed().as_millis();

        match response {
            Ok(resp) => {
                if resp.status().is_success() {
                    let raw = resp.text().await.unwrap_or_default();
                    match response_text(&raw) {
                        Ok(text) => {
                            if !text.is_empty() {
                                if let Some(handle) = app_handle {
                                    let preview = preview(&text, 80);
                                    super::emit_stt_debug(
                                        handle,
                                        "info",
                                        "gemini",
                                        &format!(
                                            "Got transcript ({}ms): \"{}\"",
                                            latency_ms, preview
                                        ),
                                    );
                                }
                                return Some(text);
                            }
                            if let Some(handle) = app_handle {
                                super::emit_stt_debug(
                                    handle,
                                    "info",
                                    "gemini",
                                    &format!("Empty transcript (silence) — {}ms", latency_ms),
                                );
                            }
                        }
                        Err(e) => {
                            log::error!("GeminiSTT: Failed to parse response: {}", e);
                            if let Some(handle) = app_handle {
                                super::emit_stt_debug(
                                    handle,
                                    "error",
                                    "gemini",
                                    &format!("Failed to parse API response: {}", e),
                                );
                            }
                        }
                    }
                } else {
                    let status = resp.status();
                    let body = resp.text().await.unwrap_or_default();
                    log::error!("GeminiSTT: API returned status {}: {}", status, body);
                    if let Some(handle) = app_handle {
                        let short = preview(&body, 120);
                        super::emit_stt_debug(
                            handle,
                            "error",
                            "gemini",
                            &format!("API error {}: {}", status, short),
                        );
                    }
                }
            }
            Err(e) => {
                log::error!("GeminiSTT: Request failed: {}", e);
                if let Some(handle) = app_handle {
                    super::emit_stt_debug(
                        handle,
                        "error",
                        "gemini",
                        &format!("Request failed: {}", e),
                    );
                }
            }
        }

        None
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
            self.emit_debug("error", "API key not configured — cannot start");
            return Err(UserError::new("stt.keyMissing").with("provider", "Gemini").into());
        }

        let config = self.current_config();
        self.emit_debug(
            "info",
            &format!(
                "Starting stream: model={}, lang={}, segment={}s",
                config.model, config.language, config.segment_duration_secs
            ),
        );

        // Set up the utterance accumulator — manages pause-based newlines.
        // Speech batches accumulate into one line; silence triggers finalization (new line).
        let (acc_tx, mut acc_rx) = mpsc::channel::<AccumulatorMsg>(64);
        self.accumulator_tx = Some(acc_tx);
        self.result_tx = Some(result_tx.clone());

        let app_handle = self.app_handle.clone();

        tokio::spawn(async move {
            let mut utt_counter: u64 = 0;
            let mut utt_text = String::new();
            let mut utt_id = String::new();
            let mut last_ts: u64 = 0;

            while let Some(msg) = acc_rx.recv().await {
                match msg {
                    AccumulatorMsg::Speech {
                        text,
                        timestamp_ms,
                    } => {
                        // Start a new utterance if needed
                        if utt_text.is_empty() {
                            utt_counter += 1;
                            utt_id = format!("gemini_utt_{}", utt_counter);
                        }

                        // Append this batch's text to the current utterance
                        if !utt_text.is_empty() {
                            utt_text.push(' ');
                        }
                        utt_text.push_str(&text);
                        last_ts = timestamp_ms;

                        // Emit as interim — frontend updates in-place (same line)
                        let _ = result_tx
                            .send(TranscriptResult {
                                text: utt_text.clone(),
                                is_final: false,
                                confidence: 0.95,
                                timestamp_ms,
                                speaker: None,
                                language: None,
                                segment_id: Some(utt_id.clone()),
                                duration_ms: None,
                                speaker_tag: None,
                                turn: None,
                            })
                            .await;
                    }
                    AccumulatorMsg::Silence | AccumulatorMsg::Flush => {
                        if !utt_text.is_empty() {
                            // Finalize the current utterance — frontend starts new line
                            let _ = result_tx
                                .send(TranscriptResult {
                                    text: utt_text.clone(),
                                    is_final: true,
                                    confidence: 0.95,
                                    timestamp_ms: last_ts,
                                    speaker: None,
                                    language: None,
                                    segment_id: Some(utt_id.clone()),
                                    duration_ms: None,
                                    speaker_tag: None,
                                    turn: None,
                                })
                                .await;
                            utt_text.clear();

                            if let Some(ref handle) = app_handle {
                                super::emit_stt_debug(
                                    handle,
                                    "info",
                                    "gemini",
                                    "Utterance finalized (pause detected)",
                                );
                            }
                        }
                    }
                }
            }

            // Flush remaining text when channel closes (stream ending)
            if !utt_text.is_empty() {
                let _ = result_tx
                    .send(TranscriptResult {
                        text: utt_text,
                        is_final: true,
                        confidence: 0.95,
                        timestamp_ms: last_ts,
                        speaker: None,
                        language: None,
                        segment_id: Some(utt_id),
                        duration_ms: None,
                        speaker_tag: None,
                        turn: None,
                    })
                    .await;
            }
        });

        self.is_streaming = true;
        self.stop_flag.store(false, Ordering::SeqCst);
        self.start_time = Some(Instant::now());
        self.audio_buffer.clear();
        self.segment_counter = 0;
        self.chunks_fed = 0;

        self.emit_debug("info", "Stream started — accumulating audio for batch send");
        Ok(())
    }

    async fn feed_audio(
        &mut self,
        chunk: AudioChunk,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        if !self.is_streaming || self.stop_flag.load(Ordering::SeqCst) {
            return Ok(());
        }

        self.chunks_fed += 1;

        // Log first chunk and periodic stats
        if self.chunks_fed == 1 {
            self.emit_debug("info", "First audio chunk received");
        }
        if self.chunks_fed.is_multiple_of(500) {
            let config = self.current_config();
            let buf_secs = self.audio_buffer.len() as f32 / SAMPLE_RATE as f32;
            self.emit_debug(
                "info",
                &format!(
                    "Buffer: {:.1}s / {:.1}s ({} chunks fed)",
                    buf_secs, config.segment_duration_secs, self.chunks_fed
                ),
            );
        }

        // Track trailing silence for pause-based splitting.
        // If this chunk is mostly silence, add its length to the counter;
        // otherwise reset to 0 (speech resumed).
        let chunk_rms = Self::segment_rms(&chunk.pcm_data);
        if chunk_rms < SILENCE_RMS_THRESHOLD {
            self.trailing_silence_samples += chunk.pcm_data.len();
        } else {
            self.trailing_silence_samples = 0;
        }

        self.audio_buffer.extend_from_slice(&chunk.pcm_data);

        // Dynamic threshold from current config (picks up live setting changes)
        let config = self.current_config();
        let threshold = (SAMPLE_RATE as f32 * config.segment_duration_secs) as usize;

        // Pause-based split: if we've accumulated at least 0.5s of speech
        // AND trailing silence exceeds 2 seconds, send the speech portion
        // now instead of waiting for the full segment_duration.
        let pause_samples = (SAMPLE_RATE as usize) * 2; // 2 seconds
        let min_speech = (SAMPLE_RATE as usize) / 2; // 0.5 seconds minimum
        let speech_len = self.audio_buffer.len().saturating_sub(self.trailing_silence_samples);

        let should_send = if self.trailing_silence_samples >= pause_samples && speech_len >= min_speech {
            true // Pause detected — send speech portion
        } else {
            self.audio_buffer.len() >= threshold // Normal: buffer full
        };

        if should_send {
            self.segment_counter += 1;
            // Trim trailing silence from the segment to send cleaner audio
            let full_buffer = std::mem::take(&mut self.audio_buffer);
            let segment = if self.trailing_silence_samples > 0 && self.trailing_silence_samples < full_buffer.len() {
                full_buffer[..full_buffer.len() - self.trailing_silence_samples].to_vec()
            } else {
                full_buffer
            };
            self.trailing_silence_samples = 0;
            let timestamp_ms = self
                .start_time
                .map(|t| t.elapsed().as_millis() as u64)
                .unwrap_or(chunk.timestamp_ms);

            // Silence detection on the full segment
            let rms = Self::segment_rms(&segment);

            if rms < SILENCE_RMS_THRESHOLD {
                self.emit_debug(
                    "info",
                    &format!(
                        "Silent segment #{} (rms={:.1}), skipping API call",
                        self.segment_counter, rms
                    ),
                );
                if let Some(ref tx) = self.accumulator_tx {
                    let _ = tx.send(AccumulatorMsg::Silence).await;
                }
                return Ok(());
            }

            self.emit_debug(
                "info",
                &format!(
                    "Speech segment #{} (rms={:.1}), sending {:.1}s to API",
                    self.segment_counter,
                    rms,
                    segment.len() as f32 / SAMPLE_RATE as f32
                ),
            );

            // Spawn the API call — result flows to the accumulator
            let api_key = self.api_key.clone();
            let acc_tx = self.accumulator_tx.as_ref().unwrap().clone();
            let app_handle = self.app_handle.clone();

            tokio::spawn(async move {
                let text =
                    Self::call_api(&api_key, &config, segment, app_handle.as_ref()).await;

                match text {
                    Some(t) if !Self::is_hallucination(&t) => {
                        let _ = acc_tx
                            .send(AccumulatorMsg::Speech {
                                text: t,
                                timestamp_ms,
                            })
                            .await;
                    }
                    Some(t) => {
                        // Hallucination detected — treat as silence
                        if let Some(ref handle) = app_handle {
                            super::emit_stt_debug(
                                handle,
                                "info",
                                "gemini",
                                &format!("Filtered hallucination: \"{}\"", t),
                            );
                        }
                        let _ = acc_tx.send(AccumulatorMsg::Silence).await;
                    }
                    None => {
                        // API error or empty result
                        let _ = acc_tx.send(AccumulatorMsg::Silence).await;
                    }
                }
            });
        }

        Ok(())
    }

    async fn stop_stream(&mut self) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        if !self.is_streaming {
            return Ok(());
        }

        self.emit_debug(
            "info",
            &format!(
                "Stopping stream — {} chunks fed, {} segments sent",
                self.chunks_fed, self.segment_counter
            ),
        );

        self.stop_flag.store(true, Ordering::SeqCst);

        // Flush remaining audio buffer (if at least 0.5s of audio)
        let min_flush_samples = (SAMPLE_RATE as f32 * 0.5) as usize;
        if self.audio_buffer.len() >= min_flush_samples {
            let segment = std::mem::take(&mut self.audio_buffer);
            let rms = Self::segment_rms(&segment);

            if rms >= SILENCE_RMS_THRESHOLD {
                self.segment_counter += 1;
                self.emit_debug(
                    "info",
                    &format!(
                        "Flushing final {:.1}s buffer (rms={:.1})",
                        segment.len() as f32 / SAMPLE_RATE as f32,
                        rms
                    ),
                );

                let timestamp_ms = self
                    .start_time
                    .map(|t| t.elapsed().as_millis() as u64)
                    .unwrap_or(0);
                let config = self.current_config();

                // Send final segment synchronously (awaited in stop_stream)
                let text = Self::call_api(
                    &self.api_key,
                    &config,
                    segment,
                    self.app_handle.as_ref(),
                )
                .await;

                if let Some(t) = text {
                    if !Self::is_hallucination(&t) {
                        if let Some(ref tx) = self.accumulator_tx {
                            let _ = tx
                                .send(AccumulatorMsg::Speech {
                                    text: t,
                                    timestamp_ms,
                                })
                                .await;
                        }
                    }
                }
            }
        }

        // Flush the accumulator (finalize any accumulated utterance)
        if let Some(ref tx) = self.accumulator_tx {
            let _ = tx.send(AccumulatorMsg::Flush).await;
        }

        // Drop channels to let the accumulator task finish
        self.accumulator_tx = None;
        self.audio_buffer.clear();
        self.is_streaming = false;
        self.result_tx = None;
        self.start_time = None;

        self.emit_debug("info", "Stream stopped");
        Ok(())
    }

    async fn test_connection(&self) -> Result<bool, Box<dyn std::error::Error + Send + Sync>> {
        if self.api_key.is_empty() {
            return Err(UserError::new("stt.keyMissing").with("provider", "Gemini").into());
        }

        log::info!("GeminiSTT: Testing connection...");

        // Test by listing models — a lightweight authenticated endpoint
        let client = crate::net::client();
        let response = client
            .get("https://generativelanguage.googleapis.com/v1beta/models")
            .header("x-goog-api-key", &self.api_key)
            .send()
            .await?;

        let success = response.status().is_success();
        if success {
            log::info!("GeminiSTT: Connection test passed");
        } else {
            log::warn!(
                "GeminiSTT: Connection test failed with status {}",
                response.status()
            );
        }

        Ok(success)
    }

    fn set_language(&mut self, language: &str) {
        self.config.language = language.to_string();
        log::info!("GeminiSTT: Language set to {}", self.config.language);
    }
}

/// `text` cut to at most `max` characters, ending in "..." when cut. Slicing
/// bytes would panic inside a multi-byte character (Cyrillic, CJK, accented
/// Latin) and stop the transcription.
fn preview(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let kept: String = text.chars().take(max.saturating_sub(3)).collect();
    format!("{kept}...")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_cuts_on_character_boundaries() {
        let text = format!("{}раз два три четыре пять", "a".repeat(76));
        let cut = preview(&text, 80);
        assert_eq!(cut.chars().count(), 80);
        assert!(cut.ends_with("..."));
        assert_eq!(preview("short", 80), "short");
    }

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
    fn a_side_language_beats_the_shared_config() {
        let shared = Arc::new(RwLock::new(GeminiSttConfig { language: "en-US".into(), ..GeminiSttConfig::default() }));
        let mut p = GeminiSTT::new();
        p.pin_language("es-ES");
        p.set_shared_config(shared.clone());
        assert_eq!(p.current_config().language, "es-ES");
    }
}
