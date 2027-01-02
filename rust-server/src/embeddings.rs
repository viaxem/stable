use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json},
};
use reqwest::header::{HeaderValue, ACCEPT, AUTHORIZATION, CONTENT_TYPE, USER_AGENT};
use serde_json::{json, Value};
use std::sync::Arc;
use crate::config::*;
use crate::gemini::resolve_gemini_api_key;
use crate::http::*;
use crate::security::{sanitize_upstream_error, validate_external_openai_url_cached};

const DEFAULT_GEMINI_EMBEDDING_MODEL: &str = "gemini-embedding-2";
const DEFAULT_OPENAI_EMBEDDING_MODEL: &str = "text-embedding-3-small";

pub(crate) fn is_valid_gemini_embedding_model_id(model: &str) -> bool {
    let clean = model.trim();
    if clean.is_empty() || clean.len() > GEMINI_MODEL_MAX_LEN {
        return false;
    }
    let lower = clean.to_ascii_lowercase();
    if !lower.starts_with("gemini-") || lower.len() <= 7 {
        return false;
    }
    lower[7..]
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_' || b == b'-')
}

pub(crate) fn parse_embedding_inputs(raw: Option<Vec<String>>) -> Result<Vec<String>, &'static str> {
    let items = raw.unwrap_or_default();
    if items.is_empty() || items.len() > MAX_EMBEDDING_BATCH {
        return Err("texts must be a non-empty array of strings (max 64 items).");
    }
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            return Err("Each embedding text entry must be non-empty.");
        }
        out.push(trimmed.chars().take(MAX_EMBEDDING_TEXT_CHARS).collect());
    }
    Ok(out)
}

pub(crate) fn clamp_embedding_dim(raw: Option<usize>) -> Option<usize> {
    raw.filter(|&d| (MIN_EMBEDDING_DIM..=MAX_EMBEDDING_DIM).contains(&d))
}

pub(crate) async fn proxy_embeddings(
    State(state): State<Arc<AppState>>,
    Json(req): Json<EmbeddingsReq>,
) -> impl IntoResponse {
    let Ok(_permit) = state.proxy_semaphore.clone().try_acquire_owned() else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Server busy handling active requests. Please try again shortly.",
        );
    };

    let provider = req.provider.as_deref().unwrap_or("").trim();
    if provider != "gemini" && provider != "openai" {
        return json_error(
            StatusCode::BAD_REQUEST,
            "Provider must be \"gemini\" or \"openai\".",
        );
    }

    let texts = match parse_embedding_inputs(req.texts) {
        Ok(t) => t,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let dim = clamp_embedding_dim(req.output_dimensionality);

    if provider == "gemini" {
        let model = req
            .model
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(DEFAULT_GEMINI_EMBEDDING_MODEL);
        if !is_valid_gemini_embedding_model_id(model) {
            return json_error(StatusCode::BAD_REQUEST, "Invalid Gemini embedding model ID.");
        }
        let api_key = match resolve_gemini_api_key(
            &state,
            req.override_api_key.as_deref(),
            req.api_key.as_deref(),
        ) {
            Ok(k) => k,
            Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
        };
        let key_hdr = match parse_required_header_value(&api_key) {
            Ok(v) => v,
            Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
        };

        let requests: Vec<Value> = texts
            .iter()
            .map(|text| {
                let mut obj = json!({
                    "model": format!("models/{model}"),
                    "content": { "parts": [{ "text": text }] },
                });
                if let Some(d) = dim {
                    obj["outputDimensionality"] = json!(d);
                }
                obj
            })
            .collect();
        let target = format!(
            "https://generativelanguage.googleapis.com/v1beta/models/{model}:batchEmbedContents"
        );
        let payload = json!({ "requests": requests });
        let mut headers = HeaderMap::new();
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
        headers.insert(USER_AGENT, HeaderValue::from_static("aistudio-build"));
        headers.insert("x-goog-api-key", key_hdr);

        let send_res = tokio::time::timeout(
            UPSTREAM_GET_TIMEOUT.saturating_mul(2),
            state.http.post(target).headers(headers).json(&payload).send(),
        )
        .await;
        return match send_res {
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
                let raw_text = match tokio::time::timeout(
                    UPSTREAM_GET_TIMEOUT.saturating_mul(2),
                    read_body_capped(resp, MAX_UPSTREAM_JSON_BYTES * 4),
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
                            "Gemini embedding request timed out.",
                        )
                    }
                };
                let parsed: Value = match serde_json::from_str(&raw_text) {
                    Ok(v) => v,
                    Err(_) => {
                        return json_error(
                            StatusCode::BAD_GATEWAY,
                            "Gemini returned invalid embedding JSON.",
                        )
                    }
                };
                let embeddings: Vec<Vec<f64>> = parsed
                    .get("embeddings")
                    .and_then(Value::as_array)
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|item| {
                                let vals: Vec<f64> = item
                                    .get("values")
                                    .and_then(Value::as_array)?
                                    .iter()
                                    .filter_map(|v| v.as_f64().filter(|n| n.is_finite()))
                                    .collect();
                                if vals.is_empty() {
                                    None
                                } else {
                                    Some(vals)
                                }
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                if embeddings.len() != texts.len() {
                    return json_error(
                        StatusCode::BAD_GATEWAY,
                        "Gemini returned an incomplete embedding batch.",
                    );
                }
                let dimensions = embeddings.first().map(Vec::len).unwrap_or(0);
                Json(json!({
                    "provider": "gemini",
                    "model": model,
                    "dimensions": dimensions,
                    "embeddings": embeddings,
                }))
                .into_response()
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
                "Gemini embedding request timed out.",
            ),
        };
    }

    // OpenAI-compatible /embeddings proxy (SSRF-pinned)
    let auth_header = match parse_optional_bearer_header(req.api_key.as_deref()) {
        Ok(v) => v,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let parsed_url = match validate_external_openai_url_cached(
        req.base_url.as_deref().unwrap_or(""),
        auth_header.is_some(),
        state.allow_insecure_http_upstream,
        state_allows_test_loopback(&state),
        Some(&state.dns_cache),
    )
    .await
    {
        Ok(u) => u,
        Err(msg) => return json_error(StatusCode::BAD_REQUEST, msg),
    };
    let model = req
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_OPENAI_EMBEDDING_MODEL);
    if model.len() > MAX_MODEL_NAME_BYTES {
        return json_error(
            StatusCode::BAD_REQUEST,
            "Embedding model name exceeds maximum allowed length.",
        );
    }
    let host = parsed_url.host_str().unwrap_or("").to_string();
    let target = build_endpoint_target(&parsed_url, |p| {
        resolve_openai_subpath(p, "embeddings", &host)
    });
    let mut payload = json!({
        "model": model,
        "input": texts,
    });
    if let Some(d) = dim {
        payload["dimensions"] = json!(d);
    }
    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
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
            let raw_text = match tokio::time::timeout(
                UPSTREAM_GET_TIMEOUT.saturating_mul(2),
                read_body_capped(resp, MAX_UPSTREAM_JSON_BYTES * 4),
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
                        "Upstream embedding request timed out.",
                    )
                }
            };
            let parsed: Value = match serde_json::from_str(&raw_text) {
                Ok(v) => v,
                Err(_) => {
                    return json_error(
                        StatusCode::BAD_GATEWAY,
                        "Upstream returned invalid embedding JSON.",
                    )
                }
            };
            let mut indexed: Vec<(usize, Vec<f64>)> = parsed
                .get("data")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|item| {
                            let idx = item.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
                            let vec: Vec<f64> = item
                                .get("embedding")
                                .and_then(Value::as_array)?
                                .iter()
                                .filter_map(|v| v.as_f64().filter(|n| n.is_finite()))
                                .collect();
                            if vec.is_empty() {
                                None
                            } else {
                                Some((idx, vec))
                            }
                        })
                        .collect()
                })
                .unwrap_or_default();
            indexed.sort_by_key(|(idx, _)| *idx);
            let embeddings: Vec<Vec<f64>> = indexed.into_iter().map(|(_, v)| v).collect();
            if embeddings.len() != texts.len() {
                return json_error(
                    StatusCode::BAD_GATEWAY,
                    "Upstream returned an incomplete embedding batch.",
                );
            }
            let dimensions = embeddings.first().map(Vec::len).unwrap_or(0);
            Json(json!({
                "provider": "openai",
                "model": model,
                "dimensions": dimensions,
                "embeddings": embeddings,
            }))
            .into_response()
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
            "Upstream embedding request timed out.",
        ),
    }
}
