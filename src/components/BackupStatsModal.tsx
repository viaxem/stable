import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  FileSearch,
  Gauge,
  HardDrive,
  ImageDown,
  Package,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { deferredDownload } from '../core/media';
import {
  MEDIA_COMPRESSION_PRESETS,
  MEDIA_PRESET_ORDER,
  OPTIMIZATION_TIERS,
  OPTIMIZATION_TIER_ORDER,
  getMediaPresetConfig,
  getOptimizationTierConfig,
  scanLibraryForCompaction,
  type LibraryCompactionReport,
} from '../core/mediaPresets';
import {
  isStblBuffer,
  isStblFilename,
} from '../core/stbl';
import { workerDecodeStbl, workerEncodeStbl } from '../services/workerClient';
import { normalizeLoadedStoreState, type SableStoreState } from '../services/storage';
import {
  hasPartiallyRecoveredThreads,
  idbCompactRecords,
  idbGetAllAssetsMeta,
  idbGetThreadsBatch,
} from '../services/idbStore';
import { validateBackupPayload, validateStblAssetDescriptors } from '../core/importValidation';
import { broadcastDbEvent } from '../services/crossTabSync';
import {
  collectBinaryAssetsForStbl,
  collectReferencedAssetIds,
  countInlineBase64Assets,
  formatByteSize,
  garbageCollectUnusedAssets,
  getBrowserStorageEstimate,
  hydrateStoreForExport,
  inspectInlineBase64Assets,
  migrateInlineMediaToAssets,
  optimizeExistingPortraits,
  requestPersistentStorage,
  restoreBinaryAssetsFromStbl,
  rollbackRestoredAssets,
  type BrowserStorageEstimate,
} from '../services/assetStore';
import type { MediaCompressionPreset, OptimizationTier, UserSettings } from '../types/sable';
import {
  MAX_FONT_CACHE_ENTRIES,
  MAX_MEDIA_CACHE_ENTRIES,
  MAX_OPAQUE_MEDIA_ENTRIES,
  clearAllOfflineCaches,
  clearOfflineMediaCache,
  getOfflineCacheStats,
  type OfflineCacheStats,
} from '../services/pwaMediaCache';
import { BetaLabel } from './BetaLabel';
import { SegmentedToggle } from './SegmentedToggle';
const OptimizationConfirmModal = lazy(() =>
  import('./OptimizationConfirmModal').then((m) => ({ default: m.OptimizationConfirmModal }))
);
const StblInspectorModal = lazy(() =>
  import('./StblInspectorModal').then((m) => ({ default: m.StblInspectorModal }))
);
const SyncVaultPanel = lazy(() =>
  import('./SyncVaultPanel').then((m) => ({ default: m.SyncVaultPanel }))
);

function mergeRestoredSecrets(
  existing: SableStoreState['secrets'],
  incoming: SableStoreState['secrets']
): SableStoreState['secrets'] {
  if (!incoming || incoming.length === 0) return existing;
  const byId = new Map<string, SableStoreState['secrets'][number]>();
  for (const s of existing) byId.set(s.id, s);
  for (const s of incoming) byId.set(s.id, s);
  return Array.from(byId.values());
}

interface BackupStatsModalProps {
  store: SableStoreState;
  appVersion: string;
  onImportBackup: (restored: SableStoreState) => void;
  onApplyOptimizedStore: (next: SableStoreState) => void;
  onUpdateSettings?: (patch: Partial<UserSettings>) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

async function hydrateAllLazyThreads(state: SableStoreState): Promise<SableStoreState> {
  const missingIds = state.threads.filter((t) => t._summaryOnly).map((t) => t.id);
  if (missingIds.length === 0) return state;
  const loaded = await idbGetThreadsBatch(missingIds);
  const nextThreads = state.threads.map((t) => (t._summaryOnly ? (loaded.get(t.id) ?? t) : t));
  const stillMissing = nextThreads.filter((t) => t._summaryOnly).length;
  if (stillMissing > 0) {
    throw new Error(
      `Could not load ${stillMissing} archived chat${stillMissing === 1 ? '' : 's'} — aborted safely to avoid incomplete data.`
    );
  }
  return {
    ...state,
    threads: nextThreads,
  };
}

export const BackupStatsModal: React.FC<BackupStatsModalProps> = ({
  store,
  appVersion,
  onImportBackup,
  onApplyOptimizedStore,
  onUpdateSettings,
  onNotify,
  onClose,
}) => {
  const backupInputRef = useRef<HTMLInputElement>(null);
  const [activeTab, setActiveTab] = useState<'backup' | 'sync'>('backup');
  const [optTierOpen, setOptTierOpen] = useState(false);
  const [storageEstimate, setStorageEstimate] = useState<BrowserStorageEstimate | null>(null);
  const [cacheStats, setCacheStats] = useState<OfflineCacheStats>({
    imageCount: 0,
    opaqueCount: 0,
    fontCount: 0,
    readableImageBytes: 0,
  });
  const [clearingMediaCache, setClearingMediaCache] = useState(false);
  const [storageBusy, setStorageBusy] = useState<string | null>(null);
  const [metadataBytes, setMetadataBytes] = useState<number>(0);
  const [pendingTierConfirm, setPendingTierConfirm] = useState<OptimizationTier | null>(null);
  const [compactionPreview, setCompactionPreview] = useState<LibraryCompactionReport | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [pendingExportFormat, setPendingExportFormat] = useState<'stbl' | 'json' | null>(null);
  const [includeSecretsOnExport, setIncludeSecretsOnExport] = useState(false);

  const refreshCacheStats = useCallback(async () => {
    const next = await getOfflineCacheStats();
    setCacheStats(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void getOfflineCacheStats().then((stats) => {
      if (!cancelled) setCacheStats(stats);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const activeTier: OptimizationTier = store.settings.optimizationTier ?? 'balanced';
  const activeMediaPreset: MediaCompressionPreset = store.settings.mediaCompressionPreset ?? 'preserve';
  const compressIdb = store.settings.compressIdbStorage !== false;
  const lazyHydrate = store.settings.lazyHydrateThreads !== false;
  const kvCacheLayout = store.settings.kvCacheLayout !== false;
  const kvCacheAnchorTurns = store.settings.kvCacheAnchorTurns ?? 2;
  const kvCacheStrideTurns = store.settings.kvCacheStrideTurns ?? 8;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !pendingTierConfirm &&
        !compactionPreview &&
        !inspectorOpen &&
        !pendingExportFormat
      ) {
        onClose();
      } else if (e.key === 'Escape' && pendingExportFormat) {
        setPendingExportFormat(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, pendingTierConfirm, compactionPreview, inspectorOpen, pendingExportFormat]);

  const refreshStorageEstimate = useCallback(
    async (storeOverride?: SableStoreState) => {
      const est = await getBrowserStorageEstimate();
      setStorageEstimate(est);
      const target = storeOverride ?? store;
      try {
        const seen = new WeakSet<object>();
        const estimateBytes = (value: unknown): number => {
          if (value === null || value === undefined) return 4;
          const t = typeof value;
          if (t === 'string') return (value as string).length + 2;
          if (t === 'number' || t === 'boolean') return 8;
          if (t !== 'object') return 0;
          const obj = value as object;
          if (seen.has(obj)) return 0;
          seen.add(obj);
          if (Array.isArray(obj)) {
            let sum = 2;
            for (let i = 0; i < obj.length; i++) sum += estimateBytes(obj[i]) + 1;
            return sum;
          }
          let sum = 2;
          for (const [k, v] of Object.entries(obj)) {
            if (k === 'secrets') continue;
            sum += k.length + 4 + estimateBytes(v);
          }
          return sum;
        };
        setMetadataBytes(estimateBytes(target));
      } catch {
        setMetadataBytes(0);
      }
    },
    [store]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshStorageEstimate();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [refreshStorageEstimate]);

  const inlineAssetCount = useMemo(() => countInlineBase64Assets(store), [store]);

  const workspaceStats = useMemo(() => {
    const rooms = store.threads.filter((t) => t.isGroup).length;
    const singleChats = store.threads.length - rooms;
    const totalMessages = store.threads.reduce(
      (acc, t) => acc + (t._summaryOnly ? (t.messageCount ?? 0) : t.messages.length),
      0
    );
    const totalCheckpoints = store.threads.reduce(
      (acc, t) => acc + (t.checkpoints?.length ?? 0),
      0
    );
    const totalSceneDigests = store.threads.reduce(
      (acc, t) => acc + (t.sceneDigests?.length ?? 0),
      0
    );
    return {
      characters: store.characters.length,
      singleChats,
      rooms,
      totalMessages,
      totalCheckpoints,
      totalSceneDigests,
      personas: store.personas.length,
      lorebooks: store.standaloneBooks.length,
      customFonts: store.settings.customFonts.length,
      sizeLabel: metadataBytes > 0 ? formatByteSize(metadataBytes) : '—',
    };
  }, [store, metadataBytes]);

  const applyOptimizationTier = (tier: OptimizationTier) => {
    const cfg = getOptimizationTierConfig(tier);
    const next: SableStoreState = {
      ...store,
      settings: {
        ...store.settings,
        optimizationTier: tier,
        mediaCompressionPreset: cfg.defaultMediaPreset,
        compressIdbStorage: cfg.compressIdbStorage,
        lazyHydrateThreads: cfg.lazyHydrateThreads,
      },
    };
    onApplyOptimizedStore(next);
    onNotify(`Switched optimization tier to ${cfg.label}`);
  };

  const handleSelectTier = (tier: OptimizationTier) => {
    if (tier === activeTier) return;
    const cfg = getOptimizationTierConfig(tier);
    if (cfg.requiresWarning) {
      setPendingTierConfirm(tier);
      return;
    }
    applyOptimizationTier(tier);
  };

  const handleSelectMediaPreset = (preset: MediaCompressionPreset) => {
    if (preset === activeMediaPreset) return;
    const next: SableStoreState = {
      ...store,
      settings: {
        ...store.settings,
        mediaCompressionPreset: preset,
      },
    };
    onApplyOptimizedStore(next);
    onNotify(`Media profile: ${getMediaPresetConfig(preset).label}`);
  };

  const handleToggleCompressIdb = (checked: boolean) => {
    onApplyOptimizedStore({
      ...store,
      settings: { ...store.settings, compressIdbStorage: checked },
    });
  };

  const handleToggleLazyHydrate = (checked: boolean) => {
    onApplyOptimizedStore({
      ...store,
      settings: { ...store.settings, lazyHydrateThreads: checked },
    });
  };

  const handleToggleKvCacheLayout = (checked: boolean) => {
    onApplyOptimizedStore({
      ...store,
      settings: { ...store.settings, kvCacheLayout: checked },
    });
  };

  const handleUpdateKvAnchor = (value: number) => {
    const clamped = Math.max(0, Math.min(8, Math.floor(Number.isFinite(value) ? value : 2)));
    onApplyOptimizedStore({
      ...store,
      settings: { ...store.settings, kvCacheAnchorTurns: clamped },
    });
  };

  const handleUpdateKvStride = (value: number) => {
    const clamped = Math.max(1, Math.min(32, Math.floor(Number.isFinite(value) ? value : 8)));
    onApplyOptimizedStore({
      ...store,
      settings: { ...store.settings, kvCacheStrideTurns: clamped },
    });
  };

  const handleOpenCompactionDryRun = async () => {
    setStorageBusy('scan');
    try {
      const inline = inspectInlineBase64Assets(store);
      const metas = await idbGetAllAssetsMeta();
      const refs = collectReferencedAssetIds(store);
      const avatarAssets = metas
        .filter((m) => m.kind === 'avatar' && refs.has(m.id))
        .map((m) => ({ id: m.id, bytes: m.bytes, mime: m.mime }));
      const unused = metas.filter((m) => !refs.has(m.id));
      const report = scanLibraryForCompaction({
        inlineBase64Count: inline.count,
        inlineBase64Bytes: inline.bytes,
        avatarAssets,
        unusedAssetCount: unused.length,
        unusedAssetBytes: unused.reduce((acc, m) => acc + m.bytes, 0),
        metadataBytes,
        compressIdbStorage: compressIdb,
        mediaPreset: activeMediaPreset,
      });
      setCompactionPreview(report);
    } catch {
      onNotify('Could not scan library storage.');
    } finally {
      setStorageBusy(null);
    }
  };

  const handleExecuteCompaction = async () => {
    setCompactionPreview(null);
    setStorageBusy('compact');
    try {
      let current = await hydrateAllLazyThreads(store);
      if (hasPartiallyRecoveredThreads(current.threads.map((t) => t.id))) {
        throw new Error(
          'One or more chats had missing or unreadable pages — compaction stopped safely to protect your data.'
        );
      }
      let migratedCount = 0;
      let optimizedCount = 0;
      let freedBytes = 0;

      const migrated = await migrateInlineMediaToAssets(current);
      if (migrated.migratedCount > 0) {
        current = migrated.state;
        migratedCount = migrated.migratedCount;
        freedBytes += migrated.savedBytesEstimate;
      }

      if (activeMediaPreset !== 'preserve') {
        const opt = await optimizeExistingPortraits(current, activeMediaPreset);
        if (opt.optimizedCount > 0) {
          current = opt.state;
          optimizedCount = opt.optimizedCount;
          freedBytes += opt.freedBytes;
        }
      }

      await idbCompactRecords(current);

      const refs = collectReferencedAssetIds(current);
      const gc = await garbageCollectUnusedAssets(refs, 10_000);
      freedBytes += gc.freedBytes;

      onApplyOptimizedStore(current);
      await refreshStorageEstimate(current);

      const parts: string[] = [];
      if (migratedCount > 0) parts.push(`${migratedCount} migrated`);
      if (optimizedCount > 0) parts.push(`${optimizedCount} portraits compacted`);
      if (gc.deletedCount > 0) parts.push(`${gc.deletedCount} unused removed`);
      if (parts.length > 0) {
        onNotify(`Library compacted (${parts.join(', ')}) · ~${formatByteSize(freedBytes)} saved`);
      } else {
        onNotify(
          compressIdb
            ? 'Records re-saved with deflate-raw compression.'
            : 'Library is already clean and compact.'
        );
      }
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Compaction stopped — check available storage and try again.'
      );
    } finally {
      setStorageBusy(null);
    }
  };

  const handleRequestPersist = async () => {
    setStorageBusy('persist');
    try {
      const granted = await requestPersistentStorage();
      await refreshStorageEstimate();
      onNotify(
        granted
          ? 'Persistent browser storage granted — data is protected from automatic eviction.'
          : 'Browser kept storage in best-effort mode (install as PWA or bookmark for higher trust).'
      );
    } finally {
      setStorageBusy(null);
    }
  };

  const handleMigrateInline = async () => {
    setStorageBusy('migrate');
    try {
      const fullStore = await hydrateAllLazyThreads(store);
      const res = await migrateInlineMediaToAssets(fullStore);
      if (res.migratedCount > 0) {
        onApplyOptimizedStore(res.state);
        onNotify(
          `Moved ${res.migratedCount} inline media item${res.migratedCount === 1 ? '' : 's'} to binary storage (~${formatByteSize(res.savedBytesEstimate)} saved).`
        );
        await refreshStorageEstimate(res.state);
      } else {
        onNotify('All media is already stored as compact binary Blobs.');
        await refreshStorageEstimate();
      }
    } catch {
      onNotify('Migration stopped — free space or try again.');
    } finally {
      setStorageBusy(null);
    }
  };

  const handleOptimizePortraits = async () => {
    setStorageBusy('optimize');
    try {
      if (activeMediaPreset === 'preserve') {
        onNotify('Media profile is set to Preserve Original — pick a WebP profile to compact.');
        return;
      }
      const res = await optimizeExistingPortraits(store, activeMediaPreset);
      if (res.optimizedCount > 0) {
        onApplyOptimizedStore(res.state);
        onNotify(
          `Optimized ${res.optimizedCount} portrait${res.optimizedCount === 1 ? '' : 's'} to WebP (${formatByteSize(res.freedBytes)} smaller).`
        );
        await refreshStorageEstimate(res.state);
      } else {
        onNotify('All stored portraits are already compact.');
        await refreshStorageEstimate();
      }
    } catch {
      onNotify('Portrait optimization failed — check available storage.');
    } finally {
      setStorageBusy(null);
    }
  };

  const handleCleanUnusedAssets = async () => {
    setStorageBusy('gc');
    try {
      const fullStore = await hydrateAllLazyThreads(store);
      if (hasPartiallyRecoveredThreads(fullStore.threads.map((t) => t.id))) {
        throw new Error(
          'One or more chats had missing or unreadable pages — cleanup skipped safely to protect stored media.'
        );
      }
      const refs = collectReferencedAssetIds(fullStore);
      const res = await garbageCollectUnusedAssets(refs, 10_000);
      if (res.deletedCount > 0) {
        onNotify(
          `Removed ${res.deletedCount} unused blob${res.deletedCount === 1 ? '' : 's'} (${formatByteSize(res.freedBytes)} freed).`
        );
      } else {
        onNotify('No unused media blobs found.');
      }
      await refreshStorageEstimate();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not clean unused media.');
    } finally {
      setStorageBusy(null);
    }
  };

  const packCurrentWorkspaceStbl = useCallback(
    async (options?: { includeSecrets?: boolean }): Promise<{
      bytes: Uint8Array;
      name: string;
    }> => {
      const fullStore = await hydrateAllLazyThreads(store);
      const { meta, assets } = await collectBinaryAssetsForStbl(fullStore, options);
      const snapshot = {
        ...meta,
        exportedAt: new Date().toISOString(),
        version: appVersion.replace(/^v/, ''),
      };
      const bytes = await workerEncodeStbl({
        kind: 'workspace',
        tier: activeTier,
        meta: snapshot,
        assets,
        compress: activeTier !== 'portable',
        packDomainChunks: true,
      });
      const stamp = new Date().toISOString().slice(0, 10);
      return {
        bytes,
        name: `stable-backup-${stamp}.stbl`,
      };
    },
    [store, appVersion, activeTier]
  );

  const handleExportStbl = async (includeSecrets = false) => {
    setStorageBusy('export-stbl');
    try {
      const { bytes, name } = await packCurrentWorkspaceStbl({ includeSecrets });
      deferredDownload(
        name,
        new Uint8Array(bytes),
        'application/octet-stream'
      );
      onNotify(
        `Exported .stbl backup (${formatByteSize(bytes.byteLength)}, ${
          includeSecrets ? `${store.secrets.length} API key${store.secrets.length === 1 ? '' : 's'} included` : 'secrets excluded'
        })`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Binary .stbl export failed.');
    } finally {
      setStorageBusy(null);
    }
  };

  const handleExportBackup = async (includeSecrets = false) => {
    setStorageBusy('export');
    try {
      const fullStore = await hydrateAllLazyThreads(store);
      const hydrated = await hydrateStoreForExport(fullStore, { includeSecrets });
      const safeSnapshot = {
        ...hydrated,
        exportedAt: new Date().toISOString(),
        version: appVersion.replace(/^v/, ''),
      };
      const stamp = new Date().toISOString().slice(0, 10);
      deferredDownload(
        `stable-backup-${stamp}.stable.json`,
        JSON.stringify(safeSnapshot, null, 2),
        'application/json'
      );
      onNotify(
        `Exported portable workspace backup (${
          includeSecrets ? `${store.secrets.length} API key${store.secrets.length === 1 ? '' : 's'} included` : 'API secrets excluded'
        })`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Backup export failed.');
    } finally {
      setStorageBusy(null);
    }
  };

  const openExportPrompt = (format: 'stbl' | 'json') => {
    setIncludeSecretsOnExport(false);
    setPendingExportFormat(format);
  };

  const confirmPendingExport = () => {
    const fmt = pendingExportFormat;
    const include = includeSecretsOnExport;
    setPendingExportFormat(null);
    if (!fmt) return;
    if (fmt === 'stbl') void handleExportStbl(include);
    else void handleExportBackup(include);
  };

  const restoreStblBytes = async (
    bytes: Uint8Array,
    options?: { recoverPartial?: boolean }
  ) => {
    if (!isStblBuffer(bytes)) {
      throw new Error('Selected .stbl file has an invalid header.');
    }
    const decoded = await workerDecodeStbl<Partial<SableStoreState>>(bytes, {
      expectedKind: 'workspace',
      recoverPartial: options?.recoverPartial,
    });
    const metaCheck = validateBackupPayload(decoded.meta);
    if (!metaCheck.ok) {
      throw new Error(metaCheck.error);
    }
    const assetCheck = validateStblAssetDescriptors(decoded.assets);
    if (!assetCheck.ok) {
      throw new Error(assetCheck.error);
    }
    const normalized = normalizeLoadedStoreState(metaCheck.data as Partial<SableStoreState>);
    const createdAssetIds: string[] = [];
    try {
      const assetMap = await restoreBinaryAssetsFromStbl(decoded.assets, {
        onCreatedIds: (ids) => createdAssetIds.push(...ids),
      });
      const remapRef = (val?: string) => {
        if (!val) return '';
        if (val.startsWith('idb-asset://')) {
          const id = val.slice('idb-asset://'.length);
          return assetMap.get(id) ?? val;
        }
        return val;
      };
      const remapDeepRefs = <T,>(value: T, depth = 0): T => {
        if (!value || depth > 24) return value;
        if (typeof value === 'string') {
          if (value.startsWith('idb-asset://')) return remapRef(value) as unknown as T;
          if (value.includes('idb-asset://')) {
            return value.replace(/idb-asset:\/\/[A-Za-z0-9._:-]+/g, (m) => remapRef(m)) as unknown as T;
          }
          return value;
        }
        if (Array.isArray(value)) {
          return value.map((item) => remapDeepRefs(item, depth + 1)) as unknown as T;
        }
        if (typeof value === 'object') {
          const proto = Object.getPrototypeOf(value);
          if (proto !== Object.prototype && proto !== null) return value;
          const out: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
            if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
            out[k] = remapDeepRefs(v, depth + 1);
          }
          return out as T;
        }
        return value;
      };
      const restored: SableStoreState = {
        ...normalized,
        characters: normalized.characters.map((c) => remapDeepRefs(c)),
        personas: normalized.personas.map((p) => remapDeepRefs(p)),
        standaloneBooks: remapDeepRefs(normalized.standaloneBooks),
        threads: normalized.threads.map((t) => {
          const hasSwipeRef = t.messages?.some((m) =>
            m.swipes?.some((s) => typeof s === 'string' && s.includes('idb-asset://'))
          );
          const containsAssetRef = (val: unknown, depth = 0): boolean => {
            if (depth > 8 || val === null || val === undefined) return false;
            if (typeof val === 'string') return val.includes('idb-asset://');
            if (Array.isArray(val)) return val.some((item) => containsAssetRef(item, depth + 1));
            if (typeof val === 'object') {
              for (const v of Object.values(val as Record<string, unknown>)) {
                if (containsAssetRef(v, depth + 1)) return true;
              }
            }
            return false;
          };
          const hasOverrideRef = Boolean(
            t.characterOverrides && containsAssetRef(t.characterOverrides)
          );
          const hasDigestRef = Boolean(
            t.sceneDigests?.some((d) => typeof d.text === 'string' && d.text.includes('idb-asset://'))
          );
          const hasSummaryRef = Boolean(t.memorySummary && t.memorySummary.includes('idb-asset://'));
          if (!hasSwipeRef && !hasOverrideRef && !hasDigestRef && !hasSummaryRef) return t;
          return {
            ...t,
            ...(hasSummaryRef ? { memorySummary: remapDeepRefs(t.memorySummary) } : {}),
            ...(hasOverrideRef ? { characterOverrides: remapDeepRefs(t.characterOverrides) } : {}),
            ...(hasDigestRef ? { sceneDigests: remapDeepRefs(t.sceneDigests) } : {}),
            ...(hasSwipeRef
              ? {
                  messages: t.messages.map((m) =>
                    m.swipes?.some((s) => typeof s === 'string' && s.includes('idb-asset://'))
                      ? { ...m, swipes: remapDeepRefs(m.swipes) }
                      : m
                  ),
                }
              : {}),
          };
        }),
        settings: {
          ...normalized.settings,
          customFonts: normalized.settings.customFonts.map((f) => ({
            ...f,
            dataUrl: remapRef(f.dataUrl),
          })),
        },
        secrets: mergeRestoredSecrets(store.secrets, normalized.secrets),
      };
      onImportBackup(restored);
      broadcastDbEvent('DATA_IMPORTED');
      const skipped = decoded.corruptChunks?.length ?? 0;
      const suffix = skipped > 0 ? `, skipped ${skipped} corrupt chunk${skipped === 1 ? '' : 's'}` : '';
      const secretNote =
        normalized.secrets.length > 0
          ? `, merged ${normalized.secrets.length} API key${normalized.secrets.length === 1 ? '' : 's'}`
          : '';
      onNotify(
        `Restored .stbl backup (${restored.characters.length} chars, ${restored.threads.length} chats, ${decoded.assets.length} media${secretNote}${suffix})`
      );
    } catch (restoreErr) {
      await rollbackRestoredAssets(createdAssetIds);
      throw restoreErr;
    }
  };

  const handleImportBackupFile = async (file: File) => {
    const MAX_BACKUP_BYTES = 128 * 1024 * 1024;
    if (file.size > MAX_BACKUP_BYTES) {
      onNotify('Backup file exceeds the 128 MB safety limit.');
      return;
    }
    setStorageBusy('import');
    try {
      if (isStblFilename(file.name)) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await restoreStblBytes(bytes);
        return;
      }

      const raw = await file.text();
      const parsed: unknown = JSON.parse(raw);
      const jsonCheck = validateBackupPayload(parsed);
      if (!jsonCheck.ok) {
        throw new Error(jsonCheck.error);
      }
      const normalized = normalizeLoadedStoreState(jsonCheck.data as Partial<SableStoreState>);
      onImportBackup({
        ...normalized,
        secrets: mergeRestoredSecrets(store.secrets, normalized.secrets),
      });
      broadcastDbEvent('DATA_IMPORTED');
      const secretNote =
        normalized.secrets.length > 0
          ? `, merged ${normalized.secrets.length} API key${normalized.secrets.length === 1 ? '' : 's'}`
          : '';
      onNotify(
        `Restored backup (${normalized.characters.length} chars, ${normalized.threads.length} chats${secretNote})`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Invalid backup file.');
    } finally {
      setStorageBusy(null);
    }
  };

  const usage = storageEstimate?.usage ?? null;
  const quota = storageEstimate?.quota ?? null;
  const pct =
    usage !== null && quota !== null && quota > 0
      ? Math.min(100, Math.max(0.5, (usage / quota) * 100))
      : null;
  const isHigh = pct !== null && pct >= 80;
  const activePresetCfg = getMediaPresetConfig(activeMediaPreset);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-stats-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="stable-modal-panel w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[var(--bg-active)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent)] shrink-0">
              <Database className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="backup-stats-modal-title"
                className="font-display text-lg font-semibold text-[var(--text-primary)]"
              >
                Compression &amp; Storage Hub
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Tune optimization tiers, compact portraits, and export/restore .stbl or portable backups.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Compression and Storage Hub"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs: Backup | Sync */}
        <div
          role="tablist"
          aria-label="Backup and sync sections"
          className="flex items-center gap-1 px-5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/60 shrink-0"
        >
          {(
            [
              { id: 'backup', label: 'Backup', icon: <Database className="w-3.5 h-3.5" /> },
              { id: 'sync', label: 'Sync', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`backup-modal-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 bg-[var(--bg-app)]">
          {activeTab === 'sync' ? (
            <Suspense fallback={null}>
              <SyncVaultPanel
                embedded
                store={store}
                settings={store.settings}
                onUpdateSettings={(patch) => {
                  if (onUpdateSettings) {
                    onUpdateSettings(patch);
                  } else {
                    onApplyOptimizedStore({
                      ...store,
                      settings: { ...store.settings, ...patch },
                    });
                  }
                }}
                onApplyMergedStore={onImportBackup}
                onNotify={onNotify}
              />
            </Suspense>
          ) : (
          <>
          {/* Optimization Tier Cards (collapsed by default) */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
            <button
              type="button"
              data-testid="toggle-optimization-tier"
              aria-expanded={optTierOpen}
              onClick={() => setOptTierOpen((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-hover)] transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Gauge className="w-4 h-4 text-[var(--accent)] shrink-0" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                      Optimization Tier
                    </h3>
                    <span className="font-mono text-[10px] text-[var(--accent)]">
                      {OPTIMIZATION_TIERS[activeTier].label}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] truncate">
                    Controls default media fidelity, IndexedDB compression, and lazy loading.
                  </p>
                </div>
              </div>
              {optTierOpen ? (
                <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              ) : (
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              )}
            </button>

            {optTierOpen && (
            <div className="px-4 pb-4 pt-3 border-t border-[var(--border-subtle)] space-y-3">

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {OPTIMIZATION_TIER_ORDER.map((tierId) => {
                const cfg = OPTIMIZATION_TIERS[tierId];
                const selected = activeTier === tierId;
                return (
                  <button
                    key={tierId}
                    type="button"
                    data-testid={`opt-tier-${tierId}`}
                    aria-pressed={selected}
                    onClick={() => handleSelectTier(tierId)}
                    className={`rounded-xl border p-3 text-left transition-colors flex flex-col gap-1 ${
                      selected
                        ? tierId === 'ultra'
                          ? 'border-amber-400/80 bg-amber-500/10'
                          : 'border-[var(--accent)] bg-[var(--bg-active)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                        {tierId === 'ultra' && (
                          <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
                        )}
                        {cfg.label}
                      </span>
                      {selected && <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />}
                    </div>
                    <p className="text-[10px] leading-snug text-[var(--text-muted)]">
                      {cfg.tagline}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-0.5">
              <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-[11px] cursor-pointer">
                <span className="text-[var(--text-secondary)]">Compress IndexedDB</span>
                <SegmentedToggle
                  ariaLabel="Compress IndexedDB"
                  checked={compressIdb}
                  onChange={handleToggleCompressIdb}
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-[11px] cursor-pointer">
                <span className="text-[var(--text-secondary)]">Lazy-load chats</span>
                <SegmentedToggle
                  ariaLabel="Lazy-load chats"
                  checked={lazyHydrate}
                  onChange={handleToggleLazyHydrate}
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-[11px] cursor-pointer">
                <span className="text-[var(--text-secondary)] inline-flex items-center gap-1 min-w-0">
                  <span className="truncate">KV-cache order</span>
                  <BetaLabel title="Experimental Stable KV-cache-friendly prompt ordering." />
                </span>
                <SegmentedToggle
                  testId="toggle-kv-cache-layout"
                  ariaLabel="KV-cache order"
                  checked={kvCacheLayout}
                  onChange={handleToggleKvCacheLayout}
                />
              </label>
            </div>
            {kvCacheLayout && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-[11px]">
                  <span className="text-[var(--text-secondary)]">
                    Anchor sink turns <span className="text-[var(--text-muted)]">(0–8)</span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={8}
                    data-testid="kv-anchor-turns-input"
                    value={kvCacheAnchorTurns}
                    onChange={(e) => handleUpdateKvAnchor(Number(e.target.value))}
                    className="w-16 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-right font-mono-tabular text-[11px] text-[var(--text-primary)]"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-[11px]">
                  <span className="text-[var(--text-secondary)]">
                    Eviction stride block <span className="text-[var(--text-muted)]">(1–32)</span>
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={32}
                    data-testid="kv-stride-turns-input"
                    value={kvCacheStrideTurns}
                    onChange={(e) => handleUpdateKvStride(Number(e.target.value))}
                    className="w-16 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-right font-mono-tabular text-[11px] text-[var(--text-primary)]"
                  />
                </label>
              </div>
            )}
            </div>
            )}
          </div>

          {/* Media Compression Profile */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ImageDown className="w-4 h-4 text-[var(--accent)] shrink-0" />
                <div>
                  <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                    Media Compression Profile
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {activePresetCfg.summary}
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="compact-library-btn"
                disabled={storageBusy !== null}
                onClick={() => void handleOpenCompactionDryRun()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[11px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {storageBusy === 'compact'
                  ? 'Compacting...'
                  : storageBusy === 'scan'
                    ? 'Scanning...'
                    : 'Compact Existing Library Now'}
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {MEDIA_PRESET_ORDER.map((presetId) => {
                const p = MEDIA_COMPRESSION_PRESETS[presetId];
                const selected = activeMediaPreset === presetId;
                return (
                  <button
                    key={presetId}
                    type="button"
                    data-testid={`media-preset-${presetId}`}
                    aria-pressed={selected}
                    onClick={() => handleSelectMediaPreset(presetId)}
                    className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      selected
                        ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="text-[11px] font-semibold truncate">{p.shortLabel}</div>
                    <div className="text-[10px] text-[var(--text-muted)] font-mono-tabular">
                      {p.preserve ? 'Original' : `${p.maxDim}px · q${Math.round(p.quality * 100)}`}
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="text-[10px] text-[var(--text-muted)]">
              Trade-off: {activePresetCfg.tradeoff}
            </p>
          </div>

          {/* Full Workspace Backup */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3.5">
            <div>
              <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Full Workspace Backup
              </h3>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                Export as a compact binary <strong>.stbl</strong> container <BetaLabel title="Stable's custom binary container format." />{' '}
                (raw media + CRC-32 checksum) or a portable <strong>.stable.json</strong> snapshot.
                You&apos;ll be asked whether to include API keys before downloading.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                data-testid="export-stbl-btn"
                disabled={storageBusy !== null}
                onClick={() => openExportPrompt('stbl')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors"
              >
                <Package className="w-3.5 h-3.5" />
                {storageBusy === 'export-stbl' ? 'Packing...' : 'Export .stbl'}
              </button>
              <button
                type="button"
                data-testid="export-backup-btn"
                disabled={storageBusy !== null}
                onClick={() => openExportPrompt('json')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-60 transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[var(--accent)]" />
                {storageBusy === 'export' ? 'Preparing...' : 'Export .stable.json'}
              </button>
              <button
                type="button"
                data-testid="restore-backup-btn"
                disabled={storageBusy !== null}
                onClick={() => backupInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-60 transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-[var(--accent)]" />
                {storageBusy === 'import' ? 'Restoring...' : 'Restore Backup'}
              </button>
              <button
                type="button"
                data-testid="inspect-stbl-btn"
                disabled={storageBusy !== null}
                onClick={() => setInspectorOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-60 transition-colors"
              >
                <FileSearch className="w-3.5 h-3.5 text-[var(--accent)]" />
                Inspect .stbl
              </button>
              <input
                ref={backupInputRef}
                type="file"
                accept=".stbl,.json,.stable.json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImportBackupFile(f);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          {/* Browser Storage Quota & Binary Blob Optimizer */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-[var(--accent)] shrink-0" />
                <div>
                  <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                    Browser Storage Health
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Avatars and custom fonts are deduplicated as binary Blobs outside JSON metadata.
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[10px] font-medium text-[var(--text-secondary)]">
                <ShieldCheck
                  className={`w-3 h-3 ${storageEstimate?.persisted ? 'text-emerald-400' : 'text-[var(--text-muted)]'}`}
                />
                {storageEstimate?.persisted ? 'Protected (Persistent)' : 'Best-Effort'}
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-muted)]">Origin quota usage</span>
                <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                  {usage !== null && quota !== null
                    ? `${formatByteSize(usage)} / ${formatByteSize(quota)} (${pct?.toFixed(1)}%)`
                    : 'Unavailable in this browser'}
                </span>
              </div>
              {pct !== null && (
                <div className="h-2 w-full rounded-full bg-[var(--bg-input)] overflow-hidden border border-[var(--border-subtle)]">
                  <div
                    className={`h-full transition-all ${isHigh ? 'bg-amber-400' : 'bg-[var(--accent)]'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {[
                ['Text & Metadata', workspaceStats.sizeLabel],
                [
                  'Binary Avatars',
                  storageEstimate
                    ? `${storageEstimate.avatarCount} · ${formatByteSize(storageEstimate.avatarBytes)}`
                    : '—',
                ],
                [
                  'Binary Fonts',
                  storageEstimate
                    ? `${storageEstimate.fontCount} · ${formatByteSize(storageEstimate.fontBytes)}`
                    : '—',
                ],
                [
                  'Total Media Blobs',
                  storageEstimate
                    ? `${storageEstimate.assetCount} · ${formatByteSize(storageEstimate.assetBytes)}`
                    : '—',
                ],
              ].map(([label, val]) => (
                <div
                  key={String(label)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2"
                >
                  <div className="text-[10px] text-[var(--text-muted)]">{label}</div>
                  <div className="font-mono-tabular text-xs font-semibold text-[var(--text-primary)] mt-0.5 truncate">
                    {val}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {storageEstimate?.persistSupported && !storageEstimate.persisted && (
                <button
                  type="button"
                  disabled={storageBusy !== null}
                  onClick={() => void handleRequestPersist()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-60 transition-colors"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent)]" />
                  {storageBusy === 'persist' ? 'Requesting...' : 'Request Persistent Storage'}
                </button>
              )}
              {inlineAssetCount > 0 && (
                <button
                  type="button"
                  disabled={storageBusy !== null}
                  onClick={() => void handleMigrateInline()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-60 transition-colors"
                >
                  <Database className="w-3.5 h-3.5 text-[var(--accent)]" />
                  {storageBusy === 'migrate'
                    ? 'Migrating...'
                    : `Move ${inlineAssetCount} Inline Item${inlineAssetCount === 1 ? '' : 's'} to Blobs`}
                </button>
              )}
              <button
                type="button"
                disabled={storageBusy !== null}
                onClick={() => void handleOptimizePortraits()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-60 transition-colors"
              >
                <ImageDown className="w-3.5 h-3.5 text-[var(--accent)]" />
                {storageBusy === 'optimize' ? 'Optimizing...' : 'Optimize Portraits (WebP)'}
              </button>
              <button
                type="button"
                disabled={storageBusy !== null}
                onClick={() => void handleCleanUnusedAssets()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-60 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {storageBusy === 'gc' ? 'Cleaning...' : 'Clean Unused Media'}
              </button>
            </div>

            {/* Merged Offline Media & Font Cache */}
            <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
              {onUpdateSettings && (
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[var(--text-primary)]">
                      Cache viewed external images offline
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Keep viewed external images in a bounded LRU offline cache when allowed.
                    </p>
                  </div>
                  <SegmentedToggle
                    checked={Boolean(store.settings.cacheExternalImagesOffline)}
                    onChange={(checked) =>
                      onUpdateSettings({ cacheExternalImagesOffline: checked })
                    }
                    ariaLabel="Cache viewed external images offline"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-medium text-[var(--text-primary)]">
                  Offline Cache
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Images: {cacheStats.imageCount} / {MAX_MEDIA_CACHE_ENTRIES}
                  {cacheStats.readableImageBytes > 0
                    ? ` (${formatByteSize(cacheStats.readableImageBytes)})`
                    : ''}
                  {cacheStats.opaqueCount > 0
                    ? ` · ${cacheStats.opaqueCount} no-CORS (capped at ${MAX_OPAQUE_MEDIA_ENTRIES})`
                    : ''}
                  {' · '}
                  Fonts: {cacheStats.fontCount} / {MAX_FONT_CACHE_ENTRIES}. Does not touch your characters or chats.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="clear-image-cache-bottom-btn"
                  disabled={clearingMediaCache}
                  onClick={async () => {
                    setClearingMediaCache(true);
                    try {
                      const cleared = await clearOfflineMediaCache();
                      await refreshCacheStats();
                      onNotify(
                        cleared > 0
                          ? `Cleared ${cleared} cached ${cleared === 1 ? 'image' : 'images'}`
                          : 'External image cache is already empty'
                      );
                    } finally {
                      setClearingMediaCache(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear Images
                </button>
                <button
                  type="button"
                  data-testid="clear-all-cache-btn"
                  disabled={clearingMediaCache}
                  onClick={async () => {
                    setClearingMediaCache(true);
                    try {
                      const cleared = await clearAllOfflineCaches();
                      await refreshCacheStats();
                      const total = cleared.images + cleared.fonts;
                      onNotify(
                        total > 0
                          ? `Cleared ${cleared.images} cached ${cleared.images === 1 ? 'image' : 'images'} and ${cleared.fonts} font ${cleared.fonts === 1 ? 'entry' : 'entries'}`
                          : 'Offline caches are already empty'
                      );
                    } finally {
                      setClearingMediaCache(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Clear All Caches
                </button>
              </div>
              </div>
            </div>
          </div>

          {/* Workspace Storage Inspector */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Workspace Storage Inspector
              </h3>
              <span className="font-mono-tabular text-xs font-semibold text-[var(--accent)]">
                {workspaceStats.sizeLabel}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {[
                ['Characters', workspaceStats.characters],
                ['Single Chats', workspaceStats.singleChats],
                ['Rooms', workspaceStats.rooms],
                ['Messages', workspaceStats.totalMessages],
                ['Checkpoints', workspaceStats.totalCheckpoints],
                ['Scene Digests', workspaceStats.totalSceneDigests],
                ['Personas', workspaceStats.personas],
                ['Lorebooks', workspaceStats.lorebooks],
                ['Custom Fonts', workspaceStats.customFonts],
              ].map(([label, val]) => (
                <div
                  key={String(label)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2"
                >
                  <div className="text-[10px] text-[var(--text-muted)]">{label}</div>
                  <div className="font-mono-tabular text-sm font-semibold text-[var(--text-primary)] mt-0.5">
                    {val}
                  </div>
                </div>
              ))}
            </div>
          </div>
          </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-4 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
          >
            Done
          </button>
        </div>
      </div>

      {pendingTierConfirm && (
        <Suspense fallback={null}>
          <OptimizationConfirmModal
            mode="tier"
            tier={pendingTierConfirm}
            onCancel={() => setPendingTierConfirm(null)}
            onConfirm={() => {
              const tier = pendingTierConfirm;
              setPendingTierConfirm(null);
              applyOptimizationTier(tier);
            }}
          />
        </Suspense>
      )}

      {compactionPreview && (
        <Suspense fallback={null}>
          <OptimizationConfirmModal
            mode="compact"
            report={compactionPreview}
            onCancel={() => setCompactionPreview(null)}
            onConfirm={() => void handleExecuteCompaction()}
          />
        </Suspense>
      )}

      {pendingExportFormat && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="export-secrets-prompt-title"
          onClick={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) setPendingExportFormat(null);
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="stable-modal-panel w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4"
          >
            <div className="space-y-1">
              <h3
                id="export-secrets-prompt-title"
                className="font-display text-base font-semibold text-[var(--text-primary)]"
              >
                Export {pendingExportFormat === 'stbl' ? '.stbl Backup' : '.stable.json Backup'}
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                Choose whether to include your saved API keys and connection secret links in this backup file.
              </p>
            </div>

            <label className="flex items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 cursor-pointer hover:border-[var(--border-strong)] transition-colors">
              <SegmentedToggle
                testId="export-include-secrets-checkbox"
                ariaLabel="Include saved API keys and secret links"
                checked={includeSecretsOnExport}
                onChange={setIncludeSecretsOnExport}
              />
              <span className="text-xs space-y-0.5">
                <span className="block font-medium text-[var(--text-primary)]">
                  Include API keys &amp; secrets{' '}
                  <span className="font-mono-tabular text-[var(--text-muted)] font-normal">
                    ({store.secrets.length} saved)
                  </span>
                </span>
                <span className="block text-[11px] text-[var(--text-muted)]">
                  Off by default so backups are safe to share or archive.
                </span>
              </span>
            </label>

            {includeSecretsOnExport && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-400/50 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                <span>
                  API keys will be stored in plain text inside this file. Keep it private and avoid sharing it.
                </span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingExportFormat(null)}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="export-confirm-btn"
                onClick={confirmPendingExport}
                className="rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
              >
                Export Backup
              </button>
            </div>
          </div>
        </div>
      )}

      {inspectorOpen && (
        <Suspense fallback={null}>
          <StblInspectorModal
            onClose={() => setInspectorOpen(false)}
            onPackLiveWorkspace={() => packCurrentWorkspaceStbl({ includeSecrets: false })}
            onRecoverWorkspaceBlob={async (blob) => {
              const bytes = new Uint8Array(await blob.arrayBuffer());
              await restoreStblBytes(bytes, { recoverPartial: true });
              setInspectorOpen(false);
            }}
            onNotify={onNotify}
          />
        </Suspense>
      )}
    </div>
  );
};
