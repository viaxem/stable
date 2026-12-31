import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FolderOpen,
  LayoutGrid,
  List,
  Package,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BUILTIN_STABLE_MODULES,
  DEFAULT_TACK_ROOM_SETTINGS,
  discoverServerModules,
  exportTackRoomModuleJson,
  sanitizeTackRoomSettings,
  validateTackRoomModuleJson,
  type DiscoveredTackRoomModule,
  type TackRoomModuleManifest,
  type TackRoomModuleOrigin,
  type TackRoomSettings,
  type TackRoomViewLayout,
} from '../core/tackRoom';
import { deferredDownload } from '../core/media';
import { getAccessToken } from '../services/storage';
import { SegmentedToggle } from './SegmentedToggle';

interface TackRoomModalProps {
  open: boolean;
  tackRoom: TackRoomSettings;
  onChangeTackRoom: (next: TackRoomSettings) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

interface ResolvedModuleItem extends TackRoomModuleManifest {
  origin: TackRoomModuleOrigin;
  filename?: string;
  installed: boolean;
  enabled: boolean;
}

const MAX_IMPORT_BYTES = 256 * 1024;

export const TackRoomModal: React.FC<TackRoomModalProps> = ({
  open,
  tackRoom,
  onChangeTackRoom,
  onClose,
  onNotify,
}) => {
  const [discovered, setDiscovered] = useState<DiscoveredTackRoomModule[]>([]);
  const [scanAvailable, setScanAvailable] = useState<boolean | null>(null);
  const [scanning, setScanning] = useState(false);
  const [search, setSearch] = useState('');
  const [inlineNotice, setInlineNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(
    null
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  const normalized = useMemo(
    () => sanitizeTackRoomSettings(tackRoom ?? DEFAULT_TACK_ROOM_SETTINGS),
    [tackRoom]
  );

  const scanModules = useCallback(async (showFeedback = false) => {
    setScanning(true);
    if (showFeedback) setInlineNotice(null);
    const res = await discoverServerModules(getAccessToken());
    setScanAvailable(res.available);
    setDiscovered(res.modules);
    setScanning(false);
    if (showFeedback) {
      if (!res.available) {
        setInlineNotice({
          kind: 'info',
          text: 'Folder scanning requires the local Stable server; you can still import .json modules directly.',
        });
      } else {
        setInlineNotice({
          kind: 'info',
          text:
            res.modules.length === 0
              ? 'Scanned /modules — no valid .json manifests found.'
              : `Scanned /modules — found ${res.modules.length} module${res.modules.length === 1 ? '' : 's'}.`,
        });
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void scanModules(false);
  }, [open, scanModules]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const { stableModules, customModules } = useMemo(() => {
    const installedSet = new Set(normalized.installedIds);
    const enabledSet = new Set(normalized.enabledIds);
    const folderById = new Map(discovered.map((m) => [m.id, m]));
    const byId = new Map<string, ResolvedModuleItem>();

    // 1. Built-in first-party Stable modules
    for (const mod of BUILTIN_STABLE_MODULES) {
      byId.set(mod.id, {
        ...mod,
        source: 'stable',
        origin: 'builtin',
        installed: installedSet.has(mod.id),
        enabled: installedSet.has(mod.id) && enabledSet.has(mod.id),
      });
    }

    // 2. Installed / imported custom modules
    for (const mod of normalized.customModules) {
      const folderMatch = folderById.get(mod.id);
      byId.set(mod.id, {
        ...mod,
        source: 'custom',
        origin: folderMatch ? 'folder' : 'imported',
        filename: folderMatch?.filename,
        installed: installedSet.has(mod.id),
        enabled: installedSet.has(mod.id) && enabledSet.has(mod.id),
      });
    }

    // 3. Discovered `/modules` manifests not yet installed
    for (const mod of discovered) {
      if (byId.has(mod.id)) continue;
      byId.set(mod.id, {
        ...mod,
        source: mod.source === 'stable' ? 'stable' : 'custom',
        origin: 'folder',
        filename: mod.filename,
        installed: false,
        enabled: false,
      });
    }

    const q = search.trim().toLowerCase();
    const matches = (item: ResolvedModuleItem) => {
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.author.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        (item.engine?.triggerTag ?? '').toLowerCase().includes(q)
      );
    };

    const all = Array.from(byId.values()).filter(matches);
    return {
      stableModules: all.filter((m) => m.source === 'stable'),
      customModules: all.filter((m) => m.source === 'custom'),
    };
  }, [normalized, discovered, search]);

  if (!open) return null;

  const commit = (next: TackRoomSettings) => {
    onChangeTackRoom(sanitizeTackRoomSettings(next));
  };

  const handleToggleMaster = (enabled: boolean) => {
    commit({ ...normalized, enabled });
    onNotify(enabled ? 'Tack Room enabled' : 'Tack Room disabled (zero modules running)');
  };

  const handleSetViewLayout = (viewLayout: TackRoomViewLayout) => {
    commit({ ...normalized, viewLayout });
  };

  const handleInstallModule = (item: ResolvedModuleItem) => {
    const isBuiltin = BUILTIN_STABLE_MODULES.some((b) => b.id === item.id);
    const nextCustom = isBuiltin
      ? normalized.customModules
      : [
          ...normalized.customModules.filter((m) => m.id !== item.id),
          {
            id: item.id,
            name: item.name,
            version: item.version,
            description: item.description,
            author: item.author,
            source: 'custom' as const,
            kind: item.kind ?? 'declarative',
            ...(item.engine ? { engine: item.engine } : {}),
          },
        ];
    const nextInstalled = Array.from(new Set([...normalized.installedIds, item.id]));
    const nextEnabled = Array.from(new Set([...normalized.enabledIds, item.id]));
    commit({
      ...normalized,
      customModules: nextCustom,
      installedIds: nextInstalled,
      enabledIds: nextEnabled,
    });
    setInlineNotice({ kind: 'info', text: `Installed "${item.name}".` });
    onNotify(`Installed module: ${item.name}`);
  };

  const handleToggleModuleEnabled = (item: ResolvedModuleItem, nextOn: boolean) => {
    if (!item.installed) return;
    const nextEnabled = nextOn
      ? Array.from(new Set([...normalized.enabledIds, item.id]))
      : normalized.enabledIds.filter((id) => id !== item.id);
    commit({ ...normalized, enabledIds: nextEnabled });
  };

  const handleUninstallModule = (item: ResolvedModuleItem) => {
    const isBuiltin = BUILTIN_STABLE_MODULES.some((b) => b.id === item.id);
    commit({
      ...normalized,
      installedIds: normalized.installedIds.filter((id) => id !== item.id),
      enabledIds: normalized.enabledIds.filter((id) => id !== item.id),
      customModules: isBuiltin
        ? normalized.customModules
        : normalized.customModules.filter((m) => m.id !== item.id),
    });
    setInlineNotice({
      kind: 'info',
      text:
        item.origin === 'folder' || isBuiltin
          ? `Uninstalled "${item.name}". You can reinstall it anytime.`
          : `Removed "${item.name}" from Tack Room.`,
    });
    onNotify(`Uninstalled module: ${item.name}`);
  };

  const handleExportModule = (item: ResolvedModuleItem) => {
    const payload = exportTackRoomModuleJson(item);
    deferredDownload(`${item.id}.json`, payload, 'application/json');
    onNotify(`Exported ${item.name} (${item.id}.json)`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setInlineNotice({ kind: 'error', text: 'Module file exceeds 256 KB limit.' });
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const checked = validateTackRoomModuleJson(parsed, { forceSource: 'custom' });
      if (!checked.ok) {
        setInlineNotice({ kind: 'error', text: checked.error });
        return;
      }
      if (BUILTIN_STABLE_MODULES.some((b) => b.id === checked.module.id)) {
        setInlineNotice({
          kind: 'error',
          text: `Module ID "${checked.module.id}" is reserved by a built-in Stable module.`,
        });
        return;
      }
      const mod = checked.module;
      const existed = normalized.customModules.some((m) => m.id === mod.id);
      commit({
        ...normalized,
        customModules: [...normalized.customModules.filter((m) => m.id !== mod.id), mod],
        installedIds: Array.from(new Set([...normalized.installedIds, mod.id])),
        enabledIds: Array.from(new Set([...normalized.enabledIds, mod.id])),
      });
      setInlineNotice({
        kind: 'info',
        text: existed ? `Updated & enabled "${mod.name}".` : `Imported & installed "${mod.name}".`,
      });
      onNotify(`Imported module: ${mod.name}`);
    } catch {
      setInlineNotice({ kind: 'error', text: 'Could not parse module JSON file.' });
    }
  };

  const renderOriginLabel = (item: ResolvedModuleItem) => {
    if (item.origin === 'builtin') return 'Built-in';
    if (item.origin === 'folder') return item.filename ? `/modules/${item.filename}` : '/modules';
    return 'Imported';
  };

  const renderModuleRow = (item: ResolvedModuleItem) => {
    const isCompact = normalized.viewLayout === 'compact';

    if (isCompact) {
      return (
        <div
          key={item.id}
          data-testid={`tack-module-${item.id}`}
          className="flex items-center justify-between gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
              {item.name}
            </span>
            <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0">
              {item.id}
            </span>
            <span className="hidden sm:inline text-[10px] text-[var(--text-muted)] truncate">
              · {item.author}
            </span>
            {item.engine?.triggerTag && (
              <span className="hidden md:inline font-mono text-[10px] rounded bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)] shrink-0">
                &lt;{item.engine.triggerTag}&gt;
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {item.installed ? (
              <>
                <SegmentedToggle
                  checked={item.enabled}
                  disabled={!normalized.enabled}
                  onChange={(checked) => handleToggleModuleEnabled(item, checked)}
                  ariaLabel={`Toggle ${item.name}`}
                />
                <button
                  type="button"
                  title="Export JSON"
                  onClick={() => handleExportModule(item)}
                  className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title={item.origin === 'imported' ? 'Remove module' : 'Uninstall module'}
                  onClick={() => handleUninstallModule(item)}
                  className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => handleInstallModule(item)}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
              >
                <Plus className="w-3 h-3" />
                Install
              </button>
            )}
          </div>
        </div>
      );
    }

    return (
      <div
        key={item.id}
        data-testid={`tack-module-${item.id}`}
        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-2.5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-sm font-semibold text-[var(--text-primary)]">{item.name}</span>
              <span className="font-mono text-[10px] rounded bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] px-1.5 py-0.5 text-[var(--text-muted)]">
                v{item.version}
              </span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">{item.id}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
              <span>by {item.author}</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <FolderOpen className="w-3 h-3" />
                {renderOriginLabel(item)}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {item.installed ? (
              <SegmentedToggle
                checked={item.enabled}
                disabled={!normalized.enabled}
                onChange={(checked) => handleToggleModuleEnabled(item, checked)}
                ariaLabel={`Toggle ${item.name}`}
              />
            ) : (
              <button
                type="button"
                onClick={() => handleInstallModule(item)}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Install
              </button>
            )}
          </div>
        </div>

        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{item.description}</p>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]/70">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {item.engine?.triggerTag && (
              <span className="font-mono text-[10px] rounded bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">
                tag: &lt;{item.engine.triggerTag}&gt;
              </span>
            )}
            {item.engine?.commands && item.engine.commands.length > 0 && (
              <span className="font-mono text-[10px] rounded bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] px-1.5 py-0.5 text-[var(--text-muted)]">
                {item.engine.commands.length} command{item.engine.commands.length === 1 ? '' : 's'}
              </span>
            )}
            {item.engine?.promptHint && (
              <span className="text-[10px] rounded bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] px-1.5 py-0.5 text-[var(--text-muted)]">
                prompt cue
              </span>
            )}
            {!item.installed && (
              <span className="text-[10px] font-medium text-[var(--accent)]">Not installed</span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => handleExportModule(item)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
            >
              <Download className="w-3 h-3" />
              Export
            </button>
            {item.installed && (
              <button
                type="button"
                onClick={() => handleUninstallModule(item)}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] hover:border-[var(--danger)]/50 hover:text-[var(--danger)] transition-colors"
              >
                <Trash2 className="w-3 h-3" />
                {item.origin === 'imported' ? 'Remove' : 'Uninstall'}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  const activeCount = normalized.enabled
    ? normalized.enabledIds.filter((id) => normalized.installedIds.includes(id)).length
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Tack Room"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Package className="w-4.5 h-4.5 text-[var(--accent)] shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-base font-semibold text-[var(--text-primary)] truncate">
                  Tack Room
                </h2>
                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                  {normalized.enabled ? `${activeCount} active` : 'Off'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)] truncate">
                Manage built-in Stable and custom /modules extensions.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-1.5">
              <span className="hidden sm:inline text-[11px] font-medium text-[var(--text-secondary)]">
                {normalized.enabled ? 'On' : 'Off'}
              </span>
              <SegmentedToggle
                checked={normalized.enabled}
                onChange={handleToggleMaster}
                ariaLabel="Enable Tack Room"
              />
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Tack Room"
              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-2)]/60">
          <div className="relative flex-1 min-w-[160px]">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter modules..."
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-8 pr-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div
              className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5"
              role="group"
              aria-label="Module view layout"
            >
              <button
                type="button"
                onClick={() => handleSetViewLayout('default')}
                aria-pressed={normalized.viewLayout === 'default'}
                title="Default layout"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  normalized.viewLayout === 'default'
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <LayoutGrid className="w-3 h-3" />
                Default
              </button>
              <button
                type="button"
                onClick={() => handleSetViewLayout('compact')}
                aria-pressed={normalized.viewLayout === 'compact'}
                title="Compact layout"
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  normalized.viewLayout === 'compact'
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <List className="w-3 h-3" />
                Compact
              </button>
            </div>

            <button
              type="button"
              onClick={() => void scanModules(true)}
              disabled={scanning}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3 h-3 ${scanning ? 'animate-spin' : ''}`} />
              Rescan
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors"
            >
              <Upload className="w-3 h-3" />
              Import
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => void handleImportFile(e)}
            />
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4 space-y-5">
          {!normalized.enabled && (
            <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)]/60 px-3.5 py-2.5 text-xs text-[var(--text-muted)]">
              Tack Room is completely off — zero modules load or run during chat. You can still browse, import, or configure modules here anytime.
            </div>
          )}

          {inlineNotice && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                inlineNotice.kind === 'error'
                  ? 'border-[var(--danger)]/50 bg-[var(--danger)]/10 text-[var(--danger)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
              }`}
            >
              {inlineNotice.text}
            </div>
          )}

          {/* Stable Section */}
          <section aria-label="Stable modules" className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Stable
              </h3>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">
                {stableModules.length}
              </span>
            </div>
            {stableModules.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] italic px-1">
                No Stable modules match your filter.
              </p>
            ) : (
              <div className={normalized.viewLayout === 'compact' ? 'space-y-1.5' : 'space-y-2.5'}>
                {stableModules.map(renderModuleRow)}
              </div>
            )}
          </section>

          {/* Separator between Stable and Custom */}
          <div className="flex items-center gap-3" role="separator" aria-label="Custom modules">
            <div className="h-px flex-1 bg-[var(--border-strong)]" />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Custom
            </span>
            <div className="h-px flex-1 bg-[var(--border-strong)]" />
          </div>

          {/* Custom Section */}
          <section aria-label="Custom modules" className="space-y-2.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>
                {scanAvailable === false
                  ? 'Local /modules scan unavailable on static host'
                  : 'Loaded from /modules folder or imported JSON'}
              </span>
              <span className="font-mono text-[10px]">{customModules.length}</span>
            </div>
            {customModules.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 px-4 py-5 text-center space-y-1">
                <p className="text-xs font-medium text-[var(--text-secondary)]">
                  No custom modules yet
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Drop a <span className="font-mono">.json</span> manifest into{' '}
                  <span className="font-mono">/modules</span> and click Rescan, or click Import.
                </p>
              </div>
            ) : (
              <div className={normalized.viewLayout === 'compact' ? 'space-y-1.5' : 'space-y-2.5'}>
                {customModules.map(renderModuleRow)}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
