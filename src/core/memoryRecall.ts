import type { ChatMessage, MemoryRecallMode, SceneDigest } from '../types/sable';
import { FNV1A_PRIME, getActiveMessageText } from './coreUtils';
import { estimateTokensCalibrated as estimateTokens } from './tokenEstimator';
import { cosineInt8Arbitrary, decodeInt8Base64 } from '../services/embeddingsService';

export const EMBEDDING_DIM = 128;
export const SIMHASH_WORDS = 4; // 4 × 32-bit = 128-bit sign sketch
export const DEFAULT_RECALL_TOP_K = 4;
export const DEFAULT_RECALL_BUDGET = 320;
export const DEFAULT_DIGEST_CHUNK_SIZE = 10;
export const DEFAULT_KEEP_RECENT_MESSAGES = 8;

const RRF_K = 60;
const BM25_K1 = 1.2;
const BM25_B = 0.75;
const BM25_PLUS_DELTA = 0.5;
const ACTR_DECAY = 0.5;
const PPR_ALPHA = 0.15;
const PPR_HOPS = 3;
const MMR_LAMBDA = 0.72;
const SIMHASH_PRESCREEN_MIN_CANDIDATES = 40;
const SIMHASH_MAX_HAMMING = 84;

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE64_CHARS.length; i++) {
  BASE64_LOOKUP[BASE64_CHARS.charCodeAt(i)] = i;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'your', 'have', 'was',
  'were', 'are', 'not', 'but', 'you', 'she', 'her', 'his', 'him', 'they',
  'them', 'their', 'what', 'when', 'where', 'which', 'while', 'into', 'onto',
  'over', 'under', 'about', 'after', 'before', 'between', 'through', 'during',
  'there', 'here', 'then', 'than', 'just', 'only', 'also', 'even', 'still',
  'more', 'most', 'some', 'such', 'each', 'very', 'like', 'been', 'being',
  'would', 'could', 'should', 'will', 'shall', 'does', 'did', 'done', 'had',
  'has', 'its', 'our', 'ours', 'out', 'off', 'too', 'can', 'may', 'might',
  'who', 'whom', 'whose', 'why', 'how', 'one', 'two', 'said', 'says', 'asked',
  'eyes', 'hand', 'hands', 'head', 'voice', 'back', 'down', 'away', 'around',
  'looked', 'looks', 'looking', 'turned', 'turns', 'across', 'toward', 'towards',
  'little', 'again', 'against', 'without', 'within', 'quiet', 'quietly', 'softly',
  'slowly', 'slightly', 'already', 'always', 'never', 'nothing', 'something',
  'anything', 'everything', 'someone', 'anyone', 'everyone', 'user', 'char',
]);

export interface RecalledMemoryItem {
  id: string;
  source: 'digest' | 'turn';
  rangeStart: number;
  rangeEnd: number;
  title: string;
  text: string;
  tokens: number;
  /** Normalized fusion score in [0, 1+] for readable ranking & thresholding */
  score: number;
  /** Raw BM25+ lexical score (Lv & Zhai, CIKM 2011) */
  bm25Score: number;
  /** Quantized 128-dim Int8 cosine similarity in [0, 1] */
  vectorScore: number;
  /** Optional API-backed dense neural cosine similarity in [0, 1] */
  neuralScore?: number;
  /** Raw Reciprocal Rank Fusion score: sum(w / (60 + rank)) (Cormack et al., SIGIR 2009) */
  rrfScore?: number;
  /** HippoRAG-inspired Entity-Graph Personalized PageRank score (NeurIPS 2024) */
  graphScore?: number;
  /** ACT-R base-level activation normalized into [0, 1] (Anderson & Schooler, 1991) */
  actrScore?: number;
  /** MMR redundancy penalty applied during diversity reranking (Carbonell & Goldstein, SIGIR 1998) */
  mmrPenalty?: number;
  pinned: boolean;
  keywords: string[];
}

export interface MemorySlabStats {
  indexedCount: number;
  vectorArenaBytes: number;
  simhashBytes: number;
  simhashScreened: number;
  entityCount: number;
  pprHops: number;
  pprActivatedDocs: number;
  neuralIndexedCount?: number;
}

export interface MemoryRecallResult {
  mode: MemoryRecallMode;
  items: RecalledMemoryItem[];
  totalTokens: number;
  candidateCount: number;
  formattedBlock: string;
  slabStats?: MemorySlabStats;
}

export function normalizeMemoryRecallMode(value: unknown): MemoryRecallMode {
  if (value === 'off' || value === 'bm25' || value === 'hybrid') return value;
  return 'hybrid';
}

const getActiveText = getActiveMessageText;

const NON_ASCII_RE = /[^\x00-\x7f]/;
const CJK_HAS_RUN_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2,}/u;
const CJK_RUN_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2,}/gu;
const NON_WORD_UNICODE_RE = /[^\p{L}\p{N}'-]+/gu;
const UNICODE_KEYWORD_RE = /[\p{L}\p{N}][\p{L}\p{N}'-]{2,}/gu;
const PROPER_NOUN_RE =
  /(?<!^)(?<![.!?][ \t\r\n])(?<![\p{L}\p{N}])([\p{Lu}][\p{Ll}'-]{2,}(?:[ \t]+[\p{Lu}][\p{Ll}'-]{2,})?|[A-Z]{2,6})(?![\p{L}\p{N}])/gu;

function emitCjkBigrams(segment: string, out: string[], maxBigrams = 24): void {
  const chars = Array.from(segment);
  if (chars.length < 2) return;
  const limit = Math.min(chars.length - 1, maxBigrams);
  for (let i = 0; i < limit; i++) {
    out.push(chars[i] + chars[i + 1]);
  }
}

function stemToken(token: string): string {
  if (token.length <= 4) return token;
  if (token.endsWith('ings') && token.length > 6) return token.slice(0, -4);
  if (token.endsWith('ing') && token.length > 5) return token.slice(0, -3);
  if (token.endsWith('ied') && token.length > 5) return `${token.slice(0, -3)}y`;
  if (token.endsWith('ies') && token.length > 5) return `${token.slice(0, -3)}y`;
  if (token.endsWith('ed') && token.length > 4) return token.slice(0, -2);
  if (token.endsWith('ly') && token.length > 4) return token.slice(0, -2);
  if (token.endsWith('es') && token.length > 4) return token.slice(0, -2);
  if (token.endsWith('s') && !token.endsWith('ss') && token.length > 3) return token.slice(0, -1);
  return token;
}

/**
 * Tokenizes prose into lowercase normalized Unicode terms (preserving accented Latin,
 * Cyrillic, Arabic, and emitting compact CJK character bigrams) with an ASCII fast-path.
 */
export function tokenizeForRecall(text: string): string[] {
  if (!NON_ASCII_RE.test(text)) {
    const out: string[] = [];
    const len = text.length;
    let i = 0;
    while (i < len) {
      let c = text.charCodeAt(i);
      if (
        !(
          (c >= 97 && c <= 122) ||
          (c >= 65 && c <= 90) ||
          (c >= 48 && c <= 57) ||
          c === 39 ||
          c === 45
        )
      ) {
        i++;
        continue;
      }
      let start = i;
      let hasUpper = c >= 65 && c <= 90;
      i++;
      while (i < len) {
        c = text.charCodeAt(i);
        if (c >= 97 && c <= 122) {
          i++;
        } else if (c >= 65 && c <= 90) {
          hasUpper = true;
          i++;
        } else if ((c >= 48 && c <= 57) || c === 39 || c === 45) {
          i++;
        } else {
          break;
        }
      }
      let end = i;
      while (start < end) {
        const fc = text.charCodeAt(start);
        if (fc === 45 || fc === 39) start++;
        else break;
      }
      while (end > start) {
        const lc = text.charCodeAt(end - 1);
        if (lc === 45 || lc === 39) end--;
        else break;
      }
      if (end - start < 2) continue;
      let cleaned = text.slice(start, end);
      if (hasUpper) cleaned = cleaned.toLowerCase();
      if (STOPWORDS.has(cleaned)) continue;
      out.push(stemToken(cleaned));
    }
    return out;
  }

  const lower = text.toLowerCase().replace(NON_WORD_UNICODE_RE, ' ');
  const parts = lower.split(' ');
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    let cleaned = parts[i];
    if (cleaned.length < 2) continue;
    const first = cleaned.charCodeAt(0);
    const last = cleaned.charCodeAt(cleaned.length - 1);
    if (first === 45 || first === 39 || last === 45 || last === 39) {
      cleaned = cleaned.replace(/^[-']+|[-']+$/g, '');
      if (cleaned.length < 2) continue;
    }
    if (STOPWORDS.has(cleaned)) continue;
    if (CJK_HAS_RUN_RE.test(cleaned)) {
      CJK_RUN_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = CJK_RUN_RE.exec(cleaned)) !== null) {
        emitCjkBigrams(match[0], out);
      }
      if (cleaned.length > 2 && cleaned.length <= 6) {
        out.push(cleaned);
      }
      continue;
    }
    out.push(stemToken(cleaned));
  }
  return out;
}

/**
 * Extracts deterministic entity keys (proper nouns + high-salience terms)
 * used to construct the HippoRAG-inspired bipartite Entity-Memory graph.
 */
export function extractEntitiesForGraph(
  text: string,
  extraKeywords: readonly string[] = [],
  maxEntities = 12
): string[] {
  const out = new Set<string>();
  for (let i = 0; i < extraKeywords.length; i++) {
    const k = extraKeywords[i]?.trim().toLowerCase();
    if (k && k.length >= 2 && !STOPWORDS.has(k)) {
      out.add(stemToken(k));
    }
  }
  const cleaned = compactMemoryText(text);
  PROPER_NOUN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PROPER_NOUN_RE.exec(cleaned)) !== null) {
    const phrase = m[1].toLowerCase().trim();
    if (phrase.length < 3 || STOPWORDS.has(phrase)) continue;
    out.add(phrase.includes(' ') ? phrase : stemToken(phrase));
    if (out.size >= maxEntities) return Array.from(out);
  }
  // Complement with salient lexical stems so non-capitalized key objects ("charter", "lantern") link cleanly
  const toks = tokenizeForRecall(cleaned);
  for (let i = 0; i < toks.length && out.size < maxEntities; i++) {
    const t = toks[i];
    if (t.length >= 4 && !STOPWORDS.has(t)) {
      out.add(t);
    }
  }
  return Array.from(out);
}

function fnv1aPush(h: number, str: string): number {
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), FNV1A_PRIME);
  return h;
}

const EMBEDDING_MASK = EMBEDDING_DIM - 1;
const EMBEDDING_ACCUM_SCRATCH = new Float32Array(EMBEDDING_DIM);

// Precomputed FNV-1a prefix seeds for `u:`, `b:`, and `c3:`
const HASH_U_H1 = Math.imul(Math.imul(0x811c9dc5 ^ 117, FNV1A_PRIME) ^ 58, FNV1A_PRIME);
const HASH_U_H2 = Math.imul(Math.imul(0x9e3779b1 ^ 117, FNV1A_PRIME) ^ 58, FNV1A_PRIME);
const HASH_B_H1 = Math.imul(Math.imul(0x811c9dc5 ^ 98, FNV1A_PRIME) ^ 58, FNV1A_PRIME);
const HASH_B_H2 = Math.imul(Math.imul(0x9e3779b1 ^ 98, FNV1A_PRIME) ^ 58, FNV1A_PRIME);
const HASH_C3_H1 = Math.imul(
  Math.imul(Math.imul(0x811c9dc5 ^ 99, FNV1A_PRIME) ^ 51, FNV1A_PRIME) ^ 58,
  FNV1A_PRIME
);
const HASH_C3_H2 = Math.imul(
  Math.imul(Math.imul(0x9e3779b1 ^ 99, FNV1A_PRIME) ^ 51, FNV1A_PRIME) ^ 58,
  FNV1A_PRIME
);

/**
 * Computes a deterministic 128-dim symmetric Int8 quantized embedding using
 * signed feature hashing over stemmed unigrams, bigrams, and character n-grams.
 * Zero network calls, zero external models, 128 bytes per memory chunk.
 */
export function computeInt8Embedding(text: string): Int8Array {
  const out = new Int8Array(EMBEDDING_DIM);
  const tokens = tokenizeForRecall(text);
  const tokLen = tokens.length;
  if (tokLen === 0) return out;

  const accum = EMBEDDING_ACCUM_SCRATCH;
  accum.fill(0);
  const tf = new Map<string, number>();

  for (let i = 0; i < tokLen; i++) {
    const tok = tokens[i];
    tf.set(tok, (tf.get(tok) ?? 0) + 1);
    if (i + 1 < tokLen) {
      const next = tokens[i + 1];
      const h1 = fnv1aPush(Math.imul(fnv1aPush(HASH_B_H1, tok) ^ 95, FNV1A_PRIME), next);
      const h2 = fnv1aPush(Math.imul(fnv1aPush(HASH_B_H2, tok) ^ 95, FNV1A_PRIME), next);
      accum[(h1 >>> 0) & EMBEDDING_MASK] += (h2 & 1) === 0 ? 0.9 : -0.9;
    }
  }

  for (const [tok, count] of tf.entries()) {
    const w = count === 1 ? 1 : 1 + Math.log(count);
    const uw = w * 1.4;
    const uh1 = fnv1aPush(HASH_U_H1, tok);
    const uh2 = fnv1aPush(HASH_U_H2, tok);
    accum[(uh1 >>> 0) & EMBEDDING_MASK] += (uh2 & 1) === 0 ? uw : -uw;

    const len = tok.length;
    if (len >= 4) {
      const cw = w * 0.25;
      const limit = Math.min(len - 2, 14);
      for (let i = 0; i < limit; i++) {
        const c0 = tok.charCodeAt(i);
        const c1 = tok.charCodeAt(i + 1);
        const c2 = tok.charCodeAt(i + 2);
        const ch1 = Math.imul(Math.imul(Math.imul(HASH_C3_H1 ^ c0, FNV1A_PRIME) ^ c1, FNV1A_PRIME) ^ c2, FNV1A_PRIME);
        const ch2 = Math.imul(Math.imul(Math.imul(HASH_C3_H2 ^ c0, FNV1A_PRIME) ^ c1, FNV1A_PRIME) ^ c2, FNV1A_PRIME);
        accum[(ch1 >>> 0) & EMBEDDING_MASK] += (ch2 & 1) === 0 ? cw : -cw;
      }
    }
  }

  let normSq = 0;
  for (let i = 0; i < EMBEDDING_DIM; i++) normSq += accum[i] * accum[i];
  if (normSq <= 1e-12) return out;

  const invNorm = 127 / Math.sqrt(normSq);
  for (let i = 0; i < EMBEDDING_DIM; i++) {
    const q = Math.round(accum[i] * invNorm);
    out[i] = q > 127 ? 127 : q < -127 ? -127 : q;
  }
  return out;
}

/**
 * Packs a 128-dim Int8 vector's sign bits into a 128-bit Charikar SimHash sketch
 * (4 × Uint32 = 16 bytes) for rapid XOR + popcount Hamming pre-screening.
 */
export function computeSimHash128(vec: Int8Array): Uint32Array {
  const out = new Uint32Array(SIMHASH_WORDS);
  const len = Math.min(vec.length, EMBEDDING_DIM);
  for (let i = 0; i < len; i++) {
    if (vec[i] > 0) {
      out[i >>> 5] |= 1 << (i & 31);
    }
  }
  return out;
}

function writeSimHashInto(target: Uint32Array, wordOffset: number, vec: Int8Array): void {
  target[wordOffset] = 0;
  target[wordOffset + 1] = 0;
  target[wordOffset + 2] = 0;
  target[wordOffset + 3] = 0;
  const len = Math.min(vec.length, EMBEDDING_DIM);
  for (let i = 0; i < len; i++) {
    if (vec[i] > 0) {
      target[wordOffset + (i >>> 5)] |= 1 << (i & 31);
    }
  }
}

/** Branchless SWAR 32-bit population count. */
function popcount32(x: number): number {
  let v = x >>> 0;
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24) & 0xff;
}

/**
 * Computes Hamming distance (0..128) between two 4-word SimHash sketches.
 */
export function hammingDistance128(
  a: Uint32Array,
  aOffset: number,
  b: Uint32Array,
  bOffset = 0
): number {
  return (
    popcount32(a[aOffset] ^ b[bOffset]) +
    popcount32(a[aOffset + 1] ^ b[bOffset + 1]) +
    popcount32(a[aOffset + 2] ^ b[bOffset + 2]) +
    popcount32(a[aOffset + 3] ^ b[bOffset + 3])
  );
}

/**
 * Encodes an Int8Array into compact standard Base64 (pure JS, Node & browser safe).
 */
export function encodeDigestVector(vec: Int8Array): string {
  const bytes = new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const hasB = i + 1 < bytes.length;
    const hasC = i + 2 < bytes.length;
    const b = hasB ? bytes[i + 1] : 0;
    const c = hasC ? bytes[i + 2] : 0;
    const triplet = (a << 16) | (b << 8) | c;
    out += BASE64_CHARS[(triplet >> 18) & 63];
    out += BASE64_CHARS[(triplet >> 12) & 63];
    out += hasB ? BASE64_CHARS[(triplet >> 6) & 63] : '=';
    out += hasC ? BASE64_CHARS[triplet & 63] : '=';
  }
  return out;
}

/**
 * Decodes a Base64-encoded Int8 embedding vector back into an Int8Array.
 */
export function decodeDigestVector(b64: string | undefined): Int8Array | null {
  if (!b64 || typeof b64 !== 'string') return null;
  const clean = b64.trim();
  const len = clean.length;
  if (len === 0) return null;
  const raw = new Uint8Array(EMBEDDING_DIM);
  let outIdx = 0;
  for (let i = 0; i < len; i += 4) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    const c2 = i + 2 < len ? clean.charCodeAt(i + 2) : 61;
    const c3 = i + 3 < len ? clean.charCodeAt(i + 3) : 61;
    if (c0 >= 128 || c1 >= 128 || Number.isNaN(c1)) return null;
    const v0 = BASE64_LOOKUP[c0];
    const v1 = BASE64_LOOKUP[c1];
    if (v0 < 0 || v1 < 0) return null;
    const has2 = c2 !== 61 && i + 2 < len;
    const has3 = c3 !== 61 && i + 3 < len;
    const v2 = has2 ? (c2 < 128 ? BASE64_LOOKUP[c2] : -1) : 0;
    const v3 = has3 ? (c3 < 128 ? BASE64_LOOKUP[c3] : -1) : 0;
    if (v2 < 0 || v3 < 0) return null;
    const triplet = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outIdx >= EMBEDDING_DIM) return null;
    raw[outIdx++] = (triplet >> 16) & 0xff;
    if (has2) {
      if (outIdx >= EMBEDDING_DIM) return null;
      raw[outIdx++] = (triplet >> 8) & 0xff;
    }
    if (has3) {
      if (outIdx >= EMBEDDING_DIM) return null;
      raw[outIdx++] = triplet & 0xff;
    }
  }
  if (outIdx !== EMBEDDING_DIM) return null;
  return new Int8Array(raw.buffer);
}

/**
 * Fast integer dot-product cosine similarity over two Int8 vectors, returning [-1, 1].
 */
export function cosineInt8(a: Int8Array, b: Int8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    magA += x * x;
    magB += y * y;
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / Math.sqrt(magA * magB);
}

/**
 * Compacts verbose RP text by stripping formatting noise and redundant whitespace.
 */
const COMPACT_THINK_RE = /<think>[\s\S]*?<\/think>/gi;
const COMPACT_TILDE_RE = /~~~[\s\S]*?~~~/g;
const COMPACT_FENCE_RE = /```[\s\S]*?```/g;
const COMPACT_MD_RE = /[*_`~]+/g;
const COMPACT_BULLET_RE = /^\s*[-•*]\s+/gm;
const COMPACT_WS_RE = /[ \t]+/g;
const COMPACT_NL_RE = /\n{2,}/g;

export function compactMemoryText(raw: string): string {
  if (!raw) return '';
  let s = raw;
  if (s.indexOf('<') !== -1 && s.indexOf('</') !== -1) {
    s = s.replace(COMPACT_THINK_RE, ' ');
  }
  if (s.indexOf('~~~') !== -1) {
    s = s.replace(COMPACT_TILDE_RE, ' ');
  }
  if (s.indexOf('```') !== -1) {
    s = s.replace(COMPACT_FENCE_RE, ' ');
  }
  if (
    s.indexOf('*') !== -1 ||
    s.indexOf('_') !== -1 ||
    s.indexOf('`') !== -1 ||
    s.indexOf('~') !== -1
  ) {
    s = s.replace(COMPACT_MD_RE, '');
  }
  if (s.indexOf('-') !== -1 || s.indexOf('•') !== -1 || s.indexOf('*') !== -1) {
    s = s.replace(COMPACT_BULLET_RE, '');
  }
  if (s.indexOf('\t') !== -1 || s.indexOf('  ') !== -1) {
    s = s.replace(COMPACT_WS_RE, ' ');
  }
  if (s.indexOf('\n\n') !== -1) {
    s = s.replace(COMPACT_NL_RE, '\n');
  }
  return s.trim();
}

/**
 * Extracts top salient Unicode keywords from prose for compact digest tagging and BM25+ boost.
 */
export function extractSalientKeywords(text: string, maxCount = 6): string[] {
  const cleaned = compactMemoryText(text).toLowerCase();
  const rawWords = cleaned.match(UNICODE_KEYWORD_RE) ?? [];
  const counts = new Map<string, number>();
  const display = new Map<string, string>();
  const pushWord = (word: string) => {
    const w = word.replace(/^[-']+|[-']+$/g, '');
    if (w.length < 2 || STOPWORDS.has(w)) return;
    const stem = stemToken(w);
    counts.set(stem, (counts.get(stem) ?? 0) + 1);
    const prev = display.get(stem);
    if (!prev || w.length < prev.length) {
      display.set(stem, w);
    }
  };
  for (const word of rawWords) {
    if (CJK_HAS_RUN_RE.test(word)) {
      CJK_RUN_RE.lastIndex = 0;
      const bigrams: string[] = [];
      let m: RegExpExecArray | null;
      while ((m = CJK_RUN_RE.exec(word)) !== null) {
        emitCjkBigrams(m[0], bigrams, 12);
      }
      for (const bg of bigrams) pushWord(bg);
      if (word.length <= 6) pushWord(word);
      continue;
    }
    if (word.length >= 3) pushWord(word);
  }
  CJK_RUN_RE.lastIndex = 0;
  let cjkMatch: RegExpExecArray | null;
  while ((cjkMatch = CJK_RUN_RE.exec(cleaned)) !== null) {
    if (cjkMatch[0].length === 2 && !counts.has(stemToken(cjkMatch[0]))) {
      pushWord(cjkMatch[0]);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || (display.get(b[0])?.length ?? 0) - (display.get(a[0])?.length ?? 0))
    .slice(0, maxCount)
    .map(([stem]) => display.get(stem) ?? stem);
}

function splitSentences(text: string): string[] {
  const compact = compactMemoryText(text).replace(/\n+/g, ' ');
  return compact
    .split(/(?<=[.!?]["'”’)\]]?)\s+|(?<=[。！？])(?:\s*)/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);
}

/**
 * Deterministic, zero-API local Scene Digest builder powered by:
 *  - Thresholded LexRank eigenvector centrality (Erkan & Radev, JAIR 2004)
 *  - Gain-per-token submodular coverage + diversity greedy selection (Lin & Bilmes, ACL 2011)
 * Compresses a slice of chat messages into a compact episodic summary card
 * with auto-extracted keywords and a 128-byte Int8 vector embedding.
 */
export function buildLocalSceneDigest(params: {
  messages: ChatMessage[];
  rangeStart: number;
  rangeEnd: number;
  userName?: string;
  charName?: string;
  maxChars?: number;
  id?: string;
  createdAt?: number;
}): SceneDigest | null {
  const {
    messages,
    userName = 'User',
    charName = 'Character',
    maxChars = 420,
    createdAt = Date.now(),
  } = params;
  const start = Math.max(0, Math.floor(params.rangeStart));
  const end = Math.min(messages.length - 1, Math.floor(params.rangeEnd));
  if (start > end || messages.length === 0) return null;

  const usable: Array<{ speaker: string; text: string }> = [];
  for (let i = start; i <= end; i++) {
    const m = messages[i];
    if (!m || m.role === 'system' || m.ooc) continue;
    const text = compactMemoryText(getActiveText(m));
    if (!text) continue;
    const speaker = m.role === 'user' ? userName : m.speakerName || charName;
    usable.push({ speaker, text });
  }
  if (usable.length === 0) return null;

  const combined = usable.map((u) => u.text).join(' ');
  const keywords = extractSalientKeywords(combined, 6);

  // Gather candidate sentences (capped at 48 for O(S²) comfort on mobile)
  interface SentNode {
    order: number;
    text: string;
    raw: string;
    tf: Map<string, number>;
    tokCount: number;
    hasQuote: boolean;
    hasProperNoun: boolean;
  }
  const nodes: SentNode[] = [];
  let order = 0;
  for (const item of usable) {
    const sents = splitSentences(item.text);
    const list = sents.length > 0 ? sents : [item.text.slice(0, 180)];
    for (const s of list) {
      if (nodes.length >= 48) break;
      const toks = tokenizeForRecall(s);
      if (toks.length === 0) continue;
      const tf = new Map<string, number>();
      for (let t = 0; t < toks.length; t++) {
        tf.set(toks[t], (tf.get(toks[t]) ?? 0) + 1);
      }
      PROPER_NOUN_RE.lastIndex = 0;
      const hasProperNoun = PROPER_NOUN_RE.test(s);
      const prefixed = `${item.speaker}: ${s}`;
      nodes.push({
        order: order++,
        text: prefixed,
        raw: s,
        tf,
        tokCount: toks.length,
        hasQuote: /["“”]/.test(s),
        hasProperNoun,
      });
    }
    if (nodes.length >= 48) break;
  }
  if (nodes.length === 0) return null;

  // Build IDF-weighted sparse vectors & pairwise sentence cosine similarity matrix
  const S = nodes.length;
  const df = new Map<string, number>();
  for (let i = 0; i < S; i++) {
    for (const term of nodes[i].tf.keys()) {
      df.set(term, (df.get(term) ?? 0) + 1);
    }
  }
  const idf = new Map<string, number>();
  for (const [term, freq] of df.entries()) {
    idf.set(term, Math.log(1 + S / (freq + 0.5)));
  }

  const tfidfNorms = new Float32Array(S);
  const tfidfVecs: Array<Map<string, number>> = new Array(S);
  for (let i = 0; i < S; i++) {
    const v = new Map<string, number>();
    let sumSq = 0;
    for (const [term, count] of nodes[i].tf.entries()) {
      const w = (1 + Math.log(count)) * (idf.get(term) ?? 1);
      v.set(term, w);
      sumSq += w * w;
    }
    tfidfVecs[i] = v;
    tfidfNorms[i] = Math.sqrt(sumSq);
  }

  const simMatrix = new Float32Array(S * S);
  const degree = new Float32Array(S);
  const LEXRANK_THRESHOLD = 0.10;
  for (let i = 0; i < S; i++) {
    const vi = tfidfVecs[i];
    const ni = tfidfNorms[i];
    if (ni <= 0) continue;
    for (let j = i + 1; j < S; j++) {
      const nj = tfidfNorms[j];
      if (nj <= 0) continue;
      let dot = 0;
      const vj = tfidfVecs[j];
      const [small, large] = vi.size <= vj.size ? [vi, vj] : [vj, vi];
      for (const [term, w] of small.entries()) {
        const w2 = large.get(term);
        if (w2 !== undefined) dot += w * w2;
      }
      const cos = dot / (ni * nj);
      simMatrix[i * S + j] = cos;
      simMatrix[j * S + i] = cos;
      if (cos >= LEXRANK_THRESHOLD) {
        degree[i] += cos;
        degree[j] += cos;
      }
    }
  }

  // Thresholded LexRank power iteration (d = 0.85)
  let lex = new Float32Array(S).fill(1 / S);
  const nextLex = new Float32Array(S);
  const d = 0.85;
  if (S > 1) {
    for (let iter = 0; iter < 16; iter++) {
      nextLex.fill((1 - d) / S);
      for (let j = 0; j < S; j++) {
        const degJ = degree[j];
        if (degJ <= 1e-12) continue;
        const contrib = (d * lex[j]) / degJ;
        for (let i = 0; i < S; i++) {
          if (i === j) continue;
          const w = simMatrix[i * S + j];
          if (w >= LEXRANK_THRESHOLD) {
            nextLex[i] += contrib * w;
          }
        }
      }
      lex.set(nextLex);
    }
  }

  // Prior salience combining LexRank centrality + gentle dialogue/proper-noun cues
  let maxLex = 0;
  for (let i = 0; i < S; i++) if (lex[i] > maxLex) maxLex = lex[i];
  const baseSalience = new Float32Array(S);
  for (let i = 0; i < S; i++) {
    const normL = maxLex > 1e-12 ? lex[i] / maxLex : 1 / S;
    const quoteBoost = nodes[i].hasQuote ? 0.14 : 0;
    const entityBoost = nodes[i].hasProperNoun ? 0.08 : 0;
    const lenFactor = nodes[i].raw.length > 210 ? 0.82 : nodes[i].raw.length < 28 ? 0.72 : 1.0;
    baseSalience[i] = (0.65 * normL + 0.35 * (Math.min(1, degree[i] / Math.max(1, S * 0.25))) + quoteBoost + entityBoost) * lenFactor;
  }

  // Submodular greedy selection (coverage + diversity per sqrt(cost)) inspired by Lin & Bilmes (ACL 2011)
  const selectedIndices: number[] = [];
  const chosenSet = new Uint8Array(S);
  const maxCovered = new Float32Array(S);
  let usedChars = 0;
  const maxSentences = 5;

  while (selectedIndices.length < maxSentences) {
    let bestIdx = -1;
    let bestGainPerCost = -Infinity;

    for (let i = 0; i < S; i++) {
      if (chosenSet[i]) continue;
      const clippedLen = Math.min(180, nodes[i].text.length);
      const addedChars = clippedLen + (selectedIndices.length > 0 ? 1 : 0);
      if (selectedIndices.length > 0 && usedChars + addedChars > maxChars) continue;

      // Submodular facility-location coverage gain + redundancy penalty
      let coverageGain = baseSalience[i] * 0.9;
      for (let j = 0; j < S; j++) {
        const s = i === j ? 1.0 : simMatrix[i * S + j];
        const inc = Math.max(0, s - maxCovered[j]);
        coverageGain += inc * (0.35 + baseSalience[j] * 0.35);
      }

      let maxSimToSelected = 0;
      for (let k = 0; k < selectedIndices.length; k++) {
        const s = simMatrix[i * S + selectedIndices[k]];
        if (s > maxSimToSelected) maxSimToSelected = s;
      }
      // Penalize near-duplicate sentences heavily so each line adds fresh plot value
      const dupMultiplier =
        maxSimToSelected >= 0.65 ? 0.08 : Math.max(0.15, 1 - 0.65 * maxSimToSelected);
      const diversityAdjusted = coverageGain * dupMultiplier;
      const gainPerCost = diversityAdjusted / Math.sqrt(Math.max(24, clippedLen));

      if (gainPerCost > bestGainPerCost) {
        bestGainPerCost = gainPerCost;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) break;
    chosenSet[bestIdx] = 1;
    selectedIndices.push(bestIdx);
    const clippedLen = Math.min(180, nodes[bestIdx].text.length);
    usedChars += clippedLen + (selectedIndices.length > 1 ? 1 : 0);
    for (let j = 0; j < S; j++) {
      const s = bestIdx === j ? 1.0 : simMatrix[bestIdx * S + j];
      if (s > maxCovered[j]) maxCovered[j] = s;
    }
  }

  // Restore chronological story reading order
  selectedIndices.sort((a, b) => nodes[a].order - nodes[b].order);
  const digestLines = selectedIndices.map((idx) => {
    const txt = nodes[idx].text;
    return txt.length > 180 ? `${txt.slice(0, 177).trimEnd()}...` : txt;
  });
  const digestText = digestLines.join('\n').trim();
  if (!digestText) return null;

  const titleKeys = keywords.slice(0, 3).join(', ');
  const title = titleKeys
    ? `Turns #${start}–#${end} · ${titleKeys}`
    : `Turns #${start}–#${end}`;
  const vec = encodeDigestVector(computeInt8Embedding(`${titleKeys} ${digestText}`));
  const id = params.id ?? `dig-${start}-${end}-${createdAt.toString(36)}`;

  return {
    id,
    rangeStart: start,
    rangeEnd: end,
    title,
    text: digestText,
    keywords,
    vec,
    createdAt,
  };
}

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
      typeof obj.vec === 'string' && decodeDigestVector(obj.vec) !== null ? obj.vec : undefined;
    const neuralVec =
      typeof obj.neuralVec === 'string' &&
      obj.neuralVec.length <= 16384 &&
      decodeInt8Base64(obj.neuralVec) !== null
        ? obj.neuralVec
        : undefined;
    const neuralModel =
      neuralVec && typeof obj.neuralModel === 'string' && obj.neuralModel.trim()
        ? obj.neuralModel.trim().slice(0, 120)
        : undefined;
    out.push({
      id: obj.id,
      rangeStart,
      rangeEnd,
      ...(typeof obj.title === 'string' && obj.title.trim() ? { title: obj.title.trim().slice(0, 100) } : {}),
      text: text.slice(0, 2000),
      keywords,
      ...(vec ? { vec } : {}),
      ...(neuralVec ? { neuralVec } : {}),
      ...(neuralModel ? { neuralModel } : {}),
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

// =============================================================================
// Contiguous Structure-of-Arrays (SoA) TypedArray Memory Slab (`StableSlab`)
// =============================================================================

interface CachedSlabEntry {
  sourceText: string;
  sourceTitle: string;
  sourceKeywordsRef: string[] | undefined;
  sourceKeywordsSig: string;
  sourceVecB64: string | undefined;
  tokens: string[];
  tokenCount: number;
  tokenCounts: Map<string, number>;
  keywords: string[];
  entities: string[];
  snippet: string;
  vec: Int8Array;
  vecNorm: number;
}

const SLAB_TURN_CACHE = new WeakMap<ChatMessage, CachedSlabEntry>();
const SLAB_SHORT_TURN_CACHE = new WeakMap<ChatMessage, string>();
const SLAB_DIGEST_CACHE = new WeakMap<SceneDigest, CachedSlabEntry>();

function computeVectorNorm(vec: Int8Array): number {
  let mag = 0;
  for (let i = 0; i < vec.length; i++) {
    const x = vec[i];
    mag += x * x;
  }
  return mag > 0 ? Math.sqrt(mag) : 0;
}

function buildSlabEntry(
  sourceText: string,
  sourceTitle: string,
  sourceKeywordsSig: string,
  textForIndex: string,
  snippet: string,
  existingVecB64: string | undefined,
  existingKeywords: string[] | undefined,
  maxKeywords: number,
  computeVec: boolean
): CachedSlabEntry {
  const toks = tokenizeForRecall(textForIndex);
  const tc = new Map<string, number>();
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i];
    tc.set(tok, (tc.get(tok) ?? 0) + 1);
  }
  const vec = computeVec
    ? (decodeDigestVector(existingVecB64) ?? computeInt8Embedding(textForIndex))
    : new Int8Array(0);
  const keywords = existingKeywords ?? extractSalientKeywords(textForIndex, maxKeywords);
  const entities = extractEntitiesForGraph(textForIndex, keywords, 12);
  return {
    sourceText,
    sourceTitle,
    sourceKeywordsRef: existingKeywords,
    sourceKeywordsSig,
    sourceVecB64: existingVecB64,
    tokens: toks,
    tokenCount: Math.max(1, toks.length),
    tokenCounts: tc,
    keywords,
    entities,
    snippet,
    vec,
    vecNorm: vec.length === EMBEDDING_DIM ? computeVectorNorm(vec) : 0,
  };
}

export interface StableSlabCandidateMeta {
  id: string;
  source: 'digest' | 'turn';
  rangeStart: number;
  rangeEnd: number;
  title: string;
  text: string;
  keywords: string[];
  entities: string[];
  pinned: boolean;
  tokenCount: number;
  tokenCounts: Map<string, number>;
  vec: Int8Array;
  vecNorm: number;
}

/**
 * Contiguous Structure-of-Arrays (SoA) TypedArray slab storing:
 *  - Flat Int8 vector matrix (`N × 128` bytes)
 *  - Precomputed Float32 L2 norms (`N × 4` bytes)
 *  - Packed 128-bit Charikar SimHash sketches (`N × 16` bytes)
 *  - CSR inverted posting lists (`postingDocs`, `postingTfs`)
 *  - CSR bipartite Entity ↔ Memory adjacency lists for Personalized PageRank
 */
export interface StableSlab {
  count: number;
  hasVectors: boolean;
  vectors: Int8Array;
  norms: Float32Array;
  simhash: Uint32Array;
  tokenCounts: Uint32Array;
  rangeStarts: Uint32Array;
  rangeEnds: Uint32Array;
  /** Bit 0 = pinned, Bit 1 = digest */
  flags: Uint8Array;
  avgDocLen: number;
  // CSR Inverted Postings
  termIdMap: Map<string, number>;
  termOffsets: Uint32Array;
  termLengths: Uint32Array;
  postingDocs: Uint32Array;
  postingTfs: Uint16Array;
  // CSR Bipartite Entity ↔ Doc Graph
  entityCount: number;
  entityIdMap: Map<string, number>;
  entityOffsets: Uint32Array;
  entityDegrees: Uint32Array;
  entityDocs: Uint32Array;
  docEntityOffsets: Uint32Array;
  docEntityDegrees: Uint32Array;
  docEntities: Uint32Array;
  // Metadata references aligned by index
  meta: StableSlabCandidateMeta[];
}

export function buildStableSlab(
  candidates: StableSlabCandidateMeta[],
  includeVectors: boolean
): StableSlab {
  const N = candidates.length;
  const vectors = new Int8Array(includeVectors ? N * EMBEDDING_DIM : 0);
  const norms = new Float32Array(includeVectors ? N : 0);
  const simhash = new Uint32Array(includeVectors ? N * SIMHASH_WORDS : 0);
  const tokenCounts = new Uint32Array(N);
  const rangeStarts = new Uint32Array(N);
  const rangeEnds = new Uint32Array(N);
  const flags = new Uint8Array(N);

  const termDocs: number[][] = [];
  const termTfs: number[][] = [];
  const termIdMap = new Map<string, number>();
  const entityDocsTmp: number[][] = [];
  const docEntityLists: number[][] = new Array(N);
  const entityIdMap = new Map<string, number>();

  let totalDocLen = 0;
  let totalPostings = 0;
  let totalEntEdges = 0;

  for (let i = 0; i < N; i++) {
    const c = candidates[i];
    tokenCounts[i] = c.tokenCount;
    totalDocLen += c.tokenCount;
    rangeStarts[i] = Math.max(0, c.rangeStart);
    rangeEnds[i] = Math.max(0, c.rangeEnd);
    flags[i] = (c.pinned ? 1 : 0) | (c.source === 'digest' ? 2 : 0);

    if (includeVectors && c.vec.length === EMBEDDING_DIM) {
      const vecOff = i * EMBEDDING_DIM;
      vectors.set(c.vec, vecOff);
      norms[i] = c.vecNorm;
      writeSimHashInto(simhash, i * SIMHASH_WORDS, c.vec);
    }

    for (const [term, tf] of c.tokenCounts.entries()) {
      let tid = termIdMap.get(term);
      if (tid === undefined) {
        tid = termDocs.length;
        termIdMap.set(term, tid);
        termDocs.push([]);
        termTfs.push([]);
      }
      termDocs[tid].push(i);
      termTfs[tid].push(tf > 65535 ? 65535 : tf);
      totalPostings++;
    }

    // Deduplicate up to 12 entities per doc without allocating a Set
    const dEnts: number[] = [];
    for (let eIdx = 0; eIdx < c.entities.length; eIdx++) {
      const ent = c.entities[eIdx];
      let eid = entityIdMap.get(ent);
      if (eid === undefined) {
        eid = entityDocsTmp.length;
        entityIdMap.set(ent, eid);
        entityDocsTmp.push([]);
      }
      let dup = false;
      for (let d = 0; d < dEnts.length; d++) {
        if (dEnts[d] === eid) {
          dup = true;
          break;
        }
      }
      if (!dup) {
        dEnts.push(eid);
        entityDocsTmp[eid].push(i);
        totalEntEdges++;
      }
    }
    docEntityLists[i] = dEnts;
  }

  // Pack CSR Inverted Posting Lists
  const numTerms = termDocs.length;
  const termOffsets = new Uint32Array(numTerms);
  const termLengths = new Uint32Array(numTerms);
  const postingDocs = new Uint32Array(totalPostings);
  const postingTfs = new Uint16Array(totalPostings);
  let pCursor = 0;
  for (let tid = 0; tid < numTerms; tid++) {
    const docsArr = termDocs[tid];
    const tfsArr = termTfs[tid];
    const len = docsArr.length;
    termOffsets[tid] = pCursor;
    termLengths[tid] = len;
    for (let k = 0; k < len; k++) {
      postingDocs[pCursor] = docsArr[k];
      postingTfs[pCursor] = tfsArr[k];
      pCursor++;
    }
  }

  // Pack CSR Entity -> Doc adjacency
  const entityCount = entityDocsTmp.length;
  const entityOffsets = new Uint32Array(entityCount);
  const entityDegrees = new Uint32Array(entityCount);
  const entityDocs = new Uint32Array(totalEntEdges);
  let eCursor = 0;
  for (let eid = 0; eid < entityCount; eid++) {
    const list = entityDocsTmp[eid];
    const len = list.length;
    entityOffsets[eid] = eCursor;
    entityDegrees[eid] = len;
    for (let k = 0; k < len; k++) {
      entityDocs[eCursor++] = list[k];
    }
  }

  // Pack CSR Doc -> Entity adjacency
  const docEntityOffsets = new Uint32Array(N);
  const docEntityDegrees = new Uint32Array(N);
  const docEntities = new Uint32Array(totalEntEdges);
  let dCursor = 0;
  for (let i = 0; i < N; i++) {
    const list = docEntityLists[i];
    docEntityOffsets[i] = dCursor;
    docEntityDegrees[i] = list.length;
    for (let k = 0; k < list.length; k++) {
      docEntities[dCursor++] = list[k];
    }
  }

  return {
    count: N,
    hasVectors: includeVectors,
    vectors,
    norms,
    simhash,
    tokenCounts,
    rangeStarts,
    rangeEnds,
    flags,
    avgDocLen: N > 0 ? Math.max(1, totalDocLen / N) : 1,
    termIdMap,
    termOffsets,
    termLengths,
    postingDocs,
    postingTfs,
    entityCount,
    entityIdMap,
    entityOffsets,
    entityDegrees,
    entityDocs,
    docEntityOffsets,
    docEntityDegrees,
    docEntities,
    meta: candidates,
  };
}

/**
 * Computes cosine similarity between two entries inside a contiguous `StableSlab`.
 */
function cosineSlabPair(slab: StableSlab, idxA: number, idxB: number): number {
  if (!slab.hasVectors) return 0;
  const nA = slab.norms[idxA];
  const nB = slab.norms[idxB];
  if (nA <= 0 || nB <= 0) return 0;
  const offA = idxA * EMBEDDING_DIM;
  const offB = idxB * EMBEDDING_DIM;
  const vecs = slab.vectors;
  let dot = 0;
  for (let k = 0; k < EMBEDDING_DIM; k++) {
    dot += vecs[offA + k] * vecs[offB + k];
  }
  return dot / (nA * nB);
}

/**
 * Computes cosine similarity between an external query Int8 vector and slab entry `idx`.
 */
function cosineQueryToSlab(
  queryVec: Int8Array,
  queryNorm: number,
  slab: StableSlab,
  idx: number
): number {
  const candNorm = slab.norms[idx];
  if (queryNorm <= 0 || candNorm <= 0) return 0;
  const off = idx * EMBEDDING_DIM;
  const vecs = slab.vectors;
  let dot = 0;
  for (let k = 0; k < EMBEDDING_DIM; k++) {
    dot += queryVec[k] * vecs[off + k];
  }
  return dot / (queryNorm * candNorm);
}

/**
 * Runs bounded sparse active-frontier Personalized PageRank
 * (Haveliwala 2002; HippoRAG NeurIPS 2024) over the CSR bipartite
 * Entity ↔ Memory graph. Touches only reachable frontier nodes instead of
 * scanning all `E` entities and `N` docs on every hop.
 */
function computeEntityGraphPpr(
  slab: StableSlab,
  seedEntityIds: number[],
  tombstones?: Uint8Array | null,
  hotEntEdges?: Map<number, number[]> | null,
  hotDocEnts?: number[][] | null,
  hotCount = 0,
  totalEntityCount = slab.entityCount
): { docScores: Float32Array; activatedDocs: number } {
  const coldN = slab.count;
  const N = coldN + hotCount;
  const E = totalEntityCount;
  const docScores = new Float32Array(N);
  if (N === 0 || E === 0 || seedEntityIds.length === 0) {
    return { docScores, activatedDocs: 0 };
  }

  // Inverse-degree weighting prevents generic high-degree hub entities from flooding PPR
  const teleport = new Float32Array(E);
  const activeSeeds: number[] = [];
  let teleSum = 0;
  for (let i = 0; i < seedEntityIds.length; i++) {
    const eid = seedEntityIds[i];
    const coldDeg = eid < slab.entityCount ? slab.entityDegrees[eid] : 0;
    const hotDeg = hotEntEdges ? (hotEntEdges.get(eid)?.length ?? 0) : 0;
    const deg = coldDeg + hotDeg;
    if (deg === 0) continue;
    const w = 1 / Math.log2(deg + 2);
    if (teleport[eid] === 0) activeSeeds.push(eid);
    teleport[eid] += w;
    teleSum += w;
  }
  if (teleSum <= 1e-12) return { docScores, activatedDocs: 0 };

  const entMass = new Float32Array(E);
  const nextEntMass = new Float32Array(E);
  const docMass = new Float32Array(N);
  const docSeen = new Uint8Array(N);
  const nextEntSeen = new Uint8Array(E);

  const activeEnts: number[] = [];
  for (let i = 0; i < activeSeeds.length; i++) {
    const eid = activeSeeds[i];
    const normW = teleport[eid] / teleSum;
    teleport[eid] = normW;
    entMass[eid] = normW;
    activeEnts.push(eid);
  }

  const activeDocs: number[] = [];
  const nextActiveEnts: number[] = [];
  const coldEntCount = slab.entityCount;

  for (let hop = 0; hop < PPR_HOPS; hop++) {
    // Half-step 1: active Entities -> Docs
    activeDocs.length = 0;
    for (let i = 0; i < activeEnts.length; i++) {
      const e = activeEnts[i];
      const m = entMass[e];
      entMass[e] = 0;
      if (m <= 1e-9) continue;

      const coldDeg = e < coldEntCount ? slab.entityDegrees[e] : 0;
      const hotList = hotEntEdges ? hotEntEdges.get(e) : undefined;
      const hotDeg = hotList ? hotList.length : 0;
      const totalDeg = coldDeg + hotDeg;
      if (totalDeg === 0) continue;

      const share = ((1 - PPR_ALPHA) * m) / totalDeg;
      if (coldDeg > 0) {
        const off = slab.entityOffsets[e];
        for (let k = 0; k < coldDeg; k++) {
          const doc = slab.entityDocs[off + k];
          if (tombstones && tombstones[doc]) continue;
          if (!docSeen[doc]) {
            docSeen[doc] = 1;
            activeDocs.push(doc);
          }
          docMass[doc] += share;
        }
      }
      if (hotList) {
        for (let k = 0; k < hotList.length; k++) {
          const doc = hotList[k];
          if (!docSeen[doc]) {
            docSeen[doc] = 1;
            activeDocs.push(doc);
          }
          docMass[doc] += share;
        }
      }
    }

    const hopWeight = hop === 0 ? 1.0 : Math.pow(0.65, hop);
    if (hop + 1 >= PPR_HOPS) {
      for (let i = 0; i < activeDocs.length; i++) {
        const d = activeDocs[i];
        docScores[d] += docMass[d] * hopWeight;
        docMass[d] = 0;
        docSeen[d] = 0;
      }
      break;
    }

    // Half-step 2: active Docs -> Entities (with restart teleportation)
    nextActiveEnts.length = 0;
    for (let i = 0; i < activeSeeds.length; i++) {
      const e = activeSeeds[i];
      nextEntMass[e] = PPR_ALPHA * teleport[e];
      if (!nextEntSeen[e]) {
        nextEntSeen[e] = 1;
        nextActiveEnts.push(e);
      }
    }

    for (let i = 0; i < activeDocs.length; i++) {
      const d = activeDocs[i];
      const dm = docMass[d];
      docScores[d] += dm * hopWeight;
      docMass[d] = 0;
      docSeen[d] = 0;
      if (dm <= 1e-9) continue;

      if (d < coldN) {
        const off = slab.docEntityOffsets[d];
        const deg = slab.docEntityDegrees[d];
        if (deg === 0) continue;
        const share = ((1 - PPR_ALPHA) * dm) / deg;
        for (let k = 0; k < deg; k++) {
          const eid = slab.docEntities[off + k];
          if (!nextEntSeen[eid]) {
            nextEntSeen[eid] = 1;
            nextActiveEnts.push(eid);
          }
          nextEntMass[eid] += share;
        }
      } else if (hotDocEnts) {
        const ents = hotDocEnts[d - coldN];
        if (!ents || ents.length === 0) continue;
        const share = ((1 - PPR_ALPHA) * dm) / ents.length;
        for (let k = 0; k < ents.length; k++) {
          const eid = ents[k];
          if (!nextEntSeen[eid]) {
            nextEntSeen[eid] = 1;
            nextActiveEnts.push(eid);
          }
          nextEntMass[eid] += share;
        }
      }
    }

    activeEnts.length = 0;
    for (let i = 0; i < nextActiveEnts.length; i++) {
      const e = nextActiveEnts[i];
      entMass[e] = nextEntMass[e];
      nextEntMass[e] = 0;
      nextEntSeen[e] = 0;
      activeEnts.push(e);
    }
  }

  let activatedDocs = 0;
  for (let d = 0; d < N; d++) {
    if (docScores[d] > 1e-6) activatedDocs++;
  }
  return { docScores, activatedDocs };
}

interface WarmRecallCache {
  key: string;
  digests: SceneDigest[];
  dIds: string[];
  dStarts: Int32Array;
  dEnds: Int32Array;
  dPinned: Uint8Array;
  dTitles: string[];
  dTexts: string[];
  dVecs: Array<string | undefined>;
  dKwRefs: Array<string[] | undefined>;
  dKwLens: Int32Array;
  messages: ChatMessage[];
  mIds: string[];
  mRoles: string[];
  mSwipes: Int32Array;
  mFlags: Uint8Array;
  mSpeakers: Array<string | undefined>;
  mTexts: string[];
  result: MemoryRecallResult;
}

/**
 * Two-Tier Hot/Cold Incremental Memory Slab session.
 * Keeps the packed TypedArray `StableSlab` resident across turns and applies
 * single-turn edits/appends/removals via a lightweight tombstone + hot overlay,
 * auto-compacting only when churn exceeds 15% (or 32 entries).
 */
export class MemorySlabSession {
  coldSlab: StableSlab | null = null;
  coldIdToSlot = new Map<string, number>();
  coldDocLenSum = 0;
  tombstones = new Uint8Array(0);
  tombstoneCount = 0;
  termDfRemoved = new Map<number, number>();
  private seenScratch = new Uint8Array(0);
  private tombScratch = new Uint8Array(0);
  private lastIncludeVectors = false;
  private lastQueryCache: WarmRecallCache | null = null;

  reset(): void {
    this.coldSlab = null;
    this.coldIdToSlot.clear();
    this.coldDocLenSum = 0;
    this.tombstones = new Uint8Array(0);
    this.tombstoneCount = 0;
    this.termDfRemoved.clear();
    this.seenScratch = new Uint8Array(0);
    this.tombScratch = new Uint8Array(0);
    this.lastIncludeVectors = false;
    this.lastQueryCache = null;
  }

  getCachedQueryResult(
    key: string,
    digests: SceneDigest[],
    messages: ChatMessage[]
  ): MemoryRecallResult | null {
    const c = this.lastQueryCache;
    if (!c || c.key !== key || c.digests.length !== digests.length || c.messages.length !== messages.length) {
      return null;
    }
    for (let i = 0; i < digests.length; i++) {
      const d = digests[i];
      if (
        d !== c.digests[i] ||
        d.id !== c.dIds[i] ||
        d.rangeStart !== c.dStarts[i] ||
        d.rangeEnd !== c.dEnds[i] ||
        (d.pinned ? 1 : 0) !== c.dPinned[i] ||
        (d.title ?? '') !== c.dTitles[i] ||
        d.text !== c.dTexts[i] ||
        d.vec !== c.dVecs[i] ||
        d.keywords !== c.dKwRefs[i] ||
        (d.keywords?.length ?? 0) !== c.dKwLens[i]
      ) {
        return null;
      }
    }
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (
        m !== c.messages[i] ||
        m.id !== c.mIds[i] ||
        m.role !== c.mRoles[i] ||
        m.activeSwipeIndex !== c.mSwipes[i] ||
        ((m.ooc ? 1 : 0) | (m.pinned ? 2 : 0)) !== c.mFlags[i] ||
        m.speakerName !== c.mSpeakers[i] ||
        getActiveText(m) !== c.mTexts[i]
      ) {
        return null;
      }
    }
    return { ...c.result, items: c.result.items.slice() };
  }

  setCachedQueryResult(
    key: string,
    digests: SceneDigest[],
    messages: ChatMessage[],
    result: MemoryRecallResult
  ): void {
    const dLen = digests.length;
    const dStarts = new Int32Array(dLen);
    const dEnds = new Int32Array(dLen);
    const dPinned = new Uint8Array(dLen);
    const dKwLens = new Int32Array(dLen);
    const dIds = new Array<string>(dLen);
    const dTitles = new Array<string>(dLen);
    const dTexts = new Array<string>(dLen);
    const dVecs = new Array<string | undefined>(dLen);
    const dKwRefs = new Array<string[] | undefined>(dLen);
    for (let i = 0; i < dLen; i++) {
      const d = digests[i];
      dIds[i] = d.id;
      dStarts[i] = d.rangeStart;
      dEnds[i] = d.rangeEnd;
      dPinned[i] = d.pinned ? 1 : 0;
      dTitles[i] = d.title ?? '';
      dTexts[i] = d.text;
      dVecs[i] = d.vec;
      dKwRefs[i] = d.keywords;
      dKwLens[i] = d.keywords?.length ?? 0;
    }

    const mLen = messages.length;
    const mIds = new Array<string>(mLen);
    const mRoles = new Array<string>(mLen);
    const mSwipes = new Int32Array(mLen);
    const mFlags = new Uint8Array(mLen);
    const mSpeakers = new Array<string | undefined>(mLen);
    const mTexts = new Array<string>(mLen);
    for (let i = 0; i < mLen; i++) {
      const m = messages[i];
      mIds[i] = m.id;
      mRoles[i] = m.role;
      mSwipes[i] = m.activeSwipeIndex;
      mFlags[i] = (m.ooc ? 1 : 0) | (m.pinned ? 2 : 0);
      mSpeakers[i] = m.speakerName;
      mTexts[i] = getActiveText(m);
    }

    this.lastQueryCache = {
      key,
      digests: digests.slice(),
      dIds,
      dStarts,
      dEnds,
      dPinned,
      dTitles,
      dTexts,
      dVecs,
      dKwRefs,
      dKwLens,
      messages: messages.slice(),
      mIds,
      mRoles,
      mSwipes,
      mFlags,
      mSpeakers,
      mTexts,
      result,
    };
  }

  reconcile(
    candidates: StableSlabCandidateMeta[],
    includeVectors: boolean
  ): {
    coldSlab: StableSlab;
    tombstones: Uint8Array | null;
    tombstoneCount: number;
    hotEntries: StableSlabCandidateMeta[];
    liveCount: number;
    avgDocLen: number;
    termDfRemoved: Map<number, number> | null;
  } {
    const canReuse =
      this.coldSlab !== null && (!includeVectors || this.lastIncludeVectors);

    if (!canReuse) {
      return this.compact(candidates, includeVectors);
    }

    const slab = this.coldSlab!;
    const coldN = slab.count;
    if (this.seenScratch.length < coldN) {
      this.seenScratch = new Uint8Array(coldN);
    } else {
      this.seenScratch.fill(0, 0, coldN);
    }
    if (this.tombScratch.length < coldN) {
      this.tombScratch = new Uint8Array(coldN);
    } else {
      this.tombScratch.fill(0, 0, coldN);
    }
    const seenCold = this.seenScratch;
    const hotEntries: StableSlabCandidateMeta[] = [];
    const nextTombstones = this.tombScratch;
    let nextTombstoneCount = 0;

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const slot = this.coldIdToSlot.get(c.id);
      if (slot !== undefined) {
        const old = slab.meta[slot];
        if (
          old.tokenCount === c.tokenCount &&
          old.tokenCounts === c.tokenCounts &&
          old.pinned === c.pinned &&
          old.rangeStart === c.rangeStart &&
          old.rangeEnd === c.rangeEnd &&
          old.title === c.title &&
          old.text === c.text &&
          old.source === c.source &&
          old.vec === c.vec
        ) {
          seenCold[slot] = 1;
          continue;
        }
      }
      hotEntries.push(c);
    }

    for (let s = 0; s < coldN; s++) {
      if (!seenCold[s]) {
        nextTombstones[s] = 1;
        nextTombstoneCount++;
      }
    }

    const churnLimit = Math.max(32, Math.floor(coldN * 0.15));
    if (hotEntries.length > churnLimit || nextTombstoneCount > churnLimit) {
      return this.compact(candidates, includeVectors);
    }

    // Track exact doc-length sum and DF delta only if tombstones changed
    let tombChanged = nextTombstoneCount !== this.tombstoneCount;
    if (!tombChanged && nextTombstoneCount > 0) {
      for (let s = 0; s < coldN; s++) {
        if (nextTombstones[s] !== this.tombstones[s]) {
          tombChanged = true;
          break;
        }
      }
    }
    if (tombChanged) {
      if (this.tombstones.length !== coldN) {
        this.tombstones = new Uint8Array(coldN);
      }
      this.tombstones.set(nextTombstones.subarray(0, coldN));
      this.tombstoneCount = nextTombstoneCount;
      this.termDfRemoved.clear();
      if (nextTombstoneCount > 0) {
        for (let s = 0; s < coldN; s++) {
          if (!this.tombstones[s]) continue;
          const m = slab.meta[s];
          for (const term of m.tokenCounts.keys()) {
            const tid = slab.termIdMap.get(term);
            if (tid !== undefined) {
              this.termDfRemoved.set(tid, (this.termDfRemoved.get(tid) ?? 0) + 1);
            }
          }
        }
      }
    }

    let docLenSum = this.coldDocLenSum;
    if (this.tombstoneCount > 0) {
      for (let s = 0; s < coldN; s++) {
        if (this.tombstones[s]) docLenSum -= slab.tokenCounts[s];
      }
    }
    for (let i = 0; i < hotEntries.length; i++) {
      docLenSum += hotEntries[i].tokenCount;
    }
    const liveCount = coldN - this.tombstoneCount + hotEntries.length;
    const avgDocLen = liveCount > 0 ? Math.max(1, docLenSum / liveCount) : 1;

    return {
      coldSlab: slab,
      tombstones: this.tombstoneCount > 0 ? this.tombstones : null,
      tombstoneCount: this.tombstoneCount,
      hotEntries,
      liveCount,
      avgDocLen,
      termDfRemoved: this.tombstoneCount > 0 ? this.termDfRemoved : null,
    };
  }

  private compact(
    candidates: StableSlabCandidateMeta[],
    includeVectors: boolean
  ) {
    const slab = buildStableSlab(candidates, includeVectors);
    this.coldSlab = slab;
    this.lastIncludeVectors = includeVectors;
    this.coldIdToSlot.clear();
    let docLenSum = 0;
    for (let i = 0; i < candidates.length; i++) {
      this.coldIdToSlot.set(candidates[i].id, i);
      docLenSum += candidates[i].tokenCount;
    }
    this.coldDocLenSum = docLenSum;
    this.tombstones = new Uint8Array(candidates.length);
    this.tombstoneCount = 0;
    this.termDfRemoved.clear();
    return {
      coldSlab: slab,
      tombstones: null,
      tombstoneCount: 0,
      hotEntries: [] as StableSlabCandidateMeta[],
      liveCount: slab.count,
      avgDocLen: slab.avgDocLen,
      termDfRemoved: null,
    };
  }
}

/**
 * Formats recalled episodic memory snippets into a clean dynamic prompt block.
 */
export function formatRecalledMemoryBlock(items: RecalledMemoryItem[]): string {
  if (items.length === 0) return '';
  const lines = items.map((item) => {
    const label = item.title || `Turns #${item.rangeStart}–#${item.rangeEnd}`;
    return `- [${label}] ${item.text.replace(/\n+/g, ' / ')}`;
  });
  return `[Recalled Earlier Scenes]\n${lines.join('\n')}`;
}

/**
 * Multi-signal hybrid memory recall backed by the contiguous SoA `StableSlab` arena:
 *  1. SimHash 128-bit Hamming pre-screening (Charikar, STOC 2002)
 *  2. BM25+ lexical scoring over CSR inverted postings (Lv & Zhai, CIKM 2011)
 *  3. Int8 quantized cosine similarity (128 bytes/entry)
 *  4. Entity-Association Graph Personalized PageRank (HippoRAG, NeurIPS 2024; Haveliwala, WWW 2002)
 *  5. ACT-R base-level activation decay (Anderson & Schooler, Psychological Science 1991)
 *  6. Reciprocal Rank Fusion (Cormack, Clarke & Büttcher, SIGIR 2009)
 *  7. Maximal Marginal Relevance diversity rerank (Carbonell & Goldstein, SIGIR 1998)
 */
export function recallMemoryDigests(params: {
  mode: MemoryRecallMode;
  digests?: SceneDigest[];
  messages?: ChatMessage[];
  queryText?: string;
  excludeAfterIndex?: number;
  topK?: number;
  maxTokens?: number;
  recentQueryCount?: number;
  userName?: string;
  charName?: string;
  /** Optional resident hot/cold slab session to skip rebuilding TypedArrays across turns. */
  session?: MemorySlabSession;
  /** Optional dense neural query embedding from /api/embeddings (fused into RRF when present). */
  queryNeuralVec?: Int8Array | null;
  /** Optional neural model ID matching SceneDigest.neuralModel. */
  neuralModel?: string;
}): MemoryRecallResult {
  const mode = normalizeMemoryRecallMode(params.mode);
  if (mode === 'off') {
    return {
      mode: 'off',
      items: [],
      totalTokens: 0,
      candidateCount: 0,
      formattedBlock: '',
    };
  }

  const topK = Math.max(1, Math.min(12, Math.floor(params.topK ?? DEFAULT_RECALL_TOP_K)));
  const maxTokens = Math.max(48, Math.min(2048, Math.floor(params.maxTokens ?? DEFAULT_RECALL_BUDGET)));
  const digests = params.digests ?? [];
  const messages = params.messages ?? [];
  const userName = params.userName ?? 'User';
  const charName = params.charName ?? 'Character';
  const recentQueryCount = Math.max(1, Math.min(8, params.recentQueryCount ?? 3));

  const cutoff =
    typeof params.excludeAfterIndex === 'number' && Number.isFinite(params.excludeAfterIndex)
      ? Math.floor(params.excludeAfterIndex)
      : Math.max(0, messages.length - DEFAULT_KEEP_RECENT_MESSAGES);

  // Build query from explicit text or the most recent non-system/OOC messages
  let querySource = (params.queryText ?? '').trim();
  if (!querySource && messages.length > 0) {
    const tailParts: string[] = [];
    for (let i = messages.length - 1; i >= 0 && tailParts.length < recentQueryCount; i--) {
      const m = messages[i];
      if (!m || m.role === 'system' || m.ooc) continue;
      const t = compactMemoryText(getActiveText(m));
      if (t) tailParts.push(t.slice(-300));
    }
    querySource = tailParts.join(' ');
  }

  const queryNeuralVec =
    params.queryNeuralVec && params.queryNeuralVec.length > 0 ? params.queryNeuralVec : null;
  const neuralModelFilter = params.neuralModel?.trim() || '';
  const neuralCacheTag = queryNeuralVec
    ? `|nv:${neuralModelFilter}:${queryNeuralVec.length}:${queryNeuralVec[0]}:${queryNeuralVec[queryNeuralVec.length >> 1]}`
    : '';
  const recallCacheKey = params.session
    ? `${mode}|${topK}|${maxTokens}|${recentQueryCount}|${userName}|${charName}|${cutoff}|${querySource}${neuralCacheTag}`
    : '';
  if (params.session) {
    const cached = params.session.getCachedQueryResult(recallCacheKey, digests, messages);
    if (cached) return cached;
  }

  const needsVec = mode === 'hybrid';
  const queryTokens = tokenizeForRecall(querySource);
  const uniqueQueryTerms = Array.from(new Set(queryTokens));
  const queryVec = needsVec && querySource ? computeInt8Embedding(querySource) : null;
  const queryNorm = queryVec ? computeVectorNorm(queryVec) : 0;
  const querySimHash = queryVec ? computeSimHash128(queryVec) : null;

  // Assemble candidate pool: eligible Scene Digests + un-digested older raw turns
  const candidates: StableSlabCandidateMeta[] = [];
  const coveredMask = new Uint8Array(messages.length + 1);

  for (let dIdx = 0; dIdx < digests.length; dIdx++) {
    const d = digests[dIdx];
    if (!d.pinned && cutoff >= 0 && d.rangeStart >= cutoff && messages.length > 0) continue;
    const titleStr = d.title ?? '';
    const kwList = d.keywords ?? [];
    let slabEntry = SLAB_DIGEST_CACHE.get(d);
    const sameKwRef = slabEntry && slabEntry.sourceKeywordsRef === kwList;
    if (
      !slabEntry ||
      slabEntry.sourceText !== d.text ||
      slabEntry.sourceTitle !== titleStr ||
      slabEntry.sourceVecB64 !== d.vec ||
      (needsVec && slabEntry.vec.length !== EMBEDDING_DIM) ||
      (!sameKwRef && slabEntry.sourceKeywordsSig !== kwList.join('\u0000'))
    ) {
      const kwSig = kwList.join('\u0000');
      const indexText = `${titleStr} ${kwList.join(' ')} ${d.text}`;
      slabEntry = buildSlabEntry(
        d.text,
        titleStr,
        kwSig,
        indexText,
        d.text,
        d.vec,
        kwList,
        6,
        needsVec
      );
      SLAB_DIGEST_CACHE.set(d, slabEntry);
    }
    candidates.push({
      id: d.id,
      source: 'digest',
      rangeStart: d.rangeStart,
      rangeEnd: d.rangeEnd,
      title: d.title || `Turns #${d.rangeStart}–#${d.rangeEnd}`,
      text: d.text,
      keywords: slabEntry.keywords,
      entities: slabEntry.entities,
      pinned: Boolean(d.pinned),
      tokenCount: slabEntry.tokenCount,
      tokenCounts: slabEntry.tokenCounts,
      vec: slabEntry.vec,
      vecNorm: slabEntry.vecNorm,
    });
    const covStart = Math.max(0, d.rangeStart);
    const covEnd = Math.min(d.rangeEnd, messages.length);
    for (let idx = covStart; idx <= covEnd; idx++) coveredMask[idx] = 1;
  }

  const pushTurnCandidate = (i: number, m: ChatMessage) => {
    const activeRaw = getActiveText(m);
    if (activeRaw.length < 24) return;
    if (SLAB_SHORT_TURN_CACHE.get(m) === activeRaw) return;
    let slabEntry = SLAB_TURN_CACHE.get(m);
    if (
      !slabEntry ||
      slabEntry.sourceText !== activeRaw ||
      (needsVec && slabEntry.vec.length !== EMBEDDING_DIM)
    ) {
      const clean = compactMemoryText(activeRaw);
      if (clean.length < 24) {
        SLAB_SHORT_TURN_CACHE.set(m, activeRaw);
        return;
      }
      const snippet = clean.length > 260 ? `${clean.slice(0, 257).trimEnd()}...` : clean;
      slabEntry = buildSlabEntry(activeRaw, '', '', clean, snippet, undefined, undefined, 4, needsVec);
      SLAB_TURN_CACHE.set(m, slabEntry);
    }
    const speaker = m.role === 'user' ? userName : m.speakerName || charName;
    candidates.push({
      id: `turn-${i}-${m.id}`,
      source: 'turn',
      rangeStart: i,
      rangeEnd: i,
      title: `Turn #${i}`,
      text: `${speaker}: ${slabEntry.snippet}`,
      keywords: slabEntry.keywords,
      entities: slabEntry.entities,
      pinned: Boolean(m.pinned),
      tokenCount: slabEntry.tokenCount,
      tokenCounts: slabEntry.tokenCounts,
      vec: slabEntry.vec,
      vecNorm: slabEntry.vecNorm,
    });
  };

  const maxIdx = Math.min(cutoff, messages.length);
  const maxRawScanStart = Math.max(0, maxIdx - 4000);
  // Preserve pinned turns even if older than the 4,000-turn un-digested scan window
  if (maxRawScanStart > 0) {
    for (let i = 0; i < maxRawScanStart; i++) {
      if (coveredMask[i]) continue;
      const m = messages[i];
      if (!m || !m.pinned || m.role === 'system' || m.ooc) continue;
      pushTurnCandidate(i, m);
    }
  }
  for (let i = maxRawScanStart; i < maxIdx; i++) {
    if (coveredMask[i]) continue;
    const m = messages[i];
    if (!m || m.role === 'system' || m.ooc) continue;
    pushTurnCandidate(i, m);
  }

  if (candidates.length === 0) {
    params.session?.reset();
    return {
      mode,
      items: [],
      totalTokens: 0,
      candidateCount: 0,
      formattedBlock: '',
      slabStats: {
        indexedCount: 0,
        vectorArenaBytes: 0,
        simhashBytes: 0,
        simhashScreened: 0,
        entityCount: 0,
        pprHops: 0,
        pprActivatedDocs: 0,
      },
    };
  }

  // Reconcile against resident hot/cold session or pack a fresh contiguous SoA slab
  const reconciled = params.session
    ? params.session.reconcile(candidates, needsVec)
    : (() => {
        const fresh = buildStableSlab(candidates, needsVec);
        return {
          coldSlab: fresh,
          tombstones: null as Uint8Array | null,
          tombstoneCount: 0,
          hotEntries: [] as StableSlabCandidateMeta[],
          liveCount: fresh.count,
          avgDocLen: fresh.avgDocLen,
          termDfRemoved: null as Map<number, number> | null,
        };
      })();

  const slab = reconciled.coldSlab;
  const coldN = slab.count;
  const tombstones = reconciled.tombstones;
  const hotEntries = reconciled.hotEntries;
  const hotN = hotEntries.length;
  const totalSlots = coldN + hotN;
  const N = reconciled.liveCount;
  const avgdl = reconciled.avgDocLen;
  const termDfRemoved = reconciled.termDfRemoved;

  const getMeta = (slot: number): StableSlabCandidateMeta =>
    slot < coldN ? slab.meta[slot] : hotEntries[slot - coldN];
  const getFlags = (slot: number): number => {
    if (slot < coldN) return slab.flags[slot];
    const c = hotEntries[slot - coldN];
    return (c.pinned ? 1 : 0) | (c.source === 'digest' ? 2 : 0);
  };
  const getRangeEnd = (slot: number): number =>
    slot < coldN ? slab.rangeEnds[slot] : hotEntries[slot - coldN].rangeEnd;

  // 1. BM25+ lexical scoring over CSR inverted postings + hot overlay (Lv & Zhai, CIKM 2011)
  const bm25Scores = new Float32Array(totalSlots);
  for (let q = 0; q < uniqueQueryTerms.length; q++) {
    const term = uniqueQueryTerms[q];
    const tid = slab.termIdMap.get(term);
    const coldDf = tid !== undefined ? slab.termLengths[tid] : 0;
    const removedDf = tid !== undefined && termDfRemoved ? (termDfRemoved.get(tid) ?? 0) : 0;
    let hotMatches: Array<{ slot: number; tf: number }> | null = null;
    if (hotN > 0) {
      for (let h = 0; h < hotN; h++) {
        const tf = hotEntries[h].tokenCounts.get(term);
        if (tf !== undefined && tf > 0) {
          if (!hotMatches) hotMatches = [];
          hotMatches.push({ slot: coldN + h, tf });
        }
      }
    }
    const df = Math.max(0, coldDf - removedDf + (hotMatches ? hotMatches.length : 0));
    if (df === 0) continue;
    const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
    if (tid !== undefined && coldDf > 0) {
      const off = slab.termOffsets[tid];
      for (let k = 0; k < coldDf; k++) {
        const doc = slab.postingDocs[off + k];
        if (tombstones && tombstones[doc]) continue;
        const tf = slab.postingTfs[off + k];
        const dl = slab.tokenCounts[doc];
        const tfNorm = (tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (dl / avgdl)));
        bm25Scores[doc] += idf * (tfNorm + BM25_PLUS_DELTA);
      }
    }
    if (hotMatches) {
      for (let k = 0; k < hotMatches.length; k++) {
        const { slot, tf } = hotMatches[k];
        const dl = hotEntries[slot - coldN].tokenCount;
        const tfNorm = (tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (dl / avgdl)));
        bm25Scores[slot] += idf * (tfNorm + BM25_PLUS_DELTA);
      }
    }
  }

  // 2. SimHash 128-bit Hamming pre-screen + exact Int8 cosine rescore (Charikar, STOC 2002)
  const vectorScores = needsVec ? new Float32Array(totalSlots) : new Float32Array(0);
  let simhashScreened = 0;
  if (needsVec && queryVec && queryNorm > 0 && querySimHash) {
    const usePrescreen = N >= SIMHASH_PRESCREEN_MIN_CANDIDATES;
    for (let i = 0; i < coldN; i++) {
      if (tombstones && tombstones[i]) continue;
      const isPinned = (slab.flags[i] & 1) !== 0;
      if (usePrescreen && !isPinned && bm25Scores[i] === 0) {
        const dist = hammingDistance128(slab.simhash, i * SIMHASH_WORDS, querySimHash, 0);
        if (dist > SIMHASH_MAX_HAMMING) {
          simhashScreened++;
          continue;
        }
      }
      const cos = cosineQueryToSlab(queryVec, queryNorm, slab, i);
      if (cos > 0) vectorScores[i] = cos;
    }
    if (hotN > 0) {
      const hotHashBuf = new Uint32Array(SIMHASH_WORDS);
      for (let h = 0; h < hotN; h++) {
        const slot = coldN + h;
        const c = hotEntries[h];
        if (c.vec.length !== EMBEDDING_DIM || c.vecNorm <= 0) continue;
        if (usePrescreen && !c.pinned && bm25Scores[slot] === 0) {
          writeSimHashInto(hotHashBuf, 0, c.vec);
          const dist = hammingDistance128(hotHashBuf, 0, querySimHash, 0);
          if (dist > SIMHASH_MAX_HAMMING) {
            simhashScreened++;
            continue;
          }
        }
        let dot = 0;
        for (let k = 0; k < EMBEDDING_DIM; k++) {
          dot += queryVec[k] * c.vec[k];
        }
        const cos = dot / (queryNorm * c.vecNorm);
        if (cos > 0) vectorScores[slot] = cos;
      }
    }
  }

  // 3. Sparse Entity-Association Graph Personalized PageRank (HippoRAG, NeurIPS 2024)
  let graphScores: Float32Array<ArrayBufferLike> = needsVec
    ? new Float32Array(totalSlots)
    : new Float32Array(0);
  let pprActivatedDocs = 0;
  let totalEntityCount = slab.entityCount;
  if (needsVec && querySource) {
    let hotEntIdMap: Map<string, number> | null = null;
    let hotEntEdges: Map<number, number[]> | null = null;
    let hotDocEnts: number[][] | null = null;

    if (hotN > 0) {
      hotEntIdMap = new Map();
      hotEntEdges = new Map();
      hotDocEnts = new Array(hotN);
      for (let h = 0; h < hotN; h++) {
        const slot = coldN + h;
        const ents = hotEntries[h].entities;
        const list: number[] = [];
        for (let eIdx = 0; eIdx < ents.length; eIdx++) {
          const ent = ents[eIdx];
          let eid = slab.entityIdMap.get(ent);
          if (eid === undefined) {
            eid = hotEntIdMap.get(ent);
            if (eid === undefined) {
              eid = totalEntityCount++;
              hotEntIdMap.set(ent, eid);
            }
          }
          if (!list.includes(eid)) {
            list.push(eid);
            let edgeList = hotEntEdges.get(eid);
            if (!edgeList) {
              edgeList = [];
              hotEntEdges.set(eid, edgeList);
            }
            edgeList.push(slot);
          }
        }
        hotDocEnts[h] = list;
      }
    }

    const queryEntities = extractEntitiesForGraph(querySource, uniqueQueryTerms.slice(0, 6), 12);
    const seedIds: number[] = [];
    for (let i = 0; i < queryEntities.length; i++) {
      const qEnt = queryEntities[i];
      const eid = slab.entityIdMap.get(qEnt) ?? (hotEntIdMap ? hotEntIdMap.get(qEnt) : undefined);
      if (eid !== undefined) seedIds.push(eid);
    }
    if (seedIds.length > 0) {
      const ppr = computeEntityGraphPpr(
        slab,
        seedIds,
        tombstones,
        hotEntEdges,
        hotDocEnts,
        hotN,
        totalEntityCount
      );
      graphScores = ppr.docScores;
      pprActivatedDocs = ppr.activatedDocs;
    }
  }

  // 3b. Optional dense neural cosine scoring over Scene Digests with matching neuralVec
  const neuralScores = queryNeuralVec ? new Float32Array(totalSlots) : new Float32Array(0);
  let neuralIndexedCount = 0;
  if (queryNeuralVec && digests.length > 0) {
    const digestById = new Map<string, SceneDigest>();
    for (let dIdx = 0; dIdx < digests.length; dIdx++) {
      const d = digests[dIdx];
      if (!d.neuralVec) continue;
      if (neuralModelFilter && d.neuralModel && d.neuralModel !== neuralModelFilter) continue;
      digestById.set(d.id, d);
    }
    neuralIndexedCount = digestById.size;
    if (neuralIndexedCount > 0) {
      for (let i = 0; i < totalSlots; i++) {
        if (i < coldN && tombstones && tombstones[i]) continue;
        const meta = getMeta(i);
        if (meta.source !== 'digest') continue;
        const d = digestById.get(meta.id);
        if (!d?.neuralVec) continue;
        const docVec = decodeInt8Base64(d.neuralVec);
        if (!docVec || docVec.length !== queryNeuralVec.length) continue;
        const cos = cosineInt8Arbitrary(queryNeuralVec, docVec);
        if (cos > 0) neuralScores[i] = cos;
      }
    }
  }

  // 4. Reciprocal Rank Fusion over relevance signals first (skip sorting non-matching docs for ACT-R)
  const buildRankMap = (scores: Float32Array, minVal: number): Int32Array => {
    const idxList: number[] = [];
    for (let i = 0; i < totalSlots; i++) {
      if (i < coldN && tombstones && tombstones[i]) continue;
      if (scores[i] > minVal) idxList.push(i);
    }
    idxList.sort((a, b) => scores[b] - scores[a] || getRangeEnd(b) - getRangeEnd(a));
    const ranks = new Int32Array(totalSlots); // 0 = unranked
    for (let r = 0; r < idxList.length; r++) {
      ranks[idxList[r]] = r + 1;
    }
    return ranks;
  };

  const bm25Ranks = buildRankMap(bm25Scores, 0);
  const vecRanks = needsVec ? buildRankMap(vectorScores, 0.08) : new Int32Array(0);
  const graphRanks = needsVec ? buildRankMap(graphScores, 0.002) : new Int32Array(0);
  const hasNeuralPool = Boolean(queryNeuralVec && neuralIndexedCount > 0);
  const neuralRanks = hasNeuralPool ? buildRankMap(neuralScores, 0.12) : new Int32Array(0);

  const eligible: number[] = [];
  for (let i = 0; i < totalSlots; i++) {
    if (i < coldN && tombstones && tombstones[i]) continue;
    const isPinned = (getFlags(i) & 1) !== 0;
    const hasLex = bm25Ranks[i] > 0;
    const hasVec = needsVec && vecRanks[i] > 0 && vectorScores[i] >= 0.14;
    const hasGraph = needsVec && graphRanks[i] > 0 && graphScores[i] >= 0.015;
    const hasNeural = hasNeuralPool && neuralRanks[i] > 0 && neuralScores[i] >= 0.18;
    if (isPinned || hasLex || hasVec || hasGraph || hasNeural) {
      eligible.push(i);
    }
  }

  // 5. ACT-R Base-Level Activation computed ONLY over eligible candidates (Anderson & Schooler, 1991)
  const actrScores = new Float32Array(totalSlots);
  const actrRanks = new Int32Array(totalSlots);
  if (eligible.length > 0) {
    let maxRangeEnd = 0;
    for (let idx = 0; idx < eligible.length; idx++) {
      const re = getRangeEnd(eligible[idx]);
      if (re > maxRangeEnd) maxRangeEnd = re;
    }
    const currentTurn = Math.max(messages.length, maxRangeEnd + 1);
    const rawB = new Float32Array(eligible.length);
    let minB = Infinity;
    let maxB = -Infinity;

    for (let eIdx = 0; eIdx < eligible.length; eIdx++) {
      const i = eligible[eIdx];
      const agePrimary = Math.max(1, currentTurn - getRangeEnd(i));
      let sumPow = Math.pow(agePrimary, -ACTR_DECAY);
      if (i < coldN) {
        const dOff = slab.docEntityOffsets[i];
        const dDeg = slab.docEntityDegrees[i];
        if (dDeg > 0) {
          const primaryEnt = slab.docEntities[dOff];
          const eOff = slab.entityOffsets[primaryEnt];
          const eDeg = Math.min(8, slab.entityDegrees[primaryEnt]);
          for (let k = 0; k < eDeg; k++) {
            const peer = slab.entityDocs[eOff + k];
            if (peer === i || (tombstones && tombstones[peer])) continue;
            const peerAge = Math.max(1, currentTurn - slab.rangeEnds[peer]);
            sumPow += 0.25 * Math.pow(peerAge, -ACTR_DECAY);
          }
        }
      } else {
        const c = hotEntries[i - coldN];
        if (c.entities.length > 0) {
          const primaryEntId = slab.entityIdMap.get(c.entities[0]);
          if (primaryEntId !== undefined) {
            const eOff = slab.entityOffsets[primaryEntId];
            const eDeg = Math.min(8, slab.entityDegrees[primaryEntId]);
            for (let k = 0; k < eDeg; k++) {
              const peer = slab.entityDocs[eOff + k];
              if (tombstones && tombstones[peer]) continue;
              const peerAge = Math.max(1, currentTurn - slab.rangeEnds[peer]);
              sumPow += 0.25 * Math.pow(peerAge, -ACTR_DECAY);
            }
          }
        }
      }
      const bVal = Math.log(Math.max(1e-6, sumPow));
      rawB[eIdx] = bVal;
      if (bVal < minB) minB = bVal;
      if (bVal > maxB) maxB = bVal;
    }

    const spanB = maxB - minB;
    for (let eIdx = 0; eIdx < eligible.length; eIdx++) {
      actrScores[eligible[eIdx]] = spanB > 1e-6 ? (rawB[eIdx] - minB) / spanB : 0.5;
    }

    const actrOrder = eligible.slice();
    actrOrder.sort((a, b) => actrScores[b] - actrScores[a] || getRangeEnd(b) - getRangeEnd(a));
    for (let r = 0; r < actrOrder.length; r++) {
      actrRanks[actrOrder[r]] = r + 1;
    }
  }

  const wBm25 = 1.0;
  const wVec = needsVec ? 0.85 : 0;
  const wGraph = needsVec ? 0.78 : 0;
  const wNeural = hasNeuralPool ? 1.15 : 0;
  const wActr = 0.22;
  const maxTheoreticalRrf = (wBm25 + wVec + wGraph + wNeural + wActr) / (RRF_K + 1);

  const rrfScores = new Float32Array(totalSlots);
  const combinedScores = new Float32Array(totalSlots);

  for (let eIdx = 0; eIdx < eligible.length; eIdx++) {
    const i = eligible[eIdx];
    const flags = getFlags(i);
    const isPinned = (flags & 1) !== 0;
    const isDigest = (flags & 2) !== 0;
    const hasLex = bm25Ranks[i] > 0;
    const hasVec = needsVec && vecRanks[i] > 0 && vectorScores[i] >= 0.14;
    const hasGraph = needsVec && graphRanks[i] > 0 && graphScores[i] >= 0.015;
    const hasNeural = hasNeuralPool && neuralRanks[i] > 0 && neuralScores[i] >= 0.18;

    let rrf = 0;
    if (hasLex) rrf += wBm25 / (RRF_K + bm25Ranks[i]);
    if (hasVec) rrf += wVec / (RRF_K + vecRanks[i]);
    if (hasGraph) rrf += wGraph / (RRF_K + graphRanks[i]);
    if (hasNeural) rrf += wNeural / (RRF_K + neuralRanks[i]);
    if (actrRanks[i] > 0) rrf += wActr / (RRF_K + actrRanks[i]);

    rrfScores[i] = rrf;
    const normRrf = Math.min(1, rrf / Math.max(1e-9, maxTheoreticalRrf));
    const digestBonus = isDigest ? 0.06 : 0;
    const pinBonus = isPinned ? 0.55 : 0;
    combinedScores[i] = normRrf + digestBonus + pinBonus;
  }

  eligible.sort((a, b) => combinedScores[b] - combinedScores[a] || getRangeEnd(b) - getRangeEnd(a));

  const cosineAnyPair = (idxA: number, idxB: number): number => {
    if (!needsVec) return 0;
    if (idxA < coldN && idxB < coldN) return cosineSlabPair(slab, idxA, idxB);
    const metaA = getMeta(idxA);
    const metaB = getMeta(idxB);
    if (metaA.vecNorm <= 0 || metaB.vecNorm <= 0) return 0;
    if (metaA.vec.length !== EMBEDDING_DIM || metaB.vec.length !== EMBEDDING_DIM) return 0;
    let dot = 0;
    for (let k = 0; k < EMBEDDING_DIM; k++) {
      dot += metaA.vec[k] * metaB.vec[k];
    }
    return dot / (metaA.vecNorm * metaB.vecNorm);
  };

  // 6. Maximal Marginal Relevance diversity reranking (Carbonell & Goldstein, SIGIR 1998)
  const poolLimit = Math.min(eligible.length, Math.max(topK * 4, 24));
  const pool = eligible.slice(0, poolLimit);
  const chosenPoolFlags = new Uint8Array(pool.length);
  const pickedIndices: number[] = [];
  const pickedItems: RecalledMemoryItem[] = [];
  let totalTokens = 0;

  // Compute max relevance in pool to keep MMR's lambda scale balanced
  const maxRel = pool.length > 0 ? Math.max(1e-6, combinedScores[pool[0]]) : 1;

  for (let step = 0; step < pool.length && pickedItems.length < topK; step++) {
    let bestPoolPos = -1;
    let bestMmr = -Infinity;
    let bestPenalty = 0;

    for (let p = 0; p < pool.length; p++) {
      if (chosenPoolFlags[p]) continue;
      const idx = pool[p];
      const c = getMeta(idx);

      // Skip overlapping message ranges
      const overlaps = pickedItems.some(
        (prev) => c.rangeStart <= prev.rangeEnd && c.rangeEnd >= prev.rangeStart
      );
      if (overlaps) continue;

      const rel = combinedScores[idx] / maxRel;
      const isPinned = (getFlags(idx) & 1) !== 0;

      let maxSim = 0;
      if (!isPinned && pickedIndices.length > 0) {
        for (let k = 0; k < pickedIndices.length; k++) {
          const prevIdx = pickedIndices[k];
          const vecSim = needsVec ? Math.max(0, cosineAnyPair(idx, prevIdx)) : 0;
          const distTurns = Math.abs(c.rangeStart - getMeta(prevIdx).rangeStart);
          const proxSim = distTurns <= 6 ? Math.max(0, 1 - distTurns / 7) : 0;
          const sim = needsVec ? 0.72 * vecSim + 0.28 * proxSim : proxSim;
          if (sim > maxSim) maxSim = sim;
        }
      }

      const penalty = isPinned ? 0 : (1 - MMR_LAMBDA) * maxSim;
      const mmrVal = isPinned ? 2.0 + rel : MMR_LAMBDA * rel - penalty;
      if (mmrVal > bestMmr) {
        bestMmr = mmrVal;
        bestPoolPos = p;
        bestPenalty = penalty;
      }
    }

    if (bestPoolPos === -1) break;
    chosenPoolFlags[bestPoolPos] = 1;
    const idx = pool[bestPoolPos];
    const c = getMeta(idx);
    const tok = estimateTokens(c.text) + 8;
    if (!c.pinned && totalTokens + tok > maxTokens) continue;

    pickedIndices.push(idx);
    pickedItems.push({
      id: c.id,
      source: c.source,
      rangeStart: c.rangeStart,
      rangeEnd: c.rangeEnd,
      title: c.title,
      text: c.text,
      tokens: tok,
      score: Number(combinedScores[idx].toFixed(3)),
      bm25Score: Number(bm25Scores[idx].toFixed(3)),
      vectorScore: needsVec ? Number(vectorScores[idx].toFixed(3)) : 0,
      ...(hasNeuralPool && neuralScores[idx] > 0
        ? { neuralScore: Number(neuralScores[idx].toFixed(3)) }
        : {}),
      rrfScore: Number(rrfScores[idx].toFixed(4)),
      graphScore: needsVec ? Number(graphScores[idx].toFixed(3)) : 0,
      actrScore: Number(actrScores[idx].toFixed(3)),
      mmrPenalty: Number(bestPenalty.toFixed(3)),
      pinned: c.pinned,
      keywords: c.keywords,
    });
    totalTokens += tok;
  }

  // Present recalled snippets chronologically for coherent story reading
  pickedItems.sort((a, b) => a.rangeStart - b.rangeStart || a.rangeEnd - b.rangeEnd);

  const finalResult: MemoryRecallResult = {
    mode,
    items: pickedItems,
    totalTokens,
    candidateCount: N,
    formattedBlock: formatRecalledMemoryBlock(pickedItems),
    slabStats: {
      indexedCount: N,
      vectorArenaBytes: needsVec ? N * EMBEDDING_DIM : 0,
      simhashBytes: needsVec ? N * SIMHASH_WORDS * 4 : 0,
      simhashScreened,
      entityCount: totalEntityCount,
      pprHops: needsVec && pprActivatedDocs > 0 ? PPR_HOPS : 0,
      pprActivatedDocs,
      ...(neuralIndexedCount > 0 ? { neuralIndexedCount } : {}),
    },
  };
  if (params.session) {
    params.session.setCachedQueryResult(recallCacheKey, digests, messages, finalResult);
  }
  return finalResult;
}
