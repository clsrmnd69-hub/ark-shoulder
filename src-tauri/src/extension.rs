//! Extension point for optional, separately built add-ons.
//!
//! The public build ships with **no** extension: `registered()` is empty and nothing in
//! the app calls out to anything. A private build may add a crate that implements
//! [`Extension`] and calls [`register`] once at startup, before the Tauri builder runs.
//!
//! Rules for any extension (enforced by review, not by the type system):
//! - it runs in-process, so it is trusted code: it must never be loaded from disk or the
//!   network at runtime (no plugin DLLs, no downloads);
//! - it receives only what it is given here: meeting text events, never audio;
//! - it must not read the ChatGPT tokens or API keys in the credential store.
//!
//! See docs/ESTENSIONI.md.

use std::sync::{Mutex, OnceLock};

/// A text event an extension may observe. Audio is never passed.
#[derive(Debug, Clone)]
pub enum ExtensionEvent {
    /// A meeting started (id chosen by the app).
    MeetingStarted { meeting_id: String },
    /// A finalized transcript line.
    TranscriptLine { meeting_id: String, speaker: String, text: String },
    /// A meeting ended; `summary` is the final summary text, when one exists.
    MeetingEnded { meeting_id: String, summary: Option<String> },
}

/// Implemented by an optional add-on built into a private build.
pub trait Extension: Send + Sync {
    /// Short stable name, shown in logs.
    fn name(&self) -> &'static str;
    /// Called for each event. Must return quickly: do slow work on your own thread.
    fn on_event(&self, event: &ExtensionEvent);
}

fn slot() -> &'static Mutex<Vec<Box<dyn Extension>>> {
    static SLOT: OnceLock<Mutex<Vec<Box<dyn Extension>>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(Vec::new()))
}

/// Registers an extension. Call once at startup. The public build never calls it.
pub fn register(ext: Box<dyn Extension>) {
    if let Ok(mut list) = slot().lock() {
        list.push(ext);
    }
}

/// Names of the registered extensions (empty in the public build).
pub fn registered() -> Vec<&'static str> {
    slot().lock().map(|list| list.iter().map(|e| e.name()).collect()).unwrap_or_default()
}

/// Delivers an event to every registered extension. A no-op in the public build.
pub fn emit(event: ExtensionEvent) {
    if let Ok(list) = slot().lock() {
        for ext in list.iter() {
            ext.on_event(&event);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    struct Counter(Arc<AtomicUsize>);
    impl Extension for Counter {
        fn name(&self) -> &'static str {
            "counter"
        }
        fn on_event(&self, _event: &ExtensionEvent) {
            self.0.fetch_add(1, Ordering::SeqCst);
        }
    }

    #[test]
    fn emit_reaches_registered_extensions() {
        let hits = Arc::new(AtomicUsize::new(0));
        register(Box::new(Counter(hits.clone())));
        emit(ExtensionEvent::MeetingStarted { meeting_id: "t".into() });
        assert!(registered().contains(&"counter"));
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }
}
