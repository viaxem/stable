import { useEffect, useSyncExternalStore } from 'react';
import { ASSET_REF_PREFIX } from '../core/fonts';
import { compressImageBlob, compressImageBlobWithPreset } from '../core/media';
import { sha256Bytes, type StblBinaryAsset } from '../core/stblLite';
import {
  isValidAssetId,
  validateSafeAssetMimeAndBytes,
  validateStblAssetDescriptors,
} from '../core/importValidation';
import type { CustomFontEntry, MediaCompressionPreset } from '../types/sable';
import type { SableStoreState } from './storage';
import {
  hasIndexedDB,
  idbDeleteAssets,
  idbGetAllAssets,
  idbGetAllAssetsMeta,
  idbGetAsset,
  idbPutAsset,
  isQuotaError,
  type StoredAssetKind,
} from './idbStore';

export { ASSET_REF_PREFIX };

export const MAX_UNPINNED_ASSET_URLS = 128;

const assetUrlCache = new Map<string, string>();
const assetRefCounts = new Map<string, number>();
const pinnedAssetIds = new Set<string>();
const inFlightAssetLoads = new Map<string, Promise<string>>();
const missingAssetIds = new Set<string>();
const listeners = new Set<() => void>();
let cacheVersion = 0;
let assetCacheEpoch = 0;

function touchLru(id: string): string | undefined {
  const existing = assetUrlCache.get(id);
  if (existing === undefined) return undefined;
  // Promote to MRU tail without bumping cacheVersion to avoid re-render storms.
  assetUrlCache.delete(id);
  assetUrlCache.set(id, existing);
  return existing;
}

function isProtectedAsset(id: string): boolean {
  return (assetRefCounts.get(id) ?? 0) > 0 || pinnedAssetIds.has(id);
}

function evictOverflowAssetUrls(): number {
  let unpinnedCount = 0;
  for (const id of assetUrlCache.keys()) {
    if (!isProtectedAsset(id)) unpinnedCount += 1;
  }
  if (unpinnedCount <= MAX_UNPINNED_ASSET_URLS) return 0;

  let evicted = 0;
  for (const [id, url] of assetUrlCache.entries()) {
    if (unpinnedCount <= MAX_UNPINNED_ASSET_URLS) break;
    if (isProtectedAsset(id)) continue;
    assetUrlCache.delete(id);
    unpinnedCount -= 1;
    evicted += 1;
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }
  return evicted;
}

export function retainAssetUrl(id: string): void {
  if (!id) return;
  assetRefCounts.set(id, (assetRefCounts.get(id) ?? 0) + 1);
  touchLru(id);
}

export function releaseAssetUrl(id: string): void {
  if (!id) return;
  const next = (assetRefCounts.get(id) ?? 0) - 1;
  if (next <= 0) {
    assetRefCounts.delete(id);
  } else {
    assetRefCounts.set(id, next);
  }
  evictOverflowAssetUrls();
}

export function syncPinnedFontAssetIds(fonts: CustomFontEntry[]): void {
  const nextPinned = new Set<string>();
  for (const font of fonts) {
    if (font.dataUrl && isAssetRef(font.dataUrl)) {
      const id = extractAssetId(font.dataUrl);
      if (id) nextPinned.add(id);
    }
  }
  let changed = nextPinned.size !== pinnedAssetIds.size;
  if (!changed) {
    for (const id of nextPinned) {
      if (!pinnedAssetIds.has(id)) {
        changed = true;
        break;
      }
    }
  }
  if (!changed) return;
  pinnedAssetIds.clear();
  for (const id of nextPinned) {
    pinnedAssetIds.add(id);
  }
  evictOverflowAssetUrls();
}

export function getAssetCacheStats(): {
  cachedCount: number;
  refCountedIds: number;
  pinnedCount: number;
  maxUnpinned: number;
} {
  return {
    cachedCount: assetUrlCache.size,
    refCountedIds: assetRefCounts.size,
    pinnedCount: pinnedAssetIds.size,
    maxUnpinned: MAX_UNPINNED_ASSET_URLS,
  };
}

function notifyCacheChange(): void {
  cacheVersion += 1;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeAssetCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAssetCacheVersion(): number {
  return cacheVersion;
}

export function isAssetRef(value?: string | null): boolean {
  return typeof value === 'string' && value.trim().startsWith(ASSET_REF_PREFIX);
}

export function extractAssetId(ref: string): string {
  return ref.trim().slice(ASSET_REF_PREFIX.length);
}

export function makeAssetRef(id: string): string {
  return `${ASSET_REF_PREFIX}${id}`;
}

export function registerAssetBlobUrl(id: string, blob: Blob): string {
  missingAssetIds.delete(id);
  const existing = touchLru(id);
  if (existing) return existing;
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return '';
  }
  const url = URL.createObjectURL(blob);
  assetUrlCache.set(id, url);
  evictOverflowAssetUrls();
  notifyCacheChange();
  return url;
}

/**
 * Loads a single binary asset Blob from IndexedDB on demand and creates an
 * object URL. Deduplicates concurrent requests for the same asset ID.
 */
export function requestAssetUrl(idOrRef: string): Promise<string> {
  if (!idOrRef) return Promise.resolve('');
  const id = isAssetRef(idOrRef) ? extractAssetId(idOrRef) : idOrRef;
  if (!id) return Promise.resolve('');
  const cached = touchLru(id);
  if (cached) return Promise.resolve(cached);
  if (missingAssetIds.has(id) || !hasIndexedDB()) return Promise.resolve('');

  const pending = inFlightAssetLoads.get(id);
  if (pending) return pending;

  const loadEpoch = assetCacheEpoch;
  const promise = idbGetAsset(id)
    .then((rec) => {
      if (loadEpoch !== assetCacheEpoch) return '';
      if (rec?.blob instanceof Blob) {
        return registerAssetBlobUrl(id, rec.blob);
      }
      missingAssetIds.add(id);
      return '';
    })
    .catch(() => {
      if (loadEpoch === assetCacheEpoch) {
        missingAssetIds.add(id);
      }
      return '';
    })
    .finally(() => {
      if (inFlightAssetLoads.get(id) === promise) {
        inFlightAssetLoads.delete(id);
      }
    });

  inFlightAssetLoads.set(id, promise);
  return promise;
}

export async function ensureAssetUrlsForFonts(fonts: CustomFontEntry[]): Promise<void> {
  syncPinnedFontAssetIds(fonts);
  if (!hasIndexedDB() || fonts.length === 0) return;
  const tasks: Array<Promise<string>> = [];
  for (const font of fonts) {
    if (font.dataUrl && isAssetRef(font.dataUrl)) {
      tasks.push(requestAssetUrl(font.dataUrl));
    }
  }
  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}

export function resolveAssetUrl(src?: string | null): string {
  if (!src) return '';
  if (!isAssetRef(src)) return src;
  const id = extractAssetId(src);
  return touchLru(id) ?? '';
}

export function useResolvedAssetUrl(src?: string | null): string {
  useSyncExternalStore(subscribeAssetCache, getAssetCacheVersion, getAssetCacheVersion);
  const isRef = Boolean(src && isAssetRef(src));
  const id = isRef && src ? extractAssetId(src) : '';
  const cached = id ? touchLru(id) : undefined;
  useEffect(() => {
    if (!id) return;
    retainAssetUrl(id);
    return () => {
      releaseAssetUrl(id);
    };
  }, [id]);
  useEffect(() => {
    if (!id || cached) return;
    if (!missingAssetIds.has(id) && !inFlightAssetLoads.has(id) && hasIndexedDB()) {
      void requestAssetUrl(id);
    }
  }, [id, cached]);
  if (!src) return '';
  if (!isRef) return src;
  return cached ?? '';
}

export function clearAssetCache(): void {
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    for (const url of assetUrlCache.values()) {
      URL.revokeObjectURL(url);
    }
  }
  assetCacheEpoch += 1;
  inFlightAssetLoads.clear();
  missingAssetIds.clear();
  assetRefCounts.clear();
  pinnedAssetIds.clear();
  if (assetUrlCache.size > 0) {
    assetUrlCache.clear();
    notifyCacheChange();
  }
}

export function dataUrlToBlob(dataUrl: string): { blob: Blob; mime: string } | null {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const meta = dataUrl.slice(5, commaIdx);
  const payload = dataUrl.slice(commaIdx + 1);
  const metaParts = meta
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean);
  if (metaParts.length === 0 || metaParts[metaParts.length - 1].toLowerCase() !== 'base64') {
    return null;
  }
  const mimeToken = metaParts[0];
  const mime =
    mimeToken && !mimeToken.includes('=')
      ? mimeToken.toLowerCase()
      : 'application/octet-stream';
  try {
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { blob: new Blob([bytes], { type: mime }), mime };
  } catch {
    return null;
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not convert binary asset to data URL.'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read binary asset.'));
    reader.readAsDataURL(blob);
  });
}

function fallbackHashBytes(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= bytes[i] + ((i * 31) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export async function computeAssetId(blob: Blob, kind: StoredAssetKind): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let digestHex = '';
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    try {
      const hash = await crypto.subtle.digest('SHA-256', buf);
      const hashBytes = new Uint8Array(hash);
      digestHex = Array.from(hashBytes.slice(0, 12))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      digestHex = fallbackHashBytes(bytes);
    }
  } else {
    digestHex = fallbackHashBytes(bytes);
  }
  return `${kind}_${digestHex}_${bytes.length}`;
}

export async function storeBlobAsAsset(
  blob: Blob,
  kind: StoredAssetKind,
  explicitMime?: string
): Promise<string> {
  if (!hasIndexedDB()) {
    return blobToDataUrl(blob);
  }
  const rawMime = (explicitMime || blob.type || 'application/octet-stream').toLowerCase();
  let mime = rawMime;
  if (kind === 'avatar' || kind === 'font' || kind === 'attachment') {
    const headBytes = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
    const verified = validateSafeAssetMimeAndBytes(rawMime, headBytes);
    if (!verified.ok) {
      throw new Error(verified.error);
    }
    mime = verified.mime;
  }
  const normalizedBlob = blob.type === mime ? blob : new Blob([blob], { type: mime });
  const id = await computeAssetId(normalizedBlob, kind);
  await idbPutAsset({
    id,
    blob: normalizedBlob,
    mime,
    bytes: normalizedBlob.size,
    kind,
    createdAt: Date.now(),
  });
  registerAssetBlobUrl(id, normalizedBlob);
  return makeAssetRef(id);
}

export async function storeDataUrlAsAsset(
  dataUrl: string,
  kind: StoredAssetKind
): Promise<string> {
  if (!dataUrl || isAssetRef(dataUrl)) return dataUrl;
  if (!hasIndexedDB()) return dataUrl;
  const converted = dataUrlToBlob(dataUrl);
  if (!converted) return dataUrl;
  return await storeBlobAsAsset(converted.blob, kind, converted.mime);
}

export async function warmAssetCache(): Promise<void> {
  if (!hasIndexedDB()) return;
  try {
    const records = await idbGetAllAssets();
    let added = false;
    for (const rec of records) {
      if (assetUrlCache.size >= MAX_UNPINNED_ASSET_URLS + pinnedAssetIds.size) break;
      if (!rec?.id || !(rec.blob instanceof Blob)) continue;
      if (!assetUrlCache.has(rec.id)) {
        if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          assetUrlCache.set(rec.id, URL.createObjectURL(rec.blob));
          added = true;
        }
      }
    }
    if (added) {
      evictOverflowAssetUrls();
      notifyCacheChange();
    }
  } catch {
    // Ignore warm errors; UI falls back gracefully
  }
}

export async function resolveAssetToDataUrl(src: string): Promise<string> {
  if (!src) return '';
  if (!isAssetRef(src)) return src;
  if (!hasIndexedDB()) return '';
  const id = extractAssetId(src);
  try {
    const rec = await idbGetAsset(id);
    if (!rec?.blob) return '';
    return await blobToDataUrl(rec.blob);
  } catch {
    return '';
  }
}

function collectAssetRefsDeep(
  value: unknown,
  ids: Set<string>,
  depth = 0,
  seen: WeakSet<object> = new WeakSet()
): void {
  if (!value || depth > 24) return;
  if (typeof value === 'string') {
    if (isAssetRef(value)) {
      ids.add(extractAssetId(value));
    } else if (value.includes(ASSET_REF_PREFIX)) {
      const matches = value.match(/idb-asset:\/\/[A-Za-z0-9._:-]+/g);
      if (matches) {
        for (const m of matches) ids.add(extractAssetId(m));
      }
    }
    return;
  }
  if (typeof value === 'object') {
    if (seen.has(value as object)) return;
    seen.add(value as object);
    if (Array.isArray(value)) {
      for (const item of value) collectAssetRefsDeep(item, ids, depth + 1, seen);
      return;
    }
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectAssetRefsDeep(v, ids, depth + 1, seen);
    }
  }
}

export function collectReferencedAssetIds(state: {
  characters: Array<{
    avatar?: string;
    assets?: Array<{ uri?: string }>;
    extensions?: Record<string, unknown>;
    character_book?: unknown;
  }>;
  personas: Array<{ avatar?: string }>;
  settings: { customFonts?: Array<{ dataUrl?: string }> };
  threads?: Array<{
    messages?: Array<{
      swipes?: string[];
      swipesAttachments?: Array<Array<{ assetRef?: string }> | null>;
    }>;
  }>;
  standaloneBooks?: unknown[];
}): Set<string> {
  const ids = new Set<string>();
  for (const c of state.characters) {
    if (c.avatar && isAssetRef(c.avatar)) ids.add(extractAssetId(c.avatar));
    if (Array.isArray(c.assets)) {
      for (const a of c.assets) {
        if (a?.uri && isAssetRef(a.uri)) ids.add(extractAssetId(a.uri));
      }
    }
    if (c.extensions) collectAssetRefsDeep(c.extensions, ids);
    if (c.character_book) collectAssetRefsDeep(c.character_book, ids);
  }
  for (const p of state.personas) {
    if (p.avatar && isAssetRef(p.avatar)) ids.add(extractAssetId(p.avatar));
  }
  for (const f of state.settings.customFonts ?? []) {
    if (f.dataUrl && isAssetRef(f.dataUrl)) ids.add(extractAssetId(f.dataUrl));
  }
  if (Array.isArray(state.threads)) {
    for (const t of state.threads) {
      if (Array.isArray(t.messages)) {
        for (const m of t.messages) {
          if (Array.isArray(m.swipes)) {
            for (const s of m.swipes) {
              if (typeof s === 'string' && s.includes(ASSET_REF_PREFIX)) {
                collectAssetRefsDeep(s, ids);
              }
            }
          }
          if (Array.isArray(m.swipesAttachments)) {
            for (const list of m.swipesAttachments) {
              if (!Array.isArray(list)) continue;
              for (const att of list) {
                if (att?.assetRef && isAssetRef(att.assetRef)) {
                  ids.add(extractAssetId(att.assetRef));
                }
              }
            }
          }
        }
      }
    }
  }
  if (Array.isArray(state.standaloneBooks)) {
    collectAssetRefsDeep(state.standaloneBooks, ids);
  }
  return ids;
}

/**
 * Resolves binary chat image attachments into raw base64 payloads on demand
 * strictly at prompt-send time (never stored inside message JSON).
 */
export async function resolveAttachmentsToPromptPayloads(
  attachments: Array<{ assetRef: string; mime: string; name?: string }>
): Promise<Array<{ mimeType: string; dataBase64: string; name?: string }>> {
  if (!attachments || attachments.length === 0) return [];
  const out: Array<{ mimeType: string; dataBase64: string; name?: string }> = [];
  for (const att of attachments) {
    if (!att?.assetRef) continue;
    const dataUrl = await resolveAssetToDataUrl(att.assetRef);
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) continue;
    const b64 = dataUrl.slice(commaIdx + 1).trim();
    if (!b64) continue;
    out.push({
      mimeType: att.mime || 'image/png',
      dataBase64: b64,
      ...(att.name ? { name: att.name } : {}),
    });
  }
  return out;
}

export function countInlineBase64Assets(state: SableStoreState): number {
  return inspectInlineBase64Assets(state).count;
}

export function inspectInlineBase64Assets(state: SableStoreState): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  for (const c of state.characters) {
    if (c.avatar && /^data:image\/.+;base64,/i.test(c.avatar)) {
      count += 1;
      bytes += c.avatar.length;
    }
  }
  for (const p of state.personas) {
    if (p.avatar && /^data:image\/.+;base64,/i.test(p.avatar)) {
      count += 1;
      bytes += p.avatar.length;
    }
  }
  for (const f of state.settings.customFonts ?? []) {
    if (f.dataUrl && /^data:.+;base64,/i.test(f.dataUrl)) {
      count += 1;
      bytes += f.dataUrl.length;
    }
  }
  return { count, bytes };
}

/**
 * Migrates inline Base64 avatars and custom fonts out of JSON metadata into
 * content-addressed binary Blobs in the IndexedDB `assets` store.
 */
export async function migrateInlineMediaToAssets(state: SableStoreState): Promise<{
  state: SableStoreState;
  migratedCount: number;
  savedBytesEstimate: number;
}> {
  if (!hasIndexedDB()) {
    return { state, migratedCount: 0, savedBytesEstimate: 0 };
  }

  let migratedCount = 0;
  let savedBytesEstimate = 0;
  let charsChanged = false;
  let personasChanged = false;
  let fontsChanged = false;

  const nextCharacters = [...state.characters];
  for (let i = 0; i < nextCharacters.length; i++) {
    const c = nextCharacters[i];
    if (c.avatar && /^data:image\/.+;base64,/i.test(c.avatar)) {
      try {
        const beforeLen = c.avatar.length;
        const ref = await storeDataUrlAsAsset(c.avatar, 'avatar');
        if (ref !== c.avatar) {
          nextCharacters[i] = { ...c, avatar: ref };
          migratedCount += 1;
          savedBytesEstimate += Math.max(0, Math.round(beforeLen * 0.25));
          charsChanged = true;
        }
      } catch (err) {
        if (isQuotaError(err)) break;
      }
    }
  }

  const nextPersonas = [...state.personas];
  for (let i = 0; i < nextPersonas.length; i++) {
    const p = nextPersonas[i];
    if (p.avatar && /^data:image\/.+;base64,/i.test(p.avatar)) {
      try {
        const beforeLen = p.avatar.length;
        const ref = await storeDataUrlAsAsset(p.avatar, 'avatar');
        if (ref !== p.avatar) {
          nextPersonas[i] = { ...p, avatar: ref };
          migratedCount += 1;
          savedBytesEstimate += Math.max(0, Math.round(beforeLen * 0.25));
          personasChanged = true;
        }
      } catch (err) {
        if (isQuotaError(err)) break;
      }
    }
  }

  const nextFonts = [...state.settings.customFonts];
  for (let i = 0; i < nextFonts.length; i++) {
    const f = nextFonts[i];
    if (f.dataUrl && /^data:.+;base64,/i.test(f.dataUrl)) {
      try {
        const beforeLen = f.dataUrl.length;
        const ref = await storeDataUrlAsAsset(f.dataUrl, 'font');
        if (ref !== f.dataUrl) {
          nextFonts[i] = { ...f, dataUrl: ref };
          migratedCount += 1;
          savedBytesEstimate += Math.max(0, Math.round(beforeLen * 0.25));
          fontsChanged = true;
        }
      } catch (err) {
        if (isQuotaError(err)) break;
      }
    }
  }

  if (!charsChanged && !personasChanged && !fontsChanged) {
    return { state, migratedCount: 0, savedBytesEstimate: 0 };
  }

  return {
    state: {
      ...state,
      characters: charsChanged ? nextCharacters : state.characters,
      personas: personasChanged ? nextPersonas : state.personas,
      settings: fontsChanged
        ? { ...state.settings, customFonts: nextFonts }
        : state.settings,
    },
    migratedCount,
    savedBytesEstimate,
  };
}

/**
 * Re-optimizes existing stored character and persona portraits to compact WebP binary Blobs.
 */
export async function optimizeExistingPortraits(
  state: SableStoreState,
  presetOrMaxDim: MediaCompressionPreset | number = 'preserve',
  quality = 0.82
): Promise<{
  state: SableStoreState;
  optimizedCount: number;
  freedBytes: number;
}> {
  if (!hasIndexedDB()) {
    return { state, optimizedCount: 0, freedBytes: 0 };
  }
  if (presetOrMaxDim === 'preserve') {
    return { state, optimizedCount: 0, freedBytes: 0 };
  }

  let optimizedCount = 0;
  let freedBytes = 0;
  let charsChanged = false;
  let personasChanged = false;
  const memo = new Map<string, { ref: string; saved: number }>();

  const optimizeRef = async (raw: string | undefined): Promise<{ ref: string; saved: number }> => {
    if (!raw) return { ref: '', saved: 0 };
    const cached = memo.get(raw);
    if (cached) return { ref: cached.ref, saved: 0 };

    let inputBlob: Blob | null = null;
    if (isAssetRef(raw)) {
      const rec = await idbGetAsset(extractAssetId(raw));
      if (rec?.blob) inputBlob = rec.blob;
    } else if (/^data:image\/.+;base64,/i.test(raw)) {
      inputBlob = dataUrlToBlob(raw)?.blob ?? null;
    }

    if (!inputBlob) {
      return { ref: raw, saved: 0 };
    }

    const { blob, changed } =
      typeof presetOrMaxDim === 'string'
        ? await compressImageBlobWithPreset(inputBlob, presetOrMaxDim)
        : await compressImageBlob(inputBlob, presetOrMaxDim, quality, true);
    if (!changed && isAssetRef(raw)) {
      memo.set(raw, { ref: raw, saved: 0 });
      return { ref: raw, saved: 0 };
    }

    const nextRef = await storeBlobAsAsset(blob, 'avatar', blob.type || inputBlob.type);
    const saved = Math.max(0, inputBlob.size - blob.size);
    memo.set(raw, { ref: nextRef, saved });
    return { ref: nextRef, saved };
  };

  const nextCharacters = [...state.characters];
  for (let i = 0; i < nextCharacters.length; i++) {
    const c = nextCharacters[i];
    if (!c.avatar) continue;
    try {
      const res = await optimizeRef(c.avatar);
      if (res.ref && res.ref !== c.avatar) {
        nextCharacters[i] = { ...c, avatar: res.ref };
        charsChanged = true;
        optimizedCount += 1;
        freedBytes += res.saved;
      }
    } catch {
      // Skip invalid/corrupt portraits so remaining items continue optimizing
    }
  }

  const nextPersonas = [...state.personas];
  for (let i = 0; i < nextPersonas.length; i++) {
    const p = nextPersonas[i];
    if (!p.avatar) continue;
    try {
      const res = await optimizeRef(p.avatar);
      if (res.ref && res.ref !== p.avatar) {
        nextPersonas[i] = { ...p, avatar: res.ref };
        personasChanged = true;
        optimizedCount += 1;
        freedBytes += res.saved;
      }
    } catch {
      // Skip invalid/corrupt portraits so remaining items continue optimizing
    }
  }

  if (!charsChanged && !personasChanged) {
    return { state, optimizedCount: 0, freedBytes: 0 };
  }

  return {
    state: {
      ...state,
      characters: charsChanged ? nextCharacters : state.characters,
      personas: personasChanged ? nextPersonas : state.personas,
    },
    optimizedCount,
    freedBytes,
  };
}

/**
 * Re-inlines idb-asset:// binary references back into portable Base64 data URLs
 * when exporting a `.stable.json` workspace backup so it imports anywhere.
 */
export async function hydrateStoreForExport(
  state: SableStoreState,
  options?: { includeSecrets?: boolean }
): Promise<SableStoreState> {
  const includeSecrets = Boolean(options?.includeSecrets);
  const inlineDeepRefs = async <T>(
    value: T,
    depth = 0,
    seen: WeakSet<object> = new WeakSet()
  ): Promise<T> => {
    if (!value || depth > 24) return value;
    if (typeof value === 'string') {
      if (isAssetRef(value)) {
        return (await resolveAssetToDataUrl(value)) as unknown as T;
      }
      if (value.includes(ASSET_REF_PREFIX)) {
        const matches = Array.from(new Set(value.match(/idb-asset:\/\/[A-Za-z0-9._:-]+/g) ?? []));
        let out: string = value;
        for (const m of matches) {
          const resolved = await resolveAssetToDataUrl(m);
          if (resolved) out = out.split(m).join(resolved);
        }
        return out as unknown as T;
      }
      return value;
    }
    if (typeof value !== 'object') return value;
    if (seen.has(value as object)) return value;
    seen.add(value as object);
    if (Array.isArray(value)) {
      const next = await Promise.all(value.map((item) => inlineDeepRefs(item, depth + 1, seen)));
      return next as unknown as T;
    }
    const entries = Object.entries(value as Record<string, unknown>);
    const nextObj: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      nextObj[k] = await inlineDeepRefs(v, depth + 1, seen);
    }
    return nextObj as T;
  };

  const characters = await Promise.all(
    state.characters.map(async (c) => ({
      ...c,
      avatar: c.avatar && isAssetRef(c.avatar) ? await resolveAssetToDataUrl(c.avatar) : c.avatar,
      extensions: c.extensions ? await inlineDeepRefs(c.extensions) : c.extensions,
      character_book: c.character_book ? await inlineDeepRefs(c.character_book) : c.character_book,
    }))
  );
  const personas = await Promise.all(
    state.personas.map(async (p) =>
      p.avatar && isAssetRef(p.avatar)
        ? { ...p, avatar: await resolveAssetToDataUrl(p.avatar) }
        : p
    )
  );
  const standaloneBooks = await inlineDeepRefs(state.standaloneBooks);
  const threads = await Promise.all(
    state.threads.map(async (t) => {
      if (!t.messages?.some((m) => m.swipes?.some((s) => typeof s === 'string' && s.includes(ASSET_REF_PREFIX)))) {
        return t;
      }
      return {
        ...t,
        messages: await Promise.all(
          t.messages.map(async (m) =>
            m.swipes?.some((s) => typeof s === 'string' && s.includes(ASSET_REF_PREFIX))
              ? { ...m, swipes: await inlineDeepRefs(m.swipes) }
              : m
          )
        ),
      };
    })
  );
  const customFonts = await Promise.all(
    state.settings.customFonts.map(async (f) =>
      f.dataUrl && isAssetRef(f.dataUrl)
        ? { ...f, dataUrl: await resolveAssetToDataUrl(f.dataUrl) }
        : f
    )
  );

  return {
    ...state,
    secrets: includeSecrets ? state.secrets : [],
    backendConfig: includeSecrets
      ? state.backendConfig
      : {
          ...state.backendConfig,
          geminiSecretId: '',
          llamaCpp: { ...state.backendConfig.llamaCpp, apiKey: '', secretId: '' },
          openaiCompat: { ...state.backendConfig.openaiCompat, apiKey: '', secretId: '' },
          ...(Array.isArray(state.backendConfig.connectionProfiles)
            ? {
                connectionProfiles: state.backendConfig.connectionProfiles.map((p) => ({
                  ...p,
                  geminiSecretId: '',
                  llamaCpp: { ...p.llamaCpp, apiKey: '', secretId: '' },
                  openaiCompat: { ...p.openaiCompat, apiKey: '', secretId: '' },
                })),
              }
            : {}),
        },
    characters,
    personas,
    standaloneBooks,
    threads,
    settings: {
      ...state.settings,
      customFonts,
    },
  };
}

/**
 * Fetches raw binary bytes for a single avatar/media reference (`idb-asset://` or `data:`),
 * for embedding into character `.stbl` bundles without Base64 conversion.
 */
export async function getBinaryAssetBytes(
  src?: string | null
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  if (!src) return null;
  try {
    if (isAssetRef(src)) {
      if (!hasIndexedDB()) return null;
      const rec = await idbGetAsset(extractAssetId(src));
      if (!rec?.blob) return null;
      const buf = await rec.blob.arrayBuffer();
      return {
        bytes: new Uint8Array(buf),
        mime: rec.mime || rec.blob.type || 'application/octet-stream',
      };
    }
    if (src.startsWith('data:')) {
      const converted = dataUrlToBlob(src);
      if (!converted) return null;
      const buf = await converted.blob.arrayBuffer();
      return { bytes: new Uint8Array(buf), mime: converted.mime };
    }
    if (src.startsWith('/') && !src.startsWith('//')) {
      const resp = await fetch(src);
      if (!resp.ok) return null;
      const blob = await resp.blob();
      const buf = await blob.arrayBuffer();
      return { bytes: new Uint8Array(buf), mime: blob.type || 'image/webp' };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Collects all referenced media assets (avatars + custom fonts) as raw binary
 * `StblBinaryAsset` chunks for `.stbl` workspace export (zero Base64 overhead).
 */
export async function collectBinaryAssetsForStbl(
  state: SableStoreState,
  options?: { includeSecrets?: boolean }
): Promise<{ meta: SableStoreState; assets: StblBinaryAsset[] }> {
  const includeSecrets = Boolean(options?.includeSecrets);
  const assets: StblBinaryAsset[] = [];
  const addedIds = new Set<string>();

  const packRef = async (ref: string | undefined, kind: StoredAssetKind): Promise<string> => {
    if (!ref) return '';
    if (isAssetRef(ref)) {
      const id = extractAssetId(ref);
      if (!addedIds.has(id) && hasIndexedDB()) {
        const rec = await idbGetAsset(id);
        if (rec?.blob) {
          const bytes = new Uint8Array(await rec.blob.arrayBuffer());
          const sha256 = await sha256Bytes(bytes);
          assets.push({
            id,
            mime: rec.mime || rec.blob.type || 'application/octet-stream',
            sha256,
            bytes,
          });
          addedIds.add(id);
        }
      }
      return ref;
    }
    if (/^data:[^,]*;base64,/i.test(ref)) {
      const converted = dataUrlToBlob(ref);
      if (converted) {
        const bytes = new Uint8Array(await converted.blob.arrayBuffer());
        const sha256 = await sha256Bytes(bytes);
        const id = await computeAssetId(converted.blob, kind);
        if (!addedIds.has(id)) {
          assets.push({ id, mime: converted.mime, sha256, bytes });
          addedIds.add(id);
        }
        return makeAssetRef(id);
      }
    }
    return ref;
  };

  const characters = await Promise.all(
    state.characters.map(async (c) =>
      c.avatar ? { ...c, avatar: await packRef(c.avatar, 'avatar') } : c
    )
  );
  const personas = await Promise.all(
    state.personas.map(async (p) =>
      p.avatar ? { ...p, avatar: await packRef(p.avatar, 'avatar') } : p
    )
  );
  const customFonts = await Promise.all(
    state.settings.customFonts.map(async (f) =>
      f.dataUrl ? { ...f, dataUrl: await packRef(f.dataUrl, 'font') } : f
    )
  );

  // Also pack any deep idb-asset:// refs referenced inside extensions, lorebooks, or message swipes.
  const deepRefs = collectReferencedAssetIds(state);
  for (const id of deepRefs) {
    if (!addedIds.has(id) && hasIndexedDB()) {
      const rec = await idbGetAsset(id);
      if (rec?.blob) {
        const bytes = new Uint8Array(await rec.blob.arrayBuffer());
        const sha256 = await sha256Bytes(bytes);
        assets.push({
          id,
          mime: rec.mime || rec.blob.type || 'application/octet-stream',
          sha256,
          bytes,
        });
        addedIds.add(id);
      }
    }
  }

  return {
    meta: {
      ...state,
      secrets: includeSecrets ? state.secrets : [],
      backendConfig: includeSecrets
        ? state.backendConfig
        : {
            ...state.backendConfig,
            geminiSecretId: '',
            llamaCpp: { ...state.backendConfig.llamaCpp, apiKey: '', secretId: '' },
            openaiCompat: { ...state.backendConfig.openaiCompat, apiKey: '', secretId: '' },
            ...(Array.isArray(state.backendConfig.connectionProfiles)
              ? {
                  connectionProfiles: state.backendConfig.connectionProfiles.map((p) => ({
                    ...p,
                    geminiSecretId: '',
                    llamaCpp: { ...p.llamaCpp, apiKey: '', secretId: '' },
                    openaiCompat: { ...p.openaiCompat, apiKey: '', secretId: '' },
                  })),
                }
              : {}),
          },
      characters,
      personas,
      settings: {
        ...state.settings,
        customFonts,
      },
    },
    assets,
  };
}

/**
 * Removes specific asset IDs from IndexedDB and revokes cached object URLs.
 * Used to roll back newly restored assets if an archive import fails after staging.
 */
export async function rollbackRestoredAssets(ids: string[]): Promise<void> {
  if (ids.length === 0 || !hasIndexedDB()) return;
  try {
    await idbDeleteAssets(ids);
  } catch {
    // Ignore rollback delete errors
  }
  let revoked = false;
  for (const id of ids) {
    const url = assetUrlCache.get(id);
    if (url) {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
      assetUrlCache.delete(id);
      revoked = true;
    }
  }
  if (revoked) notifyCacheChange();
}

/**
 * Validates and restores binary `ASST` chunks from an imported `.stbl` bundle straight
 * into IndexedDB (zero Base64 round-trip) and returns a map of original asset ID -> resolved ref.
 * Validates all descriptors first and rolls back newly written blobs if any write fails.
 */
export async function restoreBinaryAssetsFromStbl(
  assets: StblBinaryAsset[],
  options?: { onCreatedIds?: (ids: string[]) => void }
): Promise<Map<string, string>> {
  const check = validateStblAssetDescriptors(assets);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const map = new Map<string, string>();
  const createdIds: string[] = [];

  try {
    for (const asset of assets) {
      if (!isValidAssetId(asset.id)) {
        throw new Error(`Invalid media asset ID "${String(asset.id)}".`);
      }
      if (!asset.bytes || asset.bytes.byteLength === 0) continue;
      const verified = validateSafeAssetMimeAndBytes(asset.mime, asset.bytes);
      if (!verified.ok) {
        throw new Error(`Rejected media asset "${asset.id}": ${verified.error}`);
      }
      const safeMime = verified.mime;
      const kind: StoredAssetKind = asset.id.startsWith('font_')
        ? 'font'
        : asset.id.startsWith('avatar_')
          ? 'avatar'
          : safeMime.startsWith('font/')
            ? 'font'
            : safeMime.startsWith('image/')
              ? 'avatar'
              : 'other';
      const copy = new Uint8Array(asset.bytes);
      const computedSha = await sha256Bytes(copy);
      if (asset.sha256 && asset.sha256.byteLength > 0) {
        if (asset.sha256.byteLength !== computedSha.byteLength) {
          throw new Error(`Integrity check failed for media asset "${asset.id}" (invalid SHA-256 length).`);
        }
        let diff = 0;
        for (let i = 0; i < computedSha.byteLength; i++) {
          diff |= computedSha[i] ^ asset.sha256[i];
        }
        if (diff !== 0) {
          throw new Error(`Integrity check failed for media asset "${asset.id}" (SHA-256 mismatch).`);
        }
      }
      const blob = new Blob([copy], { type: safeMime });
      if (hasIndexedDB()) {
        let targetId = asset.id;
        const existing = await idbGetAsset(targetId);
        if (existing) {
          // On ID collision, verify existing bytes match; otherwise store under a content-derived ID.
          const existingBytes = existing.blob ? new Uint8Array(await existing.blob.arrayBuffer()) : null;
          const existingSha = existingBytes ? await sha256Bytes(existingBytes) : null;
          let same = Boolean(existingSha && existingSha.byteLength === computedSha.byteLength);
          if (same && existingSha) {
            for (let i = 0; i < computedSha.byteLength; i++) {
              if (existingSha[i] !== computedSha[i]) {
                same = false;
                break;
              }
            }
          }
          if (!same) {
            const hexPrefix = Array.from(computedSha.slice(0, 12))
              .map((b) => b.toString(16).padStart(2, '0'))
              .join('');
            targetId = `${kind}_${hexPrefix}_${copy.byteLength}`;
            const altExisting = await idbGetAsset(targetId);
            let altMatches = false;
            if (altExisting && altExisting.blob) {
              const altBytes = new Uint8Array(await altExisting.blob.arrayBuffer());
              const altSha = await sha256Bytes(altBytes);
              altMatches =
                altSha.byteLength === computedSha.byteLength &&
                altSha.every((b, idx) => b === computedSha[idx]);
            }
            if (!altMatches) {
              if (altExisting) {
                const fullHex = Array.from(computedSha)
                  .map((b) => b.toString(16).padStart(2, '0'))
                  .join('');
                targetId = `${kind}_${fullHex}_${copy.byteLength}`;
              }
              await idbPutAsset({
                id: targetId,
                blob,
                mime: safeMime,
                bytes: copy.byteLength,
                kind,
                createdAt: Date.now(),
              });
              createdIds.push(targetId);
              registerAssetBlobUrl(targetId, blob);
            }
          }
        } else {
          await idbPutAsset({
            id: targetId,
            blob,
            mime: safeMime,
            bytes: copy.byteLength,
            kind,
            createdAt: Date.now(),
          });
          createdIds.push(targetId);
          registerAssetBlobUrl(targetId, blob);
        }
        map.set(asset.id, makeAssetRef(targetId));
      } else {
        map.set(asset.id, await blobToDataUrl(blob));
      }
    }
    options?.onCreatedIds?.(createdIds);
    return map;
  } catch (err) {
    await rollbackRestoredAssets(createdIds);
    throw err;
  }
}

export async function garbageCollectUnusedAssets(
  referencedIds: Set<string>,
  minAgeMs = 0
): Promise<{ deletedCount: number; freedBytes: number }> {
  if (!hasIndexedDB()) return { deletedCount: 0, freedBytes: 0 };
  const allMeta = await idbGetAllAssetsMeta();
  const cutoff = Date.now() - minAgeMs;
  const toDelete: string[] = [];
  let freedBytes = 0;

  for (const meta of allMeta) {
    if (referencedIds.has(meta.id)) continue;
    if (minAgeMs > 0 && meta.createdAt > cutoff) continue;
    toDelete.push(meta.id);
    freedBytes += meta.bytes;
  }

  if (toDelete.length === 0) {
    return { deletedCount: 0, freedBytes: 0 };
  }

  const deletedCount = await idbDeleteAssets(toDelete);
  let revoked = false;
  for (const id of toDelete) {
    const url = assetUrlCache.get(id);
    if (url) {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
      assetUrlCache.delete(id);
      revoked = true;
    }
  }
  if (revoked) notifyCacheChange();

  return { deletedCount, freedBytes };
}

export interface BrowserStorageEstimate {
  usage: number | null;
  quota: number | null;
  persisted: boolean | null;
  persistSupported: boolean;
  assetCount: number;
  assetBytes: number;
  avatarCount: number;
  avatarBytes: number;
  fontCount: number;
  fontBytes: number;
}

export async function getBrowserStorageEstimate(): Promise<BrowserStorageEstimate> {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  const storageMgr = nav?.storage;

  let usage: number | null = null;
  let quota: number | null = null;
  let persisted: boolean | null = null;
  const persistSupported = Boolean(storageMgr && typeof storageMgr.persist === 'function');

  if (storageMgr && typeof storageMgr.estimate === 'function') {
    try {
      const est = await storageMgr.estimate();
      usage = typeof est.usage === 'number' && Number.isFinite(est.usage) ? est.usage : null;
      quota = typeof est.quota === 'number' && Number.isFinite(est.quota) ? est.quota : null;
    } catch {
      // Ignore estimate errors
    }
  }
  if (storageMgr && typeof storageMgr.persisted === 'function') {
    try {
      persisted = await storageMgr.persisted();
    } catch {
      persisted = null;
    }
  }

  let assetCount = 0;
  let assetBytes = 0;
  let avatarCount = 0;
  let avatarBytes = 0;
  let fontCount = 0;
  let fontBytes = 0;

  try {
    const metas = await idbGetAllAssetsMeta();
    assetCount = metas.length;
    for (const m of metas) {
      assetBytes += m.bytes;
      if (m.kind === 'avatar') {
        avatarCount += 1;
        avatarBytes += m.bytes;
      } else if (m.kind === 'font') {
        fontCount += 1;
        fontBytes += m.bytes;
      }
    }
  } catch {
    // Ignore asset inspection errors
  }

  return {
    usage,
    quota,
    persisted,
    persistSupported,
    assetCount,
    assetBytes,
    avatarCount,
    avatarBytes,
    fontCount,
    fontBytes,
  };
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return false;
  }
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
