import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  Blocks,
  Database,
  Flame,
  Keyboard,
  MessageSquareText,
  Palette,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Store,
  Trash2,
  Volume2,
} from 'lucide-react';
import type { ThemeId, UserSettings } from '../types/sable';
import type { OutriderSettingsCategory } from '../types/stable';
import { findMatchingCssPresetMeta, type CustomCssPreset } from '../core/cssPresetMeta';
import { deferredDownload } from '../core/media';
import {
  DEFAULT_CUSTOM_CSS,
  applyLayoutPresetToSettings,
  THEME_OPTIONS,
  type SableStoreState,
} from '../services/storage';
import { BetaLabel } from './BetaLabel';
import { PWAInstallButton } from './PWAControls';
import { StableHorseLogo } from './StableHorseLogo';
import { DEFAULT_TACK_ROOM_SETTINGS } from '../core/tackRoom';
import { getShellDefinition, normalizeShellId } from '../core/shells';
import { VoiceAudioSection } from './settings/VoiceAudioSection';

const RustBlueprintPanel = lazy(() =>
  import('./RustBlueprintPanel').then((m) => ({ default: m.RustBlueprintPanel }))
);
const BackupStatsModal = lazy(() =>
  import('./BackupStatsModal').then((m) => ({ default: m.BackupStatsModal }))
);
const TheForgeModal = lazy(() =>
  import('./forge/TheForgeModal').then((m) => ({ default: m.TheForgeModal }))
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
const TackRoomModal = lazy(() =>
  import('./TackRoomModal').then((m) => ({ default: m.TackRoomModal }))
);
const ResetConfirmModal = lazy(() =>
  import('./settings/ResetConfirmModal').then((m) => ({ default: m.ResetConfirmModal }))
);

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

const OUTRIDER_CATEGORIES: Array<{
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

  const [forgeModalOpen, setForgeModalOpen] = useState(false);
  const [themeModalOpen, setThemeModalOpen] = useState(false);
  const [chatboxModalOpen, setChatboxModalOpen] = useState(false);
  const [extrasModalOpen, setExtrasModalOpen] = useState(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [backupStatsModalOpen, setBackupStatsModalOpen] = useState(false);
  const [tackRoomModalOpen, setTackRoomModalOpen] = useState(false);
  const [resetModalMode, setResetModalMode] = useState<null | 'settings' | 'factory'>(null);

  // Keep latest settings in a ref so callback commits never overwrite fresh fields
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const onUpdateRef = useRef(onUpdateSettings);
  onUpdateRef.current = onUpdateSettings;

  const patchSettings = useCallback(
    (patch: Partial<UserSettings>, notice?: string) => {
      onUpdateRef.current({ ...settingsRef.current, ...patch });
      if (notice) onNotify(notice);
    },
    [onNotify]
  );

  const handleResetCustomCss = () => {
    onUpdateRef.current({ ...settingsRef.current, customCss: DEFAULT_CUSTOM_CSS });
    onNotify('Reset custom CSS to defaults');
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
    OUTRIDER_CATEGORIES.find((c) => c.id === activeCategory) ?? OUTRIDER_CATEGORIES[0];

  const headerNode = (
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
            : 'Appearance, The Forge, voice, backups, and server blueprint.'}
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
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-hover)] transition-colors whitespace-nowrap"
        >
          <Store className="w-3.5 h-3.5 text-[var(--accent)]" />
          <span>Tack Room</span>
        </button>
        <PWAInstallButton />
      </div>
    </div>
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
            {OUTRIDER_CATEGORIES.map((cat) => {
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
              className="w-full inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors"
            >
              <Palette className="w-3.5 h-3.5 text-[var(--accent)]" />
              Switch Shell / Theme
            </button>
            <button
              type="button"
              onClick={() => setChatboxModalOpen(true)}
              className="w-full inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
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
        <div
          className={
            isOutrider ? 'max-w-5xl mx-auto space-y-5 pb-12' : 'max-w-4xl mx-auto space-y-5'
          }
        >
          {headerNode}

          {/* Extras & Shortcuts */}
          {showCat('appearance') && (
            <section
              aria-label="Extras and shortcuts"
              className="pt-1 grid grid-cols-1 sm:grid-cols-2 gap-2.5"
            >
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
                  className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors whitespace-nowrap shrink-0"
                >
                  Open
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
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
                  className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors whitespace-nowrap shrink-0"
                >
                  View
                </button>
              </div>
            </section>
          )}

          {/* Appearance */}
          {showCat('appearance') && (
            <section
              aria-label="Appearance"
              className={`space-y-3 ${isOutrider ? 'pt-1' : 'border-t border-[var(--border-subtle)] pt-4'}`}
            >
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Appearance
              </h2>

              <div
                data-tour-target="customize-layout"
                className="stable-settings-card rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex items-center gap-1 shrink-0">
                    {appearanceSwatches.map((hex, i) => (
                      <span
                        key={i}
                        className="w-2.5 h-2.5 rounded-full border border-black/20"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text-primary)] truncate flex items-center gap-1.5">
                      <span className="truncate">
                        {getShellDefinition(normalizeShellId(settings.shellId)).label} ·{' '}
                        {currentTheme.label} · {activeLayoutPreset?.label ?? 'Custom CSS'}
                      </span>
                      <BetaLabel title="Full-app Saddle shells, paired themes, and CSS layouts." />
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">
                      {currentTheme.description}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    data-testid="open-chatbox-studio-btn"
                    onClick={() => setChatboxModalOpen(true)}
                    className="h-8 inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap"
                  >
                    <MessageSquareText className="w-3 h-3" />
                    Customize Chatbox
                  </button>
                  <button
                    type="button"
                    data-testid="open-customize-btn"
                    onClick={() => setThemeModalOpen(true)}
                    className="h-8 inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors whitespace-nowrap"
                  >
                    <Palette className="w-3 h-3 text-[var(--accent)]" />
                    Shell &amp; Layouts
                  </button>
                </div>
              </div>

              <p className="text-[11px] text-[var(--text-muted)] px-1">
                Palette colors, avatars, corner rounding, fonts, formatting colors, bubbles, sidebar toggles, and Ultra Zen Mode live inside{' '}
                <strong className="font-medium text-[var(--text-secondary)]">
                  Customize Chatbox
                </strong>
                .
              </p>
            </section>
          )}

          {/* Voice & Audio */}
          {showCat('voice') && (
            <VoiceAudioSection
              store={store}
              settings={settings}
              isOutrider={isOutrider}
              onPatchSettings={patchSettings}
              onNotify={onNotify}
            />
          )}

          {/* Backup & Stats */}
          {(showCat('optimization') || showCat('cache')) && (
            <section
              aria-label="Backup and stats"
              className={isOutrider ? 'pt-1' : 'border-t border-[var(--border-subtle)] pt-4'}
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
                  className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors shrink-0"
                >
                  <Database className="w-3.5 h-3.5 text-[var(--accent)]" />
                  Open Backup &amp; Stats...
                </button>
              </div>
            </section>
          )}

          {/* The Forge — multi-window live CSS & widget studio */}
          {showCat('appearance') && (
            <section
              aria-label="The Forge"
              className={isOutrider ? 'pt-1' : 'border-t border-[var(--border-subtle)] pt-4'}
            >
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
                <div className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] text-[var(--accent)] shrink-0">
                      <Flame className="w-4 h-4" />
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                        <span>The Forge</span>
                        <BetaLabel title="Dockable live preview studio for CSS, presets, snapshots, and custom widgets." />
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)] leading-snug">
                        Edit CSS visually or in code, build custom widgets, and test everything inside a safe live Virtual Stable before applying.
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-1 text-[11px] text-[var(--text-muted)] tabular-nums">
                        <span>
                          Layout:{' '}
                          <strong className="font-medium text-[var(--text-secondary)]">
                            {activeLayoutPreset?.label ?? 'Custom CSS'}
                          </strong>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Blocks className="w-3 h-3" />
                          {settings.forgeWidgets?.length ?? 3} widgets
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            settings.customCssDisabled
                              ? 'text-[var(--danger)] font-medium'
                              : 'text-[var(--text-secondary)]'
                          }
                        >
                          {settings.customCssDisabled ? 'CSS paused' : 'Safe draft mode'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      data-testid="open-forge-btn"
                      onClick={() => setForgeModalOpen(true)}
                      className="h-8 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-[11px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap shrink-0"
                    >
                      <Flame className="w-3.5 h-3.5" />
                      Open The Forge
                    </button>
                  </div>
                </div>

                <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-input)] px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setThemeModalOpen(true)}
                      className="font-medium text-[var(--accent)] hover:underline whitespace-nowrap"
                    >
                      Browse Layouts...
                    </button>
                    <button
                      type="button"
                      data-testid="toggle-custom-css-paused-btn"
                      onClick={() => {
                        const nextDisabled = !settings.customCssDisabled;
                        patchSettings(
                          { customCssDisabled: nextDisabled },
                          nextDisabled ? 'Custom CSS paused safely' : 'Custom CSS resumed'
                        );
                      }}
                      className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors whitespace-nowrap"
                    >
                      {settings.customCssDisabled ? (
                        <>
                          <Play className="w-3 h-3 text-[var(--accent)]" />
                          Resume CSS
                        </>
                      ) : (
                        <>
                          <Pause className="w-3 h-3" />
                          Pause CSS
                        </>
                      )}
                    </button>
                  </div>
                  <button
                    type="button"
                    data-testid="reset-custom-css-btn"
                    onClick={handleResetCustomCss}
                    className="inline-flex items-center gap-1 font-medium text-[var(--danger)] hover:opacity-80 transition-opacity whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset CSS
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Rust Server Blueprint */}
          {showCat('optimization') && (
            <Suspense fallback={null}>
              <RustBlueprintPanel onDownloadFile={downloadFile} onNotify={onNotify} />
            </Suspense>
          )}

          {/* Reset Options */}
          {showCat('reset') && (
            <section aria-label="Reset options" className="pt-2 pb-6">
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
                    className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset Settings Only
                  </button>
                  <button
                    type="button"
                    data-testid="factory-reset-btn"
                    onClick={() => setResetModalMode('factory')}
                    className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-[var(--danger)]/50 bg-[var(--danger-bg)] px-2.5 text-[11px] font-semibold text-[var(--danger)] hover:opacity-90 transition-opacity shrink-0"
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
            onPatchSettings={patchSettings}
            onSelectTheme={onSelectTheme}
            onClose={() => setChatboxModalOpen(false)}
          />
        </Suspense>
      )}
      {extrasModalOpen && (
        <Suspense fallback={null}>
          <ExtrasModal
            settings={settings}
            onUpdateSettings={(next) => onUpdateRef.current(next)}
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
            onPatchSettings={patchSettings}
            onSelectTheme={onSelectTheme}
            onSelectLayout={(preset: CustomCssPreset) => {
              const keptCustom = settingsRef.current.formattingPresetId === 'custom';
              const nextSettings = applyLayoutPresetToSettings(settingsRef.current, preset);
              onUpdateRef.current(nextSettings);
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
      {forgeModalOpen && (
        <Suspense fallback={null}>
          <TheForgeModal
            settings={settings}
            onApply={({ customCss, customCssDisabled, forgeWidgets }) => {
              onUpdateRef.current({
                ...settingsRef.current,
                customCss,
                customCssDisabled,
                forgeWidgets,
              });
              onNotify('Applied Forge changes to Stable');
            }}
            onSaveWidgetToTackRoom={(manifest) => {
              const current = settingsRef.current.tackRoom ?? DEFAULT_TACK_ROOM_SETTINGS;
              const existingIndex = current.customModules.findIndex((m) => m.id === manifest.id);
              const nextCustomModules =
                existingIndex >= 0
                  ? current.customModules.map((m, idx) => (idx === existingIndex ? manifest : m))
                  : [...current.customModules, manifest];
              const nextInstalledIds = current.installedIds.includes(manifest.id)
                ? current.installedIds
                : [...current.installedIds, manifest.id];
              onUpdateRef.current({
                ...settingsRef.current,
                tackRoom: {
                  ...current,
                  customModules: nextCustomModules,
                  installedIds: nextInstalledIds,
                },
              });
              onNotify(`Saved "${manifest.name}" to Tack Room`);
            }}
            onNotify={onNotify}
            onClose={() => setForgeModalOpen(false)}
          />
        </Suspense>
      )}
      {resetModalMode && (
        <Suspense fallback={null}>
          <ResetConfirmModal
            mode={resetModalMode}
            onCancel={() => setResetModalMode(null)}
            onConfirm={() => {
              const mode = resetModalMode;
              setResetModalMode(null);
              if (mode === 'settings') onResetSettingsOnly();
              else onResetWorkspace();
            }}
          />
        </Suspense>
      )}
      {backupStatsModalOpen && (
        <Suspense fallback={null}>
          <BackupStatsModal
            store={store}
            appVersion={APP_VERSION}
            onImportBackup={onImportBackup}
            onApplyOptimizedStore={onApplyOptimizedStore}
            onUpdateSettings={(patch) => patchSettings(patch)}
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
            onChangeTackRoom={(nextTackRoom) => patchSettings({ tackRoom: nextTackRoom })}
            onClose={() => setTackRoomModalOpen(false)}
            onNotify={onNotify}
          />
        </Suspense>
      )}
    </div>
  );
};
