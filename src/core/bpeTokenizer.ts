/**
 * Pure-TypeScript, CSP-safe BPE tokenizer engine (zero WASM / zero eval).
 *
 * Balances ultra-light bundle size with high token-count accuracy:
 * - Instant offline boot with compact per-family starter merge tables
 * - Optional opt-in lazy download of full tiktoken-format `.tiktoken` BPE rank
 *   tables cached locally in CacheStorage (`stable-bpe-tokenizers-v1`)
 * - Graceful automatic fallback to starter BPE or EWMA-calibrated estimator
 *   when a full table is not yet downloaded or offline.
 */

import type { TokenizerFamilyPreference } from '../types/sable';
import { estimateTokensCalibrated } from './tokenEstimator';

export type TokenizerFamily = 'o200k' | 'cl100k' | 'llama3' | 'claude' | 'gemma';

export interface TokenizerCatalogEntry {
  family: TokenizerFamily;
  label: string;
  modelsHint: string;
  sizeLabel: string;
  approxBytes: number;
  url?: string;
  /** Ratio multiplier calibrated against family vocab efficiency when running starter BPE. */
  starterEfficiency: number;
}

export const TOKENIZER_CACHE_NAME = 'stable-bpe-tokenizers-v1';

export const TOKENIZER_CATALOG: Record<TokenizerFamily, TokenizerCatalogEntry> = {
  o200k: {
    family: 'o200k',
    label: 'OpenAI o200k_base',
    modelsHint: 'GPT-4o, GPT-4.1, o1, o3, o4-mini',
    sizeLabel: '~3.6 MB',
    approxBytes: 3_620_000,
    url: 'https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken',
    starterEfficiency: 0.96,
  },
  cl100k: {
    family: 'cl100k',
    label: 'OpenAI cl100k_base',
    modelsHint: 'GPT-4, GPT-3.5-Turbo, DeepSeek-compat',
    sizeLabel: '~1.7 MB',
    approxBytes: 1_680_000,
    url: 'https://openaipublic.blob.core.windows.net/encodings/cl100k_base.tiktoken',
    starterEfficiency: 1.0,
  },
  llama3: {
    family: 'llama3',
    label: 'Llama 3 / 3.3 / 4 (128k)',
    modelsHint: 'Llama 3.x, Hermes 3, Mistral-Nemo fallback',
    sizeLabel: 'Built-in + EWMA',
    approxBytes: 0,
    starterEfficiency: 0.98,
  },
  claude: {
    family: 'claude',
    label: 'Claude 3.5 / 4 / 4.x',
    modelsHint: 'Anthropic Claude Sonnet / Opus / Haiku',
    sizeLabel: 'Built-in + EWMA',
    approxBytes: 0,
    starterEfficiency: 1.02,
  },
  gemma: {
    family: 'gemma',
    label: 'Gemma / Gemini (256k)',
    modelsHint: 'Gemini 2.x / 3.x, Gemma 2 / 3',
    sizeLabel: 'Built-in + EWMA',
    approxBytes: 0,
    starterEfficiency: 0.95,
  },
};

export interface TokenizerCacheStatus {
  family: TokenizerFamily;
  hasDownloadableTable: boolean;
  cached: boolean;
  loadedInMemory: boolean;
  vocabSize: number;
  bytesCached: number;
}

export interface TokenCountResult {
  tokens: number;
  mode: 'exact-bpe' | 'starter-bpe' | 'calibrated-ewma';
  family: TokenizerFamily;
}

const TEXT_ENCODER = new TextEncoder();

/** Detects the closest tokenizer family from a model identifier string. */
export function detectTokenizerFamily(modelKey?: string): TokenizerFamily {
  const m = (modelKey ?? '').trim().toLowerCase();
  if (!m) return 'cl100k';
  if (/(gpt-4o|gpt-4\.1|gpt-5|\bo1\b|\bo1-|\bo3\b|\bo3-|\bo4\b|\bo4-|o200k)/.test(m)) {
    return 'o200k';
  }
  if (/(claude|anthropic)/.test(m)) {
    return 'claude';
  }
  if (/(gemini|gemma)/.test(m)) {
    return 'gemma';
  }
  if (/(llama-?3|llama-?4|hermes-?3|meta-llama)/.test(m)) {
    return 'llama3';
  }
  return 'cl100k';
}

export function resolveTokenizerFamily(
  modelKey?: string,
  preference: TokenizerFamilyPreference = 'auto'
): TokenizerFamily {
  if (preference && preference !== 'auto' && preference in TOKENIZER_CATALOG) {
    return preference;
  }
  return detectTokenizerFamily(modelKey);
}

/**
 * Compact built-in common English/RP/code byte-pair starter merges.
 * Ensures instant deterministic BPE tokenization offline before any large table is fetched.
 */
const STARTER_MERGES: string[] = [
  'th', 'he', 'in', 'er', 'an', 're', 'on', 'at', 'en', 'nd',
  'ti', 'es', 'or', 'te', 'of', 'ed', 'is', 'it', 'al', 'ar',
  'st', 'to', 'nt', 'ng', 'se', 'ha', 'as', 'ou', 'io', 'le',
  've', 'co', 'me', 'de', 'hi', 'ri', 'ro', 'ic', 'ne', 'ea',
  'ra', 'ce', 'li', 'ch', 'll', 'be', 'ma', 'si', 'om', 'ur',
  ' the', ' and', ' to', ' of', ' in', ' a', ' is', ' that', ' for', ' it',
  ' with', ' as', ' was', ' on', ' are', ' not', ' have', ' you', ' this', ' but',
  ' his', ' from', ' her', ' she', ' they', ' we', ' say', ' will', ' one', ' all',
  ' would', ' there', ' their', ' what', ' about', ' which', ' when', ' like', ' just', ' into',
  'ing', 'tion', 'ment', 'ness', 'able', 'ight', 'ould', 'ence', 'ance', 'ight',
  '...', '--', '==', '!=', '=>', '->', '::', '//', '/*', '*/', '```', '"\n', '.\n', ',\n', '  ', '    ',
];

const STARTER_RANK_TABLE = new Map<string, number>();
(() => {
  let rank = 0;
  for (let b = 0; b < 256; b++) {
    STARTER_RANK_TABLE.set(String.fromCharCode(b), rank++);
  }
  for (const token of STARTER_MERGES) {
    let key = '';
    const bytes = TEXT_ENCODER.encode(token);
    for (let i = 0; i < bytes.length; i++) key += String.fromCharCode(bytes[i]);
    if (!STARTER_RANK_TABLE.has(key)) {
      STARTER_RANK_TABLE.set(key, rank++);
    }
  }
})();

interface LoadedBpeTable {
  ranks: Map<string, number>;
  vocabSize: number;
  bytes: number;
  exact: boolean;
}

const LOADED_TABLES = new Map<TokenizerFamily, LoadedBpeTable>();
const CHUNK_TOKEN_CACHE = new Map<string, number>();
const MAX_CHUNK_CACHE = 4096;

/**
 * Parses a standard OpenAI `.tiktoken` rank file (`<base64-token> <rank>` per line).
 * Returns a byte-latin1 string -> rank map for zero-allocation lookup.
 */
export function parseTiktokenRankTable(rawText: string): { ranks: Map<string, number>; vocabSize: number } {
  const ranks = new Map<string, number>();
  const lines = rawText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const sp = line.indexOf(' ');
    if (sp <= 0) continue;
    const b64 = line.slice(0, sp);
    const rank = Number.parseInt(line.slice(sp + 1), 10);
    if (!Number.isFinite(rank) || rank < 0) continue;
    try {
      const bin = atob(b64);
      ranks.set(bin, rank);
    } catch {
      // Skip malformed line without breaking table hydration
    }
  }
  return { ranks, vocabSize: ranks.size };
}

function bytesToLatin1(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

/**
 * Pre-tokenizes text into chunks resembling cl100k / o200k / llama3 regex boundaries
 * without catastrophic backtracking on untrusted input.
 */
const PRE_TOKENIZE_RE =
  /'(?:s|t|re|ve|m|ll|d)| ?\p{L}+| ?\p{N}{1,3}| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu;

/**
 * Runs exact greedy byte-pair merging over a single Latin-1 byte string chunk
 * using the supplied rank map. Returns the resulting token count.
 */
export function bpeMergePieceCount(piece: string, ranks: Map<string, number>): number {
  if (!piece) return 0;
  if (piece.length === 1) return 1;
  if (ranks.has(piece)) return 1;

  const parts: string[] = new Array(piece.length);
  for (let i = 0; i < piece.length; i++) {
    parts[i] = piece[i];
  }

  // Bounded greedy lowest-rank pair merge
  while (parts.length > 1) {
    let bestRank = Infinity;
    let bestIdx = -1;
    for (let i = 0; i < parts.length - 1; i++) {
      const merged = parts[i] + parts[i + 1];
      const rank = ranks.get(merged);
      if (rank !== undefined && rank < bestRank) {
        bestRank = rank;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;
    parts[bestIdx] = parts[bestIdx] + parts[bestIdx + 1];
    parts.splice(bestIdx + 1, 1);
  }
  return parts.length;
}

/**
 * Encodes text with a loaded exact rank table (or starter table) and returns total token count.
 * Uses a bounded per-family chunk cache for blazingly fast repeat estimates.
 */
export function countBpeTokens(
  text: string,
  ranks: Map<string, number>,
  cachePrefix: string
): number {
  if (!text) return 0;
  const matches = text.match(PRE_TOKENIZE_RE);
  if (!matches) return 0;

  let total = 0;
  for (let i = 0; i < matches.length; i++) {
    const chunk = matches[i];
    const cacheKey = `${cachePrefix}:${chunk}`;
    const cached = CHUNK_TOKEN_CACHE.get(cacheKey);
    if (cached !== undefined) {
      CHUNK_TOKEN_CACHE.delete(cacheKey);
      CHUNK_TOKEN_CACHE.set(cacheKey, cached);
      total += cached;
      continue;
    }
    const piece = bytesToLatin1(TEXT_ENCODER.encode(chunk));
    const count = bpeMergePieceCount(piece, ranks);
    if (CHUNK_TOKEN_CACHE.size >= MAX_CHUNK_CACHE) {
      const oldest = CHUNK_TOKEN_CACHE.keys().next().value;
      if (oldest !== undefined) CHUNK_TOKEN_CACHE.delete(oldest);
    }
    CHUNK_TOKEN_CACHE.set(cacheKey, count);
    total += count;
  }
  return total;
}

/**
 * Registers a parsed exact BPE rank table in memory (used by loader & tests).
 */
export function registerTokenizerTable(
  family: TokenizerFamily,
  ranks: Map<string, number>,
  bytes = 0
): void {
  LOADED_TABLES.set(family, {
    ranks,
    vocabSize: ranks.size,
    bytes,
    exact: true,
  });
  // Flush cached entries for this family so exact counts take effect immediately
  const prefix = `${family}:`;
  for (const key of Array.from(CHUNK_TOKEN_CACHE.keys())) {
    if (key.startsWith(prefix)) CHUNK_TOKEN_CACHE.delete(key);
  }
}

export function isExactTokenizerLoaded(family: TokenizerFamily): boolean {
  return LOADED_TABLES.get(family)?.exact === true;
}

/**
 * Primary token counter used by prompt inspectors and UI readouts:
 * 1. Exact BPE when that family's full table is hydrated in memory
 * 2. Compact starter BPE (adjusted by family efficiency) when offline / uncached
 * 3. EWMA-calibrated heuristic fallback for very long texts (> 60k chars) to keep UI 60fps
 */
export function countTokensBestEffort(
  text: string,
  modelKey?: string,
  preference: TokenizerFamilyPreference = 'auto'
): TokenCountResult {
  const family = resolveTokenizerFamily(modelKey, preference);
  if (!text) {
    return {
      tokens: 0,
      mode: isExactTokenizerLoaded(family) ? 'exact-bpe' : 'calibrated-ewma',
      family,
    };
  }

  const loaded = LOADED_TABLES.get(family);
  if (loaded?.exact && text.length <= 80_000) {
    return {
      tokens: countBpeTokens(text, loaded.ranks, family),
      mode: 'exact-bpe',
      family,
    };
  }

  if (text.length <= 24_000) {
    // Combine compact starter BPE with calibrated heuristic blend for balanced accuracy
    const starter = countBpeTokens(text, STARTER_RANK_TABLE, `starter_${family}`);
    const ewma = estimateTokensCalibrated(text, modelKey);
    const eff = TOKENIZER_CATALOG[family].starterEfficiency;
    const blended = Math.max(1, Math.round((starter * 0.45 * eff + ewma * 0.55)));
    return {
      tokens: blended,
      mode: 'starter-bpe',
      family,
    };
  }

  return {
    tokens: estimateTokensCalibrated(text, modelKey),
    mode: 'calibrated-ewma',
    family,
  };
}

function getCacheUrl(family: TokenizerFamily): string {
  return TOKENIZER_CATALOG[family].url ?? `https://stable.local/tokenizers/${family}.tiktoken`;
}

export async function getCachedTokenizerStatus(family: TokenizerFamily): Promise<TokenizerCacheStatus> {
  const entry = TOKENIZER_CATALOG[family];
  const loaded = LOADED_TABLES.get(family);
  let cached = false;
  let bytesCached = loaded?.bytes ?? 0;

  if (typeof caches !== 'undefined' && entry.url) {
    try {
      const cache = await caches.open(TOKENIZER_CACHE_NAME);
      const match = await cache.match(getCacheUrl(family));
      if (match) {
        cached = true;
        const lenHdr = match.headers.get('content-length');
        if (lenHdr) {
          const parsed = Number.parseInt(lenHdr, 10);
          if (Number.isFinite(parsed) && parsed > 0) bytesCached = parsed;
        }
      }
    } catch {
      // CacheStorage may be blocked in restricted iframes/private browsing
    }
  }

  return {
    family,
    hasDownloadableTable: Boolean(entry.url),
    cached,
    loadedInMemory: Boolean(loaded?.exact),
    vocabSize: loaded?.vocabSize ?? STARTER_RANK_TABLE.size,
    bytesCached,
  };
}

const MAX_TOKENIZER_BYTES = 16 * 1024 * 1024;

async function parseTableOffMainThread(
  text: string,
  family: TokenizerFamily
): Promise<{ ranks: Map<string, number>; vocabSize: number }> {
  if (typeof Worker !== 'undefined') {
    try {
      const { workerParseTiktokenTable } = await import('../services/workerClient');
      return await workerParseTiktokenTable(text, family);
    } catch {
      // Fall back to synchronous parse if worker import fails
    }
  }
  return parseTiktokenRankTable(text);
}

export async function preloadCachedTokenizer(family: TokenizerFamily): Promise<boolean> {
  if (isExactTokenizerLoaded(family)) return true;
  const entry = TOKENIZER_CATALOG[family];
  if (!entry.url || typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(TOKENIZER_CACHE_NAME);
    const match = await cache.match(getCacheUrl(family));
    if (!match) return false;
    const text = await match.text();
    if (text.length > MAX_TOKENIZER_BYTES) return false;
    const { ranks } = await parseTableOffMainThread(text, family);
    if (ranks.size === 0) return false;
    registerTokenizerTable(family, ranks, text.length);
    return true;
  } catch {
    return false;
  }
}

export async function downloadTokenizerFamily(
  family: TokenizerFamily,
  onProgress?: (pct: number, loadedBytes: number) => void,
  signal?: AbortSignal
): Promise<TokenizerCacheStatus> {
  const entry = TOKENIZER_CATALOG[family];
  if (!entry.url) {
    return getCachedTokenizerStatus(family);
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(entry.url);
  } catch {
    throw new Error(`Invalid tokenizer URL for ${entry.label}.`);
  }
  if (parsedUrl.protocol !== 'https:') {
    throw new Error(`Blocked insecure tokenizer URL for ${entry.label}.`);
  }
  const res = await fetch(parsedUrl.toString(), { signal, mode: 'cors' });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${entry.label} table (${res.status}).`);
  }
  const totalHeader = Number.parseInt(res.headers.get('content-length') || '0', 10);
  if (Number.isFinite(totalHeader) && totalHeader > MAX_TOKENIZER_BYTES) {
    throw new Error(`${entry.label} table exceeds maximum allowed size (${MAX_TOKENIZER_BYTES} bytes).`);
  }
  const expectedTotal = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : entry.approxBytes;

  let text = '';
  let received = 0;
  if (res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_TOKENIZER_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error(`${entry.label} table exceeded maximum allowed download size.`);
      }
      text += decoder.decode(value, { stream: true });
      if (expectedTotal > 0) {
        onProgress?.(Math.min(99, Math.round((received / expectedTotal) * 100)), received);
      }
    }
    text += decoder.decode();
  } else {
    text = await res.text();
    if (text.length > MAX_TOKENIZER_BYTES) {
      throw new Error(`${entry.label} table exceeded maximum allowed size.`);
    }
    received = text.length;
  }

  const { ranks } = await parseTableOffMainThread(text, family);
  if (ranks.size < 100) {
    throw new Error(`Downloaded ${entry.label} table appears invalid or incomplete.`);
  }

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(TOKENIZER_CACHE_NAME);
      await cache.put(
        getCacheUrl(family),
        new Response(text, {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Length': String(received || text.length),
          },
        })
      );
    } catch {
      // Proceed with in-memory table if CacheStorage quota refuses write
    }
  }

  registerTokenizerTable(family, ranks, received || text.length);
  onProgress?.(100, received || text.length);
  return getCachedTokenizerStatus(family);
}

export async function clearTokenizerFamily(family: TokenizerFamily): Promise<void> {
  LOADED_TABLES.delete(family);
  const prefix = `${family}:`;
  for (const key of Array.from(CHUNK_TOKEN_CACHE.keys())) {
    if (key.startsWith(prefix)) CHUNK_TOKEN_CACHE.delete(key);
  }
  const entry = TOKENIZER_CATALOG[family];
  if (entry.url && typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(TOKENIZER_CACHE_NAME);
      await cache.delete(getCacheUrl(family));
    } catch {
      // ignore
    }
  }
}
