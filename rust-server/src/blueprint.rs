use axum::{
    http::StatusCode,
    response::{IntoResponse, Json},
};
use serde_json::json;
use std::path::Path;
use crate::config::MAX_RUST_BLUEPRINT_BYTES;
use crate::http::json_error;

const MAX_RUST_FILES: usize = 64;

pub(crate) async fn is_safe_blueprint_file(path: &Path) -> Option<u64> {
    let meta = tokio::fs::metadata(path).await.ok()?;
    if meta.is_file() && meta.len() <= MAX_RUST_BLUEPRINT_BYTES {
        Some(meta.len())
    } else {
        None
    }
}

pub(crate) async fn rust_blueprint() -> impl IntoResponse {
    let bases: &[&str] = &["rust-server", "."];
    for base_str in bases {
        let base = Path::new(base_str);
        let cargo_path = base.join("Cargo.toml");
        let src_dir = base.join("src");
        let main_path = src_dir.join("main.rs");
        let Some(cargo_size) = is_safe_blueprint_file(&cargo_path).await else {
            continue;
        };
        if is_safe_blueprint_file(&main_path).await.is_none() {
            continue;
        }
        let Ok(cargo_toml) = tokio::fs::read_to_string(&cargo_path).await else {
            continue;
        };
        let mut files = vec![json!({
            "path": "Cargo.toml",
            "content": cargo_toml,
            "sizeBytes": cargo_size,
        })];
        let mut rs_entries: Vec<(String, std::path::PathBuf, u64)> = Vec::new();
        if let Ok(mut dir) = tokio::fs::read_dir(&src_dir).await {
            while let Ok(Some(entry)) = dir.next_entry().await {
                if rs_entries.len() >= MAX_RUST_FILES {
                    break;
                }
                let name = entry.file_name().to_string_lossy().to_string();
                if !name.ends_with(".rs")
                    || !name
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'.' || b == b'-')
                {
                    continue;
                }
                let path = entry.path();
                if let Some(size) = is_safe_blueprint_file(&path).await {
                    rs_entries.push((format!("src/{name}"), path, size));
                }
            }
        }
        rs_entries.sort_by(|a, b| a.0.cmp(&b.0));

        let mut main_rs = String::new();
        let mut total_bytes = cargo_size;
        for (rel, path, size) in rs_entries {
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

        return Json(json!({
            "cargoToml": cargo_toml,
            "mainRs": main_rs,
            "files": files,
        }))
        .into_response();
    }

    json_error(
        StatusCode::NOT_FOUND,
        "Rust server blueprint files not found.",
    )
}
