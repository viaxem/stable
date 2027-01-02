use axum::{
    body::{Body, Bytes},
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json},
};
use futures_util::{stream, StreamExt};
use reqwest::header::{HeaderValue, ACCEPT, AUTHORIZATION, CONTENT_TYPE};
use serde_json::{json, Value};
use std::sync::Arc;
use crate::config::*;
use crate::http::*;
use crate::security::{sanitize_upstream_error, validate_external_openai_url_cached};

pub(crate) fn is_allowed_audio_mime(mime: &str) -> bool {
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

pub(crate) fn decode_base64_capped(raw: &str, max_decoded_bytes: usize) -> Result<Vec<u8>, &'static str> {
    let trimmed = raw.trim();
    let lower = trimmed.to_ascii_lowercase();
    let clean = if lower.starts_with("data:") {
        if let Some(idx) = lower.find(";base64,") {
            &trimmed[idx + 8..]
        } else {
            trimmed
        }
    } else {
        trimmed
    };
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
            b'+' => 62,
            b'/' => 63,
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

pub(crate) async fn proxy_audio_speech(
    State(state): State<Arc<AppState>>,
    Json(req): Json<AudioSpeechReq>,
) -> impl IntoResponse {
    let Ok(permit) = state.proxy_semaphore.clone().try_acquire_owned() else {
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

    let mut payload = json!({
        "model": model,
        "input": clean_input,
        "voice": voice,
        "response_format": clean_format,
        "speed": num_speed,
    });
    if req.dialect.as_deref() == Some("chatterbox") {
        let ex = req
            .exaggeration
            .filter(|n| n.is_finite())
            .map(|n| (n.clamp(0.25, 2.0) * 100.0).round() / 100.0)
            .unwrap_or(0.5);
        payload["exaggeration"] = json!(ex);
    }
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
            let byte_stream = Box::pin(resp.bytes_stream());
            let body_stream = stream::unfold(
                (byte_stream, 0usize, permit, false),
                |(mut s, mut total, permit, done)| async move {
                    if done {
                        return None;
                    }
                    match tokio::time::timeout(UPSTREAM_GET_TIMEOUT, s.next()).await {
                        Ok(Some(Ok(chunk))) => {
                            total = total.saturating_add(chunk.len());
                            if total > MAX_TTS_RESPONSE_BYTES {
                                return Some((
                                    Err(std::io::Error::new(
                                        std::io::ErrorKind::InvalidData,
                                        "Upstream audio response exceeded safety size cap.",
                                    )),
                                    (s, total, permit, true),
                                ));
                            }
                            Some((Ok::<Bytes, std::io::Error>(chunk), (s, total, permit, false)))
                        }
                        Ok(Some(Err(err))) => Some((
                            Err(std::io::Error::other(err.to_string())),
                            (s, total, permit, true),
                        )),
                        Ok(None) => None,
                        Err(_) => Some((
                            Err(std::io::Error::new(
                                std::io::ErrorKind::TimedOut,
                                "Upstream server timed out streaming TTS audio.",
                            )),
                            (s, total, permit, true),
                        )),
                    }
                },
            );
            let mut out_resp = (StatusCode::OK, Body::from_stream(body_stream)).into_response();
            if let Ok(hv) = HeaderValue::from_str(safe_ct) {
                out_resp.headers_mut().insert(CONTENT_TYPE, hv);
            }
            out_resp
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
            "Upstream server timed out generating speech audio.",
        ),
    }
}

pub(crate) async fn proxy_audio_transcriptions(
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

    static AUDIO_BOUNDARY_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let seq = AUDIO_BOUNDARY_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let pid = std::process::id();
    let now_nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let boundary = format!("----StableAudioBoundary{pid:x}{now_nanos:x}{seq:x}");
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
            "Audio transcription request timed out.",
        ),
    }
}

