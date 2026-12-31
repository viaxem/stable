mod audio;
mod blueprint;
mod config;
mod embeddings;
mod gemini;
mod http;
mod providers;
mod security;
mod vault;

#[cfg(test)]
mod tests;

use axum::{
    extract::{DefaultBodyLimit, Request},
    http::{Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{any, get, post},
    Router,
};
use reqwest::header::CONTENT_TYPE;
use std::{
    env,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tower_http::{
    compression::{
        predicate::{DefaultPredicate, NotForContentType, Predicate},
        CompressionLayer,
    },
    services::{ServeDir, ServeFile},
};
use url::Url;

use audio::{proxy_audio_speech, proxy_audio_transcriptions};
use blueprint::{list_modules, rust_blueprint};
use config::*;
use embeddings::proxy_embeddings;
use gemini::{chat_gemini, proxy_gemini_models, test_gemini};
use http::{api_not_found, build_http_client, health, json_error, AppState};
use providers::{proxy_anthropic_chat, proxy_anthropic_models, proxy_openai_chat, proxy_openai_models, test_anthropic};
use security::{
    api_guard, is_loopback_bind_host, parse_trust_proxy_hops, security_headers, DnsPinCache,
    RateLimiter,
};
use vault::{vault_pull, vault_push, vault_status};

pub(crate) fn parse_cli_port(args: &[String]) -> Option<u16> {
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

pub(crate) fn is_static_asset_path(path: &str) -> bool {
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

pub(crate) async fn missing_static_asset_404(req: Request, next: Next) -> Response {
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

pub(crate) async fn request_timeout_guard(req: Request, next: Next) -> Response {
    match tokio::time::timeout(REQUEST_HANDLER_TIMEOUT, next.run(req)).await {
        Ok(resp) => resp,
        Err(_) => json_error(StatusCode::GATEWAY_TIMEOUT, "Request timed out."),
    }
}

pub(crate) fn build_app_router(state: Arc<AppState>, dist_dir: &str) -> Router {
    let assets_service = ServeDir::new(format!("{dist_dir}/assets"))
        .precompressed_br()
        .precompressed_gzip();
    let spa_index = ServeFile::new(format!("{dist_dir}/index.html"))
        .precompressed_br()
        .precompressed_gzip();
    let compression_layer = CompressionLayer::new().compress_when(
        DefaultPredicate::new().and(NotForContentType::const_new("text/event-stream")),
    );
    let static_service = ServeDir::new(dist_dir)
        .precompressed_br()
        .precompressed_gzip()
        .fallback(spa_index);
    let static_router = Router::new()
        .nest_service("/assets", assets_service)
        .fallback_service(static_service)
        .layer(compression_layer);

    let standard_api_routes = Router::new()
        .route("/api/health", get(health))
        .route("/api/modules", get(list_modules))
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
            "/api/embeddings",
            post(proxy_embeddings).layer(DefaultBodyLimit::max(MAX_EMBEDDING_BODY_BYTES)),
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

    let explicit_vault_dir = env::var("STABLE_VAULT_DIR")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let vault_ephemeral_warning = is_cloud_run && explicit_vault_dir.is_none();
    let vault_dir = explicit_vault_dir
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
        vault_ephemeral_warning,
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
