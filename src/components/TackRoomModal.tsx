import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FolderSearch,
  Package,
  Power,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { UserSettings } from '../types/stable';
import {
  getLayoutTackFxKind,
  getTackFxLabel,
  isOfficialStableModule,
  summarizeModuleHooks,
  type CachedTackModule,
} from '../core/tackModules';
import type { CustomCssPresetPreviewKind } from '../core/cssPresetMeta';
import { importModuleFile, saveTackLocker, scanBackendModules } from '../services/tackLocker';
import { SegmentedToggle } from './SegmentedToggle';

interface TackRoomModalProps {
  open: boolean;
  settings: UserSettings;
  modules: CachedTackModule[];
  layoutId?: string;
  layoutPreviewKind?: CustomCssPresetPreviewKind;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onUpdateModules: (next: CachedTackModule[]) => void;
  onNotify: (msg: string) => void;
}

const SOURCE_LABELS: Record<CachedTackModule['source'], string> = {
  builtin: 'Built-in',
  disk: '/modules',
  imported: 'Imported',
};

const SLOT_LABELS: Record<string, string> = {
  preHistory: 'Pre-History',
  systemPrompt: 'System Prompt',
  authorNote: "Author's Note",
  postHistory: 'Post-History',
};

export const TackRoomModal: React.FC<TackRoomModalProps> = ({
  open,
  settings,
  modules,
  layoutId,
  layoutPreviewKind,
  onClose,
  onUpdateSettings,
  onUpdateModules,
  onNotify,
}) => {
  const [scanning, setScanning] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [fxBurstKey, setFxBurstKey] = useState(0);
  const [fxActive, setFxActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const latestModulesRef = useRef(modules);
  latestModulesRef.current = modules;
  const onUpdateModulesRef = useRef(onUpdateModules);
  onUpdateModulesRef.current = onUpdateModules;

  const fxKind = useMemo(
    () => getLayoutTackFxKind(layoutId, layoutPreviewKind),
    [layoutId, layoutPreviewKind]
  );
  const fxLabel = useMemo(() => getTackFxLabel(fxKind), [fxKind]);

  const isEnabled = Boolean(settings.tackRoomEnabled);
  const installedSet = useMemo(
    () => new Set(settings.installedModuleIds ?? []),
    [settings.installedModuleIds]
  );
  const installedCount = useMemo(
    () => modules.filter((m) => installedSet.has(m.manifest.id)).length,
    [modules, installedSet]
  );
  const { customModules, stableModules } = useMemo(() => {
    const custom: CachedTackModule[] = [];
    const stable: CachedTackModule[] = [];
    for (const entry of modules) {
      if (isOfficialStableModule(entry.manifest)) {
        stable.push(entry);
      } else {
        custom.push(entry);
      }
    }
    return { customModules: custom, stableModules: stable };
  }, [modules]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void scanBackendModules(latestModulesRef.current).then((result) => {
      if (cancelled || !result.backendAvailable) return;
      onUpdateModulesRef.current(result.modules);
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!fxActive) return;
    const timer = window.setTimeout(() => setFxActive(false), 760);
    return () => window.clearTimeout(timer);
  }, [fxActive, fxBurstKey]);

  if (!open) return null;

  const handleTogglePower = (next: boolean) => {
    onUpdateSettings({ tackRoomEnabled: next });
    if (next) {
      setFxBurstKey((k) => k + 1);
      setFxActive(true);
      onNotify(`Tack Room powered on · ${fxLabel}`);
    } else {
      setFxActive(false);
      onNotify('Tack Room powered off (modules kept in locker)');
    }
  };

  const handleScanModules = async () => {
    if (scanning) return;
    setScanning(true);
    setScanMessage(null);
    try {
      const result = await scanBackendModules(modules);
      onUpdateModules(result.modules);
      if (result.backendAvailable) {
        const parts = [`Scanned /modules — ${result.diskFound} pack${result.diskFound === 1 ? '' : 's'} found`];
        if (result.skipped > 0) parts.push(`${result.skipped} skipped`);
        setScanMessage(parts.join(' · '));
      } else {
        setScanMessage(result.error || 'Showing built-in and cached packs.');
      }
    } finally {
      setScanning(false);
    }
  };

  const handleImportFile = async (file: File) => {
    const res = await importModuleFile(file, modules);
    if (!res.ok) {
      setScanMessage(res.error);
      onNotify(res.error);
      return;
    }
    onUpdateModules(res.modules);
    setScanMessage(`Cached "${res.manifest.name}" in locker. Press Install to activate.`);
    onNotify(`Imported module "${res.manifest.name}"`);
  };

  const handleToggleInstall = (moduleId: string, name: string) => {
    const nextIds = new Set(settings.installedModuleIds ?? []);
    if (nextIds.has(moduleId)) {
      nextIds.delete(moduleId);
      onUpdateSettings({ installedModuleIds: Array.from(nextIds) });
      onNotify(`Uninstalled "${name}" (file kept in locker)`);
    } else {
      nextIds.add(moduleId);
      onUpdateSettings({ installedModuleIds: Array.from(nextIds) });
      onNotify(
        isEnabled
          ? `Installed "${name}"`
          : `Installed "${name}" — turn Tack Room on to activate`
      );
    }
  };

  const handleRemoveCached = (moduleId: string, name: string) => {
    const nextIds = (settings.installedModuleIds ?? []).filter((id) => id !== moduleId);
    const nextModules = modules.filter((m) => m.manifest.id !== moduleId);
    saveTackLocker(nextModules);
    onUpdateModules(nextModules);
    onUpdateSettings({ installedModuleIds: nextIds });
    if (inspectedId === moduleId) setInspectedId(null);
    onNotify(`Removed cached pack "${name}"`);
  };

  const windowFxClass = fxActive && fxKind === 'ink' ? 'stable-tack-fx-ink-window' : '';
  const overlayFxClass =
    fxActive && fxKind !== 'ink' ? `stable-tack-fx-overlay stable-tack-fx-${fxKind}` : '';

  const renderModuleCard = (entry: CachedTackModule) => {
    const { manifest, source } = entry;
    const installed = installedSet.has(manifest.id);
    const inspected = inspectedId === manifest.id;
    return (
      <div
        key={manifest.id}
        data-testid={`tack-module-${manifest.id}`}
        className={`rounded-xl border transition-colors ${
          installed && isEnabled
            ? 'border-[var(--accent)]/55 bg-[var(--bg-active)]/25'
            : 'border-[var(--border-subtle)] bg-[var(--bg-app)]/40'
        }`}
      >
        <div className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <h4 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                {manifest.name}
              </h4>
              <span className="text-[11px] text-[var(--text-muted)]">
                {installed ? (isEnabled ? 'Active' : 'Installed (off)') : 'Cached'}
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              {summarizeModuleHooks(manifest)} · {SOURCE_LABELS[source]} ·{' '}
              {manifest.author ? `Author: ${manifest.author}` : 'Custom author'}
            </p>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed pt-0.5">
              {manifest.description}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid={`tack-inspect-${manifest.id}`}
              aria-expanded={inspected}
              onClick={() => setInspectedId((cur) => (cur === manifest.id ? null : manifest.id))}
              className="min-h-[44px] inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] transition-colors"
            >
              <span>Inspect</span>
              {inspected ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              type="button"
              data-testid={`tack-toggle-${manifest.id}`}
              onClick={() => handleToggleInstall(manifest.id, manifest.name)}
              className={`min-h-[44px] inline-flex items-center justify-center rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                installed
                  ? 'border border-[var(--border-strong)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] hover:border-[var(--danger)] hover:text-[var(--danger)]'
                  : 'bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]'
              }`}
            >
              {installed ? 'Uninstall' : 'Install'}
            </button>

            {source === 'imported' && (
              <button
                type="button"
                onClick={() => handleRemoveCached(manifest.id, manifest.name)}
                aria-label={`Remove cached ${manifest.name}`}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-bg)] transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {inspected && (
          <div className="border-t border-[var(--border-subtle)] px-4 py-3 space-y-3 text-xs bg-[var(--bg-surface)]/70 rounded-b-xl">
            {manifest.widget && (
              <div className="rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] p-2.5 text-[11px] text-[var(--text-secondary)]">
                Unlocks live interactive UI in the chat burger menu and HUD strip.
              </div>
            )}

            {manifest.prompts.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[var(--text-muted)]">
                  Prompt Additions
                </div>
                {manifest.prompts.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] p-2.5 space-y-1"
                  >
                    <div className="text-[10px] font-medium text-[var(--accent)]">
                      {SLOT_LABELS[p.slot] ?? p.slot}
                    </div>
                    <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-[var(--text-secondary)]">
                      {p.content}
                    </pre>
                  </div>
                ))}
              </div>
            )}

            {manifest.commands.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[var(--text-muted)]">
                  Quick Commands
                </div>
                {manifest.commands.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] p-2.5 flex flex-col gap-0.5"
                  >
                    <span className="font-medium text-[var(--text-primary)]">{c.label}</span>
                    <code className="font-mono text-[11px] text-[var(--text-secondary)] break-words">
                      {c.command}
                    </code>
                  </div>
                ))}
              </div>
            )}

            {manifest.regexRules.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[var(--text-muted)]">
                  Regex Rules
                </div>
                {manifest.regexRules.map((rx) => (
                  <div
                    key={rx.id}
                    className="rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] p-2.5 space-y-0.5"
                  >
                    <div className="font-medium text-[var(--text-primary)]">
                      {rx.name}{' '}
                      <span className="font-normal text-[11px] text-[var(--text-muted)]">
                        · {rx.placements.join(', ')}
                      </span>
                    </div>
                    <code className="font-mono text-[11px] text-[var(--text-secondary)] break-words">
                      /{rx.pattern}/{rx.flags} → {JSON.stringify(rx.replacement)}
                    </code>
                  </div>
                ))}
              </div>
            )}

            <p className="text-[11px] text-[var(--text-muted)]">
              Uninstalling disables these hooks cleanly without deleting the pack file from your locker or /modules.
            </p>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Tack Room module window manager"
      onClick={onClose}
    >
      <div
        key={fxActive && fxKind === 'ink' ? `ink-${fxBurstKey}` : 'tack-window'}
        data-testid="tack-room-modal"
        onClick={(e) => e.stopPropagation()}
        className={`stable-tack-window w-full max-w-2xl max-h-[88dvh] flex flex-col rounded-2xl border ${
          isEnabled ? 'border-[var(--accent)]/60' : 'border-[var(--border-strong)]'
        } bg-[var(--bg-surface)] shadow-2xl transition-colors ${windowFxClass}`}
      >
        {overlayFxClass && (
          <div key={`fx-${fxBurstKey}`} aria-hidden="true" className={overlayFxClass} />
        )}

        {/* Header */}
        <div className="shrink-0 flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <Package className="w-4 h-4 text-[var(--accent)] shrink-0" />
              <h2 className="font-display text-lg font-semibold text-[var(--text-primary)] truncate">
                Tack Room
              </h2>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              {isEnabled ? 'Active' : 'Off'} · {installedCount} installed · {modules.length} cached ·{' '}
              {fxLabel}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-2 pr-1">
              <Power
                className={`w-3.5 h-3.5 ${
                  isEnabled ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                }`}
                aria-hidden="true"
              />
              <SegmentedToggle
                checked={isEnabled}
                onChange={handleTogglePower}
                ariaLabel="Enable Tack Room modules"
              />
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Tack Room"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Actions toolbar */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-3 bg-[var(--bg-surface-2)]/50">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="tack-scan-modules-btn"
              disabled={scanning}
              onClick={() => void handleScanModules()}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50 transition-colors"
            >
              <FolderSearch className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>{scanning ? 'Scanning…' : 'Scan /modules'}</span>
            </button>

            <button
              type="button"
              data-testid="tack-import-pack-btn"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import Pack</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.stblmod,.stblmod.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImportFile(file);
                e.currentTarget.value = '';
              }}
            />
          </div>

          <span className="text-[11px] text-[var(--text-muted)]">
            Sandboxed declarative packs · zero arbitrary JS
          </span>
        </div>

        {scanMessage && (
          <div
            role="status"
            className="shrink-0 px-5 py-2 text-[11px] text-[var(--text-secondary)] border-b border-[var(--border-subtle)] bg-[var(--bg-active)]/35"
          >
            {scanMessage}
          </div>
        )}

        {/* Module locker list */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {!isEnabled && (
            <p className="text-xs text-[var(--text-muted)]">
              Tack Room is currently turned off. You can still scan, inspect, and install packs now—they stay dormant with zero overhead until you flip the power switch above.
            </p>
          )}

          {modules.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-app)]/40 px-4 py-6 text-center space-y-1">
              <p className="text-xs font-medium text-[var(--text-primary)]">
                No module packs in /modules or your locker
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                Drop a <code className="font-mono">.stblmod.json</code> file into <code className="font-mono">/modules</code> and press Scan, or click Import Pack above.
              </p>
            </div>
          ) : (
            <>
              <section data-testid="tack-custom-section" className="space-y-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                    Custom Modules
                  </h3>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {customModules.length} {customModules.length === 1 ? 'pack' : 'packs'}
                  </span>
                </div>

                {customModules.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-app)]/30 px-3.5 py-2.5 text-[11px] text-[var(--text-muted)]">
                    No custom modules loaded yet. Drop a <code className="font-mono">.stblmod.json</code> pack with your Author name into <code className="font-mono">/modules</code> or click Import Pack.
                  </p>
                ) : (
                  <div className="space-y-2.5">{customModules.map(renderModuleCard)}</div>
                )}
              </section>

              {stableModules.length > 0 && (
                <section data-testid="tack-stable-section" className="space-y-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                      Stable Modules
                    </h3>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {stableModules.length} {stableModules.length === 1 ? 'pack' : 'packs'}
                    </span>
                  </div>

                  <div className="space-y-2.5">{stableModules.map(renderModuleCard)}</div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
