use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;

pub(crate) const GEMINI_INTERACTIONS_URL: &str =
    "https://generativelanguage.googleapis.com/v1beta/interactions";

pub(crate) const GEMINI_MODEL_MAX_LEN: usize = 87;

pub(crate) fn is_deprecated_gemini_model(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    lower.starts_with("gemini-1.")
        || lower.starts_with("gemini-2.0")
        || lower == "gemini-pro"
        || lower == "gemini-pro-vision"
}

pub(crate) fn is_valid_gemini_model_id(model: &str) -> bool {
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

pub(crate) fn supports_gemini_minimal_thinking(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    lower == "gemini-helium"
        || lower.starts_with("gemini-helium-")
        || lower == "gemini-3.5-flash-lite"
        || lower.starts_with("gemini-3.5-flash-lite-")
}

pub(crate) fn is_gemini_xhigh_model(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    lower == "gemini-helium"
        || lower.starts_with("gemini-helium-")
        || lower == "gemini-4-neon"
        || lower.starts_with("gemini-4-neon-")
        || lower == "gemini-4-hydrogen"
        || lower.starts_with("gemini-4-hydrogen-")
}

// Interactions API deprecates temperature/top_p on Helium and Gemini 4 models.
pub(crate) fn is_gemini_no_sampling_override(model: &str) -> bool {
    let lower = model.trim().to_ascii_lowercase();
    lower == "gemini-helium" || lower.starts_with("gemini-helium-") || lower.starts_with("gemini-4-")
}

pub(crate) const ANTHROPIC_API_VERSION: &str = "2023-06-01";
pub(crate) const MAX_CHAT_BODY_BYTES: usize = 24 * 1024 * 1024;
pub(crate) const MAX_ATTACHMENTS_PER_TURN: usize = 6;
pub(crate) const MAX_TOTAL_ATTACHMENTS: usize = 16;
pub(crate) const MAX_SINGLE_ATTACHMENT_B64_BYTES: usize = 8 * 1024 * 1024;

pub(crate) fn resolve_server_sampler_mode(target_host: &str, explicit: Option<&str>) -> &'static str {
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

pub(crate) fn sanitize_turn_attachments(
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

pub(crate) const MAX_UPSTREAM_ERROR_BYTES: usize = 64 * 1024;
pub(crate) const MAX_UPSTREAM_JSON_BYTES: usize = 2 * 1024 * 1024;
pub(crate) const MAX_RUST_BLUEPRINT_BYTES: u64 = 2 * 1024 * 1024;
pub(crate) const MAX_SSE_BUFFER_BYTES: usize = 256 * 1024;
pub(crate) const UPSTREAM_GET_TIMEOUT: Duration = Duration::from_secs(15);
pub(crate) const UPSTREAM_CHAT_HEADER_TIMEOUT: Duration = Duration::from_secs(120);
pub(crate) const REQUEST_HANDLER_TIMEOUT: Duration = Duration::from_secs(250);
pub(crate) const UPSTREAM_STREAM_IDLE_TIMEOUT: Duration = Duration::from_secs(120);
pub(crate) const UPSTREAM_STREAM_MAX_DURATION: Duration = Duration::from_secs(600);
pub(crate) const RATE_LIMIT_WINDOW: Duration = Duration::from_secs(60);
pub(crate) const RATE_PRUNE_INTERVAL: Duration = Duration::from_secs(30);
pub(crate) const MAX_RATE_BUCKETS: usize = 4096;
pub(crate) const MAX_DNS_CACHE_ENTRIES: usize = 256;
pub(crate) const DNS_CACHE_TTL: Duration = Duration::from_secs(30);
pub(crate) const MAX_CONCURRENT_PROXY_REQUESTS: usize = 64;
pub(crate) const MAX_INFLIGHT_BODY_BYTES: usize = 64 * 1024 * 1024;
pub(crate) const DEFAULT_VAULT_RATE_LIMIT_MAX: usize = 30;
pub(crate) const MAX_MESSAGES_COUNT: usize = 2048;
pub(crate) const MAX_MESSAGE_CONTENT_BYTES: usize = 256 * 1024;
pub(crate) const MAX_API_KEY_BYTES: usize = 512;
pub(crate) const MAX_MODEL_NAME_BYTES: usize = 160;
pub(crate) const MAX_PENDING_SSE_EVENTS: usize = 128;
pub(crate) const MAX_SAFE_SEED: f64 = 9_007_199_254_740_991.0;
pub(crate) const MAX_VAULT_BYTES: usize = 32 * 1024 * 1024;
pub(crate) const MAX_TTS_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
pub(crate) const MAX_STT_AUDIO_BYTES: usize = 10 * 1024 * 1024;
pub(crate) const DEFAULT_VAULT_DIR: &str = ".stable-vault";

pub(crate) const PROD_CSP: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; connect-src 'self' https: http://127.0.0.1:* http://localhost:*; worker-src 'self' blob:; frame-src 'none'; frame-ancestors 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";

pub(crate) const MAX_EMBEDDING_BATCH: usize = 64;
pub(crate) const MAX_EMBEDDING_TEXT_CHARS: usize = 8_000;
pub(crate) const MAX_EMBEDDING_BODY_BYTES: usize = 8 * 1024 * 1024;
pub(crate) const MIN_EMBEDDING_DIM: usize = 64;
pub(crate) const MAX_EMBEDDING_DIM: usize = 3072;

#[derive(Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ImageAttachment {
    #[serde(default, alias = "mime_type")]
    pub(crate) mime_type: String,
    #[serde(default, alias = "data_base64")]
    pub(crate) data_base64: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChatTurn {
    pub(crate) role: String,
    pub(crate) content: String,
    #[serde(default)]
    pub(crate) attachments: Vec<ImageAttachment>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AnthropicTestReq {
    #[serde(alias = "base_url")]
    pub(crate) base_url: Option<String>,
    pub(crate) model: Option<String>,
    #[serde(alias = "api_key")]
    pub(crate) api_key: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AnthropicChatReq {
    #[serde(alias = "base_url")]
    pub(crate) base_url: Option<String>,
    pub(crate) model: Option<String>,
    #[serde(alias = "api_key")]
    pub(crate) api_key: Option<String>,
    #[serde(alias = "system_instruction")]
    pub(crate) system_instruction: Option<String>,
    #[serde(alias = "post_history_instructions")]
    pub(crate) post_history_instructions: Option<String>,
    #[serde(default)]
    pub(crate) messages: Vec<ChatTurn>,
    pub(crate) stream: Option<bool>,
    pub(crate) temperature: Option<f64>,
    #[serde(alias = "top_p")]
    pub(crate) top_p: Option<f64>,
    #[serde(alias = "max_tokens")]
    pub(crate) max_tokens: Option<u32>,
    #[serde(alias = "thinking_budget_tokens")]
    pub(crate) thinking_budget_tokens: Option<u32>,
    #[serde(alias = "enable_prompt_caching")]
    pub(crate) enable_prompt_caching: Option<bool>,
    #[serde(alias = "stop_strings")]
    pub(crate) stop_strings: Option<Vec<String>>,
    #[serde(alias = "additional_params")]
    pub(crate) additional_params: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GeminiTestReq {
    pub(crate) model: Option<String>,
    #[serde(alias = "override_api_key")]
    pub(crate) override_api_key: Option<String>,
    #[serde(alias = "api_key")]
    pub(crate) api_key: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GeminiChatReq {
    pub(crate) model: Option<String>,
    #[serde(alias = "override_api_key")]
    pub(crate) override_api_key: Option<String>,
    #[serde(alias = "api_key")]
    pub(crate) api_key: Option<String>,
    #[serde(alias = "system_instruction")]
    pub(crate) system_instruction: Option<String>,
    #[serde(alias = "post_history_instructions")]
    pub(crate) post_history_instructions: Option<String>,
    #[serde(default)]
    pub(crate) messages: Vec<ChatTurn>,
    #[serde(alias = "thinking_level")]
    pub(crate) thinking_level: Option<String>,
    #[serde(alias = "request_reasoning")]
    pub(crate) request_reasoning: Option<bool>,
    pub(crate) stream: Option<bool>,
    pub(crate) seed: Option<f64>,
    pub(crate) temperature: Option<f64>,
    #[serde(alias = "top_p")]
    pub(crate) top_p: Option<f64>,
    #[serde(alias = "max_tokens")]
    pub(crate) max_tokens: Option<u32>,
    #[serde(alias = "stop_strings")]
    pub(crate) stop_strings: Option<Vec<String>>,
    #[serde(alias = "additional_params")]
    pub(crate) additional_params: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OpenAiModelsReq {
    #[serde(alias = "base_url")]
    pub(crate) base_url: String,
    #[serde(alias = "api_key")]
    pub(crate) api_key: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OpenAiChatReq {
    #[serde(alias = "base_url")]
    pub(crate) base_url: String,
    pub(crate) model: Option<String>,
    #[serde(alias = "api_key")]
    pub(crate) api_key: Option<String>,
    #[serde(alias = "system_instruction")]
    pub(crate) system_instruction: Option<String>,
    #[serde(alias = "post_history_instructions")]
    pub(crate) post_history_instructions: Option<String>,
    #[serde(default)]
    pub(crate) messages: Vec<ChatTurn>,
    pub(crate) stream: Option<bool>,
    #[serde(alias = "request_reasoning")]
    pub(crate) request_reasoning: Option<bool>,
    pub(crate) temperature: Option<f64>,
    #[serde(alias = "top_p")]
    pub(crate) top_p: Option<f64>,
    #[serde(alias = "max_tokens")]
    pub(crate) max_tokens: Option<u32>,
    #[serde(alias = "top_k")]
    pub(crate) top_k: Option<u32>,
    #[serde(alias = "min_p")]
    pub(crate) min_p: Option<f64>,
    #[serde(alias = "repetition_penalty")]
    pub(crate) repetition_penalty: Option<f64>,
    #[serde(alias = "instruct_prompt")]
    pub(crate) instruct_prompt: Option<String>,
    pub(crate) prompt: Option<String>,
    #[serde(alias = "typical_p")]
    pub(crate) typical_p: Option<f64>,
    #[serde(alias = "tfs_z")]
    pub(crate) tfs_z: Option<f64>,
    #[serde(alias = "frequency_penalty")]
    pub(crate) frequency_penalty: Option<f64>,
    #[serde(alias = "presence_penalty")]
    pub(crate) presence_penalty: Option<f64>,
    #[serde(alias = "xtc_threshold")]
    pub(crate) xtc_threshold: Option<f64>,
    #[serde(alias = "xtc_probability")]
    pub(crate) xtc_probability: Option<f64>,
    #[serde(alias = "stop_strings")]
    pub(crate) stop_strings: Option<Vec<String>>,
    pub(crate) stop: Option<Vec<String>>,
    pub(crate) seed: Option<f64>,
    #[serde(alias = "sampler_mode")]
    pub(crate) sampler_mode: Option<String>,
    #[serde(alias = "additional_params")]
    pub(crate) additional_params: Option<Value>,
}

pub(crate) fn is_reserved_or_unsafe_param_key(key: &str) -> bool {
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

pub(crate) fn sanitize_json_value_depth(value: Value, depth: usize) -> Option<Value> {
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

pub(crate) fn merge_safe_additional_params(target: &mut serde_json::Map<String, Value>, raw: Option<Value>) {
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
pub(crate) struct AudioSpeechReq {
    #[serde(alias = "base_url")]
    pub(crate) base_url: Option<String>,
    #[serde(alias = "api_key")]
    pub(crate) api_key: Option<String>,
    pub(crate) model: Option<String>,
    pub(crate) input: Option<String>,
    pub(crate) voice: Option<String>,
    #[serde(alias = "response_format")]
    pub(crate) response_format: Option<String>,
    pub(crate) speed: Option<f64>,
    pub(crate) dialect: Option<String>,
    pub(crate) exaggeration: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AudioTranscriptionReq {
    #[serde(alias = "base_url")]
    pub(crate) base_url: Option<String>,
    #[serde(alias = "api_key")]
    pub(crate) api_key: Option<String>,
    pub(crate) model: Option<String>,
    #[serde(alias = "audio_base64")]
    pub(crate) audio_base64: Option<String>,
    #[serde(alias = "mime_type")]
    pub(crate) mime_type: Option<String>,
    pub(crate) language: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VaultMetaRecord {
    pub(crate) revision: u64,
    pub(crate) size_bytes: usize,
    pub(crate) updated_at: u64,
    pub(crate) device_id: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct HealthResp {
    pub(crate) ok: bool,
    pub(crate) version: &'static str,
}


#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EmbeddingsReq {
    pub(crate) provider: Option<String>,
    pub(crate) texts: Option<Vec<String>>,
    pub(crate) model: Option<String>,
    pub(crate) base_url: Option<String>,
    pub(crate) api_key: Option<String>,
    pub(crate) override_api_key: Option<String>,
    pub(crate) output_dimensionality: Option<usize>,
}
