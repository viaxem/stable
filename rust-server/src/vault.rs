use axum::{
    body::{Body, Bytes},
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Json},
};
use futures_util::stream;
use reqwest::header::{HeaderValue, CONTENT_LENGTH, CONTENT_TYPE, ETAG, IF_NONE_MATCH};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::io::AsyncReadExt;
use crate::config::*;
use crate::http::{AppState, json_error};

struct CachedVaultMeta {
    meta_path: PathBuf,
    mtime_ms: u128,
    size: u64,
    meta: VaultMetaRecord,
}

static VAULT_META_CACHE: OnceLock<Mutex<Option<CachedVaultMeta>>> = OnceLock::new();

fn vault_meta_cache() -> &'static Mutex<Option<CachedVaultMeta>> {
    VAULT_META_CACHE.get_or_init(|| Mutex::new(None))
}

fn make_vault_etag(revision: u64, updated_at: u64, size_bytes: u64) -> String {
    format!("\"v{revision}-{updated_at}-{size_bytes}\"")
}

fn if_none_match_matches(header_val: Option<&HeaderValue>, etag: &str) -> bool {
    let Some(raw) = header_val.and_then(|v| v.to_str().ok()) else {
        return false;
    };
    if raw.trim() == "*" {
        return true;
    }
    let bare = etag.strip_prefix("W/").unwrap_or(etag);
    for part in raw.split(',') {
        let token = part.trim();
        if token.is_empty() {
            continue;
        }
        let token_bare = token.strip_prefix("W/").unwrap_or(token);
        if token == etag || token_bare == bare {
            return true;
        }
    }
    false
}

pub(crate) fn epoch_ms_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn is_valid_ssyn_envelope(bytes: &[u8]) -> bool {
    bytes.len() > 48
        && bytes.len() <= MAX_VAULT_BYTES
        && bytes[0] == 0x53
        && bytes[1] == 0x53
        && bytes[2] == 0x59
        && bytes[3] == 0x4e
        && bytes[4] == 1
}

pub(crate) fn sanitize_vault_device_id(raw: &str) -> Option<String> {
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

pub(crate) static VAULT_TEMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

pub(crate) async fn resolve_effective_vault_paths(
    vault_dir: &Path,
) -> Result<Option<(PathBuf, PathBuf, std::fs::Metadata)>, std::io::Error> {
    let primary_snap = vault_dir.join("vault.stblsync");
    let primary_meta = vault_dir.join("vault.meta.json");
    match tokio::fs::symlink_metadata(&primary_snap).await {
        Ok(stat) if !stat.file_type().is_symlink() => {
            return Ok(Some((primary_snap, primary_meta, stat)));
        }
        Ok(_) => {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Vault snapshot must not be a symlink.",
            ));
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    let legacy_snap = vault_dir.join("sync-snapshot.stblsync");
    let legacy_meta = vault_dir.join("sync-meta.json");
    match tokio::fs::symlink_metadata(&legacy_snap).await {
        Ok(stat) if !stat.file_type().is_symlink() => Ok(Some((legacy_snap, legacy_meta, stat))),
        Ok(_) => Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "Vault snapshot must not be a symlink.",
        )),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

pub(crate) async fn read_vault_meta(meta_path: &Path) -> Option<VaultMetaRecord> {
    let stat = match tokio::fs::symlink_metadata(meta_path).await {
        Ok(s) if !s.file_type().is_symlink() && s.is_file() => s,
        _ => {
            if let Ok(mut guard) = vault_meta_cache().lock() {
                if guard.as_ref().map(|c| c.meta_path == meta_path).unwrap_or(false) {
                    *guard = None;
                }
            }
            return None;
        }
    };
    let mtime_ms = stat
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let size = stat.len();
    if let Ok(guard) = vault_meta_cache().lock() {
        if let Some(c) = guard.as_ref() {
            if c.meta_path == meta_path && c.mtime_ms == mtime_ms && c.size == size {
                return Some(c.meta.clone());
            }
        }
    }
    let raw = tokio::fs::read_to_string(meta_path).await.ok()?;
    let meta = serde_json::from_str::<VaultMetaRecord>(&raw).ok()?;
    if let Ok(mut guard) = vault_meta_cache().lock() {
        *guard = Some(CachedVaultMeta {
            meta_path: meta_path.to_path_buf(),
            mtime_ms,
            size,
            meta: meta.clone(),
        });
    }
    Some(meta)
}

pub(crate) async fn vault_status(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let _guard = state.vault_lock.lock().await;
    match resolve_effective_vault_paths(&state.vault_dir).await {
        Ok(None) => Json(json!({
            "exists": false,
            "sizeBytes": 0,
            "updatedAt": Value::Null,
            "revision": 0,
            "deviceId": Value::Null,
            "ephemeralWarning": state.vault_ephemeral_warning,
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
                "ephemeralWarning": state.vault_ephemeral_warning,
            }))
            .into_response()
        }
        _ => json_error(StatusCode::INTERNAL_SERVER_ERROR, "Failed to read vault status."),
    }
}

pub(crate) async fn vault_push(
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
    if had_prev_snap
        && tokio::fs::hard_link(&snap_path, &bak_snap).await.is_err()
        && tokio::fs::copy(&snap_path, &bak_snap).await.is_err()
    {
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
    if let Ok(mut guard) = vault_meta_cache().lock() {
        *guard = None;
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
        "ephemeralWarning": state.vault_ephemeral_warning,
    }))
    .into_response()
}

pub(crate) async fn vault_pull(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let guard = state.vault_lock.lock().await;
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
    let etag = make_vault_etag(revision, updated_at, stat.len());
    let device_id = meta.and_then(|m| m.device_id);

    if if_none_match_matches(headers.get(IF_NONE_MATCH), &etag) {
        let mut resp = StatusCode::NOT_MODIFIED.into_response();
        let h = resp.headers_mut();
        if let Ok(v) = HeaderValue::from_str(&etag) {
            h.insert(ETAG, v);
        }
        if let Ok(v) = HeaderValue::from_str(&revision.to_string()) {
            h.insert("x-stable-vault-revision", v);
        }
        if let Ok(v) = HeaderValue::from_str(&updated_at.to_string()) {
            h.insert("x-stable-vault-updated-at", v);
        }
        if let Some(dev) = device_id {
            if let Ok(v) = HeaderValue::from_str(&dev) {
                h.insert("x-stable-vault-device", v);
            }
        }
        return resp;
    }

    let Ok(file) = tokio::fs::File::open(&snap_path).await else {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Failed to read encrypted vault snapshot.",
        );
    };
    drop(guard);

    let file_stream = stream::unfold((file, vec![0u8; 64 * 1024]), |(mut f, mut buf)| async move {
        match f.read(&mut buf).await {
            Ok(0) => None,
            Ok(n) => {
                let chunk = Bytes::copy_from_slice(&buf[..n]);
                Some((Ok::<Bytes, std::io::Error>(chunk), (f, buf)))
            }
            Err(e) => Some((Err(e), (f, buf))),
        }
    });
    let mut resp = (StatusCode::OK, Body::from_stream(file_stream)).into_response();
    let h = resp.headers_mut();
    h.insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    if let Ok(v) = HeaderValue::from_str(&stat.len().to_string()) {
        h.insert(CONTENT_LENGTH, v);
    }
    if let Ok(v) = HeaderValue::from_str(&etag) {
        h.insert(ETAG, v);
    }
    if let Ok(v) = HeaderValue::from_str(&revision.to_string()) {
        h.insert("x-stable-vault-revision", v);
    }
    if let Ok(v) = HeaderValue::from_str(&updated_at.to_string()) {
        h.insert("x-stable-vault-updated-at", v);
    }
    if let Some(dev) = device_id {
        if let Ok(v) = HeaderValue::from_str(&dev) {
            h.insert("x-stable-vault-device", v);
        }
    }
    resp
}

