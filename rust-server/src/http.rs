use axum::{
    http::StatusCode,
    response::{sse::{Event, KeepAlive, Sse}, IntoResponse, Json},
};
use futures_util::stream::{self, BoxStream, StreamExt};
use reqwest::header::HeaderValue;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    convert::Infallible,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use url::Url;
use crate::config::*;
use crate::security::{DnsPinCache, RateLimiter, ValidatedDnsResolver, sanitize_upstream_error};

pub(crate) fn encode_sse_kv(key: &str, value: &str) -> String {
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
pub(crate) struct OpenAiSseChunk {
    pub(crate) error: Option<OpenAiErrorField>,
    pub(crate) choices: Option<Vec<OpenAiSseChoice>>,
    pub(crate) content: Option<String>,
    pub(crate) usage: Option<Value>,
}

#[derive(Deserialize)]
#[serde(untagged)]
pub(crate) enum OpenAiErrorField {
    Text(String),
    Obj { message: Option<String> },
}

#[derive(Deserialize)]
pub(crate) struct OpenAiSseChoice {
    pub(crate) delta: Option<OpenAiSseDelta>,
    pub(crate) text: Option<String>,
    pub(crate) finish_reason: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct OpenAiSseDelta {
    pub(crate) content: Option<String>,
    pub(crate) reasoning_content: Option<String>,
    pub(crate) reasoning: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct GeminiSseEvent {
    pub(crate) event_type: Option<String>,
    pub(crate) status: Option<String>,
    pub(crate) interaction: Option<GeminiSseInteraction>,
    pub(crate) delta: Option<GeminiSseDelta>,
    pub(crate) step: Option<GeminiSseStep>,
    pub(crate) error: Option<GeminiSseError>,
}

#[derive(Deserialize)]
pub(crate) struct GeminiSseInteraction {
    pub(crate) status: Option<String>,
    pub(crate) errors: Option<Vec<GeminiSseError>>,
    pub(crate) usage: Option<Value>,
}

#[derive(Deserialize)]
pub(crate) struct GeminiSseDelta {
    #[serde(rename = "type")]
    pub(crate) kind: Option<String>,
    pub(crate) text: Option<String>,
    pub(crate) content: Option<Value>,
    pub(crate) summary: Option<Value>,
}

#[derive(Deserialize)]
pub(crate) struct GeminiSseStep {
    #[serde(rename = "type")]
    pub(crate) kind: Option<String>,
    pub(crate) summary: Option<Value>,
}

#[derive(Clone, Deserialize)]
pub(crate) struct GeminiSseError {
    pub(crate) message: Option<String>,
    pub(crate) code: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UsagePayload {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) prompt_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) completion_tokens: Option<u64>,
}

pub(crate) fn extract_usage_count(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| {
        v.as_f64()
            .filter(|n| n.is_finite() && *n >= 0.0 && *n <= MAX_SAFE_SEED)
            .map(|n| n.floor() as u64)
    })
}

pub(crate) fn merge_usage(target: &mut Option<UsagePayload>, incoming: UsagePayload) {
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

pub(crate) fn extract_gemini_usage(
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

pub(crate) fn extract_openai_usage(usage_node: Option<&Value>) -> Option<UsagePayload> {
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

pub(crate) struct InflightBodyGuard {
    pub(crate) counter: Arc<std::sync::atomic::AtomicUsize>,
    pub(crate) bytes: usize,
}

impl InflightBodyGuard {
    pub(crate) fn try_reserve(
        counter: Arc<std::sync::atomic::AtomicUsize>,
        bytes: usize,
    ) -> Option<Self> {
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

pub(crate) fn route_body_limit_bytes(path: &str) -> usize {
    match path {
        "/api/vault/push" => MAX_VAULT_BYTES,
        "/api/chat/gemini" | "/api/chat/anthropic" | "/api/chat/openai" => MAX_CHAT_BODY_BYTES,
        "/api/audio/transcriptions" => 16 * 1024 * 1024,
        "/api/embeddings" => MAX_EMBEDDING_BODY_BYTES,
        _ => 4 * 1024 * 1024,
    }
}

#[derive(Clone)]
pub(crate) struct AppState {
    pub(crate) http: reqwest::Client,
    pub(crate) dns_cache: Arc<Mutex<DnsPinCache>>,
    pub(crate) proxy_semaphore: Arc<tokio::sync::Semaphore>,
    pub(crate) inflight_body_bytes: Arc<std::sync::atomic::AtomicUsize>,
    pub(crate) gemini_key: String,
    pub(crate) access_token: String,
    pub(crate) rate_limit_max: usize,
    pub(crate) vault_rate_limit_max: usize,
    pub(crate) allow_insecure_http_upstream: bool,
    #[cfg(test)]
    pub(crate) allow_test_loopback: bool,
    pub(crate) is_prod: bool,
    pub(crate) is_cloud_run: bool,
    pub(crate) configured_host: String,
    pub(crate) app_url_hostname: String,
    pub(crate) allowed_hosts: Vec<String>,
    pub(crate) trust_proxy_hops: usize,
    pub(crate) rate_limiter: Arc<Mutex<RateLimiter>>,
    pub(crate) vault_rate_limiter: Arc<Mutex<RateLimiter>>,
    pub(crate) vault_dir: PathBuf,
    pub(crate) vault_lock: Arc<tokio::sync::Mutex<()>>,
    pub(crate) vault_ephemeral_warning: bool,
}

#[cfg(test)]
#[inline]
pub(crate) fn state_allows_test_loopback(state: &AppState) -> bool {
    state.allow_test_loopback
}

#[cfg(not(test))]
#[inline]
pub(crate) fn state_allows_test_loopback(_state: &AppState) -> bool {
    false
}


pub(crate) async fn read_bytes_capped(mut resp: reqwest::Response, max_bytes: usize) -> Result<Vec<u8>, String> {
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

pub(crate) async fn read_body_capped(resp: reqwest::Response, max_bytes: usize) -> Result<String, String> {
    let buf = read_bytes_capped(resp, max_bytes).await?;
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

// Pure-Rust FIPS 180-4 SHA-256 so constant-time token comparison requires no extra crates.

pub(crate) fn json_error(status: StatusCode, msg: impl Into<String>) -> axum::response::Response {
    (status, Json(json!({ "error": msg.into() }))).into_response()
}

pub(crate) fn parse_optional_bearer_header(raw_key: Option<&str>) -> Result<Option<HeaderValue>, String> {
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

pub(crate) fn parse_required_header_value(raw_key: &str) -> Result<HeaderValue, String> {
    if raw_key.len() > MAX_API_KEY_BYTES {
        return Err("API key exceeds maximum allowed length.".to_string());
    }
    if raw_key.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0) {
        return Err("API key contains invalid HTTP header characters.".to_string());
    }
    HeaderValue::from_str(raw_key)
        .map_err(|_| "API key contains invalid HTTP header characters.".to_string())
}

pub(crate) fn build_endpoint_target<F>(base: &Url, resolve_path: F) -> String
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

pub(crate) fn has_versioned_api_suffix(clean_path: &str) -> bool {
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

pub(crate) fn resolve_openai_subpath(clean_path: &str, suffix: &str, host: &str) -> String {
    if suffix == "chat/completions" && host.eq_ignore_ascii_case("api.perplexity.ai") && clean_path.is_empty() {
        return "/chat/completions".to_string();
    }
    if has_versioned_api_suffix(clean_path) {
        format!("{clean_path}/{suffix}")
    } else {
        format!("{clean_path}/v1/{suffix}")
    }
}

pub(crate) fn normalize_discovered_models_payload(parsed_json: &Value) -> (Vec<String>, Vec<Value>) {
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

pub(crate) fn extract_node_text(node: &Value) -> String {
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

pub(crate) struct SseRelayState<F> {
    pub(crate) byte_stream: BoxStream<'static, Result<axum::body::Bytes, reqwest::Error>>,
    pub(crate) raw_buf: Vec<u8>,
    pub(crate) buf_start: usize,
    pub(crate) pending: VecDeque<Event>,
    pub(crate) finished: bool,
    pub(crate) saw_done: bool,
    pub(crate) saw_error: bool,
    pub(crate) started_at: Instant,
    pub(crate) _permit: Option<tokio::sync::OwnedSemaphorePermit>,
    pub(crate) on_data: F,
}

pub(crate) fn describe_gemini_incomplete_status(status: Option<&str>, errors: &[GeminiSseError]) -> Option<String> {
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

pub(crate) fn make_sse_relay<F>(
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


pub(crate) async fn health() -> impl IntoResponse {
    let mut resp = (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "version": env!("CARGO_PKG_VERSION"),
        })),
    )
        .into_response();
    resp.headers_mut()
        .insert("cache-control", HeaderValue::from_static("no-store"));
    resp
}

pub(crate) async fn api_not_found() -> impl IntoResponse {
    json_error(StatusCode::NOT_FOUND, "API route not found.")
}

pub(crate) fn build_http_client(dns_cache: Arc<Mutex<DnsPinCache>>) -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(UPSTREAM_GET_TIMEOUT)
        .pool_idle_timeout(Duration::from_secs(90))
        .tcp_nodelay(true)
        .redirect(reqwest::redirect::Policy::none())
        .dns_resolver(Arc::new(ValidatedDnsResolver { cache: dns_cache }))
        .build()
        .expect("failed to build HTTP client")
}
