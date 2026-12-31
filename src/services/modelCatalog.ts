import type { BackendConfig, BackendKind } from '../types/stable';
import {
  normalizeProviderUrl,
  type DiscoveredModelInfo,
} from '../core/providerUtils';

const CATALOG_STORAGE_KEY = 'stable.model_catalog.v1';
const CATALOG_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_CACHED_ENDPOINTS = 32;
const MAX_ENTRIES_PER_ENDPOINT = 500;

export interface CachedCatalogEntry {
  key: string;
  syncedAt: number;
  entries: DiscoveredModelInfo[];
}

type CatalogStore = Record<string, CachedCatalogEntry>;

function readCatalogStore(): CatalogStore {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(CATALOG_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as CatalogStore;
  } catch {
    return {};
  }
}

function writeCatalogStore(store: CatalogStore): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const sorted = Object.values(store)
      .sort((a, b) => (b.syncedAt || 0) - (a.syncedAt || 0))
      .slice(0, MAX_CACHED_ENDPOINTS);
    const trimmed: CatalogStore = {};
    for (const item of sorted) {
      trimmed[item.key] = item;
    }
    window.localStorage.setItem(CATALOG_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota / private mode failures gracefully
  }
}

export function buildProviderCatalogKey(backend: BackendKind, baseUrl?: string): string {
  if (backend === 'gemini') return 'gemini:v1beta';
  const cleanUrl = normalizeProviderUrl(
    baseUrl || (backend === 'anthropic' ? 'https://api.anthropic.com' : '')
  );
  return `${backend}:${cleanUrl || 'default'}`;
}

export function getProviderCatalogKeyForConfig(config: BackendConfig): string {
  if (config.activeBackend === 'gemini') return buildProviderCatalogKey('gemini');
  if (config.activeBackend === 'anthropic') {
    return buildProviderCatalogKey('anthropic', config.anthropic?.baseUrl);
  }
  if (config.activeBackend === 'llamacpp') {
    return buildProviderCatalogKey('llamacpp', config.llamaCpp.baseUrl);
  }
  return buildProviderCatalogKey('openai', config.openaiCompat.baseUrl);
}

export function getCachedModelCatalog(
  backend: BackendKind,
  baseUrl?: string
): CachedCatalogEntry | null {
  const key = buildProviderCatalogKey(backend, baseUrl);
  const store = readCatalogStore();
  const entry = store[key];
  if (!entry || !Array.isArray(entry.entries)) return null;
  return entry;
}

export function hasFreshModelCatalog(
  backend: BackendKind,
  baseUrl?: string,
  now = Date.now()
): boolean {
  const cached = getCachedModelCatalog(backend, baseUrl);
  if (!cached || cached.entries.length === 0) return false;
  return now - cached.syncedAt < CATALOG_TTL_MS;
}

export function saveCachedModelCatalog(
  backend: BackendKind,
  baseUrl: string | undefined,
  entries: ReadonlyArray<DiscoveredModelInfo>
): CachedCatalogEntry {
  const key = buildProviderCatalogKey(backend, baseUrl);
  const cleanEntries = entries
    .filter((e) => e && typeof e.id === 'string' && e.id.trim().length > 0)
    .slice(0, MAX_ENTRIES_PER_ENDPOINT)
    .map((e) => ({
      id: e.id.trim(),
      ...(e.label ? { label: e.label } : {}),
      ...(e.group ? { group: e.group } : {}),
      ...(e.contextLength ? { contextLength: e.contextLength } : {}),
      ...(e.deprecated ? { deprecated: true } : {}),
      ...(e.retired ? { retired: true } : {}),
      ...(e.thinkingSupported ? { thinkingSupported: true } : {}),
      ...(e.supportedThinkingLevels && e.supportedThinkingLevels.length > 0
        ? { supportedThinkingLevels: e.supportedThinkingLevels }
        : {}),
      ...(e.recommendedReplacement ? { recommendedReplacement: e.recommendedReplacement } : {}),
    }));
  const record: CachedCatalogEntry = {
    key,
    syncedAt: Date.now(),
    entries: cleanEntries,
  };
  const store = readCatalogStore();
  store[key] = record;
  writeCatalogStore(store);
  return record;
}
