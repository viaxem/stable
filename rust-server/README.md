# Stable Standalone Rust Backend (`v0.1.2-alpha`)

A lightweight (~5 MB RAM) single-binary `axum` backend and static file server aligned with `server.ts`:

- `GET /api/health` (reports `version` from `Cargo.toml`)
- `POST /api/test/gemini` & `POST /api/chat/gemini` (Gemini Interactions API v1beta, inline `role: "system"` turns downgraded to `[System Note]` user context, SSE streaming & reasoning summaries, immediate `: connected` / `: thinking` comments)
- `POST /api/models/openai` & `POST /api/chat/openai` (OpenAI-compatible proxy with LRU/TTL-cached `PinnedDnsResolver`, private/loopback blocking, HTTPS key enforcement, greedy `temperature: 0.0` preservation, query-string preservation, and upstream/idle timeouts)
- Strict route separation: unmatched `/api/*` returns JSON `404` across all methods; missing `/assets/*` returns `404` instead of `200 OK index.html`; `GET`/`HEAD` SPA fallback
- Precompressed static serving via `ServeDir::precompressed_br().precompressed_gzip()` (no redundant runtime compression crates)
- Fast thin-LTO default `[profile.release]` (`opt-level = "s"`, `lto = "thin"`, `codegen-units = 4`) plus optional `--profile tiny` for minimal binaries
- Graceful `SIGINT`/`SIGTERM` shutdown and in-process mock-upstream integration tests

## Quick Start & Full Verification

1. Build the frontend from the project root:
   ```bash
   npm run build
   ```
2. Test, build, and run the Rust server (requires Rust **1.88+**, uses `rustls` + embedded roots so Termux requires no `openssl`/`pkg-config`, and binds `127.0.0.1:7825` by default; set `HOST=0.0.0.0` only if needed for LAN access):
   ```bash
   cd rust-server
   cargo check --all-targets
   cargo test -- --nocapture
   cargo build --release
   GEMINI_API_KEY="your-key" HOST=127.0.0.1 PORT=7825 ./target/release/stable-server
   ```
   Or copy `./target/release/stable-server` alongside `dist/` and run `./stable-server --port 7825`.

## Optional Environment Variables

- `HOST` (default `127.0.0.1`), `PORT` (default `7825`, or `--port <N>`), `DIST_DIR`
- `ALLOWED_HOSTS`: comma-separated allowed `Host` header entries when exposing behind custom domains
- `GEMINI_API_KEY`: server-side Gemini key
- `STABLE_ACCESS_TOKEN`: optional constant-time SHA-256 verified `x-stable-token` header for `/api/*` (required before binding non-loopback `HOST` locally)
- `RATE_LIMIT_PER_MIN` (default `90`)
- `TRUST_PROXY`: set to `true` or hop count when deployed behind a reverse proxy
- `ALLOW_INSECURE_HTTP_UPSTREAM`: set to `true` only if intentionally proxying an API key over plain `http://`
- `NODE_ENV=production` or `STABLE_ENV=production`: enables the strict production Content-Security-Policy header
