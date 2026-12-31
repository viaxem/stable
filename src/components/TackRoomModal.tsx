import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dices,
  Download,
  Edit3,
  FolderOpen,
  LayoutGrid,
  List,
  Package,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BUILTIN_STABLE_MODULES,
  DEFAULT_TACK_ROOM_SETTINGS,
  discoverServerModules,
  exportExperiencePackJson,
  exportTackRoomModuleJson,
  getActiveDiceRollConfig,
  getActiveStatusHudConfig,
  sanitizeTackRoomSettings,
  validateModuleOrExperiencePack,
  type DiscoveredTackRoomModule,
  type TackRoomModuleManifest,
  type TackRoomModuleOrigin,
  type TackRoomSettings,
  type TackRoomViewLayout,
} from '../core/tackRoom';
import {
  buildDicePromptInstruction,
  DEFAULT_DICE_ROLL_CONFIG,
  DICE_ROLL_PRESETS,
  parseDiceExpression,
  sanitizeDiceRollConfig,
  type DiceRollConfig,
  type DiceRollPresetId,
} from '../core/diceEngine';
import { estimateTokensCalibrated as estimateTokens } from '../core/tokenEstimator';
import { deferredDownload } from '../core/media';
import { getAccessToken } from '../services/storage';
import { SegmentedToggle } from './SegmentedToggle';
import { StatusHudConfigPanel } from './StatusHudConfigPanel';

const TackRoomStudioModal = lazy(() =>
  import('./TackRoomStudioModal').then((m) => ({ default: m.TackRoomStudioModal }))
);

interface TackRoomModalProps {
  open: boolean;
  tackRoom: TackRoomSettings;
  onChangeTackRoom: (next: TackRoomSettings) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
  onTestDiceRoll?: () => void;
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
  onTestDiceRoll,
}) => {
  const [discovered, setDiscovered] = useState<DiscoveredTackRoomModule[]>([]);
  const [scanAvailable, setScanAvailable] = useState<boolean | null>(null);
  const [scanning, setScanning] = useState(false);
  const [search, setSearch] = useState('');
  const [diceConfigOpen, setDiceConfigOpen] = useState(false);
  const [statusHudConfigOpen, setStatusHudConfigOpen] = useState(false);
  const [formulaDraft, setFormulaDraft] = useState<string | null>(null);
  const [studioOpen, setStudioOpen] = useState(false);
  const [studioTarget, setStudioTarget] = useState<TackRoomModuleManifest | null>(null);
  const [inlineNotice, setInlineNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(
    null
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  const normalized = useMemo(
    () => sanitizeTackRoomSettings(tackRoom ?? DEFAULT_TACK_ROOM_SETTINGS),
    [tackRoom]
  );
  const diceCfg = useMemo(() => getActiveDiceRollConfig(normalized), [normalized]);
  const statusHudCfg = useMemo(() => getActiveStatusHudConfig(normalized), [normalized]);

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

  const handleToggleThemeOptIn = (item: ResolvedModuleItem) => {
    const curr = new Set(normalized.themeOptInIds ?? []);
    if (curr.has(item.id)) curr.delete(item.id);
    else curr.add(item.id);
    commit({ ...normalized, themeOptInIds: Array.from(curr) });
    onNotify(
      curr.has(item.id)
        ? `Applied theme tokens for ${item.name}`
        : `Cleared theme tokens for ${item.name}`
    );
  };

  const handleExportModule = (item: ResolvedModuleItem) => {
    const payload = exportTackRoomModuleJson(item);
    deferredDownload(`${item.id}.json`, payload, 'application/json');
    onNotify(`Exported ${item.name} (${item.id}.json)`);
  };

  const handleExportPack = (item: ResolvedModuleItem) => {
    const payload = exportExperiencePackJson(item);
    deferredDownload(`${item.id}.pack.json`, payload, 'application/json');
    onNotify(`Exported Experience Pack (${item.id}.pack.json)`);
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
      const checked = validateModuleOrExperiencePack(parsed, { forceSource: 'custom' });
      if (!checked.ok) {
        setInlineNotice({ kind: 'error', text: checked.error });
        return;
      }
      const matchedBuiltin = BUILTIN_STABLE_MODULES.find((b) => b.id === checked.module.id);
      if (matchedBuiltin) {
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
      const kindLabel = checked.isExperiencePack ? 'Experience Pack' : 'module';
      setInlineNotice({
        kind: 'info',
        text: existed ? `Updated & enabled "${mod.name}".` : `Imported ${kindLabel} "${mod.name}".`,
      });
      onNotify(`Imported ${kindLabel}: ${mod.name}`);
    } catch {
      setInlineNotice({ kind: 'error', text: 'Could not parse module JSON file.' });
    }
  };

  const renderOriginLabel = (item: ResolvedModuleItem) => {
    if (item.origin === 'builtin') return 'Built-in';
    if (item.origin === 'folder') return item.filename ? `/modules/${item.filename}` : '/modules';
    return 'Imported';
  };

  const updateDiceConfig = (patch: Partial<DiceRollConfig>) => {
    const nextCfg = sanitizeDiceRollConfig({ ...diceCfg, ...patch });
    commit({ ...normalized, diceRoll: nextCfg });
  };

  const handleApplyDicePreset = (presetId: Exclude<DiceRollPresetId, 'custom'>) => {
    const spec = DICE_ROLL_PRESETS[presetId];
    if (!spec) return;
    setFormulaDraft(null);
    updateDiceConfig({
      presetId,
      ...spec.patch,
    });
    onNotify(`Dice Roll preset: ${spec.label}`);
  };

  const renderDiceConfigDrawer = () => {
    const activeFormulaValue = formulaDraft ?? diceCfg.defaultExpression;
    const formulaValid = Boolean(parseDiceExpression(activeFormulaValue));
    const effectiveCue = buildDicePromptInstruction(diceCfg);
    const cueTokens = estimateTokens(effectiveCue);

    return (
      <div
        data-testid="dice-roll-config-drawer"
        className="mt-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-input)] p-3.5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Dices className="w-4 h-4 text-[var(--accent)]" />
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Dice Roll Settings
            </span>
          </div>
          <div className="flex items-center gap-2">
            {onTestDiceRoll && (
              <button
                type="button"
                onClick={onTestDiceRoll}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--accent)]/60 bg-[var(--bg-active)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] transition-colors"
              >
                <Dices className="w-3 h-3" />
                Open Tray
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setFormulaDraft(null);
                commit({ ...normalized, diceRoll: { ...DEFAULT_DICE_ROLL_CONFIG } });
                onNotify('Reset Dice Roll settings');
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          </div>
        </div>

        {/* Presets */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-[var(--text-secondary)]">Rules Preset</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {(Object.keys(DICE_ROLL_PRESETS) as Array<Exclude<DiceRollPresetId, 'custom'>>).map(
              (pid) => {
                const spec = DICE_ROLL_PRESETS[pid];
                const active = diceCfg.presetId === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => handleApplyDicePreset(pid)}
                    title={spec.summary}
                    className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="text-[11px] font-semibold truncate">{spec.label}</div>
                    <div className="font-mono text-[10px] text-[var(--text-muted)] truncate">
                      {spec.patch.defaultExpression}
                    </div>
                  </button>
                );
              }
            )}
          </div>
        </div>

        {/* Trigger Mode & Delay */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-[var(--text-secondary)]">Trigger Behavior</div>
            <div className="grid grid-cols-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
              {(
                [
                  { id: 'side-tray', label: 'Side Tray' },
                  { id: 'auto', label: 'Auto-Roll' },
                  { id: 'manual', label: 'Dock Prompt' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateDiceConfig({ mode: opt.id })}
                  className={`rounded-md px-2 py-1 font-medium transition-colors ${
                    diceCfg.mode === opt.id
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-[var(--text-secondary)]">
              Tray Edge &amp; Pace
            </div>
            <div className="flex items-center gap-1.5">
              <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
                {(['right', 'left'] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    onClick={() => updateDiceConfig({ traySide: side })}
                    className={`rounded-md px-2 py-1 capitalize font-medium ${
                      diceCfg.traySide === side
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {side}
                  </button>
                ))}
              </div>
              <div className="inline-flex flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
                {(
                  [
                    { id: 'instant', label: 'Instant' },
                    { id: 'snappy', label: 'Snappy' },
                    { id: 'dramatic', label: 'Slow' },
                  ] as const
                ).map((spd) => (
                  <button
                    key={spd.id}
                    type="button"
                    onClick={() => updateDiceConfig({ animationSpeed: spd.id })}
                    className={`flex-1 rounded-md px-1.5 py-1 font-medium ${
                      diceCfg.animationSpeed === spd.id
                        ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {spd.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {diceCfg.mode === 'auto' && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
              <span>Auto-Roll Delay</span>
              <span className="font-mono-tabular text-[var(--text-muted)]">
                {diceCfg.autoRollDelayMs} ms
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1500}
              step={150}
              value={diceCfg.autoRollDelayMs}
              onChange={(e) =>
                updateDiceConfig({ autoRollDelayMs: Number.parseInt(e.target.value, 10) })
              }
              className="w-full accent-[var(--accent)]"
            />
          </div>
        )}

        {/* Default Formula, Modifier, Crit/Fumble */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
              Default Formula
            </label>
            <input
              type="text"
              value={activeFormulaValue}
              onChange={(e) => {
                const val = e.target.value;
                setFormulaDraft(val);
                const parsed = parseDiceExpression(val);
                if (parsed) {
                  updateDiceConfig({
                    presetId: 'custom',
                    defaultExpression: parsed.normalized,
                  });
                }
              }}
              onBlur={() => setFormulaDraft(null)}
              placeholder="1d20"
              className={`w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none ${
                formulaValid
                  ? 'border-[var(--border-subtle)] focus:border-[var(--accent)]'
                  : 'border-[var(--danger)]'
              }`}
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
              Default Modifier
            </label>
            <div className="flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              <button
                type="button"
                onClick={() =>
                  updateDiceConfig({ defaultModifier: Math.max(-20, diceCfg.defaultModifier - 1) })
                }
                className="px-2.5 py-1.5 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                -
              </button>
              <span className="flex-1 text-center font-mono-tabular text-xs font-semibold text-[var(--text-primary)]">
                {diceCfg.defaultModifier >= 0
                  ? `+${diceCfg.defaultModifier}`
                  : diceCfg.defaultModifier}
              </span>
              <button
                type="button"
                onClick={() =>
                  updateDiceConfig({ defaultModifier: Math.min(20, diceCfg.defaultModifier + 1) })
                }
                className="px-2.5 py-1.5 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                +
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
              Crit &amp; Fumble
            </label>
            <div className="flex items-center gap-1.5">
              <select
                value={diceCfg.critThreshold}
                onChange={(e) =>
                  updateDiceConfig({
                    presetId: 'custom',
                    critThreshold: e.target.value as DiceRollConfig['critThreshold'],
                  })
                }
                aria-label="Critical threshold"
                className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              >
                <option value="max">Crit: Max</option>
                <option value="top2">Crit: Top 2</option>
                <option value="off">Crit: Off</option>
              </select>
              <select
                value={diceCfg.fumbleThreshold}
                onChange={(e) =>
                  updateDiceConfig({
                    presetId: 'custom',
                    fumbleThreshold: e.target.value as DiceRollConfig['fumbleThreshold'],
                  })
                }
                aria-label="Fumble threshold"
                className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              >
                <option value="min">Fumble: 1</option>
                <option value="off">Fumble: Off</option>
              </select>
            </div>
          </div>
        </div>

        {/* Toggle grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
          {(
            [
              {
                key: 'allowAdvantage',
                label: 'Advantage / Disadvantage',
                val: diceCfg.allowAdvantage,
              },
              {
                key: 'allowExploding',
                label: 'Exploding Dice (!)',
                val: diceCfg.allowExploding,
              },
              {
                key: 'allowReroll',
                label: 'Preview & Reroll Before Continuing',
                val: diceCfg.allowReroll,
              },
              {
                key: 'soundFx',
                label: 'Tactile Dice Audio (WebAudio)',
                val: diceCfg.soundFx,
              },
              {
                key: 'showRollBadges',
                label: 'Show Roll Markers in Messages',
                val: diceCfg.showRollBadges,
              },
              {
                key: 'showOutcomeText',
                label: 'Show Outcome Label (Success/Fail)',
                val: diceCfg.showOutcomeText,
              },
              {
                key: 'showBreakdown',
                label: 'Show Individual Die Breakdown',
                val: diceCfg.showBreakdown,
              },
              {
                key: 'autoScrollOnContinue',
                label: 'Keep View Following Continuation',
                val: diceCfg.autoScrollOnContinue,
              },
              {
                key: 'showDiceButton',
                label: 'Chat Header Dice Button',
                val: diceCfg.showDiceButton,
              },
              {
                key: 'showHeaderButton',
                label: 'Chat Header Tack Room Button',
                val: diceCfg.showHeaderButton,
              },
            ] as const
          ).map((item) => (
            <div
              key={item.key}
              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
            >
              <span className="text-[var(--text-secondary)] truncate">{item.label}</span>
              <SegmentedToggle
                checked={item.val}
                onChange={(checked) => updateDiceConfig({ [item.key]: checked })}
                ariaLabel={item.label}
              />
            </div>
          ))}
        </div>

        {/* Persistent Anchor Placement, Divider Style & Custom Trigger Tag */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 border-t border-[var(--border-subtle)]">
          <label className="space-y-1 block">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              Roll Marker Placement
            </span>
            <select
              value={diceCfg.markerPlacement}
              onChange={(e) =>
                updateDiceConfig({
                  markerPlacement: e.target.value as DiceRollConfig['markerPlacement'],
                })
              }
              aria-label="Roll marker placement"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="both">Inline + Top Strip</option>
              <option value="inline">Inline Divider Only</option>
              <option value="top">Top Strip Only</option>
              <option value="footer">Bottom Footer Only</option>
              <option value="off">Hidden</option>
            </select>
          </label>
          <label className="space-y-1 block">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              Inline Divider Style
            </span>
            <select
              value={diceCfg.dividerStyle}
              onChange={(e) =>
                updateDiceConfig({
                  dividerStyle: e.target.value as DiceRollConfig['dividerStyle'],
                })
              }
              aria-label="Inline divider style"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="hairline">Editorial Hairline</option>
              <option value="callout">Tinted Callout</option>
              <option value="compact">Compact Strip</option>
            </select>
          </label>
          <label className="space-y-1 block">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              Trigger Tag Name
            </span>
            <input
              type="text"
              value={diceCfg.customTag}
              onChange={(e) => updateDiceConfig({ customTag: e.target.value })}
              placeholder="roll_dice"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>
        </div>

        {/* Model Prompt Cue */}
        <div className="space-y-1.5 pt-1 border-t border-[var(--border-subtle)]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                Prompt Cue Injection
              </span>
              <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                {diceCfg.injectPromptHint ? `~${cueTokens} tok` : '0 tok'}
              </span>
            </div>
            <SegmentedToggle
              checked={diceCfg.injectPromptHint}
              onChange={(checked) => updateDiceConfig({ injectPromptHint: checked })}
              ariaLabel="Inject dice prompt cue"
            />
          </div>
          {diceCfg.injectPromptHint && (
            <>
              <textarea
                rows={2}
                value={diceCfg.customPromptHint}
                onChange={(e) => updateDiceConfig({ customPromptHint: e.target.value })}
                placeholder={`Auto cue: ${buildDicePromptInstruction({ ...diceCfg, customPromptHint: '' })}`}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              {diceCfg.customPromptHint.trim() && (
                <button
                  type="button"
                  onClick={() => updateDiceConfig({ customPromptHint: '' })}
                  className="text-[10px] text-[var(--accent)] hover:underline"
                >
                  Use automatic cue from preset
                </button>
              )}
            </>
          )}
          <div className="pt-2 space-y-1">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              Continuation Cue Template (optional)
            </span>
            <textarea
              rows={2}
              value={diceCfg.continueCueTemplate}
              onChange={(e) => updateDiceConfig({ continueCueTemplate: e.target.value })}
              placeholder="Supports {{label}}, {{expression}}, {{total}}, {{outcome}}, {{dc}}, {{rolls}}, {{modifier}}, {{tag}}"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
        </div>
      </div>
    );
  };

  const renderModuleRow = (item: ResolvedModuleItem) => {
    const isCompact = normalized.viewLayout === 'compact';
    const isDiceRoll = item.id === 'dice-roll' || item.kind === 'dice-roll';
    const isStatusHud = item.id === 'status-hud';

    if (isCompact) {
      return (
        <div
          key={item.id}
          data-testid={`tack-module-${item.id}`}
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
        >
          <div className="flex items-center justify-between gap-2.5">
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
            <div className="flex items-center gap-1.5 shrink-0">
              {item.source === 'custom' && (
                <button
                  type="button"
                  title="Edit in Module Studio"
                  onClick={() => {
                    setStudioTarget(item);
                    setStudioOpen(true);
                  }}
                  className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
              )}
              {isDiceRoll && item.installed && (
                <button
                  type="button"
                  title="Configure Dice Roll"
                  onClick={() => setDiceConfigOpen((v) => !v)}
                  className={`p-1.5 rounded-md transition-colors ${
                    diceConfigOpen
                      ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                </button>
              )}
              {isStatusHud && item.installed && (
                <button
                  type="button"
                  title="Configure Status HUD"
                  onClick={() => setStatusHudConfigOpen((v) => !v)}
                  className={`p-1.5 rounded-md transition-colors ${
                    statusHudConfigOpen
                      ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                </button>
              )}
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
          {isDiceRoll && item.installed && diceConfigOpen && renderDiceConfigDrawer()}
          {isStatusHud && item.installed && statusHudConfigOpen && (
            <div
              data-testid="status-hud-config-drawer"
              className="mt-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-app)] p-3.5"
            >
              <StatusHudConfigPanel
                config={statusHudCfg}
                onChange={(nextCfg) => commit({ ...normalized, statusHud: nextCfg })}
              />
            </div>
          )}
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
              {item.engine?.category && (
                <>
                  <span>·</span>
                  <span className="capitalize">{item.engine.category}</span>
                </>
              )}
              {item.engine?.tagline && (
                <>
                  <span>·</span>
                  <span>{item.engine.tagline}</span>
                </>
              )}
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
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Install
              </button>
            )}
          </div>
        </div>

        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{item.description}</p>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--border-subtle)]/70">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 text-[11px] text-[var(--text-muted)]">
            {item.engine?.triggerTag && (
              <span className="font-mono">&lt;{item.engine.triggerTag}&gt;</span>
            )}
            {item.engine?.hudWidgets && item.engine.hudWidgets.length > 0 && (
              <span>{item.engine.hudWidgets.length} HUD widgets</span>
            )}
            {item.engine?.commands && item.engine.commands.length > 0 && (
              <span>
                {item.engine.commands.length} command{item.engine.commands.length === 1 ? '' : 's'}
              </span>
            )}
            {item.engine?.themeTokens && (
              <span>Theme tokens</span>
            )}
            {!item.installed && (
              <span className="font-medium text-[var(--accent)]">Ready to install</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {item.engine?.themeTokens && item.installed && (
              <button
                type="button"
                data-testid={`theme-opt-in-${item.id}`}
                aria-pressed={(normalized.themeOptInIds ?? []).includes(item.id)}
                onClick={() => handleToggleThemeOptIn(item)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  (normalized.themeOptInIds ?? []).includes(item.id)
                    ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {(normalized.themeOptInIds ?? []).includes(item.id) ? 'Theme On' : 'Apply Theme'}
              </button>
            )}
            {item.source === 'custom' && (
              <button
                type="button"
                onClick={() => {
                  setStudioTarget(item);
                  setStudioOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <Edit3 className="w-3 h-3" />
                Studio
              </button>
            )}
            {isDiceRoll && item.installed && (
              <button
                type="button"
                data-testid="configure-dice-roll-btn"
                onClick={() => setDiceConfigOpen((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  diceConfigOpen
                    ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" />
                Configure
              </button>
            )}
            {isStatusHud && item.installed && (
              <button
                type="button"
                data-testid="configure-status-hud-btn"
                onClick={() => setStatusHudConfigOpen((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  statusHudConfigOpen
                    ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" />
                Configure
              </button>
            )}
            <button
              type="button"
              onClick={() => handleExportPack(item)}
              title="Export Experience Pack (.pack.json)"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <Package className="w-3 h-3" />
              Pack
            </button>
            <button
              type="button"
              onClick={() => handleExportModule(item)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              <Download className="w-3 h-3" />
              Export
            </button>
            {item.installed && (
              <button
                type="button"
                onClick={() => handleUninstallModule(item)}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] hover:border-[var(--danger)]/50 hover:text-[var(--danger)] transition-colors cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                {item.origin === 'imported' ? 'Remove' : 'Uninstall'}
              </button>
            )}
          </div>
        </div>
        {isDiceRoll && item.installed && diceConfigOpen && renderDiceConfigDrawer()}
        {isStatusHud && item.installed && statusHudConfigOpen && (
          <div
            data-testid="status-hud-config-drawer"
            className="mt-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-app)] p-3.5"
          >
            <StatusHudConfigPanel
              config={statusHudCfg}
              onChange={(nextCfg) => commit({ ...normalized, statusHud: nextCfg })}
            />
          </div>
        )}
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
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-app)] shadow-2xl overflow-hidden">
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
              data-testid="tack-room-new-module-btn"
              onClick={() => {
                setStudioTarget(null);
                setStudioOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap"
            >
              <Plus className="w-3 h-3" />
              New
            </button>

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

          {/* Custom Section (placed above Stable per user spec) */}
          <section aria-label="Custom modules" className="space-y-2.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <div className="flex items-center gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Custom
                </h3>
                <span aria-hidden="true">·</span>
                <span>
                  {scanAvailable === false
                    ? 'Static host (import or build in Studio)'
                    : 'Studio, imported JSON, or /modules'}
                </span>
              </div>
              <span className="font-mono tabular-nums text-[10px]">{customModules.length}</span>
            </div>
            {customModules.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 px-4 py-5 text-center space-y-2">
                <p className="text-xs font-medium text-[var(--text-secondary)]">
                  No custom modules yet
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Click <span className="font-medium text-[var(--text-primary)]">New</span> to open Module Studio, import a <span className="font-mono">.json</span> file, or drop one in <span className="font-mono">/modules</span>.
                </p>
              </div>
            ) : (
              <div className={normalized.viewLayout === 'compact' ? 'space-y-1.5' : 'space-y-2.5'}>
                {customModules.map(renderModuleRow)}
              </div>
            )}
          </section>

          {/* Separator between Custom and Stable */}
          <div className="flex items-center gap-3" role="separator" aria-label="Stable modules">
            <div className="h-px flex-1 bg-[var(--border-strong)]" />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Stable
            </span>
            <div className="h-px flex-1 bg-[var(--border-strong)]" />
          </div>

          {/* Stable Section */}
          <section aria-label="Stable modules" className="space-y-2.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>Built-in first-party modules</span>
              <span className="font-mono tabular-nums text-[10px]">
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
        </div>
      </div>

      {studioOpen && (
        <Suspense fallback={null}>
          <TackRoomStudioModal
            open={studioOpen}
            initialModule={studioTarget}
            reservedIds={new Set(BUILTIN_STABLE_MODULES.map((m) => m.id))}
            onClose={() => {
              setStudioOpen(false);
              setStudioTarget(null);
            }}
            onNotify={onNotify}
            onSave={(mod) => {
              const existed = normalized.customModules.some((m) => m.id === mod.id);
              commit({
                ...normalized,
                customModules: [...normalized.customModules.filter((m) => m.id !== mod.id), mod],
                installedIds: Array.from(new Set([...normalized.installedIds, mod.id])),
                enabledIds: Array.from(new Set([...normalized.enabledIds, mod.id])),
              });
              setStudioOpen(false);
              setStudioTarget(null);
              setInlineNotice({
                kind: 'info',
                text: existed ? `Saved & updated "${mod.name}".` : `Created & enabled "${mod.name}".`,
              });
              onNotify(`Saved module: ${mod.name}`);
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
