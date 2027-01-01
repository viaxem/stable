import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  MessageSquareText,
  Palette,
  Plus,
  RotateCcw,
  Type,
  Upload,
  UserCircle2,
  X,
} from 'lucide-react';
import type {
  AvatarBorderStyle,
  AvatarFitMode,
  AvatarPlacement,
  AvatarShape,
  BubbleAlignment,
  CustomFontEntry,
  ExperienceConfig,
  ExperienceCorners,
  ExperienceDensity,
  ExperienceMeasure,
  ExperienceMotion,
  ExperienceSurface,
  ExperienceTexture,
  FormatColorFieldKey,
  ThemeColorOverride,
  ThemeId,
  UserSettings,
} from '../types/stable';
import {
  EXPERIENCE_ACCENT_SWATCHES,
  getEffectiveExperienceConfig,
  resolveLegacyAvatarCornerRadius,
} from '../core/experiences';
import { BUILTIN_FONTS, detectFontFormat } from '../core/fonts';
import { storeBlobAsAsset } from '../services/assetStore';
import {
  THEME_FAMILIES,
  getThemeProseDefaults,
  isLightTheme,
} from '../services/storage/themes';
import { AvatarPortrait } from './AvatarPortrait';
import { ProseText } from './ProseText';
import { SegmentedToggle } from './SegmentedToggle';
import { CustomColorPicker, normalizePickerHex } from './CustomColorPicker';
import { BetaLabel } from './BetaLabel';

type StudioTab = 'theme' | 'chatbox' | 'avatars' | 'type';

type ThemeSlotKey = keyof ThemeColorOverride;

const THEME_SLOTS: Array<{ key: ThemeSlotKey; label: string; hint: string }> = [
  { key: 'primary', label: 'Primary', hint: 'Accent & actions' },
  { key: 'secondary', label: 'Secondary', hint: 'Canvas background' },
  { key: 'tertiary', label: 'Tertiary', hint: 'Panel surface' },
  { key: 'surface', label: 'Elevated', hint: 'Cards & hover' },
  { key: 'text', label: 'Text', hint: 'Primary prose' },
];

const SAMPLE_PROSE =
  '*Rain tapped gently against the timber beams.* **Hold steady.** "Fine, you *can* keep the lantern." `note: ready`';

interface ChatboxStudioModalProps {
  settings: UserSettings;
  onPatchSettings: (patch: Partial<UserSettings>, notice?: string) => void;
  onSelectTheme?: (themeId: ThemeId) => void;
  onClose: () => void;
}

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
      <span className="text-xs font-medium text-[var(--text-secondary)]">{label}</span>
      <div className="inline-flex flex-wrap items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5">
        {options.map((opt) => {
          const active = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChange(opt.id)}
              className={`min-h-[32px] rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[var(--bg-active)] text-[var(--accent)]'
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

function ToggleRow({
  label,
  description,
  checked,
  onChange,
  beta,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  beta?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <div className="text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5">
          <span>{label}</span>
          {beta && <BetaLabel />}
        </div>
        {description && (
          <div className="text-[11px] text-[var(--text-muted)] leading-snug">{description}</div>
        )}
      </div>
      <SegmentedToggle checked={checked} onChange={onChange} ariaLabel={label} />
    </div>
  );
}

export const ChatboxStudioModal: React.FC<ChatboxStudioModalProps> = ({
  settings,
  onPatchSettings,
  onSelectTheme,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<StudioTab>('theme');
  const [expandedThemeSlot, setExpandedThemeSlot] = useState<ThemeSlotKey | null>(null);
  const [accentPickerOpen, setAccentPickerOpen] = useState(false);
  const [activeFormatPicker, setActiveFormatPicker] = useState<FormatColorFieldKey | null>(null);
  const [showMoreFonts, setShowMoreFonts] = useState(false);
  const [fontNotice, setFontNotice] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeFormatPicker) {
          setActiveFormatPicker(null);
          return;
        }
        if (expandedThemeSlot) {
          setExpandedThemeSlot(null);
          return;
        }
        if (accentPickerOpen) {
          setAccentPickerOpen(false);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeFormatPicker, expandedThemeSlot, accentPickerOpen, onClose]);

  const cfg = getEffectiveExperienceConfig(settings);
  const activeThemeId = settings.theme;
  const lightMode = isLightTheme(activeThemeId, settings.customCss);
  const activeFamily = useMemo(
    () =>
      THEME_FAMILIES.find((f) => f.darkId === activeThemeId || f.lightId === activeThemeId) ??
      THEME_FAMILIES[1],
    [activeThemeId]
  );
  const baseSwatches =
    activeFamily.darkId === activeThemeId ? activeFamily.darkSwatches : activeFamily.lightSwatches;
  const currentOverride = settings.themeColorOverrides?.[activeThemeId] ?? {};

  const resolvedShape: AvatarShape =
    settings.avatarShape === 'none'
      ? 'none'
      : settings.avatarShape === 'rectangle' || settings.avatarShape === 'arch'
        ? 'rectangle'
        : 'square';
  const avatarCornerRadius = resolveLegacyAvatarCornerRadius(
    settings.avatarShape,
    settings.avatarCornerRadius
  );

  const patchConfig = (patch: Partial<ExperienceConfig>) => {
    onPatchSettings({
      experiencePresetId: 'custom',
      experienceConfig: { ...cfg, ...patch },
    });
  };

  const handleSelectTheme = (themeId: ThemeId) => {
    if (onSelectTheme) {
      onSelectTheme(themeId);
    } else {
      const defaults = getThemeProseDefaults(themeId, settings.customCss);
      onPatchSettings({
        theme: themeId,
        hasChosenTheme: true,
        ...(settings.formattingPresetId === 'custom' ? {} : defaults),
      });
    }
    setExpandedThemeSlot(null);
  };

  const getThemeSlotDefault = (slot: ThemeSlotKey): string => {
    switch (slot) {
      case 'primary':
        return baseSwatches[2];
      case 'secondary':
        return baseSwatches[0];
      case 'tertiary':
        return baseSwatches[1];
      case 'surface':
        return lightMode ? '#f1ede7' : '#231f26';
      case 'text':
        return lightMode ? '#18181b' : '#f5efea';
    }
  };

  const getThemeSlotValue = (slot: ThemeSlotKey): string => {
    return normalizePickerHex(currentOverride[slot] ?? '') ?? getThemeSlotDefault(slot);
  };

  const handleSetThemeSlot = (slot: ThemeSlotKey, hex: string) => {
    const clean = normalizePickerHex(hex);
    if (!clean) return;
    onPatchSettings({
      themeColorOverrides: {
        ...(settings.themeColorOverrides ?? {}),
        [activeThemeId]: {
          ...currentOverride,
          [slot]: clean,
        },
      },
    });
  };

  const handleResetThemeOverrides = () => {
    const nextOverrides = { ...(settings.themeColorOverrides ?? {}) };
    delete nextOverrides[activeThemeId];
    onPatchSettings({ themeColorOverrides: nextOverrides }, 'Reset theme colors');
  };

  const hasThemeOverrides = Object.keys(currentOverride).length > 0;

  const formatRoles: Array<{
    key: FormatColorFieldKey;
    label: string;
    presets: Array<{ label: string; value: string }>;
  }> = [
    {
      key: 'proseColor',
      label: 'Plain',
      presets: [
        { label: 'Warm Bone', value: '#e2d9d3' },
        { label: 'Soft Ash', value: '#cbd5e1' },
        { label: 'Parchment', value: '#f5efea' },
        { label: 'Charcoal', value: '#3f3f46' },
      ],
    },
    {
      key: 'quoteColor',
      label: '"Quotes"',
      presets: [
        { label: 'Sky Blue', value: '#7ab8f5' },
        { label: 'Cobalt', value: '#3b82f6' },
        { label: 'Rose Amber', value: '#f2b39d' },
        { label: lightMode ? 'Deep Ink' : 'Pure White', value: lightMode ? '#1e293b' : '#ffffff' },
      ],
    },
    {
      key: 'actionColor',
      label: '*Italics*',
      presets: [
        { label: 'Stone Grey', value: '#9e9591' },
        { label: 'Slate', value: '#64748b' },
        { label: 'Silver', value: '#a1a1aa' },
        { label: 'Warm Taupe', value: '#b89f93' },
      ],
    },
    {
      key: 'boldColor',
      label: '**Bold**',
      presets: [
        { label: 'Rose Gold', value: '#f2b39d' },
        { label: 'Amber', value: '#fbbf24' },
        { label: 'Mauve', value: '#cba6f7' },
        { label: 'Ink Slate', value: lightMode ? '#0f172a' : '#e4e4e7' },
      ],
    },
    {
      key: 'codeColor',
      label: '`Monospace`',
      presets: [
        { label: 'Mint Green', value: '#22c55e' },
        { label: 'Teal', value: '#2dd4bf' },
        { label: 'Amber Term', value: '#f59e0b' },
        { label: 'Ice Cyan', value: '#38bdf8' },
      ],
    },
  ];

  const handleSaveCustomSwatch = (role: FormatColorFieldKey, hex: string) => {
    const clean = normalizePickerHex(hex);
    if (!clean) return;
    const prev = settings.customFormatSwatches?.[role] ?? [];
    if (prev.includes(clean)) return;
    const next = [...prev, clean].slice(-12);
    onPatchSettings({
      customFormatSwatches: {
        ...(settings.customFormatSwatches ?? {}),
        [role]: next,
      },
    });
  };

  const handleRemoveCustomSwatch = (role: FormatColorFieldKey, hex: string) => {
    const prev = settings.customFormatSwatches?.[role] ?? [];
    onPatchSettings({
      customFormatSwatches: {
        ...(settings.customFormatSwatches ?? {}),
        [role]: prev.filter((c) => c !== hex),
      },
    });
  };

  const handleImportFont = async (file: File) => {
    if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) {
      setFontNotice('Unsupported format. Use .woff2, .woff, .ttf, or .otf.');
      return;
    }
    if (file.size > 4_000_000) {
      setFontNotice('Font exceeds 4 MB — use a smaller .woff2 file.');
      return;
    }
    const format = detectFontFormat(file.name);
    const mime =
      format === 'woff2'
        ? 'font/woff2'
        : format === 'woff'
          ? 'font/woff'
          : format === 'otf'
            ? 'font/otf'
            : 'font/ttf';
    try {
      const ref = await storeBlobAsAsset(file, 'font', mime);
      const baseName =
        file.name.replace(/\.(ttf|otf|woff2?)$/i, '').replace(/[_-]+/g, ' ').trim() ||
        'Custom Font';
      const entry: CustomFontEntry = {
        id: `font-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: baseName,
        familyName: baseName,
        dataUrl: ref,
        format,
      };
      onPatchSettings({
        customFonts: [...settings.customFonts, entry],
        fontFamily: entry.id,
        formattingPresetId: 'custom',
      });
      setFontNotice(`Imported "${baseName}"`);
    } catch {
      setFontNotice('Could not import font file.');
    }
  };

  const tabs: Array<{ id: StudioTab; label: string; icon: React.ReactNode }> = [
    { id: 'theme', label: 'Theme', icon: <Palette className="w-3.5 h-3.5" /> },
    { id: 'chatbox', label: 'Bubbles', icon: <MessageSquareText className="w-3.5 h-3.5" /> },
    { id: 'avatars', label: 'Avatars', icon: <UserCircle2 className="w-3.5 h-3.5" /> },
    { id: 'type', label: 'Type & Sidebar', icon: <Type className="w-3.5 h-3.5" /> },
  ];

  const previewAvatarNode =
    resolvedShape !== 'none' ? (
      <AvatarPortrait
        src=""
        name="Elena"
        shape={resolvedShape}
        cornerRadius={avatarCornerRadius}
        fitMode={settings.avatarFitMode ?? 'fill'}
        borderStyle={settings.avatarBorderStyle ?? 'subtle'}
        size="sm"
        scale={Math.min(180, settings.avatarScale ?? 100)}
        className="shrink-0"
      />
    ) : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Customize chatbox"
      data-stable-region="modal"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-2.5 sm:p-4"
    >
      {/* Dual-window stacked layout: pinned upper preview + scrollable lower controls */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[92dvh] flex flex-col gap-2.5"
      >
        {/* Window 1: Compact Pinned Live Preview */}
        <section
          aria-label="Live chatbox preview"
          className="shrink-0 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
        >
          <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/70">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-display text-xs font-semibold text-[var(--text-primary)] truncate">
                Customize Chatbox
              </span>
              <BetaLabel title="Dual-window live chatbox studio with per-theme palette editing." />
              <span className="hidden sm:inline text-[11px] text-[var(--text-muted)] font-mono-tabular truncate">
                · {activeFamily.label} · {cfg.measure} · {cfg.density}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close customize chatbox"
              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div
            className="px-3.5 py-2.5 sm:px-4 sm:py-3 bg-[var(--bg-app)] max-h-[24dvh] overflow-y-auto"
          >
            <div
              className="mx-auto w-full"
              style={{ maxWidth: 'var(--exp-measure, 52rem)' }}
            >
              <div
                className={`stable-msg-surface border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 ${
                  (settings.avatarPlacement ?? 'above') === 'side' && resolvedShape !== 'none'
                    ? 'flex items-start gap-2.5'
                    : 'space-y-1.5'
                }`}
                style={{
                  borderRadius: 'var(--exp-radius, 12px)',
                }}
              >
                {(settings.avatarPlacement ?? 'above') === 'side' && previewAvatarNode}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {(settings.avatarPlacement ?? 'above') !== 'side' && previewAvatarNode}
                      {settings.showBubbleNames !== false && (
                        <span className="font-display text-xs font-semibold text-[var(--text-primary)]">
                          Elena
                        </span>
                      )}
                      {settings.showMessageIds && (
                        <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                          #0
                        </span>
                      )}
                      {settings.showTimestamps && (
                        <span className="text-[10px] text-[var(--text-muted)]">12:04 PM</span>
                      )}
                    </div>
                    {settings.showGenStats && (
                      <span className="font-mono-tabular text-[10px] text-[var(--text-muted)] shrink-0">
                        42 tok/s · 0.4s
                      </span>
                    )}
                  </div>
                  <div
                    className="text-[var(--text-secondary)]"
                    style={{
                      fontSize: `${Math.min(18, Math.max(12, settings.proseFontSize))}px`,
                      lineHeight: settings.proseLineHeight,
                    }}
                  >
                    <ProseText text={SAMPLE_PROSE} settings={settings} />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Window 2: Scrollable Customization Controls */}
        <section
          aria-label="Chatbox customization controls"
          className="flex-1 min-h-0 flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
        >
          {/* Tab Bar */}
          <div className="flex items-center gap-1 px-3 sm:px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/50 overflow-x-auto shrink-0">
            {tabs.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-[var(--bg-active)] text-[var(--accent)] border border-[var(--accent)]/40'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-5">
            {/* TAB 1: THEME & COLORS */}
            {activeTab === 'theme' && (
              <>
                {/* Accent Tint */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                        Accent Tint
                      </h3>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Override highlight color across buttons and active indicators.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAccentPickerOpen((v) => !v)}
                      className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                    >
                      <span
                        className="w-3.5 h-3.5 rounded-sm border border-black/25"
                        style={{
                          backgroundColor: cfg.accentOverride || baseSwatches[2],
                        }}
                      />
                      <span>{accentPickerOpen ? 'Close Picker' : 'Custom'}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => patchConfig({ accentOverride: '' })}
                      className={`min-h-[30px] rounded-md border px-2.5 text-[11px] font-medium transition-colors ${
                        !cfg.accentOverride
                          ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      Theme
                    </button>
                    {EXPERIENCE_ACCENT_SWATCHES.filter((sw) => sw.value).map((sw) => {
                      const active =
                        cfg.accentOverride.toLowerCase() === sw.value.toLowerCase();
                      return (
                        <button
                          key={sw.label}
                          type="button"
                          title={sw.label}
                          aria-label={`Accent ${sw.label}`}
                          onClick={() => patchConfig({ accentOverride: sw.value })}
                          className={`w-7 h-7 rounded-lg border transition-transform hover:scale-105 ${
                            active
                              ? 'border-[var(--text-primary)] ring-2 ring-[var(--accent)]'
                              : 'border-black/25'
                          }`}
                          style={{ backgroundColor: sw.value }}
                        />
                      );
                    })}
                  </div>

                  {accentPickerOpen && (
                    <CustomColorPicker
                      compact
                      label="Accent Tint"
                      value={cfg.accentOverride || baseSwatches[2]}
                      compareBgHex={getThemeSlotValue('secondary')}
                      defaultColor={baseSwatches[2]}
                      onChange={(hex) => patchConfig({ accentOverride: hex })}
                      onReset={() => patchConfig({ accentOverride: '' })}
                      onClose={() => setAccentPickerOpen(false)}
                    />
                  )}
                </div>

                {/* Theme Picker with expandable palette slots */}
                <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                      Themes &amp; Palette Colors
                    </h3>
                    {hasThemeOverrides && (
                      <button
                        type="button"
                        onClick={handleResetThemeOverrides}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--accent)]"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset theme
                      </button>
                    )}
                  </div>

                  <div className="space-y-2">
                    {THEME_FAMILIES.map((fam) => {
                      const isDarkActive = activeThemeId === fam.darkId;
                      const isLightActive = activeThemeId === fam.lightId;
                      const isSelected = isDarkActive || isLightActive;

                      return (
                        <div
                          key={fam.id}
                          className={`rounded-xl border transition-colors ${
                            isSelected
                              ? 'border-[var(--accent)]/70 bg-[var(--bg-app)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-input)]/60'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                            <button
                              type="button"
                              onClick={() => handleSelectTheme(isSelected ? activeThemeId : fam.darkId)}
                              className="flex items-center gap-2.5 min-w-0 text-left flex-1"
                            >
                              <div className="flex items-center gap-1 shrink-0">
                                {(isLightActive ? fam.lightSwatches : fam.darkSwatches).map(
                                  (hex, idx) => (
                                    <span
                                      key={idx}
                                      className="w-3 h-3 rounded-full border border-black/25"
                                      style={{ backgroundColor: hex }}
                                    />
                                  )
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                                  {fam.label}
                                </div>
                                <div className="text-[10px] text-[var(--text-muted)] truncate">
                                  {fam.description}
                                </div>
                              </div>
                            </button>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleSelectTheme(fam.darkId)}
                                className={`min-h-[30px] rounded-md px-2 py-1 text-[10px] font-medium transition-colors ${
                                  isDarkActive
                                    ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                {fam.modeLabels[0]}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSelectTheme(fam.lightId)}
                                className={`min-h-[30px] rounded-md px-2 py-1 text-[10px] font-medium transition-colors ${
                                  isLightActive
                                    ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                {fam.modeLabels[1]}
                              </button>
                              {isSelected && (
                                <ChevronDown className="w-3.5 h-3.5 text-[var(--accent)] ml-0.5" />
                              )}
                            </div>
                          </div>

                          {/* Expandable palette color slots when selected */}
                          {isSelected && (
                            <div className="px-3 pb-3 pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
                              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                                {THEME_SLOTS.map((slot) => {
                                  const slotHex = getThemeSlotValue(slot.key);
                                  const isOpen = expandedThemeSlot === slot.key;
                                  const overridden = Boolean(currentOverride[slot.key]);
                                  return (
                                    <button
                                      key={slot.key}
                                      type="button"
                                      onClick={() =>
                                        setExpandedThemeSlot((prev) =>
                                          prev === slot.key ? null : slot.key
                                        )
                                      }
                                      className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors ${
                                        isOpen
                                          ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                                      }`}
                                    >
                                      <span
                                        className="w-4 h-4 rounded border border-black/25 shrink-0"
                                        style={{ backgroundColor: slotHex }}
                                      />
                                      <div className="min-w-0">
                                        <div className="text-[10px] font-semibold text-[var(--text-primary)] truncate">
                                          {slot.label}
                                          {overridden ? ' *' : ''}
                                        </div>
                                        <div className="text-[9px] font-mono-tabular text-[var(--text-muted)] truncate">
                                          {slotHex}
                                        </div>
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>

                              {expandedThemeSlot && (
                                <CustomColorPicker
                                  compact
                                  label={`${fam.label} · ${THEME_SLOTS.find((s) => s.key === expandedThemeSlot)?.label ?? ''}`}
                                  value={getThemeSlotValue(expandedThemeSlot)}
                                  compareBgHex={
                                    expandedThemeSlot === 'text' || expandedThemeSlot === 'primary'
                                      ? getThemeSlotValue('secondary')
                                      : undefined
                                  }
                                  defaultColor={getThemeSlotDefault(expandedThemeSlot)}
                                  onChange={(hex) => handleSetThemeSlot(expandedThemeSlot, hex)}
                                  onReset={() => {
                                    const next = { ...currentOverride };
                                    delete next[expandedThemeSlot];
                                    const nextMap = { ...(settings.themeColorOverrides ?? {}) };
                                    if (Object.keys(next).length > 0) nextMap[activeThemeId] = next;
                                    else delete nextMap[activeThemeId];
                                    onPatchSettings({ themeColorOverrides: nextMap });
                                  }}
                                  onClose={() => setExpandedThemeSlot(null)}
                                />
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {/* TAB 2: CHATBOX & BUBBLES */}
            {activeTab === 'chatbox' && (
              <div className="space-y-4">
                <div className="space-y-3">
                  <SegmentedRow<ExperienceMeasure>
                    label="Reading Column"
                    value={cfg.measure}
                    options={[
                      { id: 'narrow', label: 'Narrow' },
                      { id: 'standard', label: 'Standard' },
                      { id: 'wide', label: 'Wide' },
                      { id: 'full', label: 'Full' },
                    ]}
                    onChange={(measure) => patchConfig({ measure })}
                  />
                  <SegmentedRow<ExperienceDensity>
                    label="Message Rhythm"
                    value={cfg.density}
                    options={[
                      { id: 'compact', label: 'Compact' },
                      { id: 'balanced', label: 'Balanced' },
                      { id: 'airy', label: 'Airy' },
                    ]}
                    onChange={(density) => patchConfig({ density })}
                  />
                  <SegmentedRow<ExperienceCorners>
                    label="Bubble Corners"
                    value={cfg.corners}
                    options={[
                      { id: 'theme', label: 'Theme' },
                      { id: 'sharp', label: 'Sharp' },
                      { id: 'soft', label: 'Soft' },
                      { id: 'pill', label: 'Pill' },
                    ]}
                    onChange={(corners) => patchConfig({ corners })}
                  />
                  <SegmentedRow<ExperienceSurface>
                    label="Bubble Surface"
                    value={cfg.surface}
                    options={[
                      { id: 'flat', label: 'Flat' },
                      { id: 'hairline', label: 'Hairline' },
                      { id: 'layered', label: 'Layered' },
                      { id: 'glass', label: 'Glass' },
                    ]}
                    onChange={(surface) => patchConfig({ surface })}
                  />
                  <SegmentedRow<ExperienceTexture>
                    label="Canvas Texture"
                    value={cfg.texture}
                    options={[
                      { id: 'none', label: 'None' },
                      { id: 'dots', label: 'Dots' },
                      { id: 'grid', label: 'Grid' },
                      { id: 'paper', label: 'Paper' },
                    ]}
                    onChange={(texture) => patchConfig({ texture })}
                  />
                  <SegmentedRow<ExperienceMotion>
                    label="Motion"
                    value={cfg.motion}
                    options={[
                      { id: 'expressive', label: 'Expressive' },
                      { id: 'subtle', label: 'Subtle' },
                      { id: 'off', label: 'Off' },
                    ]}
                    onChange={(motion) => patchConfig({ motion })}
                  />
                  <SegmentedRow<BubbleAlignment>
                    label="Bubble Alignment"
                    value={settings.bubbleAlignment ?? 'default'}
                    options={[
                      { id: 'default', label: 'Default' },
                      { id: 'left', label: 'Left' },
                      { id: 'split', label: 'Split' },
                      { id: 'compact', label: 'Compact' },
                    ]}
                    onChange={(bubbleAlignment) => onPatchSettings({ bubbleAlignment })}
                  />
                  <SegmentedRow<'default' | 'gestures'>
                    label="Bubble Tools Mode"
                    value={settings.bubbleToolsMode ?? 'default'}
                    options={[
                      { id: 'default', label: 'Inline' },
                      { id: 'gestures', label: 'Gestures' },
                    ]}
                    onChange={(bubbleToolsMode) => onPatchSettings({ bubbleToolsMode })}
                  />
                </div>

                <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] pt-2">
                  <ToggleRow
                    label="Chat bubble names"
                    description="Display speaker names above chat bubbles."
                    checked={settings.showBubbleNames !== false}
                    onChange={(showBubbleNames) => onPatchSettings({ showBubbleNames })}
                  />
                  <ToggleRow
                    label="Compact composer"
                    description="Slimmer padding around the message input bar."
                    checked={Boolean(cfg.compactComposer)}
                    onChange={(compactComposer) => patchConfig({ compactComposer })}
                  />
                  <ToggleRow
                    label="Compact spacing"
                    description="Tighten vertical spacing between turns."
                    checked={Boolean(settings.compactChatMode)}
                    onChange={(compactChatMode) => onPatchSettings({ compactChatMode })}
                  />
                  <ToggleRow
                    label="Message timestamps"
                    description="Show send time beside speaker names."
                    checked={Boolean(settings.showTimestamps)}
                    onChange={(showTimestamps) => onPatchSettings({ showTimestamps })}
                  />
                  <ToggleRow
                    label="Message IDs"
                    description="Show numeric index badges (#0, #1, …)."
                    checked={Boolean(settings.showMessageIds)}
                    onChange={(showMessageIds) => onPatchSettings({ showMessageIds })}
                  />
                  <ToggleRow
                    label="Generation stats"
                    description="Show tok/s, token count, and TTFT micro-line."
                    checked={Boolean(settings.showGenStats)}
                    onChange={(showGenStats) => onPatchSettings({ showGenStats })}
                  />
                  <ToggleRow
                    label="Compare swipes button"
                    description="Show side-by-side swipe comparison on AI replies."
                    checked={settings.showCompareSwipesButton !== false}
                    onChange={(showCompareSwipesButton) =>
                      onPatchSettings({ showCompareSwipesButton })
                    }
                  />
                </div>
              </div>
            )}

            {/* TAB 3: AVATARS & ZEN */}
            {activeTab === 'avatars' && (
              <div className="space-y-4">
                <SegmentedRow<AvatarShape>
                  label="Shape"
                  value={resolvedShape}
                  options={[
                    { id: 'square', label: 'Square (1:1)' },
                    { id: 'rectangle', label: 'Rectangle (3:4)' },
                    { id: 'none', label: 'Hidden' },
                  ]}
                  onChange={(avatarShape) => onPatchSettings({ avatarShape })}
                />

                {resolvedShape !== 'none' && (
                  <>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[var(--text-secondary)]">
                          Corner Rounding
                        </span>
                        <span className="font-mono-tabular text-[var(--text-muted)]">
                          {avatarCornerRadius === 0
                            ? 'Sharp (0%)'
                            : avatarCornerRadius >= 50
                              ? 'Full (50%)'
                              : `${avatarCornerRadius}%`}
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Avatar corner rounding"
                        min={0}
                        max={50}
                        step={1}
                        value={avatarCornerRadius}
                        onChange={(e) =>
                          onPatchSettings({ avatarCornerRadius: Number(e.target.value) })
                        }
                        className="w-full accent-[var(--accent)]"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[var(--text-secondary)]">
                          Avatar Scale
                        </span>
                        <span className="font-mono-tabular text-[var(--text-muted)]">
                          {settings.avatarScale ?? 100}%
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Avatar scale"
                        min={50}
                        max={200}
                        step={5}
                        value={Math.min(200, Math.max(50, settings.avatarScale ?? 100))}
                        onChange={(e) =>
                          onPatchSettings({ avatarScale: Number(e.target.value) })
                        }
                        className="w-full accent-[var(--accent)]"
                      />
                    </div>

                    <SegmentedRow<AvatarPlacement>
                      label="Placement"
                      value={settings.avatarPlacement ?? 'above'}
                      options={[
                        { id: 'above', label: 'Above message' },
                        { id: 'side', label: 'Beside message' },
                      ]}
                      onChange={(avatarPlacement) => onPatchSettings({ avatarPlacement })}
                    />

                    <SegmentedRow<AvatarFitMode>
                      label="Framing"
                      value={settings.avatarFitMode ?? 'fill'}
                      options={[
                        { id: 'fill', label: 'Fill frame' },
                        { id: 'fit', label: 'Fit portrait' },
                      ]}
                      onChange={(avatarFitMode) => onPatchSettings({ avatarFitMode })}
                    />

                    <SegmentedRow<AvatarBorderStyle>
                      label="Border"
                      value={settings.avatarBorderStyle ?? 'subtle'}
                      options={[
                        { id: 'subtle', label: 'Subtle' },
                        { id: 'accent', label: 'Accent' },
                        { id: 'bold', label: 'Bold' },
                        { id: 'none', label: 'None' },
                      ]}
                      onChange={(avatarBorderStyle) => onPatchSettings({ avatarBorderStyle })}
                    />
                  </>
                )}

                <div className="border-t border-[var(--border-subtle)] pt-2">
                  <ToggleRow
                    label="Ultra Zen Mode"
                    description="Replaces the top bar outside chats with a floating droplet navigator and condenses chat header controls."
                    checked={Boolean(settings.ultraZenMode)}
                    onChange={(ultraZenMode) => onPatchSettings({ ultraZenMode })}
                    beta
                  />
                </div>
              </div>
            )}

            {/* TAB 4: TYPOGRAPHY, FORMATTING COLORS & SIDEBAR */}
            {activeTab === 'type' && (
              <div className="space-y-5">
                {/* Font family & sizing */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-[var(--text-primary)]">Fonts</h3>
                    <label className="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]">
                      <Upload className="w-3 h-3 text-[var(--accent)]" />
                      Import Font
                      <input
                        type="file"
                        accept=".ttf,.otf,.woff,.woff2"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleImportFont(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                  {fontNotice && (
                    <div className="text-[11px] text-[var(--accent)]">{fontNotice}</div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {BUILTIN_FONTS.filter(
                      (f) => showMoreFonts || f.group !== 'more' || settings.fontFamily === f.id
                    ).map((f) => {
                      const active = settings.fontFamily === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() =>
                            onPatchSettings({ fontFamily: f.id, formattingPresetId: 'custom' })
                          }
                          className={`rounded-lg border px-2.5 py-2 text-left transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <div className="text-xs font-medium truncate" style={{ fontFamily: f.family }}>
                            {f.label}
                          </div>
                          <div className="text-[10px] opacity-75 truncate">{f.note}</div>
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowMoreFonts((v) => !v)}
                    className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                  >
                    {showMoreFonts
                      ? 'Show fewer fonts'
                      : `More fonts (${BUILTIN_FONTS.filter((f) => f.group === 'more').length}+)`}
                  </button>

                  {settings.customFonts.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {settings.customFonts.map((cf) => (
                        <button
                          key={cf.id}
                          type="button"
                          onClick={() =>
                            onPatchSettings({ fontFamily: cf.id, formattingPresetId: 'custom' })
                          }
                          className={`rounded-lg border px-2.5 py-1 text-[11px] ${
                            settings.fontFamily === cf.id
                              ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-muted)]'
                          }`}
                        >
                          {cf.name}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-[var(--text-secondary)]">Font Size</span>
                        <span className="font-mono-tabular text-[var(--text-muted)]">
                          {settings.proseFontSize}px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={12}
                        max={24}
                        step={0.5}
                        value={settings.proseFontSize}
                        onChange={(e) =>
                          onPatchSettings({ proseFontSize: Number(e.target.value) })
                        }
                        className="w-full accent-[var(--accent)]"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-[var(--text-secondary)]">Line Height</span>
                        <span className="font-mono-tabular text-[var(--text-muted)]">
                          {settings.proseLineHeight.toFixed(2)}x
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1.25}
                        max={2.1}
                        step={0.05}
                        value={settings.proseLineHeight}
                        onChange={(e) =>
                          onPatchSettings({ proseLineHeight: Number(e.target.value) })
                        }
                        className="w-full accent-[var(--accent)]"
                      />
                    </div>
                  </div>
                </div>

                {/* Formatting colors (all presets except Default + custom '+' swatch picker) */}
                <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                      Formatting Colors
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        const defaults = getThemeProseDefaults(activeThemeId, settings.customCss);
                        onPatchSettings({
                          formattingPresetId: undefined,
                          ...defaults,
                        });
                      }}
                      className="text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--accent)]"
                    >
                      Reset to theme
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {formatRoles.map((role) => {
                      const currentHex = normalizePickerHex(settings[role.key]) ?? settings[role.key];
                      const saved = settings.customFormatSwatches?.[role.key] ?? [];
                      const isOpen = activeFormatPicker === role.key;

                      return (
                        <div
                          key={role.key}
                          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold font-mono text-[var(--text-primary)]">
                              {role.label}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {role.presets.map((p) => {
                                const active =
                                  currentHex.toLowerCase() === p.value.toLowerCase();
                                return (
                                  <button
                                    key={p.label}
                                    type="button"
                                    title={p.label}
                                    onClick={() =>
                                      onPatchSettings({
                                        [role.key]: p.value,
                                        formattingPresetId: 'custom',
                                      })
                                    }
                                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] transition-colors ${
                                      active
                                        ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                    }`}
                                  >
                                    <span
                                      className="w-2.5 h-2.5 rounded-full border border-black/25"
                                      style={{ backgroundColor: p.value }}
                                    />
                                    {p.label}
                                  </button>
                                );
                              })}

                              {saved.map((hex) => {
                                const active =
                                  currentHex.toLowerCase() === hex.toLowerCase();
                                return (
                                  <button
                                    key={hex}
                                    type="button"
                                    aria-label={`Apply custom ${role.label} ${hex}`}
                                    title={hex}
                                    onClick={() =>
                                      onPatchSettings({
                                        [role.key]: hex,
                                        formattingPresetId: 'custom',
                                      })
                                    }
                                    className={`w-6 h-6 rounded-md border ${
                                      active
                                        ? 'border-[var(--text-primary)] ring-2 ring-[var(--accent)]'
                                        : 'border-black/25'
                                    }`}
                                    style={{ backgroundColor: hex }}
                                  />
                                );
                              })}

                              <button
                                type="button"
                                aria-label={`Add custom color for ${role.label}`}
                                onClick={() =>
                                  setActiveFormatPicker((prev) =>
                                    prev === role.key ? null : role.key
                                  )
                                }
                                className={`w-7 h-7 inline-flex items-center justify-center rounded-md border transition-colors ${
                                  isOpen
                                    ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                                    : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                                }`}
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {isOpen && (
                            <CustomColorPicker
                              compact
                              label={`${role.label} Color`}
                              value={currentHex}
                              compareBgHex={getThemeSlotValue('tertiary')}
                              savedSwatches={saved}
                              onChange={(hex) =>
                                onPatchSettings({
                                  [role.key]: hex,
                                  formattingPresetId: 'custom',
                                })
                              }
                              onSaveSwatch={(hex) => handleSaveCustomSwatch(role.key, hex)}
                              onRemoveSwatch={(hex) => handleRemoveCustomSwatch(role.key, hex)}
                              onClose={() => setActiveFormatPicker(null)}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Sidebar visibility controls moved from Extras */}
                <div className="space-y-1 border-t border-[var(--border-subtle)] pt-4">
                  <h3 className="text-xs font-semibold text-[var(--text-primary)] mb-1">
                    Sidebar
                  </h3>
                  <div className="divide-y divide-[var(--border-subtle)]">
                    <ToggleRow
                      label="Sidebar button"
                      description="Show the top-right sidebar icon in chat."
                      checked={settings.showSidebarButton !== false}
                      onChange={(showSidebarButton) => onPatchSettings({ showSidebarButton })}
                    />
                    <ToggleRow
                      label="Chat Tree tab"
                      description="Show branching timeline tree in sidebar."
                      checked={settings.showChatTreeTab !== false}
                      onChange={(showChatTreeTab) => onPatchSettings({ showChatTreeTab })}
                    />
                    <ToggleRow
                      label="Memory tab"
                      description="Show Rolling Memory summary and recall controls."
                      checked={settings.showMemoryTab !== false}
                      onChange={(showMemoryTab) => onPatchSettings({ showMemoryTab })}
                    />
                    <ToggleRow
                      label="Token Breakdown & counters"
                      description="Show token counts and context meter readout."
                      checked={settings.showTokensTab !== false}
                      onChange={(showTokensTab) => onPatchSettings({ showTokensTab })}
                    />
                    <ToggleRow
                      label="Card Gallery button"
                      description="Show the Gallery button inside Character Info."
                      checked={settings.showCardGalleryButton !== false}
                      onChange={(showCardGalleryButton) =>
                        onPatchSettings({ showCardGalleryButton })
                      }
                    />
                    <ToggleRow
                      label="Lorebooks & Scripts panel"
                      description="Show per-chat lorebook toggles in Character Info."
                      checked={settings.showChatLorebookPanel !== false}
                      onChange={(showChatLorebookPanel) =>
                        onPatchSettings({ showChatLorebookPanel })
                      }
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
