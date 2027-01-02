use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{sse::Event, IntoResponse, Json},
};
use reqwest::header::{HeaderValue, ACCEPT, AUTHORIZATION, CONTENT_TYPE};
use serde_json::{json, Value};
use std::sync::Arc;
use url::Url;
use crate::config::*;
use crate::gemini::{normalize_turn_sequence, NormalizedTurn};
use crate::http::*;
use crate::security::{sanitize_upstream_error, validate_external_openai_url_cached};

pub(crate) fn build_anthropic_messages(raw_messages: &[ChatTurn]) -> Vec<Value> {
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

pub(crate) async fn test_anthropic(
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
        Ok(Err(e)) => {
            let status = if e.is_timeout() {
                StatusCode::GATEWAY_TIMEOUT
            } else {
                StatusCode::BAD_GATEWAY
            };
            json_error(status, sanitize_upstream_error(&e.to_string(), status))
        }
        Err(_) => json_error(
            StatusCode::GATEWAY_TIMEOUT,
            "Upstream Anthropic test timed out.",
        ),
    }
}

pub(crate) async fn proxy_anthropic_models(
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
                let status = if e.is_timeout() {
                    StatusCode::GATEWAY_TIMEOUT
                } else {
                    StatusCode::BAD_GATEWAY
                };
                return json_error(status, sanitize_upstream_error(&e.to_string(), status));
            }
            Err(_) => {
                return json_error(
                    StatusCode::GATEWAY_TIMEOUT,
                    "Upstream Anthropic model list timed out.",
                )
            }
        };
        let status = StatusCode::from_u16(resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
        if !status.is_success() {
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
                .filter(|s| !s.is_empty() && *s != after_id)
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

pub(crate) async fn proxy_anthropic_chat(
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
            let status = if e.is_timeout() {
                StatusCode::GATEWAY_TIMEOUT
            } else {
                StatusCode::BAD_GATEWAY
            };
            return json_error(status, sanitize_upstream_error(&e.to_string(), status));
        }
        Err(_) => {
            return json_error(
                StatusCode::GATEWAY_TIMEOUT,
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
                Some("message_stop") => {
                    if prompt_tokens.is_some() || completion_tokens.is_some() {
                        let mut u = serde_json::Map::new();
                        if let Some(pv) = prompt_tokens.take() {
                            u.insert("promptTokens".to_string(), json!(pv));
                        }
                        if let Some(cv) = completion_tokens.take() {
                            u.insert("completionTokens".to_string(), json!(cv));
                        }
                        pending.push_back(
                            Event::default().data(json!({ "usage": Value::Object(u) }).to_string()),
                        );
                    }
                    pending.push_back(Event::default().data(r#"{"done":true}"#));
                    *saw_error = true;
                }
                _ => {}
            }
        },
    )
    .into_response()
}

pub(crate) async fn proxy_openai_models(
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
                    StatusCode::BAD_GATEWAY,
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
        Ok(Err(err)) => {
            let status = if err.is_timeout() {
                StatusCode::GATEWAY_TIMEOUT
            } else {
                StatusCode::BAD_GATEWAY
            };
            json_error(status, sanitize_upstream_error(&err.to_string(), status))
        }
        Err(_) => json_error(
            StatusCode::GATEWAY_TIMEOUT,
            "Upstream server timed out waiting for model list.",
        ),
    }
}

pub(crate) async fn proxy_openai_chat(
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
            let status = if e.is_timeout() {
                StatusCode::GATEWAY_TIMEOUT
            } else {
                StatusCode::BAD_GATEWAY
            };
            let msg = if e.is_timeout() {
                "Upstream server timed out waiting for response.".to_string()
            } else {
                sanitize_upstream_error(&e.to_string(), status)
            };
            return json_error(status, msg);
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

