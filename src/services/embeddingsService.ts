import type { NeuralEmbeddingSettings, SceneDigest } from '../types/stable';

const DEFAULT_NEURAL_DIM = 256;
const MAX_BATCH_SIZE = 32;
const MAX_QUERY_CACHE = 64;

export const DEFAULT_NEURAL_EMBEDDING_SETTINGS: NeuralEmbeddingSettings = {
  enabled: false,
  provider: 'gemini',
  model: 'gemini-embedding-2',
  dimensions: DEFAULT_NEURAL_DIM,
  autoIndex: false,
};

const queryVectorCache = new Map<string, Int8Array>();
const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE64_CHARS.length; i++) {
  BASE64_LOOKUP[BASE64_CHARS.charCodeAt(i)] = i;
}

/**
 * Symmetric Int8 quantization (4× smaller than Float32 with >99.5% cosine retention).
 */
export function quantizeEmbeddingToInt8(vec: ArrayLike<number>): Int8Array {
  const n = vec.length;
  const out = new Int8Array(n);
  if (n === 0) return out;
  let maxAbs = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(vec[i] || 0);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs <= 1e-12 || !Number.isFinite(maxAbs)) return out;
  const scale = 127 / maxAbs;
  for (let i = 0; i < n; i++) {
    const raw = vec[i];
    if (!Number.isFinite(raw)) continue;
    out[i] = Math.max(-127, Math.min(127, Math.round(raw * scale)));
  }
  return out;
}

export function encodeInt8Base64(vec: Int8Array): string {
  const bytes = new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength);
  let out = '';
  const len = bytes.length;
  let i = 0;
  for (; i + 2 < len; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out +=
      BASE64_CHARS[(n >> 18) & 63] +
      BASE64_CHARS[(n >> 12) & 63] +
      BASE64_CHARS[(n >> 6) & 63] +
      BASE64_CHARS[n & 63];
  }
  if (i < len) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const n = (b0 << 16) | (b1 << 8);
    out +=
      BASE64_CHARS[(n >> 18) & 63] +
      BASE64_CHARS[(n >> 12) & 63] +
      (i + 1 < len ? BASE64_CHARS[(n >> 6) & 63] : '=') +
      '=';
  }
  return out;
}

export function decodeInt8Base64(b64: string | undefined): Int8Array | null {
  if (!b64 || typeof b64 !== 'string' || b64.length < 4 || b64.length % 4 !== 0) return null;
  let pad = 0;
  if (b64.endsWith('==')) pad = 2;
  else if (b64.endsWith('=')) pad = 1;
  const outLen = (b64.length >> 2) * 3 - pad;
  if (outLen <= 0 || outLen > 4096) return null;
  const bytes = new Uint8Array(outLen);
  let p = 0;
  for (let i = 0; i < b64.length; i += 4) {
    const c0 = b64.charCodeAt(i);
    const c1 = b64.charCodeAt(i + 1);
    const c2 = b64.charCodeAt(i + 2);
    const c3 = b64.charCodeAt(i + 3);
    const v0 = c0 < 128 ? BASE64_LOOKUP[c0] : -1;
    const v1 = c1 < 128 ? BASE64_LOOKUP[c1] : -1;
    const v2 = c2 === 61 ? 0 : c2 < 128 ? BASE64_LOOKUP[c2] : -1;
    const v3 = c3 === 61 ? 0 : c3 < 128 ? BASE64_LOOKUP[c3] : -1;
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return null;
    const n = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (p < outLen) bytes[p++] = (n >> 16) & 255;
    if (p < outLen) bytes[p++] = (n >> 8) & 255;
    if (p < outLen) bytes[p++] = n & 255;
  }
  return new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function cosineInt8Arbitrary(a: Int8Array, b: Int8Array): number {
  const len = a.length;
  if (len === 0 || len !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const av = a[i];
    const bv = b[i];
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / Math.sqrt(normA * normB);
}

export interface FetchEmbeddingsOptions {
  provider: 'gemini' | 'openai';
  model: string;
  texts: string[];
  outputDimensionality?: number;
  baseUrl?: string;
  apiKey?: string;
  accessToken?: string;
  signal?: AbortSignal;
}

export async function fetchEmbeddingsBatch(
  options: FetchEmbeddingsOptions
): Promise<Int8Array[] | null> {
  if (options.texts.length === 0) return [];
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.accessToken) headers['X-Stable-Token'] = options.accessToken;

  const payload: Record<string, unknown> = {
    provider: options.provider,
    model: options.model,
    texts: options.texts,
  };
  if (options.outputDimensionality) {
    payload.outputDimensionality = options.outputDimensionality;
  }
  if (options.provider === 'gemini' && options.apiKey) {
    payload.overrideApiKey = options.apiKey;
  } else if (options.provider === 'openai') {
    if (options.baseUrl) payload.baseUrl = options.baseUrl;
    if (options.apiKey) payload.apiKey = options.apiKey;
  }

  try {
    const res = await fetch('/api/embeddings', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: options.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { embeddings?: unknown };
    if (!Array.isArray(data?.embeddings) || data.embeddings.length !== options.texts.length) {
      return null;
    }
    return data.embeddings.map((vec) =>
      Array.isArray(vec) ? quantizeEmbeddingToInt8(vec as number[]) : new Int8Array(0)
    );
  } catch {
    // Graceful offline fallback — caller uses baseline StableSlab recall
    return null;
  }
}

export async function embedQueryCached(
  text: string,
  settings: NeuralEmbeddingSettings,
  extra?: { baseUrl?: string; apiKey?: string; accessToken?: string; signal?: AbortSignal }
): Promise<Int8Array | null> {
  const clean = text.trim();
  if (!settings.enabled || !clean) return null;
  const cacheKey = `${settings.provider}|${settings.model}|${settings.dimensions ?? DEFAULT_NEURAL_DIM}|${clean.slice(0, 400)}`;
  const cached = queryVectorCache.get(cacheKey);
  if (cached) {
    queryVectorCache.delete(cacheKey);
    queryVectorCache.set(cacheKey, cached);
    return cached;
  }
  const batch = await fetchEmbeddingsBatch({
    provider: settings.provider,
    model: settings.model,
    texts: [clean],
    outputDimensionality: settings.dimensions ?? DEFAULT_NEURAL_DIM,
    baseUrl: extra?.baseUrl,
    apiKey: extra?.apiKey,
    accessToken: extra?.accessToken,
    signal: extra?.signal,
  });
  const vec = batch?.[0];
  if (!vec || vec.length === 0) return null;
  if (queryVectorCache.size >= MAX_QUERY_CACHE) {
    const oldest = queryVectorCache.keys().next().value;
    if (oldest !== undefined) queryVectorCache.delete(oldest);
  }
  queryVectorCache.set(cacheKey, vec);
  return vec;
}

export async function indexDigestsWithNeuralEmbeddings(
  digests: SceneDigest[],
  settings: NeuralEmbeddingSettings,
  extra?: {
    baseUrl?: string;
    apiKey?: string;
    accessToken?: string;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
  }
): Promise<{ digests: SceneDigest[]; indexed: number; failed: number }> {
  const targetIndices: number[] = [];
  for (let i = 0; i < digests.length; i++) {
    const d = digests[i];
    if (!d.neuralVec || d.neuralModel !== settings.model) {
      targetIndices.push(i);
    }
  }
  if (targetIndices.length === 0) {
    return { digests, indexed: 0, failed: 0 };
  }

  const next = digests.slice();
  let indexed = 0;
  let failed = 0;

  for (let start = 0; start < targetIndices.length; start += MAX_BATCH_SIZE) {
    if (extra?.signal?.aborted) break;
    const slice = targetIndices.slice(start, start + MAX_BATCH_SIZE);
    const texts = slice.map((idx) => {
      const d = next[idx];
      return [d.title, d.keywords.join(', '), d.text].filter(Boolean).join('\n');
    });
    const vectors = await fetchEmbeddingsBatch({
      provider: settings.provider,
      model: settings.model,
      texts,
      outputDimensionality: settings.dimensions ?? DEFAULT_NEURAL_DIM,
      baseUrl: extra?.baseUrl,
      apiKey: extra?.apiKey,
      accessToken: extra?.accessToken,
      signal: extra?.signal,
    });
    if (!vectors) {
      failed += slice.length;
      continue;
    }
    for (let j = 0; j < slice.length; j++) {
      const v = vectors[j];
      if (v && v.length > 0) {
        const idx = slice[j];
        next[idx] = {
          ...next[idx],
          neuralVec: encodeInt8Base64(v),
          neuralModel: settings.model,
        };
        indexed += 1;
      } else {
        failed += 1;
      }
    }
    extra?.onProgress?.(Math.min(start + slice.length, targetIndices.length), targetIndices.length);
  }

  return { digests: next, indexed, failed };
}

export function clearQueryEmbeddingCache(): void {
  queryVectorCache.clear();
}
