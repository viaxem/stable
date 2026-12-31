import {
  BUNDLED_STARTER_MODULES,
  TACK_MODULE_MAX_BYTES,
  mergeModuleCatalogs,
  validateTackModule,
  type CachedTackModule,
  type TackModuleManifest,
} from '../core/tackModules';

const TACK_LOCKER_STORAGE_KEY = 'stable_tack_locker_v1';
const MAX_LOCKER_ENTRIES = 64;

interface StoredTackLockerPayload {
  version: 2;
  diskSynced: boolean;
  entries: CachedTackModule[];
}

function getStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function isDiskSyncedInStorage(): boolean {
  const storage = getStorage();
  if (!storage) return false;
  try {
    const raw = storage.getItem(TACK_LOCKER_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as unknown;
    return Boolean(
      parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        (parsed as Record<string, unknown>).diskSynced === true
    );
  } catch {
    return false;
  }
}

function sanitizeStoredEntries(rawEntries: unknown): CachedTackModule[] {
  if (!Array.isArray(rawEntries)) return [];
  const restored: CachedTackModule[] = [];
  for (const item of rawEntries.slice(0, MAX_LOCKER_ENTRIES)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const checked = validateTackModule(rec.manifest);
    if (!checked.ok || !checked.manifest) continue;
    const source = rec.source === 'imported' || rec.source === 'disk' ? rec.source : 'builtin';
    restored.push({
      manifest: checked.manifest,
      source,
      ...(typeof rec.filename === 'string' ? { filename: rec.filename.slice(0, 128) } : {}),
      cachedAt: typeof rec.cachedAt === 'number' ? rec.cachedAt : Date.now(),
    });
  }
  return restored;
}

export function loadTackLocker(): CachedTackModule[] {
  const storage = getStorage();
  const bundled: CachedTackModule[] = BUNDLED_STARTER_MODULES.map((manifest) => ({
    manifest,
    source: 'builtin',
    cachedAt: 0,
  }));
  if (!storage) return bundled;

  try {
    const raw = storage.getItem(TACK_LOCKER_STORAGE_KEY);
    if (!raw) return bundled;
    const parsed = JSON.parse(raw) as unknown;

    if (Array.isArray(parsed)) {
      return mergeModuleCatalogs(sanitizeStoredEntries(parsed), []);
    }

    if (parsed && typeof parsed === 'object') {
      const rec = parsed as Record<string, unknown>;
      const diskSynced = rec.diskSynced === true;
      const restored = sanitizeStoredEntries(rec.entries);
      return mergeModuleCatalogs(restored, [], { includeBuiltins: !diskSynced });
    }

    return bundled;
  } catch {
    return bundled;
  }
}

export function saveTackLocker(
  entries: readonly CachedTackModule[],
  diskSynced = isDiskSyncedInStorage()
): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const trimmed: CachedTackModule[] = entries.slice(0, MAX_LOCKER_ENTRIES).map((e) => ({
      manifest: e.manifest,
      source: e.source,
      ...(e.filename ? { filename: e.filename } : {}),
      cachedAt: e.cachedAt,
    }));
    const payload: StoredTackLockerPayload = {
      version: 2,
      diskSynced,
      entries: trimmed,
    };
    storage.setItem(TACK_LOCKER_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Quota or private browsing — keep in-memory state working cleanly.
  }
}

export interface ScanModulesResult {
  modules: CachedTackModule[];
  diskFound: number;
  skipped: number;
  backendAvailable: boolean;
  error?: string;
}

/**
 * Scans GET /api/modules on self-hosted Node/Rust servers and reconciles with the local Tack Locker.
 * Authoritative on backend success (removes packs deleted from /modules); falls back cleanly when offline.
 */
export async function scanBackendModules(
  currentLocker: readonly CachedTackModule[]
): Promise<ScanModulesResult> {
  const diskEntries: CachedTackModule[] = [];
  let skipped = 0;
  let backendAvailable = false;
  let error: string | undefined;

  try {
    const res = await fetch('/api/modules', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      backendAvailable = true;
      const payload = (await res.json()) as {
        modules?: Array<{ filename?: unknown; manifest?: unknown }>;
      };
      const items = Array.isArray(payload.modules) ? payload.modules : [];
      const now = Date.now();
      for (const item of items.slice(0, MAX_LOCKER_ENTRIES)) {
        const checked = validateTackModule(item?.manifest);
        if (!checked.ok || !checked.manifest) {
          skipped += 1;
          continue;
        }
        diskEntries.push({
          manifest: checked.manifest,
          source: 'disk',
          filename: typeof item.filename === 'string' ? item.filename.slice(0, 128) : undefined,
          cachedAt: now,
        });
      }
    } else {
      error = `Module scan unavailable (${res.status}). Using cached locker.`;
    }
  } catch {
    error = 'Backend /modules scan offline. Showing bundled and cached packs.';
  }

  const nextSynced = backendAvailable ? true : isDiskSyncedInStorage();
  const merged = mergeModuleCatalogs(currentLocker, diskEntries, {
    authoritativeDiskScan: backendAvailable,
    includeBuiltins: !nextSynced,
  });
  saveTackLocker(merged, nextSynced);
  return {
    modules: merged,
    diskFound: diskEntries.length,
    skipped,
    backendAvailable,
    ...(error ? { error } : {}),
  };
}

export async function importModuleFile(
  file: File,
  currentLocker: readonly CachedTackModule[]
): Promise<{ ok: true; modules: CachedTackModule[]; manifest: TackModuleManifest } | { ok: false; error: string }> {
  if (file.size > TACK_MODULE_MAX_BYTES) {
    return { ok: false, error: 'Module file exceeds 256 KB safety limit.' };
  }
  let parsed: unknown;
  try {
    const text = await file.text();
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Could not parse module file as valid JSON.' };
  }

  const checked = validateTackModule(parsed);
  if (!checked.ok || !checked.manifest) {
    return { ok: false, error: checked.errors[0] || 'Invalid module format.' };
  }

  const entry: CachedTackModule = {
    manifest: checked.manifest,
    source: 'imported',
    filename: file.name.slice(0, 128),
    cachedAt: Date.now(),
  };

  const withoutDup = currentLocker.filter((m) => m.manifest.id !== entry.manifest.id);
  const diskSynced = isDiskSyncedInStorage();
  const next = mergeModuleCatalogs([...withoutDup, entry], [], {
    includeBuiltins: !diskSynced,
  });
  saveTackLocker(next, diskSynced);
  return { ok: true, modules: next, manifest: checked.manifest };
}
