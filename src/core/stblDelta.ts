/**
 * Incremental delta `.stbl` sync, deterministic LWW merge, fast `Blob.slice` TOC readers,
 * and client-side WebCrypto AES-256-GCM encrypted sync envelopes.
 *
 * Zero external dependencies — built purely on WebCrypto, Blob.slice, and Stable's `.stbl` v3 codec.
 */

import type {
  CharacterBook,
  CharacterCard,
  ChatThread,
  SamplingPreset,
  SyncTombstones,
  UserPersona,
} from '../types/sable';
export type { SyncTombstones };
import {
  STBL_CHUNK_DLT1,
  STBL_CHUNK_DLT2,
  STBL_CHUNK_META,
  STBL_CHUNK_SLAB,
  STBL_CHUNK_STRD,
  decodeSlabSnapshotChunk,
  decodeStringDictionaryChunk,
  decodeThreadDeltaChunk,
  decodeThreadDeltaV2Chunk,
  inspectStblBlob,
  readStblChunkFromBlob,
  type StblInspectResult,
  type StblThreadSlabIndex,
} from './stbl';
import { fnv1a32 } from './coreUtils';

export const SYNC_ENVELOPE_MAGIC = new Uint8Array([0x53, 0x53, 0x59, 0x4e]); // "SSYN"
export const SYNC_ENVELOPE_VERSION = 1;
const SYNC_SALT_BYTES = 16;
const SYNC_IV_BYTES = 12;
const SYNC_PBKDF2_ITERS = 600_000;
const SYNC_MAX_ENVELOPE_BYTES = 64 * 1024 * 1024; // 64 MiB safety cap

export interface StblSyncManifest {
  version: 1;
  deviceId: string;
  sinceTimestamp: number;
  exportedAt: number;
  entityCounts: {
    threads: number;
    characters: number;
    lorebooks: number;
    personas: number;
    presets: number;
  };
  tombstones?: SyncTombstones;
}

export interface DeltaWorkspaceSlice {
  kind: 'stable-delta-sync';
  manifest: StblSyncManifest;
  threads: ChatThread[];
  characters: CharacterCard[];
  lorebooks: CharacterBook[];
  personas: UserPersona[];
  presets: SamplingPreset[];
}

export interface FullWorkspaceLike {
  threads: ChatThread[];
  characters: CharacterCard[];
  lorebooks: CharacterBook[];
  personas: UserPersona[];
  presets: SamplingPreset[];
}

export interface SyncMergeReport {
  threadsAdded: number;
  threadsUpdated: number;
  charactersAdded: number;
  charactersUpdated: number;
  lorebooksAdded: number;
  lorebooksUpdated: number;
  personasAdded: number;
  personasUpdated: number;
  presetsAdded: number;
  presetsUpdated: number;
  tombstonesApplied: number;
  conflictsResolved: number;
  mergedWatermark: number;
}

/**
 * Generates or normalizes a stable device identifier (safe ASCII, no PII).
 */
export function ensureSyncDeviceId(existing?: string): string {
  if (typeof existing === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
    return existing;
  }
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `dev_${hex}`;
}

/**
 * Builds a minimal delta payload containing only records updated at or after `sinceTimestamp`.
 * Skips unhydrated summary stubs so partial local loads never overwrite full histories on another device.
 */
export function buildDeltaWorkspacePayload(
  workspace: FullWorkspaceLike,
  options: {
    deviceId: string;
    sinceTimestamp: number;
    tombstones?: SyncTombstones;
    now?: number;
  }
): DeltaWorkspaceSlice {
  const since = Number.isFinite(options.sinceTimestamp) ? Math.max(0, options.sinceTimestamp) : 0;
  const now = Number.isFinite(options.now) ? options.now! : Date.now();

  const threads = workspace.threads.filter(
    (t) => !t._summaryOnly && (t.updatedAt ?? 0) >= since
  );
  const characters = workspace.characters.filter((c) => (c.updatedAt ?? 0) >= since);
  const personas = workspace.personas.filter((p) => (p.updatedAt ?? 0) >= since);
  const lorebooks = workspace.lorebooks.filter((b) => {
    const ext = b.extensions as Record<string, unknown> | undefined;
    const updatedAt = typeof ext?.updatedAt === 'number' ? ext.updatedAt : now;
    return since === 0 || updatedAt >= since;
  });
  const presets = workspace.presets.filter((p) => {
    const updatedAt = getPresetUpdatedAt(p);
    return since === 0 || (updatedAt > 0 ? updatedAt >= since : now >= since);
  });

  return {
    kind: 'stable-delta-sync',
    manifest: {
      version: 1,
      deviceId: ensureSyncDeviceId(options.deviceId),
      sinceTimestamp: since,
      exportedAt: now,
      entityCounts: {
        threads: threads.length,
        characters: characters.length,
        lorebooks: lorebooks.length,
        personas: personas.length,
        presets: presets.length,
      },
      ...(options.tombstones ? { tombstones: options.tombstones } : {}),
    },
    threads,
    characters,
    lorebooks,
    personas,
    presets,
  };
}

function pickThreadWinner(local: ChatThread, incoming: ChatThread): {
  winner: ChatThread;
  wasConflict: boolean;
} {
  const lt = local.updatedAt ?? 0;
  const it = incoming.updatedAt ?? 0;
  if (it > lt) return { winner: incoming, wasConflict: lt > 0 };
  if (lt > it) return { winner: local, wasConflict: it > 0 };
  // Exact timestamp tie-breaker: prefer richer message history, then deterministic FNV hash
  const lm = local.messages?.length ?? local.messageCount ?? 0;
  const im = incoming.messages?.length ?? incoming.messageCount ?? 0;
  if (im > lm) return { winner: incoming, wasConflict: true };
  if (lm > im) return { winner: local, wasConflict: true };
  const lHash = fnv1a32(`${local.id}:${local.branchName}:${lm}`);
  const iHash = fnv1a32(`${incoming.id}:${incoming.branchName}:${im}`);
  return iHash > lHash
    ? { winner: incoming, wasConflict: false }
    : { winner: local, wasConflict: false };
}

function getBookUpdatedAt(book: CharacterBook): number {
  const ext = book.extensions as Record<string, unknown> | undefined;
  return typeof ext?.updatedAt === 'number' && Number.isFinite(ext.updatedAt) ? ext.updatedAt : 0;
}

function getPresetUpdatedAt(preset: SamplingPreset): number {
  return typeof preset.updatedAt === 'number' && Number.isFinite(preset.updatedAt)
    ? preset.updatedAt
    : 0;
}

/**
 * Deterministic Last-Write-Wins (LWW) merge between a local workspace and an incoming delta slice.
 * Never mutates either input; returns cloned merged arrays plus a human-readable sync report.
 */
export function mergeDeltaWorkspacePayload(
  local: FullWorkspaceLike,
  incoming: DeltaWorkspaceSlice
): { merged: FullWorkspaceLike; report: SyncMergeReport } {
  const report: SyncMergeReport = {
    threadsAdded: 0,
    threadsUpdated: 0,
    charactersAdded: 0,
    charactersUpdated: 0,
    lorebooksAdded: 0,
    lorebooksUpdated: 0,
    personasAdded: 0,
    personasUpdated: 0,
    presetsAdded: 0,
    presetsUpdated: 0,
    tombstonesApplied: 0,
    conflictsResolved: 0,
    mergedWatermark: incoming.manifest.exportedAt || Date.now(),
  };

  const tomb = incoming.manifest.tombstones ?? {};

  // Threads
  const threadMap = new Map<string, ChatThread>();
  for (const t of local.threads) threadMap.set(t.id, t);
  for (const t of incoming.threads) {
    if (t._summaryOnly) continue;
    const deletedAt = tomb.threads?.[t.id] ?? 0;
    if (deletedAt > (t.updatedAt ?? 0)) continue;
    const existing = threadMap.get(t.id);
    if (!existing) {
      threadMap.set(t.id, t);
      report.threadsAdded += 1;
    } else if (existing._summaryOnly) {
      threadMap.set(t.id, t);
      report.threadsUpdated += 1;
    } else {
      const { winner, wasConflict } = pickThreadWinner(existing, t);
      if (wasConflict) report.conflictsResolved += 1;
      if (winner === t && winner !== existing) {
        threadMap.set(t.id, t);
        report.threadsUpdated += 1;
      }
    }
    report.mergedWatermark = Math.max(report.mergedWatermark, t.updatedAt ?? 0);
  }
  if (tomb.threads) {
    for (const [id, deletedAt] of Object.entries(tomb.threads)) {
      const cur = threadMap.get(id);
      if (cur && deletedAt > (cur.updatedAt ?? 0)) {
        threadMap.delete(id);
        report.tombstonesApplied += 1;
      }
    }
  }

  // Characters
  const charMap = new Map<string, CharacterCard>();
  for (const c of local.characters) charMap.set(c.id, c);
  for (const c of incoming.characters) {
    const existing = charMap.get(c.id);
    if (!existing) {
      charMap.set(c.id, c);
      report.charactersAdded += 1;
    } else if ((c.updatedAt ?? 0) > (existing.updatedAt ?? 0)) {
      charMap.set(c.id, c);
      report.charactersUpdated += 1;
      report.conflictsResolved += 1;
    }
    report.mergedWatermark = Math.max(report.mergedWatermark, c.updatedAt ?? 0);
  }
  if (tomb.characters) {
    for (const [id, deletedAt] of Object.entries(tomb.characters)) {
      const cur = charMap.get(id);
      if (cur && deletedAt > (cur.updatedAt ?? 0)) {
        charMap.delete(id);
        report.tombstonesApplied += 1;
      }
    }
  }

  // Personas
  const personaMap = new Map<string, UserPersona>();
  for (const p of local.personas) personaMap.set(p.id, p);
  for (const p of incoming.personas) {
    const existing = personaMap.get(p.id);
    if (!existing) {
      personaMap.set(p.id, p);
      report.personasAdded += 1;
    } else if ((p.updatedAt ?? 0) > (existing.updatedAt ?? 0)) {
      personaMap.set(p.id, p);
      report.personasUpdated += 1;
      report.conflictsResolved += 1;
    }
    report.mergedWatermark = Math.max(report.mergedWatermark, p.updatedAt ?? 0);
  }
  if (tomb.personas) {
    for (const [id, deletedAt] of Object.entries(tomb.personas)) {
      const cur = personaMap.get(id);
      if (cur && deletedAt > (cur.updatedAt ?? 0)) {
        personaMap.delete(id);
        report.tombstonesApplied += 1;
      }
    }
  }

  // Lorebooks / Scripts
  const bookMap = new Map<string, CharacterBook>();
  for (const b of local.lorebooks) {
    const key = b.id || b.name || '';
    if (key) bookMap.set(key, b);
  }
  for (const b of incoming.lorebooks) {
    const key = b.id || b.name || '';
    if (!key) continue;
    const existing = bookMap.get(key);
    if (!existing) {
      bookMap.set(key, b);
      report.lorebooksAdded += 1;
    } else if (getBookUpdatedAt(b) > getBookUpdatedAt(existing)) {
      bookMap.set(key, b);
      report.lorebooksUpdated += 1;
      report.conflictsResolved += 1;
    }
  }
  if (tomb.lorebooks) {
    for (const [id, deletedAt] of Object.entries(tomb.lorebooks)) {
      const cur = bookMap.get(id);
      if (cur && deletedAt > getBookUpdatedAt(cur)) {
        bookMap.delete(id);
        report.tombstonesApplied += 1;
      }
    }
  }

  // Presets (LWW + tombstones)
  const presetMap = new Map<string, SamplingPreset>();
  for (const p of local.presets) presetMap.set(p.id, p);
  for (const p of incoming.presets) {
    const deletedAt = tomb.presets?.[p.id] ?? 0;
    if (deletedAt > getPresetUpdatedAt(p)) continue;
    const existing = presetMap.get(p.id);
    if (!existing) {
      presetMap.set(p.id, p);
      report.presetsAdded += 1;
    } else if (getPresetUpdatedAt(p) > getPresetUpdatedAt(existing)) {
      presetMap.set(p.id, p);
      report.presetsUpdated += 1;
      report.conflictsResolved += 1;
    }
    report.mergedWatermark = Math.max(report.mergedWatermark, getPresetUpdatedAt(p));
  }
  if (tomb.presets) {
    for (const [id, deletedAt] of Object.entries(tomb.presets)) {
      const cur = presetMap.get(id);
      if (cur && deletedAt > getPresetUpdatedAt(cur)) {
        presetMap.delete(id);
        report.tombstonesApplied += 1;
      }
    }
  }

  return {
    merged: {
      threads: Array.from(threadMap.values()).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)),
      characters: Array.from(charMap.values()),
      lorebooks: Array.from(bookMap.values()),
      personas: Array.from(personaMap.values()),
      presets: Array.from(presetMap.values()),
    },
    report,
  };
}

/**
 * Fast random-access reader for `.stbl` v2/v3 Blobs using `Blob.slice`.
 * Reads ONLY header + TOCD + requested chunks (`META`, `STRD`/`DLT2` or `DLT1`, optional `SLAB`),
 * skipping heavy binary `ASST` media payloads completely.
 */
export async function readStblQuickSnapshotFromBlob(blob: Blob): Promise<{
  inspect: StblInspectResult;
  meta: unknown;
  threadsFromDelta?: Map<string, unknown[]>;
  slabSnapshots?: StblThreadSlabIndex[];
}> {
  const inspect = await inspectStblBlob(blob);
  if (!inspect.valid || !inspect.tocEntries) {
    throw new Error(inspect.error || 'Could not inspect .stbl directory.');
  }

  const metaEntry = inspect.tocEntries.find((e) => e.tag === STBL_CHUNK_META);
  if (!metaEntry) {
    throw new Error('Missing META chunk in .stbl archive.');
  }
  const metaChunk = await readStblChunkFromBlob(blob, metaEntry, inspect.formatVersion);
  if (!metaChunk.verified) {
    throw new Error('META chunk failed integrity check.');
  }

  let threadsFromDelta: Map<string, unknown[]> | undefined;
  const strdEntry = inspect.tocEntries.find((e) => e.tag === STBL_CHUNK_STRD);
  const dlt2Entry = inspect.tocEntries.find((e) => e.tag === STBL_CHUNK_DLT2);
  if (strdEntry && dlt2Entry) {
    const [strdChunk, dlt2Chunk] = await Promise.all([
      readStblChunkFromBlob(blob, strdEntry, inspect.formatVersion),
      readStblChunkFromBlob(blob, dlt2Entry, inspect.formatVersion),
    ]);
    if (strdChunk.verified && dlt2Chunk.verified) {
      const table = decodeStringDictionaryChunk(strdChunk.rawBytes);
      threadsFromDelta = decodeThreadDeltaV2Chunk(dlt2Chunk.rawBytes, table) as Map<string, unknown[]>;
    }
  } else {
    const dlt1Entry = inspect.tocEntries.find((e) => e.tag === STBL_CHUNK_DLT1);
    if (dlt1Entry) {
      const dlt1Chunk = await readStblChunkFromBlob(blob, dlt1Entry, inspect.formatVersion);
      if (dlt1Chunk.verified) {
        threadsFromDelta = decodeThreadDeltaChunk(dlt1Chunk.rawBytes) as Map<string, unknown[]>;
      }
    }
  }

  let slabSnapshots: StblThreadSlabIndex[] | undefined;
  const slabEntry = inspect.tocEntries.find((e) => e.tag === STBL_CHUNK_SLAB);
  if (slabEntry) {
    const slabChunk = await readStblChunkFromBlob(blob, slabEntry, inspect.formatVersion);
    if (slabChunk.verified) {
      try {
        slabSnapshots = decodeSlabSnapshotChunk(slabChunk.rawBytes);
      } catch {
        // Optional ancillary index
      }
    }
  }

  return {
    inspect,
    meta: metaChunk.parsed,
    ...(threadsFromDelta ? { threadsFromDelta } : {}),
    ...(slabSnapshots ? { slabSnapshots } : {}),
  };
}

// ---------------------------------------------------------------------------
// End-to-End Encrypted Sync Envelope (WebCrypto PBKDF2-SHA256 + AES-256-GCM)
// Wire format: "SSYN"(4) | ver(1) | salt(16) | iv(12) | ciphertext+tag(N)
// ---------------------------------------------------------------------------

export const MIN_NEW_SYNC_PASSPHRASE_LENGTH = 8;

async function deriveSyncKey(
  passphrase: string,
  salt: Uint8Array,
  minLength = MIN_NEW_SYNC_PASSPHRASE_LENGTH
): Promise<CryptoKey> {
  if (!passphrase || passphrase.length < minLength) {
    throw new Error(`Sync passphrase must be at least ${minLength} characters.`);
  }
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: SYNC_PBKDF2_ITERS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encodeEncryptedSyncEnvelope(
  plaintextBytes: Uint8Array,
  passphrase: string
): Promise<Uint8Array> {
  if (plaintextBytes.byteLength > SYNC_MAX_ENVELOPE_BYTES) {
    throw new Error('Sync payload exceeds 64 MiB safety limit.');
  }
  if (!passphrase || passphrase.length < MIN_NEW_SYNC_PASSPHRASE_LENGTH) {
    throw new Error(`Sync passphrase must be at least ${MIN_NEW_SYNC_PASSPHRASE_LENGTH} characters.`);
  }
  const salt = crypto.getRandomValues(new Uint8Array(SYNC_SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(SYNC_IV_BYTES));
  const key = await deriveSyncKey(passphrase, salt, MIN_NEW_SYNC_PASSPHRASE_LENGTH);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    plaintextBytes as BufferSource
  );
  const cipher = new Uint8Array(cipherBuf);
  const out = new Uint8Array(SYNC_ENVELOPE_MAGIC.byteLength + 1 + SYNC_SALT_BYTES + SYNC_IV_BYTES + cipher.byteLength);
  let pos = 0;
  out.set(SYNC_ENVELOPE_MAGIC, pos);
  pos += SYNC_ENVELOPE_MAGIC.byteLength;
  out[pos++] = SYNC_ENVELOPE_VERSION;
  out.set(salt, pos);
  pos += SYNC_SALT_BYTES;
  out.set(iv, pos);
  pos += SYNC_IV_BYTES;
  out.set(cipher, pos);
  return out;
}

export async function decodeEncryptedSyncEnvelope(
  envelope: Uint8Array,
  passphrase: string
): Promise<Uint8Array> {
  const headerLen = SYNC_ENVELOPE_MAGIC.byteLength + 1 + SYNC_SALT_BYTES + SYNC_IV_BYTES;
  if (envelope.byteLength <= headerLen + 16 || envelope.byteLength > SYNC_MAX_ENVELOPE_BYTES) {
    throw new Error('Invalid or corrupted encrypted sync envelope.');
  }
  for (let i = 0; i < SYNC_ENVELOPE_MAGIC.byteLength; i++) {
    if (envelope[i] !== SYNC_ENVELOPE_MAGIC[i]) {
      throw new Error('Invalid sync envelope magic header.');
    }
  }
  const version = envelope[SYNC_ENVELOPE_MAGIC.byteLength];
  if (version !== SYNC_ENVELOPE_VERSION) {
    throw new Error(`Unsupported sync envelope version (${version}).`);
  }
  const saltStart = SYNC_ENVELOPE_MAGIC.byteLength + 1;
  const ivStart = saltStart + SYNC_SALT_BYTES;
  const dataStart = ivStart + SYNC_IV_BYTES;
  const salt = envelope.subarray(saltStart, ivStart);
  const iv = envelope.subarray(ivStart, dataStart);
  const cipher = envelope.subarray(dataStart);
  const key = await deriveSyncKey(passphrase, salt, 4);
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      cipher as BufferSource
    );
    return new Uint8Array(plainBuf);
  } catch {
    throw new Error('Incorrect sync passphrase or corrupted sync snapshot.');
  }
}
