# Security Summary

**Reviewed Files**: 60+ across TypeScript client/core/worker/storage, Express `server.ts` / `server/*.ts`, Rust `rust-server/src/*.rs`, PWA service worker (`public/sw.js`), CSP headers, and UI components
**Issues Resolved**: 4 prior follow-up items + 9 v0.6.6 audit findings + 3 v0.6.6 hardening fixes + 2 deep-audit parity & gallery fixes + 5 Experiences-release hardening fixes + 11 deep multi-layer audit & turbocharge fixes + 19 full-stack v0.1.2-alpha hill-climbing fixes patched

This audit deep-scanned the full Stable `v0.6.6` codebase across TypeScript, Express (`server.ts`), Rust (`rust-server/src/main.rs`), IndexedDB v3 storage & fallback paths, Web Worker (`stableWorker.ts`), PWA service worker (`public/sw.js`), and UI rendering paths.

## Reviewed Files

| Component / File | What Was Reviewed |
|---|---|
| `server.ts`, `vite.config.ts`, `package.json`, `.env.example`, `README.md` | Bind defaults, production startup flag, Host header checks, IPv4 loopback matching, port-0 authority checks, trailing-dot same-origin parity, and production `/assets/*` 404 handling |
| `rust-server/src/main.rs`, `rust-server/README.md` | Trailing-dot URL normalization before DNS pinning, IPv4/IPv6 private-address blocking, Host header and same-origin guards, clippy cleanup, and Node parity |
| `src/services/crossTabSync.ts`, `src/services/idbStore.ts`, `src/services/workerClient.ts`, `src/components/BackupStatsModal.tsx`, `src/App.tsx` | Multi-tab Web Lock lease lifecycle, concurrent activation races, BroadcastChannel self-echoes, standby keyboard isolation, and stream abort on handoff |
| `src/core/prose.ts` | Structural regex backtracking checks tested against repeated optional groups, chained literals, lookarounds, and negated-null character classes |
| `src/services/storage.ts` | Custom CSS privacy filtering tested against `-moz-image-set()`, `cross-fade()`, `var()` indirection, and bare relative string URLs |
| `src/core/engines.test.ts`, `server.test.ts` | All existing and newly added unit/HTTP regression tests (covering every fix and server guard path) |
| `src/core/media.ts`, `src/components/CardGalleryModal.tsx`, `src/components/SafeMedia.tsx` | `idb-asset://` reference validation, `forbidExternalMedia` enforcement, and external lightbox link attributes |

### Issues Resolved

| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Multi-tab lease self-lockout & self-echo | `src/services/crossTabSync.ts`, `src/App.tsx` | 33, 331 | `BroadcastChannel` sender instances echoed messages back to the same tab (firing fake `"Another tab restored/reset"` toasts and self-targeted `TAKEOVER_REQUEST` events), and concurrent `activateTabSession` calls raced against the tab's own exclusive lock—trapping it on `"Stable is already open in another tab"` while holding the lock. Also `Ctrl+K`, streams, and underlying modals remained reachable during standby. | High | Fixed | Added per-tab `senderId` filtering (`isRemoteCrossTabMessage`) so tabs ignore their own broadcasts, serialized lease release/acquire calls with `activationInFlightRef` + `pendingReleaseRef`, cleared takeover timers cleanly, aborted active streams on takeover, guarded mutation callbacks, and marked the background workspace shell `inert` while in standby. |
| Repeated optional-group regex backtracking | `src/core/prose.ts` | 79, 315 | Patterns like `((a?)){25}$`, `(a?b?){25}$`, and `((?:[a-z]?){25})z` bypassed the analyzer because `?` was not tracked as an inner quantifier; chained repeated literals (`a+a+a+a+b`) and negated-null classes (`[^\u0000]*`) also slipped through. Verified `((a?)){25}$` hung Node for over 100 seconds on a 25-byte string. | High | Fixed | Tracked `hasAnyQuantifier` across nested groups (rejecting any inner quantifier inside a repeated group), capped consecutive repeated atoms (`>= 3`), and broadened wildcard class matching to catch negated-null classes while preserving legitimate patterns. |
| CSS `image-set` / `cross-fade` privacy bypasses | `src/services/storage.ts` | 511 | `sanitizeCssImageSetCalls` missed `-moz-image-set()`, `cross-fade()`, `var()` custom-property smuggling, and bare relative/scheme-less strings such as `image-set("evil.example/x.png" 1x)`. | Medium | Fixed | Expanded function matching to cover `-moz-image-set` and `cross-fade` variants, rejected `var()` inside image functions, and validated every bare quoted string argument (except `type()` MIME hints) against the strict URL allowlist. |
| Server validation & parity edge cases | `server.ts` | 65, 317, 709, 1414 | Loopback regex matched invalid octets (`127.999.999.999`); port-0 regex matched URL paths ending in `:0`; same-origin check did not strip trailing dots like `rust-server`; missing production `/assets/*` files fell through to `index.html` (`200 OK`) instead of `404`. | Low | Fixed | Switched loopback IPv4 check to `net.isIPv4(clean) && clean.startsWith('127.')`, scoped port-0 checks to the URL authority segment, normalized trailing dots on `Origin`/`Host`, and added a production `404` handler for missing `/assets/*`. |
| CSS quote-across-newline & escape bypass | `src/services/storage.ts` | 349–690 | Unclosed `"`/`'` across `\n`/`\r`/`\f`, `\\\\\n`, or decoded `\22` escapes caused all 6 CSS scanners to stay in string mode and skip `@import`, `@font-face`, and `url(...)` even when `forbidExternalMedia` was enabled. | High | Fixed | Reset quoted string state on unescaped CR/LF/FF across all CSS scanners, handled `\\\r\n` line continuations consistently, and preserved quote/backslash parity inside `decodeCssEscapes`. |
| Optional-token chain regex backtracking | `src/core/prose.ts` | 90–405 | Flat chains such as `a?` repeated 24+ times followed by `a{24}` bypassed nested-quantifier checks and doubled backtracking time every +2 tokens. | High | Fixed | Tracked optional quantifiers (`?`, `*`, `{0,n}`) and rejected branches with `>= 8` consecutive or `>= 12` total optional atoms while keeping normal roleplay regexes allowed. |
| Exposed prior audit report in `public/` | `public/assets/aistudio/` -> `docs/` | — | Prior internal audit markdown was copied into `dist/` and served publicly. | Medium | Fixed | Moved `Stable_v0.6.3_security_audit_6dab7b35.md` out of `public/` into `docs/`. |
| SW cache-clear races & shell eviction | `public/sw.js`, `src/services/pwaMediaCache.ts` | 22–361, 108–137 | LRU touch and font writes lacked epoch checks against concurrent cache clears; FIFO trimming of `CACHE_NAME` could evict precached shell assets; exact `/api` was not bypassed; clear messages lacked `getRegistration()` fallback. | Medium | Fixed | Added `fontCacheEpoch`, re-checked `mediaCacheEpoch` / enabled flag during LRU touch and post-put trims, protected `PRECACHE_URLS` from eviction, bypassed exact `/api`, and added registration fallback when clearing caches. |
| Express & Rust proxy limits / parity | `server.ts`, `rust-server/src/main.rs` | 894–1425, 428–2295 | OpenAI proxy lacked `systemInstruction`/`instructPrompt`/`prompt` caps; stop strings lacked per-item length cap; Rust omitted `authorization` header redaction, Cloud Run HTTPS default port fallback, and explicit 3xx redirect errors; Node OpenAI streams lacked `: connected` keepalive and kept redundant `req.on('close')`. | Medium | Fixed | Enforced `MAX_MESSAGE_CONTENT_CHARS` on OpenAI prompts/instructions and 256-char stop string cap in both servers, added boundary-safe `authorization` redaction (preserving `Bearer [redacted]` parity), aligned Cloud Run HTTPS port & 3xx redirect errors in Rust, switched Node stream disconnect handling to `res.on('close')`, and added `: connected\n\n` keepalive. |
| Non-finite lore fields & validation bounds | `src/core/cardV2.ts`, `src/core/lorebook.ts`, `src/core/importValidation.ts`, `src/services/storage.ts`, `src/core/stbl.ts`, `src/core/loreScript.ts`, `src/services/assetStore.ts`, `src/services/idbStore.ts`, `src/components/BackupStatsModal.tsx` | various | `Infinity` passed through `sticky`/`cooldown`/`delay`; `customCss` and SSE line buffers lacked caps; PNG base64 errors leaked raw `DOMException`; `stbl` `allowPartial` accepted non-chunk errors; `loreScript` ignored unterminated block comments and uncharged `slice`/`map`/array writes; asset scan depth stopped at `8`; collision fallback ID lacked byte length & SHA-256 re-check. | Medium | Fixed | Added `Number.isFinite` + `10_000` clamps, `200_000`-char `customCss` cap, `512_000`-char SSE line cap, clean PNG base64 errors, stricter `allowPartial` guard, `loreScript` comment error + heap charges, depth `24` asset scans, and byte-length + SHA-256 collision verification. |
| `localStorage` fallback plaintext secret leak | `src/services/storage.ts`, `src/services/idbStore.ts` | 1406, 2216 | When IndexedDB was unavailable (`!hasIndexedDB()`), `runPersistStoreState` fell back to `saveStoreState(state)`, serializing unstripped `state.secrets` and inline endpoint credentials into `localStorage` instead of keeping secrets isolated from plain web storage. | Medium | Fixed | Updated `saveStoreState` to scrub `secrets`, inline `apiKey` fields, and `secretId` references via `stripSecretsFromPayload` before writing to `localStorage`. |
| Prototype-key & inherited property leaks in chat variables | `src/core/coreUtils.ts`, `src/core/macros.ts`, `src/core/slashCommands.ts`, `src/core/promptBuilder.ts`, `src/services/storage.ts`, `src/App.tsx` | 78, 89, 100, 260, 1058, 1900 | `{{getvar::constructor}}` / `{{getvar::toString}}` and `/getvar` read inherited `Object.prototype` methods instead of returning empty strings, while `{{setvar::__proto__::...}}` and `/setvar __proto__ ...` were not blocked from modifying `chatVariables` / `workingVars`. | Low–Medium | Fixed | Added `isUnsafeObjectKey`, `safeGetOwnString`, and `cloneSafeStringRecord` in `coreUtils.ts` and enforced them across macro substitution, slash command pipelines, prompt builder initialization, thread normalization, and React handlers. |
| Compressed PNG `iTXt` cancel rejection | `src/core/cardV2.ts` | 546 | Early `reader.cancel()` on oversized/malformed compressed PNG `iTXt` chunks could leave the background `writer.write(...).then(() => writer.close())` promise unhandled. | Low | Fixed | Attached `.catch(() => {})` to the background deflate writer pipeline. |

| Unconditional `*.run.app` Host & Rust Anthropic JSON guard parity | `server.ts`, `rust-server/src/main.rs` | 125–132, 1095–1130; 1540 | `server.ts` unconditionally allowed any `*.run.app` Host header even outside Cloud Run or when `APP_URL` restricted allowed hosts, and omitted the `APP_URL` restriction when `!hasTrustProxy` on `.run.app` origins; `rust-server` omitted `/api/test/anthropic` and `/api/chat/anthropic` in `is_known_json_mutating_api_path`. | Medium | Fixed | Restricted `.run.app` acceptance in `server.ts` strictly to Cloud Run environments and exact `APP_URL` (+ `ais-dev-`/`ais-pre-` sibling) allowlist matching `rust-server`, aligned proxy-trust HTTPS port checks, and added Anthropic mutating endpoints to Rust pre-check. |
| Card gallery `idb-asset://` mismatch & external lightbox link attributes | `src/core/media.ts`, `src/components/CardGalleryModal.tsx` | 26, 208 | `CardGalleryModal` checked deprecated `asset:` instead of `idb-asset://`, silently dropping IndexedDB-migrated character avatars and inline media (since `sanitizeMediaUrl` only allows standard web/data schemes); its external lightbox link also omitted `target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"`. | Low–Medium | Fixed | Extracted `collectCardImages` into `src/core/media.ts`, validated `idb-asset://` refs with `isValidFontAssetRef`, retained `sanitizeMediaUrl` & `forbidExternalMedia` checks, and hardened external lightbox download links. |
| Cloud Run wildcard `*.run.app` fallback removal | `server/security.ts` | — | When `K_SERVICE` was set without `APP_URL` or `ALLOWED_HOSTS`, `isAllowedRequestHost` and `isSameOriginRequest` fell back to accepting any `*.run.app` hostname. | Medium | Fixed | Removed the blanket `*.run.app` wildcard fallback so only explicitly configured hosts or loopback origins are accepted. |
| Multiline CSS `@import` privacy scan leak | `src/services/storage/cssPrivacy.ts` | — | `@import\nurl("https://...")` and `@import\r\n"..."` could stop early before finding the target URL, letting trailing external URLs survive sanitization when external media is blocked. | Medium | Fixed | Added `sawTarget` tracking across newlines in the `@import` scanner so multiline imports are stripped completely. |
| Upstream proxy timeout cleanup & status classification | `server/http.ts`, `server/providers.ts`, `server/audio.ts`, `server/embeddings.ts` | — | `req.setTimeout` remained active on pooled connections after headers arrived, and upstream failures returned hardcoded `400` instead of distinguishing timeouts and network/redirect failures. | Low–Medium | Fixed | Cleared `req.setTimeout(0)` once response headers arrive (and on error), marked idle timeouts as `TimeoutError`, and added `classifyProxyErrorStatus` (`504` timeouts, `502` network/redirect errors, `400` validation errors). |
| IndexedDB page backfill write serialization | `src/services/idbStore.ts` | — | `backfillMissingPageThreadIds` could run outside the exclusive persist queue/lock, risking overlapping writes during startup or sync. | Low–Medium | Fixed | Serialized `backfillMissingPageThreadIds` inside `persistQueue` and `withDbLock('exclusive', ...)`. |
| Light/dark root class sync | `src/App.tsx`, `src/components/ChatView.tsx`, `src/index.css` | — | `index.html` started with `class="dark"` and never toggled it when switching to a light theme, causing light-mode surface detection in chat to treat surfaces as dark. | Low | Fixed | Added `@custom-variant dark (&:where(.dark, .dark *));` and synced `document.documentElement.classList.toggle('dark', !isLightTheme(...))` and `ChatView`'s `isDarkSurface` with the active theme. |
| Chunked request body budget exhaustion | `server.ts` | 165–169 | `release()` only ran on `finish`/`close` or body-parser error, keeping up to 24 MiB per chunked chat request locked for the entire 10-minute streaming response. | High | Fixed | Released the body-parser reservation unconditionally in `wrapNext` once request parsing completes while keeping `finish`/`close` as abort safety nets. |
| Overly broad jsDelivr script allowlist | `server.ts`, `rust-server/src/config.rs` | 67; 167 | Production CSP allowed all of `https://cdn.jsdelivr.net` for scripts instead of only the exact lazy WebAssembly runtime path. | High | Fixed | Tightened `script-src` in both Node and Rust servers to `https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/`. |
| Upstream status parity, timeouts, and LRU eviction | `server/http.ts`, `server/gemini.ts`, `server/embeddings.ts`, `server/providers.ts`, `rust-server/src/{gemini,providers,embeddings,audio,main,security}.rs` | various | Malformed upstream JSON (`SyntaxError`) returned `400` instead of `502`; Gemini `embedContent` lacked an abort timeout; Rust upstream redirects/transport/timeout failures returned `400`/`500`; `pinnedAgents`, `geminiClientCache`, and `DnsPinCache` evicted FIFO instead of LRU; OpenAI `seed` lacked `MAX_SAFE_INTEGER` cap; Rust Cloud Run check omitted hosted `APP_URL` patterns. | Medium–High | Fixed | Mapped `SyntaxError`, redirects, and upstream transport failures to `502` and timeouts to `504` across Node and Rust; added `AbortController` timeout on Gemini embeddings; switched all three caches to true LRU; bounded OpenAI `seed`; aligned Rust Cloud Run hostname checks safely. |
| CSS comment obfuscation bypass | `src/core/safeHtml.ts` | 311–321, 838–845 | Inline styles did not strip CSS comments before checking blocked functions (`url/*bypass*/(...)`), and HUD CSS only ran one comment-stripping pass. | High | Fixed | Added bounded iterative CSS comment stripping and rejected leftover `/*`/`*/` tokens in both `sanitizeInlineStyle` and `parseScopedHudCss`. |
| Visual Novel backdrop SVG data URI & external-media gap | `src/core/vnExpressions.ts`, `src/components/VnStageBar.tsx`, `src/components/ChatView.tsx` | 72–145 | `resolveBackdropStyle` allowed `data:image/svg+xml` and ignored `forbidExternalMedia`, and `detectMoodFromText` recompiled regexes on every call. | High | Fixed | Validated backdrops with `sanitizeMediaUrl` + strict `idb-asset://` pattern, threaded `forbidExternalMedia` from `ChatView` through `VnStageBar`, and precompiled mood regexes once. |
| STScript quoted operators, deep negation, & exponential string growth | `src/core/stScript.ts` | 412–530, 645–885 | `evaluateCondition` split `||`/`&&`/` contains ` inside quotes and had no depth guard; repeated `/addvar`, `/replace`, `/regex`, or `/join` could grow strings exponentially. | High | Fixed | Implemented quote-aware operator scanning, added a 24-level condition depth cap, and enforced a 32 KB string cap across interpolation, variables, and string transforms. |
| Service worker caching heavy ML/WASM assets | `public/sw.js` | 1, 136–143, 270, 394, 410–446 | Runtime fetches of `.wasm`/`.onnx`/worker chunks matched `/assets/*` and filled shell cache; `trimMediaCache` checked entries sequentially; `cache.put` ran on non-200 `ok` responses; fallback cache version lagged at `v0.1.1-beta`. | High | Fixed | Mirrored Vite's ML/WASM/worker exclusions plus `.wasm`/`.onnx`/`.map`, parallelized `trimMediaCache`, required `resp.status === 200` before caching, and updated fallback cache name to `stable-shell-v0.1.2-alpha`. |
| Speech stop aborting active voice downloads & pinned mobile RAM | `src/services/audioService.ts`, `src/workers/ttsWorker.ts` | various | `stopAllSpeech()` sent bare `{ type: 'cancel' }`, aborting active Kokoro/Piper downloads; loaded models stayed pinned in RAM forever; asset fetches lacked URL/size caps; old Piper sessions weren't released on refresh; errored workers weren't terminated. | Critical / High | Fixed | Split `{ type: 'cancel_synth' }` from download cancellation, added 90-second idle auto-unload (`dispose()`/`release()`) plus `{ type: 'unload' }`, enforced HTTPS + 250 MB download caps, clamped synth text to 4096 chars, bounded `cancelledSynthIds` (256), released old Piper sessions, and called `terminate()` on worker error. |
| BPE tokenizer main-thread blocking, FIFO cache, & unbounded fetch | `src/core/bpeTokenizer.ts`, `src/core/workerProtocol.ts`, `src/workers/stableWorker.ts`, `src/services/workerClient.ts` | various | Large `.tiktoken` parsing ran on the UI thread, chunk cache used FIFO eviction, and tokenizer fetches had no HTTPS or byte-size limit. | Medium–High | Fixed | Added `parse-tiktoken-table` and `count-bpe-tokens` worker tasks with fallback, switched `CHUNK_TOKEN_CACHE` to true LRU, and enforced HTTPS + 16 MB download cap with reader cancellation. |

### Safeguards Verified

| Area | File | How It's Protected |
|---|---|---|
| Dependencies | `package.json`, `bun.lock` | `bun audit` checked 262 packages and reported `0` known advisories. |
| Server bind & Host allowlist | `server.ts`, `rust-server/src/main.rs` | `rust-server` defaults to `127.0.0.1` locally and refuses non-loopback binds without `STABLE_ACCESS_TOKEN`; `server.ts` binds `0.0.0.0` for container compatibility while enforcing strict Host allowlist (loopback, `ALLOWED_HOSTS`, or exact Cloud Run `APP_URL` host) and same-origin checks (`403`) whenever `STABLE_ACCESS_TOKEN` is unset. |
| Upstream DNS pinning | `rust-server/src/main.rs`, `server.ts` | Trailing dots and IPv6 zones are stripped directly from parsed URLs before DNS resolution and pinned lookup caching; redirects are blocked (`3xx` rejected). |
| Safe rendering & imports | `src/core/safeHtml.ts`, `src/core/importValidation.ts`, `src/core/loreScript.ts` | Zero `dangerouslySetInnerHTML`, `innerHTML`, `eval`, or `new Function` sinks; Creator's Notes and HTML cards compile via AST to React nodes; `.stbl` asset magic-byte checks reject mislabeled SVG/HTML payloads; `loreScript` executes inside a bounded AST interpreter. |
| Rust server source review | `rust-server/src/main.rs` | Confirmed trailing-dot fix, test-only loopback gating (`#[cfg(not(test))]` always returns `false`), `is_known_json_mutating_api_path` Anthropic parity, and `as_chunks` clippy cleanup. *(Note: `cargo` / `rustc` are not installed in this container, so run `cd rust-server && cargo test` locally.)* |

---

## PoC Verification

### 1. Multi-Tab Lease Self-Lockout & Self-Echo Suppression

#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-tab session lock race & BroadcastChannel self-echo |
| Impact | High |
| Affected File | `src/services/crossTabSync.ts:33`, `src/App.tsx:331` |
| Test Scenario | Open Tab 1 and Tab 2, trigger double-clicks / takeover handoff, and verify `isRemoteCrossTabMessage` ignores same-tab `senderId` events. |

#### How It Was Fixed
Every posted BroadcastChannel event now includes a unique per-tab `senderId`, and listeners discard events matching the current tab. `activateTabSession` deduplicates concurrent calls via `activationInFlightRef` and waits for `pendingReleaseRef` before requesting the Web Lock, while `inert` locks out background keyboard focus and callbacks during standby.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Tab 2 broadcasts `TAKEOVER_REQUEST` with its `senderId`. | Tab 2's own listener drops it at `isRemoteCrossTabMessage`. |
| 2 | Tab 1 receives the event, aborts active streams, flushes IndexedDB, releases the lease via `releaseActiveLeaseTracked`, and sends `ACTIVE_TAB_RELEASED`. | Clean single handoff with zero race. |
| 3 | Tab 2 receives `ACTIVE_TAB_RELEASED` while any fallback timer or double-click hits `activateTabSession`. | `activationInFlightRef` reuses the single acquisition attempt; Tab 2 never sees `acquired: false` against its own lock. |

#### Conclusion
**Fix Verified** — Concurrent activations and same-tab broadcasts can no longer falsely lock a tab out or display self-triggered sync warnings.

### 2. Repeated Optional-Group Regex Backtracking

#### Summary
| Field | Value |
|---|---|
| Issue Type | Regular-expression denial of service |
| Impact | High |
| Affected File | `src/core/prose.ts:79` |
| Test Scenario | `((a?)){25}$`, `(a?b?){25}$`, `((?:[a-z]?){25})z`, `((a?){10})((a?){10})x`, `(?=(a?)+)b`, `a+a+a+a+b`, `([^\u0000]*)([^\u0000]*)([^\u0000]*)x` |

#### How It Was Fixed
`analyzeRegexSequence` now tracks `hasAnyQuantifier` (including `?` and `{0,1}`), rejects any group repeated `>= 2` times if it contains an inner quantifier, caps consecutive repeated atoms at `< 3`, and treats negated-null classes as wildcards.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Pattern enters `isSafeRegexPattern` -> `analyzeRegexSequence`. | Syntax validated first. |
| 2 | Inner `(a?)` sets `hasAnyQuantifier = true`; outer `{25}` sees `q.repeatsMany === true` with `groupInner.hasAnyQuantifier === true`. | Returns `{ unsafe: true }`. |
| 3 | Caller skips compiling the unsafe pattern. | **Handled Safely** |

#### Conclusion
**Fix Verified** — All tested backtracking bypasses are rejected immediately while normal studio patterns continue to pass.

### 3. CSS `image-set` & `cross-fade` Privacy Filter Bypasses

#### Summary
| Field | Value |
|---|---|
| Issue Type | External media filter bypass |
| Impact | Medium |
| Affected File | `src/services/storage.ts:511` |
| Test Scenario | `-moz-image-set("https://evil.com/a.png" 1x)`, `cross-fade(url(https://evil.com/a.png), url(/ok.png), 50%)`, `image-set("evil.example/x.png" 1x)`, `image-set(var(--x) 1x)` |

#### How It Was Fixed
`sanitizeCssImageSetCalls` now matches `-moz-image-set`, `-webkit-image-set`, `cross-fade`, `-webkit-cross-fade`, `-moz-cross-fade`, and `image`, rejects `var()` inside those functions, and validates all quoted string literals (except `type()` hints) with `isAllowedCssUrlValue`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | CSS passes through `decodeCssEscapes`, `stripCssAtImports`, and `stripUnsafeFontFaceBlocks`. | Comments and hex escapes normalized. |
| 2 | `sanitizeCssImageSetCalls` matches `-moz-image-set(` / `cross-fade(` / `image-set(`. | `hasUnsafeBareStringInImageSet` or `sanitizeCssUrlCalls` flags the unsafe target. |
| 3 | Entire call is replaced with `none`. | **Handled Safely** |

#### Conclusion
**Fix Verified** — External trackers and custom-property URLs inside CSS image functions are neutralized while valid local `/assets/...` and safe raster `data:` values remain intact.

### 4. Server Host/Loopback Validation & Asset 404 Parity

#### Summary
| Field | Value |
|---|---|
| Issue Type | Input validation & static asset routing parity |
| Impact | Low |
| Affected File | `server.ts:65, 317, 709, 1414` |
| Test Scenario | `Host: 127.999.999.999:3000`, `baseUrl: "https://api.example.com/v1/model:0"`, `Origin: http://localhost.:3000` with `Host: localhost:3000`, `GET /assets/missing.js` (prod) |

#### How It Was Fixed
Switched IPv4 loopback validation to `net.isIPv4`, anchored the port-0 check to the URL authority only, stripped trailing dots in `isSameOriginRequest`, and added `app.all('/assets/*', 404)` in production mode.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Malformed `127.999.999.999` enters `isLoopbackHost`. | `net.isIPv4` returns `false`; rejected with `403`. |
| 2 | Missing production asset enters Express static middleware. | Falls through to `app.all('/assets/*', ...)` and returns `404`. |

#### Conclusion
**Fix Verified** — Node server validation and static routing now match the Rust server consistently.

### 5. CSS Quote-Across-Newline & Escape-Desync Privacy Filter Bypass (v0.6.6 Audit)

#### Summary
| Field | Value |
|---|---|
| Issue Type | External media privacy filter bypass |
| Impact | High |
| Affected File | `src/services/storage.ts:349-690` |
| Test Scenario | Unclosed `"`/`'` followed by `\n`, `\r`, `\f`, `\\\\\n`, `\\\n`, or `\22` preceding `@import`, `@font-face`, and `url(https://attacker.example/...)`. |

#### How It Was Fixed
Added shared `isCssNewline` and `advanceCssStringEscape` helpers across all six CSS scanners so unescaped CR/LF/FF terminates quoted strings just like browser CSS Syntax Level 3 parsing, and preserved quote/backslash parity inside `decodeCssEscapes`.

#### Conclusion
**Fix Verified** — Regression test confirms zero `attacker.example` URLs survive sanitization while valid local `/assets/...` rules stay intact.

### 6. Optional-Token Chain Regex Backtracking (v0.6.6 Audit)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Exponential regex backtracking |
| Impact | High |
| Affected File | `src/core/prose.ts:90-405` |
| Test Scenario | `"a?".repeat(24) + "a{24}"`, `"a{0,1}".repeat(12) + "a{12}"`, `"(?:a)?".repeat(10) + "a{10}"` |

#### How It Was Fixed
Tracked optional quantifiers in `readRegexQuantifier` and rejected branches with `>= 8` consecutive or `>= 12` total optional atoms inside `analyzeRegexSequence`.

#### Conclusion
**Fix Verified** — Regression tests confirm all optional-chain backtracking shapes are rejected immediately while normal prose cleanup regexes remain allowed.

### 7. Backend Proxy Parity, SW Cache Races, and Validation Bounds (v0.6.6 Audit)

#### Summary
| Field | Value |
|---|---|
| Affected Files | `server.ts`, `rust-server/src/main.rs`, `public/sw.js`, `src/services/pwaMediaCache.ts`, `src/core/cardV2.ts`, `src/core/lorebook.ts`, `src/core/importValidation.ts`, `src/core/stbl.ts`, `src/core/loreScript.ts`, `src/services/assetStore.ts`, `src/services/idbStore.ts`, `src/components/BackupStatsModal.tsx` |

#### Conclusion
**Fix Verified** — TypeScript regression tests cover finite bounds, `customCss` limits, and `loreScript` unterminated comments. Rust unit tests were added for `authorization` redaction and Cloud Run HTTPS same-origin fallback (`cargo`/`rustc` are not installed in this container; run `cd rust-server && cargo test` locally).

### 8. `localStorage` Fallback Secret Scrubbing

#### Summary
| Field | Value |
|---|---|
| Issue Type | Sensitive credentials written to unencrypted `localStorage` fallback |
| Impact | Medium |
| Affected File | `src/services/storage.ts:1406`, `src/services/idbStore.ts:2216` |
| Test Scenario | Call `saveStoreState(state)` with populated `secrets`, `backendConfig.openaiCompat.apiKey`, and `secretId` fields under a mocked `localStorage`. |

#### How It Was Fixed
`saveStoreState` now passes the state snapshot through `stripSecretsFromPayload` before JSON serialization so API keys and secret vault entries are never written to `localStorage`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `runPersistStoreState` hits `!hasIndexedDB()` fallback and invokes `saveStoreState(state)`. | Fallback path executes. |
| 2 | `saveStoreState` calls `stripSecretsFromPayload(state)`. | `secrets` is cleared to `[]`; inline `apiKey`, `secretId`, and `geminiSecretId` fields are wiped. |
| 3 | Scrubbed payload is written to `localStorage`. | Zero secret material reaches `localStorage`. |

#### Conclusion
**Fix Verified** — Regression test in `src/core/engines.test.ts` confirms zero secret values or IDs appear in serialized `localStorage`.

### 9. Prototype-Key & Inherited Property Isolation in Chat Variables

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unchecked object property lookup / assignment on variable maps |
| Impact | Low–Medium |
| Affected File | `src/core/coreUtils.ts:78`, `src/core/macros.ts:89`, `src/core/slashCommands.ts:100`, `src/core/promptBuilder.ts:259`, `src/services/storage.ts:1058`, `src/App.tsx:1900` |
| Test Scenario | Evaluate `{{getvar::constructor}}`, `{{getvar::toString}}`, `{{setvar::__proto__::polluted}}`, `/getvar constructor`, and `/setvar __proto__ bad`. |

#### How It Was Fixed
Exported `isUnsafeObjectKey`, `safeGetOwnString`, and `cloneSafeStringRecord` from `src/core/coreUtils.ts` and applied own-property checks and unsafe-key filtering (`__proto__`, `constructor`, `prototype`) across every read/write path.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Macro `{{getvar::constructor}}` enters `resolveMacros`. | `safeGetOwnString` sees `UNSAFE_OBJECT_KEYS` and returns `undefined` -> `''`. |
| 2 | Macro `{{setvar::__proto__::polluted}}` or `/setvar __proto__ bad` executes. | `isUnsafeObjectKey` drops the write and `parseSetVarArgs` returns `null`. |

#### Conclusion
**Fix Verified** — Regression test in `src/core/engines.test.ts` confirms inherited properties return empty strings and prototype keys are rejected.

### 10. Compressed PNG `iTXt` Decompression Cancellation Handling

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unhandled promise rejection on early stream cancellation |
| Impact | Low |
| Affected File | `src/core/cardV2.ts:546` |

#### How It Was Fixed
Added `.catch(() => {})` on the background `writer.write(copy).then(() => writer.close())` chain inside `decodeItxtChunkAsync` so aborting oversized or corrupt chunks cleanly propagates only the validation error.

#### Conclusion
**Fix Verified** — Async PNG `iTXt` decompression tests pass cleanly without unhandled rejections.

### 11. Cloud Run `*.run.app` Host Allowlist & Anthropic Mutating Route Parity

#### Summary
| Field | Value |
|---|---|
| Issue Type | Permissive Host allowlist fallback & middleware parity |
| Impact | Medium |
| Affected File | `server.ts:34-69, 120-130, 1095-1122`, `rust-server/src/main.rs:1540-1550` |
| Test Scenario | Send `Host: arbitrary-tenant.run.app` when `APP_URL` is unset/non-Cloud-Run, and send `Host: other-tenant.europe-west2.run.app` when `APP_URL=https://ais-dev-abc123.europe-west2.run.app`. |

#### How It Was Fixed
Moved `isCloudRunEnv()` and `getCloudRunAllowedHostnames()` into helper functions used by `isAllowedRequestHost` and `isSameOriginRequest`, gating `.run.app` acceptance strictly on Cloud Run mode and rejecting non-matching `.run.app` hosts whenever `APP_URL` is configured. Removed the `.run.app` exemption on HTTPS origins when `TRUST_PROXY` is disabled, and added `/api/test/anthropic` and `/api/chat/anthropic` to Rust `is_known_json_mutating_api_path`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Non-Cloud-Run request arrives with `Host: arbitrary-tenant.run.app` (`STABLE_ACCESS_TOKEN` unset). | `isCloudRunEnv()` returns `false`; request rejected with `403`. |
| 2 | Request arrives with `APP_URL=https://ais-dev-abc123.europe-west2.run.app` and `Host: other-tenant.europe-west2.run.app`. | `cloudRunAllowed.has(...)` is `false`; request rejected with `403` while matching `ais-dev-*` / `ais-pre-*` returns `200`. |

#### Conclusion
**Fix Verified** — HTTP integration regression test in `server.test.ts` confirms exact Cloud Run host allowlist parity between Express and Rust.

### 12. Card Gallery `idb-asset://` Reference Handling & Lightbox Hardening

#### Summary
| Field | Value |
|---|---|
| Issue Type | Asset reference prefix mismatch & cross-origin anchor attributes |
| Impact | Low–Medium |
| Affected File | `src/core/media.ts:347-416`, `src/components/CardGalleryModal.tsx:1-62, 207-218` |
| Test Scenario | Card with `avatar: "idb-asset://..."`, inline `idb-asset://` & `https://` images, traversal `idb-asset://../../etc/passwd`, legacy `asset:broken`, `javascript:alert(1)`, and `data:image/svg+xml`. |

#### How It Was Fixed
Extracted `collectCardImages` into `src/core/media.ts`, validating `idb-asset://` references via `isValidFontAssetRef` while dropping unapproved schemes/traversal paths and blocking external URLs when `forbidExternalMedia` is true. Added `target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"` on external lightbox download anchors in `CardGalleryModal.tsx`.

#### Conclusion
**Fix Verified** — Unit regression test in `src/core/engines.test.ts` verifies valid `idb-asset://` refs resolve, unsafe/traversal refs are dropped, and external media respects `forbidExternalMedia`.

---

### 13. Full-Stack Hardening Pass (Experiences Release)

#### Summary
| Field | Value |
|---|---|
| Affected Files | `server/security.ts`, `server/http.ts`, `server/providers.ts`, `server/audio.ts`, `server/embeddings.ts`, `src/services/storage/cssPrivacy.ts`, `src/services/idbStore.ts`, `src/App.tsx`, `src/components/ChatView.tsx`, `src/components/StreamingMessageBody.tsx`, `src/components/ProseText.tsx`, `src/components/chat/MessageRow.tsx` |
| Regression Tests | `src/core/experiencesAndAudit.test.ts` (268/268 total tests passing) |

#### Conclusion
**Fix Verified** — Removed the blanket Cloud Run `*.run.app` wildcard fallback, fixed multiline CSS `@import` stripping, serialized IndexedDB page backfill under the exclusive write lock, cleared upstream keep-alive timeouts after response headers with proper `504`/`502`/`400` status mapping, and synced the root `dark` class with the active theme.

---

### Full-Stack `v0.1.2-alpha` Hill-Climbing Audit & Regression Verification

#### Summary
| Field | Value |
|---|---|
| Affected Files | `server.ts`, `server/{http,gemini,embeddings,providers}.ts`, `rust-server/src/{config,main,gemini,providers,embeddings,audio,security,tests}.rs`, `public/sw.js`, `src/core/{safeHtml,vnExpressions,stScript,bpeTokenizer,workerProtocol}.ts`, `src/workers/{ttsWorker,stableWorker}.ts`, `src/services/{audioService,workerClient}.ts`, `src/components/{VnStageBar,ChatView}.tsx` |
| Regression Tests | `server.test.ts` + `src/core/deepAuditFixes.test.ts` (**308/308 total JS/TS tests passing**); Rust tests added in `rust-server/src/tests.rs` (run `cd rust-server && cargo test` locally) |

#### Step-by-Step Verification Trace
| Check | Test Scenario | Outcome |
|---|---|---|
| Node CSP & Body Budget | `GET /api/health` header check + 4 chunked `POST /api/chat/gemini` requests + `SyntaxError` passed to `classifyProxyErrorStatus` | CSP pins `@huggingface/transformers@3.8.1/dist/`, malformed upstream JSON returns `502`, chunked body reservations release right after parse (zero `503` exhaustion). |
| CSS Comment Bypass | `background: url/*bypass*/(https://tracker.invalid/px)`, nested `u/*a/*b*/c*/rl(...)`, and unclosed `/*` | All blocked from both inline styles and scoped HUD CSS. |
| VN Backdrop Hardening | `data:image/svg+xml;base64,...`, `idb-asset://../evil`, external URL with `forbidExternalMedia: true` | SVG data URI and bad `idb-asset://` rejected; external backdrop suppressed when external media is forbidden. |
| STScript Safety | Quoted `||` / `&&` / ` contains `, 200-level `!` prefix, and `/times 40 {: /addvar x {{var::x}} :}` | Quoted literals compare accurately, deep negation exits cleanly without overflowing, and exponential doubling aborts at 32 KB. |
| Service Worker Exclusions | Static verification of `public/sw.js` | ML/WASM/worker bundles and `.wasm`/`.onnx`/`.map` excluded from shell cache; `trimMediaCache` parallelized; caching requires `status === 200`. |
| TTS Cancel & Idle Unload | Static & worker-protocol checks of `audioService.ts` + `ttsWorker.ts` | `stopAllSpeech()` sends `cancel_synth` (preserving active downloads); 90s idle unload disposes/releases in-memory models while keeping cached packs. |
| Tokenizer Limits & Worker Offload | Mocked `32 MB` `content-length` response to `downloadTokenizerFamily('cl100k')` | Download rejected cleanly before reading body; parsing offloads to `stableWorker` with safe fallback. |

#### Conclusion
**Fix Verified** — All 308 JS/TS tests pass (`0` failures), production CSP is tightened in both Node and Rust, heavy ML/WASM assets stay outside the shell cache, and TTS stop/download interference and mobile idle RAM retention are resolved. *(Note: `cargo` is not installed in this container; run `cd rust-server && cargo test` locally.)*

---

## Verified Runtime & Benchmark Snapshot (`scripts/bench.ts` & `dist/`)

- Streaming micro-benchmark (18 paragraphs with `/gm` line-anchored display rule, 60 frames): **1.812 ms → 0.210 ms** (**8.62× faster**)
- `Lorebook scan (1000 entries, 32KB, recursive)`: **11.11 ms → 10.39 ms** (p95 **17.94 ms → 15.54 ms**)
- `Prompt assembly + KV-cache (500 turns)`: **8.90 ms → 9.28 ms**
- `Hybrid Memory Recall cold`: **8.64 ms → 10.16 ms** | `warm slab`: **0.244 ms → 0.249 ms**
- `STBL v3 encode (267,391 B)`: **6.08 ms → 6.74 ms** | `decode + CRC-32C`: **7.21 ms → 11.69 ms**
- `WorkspaceStore slice update (1000 mutations)`: **1.64 ms → 2.01 ms**
- `SSE line framing (2000 events, split)`: **1.50 ms → 1.44 ms** | `byte-scan`: **2.76 ms → 1.77 ms** | `cursor-indexOf`: **1.02 ms → 1.42 ms**
- Bundle sizes (gzip): `index.js` **54.40 → 55.18 kB** (+0.78 kB), `ChatView.js` **56.44 → 56.72 kB** (+0.28 kB), `SettingsView.js` **19.49 → 19.89 kB** (+0.40 kB), lazy `ThemePickerModal.js` **5.23 → 9.50 kB** (+4.27 kB)

---

### 14. Deep Multi-Layer Audit & Performance Turbocharge

#### Summary
| Field | Value |
|---|---|
| Affected Layers | Frontend & Web Worker, Express/Node server, Rust/Axum parity server |
| Compatibility | Full Character Card V2 and Tack Room compatibility preserved |
| Regression Tests | `npx tsx --test server.test.ts server.embeddings.test.ts src/core/*.test.ts` (**286 / 286 passing**, 0 failures, ~4.66s) |

#### Security & Reliability Fixes Trace
| # | Issue | Layer & File | What Was Happening | Fix Applied |
|---|---|---|---|---|
| 1 | Cross-tenant Cloud Run host fallback | `rust-server/src/security.rs` | When `APP_URL` was unset on Cloud Run, `is_allowed_cloud_run_hostname` fell back to accepting any `*.run.app` hostname (unlike the Node server). | Removed the wildcard `*.run.app` fallback so only explicitly configured hosts or loopback origins pass. Updated `same_origin_cloud_run_https_fallback` test and added unit coverage. |
| 2 | Chunked request memory reservation cap | `rust-server/src/security.rs` | Requests omitting `Content-Length` reserved only `min(route_limit, 1 MiB)` instead of the full route cap (up to 32 MiB on vault push). | Added `resolve_body_reserve_bytes` reserving the full `route_limit` when `Content-Length` is absent, matching Node parity. |
| 3 | Vault symlink following | `server/vault.ts`, `rust-server/src/vault.rs` | Both servers checked vault snapshot and metadata files via `stat` / `metadata`, which follow symbolic links. | Switched Node to `lstat` + symlink rejection + `realpath` containment check inside `vaultBaseDir`; switched Rust to `symlink_metadata` + symlink rejection on snapshot and meta lookups. |
| 4 | Module discovery canonical containment | `rust-server/src/blueprint.rs` | `list_modules` verified `symlink_metadata` per file without re-checking that the canonicalized path remained under `real_base`. | Added `canonicalize` + `starts_with(&real_base)` check before queuing any discovered module manifest. |
| 5 | Permissive audio base64 data-URI stripping | `rust-server/src/audio.rs` | `decode_base64_capped` stripped `;base64,` from any string (even without a `data:` prefix) and accepted URL-safe `-`/`_` characters. | Matched Node `server/audio.ts` strictly: require a case-insensitive `data:` prefix before stripping `;base64,` and allow standard base64 alphabet only. |
| 6 | Redirect rejection, cursor cycles & SSE stop parity | `rust-server/src/providers.rs`, `rust-server/src/gemini.rs`, `server/providers.ts` | Rust Anthropic/Gemini routes missed explicit 3xx redirect errors, model pagination lacked repeated-cursor guards, and Rust Anthropic SSE waited on idle timeout after `message_stop`. | Added explicit `502` redirect rejections, stopped pagination on repeated cursors in both Node and Rust, and flushed usage + `done` immediately on `message_stop`. |
| 7 | Stale neural embeddings in worker slab sync | `src/core/slabSync.ts` | `ThreadSlabSyncMirror.buildPatch` omitted `neuralVec` and `neuralModel` from its cache comparison and emitted signature, leaving worker neural recall stale after embedding updates. | Tracked and compared both `neuralVec` and `neuralModel` in `CachedDigestSig` and `buildPatch` to match `computeDigestSyncSignature`. |
| 8 | CSS `image-set()` `type()` boundary & form-feed `@import` | `src/services/storage/cssPrivacy.ts` | `/type\s*\($/i` matched spoofed prefixes like `mytype("https://...")`, and `@import` newline scanning missed `\f` form-feed characters. Also reduced cache cap from 64 to 24 entries. | Anchored identifier boundary (`(?:^|[^a-zA-Z0-9_-])type\s*\($`) and unified newline checks with `isCssNewline`. |
| 9 | Markdown preprocessing across raw HTML blocks | `src/core/safeHtml.ts` | `textarea`, `title`, `frameset`, `portal`, and `fencedframe` were dropped by `DOMParser` but not split out before markdown preprocessing. | Added those tags to `dropBlockRe` so markdown transforms cannot cross their boundaries before inert stripping. |
| 10 | LoreScript literal heap & param guards | `src/core/loreScript.ts` | Array and object literals inside loops didn't charge heap budget, and function parameter binding didn't re-verify `isSafeKey`. | Charged heap units for array/object literal allocations and checked `isSafeKey(param)` during closure binding. |

#### Performance Turbocharge Metrics
- **Zero-Copy Worker & Store Optimizations**:
  - Upgraded `collectTransferables` (`src/core/workerProtocol.ts`) to accept arrays of `Uint8Array`s with unique full-buffer `ArrayBuffer` deduplication and used it in `stableWorker.ts`.
  - Replaced synchronous `JSON.stringify(record).length` inside `shouldOffloadCompress` (`src/services/workerClient.ts`) with a bounded O(N) structural size estimator (`estimateApproxBytes`) that stops as soon as the 8 KiB offload threshold is reached.
  - Reused existing `threadById` and `characterById` Maps inside `workspaceStore.ts` `diffIds`, removing an O(N) Map rebuild on every thread/character transition.
  - Guarded `idle_duration` regex checks in `ChatView.tsx` with a fast `includes('{')` pre-check so normal prose rows skip regex matching during renders and idle prewarming.
- **Code-Splitting Improvements (`dist/assets/` raw sizes)**:
  - `BackupStatsModal`: **101 kB → 46.17 kB (10.43 kB gz)** (**−54%**) by lazy-loading `StblInspectorModal` (24.88 kB), `SyncVaultPanel` (22.90 kB), and `OptimizationConfirmModal` (12.23 kB)
  - `ConnectionsView`: **93 kB → 77.29 kB (15.66 kB gz)** (**−17%**) by lazy-loading `SecretsModal` (17.94 kB)
  - `SettingsView`: **76 kB → 70.33 kB (13.38 kB gz)** (**−8%**) by lazy-loading `RustBlueprintPanel` (8.04 kB)
  - Full production build: **851 ms** (with Brotli + Gzip sidecars verified)

#### Blast-Radius Matrix
| Layer | Change | Blast Radius | Verification |
|---|---|---|---|
| Rust HTTP security | Strict Cloud Run host allowlist + full chunked reserve | `/api/*` admission guard & Host/Origin validation | Updated & added unit tests in `rust-server/src/tests.rs` (verify locally with `cargo test`) |
| Node + Rust vault | Reject symlinks + canonical base containment | `/api/vault/status`, `/api/vault/push`, `/api/vault/pull` | `server.test.ts` vault suites pass (all 15/15) |
| Rust blueprints | Canonical path containment in `list_modules` | `/api/modules` | `module_discovery_scans_valid_json_and_skips_invalid_files` |
| Rust audio | Strict `data:` prefix & standard base64 alphabet | `/api/audio/transcriptions` | `decode_base64_capped_requires_data_prefix_and_standard_alphabet` |
| Node + Rust proxies | Explicit 3xx errors, cursor cycle break, `message_stop` flush | Anthropic & Gemini model/chat routes | `server.test.ts` + Rust compile/test locally |
| Worker slab mirror | Track `neuralVec` and `neuralModel` in `buildPatch` | Hybrid/Neural recall worker freshness | `experiencesAndAudit.test.ts` (`ThreadSlabSyncMirror detects neuralVec and neuralModel updates`) |
| CSS privacy & safe HTML | `type()` boundary, `\f` newline, raw HTML block split | Custom CSS & Creator's Notes rendering | `experiencesAndAudit.test.ts` |
| LoreScript sandbox | Literal heap charges + param key guard | Tack Room & Lorebook scripts | Full `tackRoom*.test.ts` + `engines.test.ts` pass |
| Worker & Store perf | Batch `collectTransferables`, bounded estimator, Map reuse | Offload checks, STBL worker decode, state updates | `experiencesAndAudit.test.ts` + full test suite |
| Bundle splitting | Lazy-load 5 secondary modals/panels | Backup, Connections, Settings open latency | Full `npm run build` + `tsc --noEmit` |

#### Local Rust Verification Commands
`cargo` and `rustc` are not installed in this container, so run the following locally on your machine to compile and verify all Rust patches:
```bash
cd rust-server
cargo test
cargo build --release
```

---

### 15. `v0.1.1` Release Graduation, Boot Decoupling & Pinned Roadmap

#### Release Graduation (`v0.1.1-beta` → `v0.1.1`)
- Updated canonical release metadata and runtime version reporting across `package.json`, `vite.config.ts`, `server/config.ts`, `server.test.ts`, `src/components/SettingsView.tsx`, `src/components/ExtrasWhiteboard.tsx`, `README.md`, `rust-server/Cargo.toml`, and `rust-server/README.md`.

#### Boot-Path & Runtime Optimizations
- **Extracted Lightweight Primitives**: Split `CHAT_LOREBOOK_MODE_ORDER`, `GLOBAL_DEFAULT_BOOK_ID`, `normalizeChatLorebookMode`, `getNextChatLorebookMode`, and `resolveThreadLorebooks` into `src/core/lorebookLite.ts`, and moved `getPureTurnCached` + `estimateMessageTokensCached` into `src/core/tokenEstimator.ts` (with full re-exports preserved on `lorebook.ts` and `promptBuilder.ts`).
- **Lazy-Loaded Chat & Generation Engines in `src/App.tsx`**: Converted `promptBuilder.ts`, `services/storage/streamingClient.ts`, `slashCommands.ts`, and `audioCues.ts` to cached dynamic imports with background prewarm when opening a chat or switching to Lorebooks, and switched `App.tsx` storage imports to direct sub-modules (`themes`, `normalization`, `shared`, `cssPrivacy`).
- **Isolating Heavy Lazy Chunks (`vite.config.ts`)**: Added `manualChunks` isolation for `streamingClient.ts` (`16.26 kB`, `5.08 kB` gzip) and `storage-core`, keeping `promptBuilder` (`30.43 kB`), `memoryRecall` (`29.49 kB`), `lorebook` (`28.17 kB`), `stbl` (`41.66 kB`), `cardV2` (`16.93 kB`), and `slashCommands` (`2.91 kB`) completely out of initial boot preloads (`<link rel="modulepreload">`).
- **Hot-Path Micro-Optimizations**:
  - `src/core/prose.ts`: Added early fast-path in `stripHiddenTags` when `!raw.includes('<') && !raw.includes('~~~')`, bypassing fenced-code splitting and HTML/tilde tag regex passes on plain prose.
  - `src/core/promptBuilder.ts`: Aligned `computeMaxLoreWindow` default scan-depth fallback (`12`) with `scanLorebooks` and skipped extracting active swipe text (`getActiveMessageText` + `splitReasoning`) for messages strictly older than the max lore/sticky/cooldown window while preserving exact array indices.
  - `src/components/CharactersView.tsx` & `src/core/personas.ts`: Hoisted shared `Intl.Collator` instances (`TITLE_COLLATOR`, `TAG_COLLATOR`, `PERSONA_COLLATOR`) and reused `memberCards` / `leadChar` in `CharactersView` room title resolution instead of linearly rescanning all characters.
  - `src/components/ChatView.tsx`: Hoisted `IDLE_DURATION_MACRO_RE` outside `renderRow`.

#### Pinned Brainstorming Roadmap (`v0.1.1+`)
1. **Leaner Cold-Start Worker & Shared Core Separation**: Further separate light UI primitives from shared worker/runtime helpers (`workerProtocol` chunk) so cold initial paint downloads only roster UI + IndexedDB hydration.
2. **Incremental Binary Delta Sync (`DLT2`) over `/api/vault`**: Push/pull compact encrypted delta chunks over `/api/vault` instead of full workspace snapshots on repeat syncs.
3. **Zero-API Local Neural Recall (ONNX/WASM Embeddings in `stableWorker.ts`)**: Run small quantized embedding models strictly offline in `stableWorker.ts` when no external embedding endpoint is configured.
4. **Live Prompt, Lorebook & Regex Profiler**: Per-section timing breakdown, Aho-Corasick/regex hit timing, and exact token-budget flame view inside Prompt Inspector.
5. **Room/Character Sensory Profiles & Branch Diff/Merge (`ChatTreeCanvas`)**: Per-room/card ambience, soundscape, and visual atmosphere bindings paired with visual branch diffing and cherry-pick merging on `ChatTreeCanvas`.

#### SillyTavern Feature Parity & Remaining Gaps
- **Already At or Ahead of Parity**: Card V2/V3 PNG+JSON+`.stbl`, single-pass Aho-Corasick Lorebooks + recursive scanning + LoreScript sandbox, Prompt Manager + Instruct templates, KV-cache Anchor Sink + Stride Eviction, hybrid BM25 + Int8 vector Memory Slab (`SceneDigest` + PPR), Group chats (`natural`/`pooled`/`manual`/weights/mute), OOC side-chat, checkpoints & visual branch tree (`ChatTreeCanvas`), slash pipelines, 4-placement regex rules, 21 CSS layouts + dual themes + Saddle shells, Status HUD & Dice Engine, and optional zero-build/no-deps Rust server.
- **Remaining Gaps to Close vs SillyTavern**:
  1. **Exact Model Tokenizers (`tiktoken` / SentencePiece WASM)** instead of heuristic + EWMA calibration.
  2. **Visual Novel Expressions, Stage Backgrounds & Live2D/VRM** (multi-expression classifier & sprite overlays beyond Tack Room mood avatars).
  3. **Plugin / Extension Ecosystem & External RAG** (third-party extension API, Data Bank PDF/TXT document chunker, Chroma/Qdrant/LanceDB adapters, live web search, and built-in SD/ComfyUI image generation).
  4. **Full STscript & Native Sampler Parity** (nested `/if`/`/while`/`/ask` control flow, closure macros, DRY, Smoothing Factor, Mirostat, Dynamic Temperature).
  5. **Voice Pipeline & Auxiliary Extensions** (ElevenLabs/XTTS/Silero voice cloning, per-character auto-play TTS routing, hands-free VAD push-to-talk, and inline auto-translation).

---

### 16. Pinned `v0.1.2+` UI Revamp, Customize Chatbox Overhaul & Feature Spec

#### A. UI & Workflow Revamp
- **System → Character Handling**:
  - Merge `"Import Card Tags"` into **Tags Manager**.
  - Move **Regex** out of Extras into System above **Prompt Order**; clicking opens a dedicated Regex modal/window with live test sandbox.
- **Characters → Chatbox, Bubbles & Sidebar**:
  - **Chatbox burger menu**: Hide/remove the **Scratchpad** menu entry whenever Scratchpad is disabled (rather than showing it greyed out), and remove **Command Palette** (`Ctrl+K` / burger button / composer chrome — review shortcut retention vs. full removal).
  - **Chat bubble actions (mobile ergonomics)**: Keep only **Copy** and **Edit** visible inline; move remaining actions behind a right-aligned horizontal `...` dropdown in exact order: **Pin**, **Checkpoint**, **Add to Lorebook**, **Branch**.
  - **Sidebar → Chat Tree (`ChatTreeCanvas`)**: Stop counting alternative greetings (`messages[0].swipes.length - 1`) in the `"regens"` total.
- **Provider → Provider List**:
  - Move **Managed / Custom** to the top of the list, above **Cloud APIs**.
- **Settings & Extras Cleanup**:
  - Replace the **Extras tab** toggle with a clean popup modal trigger in Settings, using concise description: `"Stuff i dont know where to put yet"`.
  - Center the **icon-only navigation bar** tabs when icon-only mode is active.
  - Move `"Cache viewed external images offline"` into **Backup & Stats**.
  - Remove the standalone **Read-aloud (TTS)** toggle and couple it directly to **Voice & Audio** (enabled → Read-Aloud shown; disabled → hidden).
  - Move **Sidebar** and **Messages & Bubbles** controls out of Extras into **Customize Chatbox**, decluttered and restructured.
  - **Rust Server Blueprint**: Add an **Export all as `.zip`** button.

#### B. Customize Chatbox Studio (`1a` & `1b`) & Renderer Setting (`2`)
- **1a. Theme Color Dropdown & Custom Color Picker**:
  - Move **Accent Tint** into **Customize Chatbox**.
  - Selecting a Theme reveals an expandable palette showing its theme tokens (**Primary**, **Secondary**, **Tertiary/Surface**, etc.) for direct customization.
  - Build a custom cross-browser **ultra-charged color picker** (HSV/OKLCH square + hue/alpha sliders + hex input + custom saved swatches) so behavior and touch UX are consistent across mobile and desktop browsers.
- **1b. Dual-Window Split Modal + Avatars + Typography & Formatting Colors + Ultra Zen**:
  - Split **Customize Chatbox** into two stacked/docked panes: a **pinned upper preview window** (sample message bubble + avatar + prose formatting) remaining visible while scrolling through controls in the **lower window**.
  - Remove presets inside Customize Chatbox and consolidate:
    - **Avatars**: Remove `rounded`, `squircle`, `arch`, `diamond`, `hexagon`, and `octagon` shapes; keep **Square** and **Rectangle** paired with a continuous corner-rounding slider (sharp `0px` → soft/pill `full`).
    - **Fonts & Formatting Colors**: Keep all formatting color presets except `"Default"`, and add a **`+`** button per formatting role (`Narration`, `Dialogue`, `Actions`, `Bold`, `Code`, etc.) to save custom colors from the custom picker.
    - **Ultra Zen Mode** toggle moved inside Customize Chatbox.
- **2. Visible Messages per Chat (`chatWindowSize`)**:
  - Evaluate whether the Extras `"Visible messages per chat"` selector is redundant now that `computeTailChatWindow` + `computeSlidingChatWindow` virtualize long chats dynamically (`chatWindow.ts`).

#### C. Pinned Target Features (`v0.1.2+`)
1. **Exact Model Tokenizers** (real BPE/SentencePiece WASM/lazy vocab matching per model family instead of heuristic estimation alone).
2. **Visual Novel Expression** (expression sprites/layers mapped to character emotions/tags).
3. **Defer Third-Party Extension API & External RAG** (keep core light and zero-bloat for now).
4. **Full STscript (Turbocharged)** (real nested control flow, variables/closures, macros, zero-overhead pipeline).
5. **Smart Voice Pipeline + Opt-In Browser Neural TTS Worker** (*explicitly exclude* SAM-style formant synthesis).
   - **TTS Model Research Notes (In-Progress Evaluation)**:
     - **Piper** (VITS/ONNX): small voice packs, very fast on mobile CPU WASM, solid voices; flatter prosody.
     - **Kokoro** (82M StyleTTS2-derived ONNX/WebGPU): strong natural expressiveness & multi-voice quality in ~80–90 MB q8, great WebGPU/WASM candidate.
     - **Chatterbox** (Resemble AI): high emotional range & cloning potential, heavier runtime (better suited as a self-hosted server adapter than low-RAM mobile WASM).
     - **Qwen-3-TTS**: ruled out for in-browser worker due to model size.




## 17. `v0.1.2-alpha` — Phase 2 Features, Blast-Radius Matrix & Verification Snapshot

- **Canonical Version**: `0.1.2-alpha` / `v0.1.2-alpha` (synced across `package.json`, `vite.config.ts`, `server/config.ts`, `server.test.ts`, `SettingsView.tsx`, `ExtrasWhiteboard.tsx`, `rust-server/Cargo.toml`, `rust-server/README.md`, and `README.md`).
- **Deferred (by request)**: Third-party extension API & external RAG / Data Bank / Chroma/Qdrant.

### Blast-Radius Matrix

| Feature Area | Primary Modules Touched | Security / CSP / Size Boundary | Verified |
| --- | --- | --- | --- |
| Exact Model Tokenizers `(beta)` | `src/core/bpeTokenizer.ts`, `src/components/TokenizerCard.tsx`, `src/components/SystemView.tsx`, `src/components/ChatView.tsx` | Pure TypeScript BPE (zero WASM / zero `'wasm-unsafe-eval'`), compact offline starter merges, opt-in CacheStorage `.tiktoken` download, EWMA fallback | `bpeTokenizer` tests + build + `tsc` |
| Turbocharged STscript `(beta)` | `src/core/stScript.ts`, `src/core/slashCommands.ts`, `src/components/ScriptLibraryModal.tsx`, `src/components/ChatView.tsx`, `src/components/SystemView.tsx` | Zero `eval`/`new Function`, prototype-key rejection, `isSafeRegexPattern` guard, bounded steps (`2000`), loop cap (`250`), nesting cap (`12`), `/delay` cap (`5000ms`), full v0.1.1 slash pipe compatibility | `phase2Alpha` + legacy `engines.test.ts` slash pipe test |
| Visual Novel Expressions & Stage `(beta)` | `src/core/vnExpressions.ts`, `src/components/VnStageBar.tsx`, `src/components/CharacterEditorModal.tsx`, `src/components/ChatView.tsx`, `src/services/storage/normalization.ts` | `referrerPolicy="no-referrer"`, safe URL scheme filter (rejects `javascript:`), SVG/initial fallback, prototype-key sanitization on `expressions`, collapsible mobile-friendly strip | `phase2Alpha` + build + `tsc` |
| Smart Voice Pipeline & Neural TTS Worker `(beta)` | `src/core/voicePipeline.ts`, `src/workers/ttsWorker.ts`, `src/services/audioService.ts`, `server/config.ts`, `server.ts`, `server/audio.ts`, `rust-server/src/config.rs`, `rust-server/src/audio.rs`, `src/components/SettingsView.tsx`, `src/components/CharacterEditorModal.tsx`, `src/components/ChatView.tsx`, `src/services/toastStore.tsx` | Zero auto-download on load; opt-in local Kokoro (`kokoro-js` `q8` WASM) & Piper (`onnxruntime-web` + `phonemizer` WASM) synthesis in worker without server hosting; `'wasm-unsafe-eval'` + `blob:` worker CSP (no `'unsafe-eval'`); dynamic `rounded-xl` error toasts; unkeyed remote OpenAI TTS skip guard (`canAttemptOpenAiTts`); clean cascade fallback (`kokoro -> piper -> chatterbox -> openai -> browser`) | `phase2Alpha` + Node build + `tsc` (Rust: run `cd rust-server && cargo test` locally) |

### Hill-Climbing Verification Rounds
- **Round 1**: 298/300 tests pass; caught `VnStageBar` import path (`../services/assetStore`), `ChatView` handler name (`handleToggleSpeak`), `/echo` quote stripping, and legacy `/setvar` verbatim quote test.
- **Round 2**: 299/300 tests pass; `compile_applet` & `tsc --noEmit` green; caught `/getvar` notification guard mismatch with `engines.test.ts:7478`.
- **Round 3**: **300/300 tests passing** (`0` failures), `vite build && bun run build:server` succeeded, `tsc --noEmit` exited 0.
- **Round 4 (In-Browser Kokoro + Piper Runtime)**: **301/301 tests passing**, added `src/types/onnxruntime-web.d.ts`, real Kokoro + Piper ONNX WASM inference inside `ttsWorker.ts`, excluded ML chunks from `sw.js` precache, `vite build` & `tsc --noEmit` clean.
- **Rust Local Verification Reminder**: `cargo` is unavailable inside this container; run `cd rust-server && cargo test` locally to verify `PROD_CSP` (`'wasm-unsafe-eval'`) and optional `dialect`/`exaggeration` fields in `rust-server/src/config.rs` and `rust-server/src/audio.rs`.
