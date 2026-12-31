/**
 * Zero-heavy-dependency defaults & sanitization helpers extracted from
 * `memoryRecall.ts` so boot-time hydration never eagerly loads BM25/PPR/slab code.
 */
import type { MemoryRecallMode, SceneDigest } from '../types/sable';

export const EMBEDDING_DIM = 128;
export const DEFAULT_RECALL_TOP_K = 4;
export const DEFAULT_RECALL_BUDGET = 320;

export function normalizeMemoryRecallMode(value: unknown): MemoryRecallMode {
  if (value === 'off' || value === 'bm25' || value === 'hybrid') return value;
  return 'hybrid';
}

const B64_EMBEDDING_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function isValidDigestVectorBase64(value: string): boolean {
  if (!value || value.length % 4 !== 0 || !B64_EMBEDDING_RE.test(value)) return false;
  const pad = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  const decodedBytes = (value.length / 4) * 3 - pad;
  return decodedBytes === EMBEDDING_DIM;
}

export const DEFAULT_DIGEST_CHUNK_SIZE = 10;
export const DEFAULT_KEEP_RECENT_MESSAGES = 8;

/**
 * Finds the oldest un-digested message slice outside the protected recent window.
 */
export function getNextDigestRange(
  totalMessages: number,
  existingDigests: SceneDigest[] = [],
  keepRecentCount = DEFAULT_KEEP_RECENT_MESSAGES,
  chunkSize = DEFAULT_DIGEST_CHUNK_SIZE
): { start: number; end: number } | null {
  const maxEligibleEnd = totalMessages - 1 - Math.max(0, keepRecentCount);
  if (maxEligibleEnd < 0) return null;

  const covered = new Uint8Array(maxEligibleEnd + 1);
  for (const d of existingDigests) {
    const s = Math.max(0, Math.floor(d.rangeStart));
    const e = Math.min(maxEligibleEnd, Math.floor(d.rangeEnd));
    for (let i = s; i <= e; i++) covered[i] = 1;
  }

  let start = -1;
  for (let i = 0; i <= maxEligibleEnd; i++) {
    if (covered[i] === 0) {
      start = i;
      break;
    }
  }
  if (start < 0) return null;

  let end = start;
  while (
    end + 1 <= maxEligibleEnd &&
    end - start + 1 < Math.max(2, chunkSize) &&
    covered[end + 1] === 0
  ) {
    end++;
  }
  return { start, end };
}

/**
 * Reports exact byte footprint for a thread's stored Scene Digests and Int8 vectors.
 */
export function computeDigestStorageBytes(digests: SceneDigest[] = []): {
  count: number;
  textBytes: number;
  vectorBytes: number;
  totalBytes: number;
} {
  let textBytes = 0;
  let vectorBytes = 0;
  for (const d of digests) {
    textBytes += (d.title?.length ?? 0) + d.text.length + (d.keywords?.join(' ').length ?? 0);
    vectorBytes += d.vec ? EMBEDDING_DIM : 0;
  }
  return {
    count: digests.length,
    textBytes,
    vectorBytes,
    totalBytes: textBytes + vectorBytes,
  };
}

/**
 * Sanitizes persisted SceneDigest arrays safely on store hydration.
 */
export function sanitizeSceneDigests(raw: unknown): SceneDigest[] {
  if (!Array.isArray(raw)) return [];
  const out: SceneDigest[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.id !== 'string' || typeof obj.text !== 'string') continue;
    const text = obj.text.trim();
    if (!text) continue;
    const rangeStart =
      typeof obj.rangeStart === 'number' && Number.isFinite(obj.rangeStart)
        ? Math.max(0, Math.floor(obj.rangeStart))
        : 0;
    const rangeEnd =
      typeof obj.rangeEnd === 'number' && Number.isFinite(obj.rangeEnd)
        ? Math.max(rangeStart, Math.floor(obj.rangeEnd))
        : rangeStart;
    const keywords = Array.isArray(obj.keywords)
      ? obj.keywords.filter((k): k is string => typeof k === 'string' && k.trim().length > 0).slice(0, 12)
      : [];
    const vec =
      typeof obj.vec === 'string' && isValidDigestVectorBase64(obj.vec) ? obj.vec : undefined;
    out.push({
      id: obj.id,
      rangeStart,
      rangeEnd,
      ...(typeof obj.title === 'string' && obj.title.trim() ? { title: obj.title.trim().slice(0, 100) } : {}),
      text: text.slice(0, 2000),
      keywords,
      ...(vec ? { vec } : {}),
      createdAt:
        typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
          ? obj.createdAt
          : Date.now(),
      ...(obj.pinned ? { pinned: true } : {}),
    });
    if (out.length >= 256) break;
  }
  return out;
}
