import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Database,
  Download,
  EyeOff,
  HardDrive,
  Maximize2,
  MessageSquareText,
  Package,
  Palette,
  RotateCcw,
  Server,
  Sparkles,
  Trash2,
  Upload,
  User,
  Volume2,
} from 'lucide-react';
import type { AvatarPlacement, AvatarShape, CustomFontEntry, ThemeId, UserSettings } from '../types/sable';
import type { OutriderSettingsCategory } from '../types/stable';
import { BUILTIN_FONTS, detectFontFormat } from '../core/fonts';
import { findMatchingCssPresetMeta, type CustomCssPreset } from '../core/cssPresetMeta';
import { deferredDownload } from '../core/media';
import { formatByteSize, storeBlobAsAsset } from '../services/assetStore';
import { normalizeHexColor } from '../core/prose';
import {
  DEFAULT_CUSTOM_CSS,
  DEFAULT_USER_SETTINGS,
  applyLayoutPresetToSettings,
  getThemeProseDefaults,
  isLightTheme,
  THEME_OPTIONS,
  type SableStoreState,
} from '../services/storage';
import {
  MAX_FONT_CACHE_ENTRIES,
  MAX_MEDIA_CACHE_ENTRIES,
  MAX_OPAQUE_MEDIA_ENTRIES,
  clearAllOfflineCaches,
  clearOfflineMediaCache,
  getOfflineCacheStats,
  type OfflineCacheStats,
} from '../services/pwaMediaCache';
import { AvatarPortrait } from './AvatarPortrait';
import { BetaLabel } from './BetaLabel';
import { ProseText } from './ProseText';
import { PWAInstallButton } from './PWAControls';
import { StableHorseLogo } from './StableHorseLogo';
import { SyncVaultPanel } from './SyncVaultPanel';
import { RustBlueprintPanel } from './RustBlueprintPanel';
import { SegmentedToggle } from './SegmentedToggle';
import {
  normalizeChatWindowSize,
} from '../core/chatWindow';
import { DEFAULT_TACK_ROOM_SETTINGS } from '../core/tackRoom';

const BackupStatsModal = lazy(() =>
  import('./BackupStatsModal').then((m) => ({ default: m.BackupStatsModal }))
);
const RichTextEditorModal = lazy(() =>
  import('./RichTextEditorModal').then((m) => ({ default: m.RichTextEditorModal }))
);
const ThemePickerModal = lazy(() =>
  import('./ThemePickerModal').then((m) => ({ default: m.ThemePickerModal }))
);
const ChatboxStudioModal = lazy(() =>
  import('./ChatboxStudioModal').then((m) => ({ default: m.ChatboxStudioModal }))
);
const ShellBlueprintPanel = lazy(() =>
  import('./ShellBlueprintPanel').then((m) => ({ default: m.ShellBlueprintPanel }))
);
const TackRoomModal = lazy(() =>
  import('./TackRoomModal').then((m) => ({ default: m.TackRoomModal }))
);
import { getShellDefinition, normalizeShellId } from '../core/shells';

export const APP_VERSION = 'v0.1.1-alpha';

interface SettingsViewProps {
  store: SableStoreState;
  settings: UserSettings;
  onUpdateSettings: (next: UserSettings) => void;
  onSelectTheme: (theme: ThemeId) => void;
  onImportBackup: (restored: SableStoreState) => void;
  onApplyOptimizedStore: (next: SableStoreState) => void;
  onResetSettingsOnly: () => void;
  onResetWorkspace: () => void;
  onNotify: (msg: string) => void;
  onHorseTap?: () => void;
  onOpenTackRoom?: () => void;
  isOutrider?: boolean;
  outriderCategory?: OutriderSettingsCategory;
  onChangeOutriderCategory?: (cat: OutriderSettingsCategory) => void;
}

const AVATAR_SHAPES: Array<{ id: AvatarShape; label: string; hint: string }> = [
  { id: 'square', label: 'Square', hint: '1:1 sharp' },
  { id: 'circle', label: 'Circle', hint: '1:1 round' },
  { id: 'rounded', label: 'Rounded', hint: '1:1 soft' },
  { id: 'squircle', label: 'Squircle', hint: 'Superellipse' },
  { id: 'rectangle', label: 'Rectangle', hint: '3:4 portrait' },
  { id: 'arch', label: 'Arch', hint: 'Tall arch' },
  { id: 'diamond', label: 'Diamond', hint: 'Faceted' },
  { id: 'hexagon', label: 'Hexagon', hint: '6-sided' },
  { id: 'octagon', label: 'Octagon', hint: '8-sided' },
  { id: 'none', label: 'None', hint: 'Hide avatars' },
];

type ColorFieldKey = 'proseColor' | 'quoteColor' | 'actionColor' | 'boldColor' | 'codeColor';

interface ColorRuleSpec {
  key: ColorFieldKey;
  label: string;
  defaultColor: string;
  presets: Array<{ label: string; value: string }>;
}

function buildHexMap(s: UserSettings): Record<ColorFieldKey, string> {
  return {
    proseColor: s.proseColor,
    quoteColor: s.quoteColor,
    actionColor: s.actionColor,
    boldColor: s.boldColor,
    codeColor: s.codeColor,
  };
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  store,
  settings,
  onUpdateSettings,
  onSelectTheme,
  onImportBackup,
  onApplyOptimizedStore,
  onResetSettingsOnly,
  onResetWorkspace,
  onNotify,
  onHorseTap,
  onOpenTackRoom,
  isOutrider = false,
  outriderCategory = 'appearance',
  onChangeOutriderCategory,
}) => {
  const [localCategory, setLocalCategory] = useState<OutriderSettingsCategory>(outriderCategory);
  useEffect(() => {
    setLocalCategory(outriderCategory);
  }, [outriderCategory]);
  const activeCategory: OutriderSettingsCategory = onChangeOutriderCategory
    ? outriderCategory
    : localCategory;
  const setCategory = (cat: OutriderSettingsCategory) => {
    setLocalCategory(cat);
    onChangeOutriderCategory?.(cat);
  };
  const showCat = (cat: OutriderSettingsCategory) => !isOutrider || activeCategory === cat;
  const outriderCategories: Array<{
    id: OutriderSettingsCategory;
    label: string;
    hint: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'appearance',
      label: 'Appearance & CSS',
      hint: 'Shell, theme, avatars, fonts, CSS',
      icon: <Palette className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'voice',
      label: 'Voice & Audio',
      hint: 'Speech synthesis & mic dictation',
      icon: <Volume2 className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'optimization',
      label: 'Backup & Sync',
      hint: 'Vault sync, compaction, blueprint',
      icon: <Database className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'cache',
      label: 'Offline Cache',
      hint: 'Images, fonts & quota stats',
      icon: <HardDrive className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'reset',
      label: 'Reset & Data',
      hint: 'Settings reset & factory wipe',
      icon: <RotateCcw className="w-4 h-4 shrink-0" />,
    },
  ];
  const [draft, setDraft] = useState<UserSettings>(() => ({
    ...settings,
    customCss: settings.customCss?.trim() ? settings.customCss : DEFAULT_CUSTOM_CSS,
  }));
  const [hexInputs, setHexInputs] = useState<Record<ColorFieldKey, string>>(() =>
    buildHexMap(settings)
  );
  const [savePromptMsg, setSavePromptMsg] = useState<string | null>(null);
  const [customCssOpen, setCustomCssOpen] = useState(false);
  const [cssEditorExpanded, setCssEditorExpanded] = useState(false);
  const [themeModalOpen, setThemeModalOpen] = useState(false);
  const [chatboxModalOpen, setChatboxModalOpen] = useState(false);
  const [backupStatsModalOpen, setBackupStatsModalOpen] = useState(false);
  const [tackRoomModalOpen, setTackRoomModalOpen] = useState(false);
  const [resetModalMode, setResetModalMode] = useState<null | 'settings' | 'factory'>(null);
  const [cacheStats, setCacheStats] = useState<OfflineCacheStats>({
    imageCount: 0,
    opaqueCount: 0,
    fontCount: 0,
    readableImageBytes: 0,
  });
  const [clearingMediaCache, setClearingMediaCache] = useState(false);
  const [showMoreFonts, setShowMoreFonts] = useState(false);

  const refreshCacheStats = async () => {
    const next = await getOfflineCacheStats();
    setCacheStats(next);
  };

  useEffect(() => {
    let cancelled = false;
    void getOfflineCacheStats().then((stats) => {
      if (!cancelled) setCacheStats(stats);
    });
    return () => {
      cancelled = true;
    };
  }, [backupStatsModalOpen]);

  useEffect(() => {
    setDraft({
      ...settings,
      customCss: settings.customCss?.trim() ? settings.customCss : DEFAULT_CUSTOM_CSS,
    });
    setHexInputs(buildHexMap(settings));
    setSavePromptMsg(null);
  }, [settings]);

  const hexErrors: Partial<Record<ColorFieldKey, string>> = {};
  (Object.keys(hexInputs) as ColorFieldKey[]).forEach((k) => {
    if (!normalizeHexColor(hexInputs[k])) {
      hexErrors[k] = 'Invalid hex (#RGB or #RRGGBB)';
    }
  });
  const hasInvalidHex = Object.keys(hexErrors).length > 0;

  const committedCssComparable = settings.customCss?.trim()
    ? settings.customCss
    : DEFAULT_CUSTOM_CSS;

  const isDirty =
    draft.avatarShape !== settings.avatarShape ||
    (draft.avatarFitMode ?? 'fill') !== (settings.avatarFitMode ?? 'fill') ||
    (draft.avatarBorderStyle ?? 'subtle') !== (settings.avatarBorderStyle ?? 'subtle') ||
    (draft.avatarPlacement ?? 'above') !== (settings.avatarPlacement ?? 'above') ||
    (draft.avatarScale ?? 100) !== (settings.avatarScale ?? 100) ||
    (draft.bubbleAlignment ?? 'default') !== (settings.bubbleAlignment ?? 'default') ||
    (draft.colorfulEditing !== false) !== (settings.colorfulEditing !== false) ||
    (draft.stripSpeakerPrefix !== false) !== (settings.stripSpeakerPrefix !== false) ||
    (draft.wrapCodeBlocks !== false) !== (settings.wrapCodeBlocks !== false) ||
    Boolean(draft.formatInMonospace) !== Boolean(settings.formatInMonospace) ||
    draft.fontFamily !== settings.fontFamily ||
    draft.proseFontSize !== settings.proseFontSize ||
    draft.proseLineHeight !== settings.proseLineHeight ||
    draft.italicizeActions !== settings.italicizeActions ||
    draft.showTimestamps !== settings.showTimestamps ||
    Boolean(draft.showMessageIds) !== Boolean(settings.showMessageIds) ||
    Boolean(draft.showGenStats) !== Boolean(settings.showGenStats) ||
    (draft.enableVoiceAndAudio !== false) !== (settings.enableVoiceAndAudio !== false) ||
    (draft.enableCrossDeviceSync !== false) !== (settings.enableCrossDeviceSync !== false) ||
    (draft.formattingPresetId ?? '') !== (settings.formattingPresetId ?? '') ||
    Boolean(draft.enableTts) !== Boolean(settings.enableTts) ||
    Boolean(draft.showGuidedBeatBar) !== Boolean(settings.showGuidedBeatBar) ||
    (draft.ttsProvider ?? 'browser') !== (settings.ttsProvider ?? 'browser') ||
    (draft.ttsModel ?? 'tts-1') !== (settings.ttsModel ?? 'tts-1') ||
    (draft.ttsVoice ?? 'alloy') !== (settings.ttsVoice ?? 'alloy') ||
    (draft.sttModel ?? 'whisper-1') !== (settings.sttModel ?? 'whisper-1') ||
    (draft.autoSummarizeEvery ?? 0) !== (settings.autoSummarizeEvery ?? 0) ||
    normalizeChatWindowSize(draft.chatWindowSize) !== normalizeChatWindowSize(settings.chatWindowSize) ||
    draft.customCss !== committedCssComparable ||
    draft.autoScrollOnStream !== settings.autoScrollOnStream ||
    draft.sendOnEnter !== settings.sendOnEnter ||
    draft.stripOocTags !== settings.stripOocTags ||
    draft.compactChatMode !== settings.compactChatMode ||
    draft.forbidExternalMedia !== settings.forbidExternalMedia ||
    Boolean(draft.cacheExternalImagesOffline) !== Boolean(settings.cacheExternalImagesOffline) ||
    Boolean(draft.enableSwipeTabSwitch) !== Boolean(settings.enableSwipeTabSwitch) ||
    (draft.showBrandLogo !== false) !== (settings.showBrandLogo !== false) ||
    Boolean(draft.ultraZenMode) !== Boolean(settings.ultraZenMode) ||
    Boolean(draft.showExtrasTab) !== Boolean(settings.showExtrasTab) ||
    Boolean(draft.showExtrasScratchpad) !== Boolean(settings.showExtrasScratchpad) ||
    (draft.showBubbleNames !== false) !== (settings.showBubbleNames !== false) ||
    (draft.bubbleToolsMode ?? 'default') !== (settings.bubbleToolsMode ?? 'default') ||
    (draft.showSidebarButton !== false) !== (settings.showSidebarButton !== false) ||
    draft.customFonts.length !== settings.customFonts.length ||
    draft.customFonts.some((f, i) => f.id !== settings.customFonts[i]?.id) ||
    (Object.keys(hexInputs) as ColorFieldKey[]).some(
      (k) => hexInputs[k].trim().toLowerCase() !== settings[k].trim().toLowerCase()
    );

  const lightMode = isLightTheme(draft.theme, draft.customCss);
  const themeProseDefaults = getThemeProseDefaults(draft.theme, draft.customCss);

  const colorControls: ColorRuleSpec[] = [
    {
      key: 'proseColor',
      label: 'Plain',
      defaultColor: themeProseDefaults.proseColor,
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
      defaultColor: themeProseDefaults.quoteColor,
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
      defaultColor: themeProseDefaults.actionColor,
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
      defaultColor: themeProseDefaults.boldColor,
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
      defaultColor: themeProseDefaults.codeColor,
      presets: [
        { label: 'Mint Green', value: '#22c55e' },
        { label: 'Teal', value: '#2dd4bf' },
        { label: 'Amber Term', value: '#f59e0b' },
        { label: 'Ice Cyan', value: '#38bdf8' },
      ],
    },
  ];

  const sampleProse =
    '*Character sets down the lantern.* **Hold steady.** "Fine, you *can* have it." `note: *mono*` <ooc: hidden> ~~~hidden note~~~';

  const handleHexChange = (key: ColorFieldKey, rawVal: string) => {
    setSavePromptMsg(null);
    setHexInputs((prev) => ({ ...prev, [key]: rawVal }));
    const normalized = normalizeHexColor(rawVal);
    if (normalized) {
      setDraft((prev) => ({ ...prev, [key]: normalized, formattingPresetId: 'custom' }));
    }
  };

  const handleApplySwatch = (key: ColorFieldKey, hex: string) => {
    setSavePromptMsg(null);
    const normalized = normalizeHexColor(hex) ?? hex;
    setHexInputs((prev) => ({ ...prev, [key]: normalized }));
    setDraft((prev) => ({ ...prev, [key]: normalized, formattingPresetId: 'custom' }));
  };

  const handleSaveSettings = () => {
    if (hasInvalidHex) {
      setSavePromptMsg('Fix invalid hex color code(s) (#RGB or #RRGGBB) before saving.');
      return;
    }

    const normalizedColors = (Object.keys(hexInputs) as ColorFieldKey[]).reduce(
      (acc, k) => {
        acc[k] = normalizeHexColor(hexInputs[k]) ?? draft[k];
        return acc;
      },
      {} as Record<ColorFieldKey, string>
    );

    const committed: UserSettings = {
      ...draft,
      ...normalizedColors,
    };
    setDraft(committed);
    setHexInputs(buildHexMap(committed));
    setSavePromptMsg(null);
    onUpdateSettings(committed);
    onNotify('Saved settings');
  };

  const handleDiscardSettings = () => {
    setDraft({
      ...settings,
      customCss: settings.customCss?.trim() ? settings.customCss : DEFAULT_CUSTOM_CSS,
    });
    setHexInputs(buildHexMap(settings));
    setSavePromptMsg(null);
  };

  const handleResetCustomCss = () => {
    setSavePromptMsg(null);
    setDraft((prev) => ({ ...prev, customCss: DEFAULT_CUSTOM_CSS }));
    onNotify('Reset custom CSS in draft — click Save Settings to apply');
  };

  const handleImportFont = async (file: File) => {
    if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) {
      onNotify('Unsupported font format. Use .woff2, .woff, .ttf, or .otf.');
      return;
    }
    if (file.size > 4_000_000) {
      onNotify(
        'Font file is larger than 4 MB — use a smaller .woff2 file to keep browser storage lean.'
      );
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
        familyName: `StableCustom_${baseName.replace(/[^a-zA-Z0-9]/g, '')}_${Date.now().toString(36)}`,
        dataUrl: ref,
        format,
      };
      setDraft((prev) => ({
        ...prev,
        fontFamily: entry.id,
        customFonts: [...prev.customFonts, entry],
      }));
      setSavePromptMsg(null);
      onNotify(`Loaded "${entry.name}" — click Save Settings to apply`);
    } catch {
      onNotify('Could not store font — browser storage may be full.');
    }
  };

  const handleDeleteCustomFont = (fontId: string) => {
    setDraft((prev) => ({
      ...prev,
      fontFamily: prev.fontFamily === fontId ? 'system-ui' : prev.fontFamily,
      customFonts: prev.customFonts.filter((f) => f.id !== fontId),
    }));
    setSavePromptMsg(null);
    onNotify('Removed custom font in draft — click Save Settings to apply');
  };

  const downloadFile = (filename: string, contents: string) => {
    deferredDownload(filename, contents, 'text/plain;charset=utf-8');
    onNotify(`Downloaded ${filename}`);
  };

  const activeLayoutPreset = findMatchingCssPresetMeta(settings.customCss || '');
  const currentTheme = THEME_OPTIONS.find((t) => t.id === settings.theme) ?? THEME_OPTIONS[2];
  const appearanceSwatches =
    currentTheme.id === 'layout-default' && activeLayoutPreset
      ? activeLayoutPreset.defaultPalette.swatches
      : currentTheme.swatches;

  const activeCategoryMeta =
    outriderCategories.find((c) => c.id === activeCategory) ?? outriderCategories[0];

  const headerAndSaveBanner = (
    <>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-display text-xl font-semibold text-[var(--text-primary)]">
              {isOutrider ? activeCategoryMeta.label : 'Settings'}
            </h1>
            {!isOutrider && onHorseTap && (
              <button
                type="button"
                data-testid="settings-horse-logo"
                onClick={onHorseTap}
                aria-label="Stable emblem"
                title="Stable"
                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] active:scale-95 transition-all"
              >
                <StableHorseLogo
                  layoutId={activeLayoutPreset?.id ?? 'studio-classic'}
                  className="w-5 h-5"
                />
              </button>
            )}
            <span className="font-mono text-[11px] text-[var(--text-muted)]">{APP_VERSION}</span>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            {isOutrider
              ? activeCategoryMeta.hint
              : 'Appearance, fonts, formatting colors, optional features, backups, custom CSS, and server blueprint.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <PWAInstallButton />
        </div>
      </div>

      {/* Sticky Save / Validation Prompt */}
      {(isDirty || hasInvalidHex || savePromptMsg) && (
        <div
          role="status"
          data-testid="settings-save-banner"
          className={`sticky top-2 z-20 rounded-xl border px-3.5 py-2.5 shadow-lg flex flex-wrap items-center justify-between gap-2.5 backdrop-blur-md ${
            hasInvalidHex || savePromptMsg
              ? 'border-[var(--danger)]/60 bg-[var(--danger-bg)] text-[var(--danger)]'
              : 'border-[var(--accent)]/60 bg-[var(--bg-surface)] text-[var(--text-primary)]'
          }`}
        >
          <div className="flex items-center gap-2 text-xs font-medium">
            {hasInvalidHex || savePromptMsg ? (
              <>
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  {savePromptMsg ??
                    'Invalid hex color detected — fix highlighted field(s) to save.'}
                </span>
              </>
            ) : (
              <span>Unsaved settings changes — save to apply across chats.</span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDiscardSettings}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={handleSaveSettings}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              Save Settings
            </button>
          </div>
        </div>
      )}
    </>
  );

  return (
    <div
      className={`stable-view stable-view-settings flex-1 min-h-0 bg-[var(--bg-app)] ${
        isOutrider
          ? 'flex flex-col md:flex-row overflow-hidden'
          : 'overflow-y-auto px-4 sm:px-6 py-4'
      }`}
    >
      {isOutrider && (
        <aside
          data-outrider-pane="settings-rail"
          aria-label="Settings categories"
          className="shrink-0 border-b md:border-b-0 md:border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] md:w-64 lg:w-72 flex flex-col"
        >
          <div className="hidden md:flex items-center justify-between px-4 py-3.5 border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-2.5 min-w-0">
              {onHorseTap ? (
                <button
                  type="button"
                  data-testid="settings-horse-logo"
                  onClick={onHorseTap}
                  aria-label="Stable emblem"
                  title="Stable"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--accent)] hover:border-[var(--accent)] transition-colors shrink-0"
                >
                  <StableHorseLogo
                    layoutId={activeLayoutPreset?.id ?? 'studio-classic'}
                    className="w-4 h-4"
                  />
                </button>
              ) : (
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--accent)] shrink-0">
                  <StableHorseLogo
                    layoutId={activeLayoutPreset?.id ?? 'studio-classic'}
                    className="w-4 h-4"
                  />
                </span>
              )}
              <div className="min-w-0">
                <div className="font-display text-sm font-semibold text-[var(--text-primary)] truncate">
                  Control Center
                </div>
                <div className="font-mono text-[10px] text-[var(--text-muted)]">
                  Outrider · {APP_VERSION}
                </div>
              </div>
            </div>
          </div>

          <nav
            role="tablist"
            aria-label="Settings control categories"
            className="flex md:flex-col gap-1 overflow-x-auto md:overflow-y-auto px-3 py-2.5 md:p-3 flex-1"
          >
            {outriderCategories.map((cat) => {
              const active = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`outrider-settings-cat-${cat.id}`}
                  onClick={() => setCategory(cat.id)}
                  className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors whitespace-nowrap md:whitespace-normal shrink-0 md:shrink ${
                    active
                      ? 'border-[var(--accent)]/60 bg-[var(--bg-active)] text-[var(--text-primary)]'
                      : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className={active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}>
                    {cat.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold leading-tight truncate">{cat.label}</div>
                    <div className="hidden md:block text-[10px] text-[var(--text-muted)] truncate mt-0.5">
                      {cat.hint}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>

          <div className="hidden md:block border-t border-[var(--border-subtle)] p-3 space-y-2 bg-[var(--bg-app)]/40">
            <button
              type="button"
              onClick={() => setThemeModalOpen(true)}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors"
            >
              <Palette className="w-3.5 h-3.5 text-[var(--accent)]" />
              Switch Shell / Theme
            </button>
            <button
              type="button"
              onClick={() => setChatboxModalOpen(true)}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
            >
              <MessageSquareText className="w-3.5 h-3.5 text-[var(--accent)]" />
              Customize Chatbox
            </button>
          </div>
        </aside>
      )}

      <div
        className={
          isOutrider
            ? 'flex-1 min-w-0 min-h-0 overflow-y-auto px-4 sm:px-6 lg:px-8 py-5'
            : ''
        }
      >
        <div className={isOutrider ? 'max-w-5xl mx-auto space-y-5 pb-12' : 'max-w-4xl mx-auto space-y-6'}>
          {!isOutrider && headerAndSaveBanner}
          {isOutrider && headerAndSaveBanner}



        {/* # Tack Room */}
        {showCat('appearance') && (
        <section aria-label="Tack Room" className={isOutrider ? 'pt-1' : 'border-t border-[var(--border-subtle)] pt-5'}>
          {(() => {
            const tr = settings.tackRoom ?? DEFAULT_TACK_ROOM_SETTINGS;
            const activeCount = tr.enabled
              ? tr.enabledIds.filter((id) => tr.installedIds.includes(id)).length
              : 0;
            return (
              <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <Package className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                      <span>Tack Room</span>
                      <span className="font-mono text-[10px] font-normal text-[var(--text-muted)]">
                        {tr.enabled ? `${activeCount} active` : 'Off'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
                      Manage built-in Stable and custom /modules extensions. Toggle off to unload everything for maximum speed.
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 shrink-0 ml-auto">
                  <button
                    type="button"
                    onClick={() => {
                      if (onOpenTackRoom) onOpenTackRoom();
                      else setTackRoomModalOpen(true);
                    }}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] transition-colors"
                  >
                    Manage
                  </button>
                  <SegmentedToggle
                    checked={Boolean(tr.enabled)}
                    onChange={(checked) => {
                      onUpdateSettings({
                        ...settings,
                        tackRoom: { ...tr, enabled: checked },
                      });
                      onNotify(checked ? 'Tack Room enabled' : 'Tack Room disabled');
                    }}
                    ariaLabel="Enable Tack Room"
                  />
                </div>
              </div>
            );
          })()}
        </section>
        )}

        {/* # Extras Tab */}
        {showCat('appearance') && (
        <section aria-label="Extras" className={isOutrider ? 'pt-1' : 'border-t border-[var(--border-subtle)] pt-5'}>
          <div
            data-tour-target="extras-tab"
            className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <Sparkles className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                  <span>Extras Tab</span>
                  <BetaLabel title="Experimental optional chatbox, sidebar, reading, formatting, regex, and Scratchpad features." />
                </div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
                  Reveals the Extras tab for optional chatbox, sidebar, icon-only top bar, formatting, media, gesture, and workspace toggles, plus custom *\ commands, Regex Rules, and Scratchpad.
                </div>
              </div>
            </div>
            <SegmentedToggle
              checked={Boolean(draft.showExtrasTab)}
              onChange={(checked) => {
                setSavePromptMsg(null);
                setDraft((prev) => ({ ...prev, showExtrasTab: checked }));
              }}
              ariaLabel="Extras Tab"
            />
          </div>
        </section>
        )}

        {/* # Appearance */}
        {showCat('appearance') && (
        <section aria-label="Appearance" className={`space-y-4 ${isOutrider ? 'pt-1' : 'border-t border-[var(--border-subtle)] pt-5'}`}>
          <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
            Appearance
          </h2>

          {/* Theme */}
          <div
            data-tour-target="customize-layout"
            className="stable-settings-card rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex items-center gap-1 shrink-0">
                {appearanceSwatches.map((hex, i) => (
                  <span
                    key={i}
                    className="w-3 h-3 rounded-full border border-black/20"
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--text-primary)] truncate flex items-center gap-1.5">
                  <span className="truncate">
                    {getShellDefinition(normalizeShellId(settings.shellId)).label} ·{' '}
                    {currentTheme.label} ·{' '}
                    {activeLayoutPreset?.label ?? 'Custom CSS'}
                  </span>
                  <BetaLabel title="Full-app Saddle shells, paired themes, and CSS layouts." />
                </div>
                <div className="text-[11px] text-[var(--text-muted)] truncate">
                  {currentTheme.description}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="open-chatbox-studio-btn"
                onClick={() => setChatboxModalOpen(true)}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors whitespace-nowrap"
              >
                <MessageSquareText className="w-3.5 h-3.5 text-[var(--accent)]" />
                Customize Chatbox...
              </button>
              <button
                type="button"
                data-testid="open-customize-btn"
                onClick={() => setThemeModalOpen(true)}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors whitespace-nowrap"
              >
                <Palette className="w-3.5 h-3.5 text-[var(--accent)]" />
                Customize...
              </button>
            </div>
          </div>

          {/* Ultra Zen Mode (moved under Customize since it reshapes appearance) */}
          <div
            data-tour-target="ultra-zen"
            className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                <span>Ultra Zen Mode</span>
                <BetaLabel title="Replaces the top bar outside chats with a draggable right-edge droplet navigator and condenses chat header actions into a skewer menu." />
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
                Replaces the top bar with a draggable right-edge droplet navigator outside chats; inside chats, keeps Back, Title, and a skewer menu.
              </div>
            </div>
            <SegmentedToggle
              checked={Boolean(draft.ultraZenMode)}
              onChange={(checked) => {
                setSavePromptMsg(null);
                setDraft((prev) => ({ ...prev, ultraZenMode: checked }));
              }}
              ariaLabel="Ultra Zen Mode"
            />
          </div>

          {/* Avatars */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3.5">
            <div className="text-xs font-semibold text-[var(--text-primary)]">Avatars</div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <div className="flex items-center justify-center shrink-0 min-w-[64px] min-h-[64px]">
                {draft.avatarShape === 'none' ? (
                  <div className="w-16 h-16 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-input)] flex flex-col items-center justify-center text-[10px] text-[var(--text-muted)] gap-1">
                    <EyeOff className="w-4 h-4" />
                    <span>Hidden</span>
                  </div>
                ) : (
                  <AvatarPortrait
                    src=""
                    name="Preview"
                    shape={draft.avatarShape}
                    fitMode={draft.avatarFitMode ?? 'fill'}
                    borderStyle={draft.avatarBorderStyle ?? 'subtle'}
                    size="lg"
                    scale={draft.avatarScale ?? 100}
                    fallbackIcon={<User className="w-7 h-7 text-[var(--accent)]" />}
                  />
                )}
              </div>
              <div className="flex-1 grid grid-cols-2 sm:grid-cols-5 gap-2">
                {AVATAR_SHAPES.map((shape) => {
                  const active = draft.avatarShape === shape.id;
                  return (
                    <button
                      key={shape.id}
                      type="button"
                      onClick={() => {
                        setSavePromptMsg(null);
                        setDraft((prev) => ({ ...prev, avatarShape: shape.id }));
                      }}
                      className={`rounded-lg border py-2 px-2.5 text-left transition-colors ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="text-xs font-medium">{shape.label}</div>
                      <div className="text-[10px] opacity-75">{shape.hint}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {draft.avatarShape !== 'none' && (
              <div className="pt-2 border-t border-[var(--border-subtle)]">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-[var(--text-secondary)]">Avatar Scale</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular text-[var(--text-primary)]">
                      {(draft.avatarScale ?? 100) === 0 ? 'Off (0%)' : `${draft.avatarScale ?? 100}%`}
                    </span>
                    {(draft.avatarScale ?? 100) !== 100 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSavePromptMsg(null);
                          setDraft((prev) => ({ ...prev, avatarScale: 100 }));
                        }}
                        className="text-[10px] text-[var(--accent)] hover:underline"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="range"
                  aria-label="Avatar scale"
                  min={0}
                  max={500}
                  step={10}
                  value={draft.avatarScale ?? 100}
                  onChange={(e) => {
                    setSavePromptMsg(null);
                    setDraft((prev) => ({ ...prev, avatarScale: Number(e.target.value) }));
                  }}
                  className="w-full accent-[var(--accent)]"
                />
                <div className="flex justify-between text-[10px] text-[var(--text-muted)] font-mono-tabular mt-0.5">
                  <span>0% (Off)</span>
                  <span>100%</span>
                  <span>250%</span>
                  <span>500%</span>
                </div>

                <div className="pt-3 mt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-[var(--text-secondary)]">
                      Avatar Placement
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Show portrait above the message or pinned to the left side.
                    </div>
                  </div>
                  <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5">
                    {(
                      [
                        { id: 'above', label: 'Above' },
                        { id: 'side', label: 'Side' },
                      ] as Array<{ id: AvatarPlacement; label: string }>
                    ).map((opt) => {
                      const active = (draft.avatarPlacement ?? 'above') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setSavePromptMsg(null);
                            setDraft((prev) => ({ ...prev, avatarPlacement: opt.id }));
                          }}
                          className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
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

                <div className="pt-3 mt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-[var(--text-secondary)]">
                      Avatar Framing
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Fill crops cleanly toward faces; Fit preserves full image proportions without grey bars.
                    </div>
                  </div>
                  <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5">
                    {(
                      [
                        { id: 'fill', label: 'Fill Shape' },
                        { id: 'fit', label: 'Fit Image' },
                      ] as const
                    ).map((opt) => {
                      const active = (draft.avatarFitMode ?? 'fill') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            setSavePromptMsg(null);
                            setDraft((prev) => ({ ...prev, avatarFitMode: opt.id }));
                          }}
                          className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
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

                <div className="pt-3 mt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-[var(--text-secondary)]">
                      Avatar Border
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Outer border drawn cleanly around every shape, including polygons.
                    </div>
                  </div>
                  <div className="inline-flex flex-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5">
                    {(
                      [
                        { id: 'subtle', label: 'Subtle' },
                        { id: 'accent', label: 'Accent' },
                        { id: 'bold', label: 'Crisp' },
                        { id: 'none', label: 'None' },
                      ] as const
                    ).map((opt) => {
                      const active = (draft.avatarBorderStyle ?? 'subtle') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            setSavePromptMsg(null);
                            setDraft((prev) => ({ ...prev, avatarBorderStyle: opt.id }));
                          }}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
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

                <div className="pt-3 mt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-[var(--text-secondary)]">
                      Chat Bubble Alignment
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Override message alignment or let the active layout decide.
                    </div>
                  </div>
                  <div className="inline-flex flex-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5">
                    {(
                      [
                        { id: 'default', label: 'Layout' },
                        { id: 'left', label: 'Left' },
                        { id: 'split', label: 'Split' },
                        { id: 'compact', label: 'Compact' },
                      ] as const
                    ).map((opt) => {
                      const active = (draft.bubbleAlignment ?? 'default') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setSavePromptMsg(null);
                            setDraft((prev) => ({ ...prev, bubbleAlignment: opt.id }));
                          }}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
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
              </div>
            )}
          </div>

          {/* Live Preview (reflects Avatar Placement, Fonts, & Formatting Colors instantly) */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div
              className={
                (draft.avatarPlacement ?? 'above') === 'side' && draft.avatarShape !== 'none'
                  ? 'flex items-start gap-2.5 min-w-0'
                  : 'space-y-2 min-w-0'
              }
            >
              {(draft.avatarPlacement ?? 'above') === 'side' && draft.avatarShape !== 'none' && (
                <AvatarPortrait
                  src=""
                  name="Sample Character"
                  shape={draft.avatarShape}
                  fitMode={draft.avatarFitMode ?? 'fill'}
                  borderStyle={draft.avatarBorderStyle ?? 'subtle'}
                  size="sm"
                  scale={draft.avatarScale ?? 100}
                  className="shrink-0 mt-0.5"
                />
              )}
              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {(draft.avatarPlacement ?? 'above') !== 'side' && (
                      <AvatarPortrait
                        src=""
                        name="Sample Character"
                        shape={draft.avatarShape}
                        fitMode={draft.avatarFitMode ?? 'fill'}
                        borderStyle={draft.avatarBorderStyle ?? 'subtle'}
                        size="sm"
                        scale={draft.avatarScale ?? 100}
                        className="shrink-0"
                      />
                    )}
                    <span className="font-display text-sm font-semibold text-[var(--text-primary)]">
                      Character
                    </span>
                    {draft.showMessageIds && (
                      <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">#0</span>
                    )}
                    {draft.showTimestamps && (
                      <span className="text-[11px] text-[var(--text-muted)]">12:00 PM</span>
                    )}
                    <span className="text-[11px] text-[var(--text-muted)]">Preview</span>
                  </div>
                  <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] shrink-0">
                    {draft.proseFontSize}px · {draft.proseLineHeight.toFixed(2)}x
                  </span>
                </div>
                <ProseText text={sampleProse} settings={draft} />
              </div>
            </div>
          </div>

          {/* ## Fonts */}
          <div className="space-y-2.5 pt-1">
            <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">Fonts</h3>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    Font Family
                  </span>
                  <label className="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors">
                    <Upload className="w-3 h-3 text-[var(--accent)]" />
                    Import Font
                    <input
                      type="file"
                      accept=".ttf,.otf,.woff,.woff2"
                      className="hidden"
                      aria-label="Import custom font file"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleImportFont(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
                  {BUILTIN_FONTS.filter((f) => showMoreFonts || f.group !== 'more' || draft.fontFamily === f.id).map((f) => {
                    const active = draft.fontFamily === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => {
                          setSavePromptMsg(null);
                          setDraft((prev) => ({ ...prev, fontFamily: f.id, formattingPresetId: 'custom' }));
                        }}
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
                  data-testid="toggle-more-fonts-btn"
                  onClick={() => setShowMoreFonts((v) => !v)}
                  className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                >
                  {showMoreFonts
                    ? 'Show fewer fonts'
                    : `More fonts (${BUILTIN_FONTS.filter((f) => f.group === 'more').length}+)`}
                </button>

                {draft.customFonts.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] text-[var(--text-muted)]">Imported Fonts</div>
                    <div className="flex flex-wrap gap-2">
                      {draft.customFonts.map((cf) => {
                        const active = draft.fontFamily === cf.id;
                        return (
                          <div
                            key={cf.id}
                            className={`inline-flex items-center gap-1 rounded-lg border pl-2.5 pr-1 py-1 text-xs ${
                              active
                                ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSavePromptMsg(null);
                                setDraft((prev) => ({ ...prev, fontFamily: cf.id, formattingPresetId: 'custom' }));
                              }}
                              className="font-medium truncate max-w-[140px]"
                              style={{ fontFamily: `"${cf.familyName}", system-ui, sans-serif` }}
                            >
                              {cf.name}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCustomFont(cf.id)}
                              aria-label={`Delete font ${cf.name}`}
                              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--danger)]"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[var(--border-subtle)]">
                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-[var(--text-secondary)]">Font Size</span>
                    <span className="font-mono-tabular text-[var(--text-primary)]">
                      {draft.proseFontSize}px
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Font size"
                    min={13.5}
                    max={19}
                    step={0.5}
                    value={draft.proseFontSize}
                    onChange={(e) => {
                      setSavePromptMsg(null);
                      setDraft((prev) => ({ ...prev, proseFontSize: Number(e.target.value) }));
                    }}
                    className="w-full accent-[var(--accent)]"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-[var(--text-secondary)]">Line Height</span>
                    <span className="font-mono-tabular text-[var(--text-primary)]">
                      {draft.proseLineHeight.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    aria-label="Line height"
                    min={1.45}
                    max={2.0}
                    step={0.05}
                    value={draft.proseLineHeight}
                    onChange={(e) => {
                      setSavePromptMsg(null);
                      setDraft((prev) => ({ ...prev, proseLineHeight: Number(e.target.value) }));
                    }}
                    className="w-full accent-[var(--accent)]"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* ## Formatting Colors */}
          <div className="space-y-2.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  Formatting Colors
                </h3>
                {draft.formattingPresetId === 'custom' && (
                  <span className="text-[11px] font-medium text-[var(--accent)]">
                    · Custom (kept on layout change)
                  </span>
                )}
              </div>
              {draft.formattingPresetId === 'custom' && (
                <button
                  type="button"
                  onClick={() => {
                    const defaults = getThemeProseDefaults(draft.theme, draft.customCss);
                    const next: UserSettings = {
                      ...draft,
                      formattingPresetId: undefined,
                      proseColor: defaults.proseColor,
                      quoteColor: defaults.quoteColor,
                      actionColor: defaults.actionColor,
                      boldColor: defaults.boldColor,
                      codeColor: defaults.codeColor,
                    };
                    setSavePromptMsg(null);
                    setDraft(next);
                    setHexInputs(buildHexMap(next));
                  }}
                  className="text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors"
                >
                  Reset to theme defaults
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {colorControls.map((ctrl) => {
                const rawHex = hexInputs[ctrl.key];
                const normalized = normalizeHexColor(rawHex);
                const errMsg = hexErrors[ctrl.key];
                const swatchColor = normalized ?? draft[ctrl.key];
                const isDefault =
                  normalized !== null &&
                  normalized.toLowerCase() === ctrl.defaultColor.toLowerCase();

                return (
                  <div
                    key={ctrl.key}
                    className={`rounded-xl border bg-[var(--bg-surface)] p-3.5 space-y-2.5 ${
                      errMsg ? 'border-[var(--danger)]' : 'border-[var(--border-subtle)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--text-primary)] font-mono">
                        {ctrl.label}
                      </span>

                      <div className="flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className="h-6 w-6 rounded border border-[var(--border-strong)] shrink-0"
                          style={{ backgroundColor: swatchColor }}
                        />
                        <input
                          type="text"
                          aria-label={`${ctrl.label} hex color`}
                          value={rawHex}
                          maxLength={7}
                          placeholder="#ffffff"
                          onChange={(e) => handleHexChange(ctrl.key, e.target.value)}
                          className={`w-24 rounded-md border px-2 py-1 text-xs font-mono-tabular bg-[var(--bg-input)] text-[var(--text-primary)] focus:outline-none ${
                            errMsg
                              ? 'border-[var(--danger)]'
                              : 'border-[var(--border-strong)] focus:border-[var(--accent)]'
                          }`}
                        />
                      </div>
                    </div>

                    {errMsg && (
                      <p role="alert" className="text-[11px] text-[var(--danger)]">
                        {errMsg}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleApplySwatch(ctrl.key, ctrl.defaultColor)}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                          isDefault
                            ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-black/25"
                          style={{ backgroundColor: ctrl.defaultColor }}
                        />
                        Default
                      </button>

                      {ctrl.presets.map((p) => {
                        const active =
                          normalized !== null &&
                          normalized.toLowerCase() === p.value.toLowerCase();
                        return (
                          <button
                            key={p.label}
                            type="button"
                            onClick={() => handleApplySwatch(ctrl.key, p.value)}
                            aria-label={`${ctrl.label} preset ${p.label}`}
                            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors ${
                              active
                                ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
        )}

        {/* # Voice & Audio (TTS / STT) */}
        {showCat('voice') && (
        <section
          aria-label="Voice and audio"
          className={isOutrider ? 'pt-1' : 'border-t border-[var(--border-subtle)] pt-5'}
        >
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                  Voice &amp; Audio
                  <BetaLabel title="Experimental in-house TTS and STT voice integration." />
                </h2>
                <SegmentedToggle
                  checked={draft.enableVoiceAndAudio !== false}
                  onChange={(checked) => {
                    setSavePromptMsg(null);
                    setDraft((prev) => ({
                      ...prev,
                      enableVoiceAndAudio: checked,
                      ...(checked ? {} : { enableTts: false }),
                    }));
                  }}
                  ariaLabel="Voice & Audio"
                />
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                {draft.enableVoiceAndAudio === false
                  ? 'Disabled — microphone button is hidden from the chat composer.'
                  : 'Choose Web Speech (zero setup) or OpenAI-compatible TTS & Whisper mic dictation.'}
              </p>
            </div>

            {draft.enableVoiceAndAudio !== false && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                  <span className="text-[11px] text-[var(--text-secondary)]">Audio Provider</span>
                  <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5 shrink-0">
                    {(
                      [
                        { id: 'browser', label: 'Web Speech' },
                        { id: 'openai', label: 'OpenAI Audio' },
                      ] as const
                    ).map((opt) => {
                      const active = (draft.ttsProvider ?? 'browser') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setSavePromptMsg(null);
                            setDraft((prev) => ({ ...prev, ttsProvider: opt.id }));
                          }}
                          className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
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

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                      OpenAI TTS Model
                    </label>
                    <input
                      type="text"
                      value={draft.ttsModel ?? 'tts-1'}
                      onChange={(e) => {
                        setSavePromptMsg(null);
                        setDraft((prev) => ({ ...prev, ttsModel: e.target.value }));
                      }}
                      placeholder="tts-1 or gpt-4o-mini-tts"
                      className="w-full min-h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-xs font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                      Default OpenAI Voice
                    </label>
                    <input
                      type="text"
                      value={draft.ttsVoice ?? 'alloy'}
                      onChange={(e) => {
                        setSavePromptMsg(null);
                        setDraft((prev) => ({ ...prev, ttsVoice: e.target.value }));
                      }}
                      placeholder="alloy, nova, shimmer..."
                      className="w-full min-h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                      Mic Dictation (STT) Model
                    </label>
                    <input
                      type="text"
                      value={draft.sttModel ?? 'whisper-1'}
                      onChange={(e) => {
                        setSavePromptMsg(null);
                        setDraft((prev) => ({ ...prev, sttModel: e.target.value }));
                      }}
                      placeholder="whisper-1"
                      className="w-full min-h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-xs font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                </div>
              </>
            )}
          </div>
        </section>
        )}

        {/* # Cross-Device Sync */}
        {showCat('optimization') && (
        <SyncVaultPanel
          store={store}
          settings={draft}
          onToggleEnabled={(checked) => {
            setSavePromptMsg(null);
            setDraft((prev) => ({ ...prev, enableCrossDeviceSync: checked }));
          }}
          onUpdateSettings={(patch) => {
            setSavePromptMsg(null);
            setDraft((prev) => ({ ...prev, ...patch }));
            onUpdateSettings({ ...settings, ...patch });
          }}
          onApplyMergedStore={onImportBackup}
          onNotify={onNotify}
        />
        )}

        {/* # Backup & Stats */}
        {showCat('optimization') && (
        <section
          aria-label="Backup and stats"
          className={isOutrider ? 'pt-1' : 'border-t border-[var(--border-subtle)] pt-5'}
        >
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-[var(--accent)]" />
                Backup &amp; Stats
                <BetaLabel title="Optimization tiers, storage stats, and .stbl / portable backups." />
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Optimization tiers, media compression profiles, library compaction, storage quota, and .stbl / portable backups.
              </p>
            </div>
            <button
              type="button"
              data-testid="open-backup-stats-btn"
              onClick={() => setBackupStatsModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors shrink-0"
            >
              <Database className="w-3.5 h-3.5 text-[var(--accent)]" />
              Open Backup &amp; Stats...
            </button>
          </div>
        </section>
        )}

        {/* # Custom CSS (Collapsed by default, pre-filled with DEFAULT_CUSTOM_CSS, expandable) */}
        {showCat('appearance') && (
        <section
          aria-label="Custom CSS"
          className={isOutrider ? 'pt-1' : 'border-t border-[var(--border-subtle)] pt-5'}
        >
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
            <button
              type="button"
              data-testid="toggle-custom-css"
              aria-expanded={customCssOpen}
              onClick={() => setCustomCssOpen((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-hover)] transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Code2 className="w-4 h-4 text-[var(--accent)] shrink-0" />
                <div className="min-w-0">
                  <div className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                    <span>Custom CSS</span>
                    <BetaLabel title="Experimental workspace stylesheet customization." />
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">
                    Pick a reading style preset or customize theme variables and layout rules.
                  </div>
                </div>
              </div>
              {customCssOpen ? (
                <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              ) : (
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              )}
            </button>

            {customCssOpen && (
              <div className="border-t border-[var(--border-subtle)] p-4 space-y-3 bg-[var(--bg-input)]">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                  <span>
                    Active layout:{' '}
                    <strong className="font-semibold text-[var(--text-primary)]">
                      {findMatchingCssPresetMeta(draft.customCss || '')?.label ?? 'Custom CSS'}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setThemeModalOpen(true)}
                    className="font-medium text-[var(--accent)] hover:underline"
                  >
                    Browse Layouts in Customize...
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Customize variables (<code className="font-mono">--bg-app</code>,{' '}
                    <code className="font-mono">--accent</code>,{' '}
                    <code className="font-mono">--text-primary</code>) or click Expand for a full
                    editor.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="expand-custom-css-btn"
                      onClick={() => setCssEditorExpanded(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                    >
                      <Maximize2 className="w-3 h-3 text-[var(--accent)]" />
                      Expand
                    </button>
                    <button
                      type="button"
                      onClick={handleResetCustomCss}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--danger)] hover:opacity-90"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset CSS
                    </button>
                  </div>
                </div>

                <textarea
                  rows={8}
                  spellCheck={false}
                  aria-label="Custom CSS stylesheet"
                  value={draft.customCss}
                  onChange={(e) => {
                    setSavePromptMsg(null);
                    setDraft((prev) => ({ ...prev, customCss: e.target.value }));
                  }}
                  className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 text-xs font-mono leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none overflow-y-auto"
                />

                <Suspense fallback={null}>
                  <ShellBlueprintPanel
                    customCssDisabled={Boolean(settings.customCssDisabled)}
                    onToggleCustomCssDisabled={(disabled) => {
                      const nextSettings: UserSettings = { ...settings, customCssDisabled: disabled };
                      setDraft((prev) => ({ ...prev, customCssDisabled: disabled }));
                      onUpdateSettings(nextSettings);
                      onNotify(disabled ? 'Custom CSS paused safely' : 'Custom CSS resumed');
                    }}
                    onInsertSnippet={(snippet) => {
                      setSavePromptMsg(null);
                      setDraft((prev) => ({
                        ...prev,
                        customCss: prev.customCss.trim()
                          ? `${prev.customCss.trimEnd()}\n\n${snippet}\n`
                          : `${snippet}\n`,
                      }));
                      onNotify('Appended CSS snippet — click Save to apply');
                    }}
                  />
                </Suspense>
              </div>
            )}
          </div>
        </section>
        )}

        {/* # Rust Server Blueprint (Collapsed by default, moved below Backup & Stats) */}
        {showCat('optimization') && (
        <RustBlueprintPanel onDownloadFile={downloadFile} onNotify={onNotify} />
        )}

        {/* # Offline Media & Font Cache */}
        {showCat('cache') && (
        <section
          aria-label="Cache cleanup"
          className={isOutrider ? 'pt-1' : 'pt-3'}
        >
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-[var(--accent)]" />
                Clear Offline Cache
              </h2>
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
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50 transition-colors"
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
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Clear All Caches
              </button>
            </div>
          </div>
        </section>
        )}

        {/* # Reset Settings & Factory Reset */}
        {showCat('reset') && (
        <section
          aria-label="Reset options"
          className="pt-3 pb-6 grid grid-cols-1 md:grid-cols-2 gap-3"
        >
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Reset Settings Only
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Restores only this tab (appearance, fonts, colors, CSS).
              </p>
            </div>
            <button
              type="button"
              onClick={() => setResetModalMode('settings')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Settings
            </button>
          </div>

          <div className="rounded-xl border border-[var(--danger)]/35 bg-[var(--danger-bg)]/40 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Factory Reset App
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Wipes characters, chats, lorebooks, personas, models, keys, and settings.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setResetModalMode('factory')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--danger)]/50 bg-[var(--danger-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--danger)] hover:opacity-90 shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Factory Reset
            </button>
          </div>
        </section>
        )}
        </div>
      </div>

      {chatboxModalOpen && (
        <Suspense fallback={null}>
          <ChatboxStudioModal
            settings={settings}
            onPatchSettings={(patch, notice) => {
              const nextSettings: UserSettings = { ...settings, ...patch };
              setSavePromptMsg(null);
              setDraft((prev) => ({ ...prev, ...patch }));
              onUpdateSettings(nextSettings);
              if (notice) onNotify(notice);
            }}
            onClose={() => setChatboxModalOpen(false)}
          />
        </Suspense>
      )}

      {themeModalOpen && (
        <Suspense fallback={null}>
          <ThemePickerModal
            currentTheme={settings.theme}
            currentCustomCss={settings.customCss || ''}
            settings={settings}
            onPatchSettings={(patch, notice) => {
              const nextSettings: UserSettings = { ...settings, ...patch };
              setSavePromptMsg(null);
              setDraft((prev) => ({ ...prev, ...patch }));
              onUpdateSettings(nextSettings);
              if (notice) onNotify(notice);
            }}
            onSelectTheme={onSelectTheme}
            onSelectLayout={(preset: CustomCssPreset) => {
              const keptCustom = draft.formattingPresetId === 'custom';
              const nextSettings = applyLayoutPresetToSettings(draft, preset);
              const nextCss = nextSettings.customCss || '';
              setSavePromptMsg(null);
              setDraft({
                ...nextSettings,
                customCss: nextCss.trim() ? nextCss : DEFAULT_CUSTOM_CSS,
              });
              setHexInputs(buildHexMap(nextSettings));
              onUpdateSettings(nextSettings);
              onNotify(
                keptCustom
                  ? `Applied ${preset.label} layout (kept Custom formatting colors)`
                  : preset.id === 'studio-classic'
                    ? 'Reset layout, font, and prose colors to Studio Classic'
                    : `Applied ${preset.label} layout, font & formatting colors`
              );
            }}
            onClose={() => setThemeModalOpen(false)}
          />
        </Suspense>
      )}

      {cssEditorExpanded && (
        <Suspense fallback={null}>
          <RichTextEditorModal
            title="Custom CSS"
            initialValue={draft.customCss}
            placeholder={DEFAULT_CUSTOM_CSS}
            monospace
            onSave={(val) => {
              setSavePromptMsg(null);
              setDraft((prev) => ({ ...prev, customCss: val }));
              setCssEditorExpanded(false);
            }}
            onClose={() => setCssEditorExpanded(false)}
          />
        </Suspense>
      )}

      {/* Dual Reset Confirmation Modal */}
      {resetModalMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm reset"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="stable-modal-panel w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4">
            <div className="space-y-1.5">
              <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                You sure?
              </h3>
              <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                {resetModalMode === 'settings'
                  ? 'This will reset only the Settings tab (theme, fonts, formatting colors, and custom CSS) back to defaults. Your characters, chats, lorebooks, and model profiles stay untouched.'
                  : 'This will factory reset the entire app—wiping all characters, chats, lorebooks, personas, presets, saved keys, and settings back to starter defaults. This cannot be undone.'}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetModalMode(null)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                No
              </button>
              <button
                type="button"
                onClick={() => {
                  const mode = resetModalMode;
                  setResetModalMode(null);
                  if (mode === 'settings') {
                    onResetSettingsOnly();
                  } else {
                    onResetWorkspace();
                  }
                }}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold hover:opacity-90 ${
                  resetModalMode === 'settings'
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'bg-[var(--danger)] text-white'
                }`}
              >
                {resetModalMode === 'settings' ? 'Yes, Reset Settings' : 'Yes, Factory Reset'}
              </button>
            </div>
          </div>
        </div>
      )}
      {backupStatsModalOpen && (
        <Suspense fallback={null}>
          <BackupStatsModal
            store={store}
            appVersion={APP_VERSION}
            onImportBackup={onImportBackup}
            onApplyOptimizedStore={onApplyOptimizedStore}
            onNotify={onNotify}
            onClose={() => setBackupStatsModalOpen(false)}
          />
        </Suspense>
      )}
      {tackRoomModalOpen && (
        <Suspense fallback={null}>
          <TackRoomModal
            open={tackRoomModalOpen}
            tackRoom={settings.tackRoom ?? DEFAULT_TACK_ROOM_SETTINGS}
            onChangeTackRoom={(nextTackRoom) => {
              onUpdateSettings({ ...settings, tackRoom: nextTackRoom });
            }}
            onClose={() => setTackRoomModalOpen(false)}
            onNotify={onNotify}
          />
        </Suspense>
      )}
    </div>
  );
};
