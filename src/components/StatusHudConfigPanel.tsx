import React, { useMemo, useState } from 'react';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  buildStatusHudPromptInstruction,
  DEFAULT_STATUS_HUD_CONFIG,
  MAX_STATUS_HUD_FIELD_LABEL_CHARS,
  MAX_STATUS_HUD_GEAR_SLOTS,
  MAX_STATUS_HUD_SLOT_NAME_CHARS,
  sanitizeFieldKey,
  sanitizeStatusHudConfig,
  STATUS_HUD_PRESETS,
  type StatusHudConfig,
  type StatusHudCustomFieldType,
  type StatusHudPlacement,
  type StatusHudPresetId,
  type StatusHudSkin,
  type StatusHudVitalKey,
} from '../core/statusHud';
import type { TackRoomHudTone } from '../core/tackRoom';
import { estimateTokensCalibrated as estimateTokens } from '../core/tokenEstimator';
import { SegmentedToggle } from './SegmentedToggle';

interface StatusHudConfigPanelProps {
  config: StatusHudConfig;
  chatVariables?: Record<string, string>;
  onChange: (next: StatusHudConfig) => void;
  onClearThreadState?: () => void;
  compact?: boolean;
}

const TONE_OPTIONS: Array<{ id: TackRoomHudTone; label: string }> = [
  { id: 'emerald', label: 'Green' },
  { id: 'indigo', label: 'Indigo' },
  { id: 'amber', label: 'Amber' },
  { id: 'accent', label: 'Accent' },
  { id: 'danger', label: 'Red' },
];

const PLACEMENT_OPTIONS: Array<{ id: StatusHudPlacement; label: string; hint: string }> = [
  { id: 'bar', label: 'Bar', hint: 'Dropdown strip below chat header' },
  { id: 'drawer', label: 'Drawer', hint: 'Side panel on PC, bottom sheet on mobile' },
  { id: 'both', label: 'Both', hint: 'Top summary strip plus full drawer' },
];

const SKIN_OPTIONS: Array<{ id: StatusHudSkin; label: string }> = [
  { id: 'adaptive', label: 'Adaptive' },
  { id: 'brass', label: 'RPG Brass' },
  { id: 'arcane', label: 'Arcane Glass' },
  { id: 'mono', label: 'Tactical Mono' },
];

export const StatusHudConfigPanel: React.FC<StatusHudConfigPanelProps> = ({
  config,
  chatVariables,
  onChange,
  onClearThreadState,
  compact = false,
}) => {
  const [newSlot, setNewSlot] = useState('');
  const [cfLabel, setCfLabel] = useState('');
  const [cfType, setCfType] = useState<StatusHudCustomFieldType>('counter');
  const [cfUnit, setCfUnit] = useState('');
  const [cfMax, setCfMax] = useState('100');
  const [cfTone, setCfTone] = useState<TackRoomHudTone>('accent');
  const [confirmClear, setConfirmClear] = useState(false);

  const normalized = useMemo(() => sanitizeStatusHudConfig(config), [config]);

  const promptPreview = useMemo(
    () => buildStatusHudPromptInstruction(normalized, chatVariables),
    [normalized, chatVariables]
  );
  const tokenEstimate = useMemo(
    () => (promptPreview ? estimateTokens(promptPreview) : 0),
    [promptPreview]
  );

  const commit = (patch: Partial<StatusHudConfig>) => {
    onChange(sanitizeStatusHudConfig({ ...normalized, ...patch }));
  };

  const applyPreset = (presetId: Exclude<StatusHudPresetId, 'custom'>) => {
    const preset = STATUS_HUD_PRESETS[presetId];
    commit({
      ...preset.apply(normalized),
      presetId,
    });
  };

  const updateVital = (
    key: StatusHudVitalKey,
    patch: Partial<StatusHudConfig['vitals'][StatusHudVitalKey]>
  ) => {
    commit({
      presetId: 'custom',
      vitals: {
        ...normalized.vitals,
        [key]: { ...normalized.vitals[key], ...patch },
      },
    });
  };

  const handleAddGearSlot = () => {
    const clean = newSlot.trim().slice(0, MAX_STATUS_HUD_SLOT_NAME_CHARS);
    if (!clean) return;
    if (normalized.equippedGear.slots.some((s) => s.toLowerCase() === clean.toLowerCase())) {
      setNewSlot('');
      return;
    }
    commit({
      presetId: 'custom',
      equippedGear: {
        ...normalized.equippedGear,
        slots: [...normalized.equippedGear.slots, clean].slice(0, MAX_STATUS_HUD_GEAR_SLOTS),
      },
    });
    setNewSlot('');
  };

  const handleAddCustomField = () => {
    const label = cfLabel.trim().slice(0, MAX_STATUS_HUD_FIELD_LABEL_CHARS);
    const key = sanitizeFieldKey(label);
    if (!label || !key) return;
    if (normalized.customFields.some((f) => f.key === key)) return;
    const maxNum = Number.parseInt(cfMax, 10);
    commit({
      presetId: 'custom',
      customFields: [
        ...normalized.customFields,
        {
          id: `cf-${key}-${Date.now().toString(36)}`,
          key,
          label,
          type: cfType,
          ...(cfUnit.trim() ? { unit: cfUnit.trim().slice(0, 8) } : {}),
          ...(cfType === 'bar'
            ? { defaultMax: Number.isFinite(maxNum) && maxNum > 0 ? maxNum : 100 }
            : {}),
          tone: cfTone,
          enabled: true,
        },
      ],
    });
    setCfLabel('');
    setCfUnit('');
  };

  const sectionCls = compact
    ? 'space-y-2.5 pt-3 border-t border-[var(--border-subtle)]'
    : 'space-y-3 pt-3.5 border-t border-[var(--border-subtle)]';

  const inputCls =
    'w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none';

  return (
    <div data-testid="status-hud-config-panel" className="space-y-4 text-xs">
      {/* Header actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold text-[var(--text-primary)]">
            Status HUD Settings
          </h4>
          <p className="text-[11px] text-[var(--text-muted)]">
            All enabled trackers start blank until set by the story or by you.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {onClearThreadState && (
            <button
              type="button"
              onClick={() => {
                if (!confirmClear) {
                  setConfirmClear(true);
                  return;
                }
                setConfirmClear(false);
                onClearThreadState();
              }}
              className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                confirmClear
                  ? 'border-[var(--danger)] bg-[var(--danger-bg)] text-[var(--danger)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--danger)]'
              }`}
            >
              {confirmClear ? 'Confirm Clear' : 'Clear Thread Data'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onChange(sanitizeStatusHudConfig(DEFAULT_STATUS_HUD_CONFIG))}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
        </div>
      </div>

      {/* Blank Presets */}
      <div className="space-y-1.5">
        <span className="text-[11px] font-medium text-[var(--text-secondary)]">
          Blank Field Presets
        </span>
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(STATUS_HUD_PRESETS) as Array<Exclude<StatusHudPresetId, 'custom'>>).map(
            (id) => {
              const preset = STATUS_HUD_PRESETS[id];
              const active = normalized.presetId === id;
              return (
                <button
                  key={id}
                  type="button"
                  title={preset.description}
                  onClick={() => applyPreset(id)}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            }
          )}
        </div>
      </div>

      {/* Placement & Skin */}
      <div className={compact ? 'space-y-3' : 'grid grid-cols-1 sm:grid-cols-2 gap-3'}>
        <div className="space-y-1.5">
          <span className="text-[11px] font-medium text-[var(--text-secondary)]">Placement</span>
          <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            {PLACEMENT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                title={opt.hint}
                onClick={() => commit({ placement: opt.id })}
                className={`rounded-md py-1.5 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  normalized.placement === opt.id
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
          <span className="text-[11px] font-medium text-[var(--text-secondary)]">Skin Preset</span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            {SKIN_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => commit({ skin: opt.id })}
                className={`rounded-md py-1.5 px-1.5 text-[10px] font-medium transition-colors cursor-pointer truncate ${
                  normalized.skin === opt.id
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Behavior Toggles */}
      <div className={sectionCls}>
        <div className="text-[11px] font-semibold text-[var(--text-primary)]">
          Display & Behavior
        </div>
        <div className={compact ? 'space-y-2' : 'grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2'}>
          {(
            [
              ['showHeaderButton', 'Show HUD button in chat header'],
              ['showInZenMode', 'Show HUD toggle in Zen Mode'],
              ['showEditControls', 'Allow inline edits & +/- buttons'],
              ['compactMode', 'Compact row spacing'],
              ['showInlineDeltas', 'Show subtle delta strip on updates'],
              ['injectPromptHint', 'Auto-instruct AI for enabled fields'],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--text-secondary)]">{label}</span>
              <SegmentedToggle
                checked={normalized[key]}
                onChange={(checked) => commit({ [key]: checked })}
                ariaLabel={label}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Core Vitals */}
      <div className={sectionCls}>
        <div className="text-[11px] font-semibold text-[var(--text-primary)]">Core Vitals</div>
        <div className="space-y-2">
          {(['hp', 'mp', 'stamina', 'shield'] as StatusHudVitalKey[]).map((key) => {
            const v = normalized.vitals[key];
            return (
              <div
                key={key}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-[10px] text-[var(--text-muted)] uppercase">
                      {key}
                    </span>
                    <span className="font-medium text-[var(--text-primary)] truncate">
                      {v.label}
                    </span>
                  </div>
                  <SegmentedToggle
                    checked={v.enabled}
                    onChange={(checked) => updateVital(key, { enabled: checked })}
                    ariaLabel={`Enable ${v.label}`}
                  />
                </div>
                {v.enabled && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-[var(--border-subtle)]/70">
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-[var(--text-muted)]">Label</span>
                      <input
                        type="text"
                        value={v.label}
                        onChange={(e) => updateVital(key, { label: e.target.value })}
                        className={inputCls}
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-[var(--text-muted)]">Default Max</span>
                      <input
                        type="number"
                        min={1}
                        max={999999}
                        value={v.defaultMax}
                        onChange={(e) =>
                          updateVital(key, {
                            defaultMax: Math.max(1, Number.parseInt(e.target.value, 10) || 100),
                          })
                        }
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-[var(--text-muted)]">Color</span>
                      <select
                        value={v.tone}
                        onChange={(e) =>
                          updateVital(key, { tone: e.target.value as TackRoomHudTone })
                        }
                        className={inputCls}
                      >
                        {TONE_OPTIONS.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="flex items-end justify-between pb-1">
                      <span className="text-[10px] text-[var(--text-muted)]">Bar</span>
                      <SegmentedToggle
                        checked={v.showBar}
                        onChange={(checked) => updateVital(key, { showBar: checked })}
                        ariaLabel={`Show bar for ${v.label}`}
                      />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Money, Inventory, Gear, Conditions */}
      <div className={sectionCls}>
        <div className="text-[11px] font-semibold text-[var(--text-primary)]">
          Wealth, Pack, Gear & Effects
        </div>

        {/* Money */}
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-[var(--text-primary)]">{normalized.money.label}</span>
            <SegmentedToggle
              checked={normalized.money.enabled}
              onChange={(enabled) =>
                commit({ presetId: 'custom', money: { ...normalized.money, enabled } })
              }
              ariaLabel="Enable money tracker"
            />
          </div>
          {normalized.money.enabled && (
            <div className="grid grid-cols-3 gap-2 pt-1 border-t border-[var(--border-subtle)]/70">
              <label className="space-y-0.5">
                <span className="text-[10px] text-[var(--text-muted)]">Label</span>
                <input
                  type="text"
                  value={normalized.money.label}
                  onChange={(e) =>
                    commit({ money: { ...normalized.money, label: e.target.value } })
                  }
                  className={inputCls}
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-[var(--text-muted)]">Symbol</span>
                <input
                  type="text"
                  value={normalized.money.symbol}
                  placeholder="g / $ / ¢"
                  onChange={(e) =>
                    commit({ money: { ...normalized.money, symbol: e.target.value } })
                  }
                  className={inputCls}
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-[var(--text-muted)]">Position</span>
                <select
                  value={normalized.money.position}
                  onChange={(e) =>
                    commit({
                      money: {
                        ...normalized.money,
                        position: e.target.value === 'prefix' ? 'prefix' : 'suffix',
                      },
                    })
                  }
                  className={inputCls}
                >
                  <option value="suffix">Suffix (50 g)</option>
                  <option value="prefix">Prefix ($50)</option>
                </select>
              </label>
            </div>
          )}
        </div>

        {/* Inventory */}
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-[var(--text-primary)]">
              {normalized.inventory.label}
            </span>
            <SegmentedToggle
              checked={normalized.inventory.enabled}
              onChange={(enabled) =>
                commit({ presetId: 'custom', inventory: { ...normalized.inventory, enabled } })
              }
              ariaLabel="Enable inventory tracker"
            />
          </div>
          {normalized.inventory.enabled && (
            <div className="grid grid-cols-3 gap-2 pt-1 border-t border-[var(--border-subtle)]/70">
              <label className="space-y-0.5">
                <span className="text-[10px] text-[var(--text-muted)]">Label</span>
                <input
                  type="text"
                  value={normalized.inventory.label}
                  onChange={(e) =>
                    commit({ inventory: { ...normalized.inventory, label: e.target.value } })
                  }
                  className={inputCls}
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-[var(--text-muted)]">Max Slots (0 = ∞)</span>
                <input
                  type="number"
                  min={0}
                  max={200}
                  value={normalized.inventory.maxSlots}
                  onChange={(e) =>
                    commit({
                      inventory: {
                        ...normalized.inventory,
                        maxSlots: Math.max(0, Number.parseInt(e.target.value, 10) || 0),
                      },
                    })
                  }
                  className={`${inputCls} font-mono tabular-nums`}
                />
              </label>
              <div className="flex items-end justify-between pb-1">
                <span className="text-[10px] text-[var(--text-muted)]">Quantities</span>
                <SegmentedToggle
                  checked={normalized.inventory.showQuantity}
                  onChange={(showQuantity) =>
                    commit({ inventory: { ...normalized.inventory, showQuantity } })
                  }
                  ariaLabel="Show item quantities"
                />
              </div>
            </div>
          )}
        </div>

        {/* Equipped Gear */}
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-[var(--text-primary)]">
              {normalized.equippedGear.label}
            </span>
            <SegmentedToggle
              checked={normalized.equippedGear.enabled}
              onChange={(enabled) =>
                commit({
                  presetId: 'custom',
                  equippedGear: { ...normalized.equippedGear, enabled },
                })
              }
              ariaLabel="Enable equipped gear slots"
            />
          </div>
          {normalized.equippedGear.enabled && (
            <div className="space-y-2 pt-1 border-t border-[var(--border-subtle)]/70">
              <div className="flex flex-wrap gap-1.5">
                {normalized.equippedGear.slots.map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() =>
                      commit({
                        equippedGear: {
                          ...normalized.equippedGear,
                          slots: normalized.equippedGear.slots.filter((s) => s !== slot),
                        },
                      })
                    }
                    title={`Remove ${slot} slot`}
                    className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:border-[var(--danger)]/60 hover:text-[var(--danger)] cursor-pointer"
                  >
                    <span>{slot}</span>
                    <span aria-hidden="true">×</span>
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newSlot}
                  onChange={(e) => setNewSlot(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddGearSlot();
                    }
                  }}
                  placeholder="Add slot (e.g. Ring, Cloak)..."
                  className={inputCls}
                />
                <button
                  type="button"
                  onClick={handleAddGearSlot}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3 h-3" />
                  Add
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Conditions / Buffs / Debuffs */}
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-[var(--text-primary)]">
              Buffs, Debuffs & {normalized.conditions.label}
            </span>
            <SegmentedToggle
              checked={normalized.conditions.enabled}
              onChange={(enabled) =>
                commit({ presetId: 'custom', conditions: { ...normalized.conditions, enabled } })
              }
              ariaLabel="Enable buffs and debuffs"
            />
          </div>
          {normalized.conditions.enabled && (
            <div className="space-y-2 pt-1 border-t border-[var(--border-subtle)]/70">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  Track turn durations
                </span>
                <SegmentedToggle
                  checked={normalized.conditions.showDuration}
                  onChange={(showDuration) =>
                    commit({ conditions: { ...normalized.conditions, showDuration } })
                  }
                  ariaLabel="Show condition durations"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--text-secondary)]">
                  Auto-tick durations down after each reply
                </span>
                <SegmentedToggle
                  checked={normalized.conditions.autoTickDown}
                  onChange={(autoTickDown) =>
                    commit({ conditions: { ...normalized.conditions, autoTickDown } })
                  }
                  ariaLabel="Auto tick condition durations"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Custom Stats, Attributes & Lists */}
      <div className={sectionCls}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--text-primary)]">
            Custom Stats, Attributes & Lists
          </span>
          <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)]">
            {normalized.customFields.length}/16
          </span>
        </div>

        {normalized.customFields.length > 0 && (
          <div className="space-y-1.5">
            {normalized.customFields.map((cf) => (
              <div
                key={cf.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
              >
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)] truncate">{cf.label}</div>
                  <div className="text-[10px] text-[var(--text-muted)] font-mono">
                    {cf.key} · {cf.type}
                    {cf.unit ? ` · ${cf.unit}` : ''}
                    {cf.type === 'bar' ? ` · max ${cf.defaultMax ?? 100}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <SegmentedToggle
                    checked={cf.enabled}
                    onChange={(enabled) =>
                      commit({
                        customFields: normalized.customFields.map((item) =>
                          item.id === cf.id ? { ...item, enabled } : item
                        ),
                      })
                    }
                    ariaLabel={`Toggle ${cf.label}`}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      commit({
                        customFields: normalized.customFields.filter((item) => item.id !== cf.id),
                      })
                    }
                    aria-label={`Delete ${cf.label}`}
                    className="p-1 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)]/50 p-2.5 space-y-2">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <input
              type="text"
              value={cfLabel}
              onChange={(e) => setCfLabel(e.target.value)}
              placeholder="Field name (e.g. Sanity)"
              className={`${inputCls} col-span-2`}
            />
            <select
              value={cfType}
              onChange={(e) => setCfType(e.target.value as StatusHudCustomFieldType)}
              className={inputCls}
            >
              <option value="bar">Bar</option>
              <option value="counter">Counter</option>
              <option value="text">Text</option>
              <option value="toggle">Toggle</option>
              <option value="list">List</option>
              <option value="attributes">Attributes</option>
            </select>
            <select
              value={cfTone}
              onChange={(e) => setCfTone(e.target.value as TackRoomHudTone)}
              className={inputCls}
            >
              {TONE_OPTIONS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {cfType === 'bar' && (
              <input
                type="number"
                min={1}
                value={cfMax}
                onChange={(e) => setCfMax(e.target.value)}
                placeholder="Max (100)"
                className="w-24 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[var(--text-primary)]"
              />
            )}
            {(cfType === 'counter' || cfType === 'bar') && (
              <input
                type="text"
                value={cfUnit}
                onChange={(e) => setCfUnit(e.target.value)}
                placeholder="Unit (optional)"
                className="w-28 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            )}
            <button
              type="button"
              onClick={handleAddCustomField}
              disabled={!cfLabel.trim()}
              className="ml-auto inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[11px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-45 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Field
            </button>
          </div>
        </div>
      </div>

      {/* In-House Tool Tag & Prompt Preview */}
      <div className={sectionCls}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-[var(--text-primary)]">
            In-House Tool Tag
          </span>
          <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)]">
            ~{tokenEstimate} tokens
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <label className="space-y-0.5">
            <span className="text-[10px] text-[var(--text-muted)]">Tag Name</span>
            <input
              type="text"
              value={normalized.customTag}
              onChange={(e) => commit({ customTag: e.target.value })}
              placeholder="status"
              className={`${inputCls} font-mono`}
            />
          </label>
          <label className="space-y-0.5 sm:col-span-2">
            <span className="text-[10px] text-[var(--text-muted)]">
              Custom Prompt Hint (optional override)
            </span>
            <input
              type="text"
              value={normalized.customPromptHint}
              onChange={(e) => commit({ customPromptHint: e.target.value })}
              placeholder="Leave blank for ultra-lean auto cue"
              className={inputCls}
            />
          </label>
        </div>
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-2 text-[11px] font-mono text-[var(--text-muted)] break-words">
          {promptPreview || '(Prompt cue disabled or all fields toggled off — 0 tokens.)'}
        </div>
      </div>
    </div>
  );
};
