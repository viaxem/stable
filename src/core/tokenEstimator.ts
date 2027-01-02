/**
 * Deterministic, zero-dependency script-aware subword token estimator.
 *
 * Calibrated for BPE/SentencePiece-style tokenizers across English prose,
 * CJK ideographs/kana, Cyrillic/Arabic/other scripts, numeric runs, code,
 * and punctuation clusters. Much closer to real model token counts than
 * naive `Math.ceil(text.length / 4)`.
 */
import type { ChatMessage } from '../types/sable';
import { getActiveMessageText, safeJsonParse } from './coreUtils';

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isWhitespace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12 || code === 11;
}

function isCjkCodePoint(cp: number): boolean {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) || // CJK Unified Ideographs
    (cp >= 0x3400 && cp <= 0x4dbf) || // CJK Extension A
    (cp >= 0x3040 && cp <= 0x309f) || // Hiragana
    (cp >= 0x30a0 && cp <= 0x30ff) || // Katakana
    (cp >= 0xac00 && cp <= 0xd7af) || // Hangul Syllables
    (cp >= 0x3000 && cp <= 0x303f) || // CJK Symbols and Punctuation
    (cp >= 0xff00 && cp <= 0xffef)    // Halfwidth and Fullwidth Forms
  );
}

const MIN_CALIBRATION_FACTOR = 0.55;
const MAX_CALIBRATION_FACTOR = 1.85;
const CALIBRATION_EWMA_ALPHA = 0.25;
const MAX_CALIBRATION_MODELS = 32;

const MODEL_CALIBRATION = new Map<string, { factor: number; samples: number }>();

function normalizeCalibrationKey(modelKey: string): string {
  return modelKey.trim().toLowerCase().slice(0, 120);
}

/**
 * Records an observed `(estimatedTokens, actualPromptTokens)` pair from an upstream
 * provider response and updates that model's bounded EWMA multiplier.
 */
export function recordActualPromptTokens(
  modelKey: string,
  estimatedTokens: number,
  actualPromptTokens: number
): number {
  const key = normalizeCalibrationKey(modelKey);
  if (
    !key ||
    !Number.isFinite(estimatedTokens) ||
    !Number.isFinite(actualPromptTokens) ||
    estimatedTokens < 32 ||
    actualPromptTokens < 32
  ) {
    return getModelCalibrationMultiplier(key);
  }
  const rawRatio = actualPromptTokens / estimatedTokens;
  const clampedSample = Math.max(MIN_CALIBRATION_FACTOR, Math.min(MAX_CALIBRATION_FACTOR, rawRatio));
  const prev = MODEL_CALIBRATION.get(key);
  const nextFactor = prev
    ? prev.factor * (1 - CALIBRATION_EWMA_ALPHA) + clampedSample * CALIBRATION_EWMA_ALPHA
    : 1.0 * 0.4 + clampedSample * 0.6;
  const bounded = Math.max(MIN_CALIBRATION_FACTOR, Math.min(MAX_CALIBRATION_FACTOR, nextFactor));
  if (!prev && MODEL_CALIBRATION.size >= MAX_CALIBRATION_MODELS) {
    const oldest = MODEL_CALIBRATION.keys().next().value;
    if (oldest !== undefined) MODEL_CALIBRATION.delete(oldest);
  }
  MODEL_CALIBRATION.set(key, {
    factor: bounded,
    samples: (prev?.samples ?? 0) + 1,
  });
  return bounded;
}

/**
 * Returns the current EWMA calibration multiplier for a model key (defaults to `1.0`).
 */
export function getModelCalibrationMultiplier(modelKey?: string): number {
  if (!modelKey) return 1.0;
  const entry = MODEL_CALIBRATION.get(normalizeCalibrationKey(modelKey));
  return entry ? entry.factor : 1.0;
}

export function getTokenCalibrationSnapshot(): Record<string, { factor: number; samples: number }> {
  const out: Record<string, { factor: number; samples: number }> = {};
  for (const [k, v] of MODEL_CALIBRATION.entries()) {
    out[k] = { factor: Number(v.factor.toFixed(4)), samples: v.samples };
  }
  return out;
}

export function resetTokenCalibration(modelKey?: string): void {
  if (modelKey === undefined) {
    MODEL_CALIBRATION.clear();
    return;
  }
  MODEL_CALIBRATION.delete(normalizeCalibrationKey(modelKey));
}

const CALIBRATION_STORAGE_KEY = 'stable.tokenCalibration.v1';

/**
 * Replaces or merges learned per-model calibration multipliers from a persisted snapshot.
 */
export function loadTokenCalibrationSnapshot(
  snapshot: Record<string, { factor?: unknown; samples?: unknown }> | null | undefined
): void {
  if (!snapshot || typeof snapshot !== 'object') return;
  for (const [rawKey, val] of Object.entries(snapshot)) {
    if (MODEL_CALIBRATION.size >= MAX_CALIBRATION_MODELS) break;
    const key = normalizeCalibrationKey(rawKey);
    if (!key || !val || typeof val !== 'object') continue;
    const f = Number(val.factor);
    const s = Number(val.samples);
    if (!Number.isFinite(f) || f < MIN_CALIBRATION_FACTOR || f > MAX_CALIBRATION_FACTOR) continue;
    MODEL_CALIBRATION.set(key, {
      factor: f,
      samples: Number.isFinite(s) && s > 0 ? Math.floor(s) : 1,
    });
  }
}

export function hydrateTokenCalibrationFromStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(CALIBRATION_STORAGE_KEY);
    if (!raw) return;
    loadTokenCalibrationSnapshot(
      safeJsonParse<Record<string, { factor?: unknown; samples?: unknown }>>(raw)
    );
  } catch {
    // Ignore storage access or corrupt snapshot errors
  }
}

export function persistTokenCalibrationToStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    if (MODEL_CALIBRATION.size === 0) {
      window.localStorage.removeItem(CALIBRATION_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(getTokenCalibrationSnapshot()));
  } catch {
    // Ignore quota / private-mode storage errors
  }
}

/**
 * Estimates BPE-like token count for arbitrary Unicode text in a single linear pass.
 * Returns `0` for empty strings. Pass an optional `modelKey` to apply learned
 * per-model EWMA calibration from real upstream `usage` metadata.
 */
export function estimateTokensCalibrated(text: string, modelKey?: string): number {
  if (!text) return 0;
  const len = text.length;
  let tokens = 0;
  let i = 0;

  while (i < len) {
    const code = text.charCodeAt(i);

    // 1. Whitespace: single spaces fold into the next word token; newlines & runs add tokens
    if (isWhitespace(code)) {
      let newlines = 0;
      let run = 0;
      while (i < len && isWhitespace(text.charCodeAt(i))) {
        if (text.charCodeAt(i) === 10) newlines++;
        run++;
        i++;
      }
      if (newlines > 0) {
        tokens += Math.min(newlines, Math.ceil(newlines * 0.75));
      } else if (run > 1) {
        // Code indentation (e.g., 2-4 spaces per token)
        tokens += Math.ceil((run - 1) / 3);
      }
      continue;
    }

    // 2. ASCII word run: common short words ≈ 1 token; longer words split ~every 4.2 chars
    if (isAsciiLetter(code)) {
      const start = i;
      i++;
      while (i < len && isAsciiLetter(text.charCodeAt(i))) i++;
      const wordLen = i - start;
      if (wordLen <= 6) {
        tokens += 1;
      } else {
        tokens += 1 + Math.ceil((wordLen - 6) / 4.5);
      }
      continue;
    }

    // 3. Digit run: BPE tokenizers typically pack 2-3 digits per token
    if (isAsciiDigit(code)) {
      const start = i;
      i++;
      while (i < len && isAsciiDigit(text.charCodeAt(i))) i++;
      const digitLen = i - start;
      tokens += Math.ceil(digitLen / 3);
      continue;
    }

    // 4. ASCII punctuation / symbols (code brackets, operators, ellipses)
    if (code < 0x80) {
      const start = i;
      const first = code;
      i++;
      // Contractions like 's / 't / 'll fold cleanly with surrounding word
      if (
        first === 39 &&
        i < len &&
        isAsciiLetter(text.charCodeAt(i)) &&
        (i + 1 >= len || !isAsciiLetter(text.charCodeAt(i + 1)))
      ) {
        tokens += 0.5;
        i++;
        continue;
      }
      // Collapse repeated identical punctuation (e.g. "---", "...") or bracket pairs
      while (
        i < len &&
        text.charCodeAt(i) < 0x80 &&
        !isWhitespace(text.charCodeAt(i)) &&
        !isAsciiLetter(text.charCodeAt(i)) &&
        !isAsciiDigit(text.charCodeAt(i))
      ) {
        if (text.charCodeAt(i) === first) {
          i++;
        } else {
          break;
        }
      }
      const symLen = i - start;
      if (symLen <= 2) {
        tokens += 1;
      } else {
        tokens += Math.ceil(symLen / 2.5);
      }
      continue;
    }

    // 5. Non-ASCII Unicode (handle surrogate pairs safely)
    const cp = text.codePointAt(i) ?? code;
    const step = cp > 0xffff ? 2 : 1;
    i += step;

    if (isCjkCodePoint(cp)) {
      // CJK characters average ~1.15 tokens in modern multilingual tokenizers
      tokens += 1.15;
    } else if (cp >= 0x1f000) {
      // Emoji / supplementary plane symbols typically cost 2-3 tokens
      tokens += 2.0;
    } else if ((cp >= 0x0400 && cp <= 0x04ff) || (cp >= 0x0600 && cp <= 0x06ff)) {
      // Cyrillic / Arabic words tokenize slightly denser than English (~0.55 tok/char)
      tokens += 0.55;
    } else {
      // Accented Latin / Greek / typographic symbols (~0.4 tok/char, min ~1 per cluster)
      tokens += 0.45;
    }
  }

  const base = Math.max(1, Math.ceil(tokens));
  if (!modelKey) return base;
  const factor = getModelCalibrationMultiplier(modelKey);
  return factor === 1.0 ? base : Math.max(1, Math.ceil(base * factor));
}

export interface PureTurnCacheEntry {
  rawText: string;
  text: string;
  tokens: number;
}

const PURE_TURN_CACHE = new WeakMap<ChatMessage, PureTurnCacheEntry>();

/**
 * Shared WeakMap cache for a message's trimmed active swipe text and token count.
 */
export function getPureTurnCached(msg: ChatMessage, rawText?: string): PureTurnCacheEntry {
  const raw = rawText ?? getActiveMessageText(msg);
  let cached = PURE_TURN_CACHE.get(msg);
  if (!cached || cached.rawText !== raw) {
    const trimmed = raw.trim();
    cached = { rawText: raw, text: trimmed, tokens: trimmed ? estimateTokensCalibrated(trimmed) : 0 };
    PURE_TURN_CACHE.set(msg, cached);
  }
  return cached;
}

/**
 * Cached token estimator for an individual message's active swipe text.
 * Used by both prompt assembly and the pre-send recall cutoff scan.
 */
export function estimateMessageTokensCached(msg: ChatMessage, rawText?: string): number {
  return getPureTurnCached(msg, rawText).tokens;
}

