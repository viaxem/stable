use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{sse::Event, IntoResponse, Json},
};
use reqwest::header::{HeaderValue, ACCEPT, CONTENT_TYPE, USER_AGENT};
use serde_json::{json, Value};
use std::sync::Arc;
use url::Url;
use crate::config::*;
use crate::http::*;
use crate::security::sanitize_upstream_error;

pub(crate) fn normalize_gemini_model(raw: Option<&str>) -> Result<String, &'static str> {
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

pub(crate) fn resolve_gemini_api_key(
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

pub(crate) fn resolve_thinking_level(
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

pub(crate) struct NormalizedTurn {
    pub(crate) role: &'static str,
    pub(crate) content: String,
    pub(crate) attachments: Vec<(String, String)>,
}

pub(crate) fn normalize_turn_sequence(messages: &[ChatTurn], strict_base64: bool) -> Vec<NormalizedTurn> {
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

pub(crate) fn build_interaction_steps(messages: &[ChatTurn]) -> Vec<Value> {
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


pub(crate) async fn test_gemini(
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
            "Upstream server timed out waiting for response.",
        ),
    }
}

pub(crate) async fn proxy_gemini_models(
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
                    "Upstream Gemini model list timed out.",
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
            .filter(|s| !s.is_empty() && *s != page_token)
        {
            page_token = next_tok.to_string();
        } else {
            break;
        }
    }

    Json(json!({ "models": models, "entries": entries })).into_response()
}

pub(crate) async fn chat_gemini(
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
        Ok(Err(err)) => {
            let status = if err.is_timeout() {
                StatusCode::GATEWAY_TIMEOUT
            } else {
                StatusCode::BAD_GATEWAY
            };
            return json_error(status, sanitize_upstream_error(&err.to_string(), status));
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

