use axum::{
    http::{HeaderMap, StatusCode},
    response::{
        sse::{Event, Sse},
        IntoResponse, Json,
    },
};
use futures_util::stream::{self, StreamExt};
use reqwest::header::{HeaderValue, CONTENT_TYPE, HOST, ORIGIN};
use serde_json::{json, Value};
use std::{
    convert::Infallible,
    net::{IpAddr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use url::Url;
use crate::config::*;
use crate::http::*;
use crate::security::*;
use crate::gemini::*;
use crate::audio::*;
use crate::embeddings::*;
use crate::vault::*;
use crate::*;

    fn to_hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn sha256_matches_standard_vectors() {
        assert_eq!(
            to_hex(&sha256(b"")),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            to_hex(&sha256(b"abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            to_hex(&sha256(
                b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"
            )),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn timing_safe_token_match_checks_content_and_length() {
        assert!(timing_safe_token_match("secret-token", "secret-token"));
        assert!(!timing_safe_token_match("secret-token", "secret-tokeN"));
        assert!(!timing_safe_token_match("secret-token", "short"));
        assert!(!timing_safe_token_match("a", ""));
    }

    #[test]
    fn redact_secrets_respects_boundaries() {
        assert_eq!(
            redact_secrets("key=AIzaSyA123456789012345678901234"),
            "key=[redacted]"
        );
        assert_eq!(
            redact_secrets("bad sk-1234567890abcdef1234 done"),
            "bad [redacted] done"
        );
        assert_eq!(
            redact_secrets("task-1234567890abcdef1234 stays"),
            "task-1234567890abcdef1234 stays"
        );
        assert_eq!(
            redact_secrets("Authorization: Bearer\tabc.def.ghi ok"),
            "Authorization: Bearer [redacted] ok"
        );
        assert_eq!(
            redact_secrets("mybearer token stays"),
            "mybearer token stays"
        );
        assert_eq!(
            redact_secrets("Authorization: Basic dXNlcjpwYXNz ok"),
            "Authorization: [redacted] ok"
        );
        assert_eq!(
            redact_secrets("{\"authorization\":\"supersecretvalue\"}"),
            "{\"authorization\":\"[redacted]\"}"
        );
        assert_eq!(
            redact_secrets("myauthorization: visible"),
            "myauthorization: visible"
        );
        assert_eq!(
            redact_secrets("{\"authorization\":\"Bearer secret123\"}"),
            "{\"authorization\":\"Bearer [redacted]\"}"
        );
        assert_eq!(
            redact_secrets("Bearer tok1, next"),
            "Bearer [redacted], next"
        );
        assert_eq!(split_host_and_port("[::1]:3000"), ("::1", Some(3000)));
        assert_eq!(split_host_and_port("[::1]"), ("::1", None));
        assert_eq!(split_host_and_port("[::1]evil.com"), ("[::1]evil.com", None));
        assert_eq!(split_host_and_port("[::1]:99999"), ("[::1]:99999", None));
        assert_eq!(split_host_and_port("example.com:+80"), ("example.com:+80", None));
    }

    #[test]
    fn same_origin_cloud_run_https_fallback() {
        let mut h = HeaderMap::new();
        h.insert(
            "host",
            HeaderValue::from_static("stable-abc.europe-west2.run.app"),
        );
        h.insert(
            "origin",
            HeaderValue::from_static("https://stable-abc.europe-west2.run.app"),
        );
        assert!(!is_same_origin_request_with_env(&h, 1, false));
        assert!(is_same_origin_request_with_env(&h, 1, true));

        let mut proxy_headers = HeaderMap::new();
        proxy_headers.insert("host", HeaderValue::from_static("127.0.0.1:3000"));
        proxy_headers.insert(
            "origin",
            HeaderValue::from_static("https://stable-abc.europe-west2.run.app"),
        );
        // Without explicit APP_URL, loopback-to-Cloud-Run origin rewrite must be rejected.
        assert!(!is_same_origin_request_with_env(&proxy_headers, 1, true));
        assert!(is_same_origin_request_inner(
            &proxy_headers,
            1,
            true,
            "stable-abc.europe-west2.run.app",
            None
        ));
    }

    #[test]
    fn blocks_private_and_loopback_hosts() {
        for host in [
            "localhost",
            "api.localhost",
            "box.local",
            "svc.internal",
            "127.0.0.1",
            "10.0.0.5",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "[::1]",
            "[::ffff:127.0.0.1]",
            "[fe80::1]",
            "[fc00::1]",
            "[64:ff9b::127.0.0.1]",
            "[64:ff9b:1::1]",
            "[100::1]",
            "[2001:20::1]",
        ] {
            assert!(is_blocked_private_host(host), "expected blocked: {host}");
        }
        assert!(!is_blocked_private_host("api.openai.com"));
        assert!(!is_blocked_private_host("8.8.8.8"));
    }

    #[test]
    fn build_endpoint_target_preserves_query_string() {
        let azure = Url::parse(
            "https://example.openai.azure.com/openai/deployments/gpt?api-version=2024-02-01",
        )
        .unwrap();
        let target = build_endpoint_target(&azure, |p| format!("{p}/v1/chat/completions"));
        assert_eq!(
            target,
            "https://example.openai.azure.com/openai/deployments/gpt/v1/chat/completions?api-version=2024-02-01"
        );

        let root = Url::parse("https://api.example.com/").unwrap();
        assert_eq!(
            build_endpoint_target(&root, |p| {
                if p.ends_with("/v1") {
                    format!("{p}/models")
                } else {
                    format!("{p}/v1/models")
                }
            }),
            "https://api.example.com/v1/models"
        );
    }

    #[test]
    fn resolves_client_ip_with_trust_proxy_hops() {
        let peer: IpAddr = "10.0.0.1".parse().unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-forwarded-for",
            HeaderValue::from_static("1.2.3.4, 203.0.113.9, 198.51.100.2"),
        );
        assert_eq!(resolve_client_ip(&headers, peer, 0), peer);
        assert_eq!(
            resolve_client_ip(&headers, peer, 1),
            "198.51.100.2".parse::<IpAddr>().unwrap()
        );
        assert_eq!(
            resolve_client_ip(&headers, peer, 2),
            "203.0.113.9".parse::<IpAddr>().unwrap()
        );
        // Non-IP garbage must stop rightward parsing cleanly instead of shifting indices
        let mut spoofed = HeaderMap::new();
        spoofed.insert(
            "x-forwarded-for",
            HeaderValue::from_static("1.2.3.4, not-an-ip, 198.51.100.2"),
        );
        assert_eq!(resolve_client_ip(&spoofed, peer, 2), "198.51.100.2".parse::<IpAddr>().unwrap());
    }

    #[test]
    fn rate_limiter_enforces_limit_and_window() {
        let mut limiter = RateLimiter::new();
        let ip: IpAddr = "203.0.113.10".parse().unwrap();
        let start = Instant::now();
        assert!(limiter.check(ip, start, 2));
        assert!(limiter.check(ip, start + Duration::from_secs(1), 2));
        assert!(!limiter.check(ip, start + Duration::from_secs(2), 2));
        assert!(limiter.check(ip, start + RATE_LIMIT_WINDOW + Duration::from_secs(1), 2));
    }

    #[test]
    fn build_interaction_steps_normalizes_turns() {
        let steps = build_interaction_steps(&[
            ChatTurn {
                role: "assistant".to_string(),
                content: "Opening.".to_string(),
                attachments: Vec::new(),
            },
            ChatTurn {
                role: "assistant".to_string(),
                content: "Second part.".to_string(),
                attachments: Vec::new(),
            },
        ]);
        assert_eq!(steps.len(), 3);
        assert_eq!(steps[0]["type"], "user_input");
        assert_eq!(steps[1]["type"], "model_output");
        assert_eq!(steps[1]["content"][0]["text"], "Opening.\n\nSecond part.");
        assert_eq!(steps[2]["type"], "user_input");
    }

    #[test]
    fn parses_cli_port_flags() {
        assert_eq!(
            parse_cli_port(&["--port".to_string(), "8080".to_string()]),
            Some(8080)
        );
        assert_eq!(parse_cli_port(&["--port=9090".to_string()]), Some(9090));
        assert_eq!(parse_cli_port(&["--port=0".to_string()]), None);
    }

    #[test]
    fn gemini_model_and_thinking_level_parity() {
        assert_eq!(
            normalize_gemini_model(Some("gemini-4-hydrogen")),
            Ok("gemini-4-hydrogen".to_string())
        );
        assert_eq!(
            normalize_gemini_model(Some("gemini-3.9-flash-preview")),
            Ok("gemini-3.9-flash-preview".to_string())
        );
        assert!(normalize_gemini_model(Some("gemini-1.5-pro")).is_err());
        assert!(normalize_gemini_model(Some("gemini-2.0-flash")).is_err());
        assert!(normalize_gemini_model(Some("unknown-model")).is_err());
        assert_eq!(
            resolve_thinking_level("gemini-helium", Some("xhigh"), true),
            "xhigh"
        );
        assert_eq!(
            resolve_thinking_level("gemini-4-hydrogen", Some("xhigh"), true),
            "xhigh"
        );
        assert_eq!(
            resolve_thinking_level("gemini-3.5-flash-lite", Some("minimal"), true),
            "minimal"
        );
        assert_eq!(
            resolve_thinking_level("gemini-3.5-flash-lite", Some("xhigh"), true),
            "high"
        );
        assert_eq!(
            resolve_thinking_level("gemini-3.6-flash", Some("xhigh"), true),
            "high"
        );
        assert_eq!(
            resolve_thinking_level("gemini-3.6-flash", Some("minimal"), false),
            "low"
        );
    }

    #[test]
    fn sanitize_upstream_error_preserves_text_after_unclosed_lt() {
        let msg = sanitize_upstream_error("limit < 100 failed", StatusCode::BAD_REQUEST);
        assert_eq!(msg, "limit < 100 failed");
        let html = sanitize_upstream_error("<b>Error</b> detail", StatusCode::BAD_REQUEST);
        assert_eq!(html, "Error detail");
    }

    #[test]
    fn build_interaction_steps_downgrades_inline_system_turns() {
        let steps = build_interaction_steps(&[ChatTurn {
            role: "system".to_string(),
            content: "Stay in character.".to_string(),
            attachments: Vec::new(),
        }]);
        assert_eq!(steps.len(), 1);
        assert_eq!(steps[0]["type"], "user_input");
        assert_eq!(
            steps[0]["content"][0]["text"],
            "[System Note]\nStay in character."
        );
    }

    fn make_test_state(
        allow_insecure_http_upstream: bool,
        allow_test_loopback: bool,
    ) -> Arc<AppState> {
        let dns_cache = Arc::new(Mutex::new(DnsPinCache::new(MAX_DNS_CACHE_ENTRIES)));
        let http = build_http_client(dns_cache.clone());
        Arc::new(AppState {
            http,
            dns_cache,
            proxy_semaphore: Arc::new(tokio::sync::Semaphore::new(MAX_CONCURRENT_PROXY_REQUESTS)),
            inflight_body_bytes: Arc::new(std::sync::atomic::AtomicUsize::new(0)),
            gemini_key: String::new(),
            access_token: String::new(),
            rate_limit_max: 200,
            vault_rate_limit_max: 30,
            allow_insecure_http_upstream,
            allow_test_loopback,
            is_prod: false,
            is_cloud_run: false,
            configured_host: "127.0.0.1".to_string(),
            app_url_hostname: String::new(),
            allowed_hosts: Vec::new(),
            trust_proxy_hops: 0,
            rate_limiter: Arc::new(Mutex::new(RateLimiter::new())),
            vault_rate_limiter: Arc::new(Mutex::new(RateLimiter::new())),
            vault_dir: {
                static TEST_VAULT_SEQ: std::sync::atomic::AtomicU64 =
                    std::sync::atomic::AtomicU64::new(0);
                let seq = TEST_VAULT_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                std::env::temp_dir().join(format!(
                    "stable-vault-test-{}-{}-{}",
                    std::process::id(),
                    epoch_ms_now(),
                    seq
                ))
            },
            vault_lock: Arc::new(tokio::sync::Mutex::new(())),
            vault_ephemeral_warning: false,
        })
    }

    #[test]
    fn dns_pin_cache_normalizes_case_and_evicts_oldest() {
        let mut cache = DnsPinCache::new(2);
        let now = Instant::now();
        let ip_a: IpAddr = "93.184.216.34".parse().unwrap();
        let ip_b: IpAddr = "1.1.1.1".parse().unwrap();
        let ip_c: IpAddr = "8.8.8.8".parse().unwrap();

        cache.insert("API.Example.COM", vec![ip_a], now);
        assert_eq!(cache.len(), 1);
        assert_eq!(cache.get_valid("api.example.com", now), Some(vec![ip_a]));
        cache.insert("one.one.one.one", vec![ip_b], now);
        assert_eq!(cache.len(), 2);
        cache.insert("dns.google", vec![ip_c], now);
        assert_eq!(cache.len(), 2);
        assert_eq!(cache.get_valid("api.example.com", now), None);
        assert_eq!(cache.get_valid("dns.google", now + DNS_CACHE_TTL + Duration::from_secs(1)), None);
    }

    #[test]
    fn encode_sse_kv_escapes_control_and_quote_chars() {
        let encoded = encode_sse_kv("delta", "Hello \"world\"\nline\\2\t\u{0007}");
        let parsed: Value = serde_json::from_str(&encoded).unwrap();
        assert_eq!(parsed["delta"], "Hello \"world\"\nline\\2\t\u{0007}");
    }

    #[test]
    fn same_origin_guard_blocks_cross_origin_and_cross_site() {
        let mut same = HeaderMap::new();
        same.insert(HOST, HeaderValue::from_static("127.0.0.1:7825"));
        same.insert(ORIGIN, HeaderValue::from_static("http://127.0.0.1:7825"));
        assert!(is_same_origin_request(&same, 0));

        let mut evil = HeaderMap::new();
        evil.insert(HOST, HeaderValue::from_static("127.0.0.1:7825"));
        evil.insert(ORIGIN, HeaderValue::from_static("https://evil.example"));
        assert!(!is_same_origin_request(&evil, 0));

        let mut null_orig = HeaderMap::new();
        null_orig.insert(HOST, HeaderValue::from_static("127.0.0.1:7825"));
        null_orig.insert(ORIGIN, HeaderValue::from_static("null"));
        assert!(!is_same_origin_request(&null_orig, 0));

        let mut fetch_cross = HeaderMap::new();
        fetch_cross.insert("sec-fetch-site", HeaderValue::from_static("cross-site"));
        assert!(!is_same_origin_request(&fetch_cross, 0));

        let non_browser = HeaderMap::new();
        assert!(is_same_origin_request(&non_browser, 0));
    }

    #[test]
    fn host_header_guard_rejects_untrusted_dns_rebinding_hosts() {
        let state = make_test_state(false, false);
        let mut ok_v4 = HeaderMap::new();
        ok_v4.insert(HOST, HeaderValue::from_static("127.0.0.1:7825"));
        assert!(is_allowed_request_host(&ok_v4, &state));

        let mut ok_local = HeaderMap::new();
        ok_local.insert(HOST, HeaderValue::from_static("localhost:7825"));
        assert!(is_allowed_request_host(&ok_local, &state));

        let mut rebind = HeaderMap::new();
        rebind.insert(HOST, HeaderValue::from_static("attacker-rebind.example:7825"));
        assert!(!is_allowed_request_host(&rebind, &state));

        let missing = HeaderMap::new();
        assert!(!is_allowed_request_host(&missing, &state));
    }

    #[test]
    fn normalize_validated_openai_url_strips_trailing_dot_for_dns_pinning() {
        let (normalized, clean_host, port, needs_pin) =
            normalize_validated_openai_url("https://api.example.com.:8443/v1/", false, false, false)
                .unwrap();
        assert_eq!(normalized.host_str(), Some("api.example.com"));
        assert_eq!(clean_host, "api.example.com");
        assert_eq!(port, 8443);
        assert!(needs_pin);
    }

    #[tokio::test]
    async fn validate_external_openai_url_blocks_port_zero() {
        let res = validate_external_openai_url("https://api.openai.com:0/v1", false, false, false).await;
        assert!(res.is_err());
    }

    #[tokio::test]
    async fn router_separates_api_and_asset_404s_from_spa_fallback() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "stable-rust-test-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(tmp_dir.join("assets")).unwrap();
        const INDEX_HTML: &str = "<!doctype html><html><head><title>Stable</title></head><body>Stable SPA Shell Test Fixture</body></html>";
        // Precomputed level-9 gzip of INDEX_HTML (runtime dynamic compression was replaced by build-time sidecars).
        const INDEX_HTML_GZ: &[u8] = &[
            31, 139, 8, 0, 0, 0, 0, 0, 2, 3, 179, 81, 76, 201, 79, 46, 169, 44, 72, 85, 200, 40,
            201, 205, 177, 179, 129, 146, 169, 137, 41, 118, 54, 37, 153, 37, 57, 169, 118, 193,
            37, 137, 73, 57, 169, 54, 250, 16, 158, 141, 62, 68, 46, 41, 63, 165, 18, 42, 165, 16,
            28, 224, 168, 16, 156, 145, 154, 147, 163, 16, 146, 90, 92, 162, 224, 150, 89, 81, 82,
            90, 148, 106, 163, 15, 86, 99, 163, 15, 54, 18, 0, 59, 23, 55, 160, 104, 0, 0, 0,
        ];
        std::fs::write(tmp_dir.join("index.html"), INDEX_HTML).unwrap();
        std::fs::write(tmp_dir.join("index.html.gz"), INDEX_HTML_GZ).unwrap();

        let state = make_test_state(false, false);
        let app = build_app_router(state, tmp_dir.to_str().unwrap());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = reqwest::Client::new();
        let base = format!("http://{addr}");

        // Health endpoint reports current version and disables caching
        let health_resp = client.get(format!("{base}/api/health")).send().await.unwrap();
        assert_eq!(health_resp.status(), StatusCode::OK);
        assert_eq!(
            health_resp
                .headers()
                .get("cache-control")
                .and_then(|v| v.to_str().ok()),
            Some("no-store")
        );
        let health_json: Value = health_resp.json().await.unwrap();
        assert_eq!(health_json["ok"], true);
        assert_eq!(health_json["version"], env!("CARGO_PKG_VERSION"));

        // Cross-origin mutating API request is rejected with 403 when token is unset
        let cors_resp = client
            .post(format!("{base}/api/models/openai"))
            .header(ORIGIN, "https://evil.example")
            .json(&json!({ "baseUrl": "https://api.openai.com" }))
            .send()
            .await
            .unwrap();
        assert_eq!(cors_resp.status(), StatusCode::FORBIDDEN);

        // Unmatched /api/* returns JSON 404 for both GET and POST
        for method in [reqwest::Method::GET, reqwest::Method::POST] {
            let resp = client
                .request(method, format!("{base}/api/nonexistent"))
                .send()
                .await
                .unwrap();
            assert_eq!(resp.status(), StatusCode::NOT_FOUND);
            let body: Value = resp.json().await.unwrap();
            assert_eq!(body["error"], "API route not found.");
        }

        // Missing /assets/* returns 404 instead of SPA index.html
        let asset_resp = client
            .get(format!("{base}/assets/missing-chunk.js"))
            .send()
            .await
            .unwrap();
        assert_eq!(asset_resp.status(), StatusCode::NOT_FOUND);

        // Missing root-level static asset returns 404 instead of SPA index.html
        let root_asset_resp = client
            .get(format!("{base}/missing-root.js"))
            .send()
            .await
            .unwrap();
        assert_eq!(root_asset_resp.status(), StatusCode::NOT_FOUND);

        // SPA client route returns uncompressed HTML by default
        let spa_resp = client
            .get(format!("{base}/characters"))
            .send()
            .await
            .unwrap();
        assert_eq!(spa_resp.status(), StatusCode::OK);
        let spa_text = spa_resp.text().await.unwrap();
        assert!(spa_text.contains("Stable SPA Shell"));

        // SPA client route serves precompressed index.html.gz when Accept-Encoding: gzip is sent
        let spa_gz_resp = client
            .get(format!("{base}/characters"))
            .header(reqwest::header::ACCEPT_ENCODING, "gzip")
            .send()
            .await
            .unwrap();
        assert_eq!(spa_gz_resp.status(), StatusCode::OK);
        assert_eq!(
            spa_gz_resp
                .headers()
                .get(reqwest::header::CONTENT_ENCODING)
                .and_then(|v| v.to_str().ok()),
            Some("gzip")
        );
        assert_eq!(spa_gz_resp.bytes().await.unwrap().as_ref(), INDEX_HTML_GZ);

        server.abort();
        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[tokio::test]
    async fn proxy_openai_chat_preserves_zero_temperature_and_emits_sse_comment() {
        let captured_temp = Arc::new(tokio::sync::Mutex::new(None::<f64>));
        let cap_clone = captured_temp.clone();
        let captured_top_p = Arc::new(tokio::sync::Mutex::new(None::<f64>));
        let cap_tp_clone = captured_top_p.clone();
        let captured_min_p = Arc::new(tokio::sync::Mutex::new(None::<f64>));
        let cap_mp_clone = captured_min_p.clone();

        let mock_app = Router::new().route(
            "/v1/chat/completions",
            post(move |Json(body): Json<Value>| {
                let cap = cap_clone.clone();
                let cap_tp = cap_tp_clone.clone();
                let cap_mp = cap_mp_clone.clone();
                async move {
                    *cap.lock().await = body.get("temperature").and_then(Value::as_f64);
                    *cap_tp.lock().await = body.get("top_p").and_then(Value::as_f64);
                    *cap_mp.lock().await = body.get("min_p").and_then(Value::as_f64);
                    let s = stream::once(async {
                        Ok::<Event, Infallible>(
                            Event::default()
                                .data(r#"{"choices":[{"delta":{"content":"hi"}}]}"#),
                        )
                    })
                    .chain(stream::once(async {
                        Ok::<Event, Infallible>(Event::default().data("[DONE]"))
                    }));
                    Sse::new(s)
                }
            }),
        );
        let mock_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_addr = mock_listener.local_addr().unwrap();
        let mock_server = tokio::spawn(async move {
            let _ = axum::serve(mock_listener, mock_app).await;
        });

        // Default state without test loopback opt-in must still block 127.0.0.1 (SSRF protection)
        let strict_app = build_app_router(make_test_state(true, false), ".");
        let strict_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let strict_addr = strict_listener.local_addr().unwrap();
        let strict_server = tokio::spawn(async move {
            let _ = axum::serve(
                strict_listener,
                strict_app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });
        let client = reqwest::Client::new();
        let blocked_resp = client
            .post(format!("http://{strict_addr}/api/chat/openai"))
            .json(&json!({
                "baseUrl": format!("http://{mock_addr}"),
                "model": "test-model",
                "messages": [{ "role": "user", "content": "hello" }]
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(blocked_resp.status(), StatusCode::BAD_REQUEST);
        strict_server.abort();

        // Now run the live SSE relay test with test-only loopback enabled
        let state = make_test_state(true, true);
        let app = build_app_router(state, ".");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let resp = client
            .post(format!("http://{addr}/api/chat/openai"))
            .header(reqwest::header::ACCEPT_ENCODING, "gzip")
            .json(&json!({
                "baseUrl": format!("http://{mock_addr}"),
                "model": "test-model",
                "temperature": 0.0,
                "top_p": 0.0,
                "min_p": 0.0,
                "stream": true,
                "messages": [{ "role": "user", "content": "hello" }]
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        // SSE must never be compressed by CompressionLayer
        assert!(resp.headers().get(reqwest::header::CONTENT_ENCODING).is_none());
        let body = resp.text().await.unwrap();
        assert!(body.contains(": connected"), "expected immediate SSE comment, got: {body}");
        assert!(body.contains(r#""delta":"hi""#), "expected delta chunk, got: {body}");
        assert!(body.contains(r#""done":true"#), "expected done marker, got: {body}");
        assert_eq!(*captured_temp.lock().await, Some(0.0));
        assert_eq!(*captured_top_p.lock().await, Some(0.0));
        assert_eq!(*captured_min_p.lock().await, Some(0.0));

        server.abort();
        mock_server.abort();
    }

    #[test]
    fn x_forwarded_host_and_cloud_run_allowlist_parity() {
        let mut state = (*make_test_state(false, false)).clone();
        state.is_cloud_run = true;
        state.trust_proxy_hops = 1;
        state.app_url_hostname = "ais-dev-abc123.europe-west2.run.app".to_string();

        // Spoofed X-Forwarded-Host must be rejected even if it matches Origin
        let mut spoofed = HeaderMap::new();
        spoofed.insert(HOST, HeaderValue::from_static("127.0.0.1:7825"));
        spoofed.insert("x-forwarded-host", HeaderValue::from_static("evil.example"));
        spoofed.insert(ORIGIN, HeaderValue::from_static("https://evil.example"));
        assert!(!is_same_origin_request_with_state(&spoofed, &state));

        // Sibling ais-pre-* Cloud Run host matching APP_URL must pass
        let mut sibling = HeaderMap::new();
        sibling.insert(HOST, HeaderValue::from_static("127.0.0.1:7825"));
        sibling.insert(
            "x-forwarded-host",
            HeaderValue::from_static("ais-pre-abc123.europe-west2.run.app"),
        );
        sibling.insert(
            ORIGIN,
            HeaderValue::from_static("https://ais-pre-abc123.europe-west2.run.app"),
        );
        sibling.insert("x-forwarded-proto", HeaderValue::from_static("https"));
        assert!(is_same_origin_request_with_state(&sibling, &state));

        // Unrelated .run.app host must be rejected when APP_URL is configured
        let mut other_run_app = HeaderMap::new();
        other_run_app.insert(HOST, HeaderValue::from_static("127.0.0.1:7825"));
        other_run_app.insert(
            "x-forwarded-host",
            HeaderValue::from_static("other-app.europe-west2.run.app"),
        );
        other_run_app.insert(
            ORIGIN,
            HeaderValue::from_static("https://other-app.europe-west2.run.app"),
        );
        other_run_app.insert("x-forwarded-proto", HeaderValue::from_static("https"));
        assert!(!is_same_origin_request_with_state(&other_run_app, &state));
    }

    #[test]
    fn dns_pin_cache_strips_zone_and_cleans_order_on_remove() {
        let mut cache = DnsPinCache::new(2);
        let now = Instant::now();
        let ip_a: IpAddr = "93.184.216.34".parse().unwrap();
        let ip_b: IpAddr = "1.1.1.1".parse().unwrap();
        cache.insert("api.example.com.%eth0.", vec![ip_a], now);
        assert_eq!(cache.get_valid("API.EXAMPLE.COM", now), Some(vec![ip_a]));
        cache.remove("api.example.com");
        assert_eq!(cache.len(), 0);
        assert!(cache.order.is_empty());
        cache.insert("one.one.one.one", vec![ip_b], now);
        assert_eq!(cache.len(), 1);
    }

    #[tokio::test]
    async fn api_guard_rejects_non_json_mutating_requests_with_415() {
        let state = make_test_state(false, false);
        let app = build_app_router(state, ".");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = reqwest::Client::new();
        let resp = client
            .post(format!("http://{addr}/api/models/openai"))
            .header(CONTENT_TYPE, "text/plain")
            .body("baseUrl=https://api.openai.com")
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
        server.abort();
    }

    #[tokio::test]
    async fn proxy_openai_chat_detects_truncated_sse_and_dedups_phi() {
        let captured_msgs = Arc::new(tokio::sync::Mutex::new(Vec::<Value>::new()));
        let cap = captured_msgs.clone();
        let mock_app = Router::new()
            .route(
                "/truncated/v1/chat/completions",
                post(move |Json(body): Json<Value>| {
                    let cap_inner = cap.clone();
                    async move {
                        if let Some(arr) = body.get("messages").and_then(Value::as_array) {
                            *cap_inner.lock().await = arr.clone();
                        }
                        let s = stream::once(async {
                            Ok::<Event, Infallible>(
                                Event::default()
                                    .data(r#"{"choices":[{"delta":{"content":"partial"}}]}"#),
                            )
                        });
                        Sse::new(s)
                    }
                }),
            )
            .route(
                "/finish/v1/chat/completions",
                post(|| async {
                    let s = stream::once(async {
                        Ok::<Event, Infallible>(Event::default().data(
                            r#"{"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}"#,
                        ))
                    });
                    Sse::new(s)
                }),
            );
        let mock_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_addr = mock_listener.local_addr().unwrap();
        let mock_server = tokio::spawn(async move {
            let _ = axum::serve(mock_listener, mock_app).await;
        });

        let state = make_test_state(true, true);
        let app = build_app_router(state, ".");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = reqwest::Client::new();
        let trunc_resp = client
            .post(format!("http://{addr}/api/chat/openai"))
            .json(&json!({
                "baseUrl": format!("http://{mock_addr}/truncated"),
                "model": "test-model",
                "systemInstruction": "Core rules.\n\nStay brief.",
                "postHistoryInstructions": "Stay brief.",
                "stream": true,
                "messages": [{ "role": "user", "content": "hi" }]
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(trunc_resp.status(), StatusCode::OK);
        let trunc_body = trunc_resp.text().await.unwrap();
        assert!(trunc_body.contains(r#""delta":"partial""#));
        assert!(trunc_body.contains("Upstream stream ended prematurely"));
        assert!(!trunc_body.contains(r#""done":true"#));

        let seen = captured_msgs.lock().await;
        assert_eq!(seen.len(), 3);
        assert_eq!(seen[0]["role"], "system");
        assert_eq!(seen[0]["content"], "Core rules.");
        assert_eq!(seen[2]["role"], "system");
        assert_eq!(seen[2]["content"], "Stay brief.");
        drop(seen);

        let fin_resp = client
            .post(format!("http://{addr}/api/chat/openai"))
            .json(&json!({
                "baseUrl": format!("http://{mock_addr}/finish"),
                "model": "test-model",
                "stream": true,
                "messages": [{ "role": "user", "content": "hi" }]
            }))
            .send()
            .await
            .unwrap();
        let fin_body = fin_resp.text().await.unwrap();
        assert!(fin_body.contains(r#""delta":"ok""#));
        assert!(fin_body.contains(r#""done":true"#));
        assert!(!fin_body.contains("prematurely"));

        server.abort();
        mock_server.abort();
    }

    #[test]
    fn usage_extraction_parity_gemini_and_openai() {
        let gemini_interactions = json!({
            "total_input_tokens": 512,
            "total_output_tokens": 88
        });
        assert_eq!(
            extract_gemini_usage(Some(&gemini_interactions), None),
            Some(UsagePayload {
                prompt_tokens: Some(512),
                completion_tokens: Some(88),
            })
        );

        let gemini_legacy = json!({
            "promptTokenCount": 300.0,
            "responseTokenCount": 42
        });
        assert_eq!(
            extract_gemini_usage(None, Some(&gemini_legacy)),
            Some(UsagePayload {
                prompt_tokens: Some(300),
                completion_tokens: Some(42),
            })
        );

        let mut merged: Option<UsagePayload> = None;
        merge_usage(
            &mut merged,
            extract_gemini_usage(Some(&json!({ "total_input_tokens": 120 })), None).unwrap(),
        );
        merge_usage(
            &mut merged,
            extract_gemini_usage(Some(&json!({ "total_output_tokens": 19 })), None).unwrap(),
        );
        assert_eq!(
            json!(merged.unwrap()),
            json!({ "promptTokens": 120, "completionTokens": 19 })
        );

        assert_eq!(
            extract_openai_usage(Some(&json!({ "prompt_tokens": 77, "completion_tokens": 15 }))),
            Some(UsagePayload {
                prompt_tokens: Some(77),
                completion_tokens: Some(15),
            })
        );
        assert_eq!(
            json!(extract_openai_usage(Some(&json!({ "prompt_tokens": 77 }))).unwrap()),
            json!({ "promptTokens": 77 })
        );
        assert_eq!(
            extract_openai_usage(Some(&json!({ "prompt_tokens": -5, "completion_tokens": "bad" }))),
            None
        );
        assert_eq!(extract_openai_usage(None), None);
    }

    #[tokio::test]
    async fn proxy_openai_chat_forwards_usage_streaming_and_non_streaming() {
        let mock_app = Router::new().route(
            "/usage/v1/chat/completions",
            post(|Json(body): Json<Value>| async move {
                let is_stream = body.get("stream").and_then(Value::as_bool).unwrap_or(false);
                if is_stream {
                    let events = vec![
                        Ok::<Event, Infallible>(Event::default().data(
                            r#"{"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}"#,
                        )),
                        Ok::<Event, Infallible>(Event::default().data(
                            r#"{"choices":[],"usage":{"prompt_tokens":321,"completion_tokens":12}}"#,
                        )),
                        Ok::<Event, Infallible>(Event::default().data("[DONE]")),
                    ];
                    return Sse::new(stream::iter(events)).into_response();
                }
                Json(json!({
                    "choices": [{ "message": { "content": "ok" } }],
                    "usage": { "prompt_tokens": 123, "completion_tokens": 45 }
                }))
                .into_response()
            }),
        );
        let mock_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_addr = mock_listener.local_addr().unwrap();
        let mock_server = tokio::spawn(async move {
            let _ = axum::serve(mock_listener, mock_app).await;
        });

        let state = make_test_state(true, true);
        let app = build_app_router(state, ".");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = reqwest::Client::new();
        let json_resp: Value = client
            .post(format!("http://{addr}/api/chat/openai"))
            .json(&json!({
                "baseUrl": format!("http://{mock_addr}/usage"),
                "model": "test-model",
                "stream": false,
                "messages": [{ "role": "user", "content": "hi" }]
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(json_resp["delta"], "ok");
        assert_eq!(json_resp["usage"]["promptTokens"], 123);
        assert_eq!(json_resp["usage"]["completionTokens"], 45);

        let sse_body = client
            .post(format!("http://{addr}/api/chat/openai"))
            .json(&json!({
                "baseUrl": format!("http://{mock_addr}/usage"),
                "model": "test-model",
                "stream": true,
                "messages": [{ "role": "user", "content": "hi" }]
            }))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        assert!(sse_body.contains(r#""delta":"hi""#));
        assert!(sse_body.contains(r#""promptTokens":321"#));
        assert!(sse_body.contains(r#""completionTokens":12"#));
        assert!(sse_body.contains(r#""done":true"#));

        server.abort();
        mock_server.abort();
    }

    #[test]
    fn vault_envelope_and_audio_helpers_validate_strictly() {
        let mut valid_ssyn = vec![0x53, 0x53, 0x59, 0x4e, 0x01];
        valid_ssyn.resize(64, 0xaa);
        assert!(is_valid_ssyn_envelope(&valid_ssyn));
        valid_ssyn[4] = 2;
        assert!(!is_valid_ssyn_envelope(&valid_ssyn));
        assert!(!is_valid_ssyn_envelope(&[0x53, 0x53, 0x59, 0x4e, 0x01]));

        assert_eq!(decode_base64_capped("aGVsbG8=", 64).unwrap(), b"hello");
        assert!(decode_base64_capped("data:audio/webm;base64,aGVsbG8=", 64).unwrap() == b"hello");
        assert!(decode_base64_capped("!!!", 64).is_err());

        assert!(is_allowed_audio_mime("audio/pcm"));
        assert!(is_allowed_audio_mime("audio/mpeg"));
        assert!(!is_allowed_audio_mime("text/html"));
    }

    #[tokio::test]
    async fn vault_sync_enforces_revision_conflict_and_roundtrips_binary_envelope() {
        let state = make_test_state(true, true);
        let vault_dir = state.vault_dir.clone();
        let app = build_app_router(state, ".");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = reqwest::Client::new();
        let st_before: Value = client
            .get(format!("http://{addr}/api/vault/status"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(st_before["exists"], false);
        assert_eq!(st_before["revision"], 0);

        let mut env_bytes = vec![0x53, 0x53, 0x59, 0x4e, 0x01];
        env_bytes.resize(72, 0x42);

        let push_ok = client
            .post(format!("http://{addr}/api/vault/push"))
            .header(CONTENT_TYPE, "application/octet-stream")
            .header("x-stable-vault-revision", "0")
            .header("x-stable-vault-device", "dev_rust_test_01")
            .body(env_bytes.clone())
            .send()
            .await
            .unwrap();
        assert_eq!(push_ok.status(), reqwest::StatusCode::OK);
        let push_json: Value = push_ok.json().await.unwrap();
        assert_eq!(push_json["revision"], 1);

        let conflict = client
            .post(format!("http://{addr}/api/vault/push"))
            .header(CONTENT_TYPE, "application/octet-stream")
            .header("x-stable-vault-revision", "0")
            .body(env_bytes.clone())
            .send()
            .await
            .unwrap();
        assert_eq!(conflict.status(), reqwest::StatusCode::CONFLICT);

        let pulled = client
            .get(format!("http://{addr}/api/vault/pull"))
            .send()
            .await
            .unwrap();
        assert_eq!(pulled.status(), reqwest::StatusCode::OK);
        assert_eq!(
            pulled
                .headers()
                .get("x-stable-vault-revision")
                .and_then(|v| v.to_str().ok()),
            Some("1")
        );
        assert_eq!(pulled.bytes().await.unwrap().to_vec(), env_bytes);

        server.abort();
        let _ = std::fs::remove_dir_all(vault_dir);
    }

    #[tokio::test]
    async fn vault_sync_reads_legacy_filenames_and_promotes_to_canonical_names() {
        let state = make_test_state(true, true);
        let vault_dir = state.vault_dir.clone();
        std::fs::create_dir_all(&vault_dir).unwrap();
        let mut legacy_env = vec![0x53, 0x53, 0x59, 0x4e, 0x01];
        legacy_env.resize(72, 0x55);
        std::fs::write(vault_dir.join("sync-snapshot.stblsync"), &legacy_env).unwrap();
        std::fs::write(
            vault_dir.join("sync-meta.json"),
            r#"{"revision":4,"sizeBytes":72,"updatedAt":1700000000000,"deviceId":"legacy_dev"}"#,
        )
        .unwrap();

        let app = build_app_router(state, ".");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = reqwest::Client::new();
        let st: Value = client
            .get(format!("http://{addr}/api/vault/status"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(st["exists"], true);
        assert_eq!(st["revision"], 4);

        let pushed: Value = client
            .post(format!("http://{addr}/api/vault/push"))
            .header(CONTENT_TYPE, "application/octet-stream")
            .header("x-stable-vault-revision", "4")
            .body(legacy_env)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(pushed["revision"], 5);
        assert!(vault_dir.join("vault.stblsync").exists());
        assert!(vault_dir.join("vault.meta.json").exists());

        server.abort();
        let _ = std::fs::remove_dir_all(vault_dir);
    }

    #[test]
    fn inflight_body_guard_enforces_cap_and_releases_on_drop() {
        let counter = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let g1 = InflightBodyGuard::try_reserve(counter.clone(), 40 * 1024 * 1024)
            .expect("first 40 MiB reservation should succeed");
        assert!(
            InflightBodyGuard::try_reserve(counter.clone(), 30 * 1024 * 1024).is_none(),
            "exceeding 64 MiB cap must be rejected"
        );
        drop(g1);
        assert_eq!(counter.load(std::sync::atomic::Ordering::Acquire), 0);
        let g2 = InflightBodyGuard::try_reserve(counter.clone(), 64 * 1024 * 1024)
            .expect("full cap should be available after drop");
        drop(g2);
        assert_eq!(counter.load(std::sync::atomic::Ordering::Acquire), 0);
    }

    #[tokio::test]
    async fn api_json_and_vault_routes_are_not_dynamically_compressed_and_vault_limit_enforces() {
        let mut inner = (*make_test_state(true, true)).clone();
        inner.vault_rate_limit_max = 2;
        let state = Arc::new(inner);
        let app = build_app_router(state, ".");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await;
        });

        let client = reqwest::Client::new();
        let bp = client
            .get(format!("http://{addr}/api/rust-blueprint"))
            .header("accept-encoding", "br, gzip")
            .send()
            .await
            .unwrap();
        assert_eq!(bp.status(), reqwest::StatusCode::OK);
        assert!(
            bp.headers().get(reqwest::header::CONTENT_ENCODING).is_none(),
            "/api/* JSON responses must never be dynamically compressed"
        );

        let v1 = client
            .get(format!("http://{addr}/api/vault/status"))
            .send()
            .await
            .unwrap();
        let v2 = client
            .get(format!("http://{addr}/api/vault/status"))
            .send()
            .await
            .unwrap();
        let v3 = client
            .get(format!("http://{addr}/api/vault/status"))
            .send()
            .await
            .unwrap();
        assert_eq!(v1.status(), reqwest::StatusCode::OK);
        assert_eq!(v2.status(), reqwest::StatusCode::OK);
        assert_eq!(v3.status(), reqwest::StatusCode::TOO_MANY_REQUESTS);

        // General /api/health route remains unaffected
        let h = client
            .get(format!("http://{addr}/api/health"))
            .send()
            .await
            .unwrap();
        assert_eq!(h.status(), reqwest::StatusCode::OK);

        server.abort();
    }

    #[test]
    fn resolve_client_ip_ignores_spoofed_left_xff_entries() {
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-forwarded-for",
            HeaderValue::from_static("1.2.3.4, 198.51.100.42"),
        );
        let peer: IpAddr = "127.0.0.1".parse().unwrap();
        assert_eq!(resolve_client_ip(&headers, peer, 0), peer);
        assert_eq!(
            resolve_client_ip(&headers, peer, 1),
            "198.51.100.42".parse::<IpAddr>().unwrap()
        );
    }

    #[test]
    fn embeddings_helpers_validate_inputs_and_models() {
        assert!(is_valid_gemini_embedding_model_id("gemini-embedding-2"));
        assert!(!is_valid_gemini_embedding_model_id("text-embedding-3-small"));
        assert!(!is_valid_gemini_embedding_model_id("gemini-bad model!"));
        assert!(parse_embedding_inputs(None).is_err());
        assert!(parse_embedding_inputs(Some(vec![])).is_err());
        assert!(parse_embedding_inputs(Some(vec!["   ".to_string()])).is_err());
        assert_eq!(
            parse_embedding_inputs(Some(vec!["  hello  ".to_string()])).unwrap(),
            vec!["hello".to_string()]
        );
        assert_eq!(clamp_embedding_dim(Some(32)), None);
        assert_eq!(clamp_embedding_dim(Some(256)), Some(256));
        assert_eq!(clamp_embedding_dim(Some(99999)), None);
        assert_eq!(route_body_limit_bytes("/api/embeddings"), MAX_EMBEDDING_BODY_BYTES);
        assert!(is_known_json_mutating_api_path("/api/embeddings"));
    }

    #[tokio::test]
    async fn vault_status_reports_ephemeral_warning_flag() {
        let mut st = make_test_state(false, false);
        let inner = Arc::get_mut(&mut st).expect("unique test state");
        inner.vault_ephemeral_warning = true;
        let resp = vault_status(axum::extract::State(st)).await.into_response();
        assert_eq!(resp.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(resp.into_body(), 64 * 1024)
            .await
            .expect("body bytes");
        let parsed: Value = serde_json::from_slice(&bytes).expect("json");
        assert_eq!(parsed["ephemeralWarning"], json!(true));
    }

    #[tokio::test]
    async fn module_discovery_scans_valid_json_and_skips_invalid_files() {
        assert!(crate::blueprint::is_safe_module_filename("scene-cue.json"));
        assert!(!crate::blueprint::is_safe_module_filename(".hidden.json"));
        assert!(!crate::blueprint::is_safe_module_filename("../evil.json"));
        assert!(!crate::blueprint::is_safe_module_filename("readme.md"));

        let tmp = std::env::temp_dir().join(format!(
            "stable-modules-test-{}-{}",
            std::process::id(),
            epoch_ms_now()
        ));
        std::fs::create_dir_all(&tmp).unwrap();
        std::fs::write(
            tmp.join("scene-cue.json"),
            r#"{"id":"scene-cue","name":"Scene Cue","version":"1.0.0"}"#,
        )
        .unwrap();
        std::fs::write(tmp.join(".dotfile.json"), r#"{"id":"x","name":"x"}"#).unwrap();
        std::fs::write(tmp.join("missing-fields.json"), r#"{"foo":123}"#).unwrap();
        std::fs::write(tmp.join("README.md"), "# not a module").unwrap();

        let modules = crate::blueprint::read_tack_room_modules_in_dir(&tmp).await;
        assert_eq!(modules.len(), 1);
        assert_eq!(modules[0]["filename"], json!("scene-cue.json"));
        assert_eq!(modules[0]["manifest"]["id"], json!("scene-cue"));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn cloud_run_host_allowlist_and_chunked_reserve_parity() {
        assert!(!is_allowed_cloud_run_hostname("other-tenant.europe-west2.run.app", ""));
        assert!(is_allowed_cloud_run_hostname(
            "ais-dev-abc123.europe-west2.run.app",
            "ais-dev-abc123.europe-west2.run.app"
        ));
        assert!(is_allowed_cloud_run_hostname(
            "ais-pre-abc123.europe-west2.run.app",
            "ais-dev-abc123.europe-west2.run.app"
        ));
        assert!(!is_allowed_cloud_run_hostname(
            "other-tenant.europe-west2.run.app",
            "ais-dev-abc123.europe-west2.run.app"
        ));
        assert_eq!(resolve_body_reserve_bytes(None, MAX_VAULT_BYTES), MAX_VAULT_BYTES);
        assert_eq!(resolve_body_reserve_bytes(Some(1024), MAX_VAULT_BYTES), 1024);
    }

    #[test]
    fn decode_base64_capped_requires_data_prefix_and_standard_alphabet() {
        assert_eq!(decode_base64_capped("aGVsbG8=", 64).unwrap(), b"hello");
        assert_eq!(decode_base64_capped("DATA:audio/webm;BASE64,aGVsbG8=", 64).unwrap(), b"hello");
        assert!(decode_base64_capped("notdata;base64,aGVsbG8=", 64).is_err());
        assert!(decode_base64_capped("ab-_cd==", 64).is_err());
    }

    #[test]
    fn prod_csp_pins_transformers_dist_prefix() {
        assert!(PROD_CSP.contains("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/"));
        assert!(!PROD_CSP.contains("cdn.jsdelivr.net;"));
    }

    #[test]
    fn dns_pin_cache_refreshes_lru_order_on_hit() {
        let now = Instant::now();
        let mut cache = DnsPinCache::new(2);
        let ip1: IpAddr = "93.184.216.34".parse().unwrap();
        let ip2: IpAddr = "1.1.1.1".parse().unwrap();
        let ip3: IpAddr = "8.8.8.8".parse().unwrap();
        cache.insert("first.example", vec![ip1], now);
        cache.insert("second.example", vec![ip2], now);
        // Touch first.example so second.example becomes the LRU entry
        assert_eq!(cache.get_valid("first.example", now), Some(vec![ip1]));
        cache.insert("third.example", vec![ip3], now);
        assert_eq!(cache.get_valid("first.example", now), Some(vec![ip1]));
        assert_eq!(cache.get_valid("second.example", now), None);
        assert_eq!(cache.get_valid("third.example", now), Some(vec![ip3]));
    }
