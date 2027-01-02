/**
 * Shared low-level, zero-allocation primitives used across Stable's core engines.
 */

export const FNV1A_OFFSET_BASIS = 0x811c9dc5;
export const FNV1A_PRIME = 0x01000193;

/**
 * Deterministic 32-bit FNV-1a string hash returning an unsigned 32-bit integer.
 */
export function fnv1a32(str: string, seed = FNV1A_OFFSET_BASIS): number {
  let hash = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, FNV1A_PRIME);
  }
  return hash >>> 0;
}

/**
 * Returns the currently active swipe text for a chat message without allocating.
 */
export function getActiveMessageText(msg: {
  swipes: string[];
  activeSwipeIndex: number;
}): string {
  return msg.swipes[msg.activeSwipeIndex] ?? msg.swipes[0] ?? '';
}

/**
 * Reverse-scans a message list for the most recent entry matching `role`
 * without allocating a reversed shallow copy.
 */
export function findLastMessageByRole<T extends { role: string }>(
  messages: readonly T[],
  role: string
): T | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && m.role === role) return m;
  }
  return undefined;
}

/**
 * Simple bounded insertion-order FIFO map for compiled matchers, regexes, and tokens.
 * Uses a single Map.get() on cache hits to avoid delete/re-insert GC churn on hot paths.
 */
export class BoundedCache<K, V> {
  private readonly map = new Map<K, V>();
  constructor(private readonly maxEntries: number) {}

  get size(): number {
    return this.map.size;
  }

  get(key: K): V | undefined {
    return this.map.get(key);
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  set(key: K, value: V): void {
    if (!this.map.has(key) && this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, value);
  }

  clear(): void {
    this.map.clear();
  }
}

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isUnsafeObjectKey(key: string): boolean {
  return UNSAFE_OBJECT_KEYS.has(key);
}

export function safeGetOwnString(
  record: Record<string, string> | undefined,
  key: string
): string | undefined {
  if (!record || !key || UNSAFE_OBJECT_KEYS.has(key)) return undefined;
  return Object.hasOwn(record, key) && typeof record[key] === 'string' ? record[key] : undefined;
}

export function cloneSafeStringRecord(
  record: Record<string, unknown> | undefined
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!record || typeof record !== 'object') return out;
  for (const key of Object.keys(record)) {
    if (UNSAFE_OBJECT_KEYS.has(key)) continue;
    const val = record[key];
    if (typeof val === 'string') {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Recursively clones plain JSON objects/arrays while dropping prototype-polluting keys.
 */
export function stripPrototypeKeys<T>(value: T): T {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripPrototypeKeys(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (UNSAFE_OBJECT_KEYS.has(key)) continue;
    out[key] = stripPrototypeKeys((value as Record<string, unknown>)[key]);
  }
  return out as T;
}

/**
 * Strips CR, LF, and NUL control characters from HTTP header values to prevent header injection.
 */
export function sanitizeHeaderValue(raw: string): string {
  return String(raw ?? '').replace(/[\r\n\0]+/g, '').trim();
}

/**
 * Prototype-pollution-safe JSON.parse that drops `__proto__`, `constructor`, and `prototype`
 * keys during parsing at every nesting depth.
 */
export function safeJsonParse<T = unknown>(raw: string): T {
  return JSON.parse(raw, (key, value) => {
    if (UNSAFE_OBJECT_KEYS.has(key)) return undefined;
    return value;
  }) as T;
}

export function isStblFilename(name: string): boolean {
  return name.toLowerCase().endsWith('.stbl');
}
