import React, { useRef, useState } from 'react';
import {
  CloudDownload,
  CloudUpload,
  Download,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { SyncTombstones, UserSettings } from '../types/stable';
import type { SableStoreState } from '../services/storage';
import { BetaLabel } from './BetaLabel';
import { SegmentedToggle } from './SegmentedToggle';
import { GLOBAL_DEFAULT_BOOK_ID } from '../core/lorebookLite';
import type { FullWorkspaceLike } from '../core/stblDelta';
import {
  exportDeltaStblFile,
  fetchVaultStatus,
  importDeltaStblFile,
  pullEncryptedVaultSync,
  pushEncryptedVaultSync,
  type VaultSyncStatus,
} from '../services/syncService';
import {
  MIN_NEW_SYNC_PASSPHRASE_LENGTH,
  ensureSyncDeviceId,
} from '../core/stblDelta';

function mergeSyncTombstones(
  local?: SyncTombstones,
  incoming?: SyncTombstones
): SyncTombstones | undefined {
  if (!local && !incoming) return undefined;
  const mergeBucket = (
    a?: Record<string, number>,
    b?: Record<string, number>
  ): Record<string, number> | undefined => {
    if (!a && !b) return undefined;
    const merged: Record<string, number> = { ...(a ?? {}) };
    for (const [k, v] of Object.entries(b ?? {})) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        merged[k] = Math.max(merged[k] ?? 0, v);
      }
    }
    return Object.keys(merged).length > 0 ? merged : undefined;
  };
  const threads = mergeBucket(local?.threads, incoming?.threads);
  const characters = mergeBucket(local?.characters, incoming?.characters);
  const lorebooks = mergeBucket(local?.lorebooks, incoming?.lorebooks);
  const personas = mergeBucket(local?.personas, incoming?.personas);
  const presets = mergeBucket(local?.presets, incoming?.presets);
  if (!threads && !characters && !lorebooks && !personas && !presets) return undefined;
  return {
    ...(threads ? { threads } : {}),
    ...(characters ? { characters } : {}),
    ...(lorebooks ? { lorebooks } : {}),
    ...(personas ? { personas } : {}),
    ...(presets ? { presets } : {}),
  };
}

interface SyncVaultPanelProps {
  store: SableStoreState;
  settings: UserSettings;
  onToggleEnabled?: (enabled: boolean) => void;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onApplyMergedStore: (next: SableStoreState) => void;
  onNotify: (msg: string) => void;
  embedded?: boolean;
}

function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function downloadBinary(bytes: Uint8Array, filename: string): void {
  const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Cross-device sync panel supporting both:
 * 1) Standalone delta `.stbl` / encrypted `.stblsync` snapshot files
 * 2) Opt-in end-to-end encrypted vault push/pull via Node or Rust companion
 */
export const SyncVaultPanel: React.FC<SyncVaultPanelProps> = ({
  store,
  settings,
  onToggleEnabled,
  onUpdateSettings,
  onApplyMergedStore,
  onNotify,
  embedded = false,
}) => {
  const syncEnabled = Boolean(settings.enableCrossDeviceSync);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [vaultUrl, setVaultUrl] = useState(settings.vaultSyncUrl ?? '');
  const [passphrase, setPassphrase] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<VaultSyncStatus | null>(null);
  const [summary, setSummary] = useState<string | null>(null);

  const globalBookId = store.globalBook?.id || GLOBAL_DEFAULT_BOOK_ID;
  const localWorkspace: FullWorkspaceLike = {
    characters: store.characters,
    personas: store.personas,
    presets: store.presets,
    lorebooks: [
      ...store.standaloneBooks,
      ...(store.globalBook ? [{ ...store.globalBook, id: globalBookId }] : []),
    ],
    threads: store.threads,
  };

  const applyMergeResult = (
    merged: FullWorkspaceLike,
    reportText: string,
    extraSettings?: Partial<UserSettings>,
    incomingTombstones?: SyncTombstones
  ) => {
    const deviceId = ensureSyncDeviceId(settings.syncDeviceId);
    const mergedGlobal =
      merged.lorebooks.find((b) => b.id === globalBookId || b.id === GLOBAL_DEFAULT_BOOK_ID) ??
      store.globalBook;
    const mergedStandalone = merged.lorebooks.filter(
      (b) => b.id !== globalBookId && b.id !== GLOBAL_DEFAULT_BOOK_ID
    );
    const mergedTombstones = mergeSyncTombstones(settings.syncTombstones, incomingTombstones);
    const nextStore: SableStoreState = {
      ...store,
      characters: merged.characters as SableStoreState['characters'],
      personas: merged.personas as SableStoreState['personas'],
      presets: merged.presets as SableStoreState['presets'],
      standaloneBooks: mergedStandalone as SableStoreState['standaloneBooks'],
      globalBook: mergedGlobal as SableStoreState['globalBook'],
      threads: merged.threads as SableStoreState['threads'],
      settings: {
        ...store.settings,
        syncDeviceId: deviceId,
        lastSyncAt: Date.now(),
        ...(mergedTombstones ? { syncTombstones: mergedTombstones } : {}),
        ...(extraSettings ?? {}),
      },
    };
    onApplyMergedStore(nextStore);
    setSummary(reportText);
    onNotify(reportText);
  };

  const trimmedPass = passphrase.trim();
  const shortNewPassphrase =
    trimmedPass.length > 0 && trimmedPass.length < MIN_NEW_SYNC_PASSPHRASE_LENGTH;

  const handleExportDelta = async () => {
    if (shortNewPassphrase) {
      onNotify(
        `Encryption passphrase must be at least ${MIN_NEW_SYNC_PASSPHRASE_LENGTH} characters (or leave blank for unencrypted export).`
      );
      return;
    }
    setBusy('export');
    try {
      const deviceId = ensureSyncDeviceId(settings.syncDeviceId);
      const { bytes, filename, encrypted } = await exportDeltaStblFile(localWorkspace, {
        deviceId,
        sinceTimestamp: 0,
        passphrase: trimmedPass || undefined,
        tombstones: settings.syncTombstones,
      });
      downloadBinary(bytes, filename);
      onUpdateSettings({ syncDeviceId: deviceId });
      const msg = encrypted
        ? `Exported encrypted delta ${filename} (${formatBytesShort(bytes.byteLength)})`
        : `Exported delta ${filename} (${formatBytesShort(bytes.byteLength)})`;
      setSummary(msg);
      onNotify(msg);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delta export failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleImportDelta = async (file: File) => {
    setBusy('import');
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const { merged, report, slice } = await importDeltaStblFile(buf, localWorkspace, passphrase);
      const msg = `Merged: ${report.charactersAdded}+${report.charactersUpdated} chars, ${report.threadsAdded}+${report.threadsUpdated} chats`;
      applyMergeResult(merged, msg, undefined, slice.manifest.tombstones);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delta import failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleCheckVault = async () => {
    setBusy('status');
    try {
      const cleanUrl = vaultUrl.trim();
      if (cleanUrl !== (settings.vaultSyncUrl ?? '')) {
        onUpdateSettings({ vaultSyncUrl: cleanUrl || undefined });
      }
      const next = await fetchVaultStatus(cleanUrl || undefined, accessToken || undefined);
      setStatus(next);
      setSummary(
        next.exists
          ? `Remote revision ${next.revision} · ${formatBytesShort(next.sizeBytes)}`
          : 'Vault is empty and ready for first push.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not reach vault.');
    } finally {
      setBusy(null);
    }
  };

  const handlePushVault = async () => {
    if (trimmedPass.length < MIN_NEW_SYNC_PASSPHRASE_LENGTH) {
      onNotify(
        `Enter a passphrase (${MIN_NEW_SYNC_PASSPHRASE_LENGTH}+ chars) to encrypt your vault snapshot.`
      );
      return;
    }
    setBusy('push');
    try {
      const cleanUrl = vaultUrl.trim();
      const cleanToken = accessToken || undefined;
      const deviceId = ensureSyncDeviceId(settings.syncDeviceId);
      let effectiveStatus = status;
      if (effectiveStatus === null) {
        effectiveStatus = await fetchVaultStatus(cleanUrl || undefined, cleanToken);
        setStatus(effectiveStatus);
      }
      const res = await pushEncryptedVaultSync(localWorkspace, {
        baseUrl: cleanUrl || undefined,
        accessToken: cleanToken,
        passphrase: trimmedPass,
        deviceId,
        sinceTimestamp: 0,
        expectedRevision: effectiveStatus.exists ? effectiveStatus.revision : 0,
        tombstones: settings.syncTombstones,
      });
      setStatus({
        exists: true,
        revision: res.revision,
        sizeBytes: res.sizeBytes,
        updatedAt: res.updatedAt,
        deviceId: res.deviceId,
      });
      onUpdateSettings({
        vaultSyncUrl: cleanUrl || undefined,
        syncDeviceId: deviceId,
        lastSyncAt: res.updatedAt,
      });
      const msg = `Pushed revision ${res.revision} (${formatBytesShort(res.sizeBytes)})`;
      setSummary(msg);
      onNotify(msg);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Vault push failed.';
      setSummary(errMsg);
      onNotify(errMsg);
    } finally {
      setBusy(null);
    }
  };

  const handlePullVault = async () => {
    if (trimmedPass.length < 4) {
      onNotify('Enter your vault passphrase to decrypt and merge.');
      return;
    }
    setBusy('pull');
    try {
      const cleanUrl = vaultUrl.trim();
      const res = await pullEncryptedVaultSync(localWorkspace, {
        baseUrl: cleanUrl || undefined,
        accessToken: accessToken || undefined,
        passphrase: trimmedPass,
      });
      setStatus({
        exists: true,
        revision: res.revision,
        sizeBytes: status?.sizeBytes ?? 0,
        updatedAt: res.updatedAt,
        deviceId: res.deviceId,
      });
      const msg = `Pulled rev ${res.revision}: ${res.report.charactersAdded}+${res.report.charactersUpdated} chars, ${res.report.threadsAdded}+${res.report.threadsUpdated} chats`;
      applyMergeResult(
        res.merged,
        msg,
        { vaultSyncUrl: cleanUrl || undefined },
        res.slice.manifest.tombstones
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Vault pull failed.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section
      aria-label="Cross-device sync"
      className={embedded ? '' : 'border-t border-[var(--border-subtle)] pt-5'}
    >
      <div
        data-tour-target="cross-device-sync"
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-4"
      >
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent)]" />
              Cross-Device Sync <BetaLabel title="Experimental cross-device delta and encrypted vault sync." />
            </h2>
            <SegmentedToggle
              checked={syncEnabled}
              onChange={(checked) => {
                if (onToggleEnabled) onToggleEnabled(checked);
                else onUpdateSettings({ enableCrossDeviceSync: checked });
              }}
              ariaLabel="Cross-Device Sync"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-[var(--text-muted)]">
              {syncEnabled
                ? 'Merge devices with delta archives or an encrypted vault snapshot on your Node or Rust companion.'
                : 'Disabled — delta exports and vault sync controls are hidden.'}
            </p>
            {syncEnabled && settings.lastSyncAt && (
              <span className="font-mono-tabular text-[10px] text-[var(--text-muted)] shrink-0">
                Last sync {new Date(settings.lastSyncAt).toLocaleString()}
              </span>
            )}
          </div>
        </div>

        {syncEnabled && (
        <>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="sync-passphrase"
              className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
            >
              Encryption passphrase
            </label>
            <input
              id="sync-passphrase"
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder={`Optional for file (${MIN_NEW_SYNC_PASSPHRASE_LENGTH}+ chars), required for vault`}
              aria-invalid={shortNewPassphrase}
              className={`w-full min-h-[38px] rounded-lg border bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none ${
                shortNewPassphrase
                  ? 'border-amber-500/70 focus:border-amber-400'
                  : 'border-[var(--border-subtle)] focus:border-[var(--accent)]'
              }`}
            />
            {shortNewPassphrase && (
              <p className="mt-1 text-[10px] text-amber-300">
                Use at least {MIN_NEW_SYNC_PASSPHRASE_LENGTH} characters for new encrypted exports/pushes (4+ supported when decrypting legacy snapshots).
              </p>
            )}
          </div>
          <div>
            <label
              htmlFor="sync-vault-url"
              className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
            >
              Vault server URL (optional)
            </label>
            <input
              id="sync-vault-url"
              type="url"
              value={vaultUrl}
              onChange={(e) => setVaultUrl(e.target.value)}
              placeholder="Leave blank for this origin"
              className="w-full min-h-[38px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-xs font-mono text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="sync-access-token"
            className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
          >
            Companion access token (if enabled)
          </label>
          <input
            id="sync-access-token"
            type="password"
            value={accessToken}
            onChange={(e) => setAccessToken(e.target.value)}
            placeholder="Sent via X-Stable-Token header"
            className="w-full sm:w-1/2 min-h-[38px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-xs font-mono text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--border-subtle)]/70">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleExportDelta()}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50 transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-[var(--accent)]" />
            {busy === 'export' ? 'Exporting...' : 'Export Delta'}
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50 transition-colors"
          >
            <Upload className="w-3.5 h-3.5 text-[var(--accent)]" />
            {busy === 'import' ? 'Merging...' : 'Import & Merge'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".stbl,.stblsync,application/octet-stream"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportDelta(file);
              e.currentTarget.value = '';
            }}
          />

          <div className="hidden sm:block h-5 w-px bg-[var(--border-subtle)] mx-1" />

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleCheckVault()}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy === 'status' ? 'animate-spin' : ''}`} />
            Check Vault
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handlePushVault()}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors"
          >
            <CloudUpload className="w-3.5 h-3.5" />
            {busy === 'push' ? 'Pushing...' : 'Push Vault'}
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handlePullVault()}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50 transition-colors"
          >
            <CloudDownload className="w-3.5 h-3.5 text-[var(--accent)]" />
            {busy === 'pull' ? 'Pulling...' : 'Pull & Merge'}
          </button>
        </div>

        {(summary || status) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular text-[var(--text-muted)]">
            <span>{summary ?? ''}</span>
            {status?.exists && (
              <span>
                Remote rev {status.revision}
                {status.sizeBytes > 0 ? ` · ${formatBytesShort(status.sizeBytes)}` : ''}
              </span>
            )}
          </div>
        )}
        {status?.ephemeralWarning && (
          <div
            role="status"
            data-testid="vault-ephemeral-warning"
            className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200"
          >
            This server appears to run on ephemeral disk without <code className="font-mono">STABLE_VAULT_DIR</code> configured. Vault snapshots may be cleared on container restart — also export a local delta file for safekeeping.
          </div>
        )}
        </>
        )}
      </div>
    </section>
  );
};
