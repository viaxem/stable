import type { ChatMessage, MessageGenStats, SceneDigest } from '../types/sable';
import {
  EMBEDDING_DIM,
  decodeDigestVector,
  encodeDigestVector,
} from './memoryRecall';

const textEncoder = new TextEncoder();
const textDecoderStrict = new TextDecoder('utf-8', { fatal: true });

// ---------------------------------------------------------------------------
// Byte Cursor & 53-bit Safe Unsigned LEB128 Varint Codec
// ---------------------------------------------------------------------------

class ByteWriter {
  private buf: Uint8Array;
  private len = 0;

  constructor(initialCap = 256) {
    this.buf = new Uint8Array(initialCap);
  }

  private ensure(extra: number): void {
    const needed = this.len + extra;
    if (needed <= this.buf.byteLength) return;
    let nextCap = this.buf.byteLength * 2;
    while (nextCap < needed) nextCap *= 2;
    const next = new Uint8Array(nextCap);
    next.set(this.buf.subarray(0, this.len), 0);
    this.buf = next;
  }

  writeU8(v: number): void {
    this.ensure(1);
    this.buf[this.len++] = v & 0xff;
  }

  writeU16(v: number): void {
    this.ensure(2);
    this.buf[this.len++] = v & 0xff;
    this.buf[this.len++] = (v >>> 8) & 0xff;
  }

  writeU32(v: number): void {
    this.ensure(4);
    this.buf[this.len++] = v & 0xff;
    this.buf[this.len++] = (v >>> 8) & 0xff;
    this.buf[this.len++] = (v >>> 16) & 0xff;
    this.buf[this.len++] = (v >>> 24) & 0xff;
  }

  /** Encodes non-negative safe integers up to 2^53 - 1 using arithmetic shifts (no 32-bit bitwise truncation). */
  writeVarUint(value: number): void {
    let n = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
    while (n >= 0x80) {
      this.writeU8((n % 0x80) | 0x80);
      n = Math.floor(n / 0x80);
    }
    this.writeU8(n);
  }

  writeBytes(bytes: Uint8Array): void {
    if (bytes.byteLength === 0) return;
    this.ensure(bytes.byteLength);
    this.buf.set(bytes, this.len);
    this.len += bytes.byteLength;
  }

  writeString(str: string): void {
    const encoded = textEncoder.encode(str);
    this.writeVarUint(encoded.byteLength);
    this.writeBytes(encoded);
  }

  toUint8Array(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

class ByteReader {
  private offset = 0;

  constructor(private readonly data: Uint8Array) {}

  get remaining(): number {
    return this.data.byteLength - this.offset;
  }

  readU8(): number {
    if (this.offset + 1 > this.data.byteLength) {
      throw new Error('Unexpected end of .stbl binary chunk.');
    }
    return this.data[this.offset++];
  }

  readU16(): number {
    if (this.offset + 2 > this.data.byteLength) {
      throw new Error('Unexpected end of .stbl binary chunk.');
    }
    const v = this.data[this.offset] | (this.data[this.offset + 1] << 8);
    this.offset += 2;
    return v >>> 0;
  }

  readU32(): number {
    if (this.offset + 4 > this.data.byteLength) {
      throw new Error('Unexpected end of .stbl binary chunk.');
    }
    const v =
      this.data[this.offset] |
      (this.data[this.offset + 1] << 8) |
      (this.data[this.offset + 2] << 16) |
      (this.data[this.offset + 3] << 24);
    this.offset += 4;
    return v >>> 0;
  }

  readVarUint(): number {
    let result = 0;
    let multiplier = 1;
    for (let i = 0; i < 8; i++) {
      const byte = this.readU8();
      result += (byte & 0x7f) * multiplier;
      if ((byte & 0x80) === 0) {
        if (!Number.isSafeInteger(result)) {
          throw new Error('Corrupt varint exceeds safe integer range.');
        }
        return result;
      }
      multiplier *= 128;
    }
    throw new Error('Corrupt varint exceeded 8 bytes.');
  }

  readBytes(length: number): Uint8Array {
    if (length < 0 || this.offset + length > this.data.byteLength) {
      throw new Error('Corrupt .stbl chunk slice exceeds payload length.');
    }
    const slice = this.data.subarray(this.offset, this.offset + length);
    this.offset += length;
    return slice;
  }

  readString(maxBytes = 32 * 1024 * 1024): string {
    const len = this.readVarUint();
    if (len > maxBytes) {
      throw new Error('Corrupt .stbl chunk string exceeds safety limit.');
    }
    return textDecoderStrict.decode(this.readBytes(len));
  }
}

// ---------------------------------------------------------------------------
// ALNK — Content-Addressed Asset Link Table
// ---------------------------------------------------------------------------

export interface StblAssetLink {
  id: string;
  mime: string;
  targetId: string;
  sha256: Uint8Array;
}

export function encodeAssetLinkChunk(links: StblAssetLink[]): Uint8Array {
  const w = new ByteWriter(64 + links.length * 64);
  w.writeU8(1); // format version
  w.writeVarUint(links.length);
  for (const link of links) {
    if (link.sha256.byteLength !== 32) {
      throw new Error('ALNK alias entry requires 32-byte SHA-256 digest.');
    }
    w.writeBytes(link.sha256);
    w.writeString(link.id);
    w.writeString(link.mime || 'application/octet-stream');
    w.writeString(link.targetId);
  }
  return w.toUint8Array();
}

export function decodeAssetLinkChunk(payload: Uint8Array): StblAssetLink[] {
  const r = new ByteReader(payload);
  const ver = r.readU8();
  if (ver !== 1) {
    throw new Error(`Unsupported .stbl ALNK version (${ver}).`);
  }
  const count = r.readVarUint();
  if (count > 100_000) {
    throw new Error('Corrupt ALNK chunk: entry count exceeds safety limit.');
  }
  const links: StblAssetLink[] = [];
  for (let i = 0; i < count; i++) {
    const sha256 = r.readBytes(32).slice();
    const id = r.readString(128);
    const mime = r.readString(128);
    const targetId = r.readString(128);
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id) || id.includes('..')) {
      throw new Error(`Corrupt ALNK chunk: invalid alias ID "${id}".`);
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(targetId) || targetId.includes('..')) {
      throw new Error(`Corrupt ALNK chunk: invalid target ID "${targetId}".`);
    }
    links.push({ id, mime, targetId, sha256 });
  }
  if (r.remaining !== 0) {
    throw new Error('Corrupt ALNK chunk: trailing unparsed bytes.');
  }
  return links;
}

// ---------------------------------------------------------------------------
// MEM1 + VEC8 — Scene Digests & Packed Int8 Embedding Matrix
// ---------------------------------------------------------------------------

export interface ThreadSceneDigestGroup {
  threadId: string;
  digests: SceneDigest[];
}

export interface DecodedVectorEntry {
  threadId: string;
  digestId: string;
  vector: Int8Array;
}

export function encodeMemoryDigestChunk(
  groups: ThreadSceneDigestGroup[],
  stripValidVectors: boolean
): { mem1: Uint8Array; vectors: DecodedVectorEntry[] } {
  const w = new ByteWriter(256);
  w.writeU8(1); // version
  w.writeVarUint(groups.length);
  const vectors: DecodedVectorEntry[] = [];

  for (const group of groups) {
    w.writeString(group.threadId);
    w.writeVarUint(group.digests.length);
    for (const d of group.digests) {
      const decodedVec = stripValidVectors && d.vec ? decodeDigestVector(d.vec) : null;
      if (decodedVec && decodedVec.length === EMBEDDING_DIM) {
        vectors.push({ threadId: group.threadId, digestId: d.id, vector: decodedVec });
      }
      const hasInlineVec = Boolean(d.vec && !decodedVec);
      const hasNeuralVec = typeof d.neuralVec === 'string' && d.neuralVec.length > 0;
      const hasNeuralModel = typeof d.neuralModel === 'string' && d.neuralModel.length > 0;
      const flags =
        (d.title !== undefined ? 0x01 : 0) |
        (d.pinned === true ? 0x02 : 0) |
        (hasInlineVec ? 0x04 : 0) |
        (d.pinned === false ? 0x08 : 0) |
        (hasNeuralVec ? 0x10 : 0) |
        (hasNeuralModel ? 0x20 : 0);
      w.writeU8(flags);
      w.writeString(d.id);
      w.writeVarUint(d.rangeStart);
      w.writeVarUint(d.rangeEnd);
      w.writeVarUint(d.createdAt);
      if (d.title !== undefined) w.writeString(d.title);
      w.writeString(d.text);
      const keywords = Array.isArray(d.keywords) ? d.keywords : [];
      w.writeVarUint(keywords.length);
      for (const kw of keywords) {
        w.writeString(kw);
      }
      if (hasInlineVec && d.vec) {
        w.writeString(d.vec);
      }
      if (hasNeuralVec && d.neuralVec) {
        w.writeString(d.neuralVec);
      }
      if (hasNeuralModel && d.neuralModel) {
        w.writeString(d.neuralModel);
      }
    }
  }

  return { mem1: w.toUint8Array(), vectors };
}

export function decodeMemoryDigestChunk(payload: Uint8Array): Map<string, SceneDigest[]> {
  const r = new ByteReader(payload);
  const ver = r.readU8();
  if (ver !== 1) {
    throw new Error(`Unsupported .stbl MEM1 version (${ver}).`);
  }
  const groupCount = r.readVarUint();
  if (groupCount > 100_000) {
    throw new Error('Corrupt MEM1 chunk: thread count exceeds safety limit.');
  }
  const out = new Map<string, SceneDigest[]>();
  for (let g = 0; g < groupCount; g++) {
    const threadId = r.readString(4096);
    const count = r.readVarUint();
    if (count > 200_000) {
      throw new Error('Corrupt MEM1 chunk: digest count exceeds safety limit.');
    }
    const digests: SceneDigest[] = [];
    for (let i = 0; i < count; i++) {
      const flags = r.readU8();
      const id = r.readString(4096);
      const rangeStart = r.readVarUint();
      const rangeEnd = r.readVarUint();
      const createdAt = r.readVarUint();
      const title = (flags & 0x01) !== 0 ? r.readString(65536) : undefined;
      const text = r.readString();
      const kwCount = r.readVarUint();
      if (kwCount > 1024) {
        throw new Error('Corrupt MEM1 chunk: keyword count exceeds safety limit.');
      }
      const keywords: string[] = [];
      for (let k = 0; k < kwCount; k++) {
        keywords.push(r.readString(1024));
      }
      const inlineVec = (flags & 0x04) !== 0 ? r.readString(1024) : undefined;
      const neuralVec = (flags & 0x10) !== 0 ? r.readString(16384) : undefined;
      const neuralModel = (flags & 0x20) !== 0 ? r.readString(256) : undefined;

      const digest: SceneDigest = {
        id,
        rangeStart,
        rangeEnd,
        text,
        keywords,
        createdAt,
      };
      if (title !== undefined) digest.title = title;
      if ((flags & 0x02) !== 0) digest.pinned = true;
      else if ((flags & 0x08) !== 0) digest.pinned = false;
      if (inlineVec !== undefined) digest.vec = inlineVec;
      if (neuralVec !== undefined) digest.neuralVec = neuralVec;
      if (neuralModel !== undefined) digest.neuralModel = neuralModel;
      digests.push(digest);
    }
    out.set(threadId, digests);
  }
  if (r.remaining !== 0) {
    throw new Error('Corrupt MEM1 chunk: trailing unparsed bytes.');
  }
  return out;
}

export function encodeVectorMatrixChunk(entries: DecodedVectorEntry[]): Uint8Array {
  const w = new ByteWriter(16 + entries.length * (EMBEDDING_DIM + 40));
  w.writeU8(1); // version
  w.writeU8(0); // reserved flags
  w.writeU16(EMBEDDING_DIM);
  w.writeU32(entries.length);
  for (const item of entries) {
    w.writeString(item.threadId);
    w.writeString(item.digestId);
    const raw = new Uint8Array(
      item.vector.buffer,
      item.vector.byteOffset,
      Math.min(EMBEDDING_DIM, item.vector.byteLength)
    );
    w.writeBytes(raw);
    if (raw.byteLength < EMBEDDING_DIM) {
      w.writeBytes(new Uint8Array(EMBEDDING_DIM - raw.byteLength));
    }
  }
  return w.toUint8Array();
}

export function decodeVectorMatrixChunk(payload: Uint8Array): DecodedVectorEntry[] {
  const r = new ByteReader(payload);
  const ver = r.readU8();
  if (ver !== 1) {
    throw new Error(`Unsupported .stbl VEC8 version (${ver}).`);
  }
  r.readU8(); // flags
  const dim = r.readU16();
  if (dim !== EMBEDDING_DIM) {
    throw new Error(`Invalid .stbl VEC8 embedding dimension (${dim}); expected ${EMBEDDING_DIM}.`);
  }
  const count = r.readU32();
  if (count > 500_000) {
    throw new Error('Corrupt VEC8 chunk: vector count exceeds safety limit.');
  }
  const entries: DecodedVectorEntry[] = [];
  for (let i = 0; i < count; i++) {
    const threadId = r.readString(4096);
    const digestId = r.readString(4096);
    const raw = r.readBytes(dim).slice();
    entries.push({
      threadId,
      digestId,
      vector: new Int8Array(raw.buffer),
    });
  }
  if (r.remaining !== 0) {
    throw new Error('Corrupt VEC8 chunk: trailing unparsed bytes.');
  }
  return entries;
}

// ---------------------------------------------------------------------------
// DLT1 — Delta-Encoded Chat Thread Timelines
// ---------------------------------------------------------------------------

export interface ThreadDeltaGroup {
  threadId: string;
  messages: ChatMessage[];
}

const ROLE_TO_CODE: Record<ChatMessage['role'], number> = {
  user: 0,
  assistant: 1,
  system: 2,
};

const CODE_TO_ROLE: Record<number, ChatMessage['role']> = {
  0: 'user',
  1: 'assistant',
  2: 'system',
};

function safeJsonParseLocal<T>(raw: string): T {
  const dangerous = new Set(['__proto__', 'constructor', 'prototype']);
  return JSON.parse(raw, (k, v) => (dangerous.has(k) ? undefined : v)) as T;
}

export function encodeThreadDeltaChunk(groups: ThreadDeltaGroup[]): Uint8Array {
  const w = new ByteWriter(512);
  w.writeU8(1); // version
  w.writeVarUint(groups.length);

  for (const group of groups) {
    w.writeString(group.threadId);
    w.writeVarUint(group.messages.length);
    let prevTs = 0;

    for (const msg of group.messages) {
      w.writeU8(ROLE_TO_CODE[msg.role] ?? 1);
      const ts = Number.isFinite(msg.createdAt) ? Math.max(0, Math.floor(msg.createdAt)) : 0;
      const delta = ts - prevTs;
      const negativeDelta = delta < 0;
      prevTs = ts;

      const flags =
        (msg.pinned === true ? 0x0001 : 0) |
        (msg.pinned === false ? 0x0002 : 0) |
        (msg.ooc === true ? 0x0004 : 0) |
        (msg.ooc === false ? 0x0008 : 0) |
        (msg.oocPersist === true ? 0x0010 : 0) |
        (msg.oocPersist === false ? 0x0020 : 0) |
        (msg.swipesReasoning !== undefined ? 0x0040 : 0) |
        (msg.swipesStats !== undefined ? 0x0080 : 0) |
        (msg.starredSwipes !== undefined ? 0x0100 : 0) |
        (msg.speakerId !== undefined ? 0x0200 : 0) |
        (msg.speakerName !== undefined ? 0x0400 : 0) |
        (msg.editedAt !== undefined ? 0x0800 : 0) |
        (negativeDelta ? 0x1000 : 0);

      w.writeU16(flags);
      w.writeString(msg.id);
      w.writeVarUint(msg.activeSwipeIndex ?? 0);
      w.writeVarUint(Math.abs(delta));

      const swipes = Array.isArray(msg.swipes) ? msg.swipes : [];
      w.writeVarUint(swipes.length);
      for (const s of swipes) {
        w.writeString(typeof s === 'string' ? s : String(s ?? ''));
      }

      if (msg.swipesReasoning !== undefined) {
        w.writeVarUint(msg.swipesReasoning.length);
        for (const r of msg.swipesReasoning) {
          w.writeString(typeof r === 'string' ? r : String(r ?? ''));
        }
      }
      if (msg.swipesStats !== undefined) {
        w.writeString(JSON.stringify(msg.swipesStats));
      }
      if (msg.starredSwipes !== undefined) {
        w.writeVarUint(msg.starredSwipes.length);
        for (const idx of msg.starredSwipes) {
          w.writeVarUint(idx);
        }
      }
      if (msg.speakerId !== undefined) w.writeString(msg.speakerId);
      if (msg.speakerName !== undefined) w.writeString(msg.speakerName);
      if (msg.editedAt !== undefined) {
        w.writeVarUint(Math.max(0, Math.floor(msg.editedAt)));
      }
    }
  }

  return w.toUint8Array();
}

export function decodeThreadDeltaChunk(payload: Uint8Array): Map<string, ChatMessage[]> {
  const r = new ByteReader(payload);
  const ver = r.readU8();
  if (ver !== 1) {
    throw new Error(`Unsupported .stbl DLT1 version (${ver}).`);
  }
  const threadCount = r.readVarUint();
  if (threadCount > 100_000) {
    throw new Error('Corrupt DLT1 chunk: thread count exceeds safety limit.');
  }

  const out = new Map<string, ChatMessage[]>();
  for (let t = 0; t < threadCount; t++) {
    const threadId = r.readString(4096);
    const msgCount = r.readVarUint();
    if (msgCount > 500_000) {
      throw new Error('Corrupt DLT1 chunk: message count exceeds safety limit.');
    }

    const messages: ChatMessage[] = [];
    let prevTs = 0;
    for (let m = 0; m < msgCount; m++) {
      const roleCode = r.readU8();
      const role = CODE_TO_ROLE[roleCode] ?? 'assistant';
      const flags = r.readU16();
      const id = r.readString(4096);
      const activeSwipeIndex = r.readVarUint();
      const absDelta = r.readVarUint();
      const createdAt = (flags & 0x1000) !== 0 ? prevTs - absDelta : prevTs + absDelta;
      prevTs = createdAt;

      const swipesCount = r.readVarUint();
      if (swipesCount > 10_000) {
        throw new Error('Corrupt DLT1 chunk: swipe count exceeds safety limit.');
      }
      const swipes: string[] = [];
      for (let s = 0; s < swipesCount; s++) {
        swipes.push(r.readString());
      }

      const msg: ChatMessage = {
        id,
        role,
        swipes,
        activeSwipeIndex,
        createdAt,
      };
      if ((flags & 0x0001) !== 0) msg.pinned = true;
      else if ((flags & 0x0002) !== 0) msg.pinned = false;
      if ((flags & 0x0004) !== 0) msg.ooc = true;
      else if ((flags & 0x0008) !== 0) msg.ooc = false;
      if ((flags & 0x0010) !== 0) msg.oocPersist = true;
      else if ((flags & 0x0020) !== 0) msg.oocPersist = false;

      if ((flags & 0x0040) !== 0) {
        const rc = r.readVarUint();
        if (rc > 10_000) throw new Error('Corrupt DLT1 chunk: reasoning count exceeds safety limit.');
        const arr: string[] = [];
        for (let i = 0; i < rc; i++) arr.push(r.readString());
        msg.swipesReasoning = arr;
      }
      if ((flags & 0x0080) !== 0) {
        const rawStats = r.readString();
        const parsedStats = safeJsonParseLocal<Array<MessageGenStats | null>>(rawStats);
        if (Array.isArray(parsedStats)) msg.swipesStats = parsedStats;
      }
      if ((flags & 0x0100) !== 0) {
        const sc = r.readVarUint();
        if (sc > 10_000) throw new Error('Corrupt DLT1 chunk: starred count exceeds safety limit.');
        const arr: number[] = [];
        for (let i = 0; i < sc; i++) arr.push(r.readVarUint());
        msg.starredSwipes = arr;
      }
      if ((flags & 0x0200) !== 0) msg.speakerId = r.readString(4096);
      if ((flags & 0x0400) !== 0) msg.speakerName = r.readString(4096);
      if ((flags & 0x0800) !== 0) msg.editedAt = r.readVarUint();

      messages.push(msg);
    }
    out.set(threadId, messages);
  }
  if (r.remaining !== 0) {
    throw new Error('Corrupt DLT1 chunk: trailing unparsed bytes.');
  }
  return out;
}

// ---------------------------------------------------------------------------
// TOCD — Random-Access Seek Table Directory
// ---------------------------------------------------------------------------

export interface StblTocEntry {
  index: number;
  tag: string;
  flags: number;
  offset: number;
  storedLen: number;
  rawLen: number;
  crc32c: number;
  label?: string;
}

export function encodeTocDirectoryChunk(entries: StblTocEntry[]): Uint8Array {
  const w = new ByteWriter(8 + entries.length * 32);
  w.writeU8(1); // TOCD version
  w.writeU8(0);
  w.writeU16(0);
  w.writeU32(entries.length);
  for (const e of entries) {
    const cleanTag = e.tag.slice(0, 4).padEnd(4, ' ');
    for (let i = 0; i < 4; i++) {
      w.writeU8(cleanTag.charCodeAt(i) & 0x7f);
    }
    w.writeU8(e.flags & 0xff);
    const labelBytes = e.label ? textEncoder.encode(e.label).subarray(0, 128) : new Uint8Array(0);
    w.writeU8(labelBytes.byteLength);
    w.writeU16(0);
    w.writeU32(e.offset);
    w.writeU32(e.storedLen);
    w.writeU32(e.rawLen);
    w.writeU32(e.crc32c);
    if (labelBytes.byteLength > 0) {
      w.writeBytes(labelBytes);
    }
  }
  return w.toUint8Array();
}

export function encodeTocDirectoryChunkV2(entries: StblTocEntry[]): Uint8Array {
  const w = new ByteWriter(8 + entries.length * 36);
  w.writeU8(2); // TOCD v2: 53-bit safe LEB128 offsets & lengths
  w.writeU8(0);
  w.writeU16(0);
  w.writeVarUint(entries.length);
  for (const e of entries) {
    const cleanTag = e.tag.slice(0, 4).padEnd(4, ' ');
    for (let i = 0; i < 4; i++) {
      w.writeU8(cleanTag.charCodeAt(i) & 0x7f);
    }
    w.writeU8(e.flags & 0xff);
    const labelBytes = e.label ? textEncoder.encode(e.label).subarray(0, 128) : new Uint8Array(0);
    w.writeU8(labelBytes.byteLength);
    w.writeVarUint(e.offset);
    w.writeVarUint(e.storedLen);
    w.writeVarUint(e.rawLen);
    w.writeU32(e.crc32c);
    if (labelBytes.byteLength > 0) {
      w.writeBytes(labelBytes);
    }
  }
  return w.toUint8Array();
}

export function decodeTocDirectoryChunk(payload: Uint8Array): StblTocEntry[] {
  const r = new ByteReader(payload);
  const ver = r.readU8();
  if (ver !== 1 && ver !== 2) {
    throw new Error(`Unsupported .stbl TOCD version (${ver}).`);
  }
  r.readU8();
  r.readU16();
  const count = ver === 1 ? r.readU32() : r.readVarUint();
  if (count > 100_000) {
    throw new Error('Corrupt TOCD chunk: entry count exceeds safety limit.');
  }
  const out: StblTocEntry[] = [];
  for (let i = 0; i < count; i++) {
    const tagBytes = r.readBytes(4);
    const tag = String.fromCharCode(tagBytes[0], tagBytes[1], tagBytes[2], tagBytes[3]);
    const flags = r.readU8();
    const labelLen = r.readU8();
    if (ver === 1) r.readU16();
    const offset = ver === 1 ? r.readU32() : r.readVarUint();
    const storedLen = ver === 1 ? r.readU32() : r.readVarUint();
    const rawLen = ver === 1 ? r.readU32() : r.readVarUint();
    const crc32c = r.readU32();
    let label: string | undefined;
    if (labelLen > 0) {
      label = textDecoderStrict.decode(r.readBytes(labelLen));
    }
    out.push({
      index: i,
      tag,
      flags,
      offset,
      storedLen,
      rawLen,
      crc32c,
      ...(label ? { label } : {}),
    });
  }
  if (r.remaining !== 0) {
    throw new Error('Corrupt TOCD chunk: trailing unparsed bytes.');
  }
  return out;
}

// ---------------------------------------------------------------------------
// STRD — String Interning Dictionary (v3)
// ---------------------------------------------------------------------------

export function encodeStringDictionaryChunk(strings: string[]): Uint8Array {
  const w = new ByteWriter(64 + strings.length * 16);
  w.writeU8(1); // STRD version
  w.writeVarUint(strings.length);
  for (const s of strings) {
    w.writeString(s);
  }
  return w.toUint8Array();
}

export function decodeStringDictionaryChunk(payload: Uint8Array): string[] {
  const r = new ByteReader(payload);
  const ver = r.readU8();
  if (ver !== 1) {
    throw new Error(`Unsupported .stbl STRD version (${ver}).`);
  }
  const count = r.readVarUint();
  if (count > 500_000) {
    throw new Error('Corrupt STRD chunk: string count exceeds safety limit.');
  }
  const out: string[] = new Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = r.readString(64 * 1024);
  }
  if (r.remaining !== 0) {
    throw new Error('Corrupt STRD chunk: trailing unparsed bytes.');
  }
  return out;
}

// ---------------------------------------------------------------------------
// DLT2 — Interned Binary Thread Message Records (v3, aligned to 48-turn pages)
// ---------------------------------------------------------------------------

export function encodeThreadDeltaV2Chunk(groups: ThreadDeltaGroup[]): {
  strd: Uint8Array;
  dlt2: Uint8Array;
  internCount: number;
} {
  const dict: string[] = [];
  const dictIndex = new Map<string, number>();
  const intern = (s: string): number => {
    const existing = dictIndex.get(s);
    if (existing !== undefined) return existing;
    const idx = dict.length;
    dict.push(s);
    dictIndex.set(s, idx);
    return idx;
  };

  const w = new ByteWriter(256 + groups.length * 128);
  w.writeU8(1); // DLT2 version
  w.writeVarUint(groups.length);

  for (const group of groups) {
    w.writeVarUint(intern(group.threadId));
    w.writeVarUint(group.messages.length);
    let prevTs = 0;
    for (const msg of group.messages) {
      const ts = Number.isFinite(msg.createdAt) ? Math.max(0, Math.floor(msg.createdAt)) : 0;
      const deltaTs = ts - prevTs;
      prevTs = ts;
      const zigzagTs = deltaTs >= 0 ? deltaTs * 2 : (-deltaTs) * 2 - 1;

      const hasSpeakerId = Boolean(msg.speakerId);
      const hasSpeakerName = Boolean(msg.speakerName);
      const hasReasoning = Boolean(msg.swipesReasoning && msg.swipesReasoning.some(Boolean));
      const hasStats = Boolean(msg.swipesStats && msg.swipesStats.some(Boolean));
      const hasStarred = Boolean(msg.starredSwipes && msg.starredSwipes.length > 0);
      const flags =
        (ROLE_TO_CODE[msg.role] & 0x03) |
        (msg.ooc ? 0x04 : 0) |
        (msg.oocPersist ? 0x08 : 0) |
        (msg.pinned ? 0x10 : 0) |
        (hasSpeakerId ? 0x20 : 0) |
        (hasSpeakerName ? 0x40 : 0) |
        (hasReasoning || hasStats || hasStarred ? 0x80 : 0);

      w.writeU8(flags);
      w.writeString(msg.id);
      w.writeVarUint(zigzagTs);
      w.writeVarUint(msg.activeSwipeIndex ?? 0);
      if (hasSpeakerId) w.writeVarUint(intern(msg.speakerId!));
      if (hasSpeakerName) w.writeVarUint(intern(msg.speakerName!));

      const swipes = Array.isArray(msg.swipes) ? msg.swipes : [''];
      w.writeVarUint(swipes.length);
      for (const s of swipes) w.writeString(s ?? '');

      if (flags & 0x80) {
        const extraMask =
          (hasReasoning ? 0x01 : 0) |
          (hasStats ? 0x02 : 0) |
          (hasStarred ? 0x04 : 0);
        w.writeU8(extraMask);
        if (hasReasoning) {
          const rs = msg.swipesReasoning!;
          w.writeVarUint(rs.length);
          for (const r of rs) w.writeString(r ?? '');
        }
        if (hasStats) {
          const st = msg.swipesStats!;
          w.writeVarUint(st.length);
          for (const s of st) {
            if (!s) {
              w.writeU8(0);
              continue;
            }
            w.writeU8(1);
            w.writeVarUint(intern(s.model ?? ''));
            w.writeVarUint(Math.max(0, Math.round((s.ttftMs ?? 0) * 10)));
            w.writeVarUint(Math.max(0, Math.round((s.durationMs ?? 0) * 10)));
            w.writeVarUint(Math.max(0, Math.floor(s.tokens ?? 0)));
            w.writeVarUint(Math.max(0, Math.round((s.tps ?? 0) * 10)));
          }
        }
        if (hasStarred) {
          const starred = msg.starredSwipes!;
          w.writeVarUint(starred.length);
          for (const idx of starred) w.writeVarUint(idx);
        }
      }
    }
  }

  return {
    strd: encodeStringDictionaryChunk(dict),
    dlt2: w.toUint8Array(),
    internCount: dict.length,
  };
}

export function decodeThreadDeltaV2Chunk(
  payload: Uint8Array,
  stringTable: string[]
): Map<string, ChatMessage[]> {
  const lookup = (idx: number): string => {
    if (idx < 0 || idx >= stringTable.length) {
      throw new Error(`Corrupt DLT2 chunk: STRD index ${idx} out of bounds.`);
    }
    return stringTable[idx];
  };

  const r = new ByteReader(payload);
  const ver = r.readU8();
  if (ver !== 1) {
    throw new Error(`Unsupported .stbl DLT2 version (${ver}).`);
  }
  const groupCount = r.readVarUint();
  if (groupCount > 100_000) {
    throw new Error('Corrupt DLT2 chunk: thread count exceeds safety limit.');
  }
  const out = new Map<string, ChatMessage[]>();

  for (let g = 0; g < groupCount; g++) {
    const threadId = lookup(r.readVarUint());
    const msgCount = r.readVarUint();
    if (msgCount > 500_000) {
      throw new Error('Corrupt DLT2 chunk: message count exceeds safety limit.');
    }
    const msgs: ChatMessage[] = new Array(msgCount);
    let prevTs = 0;
    for (let m = 0; m < msgCount; m++) {
      const flags = r.readU8();
      const role = CODE_TO_ROLE[flags & 0x03] ?? 'user';
      const id = r.readString(256);
      const zz = r.readVarUint();
      const deltaTs = zz % 2 === 0 ? zz / 2 : -(zz + 1) / 2;
      const createdAt = prevTs + deltaTs;
      prevTs = createdAt;
      const activeSwipeIndex = r.readVarUint();
      const speakerId = flags & 0x20 ? lookup(r.readVarUint()) : undefined;
      const speakerName = flags & 0x40 ? lookup(r.readVarUint()) : undefined;

      const swipeCount = r.readVarUint();
      if (swipeCount > 10_000) {
        throw new Error('Corrupt DLT2 chunk: swipe count exceeds safety limit.');
      }
      const swipes: string[] = new Array(swipeCount);
      for (let s = 0; s < swipeCount; s++) {
        swipes[s] = r.readString(32 * 1024 * 1024);
      }

      const msg: ChatMessage = {
        id,
        role,
        swipes: swipes.length > 0 ? swipes : [''],
        activeSwipeIndex: Math.min(activeSwipeIndex, Math.max(0, swipes.length - 1)),
        createdAt,
        ...(flags & 0x04 ? { ooc: true } : {}),
        ...(flags & 0x08 ? { oocPersist: true } : {}),
        ...(flags & 0x10 ? { pinned: true } : {}),
        ...(speakerId ? { speakerId } : {}),
        ...(speakerName ? { speakerName } : {}),
      };

      if (flags & 0x80) {
        const extraMask = r.readU8();
        if (extraMask & 0x01) {
          const rLen = r.readVarUint();
          const swipesReasoning: string[] = new Array(rLen);
          for (let ri = 0; ri < rLen; ri++) swipesReasoning[ri] = r.readString(4 * 1024 * 1024);
          msg.swipesReasoning = swipesReasoning;
        }
        if (extraMask & 0x02) {
          const sLen = r.readVarUint();
          const swipesStats: Array<MessageGenStats | null> = new Array(sLen);
          for (let si = 0; si < sLen; si++) {
            const present = r.readU8();
            if (present === 0) {
              swipesStats[si] = null;
              continue;
            }
            const model = lookup(r.readVarUint());
            const ttftMs = r.readVarUint() / 10;
            const durationMs = r.readVarUint() / 10;
            const tokens = r.readVarUint();
            const tps = r.readVarUint() / 10;
            swipesStats[si] = {
              ...(model ? { model } : {}),
              ttftMs,
              durationMs,
              tokens,
              tps,
            };
          }
          msg.swipesStats = swipesStats;
        }
        if (extraMask & 0x04) {
          const stLen = r.readVarUint();
          const starred: number[] = new Array(stLen);
          for (let xi = 0; xi < stLen; xi++) starred[xi] = r.readVarUint();
          msg.starredSwipes = starred;
        }
      }
      msgs[m] = msg;
    }
    out.set(threadId, msgs);
  }
  if (r.remaining !== 0) {
    throw new Error('Corrupt DLT2 chunk: trailing unparsed bytes.');
  }
  return out;
}

// ---------------------------------------------------------------------------
// SLAB — Precomputed Inverted Keyword Index Snapshot (v3 ancillary)
// ---------------------------------------------------------------------------

export interface StblThreadSlabIndex {
  threadId: string;
  turnCount: number;
  postings: Array<{ term: string; turns: number[] }>;
}

const SLAB_STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'have', 'was', 'were',
  'are', 'but', 'not', 'you', 'your', 'they', 'them', 'their', 'she', 'her',
  'his', 'him', 'its', 'into', 'over', 'just', 'like', 'been', 'what', 'when',
  'will', 'would', 'could', 'should', 'about', 'there', 'then', 'than', 'some',
]);

export function buildThreadSlabSnapshots(groups: ThreadDeltaGroup[]): StblThreadSlabIndex[] {
  const snapshots: StblThreadSlabIndex[] = [];
  for (const group of groups) {
    const postingsMap = new Map<string, number[]>();
    for (let turnIdx = 0; turnIdx < group.messages.length; turnIdx++) {
      const msg = group.messages[turnIdx];
      if (!msg || msg.ooc || msg.role === 'system') continue;
      const text = msg.swipes[msg.activeSwipeIndex] ?? msg.swipes[0] ?? '';
      if (!text) continue;
      const seenInTurn = new Set<string>();
      const matches = text.toLowerCase().match(/[\p{L}\p{N}_]{3,}/gu);
      if (!matches) continue;
      for (const tok of matches) {
        if (SLAB_STOP_WORDS.has(tok) || seenInTurn.has(tok)) continue;
        seenInTurn.add(tok);
        let arr = postingsMap.get(tok);
        if (!arr) {
          if (postingsMap.size >= 4096) continue;
          arr = [];
          postingsMap.set(tok, arr);
        }
        arr.push(turnIdx);
      }
    }
    if (postingsMap.size === 0) continue;
    const postings = Array.from(postingsMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([term, turns]) => ({ term, turns }));
    snapshots.push({
      threadId: group.threadId,
      turnCount: group.messages.length,
      postings,
    });
  }
  return snapshots;
}

export function encodeSlabSnapshotChunk(snapshots: StblThreadSlabIndex[]): Uint8Array {
  const w = new ByteWriter(128 + snapshots.length * 128);
  w.writeU8(1); // SLAB snapshot version
  w.writeVarUint(snapshots.length);
  for (const snap of snapshots) {
    w.writeString(snap.threadId);
    w.writeVarUint(snap.turnCount);
    w.writeVarUint(snap.postings.length);
    for (const p of snap.postings) {
      w.writeString(p.term);
      w.writeVarUint(p.turns.length);
      let prev = 0;
      for (const t of p.turns) {
        w.writeVarUint(t - prev);
        prev = t;
      }
    }
  }
  return w.toUint8Array();
}

export function decodeSlabSnapshotChunk(payload: Uint8Array): StblThreadSlabIndex[] {
  const r = new ByteReader(payload);
  const ver = r.readU8();
  if (ver !== 1) {
    throw new Error(`Unsupported .stbl SLAB version (${ver}).`);
  }
  const snapCount = r.readVarUint();
  if (snapCount > 100_000) {
    throw new Error('Corrupt SLAB chunk: thread count exceeds safety limit.');
  }
  const out: StblThreadSlabIndex[] = [];
  for (let i = 0; i < snapCount; i++) {
    const threadId = r.readString(256);
    const turnCount = r.readVarUint();
    const postCount = r.readVarUint();
    if (postCount > 50_000) {
      throw new Error('Corrupt SLAB chunk: posting count exceeds safety limit.');
    }
    const postings: Array<{ term: string; turns: number[] }> = new Array(postCount);
    for (let p = 0; p < postCount; p++) {
      const term = r.readString(128);
      const len = r.readVarUint();
      if (len > 500_000) {
        throw new Error('Corrupt SLAB chunk: turn list exceeds safety limit.');
      }
      const turns: number[] = new Array(len);
      let acc = 0;
      for (let ti = 0; ti < len; ti++) {
        acc += r.readVarUint();
        turns[ti] = acc;
      }
      postings[p] = { term, turns };
    }
    out.push({ threadId, turnCount, postings });
  }
  if (r.remaining !== 0) {
    throw new Error('Corrupt SLAB chunk: trailing unparsed bytes.');
  }
  return out;
}

// ---------------------------------------------------------------------------
// Workspace Domain Chunk Extraction & Transparent Rehydration
// ---------------------------------------------------------------------------

interface ThreadLike {
  id?: string;
  _summaryOnly?: boolean;
  messageCount?: number;
  messages?: ChatMessage[];
  sceneDigests?: SceneDigest[];
  [key: string]: unknown;
}

export interface PackedDomainResult<TMeta> {
  meta: TMeta;
  domainChunks: Array<{ tag: 'MEM1' | 'VEC8' | 'DLT1' | 'STRD' | 'DLT2' | 'SLAB'; raw: Uint8Array; label: string; ancillary?: boolean }>;
  digestCount: number;
  vectorCount: number;
  deltaMessageCount: number;
}

export function extractDomainChunksFromWorkspaceMeta<TMeta>(
  meta: TMeta,
  useV3 = false
): PackedDomainResult<TMeta> {
  if (!meta || typeof meta !== 'object') {
    return { meta, domainChunks: [], digestCount: 0, vectorCount: 0, deltaMessageCount: 0 };
  }
  const obj = meta as Record<string, unknown>;
  if (!Array.isArray(obj.threads)) {
    return { meta, domainChunks: [], digestCount: 0, vectorCount: 0, deltaMessageCount: 0 };
  }

  const digestGroups: ThreadSceneDigestGroup[] = [];
  const deltaGroups: ThreadDeltaGroup[] = [];
  let digestCount = 0;
  let deltaMessageCount = 0;

  const clonedThreads = obj.threads.map((rawThread) => {
    if (!rawThread || typeof rawThread !== 'object') return rawThread;
    const t = { ...(rawThread as ThreadLike) };
    const threadId = typeof t.id === 'string' ? t.id : '';
    if (!threadId) return t;

    if (Array.isArray(t.sceneDigests) && t.sceneDigests.length > 0) {
      digestGroups.push({ threadId, digests: t.sceneDigests });
      digestCount += t.sceneDigests.length;
      delete t.sceneDigests;
    }
    if (!t._summaryOnly && Array.isArray(t.messages) && t.messages.length > 0) {
      deltaGroups.push({ threadId, messages: t.messages });
      deltaMessageCount += t.messages.length;
      t.messageCount = t.messages.length;
      t.messages = [];
    }
    return t;
  });

  if (digestGroups.length === 0 && deltaGroups.length === 0) {
    return { meta, domainChunks: [], digestCount: 0, vectorCount: 0, deltaMessageCount: 0 };
  }

  const domainChunks: PackedDomainResult<TMeta>['domainChunks'] = [];
  let vectorCount = 0;

  if (digestGroups.length > 0) {
    const { mem1, vectors } = encodeMemoryDigestChunk(digestGroups, true);
    domainChunks.push({
      tag: 'MEM1',
      raw: mem1,
      label: `${digestCount} digest${digestCount === 1 ? '' : 's'}`,
    });
    if (vectors.length > 0) {
      vectorCount = vectors.length;
      const vec8 = encodeVectorMatrixChunk(vectors);
      domainChunks.push({
        tag: 'VEC8',
        raw: vec8,
        label: `${vectors.length} × ${EMBEDDING_DIM}d Int8`,
      });
    }
  }

  if (deltaGroups.length > 0) {
    if (useV3) {
      const { strd, dlt2, internCount } = encodeThreadDeltaV2Chunk(deltaGroups);
      domainChunks.push({
        tag: 'STRD',
        raw: strd,
        label: `${internCount} interned str${internCount === 1 ? '' : 's'}`,
      });
      domainChunks.push({
        tag: 'DLT2',
        raw: dlt2,
        label: `${deltaGroups.length} thread${deltaGroups.length === 1 ? '' : 's'} · ${deltaMessageCount} msgs (v3)`,
      });
      const slabSnapshots = buildThreadSlabSnapshots(deltaGroups);
      if (slabSnapshots.length > 0) {
        const totalTerms = slabSnapshots.reduce((sum, s) => sum + s.postings.length, 0);
        domainChunks.push({
          tag: 'SLAB',
          raw: encodeSlabSnapshotChunk(slabSnapshots),
          label: `${slabSnapshots.length} idx · ${totalTerms} terms`,
          ancillary: true,
        });
      }
    } else {
      const dlt1 = encodeThreadDeltaChunk(deltaGroups);
      domainChunks.push({
        tag: 'DLT1',
        raw: dlt1,
        label: `${deltaGroups.length} thread${deltaGroups.length === 1 ? '' : 's'} · ${deltaMessageCount} msgs`,
      });
    }
  }

  return {
    meta: {
      ...obj,
      threads: clonedThreads,
    } as TMeta,
    domainChunks,
    digestCount,
    vectorCount,
    deltaMessageCount,
  };
}

export function rehydrateDomainChunksIntoWorkspaceMeta<TMeta>(
  meta: TMeta,
  decoded: {
    mem1Map?: Map<string, SceneDigest[]>;
    vec8Entries?: DecodedVectorEntry[];
    dlt1Map?: Map<string, ChatMessage[]>;
  }
): TMeta {
  if (!meta || typeof meta !== 'object') return meta;
  const obj = meta as Record<string, unknown>;
  if (!Array.isArray(obj.threads)) return meta;
  const { mem1Map, vec8Entries, dlt1Map } = decoded;
  if (!mem1Map && !vec8Entries && !dlt1Map) return meta;

  const vecLookup = new Map<string, Map<string, Int8Array>>();
  if (vec8Entries) {
    for (const v of vec8Entries) {
      let inner = vecLookup.get(v.threadId);
      if (!inner) {
        inner = new Map<string, Int8Array>();
        vecLookup.set(v.threadId, inner);
      }
      inner.set(v.digestId, v.vector);
    }
  }

  const nextThreads = obj.threads.map((rawThread) => {
    if (!rawThread || typeof rawThread !== 'object') return rawThread;
    const t = { ...(rawThread as ThreadLike) };
    const threadId = typeof t.id === 'string' ? t.id : '';
    if (!threadId) return t;

    const restoredDigests = mem1Map?.get(threadId);
    const threadVecs = vecLookup.get(threadId);
    if (restoredDigests) {
      t.sceneDigests = restoredDigests.map((d) => {
        const vecArr = threadVecs?.get(d.id);
        return vecArr ? { ...d, vec: encodeDigestVector(vecArr) } : d;
      });
    } else if (threadVecs && Array.isArray(t.sceneDigests)) {
      t.sceneDigests = t.sceneDigests.map((d) => {
        const vecArr = threadVecs.get(d.id);
        return vecArr ? { ...d, vec: encodeDigestVector(vecArr) } : d;
      });
    }

    const restoredMessages = dlt1Map?.get(threadId);
    if (restoredMessages) {
      t.messages = restoredMessages;
      if (t._summaryOnly) delete t._summaryOnly;
    }

    return t;
  });

  return {
    ...obj,
    threads: nextThreads,
  } as TMeta;
}
