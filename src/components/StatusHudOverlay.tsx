import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Minus,
  PanelRight,
  Plus,
  Search,
  Settings2,
  X,
} from 'lucide-react';
import {
  applyAttributesDiff,
  applyInventoryDiff,
  formatMoneyDisplay,
  getConditionsVarKey,
  getCustomVarKey,
  getGearVarKey,
  getInventoryVarKey,
  getMoneyVarKey,
  getVitalVarKeys,
  MAX_STATUS_HUD_CONDITION_NAME_CHARS,
  MAX_STATUS_HUD_CONDITION_NOTE_CHARS,
  MAX_STATUS_HUD_GEAR_VALUE_CHARS,
  parseAttributes,
  parseConditions,
  parseEquippedGear,
  parseInventoryItems,
  readVitalState,
  serializeAttributes,
  serializeConditions,
  serializeEquippedGear,
  serializeInventoryItems,
  tickConditionDurations,
  type StatusHudCondition,
  type StatusHudConditionKind,
  type StatusHudConfig,
  type StatusHudSkin,
  type StatusHudVitalKey,
} from '../core/statusHud';
import type { TackRoomHudTone } from '../core/tackRoom';
import { StatusHudConfigPanel } from './StatusHudConfigPanel';

export type StatusHudDrawerTab = 'vitals' | 'gear' | 'effects' | 'stats' | 'configure';

interface StatusHudOverlayProps {
  config: StatusHudConfig;
  chatVariables: Record<string, string> | undefined;
  barOpen: boolean;
  drawerOpen: boolean;
  activeTab: StatusHudDrawerTab;
  onSelectTab: (tab: StatusHudDrawerTab) => void;
  onToggleBar: () => void;
  onToggleDrawer: () => void;
  onOpenConfigure: () => void;
  onUpdateVars: (patch: Record<string, string>) => void;
  onChangeConfig: (next: StatusHudConfig) => void;
  onClearThreadState: () => void;
}

function getToneClasses(tone: TackRoomHudTone): { bar: string; text: string } {
  switch (tone) {
    case 'emerald':
      return { bar: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400' };
    case 'indigo':
      return { bar: 'bg-indigo-500', text: 'text-indigo-600 dark:text-indigo-400' };
    case 'amber':
      return { bar: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400' };
    case 'danger':
      return { bar: 'bg-[var(--danger)]', text: 'text-[var(--danger)]' };
    default:
      return { bar: 'bg-[var(--accent)]', text: 'text-[var(--accent)]' };
  }
}

function getSkinClasses(skin: StatusHudSkin): {
  surface: string;
  divider: string;
  labelFont: string;
} {
  switch (skin) {
    case 'brass':
      return {
        surface:
          'border-amber-600/35 bg-[var(--bg-surface)]/95 shadow-[inset_0_1px_0_rgba(217,164,75,0.22)]',
        divider: 'border-amber-600/20',
        labelFont: 'font-display tracking-tight',
      };
    case 'arcane':
      return {
        surface:
          'border-indigo-400/30 bg-[var(--bg-surface)]/85 backdrop-blur-md shadow-[inset_0_1px_0_rgba(129,140,248,0.22)]',
        divider: 'border-indigo-400/20',
        labelFont: 'tracking-wide',
      };
    case 'mono':
      return {
        surface: 'border-[var(--border-strong)] bg-[var(--bg-app)]/98',
        divider: 'border-[var(--border-strong)]/60',
        labelFont: 'font-mono uppercase tracking-wider',
      };
    default:
      return {
        surface: 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/96 backdrop-blur-sm',
        divider: 'border-[var(--border-subtle)]',
        labelFont: '',
      };
  }
}

export const StatusHudOverlay: React.FC<StatusHudOverlayProps> = ({
  config,
  chatVariables,
  barOpen,
  drawerOpen,
  activeTab,
  onSelectTab,
  onToggleBar,
  onToggleDrawer,
  onOpenConfigure,
  onUpdateVars,
  onChangeConfig,
  onClearThreadState,
}) => {
  const [editingVital, setEditingVital] = useState<string | null>(null);
  const [vitalValDraft, setVitalValDraft] = useState('');
  const [vitalMaxDraft, setVitalMaxDraft] = useState('');
  const [editingMoney, setEditingMoney] = useState(false);
  const [moneyDraft, setMoneyDraft] = useState('');
  const [invDraft, setInvDraft] = useState('');
  const [invQtyDraft, setInvQtyDraft] = useState('1');
  const [invSearch, setInvSearch] = useState('');
  const [editingSlot, setEditingSlot] = useState<string | null>(null);
  const [slotDraft, setSlotDraft] = useState('');
  const [condName, setCondName] = useState('');
  const [condKind, setCondKind] = useState<StatusHudConditionKind>('buff');
  const [condTurns, setCondTurns] = useState('');
  const [condNote, setCondNote] = useState('');
  const [customDrafts, setCustomDrafts] = useState<Record<string, string>>({});
  const [attrKeyDrafts, setAttrKeyDrafts] = useState<Record<string, string>>({});
  const [attrValDrafts, setAttrValDrafts] = useState<Record<string, string>>({});

  const skin = getSkinClasses(config.skin);

  const enabledVitals = useMemo(
    () =>
      (['hp', 'mp', 'stamina', 'shield'] as StatusHudVitalKey[]).filter(
        (k) => config.vitals[k].enabled
      ),
    [config.vitals]
  );
  const enabledCustom = useMemo(
    () => config.customFields.filter((f) => f.enabled),
    [config.customFields]
  );

  const inventoryItems = useMemo(
    () => parseInventoryItems(chatVariables?.[getInventoryVarKey()]),
    [chatVariables]
  );
  const equippedGear = useMemo(
    () => parseEquippedGear(chatVariables?.[getGearVarKey()]),
    [chatVariables]
  );
  const conditions = useMemo(
    () => parseConditions(chatVariables?.[getConditionsVarKey()]),
    [chatVariables]
  );

  const filteredInv = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    if (!q) return inventoryItems;
    return inventoryItems.filter((i) => i.name.toLowerCase().includes(q));
  }, [inventoryItems, invSearch]);

  const showBar = config.placement === 'bar' || config.placement === 'both';
  const showDrawer = config.placement === 'drawer' || config.placement === 'both';

  const tabs: Array<{ id: StatusHudDrawerTab; label: string }> = useMemo(() => {
    const out: Array<{ id: StatusHudDrawerTab; label: string }> = [];
    if (enabledVitals.length > 0 || config.money.enabled) {
      out.push({ id: 'vitals', label: 'Vitals' });
    }
    if (config.inventory.enabled || config.equippedGear.enabled) {
      out.push({ id: 'gear', label: 'Gear & Pack' });
    }
    if (config.conditions.enabled) {
      out.push({ id: 'effects', label: 'Effects' });
    }
    if (enabledCustom.length > 0) {
      out.push({ id: 'stats', label: 'Stats' });
    }
    out.push({ id: 'configure', label: 'Configure' });
    return out;
  }, [enabledVitals.length, config.money.enabled, config.inventory.enabled, config.equippedGear.enabled, config.conditions.enabled, enabledCustom.length]);

  const resolvedTab = tabs.some((t) => t.id === activeTab) ? activeTab : tabs[0].id;

  const commitVitalEdit = (key: StatusHudVitalKey | string, fallbackMax: number) => {
    const { valKey, maxKey } = getVitalVarKeys(key);
    const trimmedVal = vitalValDraft.trim();
    const trimmedMax = vitalMaxDraft.trim();
    const patch: Record<string, string> = {};
    if (trimmedVal === '') {
      patch[valKey] = '';
    } else {
      const n = Number.parseFloat(trimmedVal);
      if (Number.isFinite(n)) patch[valKey] = String(Math.max(0, Math.round(n)));
    }
    if (trimmedMax !== '') {
      const m = Number.parseFloat(trimmedMax);
      if (Number.isFinite(m) && m > 0) patch[maxKey] = String(Math.round(m));
    } else if (patch[valKey] && !readVitalState(chatVariables, key).max) {
      patch[maxKey] = String(fallbackMax);
    }
    onUpdateVars(patch);
    setEditingVital(null);
  };

  const adjustVital = (key: StatusHudVitalKey | string, defaultMax: number, delta: number) => {
    const { valKey, maxKey } = getVitalVarKeys(key);
    const st = readVitalState(chatVariables, key);
    const max = st.max ?? defaultMax;
    const curr = st.value ?? (delta < 0 ? max : 0);
    const next = Math.max(0, Math.min(max, Math.round(curr + delta)));
    onUpdateVars({
      [valKey]: String(next),
      ...(st.max === null ? { [maxKey]: String(max) } : {}),
    });
  };

  const adjustMoney = (delta: number) => {
    const k = getMoneyVarKey();
    const curr = Number.parseFloat(chatVariables?.[k] ?? '');
    const base = Number.isFinite(curr) ? curr : 0;
    onUpdateVars({ [k]: String(Math.max(0, Math.round((base + delta) * 100) / 100)) });
  };

  const renderVitalItem = (key: StatusHudVitalKey, compactBar: boolean) => {
    const vCfg = config.vitals[key];
    const st = readVitalState(chatVariables, key);
    const tone = getToneClasses(vCfg.tone);
    const isEditing = editingVital === key;
    const pct =
      st.value !== null ? Math.max(0, Math.min(100, (st.value / (st.max ?? vCfg.defaultMax)) * 100)) : 0;

    if (isEditing) {
      return (
        <form
          key={key}
          onSubmit={(e) => {
            e.preventDefault();
            commitVitalEdit(key, vCfg.defaultMax);
          }}
          className="flex items-center gap-1.5 text-[11px]"
        >
          <span className={`font-semibold text-[var(--text-primary)] ${skin.labelFont}`}>
            {vCfg.label}
          </span>
          <input
            type="number"
            autoFocus
            value={vitalValDraft}
            onChange={(e) => setVitalValDraft(e.target.value)}
            placeholder="—"
            className="w-14 rounded border border-[var(--accent)] bg-[var(--bg-input)] px-1.5 py-0.5 font-mono tabular-nums text-[11px] text-[var(--text-primary)] focus:outline-none"
          />
          <span className="text-[var(--text-muted)]">/</span>
          <input
            type="number"
            value={vitalMaxDraft}
            onChange={(e) => setVitalMaxDraft(e.target.value)}
            placeholder={String(vCfg.defaultMax)}
            className="w-14 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1.5 py-0.5 font-mono tabular-nums text-[11px] text-[var(--text-primary)] focus:outline-none"
          />
          <button
            type="submit"
            className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-fg)] cursor-pointer"
          >
            Set
          </button>
          <button
            type="button"
            onClick={() => setEditingVital(null)}
            className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </form>
      );
    }

    return (
      <div
        key={key}
        className={`flex items-center gap-2 ${compactBar ? 'min-w-[132px]' : 'py-1.5 border-b border-[var(--border-subtle)]/70'}`}
      >
        <button
          type="button"
          disabled={!config.showEditControls}
          onClick={() => {
            setVitalValDraft(st.value !== null ? String(st.value) : '');
            setVitalMaxDraft(st.max !== null ? String(st.max) : '');
            setEditingVital(key);
          }}
          title={config.showEditControls ? `Edit ${vCfg.label}` : vCfg.label}
          className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer disabled:cursor-default group"
        >
          <span
            className={`text-[11px] font-semibold text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] whitespace-nowrap ${skin.labelFont}`}
          >
            {vCfg.label}
          </span>
          {vCfg.showBar && (
            <div className="flex-1 min-w-[44px] h-1.5 rounded-full bg-[var(--bg-input)] overflow-hidden border border-[var(--border-subtle)]">
              {st.value !== null && (
                <div
                  className={`h-full transition-all duration-200 ${tone.bar}`}
                  style={{ width: `${pct}%` }}
                />
              )}
            </div>
          )}
          <span
            className={`font-mono tabular-nums text-[11px] font-semibold whitespace-nowrap ${
              st.value !== null ? tone.text : 'text-[var(--text-muted)]'
            }`}
          >
            {st.value !== null ? `${st.value}${st.max ? `/${st.max}` : ''}` : '—'}
          </span>
        </button>
        {config.showEditControls && (
          <div className="inline-flex items-center shrink-0">
            <button
              type="button"
              onClick={() => adjustVital(key, vCfg.defaultMax, -1)}
              aria-label={`Decrease ${vCfg.label}`}
              className="min-w-[24px] min-h-[24px] inline-flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Minus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => adjustVital(key, vCfg.defaultMax, 1)}
              aria-label={`Increase ${vCfg.label}`}
              className="min-w-[24px] min-h-[24px] inline-flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderMoneyItem = (compactBar: boolean) => {
    if (!config.money.enabled) return null;
    const raw = chatVariables?.[getMoneyVarKey()];
    const display = formatMoneyDisplay(raw, config.money);

    if (editingMoney) {
      return (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onUpdateVars({ [getMoneyVarKey()]: moneyDraft.trim() });
            setEditingMoney(false);
          }}
          className="inline-flex items-center gap-1.5 text-[11px]"
        >
          <span className={`font-semibold text-[var(--text-primary)] ${skin.labelFont}`}>
            {config.money.label}
          </span>
          <input
            type="number"
            autoFocus
            value={moneyDraft}
            onChange={(e) => setMoneyDraft(e.target.value)}
            placeholder="—"
            className="w-20 rounded border border-[var(--accent)] bg-[var(--bg-input)] px-1.5 py-0.5 font-mono tabular-nums text-[11px] text-[var(--text-primary)] focus:outline-none"
          />
          <button
            type="submit"
            className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-fg)] cursor-pointer"
          >
            Set
          </button>
        </form>
      );
    }

    return (
      <div
        className={`flex items-center gap-1.5 ${
          compactBar ? 'whitespace-nowrap' : 'justify-between py-1.5 border-b border-[var(--border-subtle)]/70'
        }`}
      >
        <button
          type="button"
          disabled={!config.showEditControls}
          onClick={() => {
            setMoneyDraft(raw ?? '');
            setEditingMoney(true);
          }}
          className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer disabled:cursor-default"
        >
          <span className={`text-[var(--text-muted)] ${skin.labelFont}`}>{config.money.label}</span>
          <span
            className={`font-mono tabular-nums font-semibold ${
              raw !== undefined && raw.trim() !== ''
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-[var(--text-muted)]'
            }`}
          >
            {display}
          </span>
        </button>
        {config.showEditControls && (
          <div className="inline-flex items-center">
            <button
              type="button"
              onClick={() => adjustMoney(-1)}
              aria-label={`Decrease ${config.money.label}`}
              className="min-w-[24px] min-h-[24px] inline-flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Minus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => adjustMoney(1)}
              aria-label={`Increase ${config.money.label}`}
              className="min-w-[24px] min-h-[24px] inline-flex items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const buffsCount = conditions.filter((c) => c.kind === 'buff').length;
  const debuffsCount = conditions.filter((c) => c.kind === 'debuff').length;

  return (
    <>
      {/* Dropdown Bar (Desktop horizontal strip, Mobile 2-column grid) */}
      {showBar && barOpen && (
        <div
          data-testid="status-hud-bar"
          className={`relative z-20 border-b ${skin.surface} ${skin.divider}`}
        >
          <div
            className={`max-w-4xl mx-auto px-3 sm:px-6 ${
              config.compactMode ? 'py-1.5' : 'py-2.5'
            } flex flex-col gap-2`}
          >
            <div className="grid grid-cols-2 md:flex md:flex-wrap md:items-center gap-x-5 gap-y-2">
              {enabledVitals.map((k) => renderVitalItem(k, true))}
              {renderMoneyItem(true)}
              {config.inventory.enabled && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectTab('gear');
                    if (!drawerOpen && showDrawer) onToggleDrawer();
                  }}
                  className="inline-flex items-center gap-1.5 text-[11px] whitespace-nowrap cursor-pointer text-left"
                >
                  <span className={`text-[var(--text-muted)] ${skin.labelFont}`}>
                    {config.inventory.label}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-[var(--text-primary)]">
                    {inventoryItems.length}
                    {config.inventory.maxSlots > 0 ? `/${config.inventory.maxSlots}` : ''}
                  </span>
                </button>
              )}
              {config.conditions.enabled && conditions.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectTab('effects');
                    if (!drawerOpen && showDrawer) onToggleDrawer();
                  }}
                  className="inline-flex items-center gap-1.5 text-[11px] whitespace-nowrap cursor-pointer text-left"
                >
                  {buffsCount > 0 && (
                    <span className="font-medium text-emerald-600 dark:text-emerald-400">
                      {buffsCount} Buff{buffsCount === 1 ? '' : 's'}
                    </span>
                  )}
                  {buffsCount > 0 && debuffsCount > 0 && (
                    <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                  )}
                  {debuffsCount > 0 && (
                    <span className="font-medium text-[var(--danger)]">
                      {debuffsCount} Debuff{debuffsCount === 1 ? '' : 's'}
                    </span>
                  )}
                  {buffsCount === 0 && debuffsCount === 0 && (
                    <span className="font-medium text-[var(--text-secondary)]">
                      {conditions.length} Effect{conditions.length === 1 ? '' : 's'}
                    </span>
                  )}
                </button>
              )}

              {/* Right-side compact actions */}
              <div className="col-span-2 md:col-span-1 md:ml-auto flex items-center justify-end gap-1 pt-0.5 md:pt-0">
                {showDrawer && (
                  <button
                    type="button"
                    onClick={onToggleDrawer}
                    aria-label={drawerOpen ? 'Close Status Drawer' : 'Open Status Drawer'}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
                  >
                    <PanelRight className="w-3 h-3" />
                    <span>Details</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenConfigure}
                  aria-label="Configure Status HUD"
                  title="Configure Status HUD"
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer whitespace-nowrap"
                >
                  <Settings2 className="w-3 h-3" />
                  <span className="hidden sm:inline">Configure</span>
                </button>
                <button
                  type="button"
                  onClick={onToggleBar}
                  aria-label="Collapse Status Bar"
                  className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Subtle collapse toggle only when Bar mode is active and closed */}
      {showBar && !barOpen && (
        <div className="flex justify-center border-b border-[var(--border-subtle)]/40 bg-[var(--bg-app)]/70">
          <button
            type="button"
            onClick={onToggleBar}
            className="inline-flex items-center gap-1 px-3 py-0.5 text-[10px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <span>HUD</span>
            <ChevronDown className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Drawer (Desktop: Right docked panel | Mobile: Slide-up bottom sheet) */}
      {showDrawer && drawerOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/35 md:bg-transparent md:pointer-events-none"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onToggleDrawer();
          }}
        >
          <aside
            data-testid="status-hud-drawer"
            className={`pointer-events-auto fixed bottom-0 left-0 right-0 max-h-[80vh] rounded-t-2xl border-t md:top-0 md:bottom-0 md:left-auto md:right-0 md:max-h-none md:w-[22.5rem] md:rounded-none md:border-t-0 md:border-l flex flex-col shadow-2xl ${skin.surface} ${skin.divider}`}
          >
            {/* Mobile drag handle */}
            <div className="md:hidden w-10 h-1 rounded-full bg-[var(--border-strong)] mx-auto mt-2.5 mb-1 shrink-0" />

            {/* Drawer Header */}
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border-subtle)] shrink-0">
              <div className="min-w-0">
                <h3 className={`text-sm font-semibold text-[var(--text-primary)] ${skin.labelFont}`}>
                  Status HUD
                </h3>
                <p className="text-[11px] text-[var(--text-muted)] truncate">
                  {config.showEditControls ? 'Live thread tracker · tap any value to edit' : 'Live thread tracker'}
                </p>
              </div>
              <button
                type="button"
                onClick={onToggleDrawer}
                aria-label="Close Status HUD"
                className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Tabs */}
            <div
              role="tablist"
              aria-label="Status HUD sections"
              className="flex items-center gap-1 px-3 py-2 border-b border-[var(--border-subtle)] overflow-x-auto shrink-0"
            >
              {tabs.map((tab) => {
                const active = resolvedTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onSelectTab(tab.id)}
                    className={`min-h-[34px] px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Body */}
            <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 space-y-4">
              {resolvedTab === 'vitals' && (
                <div className="space-y-1">
                  {enabledVitals.map((k) => renderVitalItem(k, false))}
                  {renderMoneyItem(false)}
                  {enabledVitals.length === 0 && !config.money.enabled && (
                    <p className="text-xs text-[var(--text-muted)]">
                      No vitals enabled. Turn them on in Configure.
                    </p>
                  )}
                </div>
              )}

              {resolvedTab === 'gear' && (
                <div className="space-y-5">
                  {config.equippedGear.enabled && (
                    <div className="space-y-2">
                      <div className={`text-xs font-semibold text-[var(--text-primary)] ${skin.labelFont}`}>
                        {config.equippedGear.label}
                      </div>
                      <div className="space-y-1">
                        {config.equippedGear.slots.map((slot) => {
                          const equipped = equippedGear[slot] ?? '';
                          const isEditing = editingSlot === slot;
                          return (
                            <div
                              key={slot}
                              className="flex items-center justify-between gap-2 py-1.5 border-b border-[var(--border-subtle)]/70 text-xs"
                            >
                              <span className="text-[var(--text-muted)] shrink-0">{slot}</span>
                              {isEditing ? (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const next = { ...equippedGear };
                                    if (slotDraft.trim()) {
                                      next[slot] = slotDraft.trim().slice(0, MAX_STATUS_HUD_GEAR_VALUE_CHARS);
                                    }
                                    else delete next[slot];
                                    onUpdateVars({ [getGearVarKey()]: serializeEquippedGear(next) });
                                    setEditingSlot(null);
                                  }}
                                  className="flex items-center gap-1 flex-1 min-w-0 justify-end"
                                >
                                  <input
                                    type="text"
                                    autoFocus
                                    value={slotDraft}
                                    onChange={(e) => setSlotDraft(e.target.value)}
                                    placeholder="Empty"
                                    className="w-full max-w-[160px] rounded border border-[var(--accent)] bg-[var(--bg-input)] px-2 py-1 text-xs text-[var(--text-primary)] focus:outline-none"
                                  />
                                  <button
                                    type="submit"
                                    className="rounded bg-[var(--accent)] px-2 py-1 text-[10px] font-semibold text-[var(--accent-fg)] cursor-pointer"
                                  >
                                    Save
                                  </button>
                                </form>
                              ) : (
                                <button
                                  type="button"
                                  disabled={!config.showEditControls}
                                  onClick={() => {
                                    setSlotDraft(equipped);
                                    setEditingSlot(slot);
                                  }}
                                  className="inline-flex items-center gap-1 text-right truncate max-w-[190px] cursor-pointer disabled:cursor-default"
                                >
                                  <span
                                    className={
                                      equipped
                                        ? 'font-medium text-[var(--text-primary)] truncate'
                                        : 'text-[var(--text-muted)]'
                                    }
                                  >
                                    {equipped || 'Empty'}
                                  </span>
                                  {config.showEditControls && (
                                    <ChevronRight className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                                  )}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {config.inventory.enabled && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className={`text-xs font-semibold text-[var(--text-primary)] ${skin.labelFont}`}>
                          {config.inventory.label}
                        </span>
                        <span className="font-mono tabular-nums text-[11px] text-[var(--text-muted)]">
                          {inventoryItems.length}
                          {config.inventory.maxSlots > 0 ? `/${config.inventory.maxSlots}` : ''}
                        </span>
                      </div>

                      {inventoryItems.length > 6 && (
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={invSearch}
                            onChange={(e) => setInvSearch(e.target.value)}
                            placeholder="Filter items..."
                            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-8 pr-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                          />
                        </div>
                      )}

                      {filteredInv.length === 0 ? (
                        <p className="text-xs text-[var(--text-muted)] py-1">Empty</p>
                      ) : (
                        <ul className="space-y-1">
                          {filteredInv.map((item, idx) => (
                            <li
                              key={`${item.name}-${idx}`}
                              className="flex items-center justify-between gap-2 py-1.5 border-b border-[var(--border-subtle)]/70 text-xs"
                            >
                              <span className="text-[var(--text-primary)] truncate flex-1">
                                {item.name}
                              </span>
                              {config.inventory.showQuantity && (
                                <div className="inline-flex items-center gap-1 shrink-0">
                                  {config.showEditControls && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const next = inventoryItems
                                          .map((it) =>
                                            it.name === item.name ? { ...it, qty: it.qty - 1 } : it
                                          )
                                          .filter((it) => it.qty > 0);
                                        onUpdateVars({
                                          [getInventoryVarKey()]: serializeInventoryItems(next),
                                        });
                                      }}
                                      aria-label={`Remove one ${item.name}`}
                                      className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                    >
                                      <Minus className="w-3 h-3" />
                                    </button>
                                  )}
                                  <span className="font-mono tabular-nums text-[11px] text-[var(--text-secondary)] min-w-[1.5rem] text-center">
                                    x{item.qty}
                                  </span>
                                  {config.showEditControls && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const next = inventoryItems.map((it) =>
                                          it.name === item.name ? { ...it, qty: it.qty + 1 } : it
                                        );
                                        onUpdateVars({
                                          [getInventoryVarKey()]: serializeInventoryItems(next),
                                        });
                                      }}
                                      aria-label={`Add one ${item.name}`}
                                      className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              )}
                              {config.showEditControls && (
                                <button
                                  type="button"
                                  aria-label={`Remove ${item.name}`}
                                  onClick={() => {
                                    const next = inventoryItems.filter((it) => it.name !== item.name);
                                    onUpdateVars({
                                      [getInventoryVarKey()]: serializeInventoryItems(next),
                                    });
                                  }}
                                  className="p-1 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}

                      {config.showEditControls && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const name = invDraft.trim();
                            if (!name) return;
                            const qty = Math.max(1, Number.parseInt(invQtyDraft, 10) || 1);
                            const diff = qty > 1 ? `+${name} x${qty}` : `+${name}`;
                            onUpdateVars({
                              [getInventoryVarKey()]: applyInventoryDiff(
                                chatVariables?.[getInventoryVarKey()],
                                diff
                              ),
                            });
                            setInvDraft('');
                            setInvQtyDraft('1');
                          }}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            type="text"
                            value={invDraft}
                            onChange={(e) => setInvDraft(e.target.value)}
                            placeholder="Add item..."
                            className="flex-1 min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                          />
                          {config.inventory.showQuantity && (
                            <input
                              type="number"
                              min={1}
                              max={999}
                              value={invQtyDraft}
                              onChange={(e) => setInvQtyDraft(e.target.value)}
                              className="w-12 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1.5 py-1.5 text-xs font-mono tabular-nums text-center text-[var(--text-primary)]"
                            />
                          )}
                          <button
                            type="submit"
                            className="min-h-[34px] rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] cursor-pointer"
                          >
                            Add
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              )}

              {resolvedTab === 'effects' && config.conditions.enabled && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className={`text-xs font-semibold text-[var(--text-primary)] ${skin.labelFont}`}>
                      Buffs, Debuffs & {config.conditions.label}
                    </span>
                    {config.showEditControls && conditions.some((c) => c.turns !== undefined) && (
                      <button
                        type="button"
                        onClick={() => {
                          const ticked = tickConditionDurations(chatVariables);
                          if (ticked.changed) {
                            onUpdateVars({ [getConditionsVarKey()]: ticked.nextValue });
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <Clock className="w-3 h-3" />
                        Tick -1 Turn
                      </button>
                    )}
                  </div>

                  {conditions.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)]">No active effects.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {conditions.map((c, idx) => (
                        <li
                          key={`${c.name}-${idx}`}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)]/60 px-2.5 py-2 flex items-start justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-semibold text-[var(--text-primary)]">
                                {c.name}
                              </span>
                              <span
                                className={`text-[10px] font-medium ${
                                  c.kind === 'buff'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : c.kind === 'debuff'
                                      ? 'text-[var(--danger)]'
                                      : 'text-[var(--text-muted)]'
                                }`}
                              >
                                {c.kind === 'buff'
                                  ? 'Buff'
                                  : c.kind === 'debuff'
                                    ? 'Debuff'
                                    : 'Effect'}
                              </span>
                              {config.conditions.showDuration && c.turns !== undefined && (
                                <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)]">
                                  · {c.turns}t
                                </span>
                              )}
                            </div>
                            {c.note && (
                              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                                {c.note}
                              </p>
                            )}
                          </div>
                          {config.showEditControls && (
                            <div className="flex items-center gap-1 shrink-0">
                              {c.turns !== undefined && (
                                <button
                                  type="button"
                                  title="Decrease duration by 1"
                                  onClick={() => {
                                    const next: StatusHudCondition[] = conditions
                                      .map((item, i) =>
                                        i === idx && item.turns !== undefined
                                          ? { ...item, turns: item.turns - 1 }
                                          : item
                                      )
                                      .filter((item) => item.turns === undefined || item.turns > 0);
                                    onUpdateVars({
                                      [getConditionsVarKey()]: serializeConditions(next),
                                    });
                                  }}
                                  className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                aria-label={`Remove ${c.name}`}
                                onClick={() => {
                                  const next = conditions.filter((_, i) => i !== idx);
                                  onUpdateVars({
                                    [getConditionsVarKey()]: serializeConditions(next),
                                  });
                                }}
                                className="p-0.5 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {config.showEditControls && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const name = condName.trim();
                        if (!name) return;
                        const turnsNum = Number.parseInt(condTurns, 10);
                        const next: StatusHudCondition[] = [
                          ...conditions,
                          {
                            name: name.slice(0, MAX_STATUS_HUD_CONDITION_NAME_CHARS),
                            kind: condKind,
                            ...(Number.isFinite(turnsNum) && turnsNum > 0
                              ? { turns: Math.min(999, turnsNum) }
                              : {}),
                            ...(condNote.trim()
                              ? { note: condNote.trim().slice(0, MAX_STATUS_HUD_CONDITION_NOTE_CHARS) }
                              : {}),
                          },
                        ];
                        onUpdateVars({ [getConditionsVarKey()]: serializeConditions(next) });
                        setCondName('');
                        setCondTurns('');
                        setCondNote('');
                      }}
                      className="space-y-1.5 pt-2 border-t border-[var(--border-subtle)]"
                    >
                      <div className="grid grid-cols-3 gap-1.5">
                        <input
                          type="text"
                          value={condName}
                          onChange={(e) => setCondName(e.target.value)}
                          placeholder="Effect name..."
                          className="col-span-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                        <select
                          value={condKind}
                          onChange={(e) => setCondKind(e.target.value as StatusHudConditionKind)}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1.5 py-1.5 text-xs text-[var(--text-primary)]"
                        >
                          <option value="buff">Buff</option>
                          <option value="debuff">Debuff</option>
                          <option value="neutral">Note</option>
                        </select>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={condNote}
                          onChange={(e) => setCondNote(e.target.value)}
                          placeholder="Optional note..."
                          className="flex-1 min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                        {config.conditions.showDuration && (
                          <input
                            type="number"
                            min={1}
                            max={999}
                            value={condTurns}
                            onChange={(e) => setCondTurns(e.target.value)}
                            placeholder="Turns"
                            className="w-16 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1.5 text-xs font-mono tabular-nums text-[var(--text-primary)]"
                          />
                        )}
                        <button
                          type="submit"
                          className="min-h-[34px] rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] cursor-pointer"
                        >
                          Add
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {resolvedTab === 'stats' && (
                <div className="space-y-4">
                  {enabledCustom.map((cf) => {
                    const varKey = getCustomVarKey(cf.key);
                    const raw = chatVariables?.[varKey];
                    const tone = getToneClasses(cf.tone ?? 'accent');

                    if (cf.type === 'bar') {
                      const st = readVitalState(chatVariables, cf.key);
                      const max = st.max ?? cf.defaultMax ?? 100;
                      const pct = st.value !== null ? Math.max(0, Math.min(100, (st.value / max) * 100)) : 0;
                      return (
                        <div key={cf.id} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-[var(--text-primary)]">{cf.label}</span>
                            <span className={`font-mono tabular-nums font-semibold ${st.value !== null ? tone.text : 'text-[var(--text-muted)]'}`}>
                              {st.value !== null ? `${st.value}/${max}${cf.unit ?? ''}` : '—'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-1.5 rounded-full bg-[var(--bg-input)] overflow-hidden border border-[var(--border-subtle)]">
                              {st.value !== null && (
                                <div className={`h-full ${tone.bar}`} style={{ width: `${pct}%` }} />
                              )}
                            </div>
                            {config.showEditControls && (
                              <div className="inline-flex items-center">
                                <button
                                  type="button"
                                  onClick={() => adjustVital(cf.key, cf.defaultMax ?? 100, -1)}
                                  className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => adjustVital(cf.key, cf.defaultMax ?? 100, 1)}
                                  className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    }

                    if (cf.type === 'counter') {
                      const num = raw !== undefined && raw.trim() !== '' ? Number.parseFloat(raw) : null;
                      return (
                        <div key={cf.id} className="flex items-center justify-between py-1 border-b border-[var(--border-subtle)]/70 text-xs">
                          <span className="font-medium text-[var(--text-primary)]">{cf.label}</span>
                          <div className="inline-flex items-center gap-1.5">
                            <span className={`font-mono tabular-nums font-semibold ${num !== null && Number.isFinite(num) ? tone.text : 'text-[var(--text-muted)]'}`}>
                              {num !== null && Number.isFinite(num) ? `${num}${cf.unit ?? ''}` : '—'}
                            </span>
                            {config.showEditControls && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onUpdateVars({ [varKey]: String((num !== null && Number.isFinite(num) ? num : 0) - 1) })}
                                  className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onUpdateVars({ [varKey]: String((num !== null && Number.isFinite(num) ? num : 0) + 1) })}
                                  className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    }

                    if (cf.type === 'toggle') {
                      const on = raw?.trim().toLowerCase() === 'true';
                      return (
                        <div key={cf.id} className="flex items-center justify-between py-1 border-b border-[var(--border-subtle)]/70 text-xs">
                          <span className="font-medium text-[var(--text-primary)]">{cf.label}</span>
                          <button
                            type="button"
                            onClick={() => onUpdateVars({ [varKey]: on ? 'false' : 'true' })}
                            className={`rounded border px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
                              on
                                ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                                : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                            }`}
                          >
                            {on ? 'On' : 'Off'}
                          </button>
                        </div>
                      );
                    }

                    if (cf.type === 'list') {
                      const listItems = parseInventoryItems(raw);
                      const draft = customDrafts[cf.id] ?? '';
                      return (
                        <div key={cf.id} className="space-y-1.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-[var(--text-primary)]">{cf.label}</span>
                            <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)]">{listItems.length}</span>
                          </div>
                          {listItems.length === 0 ? (
                            <p className="text-[11px] text-[var(--text-muted)]">Empty</p>
                          ) : (
                            <ul className="space-y-1">
                              {listItems.map((it, idx) => (
                                <li key={`${it.name}-${idx}`} className="flex items-center justify-between text-xs border-b border-[var(--border-subtle)]/60 pb-1">
                                  <span className="truncate">{it.name}</span>
                                  {config.showEditControls && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdateVars({
                                          [varKey]: serializeInventoryItems(listItems.filter((_, i) => i !== idx)),
                                        })
                                      }
                                      className="p-0.5 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                          {config.showEditControls && (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (!draft.trim()) return;
                                onUpdateVars({ [varKey]: applyInventoryDiff(raw, `+${draft.trim()}`) });
                                setCustomDrafts((p) => ({ ...p, [cf.id]: '' }));
                              }}
                              className="flex items-center gap-1.5"
                            >
                              <input
                                type="text"
                                value={draft}
                                onChange={(e) => setCustomDrafts((p) => ({ ...p, [cf.id]: e.target.value }))}
                                placeholder={`Add ${cf.label.toLowerCase()}...`}
                                className="flex-1 min-w-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs text-[var(--text-primary)]"
                              />
                              <button type="submit" className="rounded bg-[var(--accent)] px-2 py-1 text-[10px] font-semibold text-[var(--accent-fg)] cursor-pointer">
                                Add
                              </button>
                            </form>
                          )}
                        </div>
                      );
                    }

                    if (cf.type === 'attributes') {
                      const entries = parseAttributes(raw);
                      const kDraft = attrKeyDrafts[cf.id] ?? '';
                      const vDraft = attrValDrafts[cf.id] ?? '';
                      return (
                        <div key={cf.id} className="space-y-2">
                          <span className="block text-xs font-semibold text-[var(--text-primary)]">{cf.label}</span>
                          {entries.length === 0 ? (
                            <p className="text-[11px] text-[var(--text-muted)]">Empty</p>
                          ) : (
                            <div className="grid grid-cols-2 gap-1.5">
                              {entries.map((entry) => (
                                <div
                                  key={entry.key}
                                  className="flex items-center justify-between rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs"
                                >
                                  <span className="text-[var(--text-muted)] truncate">{entry.key}</span>
                                  <span className="inline-flex items-center gap-1 font-mono tabular-nums font-semibold text-[var(--text-primary)]">
                                    {entry.value || '—'}
                                    {config.showEditControls && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onUpdateVars({
                                            [varKey]: serializeAttributes(
                                              entries.filter((e) => e.key !== entry.key)
                                            ),
                                          })
                                        }
                                        className="text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                                      >
                                        <X className="w-2.5 h-2.5" />
                                      </button>
                                    )}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                          {config.showEditControls && (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (!kDraft.trim()) return;
                                onUpdateVars({
                                  [varKey]: applyAttributesDiff(raw, `${kDraft.trim()}=${vDraft.trim()}`),
                                });
                                setAttrKeyDrafts((p) => ({ ...p, [cf.id]: '' }));
                                setAttrValDrafts((p) => ({ ...p, [cf.id]: '' }));
                              }}
                              className="flex items-center gap-1"
                            >
                              <input
                                type="text"
                                value={kDraft}
                                onChange={(e) => setAttrKeyDrafts((p) => ({ ...p, [cf.id]: e.target.value }))}
                                placeholder="STR"
                                className="w-20 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs text-[var(--text-primary)]"
                              />
                              <input
                                type="text"
                                value={vDraft}
                                onChange={(e) => setAttrValDrafts((p) => ({ ...p, [cf.id]: e.target.value }))}
                                placeholder="14"
                                className="flex-1 min-w-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono tabular-nums text-[var(--text-primary)]"
                              />
                              <button type="submit" className="rounded bg-[var(--accent)] px-2 py-1 text-[10px] font-semibold text-[var(--accent-fg)] cursor-pointer">
                                Set
                              </button>
                            </form>
                          )}
                        </div>
                      );
                    }

                    // text
                    return (
                      <label key={cf.id} className="block space-y-1 text-xs">
                        <span className="font-semibold text-[var(--text-primary)]">{cf.label}</span>
                        <input
                          type="text"
                          value={raw ?? ''}
                          disabled={!config.showEditControls}
                          onChange={(e) => onUpdateVars({ [varKey]: e.target.value })}
                          placeholder="—"
                          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                        />
                      </label>
                    );
                  })}
                </div>
              )}

              {resolvedTab === 'configure' && (
                <StatusHudConfigPanel
                  config={config}
                  chatVariables={chatVariables}
                  onChange={onChangeConfig}
                  onClearThreadState={onClearThreadState}
                  compact
                />
              )}
            </div>
          </aside>
        </div>
      )}
    </>
  );
};
