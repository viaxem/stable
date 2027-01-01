use axum::{
    body::Bytes,
    http::{header::CONTENT_TYPE, HeaderValue, StatusCode},
    response::IntoResponse,
};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
use crate::config::MAX_RUST_BLUEPRINT_BYTES;
use crate::http::json_error;

const MAX_RUST_FILES: usize = 128;
const MAX_MODULE_FILE_BYTES: u64 = 1024 * 1024;
const MAX_DISCOVERED_MODULES: usize = 256;
const CACHE_TTL: Duration = Duration::from_secs(2);

struct CachedJsonPayload {
    fingerprint: String,
    checked_at: Instant,
    bytes: Bytes,
}

static BLUEPRINT_CACHE: OnceLock<Mutex<Option<CachedJsonPayload>>> = OnceLock::new();
static MODULES_CACHE: OnceLock<Mutex<Option<CachedJsonPayload>>> = OnceLock::new();

fn blueprint_cache() -> &'static Mutex<Option<CachedJsonPayload>> {
    BLUEPRINT_CACHE.get_or_init(|| Mutex::new(None))
}

fn modules_cache() -> &'static Mutex<Option<CachedJsonPayload>> {
    MODULES_CACHE.get_or_init(|| Mutex::new(None))
}

fn json_bytes_response(bytes: Bytes) -> axum::response::Response {
    let mut resp = (StatusCode::OK, bytes).into_response();
    resp.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    resp
}

fn system_time_ms(meta: &std::fs::Metadata) -> u128 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

pub(crate) fn is_safe_module_filename(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".json") else {
        return false;
    };
    if stem.is_empty() || stem.len() > 128 {
        return false;
    }
    let bytes = stem.as_bytes();
    bytes[0].is_ascii_alphanumeric()
        && bytes[1..]
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || *b == b'.' || *b == b'_' || *b == b'-')
}

fn is_safe_rust_rel_path(rel: &str) -> bool {
    !rel.is_empty()
        && rel.ends_with(".rs")
        && !rel.contains("..")
        && rel
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'.' || b == b'-' || b == b'/')
}

#[cfg(test)]
pub(crate) async fn read_tack_room_modules_in_dir(modules_dir: &Path) -> Vec<Value> {
    let Ok(real_base) = tokio::fs::canonicalize(modules_dir).await else {
        return Vec::new();
    };
    let Ok(mut dir) = tokio::fs::read_dir(&real_base).await else {
        return Vec::new();
    };
    let mut results: Vec<(String, Value)> = Vec::new();
    while let Ok(Some(entry)) = dir.next_entry().await {
        if results.len() >= MAX_DISCOVERED_MODULES {
            break;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if !is_safe_module_filename(&name) {
            continue;
        }
        let candidate = real_base.join(&name);
        let Ok(meta) = tokio::fs::symlink_metadata(&candidate).await else {
            continue;
        };
        if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > MAX_MODULE_FILE_BYTES {
            continue;
        }
        let Ok(raw_text) = tokio::fs::read_to_string(&candidate).await else {
            continue;
        };
        let Ok(parsed) = serde_json::from_str::<Value>(&raw_text) else {
            continue;
        };
        let valid_header = parsed
            .as_object()
            .map(|obj| {
                obj.get("id").and_then(Value::as_str).is_some()
                    && obj.get("name").and_then(Value::as_str).is_some()
            })
            .unwrap_or(false);
        if !valid_header {
            continue;
        }
        results.push((name, parsed));
    }
    results.sort_by(|a, b| a.0.cmp(&b.0));
    results
        .into_iter()
        .map(|(filename, manifest)| {
            json!({
                "filename": filename,
                "manifest": manifest,
            })
        })
        .collect()
}

pub(crate) async fn list_modules() -> impl IntoResponse {
    let now = Instant::now();
    if let Ok(guard) = modules_cache().lock() {
        if let Some(entry) = guard.as_ref() {
            if now.duration_since(entry.checked_at) < CACHE_TTL {
                return json_bytes_response(entry.bytes.clone());
            }
        }
    }

    let mut chosen_dir: Option<PathBuf> = None;
    for candidate in ["modules", "../modules"] {
        let dir = Path::new(candidate);
        let is_dir = tokio::fs::metadata(dir)
            .await
            .map(|m| m.is_dir())
            .unwrap_or(false);
        if is_dir {
            if let Ok(real) = tokio::fs::canonicalize(dir).await {
                chosen_dir = Some(real);
                break;
            }
        }
    }

    let Some(real_base) = chosen_dir else {
        let bytes = Bytes::from_static(br#"{"modules":[]}"#);
        if let Ok(mut guard) = modules_cache().lock() {
            *guard = Some(CachedJsonPayload {
                fingerprint: "missing".to_string(),
                checked_at: now,
                bytes: bytes.clone(),
            });
        }
        return json_bytes_response(bytes);
    };

    let mut candidates: Vec<(String, PathBuf, u128, u64)> = Vec::new();
    if let Ok(mut dir) = tokio::fs::read_dir(&real_base).await {
        while let Ok(Some(entry)) = dir.next_entry().await {
            if candidates.len() >= MAX_DISCOVERED_MODULES {
                break;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if !is_safe_module_filename(&name) {
                continue;
            }
            let candidate = real_base.join(&name);
            let Ok(meta) = tokio::fs::symlink_metadata(&candidate).await else {
                continue;
            };
            if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > MAX_MODULE_FILE_BYTES
            {
                continue;
            }
            let Ok(real_candidate) = tokio::fs::canonicalize(&candidate).await else {
                continue;
            };
            if !real_candidate.starts_with(&real_base) {
                continue;
            }
            candidates.push((name, real_candidate, system_time_ms(&meta), meta.len()));
        }
    }
    candidates.sort_by(|a, b| a.0.cmp(&b.0));

    let mut fingerprint = String::new();
    for (name, _, mtime, len) in &candidates {
        fingerprint.push_str(name);
        fingerprint.push(':');
        fingerprint.push_str(&mtime.to_string());
        fingerprint.push(':');
        fingerprint.push_str(&len.to_string());
        fingerprint.push('|');
    }

    if let Ok(mut guard) = modules_cache().lock() {
        if let Some(entry) = guard.as_mut() {
            if entry.fingerprint == fingerprint {
                entry.checked_at = now;
                return json_bytes_response(entry.bytes.clone());
            }
        }
    }

    let mut results: Vec<Value> = Vec::new();
    for (name, path, _, _) in candidates {
        let Ok(raw_text) = tokio::fs::read_to_string(&path).await else {
            continue;
        };
        let Ok(parsed) = serde_json::from_str::<Value>(&raw_text) else {
            continue;
        };
        let valid_header = parsed
            .as_object()
            .map(|obj| {
                obj.get("id").and_then(Value::as_str).is_some()
                    && obj.get("name").and_then(Value::as_str).is_some()
            })
            .unwrap_or(false);
        if !valid_header {
            continue;
        }
        results.push(json!({
            "filename": name,
            "manifest": parsed,
        }));
    }

    let bytes = serde_json::to_vec(&json!({ "modules": results }))
        .map(Bytes::from)
        .unwrap_or_else(|_| Bytes::from_static(br#"{"modules":[]}"#));
    if let Ok(mut guard) = modules_cache().lock() {
        *guard = Some(CachedJsonPayload {
            fingerprint,
            checked_at: now,
            bytes: bytes.clone(),
        });
    }
    json_bytes_response(bytes)
}

pub(crate) async fn is_safe_blueprint_file(path: &Path) -> Option<u64> {
    let meta = tokio::fs::symlink_metadata(path).await.ok()?;
    if !meta.file_type().is_symlink() && meta.is_file() && meta.len() <= MAX_RUST_BLUEPRINT_BYTES {
        Some(meta.len())
    } else {
        None
    }
}

async fn collect_rust_sources(
    src_dir: PathBuf,
    real_base: &Path,
    out: &mut Vec<(String, PathBuf, u128, u64)>,
) {
    let mut stack = vec![src_dir];
    while let Some(dir_path) = stack.pop() {
        if out.len() >= MAX_RUST_FILES {
            break;
        }
        let Ok(mut dir) = tokio::fs::read_dir(&dir_path).await else {
            continue;
        };
        while let Ok(Some(entry)) = dir.next_entry().await {
            if out.len() >= MAX_RUST_FILES {
                break;
            }
            let path = entry.path();
            let Ok(meta) = tokio::fs::symlink_metadata(&path).await else {
                continue;
            };
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                stack.push(path);
                continue;
            }
            if !meta.is_file() || meta.len() > MAX_RUST_BLUEPRINT_BYTES {
                continue;
            }
            let Ok(real_file) = tokio::fs::canonicalize(&path).await else {
                continue;
            };
            if !real_file.starts_with(real_base) {
                continue;
            }
            let Ok(rel_path) = real_file.strip_prefix(real_base) else {
                continue;
            };
            let rel = rel_path.to_string_lossy().replace('\\', "/");
            if !is_safe_rust_rel_path(&rel) {
                continue;
            }
            out.push((rel, real_file, system_time_ms(&meta), meta.len()));
        }
    }
}

pub(crate) async fn rust_blueprint() -> impl IntoResponse {
    let now = Instant::now();
    if let Ok(guard) = blueprint_cache().lock() {
        if let Some(entry) = guard.as_ref() {
            if now.duration_since(entry.checked_at) < CACHE_TTL {
                return json_bytes_response(entry.bytes.clone());
            }
        }
    }

    let bases: &[&str] = &["rust-server", "."];
    for base_str in bases {
        let base = Path::new(base_str);
        let Ok(real_base) = tokio::fs::canonicalize(base).await else {
            continue;
        };
        let cargo_path = real_base.join("Cargo.toml");
        let src_dir = real_base.join("src");
        let main_path = src_dir.join("main.rs");
        let Ok(cargo_meta) = tokio::fs::symlink_metadata(&cargo_path).await else {
            continue;
        };
        if cargo_meta.file_type().is_symlink()
            || !cargo_meta.is_file()
            || cargo_meta.len() > MAX_RUST_BLUEPRINT_BYTES
        {
            continue;
        }
        if is_safe_blueprint_file(&main_path).await.is_none() {
            continue;
        }

        let cargo_size = cargo_meta.len();
        let mut rs_entries: Vec<(String, PathBuf, u128, u64)> = Vec::new();
        collect_rust_sources(src_dir, &real_base, &mut rs_entries).await;
        rs_entries.sort_by(|a, b| a.0.cmp(&b.0));

        let mut fingerprint = format!("{}:{}|", system_time_ms(&cargo_meta), cargo_size);
        for (rel, _, mtime, size) in &rs_entries {
            fingerprint.push_str(rel);
            fingerprint.push(':');
            fingerprint.push_str(&mtime.to_string());
            fingerprint.push(':');
            fingerprint.push_str(&size.to_string());
            fingerprint.push('|');
        }

        if let Ok(mut guard) = blueprint_cache().lock() {
            if let Some(entry) = guard.as_mut() {
                if entry.fingerprint == fingerprint {
                    entry.checked_at = now;
                    return json_bytes_response(entry.bytes.clone());
                }
            }
        }

        let Ok(cargo_toml) = tokio::fs::read_to_string(&cargo_path).await else {
            continue;
        };
        let mut files = vec![json!({
            "path": "Cargo.toml",
            "content": cargo_toml,
            "sizeBytes": cargo_size,
        })];

        let mut main_rs = String::new();
        let mut total_bytes = cargo_size;
        for (rel, path, _, size) in rs_entries {
            if total_bytes.saturating_add(size) > MAX_RUST_BLUEPRINT_BYTES.saturating_mul(2) {
                break;
            }
            if let Ok(content) = tokio::fs::read_to_string(&path).await {
                if rel == "src/main.rs" {
                    main_rs = content.clone();
                }
                files.push(json!({
                    "path": rel,
                    "content": content,
                    "sizeBytes": size,
                }));
                total_bytes = total_bytes.saturating_add(size);
            }
        }

        let payload = json!({
            "cargoToml": cargo_toml,
            "mainRs": main_rs,
            "files": files,
        });
        let Ok(vec) = serde_json::to_vec(&payload) else {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to serialize Rust server blueprint files.",
            );
        };
        let bytes = Bytes::from(vec);
        if let Ok(mut guard) = blueprint_cache().lock() {
            *guard = Some(CachedJsonPayload {
                fingerprint,
                checked_at: now,
                bytes: bytes.clone(),
            });
        }
        return json_bytes_response(bytes);
    }

    json_error(
        StatusCode::NOT_FOUND,
        "Rust server blueprint files not found.",
    )
}
