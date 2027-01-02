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
  Keyboard,
  Maximize2,
  MessageSquareText,
  Palette,
  RotateCcw,
  Sparkles,
  Store,
  Trash2,
} from 'lucide-react';
import { Play, Square, Volume2 } from 'lucide-react';
import type { ThemeId, UserSettings } from '../types/sable';
import type { OutriderSettingsCategory } from '../types/stable';
import { findMatchingCssPresetMeta, type CustomCssPreset } from '../core/cssPresetMeta';
import { deferredDownload } from '../core/media';
import {
  DEFAULT_CUSTOM_CSS,
  applyLayoutPresetToSettings,
  getAccessToken,
  resolveSecretKey,
  THEME_OPTIONS,
  type SableStoreState,
} from '../services/storage';
import { BetaLabel } from './BetaLabel';
import { PWAInstallButton } from './PWAControls';
import { StableHorseLogo } from './StableHorseLogo';
import {
  KOKORO_VOICES,
  PIPER_VOICES,
  clearNeuralVoiceCache,
  detectWebGpuCapability,
  getNeuralVoiceCacheSummary,
  resolveKokoroDownloadPlan,
  type NeuralCacheSummary,
} from '../core/voicePipeline';
import {
  downloadKokoroPack,
  downloadPiperPack,
  speakWithSmartPipeline,
  stopAllSpeech,
} from '../services/audioService';
const RustBlueprintPanel = lazy(() =>
  import('./RustBlueprintPanel').then((m) => ({ default: m.RustBlueprintPanel }))
);
import { SegmentedToggle } from './SegmentedToggle';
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
const ExtrasModal = lazy(() =>
  import('./ExtrasModal').then((m) => ({ default: m.ExtrasModal }))
);
const KeyboardShortcutsModal = lazy(() =>
  import('./KeyboardShortcutsModal').then((m) => ({ default: m.KeyboardShortcutsModal }))
);
const ShellBlueprintPanel = lazy(() =>
  import('./ShellBlueprintPanel').then((m) => ({ default: m.ShellBlueprintPanel }))
);
const TackRoomModal = lazy(() =>
  import('./TackRoomModal').then((m) => ({ default: m.TackRoomModal }))
);
import { getShellDefinition, normalizeShellId } from '../core/shells';

export const APP_VERSION = 'v0.1.2-alpha';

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
      icon: <Database className="w-4 h-4 shrink-0" />,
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
  const [savePromptMsg, setSavePromptMsg] = useState<string | null>(null);
  const [customCssOpen, setCustomCssOpen] = useState(false);
  const [cssEditorExpanded, setCssEditorExpanded] = useState(false);
  const [themeModalOpen, setThemeModalOpen] = useState(false);
  const [chatboxModalOpen, setChatboxModalOpen] = useState(false);
  const [extrasModalOpen, setExtrasModalOpen] = useState(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [backupStatsModalOpen, setBackupStatsModalOpen] = useState(false);
  const [tackRoomModalOpen, setTackRoomModalOpen] = useState(false);
  const [resetModalMode, setResetModalMode] = useState<null | 'settings' | 'factory'>(null);

  useEffect(() => {
    setDraft({
      ...settings,
      customCss: settings.customCss?.trim() ? settings.customCss : DEFAULT_CUSTOM_CSS,
    });
    setSavePromptMsg(null);
  }, [settings]);

  const committedCssComparable = settings.customCss?.trim()
    ? settings.customCss
    : DEFAULT_CUSTOM_CSS;

  const [voiceCache, setVoiceCache] = useState<NeuralCacheSummary | null>(null);
  const [webGpuInfo, setWebGpuInfo] = useState<{
    checked: boolean;
    supported: boolean;
    adapterLabel?: string;
  }>({ checked: false, supported: false });
  const [voiceDlLabel, setVoiceDlLabel] = useState<string | null>(null);
  const [voiceDlPct, setVoiceDlPct] = useState(0);
  const [isTestingVoice, setIsTestingVoice] = useState(false);

  useEffect(() => {
    if (!draft.enableVoiceAndAudio) return;
    void getNeuralVoiceCacheSummary().then(setVoiceCache);
    void detectWebGpuCapability().then((info) => {
      setWebGpuInfo({ checked: true, supported: info.supported, adapterLabel: info.adapterLabel });
    });
  }, [draft.enableVoiceAndAudio]);

  useEffect(() => {
    return () => {
      stopAllSpeech();
    };
  }, []);

  const isDirty =
    Boolean(draft.enableVoiceAndAudio) !== Boolean(settings.enableVoiceAndAudio) ||
    (draft.ttsProvider ?? 'browser') !== (settings.ttsProvider ?? 'browser') ||
    (draft.ttsComputeBackend ?? 'auto') !== (settings.ttsComputeBackend ?? 'auto') ||
    (draft.kokoroVoice ?? 'af_heart') !== (settings.kokoroVoice ?? 'af_heart') ||
    (draft.piperVoice ?? 'en_US-lessac-medium') !== (settings.piperVoice ?? 'en_US-lessac-medium') ||
    (draft.chatterboxUrl ?? '') !== (settings.chatterboxUrl ?? '') ||
    (draft.chatterboxVoice ?? 'default') !== (settings.chatterboxVoice ?? 'default') ||
    (draft.chatterboxExaggeration ?? 0.5) !== (settings.chatterboxExaggeration ?? 0.5) ||
    Boolean(draft.ttsSentenceChunking !== false) !== Boolean(settings.ttsSentenceChunking !== false) ||
    Boolean(draft.ttsAutoFallback !== false) !== Boolean(settings.ttsAutoFallback !== false) ||
    Boolean(draft.micVadAutoStop) !== Boolean(settings.micVadAutoStop) ||
    (draft.ttsModel ?? 'tts-1') !== (settings.ttsModel ?? 'tts-1') ||
    (draft.ttsVoice ?? 'alloy') !== (settings.ttsVoice ?? 'alloy') ||
    (draft.sttModel ?? 'whisper-1') !== (settings.sttModel ?? 'whisper-1') ||
    draft.customCss !== committedCssComparable;

  const handleSaveSettings = () => {
    const committed: UserSettings = { ...draft };
    setDraft(committed);
    setSavePromptMsg(null);
    onUpdateSettings(committed);
    onNotify('Saved settings');
  };

  const handleDiscardSettings = () => {
    setDraft({
      ...settings,
      customCss: settings.customCss?.trim() ? settings.customCss : DEFAULT_CUSTOM_CSS,
    });
    setSavePromptMsg(null);
  };

  const handleResetCustomCss = () => {
    setSavePromptMsg(null);
    setDraft((prev) => ({ ...prev, customCss: DEFAULT_CUSTOM_CSS }));
    onNotify('Reset custom CSS in draft — click Save Settings to apply');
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
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b-2 border-[var(--border-strong)] pb-3">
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
          <button
            type="button"
            data-testid="open-tack-room-btn"
            onClick={() => {
              if (onOpenTackRoom) onOpenTackRoom();
              else setTackRoomModalOpen(true);
            }}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-hover)] transition-colors whitespace-nowrap"
          >
            <Store className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>Tack Room</span>
          </button>
          <PWAInstallButton />
        </div>
      </div>

      {/* Sticky Save / Validation Prompt */}
      {(isDirty || savePromptMsg) && (
        <div
          role="status"
          data-testid="settings-save-banner"
          className={`sticky top-2 z-20 rounded-xl border px-3.5 py-2.5 shadow-lg flex flex-wrap items-center justify-between gap-2.5 backdrop-blur-md ${
            savePromptMsg
              ? 'border-[var(--danger)]/60 bg-[var(--danger-bg)] text-[var(--danger)]'
              : 'border-[var(--accent)]/60 bg-[var(--bg-surface)] text-[var(--text-primary)]'
          }`}
        >
          <div className="flex items-center gap-2 text-xs font-medium">
            {savePromptMsg ? (
              <>
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{savePromptMsg}</span>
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



        {/* # Extras & Shortcuts (popup windows) */}
        {showCat('appearance') && (
        <section aria-label="Extras and shortcuts" className="pt-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div
            data-tour-target="extras-tab"
            className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <Sparkles className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                  <span>Extras</span>
                  <BetaLabel title="Experimental and miscellaneous workspace switches." />
                </div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
                  Stuff i dont know where to put yet
                </div>
              </div>
            </div>
            <button
              type="button"
              data-testid="open-extras-modal-btn"
              onClick={() => setExtrasModalOpen(true)}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors whitespace-nowrap shrink-0"
            >
              Open
            </button>
          </div>

          <div
            className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <Keyboard className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Keyboard Shortcuts
                </div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
                  View keybinds across chats, composer, and canvases (or press ?).
                </div>
              </div>
            </div>
            <button
              type="button"
              data-testid="open-shortcuts-modal-btn"
              onClick={() => setShortcutsModalOpen(true)}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors whitespace-nowrap shrink-0"
            >
              View
            </button>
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
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap"
              >
                <MessageSquareText className="w-3.5 h-3.5" />
                Customize Chatbox...
              </button>
              <button
                type="button"
                data-testid="open-customize-btn"
                onClick={() => setThemeModalOpen(true)}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors whitespace-nowrap"
              >
                <Palette className="w-3.5 h-3.5 text-[var(--accent)]" />
                Shell &amp; Layouts...
              </button>
            </div>
          </div>

          <p className="text-[11px] text-[var(--text-muted)] px-1">
            Theme palette colors, accent tint, avatars, corner rounding, fonts, formatting colors, bubbles, sidebar toggles, and Ultra Zen Mode all live inside <strong className="font-medium text-[var(--text-secondary)]">Customize Chatbox</strong> with a pinned live preview.
          </p>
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
                  checked={Boolean(draft.enableVoiceAndAudio)}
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
                {!draft.enableVoiceAndAudio
                  ? 'Disabled — microphone and Read-Aloud (TTS) controls are hidden in chat.'
                  : 'Enabled — microphone and Read-Aloud (TTS) controls appear in chat.'}
              </p>
            </div>

            {Boolean(draft.enableVoiceAndAudio) && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                  <span className="text-[11px] text-[var(--text-secondary)]">Primary TTS Engine</span>
                  <div className="inline-flex flex-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5 shrink-0 gap-0.5">
                    {(
                      [
                        { id: 'kokoro', label: 'Kokoro' },
                        { id: 'piper', label: 'Piper' },
                        { id: 'chatterbox', label: 'Chatterbox' },
                        { id: 'openai', label: 'OpenAI Audio' },
                        { id: 'browser', label: 'Web Speech' },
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

                {/* Neural Voice Pack Cache (Opt-in Kokoro / Piper) */}
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5">
                      <span>Local Neural Voices (Opt-in CDN Cache)</span>
                      <BetaLabel title="Assets are never auto-downloaded until you click Download." />
                    </div>
                    <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                      {voiceCache
                        ? `${voiceCache.hasKokoroFp32Model ? 'Kokoro GPU ready · ' : voiceCache.hasKokoroQ8Model ? 'Kokoro WASM ready · ' : ''}${(voiceCache.totalBytes / (1024 * 1024)).toFixed(1)} MB cached · ${voiceCache.cachedVoices.length} voice(s)`
                        : 'Checking cache...'}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                    Runs 100% locally in your browser after download — no external server hosting needed. Uses WebGPU GPU acceleration when available (Kokoro ~326 MB FP32, Piper ~60 MB), or compact WASM (~86 MB Q8) on CPU-only devices.
                  </p>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <span className="text-[10px] font-medium text-[var(--text-secondary)]">
                      {webGpuInfo.checked
                        ? webGpuInfo.supported
                          ? `Accelerator (WebGPU ready${webGpuInfo.adapterLabel ? `: ${webGpuInfo.adapterLabel}` : ''})`
                          : 'Accelerator (WebGPU unavailable — WASM CPU)'
                        : 'Accelerator'}
                    </span>
                    <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 gap-0.5">
                      {(
                        [
                          { id: 'auto', label: 'Auto' },
                          { id: 'webgpu', label: 'WebGPU' },
                          { id: 'wasm', label: 'WASM (86 MB)' },
                        ] as const
                      ).map((opt) => {
                        const active = (draft.ttsComputeBackend ?? 'auto') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setSavePromptMsg(null);
                              setDraft((prev) => ({ ...prev, ttsComputeBackend: opt.id }));
                            }}
                            className={`rounded-md px-2 py-1 text-[10px] font-medium transition-colors ${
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
                  {voiceCache?.hasKokoroQ8Model &&
                    !voiceCache.hasKokoroFp32Model &&
                    webGpuInfo.supported &&
                    (draft.ttsComputeBackend ?? 'auto') !== 'wasm' && (
                      <p className="text-[10px] text-amber-400/90">
                        You have the compact WASM Q8 pack cached. Click Download Kokoro (WebGPU) below to upgrade to FP32 GPU weights, or switch Accelerator to WASM.
                      </p>
                    )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-medium text-[var(--text-secondary)] mb-1">
                        Kokoro Voice (Primary Worker)
                      </label>
                      <select
                        value={draft.kokoroVoice ?? 'af_heart'}
                        onChange={(e) => {
                          setSavePromptMsg(null);
                          setDraft((prev) => ({ ...prev, kokoroVoice: e.target.value }));
                        }}
                        className="w-full min-h-[34px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
                      >
                        {KOKORO_VOICES.map((v) => (
                          <option key={v.id} value={v.id}>{v.label}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-medium text-[var(--text-secondary)] mb-1">
                        Piper Voice (Fallback Worker)
                      </label>
                      <select
                        value={draft.piperVoice ?? 'en_US-lessac-medium'}
                        onChange={(e) => {
                          setSavePromptMsg(null);
                          setDraft((prev) => ({ ...prev, piperVoice: e.target.value }));
                        }}
                        className="w-full min-h-[34px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
                      >
                        {PIPER_VOICES.map((v) => (
                          <option key={v.id} value={v.id}>{v.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={Boolean(voiceDlLabel)}
                      onClick={async () => {
                        const voiceId = draft.kokoroVoice ?? 'af_heart';
                        const pref = draft.ttsComputeBackend ?? 'auto';
                        try {
                          setVoiceDlLabel('Kokoro');
                          setVoiceDlPct(0);
                          const res = await downloadKokoroPack(
                            voiceId,
                            (pct) => setVoiceDlPct(pct),
                            pref
                          ).promise;
                          setVoiceCache(await getNeuralVoiceCacheSummary());
                          onNotify(
                            `Kokoro ready (${res.device === 'webgpu' ? 'WebGPU' : 'WASM'}) — press Test Voice or Read Aloud to play locally.`
                          );
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Download failed.');
                        } finally {
                          setVoiceDlLabel(null);
                          setVoiceDlPct(0);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50 font-mono-tabular"
                    >
                      <Download className="w-3 h-3 text-[var(--accent)]" />
                      {voiceDlLabel === 'Kokoro'
                        ? `Kokoro ${voiceDlPct}%`
                        : resolveKokoroDownloadPlan(draft.ttsComputeBackend, webGpuInfo.supported).device === 'webgpu'
                          ? 'Download Kokoro (WebGPU)'
                          : 'Download Kokoro (WASM)'}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(voiceDlLabel)}
                      onClick={async () => {
                        const voiceId = draft.piperVoice ?? 'en_US-lessac-medium';
                        try {
                          setVoiceDlLabel('Piper');
                          setVoiceDlPct(0);
                          await downloadPiperPack(voiceId, (pct) => {
                            setVoiceDlPct(pct);
                          }).promise;
                          setVoiceCache(await getNeuralVoiceCacheSummary());
                          onNotify('Piper voice ready — press Test Voice or Read Aloud to play locally.');
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Download failed.');
                        } finally {
                          setVoiceDlLabel(null);
                          setVoiceDlPct(0);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 font-mono-tabular"
                    >
                      <Download className="w-3 h-3" />
                      {voiceDlLabel === 'Piper' ? `Piper ${voiceDlPct}%` : 'Download Piper'}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(voiceDlLabel)}
                      onClick={() => {
                        if (isTestingVoice) {
                          stopAllSpeech();
                          setIsTestingVoice(false);
                          return;
                        }
                        setIsTestingVoice(true);
                        const openAiBaseUrl = store.backendConfig.openaiCompat.baseUrl.trim();
                        const openAiApiKey = resolveSecretKey(
                          store.secrets,
                          store.backendConfig.openaiCompat.secretId,
                          store.backendConfig.openaiCompat.apiKey
                        );
                        void speakWithSmartPipeline({
                          text: 'Hello! This is how your selected voice sounds in Stable.',
                          settings: draft,
                          openAiBaseUrl,
                          openAiApiKey,
                          accessToken: getAccessToken(),
                          onEngineUsed: (engine, note) => {
                            if (note && engine === 'browser' && draft.ttsProvider !== 'browser') {
                              onNotify(`Using Browser Speech fallback: ${note}`);
                            }
                            if (engine === 'kokoro' || engine === 'piper') {
                              void getNeuralVoiceCacheSummary().then(setVoiceCache);
                            }
                          },
                          onEnd: () => setIsTestingVoice(false),
                          onError: (msg) => {
                            setIsTestingVoice(false);
                            onNotify(msg);
                          },
                        }).catch((err) => {
                          setIsTestingVoice(false);
                          onNotify(err instanceof Error ? err.message : 'Voice test failed.');
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
                    >
                      {isTestingVoice ? (
                        <>
                          <Square className="w-3 h-3 text-[var(--accent)] fill-current" />
                          Stop Test
                        </>
                      ) : (
                        <>
                          <Play className="w-3 h-3 text-[var(--accent)]" />
                          Test Voice
                        </>
                      )}
                    </button>
                    {voiceCache && voiceCache.cachedUrls.length > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          await clearNeuralVoiceCache();
                          setVoiceCache(await getNeuralVoiceCacheSummary());
                          onNotify('Cleared cached neural TTS voices.');
                        }}
                        className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] text-red-400 hover:bg-red-500/10"
                      >
                        <Trash2 className="w-3 h-3" />
                        Clear cache
                      </button>
                    )}
                  </div>
                </div>

                {/* Chatterbox Remote Settings */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                      Chatterbox Remote URL (via proxy)
                    </label>
                    <input
                      type="url"
                      value={draft.chatterboxUrl ?? ''}
                      onChange={(e) => {
                        setSavePromptMsg(null);
                        setDraft((prev) => ({ ...prev, chatterboxUrl: e.target.value }));
                      }}
                      placeholder="https://your-chatterbox-server/v1"
                      className="w-full min-h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-xs font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <label className="font-medium text-[var(--text-secondary)]">Exaggeration</label>
                      <span className="font-mono-tabular text-[var(--text-muted)]">
                        {(draft.chatterboxExaggeration ?? 0.5).toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.25}
                      max={2}
                      step={0.05}
                      value={draft.chatterboxExaggeration ?? 0.5}
                      onChange={(e) => {
                        setSavePromptMsg(null);
                        setDraft((prev) => ({
                          ...prev,
                          chatterboxExaggeration: Number(e.target.value),
                        }));
                      }}
                      className="w-full accent-[var(--accent)] mt-2"
                    />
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

                <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[var(--text-secondary)]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.ttsSentenceChunking !== false}
                      onChange={(e) => {
                        setSavePromptMsg(null);
                        setDraft((prev) => ({ ...prev, ttsSentenceChunking: e.target.checked }));
                      }}
                      className="accent-[var(--accent)]"
                    />
                    Sentence chunking + lookahead
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.ttsAutoFallback !== false}
                      onChange={(e) => {
                        setSavePromptMsg(null);
                        setDraft((prev) => ({ ...prev, ttsAutoFallback: e.target.checked }));
                      }}
                      className="accent-[var(--accent)]"
                    />
                    Auto-fallback cascade
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.micVadAutoStop)}
                      onChange={(e) => {
                        setSavePromptMsg(null);
                        setDraft((prev) => ({ ...prev, micVadAutoStop: e.target.checked }));
                      }}
                      className="accent-[var(--accent)]"
                    />
                    Mic silence auto-stop (VAD)
                  </label>
                </div>
              </>
            )}
          </div>
        </section>
        )}

        {/* # Backup & Stats (includes Sync & Offline Cache) */}
        {(showCat('optimization') || showCat('cache')) && (
        <section
          aria-label="Backup and stats"
          className={isOutrider ? 'pt-1' : 'border-t border-[var(--border-subtle)] pt-5'}
        >
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-[var(--accent)]" />
                Backup &amp; Stats
                <BetaLabel title="Optimization tiers, storage health, offline cache, cross-device sync, and .stbl / portable backups." />
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Optimization tiers, offline cache, browser storage health, .stbl / portable backups, and cross-device sync.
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
        <Suspense fallback={null}>
          <RustBlueprintPanel onDownloadFile={downloadFile} onNotify={onNotify} />
        </Suspense>
        )}

        {/* # Reset Settings & Factory Reset (merged single card) */}
        {showCat('reset') && (
        <section aria-label="Reset options" className="pt-3 pb-6">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Reset Options
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Reset only this tab (appearance, fonts, colors, CSS) or factory reset the entire app (wipes all data and keys).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="reset-settings-only-btn"
                onClick={() => setResetModalMode('settings')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Settings Only
              </button>
              <button
                type="button"
                data-testid="factory-reset-btn"
                onClick={() => setResetModalMode('factory')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--danger)]/50 bg-[var(--danger-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--danger)] hover:opacity-90 transition-opacity shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Factory Reset
              </button>
            </div>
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
            onSelectTheme={onSelectTheme}
            onClose={() => setChatboxModalOpen(false)}
          />
        </Suspense>
      )}
      {extrasModalOpen && (
        <Suspense fallback={null}>
          <ExtrasModal
            settings={settings}
            onUpdateSettings={(next) => {
              setSavePromptMsg(null);
              setDraft(next);
              onUpdateSettings(next);
            }}
            onNotify={onNotify}
            onClose={() => setExtrasModalOpen(false)}
          />
        </Suspense>
      )}
      {shortcutsModalOpen && (
        <Suspense fallback={null}>
          <KeyboardShortcutsModal onClose={() => setShortcutsModalOpen(false)} />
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
            onUpdateSettings={(patch) => {
              setSavePromptMsg(null);
              setDraft((prev) => ({ ...prev, ...patch }));
              onUpdateSettings({ ...settings, ...patch });
            }}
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
