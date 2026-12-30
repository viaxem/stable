/**
 * Pure binary `.stbl` container codec for Stable (Format v2 with full v1 decode compatibility).
 *
 * v2 Wire format (little-endian):
 *   Header (24 bytes):
 *     0..3   Magic ASCII "STBL" (0x53 0x54 0x42 0x4C)
 *     4      Format version (uint8: 1 = legacy sequential, 2 = indexed CRC-32C container)
 *     5      Flags (uint8):
 *              bit 0..1: kind (0 = workspace, 1 = character, 2 = lorebook)
 *              bit 2..3: optimization tier (0 = portable, 1 = balanced, 2 = ultra)
 *              bit 4:    META codec (0 = stored, 1 = deflate-raw)
 *              bit 5:    Content-addressed SHA-256 asset dedup (ALNK present/checked)
 *              bit 6:    Trailing TOCD seek directory + 20B footer present (1 on v2)
 *              bit 7:    Structured binary domain chunks packed (MEM1/VEC8/DLT1)
 *     6..7   Reserved (uint16 = 0)
 *     8..11  Chunk count (uint32, includes TOCD in v2)
 *     12..15 Payload byte length (uint32 — bytes between 24B header and 20B footer)
 *     16..19 Payload checksum (uint32: IEEE CRC-32 in v1, Castagnoli CRC-32C in v2)
 *     20..23 Header checksum over bytes 0..19 (uint32: IEEE CRC-32 in v1, CRC-32C in v2)
 *
 *   v2 Chunk sequence (16-byte header + payload):
 *     0..3   4CC ASCII tag ("META", "ASST", "ALNK", "MEM1", "VEC8", "DLT1", "TOCD", ...)
 *     4      Chunk flags (uint8):
 *              bit 0 (0x01): deflate-raw compressed
 *              bit 1 (0x02): critical chunk (must understand unless partial recovery)
 *              bit 2 (0x04): safe-to-copy across unrelated mutations
 *     5..7   Reserved (3 bytes = 0)
 *     8..11  Chunk stored payload length (uint32)
 *     12..15 Per-chunk Castagnoli CRC-32C over [header 0..11 || payload bytes]
 *     16..   Chunk payload bytes
 *
 *   v2 Trailing Footer (20 bytes):
 *     0..3   TOCD chunk byte offset from file start (uint32)
 *     4..7   TOCD stored payload length (uint32; chunk total = 16 + tocStoredLen)
 *     8..11  TOCD chunk CRC-32C (uint32)
 *     12..15 Reserved (uint32 = 0)
 *     16..19 Reversed magic trailer "LBTS" (0x4C 0x42 0x54 0x53)
 */

import {
  decodeAssetLinkChunk,
  decodeMemoryDigestChunk,
  decodeSlabSnapshotChunk,
  decodeStringDictionaryChunk,
  decodeThreadDeltaChunk,
  decodeThreadDeltaV2Chunk,
  decodeTocDirectoryChunk,
  decodeVectorMatrixChunk,
  encodeAssetLinkChunk,
  encodeTocDirectoryChunk,
  encodeTocDirectoryChunkV2,
  extractDomainChunksFromWorkspaceMeta,
  rehydrateDomainChunksIntoWorkspaceMeta,
  type DecodedVectorEntry,
  type StblAssetLink,
  type StblThreadSlabIndex,
  type StblTocEntry,
} from './stblChunks';
import { isStblFilename } from './coreUtils';
import type { ChatMessage, SceneDigest } from '../types/sable';

export { isStblFilename };

export type { StblAssetLink, StblThreadSlabIndex, StblTocEntry, DecodedVectorEntry } from './stblChunks';
export {
  buildThreadSlabSnapshots,
  decodeAssetLinkChunk,
  decodeMemoryDigestChunk,
  decodeSlabSnapshotChunk,
  decodeStringDictionaryChunk,
  decodeThreadDeltaChunk,
  decodeThreadDeltaV2Chunk,
  decodeTocDirectoryChunk,
  decodeVectorMatrixChunk,
  encodeAssetLinkChunk,
  encodeMemoryDigestChunk,
  encodeSlabSnapshotChunk,
  encodeStringDictionaryChunk,
  encodeThreadDeltaChunk,
  encodeThreadDeltaV2Chunk,
  encodeTocDirectoryChunk,
  encodeTocDirectoryChunkV2,
  encodeVectorMatrixChunk,
  extractDomainChunksFromWorkspaceMeta,
  rehydrateDomainChunksIntoWorkspaceMeta,
} from './stblChunks';

export type StblBundleKind = 'workspace' | 'character' | 'lorebook';
export type StblTierCode = 'portable' | 'balanced' | 'ultra';
export type StblCompressionCodec = 'stored' | 'deflate-raw';

export const STBL_MAGIC = new Uint8Array([0x53, 0x54, 0x42, 0x4c]); // "STBL"
export const STBL_FOOTER_MAGIC = new Uint8Array([0x4c, 0x42, 0x54, 0x53]); // "LBTS"
export const STBL_FORMAT_VERSION_V1 = 1;
export const STBL_FORMAT_VERSION = 2;
export const STBL_FORMAT_VERSION_V3 = 3;
export const STBL_HEADER_BYTES = 24;
export const STBL_CHUNK_HEADER_BYTES = 12; // v1 chunk header
export const STBL_V2_CHUNK_HEADER_BYTES = 16; // v2/v3 chunk header with per-chunk CRC-32C
export const STBL_V2_FOOTER_BYTES = 20;
export const STBL_MAX_BYTES = 256 * 1024 * 1024; // 256 MiB safety cap
export const STBL_MAX_CHUNKS = 50_000;

export const STBL_HEADER_FLAG_DEDUP = 0x20;
export const STBL_HEADER_FLAG_FOOTER_TOC = 0x40;
export const STBL_HEADER_FLAG_DOMAIN_CHUNKS = 0x80;

export const STBL_CHUNK_FLAG_DEFLATE = 0x01;
export const STBL_CHUNK_FLAG_CRITICAL = 0x02;
export const STBL_CHUNK_FLAG_SAFE_TO_COPY = 0x04;

export const STBL_CHUNK_META = 'META';
export const STBL_CHUNK_ASST = 'ASST';
export const STBL_CHUNK_ALNK = 'ALNK';
export const STBL_CHUNK_MEM1 = 'MEM1';
export const STBL_CHUNK_VEC8 = 'VEC8';
export const STBL_CHUNK_DLT1 = 'DLT1';
export const STBL_CHUNK_STRD = 'STRD';
export const STBL_CHUNK_DLT2 = 'DLT2';
export const STBL_CHUNK_SLAB = 'SLAB';
export const STBL_CHUNK_TOCD = 'TOCD';

const KIND_TO_BITS: Record<StblBundleKind, number> = {
  workspace: 0,
  character: 1,
  lorebook: 2,
};

const BITS_TO_KIND: Record<number, StblBundleKind> = {
  0: 'workspace',
  1: 'character',
  2: 'lorebook',
};

const TIER_TO_BITS: Record<StblTierCode, number> = {
  portable: 0,
  balanced: 1,
  ultra: 2,
};

const BITS_TO_TIER: Record<number, StblTierCode> = {
  0: 'portable',
  1: 'balanced',
  2: 'ultra',
};

const INCOMPRESSIBLE_MIME_RE = /^image\/(png|jpeg|jpg|webp|avif|gif)$|^font\/(woff2|woff)$/i;

const textEncoder = new TextEncoder();
const textDecoderStrict = new TextDecoder('utf-8', { fatal: true });

export const STBL_DEFAULT_MAX_INFLATE_BYTES = 128 * 1024 * 1024; // 128 MiB decompression-bomb cap

export interface StblBinaryAsset {
  id: string;
  mime: string;
  sha256: Uint8Array;
  bytes: Uint8Array;
}

export interface StblExtraChunk {
  tag: string;
  flags?: number;
  bytes: Uint8Array;
}

export interface StblCorruptChunk {
  index: number;
  tag: string;
  offset: number;
  reason: string;
}

export interface StblEncodeInput<TMeta = unknown> {
  kind: StblBundleKind;
  tier?: StblTierCode;
  meta: TMeta;
  assets?: StblBinaryAsset[];
  compress?: boolean;
  extraChunks?: StblExtraChunk[];
  /** Emit format v1 (legacy), v2, or v3 (default: 3 with STRD/DLT2/SLAB & TOCD v2). */
  formatVersion?: 1 | 2 | 3;
  /** When true on workspace bundles, pack MEM1/VEC8/DLT1 (or v3 STRD/DLT2/SLAB) binary domain chunks. */
  packDomainChunks?: boolean;
}

export interface StblDecodeOptions {
  expectedKind?: StblBundleKind;
  /** When true on v2 bundles, isolate & skip damaged non-META chunks instead of aborting. */
  recoverPartial?: boolean;
}

export interface StblInspectResult {
  valid: boolean;
  formatVersion: number;
  kind: StblBundleKind;
  tier: StblTierCode;
  metaCodec: StblCompressionCodec;
  chunkCount: number;
  assetCount: number;
  totalBytes: number;
  payloadBytes: number;
  metaCompressedBytes: number;
  assetBytes: number;
  chunkTags: string[];
  hasToc?: boolean;
  hasDomainChunks?: boolean;
  hasDedup?: boolean;
  tocEntries?: StblTocEntry[];
  corruptChunks?: StblCorruptChunk[];
  dedupSavedBytes?: number;
  dedupLinkCount?: number;
  error?: string;
}

export interface StblDecodedBundle<TMeta = unknown> {
  formatVersion: number;
  kind: StblBundleKind;
  tier: StblTierCode;
  metaCodec: StblCompressionCodec;
  meta: TMeta;
  assets: StblBinaryAsset[];
  extraChunks: StblExtraChunk[];
  tocEntries?: StblTocEntry[];
  slabSnapshots?: StblThreadSlabIndex[];
  corruptChunks?: StblCorruptChunk[];
  stats: {
    totalBytes: number;
    payloadBytes: number;
    metaRawBytes: number;
    metaCompressedBytes: number;
    assetBytes: number;
    chunkCount: number;
    uniqueAssetCount?: number;
    dedupLinkCount?: number;
    dedupSavedBytes?: number;
    digestCount?: number;
    vectorCount?: number;
    deltaMessageCount?: number;
  };
}

export interface StblExtractedChunk {
  tag: string;
  flags: number;
  verified: boolean;
  storedBytes: Uint8Array;
  rawBytes: Uint8Array;
  parsed?: unknown;
}

export interface IdbCompressedEnvelope {
  __stblCompressed: 1;
  codec: 'deflate-raw';
  rawBytes: number;
  data: Uint8Array;
}

// ---------------------------------------------------------------------------
// CRC-32 (IEEE 802.3 0xEDB88320 — retained for v1 .stbl and PNG tEXt chunks)
// ---------------------------------------------------------------------------

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------------------
// CRC-32C (Castagnoli 0x82F63B78) — Flattened Slicing-by-8 SMI Engine
// ---------------------------------------------------------------------------

const CRC32C_POLY = 0x82f63b78;
const CRC32C_TABLES = new Int32Array(2048); // 8 * 256 entries

for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = (c & 1) !== 0 ? (c >>> 1) ^ CRC32C_POLY : c >>> 1;
  }
  CRC32C_TABLES[i] = c | 0;
}
for (let t = 1; t < 8; t++) {
  const prevBase = (t - 1) * 256;
  const curBase = t * 256;
  for (let i = 0; i < 256; i++) {
    const prev = CRC32C_TABLES[prevBase + i] >>> 0;
    CRC32C_TABLES[curBase + i] = ((prev >>> 8) ^ (CRC32C_TABLES[prev & 0xff] >>> 0)) | 0;
  }
}

export function crc32c(
  bytes: Uint8Array,
  start = 0,
  end = bytes.length,
  previousCrc = 0
): number {
  const clampedStart = Math.max(0, start);
  const clampedEnd = Math.min(bytes.byteLength, end);
  let crc = (~previousCrc) | 0;
  let offset = clampedStart;

  if (clampedEnd - offset >= 8) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const limit = clampedEnd - 8;
    while (offset <= limit) {
      const combined = (crc ^ view.getUint32(offset, true)) >>> 0;
      const nextWord = view.getUint32(offset + 4, true);
      crc =
        CRC32C_TABLES[1792 + (combined & 0xff)] ^
        CRC32C_TABLES[1536 + ((combined >>> 8) & 0xff)] ^
        CRC32C_TABLES[1280 + ((combined >>> 16) & 0xff)] ^
        CRC32C_TABLES[1024 + (combined >>> 24)] ^
        CRC32C_TABLES[768 + (nextWord & 0xff)] ^
        CRC32C_TABLES[512 + ((nextWord >>> 8) & 0xff)] ^
        CRC32C_TABLES[256 + ((nextWord >>> 16) & 0xff)] ^
        CRC32C_TABLES[nextWord >>> 24];
      offset += 8;
    }
  }

  while (offset < clampedEnd) {
    crc = (crc >>> 8) ^ CRC32C_TABLES[(crc ^ bytes[offset++]) & 0xff];
  }

  return (~crc) >>> 0;
}

// ---------------------------------------------------------------------------
// SHA-256 helper (uses Web Crypto API; deterministic fallback if unavailable)
// ---------------------------------------------------------------------------

// Compact pure-TS FIPS 180-4 SHA-256 fallback used only when crypto.subtle is unavailable
// (e.g., plain HTTP LAN origins). Guarantees identical 256-bit digests everywhere.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Pure(bytes: Uint8Array): Uint8Array {
  const rotr = (v: number, n: number) => ((v >>> n) | (v << (32 - n))) >>> 0;
  const len = bytes.length;
  const bitLen = len * 8;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = dv.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ ((~e) & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, h0, false);
  ov.setUint32(4, h1, false);
  ov.setUint32(8, h2, false);
  ov.setUint32(12, h3, false);
  ov.setUint32(16, h4, false);
  ov.setUint32(20, h5, false);
  ov.setUint32(24, h6, false);
  ov.setUint32(28, h7, false);
  return out;
}

export async function sha256Bytes(bytes: Uint8Array): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const view =
      bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? (bytes as Uint8Array<ArrayBuffer>)
        : new Uint8Array(bytes);
    const digest = await subtle.digest('SHA-256', view);
    return new Uint8Array(digest);
  }
  return sha256Pure(bytes);
}

const HEX_BYTE_LUT: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += HEX_BYTE_LUT[bytes[i]];
  }
  return hex;
}

// ---------------------------------------------------------------------------
// Raw Deflate / Inflate via Web CompressionStream (with graceful stored fallback)
// ---------------------------------------------------------------------------

export function supportsDeflateRaw(): boolean {
  return (
    typeof globalThis.CompressionStream === 'function' &&
    typeof globalThis.DecompressionStream === 'function'
  );
}

async function readAllChunks(
  stream: ReadableStream<Uint8Array>,
  maxOutputBytes: number = STBL_DEFAULT_MAX_INFLATE_BYTES
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        total += value.byteLength;
        if (maxOutputBytes > 0 && total > maxOutputBytes) {
          void reader.cancel('Output exceeded safety limit.').catch(() => {});
          throw new Error(
            `Decompressed payload exceeds safety limit (${Math.round(maxOutputBytes / (1024 * 1024))} MB).`
          );
        }
        parts.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (parts.length === 1) return parts[0];
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.byteLength;
  }
  return merged;
}

export async function deflateRawBytes(
  input: Uint8Array
): Promise<{ codec: StblCompressionCodec; bytes: Uint8Array }> {
  if (!supportsDeflateRaw() || input.byteLength < 64) {
    return { codec: 'stored', bytes: input };
  }
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const copy =
      input.byteOffset === 0 && input.byteLength === input.buffer.byteLength
        ? (input as Uint8Array<ArrayBuffer>)
        : new Uint8Array(input);
    const writePromise = writer.write(copy).then(() => writer.close());
    writePromise.catch(() => {});
    let compressed: Uint8Array;
    try {
      compressed = await readAllChunks(
        cs.readable as ReadableStream<Uint8Array>,
        Math.max(input.byteLength + 1024, STBL_DEFAULT_MAX_INFLATE_BYTES)
      );
      await writePromise;
    } catch (err) {
      void writer.abort(err).catch(() => {});
      throw err;
    }
    if (compressed.byteLength >= input.byteLength) {
      return { codec: 'stored', bytes: input };
    }
    return { codec: 'deflate-raw', bytes: compressed };
  } catch {
    return { codec: 'stored', bytes: input };
  }
}

export async function inflateRawBytes(
  input: Uint8Array,
  maxOutputBytes: number = STBL_DEFAULT_MAX_INFLATE_BYTES
): Promise<Uint8Array> {
  if (!supportsDeflateRaw()) {
    throw new Error('This browser cannot decompress deflate-raw .stbl payloads.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const copy =
    input.byteOffset === 0 && input.byteLength === input.buffer.byteLength
      ? (input as Uint8Array<ArrayBuffer>)
      : new Uint8Array(input);
  const writePromise = writer.write(copy).then(() => writer.close());
  writePromise.catch(() => {});
  try {
    const out = await readAllChunks(ds.readable as ReadableStream<Uint8Array>, maxOutputBytes);
    await writePromise;
    return out;
  } catch (err) {
    void writer.abort(err).catch(() => {});
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Prototype-pollution-safe JSON parsing
// ---------------------------------------------------------------------------

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function safeJsonParse<T = unknown>(raw: string): T {
  return JSON.parse(raw, (key, value) => {
    if (DANGEROUS_KEYS.has(key)) return undefined;
    return value;
  }) as T;
}

function stripEndpointCredentials(endpoint: unknown): unknown {
  if (!endpoint || typeof endpoint !== 'object') return endpoint;
  const obj = endpoint as Record<string, unknown>;
  if (!('apiKey' in obj) && !('secretId' in obj)) return endpoint;
  return {
    ...obj,
    ...('apiKey' in obj ? { apiKey: '' } : {}),
    ...('secretId' in obj ? { secretId: '' } : {}),
  };
}

export function stripSecretsFromPayload<T>(meta: T): T {
  if (!meta || typeof meta !== 'object') return meta;
  const obj = meta as Record<string, unknown>;
  let next: Record<string, unknown> | null = null;

  if ('secrets' in obj) {
    next = { ...obj, secrets: [] };
  }
  if ('settings' in obj && obj.settings && typeof obj.settings === 'object') {
    const settings = { ...(obj.settings as Record<string, unknown>) };
    if ('secrets' in settings) {
      settings.secrets = [];
      next = { ...(next ?? obj), settings };
    }
  }
  if ('backendConfig' in obj && obj.backendConfig && typeof obj.backendConfig === 'object') {
    const bc = obj.backendConfig as Record<string, unknown>;
    const sanitizedProfiles = Array.isArray(bc.connectionProfiles)
      ? bc.connectionProfiles.map((profile) => {
          if (!profile || typeof profile !== 'object') return profile;
          const p = profile as Record<string, unknown>;
          return {
            ...p,
            ...('geminiSecretId' in p ? { geminiSecretId: '' } : {}),
            ...('anthropic' in p ? { anthropic: stripEndpointCredentials(p.anthropic) } : {}),
            ...('llamaCpp' in p ? { llamaCpp: stripEndpointCredentials(p.llamaCpp) } : {}),
            ...('openaiCompat' in p ? { openaiCompat: stripEndpointCredentials(p.openaiCompat) } : {}),
          };
        })
      : bc.connectionProfiles;
    const sanitizedBc: Record<string, unknown> = {
      ...bc,
      ...('geminiSecretId' in bc ? { geminiSecretId: '' } : {}),
      ...('anthropic' in bc ? { anthropic: stripEndpointCredentials(bc.anthropic) } : {}),
      ...('llamaCpp' in bc ? { llamaCpp: stripEndpointCredentials(bc.llamaCpp) } : {}),
      ...('openaiCompat' in bc ? { openaiCompat: stripEndpointCredentials(bc.openaiCompat) } : {}),
      ...(Array.isArray(bc.connectionProfiles) ? { connectionProfiles: sanitizedProfiles } : {}),
    };
    next = { ...(next ?? obj), backendConfig: sanitizedBc };
  }
  return (next ?? meta) as T;
}

// ---------------------------------------------------------------------------
// IndexedDB compressed envelope helpers
// ---------------------------------------------------------------------------

function isUint8ArrayCrossRealm(value: unknown): value is Uint8Array {
  if (value instanceof Uint8Array) return true;
  return (
    ArrayBuffer.isView(value) &&
    value.byteLength >= 0 &&
    Object.prototype.toString.call(value) === '[object Uint8Array]'
  );
}

export function isIdbCompressedEnvelope(value: unknown): value is IdbCompressedEnvelope {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    rec.__stblCompressed === 1 &&
    rec.codec === 'deflate-raw' &&
    isUint8ArrayCrossRealm(rec.data)
  );
}

export async function compressRecordForIdb<T>(
  record: T,
  minBytes = 512
): Promise<T | IdbCompressedEnvelope> {
  if (!supportsDeflateRaw()) return record;
  try {
    const json = JSON.stringify(record);
    const raw = textEncoder.encode(json);
    if (raw.byteLength < minBytes) return record;
    const { codec, bytes } = await deflateRawBytes(raw);
    if (codec !== 'deflate-raw' || bytes.byteLength >= raw.byteLength * 0.92) {
      return record;
    }
    return {
      __stblCompressed: 1,
      codec: 'deflate-raw',
      rawBytes: raw.byteLength,
      data: bytes,
    };
  } catch {
    return record;
  }
}

export async function decompressRecordFromIdb<T>(value: T | IdbCompressedEnvelope): Promise<T> {
  if (!isIdbCompressedEnvelope(value)) return value as T;
  const rawBytes = value.rawBytes;
  const maxOutputBytes =
    typeof rawBytes === 'number' && Number.isFinite(rawBytes) && rawBytes > 0
      ? Math.min(STBL_DEFAULT_MAX_INFLATE_BYTES, Math.ceil(rawBytes) + 1024)
      : STBL_DEFAULT_MAX_INFLATE_BYTES;
  if (typeof rawBytes === 'number' && Number.isFinite(rawBytes) && rawBytes > STBL_MAX_BYTES) {
    throw new Error('Corrupt compressed record: declared size exceeds safety limit.');
  }
  const rawData = value.data as ArrayBufferView;
  const view =
    rawData instanceof Uint8Array
      ? rawData
      : new Uint8Array(rawData.buffer, rawData.byteOffset, rawData.byteLength);
  const inflated = await inflateRawBytes(view, maxOutputBytes);
  const json = textDecoderStrict.decode(inflated);
  return safeJsonParse<T>(json);
}

// ---------------------------------------------------------------------------
// Chunk Serialization Helpers (v1 & v2)
// ---------------------------------------------------------------------------

function normalizeTag(tag: string): string {
  return tag.slice(0, 4).padEnd(4, ' ');
}

function writeV1Chunk(tag: string, flags: number, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(STBL_CHUNK_HEADER_BYTES + data.byteLength);
  const normalized = normalizeTag(tag);
  for (let i = 0; i < 4; i++) {
    out[i] = normalized.charCodeAt(i) & 0x7f;
  }
  out[4] = flags & 0xff;
  const view = new DataView(out.buffer);
  view.setUint32(8, data.byteLength, true);
  out.set(data, STBL_CHUNK_HEADER_BYTES);
  return out;
}

function computeV2ChunkCrc32c(chunkHeaderAndData: Uint8Array, dataStartOffset = 0): number {
  // Chunk header bytes 0..11: tag(4) + flags(1) + aux(3) + dataLen(4), followed by payload at 16..end
  const c1 = crc32c(chunkHeaderAndData, dataStartOffset, dataStartOffset + 12, 0);
  const view = new DataView(
    chunkHeaderAndData.buffer,
    chunkHeaderAndData.byteOffset,
    chunkHeaderAndData.byteLength
  );
  const dataLen = view.getUint32(dataStartOffset + 8, true);
  const payloadStart = dataStartOffset + STBL_V2_CHUNK_HEADER_BYTES;
  return crc32c(chunkHeaderAndData, payloadStart, payloadStart + dataLen, c1);
}

function writeV2Chunk(tag: string, flags: number, data: Uint8Array): {
  bytes: Uint8Array;
  crc32cValue: number;
} {
  const out = new Uint8Array(STBL_V2_CHUNK_HEADER_BYTES + data.byteLength);
  const normalized = normalizeTag(tag);
  for (let i = 0; i < 4; i++) {
    out[i] = normalized.charCodeAt(i) & 0x7f;
  }
  out[4] = flags & 0xff;
  // bytes 5..7 reserved = 0
  const view = new DataView(out.buffer);
  view.setUint32(8, data.byteLength, true);
  out.set(data, STBL_V2_CHUNK_HEADER_BYTES);
  const chunkCrc = computeV2ChunkCrc32c(out, 0);
  view.setUint32(12, chunkCrc, true);
  return { bytes: out, crc32cValue: chunkCrc };
}

function encodeAssetChunkPayload(asset: StblBinaryAsset): Uint8Array {
  const mimeBytes = textEncoder.encode(asset.mime || 'application/octet-stream');
  const idBytes = textEncoder.encode(asset.id);
  const hashBytes = asset.sha256;
  if (hashBytes.byteLength > 255) throw new Error('Asset hash too long.');
  if (mimeBytes.byteLength > 255) throw new Error('Asset MIME type too long.');
  if (idBytes.byteLength > 65535) throw new Error('Asset ID too long.');

  const out = new Uint8Array(
    4 + hashBytes.byteLength + mimeBytes.byteLength + idBytes.byteLength + asset.bytes.byteLength
  );
  out[0] = hashBytes.byteLength;
  out[1] = mimeBytes.byteLength;
  const view = new DataView(out.buffer);
  view.setUint16(2, idBytes.byteLength, true);

  let offset = 4;
  out.set(hashBytes, offset);
  offset += hashBytes.byteLength;
  out.set(mimeBytes, offset);
  offset += mimeBytes.byteLength;
  out.set(idBytes, offset);
  offset += idBytes.byteLength;
  out.set(asset.bytes, offset);
  return out;
}

function decodeAssetChunkPayload(payload: Uint8Array): StblBinaryAsset {
  if (payload.byteLength < 4) {
    throw new Error('Corrupt .stbl ASST chunk (too short).');
  }
  const hashLen = payload[0];
  const mimeLen = payload[1];
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const idLen = view.getUint16(2, true);
  const headerEnd = 4 + hashLen + mimeLen + idLen;
  if (headerEnd > payload.byteLength) {
    throw new Error('Corrupt .stbl ASST chunk (truncated header).');
  }

  let offset = 4;
  const sha256 = payload.slice(offset, offset + hashLen);
  offset += hashLen;
  const mime = textDecoderStrict.decode(payload.subarray(offset, offset + mimeLen));
  offset += mimeLen;
  const id = textDecoderStrict.decode(payload.subarray(offset, offset + idLen));
  offset += idLen;
  if (!id || !id.trim()) {
    throw new Error('Corrupt .stbl ASST chunk (empty asset ID).');
  }
  const bytes = payload.slice(offset);
  return { id, mime, sha256, bytes };
}

export async function verifyStblAssetHashes(assets: StblBinaryAsset[]): Promise<string[]> {
  const mismatches: string[] = [];
  for (const asset of assets) {
    if (asset.sha256.byteLength !== 32) continue;
    const actual = await sha256Bytes(asset.bytes);
    let ok = actual.byteLength === 32;
    for (let i = 0; ok && i < 32; i++) {
      if (actual[i] !== asset.sha256[i]) ok = false;
    }
    if (!ok) mismatches.push(asset.id);
  }
  return mismatches;
}

export function isStblBuffer(input: Uint8Array | ArrayBuffer): boolean {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < STBL_HEADER_BYTES) return false;
  return (
    bytes[0] === STBL_MAGIC[0] &&
    bytes[1] === STBL_MAGIC[1] &&
    bytes[2] === STBL_MAGIC[2] &&
    bytes[3] === STBL_MAGIC[3]
  );
}

// ---------------------------------------------------------------------------
// Public Encoder (v2 default, v1 legacy option)
// ---------------------------------------------------------------------------

async function maybeCompressChunk(
  raw: Uint8Array,
  allowCompression: boolean,
  mime?: string
): Promise<{ compressed: boolean; bytes: Uint8Array }> {
  if (!allowCompression || raw.byteLength < 64) {
    return { compressed: false, bytes: raw };
  }
  if (mime && INCOMPRESSIBLE_MIME_RE.test(mime)) {
    return { compressed: false, bytes: raw };
  }
  const res = await deflateRawBytes(raw);
  if (res.codec === 'deflate-raw' && res.bytes.byteLength < raw.byteLength * 0.96) {
    return { compressed: true, bytes: res.bytes };
  }
  return { compressed: false, bytes: raw };
}

export async function encodeStblBundle<TMeta>(input: StblEncodeInput<TMeta>): Promise<Uint8Array> {
  const formatVersion = input.formatVersion ?? STBL_FORMAT_VERSION_V3;
  const tier: StblTierCode = input.tier ?? 'balanced';
  const useCompression = input.compress !== false;

  const baseMeta =
    input.kind === 'workspace' ? stripSecretsFromPayload(input.meta) : input.meta;

  const packDomains =
    formatVersion >= 2 && input.kind === 'workspace' && input.packDomainChunks === true;
  const packedDomain = packDomains
    ? extractDomainChunksFromWorkspaceMeta(baseMeta, formatVersion >= 3)
    : { meta: baseMeta, domainChunks: [], digestCount: 0, vectorCount: 0, deltaMessageCount: 0 };

  const metaJson = JSON.stringify(packedDomain.meta);
  const metaRawBytes = textEncoder.encode(metaJson);
  const metaEncoded = useCompression
    ? await deflateRawBytes(metaRawBytes)
    : { codec: 'stored' as StblCompressionCodec, bytes: metaRawBytes };

  // Legacy Format v1 writer
  if (formatVersion === 1) {
    const chunks: Uint8Array[] = [];
    chunks.push(
      writeV1Chunk(STBL_CHUNK_META, metaEncoded.codec === 'deflate-raw' ? 1 : 0, metaEncoded.bytes)
    );
    const seenIds = new Set<string>();
    for (const asset of input.assets ?? []) {
      if (!asset.id || !asset.id.trim() || seenIds.has(asset.id)) continue;
      seenIds.add(asset.id);
      chunks.push(writeV1Chunk(STBL_CHUNK_ASST, 0, encodeAssetChunkPayload(asset)));
    }
    for (const extra of input.extraChunks ?? []) {
      chunks.push(writeV1Chunk(extra.tag, extra.flags ?? 0, extra.bytes));
    }

    let payloadLength = 0;
    for (const c of chunks) payloadLength += c.byteLength;
    const totalBytes = STBL_HEADER_BYTES + payloadLength;
    if (totalBytes > STBL_MAX_BYTES) {
      throw new Error(
        `Bundle exceeds maximum supported .stbl size (${Math.round(STBL_MAX_BYTES / (1024 * 1024))} MB).`
      );
    }
    const out = new Uint8Array(totalBytes);
    out.set(STBL_MAGIC, 0);
    out[4] = STBL_FORMAT_VERSION_V1;
    out[5] =
      (KIND_TO_BITS[input.kind] & 0x03) |
      ((TIER_TO_BITS[tier] & 0x03) << 2) |
      ((metaEncoded.codec === 'deflate-raw' ? 1 : 0) << 4);
    const headerView = new DataView(out.buffer);
    headerView.setUint32(8, chunks.length, true);
    headerView.setUint32(12, payloadLength, true);
    let offset = STBL_HEADER_BYTES;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    headerView.setUint32(16, crc32(out, STBL_HEADER_BYTES, out.byteLength), true);
    headerView.setUint32(20, crc32(out, 0, 20), true);
    return out;
  }

  // Format v2 Indexed Writer
  const chunkBuffers: Uint8Array[] = [];
  const tocEntries: StblTocEntry[] = [];
  let currentOffset = STBL_HEADER_BYTES;

  const pushV2Chunk = (
    tag: string,
    baseFlags: number,
    storedData: Uint8Array,
    rawLen: number,
    label?: string
  ) => {
    const { bytes, crc32cValue } = writeV2Chunk(tag, baseFlags, storedData);
    tocEntries.push({
      index: tocEntries.length,
      tag: normalizeTag(tag),
      flags: baseFlags & 0xff,
      offset: currentOffset,
      storedLen: storedData.byteLength,
      rawLen,
      crc32c: crc32cValue,
      ...(label ? { label } : {}),
    });
    chunkBuffers.push(bytes);
    currentOffset += bytes.byteLength;
  };

  // 1. META chunk (Critical)
  const metaFlags =
    STBL_CHUNK_FLAG_CRITICAL |
    (metaEncoded.codec === 'deflate-raw' ? STBL_CHUNK_FLAG_DEFLATE : 0);
  pushV2Chunk(
    STBL_CHUNK_META,
    metaFlags,
    metaEncoded.bytes,
    metaRawBytes.byteLength,
    `${input.kind} JSON`
  );

  // 2. ASST chunks with SHA-256 Content-Addressed Deduplication (+ ALNK alias table)
  const seenIds = new Set<string>();
  const shaToPrimaryId = new Map<string, string>();
  const assetLinks: StblAssetLink[] = [];

  for (const asset of input.assets ?? []) {
    if (!asset.id || !asset.id.trim() || seenIds.has(asset.id)) continue;
    seenIds.add(asset.id);
    const sha256 =
      asset.sha256 && asset.sha256.byteLength === 32
        ? asset.sha256
        : await sha256Bytes(asset.bytes);
    const shaHex = bytesToHex(sha256);
    const existingPrimary = shaToPrimaryId.get(shaHex);
    if (existingPrimary) {
      assetLinks.push({
        id: asset.id,
        mime: asset.mime || 'application/octet-stream',
        targetId: existingPrimary,
        sha256,
      });
      continue;
    }
    shaToPrimaryId.set(shaHex, asset.id);
    const normalizedAsset: StblBinaryAsset = { ...asset, sha256 };
    const rawAsstPayload = encodeAssetChunkPayload(normalizedAsset);
    const packed = await maybeCompressChunk(rawAsstPayload, useCompression, asset.mime);
    const flags =
      STBL_CHUNK_FLAG_CRITICAL |
      STBL_CHUNK_FLAG_SAFE_TO_COPY |
      (packed.compressed ? STBL_CHUNK_FLAG_DEFLATE : 0);
    pushV2Chunk(
      STBL_CHUNK_ASST,
      flags,
      packed.bytes,
      rawAsstPayload.byteLength,
      `${asset.id} (${asset.mime || 'binary'})`
    );
  }

  let hasDedup = false;
  if (assetLinks.length > 0) {
    hasDedup = true;
    const rawLinks = encodeAssetLinkChunk(assetLinks);
    const packedLinks = await maybeCompressChunk(rawLinks, useCompression);
    const flags =
      STBL_CHUNK_FLAG_CRITICAL |
      STBL_CHUNK_FLAG_SAFE_TO_COPY |
      (packedLinks.compressed ? STBL_CHUNK_FLAG_DEFLATE : 0);
    pushV2Chunk(
      STBL_CHUNK_ALNK,
      flags,
      packedLinks.bytes,
      rawLinks.byteLength,
      `${assetLinks.length} dedup alias${assetLinks.length === 1 ? '' : 'es'}`
    );
  }

  // 3. Domain Binary Chunks (MEM1, VEC8, DLT1, or v3 STRD/DLT2/SLAB)
  let hasDomainChunks = false;
  for (const dc of packedDomain.domainChunks) {
    hasDomainChunks = true;
    const packed = await maybeCompressChunk(dc.raw, useCompression);
    const isAncillary = 'ancillary' in dc && Boolean(dc.ancillary);
    const flags =
      (isAncillary ? 0 : STBL_CHUNK_FLAG_CRITICAL) |
      STBL_CHUNK_FLAG_SAFE_TO_COPY |
      (packed.compressed ? STBL_CHUNK_FLAG_DEFLATE : 0);
    pushV2Chunk(dc.tag, flags, packed.bytes, dc.raw.byteLength, dc.label);
  }

  // 4. Extra / Extensible user chunks (Ancillary unless caller explicitly flagged Critical)
  for (const extra of input.extraChunks ?? []) {
    const baseFlags = extra.flags ?? STBL_CHUNK_SAFE_TO_COPY_DEFAULT;
    const wantAutoDeflate = useCompression && (baseFlags & STBL_CHUNK_FLAG_DEFLATE) === 0;
    if (wantAutoDeflate) {
      const packed = await maybeCompressChunk(extra.bytes, true);
      const flags = baseFlags | (packed.compressed ? STBL_CHUNK_FLAG_DEFLATE : 0);
      pushV2Chunk(extra.tag, flags, packed.bytes, extra.bytes.byteLength);
    } else {
      pushV2Chunk(extra.tag, baseFlags, extra.bytes, extra.bytes.byteLength);
    }
  }

  // 5. Trailing TOCD Seek Table (v1 u32 for formatVersion 2, v2 varint for formatVersion 3)
  const rawToc =
    formatVersion >= 3
      ? encodeTocDirectoryChunkV2(tocEntries)
      : encodeTocDirectoryChunk(tocEntries);
  const packedToc = await maybeCompressChunk(rawToc, useCompression);
  const tocFlags =
    STBL_CHUNK_FLAG_CRITICAL | (packedToc.compressed ? STBL_CHUNK_FLAG_DEFLATE : 0);
  const tocOffset = currentOffset;
  const { bytes: tocChunkBytes, crc32cValue: tocChunkCrc } = writeV2Chunk(
    STBL_CHUNK_TOCD,
    tocFlags,
    packedToc.bytes
  );
  chunkBuffers.push(tocChunkBytes);
  currentOffset += tocChunkBytes.byteLength;

  const payloadLength = currentOffset - STBL_HEADER_BYTES;
  const totalBytes = currentOffset + STBL_V2_FOOTER_BYTES;
  if (totalBytes > STBL_MAX_BYTES) {
    throw new Error(
      `Bundle exceeds maximum supported .stbl size (${Math.round(STBL_MAX_BYTES / (1024 * 1024))} MB).`
    );
  }

  const out = new Uint8Array(totalBytes);
  out.set(STBL_MAGIC, 0);
  out[4] = formatVersion;
  out[5] =
    (KIND_TO_BITS[input.kind] & 0x03) |
    ((TIER_TO_BITS[tier] & 0x03) << 2) |
    ((metaEncoded.codec === 'deflate-raw' ? 1 : 0) << 4) |
    (hasDedup ? STBL_HEADER_FLAG_DEDUP : 0) |
    STBL_HEADER_FLAG_FOOTER_TOC |
    (hasDomainChunks ? STBL_HEADER_FLAG_DOMAIN_CHUNKS : 0);

  const view = new DataView(out.buffer);
  view.setUint32(8, chunkBuffers.length, true);
  view.setUint32(12, payloadLength, true);

  let writePos = STBL_HEADER_BYTES;
  for (const buf of chunkBuffers) {
    out.set(buf, writePos);
    writePos += buf.byteLength;
  }

  // Write 20-byte fixed trailer footer ("LBTS")
  const footerOffset = writePos;
  view.setUint32(footerOffset, tocOffset, true);
  view.setUint32(footerOffset + 4, packedToc.bytes.byteLength, true);
  view.setUint32(footerOffset + 8, tocChunkCrc, true);
  view.setUint32(footerOffset + 12, 0, true);
  out.set(STBL_FOOTER_MAGIC, footerOffset + 16);

  // Compute v2/v3 payload CRC-32C incrementally (no redundant second full-buffer scan)
  let runningPayloadCrc = 0;
  for (let i = 0; i < chunkBuffers.length; i++) {
    const buf = chunkBuffers[i];
    runningPayloadCrc = crc32c(buf, 0, buf.byteLength, runningPayloadCrc);
  }
  view.setUint32(16, runningPayloadCrc, true);
  view.setUint32(20, crc32c(out, 0, 20), true);

  return out;
}

/**
 * Streaming `.stbl` v3 Blob builder.
 * Emits chunk `BlobPart[]` pieces with incremental chained CRC-32C instead of
 * allocating a second contiguous `Uint8Array` copy of the full archive.
 */
export async function encodeStblBundleToBlob<TMeta>(
  input: StblEncodeInput<TMeta>
): Promise<Blob> {
  const formatVersion = input.formatVersion ?? STBL_FORMAT_VERSION_V3;
  if (formatVersion === 1) {
    const legacy = await encodeStblBundle(input);
    return new Blob([legacy.buffer.slice(legacy.byteOffset, legacy.byteOffset + legacy.byteLength) as ArrayBuffer], {
      type: 'application/octet-stream',
    });
  }

  const tier: StblTierCode = input.tier ?? 'balanced';
  const useCompression = input.compress !== false;
  const baseMeta =
    input.kind === 'workspace' ? stripSecretsFromPayload(input.meta) : input.meta;
  const packDomains = input.kind === 'workspace' && input.packDomainChunks === true;
  const packedDomain = packDomains
    ? extractDomainChunksFromWorkspaceMeta(baseMeta, formatVersion >= 3)
    : { meta: baseMeta, domainChunks: [], digestCount: 0, vectorCount: 0, deltaMessageCount: 0 };

  const metaRawBytes = textEncoder.encode(JSON.stringify(packedDomain.meta));
  const metaEncoded = useCompression
    ? await deflateRawBytes(metaRawBytes)
    : { codec: 'stored' as StblCompressionCodec, bytes: metaRawBytes };

  const tocEntries: StblTocEntry[] = [];
  const bodyParts: Uint8Array[] = [];
  let runningPayloadCrc = 0;
  let currentOffset = STBL_HEADER_BYTES;

  const pushChunk = (
    tag: string,
    flags: number,
    storedBytes: Uint8Array,
    rawLen: number,
    label?: string
  ) => {
    const { bytes: chunkBytes, crc32cValue } = writeV2Chunk(tag, flags, storedBytes);
    tocEntries.push({
      index: tocEntries.length,
      tag,
      flags,
      offset: currentOffset,
      storedLen: storedBytes.byteLength,
      rawLen,
      crc32c: crc32cValue,
      ...(label ? { label } : {}),
    });
    runningPayloadCrc = crc32c(chunkBytes, 0, chunkBytes.byteLength, runningPayloadCrc);
    bodyParts.push(chunkBytes);
    currentOffset += chunkBytes.byteLength;
    return { offset: currentOffset - chunkBytes.byteLength, crc32cValue };
  };

  pushChunk(
    STBL_CHUNK_META,
    STBL_CHUNK_FLAG_CRITICAL | (metaEncoded.codec === 'deflate-raw' ? STBL_CHUNK_FLAG_DEFLATE : 0),
    metaEncoded.bytes,
    metaRawBytes.byteLength,
    input.kind
  );

  const seenAssetIds = new Set<string>();
  const primaryByHash = new Map<string, string>();
  const assetLinks: StblAssetLink[] = [];
  for (const asset of input.assets ?? []) {
    if (!asset.id || !asset.id.trim() || seenAssetIds.has(asset.id)) continue;
    seenAssetIds.add(asset.id);
    const hashBytes = asset.sha256.byteLength === 32 ? asset.sha256 : await sha256Bytes(asset.bytes);
    const hashHex = bytesToHex(hashBytes);
    const existingTarget = primaryByHash.get(hashHex);
    if (existingTarget) {
      assetLinks.push({ id: asset.id, mime: asset.mime, targetId: existingTarget, sha256: hashBytes });
      continue;
    }
    primaryByHash.set(hashHex, asset.id);
    const rawAsst = encodeAssetChunkPayload({ ...asset, sha256: hashBytes });
    const shouldCompress = useCompression && !INCOMPRESSIBLE_MIME_RE.test(asset.mime);
    const packed = await maybeCompressChunk(rawAsst, shouldCompress);
    pushChunk(
      STBL_CHUNK_ASST,
      STBL_CHUNK_FLAG_SAFE_TO_COPY | (packed.compressed ? STBL_CHUNK_FLAG_DEFLATE : 0),
      packed.bytes,
      rawAsst.byteLength,
      asset.id
    );
  }

  let hasDedup = false;
  if (assetLinks.length > 0) {
    hasDedup = true;
    const rawLinks = encodeAssetLinkChunk(assetLinks);
    const packedLinks = await maybeCompressChunk(rawLinks, useCompression);
    pushChunk(
      STBL_CHUNK_ALNK,
      STBL_CHUNK_FLAG_CRITICAL |
        STBL_CHUNK_FLAG_SAFE_TO_COPY |
        (packedLinks.compressed ? STBL_CHUNK_FLAG_DEFLATE : 0),
      packedLinks.bytes,
      rawLinks.byteLength,
      `${assetLinks.length} dedup alias${assetLinks.length === 1 ? '' : 'es'}`
    );
  }

  let hasDomainChunks = false;
  for (const dc of packedDomain.domainChunks) {
    hasDomainChunks = true;
    const packed = await maybeCompressChunk(dc.raw, useCompression);
    const isAncillary = 'ancillary' in dc && Boolean(dc.ancillary);
    pushChunk(
      dc.tag,
      (isAncillary ? 0 : STBL_CHUNK_FLAG_CRITICAL) |
        STBL_CHUNK_FLAG_SAFE_TO_COPY |
        (packed.compressed ? STBL_CHUNK_FLAG_DEFLATE : 0),
      packed.bytes,
      dc.raw.byteLength,
      dc.label
    );
  }

  for (const extra of input.extraChunks ?? []) {
    const baseFlags = extra.flags ?? STBL_CHUNK_SAFE_TO_COPY_DEFAULT;
    const wantAutoDeflate = useCompression && (baseFlags & STBL_CHUNK_FLAG_DEFLATE) === 0;
    if (wantAutoDeflate) {
      const packed = await maybeCompressChunk(extra.bytes, true);
      pushChunk(
        extra.tag,
        baseFlags | (packed.compressed ? STBL_CHUNK_FLAG_DEFLATE : 0),
        packed.bytes,
        extra.bytes.byteLength
      );
    } else {
      pushChunk(extra.tag, baseFlags, extra.bytes, extra.bytes.byteLength);
    }
  }

  const rawToc =
    formatVersion >= 3
      ? encodeTocDirectoryChunkV2(tocEntries)
      : encodeTocDirectoryChunk(tocEntries);
  const packedToc = await maybeCompressChunk(rawToc, useCompression);
  const tocOffset = currentOffset;
  const { bytes: tocChunkBytes, crc32cValue: tocChunkCrc } = writeV2Chunk(
    STBL_CHUNK_TOCD,
    STBL_CHUNK_FLAG_CRITICAL | (packedToc.compressed ? STBL_CHUNK_FLAG_DEFLATE : 0),
    packedToc.bytes
  );
  runningPayloadCrc = crc32c(tocChunkBytes, 0, tocChunkBytes.byteLength, runningPayloadCrc);
  bodyParts.push(tocChunkBytes);
  currentOffset += tocChunkBytes.byteLength;

  const payloadLength = currentOffset - STBL_HEADER_BYTES;
  const header = new Uint8Array(STBL_HEADER_BYTES);
  header.set(STBL_MAGIC, 0);
  header[4] = formatVersion;
  header[5] =
    (KIND_TO_BITS[input.kind] & 0x03) |
    ((TIER_TO_BITS[tier] & 0x03) << 2) |
    ((metaEncoded.codec === 'deflate-raw' ? 1 : 0) << 4) |
    (hasDedup ? STBL_HEADER_FLAG_DEDUP : 0) |
    STBL_HEADER_FLAG_FOOTER_TOC |
    (hasDomainChunks ? STBL_HEADER_FLAG_DOMAIN_CHUNKS : 0);
  const hView = new DataView(header.buffer);
  hView.setUint32(8, bodyParts.length, true);
  hView.setUint32(12, payloadLength, true);
  hView.setUint32(16, runningPayloadCrc, true);
  hView.setUint32(20, crc32c(header, 0, 20), true);

  const footer = new Uint8Array(STBL_V2_FOOTER_BYTES);
  const fView = new DataView(footer.buffer);
  fView.setUint32(0, tocOffset, true);
  fView.setUint32(4, packedToc.bytes.byteLength, true);
  fView.setUint32(8, tocChunkCrc, true);
  fView.setUint32(12, 0, true);
  footer.set(STBL_FOOTER_MAGIC, 16);

  const toPart = (u8: Uint8Array): BlobPart =>
    u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
  return new Blob([toPart(header), ...bodyParts.map(toPart), toPart(footer)], {
    type: 'application/octet-stream',
  });
}

const STBL_CHUNK_SAFE_TO_COPY_DEFAULT = STBL_CHUNK_FLAG_SAFE_TO_COPY;

// ---------------------------------------------------------------------------
// Public Inspector (Synchronous Full-Buffer & O(1) Async Blob Tail-Seek)
// ---------------------------------------------------------------------------

function makeFailInspect(totalBytes: number, error: string): StblInspectResult {
  return {
    valid: false,
    formatVersion: 0,
    kind: 'workspace',
    tier: 'balanced',
    metaCodec: 'stored',
    chunkCount: 0,
    assetCount: 0,
    totalBytes,
    payloadBytes: 0,
    metaCompressedBytes: 0,
    assetBytes: 0,
    chunkTags: [],
    error,
  };
}

export function inspectStblBundle(input: Uint8Array | ArrayBuffer): StblInspectResult {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < STBL_HEADER_BYTES) {
    return makeFailInspect(bytes.byteLength, 'File is too small to be a valid .stbl bundle.');
  }
  if (bytes.byteLength > STBL_MAX_BYTES) {
    return makeFailInspect(bytes.byteLength, 'Bundle exceeds maximum supported .stbl size.');
  }
  if (!isStblBuffer(bytes)) {
    return makeFailInspect(bytes.byteLength, 'Missing STBL magic header.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const formatVersion = bytes[4];
  if (formatVersion < 1 || formatVersion > STBL_FORMAT_VERSION_V3) {
    return makeFailInspect(bytes.byteLength, `Unsupported .stbl format version (${formatVersion}).`);
  }

  const storedHeaderCrc = view.getUint32(20, true);
  const actualHeaderCrc =
    formatVersion === 1 ? crc32(bytes, 0, 20) : crc32c(bytes, 0, 20);
  if (storedHeaderCrc !== actualHeaderCrc) {
    return makeFailInspect(bytes.byteLength, 'Corrupt .stbl header checksum.');
  }

  const flags = bytes[5];
  const kind = BITS_TO_KIND[flags & 0x03];
  const tier = BITS_TO_TIER[(flags >>> 2) & 0x03];
  const metaCodec: StblCompressionCodec = ((flags >>> 4) & 0x01) === 1 ? 'deflate-raw' : 'stored';
  if (!kind || !tier) {
    return makeFailInspect(bytes.byteLength, 'Invalid .stbl header flags.');
  }

  const chunkCount = view.getUint32(8, true);
  const payloadBytes = view.getUint32(12, true);
  const storedPayloadCrc = view.getUint32(16, true);
  if (chunkCount > STBL_MAX_CHUNKS) {
    return makeFailInspect(bytes.byteLength, 'Chunk count exceeds safety limit.');
  }

  const expectedFooterBytes = formatVersion >= 2 ? STBL_V2_FOOTER_BYTES : 0;
  const payloadEnd = STBL_HEADER_BYTES + payloadBytes;
  if (payloadEnd + expectedFooterBytes > bytes.byteLength) {
    return makeFailInspect(bytes.byteLength, 'Truncated .stbl payload.');
  }
  if (payloadEnd + expectedFooterBytes < bytes.byteLength) {
    return makeFailInspect(bytes.byteLength, 'Unexpected trailing bytes after .stbl payload.');
  }

  if (formatVersion >= 2) {
    const fOff = payloadEnd;
    if (
      bytes[fOff + 16] !== STBL_FOOTER_MAGIC[0] ||
      bytes[fOff + 17] !== STBL_FOOTER_MAGIC[1] ||
      bytes[fOff + 18] !== STBL_FOOTER_MAGIC[2] ||
      bytes[fOff + 19] !== STBL_FOOTER_MAGIC[3]
    ) {
      return makeFailInspect(bytes.byteLength, 'Corrupt .stbl v2 trailing footer magic.');
    }
  }

  const actualPayloadCrc =
    formatVersion === 1
      ? crc32(bytes, STBL_HEADER_BYTES, payloadEnd)
      : crc32c(bytes, STBL_HEADER_BYTES, payloadEnd);

  const chunkHeaderSize = formatVersion === 1 ? STBL_CHUNK_HEADER_BYTES : STBL_V2_CHUNK_HEADER_BYTES;
  const chunkTags: string[] = [];
  const tocEntries: StblTocEntry[] = [];
  const corruptChunks: StblCorruptChunk[] = [];
  let offset = STBL_HEADER_BYTES;
  let assetCount = 0;
  let metaChunkCount = 0;
  let metaCompressedBytes = 0;
  let assetBytes = 0;

  for (let i = 0; i < chunkCount; i++) {
    if (offset + chunkHeaderSize > payloadEnd) {
      return makeFailInspect(bytes.byteLength, `Truncated chunk header at index ${i}.`);
    }
    const tag = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
    const chunkFlags = bytes[offset + 4];
    const chunkLen = view.getUint32(offset + 8, true);
    const dataStart = offset + chunkHeaderSize;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd > payloadEnd) {
      return makeFailInspect(bytes.byteLength, `Truncated chunk payload for ${tag}.`);
    }

    let chunkCrc = 0;
    if (formatVersion >= 2) {
      chunkCrc = view.getUint32(offset + 12, true);
      const actualChunkCrc = computeV2ChunkCrc32c(bytes, offset);
      if (chunkCrc !== actualChunkCrc) {
        corruptChunks.push({
          index: i,
          tag,
          offset,
          reason: `Chunk ${tag} (#${i}) CRC-32C mismatch`,
        });
      }
    }

    chunkTags.push(tag);
    tocEntries.push({
      index: i,
      tag,
      flags: chunkFlags,
      offset,
      storedLen: chunkLen,
      rawLen: (chunkFlags & STBL_CHUNK_FLAG_DEFLATE) === 0 ? chunkLen : 0,
      crc32c: chunkCrc,
    });

    if (tag === STBL_CHUNK_META) {
      metaChunkCount += 1;
      if (metaChunkCount > 1) {
        return makeFailInspect(bytes.byteLength, 'Duplicate META chunk in .stbl bundle.');
      }
      metaCompressedBytes += chunkLen;
    } else if (tag === STBL_CHUNK_ASST) {
      assetCount += 1;
      assetBytes += chunkLen;
    }
    offset = dataEnd;
  }

  if (offset !== payloadEnd) {
    return makeFailInspect(bytes.byteLength, 'Trailing unindexed bytes inside .stbl payload.');
  }

  if (storedPayloadCrc !== actualPayloadCrc || corruptChunks.length > 0) {
    return {
      ...makeFailInspect(
        bytes.byteLength,
        corruptChunks[0]?.reason ?? 'Corrupt .stbl payload checksum.'
      ),
      formatVersion,
      kind,
      tier,
      metaCodec,
      chunkCount,
      assetCount,
      payloadBytes,
      metaCompressedBytes,
      assetBytes,
      chunkTags,
      hasToc: formatVersion >= 2,
      tocEntries,
      corruptChunks,
    };
  }

  return {
    valid: true,
    formatVersion,
    kind,
    tier,
    metaCodec,
    chunkCount,
    assetCount,
    totalBytes: bytes.byteLength,
    payloadBytes,
    metaCompressedBytes,
    assetBytes,
    chunkTags,
    hasToc: (flags & STBL_HEADER_FLAG_FOOTER_TOC) !== 0,
    hasDedup: (flags & STBL_HEADER_FLAG_DEDUP) !== 0,
    hasDomainChunks: (flags & STBL_HEADER_FLAG_DOMAIN_CHUNKS) !== 0,
    tocEntries,
  };
}

/**
 * O(1) Trailing-TOC inspection for File/Blob handles.
 * For v2 bundles, slices ONLY the 24B header, 20B footer, and TOCD chunk instead of
 * reading the entire archive into RAM. Falls back cleanly for legacy v1 bundles.
 */
export async function inspectStblBlob(blob: Blob): Promise<StblInspectResult> {
  if (blob.size < STBL_HEADER_BYTES) {
    return makeFailInspect(blob.size, 'File is too small to be a valid .stbl bundle.');
  }
  if (blob.size > STBL_MAX_BYTES) {
    return makeFailInspect(blob.size, 'Bundle exceeds maximum supported .stbl size.');
  }

  const headBytes = new Uint8Array(await blob.slice(0, STBL_HEADER_BYTES).arrayBuffer());
  if (!isStblBuffer(headBytes)) {
    return makeFailInspect(blob.size, 'Missing STBL magic header.');
  }

  const formatVersion = headBytes[4];
  if (formatVersion === 1) {
    const full = new Uint8Array(await blob.arrayBuffer());
    return inspectStblBundle(full);
  }
  if (formatVersion !== STBL_FORMAT_VERSION && formatVersion !== STBL_FORMAT_VERSION_V3) {
    return makeFailInspect(blob.size, `Unsupported .stbl format version (${formatVersion}).`);
  }

  const hView = new DataView(headBytes.buffer);
  const storedHeaderCrc = hView.getUint32(20, true);
  if (storedHeaderCrc !== crc32c(headBytes, 0, 20)) {
    return makeFailInspect(blob.size, 'Corrupt .stbl header checksum.');
  }

  const flags = headBytes[5];
  const kind = BITS_TO_KIND[flags & 0x03];
  const tier = BITS_TO_TIER[(flags >>> 2) & 0x03];
  const metaCodec: StblCompressionCodec = ((flags >>> 4) & 0x01) === 1 ? 'deflate-raw' : 'stored';
  if (!kind || !tier) {
    return makeFailInspect(blob.size, 'Invalid .stbl header flags.');
  }

  const chunkCount = hView.getUint32(8, true);
  const payloadBytes = hView.getUint32(12, true);
  if (chunkCount > STBL_MAX_CHUNKS) {
    return makeFailInspect(blob.size, 'Chunk count exceeds safety limit.');
  }
  const expectedTotal = STBL_HEADER_BYTES + payloadBytes + STBL_V2_FOOTER_BYTES;
  if (expectedTotal !== blob.size) {
    return makeFailInspect(
      blob.size,
      expectedTotal > blob.size
        ? 'Truncated .stbl v2 bundle.'
        : 'Unexpected trailing bytes after .stbl v2 footer.'
    );
  }

  const footBytes = new Uint8Array(
    await blob.slice(blob.size - STBL_V2_FOOTER_BYTES, blob.size).arrayBuffer()
  );
  if (
    footBytes[16] !== STBL_FOOTER_MAGIC[0] ||
    footBytes[17] !== STBL_FOOTER_MAGIC[1] ||
    footBytes[18] !== STBL_FOOTER_MAGIC[2] ||
    footBytes[19] !== STBL_FOOTER_MAGIC[3]
  ) {
    return makeFailInspect(blob.size, 'Corrupt .stbl v2 trailing footer magic.');
  }

  const fView = new DataView(footBytes.buffer);
  const tocOffset = fView.getUint32(0, true);
  const tocStoredLen = fView.getUint32(4, true);
  const tocCrc = fView.getUint32(8, true);
  const tocEnd = tocOffset + STBL_V2_CHUNK_HEADER_BYTES + tocStoredLen;
  if (
    tocOffset < STBL_HEADER_BYTES ||
    tocEnd !== STBL_HEADER_BYTES + payloadBytes
  ) {
    return makeFailInspect(blob.size, 'Corrupt .stbl v2 TOC footer pointer.');
  }

  const tocChunkBytes = new Uint8Array(await blob.slice(tocOffset, tocEnd).arrayBuffer());
  const tocTag = String.fromCharCode(
    tocChunkBytes[0],
    tocChunkBytes[1],
    tocChunkBytes[2],
    tocChunkBytes[3]
  );
  if (tocTag !== STBL_CHUNK_TOCD) {
    return makeFailInspect(blob.size, 'Trailing TOC pointer does not address a TOCD chunk.');
  }
  const tView = new DataView(tocChunkBytes.buffer);
  if (
    tView.getUint32(8, true) !== tocStoredLen ||
    tView.getUint32(12, true) !== tocCrc ||
    computeV2ChunkCrc32c(tocChunkBytes, 0) !== tocCrc
  ) {
    return makeFailInspect(blob.size, 'Corrupt .stbl TOCD seek directory checksum.');
  }

  const tocFlags = tocChunkBytes[4];
  const tocPayload = tocChunkBytes.subarray(STBL_V2_CHUNK_HEADER_BYTES);
  const rawToc =
    (tocFlags & STBL_CHUNK_FLAG_DEFLATE) !== 0
      ? await inflateRawBytes(tocPayload, 16 * 1024 * 1024)
      : tocPayload;
  const entries = decodeTocDirectoryChunk(rawToc);
  if (entries.length + 1 !== chunkCount) {
    return makeFailInspect(blob.size, 'TOCD entry count does not match .stbl header chunk count.');
  }
  let prevEnd = STBL_HEADER_BYTES;
  let metaChunkCount = 0;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.index !== i) {
      return makeFailInspect(blob.size, 'Corrupt .stbl TOCD entry index sequence.');
    }
    if (e.tag === STBL_CHUNK_TOCD) {
      return makeFailInspect(blob.size, 'Duplicate TOCD chunk inside .stbl seek directory.');
    }
    if (e.tag === STBL_CHUNK_META) {
      metaChunkCount += 1;
      if (metaChunkCount > 1) {
        return makeFailInspect(blob.size, 'Duplicate META chunk in .stbl bundle.');
      }
    }
    const entryEnd = e.offset + STBL_V2_CHUNK_HEADER_BYTES + e.storedLen;
    if (e.offset < prevEnd || entryEnd > tocOffset) {
      return makeFailInspect(blob.size, 'Corrupt .stbl TOCD entry bounds or overlap.');
    }
    prevEnd = entryEnd;
  }
  const tocEntry: StblTocEntry = {
    index: entries.length,
    tag: STBL_CHUNK_TOCD,
    flags: tocFlags,
    offset: tocOffset,
    storedLen: tocStoredLen,
    rawLen: rawToc.byteLength,
    crc32c: tocCrc,
    label: `${entries.length} indexed entries`,
  };
  const allEntries = [...entries, tocEntry];

  let assetCount = 0;
  let assetBytes = 0;
  let metaCompressedBytes = 0;
  const chunkTags: string[] = [];
  for (const e of allEntries) {
    chunkTags.push(e.tag);
    if (e.tag === STBL_CHUNK_META) metaCompressedBytes += e.storedLen;
    if (e.tag === STBL_CHUNK_ASST) {
      assetCount += 1;
      assetBytes += e.storedLen;
    }
  }

  return {
    valid: true,
    formatVersion,
    kind,
    tier,
    metaCodec,
    chunkCount: allEntries.length,
    assetCount,
    totalBytes: blob.size,
    payloadBytes,
    metaCompressedBytes,
    assetBytes,
    chunkTags,
    hasToc: true,
    hasDedup: (flags & STBL_HEADER_FLAG_DEDUP) !== 0,
    hasDomainChunks: (flags & STBL_HEADER_FLAG_DOMAIN_CHUNKS) !== 0,
    tocEntries: allEntries,
  };
}

/**
 * Random-access single-chunk reader for File/Blob handles.
 * Slices ONLY the requested chunk, verifies its per-chunk CRC-32C (on v2),
 * decompresses if deflated, and optionally parses structured payload metadata.
 */
export async function readStblChunkFromBlob(
  blob: Blob,
  entry: StblTocEntry,
  formatVersion = 2
): Promise<StblExtractedChunk> {
  const hdrLen = formatVersion === 1 ? STBL_CHUNK_HEADER_BYTES : STBL_V2_CHUNK_HEADER_BYTES;
  const end = entry.offset + hdrLen + entry.storedLen;
  if (entry.offset < STBL_HEADER_BYTES || end > blob.size) {
    throw new Error(`Chunk ${entry.tag} range out of bounds.`);
  }
  const chunkBytes = new Uint8Array(await blob.slice(entry.offset, end).arrayBuffer());
  const cView = new DataView(chunkBytes.buffer);
  const tag = String.fromCharCode(chunkBytes[0], chunkBytes[1], chunkBytes[2], chunkBytes[3]);
  const flags = chunkBytes[4];
  const dataLen = cView.getUint32(8, true);
  if (tag !== entry.tag || dataLen !== entry.storedLen) {
    throw new Error(`Chunk ${entry.tag} header mismatch.`);
  }

  let verified = true;
  if (formatVersion >= 2) {
    const storedCrc = cView.getUint32(12, true);
    const actualCrc = computeV2ChunkCrc32c(chunkBytes, 0);
    verified = storedCrc === actualCrc;
    if (!verified) {
      return {
        tag,
        flags,
        verified: false,
        storedBytes: chunkBytes.slice(hdrLen),
        rawBytes: new Uint8Array(0),
      };
    }
  }

  const storedBytes = chunkBytes.slice(hdrLen);
  const rawBytes =
    (flags & STBL_CHUNK_FLAG_DEFLATE) !== 0
      ? await inflateRawBytes(storedBytes, STBL_DEFAULT_MAX_INFLATE_BYTES)
      : storedBytes;

  let parsed: unknown;
  try {
    if (tag === STBL_CHUNK_META) {
      parsed = safeJsonParse(textDecoderStrict.decode(rawBytes));
    } else if (tag === STBL_CHUNK_ASST) {
      const a = decodeAssetChunkPayload(rawBytes);
      parsed = {
        id: a.id,
        mime: a.mime,
        sha256Hex: bytesToHex(a.sha256),
        byteLength: a.bytes.byteLength,
        bytes: a.bytes,
      };
    } else if (tag === STBL_CHUNK_ALNK) {
      parsed = decodeAssetLinkChunk(rawBytes).map((l) => ({
        id: l.id,
        mime: l.mime,
        targetId: l.targetId,
        sha256Hex: bytesToHex(l.sha256),
      }));
    } else if (tag === STBL_CHUNK_MEM1) {
      const map = decodeMemoryDigestChunk(rawBytes);
      parsed = Array.from(map.entries()).map(([threadId, digests]) => ({ threadId, digests }));
    } else if (tag === STBL_CHUNK_VEC8) {
      const vecs = decodeVectorMatrixChunk(rawBytes);
      parsed = vecs.map((v) => ({
        threadId: v.threadId,
        digestId: v.digestId,
        dimensions: v.vector.length,
        sample: Array.from(v.vector.slice(0, 8)),
      }));
    } else if (tag === STBL_CHUNK_DLT1) {
      const map = decodeThreadDeltaChunk(rawBytes);
      parsed = Array.from(map.entries()).map(([threadId, messages]) => ({
        threadId,
        messageCount: messages.length,
        preview: messages.slice(-3).map((m) => ({
          id: m.id,
          role: m.role,
          text: m.swipes[m.activeSwipeIndex] ?? m.swipes[0] ?? '',
          createdAt: m.createdAt,
        })),
      }));
    } else if (tag === STBL_CHUNK_STRD) {
      const strs = decodeStringDictionaryChunk(rawBytes);
      parsed = { stringCount: strs.length, sample: strs.slice(0, 24) };
    } else if (tag === STBL_CHUNK_SLAB) {
      const snaps = decodeSlabSnapshotChunk(rawBytes);
      parsed = snaps.map((s) => ({
        threadId: s.threadId,
        turnCount: s.turnCount,
        termCount: s.postings.length,
      }));
    } else if (tag === STBL_CHUNK_TOCD) {
      parsed = decodeTocDirectoryChunk(rawBytes);
    }
  } catch {
    parsed = undefined;
  }

  return {
    tag,
    flags,
    verified: true,
    storedBytes,
    rawBytes,
    parsed,
  };
}

// ---------------------------------------------------------------------------
// Public Decoder (Full v1 + v2 + Partial Corruption Recovery)
// ---------------------------------------------------------------------------

export async function decodeStblBundle<TMeta = unknown>(
  input: Uint8Array | ArrayBuffer,
  expectedKindOrOptions?: StblBundleKind | StblDecodeOptions
): Promise<StblDecodedBundle<TMeta>> {
  const opts: StblDecodeOptions =
    typeof expectedKindOrOptions === 'string'
      ? { expectedKind: expectedKindOrOptions }
      : expectedKindOrOptions ?? {};

  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const info = inspectStblBundle(bytes);
  const allowPartial = Boolean(opts.recoverPartial) && info.formatVersion >= 2;

  if (!info.valid) {
    // Allow partial recovery ONLY when header is valid v2 and individual chunks isolate faults
    const recoverable =
      allowPartial &&
      info.formatVersion >= 2 &&
      Array.isArray(info.tocEntries) &&
      info.tocEntries.length > 0 &&
      !String(info.error || '').toLowerCase().includes('invalid magic') &&
      !String(info.error || '').toLowerCase().includes('truncated header');
    if (!recoverable) {
      throw new Error(info.error || 'Invalid .stbl bundle.');
    }
  }
  if (opts.expectedKind && info.kind !== opts.expectedKind) {
    throw new Error(`Expected a ${opts.expectedKind} .stbl bundle, got ${info.kind}.`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const formatVersion = info.formatVersion;
  const headerFlags = bytes[5];
  const hasStructuredDomains = (headerFlags & STBL_HEADER_FLAG_DOMAIN_CHUNKS) !== 0;
  const chunkHeaderSize = formatVersion === 1 ? STBL_CHUNK_HEADER_BYTES : STBL_V2_CHUNK_HEADER_BYTES;

  let offset = STBL_HEADER_BYTES;
  const payloadEnd = STBL_HEADER_BYTES + info.payloadBytes;

  let meta: TMeta | undefined;
  let metaRawBytes = 0;
  let metaCompressedBytes = 0;
  let assetBytes = 0;
  let dedupSavedBytes = 0;
  let dedupLinkCount = 0;
  let digestCount = 0;
  let vectorCount = 0;
  let deltaMessageCount = 0;

  const assets: StblBinaryAsset[] = [];
  const assetById = new Map<string, StblBinaryAsset>();
  const assetLinks: StblAssetLink[] = [];
  const extraChunks: StblExtraChunk[] = [];
  const corruptChunks: StblCorruptChunk[] = [];
  let tocEntries: StblTocEntry[] | undefined;

  let mem1Map: Map<string, SceneDigest[]> | undefined;
  let vec8Entries: DecodedVectorEntry[] | undefined;
  let dlt1Map: Map<string, ChatMessage[]> | undefined;
  let strdTable: string[] | undefined;
  let dlt2Raw: Uint8Array | undefined;
  let slabSnapshots: StblThreadSlabIndex[] | undefined;

  for (let i = 0; i < info.chunkCount; i++) {
    const tag = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
    const chunkFlags = bytes[offset + 4];
    const chunkLen = view.getUint32(offset + 8, true);
    const dataStart = offset + chunkHeaderSize;
    const dataEnd = dataStart + chunkLen;

    if (formatVersion >= 2) {
      const storedCrc = view.getUint32(offset + 12, true);
      const actualCrc = computeV2ChunkCrc32c(bytes, offset);
      if (storedCrc !== actualCrc) {
        if (allowPartial && tag !== STBL_CHUNK_META) {
          corruptChunks.push({
            index: i,
            tag,
            offset,
            reason: `Chunk ${tag} (#${i}) failed CRC-32C check and was skipped.`,
          });
          offset = dataEnd;
          continue;
        }
        throw new Error(`Corrupt .stbl chunk ${tag} at index ${i} (CRC-32C mismatch).`);
      }
    }

    const chunkData = bytes.subarray(dataStart, dataEnd);
    offset = dataEnd;

    const decodePayload = async (): Promise<Uint8Array> =>
      (chunkFlags & STBL_CHUNK_FLAG_DEFLATE) !== 0
        ? await inflateRawBytes(chunkData, STBL_DEFAULT_MAX_INFLATE_BYTES)
        : chunkData;

    if (tag === STBL_CHUNK_META) {
      metaCompressedBytes += chunkData.byteLength;
      const decodedBytes = await decodePayload();
      metaRawBytes += decodedBytes.byteLength;
      const jsonStr = textDecoderStrict.decode(decodedBytes);
      meta = safeJsonParse<TMeta>(jsonStr);
    } else if (tag === STBL_CHUNK_ASST) {
      assetBytes += chunkData.byteLength;
      const rawAsst = await decodePayload();
      const decodedAsset = decodeAssetChunkPayload(rawAsst);
      assets.push(decodedAsset);
      assetById.set(decodedAsset.id, decodedAsset);
    } else if (tag === STBL_CHUNK_ALNK) {
      const rawLinks = await decodePayload();
      const parsedLinks = decodeAssetLinkChunk(rawLinks);
      dedupLinkCount += parsedLinks.length;
      assetLinks.push(...parsedLinks);
    } else if (tag === STBL_CHUNK_TOCD) {
      const rawToc = await decodePayload();
      tocEntries = decodeTocDirectoryChunk(rawToc);
    } else if (tag === STBL_CHUNK_MEM1 && hasStructuredDomains) {
      const rawMem = await decodePayload();
      mem1Map = decodeMemoryDigestChunk(rawMem);
      for (const list of mem1Map.values()) digestCount += list.length;
    } else if (tag === STBL_CHUNK_VEC8 && hasStructuredDomains) {
      const rawVec = await decodePayload();
      vec8Entries = decodeVectorMatrixChunk(rawVec);
      vectorCount = vec8Entries.length;
    } else if (tag === STBL_CHUNK_DLT1 && hasStructuredDomains) {
      const rawDlt = await decodePayload();
      dlt1Map = decodeThreadDeltaChunk(rawDlt);
      for (const msgs of dlt1Map.values()) deltaMessageCount += msgs.length;
    } else if (tag === STBL_CHUNK_STRD && hasStructuredDomains) {
      const rawStrd = await decodePayload();
      strdTable = decodeStringDictionaryChunk(rawStrd);
    } else if (tag === STBL_CHUNK_DLT2 && hasStructuredDomains) {
      dlt2Raw = await decodePayload();
    } else if (tag === STBL_CHUNK_SLAB) {
      const rawSlab = await decodePayload();
      try {
        slabSnapshots = decodeSlabSnapshotChunk(rawSlab);
      } catch {
        // SLAB is an optional ancillary cache — skip cleanly if corrupt
      }
    } else {
      // Preserve unknown/ancillary or raw extra chunks safely
      const isCritical =
        formatVersion >= 2 &&
        (chunkFlags & STBL_CHUNK_FLAG_CRITICAL) !== 0 &&
        tag !== STBL_CHUNK_MEM1 &&
        tag !== STBL_CHUNK_VEC8 &&
        tag !== STBL_CHUNK_DLT1 &&
        tag !== STBL_CHUNK_STRD &&
        tag !== STBL_CHUNK_DLT2;
      if (isCritical && !allowPartial) {
        throw new Error(`Unsupported critical .stbl chunk "${tag}".`);
      }
      const decodedExtra = await decodePayload();
      extraChunks.push({ tag, flags: chunkFlags, bytes: decodedExtra.slice() });
    }
  }

  if (dlt2Raw && strdTable) {
    dlt1Map = decodeThreadDeltaV2Chunk(dlt2Raw, strdTable);
    for (const msgs of dlt1Map.values()) deltaMessageCount += msgs.length;
  }

  if (offset !== payloadEnd) {
    throw new Error('Trailing unindexed bytes inside .stbl payload.');
  }
  if (meta === undefined) {
    throw new Error('Corrupt .stbl bundle: missing META chunk.');
  }

  // Expand content-addressed ALNK aliases back into full StblBinaryAsset descriptors
  const seenAssetIds = new Set<string>(assetById.keys());
  for (const link of assetLinks) {
    if (seenAssetIds.has(link.id)) {
      if (allowPartial) continue;
      throw new Error(`Corrupt ALNK alias: duplicate asset ID "${link.id}".`);
    }
    const primary = assetById.get(link.targetId);
    if (!primary) {
      if (allowPartial) continue;
      throw new Error(`Corrupt ALNK alias "${link.id}": missing target asset "${link.targetId}".`);
    }
    if (
      link.sha256.byteLength > 0 &&
      primary.sha256.byteLength > 0 &&
      bytesToHex(link.sha256) !== bytesToHex(primary.sha256)
    ) {
      if (allowPartial) continue;
      throw new Error(`Corrupt ALNK alias "${link.id}": SHA-256 mismatch against target "${link.targetId}".`);
    }
    seenAssetIds.add(link.id);
    dedupSavedBytes += primary.bytes.byteLength;
    assets.push({
      id: link.id,
      mime: link.mime,
      sha256: link.sha256,
      bytes: primary.bytes.slice(),
    });
  }

  // Verify embedded SHA-256 digests for all assets that carry one.
  for (const asset of assets) {
    if (asset.sha256 && asset.sha256.byteLength > 0) {
      const actual = await sha256Bytes(asset.bytes);
      if (actual.byteLength !== asset.sha256.byteLength || bytesToHex(actual) !== bytesToHex(asset.sha256)) {
        if (allowPartial) {
          corruptChunks.push({
            index: -1,
            tag: STBL_CHUNK_ASST,
            offset: 0,
            reason: `Asset "${asset.id}" failed SHA-256 integrity check.`,
          });
          continue;
        }
        throw new Error(`Corrupt .stbl asset "${asset.id}": SHA-256 integrity mismatch.`);
      }
    }
  }

  // Rehydrate structured domain chunks transparently into workspace meta
  if (hasStructuredDomains) {
    meta = rehydrateDomainChunksIntoWorkspaceMeta(meta, {
      mem1Map,
      vec8Entries,
      dlt1Map,
    });
  }

  return {
    formatVersion,
    kind: info.kind,
    tier: info.tier,
    metaCodec: info.metaCodec,
    meta,
    assets,
    extraChunks,
    ...(tocEntries ? { tocEntries } : {}),
    ...(slabSnapshots ? { slabSnapshots } : {}),
    ...(corruptChunks.length > 0 ? { corruptChunks } : {}),
    stats: {
      totalBytes: bytes.byteLength,
      payloadBytes: info.payloadBytes,
      metaRawBytes,
      metaCompressedBytes,
      assetBytes,
      chunkCount: info.chunkCount,
      uniqueAssetCount: assetById.size,
      dedupLinkCount,
      dedupSavedBytes,
      digestCount,
      vectorCount,
      deltaMessageCount,
    },
  };
}
