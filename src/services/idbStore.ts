import type { CharacterCard, ChatThread, SecretEntry, ThreadSummary } from '../types/sable';
import {
  isIdbCompressedEnvelope,
  type IdbCompressedEnvelope,
} from '../core/stblLite';
import {
  createPlainVaultRecord,
  isEncryptedVaultRecord,
  isPlainVaultRecord,
  type EncryptedSecretVaultRecord,
  type SecretVaultRecord,
  type SecretVaultStatus,
} from '../core/secretVault';
import {
  workerCompressRecord,
  workerDecompressRecord,
  workerDecryptSecretVault,
  workerEncryptSecretVault,
} from './workerClient';
import { broadcastDbEvent, withDbLock } from './crossTabSync';
import {
  computeDirtyPageIndices,
  computeTailWindowRange,
  isThreadPageKeyForThread,
  isThreadTailRecord,
  makeThreadPageKey,
  parseThreadPageKey,
  reassemblePagedThreadRecoverable,
  splitThreadIntoPages,
  splitThreadWindowIntoPages,
  THREAD_PAGE_SIZE,
  type ThreadPageRecord,
  type ThreadTailRecord,
} from '../core/threadPages';
import {
  buildThreadSummary,
  normalizeLoadedStoreState,
  notifyStorageError,
  saveStoreState,
  STORAGE_KEY,
  stripThreadSummaryFields,
  stubFromThreadSummary,
  type SableStoreState,
} from './storage';
import {
  classifyIdbError,
  getErrorNameAndMessage,
  hasIndexedDB,
  isClosingDbError,
  isQuotaError,
  SableIdbError,
  type IdbErrorCategory,
  type IdbFactoryLike,
  type IdbOpenRequestLike,
} from './idbStore/errors';

export {
  classifyIdbError,
  hasIndexedDB,
  isQuotaError,
  SableIdbError,
  type IdbErrorCategory,
  type IdbFactoryLike,
  type IdbOpenRequestLike,
};

const IDB_DB_NAME = 'SableStoreDB';
const IDB_DB_VERSION = 5;
const IDB_STORE_NAME = 'kv';
const IDB_THREADS_STORE = 'threads';
const IDB_THREAD_PAGES_STORE = 'thread_pages';
const IDB_CHARS_STORE = 'characters';
const IDB_ASSETS_STORE = 'assets';
const IDB_META_KEY = `${STORAGE_KEY}.meta.v2`;
const IDB_SECRETS_VAULT_KEY = `${STORAGE_KEY}.secrets.vault.v1`;
export const WHITEBOARD_STATE_KEY = 'stable_extras_whiteboard_v1';
export const WHITEBOARD_SESSIONS_KEY = 'stable_extras_whiteboard_sessions_v1';
const IDB_MIGRATION_FLAG = 'sable.idb.migrated.v1';

let vaultEncrypted = false;
let vaultLocked = false;
let vaultSessionPassphrase: string | null = null;
let lastPersistedSecretsRef: SecretEntry[] | null = null;
const vaultStatusListeners = new Set<(status: SecretVaultStatus) => void>();

function notifyVaultStatus(): void {
  const snap: SecretVaultStatus = { encrypted: vaultEncrypted, locked: vaultLocked };
  for (const listener of vaultStatusListeners) listener(snap);
}

export function getSecretVaultStatus(): SecretVaultStatus {
  return { encrypted: vaultEncrypted, locked: vaultLocked };
}

export function subscribeSecretVaultStatus(listener: (status: SecretVaultStatus) => void): () => void {
  vaultStatusListeners.add(listener);
  return () => {
    vaultStatusListeners.delete(listener);
  };
}

export type StoredAssetKind = 'avatar' | 'font' | 'attachment' | 'other';

export interface StoredAssetRecord {
  id: string;
  blob: Blob;
  mime: string;
  bytes: number;
  kind: StoredAssetKind;
  createdAt: number;
}

export interface StoredAssetMeta {
  id: string;
  mime: string;
  bytes: number;
  kind: StoredAssetKind;
  createdAt: number;
}

/**
 * Keyed wrapper so compressed records remain compatible with `keyPath: 'id'`
 * object stores in IndexedDB.
 */
interface KeyedCompressedRecord extends IdbCompressedEnvelope {
  id: string;
  threadId?: string;
}

type StoredRecord<T extends { id: string }> = T | KeyedCompressedRecord;

function isKeyedCompressedRecord(value: unknown): value is KeyedCompressedRecord {
  return (
    isIdbCompressedEnvelope(value) &&
    typeof (value as unknown as Record<string, unknown>).id === 'string'
  );
}

/**
 * Wraps a compressed envelope with top-level IndexedDB key/index metadata so
 * `keyPath: 'id'` and `thread_pages`'s `byThread` secondary index stay intact.
 */
export function wrapCompressedRecordForIdb<T extends { id: string }>(
  record: T,
  wrapped: IdbCompressedEnvelope
): KeyedCompressedRecord {
  const rec = record as unknown as Record<string, unknown>;
  if (typeof rec.threadId === 'string' && rec.threadId) {
    return { id: record.id, threadId: rec.threadId, ...wrapped };
  }
  return { id: record.id, ...wrapped };
}

async function encodeRecordForIdb<T extends { id: string }>(
  record: T,
  compress: boolean
): Promise<StoredRecord<T>> {
  if (!compress) return record;
  const wrapped = await workerCompressRecord(record, 512);
  if (isIdbCompressedEnvelope(wrapped)) {
    return wrapCompressedRecordForIdb(record, wrapped);
  }
  return wrapped;
}

async function decodeRecordFromIdb<T extends { id: string }>(
  raw: StoredRecord<T> | undefined
): Promise<T | undefined> {
  if (!raw) return undefined;
  if (isKeyedCompressedRecord(raw)) {
    return workerDecompressRecord<T>(raw);
  }
  return raw as T;
}

interface MetaSnapshotV2 {
  version: 2;
  data: Omit<SableStoreState, 'threads' | 'characters'>;
  threadOrder: string[];
  characterOrder: string[];
}

interface MetaSnapshotV3 {
  version: 3;
  data: Omit<SableStoreState, 'threads' | 'characters'>;
  threadOrder: string[];
  characterOrder: string[];
  threadSummaries: ThreadSummary[];
}

type MetaSnapshot = MetaSnapshotV2 | MetaSnapshotV3;

interface ThreadPageCacheEntry {
  pageCount: number;
  loadedStartPage?: number;
  sealedRefs: ChatThread['messages'];
}

const IDB_BLOCKED_TIMEOUT_MS = 3000;
const IDB_OPEN_TIMEOUT_MS = 8000;

let cachedDbPromise: Promise<IDBDatabase> | null = null;
let activeDbInstance: IDBDatabase | null = null;
let lastMetaCache: Omit<SableStoreState, 'threads' | 'characters'> | null = null;
let lastThreadOrderKey = '';
let lastCharOrderKey = '';
let lastCharsRefForSummaries: CharacterCard[] | null = null;
let lastPersonasRefForSummaries: SableStoreState['personas'] | null = null;
let lastThreadRefs = new Map<string, ChatThread>();
let lastCharRefs = new Map<string, CharacterCard>();
let lastThreadSummaries = new Map<string, ThreadSummary>();
let lastThreadPageMeta = new Map<string, ThreadPageCacheEntry>();
let legacyUnpagedThreadIds = new Set<string>();
let partiallyRecoveredThreadIds = new Set<string>();

/**
 * Returns true when one or more threads (or any thread if omitted) were only
 * partially recovered due to missing or unreadable archived pages. Used to
 * abort automated compaction or asset garbage collection before data loss.
 */
export function hasPartiallyRecoveredThreads(threadIds?: string[]): boolean {
  if (partiallyRecoveredThreadIds.size === 0) return false;
  if (!threadIds) return true;
  for (const id of threadIds) {
    if (partiallyRecoveredThreadIds.has(id)) return true;
  }
  return false;
}

function resetPersistCache(): void {
  lastMetaCache = null;
  lastThreadOrderKey = '';
  lastCharOrderKey = '';
  lastCharsRefForSummaries = null;
  lastPersonasRefForSummaries = null;
  lastThreadRefs = new Map();
  lastCharRefs = new Map();
  lastThreadSummaries = new Map();
  lastThreadPageMeta = new Map();
  legacyUnpagedThreadIds = new Set();
  partiallyRecoveredThreadIds = new Set();
}

function recordThreadPageMeta(thread: ChatThread): void {
  if (thread._summaryOnly) return;
  const msgs = Array.isArray(thread.messages) ? thread.messages : [];
  const startPage =
    typeof thread._loadedStartPage === 'number' &&
    Number.isInteger(thread._loadedStartPage) &&
    thread._loadedStartPage > 0
      ? thread._loadedStartPage
      : 0;
  const localPageCount =
    msgs.length <= THREAD_PAGE_SIZE ? 0 : Math.floor((msgs.length - 1) / THREAD_PAGE_SIZE);
  lastThreadPageMeta.set(thread.id, {
    pageCount: startPage + localPageCount,
    loadedStartPage: startPage,
    sealedRefs: localPageCount > 0 ? msgs.slice(0, localPageCount * THREAD_PAGE_SIZE) : [],
  });
}

function seedPersistCache(
  state: SableStoreState,
  options?: { markPagedIds?: Set<string>; legacyIds?: Set<string> }
): void {
  const { threads, characters, ...meta } = state;
  const prevSummaries = lastThreadSummaries;
  const prevRefs = lastThreadRefs;
  const prevPageMeta = lastThreadPageMeta;
  const summaryDepsChanged =
    lastCharsRefForSummaries !== characters || lastPersonasRefForSummaries !== meta.personas;

  lastMetaCache = meta;
  lastThreadOrderKey = threads.map((t) => t.id).join('\0');
  lastCharOrderKey = characters.map((c) => c.id).join('\0');
  lastCharsRefForSummaries = characters;
  lastPersonasRefForSummaries = meta.personas;

  lastThreadRefs = new Map(threads.map((t) => [t.id, t]));
  lastCharRefs = new Map(characters.map((c) => [c.id, c]));

  const nextPageMeta = new Map<string, ThreadPageCacheEntry>();
  for (const t of threads) {
    if (t._summaryOnly) {
      const existingMeta = prevPageMeta.get(t.id);
      if (existingMeta) nextPageMeta.set(t.id, existingMeta);
      continue;
    }
    if (options?.legacyIds?.has(t.id)) {
      legacyUnpagedThreadIds.add(t.id);
      continue;
    }
    if (options?.markPagedIds?.has(t.id)) {
      legacyUnpagedThreadIds.delete(t.id);
    }
    if (!legacyUnpagedThreadIds.has(t.id)) {
      const msgs = Array.isArray(t.messages) ? t.messages : [];
      const startPage =
        typeof t._loadedStartPage === 'number' &&
        Number.isInteger(t._loadedStartPage) &&
        t._loadedStartPage > 0
          ? t._loadedStartPage
          : 0;
      const localPageCount =
        msgs.length <= THREAD_PAGE_SIZE ? 0 : Math.floor((msgs.length - 1) / THREAD_PAGE_SIZE);
      nextPageMeta.set(t.id, {
        pageCount: startPage + localPageCount,
        loadedStartPage: startPage,
        sealedRefs: localPageCount > 0 ? msgs.slice(0, localPageCount * THREAD_PAGE_SIZE) : [],
      });
    }
  }
  lastThreadPageMeta = nextPageMeta;

  lastThreadSummaries = new Map(
    threads.map((t) => {
      if (!summaryDepsChanged && prevRefs.get(t.id) === t) {
        const cached = prevSummaries.get(t.id);
        if (cached) return [t.id, cached];
      }
      if (t._summaryOnly) {
        const cached = prevSummaries.get(t.id);
        if (cached) return [t.id, cached];
        const built = buildThreadSummary(t, characters, meta.personas);
        return [
          t.id,
          {
            ...built,
            messageCount:
              typeof t.messageCount === 'number' && Number.isFinite(t.messageCount)
                ? t.messageCount
                : built.messageCount,
            lastMessagePreview:
              typeof t.lastMessagePreview === 'string'
                ? t.lastMessagePreview
                : built.lastMessagePreview,
            lastSpeakerName:
              typeof t.lastSpeakerName === 'string' ? t.lastSpeakerName : built.lastSpeakerName,
          },
        ];
      }
      return [t.id, buildThreadSummary(t, characters, meta.personas)];
    })
  );
}

/**
 * Bounded-concurrency async mapper so multi-page thread hydration and character
 * card boot decoding run in parallel across worker/decompression streams without
 * spiking memory or starving the event loop.
 */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const len = items.length;
  if (len === 0) return [];
  const results = new Array<R>(len);
  const poolSize = Math.max(1, Math.min(limit, len));
  let cursor = 0;
  const runWorker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= len) break;
      results[idx] = await worker(items[idx], idx);
    }
  };
  const workers: Array<Promise<void>> = [];
  for (let i = 0; i < poolSize; i++) workers.push(runWorker());
  await Promise.all(workers);
  return results;
}

const IDB_DECODE_CONCURRENCY = 6;

function updatePersistCacheIncremental(
  state: SableStoreState,
  dirtyThreads: ChatThread[],
  deletedThreadIds: string[],
  dirtyChars: CharacterCard[],
  deletedCharIds: string[],
  writtenPagedIds: Set<string>,
  threadOrderKey: string,
  charOrderKey: string,
  metaChanged: boolean
): void {
  const { threads, characters, ...meta } = state;
  if (metaChanged || lastMetaCache === null) {
    lastMetaCache = { ...meta };
  }
  lastThreadOrderKey = threadOrderKey;
  lastCharOrderKey = charOrderKey;
  const summaryDepsChanged =
    lastCharsRefForSummaries !== characters || lastPersonasRefForSummaries !== meta.personas;
  lastCharsRefForSummaries = characters;
  lastPersonasRefForSummaries = meta.personas;

  for (const oldId of deletedThreadIds) {
    lastThreadRefs.delete(oldId);
    lastThreadPageMeta.delete(oldId);
    lastThreadSummaries.delete(oldId);
  }
  for (const t of dirtyThreads) {
    lastThreadRefs.set(t.id, t);
    if (writtenPagedIds.has(t.id)) {
      legacyUnpagedThreadIds.delete(t.id);
    }
    if (!legacyUnpagedThreadIds.has(t.id)) {
      recordThreadPageMeta(t);
    }
    lastThreadSummaries.set(t.id, buildThreadSummary(t, characters, meta.personas));
  }
  for (const oldId of deletedCharIds) {
    lastCharRefs.delete(oldId);
  }
  for (const c of dirtyChars) {
    lastCharRefs.set(c.id, c);
  }
  if (summaryDepsChanged) {
    for (const t of threads) {
      if (t._summaryOnly) continue;
      lastThreadSummaries.set(t.id, buildThreadSummary(t, characters, meta.personas));
    }
  }
}

/**
 * Registers a lazily hydrated thread into the incremental persist reference cache
 * so hydrating an unread chat does not immediately trigger a redundant rewrite.
 */
export function markThreadHydratedInCache(thread: ChatThread, state: SableStoreState): void {
  const existing = lastThreadRefs.get(thread.id);
  if (existing && !existing._summaryOnly && existing.updatedAt > thread.updatedAt) {
    return;
  }
  lastThreadRefs.set(thread.id, thread);
  lastThreadSummaries.set(thread.id, buildThreadSummary(thread, state.characters, state.personas));
  if (!legacyUnpagedThreadIds.has(thread.id)) {
    recordThreadPageMeta(thread);
  }
}

function hasMetaChanged(nextMeta: Omit<SableStoreState, 'threads' | 'characters'>): boolean {
  if (!lastMetaCache) return true;
  const keys = Object.keys(nextMeta) as Array<keyof typeof nextMeta>;
  const prevKeys = Object.keys(lastMetaCache);
  if (keys.length !== prevKeys.length) return true;
  for (const key of keys) {
    if (lastMetaCache[key] !== nextMeta[key]) return true;
  }
  return false;
}



function ensureSableSchema(db: IDBDatabase, tx: IDBTransaction | null): void {
  if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
    db.createObjectStore(IDB_STORE_NAME);
  }
  if (!db.objectStoreNames.contains(IDB_THREADS_STORE)) {
    db.createObjectStore(IDB_THREADS_STORE, { keyPath: 'id' });
  }
  let pagesStore: IDBObjectStore | null = null;
  if (!db.objectStoreNames.contains(IDB_THREAD_PAGES_STORE)) {
    pagesStore = db.createObjectStore(IDB_THREAD_PAGES_STORE, { keyPath: 'id' });
  } else if (tx) {
    try {
      pagesStore = tx.objectStore(IDB_THREAD_PAGES_STORE);
    } catch {
      pagesStore = null;
    }
  }
  if (pagesStore && !pagesStore.indexNames.contains('byThread')) {
    pagesStore.createIndex('byThread', 'threadId', { unique: false });
  }
  if (!db.objectStoreNames.contains(IDB_CHARS_STORE)) {
    db.createObjectStore(IDB_CHARS_STORE, { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains(IDB_ASSETS_STORE)) {
    db.createObjectStore(IDB_ASSETS_STORE, { keyPath: 'id' });
  }
}

function hasMissingSchema(db: IDBDatabase): boolean {
  const requiredStores = [
    IDB_STORE_NAME,
    IDB_THREADS_STORE,
    IDB_THREAD_PAGES_STORE,
    IDB_CHARS_STORE,
    IDB_ASSETS_STORE,
  ];
  for (const storeName of requiredStores) {
    if (!db.objectStoreNames.contains(storeName)) return true;
  }
  try {
    const tx = db.transaction(IDB_THREAD_PAGES_STORE, 'readonly');
    const store = tx.objectStore(IDB_THREAD_PAGES_STORE);
    return !store.indexNames.contains('byThread');
  } catch {
    return true;
  }
}

function openIdbAttempt(
  idbFactory: IdbFactoryLike,
  version: number | undefined,
  options: { blockedTimeoutMs: number; openTimeoutMs: number }
): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    let settled = false;
    let sawBlocked = false;
    let upgradeError: unknown = null;
    let blockedTimer: ReturnType<typeof setTimeout> | null = null;
    let openTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanupTimers = () => {
      if (blockedTimer !== null) {
        clearTimeout(blockedTimer);
        blockedTimer = null;
      }
      if (openTimer !== null) {
        clearTimeout(openTimer);
        openTimer = null;
      }
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      reject(err);
    };

    let req: IdbOpenRequestLike;
    try {
      req =
        typeof version === 'number'
          ? idbFactory.open(IDB_DB_NAME, version)
          : idbFactory.open(IDB_DB_NAME);
    } catch (err) {
      fail(err);
      return;
    }

    openTimer = setTimeout(() => {
      if (sawBlocked) {
        fail(
          new SableIdbError(
            'blocked',
            'IndexedDB is still locked by another tab or background page — close duplicate tabs and reload.'
          )
        );
      } else {
        fail(
          new SableIdbError(
            'open-failed',
            'IndexedDB open timed out — changes will not be saved this session.',
            'open timeout'
          )
        );
      }
    }, options.openTimeoutMs);

    req.onupgradeneeded = () => {
      const tx = req.transaction;
      if (tx) {
        tx.onabort = () => {
          upgradeError = upgradeError ?? tx.error ?? new Error('IndexedDB schema upgrade aborted.');
        };
        tx.onerror = () => {
          upgradeError = upgradeError ?? tx.error ?? new Error('IndexedDB schema upgrade failed.');
        };
      }
      try {
        ensureSableSchema(req.result, tx);
      } catch (err) {
        upgradeError = err;
        try {
          tx?.abort();
        } catch {
          // Ignore abort errors
        }
      }
    };

    req.onsuccess = () => {
      cleanupTimers();
      const db = req.result;
      if (settled) {
        // Prevent zombie DB handles if `onsuccess` fires after timeout
        try {
          db.close();
        } catch {
          // Ignore close error
        }
        return;
      }
      settled = true;
      resolve(db);
    };

    req.onerror = () => {
      fail(req.error ?? upgradeError ?? new Error('Failed to open IndexedDB.'));
    };

    req.onblocked = () => {
      sawBlocked = true;
      if (blockedTimer !== null || settled) return;
      blockedTimer = setTimeout(() => {
        fail(
          new SableIdbError(
            'blocked',
            'IndexedDB is still locked by another tab or background page — close duplicate tabs and reload.'
          )
        );
      }, options.blockedTimeoutMs);
    };
  });
}

function attachDbLifecycleHandlers(db: IDBDatabase, openPromise: Promise<IDBDatabase>): void {
  activeDbInstance = db;
  db.onversionchange = () => {
    try {
      db.close();
    } catch {
      // Ignore close error
    }
    if (activeDbInstance === db) activeDbInstance = null;
    if (cachedDbPromise === openPromise) cachedDbPromise = null;
  };
  db.onclose = () => {
    // Only clear cache if this closing instance is still the active cached DB
    if (activeDbInstance === db) activeDbInstance = null;
    if (cachedDbPromise === openPromise) cachedDbPromise = null;
  };
}

export async function openSableDBWithFactory(
  idbFactory: IdbFactoryLike,
  options?: { blockedTimeoutMs?: number; openTimeoutMs?: number }
): Promise<IDBDatabase> {
  const timeouts = {
    blockedTimeoutMs: options?.blockedTimeoutMs ?? IDB_BLOCKED_TIMEOUT_MS,
    openTimeoutMs: options?.openTimeoutMs ?? IDB_OPEN_TIMEOUT_MS,
  };

  let db: IDBDatabase;
  try {
    db = await openIdbAttempt(idbFactory, IDB_DB_VERSION, timeouts);
  } catch (err) {
    const { name } = getErrorNameAndMessage(err);
    if (name !== 'VersionError') {
      throw err;
    }
    // Existing DB has version > IDB_DB_VERSION (newer schema): return cleanly without bumping further.
    const existingDb = await openIdbAttempt(idbFactory, undefined, timeouts);
    if (!hasMissingSchema(existingDb)) {
      return existingDb;
    }
    try {
      existingDb.close();
    } catch {
      // Ignore
    }
    throw new SableIdbError(
      'corrupt-or-schema',
      'Database was created by a newer version of Stable and is missing required stores.'
    );
  }

  if (hasMissingSchema(db)) {
    const repairVersion = Math.max(IDB_DB_VERSION, Number(db.version) || IDB_DB_VERSION) + 1;
    try {
      db.close();
    } catch {
      // Ignore
    }
    db = await openIdbAttempt(idbFactory, repairVersion, timeouts);
  }

  return db;
}

export function closeSableDB(): void {
  const db = activeDbInstance;
  activeDbInstance = null;
  cachedDbPromise = null;
  if (db) {
    try {
      db.close();
    } catch {
      // Ignore close errors
    }
  }
}

function openSableDB(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;

  const selfRef: { current: Promise<IDBDatabase> | null } = { current: null };
  const openPromise = (async () => {
    if (!hasIndexedDB()) {
      throw new SableIdbError(
        'unavailable',
        'IndexedDB is unavailable in this browser context.'
      );
    }
    const db = await openSableDBWithFactory(window.indexedDB as unknown as IdbFactoryLike);
    if (!selfRef.current || cachedDbPromise !== selfRef.current) {
      // `closeSableDB()` was called while opening; don't keep an untracked open handle
      try {
        db.close();
      } catch {
        // Ignore
      }
      throw new SableIdbError('open-failed', 'IndexedDB connection closed before use.');
    }
    attachDbLifecycleHandlers(db, selfRef.current);
    return db;
  })().catch((err) => {
    if (selfRef.current && cachedDbPromise === selfRef.current) {
      cachedDbPromise = null;
    }
    throw err;
  });

  selfRef.current = openPromise;
  cachedDbPromise = openPromise;
  return openPromise;
}

async function withFreshDbRetry<T>(fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await openSableDB();
  try {
    return await fn(db);
  } catch (err) {
    if (!isClosingDbError(err)) {
      throw err;
    }
    closeSableDB();
    const retryDb = await openSableDB();
    return fn(retryDb);
  }
}

export async function idbPutAsset(record: StoredAssetRecord): Promise<void> {
  await withDbLock('exclusive', async () => {
    await withFreshDbRetry(
      (db) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(IDB_ASSETS_STORE, 'readwrite');
          tx.objectStore(IDB_ASSETS_STORE).put(record);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('Failed to store binary asset.'));
          tx.onabort = () => reject(tx.error ?? new Error('Binary asset write aborted.'));
        })
    );
  });
}

export async function idbGetAsset(id: string): Promise<StoredAssetRecord | undefined> {
  return withFreshDbRetry(
    (db) =>
      new Promise<StoredAssetRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(IDB_ASSETS_STORE, 'readonly');
        const req = tx.objectStore(IDB_ASSETS_STORE).get(id);
        req.onsuccess = () => resolve(req.result as StoredAssetRecord | undefined);
        req.onerror = () => reject(req.error ?? new Error('Failed to read binary asset.'));
      })
  );
}

export async function idbGetAllAssets(): Promise<StoredAssetRecord[]> {
  if (!hasIndexedDB()) return [];
  return withFreshDbRetry(
    (db) =>
      new Promise<StoredAssetRecord[]>((resolve, reject) => {
        const tx = db.transaction(IDB_ASSETS_STORE, 'readonly');
        const req = tx.objectStore(IDB_ASSETS_STORE).getAll();
        req.onsuccess = () =>
          resolve(Array.isArray(req.result) ? (req.result as StoredAssetRecord[]) : []);
        req.onerror = () => reject(req.error ?? new Error('Failed to list binary assets.'));
      })
  );
}

export async function idbGetAllAssetsMeta(): Promise<StoredAssetMeta[]> {
  if (!hasIndexedDB()) return [];
  return withFreshDbRetry(
    (db) =>
      new Promise<StoredAssetMeta[]>((resolve, reject) => {
        const out: StoredAssetMeta[] = [];
        const tx = db.transaction(IDB_ASSETS_STORE, 'readonly');
        const req = tx.objectStore(IDB_ASSETS_STORE).openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          const val = cursor.value as StoredAssetRecord;
          if (val && typeof val.id === 'string') {
            const size =
              typeof val.bytes === 'number' && Number.isFinite(val.bytes)
                ? val.bytes
                : val.blob?.size ?? 0;
            out.push({
              id: val.id,
              mime: val.mime || val.blob?.type || 'application/octet-stream',
              bytes: size,
              kind: val.kind || 'other',
              createdAt: val.createdAt || 0,
            });
          }
          cursor.continue();
        };
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => reject(tx.error ?? new Error('Failed to inspect binary assets.'));
        tx.onabort = () => reject(tx.error ?? new Error('Binary asset inspection aborted.'));
      })
  );
}

export async function idbDeleteAssets(ids: string[]): Promise<number> {
  if (!hasIndexedDB() || ids.length === 0) return 0;
  return withDbLock('exclusive', async () => {
    return withFreshDbRetry(
      (db) =>
        new Promise<number>((resolve, reject) => {
          const tx = db.transaction(IDB_ASSETS_STORE, 'readwrite');
          const store = tx.objectStore(IDB_ASSETS_STORE);
          for (const id of ids) {
            store.delete(id);
          }
          tx.oncomplete = () => resolve(ids.length);
          tx.onerror = () => reject(tx.error ?? new Error('Failed to delete unused assets.'));
          tx.onabort = () => reject(tx.error ?? new Error('Unused asset deletion aborted.'));
        })
    );
  });
}

/**
 * Safely scans raw stored thread tail + sealed page records for `idb-asset://`
 * references without hydrating full threads into React state. Returns `null`
 * if any record cannot be inspected so background GC fails safe and deletes nothing.
 */
export async function idbScanThreadAssetRefs(threadIds: string[]): Promise<Set<string> | null> {
  if (!hasIndexedDB() || threadIds.length === 0) return new Set<string>();
  try {
    const out = new Set<string>();
    const extractFromValue = (val: unknown, depth = 0): void => {
      if (!val || depth > 24) return;
      if (typeof val === 'string') {
        if (val.includes('idb-asset://')) {
          const matches = val.match(/idb-asset:\/\/[A-Za-z0-9._:-]+/g);
          if (matches) {
            for (const m of matches) {
              out.add(m.slice('idb-asset://'.length));
            }
          }
        }
        return;
      }
      if (Array.isArray(val)) {
        for (const item of val) extractFromValue(item, depth + 1);
        return;
      }
      if (typeof val === 'object') {
        for (const v of Object.values(val as Record<string, unknown>)) {
          extractFromValue(v, depth + 1);
        }
      }
    };
    const batch = await idbGetThreadsBatch(threadIds);
    for (const id of threadIds) {
      if (partiallyRecoveredThreadIds.has(id)) return null;
      const thread = batch.get(id);
      if (!thread) return null;
      extractFromValue(thread);
    }
    return out;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// On-demand Thread Loaders (Phase 1 Two-Tier Lazy Hydration)
// ---------------------------------------------------------------------------

function normalizeHydratedThread(raw: ChatThread): ChatThread {
  const msgs = Array.isArray(raw.messages) ? raw.messages : [];
  return {
    ...stripThreadSummaryFields(raw),
    messages: msgs.map((m) => {
      const swipes =
        Array.isArray(m?.swipes) && m.swipes.length > 0
          ? m.swipes.map((s) => String(s ?? ''))
          : [''];
      const rawIdx =
        typeof m?.activeSwipeIndex === 'number' && Number.isFinite(m.activeSwipeIndex)
          ? Math.floor(m.activeSwipeIndex)
          : 0;
      const activeSwipeIndex = Math.max(0, Math.min(swipes.length - 1, rawIdx));
      return {
        ...m,
        swipes,
        activeSwipeIndex,
      };
    }),
  };
}

type RawThreadOrTail = StoredRecord<ChatThread> | StoredRecord<ThreadTailRecord>;

function backfillMissingPageThreadIds(
  entries: Array<{ key: string; record: KeyedCompressedRecord; threadId: string }>
): void {
  if (!hasIndexedDB() || entries.length === 0) return;
  const runBackfill = () =>
    withDbLock('exclusive', () =>
      withFreshDbRetry(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction(IDB_THREAD_PAGES_STORE, 'readwrite');
            const store = tx.objectStore(IDB_THREAD_PAGES_STORE);
            for (const item of entries) {
              store.put({
                ...item.record,
                id: item.key,
                threadId: item.threadId,
              });
            }
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error('Page index backfill failed.'));
            tx.onabort = () => reject(tx.error ?? new Error('Page index backfill aborted.'));
          })
      )
    ).catch(() => {
      // Non-fatal background index repair; direct-key reads keep working regardless
    });

  persistQueue = persistQueue.then(runBackfill, runBackfill).then(
    () => undefined,
    () => undefined
  );
}

async function idbGetPagesForThread(
  threadId: string,
  options?: {
    expectedPageCount?: number;
    readOnly?: boolean;
    onWarning?: (msg: string) => void;
  }
): Promise<ThreadPageRecord[]> {
  const expectedCount =
    typeof options?.expectedPageCount === 'number' &&
    Number.isInteger(options.expectedPageCount) &&
    options.expectedPageCount > 0
      ? options.expectedPageCount
      : 0;

  const rawByKey = new Map<string, StoredRecord<ThreadPageRecord>>();

  // 1) Direct primary-key lookups bypass the secondary `byThread` index entirely,
  //    recovering compressed legacy pages whose top-level `threadId` was previously stripped.
  if (expectedCount > 0) {
    const directRaws = await withFreshDbRetry(
      (db) =>
        new Promise<Array<{ key: string; value: StoredRecord<ThreadPageRecord> | undefined }>>(
          (resolve, reject) => {
            const tx = db.transaction(IDB_THREAD_PAGES_STORE, 'readonly');
            const store = tx.objectStore(IDB_THREAD_PAGES_STORE);
            const out: Array<{ key: string; value: StoredRecord<ThreadPageRecord> | undefined }> =
              new Array(expectedCount);
            for (let p = 0; p < expectedCount; p++) {
              const key = makeThreadPageKey(threadId, p);
              const req = store.get(key);
              req.onsuccess = () => {
                out[p] = {
                  key,
                  value: req.result as StoredRecord<ThreadPageRecord> | undefined,
                };
              };
            }
            tx.oncomplete = () => resolve(out);
            tx.onerror = () => reject(tx.error ?? new Error('Failed to load archived chat pages.'));
            tx.onabort = () => reject(tx.error ?? new Error('Archived chat page read aborted.'));
          }
        )
    );
    for (const item of directRaws) {
      if (item && item.value) {
        rawByKey.set(item.key, item.value);
      }
    }
  }

  // 2) If any expected page is missing (or count unknown), check `byThread` index AND
  //    a bounded primary-key range scan filtered strictly by `isThreadPageKeyForThread`.
  if (expectedCount === 0 || rawByKey.size < expectedCount) {
    const fallbackRaws = await withFreshDbRetry(
      (db) =>
        new Promise<Array<{ key: string; value: StoredRecord<ThreadPageRecord> }>>(
          (resolve, reject) => {
            const collected: Array<{ key: string; value: StoredRecord<ThreadPageRecord> }> = [];
            const tx = db.transaction(IDB_THREAD_PAGES_STORE, 'readonly');
            const store = tx.objectStore(IDB_THREAD_PAGES_STORE);

            try {
              const idxReq = store.index('byThread').getAll(IDBKeyRange.only(threadId));
              idxReq.onsuccess = () => {
                const list = Array.isArray(idxReq.result)
                  ? (idxReq.result as Array<StoredRecord<ThreadPageRecord>>)
                  : [];
                for (const rec of list) {
                  if (rec && typeof rec.id === 'string') {
                    collected.push({ key: rec.id, value: rec });
                  }
                }
              };
            } catch {
              // Ignore missing index error; bounded primary-key cursor below handles it
            }

            const range = IDBKeyRange.bound(`${threadId}:p:`, `${threadId}:p:\uffff`);
            const cursorReq = store.openCursor(range);
            cursorReq.onsuccess = () => {
              const cursor = cursorReq.result;
              if (!cursor) return;
              const keyStr = String(cursor.primaryKey);
              if (isThreadPageKeyForThread(keyStr, threadId)) {
                collected.push({
                  key: keyStr,
                  value: cursor.value as StoredRecord<ThreadPageRecord>,
                });
              }
              cursor.continue();
            };

            tx.oncomplete = () => resolve(collected);
            tx.onerror = () => reject(tx.error ?? new Error('Failed to scan archived chat pages.'));
            tx.onabort = () => reject(tx.error ?? new Error('Archived chat page scan aborted.'));
          }
        )
    );
    for (const item of fallbackRaws) {
      if (!rawByKey.has(item.key)) {
        rawByKey.set(item.key, item.value);
      }
    }
  }

  const decodedPages: ThreadPageRecord[] = [];
  const toBackfill: Array<{ key: string; record: KeyedCompressedRecord; threadId: string }> = [];

  const entries = Array.from(rawByKey.entries());
  const decodedEntries = await mapWithConcurrency(
    entries,
    IDB_DECODE_CONCURRENCY,
    async ([key, rawPage]) => {
      try {
        const p = await decodeRecordFromIdb<ThreadPageRecord>(rawPage);
        return { key, rawPage, p, err: null as unknown };
      } catch (err) {
        return { key, rawPage, p: null as ThreadPageRecord | null, err };
      }
    }
  );

  for (const item of decodedEntries) {
    if (item.err) {
      const msg = item.err instanceof Error ? item.err.message : 'unreadable record';
      options?.onWarning?.(
        `Skipped a damaged archived page (${item.key}) while loading chat "${threadId}" (${msg}).`
      );
      continue;
    }
    if (item.p) {
      decodedPages.push(item.p);
      if (
        !options?.readOnly &&
        isKeyedCompressedRecord(item.rawPage) &&
        typeof item.rawPage.threadId !== 'string'
      ) {
        const resolvedThreadId = item.p.threadId || parseThreadPageKey(item.key)?.threadId || threadId;
        if (resolvedThreadId) {
          toBackfill.push({ key: item.key, record: item.rawPage, threadId: resolvedThreadId });
        }
      }
    }
  }

  if (toBackfill.length > 0 && !options?.readOnly) {
    backfillMissingPageThreadIds(toBackfill);
  }

  return decodedPages;
}

async function decodeStoredThread(
  raw: RawThreadOrTail | undefined,
  options?: {
    prefetchedPagesByThread?: Map<string, ThreadPageRecord[]>;
    readOnly?: boolean;
    onWarning?: (msg: string) => void;
  }
): Promise<ChatThread | null> {
  if (!raw) return null;
  const decoded = await decodeRecordFromIdb<ChatThread | ThreadTailRecord>(raw);
  if (!decoded) return null;
  if (isThreadTailRecord(decoded)) {
    legacyUnpagedThreadIds.delete(decoded.id);
    if (decoded.pageCount === 0) {
      partiallyRecoveredThreadIds.delete(decoded.id);
      return normalizeHydratedThread(decoded.thread);
    }
    const pages =
      options?.prefetchedPagesByThread?.get(decoded.id) ??
      (await idbGetPagesForThread(decoded.id, {
        expectedPageCount: decoded.pageCount,
        readOnly: options?.readOnly,
        onWarning: options?.onWarning,
      }));
    const reassembled = reassemblePagedThreadRecoverable(decoded, pages);
    if (reassembled.recoveredPartial) {
      partiallyRecoveredThreadIds.add(decoded.id);
      const label = decoded.thread.branchName || decoded.id;
      if (reassembled.missingPageIndices.length > 0) {
        options?.onWarning?.(
          `Recovered chat "${label}" with ${reassembled.missingPageIndices.length} missing archived page(s) (${reassembled.missingPageIndices.map((i) => `#${i}`).join(', ')}).`
        );
      } else {
        options?.onWarning?.(
          `Recovered chat "${label}" after isolating unexpected or inconsistent archived page metadata.`
        );
      }
    } else {
      partiallyRecoveredThreadIds.delete(decoded.id);
    }
    return normalizeHydratedThread(reassembled.thread);
  }
  // Legacy v0.6.0 unpaged blob: remember so its next save writes all sealed pages cleanly
  legacyUnpagedThreadIds.add(decoded.id);
  partiallyRecoveredThreadIds.delete(decoded.id);
  return normalizeHydratedThread(decoded);
}

async function idbGetThreadWithOptions(
  id: string,
  options?: { readOnly?: boolean; onWarning?: (msg: string) => void }
): Promise<ChatThread | null> {
  if (!hasIndexedDB() || !id) return null;
  const raw = await withFreshDbRetry(
    (db) =>
      new Promise<RawThreadOrTail | undefined>((resolve, reject) => {
        const tx = db.transaction(IDB_THREADS_STORE, 'readonly');
        const req = tx.objectStore(IDB_THREADS_STORE).get(id);
        req.onsuccess = () => resolve(req.result as RawThreadOrTail | undefined);
        req.onerror = () => reject(req.error ?? new Error('Failed to load chat thread.'));
      })
  );
  return decodeStoredThread(raw, options);
}

export async function idbGetThread(
  id: string,
  options?: { readOnly?: boolean; onWarning?: (msg: string) => void }
): Promise<ChatThread | null> {
  return idbGetThreadWithOptions(id, options);
}

/**
 * Fetches a contiguous slice `[startPage, endPage)` of sealed archived pages
 * directly by primary key so scrolling or jumping in a 100k-message thread
 * never loads the entire history into RAM.
 */
export async function idbGetThreadPageRange(
  threadId: string,
  startPage: number,
  endPage: number,
  options?: { readOnly?: boolean; onWarning?: (msg: string) => void }
): Promise<ThreadPageRecord[]> {
  if (!hasIndexedDB() || !threadId) return [];
  const safeStart = Math.max(0, Math.floor(startPage));
  const safeEnd = Math.max(safeStart, Math.floor(endPage));
  const count = safeEnd - safeStart;
  if (count <= 0) return [];

  const rawItems = await withFreshDbRetry(
    (db) =>
      new Promise<Array<{ pageIndex: number; key: string; value: StoredRecord<ThreadPageRecord> | undefined }>>(
        (resolve, reject) => {
          const tx = db.transaction(IDB_THREAD_PAGES_STORE, 'readonly');
          const store = tx.objectStore(IDB_THREAD_PAGES_STORE);
          const out = new Array<{
            pageIndex: number;
            key: string;
            value: StoredRecord<ThreadPageRecord> | undefined;
          }>(count);
          for (let i = 0; i < count; i++) {
            const pageIndex = safeStart + i;
            const key = makeThreadPageKey(threadId, pageIndex);
            const req = store.get(key);
            req.onsuccess = () => {
              out[i] = {
                pageIndex,
                key,
                value: req.result as StoredRecord<ThreadPageRecord> | undefined,
              };
            };
          }
          tx.oncomplete = () => resolve(out);
          tx.onerror = () => reject(tx.error ?? new Error('Failed to load archived page range.'));
          tx.onabort = () => reject(tx.error ?? new Error('Archived page range read aborted.'));
        }
      )
  );

  const decoded = await mapWithConcurrency(
    rawItems.filter((item) => Boolean(item?.value)),
    IDB_DECODE_CONCURRENCY,
    async (item) => {
      try {
        const page = await decodeRecordFromIdb<ThreadPageRecord>(item.value);
        return page ?? null;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'unreadable record';
        options?.onWarning?.(
          `Skipped a damaged archived page (${item.key}) in chat "${threadId}" (${msg}).`
        );
        return null;
      }
    }
  );

  return decoded
    .filter((p): p is ThreadPageRecord => Boolean(p))
    .sort((a, b) => a.pageIndex - b.pageIndex);
}

/**
 * Streams sealed archived pages `[0, expectedPageCount)` sequentially (one decoded
 * page in RAM at a time) for zero-bloat full-history Find-in-Chat and exports.
 */
export async function idbStreamThreadPages(
  threadId: string,
  expectedPageCount: number,
  onPage: (pageIndex: number, messages: ChatThread['messages']) => void | boolean | Promise<void | boolean>,
  options?: { signal?: AbortSignal; startPage?: number; endPage?: number }
): Promise<{ scannedPages: number; aborted: boolean }> {
  if (!hasIndexedDB() || !threadId || expectedPageCount <= 0) {
    return { scannedPages: 0, aborted: false };
  }
  const startPage = Math.max(0, Math.floor(options?.startPage ?? 0));
  const endPage = Math.min(
    Math.floor(expectedPageCount),
    Math.floor(options?.endPage ?? expectedPageCount)
  );
  let scannedPages = 0;

  for (let p = startPage; p < endPage; p++) {
    if (options?.signal?.aborted) {
      return { scannedPages, aborted: true };
    }
    const key = makeThreadPageKey(threadId, p);
    const raw = await withFreshDbRetry(
      (db) =>
        new Promise<StoredRecord<ThreadPageRecord> | undefined>((resolve, reject) => {
          const tx = db.transaction(IDB_THREAD_PAGES_STORE, 'readonly');
          const req = tx.objectStore(IDB_THREAD_PAGES_STORE).get(key);
          req.onsuccess = () => resolve(req.result as StoredRecord<ThreadPageRecord> | undefined);
          req.onerror = () => reject(req.error ?? new Error('Failed to stream archived page.'));
        })
    );
    if (!raw) continue;
    const decoded = await decodeRecordFromIdb<ThreadPageRecord>(raw).catch(() => undefined);
    if (!decoded || !Array.isArray(decoded.messages)) continue;
    scannedPages += 1;
    const keepGoing = await onPage(p, decoded.messages);
    if (keepGoing === false) {
      return { scannedPages, aborted: false };
    }
  }
  return { scannedPages, aborted: false };
}

export interface ArchivedSearchHit {
  pageIndex: number;
  messageId: string;
  role: 'user' | 'assistant' | 'system';
  snippet: string;
}

/**
 * Searches archived sealed pages sequentially in IndexedDB without holding the
 * full 100k-message history in JS memory.
 */
export async function idbSearchThreadPages(
  threadId: string,
  expectedPageCount: number,
  query: string,
  options?: {
    caseSensitive?: boolean;
    wholeWord?: boolean;
    maxHits?: number;
    signal?: AbortSignal;
    onProgress?: (pageIndex: number, totalPages: number) => void;
  }
): Promise<ArchivedSearchHit[]> {
  const q = query.trim();
  if (!q || expectedPageCount <= 0) return [];
  const maxHits = Math.max(1, Math.min(500, options?.maxHits ?? 150));
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = options?.wholeWord
    ? `(?<![a-zA-Z0-9_])${escaped}(?![a-zA-Z0-9_])`
    : escaped;
  let re: RegExp | null = null;
  try {
    re = new RegExp(pattern, options?.caseSensitive ? '' : 'i');
  } catch {
    re = null;
  }
  const qLower = q.toLowerCase();
  const hits: ArchivedSearchHit[] = [];

  await idbStreamThreadPages(
    threadId,
    expectedPageCount,
    (pageIndex, messages) => {
      options?.onProgress?.(pageIndex + 1, expectedPageCount);
      for (const msg of messages) {
        const text = msg.swipes?.[msg.activeSwipeIndex ?? 0] ?? msg.swipes?.[0] ?? '';
        const matched = re
          ? re.test(text)
          : options?.caseSensitive
            ? text.includes(q)
            : text.toLowerCase().includes(qLower);
        if (!matched) continue;
        const idx = options?.caseSensitive
          ? text.indexOf(q)
          : text.toLowerCase().indexOf(qLower);
        const sStart = Math.max(0, (idx >= 0 ? idx : 0) - 28);
        const sEnd = Math.min(text.length, (idx >= 0 ? idx : 0) + q.length + 52);
        hits.push({
          pageIndex,
          messageId: msg.id,
          role: msg.role,
          snippet: text.slice(sStart, sEnd).replace(/\s+/g, ' ').trim(),
        });
        if (hits.length >= maxHits) return false;
      }
      return true;
    },
    { signal: options?.signal }
  );

  return hits;
}

/**
 * Loads huge paged threads with only their trailing window of sealed pages + hot tail
 * hydrated in RAM (keeps 100k-message chats under ~350 live message objects by default).
 * Smaller threads (`<= PAGED_RAM_THRESHOLD_PAGES`) load in full with zero overhead.
 */
export async function idbGetThreadWindowed(
  id: string,
  options?: {
    readOnly?: boolean;
    onWarning?: (msg: string) => void;
    thresholdPages?: number;
    windowPages?: number;
  }
): Promise<ChatThread | null> {
  if (!hasIndexedDB() || !id) return null;
  const raw = await withFreshDbRetry(
    (db) =>
      new Promise<RawThreadOrTail | undefined>((resolve, reject) => {
        const tx = db.transaction(IDB_THREADS_STORE, 'readonly');
        const req = tx.objectStore(IDB_THREADS_STORE).get(id);
        req.onsuccess = () => resolve(req.result as RawThreadOrTail | undefined);
        req.onerror = () => reject(req.error ?? new Error('Failed to load chat thread.'));
      })
  );
  if (!raw) return null;
  const decoded = await decodeRecordFromIdb<ChatThread | ThreadTailRecord>(raw);
  if (!decoded) return null;

  if (!isThreadTailRecord(decoded)) {
    legacyUnpagedThreadIds.add(decoded.id);
    partiallyRecoveredThreadIds.delete(decoded.id);
    return normalizeHydratedThread(decoded);
  }

  legacyUnpagedThreadIds.delete(decoded.id);
  const range = computeTailWindowRange(decoded.pageCount, {
    thresholdPages: options?.thresholdPages,
    windowPages: options?.windowPages,
  });

  if (!range.windowed) {
    return decodeStoredThread(raw, options);
  }

  const trailingPages = await idbGetThreadPageRange(decoded.id, range.startPage, range.endPage, {
    readOnly: options?.readOnly,
    onWarning: options?.onWarning,
  });
  const loadedMsgs: ChatThread['messages'] = [];
  let contiguousStart = range.endPage;
  const byIdx = new Map<number, ThreadPageRecord>(trailingPages.map((p) => [p.pageIndex, p]));
  while (contiguousStart > range.startPage && byIdx.has(contiguousStart - 1)) {
    contiguousStart -= 1;
  }
  for (let p = contiguousStart; p < range.endPage; p++) {
    const page = byIdx.get(p);
    if (page && Array.isArray(page.messages)) {
      for (let i = 0; i < page.messages.length; i++) {
        loadedMsgs.push(page.messages[i]);
      }
    }
  }
  const tailMsgs = Array.isArray(decoded.thread.messages) ? decoded.thread.messages : [];
  for (let i = 0; i < tailMsgs.length; i++) {
    loadedMsgs.push(tailMsgs[i]);
  }

  const normalized = normalizeHydratedThread({
    ...decoded.thread,
    messages: loadedMsgs,
  });
  return {
    ...normalized,
    _loadedStartPage: contiguousStart,
    _totalPageCount: decoded.pageCount,
    _unloadedEarlierCount: contiguousStart * THREAD_PAGE_SIZE,
    messageCount:
      typeof decoded.totalMessages === 'number' && decoded.totalMessages > 0
        ? decoded.totalMessages
        : contiguousStart * THREAD_PAGE_SIZE + loadedMsgs.length,
  };
}

export async function idbGetThreadsBatch(ids: string[]): Promise<Map<string, ChatThread>> {
  const result = new Map<string, ChatThread>();
  if (!hasIndexedDB() || ids.length === 0) return result;
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return result;
  const raws = await withFreshDbRetry(
    (db) =>
      new Promise<Array<RawThreadOrTail | undefined>>((resolve, reject) => {
        const tx = db.transaction(IDB_THREADS_STORE, 'readonly');
        const store = tx.objectStore(IDB_THREADS_STORE);
        const out: Array<RawThreadOrTail | undefined> = new Array(uniqueIds.length);
        uniqueIds.forEach((id, i) => {
          const req = store.get(id);
          req.onsuccess = () => {
            out[i] = req.result as RawThreadOrTail | undefined;
          };
        });
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => reject(tx.error ?? new Error('Failed to batch-load chat threads.'));
        tx.onabort = () => reject(tx.error ?? new Error('Batch thread read aborted.'));
      })
  );
  const decodedList = await mapWithConcurrency(
    raws,
    IDB_DECODE_CONCURRENCY,
    async (raw) => {
      try {
        return await decodeStoredThread(raw);
      } catch {
        // Isolate individual unreadable threads so healthy threads still load
        return null;
      }
    }
  );
  for (const decoded of decodedList) {
    if (decoded) {
      result.set(decoded.id, decoded);
    }
  }
  return result;
}

export async function idbGetAllThreads(options?: {
  readOnly?: boolean;
  onWarning?: (msg: string) => void;
}): Promise<ChatThread[]> {
  if (!hasIndexedDB()) return [];
  const { raws, rawPages } = await withFreshDbRetry(
    (db) =>
      new Promise<{
        raws: RawThreadOrTail[];
        rawPages: Array<StoredRecord<ThreadPageRecord>>;
      }>((resolve, reject) => {
        const tx = db.transaction([IDB_THREADS_STORE, IDB_THREAD_PAGES_STORE], 'readonly');
        const threadsReq = tx.objectStore(IDB_THREADS_STORE).getAll();
        const pagesReq = tx.objectStore(IDB_THREAD_PAGES_STORE).getAll();
        tx.oncomplete = () =>
          resolve({
            raws: Array.isArray(threadsReq.result) ? (threadsReq.result as RawThreadOrTail[]) : [],
            rawPages: Array.isArray(pagesReq.result)
              ? (pagesReq.result as Array<StoredRecord<ThreadPageRecord>>)
              : [],
          });
        tx.onerror = () => reject(tx.error ?? new Error('Failed to list chat threads.'));
        tx.onabort = () => reject(tx.error ?? new Error('Thread listing aborted.'));
      })
  );
  const pagesByThread = new Map<string, ThreadPageRecord[]>();
  const toBackfill: Array<{ key: string; record: KeyedCompressedRecord; threadId: string }> = [];
  const decodedPages = await mapWithConcurrency(
    rawPages,
    IDB_DECODE_CONCURRENCY,
    async (rawPage) => {
      try {
        const p = await decodeRecordFromIdb<ThreadPageRecord>(rawPage);
        return { rawPage, p, err: null as unknown };
      } catch (err) {
        return { rawPage, p: null as ThreadPageRecord | null, err };
      }
    }
  );
  for (const item of decodedPages) {
    if (item.err) {
      const msg = item.err instanceof Error ? item.err.message : 'unreadable record';
      options?.onWarning?.(`Skipped a damaged archived chat page (${msg}).`);
      continue;
    }
    const p = item.p;
    if (!p) continue;
    const tid = p.threadId || parseThreadPageKey(p.id)?.threadId || '';
    if (!tid) continue;
    if (
      !options?.readOnly &&
      isKeyedCompressedRecord(item.rawPage) &&
      typeof item.rawPage.threadId !== 'string'
    ) {
      toBackfill.push({ key: item.rawPage.id, record: item.rawPage, threadId: tid });
    }
    let bucket = pagesByThread.get(tid);
    if (!bucket) {
      bucket = [];
      pagesByThread.set(tid, bucket);
    }
    bucket.push(p);
  }
  if (toBackfill.length > 0 && !options?.readOnly) {
    backfillMissingPageThreadIds(toBackfill);
  }
  const decodedThreads = await mapWithConcurrency(
    raws,
    IDB_DECODE_CONCURRENCY,
    async (raw) => {
      try {
        return await decodeStoredThread(raw, {
          prefetchedPagesByThread: pagesByThread,
          readOnly: options?.readOnly,
          onWarning: options?.onWarning,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'unreadable record';
        options?.onWarning?.(`Skipped an unreadable chat thread (${msg}).`);
        return null;
      }
    }
  );
  const out: ChatThread[] = [];
  for (const decoded of decodedThreads) {
    if (decoded) out.push(decoded);
  }
  return out;
}

function orderRecords<T extends { id: string }>(items: T[], order: string[] = []): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const ordered: T[] = [];
  const seen = new Set<string>();
  for (const id of order) {
    const hit = byId.get(id);
    if (hit && !seen.has(id)) {
      seen.add(id);
      ordered.push(hit);
    }
  }
  for (const item of items) {
    if (!seen.has(item.id)) ordered.push(item);
  }
  return ordered;
}

async function readV2OrV3Snapshot(
  lazy: boolean,
  readOnly = false
): Promise<{
  state: SableStoreState;
  needsV3Upgrade: boolean;
  warnings: string[];
} | null> {
  const warnings: string[] = [];
  const pushWarning = (msg: string) => {
    if (msg && !warnings.includes(msg)) warnings.push(msg);
  };

  // First transaction: read metadata + characters (always lightweight)
  const metaAndChars = await withFreshDbRetry(
    (db) =>
      new Promise<{
        metaRaw: MetaSnapshot | undefined;
        rawChars: Array<StoredRecord<CharacterCard>>;
      }>((resolve, reject) => {
        const tx = db.transaction([IDB_STORE_NAME, IDB_CHARS_STORE], 'readonly');
        const metaReq = tx.objectStore(IDB_STORE_NAME).get(IDB_META_KEY);
        const charsReq = tx.objectStore(IDB_CHARS_STORE).getAll();
        tx.oncomplete = () =>
          resolve({
            metaRaw: metaReq.result as MetaSnapshot | undefined,
            rawChars: Array.isArray(charsReq.result)
              ? (charsReq.result as Array<StoredRecord<CharacterCard>>)
              : [],
          });
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB metadata read failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB metadata read aborted.'));
      })
  );

  const { metaRaw, rawChars } = metaAndChars;
  if (!metaRaw || (metaRaw.version !== 2 && metaRaw.version !== 3) || !metaRaw.data) {
    return null;
  }

  const decodedCharResults = await mapWithConcurrency(
    rawChars,
    IDB_DECODE_CONCURRENCY,
    async (raw) => {
      try {
        return { c: await decodeRecordFromIdb<CharacterCard>(raw), err: null as unknown };
      } catch (err) {
        return { c: null as CharacterCard | null, err };
      }
    }
  );
  const decodedChars: CharacterCard[] = [];
  for (const item of decodedCharResults) {
    if (item.err) {
      const msg = item.err instanceof Error ? item.err.message : 'unreadable record';
      pushWarning(`Skipped an unreadable character card (${msg}).`);
    } else if (item.c) {
      decodedChars.push(item.c);
    }
  }
  const orderedChars = orderRecords(decodedChars, metaRaw.characterOrder);

  const metaSettings = (metaRaw.data.settings ?? {}) as { lazyHydrateThreads?: boolean };
  const useLazy =
    lazy &&
    metaRaw.version === 3 &&
    Array.isArray(metaRaw.threadSummaries) &&
    metaSettings.lazyHydrateThreads !== false;

  if (useLazy && metaRaw.version === 3) {
    const activeId = metaRaw.data.activeThreadId || metaRaw.threadOrder[0] || metaRaw.threadSummaries[0]?.id || '';
    let activeThread: ChatThread | null = null;
    if (activeId) {
      try {
        activeThread = await idbGetThreadWindowed(activeId, {
          readOnly,
          onWarning: pushWarning,
        });
        if (!activeThread) {
          pushWarning(`Active chat "${activeId}" could not be found in storage — loaded the next available chat.`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'unreadable record';
        pushWarning(`Active chat "${activeId}" could not be read (${msg}) — loaded the next available chat.`);
        activeThread = null;
      }
    }

    const summaryById = new Map<string, ThreadSummary>(
      metaRaw.threadSummaries.map((s) => [s.id, s])
    );
    const orderedIds = orderRecords(
      metaRaw.threadSummaries.map((s) => ({ id: s.id })),
      metaRaw.threadOrder
    ).map((x) => x.id);

    const threads: ChatThread[] = [];
    for (const tid of orderedIds) {
      if (activeThread && tid === activeThread.id) {
        threads.push(activeThread);
      } else {
        const sum = summaryById.get(tid);
        if (sum) threads.push(stubFromThreadSummary(sum));
      }
    }
    const currentActiveThread = activeThread;
    if (currentActiveThread && !threads.some((t) => t.id === currentActiveThread.id)) {
      threads.unshift(currentActiveThread);
    }

    // If the active thread failed to load, prefer another readable thread rather than landing on an empty stub.
    if (!activeThread && threads.length > 0) {
      for (const candidate of threads) {
        if (!candidate._summaryOnly) {
          activeThread = candidate;
          break;
        }
        try {
          const recovered = await idbGetThreadWithOptions(candidate.id, {
            readOnly,
            onWarning: pushWarning,
          });
          if (recovered) {
            const idx = threads.findIndex((t) => t.id === candidate.id);
            if (idx !== -1) threads[idx] = recovered;
            activeThread = recovered;
            break;
          }
        } catch {
          // Try next thread
        }
      }
    }

    const baseNormalized = normalizeLoadedStoreState({
      ...metaRaw.data,
      characters: orderedChars,
      threads: [], // preserve stub order below
    });

    const activeThreadId =
      activeThread && threads.some((t) => t.id === activeThread.id)
        ? activeThread.id
        : threads.some((t) => t.id === metaRaw.data.activeThreadId)
          ? metaRaw.data.activeThreadId
          : (threads[0]?.id ?? '');

    return {
      state: {
        ...baseNormalized,
        threads,
        activeThreadId,
      },
      needsV3Upgrade: false,
      warnings,
    };
  }

  // Full read path (legacy v2 snapshot OR lazyHydrateThreads disabled)
  const rawThreads = await idbGetAllThreads({
    readOnly,
    onWarning: pushWarning,
  });
  const orderedThreads = orderRecords(rawThreads, metaRaw.threadOrder);
  const assembled = {
    ...metaRaw.data,
    threads: orderedThreads,
    characters: orderedChars,
  };
  return {
    state: normalizeLoadedStoreState(assembled),
    needsV3Upgrade: metaRaw.version === 2,
    warnings,
  };
}

async function idbGetRaw<T = unknown>(key: string): Promise<T | undefined> {
  return withFreshDbRetry(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE_NAME, 'readonly');
        const store = tx.objectStore(IDB_STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed.'));
      })
  );
}

function buildMetaSnapshotV3(
  meta: Omit<SableStoreState, 'threads' | 'characters'>,
  threads: ChatThread[],
  characters: CharacterCard[],
  existingSummaries?: Map<string, ThreadSummary>,
  reuseUnchangedSummaries = false
): MetaSnapshotV3 {
  const summaries: ThreadSummary[] = threads.map((t) => {
    if (reuseUnchangedSummaries && lastThreadRefs.get(t.id) === t) {
      const cached = existingSummaries?.get(t.id);
      if (cached) return cached;
    }
    if (t._summaryOnly) {
      const cached = existingSummaries?.get(t.id);
      if (cached) return cached;
      // Preserve stub counters instead of collapsing messageCount to 0 on an empty stub
      const built = buildThreadSummary(t, characters, meta.personas);
      return {
        ...built,
        messageCount: typeof t.messageCount === 'number' && Number.isFinite(t.messageCount)
          ? t.messageCount
          : built.messageCount,
        lastMessagePreview: typeof t.lastMessagePreview === 'string'
          ? t.lastMessagePreview
          : built.lastMessagePreview,
        lastSpeakerName: typeof t.lastSpeakerName === 'string'
          ? t.lastSpeakerName
          : built.lastSpeakerName,
      };
    }
    return buildThreadSummary(t, characters, meta.personas);
  });
  const scrubbedMeta: Omit<SableStoreState, 'threads' | 'characters'> = {
    ...meta,
    secrets: [],
  };
  return {
    version: 3,
    data: scrubbedMeta,
    threadOrder: threads.map((t) => t.id),
    characterOrder: characters.map((c) => c.id),
    threadSummaries: summaries,
  };
}

async function writeFullV3State(state: SableStoreState, deleteLegacyBlob = false): Promise<void> {
  const { threads, characters, ...meta } = state;
  const compress = meta.settings.compressIdbStorage !== false;
  const hasRemainingStubs = threads.some(
    (t) => t._summaryOnly || (typeof t._loadedStartPage === 'number' && t._loadedStartPage > 0)
  );
  const writtenPagedIds = new Set<string>();

  // Prepare compressed tail + sealed page records BEFORE acquiring/opening the IndexedDB handle
  // so long-running worker compression never leaves a closing DB reference across awaits.
  const tailTasks: Array<Promise<StoredRecord<ThreadTailRecord>>> = [];
  const pageTasks: Array<Promise<StoredRecord<ThreadPageRecord>>> = [];
  for (const thread of threads) {
    if (
      thread._summaryOnly ||
      (typeof thread._loadedStartPage === 'number' && thread._loadedStartPage > 0)
    ) {
      continue;
    }
    const clean = stripThreadSummaryFields(thread);
    const { pages, tailRecord } = splitThreadIntoPages(clean);
    tailTasks.push(encodeRecordForIdb(tailRecord, compress));
    for (const page of pages) {
      pageTasks.push(encodeRecordForIdb(page, compress));
    }
    writtenPagedIds.add(thread.id);
  }
  const [encodedTails, encodedPages, encodedChars] = await Promise.all([
    Promise.all(tailTasks),
    Promise.all(pageTasks),
    Promise.all(characters.map((char) => encodeRecordForIdb(char, compress))),
  ]);

  const metaRecord = buildMetaSnapshotV3(meta, threads, characters, lastThreadSummaries, false);

  await withFreshDbRetry(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(
          [IDB_STORE_NAME, IDB_THREADS_STORE, IDB_THREAD_PAGES_STORE, IDB_CHARS_STORE],
          'readwrite'
        );
        const kv = tx.objectStore(IDB_STORE_NAME);
        const threadStore = tx.objectStore(IDB_THREADS_STORE);
        const pageStore = tx.objectStore(IDB_THREAD_PAGES_STORE);
        const charStore = tx.objectStore(IDB_CHARS_STORE);

        const validThreadIds = new Set(threads.map((t) => t.id));
        if (!hasRemainingStubs) {
          threadStore.clear();
          pageStore.clear();
        } else {
          // Prune only threads/pages whose IDs were removed from the workspace manifest.
          const tailKeysReq = threadStore.getAllKeys();
          tailKeysReq.onsuccess = () => {
            const keys = Array.isArray(tailKeysReq.result) ? tailKeysReq.result : [];
            for (const key of keys) {
              const id = String(key);
              if (!validThreadIds.has(id)) {
                threadStore.delete(key);
              }
            }
          };
          const pageKeysReq = pageStore.getAllKeys();
          pageKeysReq.onsuccess = () => {
            const keys = Array.isArray(pageKeysReq.result) ? pageKeysReq.result : [];
            for (const key of keys) {
              const keyStr = String(key);
              const parsed = parseThreadPageKey(keyStr);
              const tid = parsed ? parsed.threadId : keyStr;
              if (!validThreadIds.has(tid)) {
                pageStore.delete(key);
              }
            }
          };
        }
        for (const tail of encodedTails) {
          threadStore.put(tail);
        }
        for (const page of encodedPages) {
          pageStore.put(page);
        }
        charStore.clear();
        for (const char of encodedChars) {
          charStore.put(char);
        }
        kv.put(metaRecord, IDB_META_KEY);
        if (!vaultLocked && !vaultEncrypted) {
          kv.put(createPlainVaultRecord(meta.secrets ?? []), IDB_SECRETS_VAULT_KEY);
        }
        if (deleteLegacyBlob) {
          kv.delete(STORAGE_KEY);
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB full write failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB full write aborted.'));
      })
  );
  if (!vaultLocked && !vaultEncrypted) {
    lastPersistedSecretsRef = meta.secrets ?? [];
  } else if (!vaultLocked && vaultEncrypted && vaultSessionPassphrase) {
    await persistEncryptedVaultEntries(meta.secrets ?? [], vaultSessionPassphrase);
  }

  for (const tid of writtenPagedIds) {
    partiallyRecoveredThreadIds.delete(tid);
  }
  seedPersistCache(state, { markPagedIds: writtenPagedIds });
}

/**
 * Rewrites all hydrated records into IndexedDB using the current `compressIdbStorage`
 * setting. Safe to call during "Compact Existing Library Now" after hydrating all threads.
 */
export async function idbCompactRecords(state: SableStoreState): Promise<void> {
  await withDbLock('exclusive', async () => {
    const needsHydration = state.threads.some(
      (t) => t._summaryOnly || (typeof t._loadedStartPage === 'number' && t._loadedStartPage > 0)
    );
    const fullState = needsHydration ? await hydrateMissingThreadsInState(state) : state;
    if (
      fullState.threads.some(
        (t) => t._summaryOnly || (typeof t._loadedStartPage === 'number' && t._loadedStartPage > 0)
      )
    ) {
      throw new Error('Could not load every chat thread before compaction — aborted safely to protect your history.');
    }
    if (hasPartiallyRecoveredThreads(fullState.threads.map((t) => t.id))) {
      throw new Error(
        'One or more archived chats were only partially recovered — aborted compaction safely to avoid overwriting or dropping media.'
      );
    }
    await writeFullV3State(fullState, false);
  });
}

async function hydrateMissingThreadsInState(state: SableStoreState): Promise<SableStoreState> {
  const missingIds = state.threads
    .filter((t) => t._summaryOnly || (typeof t._loadedStartPage === 'number' && t._loadedStartPage > 0))
    .map((t) => t.id);
  if (missingIds.length === 0) return state;
  const loaded = await idbGetThreadsBatch(missingIds);
  return {
    ...state,
    threads: state.threads.map((t) =>
      t._summaryOnly || (typeof t._loadedStartPage === 'number' && t._loadedStartPage > 0)
        ? (loaded.get(t.id) ?? t)
        : t
    ),
  };
}

export interface PersistDirtyHints {
  metaDirty: boolean;
  navOnly: boolean;
  secretsDirty: boolean;
  threadOrderDirty: boolean;
  charOrderDirty: boolean;
  dirtyThreadIds: string[];
  deletedThreadIds: string[];
  dirtyCharacterIds: string[];
  deletedCharacterIds: string[];
}

/**
 * Incrementally persists only changed hot-tails, dirty sealed pages, characters, or metadata
 * so streaming chat runs in O(1) I/O regardless of thread length.
 * CRUCIAL: Skips `_summaryOnly` stubs so unhydrated chats are never wiped!
 */
async function writeIncrementalV3State(
  state: SableStoreState,
  dirtyHints?: PersistDirtyHints
): Promise<void> {
  if (!lastMetaCache) {
    if (
      state.threads.some(
        (t) => t._summaryOnly || (typeof t._loadedStartPage === 'number' && t._loadedStartPage > 0)
      )
    ) {
      const hydrated = await hydrateMissingThreadsInState(state);
      await writeFullV3State(hydrated, false);
    } else {
      await writeFullV3State(state, false);
    }
    return;
  }

  // Fast path: pure navigation updates (activeThreadId / activeCharacterId) only need
  // to write the lightweight metadata record, skipping full thread/character diff scans.
  if (dirtyHints?.navOnly) {
    const { threads, characters, ...meta } = state;
    if (!hasMetaChanged(meta)) {
      return;
    }
    const metaRecord = buildMetaSnapshotV3(meta, threads, characters, lastThreadSummaries, true);
    await withFreshDbRetry(
      (db) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction([IDB_STORE_NAME], 'readwrite');
          tx.objectStore(IDB_STORE_NAME).put(metaRecord, IDB_META_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('IndexedDB nav metadata write failed.'));
          tx.onabort = () => reject(tx.error ?? new Error('IndexedDB nav metadata write aborted.'));
        })
    );
    updatePersistCacheIncremental(
      state,
      [],
      [],
      [],
      [],
      new Set<string>(),
      lastThreadOrderKey,
      lastCharOrderKey,
      true
    );
    return;
  }

  const { threads, characters, ...meta } = state;
  const compress = meta.settings.compressIdbStorage !== false;
  const threadOrderKey = threads.map((t) => t.id).join('\0');
  const charOrderKey = characters.map((c) => c.id).join('\0');

  const dirtyThreads: ChatThread[] = [];
  const nextThreadIds = new Set<string>();
  let summaryDirty = false;
  for (const t of threads) {
    nextThreadIds.add(t.id);
    if (lastThreadRefs.get(t.id) !== t) {
      if (!t._summaryOnly) {
        dirtyThreads.push(t);
        summaryDirty = true;
      }
    }
  }
  const deletedThreadIds: string[] = [];
  for (const oldId of lastThreadRefs.keys()) {
    if (!nextThreadIds.has(oldId)) {
      deletedThreadIds.push(oldId);
      summaryDirty = true;
    }
  }

  const dirtyChars: CharacterCard[] = [];
  const nextCharIds = new Set<string>();
  for (const c of characters) {
    nextCharIds.add(c.id);
    if (lastCharRefs.get(c.id) !== c) {
      dirtyChars.push(c);
    }
  }
  const deletedCharIds: string[] = [];
  for (const oldId of lastCharRefs.keys()) {
    if (!nextCharIds.has(oldId)) deletedCharIds.push(oldId);
  }

  const summaryDepsChanged =
    lastCharsRefForSummaries !== characters || lastPersonasRefForSummaries !== meta.personas;

  const secretsDirty =
    !vaultLocked && (meta.secrets ?? []) !== lastPersistedSecretsRef;

  const metaDirty =
    summaryDirty ||
    summaryDepsChanged ||
    hasMetaChanged(meta) ||
    threadOrderKey !== lastThreadOrderKey ||
    charOrderKey !== lastCharOrderKey;

  if (
    !metaDirty &&
    !secretsDirty &&
    dirtyThreads.length === 0 &&
    deletedThreadIds.length === 0 &&
    dirtyChars.length === 0 &&
    deletedCharIds.length === 0
  ) {
    return;
  }

  // Compress ONLY hot tails + dirty sealed pages BEFORE opening the IndexedDB transaction
  const tailTasks: Array<Promise<StoredRecord<ThreadTailRecord>>> = [];
  const pageTasks: Array<Promise<StoredRecord<ThreadPageRecord>>> = [];
  const deletedPageKeys: string[] = [];
  const writtenPagedIds = new Set<string>();

  for (const t of dirtyThreads) {
    const startPage =
      typeof t._loadedStartPage === 'number' &&
      Number.isInteger(t._loadedStartPage) &&
      t._loadedStartPage > 0
        ? t._loadedStartPage
        : 0;
    const clean = stripThreadSummaryFields(t);
    const { pages, tailRecord } =
      startPage > 0 ? splitThreadWindowIntoPages(clean, startPage) : splitThreadIntoPages(clean);
    const isLegacyUnpaged = legacyUnpagedThreadIds.has(t.id);
    const prevMeta = isLegacyUnpaged ? undefined : lastThreadPageMeta.get(t.id);
    const prevStart = prevMeta?.loadedStartPage ?? 0;

    if (startPage > 0 && prevMeta && prevStart === startPage) {
      const prevLocalPageCount = Math.max(0, prevMeta.pageCount - prevStart);
      const { dirtyPageIndices, deletedPageIndices } = computeDirtyPageIndices(
        prevMeta.sealedRefs,
        clean.messages,
        prevLocalPageCount,
        pages.length
      );
      tailTasks.push(encodeRecordForIdb(tailRecord, compress));
      for (const localIdx of dirtyPageIndices) {
        pageTasks.push(encodeRecordForIdb(pages[localIdx], compress));
      }
      for (const localIdx of deletedPageIndices) {
        deletedPageKeys.push(makeThreadPageKey(t.id, startPage + localIdx));
      }
    } else if (startPage > 0) {
      // Window boundary shifted (e.g. prepended archived pages from disk): persist tail safely
      // and never delete unloaded prefix pages [0, startPage).
      tailTasks.push(encodeRecordForIdb(tailRecord, compress));
    } else {
      const { dirtyPageIndices, deletedPageIndices } = computeDirtyPageIndices(
        prevMeta?.sealedRefs,
        clean.messages,
        prevMeta?.pageCount ?? 0,
        pages.length
      );
      tailTasks.push(encodeRecordForIdb(tailRecord, compress));
      for (const pIdx of dirtyPageIndices) {
        pageTasks.push(encodeRecordForIdb(pages[pIdx], compress));
      }
      for (const pIdx of deletedPageIndices) {
        deletedPageKeys.push(makeThreadPageKey(t.id, pIdx));
      }
    }
    writtenPagedIds.add(t.id);
  }

  for (const oldId of deletedThreadIds) {
    const prevMeta = lastThreadPageMeta.get(oldId);
    if (prevMeta) {
      for (let p = 0; p < prevMeta.pageCount; p++) {
        deletedPageKeys.push(makeThreadPageKey(oldId, p));
      }
    }
  }

  const [encodedTails, encodedPages, encodedChars] = await Promise.all([
    Promise.all(tailTasks),
    Promise.all(pageTasks),
    Promise.all(dirtyChars.map((c) => encodeRecordForIdb(c, compress))),
  ]);

  const metaRecord = metaDirty
    ? buildMetaSnapshotV3(
        meta,
        threads,
        characters,
        lastThreadSummaries,
        !summaryDepsChanged
      )
    : null;

  const encryptedVaultRecord =
    secretsDirty && vaultEncrypted && vaultSessionPassphrase
      ? await workerEncryptSecretVault(meta.secrets ?? [], vaultSessionPassphrase)
      : null;

  const needPagesStore =
    encodedPages.length > 0 || deletedPageKeys.length > 0 || deletedThreadIds.length > 0;
  const storesToOpen: string[] = [];
  if (metaDirty || secretsDirty) storesToOpen.push(IDB_STORE_NAME);
  if (encodedTails.length > 0 || deletedThreadIds.length > 0) storesToOpen.push(IDB_THREADS_STORE);
  if (needPagesStore) storesToOpen.push(IDB_THREAD_PAGES_STORE);
  if (encodedChars.length > 0 || deletedCharIds.length > 0) storesToOpen.push(IDB_CHARS_STORE);

  await withFreshDbRetry(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(storesToOpen, 'readwrite');
        if (metaRecord) {
          tx.objectStore(IDB_STORE_NAME).put(metaRecord, IDB_META_KEY);
        }
        if (secretsDirty) {
          const kv = tx.objectStore(IDB_STORE_NAME);
          if (encryptedVaultRecord) {
            kv.put(encryptedVaultRecord, IDB_SECRETS_VAULT_KEY);
          } else if (!vaultEncrypted) {
            kv.put(createPlainVaultRecord(meta.secrets ?? []), IDB_SECRETS_VAULT_KEY);
          }
        }
        if (encodedTails.length > 0 || deletedThreadIds.length > 0) {
          const threadStore = tx.objectStore(IDB_THREADS_STORE);
          for (const id of deletedThreadIds) threadStore.delete(id);
          for (const tail of encodedTails) threadStore.put(tail);
        }
        if (needPagesStore) {
          const pageStore = tx.objectStore(IDB_THREAD_PAGES_STORE);
          for (const key of deletedPageKeys) pageStore.delete(key);
          // Fallback sweep for any deleted thread whose page count wasn't cached in RAM (e.g. deleted stub).
          // Sweeps both `byThread` index (when present) and bounded primary-key range so un-indexed legacy compressed pages are deleted too.
          const byThreadIdx = pageStore.indexNames.contains('byThread')
            ? pageStore.index('byThread')
            : null;
          for (const oldId of deletedThreadIds) {
            if (lastThreadPageMeta.has(oldId)) continue;
            if (byThreadIdx) {
              const idxCursorReq = byThreadIdx.openKeyCursor(IDBKeyRange.only(oldId));
              idxCursorReq.onsuccess = () => {
                const cursor = idxCursorReq.result;
                if (cursor) {
                  pageStore.delete(cursor.primaryKey);
                  cursor.continue();
                }
              };
            }
            const pkRange = IDBKeyRange.bound(`${oldId}:p:`, `${oldId}:p:\uffff`);
            const pkCursorReq = pageStore.openKeyCursor(pkRange);
            pkCursorReq.onsuccess = () => {
              const cursor = pkCursorReq.result;
              if (!cursor) return;
              if (isThreadPageKeyForThread(String(cursor.primaryKey), oldId)) {
                pageStore.delete(cursor.primaryKey);
              }
              cursor.continue();
            };
          }
          for (const page of encodedPages) pageStore.put(page);
        }
        if (encodedChars.length > 0 || deletedCharIds.length > 0) {
          const charStore = tx.objectStore(IDB_CHARS_STORE);
          for (const id of deletedCharIds) charStore.delete(id);
          for (const c of encodedChars) charStore.put(c);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB incremental write failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB incremental write aborted.'));
      })
  );

  for (const tid of writtenPagedIds) {
    partiallyRecoveredThreadIds.delete(tid);
  }
  for (const oldId of deletedThreadIds) {
    partiallyRecoveredThreadIds.delete(oldId);
  }
  if (secretsDirty) {
    lastPersistedSecretsRef = meta.secrets ?? [];
  }
  updatePersistCacheIncremental(
    state,
    dirtyThreads,
    deletedThreadIds,
    dirtyChars,
    deletedCharIds,
    writtenPagedIds,
    threadOrderKey,
    charOrderKey,
    metaDirty
  );
}

async function idbPutKvRaw(key: string, value: unknown): Promise<void> {
  await withFreshDbRetry(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
        tx.objectStore(IDB_STORE_NAME).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted.'));
      })
  );
}

export async function idbGetKvValue<T>(key: string): Promise<T | undefined> {
  if (!hasIndexedDB()) return undefined;
  return withDbLock('shared', () => idbGetRaw<T>(key));
}

export async function idbPutKvValue(key: string, value: unknown): Promise<void> {
  if (!hasIndexedDB()) return;
  await withDbLock('exclusive', () => idbPutKvRaw(key, value));
}

async function persistEncryptedVaultEntries(
  entries: SecretEntry[],
  passphrase: string
): Promise<EncryptedSecretVaultRecord> {
  const record = await workerEncryptSecretVault(entries, passphrase);
  await idbPutKvRaw(IDB_SECRETS_VAULT_KEY, record);
  lastPersistedSecretsRef = entries;
  return record;
}

export async function enableSecretVaultPassphrase(
  passphrase: string,
  entries: SecretEntry[]
): Promise<void> {
  await persistEncryptedVaultEntries(entries, passphrase);
  vaultEncrypted = true;
  vaultLocked = false;
  vaultSessionPassphrase = passphrase;
  notifyVaultStatus();
}

export async function unlockSecretVault(passphrase: string): Promise<SecretEntry[]> {
  const raw = await idbGetRaw<SecretVaultRecord>(IDB_SECRETS_VAULT_KEY);
  if (!isEncryptedVaultRecord(raw)) {
    vaultEncrypted = false;
    vaultLocked = false;
    vaultSessionPassphrase = null;
    notifyVaultStatus();
    return isPlainVaultRecord(raw) ? raw.entries : [];
  }
  const entries = await workerDecryptSecretVault(raw, passphrase);
  vaultEncrypted = true;
  vaultLocked = false;
  vaultSessionPassphrase = passphrase;
  lastPersistedSecretsRef = entries;
  notifyVaultStatus();
  return entries;
}

export function lockSecretVault(): void {
  if (!vaultEncrypted) return;
  vaultLocked = true;
  vaultSessionPassphrase = null;
  lastPersistedSecretsRef = null;
  notifyVaultStatus();
}

export async function disableSecretVaultPassphrase(entries: SecretEntry[]): Promise<void> {
  await idbPutKvRaw(IDB_SECRETS_VAULT_KEY, createPlainVaultRecord(entries));
  vaultEncrypted = false;
  vaultLocked = false;
  vaultSessionPassphrase = null;
  lastPersistedSecretsRef = entries;
  notifyVaultStatus();
}

export async function wipeSecretVault(): Promise<void> {
  await withFreshDbRetry(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
        tx.objectStore(IDB_STORE_NAME).delete(IDB_SECRETS_VAULT_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Vault wipe failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('Vault wipe aborted.'));
      })
  );
  vaultEncrypted = false;
  vaultLocked = false;
  vaultSessionPassphrase = null;
  lastPersistedSecretsRef = [];
  notifyVaultStatus();
}

export async function clearIndexedDBStore(): Promise<void> {
  if (!hasIndexedDB()) {
    resetPersistCache();
    return;
  }
  await withDbLock('exclusive', async () => {
    resetPersistCache();
    try {
      await withFreshDbRetry(
        (db) =>
          new Promise<void>((resolve, reject) => {
            const tx = db.transaction(
              [
                IDB_STORE_NAME,
                IDB_THREADS_STORE,
                IDB_THREAD_PAGES_STORE,
                IDB_CHARS_STORE,
                IDB_ASSETS_STORE,
              ],
              'readwrite'
            );
            const kv = tx.objectStore(IDB_STORE_NAME);
            kv.delete(STORAGE_KEY);
            kv.delete(IDB_META_KEY);
            kv.delete(IDB_SECRETS_VAULT_KEY);
            kv.delete(WHITEBOARD_STATE_KEY);
            kv.delete(WHITEBOARD_SESSIONS_KEY);
            vaultEncrypted = false;
            vaultLocked = false;
            vaultSessionPassphrase = null;
            lastPersistedSecretsRef = null;
            notifyVaultStatus();
            tx.objectStore(IDB_THREADS_STORE).clear();
            tx.objectStore(IDB_THREAD_PAGES_STORE).clear();
            tx.objectStore(IDB_CHARS_STORE).clear();
            tx.objectStore(IDB_ASSETS_STORE).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed.'));
            tx.onabort = () => reject(tx.error ?? new Error('IndexedDB delete aborted.'));
          })
      );
      broadcastDbEvent('DATA_CLEARED');
    } catch {
      // Ignore cleanup errors when IndexedDB is blocked
    }
  });
}

export interface HydrateResult {
  state: SableStoreState;
  source:
    | 'indexeddb'
    | 'migrated-localstorage'
    | 'initial'
    | 'localstorage-fallback'
    | 'error';
  corrupt?: boolean;
  errorMessage?: string;
  warnings?: string[];
}

function readLegacyLocalStorage(): { data: Partial<SableStoreState> | null; corrupt: boolean } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { data: null, corrupt: false };
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return { data: null, corrupt: true };
    return { data: parsed as Partial<SableStoreState>, corrupt: false };
  } catch {
    return { data: null, corrupt: true };
  }
}

export async function hydrateStoreFromIndexedDB(
  options?: { lazy?: boolean; readOnly?: boolean }
): Promise<HydrateResult> {
  const lazy = options?.lazy !== false;
  const readOnly = Boolean(options?.readOnly);

  if (!hasIndexedDB()) {
    resetPersistCache();
    const legacy = readLegacyLocalStorage();
    return {
      state: normalizeLoadedStoreState(legacy.data),
      source: 'localstorage-fallback',
      corrupt: legacy.corrupt,
    };
  }

  return withDbLock(readOnly ? 'shared' : 'exclusive', async () => {
    resetPersistCache();
    try {
      const snap = await readV2OrV3Snapshot(lazy, readOnly);
      if (snap) {
        let needsMetaScrub = false;
        const rawVault = await idbGetRaw<SecretVaultRecord>(IDB_SECRETS_VAULT_KEY);
        if (isEncryptedVaultRecord(rawVault)) {
          vaultEncrypted = true;
          vaultLocked = true;
          vaultSessionPassphrase = null;
          lastPersistedSecretsRef = null;
          snap.state = { ...snap.state, secrets: [] };
          notifyVaultStatus();
        } else if (isPlainVaultRecord(rawVault)) {
          vaultEncrypted = false;
          vaultLocked = false;
          vaultSessionPassphrase = null;
          snap.state = { ...snap.state, secrets: rawVault.entries };
          lastPersistedSecretsRef = rawVault.entries;
          notifyVaultStatus();
        } else {
          // One-time lossless migration from legacy meta.data.secrets into isolated vault key
          vaultEncrypted = false;
          vaultLocked = false;
          vaultSessionPassphrase = null;
          const legacySecrets = snap.state.secrets ?? [];
          lastPersistedSecretsRef = legacySecrets;
          if (!readOnly) {
            await idbPutKvRaw(IDB_SECRETS_VAULT_KEY, createPlainVaultRecord(legacySecrets));
            if (legacySecrets.length > 0) {
              needsMetaScrub = true;
            }
          }
          notifyVaultStatus();
        }
        seedPersistCache(snap.state);
        if ((snap.needsV3Upgrade || needsMetaScrub) && !readOnly) {
          // Force a single queued v3 metadata & record persistence pass in the background
          lastMetaCache = null;
          void persistStoreState(snap.state).catch(() => {});
        }
        if (!readOnly) {
          try {
            localStorage.removeItem(STORAGE_KEY);
            localStorage.setItem(IDB_MIGRATION_FLAG, '1');
          } catch {
            // Ignore localStorage cleanup errors
          }
        }
        return {
          state: snap.state,
          source: 'indexeddb',
          ...(snap.warnings.length > 0 ? { warnings: snap.warnings } : {}),
        };
      }

      const existing = await idbGetRaw<unknown>(STORAGE_KEY);
      if (existing !== undefined) {
        if (existing && typeof existing === 'object') {
          const normalized = normalizeLoadedStoreState(existing);
          if (!readOnly) {
            await writeFullV3State(normalized, true);
            try {
              localStorage.removeItem(STORAGE_KEY);
              localStorage.setItem(IDB_MIGRATION_FLAG, '1');
            } catch {
              // Ignore localStorage cleanup errors
            }
          }
          return {
            state: normalized,
            source: 'indexeddb',
          };
        }
        return {
          state: normalizeLoadedStoreState(null),
          source: 'error',
          corrupt: true,
          errorMessage: 'Stored data appeared unreadable — started safely without overwriting it.',
        };
      }

      const legacy = readLegacyLocalStorage();
      if (legacy.data) {
        const normalized = normalizeLoadedStoreState(legacy.data);
        if (!readOnly) {
          await writeFullV3State(normalized, true);
          try {
            localStorage.removeItem(STORAGE_KEY);
            localStorage.setItem(IDB_MIGRATION_FLAG, '1');
          } catch {
            // Ignore localStorage cleanup errors
          }
        }
        return {
          state: normalized,
          source: 'migrated-localstorage',
        };
      }

    if (legacy.corrupt) {
      return {
        state: normalizeLoadedStoreState(null),
        source: 'error',
        corrupt: true,
        errorMessage: 'Legacy stored data appeared unreadable — started safely without overwriting it.',
      };
    }

    const fresh = normalizeLoadedStoreState(null);
    if (!readOnly) {
      await writeFullV3State(fresh, false);
      try {
        localStorage.setItem(IDB_MIGRATION_FLAG, '1');
      } catch {
        // Ignore
      }
    }
    return {
      state: fresh,
      source: 'initial',
    };
    } catch (err) {
      console.warn('[Stable] IndexedDB hydration failed:', err);
      const classified = classifyIdbError(err);
      const legacy = readLegacyLocalStorage();
      return {
        state: normalizeLoadedStoreState(legacy.data),
        source: 'error',
        corrupt: legacy.corrupt || classified.category === 'corrupt-or-schema',
        errorMessage: classified.message,
      };
    }
  });
}

let persistQueue: Promise<unknown> = Promise.resolve();

export function whenPersistIdle(): Promise<void> {
  return persistQueue.then(
    () => undefined,
    () => undefined
  );
}

async function runPersistStoreState(
  state: SableStoreState,
  dirtyHints?: PersistDirtyHints
): Promise<'indexeddb' | 'localstorage' | 'error'> {
  if (hasIndexedDB()) {
    return withDbLock('exclusive', async () => {
      try {
        await writeIncrementalV3State(state, dirtyHints);
        return 'indexeddb';
      } catch (err) {
        closeSableDB();
        resetPersistCache();

        if (isQuotaError(err)) {
          notifyStorageError(
            'Browser storage quota is full — recent changes were not saved. Free space or export a backup in Settings → Backup & Stats.'
          );
          return 'error';
        }

        try {
          await writeIncrementalV3State(state);
          return 'indexeddb';
        } catch (retryErr) {
          closeSableDB();
          resetPersistCache();
          notifyStorageError(
            isQuotaError(retryErr)
              ? 'Browser storage quota is full — recent changes were not saved. Free space or export a backup in Settings → Backup & Stats.'
              : 'Could not save changes to browser storage. Close duplicate tabs or export a backup in Settings → Backup & Stats.'
          );
          return 'error';
        }
      }
    });
  }

  return saveStoreState(state) ? 'localstorage' : 'error';
}

export function persistStoreState(
  state: SableStoreState,
  dirtyHints?: PersistDirtyHints
): Promise<'indexeddb' | 'localstorage' | 'error'> {
  const next = persistQueue.then(
    () => runPersistStoreState(state, dirtyHints),
    () => runPersistStoreState(state, dirtyHints)
  );
  persistQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}
