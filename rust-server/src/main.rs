use axum::{
    body::Bytes,
    extract::{ConnectInfo, DefaultBodyLimit, Request, State},
    http::{HeaderMap, Method, StatusCode},
    middleware::{self, Next},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Json, Response,
    },
    routing::{any, get, post},
    Router,
};
use futures_util::stream::{self, BoxStream, StreamExt};
use reqwest::{
    dns::{Addrs, Name, Resolve, Resolving},
    header::{HeaderValue, ACCEPT, AUTHORIZATION, CONTENT_TYPE, HOST, ORIGIN, USER_AGENT},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    convert::Infallible,
    env,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tower_http::{
    compression::{
        predicate::{DefaultPredicate, NotForContentType, Predicate},
        CompressionLayer,
    },
    services::{ServeDir, ServeFile},
};
use url::Url;

const GEMINI_INTERACTIONS_URL: &str =
    "https://generativelanguage.googleapis.com/v1beta/interactions";

const GEMINI_MODEL_MAX_LEN: usize = 87;

fn is_deprecated_gemini_model(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    lower.starts_with("gemini-1.")
        || lower.starts_with("gemini-2.0")
        || lower == "gemini-pro"
        || lower == "gemini-pro-vision"
}

fn is_valid_gemini_model_id(model: &str) -> bool {
    let clean = model.trim();
    if clean.is_empty() || clean.len() > GEMINI_MODEL_MAX_LEN {
        return false;
    }
    let lower = clean.to_ascii_lowercase();
    if !lower.starts_with("gemini-") || lower.len() <= 7 {
        return false;
    }
    if !lower[7..]
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_' || b == b'-')
    {
        return false;
    }
    !is_deprecated_gemini_model(&lower)
}

fn supports_gemini_minimal_thinking(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    lower == "gemini-helium"
        || lower.starts_with("gemini-helium-")
        || lower == "gemini-3.5-flash-lite"
        || lower.starts_with("gemini-3.5-flash-lite-")
}

fn is_gemini_xhigh_model(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    lower == "gemini-helium"
        || lower.starts_with("gemini-helium-")
        || lower == "gemini-4-neon"
        || lower.starts_with("gemini-4-neon-")
        || lower == "gemini-4-hydrogen"
        || lower.starts_with("gemini-4-hydrogen-")
}

// Interactions API deprecates temperature/top_p on Helium and Gemini 4 models.
fn is_gemini_no_sampling_override(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    lower == "gemini-helium" || lower.starts_with("gemini-helium-") || lower.starts_with("gemini-4-")
}

const ANTHROPIC_API_VERSION: &str = "2023-06-01";
const MAX_CHAT_BODY_BYTES: usize = 24 * 1024 * 1024;
const MAX_ATTACHMENTS_PER_TURN: usize = 6;
const MAX_TOTAL_ATTACHMENTS: usize = 16;
const MAX_SINGLE_ATTACHMENT_B64_BYTES: usize = 8 * 1024 * 1024;

fn resolve_server_sampler_mode(target_host: &str, explicit: Option<&str>) -> &'static str {
    match explicit.unwrap_or("auto").trim() {
        "extended" => "extended",
        "strict-openai" => "strict-openai",
        _ => match target_host {
            "api.openai.com"
            | "api.anthropic.com"
            | "api.groq.com"
            | "api.x.ai"
            | "api.deepseek.com"
            | "api.mistral.ai"
            | "api.perplexity.ai"
            | "api.cohere.ai"
            | "api.cerebras.ai"
            | "api.moonshot.ai"
            | "api.moonshot.cn"
            | "api.z.ai"
            | "generativelanguage.googleapis.com" => "strict-openai",
            _ => "extended",
        },
    }
}

fn sanitize_turn_attachments(
    raw: &[ImageAttachment],
    remaining_budget: &mut usize,
    anthropic_only: bool,
) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for att in raw {
        if out.len() >= MAX_ATTACHMENTS_PER_TURN || *remaining_budget == 0 {
            break;
        }
        let mime_raw = att.mime_type.trim().to_ascii_lowercase();
        let mime = if mime_raw == "image/jpg" {
            "image/jpeg".to_string()
        } else {
            mime_raw
        };
        let allowed = if anthropic_only {
            matches!(
                mime.as_str(),
                "image/png" | "image/jpeg" | "image/webp" | "image/gif"
            )
        } else {
            matches!(
                mime.as_str(),
                "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/avif"
            )
        };
        if !allowed {
            continue;
        }
        let data: String = att
            .data_base64
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect();
        if data.is_empty() || data.len() > MAX_SINGLE_ATTACHMENT_B64_BYTES {
            continue;
        }
        if !data
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/' || b == b'=')
        {
            continue;
        }
        out.push((mime, data));
        *remaining_budget -= 1;
    }
    out
}

const MAX_UPSTREAM_ERROR_BYTES: usize = 64 * 1024;
const MAX_UPSTREAM_JSON_BYTES: usize = 2 * 1024 * 1024;
const MAX_RUST_BLUEPRINT_BYTES: u64 = 2 * 1024 * 1024;
const MAX_SSE_BUFFER_BYTES: usize = 256 * 1024;
const UPSTREAM_GET_TIMEOUT: Duration = Duration::from_secs(15);
const UPSTREAM_CHAT_HEADER_TIMEOUT: Duration = Duration::from_secs(120);
const REQUEST_HANDLER_TIMEOUT: Duration = Duration::from_secs(250);
const UPSTREAM_STREAM_IDLE_TIMEOUT: Duration = Duration::from_secs(120);
const UPSTREAM_STREAM_MAX_DURATION: Duration = Duration::from_secs(600);
const RATE_LIMIT_WINDOW: Duration = Duration::from_secs(60);
const RATE_PRUNE_INTERVAL: Duration = Duration::from_secs(30);
const MAX_RATE_BUCKETS: usize = 4096;
const MAX_DNS_CACHE_ENTRIES: usize = 256;
const DNS_CACHE_TTL: Duration = Duration::from_secs(30);
const MAX_CONCURRENT_PROXY_REQUESTS: usize = 64;
const MAX_INFLIGHT_BODY_BYTES: usize = 64 * 1024 * 1024;
const DEFAULT_VAULT_RATE_LIMIT_MAX: usize = 30;
const MAX_MESSAGES_COUNT: usize = 2048;
const MAX_MESSAGE_CONTENT_BYTES: usize = 256 * 1024;
const MAX_API_KEY_BYTES: usize = 512;
const MAX_MODEL_NAME_BYTES: usize = 160;
const MAX_PENDING_SSE_EVENTS: usize = 128;
const MAX_SAFE_SEED: f64 = 9_007_199_254_740_991.0;
const MAX_VAULT_BYTES: usize = 32 * 1024 * 1024;
const MAX_TTS_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
const MAX_STT_AUDIO_BYTES: usize = 10 * 1024 * 1024;
const DEFAULT_VAULT_DIR: &str = ".stable-vault";

const PROD_CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; connect-src 'self' https: http://127.0.0.1:* http://localhost:*; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";

struct RateLimiter {
    buckets: HashMap<IpAddr, VecDeque<Instant>>,
    order: VecDeque<IpAddr>,
    last_prune_at: Option<Instant>,
}

impl RateLimiter {
    fn new() -> Self {
        Self {
            buckets: HashMap::new(),
            order: VecDeque::new(),
            last_prune_at: None,
        }
    }

    fn prune(&mut self, now: Instant) {
        self.buckets.retain(|_, list| {
            while let Some(&front) = list.front() {
                if now.duration_since(front) >= RATE_LIMIT_WINDOW {
                    list.pop_front();
                } else {
                    break;
                }
            }
            !list.is_empty()
        });
        let buckets = &self.buckets;
        self.order.retain(|ip| buckets.contains_key(ip));
        self.last_prune_at = Some(now);
    }

    fn check(&mut self, ip: IpAddr, now: Instant, max_requests: usize) -> bool {
        let should_prune = self.buckets.len() > 500
            && self
                .last_prune_at
                .map(|t| now.duration_since(t) >= RATE_PRUNE_INTERVAL)
                .unwrap_or(true);
        if should_prune {
            self.prune(now);
        }
        if !self.buckets.contains_key(&ip) && self.buckets.len() >= MAX_RATE_BUCKETS {
            self.prune(now);
            while self.buckets.len() >= MAX_RATE_BUCKETS {
                if let Some(evicted) = self.order.pop_front() {
                    self.buckets.remove(&evicted);
                } else {
                    break;
                }
            }
        }
        let is_new = !self.buckets.contains_key(&ip);
        let entry = self.buckets.entry(ip).or_default();
        if is_new {
            self.order.push_back(ip);
        }
        while let Some(&front) = entry.front() {
            if now.duration_since(front) >= RATE_LIMIT_WINDOW {
                entry.pop_front();
            } else {
                break;
            }
        }
        if entry.len() >= max_requests {
            return false;
        }
        entry.push_back(now);
        true
    }
}

fn clean_authority_host(raw: &str) -> String {
    raw.trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase()
}

fn canonical_dns_host(raw: &str) -> String {
    let without_zone = raw.split('%').next().unwrap_or(raw);
    clean_authority_host(without_zone)
}

fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_blocked_ipv4(v4),
        IpAddr::V6(v6) => is_blocked_ipv6(v6),
    }
}

struct DnsPinCache {
    entries: HashMap<String, (Vec<IpAddr>, Instant)>,
    order: VecDeque<String>,
    capacity: usize,
}

impl DnsPinCache {
    fn new(capacity: usize) -> Self {
        Self {
            entries: HashMap::new(),
            order: VecDeque::new(),
            capacity: capacity.max(1),
        }
    }

    fn prune_expired(&mut self, now: Instant) {
        self.entries.retain(|_, (_, expires_at)| now < *expires_at);
        let entries = &self.entries;
        self.order.retain(|k| entries.contains_key(k));
    }

    fn remove(&mut self, host: &str) {
        let key = canonical_dns_host(host);
        self.entries.remove(&key);
        self.order.retain(|k| k != &key);
    }

    fn get_valid(&mut self, host: &str, now: Instant) -> Option<Vec<IpAddr>> {
        let key = canonical_dns_host(host);
        if let Some((addrs, expires_at)) = self.entries.get(&key) {
            if now < *expires_at {
                return Some(addrs.clone());
            }
        }
        self.entries.remove(&key);
        self.order.retain(|k| k != &key);
        None
    }

    fn insert(&mut self, host: &str, addrs: Vec<IpAddr>, now: Instant) {
        self.prune_expired(now);
        let key = canonical_dns_host(host);
        if !self.entries.contains_key(&key) {
            while self.entries.len() >= self.capacity {
                if let Some(oldest) = self.order.pop_front() {
                    self.entries.remove(&oldest);
                } else {
                    break;
                }
            }
            self.order.push_back(key.clone());
        }
        self.entries.insert(key, (addrs, now + DNS_CACHE_TTL));
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.entries.len()
    }
}

struct ValidatedDnsResolver {
    cache: Arc<Mutex<DnsPinCache>>,
}

impl Resolve for ValidatedDnsResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let raw_name = name.as_str();
        if raw_name.contains('%') {
            return Box::pin(async {
                Err(Box::new(std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Zone identifiers in endpoint hostnames are not allowed.",
                )) as Box<dyn std::error::Error + Send + Sync>)
            });
        }
        let host = canonical_dns_host(raw_name);
        let cache = self.cache.clone();
        Box::pin(async move {
            let now = Instant::now();
            let cached = cache
                .lock()
                .ok()
                .and_then(|mut c| c.get_valid(&host, now));
            let ips = match cached {
                Some(list) => {
                    for ip in &list {
                        if is_blocked_ip(*ip) {
                            if let Ok(mut guard) = cache.lock() {
                                guard.remove(&host);
                            }
                            return Err(Box::new(std::io::Error::new(
                                std::io::ErrorKind::PermissionDenied,
                                "Endpoint hostname resolves to a private or loopback address.",
                            ))
                                as Box<dyn std::error::Error + Send + Sync>);
                        }
                    }
                    list
                }
                None => {
                    let mut resolved: Vec<IpAddr> =
                        tokio::net::lookup_host((host.as_str(), 0))
                            .await
                            .map_err(|e| -> Box<dyn std::error::Error + Send + Sync> { Box::new(e) })?
                            .map(|sa| sa.ip())
                            .collect();
                    if resolved.is_empty() {
                        return Err(Box::new(std::io::Error::new(
                            std::io::ErrorKind::NotFound,
                            "Endpoint hostname resolved to no addresses.",
                        ))
                            as Box<dyn std::error::Error + Send + Sync>);
                    }
                    for ip in &resolved {
                        if is_blocked_ip(*ip) {
                            return Err(Box::new(std::io::Error::new(
                                std::io::ErrorKind::PermissionDenied,
                                "Endpoint hostname resolves to a private or loopback address.",
                            ))
                                as Box<dyn std::error::Error + Send + Sync>);
                        }
                    }
                    resolved.sort_by_key(|ip| if ip.is_ipv4() { 0u8 } else { 1u8 });
                    if let Ok(mut guard) = cache.lock() {
                        guard.insert(&host, resolved.clone(), now);
                    }
                    resolved
                }
            };
            let addrs: Addrs = Box::new(ips.into_iter().map(|ip| SocketAddr::new(ip, 0)));
            Ok(addrs)
        })
    }
}

fn encode_sse_kv(key: &str, value: &str) -> String {
    let mut out = String::with_capacity(key.len() + value.len() + 12);
    out.push_str("{\"");
    out.push_str(key);
    out.push_str("\":\"");
    for ch in value.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            c if (c as u32) < 0x20 => {
                use std::fmt::Write;
                let _ = write!(&mut out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push_str("\"}");
    out
}

#[derive(Deserialize)]
struct OpenAiSseChunk {
    error: Option<OpenAiErrorField>,
    choices: Option<Vec<OpenAiSseChoice>>,
    content: Option<String>,
    usage: Option<Value>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum OpenAiErrorField {
    Text(String),
    Obj { message: Option<String> },
}

#[derive(Deserialize)]
struct OpenAiSseChoice {
    delta: Option<OpenAiSseDelta>,
    text: Option<String>,
    finish_reason: Option<String>,
}

#[derive(Deserialize)]
struct OpenAiSseDelta {
    content: Option<String>,
    reasoning_content: Option<String>,
    reasoning: Option<String>,
}

#[derive(Deserialize)]
struct GeminiSseEvent {
    event_type: Option<String>,
    status: Option<String>,
    interaction: Option<GeminiSseInteraction>,
    delta: Option<GeminiSseDelta>,
    step: Option<GeminiSseStep>,
    error: Option<GeminiSseError>,
}

#[derive(Deserialize)]
struct GeminiSseInteraction {
    status: Option<String>,
    errors: Option<Vec<GeminiSseError>>,
    usage: Option<Value>,
}

#[derive(Deserialize)]
struct GeminiSseDelta {
    #[serde(rename = "type")]
    kind: Option<String>,
    text: Option<String>,
    content: Option<Value>,
    summary: Option<Value>,
}

#[derive(Deserialize)]
struct GeminiSseStep {
    #[serde(rename = "type")]
    kind: Option<String>,
    summary: Option<Value>,
}

#[derive(Clone, Deserialize)]
struct GeminiSseError {
    message: Option<String>,
    code: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct UsagePayload {
    #[serde(skip_serializing_if = "Option::is_none")]
    prompt_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    completion_tokens: Option<u64>,
}

fn extract_usage_count(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| {
        v.as_f64()
            .filter(|n| n.is_finite() && *n >= 0.0 && *n <= MAX_SAFE_SEED)
            .map(|n| n.floor() as u64)
    })
}

fn merge_usage(target: &mut Option<UsagePayload>, incoming: UsagePayload) {
    match target {
        Some(existing) => {
            if incoming.prompt_tokens.is_some() {
                existing.prompt_tokens = incoming.prompt_tokens;
            }
            if incoming.completion_tokens.is_some() {
                existing.completion_tokens = incoming.completion_tokens;
            }
        }
        None => {
            *target = Some(incoming);
        }
    }
}

fn extract_gemini_usage(
    usage_node: Option<&Value>,
    legacy_meta: Option<&Value>,
) -> Option<UsagePayload> {
    let prompt_tokens = usage_node
        .and_then(|u| {
            u.get("total_input_tokens")
                .or_else(|| u.get("promptTokenCount"))
        })
        .and_then(extract_usage_count)
        .or_else(|| {
            legacy_meta
                .and_then(|m| m.get("promptTokenCount"))
                .and_then(extract_usage_count)
        });
    let completion_tokens = usage_node
        .and_then(|u| {
            u.get("total_output_tokens")
                .or_else(|| u.get("responseTokenCount"))
        })
        .and_then(extract_usage_count)
        .or_else(|| {
            legacy_meta
                .and_then(|m| m.get("responseTokenCount"))
                .and_then(extract_usage_count)
        });
    if prompt_tokens.is_some() || completion_tokens.is_some() {
        Some(UsagePayload {
            prompt_tokens,
            completion_tokens,
        })
    } else {
        None
    }
}

fn extract_openai_usage(usage_node: Option<&Value>) -> Option<UsagePayload> {
    let u = usage_node?;
    let prompt_tokens = u.get("prompt_tokens").and_then(extract_usage_count);
    let completion_tokens = u.get("completion_tokens").and_then(extract_usage_count);
    if prompt_tokens.is_some() || completion_tokens.is_some() {
        Some(UsagePayload {
            prompt_tokens,
            completion_tokens,
        })
    } else {
        None
    }
}

struct InflightBodyGuard {
    counter: Arc<std::sync::atomic::AtomicUsize>,
    bytes: usize,
}

impl InflightBodyGuard {
    fn try_reserve(counter: Arc<std::sync::atomic::AtomicUsize>, bytes: usize) -> Option<Self> {
        let mut current = counter.load(std::sync::atomic::Ordering::Acquire);
        loop {
            let next = current.checked_add(bytes)?;
            if next > MAX_INFLIGHT_BODY_BYTES {
                return None;
            }
            match counter.compare_exchange_weak(
                current,
                next,
                std::sync::atomic::Ordering::AcqRel,
                std::sync::atomic::Ordering::Acquire,
            ) {
                Ok(_) => return Some(Self { counter, bytes }),
                Err(observed) => current = observed,
            }
        }
    }
}

impl Drop for InflightBodyGuard {
    fn drop(&mut self) {
        self.counter
            .fetch_sub(self.bytes, std::sync::atomic::Ordering::AcqRel);
    }
}

fn route_body_limit_bytes(path: &str) -> usize {
    match path {
        "/api/vault/push" => MAX_VAULT_BYTES,
        "/api/chat/gemini" | "/api/chat/anthropic" | "/api/chat/openai" => MAX_CHAT_BODY_BYTES,
        "/api/audio/transcriptions" => 16 * 1024 * 1024,
        _ => 4 * 1024 * 1024,
    }
}

#[derive(Clone)]
struct AppState {
    http: reqwest::Client,
    dns_cache: Arc<Mutex<DnsPinCache>>,
    proxy_semaphore: Arc<tokio::sync::Semaphore>,
    inflight_body_bytes: Arc<std::sync::atomic::AtomicUsize>,
    gemini_key: String,
    access_token: String,
    rate_limit_max: usize,
    vault_rate_limit_max: usize,
    allow_insecure_http_upstream: bool,
    #[cfg(test)]
    allow_test_loopback: bool,
    is_prod: bool,
    is_cloud_run: bool,
    configured_host: String,
    app_url_hostname: String,
    allowed_hosts: Vec<String>,
    trust_proxy_hops: usize,
    rate_limiter: Arc<Mutex<RateLimiter>>,
    vault_rate_limiter: Arc<Mutex<RateLimiter>>,
    vault_dir: PathBuf,
    vault_lock: Arc<tokio::sync::Mutex<()>>,
}

#[cfg(test)]
#[inline]
fn state_allows_test_loopback(state: &AppState) -> bool {
    state.allow_test_loopback
}

#[cfg(not(test))]
#[inline]
fn state_allows_test_loopback(_state: &AppState) -> bool {
    false
}

#[derive(Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
struct ImageAttachment {
    #[serde(default, alias = "mime_type")]
    mime_type: String,
    #[serde(default, alias = "data_base64")]
    data_base64: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatTurn {
    role: String,
    content: String,
    #[serde(default)]
    attachments: Vec<ImageAttachment>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnthropicTestReq {
    #[serde(alias = "base_url")]
    base_url: Option<String>,
    model: Option<String>,
    #[serde(alias = "api_key")]
    api_key: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnthropicChatReq {
    #[serde(alias = "base_url")]
    base_url: Option<String>,
    model: Option<String>,
    #[serde(alias = "api_key")]
    api_key: Option<String>,
    #[serde(alias = "system_instruction")]
    system_instruction: Option<String>,
    #[serde(alias = "post_history_instructions")]
    post_history_instructions: Option<String>,
    #[serde(default)]
    messages: Vec<ChatTurn>,
    stream: Option<bool>,
    temperature: Option<f64>,
    #[serde(alias = "top_p")]
    top_p: Option<f64>,
    #[serde(alias = "max_tokens")]
    max_tokens: Option<u32>,
    #[serde(alias = "thinking_budget_tokens")]
    thinking_budget_tokens: Option<u32>,
    #[serde(alias = "enable_prompt_caching")]
    enable_prompt_caching: Option<bool>,
    #[serde(alias = "stop_strings")]
    stop_strings: Option<Vec<String>>,
    #[serde(alias = "additional_params")]
    additional_params: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GeminiTestReq {
    model: Option<String>,
    #[serde(alias = "override_api_key")]
    override_api_key: Option<String>,
    #[serde(alias = "api_key")]
    api_key: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GeminiChatReq {
    model: Option<String>,
    #[serde(alias = "override_api_key")]
    override_api_key: Option<String>,
    #[serde(alias = "api_key")]
    api_key: Option<String>,
    #[serde(alias = "system_instruction")]
    system_instruction: Option<String>,
    #[serde(alias = "post_history_instructions")]
    post_history_instructions: Option<String>,
    #[serde(default)]
    messages: Vec<ChatTurn>,
    #[serde(alias = "thinking_level")]
    thinking_level: Option<String>,
    #[serde(alias = "request_reasoning")]
    request_reasoning: Option<bool>,
    stream: Option<bool>,
    seed: Option<f64>,
    temperature: Option<f64>,
    #[serde(alias = "top_p")]
    top_p: Option<f64>,
    #[serde(alias = "max_tokens")]
    max_tokens: Option<u32>,
    #[serde(alias = "stop_strings")]
    stop_strings: Option<Vec<String>>,
    #[serde(alias = "additional_params")]
    additional_params: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenAiModelsReq {
    #[serde(alias = "base_url")]
    base_url: String,
    #[serde(alias = "api_key")]
    api_key: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenAiChatReq {
    #[serde(alias = "base_url")]
    base_url: String,
    model: Option<String>,
    #[serde(alias = "api_key")]
    api_key: Option<String>,
    #[serde(alias = "system_instruction")]
    system_instruction: Option<String>,
    #[serde(alias = "post_history_instructions")]
    post_history_instructions: Option<String>,
    #[serde(default)]
    messages: Vec<ChatTurn>,
    stream: Option<bool>,
    #[serde(alias = "request_reasoning")]
    request_reasoning: Option<bool>,
    temperature: Option<f64>,
    #[serde(alias = "top_p")]
    top_p: Option<f64>,
    #[serde(alias = "max_tokens")]
    max_tokens: Option<u32>,
    #[serde(alias = "top_k")]
    top_k: Option<u32>,
    #[serde(alias = "min_p")]
    min_p: Option<f64>,
    #[serde(alias = "repetition_penalty")]
    repetition_penalty: Option<f64>,
    #[serde(alias = "instruct_prompt")]
    instruct_prompt: Option<String>,
    prompt: Option<String>,
    #[serde(alias = "typical_p")]
    typical_p: Option<f64>,
    #[serde(alias = "tfs_z")]
    tfs_z: Option<f64>,
    #[serde(alias = "frequency_penalty")]
    frequency_penalty: Option<f64>,
    #[serde(alias = "presence_penalty")]
    presence_penalty: Option<f64>,
    #[serde(alias = "xtc_threshold")]
    xtc_threshold: Option<f64>,
    #[serde(alias = "xtc_probability")]
    xtc_probability: Option<f64>,
    #[serde(alias = "stop_strings")]
    stop_strings: Option<Vec<String>>,
    stop: Option<Vec<String>>,
    seed: Option<f64>,
    #[serde(alias = "sampler_mode")]
    sampler_mode: Option<String>,
    #[serde(alias = "additional_params")]
    additional_params: Option<Value>,
}

fn is_reserved_or_unsafe_param_key(key: &str) -> bool {
    if matches!(key, "__proto__" | "constructor" | "prototype") {
        return true;
    }
    matches!(
        key.to_ascii_lowercase().as_str(),
        "model"
            | "messages"
            | "input"
            | "contents"
            | "prompt"
            | "system"
            | "systeminstruction"
            | "system_instruction"
            | "apikey"
            | "api_key"
            | "overrideapikey"
            | "baseurl"
            | "base_url"
            | "url"
            | "endpoint"
            | "headers"
            | "authorization"
            | "stream"
            | "directbrowser"
            | "additionalparams"
            | "additionalparamsjson"
    )
}

fn sanitize_json_value_depth(value: Value, depth: usize) -> Option<Value> {
    if depth > 6 {
        return None;
    }
    match value {
        Value::Null | Value::Bool(_) | Value::String(_) => Some(value),
        Value::Number(n) => {
            if n.is_f64() && !n.as_f64().is_some_and(f64::is_finite) {
                None
            } else {
                Some(Value::Number(n))
            }
        }
        Value::Array(items) => {
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                out.push(sanitize_json_value_depth(item, depth + 1)?);
            }
            Some(Value::Array(out))
        }
        Value::Object(map) => {
            let mut out = serde_json::Map::new();
            for (k, v) in map {
                if matches!(k.as_str(), "__proto__" | "constructor" | "prototype") {
                    continue;
                }
                if let Some(clean_v) = sanitize_json_value_depth(v, depth + 1) {
                    out.insert(k, clean_v);
                }
            }
            Some(Value::Object(out))
        }
    }
}

fn merge_safe_additional_params(target: &mut serde_json::Map<String, Value>, raw: Option<Value>) {
    let Some(Value::Object(map)) = raw else {
        return;
    };
    if serde_json::to_string(&map).map(|s| s.len()).unwrap_or(usize::MAX) > 16_000 {
        return;
    }
    for (k, v) in map {
        if is_reserved_or_unsafe_param_key(&k) {
            continue;
        }
        if let Some(clean_v) = sanitize_json_value_depth(v, 1) {
            target.insert(k, clean_v);
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AudioSpeechReq {
    #[serde(alias = "base_url")]
    base_url: Option<String>,
    #[serde(alias = "api_key")]
    api_key: Option<String>,
    model: Option<String>,
    input: Option<String>,
    voice: Option<String>,
    #[serde(alias = "response_format")]
    response_format: Option<String>,
    speed: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AudioTranscriptionReq {
    #[serde(alias = "base_url")]
    base_url: Option<String>,
    #[serde(alias = "api_key")]
    api_key: Option<String>,
    model: Option<String>,
    #[serde(alias = "audio_base64")]
    audio_base64: Option<String>,
    #[serde(alias = "mime_type")]
    mime_type: Option<String>,
    language: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VaultMetaRecord {
    revision: u64,
    size_bytes: usize,
    updated_at: u64,
    device_id: Option<String>,
}

#[derive(Serialize)]
struct HealthResp {
    ok: bool,
    version: &'static str,
}

fn is_word_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn redact_secrets(raw: &str) -> String {
    let mut s = raw.to_string();
    // Redact Google API keys (AIza...) and word-bounded sk- / sk_ant_ / ghp_ keys
    for (prefix, min_len, need_boundary) in [
        ("AIza", 24usize, false),
        ("sk-", 19usize, true),
        ("sk_ant_", 23usize, true),
        ("ghp_", 24usize, true),
    ] {
        let mut out = String::with_capacity(s.len());
        let bytes = s.as_bytes();
        let pbytes = prefix.as_bytes();
        let mut i = 0;
        while i < bytes.len() {
            let boundary_ok = !need_boundary || i == 0 || !is_word_char(bytes[i - 1]);
            if boundary_ok && bytes[i..].starts_with(pbytes) {
                let mut j = i + pbytes.len();
                while j < bytes.len() {
                    let b = bytes[j];
                    if b.is_ascii_alphanumeric() || b == b'_' || b == b'-' {
                        j += 1;
                    } else {
                        break;
                    }
                }
                if j - i >= min_len {
                    out.push_str("[redacted]");
                    i = j;
                    continue;
                }
            }
            if let Some(ch) = s[i..].chars().next() {
                out.push(ch);
                i += ch.len_utf8();
            } else {
                break;
            }
        }
        s = out;
    }
    // Redact word-bounded Bearer <token> (case-insensitive).
    // Safe to index `lower` with byte offsets from `s` because `to_ascii_lowercase` preserves byte lengths 1:1.
    let mut out = String::with_capacity(s.len());
    let lower = s.to_ascii_lowercase();
    let lbytes = lower.as_bytes();
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let boundary_ok = i == 0 || !is_word_char(bytes[i - 1]);
        if boundary_ok && lbytes[i..].starts_with(b"bearer") {
            let mut ws = i + 6;
            while ws < bytes.len() && bytes[ws].is_ascii_whitespace() {
                ws += 1;
            }
            if ws > i + 6 && ws < bytes.len() {
                let mut tok_end = ws;
                while tok_end < bytes.len()
                    && !matches!(
                        bytes[tok_end],
                        b' ' | b'\t' | b'\r' | b'\n' | b',' | b';' | b'"' | b'\'' | b')' | b']' | b'}'
                    )
                {
                    tok_end += 1;
                }
                out.push_str("Bearer [redacted]");
                i = tok_end;
                continue;
            }
        }
        if let Some(ch) = s[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    // Redact header/JSON-style api_key, apiKey, x-goog-api-key values.
    let mut final_out = String::with_capacity(out.len());
    let lower_out = out.to_ascii_lowercase();
    let obytes = out.as_bytes();
    let lobytes = lower_out.as_bytes();
    let mut k = 0;
    while k < obytes.len() {
        let matched = [
            b"\"api_key\"".as_slice(),
            b"\"apikey\"".as_slice(),
            b"\"x-goog-api-key\"".as_slice(),
            b"\"authorization\"".as_slice(),
            b"x-goog-api-key".as_slice(),
            b"authorization".as_slice(),
        ]
        .into_iter()
        .find(|pat| {
            if !lobytes[k..].starts_with(pat) {
                return false;
            }
            if !pat.starts_with(b"\"") && k > 0 {
                let prev = obytes[k - 1];
                if prev.is_ascii_alphanumeric() || prev == b'_' || prev == b'-' {
                    return false;
                }
            }
            true
        });
        if let Some(pat) = matched {
            let mut p = k + pat.len();
            while p < obytes.len() && (obytes[p] == b' ' || obytes[p] == b'\t') {
                p += 1;
            }
            if p < obytes.len() && (obytes[p] == b':' || obytes[p] == b'=') {
                let sep_end = p + 1;
                let mut v = sep_end;
                while v < obytes.len() && (obytes[v] == b' ' || obytes[v] == b'\t') {
                    v += 1;
                }
                let is_auth_key = pat == b"authorization" || pat == b"\"authorization\"";
                let already_redacted_bearer = is_auth_key
                    && (lobytes[v..].starts_with(b"bearer [redacted]")
                        || lobytes[v..].starts_with(b"\"bearer [redacted]\""));
                if !already_redacted_bearer {
                    final_out.push_str(&out[k..v]);
                    if v < obytes.len() && obytes[v] == b'"' {
                        let mut end_q = v + 1;
                        while end_q < obytes.len() && obytes[end_q] != b'"' {
                            end_q += 1;
                        }
                        if end_q < obytes.len() {
                            final_out.push_str("\"[redacted]\"");
                            k = end_q + 1;
                            continue;
                        }
                    } else {
                        let mut end_v = v;
                        while end_v < obytes.len()
                            && !matches!(obytes[end_v], b' ' | b'\t' | b'\r' | b'\n' | b',' | b';')
                        {
                            end_v += 1;
                        }
                        if is_auth_key {
                            let scheme = &lobytes[v..end_v];
                            if matches!(
                                scheme,
                                b"basic"
                                    | b"token"
                                    | b"apikey"
                                    | b"api-key"
                                    | b"digest"
                                    | b"oauth"
                                    | b"hmac"
                            ) {
                                let mut ws = end_v;
                                while ws < obytes.len()
                                    && (obytes[ws] == b' ' || obytes[ws] == b'\t')
                                {
                                    ws += 1;
                                }
                                if ws > end_v && ws < obytes.len() {
                                    let mut cred_end = ws;
                                    while cred_end < obytes.len()
                                        && !matches!(
                                            obytes[cred_end],
                                            b' ' | b'\t' | b'\r' | b'\n' | b',' | b';'
                                        )
                                    {
                                        cred_end += 1;
                                    }
                                    if cred_end > ws {
                                        end_v = cred_end;
                                    }
                                }
                            }
                        }
                        final_out.push_str("[redacted]");
                        k = end_v;
                        continue;
                    }
                }
            }
        }
        if let Some(ch) = out[k..].chars().next() {
            final_out.push(ch);
            k += ch.len_utf8();
        } else {
            break;
        }
    }
    final_out
}

fn sanitize_upstream_error(raw: &str, status: StatusCode) -> String {
    let redacted = redact_secrets(raw);
    let mut out = String::with_capacity(redacted.len().min(380));
    let mut prev_space = true;
    let bytes = redacted.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            // Only strip well-formed <...> tags so an unclosed '<' never truncates remaining text.
            let limit = (i + 257).min(bytes.len());
            let mut close_idx: Option<usize> = None;
            let mut j = i + 1;
            while j < limit {
                if bytes[j] == b'<' || bytes[j] == b'\n' {
                    break;
                }
                if bytes[j] == b'>' {
                    close_idx = Some(j);
                    break;
                }
                j += 1;
            }
            if let Some(end) = close_idx {
                if !prev_space {
                    out.push(' ');
                    prev_space = true;
                }
                i = end + 1;
                continue;
            }
            out.push('<');
            prev_space = false;
            i += 1;
            continue;
        }
        let ch = match redacted[i..].chars().next() {
            Some(c) => c,
            None => break,
        };
        if ch.is_whitespace() {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch);
            prev_space = false;
        }
        i += ch.len_utf8();
    }
    let trimmed = out.trim();
    if trimmed.is_empty() {
        return format!("Upstream returned HTTP {status}.");
    }
    let mut chars = trimmed.chars();
    let snippet: String = chars.by_ref().take(360).collect();
    if chars.next().is_some() {
        format!("{snippet}…")
    } else {
        snippet
    }
}

async fn read_bytes_capped(mut resp: reqwest::Response, max_bytes: usize) -> Result<Vec<u8>, String> {
    let initial_cap = resp
        .content_length()
        .map(|n| (n as usize).min(max_bytes))
        .unwrap_or(0);
    let mut buf: Vec<u8> = Vec::with_capacity(initial_cap);
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("Failed to read upstream response: {e}"))?
    {
        if buf.len().saturating_add(chunk.len()) > max_bytes {
            return Err("Upstream response exceeded safety size limit.".to_string());
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

async fn read_body_capped(resp: reqwest::Response, max_bytes: usize) -> Result<String, String> {
    let buf = read_bytes_capped(resp, max_bytes).await?;
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

// Pure-Rust FIPS 180-4 SHA-256 so constant-time token comparison requires no extra crates.
fn sha256(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let bit_len: u64 = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity(data.len() + 72);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0x00);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in padded.as_chunks::<64>().0 {
        let mut w = [0u32; 64];
        for (dst, word) in w.iter_mut().zip(chunk.as_chunks::<4>().0) {
            *dst = u32::from_be_bytes(*word);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

fn timing_safe_token_match(expected: &str, actual: &str) -> bool {
    let a = sha256(expected.as_bytes());
    let b = sha256(actual.as_bytes());
    let mut diff: u8 = 0;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    std::hint::black_box(diff) == 0
}

fn parse_trust_proxy_hops(raw: Option<&str>, has_k_service: bool) -> usize {
    let val = raw.unwrap_or("").trim().to_ascii_lowercase();
    if val == "false" || val == "0" {
        return 0;
    }
    if let Ok(n) = val.parse::<usize>() {
        return n;
    }
    if val == "true" || has_k_service {
        return 1;
    }
    0
}

fn resolve_client_ip(headers: &HeaderMap, peer: IpAddr, trust_proxy_hops: usize) -> IpAddr {
    if trust_proxy_hops == 0 {
        return peer;
    }
    let Some(xff) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) else {
        return peer;
    };
    let mut valid_from_right: Vec<IpAddr> = Vec::new();
    for part in xff.rsplit(',') {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        match trimmed.parse::<IpAddr>() {
            Ok(ip) => valid_from_right.push(ip),
            Err(_) => break,
        }
        if valid_from_right.len() >= trust_proxy_hops {
            break;
        }
    }
    valid_from_right.last().copied().unwrap_or(peer)
}

fn split_host_and_port(authority: &str) -> (&str, Option<u16>) {
    let trimmed = authority.trim();
    if let Some(rest) = trimmed.strip_prefix('[') {
        if let Some(end) = rest.find(']') {
            let host = &rest[..end];
            let port_part = &rest[end + 1..];
            if port_part.is_empty() {
                return (host, None);
            }
            if let Some(p_str) = port_part.strip_prefix(':') {
                if !p_str.is_empty() && p_str.bytes().all(|b| b.is_ascii_digit()) {
                    if let Ok(port) = p_str.parse::<u16>() {
                        return (host, Some(port));
                    }
                }
            }
            return (trimmed, None);
        }
        return (trimmed, None);
    }
    if let Some((host, port_str)) = trimmed.rsplit_once(':') {
        if !host.contains(':')
            && !port_str.is_empty()
            && port_str.bytes().all(|b| b.is_ascii_digit())
        {
            if let Ok(port) = port_str.parse::<u16>() {
                return (host, Some(port));
            }
        }
    }
    (trimmed, None)
}

fn is_allowed_cloud_run_hostname(clean: &str, app_url_hostname: &str) -> bool {
    if !app_url_hostname.is_empty() {
        if clean == app_url_hostname {
            return true;
        }
        if let Some(rest) = app_url_hostname.strip_prefix("ais-dev-") {
            return clean.strip_prefix("ais-pre-") == Some(rest);
        }
        if let Some(rest) = app_url_hostname.strip_prefix("ais-pre-") {
            return clean.strip_prefix("ais-dev-") == Some(rest);
        }
        return false;
    }
    clean.ends_with(".run.app")
}

#[cfg(test)]
fn is_same_origin_request(headers: &HeaderMap, trust_proxy_hops: usize) -> bool {
    is_same_origin_request_with_env(headers, trust_proxy_hops, false)
}

#[cfg(test)]
fn is_same_origin_request_with_env(
    headers: &HeaderMap,
    trust_proxy_hops: usize,
    is_cloud_run: bool,
) -> bool {
    is_same_origin_request_inner(headers, trust_proxy_hops, is_cloud_run, "", None)
}

fn is_same_origin_request_with_state(headers: &HeaderMap, state: &AppState) -> bool {
    is_same_origin_request_inner(
        headers,
        state.trust_proxy_hops,
        state.is_cloud_run,
        &state.app_url_hostname,
        Some(state),
    )
}

fn is_same_origin_request_inner(
    headers: &HeaderMap,
    trust_proxy_hops: usize,
    is_cloud_run: bool,
    app_url_hostname: &str,
    host_allowlist_state: Option<&AppState>,
) -> bool {
    if let Some(origin_raw) = headers.get(ORIGIN) {
        let Ok(origin_str) = origin_raw.to_str() else {
            return false;
        };
        let origin_trimmed = origin_str.trim();
        if origin_trimmed.is_empty() || origin_trimmed.eq_ignore_ascii_case("null") {
            return false;
        }
        let Ok(parsed) = Url::parse(origin_trimmed) else {
            return false;
        };
        let scheme = parsed.scheme();
        if scheme != "http" && scheme != "https" {
            return false;
        }
        let Some(origin_host) = parsed.host_str() else {
            return false;
        };
        let Some(host_raw) = headers.get(HOST).and_then(|v| v.to_str().ok()) else {
            return false;
        };
        let (req_host, req_port) = split_host_and_port(host_raw);
        let origin_host_clean = clean_authority_host(origin_host);
        let mut effective_host_clean = clean_authority_host(req_host);
        let mut effective_port = req_port;
        if origin_host_clean != effective_host_clean && trust_proxy_hops > 0 {
            if let Some(fwd_host_raw) = headers
                .get("x-forwarded-host")
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.split(',').next())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let (fwd_host, fwd_port) = split_host_and_port(fwd_host_raw);
                let fwd_host_clean = clean_authority_host(fwd_host);
                let fwd_allowed = match host_allowlist_state {
                    Some(st) => is_allowed_request_host_header(fwd_host_raw, st),
                    None => is_cloud_run
                        && is_allowed_cloud_run_hostname(&fwd_host_clean, app_url_hostname),
                };
                if fwd_host_clean == origin_host_clean && fwd_allowed {
                    effective_host_clean = fwd_host_clean;
                    effective_port = fwd_port;
                }
            } else if is_cloud_run
                && is_loopback_bind_host(&effective_host_clean)
                && is_allowed_cloud_run_hostname(&origin_host_clean, app_url_hostname)
            {
                effective_host_clean = origin_host_clean.clone();
                effective_port = None;
            }
        }
        if origin_host_clean != effective_host_clean {
            return false;
        }
        let origin_port = parsed.port_or_known_default();
        let expected_port = effective_port.or_else(|| {
            if trust_proxy_hops > 0 {
                let proto = headers
                    .get("x-forwarded-proto")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.split(',').next())
                    .map(|s| s.trim().to_ascii_lowercase());
                match proto.as_deref() {
                    Some("https") => Some(443),
                    Some("http") => Some(80),
                    _ if is_cloud_run && scheme == "https" => Some(443),
                    _ => Some(80),
                }
            } else {
                Some(80)
            }
        });
        if trust_proxy_hops == 0 && scheme == "https" && effective_port.is_none() {
            return false;
        }
        return origin_port == expected_port;
    }

    if let Some(fetch_site) = headers
        .get("sec-fetch-site")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim())
    {
        if fetch_site.eq_ignore_ascii_case("cross-site") {
            return false;
        }
    }
    true
}

fn json_error(status: StatusCode, msg: impl Into<String>) -> axum::response::Response {
    (status, Json(json!({ "error": msg.into() }))).into_response()
}

fn parse_optional_bearer_header(raw_key: Option<&str>) -> Result<Option<HeaderValue>, String> {
    let Some(key) = raw_key.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if key.len() > MAX_API_KEY_BYTES {
        return Err("API key exceeds maximum allowed length.".to_string());
    }
    if key.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0) {
        return Err("API key contains invalid HTTP header characters.".to_string());
    }
    HeaderValue::from_str(&format!("Bearer {key}"))
        .map(Some)
        .map_err(|_| "API key contains invalid HTTP header characters.".to_string())
}

fn parse_required_header_value(raw_key: &str) -> Result<HeaderValue, String> {
    if raw_key.len() > MAX_API_KEY_BYTES {
        return Err("API key exceeds maximum allowed length.".to_string());
    }
    if raw_key.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0) {
        return Err("API key contains invalid HTTP header characters.".to_string());
    }
    HeaderValue::from_str(raw_key)
        .map_err(|_| "API key contains invalid HTTP header characters.".to_string())
}

#[derive(Clone, Copy)]
enum PathKind {
    NoCacheRoot,
    Api,
    Assets,
    Other,
}

fn classify_path(path: &str) -> PathKind {
    if path == "/" || path == "/index.html" || path == "/sw.js" || path == "/manifest.webmanifest" {
        PathKind::NoCacheRoot
    } else if path.starts_with("/api/") || path == "/api" {
        PathKind::Api
    } else if path.starts_with("/assets/") {
        PathKind::Assets
    } else {
        PathKind::Other
    }
}

fn is_loopback_bind_host(raw_host: &str) -> bool {
    let clean = raw_host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if clean == "localhost"
        || clean == "127.0.0.1"
        || clean == "::1"
        || clean.ends_with(".localhost")
    {
        return true;
    }
    clean
        .parse::<Ipv4Addr>()
        .map(|ip| ip.octets()[0] == 127)
        .unwrap_or(false)
}

fn is_allowed_request_host_header(host_raw: &str, state: &AppState) -> bool {
    let (req_host, _) = split_host_and_port(host_raw);
    let clean = clean_authority_host(req_host);
    if clean.is_empty() {
        return false;
    }
    if is_loopback_bind_host(&clean) {
        return true;
    }
    let configured = clean_authority_host(&state.configured_host);
    if !configured.is_empty() && configured != "0.0.0.0" && configured != "::" && clean == configured
    {
        return true;
    }
    if state.allowed_hosts.iter().any(|entry| {
        let normalized_entry = entry.trim_start_matches('[').trim_end_matches(']');
        if let Some(suffix) = normalized_entry.strip_prefix('.') {
            clean == suffix || clean.ends_with(normalized_entry)
        } else {
            clean == normalized_entry
        }
    }) {
        return true;
    }
    if state.is_cloud_run {
        return is_allowed_cloud_run_hostname(&clean, &state.app_url_hostname);
    }
    false
}

fn is_allowed_request_host(headers: &HeaderMap, state: &AppState) -> bool {
    let Some(host_raw) = headers.get(HOST).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    is_allowed_request_host_header(host_raw, state)
}

fn is_json_content_type(headers: &HeaderMap) -> bool {
    let Some(raw) = headers.get(CONTENT_TYPE).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let mime = raw
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    mime == "application/json" || mime.ends_with("+json")
}

fn is_octet_stream_content_type(headers: &HeaderMap) -> bool {
    let Some(raw) = headers.get(CONTENT_TYPE).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let mime = raw
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    mime == "application/octet-stream"
}

fn is_known_json_mutating_api_path(path: &str) -> bool {
    matches!(
        path,
        "/api/test/gemini"
            | "/api/models/gemini"
            | "/api/chat/gemini"
            | "/api/test/anthropic"
            | "/api/models/anthropic"
            | "/api/chat/anthropic"
            | "/api/models/openai"
            | "/api/chat/openai"
            | "/api/audio/speech"
            | "/api/audio/transcriptions"
    )
}

async fn api_guard(
    State(state): State<Arc<AppState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request,
    next: Next,
) -> Response {
    let path = req.uri().path();
    if (path == "/api" || path.starts_with("/api/")) && path != "/api/health" {
        let is_mutating = !matches!(req.method(), &Method::GET | &Method::HEAD | &Method::OPTIONS);
        if !state.access_token.is_empty() {
            let provided = req
                .headers()
                .get("x-stable-token")
                .and_then(|v| v.to_str().ok())
                .map(str::trim)
                .unwrap_or("");
            if provided.is_empty() || !timing_safe_token_match(&state.access_token, provided) {
                let mut resp = (
                    StatusCode::UNAUTHORIZED,
                    Json(json!({
                        "error": "Unauthorized: invalid access token.",
                        "authRequired": true,
                    })),
                )
                    .into_response();
                resp.headers_mut().insert(
                    "x-stable-auth-required",
                    HeaderValue::from_static("1"),
                );
                return resp;
            }
        } else {
            if !is_allowed_request_host(req.headers(), &state) {
                return json_error(
                    StatusCode::FORBIDDEN,
                    "Untrusted Host header rejected when STABLE_ACCESS_TOKEN is unset.",
                );
            }
            if is_mutating && !is_same_origin_request_with_state(req.headers(), &state) {
                return json_error(
                    StatusCode::FORBIDDEN,
                    "Cross-origin API requests are blocked when STABLE_ACCESS_TOKEN is unset.",
                );
            }
        }
        let now = Instant::now();
        let ip = resolve_client_ip(req.headers(), addr.ip(), state.trust_proxy_hops);
        let allowed = state
            .rate_limiter
            .lock()
            .map(|mut limiter| limiter.check(ip, now, state.rate_limit_max))
            .unwrap_or(false);
        if !allowed {
            return json_error(
                StatusCode::TOO_MANY_REQUESTS,
                "Too many requests. Please wait a moment and try again.",
            );
        }
        if path == "/api/vault" || path.starts_with("/api/vault/") {
            let vault_allowed = state
                .vault_rate_limiter
                .lock()
                .map(|mut limiter| limiter.check(ip, now, state.vault_rate_limit_max))
                .unwrap_or(false);
            if !vault_allowed {
                return json_error(
                    StatusCode::TOO_MANY_REQUESTS,
                    "Too many vault sync requests. Please wait a moment and try again.",
                );
            }
        }
        let mut _body_guard: Option<InflightBodyGuard> = None;
        if is_mutating {
            if path == "/api/vault/push" {
                if !is_octet_stream_content_type(req.headers()) {
                    return json_error(
                        StatusCode::UNSUPPORTED_MEDIA_TYPE,
                        "Content-Type must be application/octet-stream.",
                    );
                }
            } else if is_known_json_mutating_api_path(path) && !is_json_content_type(req.headers()) {
                return json_error(
                    StatusCode::UNSUPPORTED_MEDIA_TYPE,
                    "Content-Type must be application/json.",
                );
            }
            let route_limit = route_body_limit_bytes(path);
            let declared_len = req
                .headers()
                .get(axum::http::header::CONTENT_LENGTH)
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.trim().parse::<usize>().ok());
            if let Some(len) = declared_len {
                if len > route_limit {
                    return json_error(
                        StatusCode::PAYLOAD_TOO_LARGE,
                        "Request payload exceeds route size limit.",
                    );
                }
            }
            let reserve_bytes = declared_len.unwrap_or(route_limit);
            match InflightBodyGuard::try_reserve(state.inflight_body_bytes.clone(), reserve_bytes) {
                Some(guard) => _body_guard = Some(guard),
                None => {
                    return json_error(
                        StatusCode::SERVICE_UNAVAILABLE,
                        "Server memory budget busy. Please retry shortly.",
                    );
                }
            }
        }
        return next.run(req).await;
    }
    next.run(req).await
}

async fn security_headers(
    State(state): State<Arc<AppState>>,
    req: Request,
    next: Next,
) -> Response {
    let kind = classify_path(req.uri().path());
    let mut resp = next.run(req).await;
    let status = resp.status();
    let is_html = resp
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|ct| ct.to_ascii_lowercase().starts_with("text/html"))
        .unwrap_or(false);

    let headers = resp.headers_mut();
    headers.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    headers.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    headers.insert(
        "permissions-policy",
        HeaderValue::from_static("camera=(), microphone=(self), geolocation=(), payment=()"),
    );
    headers.insert(
        "x-permitted-cross-domain-policies",
        HeaderValue::from_static("none"),
    );
    if state.is_prod {
        headers.insert("content-security-policy", HeaderValue::from_static(PROD_CSP));
    }
    match kind {
        PathKind::NoCacheRoot => {
            headers.insert("cache-control", HeaderValue::from_static("no-cache"));
        }
        PathKind::Api => {
            headers.insert("cache-control", HeaderValue::from_static("no-store"));
        }
        PathKind::Assets => {
            if is_html {
                headers.insert("cache-control", HeaderValue::from_static("no-cache"));
            } else if status.is_success() {
                headers.insert(
                    "cache-control",
                    HeaderValue::from_static("public, max-age=31536000, immutable"),
                );
            }
        }
        PathKind::Other => {
            if is_html {
                headers.insert("cache-control", HeaderValue::from_static("no-cache"));
            } else if status.is_success() {
                headers.insert(
                    "cache-control",
                    HeaderValue::from_static("public, max-age=86400"),
                );
            }
        }
    }
    resp
}

fn normalize_gemini_model(raw: Option<&str>) -> Result<String, &'static str> {
    let candidate = raw.unwrap_or("gemini-3.5-flash-lite").trim();
    if candidate.is_empty() {
        return Ok("gemini-3.5-flash-lite".to_string());
    }
    if is_deprecated_gemini_model(candidate) {
        return Err("Deprecated Gemini model is not supported.");
    }
    if !is_valid_gemini_model_id(candidate) {
        return Err("Invalid Gemini model ID. Use a valid model name starting with \"gemini-\".");
    }
    Ok(candidate.to_string())
}

fn resolve_gemini_api_key(
    state: &AppState,
    override_key: Option<&str>,
    api_key: Option<&str>,
) -> Result<String, String> {
    let validate_key = |raw: &str| -> Result<String, String> {
        if raw.len() > MAX_API_KEY_BYTES {
            return Err("API key exceeds maximum allowed length.".to_string());
        }
        if raw.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0) {
            return Err("API key contains invalid HTTP header characters.".to_string());
        }
        Ok(raw.to_string())
    };
    if let Some(k) = override_key.map(str::trim).filter(|s| !s.is_empty()) {
        return validate_key(k);
    }
    if let Some(k) = api_key.map(str::trim).filter(|s| !s.is_empty()) {
        return validate_key(k);
    }
    if !state.gemini_key.trim().is_empty() {
        return validate_key(state.gemini_key.trim());
    }
    Err(
        "No Gemini API key configured. Select a secret in Provider > Secrets or set GEMINI_API_KEY."
            .to_string(),
    )
}

fn resolve_thinking_level(
    model: &str,
    raw: Option<&str>,
    request_reasoning: bool,
) -> &'static str {
    let supports_minimal = supports_gemini_minimal_thinking(model);
    let supports_xhigh = is_gemini_xhigh_model(model);

    if !request_reasoning {
        return if supports_minimal { "minimal" } else { "low" };
    }

    match raw.unwrap_or("low").trim() {
        "minimal" => {
            if supports_minimal {
                "minimal"
            } else {
                "low"
            }
        }
        "xhigh" => {
            if supports_xhigh {
                "xhigh"
            } else {
                "high"
            }
        }
        "low" => "low",
        "medium" => "medium",
        "high" => "high",
        _ => "low",
    }
}

struct NormalizedTurn {
    role: &'static str,
    content: String,
    attachments: Vec<(String, String)>,
}

fn normalize_turn_sequence(messages: &[ChatTurn], strict_base64: bool) -> Vec<NormalizedTurn> {
    let mut budget = MAX_TOTAL_ATTACHMENTS;
    let mut cleaned: Vec<NormalizedTurn> = Vec::new();
    for m in messages {
        let text = m.content.trim();
        let atts = sanitize_turn_attachments(&m.attachments, &mut budget, strict_base64);
        if text.is_empty() && atts.is_empty() {
            continue;
        }
        let role = if m.role == "assistant" {
            "assistant"
        } else {
            "user"
        };
        let formatted = if m.role == "system" && !text.is_empty() {
            format!("[System Note]\n{text}")
        } else {
            text.to_string()
        };
        if let Some(last) = cleaned.last_mut() {
            if last.role == role {
                if !formatted.is_empty() {
                    if !last.content.is_empty() {
                        last.content.push_str("\n\n");
                    }
                    last.content.push_str(&formatted);
                }
                last.attachments.extend(atts);
                continue;
            }
        }
        cleaned.push(NormalizedTurn {
            role,
            content: formatted,
            attachments: atts,
        });
    }
    cleaned
}

fn build_interaction_steps(messages: &[ChatTurn]) -> Vec<Value> {
    let mut cleaned = normalize_turn_sequence(messages, false);

    if cleaned.is_empty() {
        return vec![json!({
            "type": "user_input",
            "content": [{ "type": "text", "text": "[Begin the scene]" }]
        })];
    }

    if cleaned.first().map(|t| t.role) == Some("assistant") {
        cleaned.insert(
            0,
            NormalizedTurn {
                role: "user",
                content: "[Scene opens]".to_string(),
                attachments: Vec::new(),
            },
        );
    }

    if cleaned.last().map(|t| t.role) == Some("assistant") {
        cleaned.push(NormalizedTurn {
            role: "user",
            content: "[Continue the scene seamlessly from where the previous message stopped.]"
                .to_string(),
            attachments: Vec::new(),
        });
    }

    cleaned
        .into_iter()
        .map(|turn| {
            let mut parts: Vec<Value> = Vec::new();
            if !turn.content.is_empty() {
                parts.push(json!({ "type": "text", "text": turn.content }));
            }
            if turn.role == "user" {
                for (mime, data) in turn.attachments {
                    parts.push(json!({
                        "type": "image",
                        "mime_type": mime,
                        "data": data,
                    }));
                }
            }
            if parts.is_empty() {
                parts.push(json!({ "type": "text", "text": " " }));
            }
            let step_type = if turn.role == "user" {
                "user_input"
            } else {
                "model_output"
            };
            json!({
                "type": step_type,
                "content": parts
            })
        })
        .collect()
}

fn is_blocked_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    a == 127
        || a == 10
        || a == 0
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 168)
        || (a == 100 && (64..=127).contains(&b))
        || (a == 192 && b == 0 && (c == 0 || c == 2))
        || (a == 198 && (b == 18 || b == 19))
        || (a == 198 && b == 51 && c == 100)
        || (a == 203 && b == 0 && c == 113)
        || a >= 224
}

fn is_blocked_ipv6(ipv6: Ipv6Addr) -> bool {
    if ipv6.is_loopback() || ipv6.is_unspecified() || ipv6.is_multicast() {
        return true;
    }
    if let Some(mapped) = ipv6.to_ipv4_mapped() {
        return is_blocked_ipv4(mapped);
    }
    if let Some(compat) = ipv6.to_ipv4() {
        return is_blocked_ipv4(compat);
    }
    let segs = ipv6.segments();
    let [s0, s1, s2, s3, s4, s5, _, _] = segs;
    // Discard-only 100::/64 (RFC 6666)
    if s0 == 0x0100 && s1 == 0 && s2 == 0 && s3 == 0 {
        return true;
    }
    // NAT64 well-known 64:ff9b::/96 & local-use 64:ff9b:1::/48
    if s0 == 0x0064 && s1 == 0xff9b && ((s2 == 0 && s3 == 0 && s4 == 0 && s5 == 0) || s2 == 0x0001) {
        return true;
    }
    // Teredo 2001:0000::/32, ORCHIDv2 2001:20::/28, Documentation 2001:db8::/32
    if s0 == 0x2001 && (s1 == 0x0000 || (s1 & 0xfff0) == 0x0020 || s1 == 0x0db8) {
        return true;
    }
    // 6to4 2002::/16
    if s0 == 0x2002 {
        return true;
    }
    // Link-local fe80::/10, deprecated site-local fec0::/10, unique local fc00::/7
    (s0 & 0xffc0) == 0xfe80 || (s0 & 0xffc0) == 0xfec0 || (s0 & 0xfe00) == 0xfc00
}

fn is_blocked_private_host(hostname: &str) -> bool {
    let without_zone = hostname.split('%').next().unwrap_or(hostname);
    let host = without_zone
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase();

    if host.is_empty()
        || host == "localhost"
        || host == "0.0.0.0"
        || host == "::1"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
    {
        return true;
    }

    if let Ok(ipv4) = host.parse::<Ipv4Addr>() {
        return is_blocked_ipv4(ipv4);
    }

    if let Ok(ipv6) = host.parse::<Ipv6Addr>() {
        return is_blocked_ipv6(ipv6);
    }

    false
}

fn normalize_validated_openai_url(
    raw_base_url: &str,
    has_api_key: bool,
    allow_insecure_http_upstream: bool,
    allow_loopback_for_tests: bool,
) -> Result<(Url, String, u16, bool), String> {
    let mut parsed =
        Url::parse(raw_base_url.trim()).map_err(|_| "Invalid endpoint URL.".to_string())?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err("Endpoint URL must use http:// or https://.".to_string());
    }
    if parsed.port() == Some(0) {
        return Err("Invalid endpoint port 0.".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Credentials in endpoint URL are not allowed.".to_string());
    }
    if scheme == "http" && has_api_key && !allow_insecure_http_upstream {
        return Err("External endpoints with an API key must use https:// to protect your credentials. Use Direct Browser mode for local HTTP servers.".to_string());
    }
    let raw_host = parsed
        .host_str()
        .ok_or_else(|| "Invalid endpoint URL.".to_string())?
        .to_string();
    let is_explicit_test_loopback = allow_loopback_for_tests
        && matches!(
            raw_host
                .trim()
                .trim_start_matches('[')
                .trim_end_matches(']'),
            "127.0.0.1" | "::1"
        );
    if !is_explicit_test_loopback && is_blocked_private_host(&raw_host) {
        return Err("Localhost and private network URLs must use Direct Browser mode so your browser connects directly to your local server.".to_string());
    }
    let clean_host = raw_host
        .split('%')
        .next()
        .unwrap_or(&raw_host)
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if clean_host.is_empty() {
        return Err("Invalid endpoint URL.".to_string());
    }
    if raw_host.ends_with('.') {
        let stripped = raw_host.trim_end_matches('.');
        if stripped.is_empty() {
            return Err("Invalid endpoint URL.".to_string());
        }
        parsed
            .set_host(Some(stripped))
            .map_err(|_| "Invalid endpoint URL.".to_string())?;
    }
    let port = parsed.port_or_known_default().unwrap_or(80);
    let needs_dns_pinning =
        clean_host.parse::<Ipv4Addr>().is_err() && clean_host.parse::<Ipv6Addr>().is_err();
    parsed.set_fragment(None);
    Ok((parsed, clean_host, port, needs_dns_pinning))
}

async fn validate_external_openai_url_cached(
    raw_base_url: &str,
    has_api_key: bool,
    allow_insecure_http_upstream: bool,
    allow_loopback_for_tests: bool,
    dns_cache: Option<&Mutex<DnsPinCache>>,
) -> Result<Url, String> {
    let (parsed, clean_host, port, needs_dns_pinning) = normalize_validated_openai_url(
        raw_base_url,
        has_api_key,
        allow_insecure_http_upstream,
        allow_loopback_for_tests,
    )?;
    if needs_dns_pinning {
        let now = Instant::now();
        let cached = dns_cache
            .and_then(|m| m.lock().ok())
            .and_then(|mut c| c.get_valid(&clean_host, now));
        let was_cached = cached.is_some();
        let ips = match cached {
            Some(list) => list,
            None => {
                let mut resolved: Vec<IpAddr> =
                    tokio::net::lookup_host((clean_host.as_str(), port))
                        .await
                        .map_err(|_| "Could not resolve endpoint hostname.".to_string())?
                        .map(|sa| sa.ip())
                        .collect();
                if resolved.is_empty() {
                    return Err("Endpoint hostname resolved to no addresses.".to_string());
                }
                resolved.sort_by_key(|ip| if ip.is_ipv4() { 0u8 } else { 1u8 });
                resolved
            }
        };
        for ip in &ips {
            if is_blocked_ip(*ip) {
                if let Some(mut guard) = dns_cache.and_then(|m| m.lock().ok()) {
                    guard.remove(&clean_host);
                }
                return Err("Endpoint hostname resolves to a private or loopback address. Use Direct Browser mode for local servers.".to_string());
            }
        }
        if !was_cached {
            let guard = dns_cache.and_then(|m| m.lock().ok());
            if let Some(mut guard) = guard {
                guard.insert(&clean_host, ips, now);
            }
        }
    }
    Ok(parsed)
}

#[cfg(test)]
async fn validate_external_openai_url(
    raw_base_url: &str,
    has_api_key: bool,
    allow_insecure_http_upstream: bool,
    allow_loopback_for_tests: bool,
) -> Result<Url, String> {
    validate_external_openai_url_cached(
        raw_base_url,
        has_api_key,
        allow_insecure_http_upstream,
        allow_loopback_for_tests,
        None,
    )
    .await
}

fn build_endpoint_target<F>(base: &Url, resolve_path: F) -> String
where
    F: FnOnce(&str) -> String,
{
    let path_only = base.path().trim_end_matches('/');
    let next_path = resolve_path(path_only);
    let mut out = base.clone();
    let normalized = if next_path.starts_with('/') {
        next_path
    } else {
        format!("/{next_path}")
    };
    out.set_path(&normalized);
    out.set_fragment(None);
    out.to_string()
}

fn has_versioned_api_suffix(clean_path: &str) -> bool {
    let trimmed = clean_path.trim_end_matches('/');
    let base = trimmed.strip_suffix("/openai").unwrap_or(trimmed);
    if trimmed.ends_with("/openai") && base.is_empty() {
        return true;
    }
    let last_seg = base.rsplit('/').next().unwrap_or("");
    if let Some(rest) = last_seg.strip_prefix('v') {
        !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit() || b == b'.')
    } else {
        trimmed.ends_with("/openai")
    }
}

fn resolve_openai_subpath(clean_path: &str, suffix: &str, host: &str) -> String {
    if suffix == "chat/completions" && host.eq_ignore_ascii_case("api.perplexity.ai") && clean_path.is_empty() {
        return "/chat/completions".to_string();
    }
    if has_versioned_api_suffix(clean_path) {
        format!("{clean_path}/{suffix}")
    } else {
        format!("{clean_path}/v1/{suffix}")
    }
}

fn normalize_discovered_models_payload(parsed_json: &Value) -> (Vec<String>, Vec<Value>) {
    let mut models: Vec<String> = Vec::new();
    let mut entries: Vec<Value> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    let items: Option<&Vec<Value>> = parsed_json
        .as_array()
        .or_else(|| parsed_json.get("data").and_then(|v| v.as_array()))
        .or_else(|| parsed_json.get("models").and_then(|v| v.as_array()));

    if let Some(arr) = items {
        for item in arr {
            if let Some(methods) = item.get("supportedGenerationMethods").and_then(|v| v.as_array()) {
                let supports_gen = methods.iter().any(|m| m.as_str() == Some("generateContent"));
                if !methods.is_empty() && !supports_gen {
                    continue;
                }
                let raw_id = item
                    .get("baseModelId")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .or_else(|| {
                        item.get("name")
                            .and_then(|v| v.as_str())
                            .map(|s| s.trim_start_matches("models/").trim())
                    });
                if let Some(id) = raw_id.filter(|s| !s.is_empty()) {
                    if !seen.insert(id.to_string()) {
                        continue;
                    }
                    models.push(id.to_string());
                    let mut obj = serde_json::Map::new();
                    obj.insert("id".to_string(), json!(id));
                    if let Some(lbl) = item.get("displayName").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
                        obj.insert("label".to_string(), json!(lbl));
                    }
                    if let Some(ctx) = item.get("inputTokenLimit").and_then(|v| v.as_u64()) {
                        obj.insert("contextLength".to_string(), json!(ctx));
                    }
                    if item.get("deprecationTime").is_some() || item.get("deprecated").and_then(|v| v.as_bool()) == Some(true) {
                        obj.insert("deprecated".to_string(), json!(true));
                    }
                    entries.push(Value::Object(obj));
                }
                continue;
            }

            let raw_id = item
                .get("id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| item.get("name").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()));
            if let Some(id) = raw_id {
                if !seen.insert(id.to_string()) {
                    continue;
                }
                models.push(id.to_string());
                let mut obj = serde_json::Map::new();
                obj.insert("id".to_string(), json!(id));
                let label = item
                    .get("display_name")
                    .and_then(|v| v.as_str())
                    .or_else(|| item.get("name").and_then(|v| v.as_str()))
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && *s != id);
                if let Some(l) = label {
                    obj.insert("label".to_string(), json!(l));
                }
                let ctx = item
                    .get("context_length")
                    .and_then(|v| v.as_u64())
                    .or_else(|| item.get("context_window").and_then(|v| v.as_u64()))
                    .or_else(|| item.get("max_model_len").and_then(|v| v.as_u64()));
                if let Some(c) = ctx {
                    obj.insert("contextLength".to_string(), json!(c));
                }
                let lifecycle = item
                    .get("lifecycle")
                    .and_then(|v| v.as_str())
                    .map(str::to_ascii_lowercase)
                    .unwrap_or_default();
                if lifecycle == "retired" || item.get("active").and_then(|v| v.as_bool()) == Some(false) {
                    obj.insert("retired".to_string(), json!(true));
                }
                if lifecycle == "deprecated"
                    || item.get("deprecated").and_then(|v| v.as_bool()) == Some(true)
                    || item.get("deprecation_date").is_some()
                    || item.get("expiration_date").is_some()
                {
                    obj.insert("deprecated".to_string(), json!(true));
                }
                if item
                    .get("capabilities")
                    .and_then(|c| c.get("thinking"))
                    .and_then(|t| t.get("supported"))
                    .and_then(|b| b.as_bool())
                    == Some(true)
                {
                    obj.insert("thinkingSupported".to_string(), json!(true));
                }
                entries.push(Value::Object(obj));
            }
        }
    }

    if entries.is_empty() {
        if let Some(res_id) = parsed_json.get("result").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
            models.push(res_id.to_string());
            entries.push(json!({ "id": res_id }));
        }
    }

    (models, entries)
}

fn extract_node_text(node: &Value) -> String {
    match node {
        Value::String(s) => s.clone(),
        Value::Array(arr) => arr
            .iter()
            .filter_map(|item| match item {
                Value::String(s) => Some(s.as_str()),
                Value::Object(map) => map.get("text").and_then(Value::as_str),
                _ => None,
            })
            .collect::<String>(),
        Value::Object(map) => map
            .get("text")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        _ => String::new(),
    }
}

struct SseRelayState<F> {
    byte_stream: BoxStream<'static, Result<axum::body::Bytes, reqwest::Error>>,
    raw_buf: Vec<u8>,
    buf_start: usize,
    pending: VecDeque<Event>,
    finished: bool,
    saw_done: bool,
    saw_error: bool,
    started_at: Instant,
    _permit: Option<tokio::sync::OwnedSemaphorePermit>,
    on_data: F,
}

fn describe_gemini_incomplete_status(status: Option<&str>, errors: &[GeminiSseError]) -> Option<String> {
    let st = status?.trim();
    if st.is_empty() || st == "completed" {
        return None;
    }
    match st {
        "incomplete" => Some(
            "Gemini stopped early before finishing (max output limit reached or output truncated). Increase Response Length in System or set it to 0 for model max."
                .to_string(),
        ),
        "budget_exceeded" => {
            Some("Gemini stopped generation because the request budget was exceeded.".to_string())
        }
        "cancelled" => Some("Gemini cancelled the generation before completing.".to_string()),
        "requires_action" => {
            Some("Gemini stopped waiting for an unsupported tool action.".to_string())
        }
        "requires_continuation" => {
            Some("Gemini reached its continuation limit before finishing the response.".to_string())
        }
        "failed" => {
            let first_msg = errors.iter().find_map(|e| {
                e.message
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .or_else(|| e.code.as_deref().map(str::trim).filter(|s| !s.is_empty()))
            });
            Some(match first_msg {
                Some(m) => format!("Gemini failed before completing: {m}"),
                None => "Gemini reported that the generation failed before completing.".to_string(),
            })
        }
        "in_progress" | "queued" => {
            Some("Upstream Gemini stream disconnected before completing.".to_string())
        }
        other => Some(format!("Gemini stopped early with status \"{other}\".")),
    }
}

fn make_sse_relay<F>(
    resp: reqwest::Response,
    initial_comments: &[&'static str],
    permit: Option<tokio::sync::OwnedSemaphorePermit>,
    on_data: F,
) -> Sse<impl futures_util::Stream<Item = Result<Event, Infallible>>>
where
    F: FnMut(Option<&str>, bool, &mut VecDeque<Event>, &mut bool) + Send + 'static,
{
    let mut pending = VecDeque::with_capacity(initial_comments.len());
    for comment in initial_comments {
        pending.push_back(Event::default().comment(*comment));
    }
    let initial = SseRelayState {
        byte_stream: Box::pin(resp.bytes_stream()),
        raw_buf: Vec::new(),
        buf_start: 0,
        pending,
        finished: false,
        saw_done: false,
        saw_error: false,
        started_at: Instant::now(),
        _permit: permit,
        on_data,
    };

    let event_stream = stream::unfold(initial, |mut st| async move {
        loop {
            if let Some(ev) = st.pending.pop_front() {
                return Some((Ok::<Event, Infallible>(ev), st));
            }
            if st.finished {
                return None;
            }
            if st.started_at.elapsed() > UPSTREAM_STREAM_MAX_DURATION {
                st.finished = true;
                st.saw_error = true;
                let payload = json!({ "error": "Upstream stream exceeded maximum duration." }).to_string();
                return Some((Ok(Event::default().data(payload)), st));
            }

            match tokio::time::timeout(UPSTREAM_STREAM_IDLE_TIMEOUT, st.byte_stream.next()).await {
                Ok(Some(Ok(chunk))) => {
                    let buffered = st.raw_buf.len().saturating_sub(st.buf_start);
                    if buffered.saturating_add(chunk.len()) > MAX_SSE_BUFFER_BYTES {
                        st.finished = true;
                        st.saw_error = true;
                        let payload = json!({ "error": "Upstream stream chunk exceeded safety limit." }).to_string();
                        return Some((Ok(Event::default().data(payload)), st));
                    }
                    st.raw_buf.extend_from_slice(&chunk);
                    while let Some(rel_pos) = st.raw_buf[st.buf_start..]
                        .iter()
                        .position(|b| *b == b'\n')
                    {
                        let end = st.buf_start + rel_pos;
                        let line_cow = String::from_utf8_lossy(&st.raw_buf[st.buf_start..end]);
                        st.buf_start = end + 1;
                        let line = line_cow.trim();
                        if let Some(data) = line.strip_prefix("data:") {
                            let trimmed = data.trim();
                            if trimmed == "[DONE]" {
                                st.finished = true;
                                st.saw_done = true;
                                if !st.saw_error {
                                    (st.on_data)(None, true, &mut st.pending, &mut st.saw_error);
                                }
                                if !st.saw_error {
                                    st.pending
                                        .push_back(Event::default().data(r#"{"done":true}"#));
                                }
                                break;
                            }
                            if st.pending.len() >= MAX_PENDING_SSE_EVENTS {
                                st.finished = true;
                                st.saw_error = true;
                                st.pending.push_back(Event::default().data(
                                    json!({ "error": "Upstream stream event queue exceeded safety limit." }).to_string(),
                                ));
                                break;
                            }
                            (st.on_data)(Some(trimmed), false, &mut st.pending, &mut st.saw_error);
                            if st.saw_error {
                                st.finished = true;
                                break;
                            }
                        }
                    }
                    if st.buf_start == st.raw_buf.len() {
                        st.raw_buf.clear();
                        st.buf_start = 0;
                    } else if st.buf_start > 4096 || st.buf_start * 2 >= st.raw_buf.len() {
                        st.raw_buf.drain(..st.buf_start);
                        st.buf_start = 0;
                    }
                }
                Ok(Some(Err(err))) => {
                    st.finished = true;
                    st.saw_error = true;
                    let payload = json!({ "error": sanitize_upstream_error(&err.to_string(), StatusCode::BAD_GATEWAY) }).to_string();
                    return Some((Ok(Event::default().data(payload)), st));
                }
                Err(_) => {
                    st.finished = true;
                    st.saw_error = true;
                    let payload = json!({ "error": "Upstream stream timed out due to inactivity." }).to_string();
                    return Some((Ok(Event::default().data(payload)), st));
                }
                Ok(None) => {
                    st.finished = true;
                    if st.buf_start < st.raw_buf.len() && !st.saw_error {
                        let tail_cow = String::from_utf8_lossy(&st.raw_buf[st.buf_start..]);
                        let tail = tail_cow.trim();
                        if let Some(data) = tail.strip_prefix("data:") {
                            let trimmed = data.trim();
                            if trimmed == "[DONE]" {
                                st.saw_done = true;
                            } else {
                                (st.on_data)(
                                    Some(trimmed),
                                    false,
                                    &mut st.pending,
                                    &mut st.saw_error,
                                );
                            }
                        }
                        st.raw_buf.clear();
                        st.buf_start = 0;
                    }
                    if !st.saw_error {
                        (st.on_data)(None, st.saw_done, &mut st.pending, &mut st.saw_error);
                    }
                    if !st.saw_error {
                        st.pending
                            .push_back(Event::default().data(r#"{"done":true}"#));
                    }
                }
            }
        }
    });

    Sse::new(event_stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(10)))
}

async fn health() -> Json<HealthResp> {
    Json(HealthResp {
        ok: true,
        version: env!("CARGO_PKG_VERSION"),
    })
}

async fn api_not_found() -> Response {
    json_error(StatusCode::NOT_FOUND, "API route not found.")
}

async fn test_gemini(
    State(state): State<Arc<AppState>>,
    Json(req): Json<GeminiTestReq>,
) -> impl IntoResponse {
    let Ok(_permit) = state.proxy_semaphore.clone().try_acquire_owned() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Server busy handling active requests. Please try again shortly.",
        );
    };
    let api_key = match resolve_gemini_api_key(
        &state,
        req.override_api_key.as_deref(),
        req.api_key.as_deref(),
    ) {
        Ok(k) => k,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };

    let model = match normalize_gemini_model(req.model.as_deref()) {
        Ok(m) => m,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let thinking_level = if supports_gemini_minimal_thinking(&model) {
        "minimal"
    } else {
        "low"
    };

    let payload = json!({
        "model": model,
        "input": [{ "type": "user_input", "content": [{ "type": "text", "text": "Ping. Reply with ok." }] }],
        "generation_config": { "thinking_level": thinking_level },
        "stream": false,
        "store": false,
    });

    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    headers.insert(USER_AGENT, HeaderValue::from_static("aistudio-build"));
    match parse_required_header_value(&api_key) {
        Ok(val) => {
            headers.insert("x-goog-api-key", val);
        }
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    }

    let send_res = tokio::time::timeout(
        UPSTREAM_CHAT_HEADER_TIMEOUT,
        state
            .http
            .post(GEMINI_INTERACTIONS_URL)
            .headers(headers)
            .json(&payload)
            .send(),
    )
    .await;

    match send_res {
        Ok(Ok(resp)) if resp.status().is_success() => {
            Json(json!({ "ok": true, "model": model })).into_response()
        }
        Ok(Ok(resp)) => {
            let status = StatusCode::from_u16(resp.status().as_u16())
                .unwrap_or(StatusCode::BAD_GATEWAY);
            if status.is_redirection() {
                return json_error(
                    StatusCode::BAD_GATEWAY,
                    "Upstream redirects are blocked for security.",
                );
            }
            let err_txt = tokio::time::timeout(
                UPSTREAM_GET_TIMEOUT,
                read_body_capped(resp, MAX_UPSTREAM_ERROR_BYTES),
            )
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default();
            json_error(status, sanitize_upstream_error(&err_txt, status))
        }
        Ok(Err(err)) => json_error(
            StatusCode::BAD_REQUEST,
            sanitize_upstream_error(&err.to_string(), StatusCode::BAD_REQUEST),
        ),
        Err(_) => json_error(
            StatusCode::BAD_REQUEST,
            "Upstream server timed out waiting for response.",
        ),
    }
}

async fn proxy_gemini_models(
    State(state): State<Arc<AppState>>,
    Json(req): Json<GeminiTestReq>,
) -> impl IntoResponse {
    let Ok(_permit) = state.proxy_semaphore.clone().try_acquire_owned() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Server busy handling active requests. Please try again shortly.",
        );
    };
    let api_key = match resolve_gemini_api_key(
        &state,
        req.override_api_key.as_deref(),
        req.api_key.as_deref(),
    ) {
        Ok(k) => k,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let key_header = match parse_required_header_value(&api_key) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let mut models: Vec<String> = Vec::new();
    let mut entries: Vec<Value> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut page_token = String::new();

    for _ in 0..5 {
        let Ok(mut url) = Url::parse("https://generativelanguage.googleapis.com/v1beta/models") else {
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Invalid Gemini models URL.");
        };
        {
            let mut pairs = url.query_pairs_mut();
            pairs.append_pair("pageSize", "1000");
            if !page_token.is_empty() {
                pairs.append_pair("pageToken", &page_token);
            }
        }
        let mut headers = HeaderMap::new();
        headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
        headers.insert("x-goog-api-key", key_header.clone());
        let resp = match tokio::time::timeout(
            UPSTREAM_GET_TIMEOUT,
            state.http.get(url).headers(headers).send(),
        )
        .await
        {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => {
                return json_error(
                    StatusCode::BAD_REQUEST,
                    sanitize_upstream_error(&e.to_string(), StatusCode::BAD_REQUEST),
                )
            }
            Err(_) => {
                return json_error(
                    StatusCode::BAD_REQUEST,
                    "Upstream Gemini model list timed out.",
                )
            }
        };
        let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
        if !status.is_success() {
            let err_txt = tokio::time::timeout(
                UPSTREAM_GET_TIMEOUT,
                read_body_capped(resp, MAX_UPSTREAM_ERROR_BYTES),
            )
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default();
            return json_error(status, sanitize_upstream_error(&err_txt, status));
        }
        let text = match tokio::time::timeout(
            UPSTREAM_GET_TIMEOUT,
            read_body_capped(resp, MAX_UPSTREAM_JSON_BYTES),
        )
        .await
        {
            Ok(Ok(t)) => t,
            Ok(Err(msg)) => {
                return json_error(
                    StatusCode::BAD_GATEWAY,
                    sanitize_upstream_error(&msg, StatusCode::BAD_GATEWAY),
                )
            }
            Err(_) => {
                return json_error(
                    StatusCode::GATEWAY_TIMEOUT,
                    "Upstream Gemini model list body timed out.",
                )
            }
        };
        let Ok(parsed_json) = serde_json::from_str::<Value>(&text) else {
            return json_error(StatusCode::BAD_GATEWAY, "Invalid Gemini models JSON.");
        };
        let (page_models, page_entries) = normalize_discovered_models_payload(&parsed_json);
        for (m, e) in page_models.into_iter().zip(page_entries) {
            if seen.insert(m.clone()) {
                models.push(m);
                entries.push(e);
            }
        }
        if let Some(next_tok) = parsed_json
            .get("nextPageToken")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            page_token = next_tok.to_string();
        } else {
            break;
        }
    }

    Json(json!({ "models": models, "entries": entries })).into_response()
}

async fn chat_gemini(
    State(state): State<Arc<AppState>>,
    Json(req): Json<GeminiChatReq>,
) -> impl IntoResponse {
    if req.messages.len() > MAX_MESSAGES_COUNT {
        return json_error(StatusCode::PAYLOAD_TOO_LARGE, "Message history exceeds maximum turn limit.");
    }
    if req.messages.iter().any(|m| m.content.len() > MAX_MESSAGE_CONTENT_BYTES) {
        return json_error(StatusCode::PAYLOAD_TOO_LARGE, "A message exceeds maximum allowed length.");
    }
    if req
        .system_instruction
        .as_deref()
        .map(|s| s.len() > MAX_MESSAGE_CONTENT_BYTES)
        .unwrap_or(false)
    {
        return json_error(StatusCode::PAYLOAD_TOO_LARGE, "System instruction exceeds maximum allowed length.");
    }
    let Ok(permit) = state.proxy_semaphore.clone().try_acquire_owned() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Server busy handling active requests. Please try again shortly.",
        );
    };
    let api_key = match resolve_gemini_api_key(
        &state,
        req.override_api_key.as_deref(),
        req.api_key.as_deref(),
    ) {
        Ok(k) => k,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };

    let model = match normalize_gemini_model(req.model.as_deref()) {
        Ok(m) => m,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let should_stream = req.stream.unwrap_or(true);
    let request_reasoning = req.request_reasoning.unwrap_or(true);
    let thinking_level =
        resolve_thinking_level(&model, req.thinking_level.as_deref(), request_reasoning);

    let phi_raw = req
        .post_history_instructions
        .as_deref()
        .map(str::trim)
        .unwrap_or("");
    if phi_raw.len() > MAX_MESSAGE_CONTENT_BYTES {
        return json_error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "Post-history instructions exceed maximum allowed length.",
        );
    }
    let sys_raw = req
        .system_instruction
        .as_deref()
        .map(str::trim)
        .unwrap_or("");
    let system_instruction = if !phi_raw.is_empty() {
        sys_raw
            .strip_suffix(phi_raw)
            .map(str::trim_end)
            .unwrap_or(sys_raw)
    } else {
        sys_raw
    };
    // Inline system turns inside messages (including depth-0 post-history instructions)
    // are downgraded to labeled user turns inside build_interaction_steps.
    let mut gemini_turns: Vec<ChatTurn> = req
        .messages
        .iter()
        .map(|m| ChatTurn {
            role: m.role.clone(),
            content: m.content.clone(),
            attachments: m.attachments.clone(),
        })
        .collect();
    if !phi_raw.is_empty() {
        gemini_turns.push(ChatTurn {
            role: "system".to_string(),
            content: phi_raw.to_string(),
            attachments: Vec::new(),
        });
    }
    let steps = build_interaction_steps(&gemini_turns);

    let mut gen_config = serde_json::Map::new();
    gen_config.insert("thinking_level".to_string(), json!(thinking_level));
    if request_reasoning {
        gen_config.insert("thinking_summaries".to_string(), json!("auto"));
    }
    if let Some(seed_val) = req
        .seed
        .filter(|v| v.is_finite() && *v > 0.0 && *v <= MAX_SAFE_SEED)
    {
        gen_config.insert("seed".to_string(), json!(seed_val.floor() as u64));
    }
    if !is_gemini_no_sampling_override(&model) {
        if let Some(temp) = req.temperature.filter(|v| v.is_finite() && *v >= 0.0) {
            gen_config.insert("temperature".to_string(), json!(temp.min(2.0)));
        }
        if let Some(tp) = req.top_p.filter(|v| v.is_finite() && *v >= 0.0) {
            gen_config.insert("top_p".to_string(), json!(tp.min(1.0)));
        }
    }
    if let Some(mt) = req.max_tokens.filter(|v| *v > 0) {
        gen_config.insert("max_output_tokens".to_string(), json!(mt.min(65_536)));
    }
    if let Some(raw_stops) = req.stop_strings {
        let stops: Vec<String> = raw_stops
            .into_iter()
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.chars().take(256).collect())
            .take(16)
            .collect();
        if !stops.is_empty() {
            gen_config.insert("stop_sequences".to_string(), json!(stops));
        }
    }
    merge_safe_additional_params(&mut gen_config, req.additional_params);

    let mut payload = serde_json::Map::new();
    payload.insert("model".to_string(), json!(model));
    payload.insert("input".to_string(), Value::Array(steps));
    if !system_instruction.is_empty() {
        payload.insert("system_instruction".to_string(), json!(system_instruction));
    }
    if !gen_config.is_empty() {
        payload.insert("generation_config".to_string(), Value::Object(gen_config));
    }
    payload.insert("stream".to_string(), json!(should_stream));
    payload.insert("store".to_string(), json!(false));

    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    headers.insert(USER_AGENT, HeaderValue::from_static("aistudio-build"));
    headers.insert(
        ACCEPT,
        HeaderValue::from_static(if should_stream {
            "text/event-stream"
        } else {
            "application/json"
        }),
    );
    match parse_required_header_value(&api_key) {
        Ok(val) => {
            headers.insert("x-goog-api-key", val);
        }
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    }

    let resp = match tokio::time::timeout(
        UPSTREAM_CHAT_HEADER_TIMEOUT,
        state
            .http
            .post(GEMINI_INTERACTIONS_URL)
            .headers(headers)
            .json(&Value::Object(payload))
            .send(),
    )
    .await
    {
        Ok(Ok(r)) if r.status().is_success() => r,
        Ok(Ok(r)) => {
            let status = StatusCode::from_u16(r.status().as_u16())
                .unwrap_or(StatusCode::BAD_GATEWAY);
            if status.is_redirection() {
                return json_error(
                    StatusCode::BAD_REQUEST,
                    "Upstream redirects are blocked for security.",
                );
            }
            let err_txt = tokio::time::timeout(
                UPSTREAM_GET_TIMEOUT,
                read_body_capped(r, MAX_UPSTREAM_ERROR_BYTES),
            )
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default();
            return json_error(status, sanitize_upstream_error(&err_txt, status));
        }
        Ok(Err(err)) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                sanitize_upstream_error(&err.to_string(), StatusCode::INTERNAL_SERVER_ERROR),
            );
        }
        Err(_) => {
            return json_error(
                StatusCode::GATEWAY_TIMEOUT,
                "Upstream server timed out waiting for response headers.",
            );
        }
    };

    if !should_stream {
        let raw_json = match tokio::time::timeout(
            UPSTREAM_CHAT_HEADER_TIMEOUT,
            read_body_capped(resp, MAX_UPSTREAM_JSON_BYTES),
        )
        .await
        {
            Ok(Ok(s)) => s,
            Ok(Err(err)) => {
                return json_error(
                    StatusCode::BAD_GATEWAY,
                    sanitize_upstream_error(&err, StatusCode::BAD_GATEWAY),
                )
            }
            Err(_) => {
                return json_error(
                    StatusCode::GATEWAY_TIMEOUT,
                    "Upstream server timed out sending response.",
                )
            }
        };
        let json_body: Value = match serde_json::from_str(&raw_json) {
            Ok(v) => v,
            Err(err) => {
                return json_error(
                    StatusCode::BAD_GATEWAY,
                    sanitize_upstream_error(&err.to_string(), StatusCode::BAD_GATEWAY),
                )
            }
        };
        let mut delta = json_body
            .get("output_text")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_default();
        if delta.is_empty() {
            if let Some(outputs) = json_body.get("outputs").and_then(Value::as_array) {
                delta = outputs
                    .iter()
                    .filter(|o| {
                        let t = o.get("type").and_then(Value::as_str);
                        t == Some("text") || t.is_none()
                    })
                    .filter_map(|o| {
                        o.get("text")
                            .map(extract_node_text)
                            .or_else(|| o.get("content").map(extract_node_text))
                    })
                    .filter(|t| !t.is_empty())
                    .collect::<Vec<_>>()
                    .join("");
            }
        }
        let reasoning = if request_reasoning {
            let from_steps = json_body
                .get("steps")
                .and_then(Value::as_array)
                .map(|steps| {
                    steps
                        .iter()
                        .filter(|s| s.get("type").and_then(Value::as_str) == Some("thought"))
                        .filter_map(|s| s.get("summary").map(extract_node_text))
                        .filter(|t| !t.is_empty())
                        .collect::<Vec<_>>()
                        .join("\n\n")
                })
                .unwrap_or_default();
            if !from_steps.is_empty() {
                from_steps
            } else if let Some(outputs) = json_body.get("outputs").and_then(Value::as_array) {
                outputs
                    .iter()
                    .filter(|o| {
                        matches!(
                            o.get("type").and_then(Value::as_str),
                            Some("thought" | "thought_summary")
                        )
                    })
                    .filter_map(|o| {
                        o.get("summary")
                            .map(extract_node_text)
                            .or_else(|| o.get("text").map(extract_node_text))
                            .or_else(|| o.get("content").map(extract_node_text))
                    })
                    .filter(|t| !t.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n\n")
            } else {
                String::new()
            }
        } else {
            String::new()
        };
        let parsed_errors: Vec<GeminiSseError> = json_body
            .get("errors")
            .and_then(|v| serde_json::from_value::<Vec<GeminiSseError>>(v.clone()).ok())
            .unwrap_or_default();
        let status_err = describe_gemini_incomplete_status(
            json_body.get("status").and_then(Value::as_str),
            &parsed_errors,
        );
        let mut resp_obj = serde_json::Map::new();
        resp_obj.insert("delta".to_string(), json!(delta));
        resp_obj.insert("reasoning".to_string(), json!(reasoning));
        resp_obj.insert("done".to_string(), json!(true));
        if let Some(usage) =
            extract_gemini_usage(json_body.get("usage"), json_body.get("usageMetadata"))
        {
            resp_obj.insert("usage".to_string(), json!(usage));
        }
        if let Some(msg) = status_err {
            resp_obj.insert(
                "error".to_string(),
                json!(sanitize_upstream_error(&msg, StatusCode::BAD_GATEWAY)),
            );
        }
        return Json(Value::Object(resp_obj)).into_response();
    }

    let mut saw_thought_delta = false;
    let mut saw_lifecycle = false;
    let mut latest_status: Option<String> = None;
    let mut latest_errors: Vec<GeminiSseError> = Vec::new();
    let mut latest_usage: Option<UsagePayload> = None;
    let initial_comments: &[&'static str] = if request_reasoning {
        &["connected", "thinking"]
    } else {
        &["connected"]
    };
    make_sse_relay(
        resp,
        initial_comments,
        Some(permit),
        move |raw_opt, _saw_done, pending, saw_error| {
        let Some(raw_data) = raw_opt else {
            if saw_lifecycle {
                if let Some(msg) =
                    describe_gemini_incomplete_status(latest_status.as_deref(), &latest_errors)
                {
                    pending.push_back(Event::default().data(encode_sse_kv(
                        "error",
                        &sanitize_upstream_error(&msg, StatusCode::BAD_GATEWAY),
                    )));
                    *saw_error = true;
                }
            }
            if !*saw_error {
                if let Some(usage) = latest_usage.take() {
                    pending.push_back(
                        Event::default().data(json!({ "usage": usage }).to_string()),
                    );
                }
            }
            return;
        };
        let Ok(event) = serde_json::from_str::<GeminiSseEvent>(raw_data) else {
            return;
        };
        match event.event_type.as_deref() {
            Some("interaction.created") => {
                saw_lifecycle = true;
                if let Some(inter) = event.interaction {
                    if inter.status.is_some() {
                        latest_status = inter.status;
                    }
                    if let Some(errs) = inter.errors {
                        latest_errors = errs;
                    }
                    if let Some(usage) = extract_gemini_usage(inter.usage.as_ref(), None) {
                        merge_usage(&mut latest_usage, usage);
                    }
                }
            }
            Some("interaction.status_update") => {
                saw_lifecycle = true;
                if event.status.is_some() {
                    latest_status = event.status;
                }
            }
            Some("interaction.completed") => {
                saw_lifecycle = true;
                if let Some(inter) = event.interaction {
                    if inter.status.is_some() {
                        latest_status = inter.status;
                    }
                    if let Some(errs) = inter.errors {
                        latest_errors = errs;
                    }
                    if let Some(usage) = extract_gemini_usage(inter.usage.as_ref(), None) {
                        merge_usage(&mut latest_usage, usage);
                    }
                }
            }
            Some("step.start") => {
                saw_thought_delta = false;
            }
            Some("step.delta") => {
                if let Some(delta_obj) = event.delta {
                    match delta_obj.kind.as_deref() {
                        Some("text") => {
                            let txt = delta_obj
                                .text
                                .as_deref()
                                .filter(|t| !t.is_empty())
                                .map(str::to_string)
                                .or_else(|| {
                                    delta_obj
                                        .content
                                        .as_ref()
                                        .map(extract_node_text)
                                        .filter(|t| !t.is_empty())
                                })
                                .unwrap_or_default();
                            if !txt.is_empty() {
                                pending.push_back(Event::default().data(encode_sse_kv("delta", &txt)));
                            }
                        }
                        Some("thought" | "thought_summary") if request_reasoning => {
                            let thought = delta_obj
                                .text
                                .as_deref()
                                .filter(|t| !t.is_empty())
                                .map(str::to_string)
                                .or_else(|| {
                                    delta_obj
                                        .content
                                        .as_ref()
                                        .map(extract_node_text)
                                        .filter(|t| !t.is_empty())
                                })
                                .or_else(|| {
                                    delta_obj
                                        .summary
                                        .as_ref()
                                        .map(extract_node_text)
                                        .filter(|t| !t.is_empty())
                                })
                                .unwrap_or_default();
                            if !thought.is_empty() {
                                saw_thought_delta = true;
                                pending.push_back(
                                    Event::default().data(encode_sse_kv("reasoning", &thought)),
                                );
                            }
                        }
                        _ => {}
                    }
                }
            }
            Some("step.stop") if request_reasoning => {
                if !saw_thought_delta {
                    if let Some(step_obj) = event.step {
                        if step_obj.kind.as_deref() == Some("thought") {
                            if let Some(sum) = step_obj.summary.as_ref() {
                                let sum_text = extract_node_text(sum);
                                if !sum_text.is_empty() {
                                    pending.push_back(
                                        Event::default().data(encode_sse_kv("reasoning", &sum_text)),
                                    );
                                }
                            }
                        }
                    }
                }
                saw_thought_delta = false;
            }
            Some("error") => {
                let msg = event
                    .error
                    .as_ref()
                    .and_then(|e| e.message.as_deref().or(e.code.as_deref()))
                    .unwrap_or("Gemini stream returned an error.");
                pending.push_back(Event::default().data(encode_sse_kv(
                    "error",
                    &sanitize_upstream_error(msg, StatusCode::BAD_GATEWAY),
                )));
                *saw_error = true;
            }
            _ => {}
        }
    })
    .into_response()
}

fn build_anthropic_messages(raw_messages: &[ChatTurn]) -> Vec<Value> {
    let mut cleaned = normalize_turn_sequence(raw_messages, true);
    if cleaned.is_empty() {
        cleaned.push(NormalizedTurn {
            role: "user",
            content: "[Begin the scene]".to_string(),
            attachments: Vec::new(),
        });
    }
    if cleaned.first().map(|t| t.role) == Some("assistant") {
        cleaned.insert(
            0,
            NormalizedTurn {
                role: "user",
                content: "[Scene opens]".to_string(),
                attachments: Vec::new(),
            },
        );
    }
    cleaned
        .into_iter()
        .map(|turn| {
            if turn.role != "user" || turn.attachments.is_empty() {
                return json!({
                    "role": turn.role,
                    "content": if turn.content.is_empty() { " " } else { turn.content.as_str() }
                });
            }
            let mut blocks: Vec<Value> = Vec::new();
            for (mime, data) in turn.attachments {
                blocks.push(json!({
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": mime,
                        "data": data,
                    }
                }));
            }
            if !turn.content.is_empty() {
                blocks.push(json!({ "type": "text", "text": turn.content }));
            }
            json!({ "role": "user", "content": blocks })
        })
        .collect()
}

async fn test_anthropic(
    State(state): State<Arc<AppState>>,
    Json(req): Json<AnthropicTestReq>,
) -> impl IntoResponse {
    let Ok(_permit) = state.proxy_semaphore.clone().try_acquire_owned() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Server busy handling active requests. Please try again shortly.",
        );
    };
    let Some(api_key) = req
        .api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return json_error(StatusCode::BAD_REQUEST, "Anthropic API key is required.");
    };
    let key_header = match parse_required_header_value(api_key) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let model = req
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("claude-sonnet-5-6");
    if model.len() > MAX_MODEL_NAME_BYTES {
        return json_error(StatusCode::BAD_REQUEST, "Invalid Anthropic model name.");
    }
    let parsed = match validate_external_openai_url_cached(
        req.base_url.as_deref().unwrap_or("https://api.anthropic.com"),
        true,
        state.allow_insecure_http_upstream,
        state_allows_test_loopback(&state),
        Some(&state.dns_cache),
    )
    .await
    {
        Ok(u) => u,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let target = build_endpoint_target(&parsed, |clean_path| {
        if clean_path.ends_with("/v1/messages") || clean_path.ends_with("/messages") {
            clean_path.to_string()
        } else if clean_path.ends_with("/v1") {
            format!("{clean_path}/messages")
        } else {
            format!("{clean_path}/v1/messages")
        }
    });
    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
    headers.insert("x-api-key", key_header);
    headers.insert(
        "anthropic-version",
        HeaderValue::from_static(ANTHROPIC_API_VERSION),
    );
    let payload = json!({
        "model": model,
        "max_tokens": 16,
        "messages": [{ "role": "user", "content": "Ping. Reply with ok." }]
    });
    match tokio::time::timeout(
        UPSTREAM_GET_TIMEOUT,
        state.http.post(target).headers(headers).json(&payload).send(),
    )
    .await
    {
        Ok(Ok(r)) if r.status().is_success() => {
            Json(json!({ "ok": true, "model": model })).into_response()
        }
        Ok(Ok(r)) => {
            let status = StatusCode::from_u16(r.status().as_u16())
                .unwrap_or(StatusCode::BAD_GATEWAY);
            let err_txt = tokio::time::timeout(
                UPSTREAM_GET_TIMEOUT,
                read_body_capped(r, MAX_UPSTREAM_ERROR_BYTES),
            )
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default();
            json_error(status, sanitize_upstream_error(&err_txt, status))
        }
        Ok(Err(e)) => json_error(
            StatusCode::BAD_REQUEST,
            sanitize_upstream_error(&e.to_string(), StatusCode::BAD_REQUEST),
        ),
        Err(_) => json_error(
            StatusCode::BAD_REQUEST,
            "Upstream Anthropic test timed out.",
        ),
    }
}

async fn proxy_anthropic_models(
    State(state): State<Arc<AppState>>,
    Json(req): Json<AnthropicTestReq>,
) -> impl IntoResponse {
    let Ok(_permit) = state.proxy_semaphore.clone().try_acquire_owned() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Server busy handling active requests. Please try again shortly.",
        );
    };
    let Some(api_key) = req
        .api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return json_error(StatusCode::BAD_REQUEST, "Anthropic API key is required.");
    };
    let key_header = match parse_required_header_value(api_key) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let parsed = match validate_external_openai_url_cached(
        req.base_url.as_deref().unwrap_or("https://api.anthropic.com"),
        true,
        state.allow_insecure_http_upstream,
        state_allows_test_loopback(&state),
        Some(&state.dns_cache),
    )
    .await
    {
        Ok(u) => u,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };

    let mut models: Vec<String> = Vec::new();
    let mut entries: Vec<Value> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut after_id = String::new();

    for _ in 0..5 {
        let target = build_endpoint_target(&parsed, |clean_path| {
            if clean_path.ends_with("/v1") {
                format!("{clean_path}/models")
            } else {
                format!("{clean_path}/v1/models")
            }
        });
        let Ok(mut page_url) = Url::parse(&target) else {
            return json_error(StatusCode::BAD_REQUEST, "Invalid Anthropic models endpoint.");
        };
        {
            let mut pairs = page_url.query_pairs_mut();
            pairs.append_pair("limit", "1000");
            if !after_id.is_empty() {
                pairs.append_pair("after_id", &after_id);
            }
        }
        let mut headers = HeaderMap::new();
        headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
        headers.insert("x-api-key", key_header.clone());
        headers.insert("anthropic-version", HeaderValue::from_static(ANTHROPIC_API_VERSION));

        let resp = match tokio::time::timeout(
            UPSTREAM_GET_TIMEOUT,
            state.http.get(page_url).headers(headers).send(),
        )
        .await
        {
            Ok(Ok(r)) => r,
            Ok(Err(e)) => {
                return json_error(
                    StatusCode::BAD_REQUEST,
                    sanitize_upstream_error(&e.to_string(), StatusCode::BAD_REQUEST),
                )
            }
            Err(_) => {
                return json_error(
                    StatusCode::BAD_REQUEST,
                    "Upstream Anthropic model list timed out.",
                )
            }
        };
        let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
        if !status.is_success() {
            let err_txt = tokio::time::timeout(
                UPSTREAM_GET_TIMEOUT,
                read_body_capped(resp, MAX_UPSTREAM_ERROR_BYTES),
            )
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default();
            return json_error(status, sanitize_upstream_error(&err_txt, status));
        }
        let text = match tokio::time::timeout(
            UPSTREAM_GET_TIMEOUT,
            read_body_capped(resp, MAX_UPSTREAM_JSON_BYTES),
        )
        .await
        {
            Ok(Ok(t)) => t,
            Ok(Err(msg)) => {
                return json_error(
                    StatusCode::BAD_GATEWAY,
                    sanitize_upstream_error(&msg, StatusCode::BAD_GATEWAY),
                )
            }
            Err(_) => {
                return json_error(
                    StatusCode::GATEWAY_TIMEOUT,
                    "Upstream Anthropic model list body timed out.",
                )
            }
        };
        let Ok(parsed_json) = serde_json::from_str::<Value>(&text) else {
            return json_error(StatusCode::BAD_GATEWAY, "Invalid Anthropic models JSON.");
        };
        let (page_models, page_entries) = normalize_discovered_models_payload(&parsed_json);
        for (m, e) in page_models.into_iter().zip(page_entries) {
            if seen.insert(m.clone()) {
                models.push(m);
                entries.push(e);
            }
        }
        if parsed_json.get("has_more").and_then(|v| v.as_bool()) == Some(true) {
            if let Some(last_id) = parsed_json
                .get("last_id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                after_id = last_id.to_string();
            } else {
                break;
            }
        } else {
            break;
        }
    }

    Json(json!({ "models": models, "entries": entries })).into_response()
}

async fn proxy_anthropic_chat(
    State(state): State<Arc<AppState>>,
    Json(req): Json<AnthropicChatReq>,
) -> impl IntoResponse {
    if req.messages.len() > MAX_MESSAGES_COUNT {
        return json_error(StatusCode::PAYLOAD_TOO_LARGE, "Message history exceeds maximum turn limit.");
    }
    if req.messages.iter().any(|m| m.content.len() > MAX_MESSAGE_CONTENT_BYTES) {
        return json_error(StatusCode::PAYLOAD_TOO_LARGE, "A message exceeds maximum allowed length.");
    }
    let Ok(permit) = state.proxy_semaphore.clone().try_acquire_owned() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Server busy handling active requests. Please try again shortly.",
        );
    };
    let Some(api_key) = req
        .api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return json_error(StatusCode::BAD_REQUEST, "Anthropic API key is required.");
    };
    let key_header = match parse_required_header_value(api_key) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let model = req
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("claude-sonnet-5-6");
    if model.len() > MAX_MODEL_NAME_BYTES {
        return json_error(StatusCode::BAD_REQUEST, "Invalid Anthropic model name.");
    }
    let parsed = match validate_external_openai_url_cached(
        req.base_url.as_deref().unwrap_or("https://api.anthropic.com"),
        true,
        state.allow_insecure_http_upstream,
        state_allows_test_loopback(&state),
        Some(&state.dns_cache),
    )
    .await
    {
        Ok(u) => u,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let target = build_endpoint_target(&parsed, |clean_path| {
        if clean_path.ends_with("/v1/messages") || clean_path.ends_with("/messages") {
            clean_path.to_string()
        } else if clean_path.ends_with("/v1") {
            format!("{clean_path}/messages")
        } else {
            format!("{clean_path}/v1/messages")
        }
    });

    let should_stream = req.stream.unwrap_or(true);
    let enable_caching = req.enable_prompt_caching.unwrap_or(true);
    let max_tokens_raw = req.max_tokens.unwrap_or(2048).clamp(1, 64_000);
    let thinking_budget = req
        .thinking_budget_tokens
        .filter(|b| *b >= 1024)
        .map(|b| b.min(32_000))
        .unwrap_or(0);
    let effective_max_tokens = if thinking_budget > 0 {
        max_tokens_raw.max(thinking_budget + 1024)
    } else {
        max_tokens_raw
    };

    let sys_raw = req.system_instruction.as_deref().map(str::trim).unwrap_or("");
    let phi_raw = req.post_history_instructions.as_deref().map(str::trim).unwrap_or("");
    if sys_raw.len() > MAX_MESSAGE_CONTENT_BYTES || phi_raw.len() > MAX_MESSAGE_CONTENT_BYTES {
        return json_error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "System instruction exceeds maximum allowed length.",
        );
    }
    let base_sys = if !phi_raw.is_empty() {
        sys_raw.strip_suffix(phi_raw).map(str::trim_end).unwrap_or(sys_raw)
    } else {
        sys_raw
    };
    let mut system_blocks: Vec<Value> = Vec::new();
    if !base_sys.is_empty() {
        if enable_caching {
            system_blocks.push(json!({
                "type": "text",
                "text": base_sys,
                "cache_control": { "type": "ephemeral" }
            }));
        } else {
            system_blocks.push(json!({ "type": "text", "text": base_sys }));
        }
    }
    if !phi_raw.is_empty() {
        system_blocks.push(json!({ "type": "text", "text": phi_raw }));
    }

    let mut payload = serde_json::Map::new();
    payload.insert("model".to_string(), json!(model));
    payload.insert("max_tokens".to_string(), json!(effective_max_tokens));
    payload.insert("stream".to_string(), json!(should_stream));
    payload.insert(
        "messages".to_string(),
        Value::Array(build_anthropic_messages(&req.messages)),
    );
    if !system_blocks.is_empty() {
        payload.insert("system".to_string(), Value::Array(system_blocks));
    }
    if thinking_budget > 0 {
        payload.insert(
            "thinking".to_string(),
            json!({ "type": "enabled", "budget_tokens": thinking_budget }),
        );
    } else {
        if let Some(t) = req.temperature.filter(|v| v.is_finite() && *v >= 0.0) {
            payload.insert("temperature".to_string(), json!(t.min(1.0)));
        }
        if let Some(tp) = req.top_p.filter(|v| v.is_finite() && *v >= 0.0) {
            payload.insert("top_p".to_string(), json!(tp.min(1.0)));
        }
    }
    if let Some(raw_stops) = req.stop_strings {
        let stops: Vec<String> = raw_stops
            .into_iter()
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.chars().take(256).collect())
            .take(16)
            .collect();
        if !stops.is_empty() {
            payload.insert("stop_sequences".to_string(), json!(stops));
        }
    }
    merge_safe_additional_params(&mut payload, req.additional_params);

    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    headers.insert(
        ACCEPT,
        HeaderValue::from_static(if should_stream {
            "text/event-stream"
        } else {
            "application/json"
        }),
    );
    headers.insert("x-api-key", key_header);
    headers.insert(
        "anthropic-version",
        HeaderValue::from_static(ANTHROPIC_API_VERSION),
    );

    let resp = match tokio::time::timeout(
        UPSTREAM_CHAT_HEADER_TIMEOUT,
        state
            .http
            .post(target)
            .headers(headers)
            .json(&Value::Object(payload))
            .send(),
    )
    .await
    {
        Ok(Ok(r)) if r.status().is_success() => r,
        Ok(Ok(r)) => {
            let status = StatusCode::from_u16(r.status().as_u16())
                .unwrap_or(StatusCode::BAD_GATEWAY);
            let err_txt = tokio::time::timeout(
                UPSTREAM_GET_TIMEOUT,
                read_body_capped(r, MAX_UPSTREAM_ERROR_BYTES),
            )
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default();
            return json_error(status, sanitize_upstream_error(&err_txt, status));
        }
        Ok(Err(e)) => {
            return json_error(
                StatusCode::BAD_REQUEST,
                sanitize_upstream_error(&e.to_string(), StatusCode::BAD_REQUEST),
            );
        }
        Err(_) => {
            return json_error(
                StatusCode::BAD_REQUEST,
                "Upstream Anthropic request timed out.",
            );
        }
    };

    if !should_stream {
        let raw_json = match tokio::time::timeout(
            UPSTREAM_CHAT_HEADER_TIMEOUT,
            read_body_capped(resp, MAX_UPSTREAM_JSON_BYTES),
        )
        .await
        {
            Ok(Ok(s)) => s,
            Ok(Err(err)) => {
                return json_error(
                    StatusCode::BAD_GATEWAY,
                    sanitize_upstream_error(&err, StatusCode::BAD_GATEWAY),
                );
            }
            Err(_) => {
                return json_error(
                    StatusCode::GATEWAY_TIMEOUT,
                    "Upstream Anthropic response timed out.",
                );
            }
        };
        let body: Value = match serde_json::from_str(&raw_json) {
            Ok(v) => v,
            Err(err) => {
                return json_error(
                    StatusCode::BAD_GATEWAY,
                    sanitize_upstream_error(&err.to_string(), StatusCode::BAD_GATEWAY),
                );
            }
        };
        let mut delta = String::new();
        let mut reasoning = String::new();
        if let Some(arr) = body["content"].as_array() {
            for b in arr {
                match b["type"].as_str() {
                    Some("text") => {
                        if let Some(t) = b["text"].as_str() {
                            delta.push_str(t);
                        }
                    }
                    Some("thinking") => {
                        if let Some(th) = b["thinking"].as_str() {
                            if !reasoning.is_empty() {
                                reasoning.push_str("\n\n");
                            }
                            reasoning.push_str(th);
                        }
                    }
                    _ => {}
                }
            }
        }
        let mut out = json!({
            "delta": delta,
            "reasoning": reasoning,
            "done": true,
        });
        let p = body["usage"]["input_tokens"].as_u64();
        let c = body["usage"]["output_tokens"].as_u64();
        if p.is_some() || c.is_some() {
            let mut u = serde_json::Map::new();
            if let Some(pv) = p {
                u.insert("promptTokens".to_string(), json!(pv));
            }
            if let Some(cv) = c {
                u.insert("completionTokens".to_string(), json!(cv));
            }
            out["usage"] = Value::Object(u);
        }
        return Json(out).into_response();
    }

    let mut prompt_tokens: Option<u64> = None;
    let mut completion_tokens: Option<u64> = None;
    make_sse_relay(
        resp,
        &["connected"],
        Some(permit),
        move |raw_opt, _saw_done, pending, saw_error| {
            let Some(raw_data) = raw_opt else {
                if prompt_tokens.is_some() || completion_tokens.is_some() {
                    let mut u = serde_json::Map::new();
                    if let Some(pv) = prompt_tokens {
                        u.insert("promptTokens".to_string(), json!(pv));
                    }
                    if let Some(cv) = completion_tokens {
                        u.insert("completionTokens".to_string(), json!(cv));
                    }
                    pending.push_back(
                        Event::default().data(json!({ "usage": Value::Object(u) }).to_string()),
                    );
                }
                return;
            };
            let Ok(ev) = serde_json::from_str::<Value>(raw_data) else {
                return;
            };
            match ev["type"].as_str() {
                Some("error") => {
                    let msg = ev["error"]["message"]
                        .as_str()
                        .unwrap_or("Anthropic stream error.");
                    pending.push_back(Event::default().data(encode_sse_kv(
                        "error",
                        &sanitize_upstream_error(msg, StatusCode::BAD_GATEWAY),
                    )));
                    *saw_error = true;
                }
                Some("message_start") => {
                    if let Some(pv) = ev["message"]["usage"]["input_tokens"].as_u64() {
                        prompt_tokens = Some(pv);
                    }
                    if let Some(cv) = ev["message"]["usage"]["output_tokens"].as_u64() {
                        completion_tokens = Some(cv);
                    }
                }
                Some("content_block_delta") => match ev["delta"]["type"].as_str() {
                    Some("thinking_delta") => {
                        if let Some(th) = ev["delta"]["thinking"].as_str().filter(|s| !s.is_empty()) {
                            pending.push_back(Event::default().data(encode_sse_kv("reasoning", th)));
                        }
                    }
                    Some("text_delta") => {
                        if let Some(tx) = ev["delta"]["text"].as_str().filter(|s| !s.is_empty()) {
                            pending.push_back(Event::default().data(encode_sse_kv("delta", tx)));
                        }
                    }
                    _ => {}
                },
                Some("message_delta") => {
                    if let Some(pv) = ev["usage"]["input_tokens"].as_u64() {
                        prompt_tokens = Some(pv);
                    }
                    if let Some(cv) = ev["usage"]["output_tokens"].as_u64() {
                        completion_tokens = Some(cv);
                    }
                }
                _ => {}
            }
        },
    )
    .into_response()
}

async fn proxy_openai_models(
    State(state): State<Arc<AppState>>,
    Json(req): Json<OpenAiModelsReq>,
) -> impl IntoResponse {
    let Ok(_permit) = state.proxy_semaphore.clone().try_acquire_owned() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Server busy handling active requests. Please try again shortly.",
        );
    };
    let auth_header = match parse_optional_bearer_header(req.api_key.as_deref()) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let has_api_key = auth_header.is_some();
    let parsed = match validate_external_openai_url_cached(
        &req.base_url,
        has_api_key,
        state.allow_insecure_http_upstream,
        state_allows_test_loopback(&state),
        Some(&state.dns_cache),
    )
    .await
    {
        Ok(u) => u,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let host_str = parsed.host_str().unwrap_or("");
    let client = &state.http;
    let target = build_endpoint_target(&parsed, |clean_path| {
        resolve_openai_subpath(clean_path, "models", host_str)
    });

    let mut headers = HeaderMap::new();
    headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
    if let Some(auth_val) = auth_header {
        headers.insert(AUTHORIZATION, auth_val);
    }

    let send_res = tokio::time::timeout(
        UPSTREAM_GET_TIMEOUT,
        client.get(target).headers(headers).send(),
    )
    .await;

    match send_res {
        Ok(Ok(resp)) => {
            let status = StatusCode::from_u16(resp.status().as_u16())
                .unwrap_or(StatusCode::BAD_GATEWAY);
            if status.is_redirection() {
                return json_error(
                    StatusCode::BAD_REQUEST,
                    "Upstream redirects are blocked for security.",
                );
            }
            if !status.is_success() {
                let err_txt = tokio::time::timeout(
                    UPSTREAM_GET_TIMEOUT,
                    read_body_capped(resp, MAX_UPSTREAM_ERROR_BYTES),
                )
                .await
                .ok()
                .and_then(Result::ok)
                .unwrap_or_default();
                return json_error(status, sanitize_upstream_error(&err_txt, status));
            }
            let text = match tokio::time::timeout(
                UPSTREAM_GET_TIMEOUT,
                read_body_capped(resp, MAX_UPSTREAM_JSON_BYTES),
            )
            .await
            {
                Ok(Ok(t)) => t,
                Ok(Err(msg)) => {
                    return json_error(
                        StatusCode::BAD_GATEWAY,
                        sanitize_upstream_error(&msg, StatusCode::BAD_GATEWAY),
                    )
                }
                Err(_) => {
                    return json_error(
                        StatusCode::GATEWAY_TIMEOUT,
                        "Upstream server timed out sending model list.",
                    )
                }
            };
            let parsed_json: Value = match serde_json::from_str(&text) {
                Ok(v) => v,
                Err(_) => {
                    return json_error(
                        StatusCode::BAD_GATEWAY,
                        "Upstream returned invalid JSON for model list.",
                    )
                }
            };
            let (models, entries) = normalize_discovered_models_payload(&parsed_json);
            Json(json!({ "models": models, "entries": entries })).into_response()
        }
        Ok(Err(err)) => json_error(
            StatusCode::BAD_REQUEST,
            sanitize_upstream_error(&err.to_string(), StatusCode::BAD_REQUEST),
        ),
        Err(_) => json_error(
            StatusCode::BAD_REQUEST,
            "Upstream server timed out waiting for model list.",
        ),
    }
}

async fn proxy_openai_chat(
    State(state): State<Arc<AppState>>,
    Json(req): Json<OpenAiChatReq>,
) -> impl IntoResponse {
    if req.messages.len() > MAX_MESSAGES_COUNT {
        return json_error(StatusCode::PAYLOAD_TOO_LARGE, "Message history exceeds maximum turn limit.");
    }
    if req.messages.iter().any(|m| m.content.len() > MAX_MESSAGE_CONTENT_BYTES) {
        return json_error(StatusCode::PAYLOAD_TOO_LARGE, "A message exceeds maximum allowed length.");
    }
    let Ok(permit) = state.proxy_semaphore.clone().try_acquire_owned() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Server busy handling active requests. Please try again shortly.",
        );
    };
    let auth_header = match parse_optional_bearer_header(req.api_key.as_deref()) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let has_api_key = auth_header.is_some();
    let parsed = match validate_external_openai_url_cached(
        &req.base_url,
        has_api_key,
        state.allow_insecure_http_upstream,
        state_allows_test_loopback(&state),
        Some(&state.dns_cache),
    )
    .await
    {
        Ok(u) => u,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let client = &state.http;
    let instruct_prompt = req
        .instruct_prompt
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| req.prompt.as_deref().filter(|s| !s.trim().is_empty()))
        .map(str::to_string);
    if instruct_prompt
        .as_ref()
        .map(|s| s.len() > MAX_MESSAGE_CONTENT_BYTES)
        .unwrap_or(false)
    {
        return json_error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "Prompt exceeds maximum allowed length.",
        );
    }
    let base_path_only = parsed.path().trim_end_matches('/');
    let base_is_completions =
        base_path_only.ends_with("/completions") && !base_path_only.ends_with("/chat/completions");
    let use_text_completions = base_is_completions || instruct_prompt.is_some();
    let parsed_host = parsed.host_str().unwrap_or("").to_string();
    let target = build_endpoint_target(&parsed, |clean_path| {
        if use_text_completions {
            if base_is_completions {
                clean_path.to_string()
            } else if let Some(prefix) = clean_path.strip_suffix("/chat/completions") {
                format!("{prefix}/completions")
            } else {
                resolve_openai_subpath(clean_path, "completions", &parsed_host)
            }
        } else if clean_path.ends_with("/chat/completions") {
            clean_path.to_string()
        } else {
            resolve_openai_subpath(clean_path, "chat/completions", &parsed_host)
        }
    });

    let phi_raw = req
        .post_history_instructions
        .as_deref()
        .map(str::trim)
        .unwrap_or("");
    if phi_raw.len() > MAX_MESSAGE_CONTENT_BYTES {
        return json_error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "Post-history instructions exceed maximum allowed length.",
        );
    }

    let mut msgs = Vec::new();
    if let Some(sys) = req.system_instruction.as_deref().filter(|s| !s.trim().is_empty()) {
        if sys.len() > MAX_MESSAGE_CONTENT_BYTES {
            return json_error(
                StatusCode::PAYLOAD_TOO_LARGE,
                "System instruction exceeds maximum allowed length.",
            );
        }
        let sys_text = if !phi_raw.is_empty() {
            sys.strip_suffix(phi_raw).map(str::trim_end).unwrap_or(sys)
        } else {
            sys
        };
        if !sys_text.trim().is_empty() {
            msgs.push(json!({ "role": "system", "content": sys_text }));
        }
    }
    let mut attachment_budget = MAX_TOTAL_ATTACHMENTS;
    for m in req.messages {
        let role = match m.role.as_str() {
            "assistant" => "assistant",
            "system" => "system",
            _ => "user",
        };
        let atts = if role == "user" && !use_text_completions {
            sanitize_turn_attachments(&m.attachments, &mut attachment_budget, false)
        } else {
            Vec::new()
        };
        if atts.is_empty() {
            msgs.push(json!({ "role": role, "content": m.content }));
        } else {
            let mut parts: Vec<Value> = Vec::new();
            if !m.content.is_empty() {
                parts.push(json!({ "type": "text", "text": m.content }));
            }
            for (mime, data) in atts {
                parts.push(json!({
                    "type": "image_url",
                    "image_url": { "url": format!("data:{mime};base64,{data}") }
                }));
            }
            msgs.push(json!({ "role": role, "content": parts }));
        }
    }
    if !phi_raw.is_empty() {
        msgs.push(json!({ "role": "system", "content": phi_raw }));
    }

    let should_stream = req.stream.unwrap_or(true);
    let request_reasoning = req.request_reasoning.unwrap_or(true);
    let temperature = req
        .temperature
        .filter(|v| v.is_finite() && *v >= 0.0)
        .map(|v| v.min(2.0))
        .unwrap_or(0.7);
    let top_p = req
        .top_p
        .filter(|v| v.is_finite() && *v >= 0.0)
        .map(|v| v.min(1.0))
        .unwrap_or(0.9);
    let model_name = req
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("local-model");
    if model_name.len() > MAX_MODEL_NAME_BYTES {
        return json_error(
            StatusCode::BAD_REQUEST,
            "Model name exceeds maximum allowed length.",
        );
    }

    let mut payload = serde_json::Map::new();
    payload.insert("model".to_string(), json!(model_name));
    if use_text_completions {
        payload.insert(
            "prompt".to_string(),
            json!(instruct_prompt.unwrap_or_default()),
        );
    } else {
        payload.insert("messages".to_string(), Value::Array(msgs));
    }
    payload.insert("stream".to_string(), json!(should_stream));
    payload.insert("temperature".to_string(), json!(temperature));
    payload.insert("top_p".to_string(), json!(top_p));
    if let Some(max_t) = req.max_tokens.filter(|v| *v > 0) {
        payload.insert("max_tokens".to_string(), json!(max_t.min(131_072)));
    }
    let target_host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    let is_strict_cloud_openai =
        resolve_server_sampler_mode(&target_host, req.sampler_mode.as_deref()) == "strict-openai";
    if !is_strict_cloud_openai {
        if let Some(tk) = req.top_k.filter(|v| *v > 0) {
            payload.insert("top_k".to_string(), json!(tk.min(1000)));
        }
        if let Some(mp) = req.min_p.filter(|v| v.is_finite() && *v >= 0.0 && *v <= 1.0) {
            payload.insert("min_p".to_string(), json!(mp));
        }
        if let Some(tp) = req.typical_p.filter(|v| v.is_finite() && *v > 0.0 && *v < 1.0) {
            payload.insert("typical_p".to_string(), json!(tp));
        }
        if let Some(tz) = req.tfs_z.filter(|v| v.is_finite() && *v > 0.0 && *v < 1.0) {
            payload.insert("tfs_z".to_string(), json!(tz));
        }
        if let Some(rp) = req
            .repetition_penalty
            .filter(|v| v.is_finite() && *v > 0.0 && (*v - 1.0).abs() > f64::EPSILON)
        {
            payload.insert("repeat_penalty".to_string(), json!(rp));
        }
        if let Some(xt) = req.xtc_threshold.filter(|v| v.is_finite() && *v > 0.0) {
            payload.insert("xtc_threshold".to_string(), json!(xt));
        }
        if let Some(xp) = req.xtc_probability.filter(|v| v.is_finite() && *v > 0.0) {
            payload.insert("xtc_probability".to_string(), json!(xp));
        }
    }
    if let Some(fp) = req.frequency_penalty.filter(|v| v.is_finite() && *v != 0.0) {
        payload.insert("frequency_penalty".to_string(), json!(fp));
    }
    if let Some(pp) = req.presence_penalty.filter(|v| v.is_finite() && *v != 0.0) {
        payload.insert("presence_penalty".to_string(), json!(pp));
    }
    if let Some(raw_stops) = req.stop_strings.or(req.stop) {
        let stops: Vec<String> = raw_stops
            .into_iter()
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.chars().take(256).collect())
            .take(16)
            .collect();
        if !stops.is_empty() {
            payload.insert("stop".to_string(), json!(stops));
        }
    }
    if let Some(seed_val) = req
        .seed
        .filter(|v| v.is_finite() && *v > 0.0 && *v <= MAX_SAFE_SEED)
    {
        payload.insert("seed".to_string(), json!(seed_val.floor() as u64));
    }
    merge_safe_additional_params(&mut payload, req.additional_params);

    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    headers.insert(
        ACCEPT,
        HeaderValue::from_static(if should_stream {
            "text/event-stream"
        } else {
            "application/json"
        }),
    );
    if let Some(auth_val) = auth_header {
        headers.insert(AUTHORIZATION, auth_val);
    }

    let resp = match tokio::time::timeout(
        UPSTREAM_CHAT_HEADER_TIMEOUT,
        client
            .post(target)
            .headers(headers)
            .json(&Value::Object(payload))
            .send(),
    )
    .await
    {
        Ok(Ok(r)) if r.status().is_success() => r,
        Ok(Ok(r)) => {
            let status = StatusCode::from_u16(r.status().as_u16())
                .unwrap_or(StatusCode::BAD_GATEWAY);
            if status.is_redirection() {
                return json_error(
                    StatusCode::BAD_GATEWAY,
                    "Upstream redirects are blocked for security.",
                );
            }
            let err_txt = tokio::time::timeout(
                UPSTREAM_GET_TIMEOUT,
                read_body_capped(r, MAX_UPSTREAM_ERROR_BYTES),
            )
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default();
            return json_error(status, sanitize_upstream_error(&err_txt, status));
        }
        Ok(Err(e)) => {
            let msg = if e.is_timeout() {
                "Upstream server timed out waiting for response.".to_string()
            } else {
                sanitize_upstream_error(&e.to_string(), StatusCode::BAD_REQUEST)
            };
            return json_error(StatusCode::BAD_REQUEST, msg);
        }
        Err(_) => {
            return json_error(
                StatusCode::BAD_REQUEST,
                "Upstream server timed out waiting for response headers.",
            );
        }
    };

    if !should_stream {
        let raw_json = match tokio::time::timeout(
            UPSTREAM_CHAT_HEADER_TIMEOUT,
            read_body_capped(resp, MAX_UPSTREAM_JSON_BYTES),
        )
        .await
        {
            Ok(Ok(s)) => s,
            Ok(Err(err)) => {
                return json_error(
                    StatusCode::BAD_GATEWAY,
                    sanitize_upstream_error(&err, StatusCode::BAD_GATEWAY),
                )
            }
            Err(_) => {
                return json_error(
                    StatusCode::GATEWAY_TIMEOUT,
                    "Upstream server timed out sending response.",
                )
            }
        };
        let json_body: Value = match serde_json::from_str(&raw_json) {
            Ok(v) => v,
            Err(err) => {
                return json_error(
                    StatusCode::BAD_GATEWAY,
                    sanitize_upstream_error(&err.to_string(), StatusCode::BAD_GATEWAY),
                )
            }
        };
        let reasoning = if request_reasoning {
            json_body["choices"][0]["message"]["reasoning_content"]
                .as_str()
                .or_else(|| json_body["choices"][0]["message"]["reasoning"].as_str())
                .unwrap_or_default()
        } else {
            ""
        };
        let content = json_body["choices"][0]["message"]["content"]
            .as_str()
            .or_else(|| json_body["choices"][0]["text"].as_str())
            .unwrap_or_default();
        let mut resp_obj = serde_json::Map::new();
        resp_obj.insert("delta".to_string(), json!(content));
        resp_obj.insert("reasoning".to_string(), json!(reasoning));
        resp_obj.insert("done".to_string(), json!(true));
        if let Some(usage) = extract_openai_usage(json_body.get("usage")) {
            resp_obj.insert("usage".to_string(), json!(usage));
        }
        return Json(Value::Object(resp_obj)).into_response();
    }

    let mut saw_finish_reason = false;
    make_sse_relay(
        resp,
        &["connected"],
        Some(permit),
        move |raw_opt, saw_done, pending, saw_error| {
            let Some(raw_data) = raw_opt else {
                if !saw_done && !saw_finish_reason {
                    pending.push_back(Event::default().data(encode_sse_kv(
                        "error",
                        "Upstream stream ended prematurely before completion.",
                    )));
                    *saw_error = true;
                }
                return;
            };
            let Ok(chunk) = serde_json::from_str::<OpenAiSseChunk>(raw_data) else {
                return;
            };
            if let Some(err_val) = chunk.error {
                let msg = match &err_val {
                    OpenAiErrorField::Text(s) => s.as_str(),
                    OpenAiErrorField::Obj { message } => {
                        message.as_deref().unwrap_or("Upstream stream error.")
                    }
                };
                pending.push_back(Event::default().data(encode_sse_kv(
                    "error",
                    &sanitize_upstream_error(msg, StatusCode::BAD_GATEWAY),
                )));
                *saw_error = true;
                return;
            }
            let first_choice = chunk.choices.as_deref().and_then(|c| c.first());
            if first_choice
                .and_then(|c| c.finish_reason.as_deref())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
            {
                saw_finish_reason = true;
            }
            if request_reasoning {
                let reasoning = first_choice
                    .and_then(|c| c.delta.as_ref())
                    .and_then(|d| d.reasoning_content.as_deref().or(d.reasoning.as_deref()))
                    .unwrap_or_default();
                if !reasoning.is_empty() {
                    pending.push_back(Event::default().data(encode_sse_kv("reasoning", reasoning)));
                }
            }
            let delta = first_choice
                .and_then(|c| {
                    c.delta
                        .as_ref()
                        .and_then(|d| d.content.as_deref())
                        .or(c.text.as_deref())
                })
                .or(chunk.content.as_deref())
                .unwrap_or_default();
            if !delta.is_empty() {
                pending.push_back(Event::default().data(encode_sse_kv("delta", delta)));
            }
            if let Some(usage) = extract_openai_usage(chunk.usage.as_ref()) {
                pending.push_back(Event::default().data(json!({ "usage": usage }).to_string()));
            }
        },
    )
    .into_response()
}

fn epoch_ms_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn is_valid_ssyn_envelope(bytes: &[u8]) -> bool {
    bytes.len() > 48
        && bytes.len() <= MAX_VAULT_BYTES
        && bytes[0] == 0x53
        && bytes[1] == 0x53
        && bytes[2] == 0x59
        && bytes[3] == 0x4e
        && bytes[4] == 1
}

fn sanitize_vault_device_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.len() >= 4
        && trimmed.len() <= 64
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        Some(trimmed.to_string())
    } else {
        None
    }
}

static VAULT_TEMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

async fn resolve_effective_vault_paths(
    vault_dir: &Path,
) -> Result<Option<(PathBuf, PathBuf, std::fs::Metadata)>, std::io::Error> {
    let primary_snap = vault_dir.join("vault.stblsync");
    let primary_meta = vault_dir.join("vault.meta.json");
    match tokio::fs::metadata(&primary_snap).await {
        Ok(stat) => return Ok(Some((primary_snap, primary_meta, stat))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    let legacy_snap = vault_dir.join("sync-snapshot.stblsync");
    let legacy_meta = vault_dir.join("sync-meta.json");
    match tokio::fs::metadata(&legacy_snap).await {
        Ok(stat) => Ok(Some((legacy_snap, legacy_meta, stat))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

async fn read_vault_meta(meta_path: &Path) -> Option<VaultMetaRecord> {
    let raw = tokio::fs::read_to_string(meta_path).await.ok()?;
    serde_json::from_str::<VaultMetaRecord>(&raw).ok()
}

async fn vault_status(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let _guard = state.vault_lock.lock().await;
    match resolve_effective_vault_paths(&state.vault_dir).await {
        Ok(None) => Json(json!({
            "exists": false,
            "sizeBytes": 0,
            "updatedAt": Value::Null,
            "revision": 0,
            "deviceId": Value::Null,
        }))
        .into_response(),
        Ok(Some((_snap_path, meta_path, stat))) if stat.is_file() => {
            let meta = read_vault_meta(&meta_path).await;
            let mtime_ms = stat
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            let revision = meta
                .as_ref()
                .map(|m| m.revision)
                .filter(|r| *r >= 1)
                .unwrap_or(1);
            Json(json!({
                "exists": true,
                "sizeBytes": stat.len(),
                "updatedAt": meta.as_ref().map(|m| m.updated_at).filter(|u| *u > 0).unwrap_or(mtime_ms),
                "revision": revision,
                "deviceId": meta.and_then(|m| m.device_id),
            }))
            .into_response()
        }
        _ => json_error(StatusCode::INTERNAL_SERVER_ERROR, "Failed to read vault status."),
    }
}

async fn vault_push(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    body: Bytes,
) -> impl IntoResponse {
    if !is_valid_ssyn_envelope(&body) {
        return json_error(
            StatusCode::BAD_REQUEST,
            "Vault payload must be a valid client-encrypted SSYN v1 envelope (max 32 MiB).",
        );
    }
    let _guard = state.vault_lock.lock().await;
    let snap_path = state.vault_dir.join("vault.stblsync");
    let meta_path = state.vault_dir.join("vault.meta.json");
    let effective = match resolve_effective_vault_paths(&state.vault_dir).await {
        Ok(v) => v,
        Err(_) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to store encrypted vault snapshot.",
            );
        }
    };
    let current_rev = match &effective {
        Some((_eff_snap, eff_meta, stat)) if stat.is_file() => read_vault_meta(eff_meta)
            .await
            .map(|m| m.revision)
            .filter(|r| *r >= 1)
            .unwrap_or(1),
        _ => 0,
    };

    if let Some(expected_raw) = headers
        .get("x-stable-vault-revision")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        match expected_raw.parse::<u64>() {
            Ok(expected_rev) if expected_rev == current_rev => {}
            _ => {
                return (
                    StatusCode::CONFLICT,
                    Json(json!({
                        "error": "Vault revision conflict — pull the latest snapshot before pushing.",
                        "currentRevision": current_rev,
                    })),
                )
                    .into_response();
            }
        }
    }

    let device_id = headers
        .get("x-stable-vault-device")
        .and_then(|v| v.to_str().ok())
        .and_then(sanitize_vault_device_id);
    let next_meta = VaultMetaRecord {
        revision: current_rev.saturating_add(1),
        size_bytes: body.len(),
        updated_at: epoch_ms_now(),
        device_id,
    };

    if tokio::fs::create_dir_all(&state.vault_dir).await.is_err() {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Failed to store encrypted vault snapshot.",
        );
    }
    let stamp = next_meta.updated_at;
    let pid = std::process::id();
    let seq = VAULT_TEMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp_snap = state
        .vault_dir
        .join(format!("vault.stblsync.{pid}.{stamp}.{seq}.tmp"));
    let tmp_meta = state
        .vault_dir
        .join(format!("vault.meta.json.{pid}.{stamp}.{seq}.tmp"));
    let bak_snap = state
        .vault_dir
        .join(format!("vault.stblsync.{pid}.{stamp}.{seq}.bak"));
    let Ok(meta_json) = serde_json::to_string(&next_meta) else {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Failed to store encrypted vault snapshot.",
        );
    };
    if tokio::fs::write(&tmp_snap, &body).await.is_err()
        || tokio::fs::write(&tmp_meta, meta_json.as_bytes()).await.is_err()
    {
        let _ = tokio::fs::remove_file(&tmp_snap).await;
        let _ = tokio::fs::remove_file(&tmp_meta).await;
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Failed to store encrypted vault snapshot.",
        );
    }
    let had_prev_snap = tokio::fs::metadata(&snap_path).await.is_ok();
    if had_prev_snap && tokio::fs::copy(&snap_path, &bak_snap).await.is_err() {
        let _ = tokio::fs::remove_file(&tmp_snap).await;
        let _ = tokio::fs::remove_file(&tmp_meta).await;
        let _ = tokio::fs::remove_file(&bak_snap).await;
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Failed to store encrypted vault snapshot.",
        );
    }
    if tokio::fs::rename(&tmp_snap, &snap_path).await.is_err()
        || tokio::fs::rename(&tmp_meta, &meta_path).await.is_err()
    {
        if had_prev_snap && tokio::fs::metadata(&bak_snap).await.is_ok() {
            let _ = tokio::fs::rename(&bak_snap, &snap_path).await;
        }
        let _ = tokio::fs::remove_file(&tmp_snap).await;
        let _ = tokio::fs::remove_file(&tmp_meta).await;
        let _ = tokio::fs::remove_file(&bak_snap).await;
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Failed to store encrypted vault snapshot.",
        );
    }
    if had_prev_snap {
        let _ = tokio::fs::remove_file(&bak_snap).await;
    }

    Json(json!({
        "ok": true,
        "revision": next_meta.revision,
        "sizeBytes": next_meta.size_bytes,
        "updatedAt": next_meta.updated_at,
        "deviceId": next_meta.device_id,
    }))
    .into_response()
}

async fn vault_pull(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let _guard = state.vault_lock.lock().await;
    let (snap_path, meta_path, stat) = match resolve_effective_vault_paths(&state.vault_dir).await {
        Ok(None) => {
            return json_error(StatusCode::NOT_FOUND, "No encrypted vault snapshot found.");
        }
        Ok(Some(v)) => v,
        Err(_) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to read encrypted vault snapshot.",
            );
        }
    };
    if !stat.is_file() || stat.len() > MAX_VAULT_BYTES as u64 {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Stored vault snapshot is invalid.",
        );
    }
    let Ok(bytes) = tokio::fs::read(&snap_path).await else {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Failed to read encrypted vault snapshot.",
        );
    };
    let meta = read_vault_meta(&meta_path).await;
    let mtime_ms = stat
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let revision = meta
        .as_ref()
        .map(|m| m.revision)
        .filter(|r| *r >= 1)
        .unwrap_or(1);
    let updated_at = meta
        .as_ref()
        .map(|m| m.updated_at)
        .filter(|u| *u > 0)
        .unwrap_or(mtime_ms);
    let mut resp = (StatusCode::OK, bytes).into_response();
    let h = resp.headers_mut();
    h.insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    if let Ok(v) = HeaderValue::from_str(&revision.to_string()) {
        h.insert("x-stable-vault-revision", v);
    }
    if let Ok(v) = HeaderValue::from_str(&updated_at.to_string()) {
        h.insert("x-stable-vault-updated-at", v);
    }
    if let Some(dev) = meta.and_then(|m| m.device_id) {
        if let Ok(v) = HeaderValue::from_str(&dev) {
            h.insert("x-stable-vault-device", v);
        }
    }
    resp
}

fn is_allowed_audio_mime(mime: &str) -> bool {
    matches!(
        mime,
        "audio/mpeg"
            | "audio/mp3"
            | "audio/wav"
            | "audio/x-wav"
            | "audio/ogg"
            | "audio/opus"
            | "audio/aac"
            | "audio/flac"
            | "audio/webm"
            | "audio/mp4"
            | "audio/pcm"
            | "audio/l16"
    )
}

fn decode_base64_capped(raw: &str, max_decoded_bytes: usize) -> Result<Vec<u8>, &'static str> {
    let clean = raw
        .trim()
        .split_once(";base64,")
        .map(|(_, after)| after)
        .unwrap_or_else(|| raw.trim());
    let mut out = Vec::with_capacity((clean.len() / 4).saturating_mul(3).min(max_decoded_bytes));
    let mut quad = [0u8; 4];
    let mut qlen = 0usize;
    let mut saw_pad = false;
    for b in clean.bytes() {
        if matches!(b, b' ' | b'\t' | b'\r' | b'\n') {
            continue;
        }
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' => 255,
            _ => return Err("Audio recording must be valid base64."),
        };
        if val != 255 && saw_pad {
            return Err("Audio recording must be valid base64.");
        }
        if val == 255 {
            saw_pad = true;
        }
        quad[qlen] = val;
        qlen += 1;
        if qlen == 4 {
            if quad[0] == 255 || quad[1] == 255 {
                return Err("Audio recording must be valid base64.");
            }
            let b0 = (quad[0] << 2) | (quad[1] >> 4);
            if out.len() + 1 > max_decoded_bytes {
                return Err("Audio recording must be between 1 byte and 10 MiB.");
            }
            out.push(b0);
            if quad[2] != 255 {
                let b1 = (quad[1] << 4) | (quad[2] >> 2);
                if out.len() + 1 > max_decoded_bytes {
                    return Err("Audio recording must be between 1 byte and 10 MiB.");
                }
                out.push(b1);
                if quad[3] != 255 {
                    let b2 = (quad[2] << 6) | quad[3];
                    if out.len() + 1 > max_decoded_bytes {
                        return Err("Audio recording must be between 1 byte and 10 MiB.");
                    }
                    out.push(b2);
                }
            } else if quad[3] != 255 {
                return Err("Audio recording must be valid base64.");
            }
            qlen = 0;
        }
    }
    if qlen != 0 {
        return Err("Audio recording must be valid base64.");
    }
    if out.is_empty() || out.len() > max_decoded_bytes {
        return Err("Audio recording must be between 1 byte and 10 MiB.");
    }
    Ok(out)
}

async fn proxy_audio_speech(
    State(state): State<Arc<AppState>>,
    Json(req): Json<AudioSpeechReq>,
) -> impl IntoResponse {
    let Ok(_permit) = state.proxy_semaphore.clone().try_acquire_owned() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Server busy handling active requests. Please try again shortly.",
        );
    };
    let clean_input: String = req
        .input
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .chars()
        .take(4096)
        .collect();
    if clean_input.is_empty() {
        return json_error(StatusCode::BAD_REQUEST, "Speech input text is required.");
    }
    let auth_header = match parse_optional_bearer_header(req.api_key.as_deref()) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let has_api_key = auth_header.is_some();
    let base_raw = req.base_url.as_deref().unwrap_or("");
    let parsed = match validate_external_openai_url_cached(
        base_raw,
        has_api_key,
        state.allow_insecure_http_upstream,
        state_allows_test_loopback(&state),
        Some(&state.dns_cache),
    )
    .await
    {
        Ok(u) => u,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let speech_host = parsed.host_str().unwrap_or("").to_string();
    let target = build_endpoint_target(&parsed, |clean_path| {
        resolve_openai_subpath(clean_path, "audio/speech", &speech_host)
    });
    let clean_format = req
        .response_format
        .as_deref()
        .map(str::trim)
        .map(str::to_ascii_lowercase)
        .filter(|f| matches!(f.as_str(), "mp3" | "opus" | "aac" | "flac" | "wav" | "pcm"))
        .unwrap_or_else(|| "mp3".to_string());
    let num_speed = req
        .speed
        .filter(|n| n.is_finite())
        .map(|n| n.clamp(0.25, 4.0))
        .unwrap_or(1.0);
    let model: String = req
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(128).collect())
        .unwrap_or_else(|| "tts-1".to_string());
    let voice: String = req
        .voice
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(64).collect())
        .unwrap_or_else(|| "alloy".to_string());

    let payload = json!({
        "model": model,
        "input": clean_input,
        "voice": voice,
        "response_format": clean_format,
        "speed": num_speed,
    });
    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    headers.insert(
        ACCEPT,
        HeaderValue::from_static("audio/*, application/json"),
    );
    if let Some(auth_val) = auth_header {
        headers.insert(AUTHORIZATION, auth_val);
    }
    let send_res = tokio::time::timeout(
        UPSTREAM_GET_TIMEOUT.saturating_mul(2),
        state.http.post(target).headers(headers).json(&payload).send(),
    )
    .await;
    match send_res {
        Ok(Ok(resp)) => {
            let status = StatusCode::from_u16(resp.status().as_u16())
                .unwrap_or(StatusCode::BAD_GATEWAY);
            if status.is_redirection() {
                return json_error(
                    StatusCode::BAD_REQUEST,
                    "Upstream redirects are blocked for security.",
                );
            }
            if !status.is_success() {
                let err_txt = tokio::time::timeout(
                    UPSTREAM_GET_TIMEOUT,
                    read_body_capped(resp, MAX_UPSTREAM_ERROR_BYTES),
                )
                .await
                .ok()
                .and_then(Result::ok)
                .unwrap_or_default();
                return json_error(status, sanitize_upstream_error(&err_txt, status));
            }
            let raw_ct = resp
                .headers()
                .get(CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("audio/mpeg")
                .split(';')
                .next()
                .unwrap_or("audio/mpeg")
                .trim()
                .to_ascii_lowercase();
            let safe_ct = if is_allowed_audio_mime(&raw_ct) {
                raw_ct.as_str()
            } else if clean_format == "pcm" {
                "audio/pcm"
            } else {
                "audio/mpeg"
            };
            let audio_bytes = match tokio::time::timeout(
                UPSTREAM_GET_TIMEOUT.saturating_mul(2),
                read_bytes_capped(resp, MAX_TTS_RESPONSE_BYTES),
            )
            .await
            {
                Ok(Ok(b)) => b,
                Ok(Err(msg)) => {
                    return json_error(
                        StatusCode::BAD_GATEWAY,
                        sanitize_upstream_error(&msg, StatusCode::BAD_GATEWAY),
                    )
                }
                Err(_) => {
                    return json_error(
                        StatusCode::GATEWAY_TIMEOUT,
                        "Upstream server timed out streaming TTS audio.",
                    )
                }
            };
            let mut out_resp = (StatusCode::OK, audio_bytes).into_response();
            if let Ok(hv) = HeaderValue::from_str(safe_ct) {
                out_resp.headers_mut().insert(CONTENT_TYPE, hv);
            }
            out_resp
        }
        Ok(Err(err)) => json_error(
            StatusCode::BAD_REQUEST,
            sanitize_upstream_error(&err.to_string(), StatusCode::BAD_REQUEST),
        ),
        Err(_) => json_error(
            StatusCode::GATEWAY_TIMEOUT,
            "Upstream server timed out generating speech audio.",
        ),
    }
}

async fn proxy_audio_transcriptions(
    State(state): State<Arc<AppState>>,
    Json(req): Json<AudioTranscriptionReq>,
) -> impl IntoResponse {
    let Ok(_permit) = state.proxy_semaphore.clone().try_acquire_owned() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Server busy handling active requests. Please try again shortly.",
        );
    };
    let raw_b64 = req.audio_base64.as_deref().map(str::trim).unwrap_or("");
    if raw_b64.is_empty() {
        return json_error(StatusCode::BAD_REQUEST, "Audio recording data is required.");
    }
    let auth_header = match parse_optional_bearer_header(req.api_key.as_deref()) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let has_api_key = auth_header.is_some();
    let base_raw = req.base_url.as_deref().unwrap_or("");
    let parsed = match validate_external_openai_url_cached(
        base_raw,
        has_api_key,
        state.allow_insecure_http_upstream,
        state_allows_test_loopback(&state),
        Some(&state.dns_cache),
    )
    .await
    {
        Ok(u) => u,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let audio_bytes = match decode_base64_capped(raw_b64, MAX_STT_AUDIO_BYTES) {
        Ok(b) => b,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let safe_mime = req
        .mime_type
        .as_deref()
        .and_then(|s| s.split(';').next())
        .map(str::trim)
        .map(str::to_ascii_lowercase)
        .filter(|m| is_allowed_audio_mime(m))
        .unwrap_or_else(|| "audio/webm".to_string());
    let ext = if safe_mime.contains("wav") {
        "wav"
    } else if safe_mime.contains("ogg") {
        "ogg"
    } else if safe_mime.contains("mpeg") {
        "mp3"
    } else if safe_mime.contains("mp4") {
        "m4a"
    } else {
        "webm"
    };
    let model_name: String = req
        .model
        .as_deref()
        .map(|s| s.replace(['\r', '\n', '"', '\\'], "").trim().to_string())
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(128).collect())
        .unwrap_or_else(|| "whisper-1".to_string());
    let clean_lang = req
        .language
        .as_deref()
        .map(str::trim)
        .filter(|s| {
            s.len() >= 2
                && s.len() <= 12
                && s.bytes().all(|b| b.is_ascii_alphabetic() || b == b'-')
        })
        .map(str::to_string);

    let boundary = format!("----StableAudioBoundaryRust{}", epoch_ms_now());
    let mut body: Vec<u8> = Vec::with_capacity(audio_bytes.len() + 512);
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n{model_name}\r\n"
        )
        .as_bytes(),
    );
    if let Some(lang) = clean_lang {
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"language\"\r\n\r\n{lang}\r\n"
            )
            .as_bytes(),
        );
    }
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"recording.{ext}\"\r\nContent-Type: {safe_mime}\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(&audio_bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

    let stt_host = parsed.host_str().unwrap_or("").to_string();
    let target = build_endpoint_target(&parsed, |clean_path| {
        resolve_openai_subpath(clean_path, "audio/transcriptions", &stt_host)
    });
    let mut headers = HeaderMap::new();
    let Ok(ct_hdr) = HeaderValue::from_str(&format!("multipart/form-data; boundary={boundary}")) else {
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Invalid multipart header.");
    };
    headers.insert(CONTENT_TYPE, ct_hdr);
    headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
    if let Some(auth_val) = auth_header {
        headers.insert(AUTHORIZATION, auth_val);
    }
    let send_res = tokio::time::timeout(
        UPSTREAM_GET_TIMEOUT.saturating_mul(2),
        state.http.post(target).headers(headers).body(body).send(),
    )
    .await;
    match send_res {
        Ok(Ok(resp)) => {
            let status = StatusCode::from_u16(resp.status().as_u16())
                .unwrap_or(StatusCode::BAD_GATEWAY);
            if status.is_redirection() {
                return json_error(
                    StatusCode::BAD_REQUEST,
                    "Upstream redirects are blocked for security.",
                );
            }
            if !status.is_success() {
                let err_txt = tokio::time::timeout(
                    UPSTREAM_GET_TIMEOUT,
                    read_body_capped(resp, MAX_UPSTREAM_ERROR_BYTES),
                )
                .await
                .ok()
                .and_then(Result::ok)
                .unwrap_or_default();
                return json_error(status, sanitize_upstream_error(&err_txt, status));
            }
            let raw_text = match tokio::time::timeout(
                UPSTREAM_GET_TIMEOUT.saturating_mul(2),
                read_body_capped(resp, MAX_UPSTREAM_JSON_BYTES),
            )
            .await
            {
                Ok(Ok(t)) => t,
                Ok(Err(msg)) => {
                    return json_error(
                        StatusCode::BAD_GATEWAY,
                        sanitize_upstream_error(&msg, StatusCode::BAD_GATEWAY),
                    )
                }
                Err(_) => {
                    return json_error(
                        StatusCode::GATEWAY_TIMEOUT,
                        "Upstream server timed out transcribing audio.",
                    )
                }
            };
            let parsed_json: Value = match serde_json::from_str(&raw_text) {
                Ok(v) => v,
                Err(_) => {
                    return json_error(
                        StatusCode::BAD_GATEWAY,
                        "Upstream returned invalid JSON for audio transcription.",
                    )
                }
            };
            let text = parsed_json["text"].as_str().unwrap_or("").to_string();
            Json(json!({ "text": text })).into_response()
        }
        Ok(Err(err)) => json_error(
            StatusCode::BAD_REQUEST,
            sanitize_upstream_error(&err.to_string(), StatusCode::BAD_REQUEST),
        ),
        Err(_) => json_error(
            StatusCode::GATEWAY_TIMEOUT,
            "Audio transcription request timed out.",
        ),
    }
}

fn parse_cli_port(args: &[String]) -> Option<u16> {
    let mut i = 0;
    while i < args.len() {
        let arg = &args[i];
        if arg == "--port" && i + 1 < args.len() {
            if let Ok(n) = args[i + 1].parse::<u16>() {
                if n >= 1 {
                    return Some(n);
                }
            }
        } else if let Some(val) = arg.strip_prefix("--port=") {
            if let Ok(n) = val.parse::<u16>() {
                if n >= 1 {
                    return Some(n);
                }
            }
        }
        i += 1;
    }
    None
}

fn build_http_client(dns_cache: Arc<Mutex<DnsPinCache>>) -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(UPSTREAM_GET_TIMEOUT)
        .pool_idle_timeout(Duration::from_secs(90))
        .tcp_nodelay(true)
        .redirect(reqwest::redirect::Policy::none())
        .dns_resolver(Arc::new(ValidatedDnsResolver { cache: dns_cache }))
        .build()
        .expect("failed to build HTTP client")
}

async fn is_safe_blueprint_file(path: &str) -> bool {
    tokio::fs::metadata(path)
        .await
        .map(|m| m.is_file() && m.len() <= MAX_RUST_BLUEPRINT_BYTES)
        .unwrap_or(false)
}

async fn rust_blueprint() -> impl IntoResponse {
    let candidates: &[(&str, &str)] = &[
        ("rust-server/Cargo.toml", "rust-server/src/main.rs"),
        ("Cargo.toml", "src/main.rs"),
    ];
    for (cargo_path, main_path) in candidates {
        if !is_safe_blueprint_file(cargo_path).await || !is_safe_blueprint_file(main_path).await {
            continue;
        }
        if let (Ok(cargo_toml), Ok(main_rs)) = (
            tokio::fs::read_to_string(cargo_path).await,
            tokio::fs::read_to_string(main_path).await,
        ) {
            return Json(json!({
                "cargoToml": cargo_toml,
                "mainRs": main_rs,
            }))
            .into_response();
        }
    }
    json_error(
        StatusCode::NOT_FOUND,
        "Rust server blueprint files not found.",
    )
}

fn is_static_asset_path(path: &str) -> bool {
    if path.starts_with("/assets/") {
        return true;
    }
    let last_segment = path.rsplit('/').next().unwrap_or("");
    if let Some((_, ext)) = last_segment.rsplit_once('.') {
        let ext_lower = ext.to_ascii_lowercase();
        return matches!(
            ext_lower.as_str(),
            "js" | "mjs"
                | "css"
                | "map"
                | "json"
                | "webmanifest"
                | "png"
                | "jpg"
                | "jpeg"
                | "gif"
                | "webp"
                | "avif"
                | "svg"
                | "ico"
                | "woff"
                | "woff2"
                | "ttf"
                | "otf"
                | "wasm"
                | "txt"
                | "xml"
                | "br"
                | "gz"
        );
    }
    false
}

async fn missing_static_asset_404(req: Request, next: Next) -> Response {
    let check_asset = {
        let path = req.uri().path();
        matches!(*req.method(), Method::GET | Method::HEAD)
            && path != "/api"
            && !path.starts_with("/api/")
            && is_static_asset_path(path)
    };
    let resp = next.run(req).await;
    if check_asset && resp.status() == StatusCode::OK {
        let is_html = resp
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(|ct| {
                let base = ct.split(';').next().unwrap_or("").trim();
                base.eq_ignore_ascii_case("text/html")
            })
            .unwrap_or(false);
        if is_html {
            return (StatusCode::NOT_FOUND, "Not found").into_response();
        }
    }
    resp
}

async fn request_timeout_guard(req: Request, next: Next) -> Response {
    match tokio::time::timeout(REQUEST_HANDLER_TIMEOUT, next.run(req)).await {
        Ok(resp) => resp,
        Err(_) => json_error(StatusCode::GATEWAY_TIMEOUT, "Request timed out."),
    }
}

fn build_app_router(state: Arc<AppState>, dist_dir: &str) -> Router {
    let assets_service = ServeDir::new(format!("{dist_dir}/assets"))
        .precompressed_br()
        .precompressed_gzip();
    let spa_index = ServeFile::new(format!("{dist_dir}/index.html"))
        .precompressed_br()
        .precompressed_gzip();
    let compression_layer = CompressionLayer::new().compress_when(
        DefaultPredicate::new().and(NotForContentType::const_new("text/event-stream")),
    );
    let static_service = tower_http::services::ServeDir::new(dist_dir)
        .precompressed_br()
        .precompressed_gzip()
        .fallback(spa_index);
    let static_router = Router::new()
        .nest_service("/assets", assets_service)
        .fallback_service(static_service)
        .layer(compression_layer);

    let standard_api_routes = Router::new()
        .route("/api/health", get(health))
        .route("/api/rust-blueprint", get(rust_blueprint))
        .route("/api/test/gemini", post(test_gemini))
        .route("/api/models/gemini", post(proxy_gemini_models))
        .route("/api/test/anthropic", post(test_anthropic))
        .route("/api/models/anthropic", post(proxy_anthropic_models))
        .route("/api/models/openai", post(proxy_openai_models))
        .route("/api/audio/speech", post(proxy_audio_speech))
        .route("/api/vault/status", get(vault_status))
        .route("/api/vault/pull", get(vault_pull))
        .layer(DefaultBodyLimit::max(4 * 1024 * 1024));

    Router::new()
        .merge(standard_api_routes)
        .route(
            "/api/chat/gemini",
            post(chat_gemini).layer(DefaultBodyLimit::max(MAX_CHAT_BODY_BYTES)),
        )
        .route(
            "/api/chat/anthropic",
            post(proxy_anthropic_chat).layer(DefaultBodyLimit::max(MAX_CHAT_BODY_BYTES)),
        )
        .route(
            "/api/chat/openai",
            post(proxy_openai_chat).layer(DefaultBodyLimit::max(MAX_CHAT_BODY_BYTES)),
        )
        .route(
            "/api/vault/push",
            post(vault_push).layer(DefaultBodyLimit::max(MAX_VAULT_BYTES)),
        )
        .route(
            "/api/audio/transcriptions",
            post(proxy_audio_transcriptions).layer(DefaultBodyLimit::max(16 * 1024 * 1024)),
        )
        .route("/api", any(api_not_found))
        .route("/api/*path", any(api_not_found))
        .fallback_service(static_router)
        .layer(middleware::from_fn(missing_static_asset_404))
        .layer(middleware::from_fn(request_timeout_guard))
        .layer(middleware::from_fn_with_state(state.clone(), api_guard))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            security_headers,
        ))
        .with_state(state)
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        } else {
            std::future::pending::<()>().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}

#[tokio::main]
async fn main() {
    let cli_args: Vec<String> = env::args().skip(1).collect();
    let port: u16 = parse_cli_port(&cli_args)
        .or_else(|| {
            env::var("PORT")
                .ok()
                .and_then(|s| s.parse::<u16>().ok())
                .filter(|&n| n >= 1)
        })
        .unwrap_or(7825);

    let dist_dir = env::var("DIST_DIR").unwrap_or_else(|_| {
        if Path::new("dist").exists() {
            "dist".to_string()
        } else {
            "../dist".to_string()
        }
    });

    let rate_limit_max: usize = env::var("RATE_LIMIT_PER_MIN")
        .ok()
        .and_then(|s| s.parse().ok())
        .filter(|n| *n > 0)
        .unwrap_or(90);

    let vault_rate_limit_max: usize = env::var("VAULT_RATE_LIMIT_PER_MIN")
        .ok()
        .and_then(|s| s.parse().ok())
        .filter(|n| *n > 0)
        .unwrap_or(DEFAULT_VAULT_RATE_LIMIT_MAX);

    let allow_insecure_http_upstream = env::var("ALLOW_INSECURE_HTTP_UPSTREAM")
        .ok()
        .map(|s| s.trim().eq_ignore_ascii_case("true"))
        .unwrap_or(false);

    let is_prod = env::var("NODE_ENV").as_deref() == Ok("production")
        || env::var("STABLE_ENV").as_deref() == Ok("production");

    let is_cloud_run = env::var("K_SERVICE")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .is_some();

    let trust_proxy_hops = parse_trust_proxy_hops(
        env::var("TRUST_PROXY").ok().as_deref(),
        is_cloud_run,
    );

    let default_host = if is_cloud_run { "0.0.0.0" } else { "127.0.0.1" };
    let host = env::var("HOST")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default_host.to_string());

    let access_token = env::var("STABLE_ACCESS_TOKEN")
        .unwrap_or_default()
        .trim()
        .to_string();

    if !is_cloud_run && !is_loopback_bind_host(&host) && access_token.is_empty() {
        eprintln!(
            "Refusing to bind non-loopback HOST=\"{host}\" without STABLE_ACCESS_TOKEN set. Set STABLE_ACCESS_TOKEN or bind HOST=127.0.0.1."
        );
        std::process::exit(1);
    }

    let app_url_hostname: String = env::var("APP_URL")
        .ok()
        .and_then(|raw| Url::parse(raw.trim()).ok())
        .and_then(|u| u.host_str().map(str::to_string))
        .map(|h| {
            h.trim_start_matches('[')
                .trim_end_matches(']')
                .trim_end_matches('.')
                .to_ascii_lowercase()
        })
        .unwrap_or_default();

    let allowed_hosts: Vec<String> = env::var("ALLOWED_HOSTS")
        .unwrap_or_default()
        .split(',')
        .map(|s| {
            s.trim()
                .trim_start_matches('[')
                .trim_end_matches(']')
                .trim_end_matches('.')
                .to_ascii_lowercase()
        })
        .filter(|s| !s.is_empty())
        .collect();

    let vault_dir = env::var("STABLE_VAULT_DIR")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(DEFAULT_VAULT_DIR));

    let dns_cache = Arc::new(Mutex::new(DnsPinCache::new(MAX_DNS_CACHE_ENTRIES)));
    let http = build_http_client(dns_cache.clone());
    let state = Arc::new(AppState {
        http,
        dns_cache,
        proxy_semaphore: Arc::new(tokio::sync::Semaphore::new(MAX_CONCURRENT_PROXY_REQUESTS)),
        inflight_body_bytes: Arc::new(std::sync::atomic::AtomicUsize::new(0)),
        gemini_key: env::var("GEMINI_API_KEY").unwrap_or_default(),
        access_token,
        rate_limit_max,
        vault_rate_limit_max,
        allow_insecure_http_upstream,
        #[cfg(test)]
        allow_test_loopback: false,
        is_prod,
        is_cloud_run,
        configured_host: host.clone(),
        app_url_hostname,
        allowed_hosts,
        trust_proxy_hops,
        rate_limiter: Arc::new(Mutex::new(RateLimiter::new())),
        vault_rate_limiter: Arc::new(Mutex::new(RateLimiter::new())),
        vault_dir,
        vault_lock: Arc::new(tokio::sync::Mutex::new(())),
    });

    let app = build_app_router(state, &dist_dir);

    let listener = tokio::net::TcpListener::bind((host.as_str(), port))
        .await
        .expect("failed to bind server socket");
    let local_addr: SocketAddr = listener
        .local_addr()
        .unwrap_or_else(|_| SocketAddr::from(([127, 0, 0, 1], port)));
    println!(
        "Stable v{} Rust server listening on http://{local_addr} (serving {dist_dir})",
        env!("CARGO_PKG_VERSION")
    );
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await
    .unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn to_hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn sha256_matches_standard_vectors() {
        assert_eq!(
            to_hex(&sha256(b"")),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            to_hex(&sha256(b"abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            to_hex(&sha256(
                b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"
            )),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn timing_safe_token_match_checks_content_and_length() {
        assert!(timing_safe_token_match("secret-token", "secret-token"));
        assert!(!timing_safe_token_match("secret-token", "secret-tokeN"));
        assert!(!timing_safe_token_match("secret-token", "short"));
        assert!(!timing_safe_token_match("a", ""));
    }

    #[test]
    fn redact_secrets_respects_boundaries() {
        assert_eq!(
            redact_secrets("key=AIzaSyA123456789012345678901234"),
            "key=[redacted]"
        );
        assert_eq!(
            redact_secrets("bad sk-1234567890abcdef1234 done"),
            "bad [redacted] done"
        );
        assert_eq!(
            redact_secrets("task-1234567890abcdef1234 stays"),
            "task-1234567890abcdef1234 stays"
        );
        assert_eq!(
            redact_secrets("Authorization: Bearer\tabc.def.ghi ok"),
            "Authorization: Bearer [redacted] ok"
        );
        assert_eq!(
            redact_secrets("mybearer token stays"),
            "mybearer token stays"
        );
        assert_eq!(
            redact_secrets("Authorization: Basic dXNlcjpwYXNz ok"),
            "Authorization: [redacted] ok"
        );
        assert_eq!(
            redact_secrets("{\"authorization\":\"supersecretvalue\"}"),
            "{\"authorization\":\"[redacted]\"}"
        );
        assert_eq!(
            redact_secrets("myauthorization: visible"),
            "myauthorization: visible"
        );
        assert_eq!(
            redact_secrets("{\"authorization\":\"Bearer secret123\"}"),
            "{\"authorization\":\"Bearer [redacted]\"}"
        );
        assert_eq!(
            redact_secrets("Bearer tok1, next"),
            "Bearer [redacted], next"
        );
        assert_eq!(split_host_and_port("[::1]:3000"), ("::1", Some(3000)));
        assert_eq!(split_host_and_port("[::1]"), ("::1", None));
        assert_eq!(split_host_and_port("[::1]evil.com"), ("[::1]evil.com", None));
        assert_eq!(split_host_and_port("[::1]:99999"), ("[::1]:99999", None));
        assert_eq!(split_host_and_port("example.com:+80"), ("example.com:+80", None));
    }

    #[test]
    fn same_origin_cloud_run_https_fallback() {
        let mut h = HeaderMap::new();
        h.insert(
            "host",
            HeaderValue::from_static("stable-abc.europe-west2.run.app"),
        );
        h.insert(
            "origin",
            HeaderValue::from_static("https://stable-abc.europe-west2.run.app"),
        );
        assert!(!is_same_origin_request_with_env(&h, 1, false));
        assert!(is_same_origin_request_with_env(&h, 1, true));
    }

    #[test]
    fn blocks_private_and_loopback_hosts() {
        for host in [
            "localhost",
            "api.localhost",
            "box.local",
            "svc.internal",
            "127.0.0.1",
            "10.0.0.5",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "[::1]",
            "[::ffff:127.0.0.1]",
            "[fe80::1]",
            "[fc00::1]",
            "[64:ff9b::127.0.0.1]",
            "[64:ff9b:1::1]",
            "[100::1]",
            "[2001:20::1]",
        ] {
            assert!(is_blocked_private_host(host), "expected blocked: {host}");
        }
        assert!(!is_blocked_private_host("api.openai.com"));
        assert!(!is_blocked_private_host("8.8.8.8"));
    }

    #[test]
    fn build_endpoint_target_preserves_query_string() {
        let azure = Url::parse(
            "https://example.openai.azure.com/openai/deployments/gpt?api-version=2024-02-01",
        )
        .unwrap();
        let target = build_endpoint_target(&azure, |p| format!("{p}/v1/chat/completions"));
        assert_eq!(
            target,
            "https://example.openai.azure.com/openai/deployments/gpt/v1/chat/completions?api-version=2024-02-01"
        );

        let root = Url::parse("https://api.example.com/").unwrap();
        assert_eq!(
            build_endpoint_target(&root, |p| {
                if p.ends_with("/v1") {
                    format!("{p}/models")
                } else {
                    format!("{p}/v1/models")
                }
            }),
            "https://api.example.com/v1/models"
        );
    }

    #[test]
    fn resolves_client_ip_with_trust_proxy_hops() {
        let peer: IpAddr = "10.0.0.1".parse().unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-forwarded-for",
            HeaderValue::from_static("1.2.3.4, 203.0.113.9, 198.51.100.2"),
        );
        assert_eq!(resolve_client_ip(&headers, peer, 0), peer);
        assert_eq!(
            resolve_client_ip(&headers, peer, 1),
            "198.51.100.2".parse::<IpAddr>().unwrap()
        );
        assert_eq!(
            resolve_client_ip(&headers, peer, 2),
            "203.0.113.9".parse::<IpAddr>().unwrap()
        );
        // Non-IP garbage must stop rightward parsing cleanly instead of shifting indices
        let mut spoofed = HeaderMap::new();
        spoofed.insert(
            "x-forwarded-for",
            HeaderValue::from_static("1.2.3.4, not-an-ip, 198.51.100.2"),
        );
        assert_eq!(resolve_client_ip(&spoofed, peer, 2), "198.51.100.2".parse::<IpAddr>().unwrap());
    }

    #[test]
    fn rate_limiter_enforces_limit_and_window() {
        let mut limiter = RateLimiter::new();
        let ip: IpAddr = "203.0.113.10".parse().unwrap();
        let start = Instant::now();
        assert!(limiter.check(ip, start, 2));
        assert!(limiter.check(ip, start + Duration::from_secs(1), 2));
        assert!(!limiter.check(ip, start + Duration::from_secs(2), 2));
        assert!(limiter.check(ip, start + RATE_LIMIT_WINDOW + Duration::from_secs(1), 2));
    }

    #[test]
    fn build_interaction_steps_normalizes_turns() {
        let steps = build_interaction_steps(&[
            ChatTurn {
                role: "assistant".to_string(),
                content: "Opening.".to_string(),
                attachments: Vec::new(),
            },
            ChatTurn {
                role: "assistant".to_string(),
                content: "Second part.".to_string(),
                attachments: Vec::new(),
            },
        ]);
        assert_eq!(steps.len(), 3);
        assert_eq!(steps[0]["type"], "user_input");
        assert_eq!(steps[1]["type"], "model_output");
        assert_eq!(steps[1]["content"][0]["text"], "Opening.\n\nSecond part.");
        assert_eq!(steps[2]["type"], "user_input");
    }

    #[test]
    fn parses_cli_port_flags() {
        assert_eq!(
            parse_cli_port(&["--port".to_string(), "8080".to_string()]),
            Some(8080)
        );
        assert_eq!(parse_cli_port(&["--port=9090".to_string()]), Some(9090));
        assert_eq!(parse_cli_port(&["--port=0".to_string()]), None);
    }

    #[test]
    fn gemini_model_and_thinking_level_parity() {
        assert_eq!(
            normalize_gemini_model(Some("gemini-4-hydrogen")),
            Ok("gemini-4-hydrogen".to_string())
        );
        assert_eq!(
            normalize_gemini_model(Some("gemini-3.9-flash-preview")),
            Ok("gemini-3.9-flash-preview".to_string())
        );
        assert!(normalize_gemini_model(Some("gemini-1.5-pro")).is_err());
        assert!(normalize_gemini_model(Some("gemini-2.0-flash")).is_err());
        assert!(normalize_gemini_model(Some("unknown-model")).is_err());
        assert_eq!(
            resolve_thinking_level("gemini-helium", Some("xhigh"), true),
            "xhigh"
        );
        assert_eq!(
            resolve_thinking_level("gemini-4-hydrogen", Some("xhigh"), true),
            "xhigh"
        );
        assert_eq!(
            resolve_thinking_level("gemini-3.5-flash-lite", Some("minimal"), true),
            "minimal"
        );
        assert_eq!(
            resolve_thinking_level("gemini-3.5-flash-lite", Some("xhigh"), true),
            "high"
        );
        assert_eq!(
            resolve_thinking_level("gemini-3.6-flash", Some("xhigh"), true),
            "high"
        );
        assert_eq!(
            resolve_thinking_level("gemini-3.6-flash", Some("minimal"), false),
            "low"
        );
    }

    #[test]
    fn sanitize_upstream_error_preserves_text_after_unclosed_lt() {
        let msg = sanitize_upstream_error("limit < 100 failed", StatusCode::BAD_REQUEST);
        assert_eq!(msg, "limit < 100 failed");
        let html = sanitize_upstream_error("<b>Error</b> detail", StatusCode::BAD_REQUEST);
        assert_eq!(html, "Error detail");
    }

    #[test]
    fn build_interaction_steps_downgrades_inline_system_turns() {
        let steps = build_interaction_steps(&[ChatTurn {
            role: "system".to_string(),
            content: "Stay in character.".to_string(),
            attachments: Vec::new(),
        }]);
        assert_eq!(steps.len(), 1);
        assert_eq!(steps[0]["type"], "user_input");
        assert_eq!(
            steps[0]["content"][0]["text"],
            "[System Note]\nStay in character."
        );
    }

    fn make_test_state(
        allow_insecure_http_upstream: bool,
        allow_test_loopback: bool,
    ) -> Arc<AppState> {
        let dns_cache = Arc::new(Mutex::new(DnsPinCache::new(MAX_DNS_CACHE_ENTRIES)));
        let http = build_http_client(dns_cache.clone());
        Arc::new(AppState {
            http,
            dns_cache,
            proxy_semaphore: Arc::new(tokio::sync::Semaphore::new(MAX_CONCURRENT_PROXY_REQUESTS)),
            inflight_body_bytes: Arc::new(std::sync::atomic::AtomicUsize::new(0)),
            gemini_key: String::new(),
            access_token: String::new(),
            rate_limit_max: 200,
            vault_rate_limit_max: 30,
            allow_insecure_http_upstream,
            allow_test_loopback,
            is_prod: false,
            is_cloud_run: false,
            configured_host: "127.0.0.1".to_string(),
            app_url_hostname: String::new(),
            allowed_hosts: Vec::new(),
            trust_proxy_hops: 0,
            rate_limiter: Arc::new(Mutex::new(RateLimiter::new())),
            vault_rate_limiter: Arc::new(Mutex::new(RateLimiter::new())),
            vault_dir: {
                static TEST_VAULT_SEQ: std::sync::atomic::AtomicU64 =
                    std::sync::atomic::AtomicU64::new(0);
                let seq = TEST_VAULT_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                std::env::temp_dir().join(format!(
                    "stable-vault-test-{}-{}-{}",
                    std::process::id(),
                    epoch_ms_now(),
                    seq
                ))
            },
            vault_lock: Arc::new(tokio::sync::Mutex::new(())),
        })
    }

    #[test]
    fn dns_pin_cache_normalizes_case_and_evicts_oldest() {
        let mut cache = DnsPinCache::new(2);
        let now = Instant::now();
        let ip_a: IpAddr = "93.184.216.34".parse().unwrap();
        let ip_b: IpAddr = "1.1.1.1".parse().unwrap();
        let ip_c: IpAddr = "8.8.8.8".parse().unwrap();

        cache.insert("API.Example.COM", vec![ip_a], now);
        assert_eq!(cache.len(), 1);
        assert_eq!(cache.get_valid("api.example.com", now), Some(vec![ip_a]));
        cache.insert("one.one.one.one", vec![ip_b], now);
        assert_eq!(cache.len(), 2);
        cache.insert("dns.google", vec![ip_c], now);
        assert_eq!(cache.len(), 2);
        assert_eq!(cache.get_valid("api.example.com", now), None);
        assert_eq!(cache.get_valid("dns.google", now + DNS_CACHE_TTL + Duration::from_secs(1)), None);
    }

    #[test]
    fn encode_sse_kv_escapes_control_and_quote_chars() {
        let encoded = encode_sse_kv("delta", "Hello \"world\"\nline\\2\t\u{0007}");
        let parsed: Value = serde_json::from_str(&encoded).unwrap();
        assert_eq!(parsed["delta"], "Hello \"world\"\nline\\2\t\u{0007}");
    }

    #[test]
    fn same_origin_guard_blocks_cross_origin_and_cross_site() {
        let mut same = HeaderMap::new();
        same.insert(HOST, HeaderValue::from_static("127.0.0.1:7825"));
        same.insert(ORIGIN, HeaderValue::from_static("http://127.0.0.1:7825"));
        assert!(is_same_origin_request(&same, 0));

        let mut evil = HeaderMap::new();
        evil.insert(HOST, HeaderValue::from_static("127.0.0.1:7825"));
        evil.insert(ORIGIN, HeaderValue::from_static("https://evil.example"));
        assert!(!is_same_origin_request(&evil, 0));

        let mut null_orig = HeaderMap::new();
        null_orig.insert(HOST, HeaderValue::from_static("127.0.0.1:7825"));
        null_orig.insert(ORIGIN, HeaderValue::from_static("null"));
        assert!(!is_same_origin_request(&null_orig, 0));

        let mut fetch_cross = HeaderMap::new();
        fetch_cross.insert("sec-fetch-site", HeaderValue::from_static("cross-site"));
        assert!(!is_same_origin_request(&fetch_cross, 0));

        let non_browser = HeaderMap::new();
        assert!(is_same_origin_request(&non_browser, 0));
    }

    #[test]
    fn host_header_guard_rejects_untrusted_dns_rebinding_hosts() {
        let state = make_test_state(false, false);
        let mut ok_v4 = HeaderMap::new();
        ok_v4.insert(HOST, HeaderValue::from_static("127.0.0.1:7825"));
        assert!(is_allowed_request_host(&ok_v4, &state));

        let mut ok_local = HeaderMap::new();
        ok_local.insert(HOST, HeaderValue::from_static("localhost:7825"));
        assert!(is_allowed_request_host(&ok_local, &state));

        let mut rebind = HeaderMap::new();
        rebind.insert(HOST, HeaderValue::from_static("attacker-rebind.example:7825"));
        assert!(!is_allowed_request_host(&rebind, &state));

        let missing = HeaderMap::new();
        assert!(!is_allowed_request_host(&missing, &state));
    }

    #[test]
    fn normalize_validated_openai_url_strips_trailing_dot_for_dns_pinning() {
        let (normalized, clean_host, port, needs_pin) =
            normalize_validated_openai_url("https://api.example.com.:8443/v1/", false, false, false)
                .unwrap();
        assert_eq!(normalized.host_str(), Some("api.example.com"));
        assert_eq!(clean_host, "api.example.com");
        assert_eq!(port, 8443);
        assert!(needs_pin);
    }

    #[tokio::test]
    async fn validate_external_openai_url_blocks_port_zero() {
        let res = validate_external_openai_url("https://api.openai.com:0/v1", false, false, false).await;
        assert!(res.is_err());
    }

    #[tokio::test]
    async fn router_separates_api_and_asset_404s_from_spa_fallback() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "stable-rust-test-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(tmp_dir.join("assets")).unwrap();
        std::fs::write(
            tmp_dir.join("index.html"),
            "<!doctype html><html><head><title>Stable</title></head><body>Stable SPA Shell Test Fixture</body></html>",
        )
        .unwrap();

        let state = make_test_state(false, false);
        let app = build_app_router(state, tmp_dir.to_str().unwrap());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = reqwest::Client::new();
        let base = format!("http://{addr}");

        // Health endpoint reports current version and disables caching
        let health_resp = client.get(format!("{base}/api/health")).send().await.unwrap();
        assert_eq!(health_resp.status(), StatusCode::OK);
        assert_eq!(
            health_resp
                .headers()
                .get("cache-control")
                .and_then(|v| v.to_str().ok()),
            Some("no-store")
        );
        let health_json: Value = health_resp.json().await.unwrap();
        assert_eq!(health_json["ok"], true);
        assert_eq!(health_json["version"], env!("CARGO_PKG_VERSION"));

        // Cross-origin mutating API request is rejected with 403 when token is unset
        let cors_resp = client
            .post(format!("{base}/api/models/openai"))
            .header(ORIGIN, "https://evil.example")
            .json(&json!({ "baseUrl": "https://api.openai.com" }))
            .send()
            .await
            .unwrap();
        assert_eq!(cors_resp.status(), StatusCode::FORBIDDEN);

        // Unmatched /api/* returns JSON 404 for both GET and POST
        for method in [reqwest::Method::GET, reqwest::Method::POST] {
            let resp = client
                .request(method, format!("{base}/api/nonexistent"))
                .send()
                .await
                .unwrap();
            assert_eq!(resp.status(), StatusCode::NOT_FOUND);
            let body: Value = resp.json().await.unwrap();
            assert_eq!(body["error"], "API route not found.");
        }

        // Missing /assets/* returns 404 instead of SPA index.html
        let asset_resp = client
            .get(format!("{base}/assets/missing-chunk.js"))
            .send()
            .await
            .unwrap();
        assert_eq!(asset_resp.status(), StatusCode::NOT_FOUND);

        // Missing root-level static asset returns 404 instead of SPA index.html
        let root_asset_resp = client
            .get(format!("{base}/missing-root.js"))
            .send()
            .await
            .unwrap();
        assert_eq!(root_asset_resp.status(), StatusCode::NOT_FOUND);

        // SPA client route returns uncompressed HTML by default
        let spa_resp = client
            .get(format!("{base}/characters"))
            .send()
            .await
            .unwrap();
        assert_eq!(spa_resp.status(), StatusCode::OK);
        let spa_text = spa_resp.text().await.unwrap();
        assert!(spa_text.contains("Stable SPA Shell"));

        // SPA client route compresses HTML when Accept-Encoding: gzip is sent
        let spa_gz_resp = client
            .get(format!("{base}/characters"))
            .header(reqwest::header::ACCEPT_ENCODING, "gzip")
            .send()
            .await
            .unwrap();
        assert_eq!(spa_gz_resp.status(), StatusCode::OK);
        assert_eq!(
            spa_gz_resp
                .headers()
                .get(reqwest::header::CONTENT_ENCODING)
                .and_then(|v| v.to_str().ok()),
            Some("gzip")
        );

        server.abort();
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[tokio::test]
    async fn proxy_openai_chat_preserves_zero_temperature_and_emits_sse_comment() {
        let captured_temp = Arc::new(tokio::sync::Mutex::new(None::<f64>));
        let cap_clone = captured_temp.clone();
        let captured_top_p = Arc::new(tokio::sync::Mutex::new(None::<f64>));
        let cap_tp_clone = captured_top_p.clone();
        let captured_min_p = Arc::new(tokio::sync::Mutex::new(None::<f64>));
        let cap_mp_clone = captured_min_p.clone();

        let mock_app = Router::new().route(
            "/v1/chat/completions",
            post(move |Json(body): Json<Value>| {
                let cap = cap_clone.clone();
                let cap_tp = cap_tp_clone.clone();
                let cap_mp = cap_mp_clone.clone();
                async move {
                    *cap.lock().await = body.get("temperature").and_then(Value::as_f64);
                    *cap_tp.lock().await = body.get("top_p").and_then(Value::as_f64);
                    *cap_mp.lock().await = body.get("min_p").and_then(Value::as_f64);
                    let s = stream::once(async {
                        Ok::<Event, Infallible>(
                            Event::default()
                                .data(r#"{"choices":[{"delta":{"content":"hi"}}]}"#),
                        )
                    })
                    .chain(stream::once(async {
                        Ok::<Event, Infallible>(Event::default().data("[DONE]"))
                    }));
                    Sse::new(s)
                }
            }),
        );
        let mock_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_addr = mock_listener.local_addr().unwrap();
        let mock_server = tokio::spawn(async move {
            let _ = axum::serve(mock_listener, mock_app).await;
        });

        // Default state without test loopback opt-in must still block 127.0.0.1 (SSRF protection)
        let strict_app = build_app_router(make_test_state(true, false), ".");
        let strict_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let strict_addr = strict_listener.local_addr().unwrap();
        let strict_server = tokio::spawn(async move {
            let _ = axum::serve(
                strict_listener,
                strict_app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });
        let client = reqwest::Client::new();
        let blocked_resp = client
            .post(format!("http://{strict_addr}/api/chat/openai"))
            .json(&json!({
                "baseUrl": format!("http://{mock_addr}"),
                "model": "test-model",
                "messages": [{ "role": "user", "content": "hello" }]
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(blocked_resp.status(), StatusCode::BAD_REQUEST);
        strict_server.abort();

        // Now run the live SSE relay test with test-only loopback enabled
        let state = make_test_state(true, true);
        let app = build_app_router(state, ".");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let resp = client
            .post(format!("http://{addr}/api/chat/openai"))
            .header(reqwest::header::ACCEPT_ENCODING, "gzip")
            .json(&json!({
                "baseUrl": format!("http://{mock_addr}"),
                "model": "test-model",
                "temperature": 0.0,
                "top_p": 0.0,
                "min_p": 0.0,
                "stream": true,
                "messages": [{ "role": "user", "content": "hello" }]
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        // SSE must never be compressed by CompressionLayer
        assert!(resp.headers().get(reqwest::header::CONTENT_ENCODING).is_none());
        let body = resp.text().await.unwrap();
        assert!(body.contains(": connected"), "expected immediate SSE comment, got: {body}");
        assert!(body.contains(r#""delta":"hi""#), "expected delta chunk, got: {body}");
        assert!(body.contains(r#""done":true"#), "expected done marker, got: {body}");
        assert_eq!(*captured_temp.lock().await, Some(0.0));
        assert_eq!(*captured_top_p.lock().await, Some(0.0));
        assert_eq!(*captured_min_p.lock().await, Some(0.0));

        server.abort();
        mock_server.abort();
    }

    #[test]
    fn x_forwarded_host_and_cloud_run_allowlist_parity() {
        let mut state = (*make_test_state(false, false)).clone();
        state.is_cloud_run = true;
        state.trust_proxy_hops = 1;
        state.app_url_hostname = "ais-dev-abc123.europe-west2.run.app".to_string();

        // Spoofed X-Forwarded-Host must be rejected even if it matches Origin
        let mut spoofed = HeaderMap::new();
        spoofed.insert(HOST, HeaderValue::from_static("127.0.0.1:7825"));
        spoofed.insert("x-forwarded-host", HeaderValue::from_static("evil.example"));
        spoofed.insert(ORIGIN, HeaderValue::from_static("https://evil.example"));
        assert!(!is_same_origin_request_with_state(&spoofed, &state));

        // Sibling ais-pre-* Cloud Run host matching APP_URL must pass
        let mut sibling = HeaderMap::new();
        sibling.insert(HOST, HeaderValue::from_static("127.0.0.1:7825"));
        sibling.insert(
            "x-forwarded-host",
            HeaderValue::from_static("ais-pre-abc123.europe-west2.run.app"),
        );
        sibling.insert(
            ORIGIN,
            HeaderValue::from_static("https://ais-pre-abc123.europe-west2.run.app"),
        );
        sibling.insert("x-forwarded-proto", HeaderValue::from_static("https"));
        assert!(is_same_origin_request_with_state(&sibling, &state));

        // Unrelated .run.app host must be rejected when APP_URL is configured
        let mut other_run_app = HeaderMap::new();
        other_run_app.insert(HOST, HeaderValue::from_static("127.0.0.1:7825"));
        other_run_app.insert(
            "x-forwarded-host",
            HeaderValue::from_static("other-app.europe-west2.run.app"),
        );
        other_run_app.insert(
            ORIGIN,
            HeaderValue::from_static("https://other-app.europe-west2.run.app"),
        );
        other_run_app.insert("x-forwarded-proto", HeaderValue::from_static("https"));
        assert!(!is_same_origin_request_with_state(&other_run_app, &state));
    }

    #[test]
    fn dns_pin_cache_strips_zone_and_cleans_order_on_remove() {
        let mut cache = DnsPinCache::new(2);
        let now = Instant::now();
        let ip_a: IpAddr = "93.184.216.34".parse().unwrap();
        let ip_b: IpAddr = "1.1.1.1".parse().unwrap();
        cache.insert("api.example.com.%eth0.", vec![ip_a], now);
        assert_eq!(cache.get_valid("API.EXAMPLE.COM", now), Some(vec![ip_a]));
        cache.remove("api.example.com");
        assert_eq!(cache.len(), 0);
        assert!(cache.order.is_empty());
        cache.insert("one.one.one.one", vec![ip_b], now);
        assert_eq!(cache.len(), 1);
    }

    #[tokio::test]
    async fn api_guard_rejects_non_json_mutating_requests_with_415() {
        let state = make_test_state(false, false);
        let app = build_app_router(state, ".");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = reqwest::Client::new();
        let resp = client
            .post(format!("http://{addr}/api/models/openai"))
            .header(CONTENT_TYPE, "text/plain")
            .body("baseUrl=https://api.openai.com")
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
        server.abort();
    }

    #[tokio::test]
    async fn proxy_openai_chat_detects_truncated_sse_and_dedups_phi() {
        let captured_msgs = Arc::new(tokio::sync::Mutex::new(Vec::<Value>::new()));
        let cap = captured_msgs.clone();
        let mock_app = Router::new()
            .route(
                "/truncated/v1/chat/completions",
                post(move |Json(body): Json<Value>| {
                    let cap_inner = cap.clone();
                    async move {
                        if let Some(arr) = body.get("messages").and_then(Value::as_array) {
                            *cap_inner.lock().await = arr.clone();
                        }
                        let s = stream::once(async {
                            Ok::<Event, Infallible>(
                                Event::default()
                                    .data(r#"{"choices":[{"delta":{"content":"partial"}}]}"#),
                            )
                        });
                        Sse::new(s)
                    }
                }),
            )
            .route(
                "/finish/v1/chat/completions",
                post(|| async {
                    let s = stream::once(async {
                        Ok::<Event, Infallible>(Event::default().data(
                            r#"{"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}"#,
                        ))
                    });
                    Sse::new(s)
                }),
            );
        let mock_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_addr = mock_listener.local_addr().unwrap();
        let mock_server = tokio::spawn(async move {
            let _ = axum::serve(mock_listener, mock_app).await;
        });

        let state = make_test_state(true, true);
        let app = build_app_router(state, ".");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = reqwest::Client::new();
        let trunc_resp = client
            .post(format!("http://{addr}/api/chat/openai"))
            .json(&json!({
                "baseUrl": format!("http://{mock_addr}/truncated"),
                "model": "test-model",
                "systemInstruction": "Core rules.\n\nStay brief.",
                "postHistoryInstructions": "Stay brief.",
                "stream": true,
                "messages": [{ "role": "user", "content": "hi" }]
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(trunc_resp.status(), StatusCode::OK);
        let trunc_body = trunc_resp.text().await.unwrap();
        assert!(trunc_body.contains(r#""delta":"partial""#));
        assert!(trunc_body.contains("Upstream stream ended prematurely"));
        assert!(!trunc_body.contains(r#""done":true"#));

        let seen = captured_msgs.lock().await;
        assert_eq!(seen.len(), 3);
        assert_eq!(seen[0]["role"], "system");
        assert_eq!(seen[0]["content"], "Core rules.");
        assert_eq!(seen[2]["role"], "system");
        assert_eq!(seen[2]["content"], "Stay brief.");
        drop(seen);

        let fin_resp = client
            .post(format!("http://{addr}/api/chat/openai"))
            .json(&json!({
                "baseUrl": format!("http://{mock_addr}/finish"),
                "model": "test-model",
                "stream": true,
                "messages": [{ "role": "user", "content": "hi" }]
            }))
            .send()
            .await
            .unwrap();
        let fin_body = fin_resp.text().await.unwrap();
        assert!(fin_body.contains(r#""delta":"ok""#));
        assert!(fin_body.contains(r#""done":true"#));
        assert!(!fin_body.contains("prematurely"));

        server.abort();
        mock_server.abort();
    }

    #[test]
    fn usage_extraction_parity_gemini_and_openai() {
        let gemini_interactions = json!({
            "total_input_tokens": 512,
            "total_output_tokens": 88
        });
        assert_eq!(
            extract_gemini_usage(Some(&gemini_interactions), None),
            Some(UsagePayload {
                prompt_tokens: Some(512),
                completion_tokens: Some(88),
            })
        );

        let gemini_legacy = json!({
            "promptTokenCount": 300.0,
            "responseTokenCount": 42
        });
        assert_eq!(
            extract_gemini_usage(None, Some(&gemini_legacy)),
            Some(UsagePayload {
                prompt_tokens: Some(300),
                completion_tokens: Some(42),
            })
        );

        let mut merged: Option<UsagePayload> = None;
        merge_usage(
            &mut merged,
            extract_gemini_usage(Some(&json!({ "total_input_tokens": 120 })), None).unwrap(),
        );
        merge_usage(
            &mut merged,
            extract_gemini_usage(Some(&json!({ "total_output_tokens": 19 })), None).unwrap(),
        );
        assert_eq!(
            json!(merged.unwrap()),
            json!({ "promptTokens": 120, "completionTokens": 19 })
        );

        assert_eq!(
            extract_openai_usage(Some(&json!({ "prompt_tokens": 77, "completion_tokens": 15 }))),
            Some(UsagePayload {
                prompt_tokens: Some(77),
                completion_tokens: Some(15),
            })
        );
        assert_eq!(
            json!(extract_openai_usage(Some(&json!({ "prompt_tokens": 77 }))).unwrap()),
            json!({ "promptTokens": 77 })
        );
        assert_eq!(
            extract_openai_usage(Some(&json!({ "prompt_tokens": -5, "completion_tokens": "bad" }))),
            None
        );
        assert_eq!(extract_openai_usage(None), None);
    }

    #[tokio::test]
    async fn proxy_openai_chat_forwards_usage_streaming_and_non_streaming() {
        let mock_app = Router::new().route(
            "/usage/v1/chat/completions",
            post(|Json(body): Json<Value>| async move {
                let is_stream = body.get("stream").and_then(Value::as_bool).unwrap_or(false);
                if is_stream {
                    let events = vec![
                        Ok::<Event, Infallible>(Event::default().data(
                            r#"{"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}"#,
                        )),
                        Ok::<Event, Infallible>(Event::default().data(
                            r#"{"choices":[],"usage":{"prompt_tokens":321,"completion_tokens":12}}"#,
                        )),
                        Ok::<Event, Infallible>(Event::default().data("[DONE]")),
                    ];
                    return Sse::new(stream::iter(events)).into_response();
                }
                Json(json!({
                    "choices": [{ "message": { "content": "ok" } }],
                    "usage": { "prompt_tokens": 123, "completion_tokens": 45 }
                }))
                .into_response()
            }),
        );
        let mock_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_addr = mock_listener.local_addr().unwrap();
        let mock_server = tokio::spawn(async move {
            let _ = axum::serve(mock_listener, mock_app).await;
        });

        let state = make_test_state(true, true);
        let app = build_app_router(state, ".");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = reqwest::Client::new();
        let json_resp: Value = client
            .post(format!("http://{addr}/api/chat/openai"))
            .json(&json!({
                "baseUrl": format!("http://{mock_addr}/usage"),
                "model": "test-model",
                "stream": false,
                "messages": [{ "role": "user", "content": "hi" }]
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(json_resp["delta"], "ok");
        assert_eq!(json_resp["usage"]["promptTokens"], 123);
        assert_eq!(json_resp["usage"]["completionTokens"], 45);

        let sse_body = client
            .post(format!("http://{addr}/api/chat/openai"))
            .json(&json!({
                "baseUrl": format!("http://{mock_addr}/usage"),
                "model": "test-model",
                "stream": true,
                "messages": [{ "role": "user", "content": "hi" }]
            }))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        assert!(sse_body.contains(r#""delta":"hi""#));
        assert!(sse_body.contains(r#""promptTokens":321"#));
        assert!(sse_body.contains(r#""completionTokens":12"#));
        assert!(sse_body.contains(r#""done":true"#));

        server.abort();
        mock_server.abort();
    }

    #[test]
    fn vault_envelope_and_audio_helpers_validate_strictly() {
        let mut valid_ssyn = vec![0x53, 0x53, 0x59, 0x4e, 0x01];
        valid_ssyn.resize(64, 0xaa);
        assert!(is_valid_ssyn_envelope(&valid_ssyn));
        valid_ssyn[4] = 2;
        assert!(!is_valid_ssyn_envelope(&valid_ssyn));
        assert!(!is_valid_ssyn_envelope(&[0x53, 0x53, 0x59, 0x4e, 0x01]));

        assert_eq!(decode_base64_capped("aGVsbG8=", 64).unwrap(), b"hello");
        assert!(decode_base64_capped("data:audio/webm;base64,aGVsbG8=", 64).unwrap() == b"hello");
        assert!(decode_base64_capped("!!!", 64).is_err());

        assert!(is_allowed_audio_mime("audio/pcm"));
        assert!(is_allowed_audio_mime("audio/mpeg"));
        assert!(!is_allowed_audio_mime("text/html"));
    }

    #[tokio::test]
    async fn vault_sync_enforces_revision_conflict_and_roundtrips_binary_envelope() {
        let state = make_test_state(true, true);
        let vault_dir = state.vault_dir.clone();
        let app = build_app_router(state, ".");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = reqwest::Client::new();
        let st_before: Value = client
            .get(format!("http://{addr}/api/vault/status"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(st_before["exists"], false);
        assert_eq!(st_before["revision"], 0);

        let mut env_bytes = vec![0x53, 0x53, 0x59, 0x4e, 0x01];
        env_bytes.resize(72, 0x42);

        let push_ok = client
            .post(format!("http://{addr}/api/vault/push"))
            .header(CONTENT_TYPE, "application/octet-stream")
            .header("x-stable-vault-revision", "0")
            .header("x-stable-vault-device", "dev_rust_test_01")
            .body(env_bytes.clone())
            .send()
            .await
            .unwrap();
        assert_eq!(push_ok.status(), reqwest::StatusCode::OK);
        let push_json: Value = push_ok.json().await.unwrap();
        assert_eq!(push_json["revision"], 1);

        let conflict = client
            .post(format!("http://{addr}/api/vault/push"))
            .header(CONTENT_TYPE, "application/octet-stream")
            .header("x-stable-vault-revision", "0")
            .body(env_bytes.clone())
            .send()
            .await
            .unwrap();
        assert_eq!(conflict.status(), reqwest::StatusCode::CONFLICT);

        let pulled = client
            .get(format!("http://{addr}/api/vault/pull"))
            .send()
            .await
            .unwrap();
        assert_eq!(pulled.status(), reqwest::StatusCode::OK);
        assert_eq!(
            pulled
                .headers()
                .get("x-stable-vault-revision")
                .and_then(|v| v.to_str().ok()),
            Some("1")
        );
        assert_eq!(pulled.bytes().await.unwrap().to_vec(), env_bytes);

        server.abort();
        let _ = std::fs::remove_dir_all(vault_dir);
    }

    #[tokio::test]
    async fn vault_sync_reads_legacy_filenames_and_promotes_to_canonical_names() {
        let state = make_test_state(true, true);
        let vault_dir = state.vault_dir.clone();
        std::fs::create_dir_all(&vault_dir).unwrap();
        let mut legacy_env = vec![0x53, 0x53, 0x59, 0x4e, 0x01];
        legacy_env.resize(72, 0x55);
        std::fs::write(vault_dir.join("sync-snapshot.stblsync"), &legacy_env).unwrap();
        std::fs::write(
            vault_dir.join("sync-meta.json"),
            r#"{"revision":4,"sizeBytes":72,"updatedAt":1700000000000,"deviceId":"legacy_dev"}"#,
        )
        .unwrap();

        let app = build_app_router(state, ".");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = reqwest::Client::new();
        let st: Value = client
            .get(format!("http://{addr}/api/vault/status"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(st["exists"], true);
        assert_eq!(st["revision"], 4);

        let pushed: Value = client
            .post(format!("http://{addr}/api/vault/push"))
            .header(CONTENT_TYPE, "application/octet-stream")
            .header("x-stable-vault-revision", "4")
            .body(legacy_env)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(pushed["revision"], 5);
        assert!(vault_dir.join("vault.stblsync").exists());
        assert!(vault_dir.join("vault.meta.json").exists());

        server.abort();
        let _ = std::fs::remove_dir_all(vault_dir);
    }

    #[test]
    fn inflight_body_guard_enforces_cap_and_releases_on_drop() {
        let counter = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let g1 = InflightBodyGuard::try_reserve(counter.clone(), 40 * 1024 * 1024)
            .expect("first 40 MiB reservation should succeed");
        assert!(
            InflightBodyGuard::try_reserve(counter.clone(), 30 * 1024 * 1024).is_none(),
            "exceeding 64 MiB cap must be rejected"
        );
        drop(g1);
        assert_eq!(counter.load(std::sync::atomic::Ordering::Acquire), 0);
        let g2 = InflightBodyGuard::try_reserve(counter.clone(), 64 * 1024 * 1024)
            .expect("full cap should be available after drop");
        drop(g2);
        assert_eq!(counter.load(std::sync::atomic::Ordering::Acquire), 0);
    }

    #[tokio::test]
    async fn api_json_and_vault_routes_are_not_dynamically_compressed_and_vault_limit_enforces() {
        let mut inner = (*make_test_state(true, true)).clone();
        inner.vault_rate_limit_max = 2;
        let state = Arc::new(inner);
        let app = build_app_router(state, ".");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = reqwest::Client::new();
        let bp = client
            .get(format!("http://{addr}/api/rust-blueprint"))
            .header("accept-encoding", "br, gzip")
            .send()
            .await
            .unwrap();
        assert_eq!(bp.status(), reqwest::StatusCode::OK);
        assert!(
            bp.headers().get(reqwest::header::CONTENT_ENCODING).is_none(),
            "/api/* JSON responses must never be dynamically compressed"
        );

        let v1 = client
            .get(format!("http://{addr}/api/vault/status"))
            .send()
            .await
            .unwrap();
        let v2 = client
            .get(format!("http://{addr}/api/vault/status"))
            .send()
            .await
            .unwrap();
        let v3 = client
            .get(format!("http://{addr}/api/vault/status"))
            .send()
            .await
            .unwrap();
        assert_eq!(v1.status(), reqwest::StatusCode::OK);
        assert_eq!(v2.status(), reqwest::StatusCode::OK);
        assert_eq!(v3.status(), reqwest::StatusCode::TOO_MANY_REQUESTS);

        // General /api/health route remains unaffected
        let h = client
            .get(format!("http://{addr}/api/health"))
            .send()
            .await
            .unwrap();
        assert_eq!(h.status(), reqwest::StatusCode::OK);

        server.abort();
    }

    #[test]
    fn resolve_client_ip_ignores_spoofed_left_xff_entries() {
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-forwarded-for",
            HeaderValue::from_static("1.2.3.4, 198.51.100.42"),
        );
        let peer: IpAddr = "127.0.0.1".parse().unwrap();
        assert_eq!(resolve_client_ip(&headers, peer, 0), peer);
        assert_eq!(
            resolve_client_ip(&headers, peer, 1),
            "198.51.100.42".parse::<IpAddr>().unwrap()
        );
    }
}
