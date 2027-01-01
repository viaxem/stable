import React, { useState } from 'react';
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AvatarBorderStyle,
  AvatarFitMode,
  ExperienceConfig,
  ExperienceCorners,
  ExperienceDensity,
  ExperienceMeasure,
  ExperienceMotion,
  ExperienceSurface,
  ExperienceTexture,
  SavedExperiencePreset,
  UserSettings,
} from '../types/stable';
import {
  EXPERIENCE_ACCENT_SWATCHES,
  EXPERIENCE_PRESETS,
  MAX_EXPERIENCE_LABEL_CHARS,
  MAX_SAVED_EXPERIENCES,
  applyExperiencePresetToSettings,
  applySavedExperienceToSettings,
  getEffectiveExperienceConfig,
  matchingExperiencePresetId,
  parseImportedExperience,
  serializeExperiencePreset,
  type ExperiencePresetDefinition,
} from '../core/experiences';

interface ExperiencesSectionProps {
  settings: UserSettings;
  onPatchSettings: (patch: Partial<UserSettings>, notice?: string) => void;
}

const ExperienceMiniPreview: React.FC<{ preset: ExperiencePresetDefinition }> = ({ preset }) => {
  const { measurePct, densityRows, cornerClass, surfaceKind, texture } = preset.preview;
  const textureStyle: React.CSSProperties | undefined =
    texture === 'dots'
      ? {
          backgroundImage: 'radial-gradient(color-mix(in srgb, var(--text-muted) 32%, transparent) 1px, transparent 1px)',
          backgroundSize: '7px 7px',
        }
      : texture === 'grid'
        ? {
            backgroundImage:
              'linear-gradient(to right, color-mix(in srgb, var(--border-strong) 45%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in srgb, var(--border-strong) 45%, transparent) 1px, transparent 1px)',
            backgroundSize: '8px 8px',
          }
        : texture === 'paper'
          ? {
              backgroundImage:
                'repeating-linear-gradient(0deg, transparent, transparent 6px, color-mix(in srgb, var(--border-subtle) 65%, transparent) 7px)',
            }
          : undefined;

  const surfaceCls =
    surfaceKind === 'glass'
      ? 'bg-[var(--bg-surface)]/75 border border-[var(--border-strong)]'
      : surfaceKind === 'flat'
        ? 'bg-transparent border border-transparent'
        : surfaceKind === 'layered'
          ? 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-sm'
          : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)]';

  return (
    <div
      aria-hidden="true"
      style={textureStyle}
      className={`h-10 w-full ${cornerClass} border border-[var(--border-subtle)] bg-[var(--bg-app)] p-1.5 flex flex-col items-center justify-center gap-1 overflow-hidden`}
    >
      <div
        style={{ width: `${measurePct}%` }}
        className={`w-full flex flex-col ${densityRows >= 4 ? 'gap-0.5' : 'gap-1'}`}
      >
        {Array.from({ length: Math.min(3, densityRows) }).map((_, idx) => (
          <div
            key={idx}
            className={`${densityRows >= 4 ? 'h-1.5' : 'h-2'} w-full ${cornerClass} ${surfaceCls} flex items-center px-1`}
          >
            <span
              className={`h-0.5 rounded-full ${
                idx === 0 ? 'w-3/5 bg-[var(--accent)]/80' : 'w-4/5 bg-[var(--text-muted)]/45'
              }`}
            />
          </div>
        ))}
      </div>
    </div>
  );
};

function SegmentedRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ id: T; label: string }>;
  onChange: (next: T) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-[11px] font-medium text-[var(--text-secondary)]">{label}</span>
      <div className="inline-flex flex-wrap items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5">
        {options.map((opt) => {
          const active = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(opt.id)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export const ExperiencesSection: React.FC<ExperiencesSectionProps> = ({
  settings,
  onPatchSettings,
}) => {
  const [fineTuneOpen, setFineTuneOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [importText, setImportText] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const effectiveCfg = getEffectiveExperienceConfig(settings);
  const activePresetId = matchingExperiencePresetId(effectiveCfg);
  const customList = settings.customExperiences ?? [];
  const avatarFitMode: AvatarFitMode = settings.avatarFitMode === 'fit' ? 'fit' : 'fill';
  const avatarBorderStyle: AvatarBorderStyle = settings.avatarBorderStyle ?? 'subtle';

  const updateConfig = (patch: Partial<ExperienceConfig>) => {
    const nextCfg: ExperienceConfig = { ...effectiveCfg, ...patch };
    const matchedId = matchingExperiencePresetId(nextCfg);
    onPatchSettings({
      experiencePresetId: matchedId,
      experienceConfig: nextCfg,
      ...(patch.density !== undefined ? { compactChatMode: nextCfg.density === 'compact' } : {}),
    });
    setFeedback(null);
  };

  const handleApplyPreset = (preset: ExperiencePresetDefinition) => {
    const next = applyExperiencePresetToSettings(settings, preset);
    onPatchSettings(
      {
        experiencePresetId: next.experiencePresetId,
        experienceConfig: next.experienceConfig,
        compactChatMode: next.compactChatMode,
        ...(preset.recommendedUltraZen !== undefined ? { ultraZenMode: next.ultraZenMode } : {}),
      },
      `Applied ${preset.label} experience`
    );
    setFeedback(null);
  };

  const handleSaveCustom = () => {
    const trimmed = newName.trim().slice(0, MAX_EXPERIENCE_LABEL_CHARS);
    if (!trimmed) {
      setFeedback('Enter a name first.');
      return;
    }
    const entry: SavedExperiencePreset = {
      id: `exp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      label: trimmed,
      description: `${effectiveCfg.measure} · ${effectiveCfg.density} · ${effectiveCfg.surface}`,
      config: { ...effectiveCfg },
      avatarFitMode,
      avatarBorderStyle,
      avatarShape: settings.avatarShape,
      bubbleAlignment: settings.bubbleAlignment,
      ultraZenMode: Boolean(settings.ultraZenMode),
      proseFontSize: settings.proseFontSize,
      proseLineHeight: settings.proseLineHeight,
      createdAt: Date.now(),
    };
    const nextList = [entry, ...customList].slice(0, MAX_SAVED_EXPERIENCES);
    onPatchSettings({ customExperiences: nextList }, `Saved "${trimmed}" experience`);
    setNewName('');
    setSaveOpen(false);
    setFeedback(null);
  };

  const handleDeleteCustom = (id: string) => {
    const nextList = customList.filter((item) => item.id !== id);
    onPatchSettings({ customExperiences: nextList }, 'Removed saved experience');
  };

  const handleCopyCustom = (preset: SavedExperiencePreset) => {
    const json = serializeExperiencePreset(preset);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(json)
        .then(() => setFeedback(`Copied "${preset.label}" share code.`))
        .catch(() => setFeedback('Could not access clipboard.'));
    } else {
      setFeedback('Clipboard unavailable in this browser.');
    }
  };

  const handleImportCustom = () => {
    const parsed = parseImportedExperience(importText);
    if (!parsed) {
      setFeedback('Invalid experience JSON code.');
      return;
    }
    const nextList = [parsed, ...customList].slice(0, MAX_SAVED_EXPERIENCES);
    const applied = applySavedExperienceToSettings(
      { ...settings, customExperiences: nextList },
      parsed
    );
    onPatchSettings(
      {
        customExperiences: nextList,
        experiencePresetId: applied.experiencePresetId,
        experienceConfig: applied.experienceConfig,
        compactChatMode: applied.compactChatMode,
        ...(parsed.avatarFitMode ? { avatarFitMode: applied.avatarFitMode } : {}),
        ...(parsed.avatarBorderStyle ? { avatarBorderStyle: applied.avatarBorderStyle } : {}),
        ...(parsed.avatarShape ? { avatarShape: applied.avatarShape } : {}),
        ...(parsed.bubbleAlignment ? { bubbleAlignment: applied.bubbleAlignment } : {}),
        ...(typeof parsed.ultraZenMode === 'boolean' ? { ultraZenMode: applied.ultraZenMode } : {}),
        ...(typeof parsed.proseFontSize === 'number' ? { proseFontSize: applied.proseFontSize } : {}),
        ...(typeof parsed.proseLineHeight === 'number' ? { proseLineHeight: applied.proseLineHeight } : {}),
      },
      `Imported and applied "${parsed.label}"`
    );
    setImportText('');
    setImportOpen(false);
    setFeedback(null);
  };

  return (
    <section aria-label="Chatbox presets" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
          <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
          Chatbox Presets
        </h3>
        <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
          {activePresetId === 'custom'
            ? 'Custom mix active'
            : `${EXPERIENCE_PRESETS.length} bundles · instant preview`}
        </span>
      </div>

      {/* One-click Experience Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {EXPERIENCE_PRESETS.map((preset) => {
          const selected = activePresetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              data-testid={`experience-option-${preset.id}`}
              aria-pressed={selected}
              onClick={() => handleApplyPreset(preset)}
              className={`stable-picker-card rounded-xl border p-2.5 text-left transition-colors flex flex-col gap-2 ${
                selected
                  ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)]'
              }`}
            >
              <ExperienceMiniPreview preset={preset} />
              <div className="min-w-0 flex-1 flex flex-col justify-between gap-1">
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      {preset.label}
                    </span>
                    {selected && <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />}
                  </div>
                  <p className="mt-0.5 text-[10px] leading-snug text-[var(--text-muted)] line-clamp-2">
                    {preset.summary}
                  </p>
                </div>
                <span className="text-[10px] text-[var(--text-muted)]/85 truncate">
                  {preset.meta}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* User-saved Custom Experiences */}
      {customList.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Saved Custom</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {customList.map((saved) => (
              <div
                key={saved.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-2.5 py-2"
              >
                <button
                  type="button"
                  onClick={() => {
                    const next = applySavedExperienceToSettings(settings, saved);
                    onPatchSettings(
                      {
                        experiencePresetId: next.experiencePresetId,
                        experienceConfig: next.experienceConfig,
                        compactChatMode: next.compactChatMode,
                        ...(saved.avatarFitMode ? { avatarFitMode: next.avatarFitMode } : {}),
                        ...(saved.avatarBorderStyle ? { avatarBorderStyle: next.avatarBorderStyle } : {}),
                        ...(saved.avatarShape ? { avatarShape: next.avatarShape } : {}),
                        ...(saved.bubbleAlignment ? { bubbleAlignment: next.bubbleAlignment } : {}),
                        ...(typeof saved.ultraZenMode === 'boolean' ? { ultraZenMode: next.ultraZenMode } : {}),
                        ...(typeof saved.proseFontSize === 'number' ? { proseFontSize: next.proseFontSize } : {}),
                        ...(typeof saved.proseLineHeight === 'number' ? { proseLineHeight: next.proseLineHeight } : {}),
                      },
                      `Applied "${saved.label}"`
                    );
                  }}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                    {saved.label}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] truncate">
                    {saved.description ?? `${saved.config.measure} · ${saved.config.density}`}
                  </div>
                </button>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    aria-label={`Copy ${saved.label} share code`}
                    title="Copy share code"
                    onClick={() => handleCopyCustom(saved)}
                    className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${saved.label}`}
                    title="Delete"
                    onClick={() => handleDeleteCustom(saved.id)}
                    className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Collapsible Fine-Tune Drawer */}
      <div className="border-t border-[var(--border-subtle)]/80 pt-2">
        <button
          type="button"
          data-testid="toggle-fine-tune-btn"
          aria-expanded={fineTuneOpen}
          onClick={() => setFineTuneOpen((v) => !v)}
          className="w-full flex items-center justify-between gap-2 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
        >
          <span className="inline-flex items-center gap-2">
            <span>Fine-Tune Experience</span>
            <span className="text-[11px] font-normal text-[var(--text-muted)]">
              {effectiveCfg.measure} · {effectiveCfg.density} · {effectiveCfg.surface} · {effectiveCfg.motion}
            </span>
          </span>
          {fineTuneOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {fineTuneOpen && (
          <div
            data-testid="experience-fine-tune-drawer"
            className="mt-2.5 pt-3 border-t border-[var(--border-subtle)]/70 space-y-3"
          >
            <SegmentedRow<ExperienceMeasure>
              label="Reading Measure"
              value={effectiveCfg.measure}
              options={[
                { id: 'narrow', label: 'Narrow' },
                { id: 'standard', label: 'Standard' },
                { id: 'wide', label: 'Wide' },
                { id: 'full', label: 'Full' },
              ]}
              onChange={(measure) => updateConfig({ measure })}
            />
            <SegmentedRow<ExperienceDensity>
              label="Message Density"
              value={effectiveCfg.density}
              options={[
                { id: 'compact', label: 'Compact' },
                { id: 'balanced', label: 'Balanced' },
                { id: 'airy', label: 'Airy' },
              ]}
              onChange={(density) => updateConfig({ density })}
            />
            <SegmentedRow<ExperienceCorners>
              label="Corner Style"
              value={effectiveCfg.corners}
              options={[
                { id: 'theme', label: 'Theme' },
                { id: 'sharp', label: 'Sharp' },
                { id: 'soft', label: 'Soft' },
                { id: 'pill', label: 'Pill' },
              ]}
              onChange={(corners) => updateConfig({ corners })}
            />
            <SegmentedRow<ExperienceSurface>
              label="Surface Style"
              value={effectiveCfg.surface}
              options={[
                { id: 'flat', label: 'Flat' },
                { id: 'hairline', label: 'Hairline' },
                { id: 'layered', label: 'Layered' },
                { id: 'glass', label: 'Glass' },
              ]}
              onChange={(surface) => updateConfig({ surface })}
            />
            <SegmentedRow<ExperienceTexture>
              label="Backdrop Texture"
              value={effectiveCfg.texture}
              options={[
                { id: 'none', label: 'None' },
                { id: 'dots', label: 'Dots' },
                { id: 'grid', label: 'Grid' },
                { id: 'paper', label: 'Paper' },
              ]}
              onChange={(texture) => updateConfig({ texture })}
            />
            <SegmentedRow<ExperienceMotion>
              label="Motion Budget"
              value={effectiveCfg.motion}
              options={[
                { id: 'expressive', label: 'Expressive' },
                { id: 'subtle', label: 'Subtle' },
                { id: 'off', label: 'Off' },
              ]}
              onChange={(motion) => updateConfig({ motion })}
            />

            {/* Accent Tint Override */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">Accent Tint</span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {EXPERIENCE_ACCENT_SWATCHES.map((swatch) => {
                  const active = effectiveCfg.accentOverride === swatch.value;
                  return (
                    <button
                      key={swatch.label}
                      type="button"
                      title={swatch.label}
                      aria-label={`Accent ${swatch.label}`}
                      aria-pressed={active}
                      onClick={() => updateConfig({ accentOverride: swatch.value })}
                      className={`h-6 px-2 rounded-md border text-[10px] font-medium transition-colors flex items-center gap-1 ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {swatch.value ? (
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-black/20"
                          style={{ backgroundColor: swatch.value }}
                        />
                      ) : (
                        <span>Theme</span>
                      )}
                    </button>
                  );
                })}
                <label className="inline-flex items-center gap-1 h-6 px-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] cursor-pointer text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                  <input
                    type="color"
                    aria-label="Custom accent color"
                    value={effectiveCfg.accentOverride || '#d97a5c'}
                    onChange={(e) => updateConfig({ accentOverride: e.target.value })}
                    className="w-4 h-4 bg-transparent border-0 p-0 cursor-pointer"
                  />
                  <span>Pick</span>
                </label>
              </div>
            </div>

            {/* Avatar Framing & Border Controls */}
            <div className="pt-2 border-t border-[var(--border-subtle)]/60 space-y-2.5">
              <SegmentedRow<AvatarFitMode>
                label="Avatar Framing"
                value={avatarFitMode}
                options={[
                  { id: 'fill', label: 'Fill Shape' },
                  { id: 'fit', label: 'Fit Image' },
                ]}
                onChange={(next) => onPatchSettings({ avatarFitMode: next })}
              />
              <SegmentedRow<AvatarBorderStyle>
                label="Avatar Border"
                value={avatarBorderStyle}
                options={[
                  { id: 'subtle', label: 'Subtle' },
                  { id: 'accent', label: 'Accent' },
                  { id: 'bold', label: 'Crisp' },
                  { id: 'none', label: 'None' },
                ]}
                onChange={(next) => onPatchSettings({ avatarBorderStyle: next })}
              />
            </div>

            {/* Prose Size & Leading Quick Sliders */}
            <div className="pt-2 border-t border-[var(--border-subtle)]/60 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--text-secondary)]">Prose Size</span>
                  <span className="font-mono tabular-nums text-[var(--text-muted)]">
                    {settings.proseFontSize}px
                  </span>
                </div>
                <input
                  type="range"
                  min={12}
                  max={24}
                  step={0.5}
                  value={settings.proseFontSize}
                  onChange={(e) => onPatchSettings({ proseFontSize: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)]"
                />
              </label>
              <label className="block space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--text-secondary)]">Line Rhythm</span>
                  <span className="font-mono tabular-nums text-[var(--text-muted)]">
                    {settings.proseLineHeight.toFixed(2)}x
                  </span>
                </div>
                <input
                  type="range"
                  min={1.25}
                  max={2.2}
                  step={0.05}
                  value={settings.proseLineHeight}
                  onChange={(e) => onPatchSettings({ proseLineHeight: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)]"
                />
              </label>
            </div>

            {/* Quick Ergonomic Toggles */}
            <div className="pt-2 border-t border-[var(--border-subtle)]/60 flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={effectiveCfg.compactComposer}
                onClick={() => updateConfig({ compactComposer: !effectiveCfg.compactComposer })}
                className={`rounded-lg border px-3 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  effectiveCfg.compactComposer
                    ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                Compact Composer: {effectiveCfg.compactComposer ? 'On' : 'Off'}
              </button>
              <button
                type="button"
                aria-pressed={Boolean(settings.ultraZenMode)}
                onClick={() => onPatchSettings({ ultraZenMode: !settings.ultraZenMode })}
                className={`rounded-lg border px-3 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  settings.ultraZenMode
                    ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                Ultra Zen: {settings.ultraZenMode ? 'On' : 'Off'}
              </button>
            </div>

            {/* Save / Import / Reset Actions */}
            <div className="pt-2 border-t border-[var(--border-subtle)]/60 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSaveOpen((v) => !v);
                    setImportOpen(false);
                    setFeedback(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors whitespace-nowrap"
                >
                  <BookmarkPlus className="w-3.5 h-3.5 text-[var(--accent)]" />
                  Save Preset
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportOpen((v) => !v);
                    setSaveOpen(false);
                    setFeedback(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import Code
                </button>
              </div>
              <button
                type="button"
                onClick={() => handleApplyPreset(EXPERIENCE_PRESETS[0])}
                className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            </div>

            {saveOpen && (
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={newName}
                  maxLength={MAX_EXPERIENCE_LABEL_CHARS}
                  placeholder="Preset name (e.g. Late Night Novel)"
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveCustom();
                  }}
                  className="flex-1 min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  onClick={handleSaveCustom}
                  className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-fg)] hover:opacity-90 whitespace-nowrap"
                >
                  Save
                </button>
              </div>
            )}

            {importOpen && (
              <div className="space-y-1.5 pt-1">
                <textarea
                  rows={3}
                  value={importText}
                  placeholder='Paste exported {"format":"stable-experience-v1",...} JSON'
                  onChange={(e) => setImportText(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleImportCustom}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-fg)] hover:opacity-90 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Import &amp; Apply
                  </button>
                </div>
              </div>
            )}

            {feedback && (
              <p className="text-[11px] text-[var(--accent)]">{feedback}</p>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
