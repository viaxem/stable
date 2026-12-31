# Stable `v0.1.1-alpha`

A fast, local-first roleplay and LLM studio PWA built with React 19, Vite, Tailwind CSS v4, and a hardened Express proxy (`server.ts`), with an optional standalone Rust/Axum server in `rust-server/`.

## Highlights

- **21 Layouts & 15 Paired Themes**: Messenger presets (`Bubbles`, `Relay`, `Strife`, `Telegraph`), editorial & experimental layouts (`Broadsheet`, `Cyberdeck`, `Split-Deck`, `Gallery Zine`, and more), classic sliding switches themed per layout, and dark/light pairings across every palette.
- **Ultra Zen Mode `(beta)`**: Right-edge dripping navigation droplet with vertical drag persistence, swipe navigation, and floating icon satellites.
- **Hybrid Memory & Lore Engine**: Single-pass Aho-Corasick lorebook scanning, recursive triggers, LoreScript sandbox `(beta)`, and a contiguous TypedArray memory slab combining BM25+, Int8 embeddings, SimHash pre-screening, and entity-graph PPR.
- **Ultracharged Scratchpad `(beta)`**: Infinite canvas with pen/marker/highlighter/dashed strokes, shapes & arrows, text labels, 6-color resizable sticky notes, dot/grid/blank backgrounds, pinch & wheel zoom, fit-to-view, saved sessions, and PNG/JSON export & import.
- **Portable Binary Archives (`.stbl` v3) `(beta)`**: Indexed CRC-32C bundles with deflate-raw compression and SHA-256 content-addressed asset deduplication.
- **Privacy & Security**: Zero `eval`/`new Function`, strict SSRF/DNS-pinning proxy checks, loopback-only defaults, and local IndexedDB storage.

## Prerequisites

- **Node.js** 20+ (LTS recommended) and **npm** 10+
- **Rust / rustup** 1.88+ *(optional, for the standalone Rust backend)*

## Quick Start

```bash
git clone https://github.com/viaxem/stable-ai.git
cd stable-ai
npm install
npm run build
```

### Run with Node / Express

```bash
npm run start
```

Serves on `http://127.0.0.1:3000` by default (`PORT=7825` or `--port 7825` to customize).

### Run with the Standalone Rust Server *(optional; but recommended)*

```bash
cd rust-server
cargo build --release
./target/release/stable-server
```

Serves on `http://127.0.0.1:7825` by default (`--port 7825` or `PORT=...` to customize).

> Both servers bind `127.0.0.1` by default. Set `STABLE_ACCESS_TOKEN` before exposing a non-loopback `HOST` address.

##### made with gemini-4-hydrogen & gemini-helium | too broke for claude
