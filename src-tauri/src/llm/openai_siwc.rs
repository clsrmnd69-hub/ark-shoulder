//! "Sign in with ChatGPT" with ChatGPT plan usage: the official OpenAI flow
//! for open-source apps that run on the user's own PC.
//!
//! What this module does, and the rules of the Sign in with ChatGPT Terms it
//! follows (read in full on 06/12/2026, version effective 04/11/2026):
//!
//! - Tokens come only from OpenAI's sign-in flow (OAuth 2 + OpenID Connect
//!   with PKCE, state and nonce on `auth.openai.com`), in the user's own
//!   browser. The app never asks for a ChatGPT password or cookie.
//! - Tokens are stored only on this PC, in the Windows Credential Manager of
//!   the signed-in Windows user (`crate::credentials`), under the user's
//!   control: "Esci" deletes them. No server of ours ever sees them.
//! - Every request is for the signed-in user only, from this PC, for this
//!   app. No proxy, no pooling, no sharing of the plan between people.
//! - The sign-in page shows our own app name (`AGENT_NAME_HINT`).
//! - When the plan's usage is used up (HTTP 429) the user is told so, in
//!   Italian, and offered an OpenAI API key instead. Nothing is retried in a
//!   loop to get around the limit.
//!
//! The wire details (endpoint paths, parameter names, scope strings) are kept
//! together in the `wire` module below so they can be checked against the
//! current OpenAI documentation in one place.

use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::Mutex as TokioMutex;

use super::provider::{
    cancellable, check_cancelled, emit_end_with_stats, emit_error, emit_token, is_cancelled, CompletionStats,
    GenerationParams, LLMError, LLMMessage, LLMProvider, ModelInfo, TokenSink,
};
use super::stream_parser::{LineBuffer, SSEParser};
use crate::credentials::CredentialManager;
use crate::user_error::UserError;

/// Endpoint paths, parameter names and scope strings of the OpenAI flow.
/// Checked on 2026-12-08 against developers.openai.com/siwc/token-sharing-open-source
/// (pages sign-in, token-reference, profiles-and-sessions):
/// keep this block in step with it when OpenAI changes the preview.
pub mod wire {
    /// OpenID Connect issuer (the `iss` of the ID token).
    pub const ISSUER: &str = "https://auth.openai.com";
    /// Authorization endpoint (opened in the user's browser).
    pub const AUTHORIZE_URL: &str = "https://auth.openai.com/api/accounts/authorize";
    /// Token endpoint (code exchange and refresh).
    pub const TOKEN_URL: &str = "https://auth.openai.com/api/accounts/oauth/token";
    /// Responses API base used with the plan's bearer token.
    pub const API_BASE: &str = "https://api.openai.com/v1";
    /// Identity scopes plus the scope that lets this app spend the user's plan.
    pub const SCOPE: &str = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
    /// The resource the tokens are for: sent with the authorization, the code exchange and the refresh.
    pub const RESOURCE: &str = "https://api.openai.com/v1";
    /// The client id of a first registration; OpenAI answers with the issued one. Never stored.
    pub const DYNAMIC_CLIENT_ID: &str = "dynamic_agent_client";
    /// The scope without which the plan cannot be used (Free accounts can sign in but not spend).
    pub const PLAN_SCOPE: &str = "chatgpt.tokens.use.direct";
    /// Stable, opaque id of this installation, chosen before the first sign-in.
    pub const HOST_ID_PARAM: &str = "ext_agent_host_id";
    /// The app name OpenAI shows on the consent page.
    pub const AGENT_NAME_PARAM: &str = "agent_name_hint";
    /// Path of the loopback callback on 127.0.0.1.
    pub const CALLBACK_PATH: &str = "/auth/callback";
    /// The error code of a 429 when the plan's usage is used up.
    pub const QUOTA_ERROR_CODE: &str = "subscription_sharing_usage_limit_exceeded";
}

/// The app name shown on OpenAI's consent page.
pub const AGENT_NAME_HINT: &str = "ARK Shoulder";

/// Prefix of every credential this module stores. The window's key commands
/// can neither read nor write these (`CredentialManager::is_backend_only`).
pub const CRED_PREFIX: &str = "openai_siwc";

const CRED_CLIENT_ID: &str = "openai_siwc.client_id";
const CRED_HOST_ID: &str = "openai_siwc.host_id";
const CRED_ACCOUNT: &str = "openai_siwc.account";
const CRED_EXPIRES: &str = "openai_siwc.expires_at";
const CRED_ACCESS: &str = "openai_siwc.access";
const CRED_REFRESH: &str = "openai_siwc.refresh";

/// A Windows credential holds at most 2560 bytes: longer tokens are split.
const CHUNK: usize = 2000;
const MAX_CHUNKS: usize = 16;

/// How long the browser sign-in may take before the app stops waiting.
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(900);
/// How long, after that, the local port still answers a late browser with a
/// plain page instead of leaving it on "site can't be reached".
const LATE_ANSWER_TIME: Duration = Duration::from_secs(1800);
/// Refresh the access token this many seconds before it expires.
const REFRESH_MARGIN_SECS: u64 = 120;

/// The sign-in state the settings screen shows.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SiwcStatus {
    pub signed_in: bool,
    /// The email of the ChatGPT account, when OpenAI sent one.
    pub account: Option<String>,
}

// ---------------------------------------------------------------- storage

fn creds() -> CredentialManager {
    CredentialManager::new()
}

fn read(name: &str) -> Option<String> {
    creds().get_key(name).ok().flatten().filter(|v| !v.is_empty())
}

fn write(name: &str, value: &str) -> Result<(), UserError> {
    creds().store_key(name, value).map_err(|e| UserError::because("siwc.storeFailed", e))
}

fn delete(name: &str) {
    let _ = creds().delete_key(name);
}

/// Stores a long secret split in chunks: `<base>.count` and `<base>.0..n`.
fn write_chunked(base: &str, value: &str) -> Result<(), UserError> {
    let bytes = value.as_bytes();
    let parts: Vec<&[u8]> = bytes.chunks(CHUNK).collect();
    if parts.len() > MAX_CHUNKS {
        return Err(UserError::because("siwc.storeFailed", "token too long"));
    }
    delete_chunked(base);
    for (i, part) in parts.iter().enumerate() {
        // Tokens are ASCII (JWT or opaque), so a byte split never cuts a character.
        let text = std::str::from_utf8(part).map_err(|e| UserError::because("siwc.storeFailed", e))?;
        write(&format!("{base}.{i}"), text)?;
    }
    write(&format!("{base}.count"), &parts.len().to_string())
}

fn read_chunked(base: &str) -> Option<String> {
    let count: usize = read(&format!("{base}.count"))?.parse().ok()?;
    if count == 0 || count > MAX_CHUNKS {
        return None;
    }
    let mut out = String::new();
    for i in 0..count {
        out.push_str(&read(&format!("{base}.{i}"))?);
    }
    Some(out)
}

fn delete_chunked(base: &str) {
    let count: usize = read(&format!("{base}.count")).and_then(|c| c.parse().ok()).unwrap_or(MAX_CHUNKS);
    for i in 0..count.min(MAX_CHUNKS) {
        delete(&format!("{base}.{i}"));
    }
    delete(&format!("{base}.count"));
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// The opaque id of this installation (`urn:uuid:<v4>`), created once and
/// kept. It identifies the PC to OpenAI, never the person: no email, no name.
fn host_id() -> Result<String, UserError> {
    if let Some(id) = read(CRED_HOST_ID) {
        return Ok(id);
    }
    let id = format!("urn:uuid:{}", uuid::Uuid::new_v4());
    write(CRED_HOST_ID, &id)?;
    Ok(id)
}

/// Current sign-in state.
pub fn status() -> SiwcStatus {
    let signed_in = read_chunked(CRED_REFRESH).is_some() || read_chunked(CRED_ACCESS).is_some();
    SiwcStatus { signed_in, account: if signed_in { read(CRED_ACCOUNT) } else { None } }
}

/// Signs out: deletes every token from this PC. The client registration and
/// the installation id stay, so signing in again shows the same app.
pub fn sign_out() {
    delete_chunked(CRED_ACCESS);
    delete_chunked(CRED_REFRESH);
    delete(CRED_EXPIRES);
    delete(CRED_ACCOUNT);
}

// ---------------------------------------------------------------- PKCE

fn random_b64(uuids: usize) -> String {
    let mut bytes = Vec::with_capacity(uuids * 16);
    for _ in 0..uuids {
        bytes.extend_from_slice(uuid::Uuid::new_v4().as_bytes());
    }
    URL_SAFE_NO_PAD.encode(bytes)
}

/// PKCE verifier (43+ characters) and its S256 challenge.
fn pkce_pair() -> (String, String) {
    let verifier = random_b64(3);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

/// Compares two secrets without stopping at the first different byte.
fn same_secret(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// The authorization URL opened in the browser.
fn authorize_url(
    redirect_uri: &str,
    state: &str,
    nonce: &str,
    challenge: &str,
    host_id: &str,
    client_id: Option<&str>,
) -> String {
    let mut url = url::Url::parse(wire::AUTHORIZE_URL).expect("a valid authorize URL");
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("response_type", "code");
        // A first registration asks with the dynamic client id and names the app; a later sign-in
        // uses the issued id and leaves the name out.
        q.append_pair("client_id", client_id.unwrap_or(wire::DYNAMIC_CLIENT_ID));
        if client_id.is_none() {
            q.append_pair(wire::AGENT_NAME_PARAM, AGENT_NAME_HINT);
        }
        q.append_pair("redirect_uri", redirect_uri);
        q.append_pair("scope", wire::SCOPE);
        q.append_pair("resource", wire::RESOURCE);
        q.append_pair("state", state);
        q.append_pair("nonce", nonce);
        q.append_pair("code_challenge", challenge);
        q.append_pair("code_challenge_method", "S256");
        q.append_pair(wire::HOST_ID_PARAM, host_id);
    }
    url.into()
}

// ---------------------------------------------------------------- loopback callback

/// What the browser brought back to 127.0.0.1.
#[derive(Debug, Default, PartialEq)]
struct Callback {
    code: Option<String>,
    state: Option<String>,
    client_id: Option<String>,
    error: Option<String>,
}

/// Parses the request line `GET /auth/callback?... HTTP/1.1`. Anything that
/// is not a GET on the callback path is `None` (answered 404 and ignored).
fn parse_request_line(line: &str) -> Option<Callback> {
    let mut parts = line.split_whitespace();
    if parts.next()? != "GET" {
        return None;
    }
    let target = parts.next()?;
    let url = url::Url::parse(&format!("http://127.0.0.1{target}")).ok()?;
    if url.path() != wire::CALLBACK_PATH {
        return None;
    }
    let mut cb = Callback::default();
    for (k, v) in url.query_pairs() {
        match k.as_ref() {
            "code" => cb.code = Some(v.into_owned()),
            "state" => cb.state = Some(v.into_owned()),
            "client_id" => cb.client_id = Some(v.into_owned()),
            "error" => cb.error = Some(v.into_owned()),
            _ => {}
        }
    }
    Some(cb)
}

const PAGE_OK: &str = "<!doctype html><html lang=\"it\"><meta charset=\"utf-8\"><title>ARK Shoulder</title>\
<body style=\"background:#000;color:#eee;font-family:Segoe UI,sans-serif;display:grid;place-items:center;height:100vh;margin:0\">\
<div style=\"text-align:center\"><p style=\"font-size:20px\">Accesso completato.</p>\
<p style=\"color:#999\">Puoi chiudere questa scheda e tornare ad ARK Shoulder.</p></div></body></html>";

const PAGE_FAIL: &str = "<!doctype html><html lang=\"it\"><meta charset=\"utf-8\"><title>ARK Shoulder</title>\
<body style=\"background:#000;color:#eee;font-family:Segoe UI,sans-serif;display:grid;place-items:center;height:100vh;margin:0\">\
<div style=\"text-align:center\"><p style=\"font-size:20px\">Accesso non riuscito.</p>\
<p style=\"color:#999\">Torna ad ARK Shoulder e riprova.</p></div></body></html>";

const PAGE_EXPIRED: &str = "<!doctype html><html lang=\"it\"><meta charset=\"utf-8\"><title>ARK Shoulder</title>\
<body style=\"background:#000;color:#eee;font-family:Segoe UI,sans-serif;display:grid;place-items:center;height:100vh;margin:0\">\
<div style=\"text-align:center\"><p style=\"font-size:20px\">Il tempo per l'accesso è scaduto.</p>\
<p style=\"color:#999\">Niente di grave. Chiudi questa scheda, torna ad ARK Shoulder e premi di nuovo «Accedi con ChatGPT».</p></div></body></html>";

async fn respond(stream: &mut tokio::net::TcpStream, status: &str, body: &str) {
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(resp.as_bytes()).await;
    let _ = stream.shutdown().await;
}

/// After the wait has run out: keeps the port a while longer and tells a
/// browser that comes back late, in plain words, to start again from the app.
/// The sign-in itself is over: no code is read or used here.
async fn answer_late(listener: TcpListener) {
    let deadline = Instant::now() + LATE_ANSWER_TIME;
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return;
        }
        let accepted = tokio::time::timeout(left, listener.accept()).await;
        let Ok(Ok((mut stream, peer))) = accepted else {
            return;
        };
        if !peer.ip().is_loopback() {
            continue;
        }
        let mut buf = vec![0u8; 8192];
        let n = match tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf)).await {
            Ok(Ok(n)) => n,
            _ => continue,
        };
        let head = String::from_utf8_lossy(&buf[..n]);
        let line = head.lines().next().unwrap_or("");
        if parse_request_line(line).is_some() {
            respond(&mut stream, "200 OK", PAGE_EXPIRED).await;
        } else {
            respond(&mut stream, "404 Not Found", "").await;
        }
    }
}

/// Waits for the browser to come back with the matching `state`.
async fn wait_for_callback(listener: TcpListener, expected_state: &str) -> Result<Callback, UserError> {
    let deadline = Instant::now() + SIGN_IN_TIMEOUT;
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            tokio::spawn(answer_late(listener));
            return Err(UserError::new("siwc.timeout"));
        }
        let accepted = tokio::time::timeout(left, listener.accept()).await;
        let (mut stream, peer) = match accepted {
            Err(_) => {
                tokio::spawn(answer_late(listener));
                return Err(UserError::new("siwc.timeout"));
            }
            Ok(Err(e)) => return Err(UserError::because("siwc.failed", e)),
            Ok(Ok(pair)) => pair,
        };
        if !peer.ip().is_loopback() {
            continue;
        }
        let mut buf = vec![0u8; 8192];
        let n = match tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf)).await {
            Ok(Ok(n)) => n,
            _ => continue,
        };
        let head = String::from_utf8_lossy(&buf[..n]);
        let line = head.lines().next().unwrap_or("");
        let Some(cb) = parse_request_line(line) else {
            respond(&mut stream, "404 Not Found", "").await;
            continue;
        };
        let state_ok = cb.state.as_deref().is_some_and(|s| same_secret(s, expected_state));
        if !state_ok {
            // Not our sign-in (or forged): refuse and keep waiting for the real one.
            respond(&mut stream, "400 Bad Request", PAGE_FAIL).await;
            continue;
        }
        if cb.error.is_some() || cb.code.is_none() {
            respond(&mut stream, "200 OK", PAGE_FAIL).await;
            return Err(UserError::new("siwc.denied"));
        }
        respond(&mut stream, "200 OK", PAGE_OK).await;
        return Ok(cb);
    }
}

// ---------------------------------------------------------------- tokens

#[derive(Debug, Deserialize)]
struct TokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    id_token: Option<String>,
    #[serde(default)]
    expires_in: Option<u64>,
    #[serde(default)]
    scope: Option<String>,
}

/// The claims of the ID token this app checks.
#[derive(Debug, Deserialize)]
struct IdClaims {
    iss: String,
    aud: Value,
    exp: u64,
    #[serde(default)]
    nonce: Option<String>,
    #[serde(default)]
    email: Option<String>,
}

/// Checks the ID token's issuer, audience, nonce and expiry. The token comes
/// straight from the token endpoint over TLS, so (OpenID Connect Core 1.0,
/// §3.1.3.7) the TLS check of `auth.openai.com` stands in for the signature.
fn check_id_token(id_token: &str, client_id: &str, nonce: &str) -> Result<IdClaims, UserError> {
    let payload = id_token.split('.').nth(1).ok_or_else(|| UserError::because("siwc.failed", "bad id token"))?;
    let bytes = URL_SAFE_NO_PAD
        .decode(payload.trim_end_matches('='))
        .map_err(|e| UserError::because("siwc.failed", e))?;
    let claims: IdClaims = serde_json::from_slice(&bytes).map_err(|e| UserError::because("siwc.failed", e))?;
    if claims.iss.trim_end_matches('/') != wire::ISSUER {
        return Err(UserError::because("siwc.failed", "id token issuer"));
    }
    let aud_ok = match &claims.aud {
        Value::String(a) => a == client_id,
        Value::Array(list) => list.iter().any(|a| a.as_str() == Some(client_id)),
        _ => false,
    };
    if !aud_ok {
        return Err(UserError::because("siwc.failed", "id token audience"));
    }
    if !claims.nonce.as_deref().is_some_and(|n| same_secret(n, nonce)) {
        return Err(UserError::because("siwc.failed", "id token nonce"));
    }
    if claims.exp + 60 < now_secs() {
        return Err(UserError::because("siwc.failed", "id token expired"));
    }
    Ok(claims)
}

fn save_tokens(tokens: &TokenResponse) -> Result<(), UserError> {
    write_chunked(CRED_ACCESS, &tokens.access_token)?;
    if let Some(refresh) = tokens.refresh_token.as_deref().filter(|r| !r.is_empty()) {
        write_chunked(CRED_REFRESH, refresh)?;
    }
    let expires_at = now_secs() + tokens.expires_in.unwrap_or(3600);
    write(CRED_EXPIRES, &expires_at.to_string())
}

async fn post_token(form: &[(&str, &str)]) -> Result<TokenResponse, UserError> {
    let resp = crate::net::client()
        .post(wire::TOKEN_URL)
        .header("Accept", "application/json")
        .form(form)
        .send()
        .await
        .map_err(|e| UserError::because("siwc.failed", super::provider::error_text(&e)))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        // Never log the body: it can echo the code or a token.
        if status.as_u16() == 400 || status.as_u16() == 401 {
            return Err(UserError::new("siwc.signInAgain"));
        }
        return Err(UserError::because("siwc.failed", format!("token endpoint {status}")));
    }
    serde_json::from_str(&text).map_err(|e| UserError::because("siwc.failed", e))
}

/// Event the window listens to while the sign-in waits: the full link to show
/// (with "Copia link") and whether the browser really opened it.
pub const LOGIN_LINK_EVENT: &str = "siwc_login_link";

/// Payload of [`LOGIN_LINK_EVENT`].
#[derive(Debug, Clone, Serialize)]
pub struct LoginLink {
    pub url: String,
    /// `false` when Windows refused to open the browser: the window then says
    /// to copy the link by hand.
    pub opened: bool,
}

/// The issued client id of a sign-in: the one the callback brings on a first registration, the
/// saved one on a later sign-in. A callback naming another client than the saved one is refused, and
/// the dynamic id is never taken as issued (OpenAI: a registration without an issued id is incomplete).
fn issued_client_id(from_callback: Option<&str>, known: Option<&str>) -> Result<String, UserError> {
    let from_callback = from_callback.filter(|id| !id.is_empty());
    match (from_callback, known) {
        (Some(id), _) if id == wire::DYNAMIC_CLIENT_ID => Err(UserError::because("siwc.failed", "no client id")),
        (Some(id), Some(saved)) if id != saved => Err(UserError::because("siwc.failed", "client id mismatch")),
        (Some(id), _) => Ok(id.to_string()),
        (None, Some(saved)) => Ok(saved.to_string()),
        (None, None) => Err(UserError::because("siwc.failed", "no client id")),
    }
}

/// "Annulla" while the browser sign-in waits: wakes the waiting sign-in.
fn cancel_signal() -> &'static tokio::sync::Notify {
    static CANCEL: OnceLock<tokio::sync::Notify> = OnceLock::new();
    CANCEL.get_or_init(tokio::sync::Notify::new)
}

/// The whole browser sign-in. Returns the new state. `on_link` receives the
/// sign-in link and whether the browser opened it, before the wait starts.
pub async fn sign_in(on_link: impl FnOnce(LoginLink)) -> Result<SiwcStatus, UserError> {
    // Registered before anything else, so an "Annulla" pressed at once is not lost.
    let cancelled = cancel_signal().notified();
    let host = host_id()?;
    let known_client = read(CRED_CLIENT_ID);
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| UserError::because("siwc.failed", e))?;
    let port = listener.local_addr().map_err(|e| UserError::because("siwc.failed", e))?.port();
    let redirect_uri = format!("http://127.0.0.1:{port}{}", wire::CALLBACK_PATH);
    let (verifier, challenge) = pkce_pair();
    let state = random_b64(2);
    let nonce = random_b64(2);
    let url = authorize_url(&redirect_uri, &state, &nonce, &challenge, &host, known_client.as_deref());
    // The browser not opening is not the end: the window shows the link to copy.
    let opened = match crate::open_url::open_https(&url, "siwc.openBrowserFailed") {
        Ok(()) => true,
        Err(e) => {
            log::warn!("sign in with ChatGPT: the browser did not open ({e:?}); the link is shown to copy");
            false
        }
    };
    on_link(LoginLink { url, opened });

    let cb = tokio::select! {
        cb = wait_for_callback(listener, &state) => cb?,
        _ = cancelled => return Err(UserError::new("siwc.cancelled")),
    };
    let client_id = issued_client_id(cb.client_id.as_deref(), known_client.as_deref())?;
    let code = cb.code.unwrap_or_default();
    let tokens = post_token(&[
        ("grant_type", "authorization_code"),
        ("code", &code),
        ("redirect_uri", &redirect_uri),
        ("client_id", &client_id),
        ("code_verifier", &verifier),
        ("resource", wire::RESOURCE),
    ])
    .await?;
    if let Some(scope) = tokens.scope.as_deref() {
        if !scope.split_whitespace().any(|s| s == wire::PLAN_SCOPE) {
            return Err(UserError::new("siwc.planNotEligible"));
        }
    }
    let id_token = tokens.id_token.as_deref().ok_or_else(|| UserError::because("siwc.failed", "no id token"))?;
    let claims = check_id_token(id_token, &client_id, &nonce)?;
    write(CRED_CLIENT_ID, &client_id)?;
    save_tokens(&tokens)?;
    match claims.email.as_deref() {
        Some(email) if !email.is_empty() => write(CRED_ACCOUNT, email)?,
        _ => delete(CRED_ACCOUNT),
    }
    Ok(status())
}

fn refresh_lock() -> &'static TokioMutex<()> {
    static LOCK: OnceLock<TokioMutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| TokioMutex::new(()))
}

/// A valid access token: the stored one, or a fresh one when it is about to
/// expire (or `force`). One refresh at a time.
async fn access_token(force: bool) -> Result<String, UserError> {
    let _guard = refresh_lock().lock().await;
    let expires_at: u64 = read(CRED_EXPIRES).and_then(|e| e.parse().ok()).unwrap_or(0);
    if !force && expires_at > now_secs() + REFRESH_MARGIN_SECS {
        if let Some(token) = read_chunked(CRED_ACCESS) {
            return Ok(token);
        }
    }
    let refresh = read_chunked(CRED_REFRESH).ok_or_else(|| UserError::new("siwc.notSignedIn"))?;
    let client_id = read(CRED_CLIENT_ID).ok_or_else(|| UserError::new("siwc.notSignedIn"))?;
    let tokens = post_token(&[
        ("grant_type", "refresh_token"),
        ("refresh_token", &refresh),
        ("client_id", &client_id),
        ("resource", wire::RESOURCE),
    ]).await;
    match tokens {
        Ok(tokens) => {
            save_tokens(&tokens)?;
            Ok(tokens.access_token)
        }
        Err(e) => {
            if e.code == "siwc.signInAgain" {
                sign_out();
            }
            Err(e)
        }
    }
}

// ---------------------------------------------------------------- provider

/// The model provider that spends the user's ChatGPT plan.
pub struct SiwcClient {
    client: reqwest::Client,
    thinking: crate::llm::thinking::ThinkingSetting,
}

impl Default for SiwcClient {
    fn default() -> Self {
        Self::new()
    }
}

/// Set once the preview has refused `reasoning`: from then on it is left out.
static REASONING_REFUSED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

impl SiwcClient {
    pub fn new() -> Self {
        Self { client: crate::net::client(), thinking: crate::llm::thinking::ThinkingSetting::Auto }
    }

    pub fn with_options(mut self, options: crate::llm::thinking::RequestOptions) -> Self {
        self.thinking = options.thinking;
        self
    }
}

/// The `reasoning.effort` to send. In a live meeting the answer is waited
/// for, so Auto means the fastest setting the model has; Low / High are the
/// user's explicit choice.
fn reasoning_effort(model: &str, setting: crate::llm::thinking::ThinkingSetting) -> &'static str {
    use crate::llm::thinking::ThinkingSetting::*;
    match setting {
        Low => "low",
        High => "high",
        Auto | Off => crate::llm::thinking::off_effort(model),
    }
}

/// A 400 that names `reasoning`: the preview does not take the field.
fn refuses_reasoning(status: u16, body: &str) -> bool {
    status == 400 && body.to_ascii_lowercase().contains("reasoning")
}

/// The account's catalog. The documented shape is `slug` + `display_name` +
/// `visibility` (only "list" entries are offered); the plain `/v1/models`
/// shape (`id`) is read too. Top level `data` or `models`.
fn parse_models(body: &Value) -> Vec<ModelInfo> {
    let list = body
        .get("data")
        .or_else(|| body.get("models"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    list.iter()
        .filter(|m| m.get("visibility").and_then(Value::as_str).map_or(true, |v| v == "list"))
        .filter_map(|m| {
            let id = m.get("slug").or_else(|| m.get("id")).and_then(Value::as_str)?.trim();
            if id.is_empty() {
                return None;
            }
            let name = m
                .get("display_name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|n| !n.is_empty())
                .unwrap_or(id);
            Some(ModelInfo {
                id: id.to_string(),
                name: name.to_string(),
                provider: "chatgpt_plan".to_string(),
                context_window: None,
            })
        })
        .collect()
}

/// The Responses API body. The preview refuses `temperature`,
/// `max_output_tokens` and `previous_response_id`, so none are sent; the
/// answer length is steered by the instructions.
fn responses_body(messages: &[LLMMessage], model: &str) -> Value {
    let instructions: Vec<&str> =
        messages.iter().filter(|m| m.role == "system").map(|m| m.content.as_str()).collect();
    let input: Vec<Value> = messages
        .iter()
        .filter(|m| m.role != "system")
        .map(|m| {
            let role = if m.role == "assistant" { "assistant" } else { "user" };
            json!({ "role": role, "content": m.content })
        })
        .collect();
    let mut body = json!({ "model": model, "input": input, "stream": true, "store": false });
    if !instructions.is_empty() {
        body["instructions"] = Value::String(instructions.join("\n\n"));
    }
    body
}

/// What an HTTP error of the plan means for the user.
fn error_for_status(status: u16, body: &str) -> UserError {
    match status {
        // Usage used up (the documented code, or any other 429 of the plan).
        // Never retried: the user decides (wait for the reset, or use an API key).
        429 => {
            let _ = body.contains(wire::QUOTA_ERROR_CODE);
            UserError::new("siwc.quotaExceeded")
        }
        401 => UserError::new("siwc.signInAgain"),
        403 => UserError::new("siwc.planNotEligible"),
        _ => UserError::because("siwc.requestFailed", format!("HTTP {status}")),
    }
}

/// One SSE event of the Responses stream.
enum Event {
    Delta(String),
    Done(Option<(u64, u64)>),
    Failed(String),
    Other,
}

fn read_event(data: &Value) -> Event {
    match data.get("type").and_then(Value::as_str).unwrap_or("") {
        "response.output_text.delta" => Event::Delta(data.get("delta").and_then(Value::as_str).unwrap_or("").to_string()),
        "response.completed" => {
            let usage = data.pointer("/response/usage");
            let n = |k: &str| usage.and_then(|u| u.get(k)).and_then(Value::as_u64);
            Event::Done(n("input_tokens").zip(n("output_tokens")))
        }
        "response.failed" | "response.incomplete" => Event::Failed(
            data.pointer("/response/error/code")
                .or_else(|| data.pointer("/response/error/message"))
                .and_then(Value::as_str)
                .unwrap_or("response failed")
                .to_string(),
        ),
        "error" => Event::Failed(
            data.get("code").or_else(|| data.get("message")).and_then(Value::as_str).unwrap_or("error").to_string(),
        ),
        _ => Event::Other,
    }
}

fn llm_error(e: UserError) -> LLMError {
    match e.code.as_str() {
        "siwc.signInAgain" | "siwc.notSignedIn" => LLMError::AuthError(e.message),
        _ => LLMError::ProviderError(e.message),
    }
}

impl SiwcClient {
    async fn send(&self, body: &mut Value, params: &GenerationParams) -> Result<reqwest::Response, LLMError> {
        let mut forced = false;
        loop {
            let token = access_token(forced).await.map_err(llm_error)?;
            let request = self
                .client
                .post(format!("{}/responses", wire::API_BASE))
                .bearer_auth(token)
                .header("Content-Type", "application/json")
                .header("Accept", "text/event-stream")
                .json(&*body)
                .send();
            let resp = cancellable(params, request).await?.map_err(|e| {
                if is_cancelled(params) {
                    LLMError::Cancelled
                } else {
                    LLMError::HttpError(e)
                }
            })?;
            let status = resp.status().as_u16();
            if status == 401 && !forced {
                // The token may have been revoked or rotated: one refresh, one retry.
                forced = true;
                continue;
            }
            if !resp.status().is_success() {
                let text = resp.text().await.unwrap_or_default();
                if body.get("reasoning").is_some() && refuses_reasoning(status, &text) {
                    // Never lose the answer over a speed hint: drop it and ask again.
                    // Logged once: from here on the model thinks at its own default, so answers may come slower.
                    if !REASONING_REFUSED.swap(true, std::sync::atomic::Ordering::Relaxed) {
                        log::warn!(
                            "ChatGPT plan: model {:?} refused reasoning {} (HTTP {status}); the field is left out until the app restarts, answers may be slower",
                            body.get("model").and_then(Value::as_str).unwrap_or("?"),
                            body.get("reasoning").map(Value::to_string).unwrap_or_default()
                        );
                    }
                    if let Some(map) = body.as_object_mut() {
                        map.remove("reasoning");
                    }
                    continue;
                }
                return Err(llm_error(error_for_status(status, &text)));
            }
            return Ok(resp);
        }
    }
}

#[async_trait::async_trait]
impl LLMProvider for SiwcClient {
    fn provider_name(&self) -> &str {
        "chatgpt_plan"
    }

    async fn list_models(&self) -> Result<Vec<ModelInfo>, LLMError> {
        let token = access_token(false).await.map_err(llm_error)?;
        let resp = self.client.get(format!("{}/models", wire::API_BASE)).bearer_auth(token).send().await?;
        let status = resp.status().as_u16();
        if !resp.status().is_success() {
            let text = resp.text().await.unwrap_or_default();
            return Err(llm_error(error_for_status(status, &text)));
        }
        let body: Value = resp.json().await?;
        Ok(parse_models(&body))
    }

    async fn test_connection(&self) -> Result<bool, LLMError> {
        // Let the reason through (not signed in, plan not eligible...), not just "false".
        self.list_models().await.map(|_| true)
    }

    async fn stream_completion(
        &self,
        messages: Vec<LLMMessage>,
        model: &str,
        params: GenerationParams,
        app_handle: tauri::AppHandle,
        sink: Option<TokenSink>,
    ) -> Result<CompletionStats, LLMError> {
        let start = Instant::now();
        let mut body = responses_body(&messages, model);
        let effort = reasoning_effort(model, crate::llm::thinking::resolve(&params, self.thinking));
        if !REASONING_REFUSED.load(std::sync::atomic::Ordering::Relaxed) {
            body["reasoning"] = json!({ "effort": effort });
        }
        let response = match self.send(&mut body, &params).await {
            Ok(r) => r,
            Err(e) => {
                if !matches!(e, LLMError::Cancelled) {
                    emit_error(&app_handle, &params, &plain(&e));
                }
                return Err(e);
            }
        };

        let mut stream = response.bytes_stream();
        let mut lines = LineBuffer::new();
        let mut tokens: u64 = 0;
        let mut usage: Option<(u64, u64)> = None;
        let handle = |data: &Value, tokens: &mut u64, usage: &mut Option<(u64, u64)>| -> Result<(), LLMError> {
            match read_event(data) {
                Event::Delta(text) if !text.is_empty() => {
                    *tokens += 1;
                    check_cancelled(&params)?;
                    emit_token(&app_handle, &params, &text, sink.as_ref());
                }
                Event::Done(u) => *usage = u,
                Event::Failed(code) => {
                    let e = if code == wire::QUOTA_ERROR_CODE {
                        UserError::new("siwc.quotaExceeded")
                    } else {
                        UserError::because("siwc.requestFailed", code)
                    };
                    emit_error(&app_handle, &params, &e.message);
                    return Err(LLMError::ProviderError(e.message));
                }
                _ => {}
            }
            Ok(())
        };

        while let Some(chunk) = cancellable(&params, stream.next()).await? {
            check_cancelled(&params)?;
            let chunk = chunk.map_err(|e| {
                if is_cancelled(&params) {
                    LLMError::Cancelled
                } else {
                    LLMError::HttpError(e)
                }
            })?;
            for line in lines.push(&String::from_utf8_lossy(&chunk)) {
                for data in SSEParser::parse_chunk(&line).into_iter().flatten() {
                    handle(&data, &mut tokens, &mut usage)?;
                }
            }
        }
        if let Some(rest) = lines.flush() {
            for data in SSEParser::parse_chunk(&rest).into_iter().flatten() {
                handle(&data, &mut tokens, &mut usage)?;
            }
        }

        let (prompt_tokens, completion_tokens) = usage.unwrap_or((0, tokens));
        let stats = CompletionStats {
            prompt_tokens,
            completion_tokens,
            total_tokens: prompt_tokens + completion_tokens,
            latency_ms: start.elapsed().as_millis() as u64,
            ..Default::default()
        };
        check_cancelled(&params)?;
        emit_end_with_stats(&app_handle, &params, &stats);
        Ok(stats)
    }
}

/// The user-facing text of an error (without the "Provider error:" prefix).
fn plain(e: &LLMError) -> String {
    match e {
        LLMError::AuthError(m) | LLMError::ProviderError(m) | LLMError::NotConfigured(m) => m.clone(),
        other => other.to_string(),
    }
}

// ---------------------------------------------------------------- commands

/// Settings: is the ChatGPT plan connected, and with which account.
#[tauri::command]
pub fn siwc_status() -> SiwcStatus {
    status()
}

/// Settings: "Accedi con ChatGPT". Opens the browser and waits for the user.
#[tauri::command]
pub async fn siwc_sign_in(app: tauri::AppHandle) -> Result<SiwcStatus, UserError> {
    use tauri::Emitter;
    // The window shows this link (with "Copia link") while the sign-in waits.
    sign_in(move |link| {
        let _ = app.emit(LOGIN_LINK_EVENT, link);
    })
    .await
}

/// Settings: "Annulla" while the sign-in waits. Stops the wait and frees the port.
#[tauri::command]
pub fn siwc_cancel_sign_in() {
    cancel_signal().notify_waiters();
}

/// Settings: "Esci". Deletes the tokens from this PC.
#[tauri::command]
pub fn siwc_sign_out() -> SiwcStatus {
    sign_out();
    status()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Run by CI on the Windows runner (`--ignored`): the real sign-in link,
    /// with its real length and parameters, must be accepted by the shell.
    /// It writes the link to `SIWC_PROBE_URL_FILE` so CI can then ask
    /// auth.openai.com what it answers to it.
    #[test]
    #[ignore = "opens the default browser: run on purpose on a Windows machine"]
    fn real_sign_in_link_opens_in_the_browser() {
        let (_, challenge) = pkce_pair();
        let host = format!("urn:uuid:{}", uuid::Uuid::new_v4());
        let url = authorize_url("http://127.0.0.1:49152/auth/callback", &random_b64(2), &random_b64(2), &challenge, &host, None);
        println!("sign-in link: {} characters", url.len());
        if let Some(path) = std::env::var_os("SIWC_PROBE_URL_FILE") {
            std::fs::write(path, &url).expect("write the probe link");
        }
        let opened = crate::open_url::open_https(&url, "siwc.openBrowserFailed");
        println!("open_https: {opened:?}");
        assert!(opened.is_ok(), "the shell refused the real sign-in link: {opened:?}");
    }

    #[test]
    fn cancel_wakes_a_waiting_sign_in() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let waiting = cancel_signal().notified();
            cancel_signal().notify_waiters();
            tokio::time::timeout(Duration::from_secs(1), waiting).await.expect("Annulla must wake the wait");
        });
    }

    #[test]
    fn pkce_challenge_is_s256_of_the_verifier() {
        let (verifier, challenge) = pkce_pair();
        assert!(verifier.len() >= 43 && verifier.len() <= 128);
        assert_eq!(challenge, URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes())));
        assert_ne!(pkce_pair().0, verifier, "a new verifier each time");
    }

    #[test]
    fn authorize_url_carries_every_parameter() {
        let u = authorize_url("http://127.0.0.1:5000/auth/callback", "st", "no", "ch", "urn:uuid:x", None);
        let url = url::Url::parse(&u).unwrap();
        assert_eq!(url.host_str(), Some("auth.openai.com"));
        let q: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(q["code_challenge_method"], "S256");
        assert_eq!(url.path(), "/api/accounts/authorize");
        assert_eq!(q["agent_name_hint"], "ARK Shoulder");
        assert_eq!(q["ext_agent_host_id"], "urn:uuid:x");
        assert_eq!(q["resource"], "https://api.openai.com/v1");
        assert!(q["scope"].contains(wire::PLAN_SCOPE));
        assert!(q["scope"].split(' ').any(|s| s == "resource.invoke"));
        assert_eq!(q["client_id"], "dynamic_agent_client", "first sign-in registers the client");
        let again = authorize_url("http://127.0.0.1:5000/auth/callback", "st", "no", "ch", "urn:uuid:x", Some("app_1"));
        let q2: std::collections::HashMap<_, _> = url::Url::parse(&again).unwrap().query_pairs().into_owned().collect();
        assert_eq!(q2["client_id"], "app_1");
        assert!(!q2.contains_key("agent_name_hint"), "the name only goes with the first registration");
        assert_eq!(q2["resource"], "https://api.openai.com/v1");
    }

    #[test]
    fn the_issued_client_id_is_checked() {
        assert_eq!(issued_client_id(Some("oaiapp_1"), None).unwrap(), "oaiapp_1");
        assert_eq!(issued_client_id(None, Some("oaiapp_1")).unwrap(), "oaiapp_1");
        assert_eq!(issued_client_id(Some("oaiapp_1"), Some("oaiapp_1")).unwrap(), "oaiapp_1");
        assert!(issued_client_id(Some("oaiapp_2"), Some("oaiapp_1")).is_err());
        assert!(issued_client_id(Some("dynamic_agent_client"), None).is_err());
        assert!(issued_client_id(None, None).is_err());
        assert!(issued_client_id(Some(""), None).is_err());
        assert_eq!(wire::TOKEN_URL, "https://auth.openai.com/api/accounts/oauth/token");
    }

    #[test]
    fn callback_only_on_the_callback_path() {
        let cb = parse_request_line("GET /auth/callback?code=abc&state=s1&client_id=app_9 HTTP/1.1").unwrap();
        assert_eq!(cb.code.as_deref(), Some("abc"));
        assert_eq!(cb.state.as_deref(), Some("s1"));
        assert_eq!(cb.client_id.as_deref(), Some("app_9"));
        assert!(parse_request_line("GET /favicon.ico HTTP/1.1").is_none());
        assert!(parse_request_line("POST /auth/callback?code=x HTTP/1.1").is_none());
        assert!(parse_request_line("GET //evil.com/auth/callback?code=x HTTP/1.1").is_none());
    }

    fn id_token(claims: Value) -> String {
        format!("e30.{}.sig", URL_SAFE_NO_PAD.encode(claims.to_string()))
    }

    #[test]
    fn id_token_checks_issuer_audience_nonce_expiry() {
        let exp = now_secs() + 600;
        let good = id_token(json!({"iss":"https://auth.openai.com","aud":"app_1","exp":exp,"nonce":"n1","email":"a@b.it"}));
        assert_eq!(check_id_token(&good, "app_1", "n1").unwrap().email.as_deref(), Some("a@b.it"));
        assert!(check_id_token(&good, "app_2", "n1").is_err());
        assert!(check_id_token(&good, "app_1", "n2").is_err());
        let bad_iss = id_token(json!({"iss":"https://evil.example","aud":"app_1","exp":exp,"nonce":"n1"}));
        assert!(check_id_token(&bad_iss, "app_1", "n1").is_err());
        let old = id_token(json!({"iss":"https://auth.openai.com","aud":["app_1"],"exp":1,"nonce":"n1"}));
        assert!(check_id_token(&old, "app_1", "n1").is_err());
    }

    #[test]
    fn live_answers_ask_for_the_fastest_effort() {
        use crate::llm::thinking::ThinkingSetting::*;
        assert_eq!(reasoning_effort("gpt-6.2-sol", Auto), "none");
        assert_eq!(reasoning_effort("gpt-5.1", Off), "none");
        assert_eq!(reasoning_effort("gpt-5", Auto), "minimal");
        assert_eq!(reasoning_effort("gpt-5.1", High), "high");
        assert!(refuses_reasoning(400, r#"{"error":{"param":"reasoning.effort"}}"#));
        assert!(!refuses_reasoning(400, "bad input"));
        assert!(!refuses_reasoning(429, "reasoning"));
    }

    #[test]
    fn models_read_both_catalog_shapes() {
        let documented = json!({ "models": [
            { "slug": "gpt-6.2-sol", "display_name": "GPT-6.2 Sol", "visibility": "list" },
            { "slug": "hidden-one", "display_name": "Hidden", "visibility": "hide" },
            { "slug": "", "visibility": "list" }
        ]});
        let m = parse_models(&documented);
        assert_eq!(m.len(), 1);
        assert_eq!(m[0].id, "gpt-6.2-sol");
        assert_eq!(m[0].name, "GPT-6.2 Sol");
        let plain = json!({ "data": [{ "id": "gpt-5.1" }] });
        let m = parse_models(&plain);
        assert_eq!((m[0].id.as_str(), m[0].name.as_str()), ("gpt-5.1", "gpt-5.1"));
    }

    #[test]
    fn body_has_no_refused_parameters() {
        let msgs = vec![
            LLMMessage { role: "system".into(), content: "Rispondi in breve.".into() },
            LLMMessage { role: "user".into(), content: "Ciao".into() },
        ];
        let body = responses_body(&msgs, "m");
        assert_eq!(body["store"], false);
        assert_eq!(body["stream"], true);
        assert_eq!(body["instructions"], "Rispondi in breve.");
        for refused in ["temperature", "max_output_tokens", "previous_response_id"] {
            assert!(body.get(refused).is_none());
        }
    }

    #[test]
    fn quota_429_becomes_the_italian_quota_message() {
        let e = error_for_status(429, r#"{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}"#);
        assert_eq!(e.code, "siwc.quotaExceeded");
        assert_eq!(error_for_status(401, "").code, "siwc.signInAgain");
        assert_eq!(error_for_status(403, "").code, "siwc.planNotEligible");
    }

    #[test]
    fn stream_events_are_read() {
        assert!(matches!(read_event(&json!({"type":"response.output_text.delta","delta":"ok"})), Event::Delta(t) if t == "ok"));
        assert!(matches!(
            read_event(&json!({"type":"response.completed","response":{"usage":{"input_tokens":3,"output_tokens":5}}})),
            Event::Done(Some((3, 5)))
        ));
        assert!(matches!(read_event(&json!({"type":"error","code":"subscription_sharing_usage_limit_exceeded"})), Event::Failed(c) if c == wire::QUOTA_ERROR_CODE));
    }

    #[test]
    fn secrets_compare_whole() {
        assert!(same_secret("abc", "abc"));
        assert!(!same_secret("abc", "abd"));
        assert!(!same_secret("abc", "ab"));
    }
}
