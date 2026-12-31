import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BookOpen, MessageSquareText, PanelLeft, PanelRight, Plug, Settings, SlidersHorizontal, Sparkles, User, Users } from 'lucide-react';
import {
  appendDiceRollToActiveSwipe,
  appendSwipeAndSelect,
  cleanupEmptyGenerationMessage,
  createCheckpointFromMessage,
  createMessage,
  deleteMessage,
  deleteSwipe,
  forkBranchFromMessage,
  getThreadDisplayName,
  makeId,
  removeCheckpoint,
  respawnToCheckpoint,
  selectNextGroupSpeaker,
  swipeMessage,
  toggleOocPersist,
  togglePinMessage,
  toggleStarSwipe,
  updateActiveSwipeReasoning,
  updateActiveSwipeStats,
  updateActiveSwipeText,
} from './core/chatTree';
import {
  DEFAULT_TACK_ROOM_SETTINGS,
  getActiveDiceRollConfig,
  getActiveDiceTriggerTag,
  getActiveStatusHudConfig,
  getActiveTackRoomPromptHints,
  isTackRoomModuleActive,
  type TackRoomSettings,
} from './core/tackRoom';
import {
  applyStatusHudTags,
  buildStatusHudPromptInstruction,
  getConditionsVarKey,
  hasAnyEnabledStatusHudField,
  scanStreamForPartialStatusTag,
  tickConditionDurations,
} from './core/statusHud';
import {
  applyTackRoomTagRules,
  compileTackRoomRuntime,
  evaluateTackRoomHooks,
  mergeRegexRules,
  resolveEffectiveTackRoomSettings,
} from './core/tackRoomRuntime';
import { playTackRoomAudioCue } from './core/audioCues';
import {
  formatDiceRollForModel,
  formatDiceRollOutcomeText,
  parseDiceExpression,
  rollDiceExpression,
  scanStreamForDiceTrigger,
  type DiceAdvantageMode,
  type DiceRollConfig,
  type DiceRollRecord,
  type DiceTriggerMatch,
  type PendingDiceRoll,
} from './core/diceEngine';
import {
  cloneSafeStringRecord,
  fnv1a32,
  getActiveMessageText,
  isStblFilename,
  isUnsafeObjectKey,
  safeGetOwnString,
  stripPrototypeKeys,
} from './core/coreUtils';
import {
  assembleOocPrompt,
  assemblePrompt,
  estimateMessageTokensCached,
} from './core/promptBuilder';
import type { MemoryRecallResult } from './core/memoryRecall';
import { resolveThreadLorebooks } from './core/lorebook';
import {
  estimateTokensCalibrated as estimateTokens,
  getModelCalibrationMultiplier,
  hydrateTokenCalibrationFromStorage,
  persistTokenCalibrationToStorage,
  recordActualPromptTokens,
} from './core/tokenEstimator';
import {
  createWorkspaceStore,
  type WorkspaceStoreInstance,
} from './core/workspaceStore';
import {
  WorkspaceStoreProvider,
  useWorkspaceSliceVersion,
} from './hooks/useWorkspaceSlice';
import { streamBufferStore } from './core/streamBuffer';
import { applyRegexRules, stripLeadingSpeakerPrefix } from './core/prose';
import { resolveMacros } from './core/macros';
import { buildCustomFontsCss } from './core/fonts';
import { getCharacterDisplayTitle, resolveEffectiveCharacter } from './core/characters';
import { FALLBACK_PERSONA } from './core/personas';
import {
  DEFAULT_ANTHROPIC_CONFIG,
  DEFAULT_BACKEND_CONFIG,
  DEFAULT_PRESETS,
  DEFAULT_PROMPT_MANAGER,
} from './core/seedData';
import {
  WHITEBOARD_SESSIONS_KEY,
  WHITEBOARD_STATE_KEY,
  clearIndexedDBStore,
  closeSableDB,
  getSecretVaultStatus,
  hydrateStoreFromIndexedDB,
  idbGetThread,
  idbGetThreadsBatch,
  hasPartiallyRecoveredThreads,
  idbScanThreadAssetRefs,
  markThreadHydratedInCache,
  persistStoreState,
  whenPersistIdle,
} from './services/idbStore';
import {
  acquireActiveTabLease,
  broadcastTabControlEvent,
  subscribeDbEvents,
  subscribeTabControlEvents,
  type ActiveTabLease,
} from './services/crossTabSync';
import { resolveEmptySendAction } from './core/chatWindow';
import { buildSpeakerAliases, resolveGenerationOutcome } from './core/generationFinalize';
import { useGenerationRunner } from './hooks/useGenerationRunner';
import {
  workerAssemblePromptPreview,
  workerEvictThreadSlab,
  workerRecallThreadMemory,
} from './services/workerClient';
import {
  clearAssetCache,
  collectReferencedAssetIds,
  ensureAssetUrlsForFonts,
  garbageCollectUnusedAssets,
  getAssetCacheVersion,
  migrateInlineMediaToAssets,
  resolveAttachmentsToPromptPayloads,
  resolveAssetUrl,
  storeBlobAsAsset,
  subscribeAssetCache,
} from './services/assetStore';
import {
  DEFAULT_USER_SETTINGS,
  THEME_OPTIONS,
  clearAllComposerDrafts,
  clearDraftForThread,
  createInitialState,
  getThemeProseDefaults,
  isLightTheme,
  loadStoreState,
  maskSecretValue,
  runQuietPrompt,
  sanitizeCustomCssForPrivacy,
  setAccessToken,
  setStorageErrorHandler,
  streamCompletion,
  type SableStoreState,
} from './services/storage';
import { ToastHost, showToast } from './services/toastStore';
import type {
  BackendConfig,
  CharacterBook,
  CharacterCard,
  ChatLorebookMode,
  ChatMessage,
  ChatThread,
  GenerationUsage,
  GroupReplyStrategy,
  LoreEntry,
  MessageAttachment,
  PromptCacheMetrics,
  PromptImageAttachment,
  SamplingPreset,
  SecretEntry,
  StateTrackerEntry,
  ThemeId,
  UserPersona,
  UserSettings,
} from './types/sable';
import { CharactersView } from './components/CharactersView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { executeSlashPipeline, parseSlashPipeline } from './core/slashCommands';
import { findMatchingCssPresetMeta } from './core/cssPresetMeta';
import { applyExperienceToDocument } from './core/experiences';
import { applyShellToDocument, normalizeShellId, normalizeShellPrefs } from './core/shells';
import { applyLayoutPresetToSettings } from './services/storage';
import { StableHorseLogo } from './components/StableHorseLogo';
import { UltraZenBlobNav } from './components/UltraZenBlobNav';
import { HorseQuickstartModal, HorseSpotlightTour } from './components/HorseGuideModal';
import type { PaletteAction, PaletteSearchThread } from './components/CommandPalette';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { clearAllOfflineCaches, syncOfflineMediaCacheSetting } from './services/pwaMediaCache';
import {
  AlmanacMarginNotes,
  ArenaFloatingDock,
  ArenaPortraitRail,
  CommandDeckStrip,
  ContextInspector,
  SplitDivider,
  WorkbenchRail,
  WorkbenchRoster,
} from './components/shell/ShellChrome';

const CharacterEditorModal = lazy(() =>
  import('./components/CharacterEditorModal').then((m) => ({ default: m.CharacterEditorModal }))
);
const ChatView = lazy(() =>
  import('./components/ChatView').then((m) => ({ default: m.ChatView }))
);
const ConnectionsView = lazy(() =>
  import('./components/ConnectionsView').then((m) => ({ default: m.ConnectionsView }))
);
const LorebookView = lazy(() =>
  import('./components/LorebookView').then((m) => ({ default: m.LorebookView }))
);
const PersonasView = lazy(() =>
  import('./components/PersonasView').then((m) => ({ default: m.PersonasView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const SystemView = lazy(() =>
  import('./components/SystemView').then((m) => ({ default: m.SystemView }))
);
const ExtrasView = lazy(() =>
  import('./components/ExtrasView').then((m) => ({ default: m.ExtrasView }))
);
const ChatboxStudioModal = lazy(() =>
  import('./components/ChatboxStudioModal').then((m) => ({ default: m.ChatboxStudioModal }))
);
const ThemePickerModal = lazy(() =>
  import('./components/ThemePickerModal').then((m) => ({ default: m.ThemePickerModal }))
);
const CommandPalette = lazy(() =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);
const TackRoomModal = lazy(() =>
  import('./components/TackRoomModal').then((m) => ({ default: m.TackRoomModal }))
);
const DiceSideTray = lazy(() =>
  import('./components/DiceSideTray').then((m) => ({ default: m.DiceSideTray }))
);

const LazyViewFallback: React.FC = () => (
  <div className="flex-1 min-h-0 flex items-center justify-center text-xs text-[var(--text-muted)]">
    Loading view...
  </div>
);

type AppTab = 'system' | 'extras' | 'characters' | 'personas' | 'lorebooks' | 'api' | 'settings';

export default function App() {
  const workspaceStoreRef = useRef<WorkspaceStoreInstance | null>(null);
  if (!workspaceStoreRef.current) {
    workspaceStoreRef.current = createWorkspaceStore(loadStoreState());
  }
  const workspaceStore = workspaceStoreRef.current;
  const navSliceVersion = useWorkspaceSliceVersion(workspaceStore, 'nav');
  const metaSliceVersion = useWorkspaceSliceVersion(workspaceStore, 'meta');
  const charactersSliceVersion = useWorkspaceSliceVersion(workspaceStore, 'characters');
  const threadsSliceVersion = useWorkspaceSliceVersion(workspaceStore, 'threads');
  const personasSliceVersion = useWorkspaceSliceVersion(workspaceStore, 'personas');
  const store = workspaceStore.getState();
  const [calibrationVersion, setCalibrationVersion] = useState(0);
  const storeMutationVersionRef = useRef(0);
  const idbHydratedRef = useRef(false);
  const idbReadFailedRef = useRef(false);
  const [idbReady, setIdbReady] = useState(false);
  const assetCacheVersion = useSyncExternalStore(
    subscribeAssetCache,
    getAssetCacheVersion,
    getAssetCacheVersion
  );
  useEffect(() => {
    hydrateTokenCalibrationFromStorage();
    setCalibrationVersion((v) => v + 1);
  }, []);
  const setStore: React.Dispatch<React.SetStateAction<SableStoreState>> = useCallback(
    (action) => {
      storeMutationVersionRef.current += 1;
      workspaceStore.setState(action);
    },
    [workspaceStore]
  );

  const [activeTab, setActiveTab] = useState<AppTab>('characters');
  const [chatOpen, setChatOpen] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [chatboxStudioOpen, setChatboxStudioOpen] = useState(false);
  const [globalCustomizeOpen, setGlobalCustomizeOpen] = useState(false);
  const [mobileRosterOpen, setMobileRosterOpen] = useState(false);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const [quickstartOpen, setQuickstartOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const horseTapTimesRef = useRef<number[]>([]);
  const autoOnboardingCheckedRef = useRef(false);
  const [editorModal, setEditorModal] = useState<
    null | { mode: 'create' } | { mode: 'edit'; card: CharacterCard }
  >(null);
  const [pendingTagImportQueue, setPendingTagImportQueue] = useState<
    Array<{ card: CharacterCard; selectedTags: string[] }>
  >([]);
  const pendingTagImport = pendingTagImportQueue[0] ?? null;

  const {
    isStreaming,
    isStreamingRef,
    activeStreamingMessageId,
    activeStreamingThreadId,
    streamError,
    setStreamError,
    dismissStreamError: handleDismissStreamError,
    abortRef,
    activeRunIdRef,
    beginRun,
    openStreamSession,
    endRun,
    flushActivePartial,
    stopGeneration: handleStopStreaming,
  } = useGenerationRunner();
  const [isOocStreaming, setIsOocStreaming] = useState(false);
  const [activeOocStreamingMessageId, setActiveOocStreamingMessageId] = useState<string | null>(null);
  const [activeOocStreamingThreadId, setActiveOocStreamingThreadId] = useState<string | null>(null);
  const [isImpersonating, setIsImpersonating] = useState(false);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const summarizingRef = useRef(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [tackRoomModalOpen, setTackRoomModalOpen] = useState(false);
  const [diceTrayOpen, setDiceTrayOpen] = useState(false);
  const [pendingDiceRoll, setPendingDiceRoll] = useState<PendingDiceRoll | null>(null);
  const [pendingDiceDraft, setPendingDiceDraft] = useState<DiceRollRecord | null>(null);
  const [lastManualDiceRoll, setLastManualDiceRoll] = useState<DiceRollRecord | null>(null);
  const [recentDiceRollsByThread, setRecentDiceRollsByThread] = useState<Record<string, DiceRollRecord[]>>({});
  const continuingDiceRef = useRef(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authTokenDraft, setAuthTokenDraft] = useState('');
  const [tabStandbyReason, setTabStandbyReason] = useState<null | 'duplicate' | 'taken-over'>(null);
  const tabStandbyRef = useRef(false);
  useLayoutEffect(() => {
    tabStandbyRef.current = tabStandbyReason !== null;
  }, [tabStandbyReason]);
  const activeLeaseRef = useRef<ActiveTabLease | null>(null);
  const activationInFlightRef = useRef<Promise<void> | null>(null);
  const pendingReleaseRef = useRef<Promise<void> | null>(null);
  const takeoverTimerRef = useRef<number | null>(null);
  const takingOverRef = useRef(false);

  const oocAbortRef = useRef<AbortController | null>(null);
  const oocRunIdRef = useRef(0);
  const activeOocBufferRef = useRef<{
    threadId: string;
    messageId: string;
    slotRunId: number;
    accumulated: string;
  } | null>(null);
  const persistTimerRef = useRef<number | null>(null);

  const activeLayoutPreset = useMemo(
    () => findMatchingCssPresetMeta(store.settings.customCss || ''),
    [store.settings.customCss]
  );

  useEffect(() => {
    const isLight = isLightTheme(store.settings.theme, store.settings.customCss);
    document.documentElement.classList.toggle('dark', !isLight);
    document.documentElement.dataset.theme = store.settings.theme;
    document.documentElement.dataset.layout = activeLayoutPreset?.id ?? 'custom';
    applyExperienceToDocument(document.documentElement, store.settings);
    applyShellToDocument(document.documentElement, store.settings);
    let themeColor = '#0b0a0c';
    if (store.settings.theme === 'layout-default') {
      themeColor = activeLayoutPreset?.defaultPalette.swatches[0] ?? '#0b0a0c';
    } else if (store.settings.theme === 'layout-default-light') {
      themeColor =
        activeLayoutPreset?.lightPalette?.swatches[0] ??
        (activeLayoutPreset?.defaultPalette.isLight
          ? activeLayoutPreset.defaultPalette.swatches[0]
          : '#f6f3ee');
    } else {
      const matchedOpt = THEME_OPTIONS.find((t) => t.id === store.settings.theme);
      themeColor = matchedOpt?.swatches[0] ?? '#0b0a0c';
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', themeColor);
    }
  }, [
    store.settings.theme,
    store.settings.customCss,
    store.settings.customCssDisabled,
    store.settings.shellId,
    store.settings.shellPrefs,
    store.settings.experiencePresetId,
    store.settings.experienceConfig,
    activeLayoutPreset,
  ]);

  useEffect(() => {
    const styleId = 'stable-user-custom-css';
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = store.settings.customCssDisabled
      ? ''
      : sanitizeCustomCssForPrivacy(
          store.settings.customCss || '',
          store.settings.forbidExternalMedia
        );
  }, [store.settings.customCss, store.settings.customCssDisabled, store.settings.forbidExternalMedia]);

  useEffect(() => {
    void ensureAssetUrlsForFonts(store.settings.customFonts);
    const styleId = 'stable-custom-fonts';
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = buildCustomFontsCss(store.settings.customFonts, resolveAssetUrl);
  }, [store.settings.customFonts, assetCacheVersion]);

  useEffect(() => {
    const shouldCache = Boolean(
      store.settings.cacheExternalImagesOffline && !store.settings.forbidExternalMedia
    );
    void syncOfflineMediaCacheSetting(shouldCache);
  }, [store.settings.cacheExternalImagesOffline, store.settings.forbidExternalMedia]);

  const notify = useCallback((msg: string, undoAction?: { label: string; onUndo: () => void }) => {
    showToast(msg, undoAction);
  }, []);

  useEffect(() => {
    setStorageErrorHandler((message) => {
      notify(message);
    });
    const handleAuthRequired = () => {
      setAuthModalOpen(true);
    };
    window.addEventListener('stable:auth-required', handleAuthRequired);
    return () => {
      setStorageErrorHandler(null);
      window.removeEventListener('stable:auth-required', handleAuthRequired);
      if (persistTimerRef.current) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
    };
  }, [notify]);

  // Global Ctrl+K / Cmd+K Command Palette shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (tabStandbyRef.current) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Auto-leave Extras tab if user disables it in Settings
  useEffect(() => {
    if (!store.settings.showExtrasTab && activeTab === 'extras') {
      setActiveTab('settings');
    }
  }, [store.settings.showExtrasTab, activeTab]);

  // Hydrate full workspace from IndexedDB (never overwrite existing IDB on read error)
  const latestStoreRef = useRef(store);
  useLayoutEffect(() => {
    latestStoreRef.current = store;
  }, [store]);

  const updateThread = useCallback(
    (threadId: string, updater: (t: ChatThread) => ChatThread) => {
      storeMutationVersionRef.current += 1;
      const next = workspaceStore.updateThread(threadId, updater);
      latestStoreRef.current = next;
    },
    [workspaceStore]
  );

  const releaseActiveLeaseTracked = useCallback((lease: ActiveTabLease | null): Promise<void> => {
    if (!lease) return pendingReleaseRef.current ?? Promise.resolve();
    const releasePromise = lease.release().catch(() => {});
    const combined = (pendingReleaseRef.current ?? Promise.resolve()).then(() => releasePromise);
    pendingReleaseRef.current = combined;
    void combined.finally(() => {
      if (pendingReleaseRef.current === combined) {
        pendingReleaseRef.current = null;
      }
    });
    return combined;
  }, []);

  const clearTakeoverTimer = useCallback(() => {
    if (takeoverTimerRef.current !== null) {
      window.clearTimeout(takeoverTimerRef.current);
      takeoverTimerRef.current = null;
    }
  }, []);

  const activateTabSession = useCallback(
    async (isCancelled?: () => boolean): Promise<void> => {
      // Deduplicate concurrent calls so a double-click, timer, or StrictMode remount
      // never races against this very tab's own exclusive Web Lock lease.
      if (activationInFlightRef.current) {
        return activationInFlightRef.current;
      }
      if (activeLeaseRef.current?.acquired) {
        clearTakeoverTimer();
        takingOverRef.current = false;
        tabStandbyRef.current = false;
        setTabStandbyReason(null);
        return;
      }

      const run = (async () => {
        if (pendingReleaseRef.current) {
          await pendingReleaseRef.current;
        }
        if (isCancelled?.() || activeLeaseRef.current?.acquired) {
          if (activeLeaseRef.current?.acquired) {
            clearTakeoverTimer();
            takingOverRef.current = false;
            tabStandbyRef.current = false;
            setTabStandbyReason(null);
          }
          return;
        }

        const lease = await acquireActiveTabLease();
        if (isCancelled?.()) {
          await releaseActiveLeaseTracked(lease);
          return;
        }
        if (!lease.acquired) {
          // Only enter duplicate standby if this tab still does not own a lease
          if (!activeLeaseRef.current?.acquired) {
            setTabStandbyReason((prev) => prev ?? 'duplicate');
          }
          if (!idbHydratedRef.current) {
            const ro = await hydrateStoreFromIndexedDB({ lazy: true, readOnly: true });
            if (isCancelled?.() || activeLeaseRef.current?.acquired) return;
            if (ro.source === 'indexeddb' || ro.source === 'migrated-localstorage') {
              workspaceStore.replaceStateClean(ro.state);
            }
            setIdbReady(true);
          }
          return;
        }

        clearTakeoverTimer();
        activeLeaseRef.current = lease;
        takingOverRef.current = false;
        tabStandbyRef.current = false;
        setTabStandbyReason(null);

        const result = await hydrateStoreFromIndexedDB({ lazy: true });
        if (isCancelled?.() || activeLeaseRef.current !== lease || tabStandbyRef.current) {
          if (activeLeaseRef.current === lease) {
            activeLeaseRef.current = null;
            await releaseActiveLeaseTracked(lease);
          }
          return;
        }
        idbHydratedRef.current = true;
        if (result.source === 'error') {
          idbReadFailedRef.current = true;
          notify(
            result.errorMessage ||
              (result.corrupt
                ? 'Stored data appeared unreadable — started safely without overwriting it.'
                : 'IndexedDB could not be opened — changes will not be saved this session.')
          );
          setIdbReady(true);
          return;
        }

        idbReadFailedRef.current = false;
        if (result.warnings && result.warnings.length > 0) {
          notify(
            result.warnings.length === 1
              ? result.warnings[0]
              : `${result.warnings[0]} (+${result.warnings.length - 1} more storage warning(s))`
          );
        }
        void ensureAssetUrlsForFonts(result.state.settings.customFonts);

        let nextState = result.state;
        if (result.source === 'indexeddb' || result.source === 'migrated-localstorage') {
          try {
            const migrated = await migrateInlineMediaToAssets(result.state);
            if (
              !isCancelled?.() &&
              activeLeaseRef.current === lease &&
              !tabStandbyRef.current &&
              migrated.migratedCount > 0
            ) {
              nextState = migrated.state;
            }
          } catch {
            // Keep original inline data if migration hits quota
          }
        }

        if (isCancelled?.() || activeLeaseRef.current !== lease || tabStandbyRef.current) return;
        if (
          result.source === 'indexeddb' ||
          result.source === 'migrated-localstorage' ||
          result.source === 'initial'
        ) {
          workspaceStore.replaceStateClean(nextState);
          if (nextState !== result.state && !tabStandbyRef.current) {
            void persistStoreState(nextState);
          }
        }
        setIdbReady(true);
      })();

      activationInFlightRef.current = run;
      try {
        await run;
      } finally {
        if (activationInFlightRef.current === run) {
          activationInFlightRef.current = null;
        }
      }
    },
    [clearTakeoverTimer, notify, releaseActiveLeaseTracked]
  );

  useEffect(() => {
    let cancelled = false;
    void activateTabSession(() => cancelled);
    return () => {
      cancelled = true;
      clearTakeoverTimer();
      const lease = activeLeaseRef.current;
      activeLeaseRef.current = null;
      if (lease) {
        void releaseActiveLeaseTracked(lease);
      }
    };
  }, [activateTabSession, clearTakeoverTimer, releaseActiveLeaseTracked]);

  useEffect(() => {
    const unsubDb = subscribeDbEvents((ev) => {
      if (ev.type === 'DATA_IMPORTED') {
        notify('Another tab restored a backup — reload this tab to stay in sync.');
      } else if (ev.type === 'DATA_CLEARED') {
        notify('Another tab reset workspace data — reload this tab to stay in sync.');
      }
    });
    const unsubControl = subscribeTabControlEvents((ev) => {
      if (ev.type === 'TAKEOVER_REQUEST' && activeLeaseRef.current?.acquired) {
        tabStandbyRef.current = true;
        takingOverRef.current = false;
        clearTakeoverTimer();
        setTabStandbyReason('taken-over');
        setPaletteOpen(false);
        try {
          flushActivePartial();
        } catch {
          // Ensure tab takeover continues cleanly even if partial flush fails
        }
        abortRef.current?.abort();
        if (activeOocBufferRef.current) {
          const buf = activeOocBufferRef.current;
          activeOocBufferRef.current = null;
          streamBufferStore.clear(buf.messageId, buf.slotRunId);
          const partial = buf.accumulated.trim();
          updateThread(buf.threadId, (t) =>
            partial ? updateActiveSwipeText(t, buf.messageId, partial, false) : deleteMessage(t, buf.messageId)
          );
        }
        oocAbortRef.current?.abort();
        oocAbortRef.current = null;
        oocRunIdRef.current += 1;
        setIsOocStreaming(false);
        setActiveOocStreamingMessageId(null);
        setActiveOocStreamingThreadId(null);
        if (persistTimerRef.current) {
          window.clearTimeout(persistTimerRef.current);
          persistTimerRef.current = null;
        }
        const leaseToRelease = activeLeaseRef.current;
        activeLeaseRef.current = null;
        void (async () => {
          if (idbHydratedRef.current && !idbReadFailedRef.current) {
            await persistStoreState(latestStoreRef.current).catch(() => {});
          }
          await releaseActiveLeaseTracked(leaseToRelease);
          broadcastTabControlEvent('ACTIVE_TAB_RELEASED');
        })();
      } else if (ev.type === 'ACTIVE_TAB_RELEASED' && takingOverRef.current) {
        clearTakeoverTimer();
        void activateTabSession();
      }
    });
    return () => {
      unsubDb();
      unsubControl();
    };
  }, [abortRef, activateTabSession, clearTakeoverTimer, flushActivePartial, notify, releaseActiveLeaseTracked, updateThread]);

  // Debounced background GC for orphaned binary assets after deletions (minAge 60s)
  const gcTimerRef = useRef<number | null>(null);
  const scheduleBackgroundAssetGc = useCallback(() => {
    if (tabStandbyRef.current) return;
    if (gcTimerRef.current) window.clearTimeout(gcTimerRef.current);
    gcTimerRef.current = window.setTimeout(() => {
      gcTimerRef.current = null;
      if (tabStandbyRef.current) return;
      void (async () => {
        if (hasPartiallyRecoveredThreads()) {
          // Abort GC rather than deleting assets that may belong to a missing or corrupt page
          return;
        }
        const snapshot = latestStoreRef.current;
        const refs = collectReferencedAssetIds(snapshot);
        const summaryOnlyIds = (snapshot.threads ?? [])
          .filter((t) => Boolean(t && t._summaryOnly))
          .map((t) => t.id);
        if (summaryOnlyIds.length > 0) {
          const idbRefs = await idbScanThreadAssetRefs(summaryOnlyIds);
          if (idbRefs === null) {
            // Abort GC rather than deleting assets referenced by an unreadable thread
            return;
          }
          for (const ref of idbRefs) refs.add(ref);
        }
        if (tabStandbyRef.current) return;
        await garbageCollectUnusedAssets(refs, 60_000);
      })().catch(() => {});
    }, 5000);
  }, []);

  useEffect(() => {
    return () => {
      if (gcTimerRef.current) {
        window.clearTimeout(gcTimerRef.current);
        gcTimerRef.current = null;
      }
    };
  }, []);

  // On-demand lazy thread hydrators (deduplicated per threadId)
  const hydratingThreadsRef = useRef<Map<string, Promise<ChatThread | null>>>(new Map());

  const ensureThreadHydrated = useCallback(
    async (threadId: string): Promise<ChatThread | null> => {
      if (!threadId) return null;
      const current = latestStoreRef.current;
      const existing = current.threads.find((t) => t.id === threadId);
      if (!existing) return null;
      if (!existing._summaryOnly) return existing;

      const inFlight = hydratingThreadsRef.current.get(threadId);
      if (inFlight) return inFlight;

      const promise = (async () => {
        try {
          const full = await idbGetThread(threadId, { onWarning: notify });
          if (!full) return null;
          const latest = latestStoreRef.current;
          const latestIdx = latest.threads.findIndex((t) => t.id === threadId);
          if (latestIdx !== -1 && latest.threads[latestIdx]._summaryOnly) {
            markThreadHydratedInCache(full, latest);
          }
          workspaceStore.setState((prev) => {
            const idx = prev.threads.findIndex((t) => t.id === threadId);
            if (idx === -1 || !prev.threads[idx]._summaryOnly) return prev;
            const nextThreads = [...prev.threads];
            nextThreads[idx] = full;
            return { ...prev, threads: nextThreads };
          });
          return full;
        } catch {
          // Leave stub untouched on read error
          return null;
        } finally {
          hydratingThreadsRef.current.delete(threadId);
        }
      })();

      hydratingThreadsRef.current.set(threadId, promise);
      return promise;
    },
    [notify]
  );

  const ensureThreadsHydrated = useCallback(async (ids: string[]) => {
    const current = latestStoreRef.current;
    const missing = ids.filter((id) => {
      const t = current.threads.find((item) => item.id === id);
      return Boolean(t && t._summaryOnly);
    });
    if (missing.length === 0) return;
    try {
      const batch = await idbGetThreadsBatch(missing);
      if (batch.size === 0) return;
      const latest = latestStoreRef.current;
      for (const t of latest.threads) {
        if (!t._summaryOnly) continue;
        const full = batch.get(t.id);
        if (full) markThreadHydratedInCache(full, latest);
      }
      workspaceStore.setState((prev) => {
        let changed = false;
        const nextThreads = prev.threads.map((t) => {
          if (!t._summaryOnly) return t;
          const full = batch.get(t.id);
          if (!full) return t;
          changed = true;
          return full;
        });
        return changed ? { ...prev, threads: nextThreads } : prev;
      });
    } catch {
      // Leave stubs untouched on read error
    }
  }, []);

  const flushPersist = useCallback(() => {
    if (persistTimerRef.current) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    if (!idbHydratedRef.current || idbReadFailedRef.current || tabStandbyRef.current) return;
    const hints = workspaceStore.consumeDirtySnapshot();
    void persistStoreState(workspaceStore.getState(), hints);
  }, [workspaceStore]);

  useEffect(() => {
    if (!idbHydratedRef.current || idbReadFailedRef.current || tabStandbyRef.current) return;
    // Throttle IndexedDB writes heavily while streaming so tokens never stall the main thread
    const delay = isStreamingRef.current ? 2500 : 300;
    if (isStreamingRef.current && persistTimerRef.current !== null) return;
    if (persistTimerRef.current) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      if (idbHydratedRef.current && !idbReadFailedRef.current && !tabStandbyRef.current) {
        const hints = workspaceStore.consumeDirtySnapshot();
        void persistStoreState(workspaceStore.getState(), hints);
      }
    }, delay);
  }, [store, workspaceStore]);

  // Flush immediately once streaming ends
  useEffect(() => {
    if (!isStreaming && idbHydratedRef.current && !idbReadFailedRef.current && !tabStandbyRef.current) {
      flushPersist();
    }
  }, [isStreaming, flushPersist]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') flushPersist();
    };
    const handlePageHide = (ev: PageTransitionEvent) => {
      flushPersist();
      // Drain any pending write, then close IDB so reloads & mobile bfcache never leave open connections blocking the next load
      void whenPersistIdle().finally(() => {
        closeSableDB();
        if (ev.persisted && activeLeaseRef.current) {
          const lease = activeLeaseRef.current;
          activeLeaseRef.current = null;
          void releaseActiveLeaseTracked(lease);
        }
      });
    };
    const handlePageShow = (ev: PageTransitionEvent) => {
      if (ev.persisted) {
        void activateTabSession();
      }
    };
    window.addEventListener('beforeunload', flushPersist);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('beforeunload', flushPersist);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      document.removeEventListener('visibilitychange', handleVisibility);
      flushPersist();
      void whenPersistIdle().finally(() => {
        closeSableDB();
      });
    };
  }, [activateTabSession, flushPersist, releaseActiveLeaseTracked]);

  const handleSelectTheme = (nextTheme: ThemeId, confirm = true) => {
    setStore((prev) => {
      const css = prev.settings.customCss;
      const prevDefaults = getThemeProseDefaults(prev.settings.theme, css);
      const nextDefaults = getThemeProseDefaults(nextTheme, css);
      const crossingBrightness =
        isLightTheme(prev.settings.theme, css) !== isLightTheme(nextTheme, css);

      const s = prev.settings;
      const remapIfDefault = (currentVal: string, prevDef: string, nextDef: string) => {
        if (!crossingBrightness) return currentVal;
        return currentVal.toLowerCase() === prevDef.toLowerCase() ? nextDef : currentVal;
      };

      return {
        ...prev,
        settings: {
          ...s,
          theme: nextTheme,
          hasChosenTheme: confirm ? true : s.hasChosenTheme,
          quoteColor: remapIfDefault(s.quoteColor, prevDefaults.quoteColor, nextDefaults.quoteColor),
          actionColor: remapIfDefault(
            s.actionColor,
            prevDefaults.actionColor,
            nextDefaults.actionColor
          ),
          boldColor: remapIfDefault(s.boldColor, prevDefaults.boldColor, nextDefaults.boldColor),
          proseColor: remapIfDefault(s.proseColor, prevDefaults.proseColor, nextDefaults.proseColor),
          codeColor: remapIfDefault(s.codeColor, prevDefaults.codeColor, nextDefaults.codeColor),
        },
      };
    });
  };

  const activeCharacter = useMemo(
    () =>
      store.characters.find((c) => c.id === store.activeCharacterId) ?? store.characters[0],
    [store.characters, store.activeCharacterId]
  );

  const defaultPersonaId = store.defaultPersonaId || store.personas[0]?.id || '';

  const activePersona = useMemo(
    () =>
      store.personas.find((p) => p.id === store.activePersonaId) ??
      store.personas.find((p) => p.id === defaultPersonaId) ??
      store.personas[0] ??
      FALLBACK_PERSONA,
    [store.personas, store.activePersonaId, defaultPersonaId]
  );

  const activePreset = useMemo(
    () => store.presets.find((p) => p.id === store.activePresetId) ?? store.presets[0],
    [store.presets, store.activePresetId]
  );

  const activeThread = useMemo(() => {
    if (!activeCharacter) return undefined;
    return (
      store.threads.find((t) => t.id === store.activeThreadId) ??
      store.threads.find((t) => t.characterId === activeCharacter.id) ??
      store.threads[0]
    );
  }, [store.threads, store.activeThreadId, activeCharacter]);

  const activeChatPersona = useMemo(
    () =>
      (activeThread?.personaId ? store.personas.find((p) => p.id === activeThread.personaId) : undefined) ??
      store.personas.find((p) => p.id === defaultPersonaId) ??
      activePersona,
    [store.personas, activeThread?.personaId, defaultPersonaId, activePersona]
  );

  const characterThreads = useMemo(
    () =>
      activeCharacter
        ? store.threads.filter(
            (t) =>
              t.characterId === activeCharacter.id ||
              (t.isGroup && t.groupMemberIds?.includes(activeCharacter.id))
          )
        : [],
    [store.threads, activeCharacter]
  );

  const resolveLorebooksForThread = useCallback(
    (
      currentStore: SableStoreState,
      thread: ChatThread | undefined,
      persona: UserPersona,
      character: CharacterCard | undefined
    ) =>
      resolveThreadLorebooks({
        mode: thread?.lorebookMode,
        character,
        persona,
        characters: currentStore.characters,
        standaloneBooks: currentStore.standaloneBooks,
        activeGlobalBookIds: currentStore.activeGlobalBookIds,
        globalBook: currentStore.globalBook,
        chatLorebookIds: thread?.chatLorebookIds,
      }),
    []
  );

  // Freeze inspector prompt & lore derivations while streaming so delta tokens don't trigger scans
  const settledThreadRef = useRef(activeThread);
  if (!isStreaming || settledThreadRef.current?.id !== activeThread?.id) {
    settledThreadRef.current = activeThread;
  }
  const threadForInspector = isStreaming ? settledThreadRef.current : activeThread;

  const activeResolvedLore = useMemo(
    () =>
      resolveThreadLorebooks({
        mode: threadForInspector?.lorebookMode,
        character: activeCharacter,
        persona: activeChatPersona,
        characters: store.characters,
        standaloneBooks: store.standaloneBooks,
        activeGlobalBookIds: store.activeGlobalBookIds,
        globalBook: store.globalBook,
        chatLorebookIds: threadForInspector?.chatLorebookIds,
      }),
    [
      threadForInspector?.lorebookMode,
      threadForInspector?.chatLorebookIds,
      activeCharacter,
      activeChatPersona,
      store.characters,
      store.standaloneBooks,
      store.activeGlobalBookIds,
      store.globalBook,
    ]
  );
  const activeStandaloneBooks = activeResolvedLore.extraBooks;

  const activeGroupMembers = useMemo(() => {
    if (!threadForInspector?.isGroup || !threadForInspector.groupMemberIds?.length) return undefined;
    return threadForInspector.groupMemberIds
      .map((id) => store.characters.find((c) => c.id === id))
      .filter((c): c is CharacterCard => Boolean(c));
  }, [threadForInspector, store.characters]);

  const effectiveActiveCharacter = useMemo(
    () => (activeCharacter ? resolveEffectiveCharacter(activeCharacter, threadForInspector) : undefined),
    [activeCharacter, threadForInspector]
  );

  const messageSigCacheRef = useRef(
    new WeakMap<
      ChatMessage,
      {
        role: string;
        activeSwipeIndex: number;
        ooc: boolean;
        oocPersist: boolean;
        speakerName: string;
        text: string;
        reasoning: string;
        sig: string;
      }
    >()
  );

  const promptMessagesSignature = useMemo(() => {
    const msgs = threadForInspector?.messages ?? [];
    const cache = messageSigCacheRef.current;
    return msgs
      .map((m) => {
        const text = m.swipes[m.activeSwipeIndex] ?? '';
        const reasoning = m.swipesReasoning?.[m.activeSwipeIndex] ?? '';
        const ooc = Boolean(m.ooc);
        const oocPersist = Boolean(m.oocPersist);
        const speakerName = m.speakerName ?? '';
        const cached = cache.get(m);
        if (
          cached &&
          cached.role === m.role &&
          cached.activeSwipeIndex === m.activeSwipeIndex &&
          cached.ooc === ooc &&
          cached.oocPersist === oocPersist &&
          cached.speakerName === speakerName &&
          cached.text === text &&
          cached.reasoning === reasoning
        ) {
          return cached.sig;
        }
        const sig = `${m.id}:${m.role}:${m.activeSwipeIndex}:${ooc ? 1 : 0}:${oocPersist ? 1 : 0}:${speakerName}:${text.length}:${fnv1a32(text).toString(36)}:${reasoning.length}:${fnv1a32(reasoning).toString(36)}`;
        cache.set(m, {
          role: m.role,
          activeSwipeIndex: m.activeSwipeIndex,
          ooc,
          oocPersist,
          speakerName,
          text,
          reasoning,
          sig,
        });
        return sig;
      })
      .join('|');
  }, [threadForInspector?.messages]);

  const inspectorMessagesRef = useRef<ChatMessage[]>(threadForInspector?.messages ?? []);
  inspectorMessagesRef.current = threadForInspector?.messages ?? [];
  const prevCacheMetricsRef = useRef<{ threadId: string; metrics: PromptCacheMetrics } | null>(null);

  const totalLoreEntryCount = useMemo(() => {
    let count = activeResolvedLore.globalBook?.entries?.length ?? 0;
    for (const b of activeStandaloneBooks) count += b.entries?.length ?? 0;
    if (activeResolvedLore.includeCharacterBook) {
      count += effectiveActiveCharacter?.character_book?.entries?.length ?? 0;
    }
    return count;
  }, [activeResolvedLore.globalBook, activeResolvedLore.includeCharacterBook, activeStandaloneBooks, effectiveActiveCharacter?.character_book]);

  const isHeavyPromptPreview =
    (threadForInspector?.messages?.length ?? 0) >= 16 || totalLoreEntryCount >= 20;

  const activeModelKey =
    store.backendConfig.activeBackend === 'gemini'
      ? store.backendConfig.geminiModel
      : store.backendConfig.activeBackend === 'anthropic'
        ? store.backendConfig.anthropic?.model || 'claude-sonnet-5-6'
        : store.backendConfig.activeBackend === 'llamacpp'
          ? store.backendConfig.llamaCpp.model
          : store.backendConfig.openaiCompat.model;

  const activeCalibrationMultiplier = useMemo(
    () => getModelCalibrationMultiplier(activeModelKey),
    [activeModelKey, calibrationVersion]
  );

  const effectiveTackRoom = useMemo(
    () =>
      resolveEffectiveTackRoomSettings(
        store.settings.tackRoom,
        effectiveActiveCharacter?.tackRoomPin
      ),
    [store.settings.tackRoom, effectiveActiveCharacter?.tackRoomPin]
  );

  const tackRoomRuntime = useMemo(
    () => compileTackRoomRuntime(effectiveTackRoom),
    [effectiveTackRoom]
  );

  const activeTackRoomHints = useMemo(() => {
    const baseHints = getActiveTackRoomPromptHints(effectiveTackRoom);
    if (!tackRoomRuntime.active || tackRoomRuntime.promptRules.length === 0) {
      return baseHints;
    }
    const msgs = inspectorMessagesRef.current;
    const hookOut = evaluateTackRoomHooks({
      runtime: { ...tackRoomRuntime, scripts: [] },
      messages: msgs
        .filter((m) => m.role === 'user' || m.role === 'assistant' || m.role === 'system')
        .map((m) => ({
          role: m.role as 'user' | 'assistant' | 'system',
          content: getActiveMessageText(m),
        })),
      characterName: effectiveActiveCharacter?.name ?? '',
      characterDescription: effectiveActiveCharacter?.description,
      characterPersonality: effectiveActiveCharacter?.personality,
      characterScenario: effectiveActiveCharacter?.scenario,
      chatVariables: threadForInspector?.chatVariables,
    });
    return [baseHints, hookOut.systemAppend, hookOut.scenarioAppend, hookOut.personalityAppend]
      .map((s) => s.trim())
      .filter(Boolean)
      .join('\n\n');
  }, [
    effectiveTackRoom,
    tackRoomRuntime,
    effectiveActiveCharacter,
    threadForInspector?.chatVariables,
    promptMessagesSignature,
  ]);

  const effectiveRegexRules = useMemo(
    () => mergeRegexRules(store.settings.regexRules, effectiveTackRoom),
    [store.settings.regexRules, effectiveTackRoom]
  );

  const promptBuildParams = useMemo(() => {
    if (!effectiveActiveCharacter || (!chatOpen && activeTab !== 'lorebooks')) return null;
    const previousCacheMetrics =
      threadForInspector?.id && prevCacheMetricsRef.current?.threadId === threadForInspector.id
        ? prevCacheMetricsRef.current.metrics
        : undefined;
    return {
      character: effectiveActiveCharacter,
      persona: activeChatPersona,
      preset: activePreset,
      globalBook: activeResolvedLore.globalBook,
      extraBooks: activeStandaloneBooks,
      includeCharacterBook: activeResolvedLore.includeCharacterBook,
      globalLoreSettings: store.globalLoreSettings,
      messages: inspectorMessagesRef.current,
      reasoning: store.backendConfig.reasoning,
      promptManager: store.backendConfig.promptManager,
      contextTemplate: store.backendConfig.contextTemplate,
      regexRules: effectiveRegexRules,
      authorNoteOverride: threadForInspector?.authorNoteOverride,
      memorySummary: threadForInspector?.memorySummary,
      stateTracker: threadForInspector?.stateTracker,
      sceneDigests: threadForInspector?.sceneDigests,
      memoryRecallMode: store.settings.memoryRecallMode ?? 'hybrid',
      memoryRecallTopK: store.settings.memoryRecallTopK ?? 4,
      memoryRecallBudget: store.settings.memoryRecallBudget ?? 320,
      pendingGuide: threadForInspector?.pendingGuide,
      tackRoomHints: activeTackRoomHints || undefined,
      groupMembers: activeGroupMembers,
      preferCharPrompt: store.settings.preferCharPrompt,
      preferCharInstructions: store.settings.preferCharInstructions,
      stripSpeakerPrefix: store.settings.stripSpeakerPrefix !== false,
      kvCacheLayout: store.settings.kvCacheLayout !== false,
      kvCacheAnchorTurns: store.settings.kvCacheAnchorTurns ?? 2,
      kvCacheStrideTurns: store.settings.kvCacheStrideTurns ?? 8,
      previousCacheMetrics,
      chatVariables: threadForInspector?.chatVariables,
      modelKey: activeModelKey,
      calibrationMultiplier: activeCalibrationMultiplier,
    };
  }, [
    chatOpen,
    activeTab,
    effectiveActiveCharacter,
    activeChatPersona,
    activePreset,
    activeStandaloneBooks,
    activeResolvedLore.globalBook,
    activeResolvedLore.includeCharacterBook,
    store.globalLoreSettings,
    promptMessagesSignature,
    threadForInspector?.id,
    threadForInspector?.authorNoteOverride,
    threadForInspector?.memorySummary,
    threadForInspector?.stateTracker,
    threadForInspector?.sceneDigests,
    threadForInspector?.pendingGuide,
    threadForInspector?.chatVariables,
    activeTackRoomHints,
    activeGroupMembers,
    store.backendConfig.reasoning,
    store.backendConfig.promptManager,
    store.backendConfig.contextTemplate,
    effectiveRegexRules,
    store.settings.preferCharPrompt,
    store.settings.preferCharInstructions,
    store.settings.stripSpeakerPrefix,
    store.settings.kvCacheLayout,
    store.settings.kvCacheAnchorTurns,
    store.settings.kvCacheStrideTurns,
    store.settings.memoryRecallMode,
    store.settings.memoryRecallTopK,
    store.settings.memoryRecallBudget,
    activeModelKey,
    activeCalibrationMultiplier,
  ]);

  const [workerAssembledPreview, setWorkerAssembledPreview] = useState<{
    threadId: string;
    prompt: ReturnType<typeof assemblePrompt>;
  } | null>(null);
  const lastAssembledRef = useRef<{
    threadId: string;
    prompt: ReturnType<typeof assemblePrompt>;
  } | null>(null);

  const syncAssembledPrompt = useMemo(() => {
    if (!promptBuildParams) {
      return {
        systemInstruction: '',
        messages: [],
        sections: [],
        triggeredLore: [],
        totalTokens: 0,
      };
    }
    const tid = threadForInspector?.id ?? '';
    if (isHeavyPromptPreview) {
      // Worker-first on heavy threads even during thread switch so first paint never stalls.
      if (workerAssembledPreview?.threadId === tid) return workerAssembledPreview.prompt;
      if (lastAssembledRef.current?.threadId === tid) return lastAssembledRef.current.prompt;
      return {
        systemInstruction: '',
        messages: [],
        sections: [],
        triggeredLore: [],
        totalTokens: 0,
      };
    }
    return assemblePrompt(promptBuildParams);
  }, [promptBuildParams, isHeavyPromptPreview, threadForInspector?.id, workerAssembledPreview]);

  useEffect(() => {
    if (!promptBuildParams || !isHeavyPromptPreview) return;
    const tid = threadForInspector?.id ?? '';
    const isThreadSwitch = lastAssembledRef.current?.threadId !== tid;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void workerAssemblePromptPreview(promptBuildParams).then((res) => {
        if (cancelled || res.stale || !res.prompt) return;
        lastAssembledRef.current = { threadId: tid, prompt: res.prompt };
        setWorkerAssembledPreview({ threadId: tid, prompt: res.prompt });
      });
    }, isThreadSwitch ? 0 : 90);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [promptBuildParams, isHeavyPromptPreview, threadForInspector?.id]);

  const assembledPrompt = syncAssembledPrompt;

  useEffect(() => {
    if (threadForInspector?.id) {
      lastAssembledRef.current = { threadId: threadForInspector.id, prompt: assembledPrompt };
      if (assembledPrompt.cacheMetrics) {
        prevCacheMetricsRef.current = {
          threadId: threadForInspector.id,
          metrics: assembledPrompt.cacheMetrics,
        };
      }
    }
  }, [threadForInspector?.id, assembledPrompt]);

  const requireHydratedThread = useCallback(
    async (threadId: string, actionLabel = 'modify this chat'): Promise<ChatThread | null> => {
      const existing = latestStoreRef.current.threads.find((t) => t.id === threadId);
      if (!existing) return null;
      if (!existing._summaryOnly) return existing;
      const hydrated = await ensureThreadHydrated(threadId);
      if (!hydrated || hydrated._summaryOnly) {
        notify(`Still loading chat history — try again to ${actionLabel}.`);
        return null;
      }
      return hydrated;
    },
    [ensureThreadHydrated, notify]
  );

  const activeThreadIdRef = useRef(activeThread?.id ?? '');
  useLayoutEffect(() => {
    activeThreadIdRef.current = activeThread?.id ?? '';
  }, [activeThread?.id]);

  const handleOpenThread = (threadId: string) => {
    const target = workspaceStore.getThreadById(threadId);
    if (!target) return;
    if (target._summaryOnly) {
      void ensureThreadHydrated(threadId);
    }
    storeMutationVersionRef.current += 1;
    workspaceStore.selectActiveThread(target.id, target.characterId);
    setStreamError(null);
    setActiveTab('characters');
    setChatOpen(true);
  };

  const handleOpenOrCreateForChar = (charId: string) => {
    const existing = store.threads
      .filter((t) => t.characterId === charId)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];

    if (existing) {
      handleOpenThread(existing.id);
      return;
    }

    const char = store.characters.find((c) => c.id === charId);
    if (!char) return;
    const fresh: ChatThread = {
      id: makeId('chat'),
      characterId: char.id,
      personaId: defaultPersonaId || activePersona.id,
      branchName: 'Main Story',
      messages: [createMessage('assistant', char.first_mes, char.alternate_greetings)],
      updatedAt: Date.now(),
    };
    setStore((prev) => ({
      ...prev,
      threads: [fresh, ...prev.threads],
      activeCharacterId: char.id,
      activeThreadId: fresh.id,
    }));
    setStreamError(null);
    setActiveTab('characters');
    setChatOpen(true);
  };

  const handleCreateNewChat = (charId: string, customName?: string) => {
    const char = store.characters.find((c) => c.id === charId);
    if (!char) return;
    let maxNum = 0;
    for (const t of store.threads) {
      if (t.characterId !== charId) continue;
      const m = t.branchName.match(/^Story #(\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number.parseInt(m[1], 10));
    }
    const count = Math.max(maxNum, store.threads.filter((t) => t.characterId === charId).length) + 1;
    const branchName = customName?.trim() || `Story #${count}`;
    const fresh: ChatThread = {
      id: makeId('chat'),
      characterId: char.id,
      personaId: defaultPersonaId || activePersona.id,
      branchName,
      messages: [createMessage('assistant', char.first_mes, char.alternate_greetings)],
      updatedAt: Date.now(),
    };
    setStore((prev) => ({
      ...prev,
      threads: [fresh, ...prev.threads],
      activeCharacterId: char.id,
      activeThreadId: fresh.id,
    }));
    setStreamError(null);
    setActiveTab('characters');
    setChatOpen(true);
    notify(`Started ${fresh.branchName}`);
  };

  const handleDeleteThread = (threadId: string) => {
    clearDraftForThread(threadId);
    workerEvictThreadSlab(threadId);
    setStore((prev) => {
      const remaining = prev.threads.filter((t) => t.id !== threadId);
      const fallbackCharId = prev.activeCharacterId || '';
      const sameCharFallback = remaining.find((t) => t.characterId === fallbackCharId);
      return {
        ...prev,
        threads: remaining,
        activeThreadId:
          prev.activeThreadId === threadId
            ? (sameCharFallback?.id ?? remaining[0]?.id ?? '')
            : prev.activeThreadId,
      };
    });
    notify('Closed chat');
  };

  const handleSaveCharacterFromModal = (savedCard: CharacterCard) => {
    if (editorModal?.mode === 'create') {
      setStore((prev) => ({
        ...prev,
        characters: [savedCard, ...prev.characters],
      }));
      setEditorModal(null);
      setActiveTab('characters');
      notify(`Created ${savedCard.name}`);
      return;
    }

    setStore((prev) => ({
      ...prev,
      characters: prev.characters.map((c) => (c.id === savedCard.id ? savedCard : c)),
    }));
    setEditorModal(null);
    notify(`Saved ${savedCard.name}`);
  };

  const handleDuplicateCharacter = (source: CharacterCard) => {
    const newId = makeId('char');
    const copy: CharacterCard = {
      ...source,
      id: newId,
      name: `${source.name} (Copy)`,
      title: source.title?.trim() ? `${source.title.trim()} (Copy)` : undefined,
      tags: [...source.tags],
      alternate_greetings: [...source.alternate_greetings],
      extensions: { ...source.extensions },
      character_book: {
        ...source.character_book,
        revealed: false,
        entries: source.character_book.entries.map((entry) => ({
          ...entry,
          id: makeId('lore'),
          keys: [...entry.keys],
          secondary_keys: [...entry.secondary_keys],
          extensions: { ...entry.extensions },
        })),
        extensions: { ...source.character_book.extensions },
      },
      updatedAt: Date.now(),
    };
    setStore((prev) => {
      const idx = prev.characters.findIndex((c) => c.id === source.id);
      const next = [...prev.characters];
      if (idx === -1) {
        next.unshift(copy);
      } else {
        next.splice(idx + 1, 0, copy);
      }
      return { ...prev, characters: next };
    });
    notify(`Duplicated ${getCharacterDisplayTitle(source)}`);
  };

  const handleDeleteCharacter = (charId: string) => {
    const removedThreadIds = latestStoreRef.current.threads
      .filter((t) =>
        t.isGroup
          ? (t.groupMemberIds ?? []).filter((id) => id !== charId).length < 2
          : t.characterId === charId
      )
      .map((t) => t.id);
    setStore((prev) => {
      const remainingChars = prev.characters.filter((c) => c.id !== charId);
      const remainingThreads = prev.threads.flatMap((t) => {
        if (t.isGroup) {
          const nextMembers = (t.groupMemberIds ?? []).filter((id) => id !== charId);
          if (nextMembers.length < 2) return [];
          const nextLead = t.characterId === charId ? nextMembers[0] : t.characterId;
          return [
            {
              ...t,
              characterId: nextLead,
              groupMemberIds: nextMembers,
              groupPooledUsedIds: (t.groupPooledUsedIds ?? []).filter((id) => id !== charId),
            },
          ];
        }
        return t.characterId === charId ? [] : [t];
      });
      const nextChar = remainingChars[0];
      const nextThread = nextChar
        ? (remainingThreads.find(
            (t) =>
              t.characterId === nextChar.id ||
              (t.isGroup && t.groupMemberIds?.includes(nextChar.id))
          ) ?? remainingThreads[0])
        : undefined;
      return {
        ...prev,
        characters: remainingChars,
        threads: remainingThreads,
        activeGlobalBookIds: prev.activeGlobalBookIds.filter((id) => id !== `char:${charId}`),
        activeCharacterId: nextChar?.id ?? '',
        activeThreadId: nextThread?.id ?? '',
      };
    });
    for (const tid of removedThreadIds) {
      clearDraftForThread(tid);
      workerEvictThreadSlab(tid);
    }
    setChatOpen(false);
    scheduleBackgroundAssetGc();
    notify('Deleted character card');
  };

  const finalizeCardImports = (cards: CharacterCard[]) => {
    if (cards.length === 0) return;

    setStore((prev) => ({
      ...prev,
      characters: [...cards, ...prev.characters],
    }));
    setActiveTab('characters');
    notify(
      cards.length === 1
        ? `Imported ${cards[0].name}`
        : `Imported ${cards.length} characters`
    );
  };

  const finalizeCardImport = (imported: CharacterCard) => {
    finalizeCardImports([imported]);
  };

  const parseCardImportFile = async (file: File): Promise<CharacterCard> => {
    const preset = latestStoreRef.current.settings.mediaCompressionPreset ?? 'preserve';
    if (isStblFilename(file.name)) {
      if (file.size > 64 * 1024 * 1024) {
        throw new Error(`${file.name}: .stbl file exceeds the 64 MB safety limit.`);
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const [{ decodeCharacterStbl }, { validateSafeAssetMimeAndBytes }, { compressPngFileToBlob }] =
        await Promise.all([
          import('./core/cardV2'),
          import('./core/importValidation'),
          import('./core/media'),
        ]);
      const { card, avatarBytes, avatarMime } = await decodeCharacterStbl(bytes);
      let avatarRef = card.avatar;
      if (avatarBytes && avatarBytes.byteLength > 0) {
        const verified = validateSafeAssetMimeAndBytes(avatarMime || '', avatarBytes);
        if (!verified.ok) {
          throw new Error(`${file.name}: ${verified.error}`);
        }
        const rawBlob = new Blob([new Uint8Array(avatarBytes)], {
          type: verified.mime,
        });
        const compressedBlob = await compressPngFileToBlob(rawBlob, preset);
        avatarRef = await storeBlobAsAsset(
          compressedBlob,
          'avatar',
          compressedBlob.type || rawBlob.type
        );
      }
      return { ...card, avatar: avatarRef };
    }
    if (file.name.toLowerCase().endsWith('.png') || file.type === 'image/png') {
      if (file.size > 20 * 1024 * 1024) {
        throw new Error(`${file.name}: PNG file exceeds the 20 MB safety limit.`);
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const [{ extractCardFromPngAsync }, { compressPngFileToBlob }] = await Promise.all([
        import('./core/cardV2'),
        import('./core/media'),
      ]);
      // Validate PNG metadata chunk (incl. compressed CCv3 iTXt) & card schema before persisting any portrait blob
      const card = await extractCardFromPngAsync(bytes, '');
      const compressedBlob = await compressPngFileToBlob(file, preset);
      let avatarRef = '';
      try {
        avatarRef = await storeBlobAsAsset(
          compressedBlob,
          'avatar',
          compressedBlob.type || file.type || 'image/png'
        );
      } catch (err) {
        notify(
          `${file.name}: Imported without portrait (${err instanceof Error ? err.message : 'storage error'}).`
        );
      }
      return { ...card, avatar: avatarRef };
    }
    const text = await file.text();
    const { normalizeCardJson } = await import('./core/cardV2');
    return normalizeCardJson(JSON.parse(text));
  };

  const handleImportCardFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const readyCards: CharacterCard[] = [];
    const queuedForTags: Array<{ card: CharacterCard; selectedTags: string[] }> = [];
    const errors: string[] = [];

    const currentStore = latestStoreRef.current;
    const tagMode = currentStore.settings.importCardTags;
    const existingLibraryTags = currentStore.characters.flatMap((c) => c.tags);
    const { filterImportedTags } = await import('./core/cardV2');

    for (const file of files) {
      try {
        const imported = await parseCardImportFile(file);
        const cleanedIncoming = filterImportedTags(imported.tags, [], 'all');
        if (tagMode === 'ask' && cleanedIncoming.length > 0) {
          queuedForTags.push({
            card: { ...imported, tags: cleanedIncoming },
            selectedTags: [...cleanedIncoming],
          });
        } else {
          const resolvedTags = filterImportedTags(imported.tags, existingLibraryTags, tagMode);
          readyCards.push({ ...imported, tags: resolvedTags });
        }
      } catch (err) {
        errors.push(
          err instanceof Error ? err.message : `Failed to import ${file.name}.`
        );
      }
    }

    if (readyCards.length > 0) {
      finalizeCardImports(readyCards);
    }
    if (queuedForTags.length > 0) {
      setPendingTagImportQueue((prev) => [...prev, ...queuedForTags]);
    }
    if (errors.length > 0) {
      const summary =
        errors.length === 1
          ? errors[0]
          : `Failed to import ${errors.length} file(s): ${errors[0]}`;
      notify(summary);
    }
  };

  const handleImportCardFile = async (file: File) => {
    await handleImportCardFiles([file]);
  };

  const ensureSecretVaultUnlocked = (backendOverride?: Partial<BackendConfig>): boolean => {
    const currentStore = latestStoreRef.current;
    const effective = backendOverride
      ? { ...currentStore.backendConfig, ...backendOverride }
      : currentStore.backendConfig;
    if (getSecretVaultStatus().locked && effective.activeBackend !== 'gemini') {
      notify('Secrets vault is locked — unlock it in Connections → Secrets first.');
      return false;
    }
    return true;
  };

  const joinDiceContinuation = (prefix: string, suffix: string): string => {
    if (!prefix) return suffix;
    if (!suffix) return prefix;
    const needsSpace = !/[\s\n]$/.test(prefix) && !/^[\s.,!?;:'"’”)\]—\n]/.test(suffix);
    return needsSpace ? `${prefix} ${suffix}` : `${prefix}${suffix}`;
  };

  const recordRecentDiceRoll = useCallback((threadId: string, record: DiceRollRecord) => {
    setRecentDiceRollsByThread((prev) => {
      const existing = prev[threadId] ?? [];
      return {
        ...prev,
        [threadId]: [record, ...existing.filter((r) => r.id !== record.id)].slice(0, 15),
      };
    });
  }, []);

  const handleModelDiceTrigger = useCallback(
    (
      threadId: string,
      messageId: string,
      partialText: string,
      partialReasoning: string,
      match: DiceTriggerMatch,
      cfg: DiceRollConfig
    ) => {
      const threadNow = latestStoreRef.current.threads.find((t) => t.id === threadId);
      const targetMsg = threadNow?.messages.find((m) => m.id === messageId);
      const swipeIndex = targetMsg?.activeSwipeIndex ?? 0;
      const pending: PendingDiceRoll = {
        id: makeId('roll'),
        threadId,
        messageId,
        swipeIndex,
        expression: match.expression || cfg.defaultExpression || '1d20',
        dc: match.dc,
        label: match.label,
        advantage: cfg.allowAdvantage ? (match.advantage ?? 'normal') : 'normal',
        extraModifier: match.modifier !== undefined ? match.modifier : cfg.defaultModifier,
        partialText,
        source: 'model',
        createdAt: Date.now(),
      };
      if (partialReasoning) {
        updateThread(threadId, (t) => updateActiveSwipeReasoning(t, messageId, partialReasoning));
      }
      setPendingDiceDraft(null);
      setPendingDiceRoll(pending);
      if (cfg.mode === 'side-tray') {
        setDiceTrayOpen(true);
      } else if (cfg.mode === 'manual') {
        notify(
          pending.label
            ? `Roll check queued: ${pending.label} (${pending.expression})`
            : `Roll check queued (${pending.expression})`
        );
      }
    },
    [notify, updateThread]
  );

  const runGeneration = async (
    targetThreadId: string,
    targetAssistantMsgId: string,
    messagesSnapshot: ChatMessage[],
    speakerOverride?: CharacterCard,
    backendOverride?: Partial<BackendConfig>,
    options?: {
      isRegen?: boolean;
      continueDice?: {
        prefixText: string;
        prefixReasoning: string;
        rollRecord: DiceRollRecord;
      };
    }
  ) => {
    const isRegen = Boolean(options?.isRegen);
    const continueDice = options?.continueDice;
    const prefixText = continueDice?.prefixText ?? '';
    const prefixReasoning = continueDice?.prefixReasoning ?? '';
    const currentStore = latestStoreRef.current;
    const threadObj = currentStore.threads.find((t) => t.id === targetThreadId);
    const rawPrimaryChar =
      speakerOverride ??
      currentStore.characters.find((c) => c.id === threadObj?.characterId) ??
      activeCharacter;
    if (!rawPrimaryChar) return;
    const primaryChar = resolveEffectiveCharacter(rawPrimaryChar, threadObj);

    const effectiveBackend: BackendConfig = backendOverride
      ? { ...currentStore.backendConfig, ...backendOverride }
      : currentStore.backendConfig;
    if (!ensureSecretVaultUnlocked(backendOverride)) {
      if (!continueDice) {
        updateThread(targetThreadId, (t) =>
          cleanupEmptyGenerationMessage(t, targetAssistantMsgId, isRegen)
        );
      }
      return;
    }
    if (oocAbortRef.current) {
      handleStopOocStreaming();
    }
    const activeModelName =
      effectiveBackend.activeBackend === 'gemini'
        ? effectiveBackend.geminiModel
        : effectiveBackend.activeBackend === 'anthropic'
          ? effectiveBackend.anthropic?.model || 'claude-sonnet-5-6'
          : effectiveBackend.activeBackend === 'llamacpp'
            ? effectiveBackend.llamaCpp.model
            : effectiveBackend.openaiCompat.model;

    const { runId, controller } = beginRun();

    const groupMembers =
      threadObj?.isGroup && threadObj.groupMemberIds?.length
        ? threadObj.groupMemberIds
            .map((id) => currentStore.characters.find((c) => c.id === id))
            .filter((c): c is CharacterCard => Boolean(c))
        : undefined;

    const personaForThread =
      currentStore.personas.find((p) => p.id === threadObj?.personaId) ?? activeChatPersona;

    const oneShotGuide = threadObj?.pendingGuide?.trim() || undefined;
    let clearedGuide = false;
    const consumePendingGuide = () => {
      if (!oneShotGuide || clearedGuide) return;
      clearedGuide = true;
      updateThread(targetThreadId, (t) =>
        t.pendingGuide?.trim() === oneShotGuide ? { ...t, pendingGuide: undefined } : t
      );
    };

    const currentPreset =
      currentStore.presets.find((p) => p.id === currentStore.activePresetId) ??
      currentStore.presets[0] ??
      activePreset;

    const targetLore = resolveLorebooksForThread(
      currentStore,
      threadObj,
      personaForThread,
      rawPrimaryChar
    );

    const baseHistory = messagesSnapshot.slice(0, -1);
    const draftTargetMsg = messagesSnapshot[messagesSnapshot.length - 1];
    const historyForPrompt =
      continueDice && draftTargetMsg && prefixText.trim()
        ? [
            ...baseHistory,
            {
              ...draftTargetMsg,
              swipes: [prefixText],
              activeSwipeIndex: 0,
            },
          ]
        : baseHistory;

    const recallMode = currentStore.settings.memoryRecallMode ?? 'hybrid';
    const recallTopK = currentStore.settings.memoryRecallTopK ?? 4;
    const recallBudget = currentStore.settings.memoryRecallBudget ?? 320;
    const recallDigests = threadObj?.sceneDigests ?? [];
    let precomputedRecall: MemoryRecallResult | undefined;

    if (
      recallMode !== 'off' &&
      (recallDigests.length > 0 || historyForPrompt.length > 8) &&
      recallDigests.length + historyForPrompt.length >= 40
    ) {
      const effCtx =
        currentPreset.contextTokenBudget > 0
          ? currentPreset.contextTokenBudget
          : Number.POSITIVE_INFINITY;
      const reservedResp = currentPreset.maxTokens > 0 ? currentPreset.maxTokens : 0;
      const effRecallBudget = Math.max(48, Math.min(2048, Math.floor(recallBudget)));
      const reservedRecall = Number.isFinite(effCtx)
        ? Math.min(effRecallBudget, Math.max(0, Math.floor(effCtx * 0.25)))
        : effRecallBudget;
      let estCutoff = 0;
      if (Number.isFinite(effCtx)) {
        const approxFixed = estimateTokens(
          [
            currentPreset.systemPrompt,
            primaryChar.system_prompt,
            primaryChar.description,
            primaryChar.personality,
            primaryChar.scenario,
            primaryChar.post_history_instructions,
            currentPreset.postHistoryInstructions,
            personaForThread?.description ?? '',
            threadObj?.memorySummary ?? '',
          ].join('\n')
        );
        const approxHistoryBudget = Math.max(0, effCtx - reservedResp - approxFixed - reservedRecall);
        let tok = 0;
        estCutoff = historyForPrompt.length;
        for (let i = historyForPrompt.length - 1; i >= 0; i--) {
          const m = historyForPrompt[i];
          if (m.role === 'system' || m.ooc) continue;
          const t = estimateMessageTokensCached(m);
          if (tok + t > approxHistoryBudget && i < historyForPrompt.length - 1) break;
          tok += t;
          estCutoff = i;
        }
        if (estCutoff >= historyForPrompt.length) {
          estCutoff = Math.max(0, historyForPrompt.length - 8);
        }
      }
      if (estCutoff > 0 || recallDigests.length > 0) {
        precomputedRecall = await workerRecallThreadMemory(targetThreadId, {
          mode: recallMode,
          digests: recallDigests,
          messages: historyForPrompt,
          excludeAfterIndex: estCutoff,
          topK: recallTopK,
          maxTokens: reservedRecall || effRecallBudget,
          userName: personaForThread.name,
          charName: primaryChar.name,
        });
        if (activeRunIdRef.current !== runId) {
          endRun(runId, targetAssistantMsgId);
          return;
        }
      }
    }

    // Resolve recent active-swipe image attachments on demand (capped to protect payload/RAM)
    const attachmentsByMessageId: Record<string, PromptImageAttachment[]> = {};
    let totalResolvedImages = 0;
    let resolvedTurnCount = 0;
    for (let i = historyForPrompt.length - 1; i >= 0; i--) {
      if (resolvedTurnCount >= 8 || totalResolvedImages >= 16) break;
      const m = historyForPrompt[i];
      if (m.role === 'system' || m.ooc) continue;
      const activeAtts = m.swipesAttachments?.[m.activeSwipeIndex];
      if (!activeAtts || activeAtts.length === 0) continue;
      const remaining = 16 - totalResolvedImages;
      const slice = activeAtts.slice(0, Math.min(6, remaining));
      const payloads = await resolveAttachmentsToPromptPayloads(slice);
      if (payloads.length > 0) {
        attachmentsByMessageId[m.id] = payloads;
        totalResolvedImages += payloads.length;
        resolvedTurnCount += 1;
      }
    }
    if (activeRunIdRef.current !== runId) {
      endRun(runId, targetAssistantMsgId);
      return;
    }
    if (
      totalResolvedImages > 0 &&
      effectiveBackend.contextTemplate?.useInstructFormatting &&
      (effectiveBackend.activeBackend === 'llamacpp' || effectiveBackend.activeBackend === 'openai')
    ) {
      notify('Instruct formatting is active — image attachments are omitted in raw text mode.');
    }

    const tackRoomSettings = resolveEffectiveTackRoomSettings(
      currentStore.settings.tackRoom,
      primaryChar.tackRoomPin
    );
    const activeRuntime = compileTackRoomRuntime(tackRoomSettings);
    const diceRollActive = isTackRoomModuleActive(tackRoomSettings, 'dice-roll');
    const diceCfg = diceRollActive ? getActiveDiceRollConfig(tackRoomSettings) : null;
    const diceTriggerTag = diceRollActive ? getActiveDiceTriggerTag(tackRoomSettings) : 'roll_dice';
    const statusHudActive = isTackRoomModuleActive(tackRoomSettings, 'status-hud');
    const statusHudCfg = statusHudActive ? getActiveStatusHudConfig(tackRoomSettings) : null;
    const statusHudCue =
      statusHudCfg && hasAnyEnabledStatusHudField(statusHudCfg)
        ? buildStatusHudPromptInstruction(statusHudCfg, threadObj?.chatVariables)
        : '';
    const baseTackRoomHints = getActiveTackRoomPromptHints(tackRoomSettings);
    const genEffectiveRegex = activeRuntime.active
      ? mergeRegexRules(currentStore.settings.regexRules, tackRoomSettings)
      : currentStore.settings.regexRules;
    const hookEval = activeRuntime.active
      ? evaluateTackRoomHooks({
          runtime: activeRuntime,
          messages: historyForPrompt
            .filter((m) => m.role === 'user' || m.role === 'assistant' || m.role === 'system')
            .map((m) => ({
              role: m.role as 'user' | 'assistant' | 'system',
              content: getActiveMessageText(m),
            })),
          characterName: primaryChar.name,
          characterDescription: primaryChar.description,
          characterPersonality: primaryChar.personality,
          characterScenario: primaryChar.scenario,
          chatVariables: threadObj?.chatVariables,
        })
      : null;
    const tackRoomHints = [
      baseTackRoomHints,
      statusHudCue,
      hookEval?.systemAppend ?? '',
      hookEval?.scenarioAppend ?? '',
      hookEval?.personalityAppend ?? '',
    ]
      .map((s) => s.trim())
      .filter(Boolean)
      .join('\n\n');

    const prevCalibrationFactor = getModelCalibrationMultiplier(activeModelName);
    const assembled = assemblePrompt({
      character: primaryChar,
      persona: personaForThread,
      preset: currentPreset,
      globalBook: targetLore.globalBook,
      extraBooks: targetLore.extraBooks,
      includeCharacterBook: targetLore.includeCharacterBook,
      globalLoreSettings: currentStore.globalLoreSettings,
      messages: historyForPrompt,
      reasoning: effectiveBackend.reasoning,
      promptManager: effectiveBackend.promptManager,
      contextTemplate: effectiveBackend.contextTemplate,
      regexRules: genEffectiveRegex,
      authorNoteOverride: threadObj?.authorNoteOverride,
      memorySummary: threadObj?.memorySummary,
      stateTracker: threadObj?.stateTracker,
      sceneDigests: recallDigests,
      memoryRecallMode: recallMode,
      memoryRecallTopK: recallTopK,
      memoryRecallBudget: recallBudget,
      precomputedRecall,
      pendingGuide: oneShotGuide,
      tackRoomHints: tackRoomHints || undefined,
      trailingUserCue: continueDice
        ? formatDiceRollForModel(continueDice.rollRecord, diceCfg ?? undefined)
        : undefined,
      groupMembers,
      preferCharPrompt: currentStore.settings.preferCharPrompt,
      preferCharInstructions: currentStore.settings.preferCharInstructions,
      stripSpeakerPrefix: currentStore.settings.stripSpeakerPrefix !== false,
      kvCacheLayout: currentStore.settings.kvCacheLayout !== false,
      kvCacheAnchorTurns: currentStore.settings.kvCacheAnchorTurns ?? 2,
      kvCacheStrideTurns: currentStore.settings.kvCacheStrideTurns ?? 8,
      previousCacheMetrics:
        threadObj?.id && prevCacheMetricsRef.current?.threadId === threadObj.id
          ? prevCacheMetricsRef.current.metrics
          : undefined,
      loreLastFired: threadObj?.loreLastFired ?? {},
      chatVariables: threadObj?.chatVariables,
      modelKey: activeModelName,
      calibrationMultiplier: prevCalibrationFactor,
      attachmentsByMessageId: totalResolvedImages > 0 ? attachmentsByMessageId : undefined,
    });

    const speakerAliases = buildSpeakerAliases(primaryChar, groupMembers);

    let accumulated = '';
    let accumulatedReasoning = '';
    let observedUsage: GenerationUsage | undefined;
    const startedAt = performance.now();
    let firstTokenAt: number | null = null;
    let settled = false;
    let diceTriggerPause: DiceTriggerMatch | null = null;

    const commitPausedForDice = () => {
      if (!settled) settled = true;
      const latestSettings = latestStoreRef.current.settings;
      const cleanedDelta =
        latestSettings.stripSpeakerPrefix !== false
          ? stripLeadingSpeakerPrefix(accumulated, speakerAliases)
          : accumulated;
      const pausedText = joinDiceContinuation(prefixText, cleanedDelta).trimEnd();
      const pausedReasoning =
        prefixReasoning && accumulatedReasoning
          ? `${prefixReasoning}\n\n${accumulatedReasoning}`
          : accumulatedReasoning || prefixReasoning;
      updateThread(targetThreadId, (thread) => {
        let next = thread;
        if (pausedReasoning) {
          next = updateActiveSwipeReasoning(next, targetAssistantMsgId, pausedReasoning);
        }
        next = updateActiveSwipeText(next, targetAssistantMsgId, pausedText, false);
        return next;
      });
      return { pausedText, pausedReasoning };
    };

    const commitSettlement = (
      reason: 'completed' | 'aborted' | 'error',
      errorMessage?: string | null
    ) => {
      if (settled) return;
      settled = true;
      const latestSettings = latestStoreRef.current.settings;
      const shouldStrip = latestSettings.stripSpeakerPrefix !== false;
      const cleanedDelta = shouldStrip
        ? stripLeadingSpeakerPrefix(accumulated, speakerAliases)
        : accumulated;
      const combinedAccumulated = joinDiceContinuation(prefixText, cleanedDelta);
      const combinedReasoning =
        prefixReasoning && accumulatedReasoning
          ? `${prefixReasoning}\n\n${accumulatedReasoning}`
          : accumulatedReasoning || prefixReasoning;
      const outcome = resolveGenerationOutcome({
        reason,
        accumulated: combinedAccumulated,
        accumulatedReasoning: combinedReasoning,
        stripSpeakerPrefix: shouldStrip,
        speakerAliases,
        regexRules: genEffectiveRegex,
        startedAt,
        firstTokenAt,
        finishedAt: performance.now(),
        model: activeModelName,
        errorMessage,
        actualCompletionTokens: observedUsage?.completionTokens,
      });

      if (outcome.action === 'cleanup-empty' && !continueDice) {
        updateThread(targetThreadId, (thread) =>
          cleanupEmptyGenerationMessage(thread, targetAssistantMsgId, isRegen)
        );
      } else if (outcome.action === 'commit') {
        updateThread(targetThreadId, (thread) => {
          let next = thread;
          if (outcome.reasoning) {
            next = updateActiveSwipeReasoning(next, targetAssistantMsgId, outcome.reasoning);
          }
          next = updateActiveSwipeText(next, targetAssistantMsgId, outcome.text, false);
          next = updateActiveSwipeStats(next, targetAssistantMsgId, outcome.stats);
          return next;
        });
      }

      if (outcome.errorMessage && activeRunIdRef.current === runId) {
        setStreamError(outcome.errorMessage);
      }
      return outcome;
    };

    const session = openStreamSession(targetThreadId, targetAssistantMsgId, runId, () => {
      if (diceTriggerPause) {
        commitPausedForDice();
      } else {
        commitSettlement('aborted');
      }
    });

    if (continueDice) {
      session.update({
        ...(prefixText ? { text: prefixText } : {}),
        ...(prefixReasoning ? { reasoning: prefixReasoning } : {}),
      });
    }

    try {
      await streamCompletion({
        assembled,
        preset: currentPreset,
        backend: effectiveBackend,
        secrets: currentStore.secrets,
        callbacks: {
          signal: controller.signal,
          onUsage: (usage) => {
            if (activeRunIdRef.current !== runId) return;
            observedUsage = {
              ...(observedUsage ?? {}),
              ...(usage.promptTokens !== undefined ? { promptTokens: usage.promptTokens } : {}),
              ...(usage.completionTokens !== undefined
                ? { completionTokens: usage.completionTokens }
                : {}),
            };
          },
          onReasoningDelta: (chunk) => {
            if (activeRunIdRef.current !== runId) return;
            consumePendingGuide();
            if (firstTokenAt === null) firstTokenAt = performance.now();
            accumulatedReasoning += chunk;
            const displayReasoning =
              prefixReasoning && accumulatedReasoning
                ? `${prefixReasoning}\n\n${accumulatedReasoning}`
                : accumulatedReasoning || prefixReasoning;
            session.update({ reasoning: displayReasoning });
          },
          onDelta: (delta) => {
            if (activeRunIdRef.current !== runId || diceTriggerPause) return;
            consumePendingGuide();
            if (firstTokenAt === null) firstTokenAt = performance.now();
            accumulated += delta;
            const shouldStrip = latestStoreRef.current.settings.stripSpeakerPrefix !== false;
            let rawDisplay = shouldStrip
              ? stripLeadingSpeakerPrefix(accumulated, speakerAliases)
              : accumulated;
            if (diceRollActive && diceCfg) {
              const scan = scanStreamForDiceTrigger(rawDisplay, diceTriggerTag);
              if (scan.status === 'pending-partial') {
                rawDisplay = rawDisplay.slice(0, scan.safeEndIndex);
              } else if (scan.status === 'triggered') {
                diceTriggerPause = scan.match;
                accumulated = scan.textBefore;
                session.update({
                  text: joinDiceContinuation(prefixText, scan.textBefore),
                });
                controller.abort();
                return;
              }
            }
            if (statusHudActive && statusHudCfg) {
              const safeIdx = scanStreamForPartialStatusTag(rawDisplay, statusHudCfg.customTag);
              if (safeIdx !== null && safeIdx < rawDisplay.length) {
                rawDisplay = rawDisplay.slice(0, safeIdx);
              }
            }
            session.update({
              text: joinDiceContinuation(prefixText, rawDisplay),
            });
          },
        },
      });
      if (diceTriggerPause && diceCfg && activeRunIdRef.current === runId) {
        const match = diceTriggerPause;
        const { pausedText, pausedReasoning } = commitPausedForDice();
        session.finish();
        handleModelDiceTrigger(
          targetThreadId,
          targetAssistantMsgId,
          pausedText,
          pausedReasoning,
          match,
          diceCfg
        );
        return;
      }
      if (activeRunIdRef.current !== runId) {
        commitSettlement('aborted');
        return;
      }
      const outcome = commitSettlement('completed');
      session.finish();

      if (outcome?.action === 'commit') {
        if (observedUsage?.promptTokens && observedUsage.promptTokens > 0) {
          const rawEstimate =
            prevCalibrationFactor > 0
              ? assembled.totalTokens / prevCalibrationFactor
              : assembled.totalTokens;
          recordActualPromptTokens(activeModelName, rawEstimate, observedUsage.promptTokens);
          persistTokenCalibrationToStorage();
          setCalibrationVersion((v) => v + 1);
        }
        const hasHookVars = Boolean(
          hookEval &&
            (Object.keys(hookEval.variablePatch).length > 0 || hookEval.deletedVars.length > 0)
        );
        const splitOffset = continueDice ? Math.min(prefixText.length, outcome.text.length) : 0;
        const liveBaseVars =
          assembled.nextChatVariables ??
          latestStoreRef.current.threads.find((t) => t.id === targetThreadId)?.chatVariables;
        const tagResult =
          activeRuntime.active && activeRuntime.tagRules.length > 0 && outcome.text
            ? (() => {
                // Keep pre-roll anchored prose untouched so anchorCharOffset stays exact.
                const frozenHead = outcome.text.slice(0, splitOffset);
                const tail = outcome.text.slice(splitOffset);
                const res = applyTackRoomTagRules(tail, activeRuntime, liveBaseVars);
                return {
                  ...res,
                  cleanedText: splitOffset > 0 ? `${frozenHead}${res.cleanedText}` : res.cleanedText,
                };
              })()
            : null;
        const statusBaseText = tagResult ? tagResult.cleanedText : outcome.text;
        const statusBaseVars: Record<string, string> = {
          ...(liveBaseVars ?? {}),
          ...(hookEval?.variablePatch ?? {}),
          ...(tagResult?.variablePatch ?? {}),
        };
        const statusHudResult =
          statusHudActive && statusHudCfg && statusBaseText
            ? (() => {
                const statusSplit = continueDice ? Math.min(prefixText.length, statusBaseText.length) : 0;
                const frozenHead = statusBaseText.slice(0, statusSplit);
                const tail = statusBaseText.slice(statusSplit);
                const parsed = applyStatusHudTags(tail, statusHudCfg, statusBaseVars);
                let nextPatch = parsed.variablePatch;
                let tickedChanged = false;
                if (statusHudCfg.conditions.enabled && statusHudCfg.conditions.autoTickDown) {
                  const afterParsed = { ...statusBaseVars, ...nextPatch };
                  const ticked = tickConditionDurations(afterParsed);
                  if (ticked.changed) {
                    nextPatch = {
                      ...nextPatch,
                      [getConditionsVarKey()]: ticked.nextValue,
                    };
                    tickedChanged = true;
                  }
                }
                return {
                  ...parsed,
                  variablePatch: nextPatch,
                  hasVarChange: Object.keys(nextPatch).length > 0 || tickedChanged,
                  cleanedText:
                    statusSplit > 0 ? `${frozenHead}${parsed.cleanedText}` : parsed.cleanedText,
                };
              })()
            : null;
        const turnEndBaseVars: Record<string, string> = {
          ...statusBaseVars,
          ...(statusHudResult?.variablePatch ?? {}),
        };
        const turnEndHook =
          activeRuntime.active && activeRuntime.lifecycleHooks.onTurnEnd.length > 0
            ? evaluateTackRoomHooks({
                runtime: activeRuntime,
                messages: messagesSnapshot
                  .filter((m) => m.role === 'user' || m.role === 'assistant' || m.role === 'system')
                  .map((m) => ({
                    role: m.role as 'user' | 'assistant' | 'system',
                    content: getActiveMessageText(m),
                  })),
                characterName: primaryChar.name,
                characterDescription: primaryChar.description,
                characterPersonality: primaryChar.personality,
                characterScenario: primaryChar.scenario,
                chatVariables: turnEndBaseVars,
                hookEvent: 'onTurnEnd',
                eventPayload: {
                  captured: String((tagResult?.capturedCount ?? 0) + (statusHudResult?.capturedCount ?? 0)),
                },
              })
            : null;
        if (turnEndHook) {
          for (const cue of turnEndHook.audioCues) {
            playTackRoomAudioCue(cue);
          }
          for (const toast of turnEndHook.toasts) {
            notify(toast.message);
          }
        }
        const hasTagVars = Boolean(tagResult && Object.keys(tagResult.variablePatch).length > 0);
        const hasStatusHudVars = Boolean(statusHudResult?.hasVarChange);
        const hasTurnEndVars = Boolean(
          turnEndHook &&
            (Object.keys(turnEndHook.variablePatch).length > 0 || turnEndHook.deletedVars.length > 0)
        );
        const finalCleanedText = statusHudResult ? statusHudResult.cleanedText : statusBaseText;
        const textChangedByTags = Boolean(finalCleanedText !== outcome.text);
        if (
          assembled.nextLoreLastFired ||
          assembled.nextChatVariables ||
          hasHookVars ||
          hasTagVars ||
          hasStatusHudVars ||
          hasTurnEndVars ||
          textChangedByTags
        ) {
          const nextMap = assembled.nextLoreLastFired;
          const baseVars = assembled.nextChatVariables;
          updateThread(targetThreadId, (t) => {
            let next = t;
            if (textChangedByTags) {
              next = updateActiveSwipeText(next, targetAssistantMsgId, finalCleanedText, false);
            }
            const mergedVars: Record<string, string> = {
              ...(baseVars ?? next.chatVariables ?? {}),
            };
            if (hookEval) {
              for (const dk of hookEval.deletedVars) delete mergedVars[dk];
              for (const [k, v] of Object.entries(hookEval.variablePatch)) {
                mergedVars[k] = v;
              }
            }
            if (tagResult) {
              for (const [k, v] of Object.entries(tagResult.variablePatch)) {
                mergedVars[k] = v;
              }
            }
            if (statusHudResult) {
              for (const [k, v] of Object.entries(statusHudResult.variablePatch)) {
                mergedVars[k] = v;
              }
            }
            if (turnEndHook) {
              for (const dk of turnEndHook.deletedVars) delete mergedVars[dk];
              for (const [k, v] of Object.entries(turnEndHook.variablePatch)) {
                mergedVars[k] = v;
              }
            }
            return {
              ...next,
              ...(nextMap ? { loreLastFired: nextMap } : {}),
              ...(baseVars || hasHookVars || hasTagVars || hasStatusHudVars || hasTurnEndVars
                ? { chatVariables: mergedVars }
                : {}),
            };
          });
        }
        const interval = latestStoreRef.current.settings.autoSummarizeEvery ?? 0;
        if (interval > 0) {
          const turnCount = messagesSnapshot.filter((m) => m.role !== 'system').length;
          if (turnCount >= interval && turnCount % interval === 0) {
            window.setTimeout(() => {
              void handleSummarizeThread(targetThreadId);
            }, 350);
          }
        }
      }
    } catch (err) {
      const isAbort = (err as Error)?.name === 'AbortError';
      if (isAbort && diceTriggerPause && diceCfg) {
        const match = diceTriggerPause;
        const { pausedText, pausedReasoning } = commitPausedForDice();
        session.finish();
        handleModelDiceTrigger(
          targetThreadId,
          targetAssistantMsgId,
          pausedText,
          pausedReasoning,
          match,
          diceCfg
        );
        return;
      }
      commitSettlement(
        isAbort ? 'aborted' : 'error',
        err instanceof Error ? err.message : 'Generation failed.'
      );
      session.finish();
    } finally {
      endRun(runId, targetAssistantMsgId);
    }
  };

  const continuePendingDiceRoll = useCallback(
    async (pending: PendingDiceRoll, record: DiceRollRecord, closeTray = true) => {
      if (continuingDiceRef.current || isStreamingRef.current) return;
      continuingDiceRef.current = true;
      try {
        const hydrated = await requireHydratedThread(pending.threadId, 'continue after dice roll');
        if (!hydrated) return;
        const targetMsg = hydrated.messages.find((m) => m.id === pending.messageId);
        if (!targetMsg) {
          setPendingDiceRoll(null);
          setPendingDiceDraft(null);
          return;
        }
        const targetSwipeIdx =
          pending.swipeIndex >= 0 && pending.swipeIndex < targetMsg.swipes.length
            ? pending.swipeIndex
            : targetMsg.activeSwipeIndex;
        const prefixText = targetMsg.swipes[targetSwipeIdx] ?? pending.partialText ?? '';
        const prefixReasoning = targetMsg.swipesReasoning?.[targetSwipeIdx] ?? '';
        const anchoredRecord: DiceRollRecord =
          record.anchorCharOffset !== undefined
            ? record
            : { ...record, anchorCharOffset: prefixText.length };
        const updatedThread = appendDiceRollToActiveSwipe(
          hydrated,
          pending.messageId,
          anchoredRecord,
          targetSwipeIdx
        );
        updateThread(pending.threadId, () => updatedThread);
        recordRecentDiceRoll(pending.threadId, anchoredRecord);
        setPendingDiceRoll(null);
        setPendingDiceDraft(null);
        if (closeTray) setDiceTrayOpen(false);
        const speaker = targetMsg.speakerId
          ? latestStoreRef.current.characters.find((c) => c.id === targetMsg.speakerId)
          : undefined;
        await runGeneration(
          pending.threadId,
          pending.messageId,
          updatedThread.messages,
          speaker,
          undefined,
          {
            continueDice: {
              prefixText,
              prefixReasoning,
              rollRecord: anchoredRecord,
            },
          }
        );
      } finally {
        continuingDiceRef.current = false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [requireHydratedThread, updateThread, recordRecentDiceRoll]
  );

  // Auto-roll mode execution when a <roll_dice> check pauses generation
  useEffect(() => {
    if (!pendingDiceRoll) return;
    const cfg = getActiveDiceRollConfig(store.settings.tackRoom);
    if (cfg.mode !== 'auto') return;
    const delayMs = Math.max(0, Math.min(2000, cfg.autoRollDelayMs));
    const snapshot = pendingDiceRoll;
    const timer = window.setTimeout(() => {
      const rolled = rollDiceExpression({
        expression: snapshot.expression,
        config: cfg,
        advantage: cfg.allowAdvantage ? snapshot.advantage : 'normal',
        extraModifier: snapshot.extraModifier,
        dc: snapshot.dc,
        label: snapshot.label,
        source: 'model',
      });
      if (!rolled) return;
      notify(formatDiceRollOutcomeText(rolled));
      void continuePendingDiceRoll(snapshot, rolled, false);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [pendingDiceRoll, store.settings.tackRoom, continuePendingDiceRoll, notify]);

  const handleDismissPendingDiceRoll = useCallback(() => {
    setPendingDiceRoll(null);
    setPendingDiceDraft(null);
    setDiceTrayOpen(false);
  }, []);

  const handleExecuteDiceRoll = useCallback(
    (params: {
      expression: string;
      advantage: DiceAdvantageMode;
      extraModifier: number;
      dc?: number;
      label?: string;
      source?: 'model' | 'manual' | 'command';
      autoContinue?: boolean;
      sendToStory?: boolean;
    }): DiceRollRecord | null => {
      const currentStore = latestStoreRef.current;
      const cfg = getActiveDiceRollConfig(currentStore.settings.tackRoom);
      const threadId = pendingDiceRoll?.threadId ?? activeThreadIdRef.current;
      const parsed = parseDiceExpression(params.expression.trim() || cfg.defaultExpression);
      if (!parsed) {
        notify('Invalid dice formula (try 1d20, 2d20kh1+4, or 4d6dl1).');
        return null;
      }
      const rolled = rollDiceExpression({
        expression: parsed.normalized,
        config: cfg,
        advantage: cfg.allowAdvantage ? params.advantage : 'normal',
        extraModifier: params.extraModifier,
        dc: params.dc,
        label: params.label,
        source: params.source ?? (pendingDiceRoll ? 'model' : 'manual'),
      });
      if (!rolled) return null;

      if (threadId) recordRecentDiceRoll(threadId, rolled);

      if (pendingDiceRoll && (!threadId || pendingDiceRoll.threadId === threadId)) {
        if (cfg.allowReroll && !params.autoContinue) {
          setPendingDiceDraft(rolled);
          return rolled;
        }
        void continuePendingDiceRoll(pendingDiceRoll, rolled, true);
        return rolled;
      }

      setLastManualDiceRoll(rolled);

      if (params.sendToStory && activeThread && !isStreamingRef.current) {
        const msgSummary = `*[${formatDiceRollOutcomeText(rolled)}]*`;
        const userMsg: ChatMessage = {
          ...createMessage('user', msgSummary),
          swipesDiceRolls: [[rolled]],
        };
        const { speaker, nextPooledUsedIds, clearForcedSpeaker } =
          resolveSpeakerForThread(activeThread);
        const assistantMeta =
          activeThread.isGroup && speaker
            ? { speakerId: speaker.id, speakerName: speaker.name }
            : undefined;
        const assistantStub = createMessage('assistant', '', [], assistantMeta);
        const nextMessages = [...activeThread.messages, userMsg, assistantStub];
        const updatedThread: ChatThread = {
          ...activeThread,
          ...(nextPooledUsedIds !== undefined ? { groupPooledUsedIds: nextPooledUsedIds } : {}),
          ...(clearForcedSpeaker ? { groupForcedNextSpeakerId: undefined } : {}),
          messages: nextMessages,
          updatedAt: Date.now(),
        };
        setStore((prev) => ({
          ...prev,
          threads: prev.threads.map((t) => (t.id === updatedThread.id ? updatedThread : t)),
        }));
        setDiceTrayOpen(false);
        void runGeneration(updatedThread.id, assistantStub.id, nextMessages, speaker);
      }
      return rolled;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pendingDiceRoll, activeThread, continuePendingDiceRoll, recordRecentDiceRoll, notify, setStore]
  );

  const handleContinueWithDraftDiceRoll = useCallback(() => {
    if (!pendingDiceRoll || !pendingDiceDraft) return;
    void continuePendingDiceRoll(pendingDiceRoll, pendingDiceDraft, true);
  }, [pendingDiceRoll, pendingDiceDraft, continuePendingDiceRoll]);

  const handleSendManualDiceToAi = useCallback(
    (record: DiceRollRecord) => {
      if (!activeThread || isStreamingRef.current) return;
      const msgSummary = `*[${formatDiceRollOutcomeText(record)}]*`;
      const userMsg: ChatMessage = {
        ...createMessage('user', msgSummary),
        swipesDiceRolls: [[record]],
      };
      const { speaker, nextPooledUsedIds, clearForcedSpeaker } =
        resolveSpeakerForThread(activeThread);
      const assistantMeta =
        activeThread.isGroup && speaker
          ? { speakerId: speaker.id, speakerName: speaker.name }
          : undefined;
      const assistantStub = createMessage('assistant', '', [], assistantMeta);
      const nextMessages = [...activeThread.messages, userMsg, assistantStub];
      const updatedThread: ChatThread = {
        ...activeThread,
        ...(nextPooledUsedIds !== undefined ? { groupPooledUsedIds: nextPooledUsedIds } : {}),
        ...(clearForcedSpeaker ? { groupForcedNextSpeakerId: undefined } : {}),
        messages: nextMessages,
        updatedAt: Date.now(),
      };
      setStore((prev) => ({
        ...prev,
        threads: prev.threads.map((t) => (t.id === updatedThread.id ? updatedThread : t)),
      }));
      setDiceTrayOpen(false);
      void runGeneration(updatedThread.id, assistantStub.id, nextMessages, speaker);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeThread, setStore]
  );

  const handleRollCommand = useCallback(
    (rawExpr: string) => {
      const cfg = getActiveDiceRollConfig(latestStoreRef.current.settings.tackRoom);
      const expr = rawExpr.trim() || cfg.defaultExpression || '1d20';
      if (!parseDiceExpression(expr)) {
        notify('Invalid dice formula (try *\\roll 1d20 or *\\roll 2d20kh1+4).');
        return;
      }
      const rolled = handleExecuteDiceRoll({
        expression: expr,
        advantage: pendingDiceRoll?.advantage ?? 'normal',
        extraModifier: pendingDiceRoll?.extraModifier ?? cfg.defaultModifier,
        dc: pendingDiceRoll?.dc,
        label: pendingDiceRoll?.label,
        source: 'command',
      });
      if (rolled) {
        setDiceTrayOpen(true);
        notify(formatDiceRollOutcomeText(rolled));
      }
    },
    [handleExecuteDiceRoll, pendingDiceRoll, notify]
  );

  const handleRunTackRoomScript = useCallback(
    (moduleId: string, threadId: string) => {
      const current = latestStoreRef.current;
      const runtime = compileTackRoomRuntime(current.settings.tackRoom);
      if (!runtime.active) return;
      const script = runtime.scripts.find((s) => s.moduleId === moduleId);
      if (!script) {
        notify('Module has no LoreScript to run.');
        return;
      }
      const thread = current.threads.find((t) => t.id === threadId);
      if (!thread) return;
      const char = current.characters.find((c) => c.id === thread.characterId);
      const res = evaluateTackRoomHooks({
        runtime,
        messages: thread.messages
          .filter((m) => m.role === 'user' || m.role === 'assistant' || m.role === 'system')
          .map((m) => ({
            role: m.role as 'user' | 'assistant' | 'system',
            content: getActiveMessageText(m),
          })),
        characterName: char?.name ?? '',
        characterDescription: char?.description,
        characterPersonality: char?.personality,
        characterScenario: char?.scenario,
        chatVariables: thread.chatVariables,
        singleModuleScript: script,
      });
      if (Object.keys(res.variablePatch).length > 0 || res.deletedVars.length > 0) {
        updateThread(threadId, (t) => {
          const nextVars: Record<string, string> = { ...(t.chatVariables ?? {}) };
          for (const dk of res.deletedVars) delete nextVars[dk];
          for (const [k, v] of Object.entries(res.variablePatch)) nextVars[k] = v;
          return { ...t, chatVariables: nextVars };
        });
      }
      if (res.errors.length > 0) {
        notify(`${script.moduleName}: ${res.errors[0].error}`);
      } else if (res.logs.length > 0) {
        notify(res.logs[0]);
      } else {
        notify(`Ran ${script.moduleName}.`);
      }
    },
    [notify, updateThread]
  );

  const resolveSpeakerForThread = (
    thread: ChatThread,
    explicitSpeakerId?: string
  ): {
    speaker: CharacterCard | undefined;
    nextPooledUsedIds?: string[];
    clearForcedSpeaker?: boolean;
  } => {
    const chars = latestStoreRef.current.characters;
    if (!thread.isGroup || !thread.groupMemberIds?.length) {
      return {
        speaker: chars.find((c) => c.id === thread.characterId) ?? activeCharacter,
      };
    }
    const members = thread.groupMemberIds
      .map((id) => chars.find((c) => c.id === id))
      .filter((c): c is CharacterCard => Boolean(c));
    const chosen = selectNextGroupSpeaker(
      members,
      thread,
      thread.groupStrategy ?? 'natural',
      explicitSpeakerId
    );
    if (!chosen) return { speaker: activeCharacter };
    let nextPooled = thread.groupPooledUsedIds;
    if ((thread.groupStrategy ?? 'natural') === 'pooled') {
      const used = new Set(thread.groupPooledUsedIds ?? []);
      used.add(chosen.id);
      nextPooled = used.size >= members.length ? [] : Array.from(used);
    }
    const clearForcedSpeaker = Boolean(
      !explicitSpeakerId &&
      thread.groupForcedNextSpeakerId &&
      thread.groupForcedNextSpeakerId === chosen.id
    );
    return { speaker: chosen, nextPooledUsedIds: nextPooled, clearForcedSpeaker };
  };

  const sendPlainMessageText = async (
    thread: ChatThread,
    trimmed: string,
    attachments?: MessageAttachment[]
  ) => {
    const currentStore = latestStoreRef.current;
    const cleanedInput = trimmed
      ? applyRegexRules(trimmed, currentStore.settings.regexRules, 'user_input')
      : '';
    const userMsg = createMessage('user', cleanedInput);
    if (attachments && attachments.length > 0) {
      userMsg.swipesAttachments = [attachments.map((a) => ({ ...a }))];
    }

    if (thread.isGroup && thread.groupStrategy === 'manual') {
      const nextMessages = [...thread.messages, userMsg];
      const updatedThread: ChatThread = {
        ...thread,
        messages: nextMessages,
        updatedAt: Date.now(),
      };
      setStore((prev) => ({
        ...prev,
        threads: prev.threads.map((t) => (t.id === updatedThread.id ? updatedThread : t)),
      }));
      return;
    }

    const { speaker, nextPooledUsedIds, clearForcedSpeaker } = resolveSpeakerForThread(thread);
    const assistantMeta =
      thread.isGroup && speaker
        ? { speakerId: speaker.id, speakerName: speaker.name }
        : undefined;

    const assistantStub = createMessage('assistant', '', [], assistantMeta);
    const nextMessages = [
      ...thread.messages,
      userMsg,
      assistantStub,
    ];

    const updatedThread: ChatThread = {
      ...thread,
      ...(nextPooledUsedIds !== undefined ? { groupPooledUsedIds: nextPooledUsedIds } : {}),
      ...(clearForcedSpeaker ? { groupForcedNextSpeakerId: undefined } : {}),
      messages: nextMessages,
      updatedAt: Date.now(),
    };

    setStore((prev) => ({
      ...prev,
      threads: prev.threads.map((t) => (t.id === updatedThread.id ? updatedThread : t)),
    }));

    await runGeneration(updatedThread.id, assistantStub.id, nextMessages, speaker);
  };

  const handleSendMessage = async (rawText: string, attachments?: MessageAttachment[]) => {
    if (isStreaming || !activeThread || !activeCharacter) return;
    if (!ensureSecretVaultUnlocked()) return;
    const thread = await requireHydratedThread(activeThread.id, 'send your message');
    if (!thread) return;
    const trimmed = rawText.trim();
    const hasAttachments = Boolean(attachments && attachments.length > 0);
    if (!trimmed && !hasAttachments) {
      if (thread.isGroup && thread.groupStrategy === 'manual') {
        notify('Manual mode — pick a speaker below to generate a reply.');
        return;
      }
      const action = resolveEmptySendAction(thread.messages);
      if (action === 'retry-user' || action === 'continue') {
        await handleContinueReply();
      }
      return;
    }

    const pipeline = parseSlashPipeline(trimmed);
    if (pipeline) {
      let workingVars: Record<string, string> = cloneSafeStringRecord(thread.chatVariables);
      await executeSlashPipeline(pipeline, {
        send: async (msgText) => {
          const latestThread =
            latestStoreRef.current.threads.find((t) => t.id === thread.id) ?? thread;
          await sendPlainMessageText(
            { ...latestThread, chatVariables: workingVars },
            msgText
          );
        },
        continueReply: () => handleContinueReply(),
        impersonate: () => handleImpersonate((draft) => notify(`Draft: ${draft.slice(0, 80)}${draft.length > 80 ? '…' : ''}`)),
        setVar: (key, value) => {
          if (!key || isUnsafeObjectKey(key)) return;
          workingVars = { ...workingVars, [key]: value };
          updateThread(thread.id, (t) => ({
            ...t,
            chatVariables: { ...cloneSafeStringRecord(t.chatVariables), [key]: value },
            updatedAt: Date.now(),
          }));
        },
        getVar: (key) => safeGetOwnString(workingVars, key),
        setNote: (text) => {
          updateThread(thread.id, (t) => ({
            ...t,
            authorNoteOverride: text,
            updatedAt: Date.now(),
          }));
        },
        swipe: (dir) => {
          const lastAsst = [...thread.messages].reverse().find((m) => m.role === 'assistant');
          if (!lastAsst) return;
          if (dir === 'left') {
            updateThread(thread.id, (t) => swipeMessage(t, lastAsst.id, -1));
          } else if (dir === 'right') {
            updateThread(thread.id, (t) => swipeMessage(t, lastAsst.id, 1));
          } else {
            const clamped = Math.max(0, Math.min(lastAsst.swipes.length - 1, dir));
            updateThread(thread.id, (t) => ({
              ...t,
              messages: t.messages.map((m) =>
                m.id === lastAsst.id ? { ...m, activeSwipeIndex: clamped } : m
              ),
              updatedAt: Date.now(),
            }));
          }
        },
        searchLore: (q) => {
          const needle = q.trim().toLowerCase();
          const current = latestStoreRef.current;
          const entries = [
            ...(activeCharacter.character_book?.entries ?? []),
            ...current.standaloneBooks.flatMap((b) => b.entries),
          ];
          return entries
            .filter((e) => {
              if (!needle) return true;
              return (
                (e.comment ?? '').toLowerCase().includes(needle) ||
                e.keys.some((k) => k.toLowerCase().includes(needle)) ||
                e.content.toLowerCase().includes(needle)
              );
            })
            .map((e) => e.comment || e.keys[0] || 'entry');
        },
        notify,
      });
      return;
    }

    await sendPlainMessageText(thread, trimmed, attachments);
  };

  const handleContinueReply = async () => {
    if (isStreaming || !activeThread || !activeCharacter) return;
    if (!ensureSecretVaultUnlocked()) return;
    const thread = await requireHydratedThread(activeThread.id, 'continue the reply');
    if (!thread) return;
    const { speaker, nextPooledUsedIds, clearForcedSpeaker } = resolveSpeakerForThread(thread);
    const assistantMeta =
      thread.isGroup && speaker
        ? { speakerId: speaker.id, speakerName: speaker.name }
        : undefined;
    const assistantStub = createMessage('assistant', '', [], assistantMeta);
    const nextMessages = [...thread.messages, assistantStub];

    const updatedThread: ChatThread = {
      ...thread,
      ...(nextPooledUsedIds !== undefined ? { groupPooledUsedIds: nextPooledUsedIds } : {}),
      ...(clearForcedSpeaker ? { groupForcedNextSpeakerId: undefined } : {}),
      messages: nextMessages,
      updatedAt: Date.now(),
    };

    setStore((prev) => ({
      ...prev,
      threads: prev.threads.map((t) => (t.id === updatedThread.id ? updatedThread : t)),
    }));

    await runGeneration(updatedThread.id, assistantStub.id, nextMessages, speaker);
  };

  const handleGenerateAsSpeaker = async (charId: string) => {
    if (isStreaming || !activeThread) return;
    if (!ensureSecretVaultUnlocked()) return;
    const thread = await requireHydratedThread(activeThread.id, 'generate a reply');
    if (!thread) return;
    const { speaker, nextPooledUsedIds } = resolveSpeakerForThread(thread, charId);
    if (!speaker) return;
    const assistantStub = createMessage('assistant', '', [], {
      speakerId: speaker.id,
      speakerName: speaker.name,
    });
    const nextMessages = [...thread.messages, assistantStub];
    const updatedThread: ChatThread = {
      ...thread,
      ...(nextPooledUsedIds !== undefined ? { groupPooledUsedIds: nextPooledUsedIds } : {}),
      messages: nextMessages,
      updatedAt: Date.now(),
    };
    setStore((prev) => ({
      ...prev,
      threads: prev.threads.map((t) => (t.id === updatedThread.id ? updatedThread : t)),
    }));
    await runGeneration(updatedThread.id, assistantStub.id, nextMessages, speaker);
  };

  const handleImpersonate = async (fillComposer: (text: string) => void) => {
    if (isStreaming || isImpersonating || !activeThread || !activeCharacter) return;
    if (!ensureSecretVaultUnlocked()) return;
    const hydratedThread = await requireHydratedThread(activeThread.id, 'draft an impersonation');
    if (!hydratedThread) return;
    setIsImpersonating(true);
    try {
      const current = latestStoreRef.current;
      const targetThread = current.threads.find((t) => t.id === hydratedThread.id) ?? hydratedThread;
      const targetChar = current.characters.find((c) => c.id === targetThread.characterId) ?? activeCharacter;
      const targetPersona =
        current.personas.find((p) => p.id === targetThread.personaId) ?? activeChatPersona;
      const targetPreset =
        current.presets.find((p) => p.id === current.activePresetId) ?? activePreset;
      const recent = targetThread.messages
        .slice(-10)
        .map((m) => {
          const who =
            m.role === 'user'
              ? targetPersona.name
              : m.speakerName || targetChar.name;
          return `${who}: ${m.swipes[m.activeSwipeIndex] ?? ''}`;
        })
        .join('\n\n');
      const customImpersonate = (targetPreset.impersonateInstructions ?? '').trim();
      const impersonateSystem = customImpersonate
        ? resolveMacros(customImpersonate, {
            user: targetPersona.name,
            char: targetChar.name,
            pronouns: targetPersona.pronouns,
            personaDescription: targetPersona.description,
            charDescription: targetChar.description,
            charPrompt: targetChar.system_prompt,
            variables: targetThread.chatVariables,
          })
        : `Write the next in-character message strictly from the perspective of ${targetPersona.name}. Match the scene's tone and formatting. Output only the message text, no labels or quotes around the whole reply.`;
      const draft = await runQuietPrompt({
        systemInstruction: impersonateSystem,
        prompt: `Character: ${targetChar.name}\nUser persona (${targetPersona.name}): ${targetPersona.description || 'N/A'}\n\nRecent transcript:\n${recent}\n\nNext reply as ${targetPersona.name}:`,
        preset: targetPreset,
        backend: current.backendConfig,
        secrets: current.secrets,
        maxTokens: 280,
      });
      if (draft) {
        fillComposer(draft);
        notify(`Drafted reply as ${targetPersona.name}`);
      } else {
        notify('Model returned an empty impersonation draft.');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Impersonate failed.');
    } finally {
      setIsImpersonating(false);
    }
  };

  const handleCreateCheckpoint = (msgId: string, name?: string) => {
    if (!activeThread) return;
    if (activeThread._summaryOnly) {
      void ensureThreadHydrated(activeThread.id);
      notify('Loading chat history — try pinning a checkpoint again in a moment.');
      return;
    }
    const { updatedSource, checkpoint } = createCheckpointFromMessage(
      activeThread,
      msgId,
      name ?? ''
    );
    updateThread(updatedSource.id, () => updatedSource);
    notify(`Pinned ${checkpoint.name}`);
  };

  const handleRemoveCheckpoint = (checkpointId: string) => {
    if (!activeThread) return;
    if (activeThread._summaryOnly) {
      void ensureThreadHydrated(activeThread.id);
      notify('Loading chat history — try removing the checkpoint again in a moment.');
      return;
    }
    updateThread(activeThread.id, (t) => removeCheckpoint(t, checkpointId));
    notify('Removed checkpoint');
  };

  const handleRespawnCheckpoint = (threadId?: string, checkpointId?: string) => {
    if (isStreaming) return;
    const targetId = threadId ?? activeThread?.id;
    if (!targetId) return;
    const target = store.threads.find((t) => t.id === targetId);
    if (!target) return;
    if (target._summaryOnly) {
      void ensureThreadHydrated(targetId);
      notify('Loading chat history — try respawning again in a moment.');
      return;
    }

    const result = respawnToCheckpoint(target, checkpointId);
    if (!result) {
      notify('Set a checkpoint first (*\\checkpoint) before respawning.');
      return;
    }

    setStore((prev) => ({
      ...prev,
      threads: [
        ...(result.forkedBranch ? [result.forkedBranch] : []),
        ...prev.threads.map((t) => (t.id === result.updatedThread.id ? result.updatedThread : t)),
      ],
      activeCharacterId: result.updatedThread.characterId,
      activeThreadId: result.updatedThread.id,
    }));
    notify(
      result.forkedBranch
        ? `Respawned to ${result.checkpoint.name} (forked old branch)`
        : `Rewound to ${result.checkpoint.name}`
    );
  };

  const handleCreateGroupChat = (params: {
    name: string;
    memberIds: string[];
    strategy: GroupReplyStrategy;
    mutedIds?: string[];
    weights?: Record<string, number>;
    forcedNextSpeakerId?: string;
  }) => {
    const members = params.memberIds
      .map((id) => store.characters.find((c) => c.id === id))
      .filter((c): c is CharacterCard => Boolean(c));
    if (members.length < 2) {
      notify('Select at least 2 characters.');
      return;
    }
    const lead = members[0];
    const groupGreeting = lead.group_only_greetings?.find((g) => g.trim())?.trim();
    const opening =
      groupGreeting || lead.first_mes.trim() || `*${lead.name} arrives with the others.*`;
    const groupThread: ChatThread = {
      id: makeId('group'),
      characterId: lead.id,
      personaId: defaultPersonaId || activePersona.id,
      branchName: params.name.trim(),
      isGroup: true,
      groupMemberIds: members.map((m) => m.id),
      groupStrategy: params.strategy,
      groupPooledUsedIds: [lead.id],
      ...(params.mutedIds?.length ? { groupMutedIds: params.mutedIds } : {}),
      ...(params.weights && Object.keys(params.weights).length ? { groupWeights: params.weights } : {}),
      ...(params.forcedNextSpeakerId ? { groupForcedNextSpeakerId: params.forcedNextSpeakerId } : {}),
      messages: [
        createMessage('assistant', opening, [], {
          speakerId: lead.id,
          speakerName: lead.name,
        }),
      ],
      updatedAt: Date.now(),
    };
    setStore((prev) => ({
      ...prev,
      threads: [groupThread, ...prev.threads],
      activeCharacterId: lead.id,
      activeThreadId: groupThread.id,
    }));
    setActiveTab('characters');
    setChatOpen(true);
    notify(`Created ${getThreadDisplayName(groupThread, store.characters)}`);
  };

  const handleUpdateRoom = (
    threadId: string,
    params: {
      name: string;
      memberIds: string[];
      strategy: GroupReplyStrategy;
      mutedIds?: string[];
      weights?: Record<string, number>;
      forcedNextSpeakerId?: string;
    }
  ) => {
    const existing = latestStoreRef.current.threads.find((t) => t.id === threadId);
    if (existing?._summaryOnly) {
      void ensureThreadHydrated(threadId);
      notify('Loading chat history — try editing the room again in a moment.');
      return;
    }
    const members = params.memberIds
      .map((id) => store.characters.find((c) => c.id === id))
      .filter((c): c is CharacterCard => Boolean(c));
    if (members.length < 2) {
      notify('Rooms require at least 2 characters.');
      return;
    }
    const memberSet = new Set(members.map((m) => m.id));
    setStore((prev) => {
      let nextActiveChar = prev.activeCharacterId;
      const nextThreads = prev.threads.map((t) => {
        if (t.id !== threadId || t._summaryOnly) return t;
        const nextLead = memberSet.has(t.characterId) ? t.characterId : members[0].id;
        if (prev.activeThreadId === threadId) {
          nextActiveChar = nextLead;
        }
        return {
          ...t,
          characterId: nextLead,
          branchName: params.name.trim(),
          groupMemberIds: members.map((m) => m.id),
          groupStrategy: params.strategy,
          groupPooledUsedIds: (t.groupPooledUsedIds ?? []).filter((id) => memberSet.has(id)),
          groupMutedIds: (params.mutedIds ?? []).filter((id) => memberSet.has(id)),
          groupWeights: params.weights
            ? Object.fromEntries(Object.entries(params.weights).filter(([id]) => memberSet.has(id)))
            : undefined,
          groupForcedNextSpeakerId:
            params.forcedNextSpeakerId && memberSet.has(params.forcedNextSpeakerId)
              ? params.forcedNextSpeakerId
              : undefined,
          updatedAt: Date.now(),
        };
      });
      return {
        ...prev,
        threads: nextThreads,
        activeCharacterId: nextActiveChar,
      };
    });
    notify('Updated Room');
  };

  const handleSummarizeThread = async (threadId: string) => {
    if (isSummarizing || summarizingRef.current) return;
    const target = await requireHydratedThread(threadId, 'summarize this chat');
    if (!target || isSummarizing || summarizingRef.current) return;
    const current = latestStoreRef.current;
    const char = current.characters.find((c) => c.id === target.characterId) ?? activeCharacter;
    const targetPersona =
      current.personas.find((p) => p.id === target.personaId) ?? activeChatPersona;
    const targetPreset =
      current.presets.find((p) => p.id === current.activePresetId) ?? activePreset;
    summarizingRef.current = true;
    setIsSummarizing(true);
    try {
      const transcript = target.messages
        .slice(-24)
        .map((m) => {
          const who = m.role === 'user' ? targetPersona.name : m.speakerName || char?.name || 'AI';
          return `${who}: ${m.swipes[m.activeSwipeIndex] ?? ''}`;
        })
        .join('\n\n');
      const summary = await runQuietPrompt({
        systemInstruction:
          'Write a crisp, factual roleplay memory summary covering key plot events, relationships, promises, and active scene state. Max 160 words. Plain prose or tight bullets.',
        prompt: `${target.memorySummary ? `Previous summary:\n${target.memorySummary}\n\n` : ''}Recent transcript:\n${transcript}\n\nUpdated memory summary:`,
        preset: targetPreset,
        backend: current.backendConfig,
        secrets: current.secrets,
        maxTokens: 320,
      });
      if (summary) {
        updateThread(threadId, (t) => ({
          ...t,
          previousMemorySummary: t.memorySummary,
          memorySummary: summary,
          updatedAt: Date.now(),
        }));
        notify('Updated rolling memory summary', {
          label: 'Undo',
          onUndo: () => {
            updateThread(threadId, (t) => ({
              ...t,
              memorySummary: t.previousMemorySummary ?? '',
              previousMemorySummary: undefined,
              updatedAt: Date.now(),
            }));
          },
        });
      } else {
        notify('Model returned an empty summary.');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Auto-summarize failed.');
    } finally {
      summarizingRef.current = false;
      setIsSummarizing(false);
    }
  };

  const handleBuildSceneDigest = async (threadId: string, mode: 'local' | 'ai') => {
    if (mode === 'ai' && (isSummarizing || summarizingRef.current)) return;
    const target = await requireHydratedThread(threadId, 'build a scene digest');
    if (!target) return;
    if (mode === 'ai' && (isSummarizing || summarizingRef.current)) return;
    const current = latestStoreRef.current;
    const char = current.characters.find((c) => c.id === target.characterId) ?? activeCharacter;
    const targetPersona =
      current.personas.find((p) => p.id === target.personaId) ?? activeChatPersona;
    const targetPreset =
      current.presets.find((p) => p.id === current.activePresetId) ?? activePreset;
    const {
      buildLocalSceneDigest,
      computeInt8Embedding,
      encodeDigestVector,
      extractSalientKeywords,
      getNextDigestRange,
    } = await import('./core/memoryRecall');
    const range =
      getNextDigestRange(target.messages.length, target.sceneDigests ?? [], 8, 10) ??
      (target.messages.length >= 2
        ? getNextDigestRange(target.messages.length, target.sceneDigests ?? [], 0, 10)
        : null);
    if (!range) {
      notify('No un-digested turns available yet.');
      return;
    }

    if (mode === 'local') {
      const digest = buildLocalSceneDigest({
        messages: target.messages,
        rangeStart: range.start,
        rangeEnd: range.end,
        userName: targetPersona.name,
        charName: char?.name ?? 'Character',
      });
      if (!digest) {
        notify('Selected turns had no text to compress.');
        return;
      }
      updateThread(threadId, (t) => ({
        ...t,
        sceneDigests: [...(t.sceneDigests ?? []), digest],
        updatedAt: Date.now(),
      }));
      notify(`Built local Scene Digest for turns #${range.start}–#${range.end}`);
      return;
    }

    summarizingRef.current = true;
    setIsSummarizing(true);
    try {
      const transcript = target.messages
        .slice(range.start, range.end + 1)
        .filter((m) => m.role !== 'system' && !m.ooc)
        .map((m) => {
          const who = m.role === 'user' ? targetPersona.name : m.speakerName || char?.name || 'AI';
          return `${who}: ${m.swipes[m.activeSwipeIndex] ?? ''}`;
        })
        .join('\n\n');
      if (!transcript.trim()) {
        notify('Selected turns had no text to compress.');
        return;
      }
      const compressed = await runQuietPrompt({
        systemInstruction:
          'Compress this roleplay scene into a tight factual episodic memory card (max 85 words). Capture names, promises, discoveries, injuries, items, and location changes. Output plain concise facts only.',
        prompt: `Scene turns #${range.start}–#${range.end}:\n${transcript}\n\nEpisodic digest:`,
        preset: targetPreset,
        backend: current.backendConfig,
        secrets: current.secrets,
        maxTokens: 220,
      });
      if (!compressed.trim()) {
        notify('Model returned an empty digest.');
        return;
      }
      const keywords = extractSalientKeywords(compressed, 6);
      const titleKeys = keywords.slice(0, 3).join(', ');
      const title = titleKeys
        ? `Turns #${range.start}–#${range.end} · ${titleKeys}`
        : `Turns #${range.start}–#${range.end}`;
      const vec = encodeDigestVector(computeInt8Embedding(`${titleKeys} ${compressed}`));
      const digest = {
        id: makeId('dig'),
        rangeStart: range.start,
        rangeEnd: range.end,
        title,
        text: compressed.trim(),
        keywords,
        vec,
        createdAt: Date.now(),
      };
      updateThread(threadId, (t) => ({
        ...t,
        sceneDigests: [...(t.sceneDigests ?? []), digest],
        updatedAt: Date.now(),
      }));
      notify(`Saved AI Scene Digest for turns #${range.start}–#${range.end}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'AI digest failed.');
    } finally {
      summarizingRef.current = false;
      setIsSummarizing(false);
    }
  };

  const handleAiUpdateStateTracker = async (threadId: string) => {
    const target = await requireHydratedThread(threadId, 'update the tracker');
    if (!target) return;
    const current = latestStoreRef.current;
    const baseChar = current.characters.find((c) => c.id === target.characterId) ?? activeCharacter;
    const char = baseChar ? resolveEffectiveCharacter(baseChar, target) : undefined;
    const targetPersona =
      current.personas.find((p) => p.id === target.personaId) ?? activeChatPersona;
    const targetPreset =
      current.presets.find((p) => p.id === current.activePresetId) ?? activePreset;
    const transcript = target.messages
      .slice(-12)
      .map((m) => {
        const who = m.role === 'user' ? targetPersona.name : m.speakerName || char?.name || 'AI';
        return `${who}: ${m.swipes[m.activeSwipeIndex] ?? ''}`;
      })
      .join('\n\n');
    try {
      const raw = await runQuietPrompt({
        systemInstruction:
          'Extract current scene state strictly as short "Key: Value" lines (max 6 lines). Suggested keys: Location, Time, Mood, Characters, Items, Goal. Output only the Key: Value lines.',
        prompt: `Current tracker:\n${(target.stateTracker ?? []).map((i) => `${i.key}: ${i.value}`).join('\n') || '(none)'}\n\nRecent transcript:\n${transcript}\n\nUpdated tracker lines:`,
        preset: targetPreset,
        backend: current.backendConfig,
        secrets: current.secrets,
        maxTokens: 200,
      });
      const parsed: StateTrackerEntry[] = raw
        .split(/\r?\n/)
        .map((line) => line.replace(/^[-*•]\s*/, '').trim())
        .map((line) => {
          const idx = line.indexOf(':');
          if (idx <= 0) return null;
          return { key: line.slice(0, idx).trim().slice(0, 32), value: line.slice(idx + 1).trim().slice(0, 140) };
        })
        .filter((item): item is StateTrackerEntry => Boolean(item && item.key && item.value))
        .slice(0, 10);
      if (parsed.length > 0) {
        updateThread(threadId, (t) => ({ ...t, stateTracker: parsed, updatedAt: Date.now() }));
        notify(`Updated scene tracker (${parsed.length} items)`);
      } else {
        notify('Could not parse tracker updates from model reply.');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Tracker update failed.');
    }
  };

  const handleSendSideChat = async (threadId: string, promptText: string) => {
    const clean = promptText.trim();
    if (!clean) return;
    const target = await requireHydratedThread(threadId, 'send a side-chat message');
    if (!target) return;
    const currentStore = latestStoreRef.current;
    const baseChar = currentStore.characters.find((c) => c.id === target.characterId) ?? activeCharacter;
    const char = baseChar ? resolveEffectiveCharacter(baseChar, target) : undefined;
    const targetPersona =
      currentStore.personas.find((p) => p.id === target.personaId) ?? activeChatPersona;
    const targetPreset =
      currentStore.presets.find((p) => p.id === currentStore.activePresetId) ??
      currentStore.presets[0] ??
      activePreset;
    const userEntry = {
      id: makeId('side'),
      role: 'user' as const,
      content: clean,
      createdAt: Date.now(),
    };
    updateThread(threadId, (t) => ({
      ...t,
      sideChat: [...(t.sideChat ?? []), userEntry],
      updatedAt: Date.now(),
    }));
    const recentStory = target.messages
      .slice(-14)
      .map((m) => {
        const who = m.role === 'user' ? targetPersona.name : m.speakerName || char?.name || 'AI';
        return `${who}: ${m.swipes[m.activeSwipeIndex] ?? ''}`;
      })
      .join('\n\n');
    const priorSide = (target.sideChat ?? [])
      .slice(-8)
      .map((s) => `${s.role === 'user' ? 'User' : 'Assistant'}: ${s.content}`)
      .join('\n');
    try {
      const reply = await runQuietPrompt({
        systemInstruction:
          'You are a concise out-of-character story assistant helping the user brainstorm, recall details, or check continuity for their roleplay. Stay brief and helpful. Do not advance the story.',
        prompt: `Character: ${char?.name ?? 'Character'}\n${target.memorySummary ? `Summary: ${target.memorySummary}\n` : ''}Recent story:\n${recentStory}\n\n${priorSide ? `Previous OOC chat:\n${priorSide}\n\n` : ''}User question: ${clean}`,
        preset: targetPreset,
        backend: currentStore.backendConfig,
        secrets: currentStore.secrets,
        maxTokens: 320,
      });
      if (reply) {
        updateThread(threadId, (t) => ({
          ...t,
          sideChat: [
            ...(t.sideChat ?? []),
            { id: makeId('side'), role: 'assistant', content: reply, createdAt: Date.now() },
          ],
          updatedAt: Date.now(),
        }));
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Side-chat request failed.');
    }
  };

  const flushActiveOocBuffer = useCallback(() => {
    const active = activeOocBufferRef.current;
    if (!active) return;
    activeOocBufferRef.current = null;
    streamBufferStore.clear(active.messageId, active.slotRunId);
    const partial = active.accumulated.trim();
    updateThread(active.threadId, (t) =>
      partial ? updateActiveSwipeText(t, active.messageId, partial, false) : deleteMessage(t, active.messageId)
    );
  }, [updateThread]);

  const handleStopOocStreaming = useCallback(() => {
    flushActiveOocBuffer();
    oocRunIdRef.current += 1;
    oocAbortRef.current?.abort();
    oocAbortRef.current = null;
    setIsOocStreaming(false);
    setActiveOocStreamingMessageId(null);
    setActiveOocStreamingThreadId(null);
  }, [flushActiveOocBuffer]);

  const handleSendOocMessage = async (
    threadId: string,
    promptText: string,
    persist = false
  ) => {
    const clean = promptText.trim();
    if (!clean) return;
    if (getSecretVaultStatus().locked && latestStoreRef.current.backendConfig.activeBackend !== 'gemini') {
      notify('Secrets vault is locked — unlock it in Connections → Secrets first.');
      return;
    }
    const target = await requireHydratedThread(threadId, 'send an OOC message');
    if (!target) return;
    const currentStore = latestStoreRef.current;

    const baseChar =
      currentStore.characters.find((c) => c.id === target.characterId) ?? activeCharacter;
    if (!baseChar) return;
    const char = resolveEffectiveCharacter(baseChar, target);
    const personaForThread =
      currentStore.personas.find((p) => p.id === target.personaId) ?? activeChatPersona;
    const groupMembers =
      target.isGroup && target.groupMemberIds?.length
        ? target.groupMemberIds
            .map((id) => currentStore.characters.find((c) => c.id === id))
            .filter((c): c is CharacterCard => Boolean(c))
        : undefined;

    // Flush & cancel any in-flight OOC request cleanly before starting the new one
    flushActiveOocBuffer();
    oocAbortRef.current?.abort();

    const userMsg: ChatMessage = {
      ...createMessage('user', clean),
      ooc: true,
      ...(persist ? { oocPersist: true } : {}),
    };
    const aiMsg: ChatMessage = {
      ...createMessage('assistant', ''),
      ooc: true,
    };

    updateThread(threadId, (t) => ({
      ...t,
      messages: [...t.messages, userMsg, aiMsg],
      updatedAt: Date.now(),
    }));

    const controller = new AbortController();
    oocAbortRef.current = controller;
    const runId = ++oocRunIdRef.current;
    // Negative slotRunId guarantees zero overlap with positive main-RP stream runIds
    const slotRunId = -runId;
    activeOocBufferRef.current = {
      threadId,
      messageId: aiMsg.id,
      slotRunId,
      accumulated: '',
    };
    streamBufferStore.begin(threadId, aiMsg.id, slotRunId);
    setActiveOocStreamingThreadId(threadId);
    setActiveOocStreamingMessageId(aiMsg.id);
    setIsOocStreaming(true);

    const effectivePreset =
      currentStore.presets.find((p) => p.id === currentStore.activePresetId) ?? activePreset;
    const oocPreset: SamplingPreset = {
      ...effectivePreset,
      maxTokens:
        currentStore.backendConfig.activeBackend === 'gemini'
          ? effectivePreset.maxTokens > 0
            ? effectivePreset.maxTokens
            : 0
          : effectivePreset.maxTokens > 0
            ? Math.min(effectivePreset.maxTokens, 600)
            : 450,
    };
    const activeModelName =
      currentStore.backendConfig.activeBackend === 'gemini'
        ? currentStore.backendConfig.geminiModel
        : currentStore.backendConfig.activeBackend === 'anthropic'
          ? currentStore.backendConfig.anthropic?.model || 'claude-sonnet-5-6'
          : currentStore.backendConfig.activeBackend === 'llamacpp'
            ? currentStore.backendConfig.llamaCpp.model
            : currentStore.backendConfig.openaiCompat.model;

    const oocLore = resolveLorebooksForThread(
      currentStore,
      target,
      personaForThread,
      baseChar
    );

    const assembled = assembleOocPrompt({
      character: char,
      persona: personaForThread,
      preset: oocPreset,
      globalBook: oocLore.globalBook,
      extraBooks: oocLore.extraBooks,
      includeCharacterBook: oocLore.includeCharacterBook,
      globalLoreSettings: currentStore.globalLoreSettings,
      messages: target.messages,
      oocUserMessage: clean,
      memorySummary: target.memorySummary,
      stateTracker: target.stateTracker,
      groupMembers,
      stripOocTags: currentStore.settings.stripOocTags,
      reasoning: currentStore.backendConfig.reasoning,
    });

    let accumulated = '';
    const startedAt = performance.now();
    let firstTokenAt: number | null = null;

    try {
      await streamCompletion({
        assembled,
        preset: oocPreset,
        backend: currentStore.backendConfig,
        secrets: currentStore.secrets,
        callbacks: {
          signal: controller.signal,
          onDelta: (delta) => {
            if (oocRunIdRef.current !== runId) return;
            if (firstTokenAt === null) firstTokenAt = performance.now();
            accumulated += delta;
            if (activeOocBufferRef.current?.slotRunId === slotRunId) {
              activeOocBufferRef.current.accumulated = accumulated;
            }
            streamBufferStore.update(aiMsg.id, slotRunId, { text: accumulated });
          },
        },
      });
      if (oocRunIdRef.current !== runId) return;
      if (activeOocBufferRef.current?.slotRunId === slotRunId) {
        activeOocBufferRef.current = null;
      }
      streamBufferStore.clear(aiMsg.id, slotRunId);

      const finalText = accumulated.trim();
      if (!finalText) {
        updateThread(threadId, (t) => deleteMessage(t, aiMsg.id));
        notify('OOC model returned an empty reply. Check your provider settings or try again.');
        return;
      }

      const finishedAt = performance.now();
      const durationMs = Math.max(1, Math.round(finishedAt - startedAt));
      const ttftMs = firstTokenAt !== null ? Math.round(firstTokenAt - startedAt) : durationMs;
      const estTokens = estimateTokens(finalText);
      const tps = Number(((estTokens / durationMs) * 1000).toFixed(1));
      updateThread(threadId, (t) => {
        let next = updateActiveSwipeText(t, aiMsg.id, finalText, false);
        next = updateActiveSwipeStats(next, aiMsg.id, {
          ttftMs,
          durationMs,
          tokens: estTokens,
          tps,
          model: activeModelName,
        });
        return next;
      });
    } catch (err) {
      if (oocRunIdRef.current !== runId) return;
      if (activeOocBufferRef.current?.slotRunId === slotRunId) {
        activeOocBufferRef.current = null;
      }
      streamBufferStore.clear(aiMsg.id, slotRunId);
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (!accumulated.trim()) {
          updateThread(threadId, (t) => deleteMessage(t, aiMsg.id));
        } else {
          updateThread(threadId, (t) => updateActiveSwipeText(t, aiMsg.id, accumulated.trim(), false));
        }
        return;
      }
      if (!accumulated.trim()) {
        updateThread(threadId, (t) => deleteMessage(t, aiMsg.id));
      } else {
        updateThread(threadId, (t) => updateActiveSwipeText(t, aiMsg.id, accumulated.trim(), false));
      }
      notify(err instanceof Error ? err.message : 'OOC request failed');
    } finally {
      if (oocRunIdRef.current === runId) {
        oocAbortRef.current = null;
        if (activeOocBufferRef.current?.slotRunId === slotRunId) {
          activeOocBufferRef.current = null;
        }
        streamBufferStore.clear(aiMsg.id, slotRunId);
        setIsOocStreaming(false);
        setActiveOocStreamingMessageId(null);
        setActiveOocStreamingThreadId(null);
      }
    }
  };

  const handleToggleOocPersist = useCallback(
    (msgId: string) => {
      const tid = activeThreadIdRef.current;
      if (!tid) return;
      updateThread(tid, (t) => toggleOocPersist(t, msgId));
    },
    [updateThread]
  );

  const handleAiDraftLore = async (text: string) => {
    const current = latestStoreRef.current;
    const targetPreset =
      current.presets.find((p) => p.id === current.activePresetId) ?? activePreset;
    const raw = await runQuietPrompt({
      systemInstruction:
        'Extract one concise lorebook entry from the snippet. Return ONLY valid JSON with keys "name" (string), "keys" (array of 2-5 short trigger keywords), and "content" (concise factual summary, 1-3 sentences).',
      prompt: text.slice(0, 1200),
      preset: targetPreset,
      backend: current.backendConfig,
      secrets: current.secrets,
      maxTokens: 240,
    });
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('Model did not return JSON.');
    const parsed = stripPrototypeKeys(
      JSON.parse(jsonMatch[0]) as { name?: string; keys?: string[]; content?: string }
    );
    return {
      name: String(parsed.name ?? '').trim(),
      keys: Array.isArray(parsed.keys) ? parsed.keys.map((k) => String(k).trim()).filter(Boolean) : [],
      content: String(parsed.content ?? '').trim(),
    };
  };

  const handleSaveDraftLore = (target: { kind: 'character' | 'book'; bookId?: string }, entry: LoreEntry) => {
    if (target.kind === 'character' && activeCharacter) {
      setStore((prev) => ({
        ...prev,
        characters: prev.characters.map((c) =>
          c.id === activeCharacter.id
            ? {
                ...c,
                character_book: {
                  ...c.character_book,
                  entries: [...c.character_book.entries, entry],
                },
                updatedAt: Date.now(),
              }
            : c
        ),
      }));
      notify(`Added "${entry.name || entry.keys[0]}" to character book`);
    } else if (target.kind === 'book' && target.bookId) {
      setStore((prev) => ({
        ...prev,
        standaloneBooks: prev.standaloneBooks.map((b) =>
          b.id === target.bookId ? { ...b, entries: [...b.entries, entry] } : b
        ),
      }));
      notify(`Added "${entry.name || entry.keys[0]}" to lorebook`);
    }
  };

  const handleImportJsonl = (imported: ChatThread) => {
    setStore((prev) => ({
      ...prev,
      threads: [imported, ...prev.threads],
      activeCharacterId: imported.characterId,
      activeThreadId: imported.id,
    }));
    notify(`Imported "${imported.branchName}" (${imported.messages.length} msgs)`);
  };

  const latestRegenerateRef = useRef<(override?: Partial<BackendConfig>) => Promise<void>>(async () => {});

  const handleRegenerateLast = async (backendOverride?: Partial<BackendConfig>) => {
    if (isStreaming || !activeThread) return;
    if (!ensureSecretVaultUnlocked(backendOverride)) return;
    const thread = await requireHydratedThread(activeThread.id, 'regenerate this reply');
    if (!thread || thread.messages.length === 0) return;
    const last = [...thread.messages].reverse().find((m) => !m.ooc && m.role !== 'system');
    if (!last || last.role !== 'assistant') return;

    const speaker = last.speakerId
      ? latestStoreRef.current.characters.find((c) => c.id === last.speakerId)
      : undefined;
    const updated = appendSwipeAndSelect(thread, last.id, '');
    setStore((prev) => ({
      ...prev,
      threads: prev.threads.map((t) => (t.id === updated.id ? updated : t)),
    }));

    await runGeneration(updated.id, last.id, updated.messages, speaker, backendOverride, {
      isRegen: true,
    });
  };
  useLayoutEffect(() => {
    latestRegenerateRef.current = handleRegenerateLast;
  });

  const stableRegenerateLast = useCallback((backendOverride?: Partial<BackendConfig>) => {
    void latestRegenerateRef.current(backendOverride);
  }, []);

  const handleForkAt = useCallback(
    (msgId: string) => {
      const current = latestStoreRef.current;
      const tid = activeThreadIdRef.current;
      const thread = current.threads.find((t) => t.id === tid);
      const char =
        current.characters.find((c) => c.id === current.activeCharacterId) ?? current.characters[0];
      if (!thread || !char) return;
      if (thread._summaryOnly) {
        void ensureThreadHydrated(thread.id);
        notify('Loading chat history — try branching again in a moment.');
        return;
      }
      const existingForks = current.threads.filter((t) => t.characterId === char.id).length;
      const forked = forkBranchFromMessage(thread, msgId, `Branch ${existingForks + 1}`);
      setStore((prev) => ({
        ...prev,
        threads: [forked, ...prev.threads],
        activeThreadId: forked.id,
      }));
      notify(`Branched into ${forked.branchName}`);
    },
    [ensureThreadHydrated, notify, setStore]
  );

  const handleSwipeChatMessage = useCallback(
    (msgId: string, delta: -1 | 1) => {
      const tid = activeThreadIdRef.current;
      if (tid) updateThread(tid, (t) => swipeMessage(t, msgId, delta));
    },
    [updateThread]
  );

  const handleDeleteSwipeMessage = useCallback(
    (msgId: string, swipeIdx?: number) => {
      const tid = activeThreadIdRef.current;
      const prevThread = latestStoreRef.current.threads.find((t) => t.id === tid);
      const prevMsg = prevThread?.messages.find((m) => m.id === msgId);
      if (!tid || !prevThread || !prevMsg) return;
      const snapshotMsg: ChatMessage = {
        ...prevMsg,
        swipes: [...prevMsg.swipes],
        ...(prevMsg.swipesReasoning ? { swipesReasoning: [...prevMsg.swipesReasoning] } : {}),
        ...(prevMsg.swipesStats ? { swipesStats: [...prevMsg.swipesStats] } : {}),
        ...(prevMsg.starredSwipes ? { starredSwipes: [...prevMsg.starredSwipes] } : {}),
      };
      const prevIndex = prevThread.messages.findIndex((m) => m.id === msgId);
      updateThread(tid, (t) => deleteSwipe(t, msgId, swipeIdx));
      notify('Deleted swipe', {
        label: 'Undo',
        onUndo: () =>
          updateThread(tid, (t) => {
            const existingIdx = t.messages.findIndex((m) => m.id === msgId);
            if (existingIdx >= 0) {
              const nextMessages = [...t.messages];
              nextMessages[existingIdx] = snapshotMsg;
              return { ...t, messages: nextMessages, updatedAt: Date.now() };
            }
            const nextMessages = [...t.messages];
            nextMessages.splice(Math.min(prevIndex, nextMessages.length), 0, snapshotMsg);
            return { ...t, messages: nextMessages, updatedAt: Date.now() };
          }),
      });
    },
    [notify, updateThread]
  );

  const handleToggleStarSwipeMessage = useCallback(
    (msgId: string, swipeIdx?: number) => {
      const tid = activeThreadIdRef.current;
      if (tid) updateThread(tid, (t) => toggleStarSwipe(t, msgId, swipeIdx));
    },
    [updateThread]
  );

  const handleTogglePinChatMessage = useCallback(
    (msgId: string) => {
      const tid = activeThreadIdRef.current;
      if (tid) updateThread(tid, (t) => togglePinMessage(t, msgId));
    },
    [updateThread]
  );

  const handleSaveEditChatMessage = useCallback(
    (msgId: string, rawText: string) => {
      const tid = activeThreadIdRef.current;
      const prevThread = latestStoreRef.current.threads.find((t) => t.id === tid);
      const prevMsg = prevThread?.messages.find((m) => m.id === msgId);
      const prevText = prevMsg ? prevMsg.swipes[prevMsg.activeSwipeIndex] : undefined;
      if (tid) updateThread(tid, (t) => updateActiveSwipeText(t, msgId, rawText));
      if (tid && prevText !== undefined && prevText !== rawText) {
        notify('Saved edit', {
          label: 'Undo',
          onUndo: () => updateThread(tid, (t) => updateActiveSwipeText(t, msgId, prevText, false)),
        });
      } else {
        notify('Saved edit');
      }
    },
    [notify, updateThread]
  );

  const handleDeleteChatMessage = useCallback(
    (msgId: string) => {
      const tid = activeThreadIdRef.current;
      const prevThread = latestStoreRef.current.threads.find((t) => t.id === tid);
      const prevIndex = prevThread?.messages.findIndex((m) => m.id === msgId) ?? -1;
      if (!tid || !prevThread || prevIndex < 0) return;
      const deletedMsg = prevThread.messages[prevIndex];
      updateThread(tid, (t) => deleteMessage(t, msgId));
      notify('Deleted message', {
        label: 'Undo',
        onUndo: () =>
          updateThread(tid, (t) => {
            if (t.messages.some((m) => m.id === deletedMsg.id)) return t;
            const nextMessages = [...t.messages];
            nextMessages.splice(Math.min(prevIndex, nextMessages.length), 0, deletedMsg);
            return { ...t, messages: nextMessages, updatedAt: Date.now() };
          }),
      });
    },
    [notify, updateThread]
  );

  const handleResetSettingsOnly = () => {
    setStore((prev) => ({
      ...prev,
      settings: { ...DEFAULT_USER_SETTINGS },
    }));
    notify('Reset Settings tab to defaults');
  };

  const handleResetModelOnly = () => {
    setStore((prev) => ({
      ...prev,
      backendConfig: { ...DEFAULT_BACKEND_CONFIG },
      presets: DEFAULT_PRESETS.map((p) => ({ ...p })),
      activePresetId: DEFAULT_PRESETS[0].id,
    }));
    notify('Reset Model tab to defaults');
  };

  const handleResetSystemOnly = () => {
    setStore((prev) => ({
      ...prev,
      presets: DEFAULT_PRESETS.map((p) => ({ ...p })),
      activePresetId: DEFAULT_PRESETS[0].id,
      backendConfig: {
        ...prev.backendConfig,
        enableStreaming: DEFAULT_BACKEND_CONFIG.enableStreaming,
        promptManager: {
          ...DEFAULT_PROMPT_MANAGER,
          profiles: DEFAULT_PROMPT_MANAGER.profiles.map((prof) => ({
            ...prof,
            blocks: prof.blocks.map((b) => ({ ...b })),
          })),
        },
      },
      settings: {
        ...prev.settings,
        importCardTags: DEFAULT_USER_SETTINGS.importCardTags,
        preferCharPrompt: DEFAULT_USER_SETTINGS.preferCharPrompt,
        preferCharInstructions: DEFAULT_USER_SETTINGS.preferCharInstructions,
        spoilerFreeMode: DEFAULT_USER_SETTINGS.spoilerFreeMode,
      },
    }));
    notify('Reset System tab to defaults');
  };

  const handleResetWorkspace = () => {
    if (tabStandbyRef.current) return;
    handleStopStreaming();
    handleStopOocStreaming();
    setStreamError(null);
    const fresh = createInitialState();
    if (persistTimerRef.current) {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    idbReadFailedRef.current = false;
    clearAllComposerDrafts();
    try {
      localStorage.removeItem(WHITEBOARD_STATE_KEY);
      localStorage.removeItem(WHITEBOARD_SESSIONS_KEY);
    } catch {
      // Ignore storage errors
    }
    clearAssetCache();
    workerEvictThreadSlab();
    void clearAllOfflineCaches();
    setStore(fresh);
    void (async () => {
      try {
        await clearIndexedDBStore();
        await persistStoreState(fresh);
      } catch (err) {
        notify(
          `Workspace reset locally, but failed to update storage: ${err instanceof Error ? err.message : 'storage error'}`
        );
      }
    })();
    setChatOpen(false);
    setActiveTab('characters');
    notify('Reset everything to starter defaults');
  };

  const handleToggleGlobalBookId = (bookId: string) => {
    setStore((prev) => {
      const exists = prev.activeGlobalBookIds.includes(bookId);
      return {
        ...prev,
        activeGlobalBookIds: exists
          ? prev.activeGlobalBookIds.filter((id) => id !== bookId)
          : [...prev.activeGlobalBookIds, bookId],
      };
    });
  };

  const handleDeleteAllLorebooks = () => {
    setStore((prev) => ({
      ...prev,
      standaloneBooks: [],
      activeGlobalBookIds: [],
      globalBook: { ...prev.globalBook, entries: [] },
      personas: prev.personas.map((p) =>
        p.linkedLorebookId ? { ...p, linkedLorebookId: undefined } : p
      ),
      characters: prev.characters.map((c) => ({
        ...c,
        linkedLorebookId: undefined,
        character_book: { ...c.character_book, entries: [] },
      })),
    }));
    notify('Deleted all lorebooks and scripts');
  };

  const handleCreateStandaloneBook = (
    name?: string,
    options?: {
      format?: 'lorebook' | 'script';
      scriptCode?: string;
      description?: string;
    }
  ): string => {
    const isScript = options?.format === 'script';
    const id = `${isScript ? 'script' : 'book'}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const nextNum = store.standaloneBooks.length + 1;
    const book: CharacterBook = {
      id,
      name: name?.trim() || (isScript ? `Script ${nextNum}` : `Lorebook ${nextNum}`),
      description: options?.description ?? '',
      format: isScript ? 'script' : 'lorebook',
      scriptCode: isScript ? (options?.scriptCode ?? '') : undefined,
      enabled: false,
      revealed: true,
      useGlobalSettings: true,
      scan_depth: store.globalLoreSettings.scanDepth,
      token_budget: store.globalLoreSettings.tokenBudget,
      recursive_scanning: store.globalLoreSettings.recursiveScanning,
      insertionStrategy: store.globalLoreSettings.insertionStrategy,
      maxRecursionSteps: store.globalLoreSettings.maxRecursionSteps,
      entries: [],
      extensions: {},
    };
    setStore((prev) => ({
      ...prev,
      standaloneBooks: [...prev.standaloneBooks, book],
    }));
    notify(`Created ${book.name} (globally off)`);
    return id;
  };

  const handleImportStandaloneBook = (book: CharacterBook): string => {
    const id =
      book.id ||
      `${book.format === 'script' ? 'script' : 'book'}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const saved: CharacterBook = { ...book, id, enabled: false, revealed: true };
    setStore((prev) => ({
      ...prev,
      standaloneBooks: [...prev.standaloneBooks, saved],
    }));
    return id;
  };

  const handleImportStandaloneBooks = (books: CharacterBook[]): number => {
    if (!books.length) return 0;
    const now = Date.now();
    setStore((prev) => {
      const seenIds = new Set(prev.standaloneBooks.map((b) => b.id));
      const prepared: CharacterBook[] = books.map((book, idx) => {
        let nextId =
          book.id && !seenIds.has(book.id)
            ? book.id
            : `${book.format === 'script' ? 'script' : 'book'}-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
        while (seenIds.has(nextId)) {
          nextId = `${book.format === 'script' ? 'script' : 'book'}-${now}-${idx}-${Math.random().toString(36).slice(2, 7)}`;
        }
        seenIds.add(nextId);
        return {
          ...book,
          id: nextId,
          enabled: false,
          revealed: true,
        };
      });
      return {
        ...prev,
        standaloneBooks: [...prev.standaloneBooks, ...prepared],
      };
    });
    return books.length;
  };

  const handleAddSecret = (label: string, rawValue: string): string => {
    const entry: SecretEntry = {
      id: `secret-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: label.trim(),
      value: rawValue.trim(),
      maskedPreview: maskSecretValue(rawValue),
      createdAt: Date.now(),
    };
    setStore((prev) => ({
      ...prev,
      secrets: [entry, ...prev.secrets],
    }));
    notify(`Added secret "${entry.label}"`);
    return entry.id;
  };

  const handleDeleteSecret = (secretId: string) => {
    setStore((prev) => ({
      ...prev,
      secrets: prev.secrets.filter((s) => s.id !== secretId),
      backendConfig: {
        ...prev.backendConfig,
        geminiSecretId:
          prev.backendConfig.geminiSecretId === secretId ? '' : prev.backendConfig.geminiSecretId,
        llamaCpp: {
          ...prev.backendConfig.llamaCpp,
          secretId:
            prev.backendConfig.llamaCpp.secretId === secretId
              ? ''
              : prev.backendConfig.llamaCpp.secretId,
        },
        openaiCompat: {
          ...prev.backendConfig.openaiCompat,
          secretId:
            prev.backendConfig.openaiCompat.secretId === secretId
              ? ''
              : prev.backendConfig.openaiCompat.secretId,
        },
      },
    }));
    notify('Deleted secret');
  };

  const existingTags = useMemo(
    () =>
      Array.from(
        new Set([
          ...store.managedTags,
          ...store.characters.flatMap((c) => c.tags).filter(Boolean),
        ])
      ),
    [store.managedTags, store.characters]
  );

  const handleOpenCommandPalette = useCallback(() => setPaletteOpen(true), []);
  const handleBackToCharacters = useCallback(() => {
    setZenMode(false);
    setChatOpen(false);
  }, []);
  const handleOpenApiProfile = useCallback(() => setActiveTab('api'), []);
  const handleOpenLorebooks = useCallback(() => setActiveTab('lorebooks'), []);
  const handleUpdateSettingsPatch = useCallback(
    (patch: Partial<UserSettings>) =>
      setStore((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } })),
    [setStore]
  );
  const handleUpdateCharacterRecord = useCallback(
    (updated: CharacterCard) =>
      setStore((prev) => ({
        ...prev,
        characters: prev.characters.map((c) => (c.id === updated.id ? updated : c)),
      })),
    [setStore]
  );

  const handleDeleteThreadRef = useRef(handleDeleteThread);
  handleDeleteThreadRef.current = handleDeleteThread;
  const handleCreateNewChatRef = useRef(handleCreateNewChat);
  handleCreateNewChatRef.current = handleCreateNewChat;
  const activeCharacterIdRef = useRef(activeCharacter?.id ?? '');
  activeCharacterIdRef.current = activeCharacter?.id ?? '';

  const revealedGlobalCharBooks = useMemo(() => {
    const activeCharId = activeCharacter?.id ?? '';
    return store.characters
      .filter(
        (c) =>
          c.id !== activeCharId &&
          c.character_book.revealed === true &&
          c.character_book.entries.length > 0
      )
      .map((c) => ({
        id: `char:${c.id}`,
        name: c.character_book.name || `${c.name}'s Book`,
        entryCount: c.character_book.entries.length,
        isGlobal: store.activeGlobalBookIds.includes(`char:${c.id}`),
      }));
  }, [store.characters, store.activeGlobalBookIds, activeCharacter?.id]);

  const handleChatSelectPreset = useCallback(
    (presetId: string) => {
      setStore((prev) => ({ ...prev, activePresetId: presetId }));
      const picked = latestStoreRef.current.presets.find((p) => p.id === presetId);
      if (picked) notify(`Preset: ${picked.name}`);
    },
    [setStore, notify]
  );
  const handleChatUpdateBackendConfig = useCallback(
    (next: BackendConfig) => setStore((prev) => ({ ...prev, backendConfig: next })),
    [setStore]
  );
  const handleChatToggleLorebook = useCallback(
    (bookId: string) => {
      const tid = activeThreadIdRef.current;
      const t = workspaceStore.getThreadById(tid);
      if (!t) return;
      if (t._summaryOnly) {
        void ensureThreadHydrated(tid);
        notify('Loading chat history — try toggling lorebooks again in a moment.');
        return;
      }
      updateThread(tid, (curr) => {
        const prevIds = curr.chatLorebookIds ?? [];
        const has = prevIds.includes(bookId);
        return {
          ...curr,
          chatLorebookIds: has ? prevIds.filter((id) => id !== bookId) : [...prevIds, bookId],
        };
      });
    },
    [workspaceStore, ensureThreadHydrated, notify, updateThread]
  );
  const handleChatSetLorebookMode = useCallback(
    (mode: ChatLorebookMode) => {
      const tid = activeThreadIdRef.current;
      const t = workspaceStore.getThreadById(tid);
      if (!t) return;
      if (t._summaryOnly) {
        void ensureThreadHydrated(tid);
        notify('Loading chat history — try changing lorebook mode again in a moment.');
        return;
      }
      updateThread(tid, (curr) => ({ ...curr, lorebookMode: mode }));
    },
    [workspaceStore, ensureThreadHydrated, notify, updateThread]
  );
  const handleChatJumpToThreadMessage = useCallback(
    (threadId: string, msgId: string, swipeIdx?: number) => {
      const hit = workspaceStore.getThreadById(threadId);
      if (swipeIdx === undefined) {
        if (hit) {
          storeMutationVersionRef.current += 1;
          workspaceStore.selectActiveThread(threadId, hit.characterId);
        }
      } else {
        setStore((prev) => {
          const target = prev.threads.find((t) => t.id === threadId);
          if (!target) return prev;
          return {
            ...prev,
            activeCharacterId: target.characterId,
            activeThreadId: threadId,
            threads: prev.threads.map((t) => {
              if (t.id !== threadId || t._summaryOnly) return t;
              return {
                ...t,
                messages: t.messages.map((m) =>
                  m.id === msgId && swipeIdx >= 0 && swipeIdx < m.swipes.length
                    ? { ...m, activeSwipeIndex: swipeIdx }
                    : m
                ),
              };
            }),
          };
        });
      }
      if (hit?._summaryOnly) {
        void ensureThreadHydrated(threadId).then((full) => {
          if (!full || swipeIdx === undefined) return;
          updateThread(threadId, (t) => ({
            ...t,
            messages: t.messages.map((m) =>
              m.id === msgId && swipeIdx >= 0 && swipeIdx < m.swipes.length
                ? { ...m, activeSwipeIndex: swipeIdx }
                : m
            ),
          }));
        });
      }
    },
    [workspaceStore, setStore, ensureThreadHydrated, updateThread]
  );
  const handleChatDeleteCurrentThread = useCallback(() => {
    const targetId = activeThreadIdRef.current;
    if (!targetId) return;
    handleDeleteThreadRef.current(targetId);
    setChatOpen(false);
  }, []);
  const handleChatEnsureThreadsHydrated = useCallback(
    (ids: string[]) => void ensureThreadsHydrated(ids),
    [ensureThreadsHydrated]
  );
  const handleChatSelectThread = useCallback(
    (threadId: string) => {
      const target = workspaceStore.getThreadById(threadId);
      if (target?._summaryOnly) void ensureThreadHydrated(threadId);
      storeMutationVersionRef.current += 1;
      workspaceStore.selectActiveThread(threadId, target?.characterId);
    },
    [workspaceStore, ensureThreadHydrated]
  );
  const handleChatCreateNewChat = useCallback(
    (customName?: string) => handleCreateNewChatRef.current(activeCharacterIdRef.current, customName),
    []
  );
  const handleChatDeleteThread = useCallback((threadId: string) => {
    const charId = activeCharacterIdRef.current;
    const remainingForChar = latestStoreRef.current.threads.filter(
      (t) =>
        t.id !== threadId &&
        (t.characterId === charId || (t.isGroup && t.groupMemberIds?.includes(charId)))
    );
    handleDeleteThreadRef.current(threadId);
    if (remainingForChar.length === 0) {
      setChatOpen(false);
    }
  }, []);
  const handleChatSelectPersona = useCallback(
    (personaId: string) => {
      const tid = activeThreadIdRef.current;
      updateThread(tid, (t) => ({ ...t, personaId }));
      const picked = workspaceStore.getPersonaById(personaId);
      if (picked) notify(`Switched chat persona to ${picked.name}`);
    },
    [workspaceStore, updateThread, notify]
  );
  const handleChatSwitchToFlashLite = useCallback(() => {
    setStore((prev) => ({
      ...prev,
      backendConfig: {
        ...prev.backendConfig,
        geminiModel: 'gemini-3.5-flash-lite',
      },
    }));
    setStreamError(null);
    notify('Switched to Gemini 3.5 Flash Lite');
  }, [setStore, setStreamError, notify]);

  const tabs: Array<{
    id: AppTab;
    label: string;
    icon: React.ReactNode;
    monochrome?: boolean;
    iconOnly?: boolean;
  }> = [
    {
      id: 'system',
      label: 'System',
      icon: <SlidersHorizontal className="w-4 h-4" />,
    },
    {
      id: 'characters',
      label: 'Characters',
      icon: <Users className="w-4 h-4" />,
    },
    {
      id: 'personas',
      label: 'Personas',
      icon: <User className="w-4 h-4" />,
      monochrome: true,
    },
    {
      id: 'lorebooks',
      label: 'Lorebooks',
      icon: <BookOpen className="w-4 h-4" />,
    },
    {
      id: 'api',
      label: 'Provider',
      icon: <Plug className="w-4 h-4" />,
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: <Settings className="w-4 h-4" />,
    },
    ...(store.settings.showExtrasTab
      ? [
          {
            id: 'extras' as AppTab,
            label: 'Extras',
            icon: <Sparkles className="w-4 h-4" />,
            iconOnly: true,
          },
        ]
      : []),
  ];

  // Switching tabs must keep the active chatbox persistent; only <- or deleting the chat/card closes it.
  const handleTabSelect = (tabId: AppTab) => {
    setActiveTab(tabId);
  };

  // Optional mobile swipe on empty space to change top-level screens (explicitly disabled inside open chatbox).
  const swipeStartRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const handleShellTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    swipeStartRef.current = null;
    if (!store.settings.enableSwipeTabSwitch || chatOpen || paletteOpen) return;
    if (e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        'input, textarea, select, button, a, label, pre, code, [role="dialog"], [data-no-tab-swipe], .overflow-x-auto, .overflow-x-scroll'
      )
    ) {
      return;
    }
    const touch = e.touches[0];
    swipeStartRef.current = { x: touch.clientX, y: touch.clientY, t: Date.now() };
  };

  const handleShellTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || !store.settings.enableSwipeTabSwitch || chatOpen || paletteOpen) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const dt = Date.now() - start.t;
    if (dt > 450 || Math.abs(dx) < 72 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
    const tabIds = tabs.map((t) => t.id);
    const curIdx = tabIds.indexOf(activeTab);
    if (curIdx < 0) return;
    const nextIdx = dx < 0 ? curIdx + 1 : curIdx - 1;
    if (nextIdx >= 0 && nextIdx < tabIds.length) {
      setActiveTab(tabIds[nextIdx]);
    }
  };

  const isWorkspaceConfigured = useCallback((s: SableStoreState): boolean => {
    const hasKey = Boolean(
      s.secrets.length > 0 ||
        s.backendConfig.geminiSecretId?.trim() ||
        s.backendConfig.openaiCompat.apiKey?.trim() ||
        s.backendConfig.openaiCompat.secretId?.trim() ||
        s.backendConfig.llamaCpp.secretId?.trim() ||
        s.backendConfig.anthropic?.apiKey?.trim() ||
        s.backendConfig.anthropic?.secretId?.trim()
    );
    const hasRealChat = s.threads.some((t) => (t.messageCount ?? t.messages.length) > 1);
    return Boolean(hasKey || hasRealChat || s.settings.onboardingSeen);
  }, []);

  useEffect(() => {
    if (!idbReady || autoOnboardingCheckedRef.current) return;
    autoOnboardingCheckedRef.current = true;
    const current = latestStoreRef.current;
    if (!isWorkspaceConfigured(current)) {
      setQuickstartOpen(true);
    }
  }, [idbReady, isWorkspaceConfigured]);

  const handleHorseTap = useCallback(() => {
    const now = Date.now();
    const recent = horseTapTimesRef.current.filter((ts) => now - ts < 2500);
    recent.push(now);
    horseTapTimesRef.current = recent;
    if (recent.length >= 5) {
      horseTapTimesRef.current = [];
      const current = latestStoreRef.current;
      if (isWorkspaceConfigured(current)) {
        setChatOpen(false);
        setActiveTab('settings');
        setTourOpen(true);
      } else {
        setQuickstartOpen(true);
      }
    }
  }, [isWorkspaceConfigured]);

  if (!idbReady) {
    return (
      <div className="h-dvh w-full flex flex-col items-center justify-center gap-2 bg-[var(--bg-app)] text-[var(--text-primary)]">
        <span className="font-display text-lg font-semibold tracking-tight">Stable</span>
        <span className="text-xs text-[var(--text-muted)]">Loading local workspace...</span>
      </div>
    );
  }

  const effectiveZenMode = Boolean(zenMode && chatOpen && activeTab === 'characters');
  const isUltraZen = Boolean(store.settings.ultraZenMode);
  const inActiveChatView = Boolean(chatOpen && activeTab === 'characters');
  const showUltraZenBlob = isUltraZen && !inActiveChatView;
  const hideTopHeader = effectiveZenMode || isUltraZen;
  const showBrandLogo = store.settings.showBrandLogo !== false;
  const hideNavLabels = Boolean(store.settings.hideNavLabels);

  const handleStepTab = (delta: -1 | 1) => {
    const tabIds = tabs.map((t) => t.id);
    const curIdx = tabIds.indexOf(activeTab);
    if (curIdx < 0) return;
    const nextIdx = (curIdx + delta + tabIds.length) % tabIds.length;
    setActiveTab(tabIds[nextIdx]);
  };

  const activeShellId = normalizeShellId(store.settings.shellId);
  const shellPrefs = normalizeShellPrefs(store.settings.shellPrefs);
  const updateShellPrefs = (patch: Partial<typeof shellPrefs>) => {
    handleUpdateSettingsPatch({ shellPrefs: { ...shellPrefs, ...patch } });
  };
  const isFarrierShell = activeShellId === 'farrier' && !effectiveZenMode && !isUltraZen;
  const isArenaShell = activeShellId === 'arena' && !effectiveZenMode && !isUltraZen;
  const isAlmanacShell = activeShellId === 'almanac' && !effectiveZenMode && !isUltraZen;
  const isBridleShell = activeShellId === 'bridle' && !effectiveZenMode && !isUltraZen;
  const isDoubleStallShell = activeShellId === 'double-stall' && !effectiveZenMode && !isUltraZen;
  const activeTabLabel = tabs.find((t) => t.id === activeTab)?.label ?? 'Stable';
  const shellTabs = tabs.map((t) => ({
    id: t.id,
    label: t.label,
    icon: t.icon,
    iconOnly: t.iconOnly,
    monochrome: t.monochrome,
  }));
  const handleShellSelectCharacter = (charId: string) => {
    handleOpenOrCreateForChar(charId);
    setActiveTab('characters');
  };
  const handleShellSelectThread = (threadId: string) => {
    handleOpenThread(threadId);
    setActiveTab('characters');
  };
  const showClassicHeader = !hideTopHeader && !isFarrierShell && !isArenaShell && !isBridleShell;
  const splitActive = isDoubleStallShell && inActiveChatView;

  return (
    <WorkspaceStoreProvider store={workspaceStore}>
    <div
      inert={tabStandbyReason !== null}
      data-stable-shell={activeShellId}
      data-zen={effectiveZenMode ? 'true' : undefined}
      data-ultra-zen={isUltraZen ? 'true' : undefined}
      onTouchStart={handleShellTouchStart}
      onTouchEnd={handleShellTouchEnd}
      className={`stable-shell h-dvh w-full flex ${
        isFarrierShell ? 'flex-row' : 'flex-col'
      } bg-[var(--bg-app)] text-[var(--text-primary)] overflow-hidden`}
    >
      {/* Farrier (Studio Workbench) Left Rail + Live Roster */}
      {isFarrierShell && (
        <>
          <WorkbenchRail
            tabs={shellTabs}
            activeTab={activeTab}
            layoutId={activeLayoutPreset?.id ?? 'studio-classic'}
            collapsed={shellPrefs.railCollapsed}
            rosterOpen={shellPrefs.rosterOpen}
            inspectorOpen={shellPrefs.inspectorOpen}
            onSelectTab={(id) => handleTabSelect(id as AppTab)}
            onToggleCollapsed={() => updateShellPrefs({ railCollapsed: !shellPrefs.railCollapsed })}
            onToggleRoster={() => updateShellPrefs({ rosterOpen: !shellPrefs.rosterOpen })}
            onToggleInspector={() => updateShellPrefs({ inspectorOpen: !shellPrefs.inspectorOpen })}
            onOpenCustomize={() => setGlobalCustomizeOpen(true)}
            onOpenChatbox={() => setChatboxStudioOpen(true)}
            onHorseClick={() => {
              handleHorseTap();
              setActiveTab('characters');
            }}
          />
          <WorkbenchRoster
            characters={store.characters}
            threads={store.threads}
            activeCharacterId={activeCharacter?.id ?? null}
            activeThreadId={activeThread?.id ?? null}
            settings={store.settings}
            open={shellPrefs.rosterOpen}
            mobileOpen={mobileRosterOpen}
            onCloseMobile={() => setMobileRosterOpen(false)}
            onSelectCharacter={handleShellSelectCharacter}
            onSelectThread={handleShellSelectThread}
            onCreateCharacter={() => setEditorModal({ mode: 'create' })}
          />
        </>
      )}

      {/* Right Column Wrapper (full-width outside Farrier) */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
      {/* Bridle (Command Deck) Minimal Strip */}
      {isBridleShell && (
        <CommandDeckStrip
          tabs={shellTabs}
          activeTab={activeTab}
          activeLabel={inActiveChatView && activeCharacter ? `${activeTabLabel} / ${activeCharacter.name}` : activeTabLabel}
          layoutId={activeLayoutPreset?.id ?? 'studio-classic'}
          onSelectTab={(id) => handleTabSelect(id as AppTab)}
          onOpenCommandPalette={handleOpenCommandPalette}
          onOpenCustomize={() => setGlobalCustomizeOpen(true)}
          onOpenChatbox={() => setChatboxStudioOpen(true)}
          onHorseClick={() => {
            handleHorseTap();
            setActiveTab('characters');
          }}
        />
      )}

      {/* Farrier Compact Breadcrumb Strip (desktop + mobile drawer triggers) */}
      {isFarrierShell && (
        <header
          data-stable-region="header"
          className="h-11 shrink-0 flex items-center justify-between gap-2 px-3 sm:px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-header)]"
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileRosterOpen(true)}
              aria-label="Open roster"
              className="lg:hidden p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <PanelLeft className="w-4 h-4" />
            </button>
            <span className="text-xs font-medium text-[var(--text-muted)] hidden sm:inline">Farrier</span>
            <span className="text-xs text-[var(--text-muted)] hidden sm:inline">/</span>
            <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
              {inActiveChatView && activeCharacter ? activeCharacter.name : activeTabLabel}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setChatboxStudioOpen(true)}
              className="h-7 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] whitespace-nowrap"
            >
              <MessageSquareText className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span className="hidden sm:inline">Chatbox</span>
            </button>
            <button
              type="button"
              onClick={() => setGlobalCustomizeOpen(true)}
              className="h-7 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Customize</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileInspectorOpen(true)}
              aria-label="Open inspector"
              className="lg:hidden p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <PanelRight className="w-4 h-4" />
            </button>
            <PWAInstallButton />
          </div>
        </header>
      )}

      {/* Top Bar — Stable (Default), Almanac (Masthead), Double Stall */}
      <header
        data-stable-region="header"
        className={`stable-header ${isAlmanacShell ? 'h-13' : 'h-11'} shrink-0 ${
          !showClassicHeader ? 'hidden' : 'flex'
        } items-center justify-between gap-2 sm:gap-4 px-2.5 sm:px-5 border-b ${
          isAlmanacShell ? 'border-[var(--border-strong)] bg-[var(--bg-app)]' : 'border-[var(--border-subtle)] bg-[var(--bg-header)]'
        }`}
      >
        {showBrandLogo && (
          <button
            type="button"
            data-testid="header-horse-logo"
            onClick={() => {
              handleHorseTap();
              setActiveTab('characters');
            }}
            aria-label="Stable"
            title="Stable"
            className="stable-brand inline-flex items-center gap-2 justify-center rounded-lg p-1 text-[var(--text-primary)] hover:text-[var(--accent)] transition-colors whitespace-nowrap shrink-0"
          >
            <StableHorseLogo
              layoutId={activeLayoutPreset?.id ?? 'studio-classic'}
              className="w-5 h-5"
            />
            {isAlmanacShell && (
              <span className="font-display text-sm font-semibold tracking-tight hidden sm:inline">
                Stable
              </span>
            )}
          </button>
        )}

        {/* Single Compact Top Navigation */}
        <nav
          data-tour-target="nav-bar"
          data-stable-region="nav"
          aria-label="Primary workspace tabs"
          className="stable-nav flex-1 min-w-0 flex items-center md:justify-center gap-0.5 sm:gap-1 overflow-x-auto"
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            const iconOnly = Boolean(tab.iconOnly || hideNavLabels);
            const activeStyle = tab.monochrome
              ? 'stable-nav-tab-active bg-[var(--bg-hover)] text-[var(--text-primary)] border-b-2 border-[var(--text-primary)]'
              : isAlmanacShell
                ? 'stable-nav-tab-active text-[var(--text-primary)] border-b border-[var(--accent)]'
                : 'stable-nav-tab-active bg-[var(--bg-active)] text-[var(--text-primary)] border-b-2 border-[var(--accent)]';
            const idleStyle =
              'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]';

            return (
              <button
                key={tab.id}
                type="button"
                data-testid={tab.iconOnly ? 'tab-extras-icon' : `tab-${tab.id}`}
                onClick={() => handleTabSelect(tab.id)}
                aria-label={iconOnly ? tab.label : undefined}
                title={iconOnly ? tab.label : undefined}
                aria-current={isActive ? 'page' : undefined}
                className={`stable-nav-tab inline-flex items-center justify-center gap-1.5 ${
                  iconOnly ? 'px-2.5 min-w-[40px]' : 'px-2.5 sm:px-3'
                } ${isAlmanacShell ? 'h-13' : 'h-11'} text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive ? activeStyle : idleStyle
                }`}
              >
                {tab.icon}
                {!iconOnly && <span>{tab.label}</span>}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-1.5 shrink-0">
          {isAlmanacShell && inActiveChatView && (
            <button
              type="button"
              onClick={() => updateShellPrefs({ almanacNotesOpen: !shellPrefs.almanacNotesOpen })}
              className="hidden xl:inline-flex items-center h-7 px-2 rounded-md text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              {shellPrefs.almanacNotesOpen ? 'Hide notes' : 'Margin notes'}
            </button>
          )}
          <PWAInstallButton />
        </div>
      </header>

      {/* Center Stage Row (with optional Arena Portrait Rail, Double Stall Companion Pane, Almanac Margin Notes) */}
      <div
        ref={splitContainerRef}
        className="flex-1 min-h-0 min-w-0 flex flex-row overflow-hidden relative"
      >
      {isArenaShell && inActiveChatView && (
        <ArenaPortraitRail
          character={effectiveActiveCharacter ?? activeCharacter ?? null}
          thread={activeThread ?? null}
          settings={store.settings}
          visible={shellPrefs.arenaPortraitVisible}
          onOpenChatbox={() => setChatboxStudioOpen(true)}
          onOpenCustomize={() => setGlobalCustomizeOpen(true)}
          onToggleVisible={() => updateShellPrefs({ arenaPortraitVisible: !shellPrefs.arenaPortraitVisible })}
        />
      )}

      {splitActive && (
        <>
          <aside
            data-stable-region="split-pane"
            aria-label="Split companion pane"
            style={{ width: `var(--shell-split-ratio, ${shellPrefs.splitRatio}%)` }}
            className="hidden lg:flex flex-col shrink-0 h-full min-h-0 overflow-hidden bg-[var(--bg-surface)]"
          >
            <WorkbenchRoster
              characters={store.characters}
              threads={store.threads}
              activeCharacterId={activeCharacter?.id ?? null}
              activeThreadId={activeThread?.id ?? null}
              settings={store.settings}
              open={true}
              onSelectCharacter={handleShellSelectCharacter}
              onSelectThread={handleShellSelectThread}
              onCreateCharacter={() => setEditorModal({ mode: 'create' })}
            />
          </aside>
          <SplitDivider
            ratio={shellPrefs.splitRatio}
            containerRef={splitContainerRef}
            onChangeRatio={(next) => updateShellPrefs({ splitRatio: next })}
          />
        </>
      )}

      {/* Active Workspace Screen */}
      <div data-stable-region="stage" className="stable-main flex-1 min-h-0 min-w-0 flex flex-col relative">
        {activeTab === 'system' && (
          <ErrorBoundary scope="System">
          <Suspense fallback={<LazyViewFallback />}>
            <SystemView
              config={store.backendConfig}
              settings={store.settings}
              presets={store.presets}
              activePreset={activePreset}
              onUpdateConfig={(next) =>
                setStore((prev) => ({ ...prev, backendConfig: next }))
              }
              onUpdateSettings={(next: UserSettings) =>
                setStore((prev) => ({ ...prev, settings: next }))
              }
              onSelectPreset={(presetId) =>
                setStore((prev) => ({ ...prev, activePresetId: presetId }))
              }
              onUpdatePreset={(updated) =>
                setStore((prev) => ({
                  ...prev,
                  presets: prev.presets.map((p) =>
                    p.id === updated.id ? { ...updated, updatedAt: Date.now() } : p
                  ),
                }))
              }
              onCreatePreset={() => {
                const created: SamplingPreset = {
                  ...activePreset,
                  id: makeId('preset'),
                  name: `${activePreset.name} Copy`,
                  updatedAt: Date.now(),
                };
                setStore((prev) => ({
                  ...prev,
                  presets: [...prev.presets, created],
                  activePresetId: created.id,
                }));
                notify('Created sampling preset');
              }}
              onDeletePreset={(presetId) => {
                setStore((prev) => {
                  const remaining = prev.presets.filter((p) => p.id !== presetId);
                  if (remaining.length === 0) return prev;
                  const nextTombstones = {
                    ...(prev.settings.syncTombstones ?? {}),
                    presets: {
                      ...(prev.settings.syncTombstones?.presets ?? {}),
                      [presetId]: Date.now(),
                    },
                  };
                  return {
                    ...prev,
                    presets: remaining,
                    activePresetId:
                      prev.activePresetId === presetId ? remaining[0].id : prev.activePresetId,
                    settings: {
                      ...prev.settings,
                      syncTombstones: nextTombstones,
                    },
                  };
                });
                notify('Deleted preset');
              }}
              onResetSystem={handleResetSystemOnly}
              onNotify={notify}
            />
          </Suspense>
          </ErrorBoundary>
        )}

        {activeTab === 'extras' && store.settings.showExtrasTab && (
          <ErrorBoundary scope="Extras">
          <Suspense fallback={<LazyViewFallback />}>
            <ExtrasView
              settings={store.settings}
              onUpdateSettings={(next) => setStore((prev) => ({ ...prev, settings: next }))}
              onNotify={notify}
            />
          </Suspense>
          </ErrorBoundary>
        )}

        {activeTab === 'characters' && !chatOpen && (
          <CharactersView
            characters={store.characters}
            threads={store.threads}
            activePersona={activePersona}
            personas={store.personas}
            settings={store.settings}
            onOpenThread={handleOpenThread}
            onOpenOrCreateForChar={handleOpenOrCreateForChar}
            onCreateNewChat={handleCreateNewChat}
            onCreateRoom={handleCreateGroupChat}
            onDeleteThread={handleDeleteThread}
            onCreateCharacter={() => setEditorModal({ mode: 'create' })}
            onEditCharacter={(card) => setEditorModal({ mode: 'edit', card })}
            onDuplicateCharacter={handleDuplicateCharacter}
            onDeleteCharacter={handleDeleteCharacter}
            onImportCardFile={handleImportCardFile}
            onImportCardFiles={handleImportCardFiles}
            managedTags={store.managedTags}
            onCreateTag={(tag) => {
              const clean = tag.trim();
              if (!clean) return;
              setStore((prev) =>
                prev.managedTags.some((t) => t.toLowerCase() === clean.toLowerCase())
                  ? prev
                  : { ...prev, managedTags: [...prev.managedTags, clean] }
              );
            }}
            onRenameTag={(oldTag, newTag) => {
              const clean = newTag.trim();
              if (!clean) return;
              const oldLower = oldTag.toLowerCase();
              setStore((prev) => ({
                ...prev,
                managedTags: Array.from(
                  new Map(
                    prev.managedTags
                      .map((t) => (t.toLowerCase() === oldLower ? clean : t))
                      .map((t) => [t.toLowerCase(), t])
                  ).values()
                ),
                characters: prev.characters.map((c) => {
                  if (!c.tags.some((t) => t.toLowerCase() === oldLower)) return c;
                  const nextTags = Array.from(
                    new Map(
                      c.tags
                        .map((t) => (t.toLowerCase() === oldLower ? clean : t))
                        .map((t) => [t.toLowerCase(), t])
                    ).values()
                  );
                  return { ...c, tags: nextTags, updatedAt: Date.now() };
                }),
              }));
            }}
            onDeleteTag={(tag) => {
              const targetLower = tag.toLowerCase();
              setStore((prev) => ({
                ...prev,
                managedTags: prev.managedTags.filter((t) => t.toLowerCase() !== targetLower),
                characters: prev.characters.map((c) =>
                  c.tags.some((t) => t.toLowerCase() === targetLower)
                    ? {
                        ...c,
                        tags: c.tags.filter((t) => t.toLowerCase() !== targetLower),
                        updatedAt: Date.now(),
                      }
                    : c
                ),
              }));
            }}
            onToggleTagOnCharacter={(charId, tag) => {
              const targetLower = tag.toLowerCase();
              setStore((prev) => ({
                ...prev,
                characters: prev.characters.map((c) => {
                  if (c.id !== charId) return c;
                  const exists = c.tags.some((t) => t.toLowerCase() === targetLower);
                  return {
                    ...c,
                    tags: exists
                      ? c.tags.filter((t) => t.toLowerCase() !== targetLower)
                      : [...c.tags, tag],
                    updatedAt: Date.now(),
                  };
                }),
              }));
            }}
            onImportTagsPayload={(tags, assignmentsByName) => {
              setStore((prev) => {
                const tagMap = new Map<string, string>();
                for (const t of prev.managedTags) tagMap.set(t.toLowerCase(), t);
                for (const t of tags) {
                  if (!tagMap.has(t.toLowerCase())) tagMap.set(t.toLowerCase(), t);
                }
                for (const list of Object.values(assignmentsByName)) {
                  for (const t of list) {
                    if (!tagMap.has(t.toLowerCase())) tagMap.set(t.toLowerCase(), t);
                  }
                }
                const nextChars = prev.characters.map((c) => {
                  const matchKey = Object.keys(assignmentsByName).find(
                    (k) => k.toLowerCase() === c.name.toLowerCase()
                  );
                  if (!matchKey) return c;
                  const merged = new Map<string, string>();
                  for (const t of c.tags) merged.set(t.toLowerCase(), t);
                  for (const t of assignmentsByName[matchKey]) merged.set(t.toLowerCase(), t);
                  return { ...c, tags: Array.from(merged.values()), updatedAt: Date.now() };
                });
                return {
                  ...prev,
                  managedTags: Array.from(tagMap.values()),
                  characters: nextChars,
                };
              });
            }}
            onChangeViewMode={(mode) => handleUpdateSettingsPatch({ characterViewMode: mode })}
            onNotify={notify}
          />
        )}

        {chatOpen && activeCharacter && activeThread && (
          <div className={activeTab === 'characters' ? 'flex-1 min-h-0 min-w-0 flex flex-col overflow-x-hidden' : 'hidden'}>
            <ErrorBoundary scope="Chat" onReset={handleBackToCharacters}>
            <Suspense fallback={<LazyViewFallback />}>
              <ChatView
                character={effectiveActiveCharacter ?? activeCharacter}
                baseCharacter={activeCharacter}
                allCharacters={store.characters}
                thread={activeThread}
                characterThreads={characterThreads}
                allThreads={store.threads}
                persona={activeChatPersona}
                personas={store.personas}
                preset={activePreset}
                presets={store.presets}
                backendConfig={store.backendConfig}
                secrets={store.secrets}
                settings={store.settings}
                assembledPrompt={assembledPrompt}
                onSelectPreset={handleChatSelectPreset}
                onUpdateBackendConfig={handleChatUpdateBackendConfig}
                onOpenCommandPalette={handleOpenCommandPalette}
                onDeleteSwipe={handleDeleteSwipeMessage}
                onToggleStarSwipe={handleToggleStarSwipeMessage}
                onTogglePinMessage={handleTogglePinChatMessage}
                onAiUpdateStateTracker={handleAiUpdateStateTracker}
                onSendSideChat={handleSendSideChat}
                onSendOocMessage={handleSendOocMessage}
                isOocStreaming={isOocStreaming}
                onStopOocStreaming={handleStopOocStreaming}
                onToggleOocPersist={handleToggleOocPersist}
                onAiDraftLore={handleAiDraftLore}
                onSaveDraftLore={handleSaveDraftLore}
                onUpdateSettings={handleUpdateSettingsPatch}
                existingTags={existingTags}
                standaloneBooks={store.standaloneBooks}
                activeGlobalBookIds={store.activeGlobalBookIds}
                globalBook={store.globalBook}
                revealedGlobalCharBooks={revealedGlobalCharBooks}
                onToggleChatLorebook={handleChatToggleLorebook}
                onSetChatLorebookMode={handleChatSetLorebookMode}
                onJumpToThreadMessage={handleChatJumpToThreadMessage}
                isStreaming={isStreaming}
                activeStreamingMessageId={
                  activeStreamingThreadId === activeThread.id ? activeStreamingMessageId : null
                }
                activeOocStreamingMessageId={
                  activeOocStreamingThreadId === activeThread.id ? activeOocStreamingMessageId : null
                }
                isImpersonating={isImpersonating}
                isSummarizing={isSummarizing}
                streamError={streamError}
                onDismissError={handleDismissStreamError}
                onSendMessage={handleSendMessage}
                onContinueReply={handleContinueReply}
                onImpersonate={handleImpersonate}
                onGenerateAsSpeaker={handleGenerateAsSpeaker}
                onCreateCheckpoint={handleCreateCheckpoint}
                onRemoveCheckpoint={handleRemoveCheckpoint}
                onRespawnCheckpoint={handleRespawnCheckpoint}
                onUpdateThread={updateThread}
                onUpdateRoom={handleUpdateRoom}
                onSummarizeThread={handleSummarizeThread}
                onBuildSceneDigest={handleBuildSceneDigest}
                onImportJsonl={handleImportJsonl}
                onStopStreaming={handleStopStreaming}
                onRegenerateLast={stableRegenerateLast}
                onDeleteCurrentThread={handleChatDeleteCurrentThread}
                onSwipeMessage={handleSwipeChatMessage}
                onSaveEditMessage={handleSaveEditChatMessage}
                onDeleteMessage={handleDeleteChatMessage}
                onForkAtMessage={handleForkAt}
                onEnsureThreadsHydrated={handleChatEnsureThreadsHydrated}
                onSelectThread={handleChatSelectThread}
                onCreateNewChat={handleChatCreateNewChat}
                onDeleteThread={handleChatDeleteThread}
                onSelectPersona={handleChatSelectPersona}
                onUpdateCharacter={handleUpdateCharacterRecord}
                onDeleteCharacter={handleDeleteCharacter}
                canDeleteCharacter={store.characters.length > 0}
                onBackToCharacters={handleBackToCharacters}
                onOpenApiProfile={handleOpenApiProfile}
                onSwitchToFlashLite={handleChatSwitchToFlashLite}
                onOpenLorebooks={handleOpenLorebooks}
                pendingDiceRoll={pendingDiceRoll}
                diceTrayOpen={diceTrayOpen}
                onOpenTackRoom={() => setTackRoomModalOpen(true)}
                onOpenDiceTray={() => setDiceTrayOpen((v) => !v)}
                onOpenChatboxStudio={() => setChatboxStudioOpen(true)}
                onRollCommand={handleRollCommand}
                onRunTackRoomScript={handleRunTackRoomScript}
                onResumePendingDiceRoll={() => setDiceTrayOpen(true)}
                onDismissPendingDiceRoll={handleDismissPendingDiceRoll}
                zenMode={effectiveZenMode}
                ultraZenMode={isUltraZen}
                onSetZenMode={setZenMode}
                onNotify={notify}
              />
            </Suspense>
            </ErrorBoundary>
          </div>
        )}

        {activeTab === 'personas' && (
          <ErrorBoundary scope="Personas">
          <Suspense fallback={<LazyViewFallback />}>
            <PersonasView
              personas={store.personas}
              personaGroups={store.personaGroups}
              activePersonaId={activePersona.id}
              defaultPersonaId={defaultPersonaId}
              activeCharName={activeCharacter?.name ?? 'Character'}
              avatarShape={store.settings.avatarShape}
              forbidExternalMedia={store.settings.forbidExternalMedia}
              mediaCompressionPreset={store.settings.mediaCompressionPreset}
              standaloneBooks={store.standaloneBooks}
              onSelectPersona={(id) =>
                setStore((prev) => ({ ...prev, activePersonaId: id }))
              }
              onSetDefaultPersona={(id) => {
                setStore((prev) => ({ ...prev, defaultPersonaId: id }));
                const target = store.personas.find((p) => p.id === id);
                if (target) notify(`Set "${target.name}" as default persona for new chats`);
              }}
              onUpdatePersona={(updated: UserPersona) =>
                setStore((prev) => ({
                  ...prev,
                  personas: prev.personas.map((p) =>
                    p.id === updated.id ? updated : p
                  ),
                }))
              }
              onCreatePersonaGroup={(name) => {
                const trimmed = name.trim();
                if (!trimmed) return;
                setStore((prev) => {
                  const exists = prev.personaGroups.some(
                    (g) => g.toLowerCase() === trimmed.toLowerCase()
                  );
                  if (exists) return prev;
                  return {
                    ...prev,
                    personaGroups: [...prev.personaGroups, trimmed],
                  };
                });
                notify(`Created group "${trimmed}"`);
              }}
              onDeletePersonaGroup={(name) => {
                const target = name.trim().toLowerCase();
                setStore((prev) => ({
                  ...prev,
                  personaGroups: prev.personaGroups.filter(
                    (g) => g.toLowerCase() !== target
                  ),
                  personas: prev.personas.map((p) =>
                    (p.group ?? '').trim().toLowerCase() === target
                      ? { ...p, group: undefined, updatedAt: Date.now() }
                      : p
                  ),
                }));
                notify(`Removed group "${name}"`);
              }}
              onCreatePersona={() => {
                const created: UserPersona = {
                  id: `persona-${Date.now()}`,
                  name: 'New Persona',
                  description: '',
                  pronouns: {
                    sub: 'they',
                    obj: 'them',
                    poss: 'their',
                    poss_p: 'theirs',
                    ref: 'themself',
                  },
                  updatedAt: Date.now(),
                };
                setStore((prev) => ({
                  ...prev,
                  personas: [...prev.personas, created],
                  activePersonaId: created.id,
                  defaultPersonaId: prev.defaultPersonaId || created.id,
                }));
                notify('Created persona');
              }}
              onDeletePersona={(id) => {
                setStore((prev) => {
                  const remaining = prev.personas.filter((p) => p.id !== id);
                  return {
                    ...prev,
                    personas: remaining,
                    activePersonaId:
                      prev.activePersonaId === id ? (remaining[0]?.id ?? '') : prev.activePersonaId,
                    defaultPersonaId:
                      prev.defaultPersonaId === id ? (remaining[0]?.id ?? '') : prev.defaultPersonaId,
                  };
                });
                scheduleBackgroundAssetGc();
                notify('Deleted persona');
              }}
              onDeleteAllPersonas={() => {
                setStore((prev) => ({
                  ...prev,
                  personas: [],
                  activePersonaId: '',
                  defaultPersonaId: '',
                }));
                scheduleBackgroundAssetGc();
                notify('Deleted all personas');
              }}
              onNotify={notify}
            />
          </Suspense>
          </ErrorBoundary>
        )}

        {activeTab === 'lorebooks' && (
          <ErrorBoundary scope="Lorebooks">
          <Suspense fallback={<LazyViewFallback />}>
            <LorebookView
              characters={store.characters}
              personas={store.personas}
              standaloneBooks={store.standaloneBooks}
              activeGlobalBookIds={store.activeGlobalBookIds}
              globalLoreSettings={store.globalLoreSettings}
              assembledPrompt={assembledPrompt}
              onUpdateCharacter={(updated) =>
                setStore((prev) => ({
                  ...prev,
                  characters: prev.characters.map((c) =>
                    c.id === updated.id ? updated : c
                  ),
                }))
              }
              onUpdateGlobalLoreSettings={(next) =>
                setStore((prev) => ({ ...prev, globalLoreSettings: next }))
              }
              onToggleGlobalBookId={handleToggleGlobalBookId}
              onCreateStandaloneBook={handleCreateStandaloneBook}
              onImportStandaloneBook={handleImportStandaloneBook}
              onImportStandaloneBooks={handleImportStandaloneBooks}
              onUpdateStandaloneBook={(bookId, updated) =>
                setStore((prev) => ({
                  ...prev,
                  standaloneBooks: prev.standaloneBooks.map((b) =>
                    b.id === bookId ? updated : b
                  ),
                }))
              }
              onDeleteStandaloneBook={(bookId) => {
                setStore((prev) => ({
                  ...prev,
                  standaloneBooks: prev.standaloneBooks.filter((b) => b.id !== bookId),
                  activeGlobalBookIds: prev.activeGlobalBookIds.filter((id) => id !== bookId),
                  personas: prev.personas.map((p) =>
                    p.linkedLorebookId === bookId ? { ...p, linkedLorebookId: undefined } : p
                  ),
                  characters: prev.characters.map((c) =>
                    c.linkedLorebookId === bookId ? { ...c, linkedLorebookId: undefined } : c
                  ),
                }));
                notify('Deleted lorebook');
              }}
              onDeleteAllLorebooks={handleDeleteAllLorebooks}
              onNotify={notify}
            />
          </Suspense>
          </ErrorBoundary>
        )}

        {activeTab === 'api' && (
          <ErrorBoundary scope="Provider Connections">
          <Suspense fallback={<LazyViewFallback />}>
            <ConnectionsView
              config={store.backendConfig}
              secrets={store.secrets}
              presets={store.presets}
              activePreset={activePreset}
              onUpdateConfig={(next) =>
                setStore((prev) => ({ ...prev, backendConfig: next }))
              }
              onAddSecret={handleAddSecret}
              onDeleteSecret={handleDeleteSecret}
              onReplaceSecrets={(entries) =>
                setStore((prev) => ({ ...prev, secrets: entries }))
              }
              onSelectPreset={(presetId) =>
                setStore((prev) => ({ ...prev, activePresetId: presetId }))
              }
              onResetModelOnly={handleResetModelOnly}
              onNotify={notify}
            />
          </Suspense>
          </ErrorBoundary>
        )}

        {activeTab === 'settings' && (
          <ErrorBoundary scope="Settings">
          <Suspense fallback={<LazyViewFallback />}>
            <SettingsView
              store={store}
              settings={store.settings}
              onUpdateSettings={(next: UserSettings) =>
                setStore((prev) => {
                  const prevLight = isLightTheme(prev.settings.theme, prev.settings.customCss);
                  const nextLight = isLightTheme(next.theme, next.customCss);
                  if (prevLight === nextLight) {
                    return { ...prev, settings: next };
                  }
                  const prevDefaults = getThemeProseDefaults(prev.settings.theme, prev.settings.customCss);
                  const nextDefaults = getThemeProseDefaults(next.theme, next.customCss);
                  const remapIfDefault = (currentVal: string, prevDef: string, nextDef: string) =>
                    currentVal.toLowerCase() === prevDef.toLowerCase() ? nextDef : currentVal;
                  return {
                    ...prev,
                    settings: {
                      ...next,
                      quoteColor: remapIfDefault(next.quoteColor, prevDefaults.quoteColor, nextDefaults.quoteColor),
                      actionColor: remapIfDefault(next.actionColor, prevDefaults.actionColor, nextDefaults.actionColor),
                      boldColor: remapIfDefault(next.boldColor, prevDefaults.boldColor, nextDefaults.boldColor),
                      proseColor: remapIfDefault(next.proseColor, prevDefaults.proseColor, nextDefaults.proseColor),
                      codeColor: remapIfDefault(next.codeColor, prevDefaults.codeColor, nextDefaults.codeColor),
                    },
                  };
                })
              }
              onSelectTheme={(t) => handleSelectTheme(t, true)}
              onImportBackup={(restored) => {
                if (tabStandbyRef.current) return;
                idbReadFailedRef.current = false;
                workerEvictThreadSlab();
                setChatOpen(false);
                void migrateInlineMediaToAssets(restored)
                  .then((res) => {
                    if (!tabStandbyRef.current) setStore(res.state);
                  })
                  .catch(() => {
                    if (!tabStandbyRef.current) setStore(restored);
                  });
              }}
              onApplyOptimizedStore={(next) => {
                if (tabStandbyRef.current) return;
                setStore(next);
              }}
              onResetSettingsOnly={handleResetSettingsOnly}
              onResetWorkspace={handleResetWorkspace}
              onNotify={notify}
              onHorseTap={handleHorseTap}
              onOpenTackRoom={() => setTackRoomModalOpen(true)}
            />
          </Suspense>
          </ErrorBoundary>
        )}
      </div>{/* End Stage */}

      {isAlmanacShell && inActiveChatView && (
        <AlmanacMarginNotes
          character={effectiveActiveCharacter ?? activeCharacter ?? null}
          thread={activeThread ?? null}
          personaName={activeChatPersona.name}
          assembledPrompt={assembledPrompt}
          open={shellPrefs.almanacNotesOpen}
          onToggleOpen={() => updateShellPrefs({ almanacNotesOpen: !shellPrefs.almanacNotesOpen })}
          onOpenChatbox={() => setChatboxStudioOpen(true)}
        />
      )}
      </div>{/* End Center Stage Row */}

      {isArenaShell && (
        <ArenaFloatingDock
          tabs={shellTabs}
          activeTab={activeTab}
          onSelectTab={(id) => handleTabSelect(id as AppTab)}
          onOpenCustomize={() => setGlobalCustomizeOpen(true)}
          onOpenChatbox={() => setChatboxStudioOpen(true)}
        />
      )}
      </div>{/* End Right Column Wrapper */}

      {/* Farrier (Studio Workbench) Right Context Inspector */}
      {isFarrierShell && (
        <ContextInspector
          character={effectiveActiveCharacter ?? activeCharacter ?? null}
          thread={activeThread ?? null}
          personas={store.personas}
          activePersonaId={activeChatPersona.id}
          presets={store.presets}
          activePresetId={activePreset.id}
          assembledPrompt={assembledPrompt}
          settings={store.settings}
          open={shellPrefs.inspectorOpen}
          mobileOpen={mobileInspectorOpen}
          onCloseMobile={() => setMobileInspectorOpen(false)}
          onSelectPersona={handleChatSelectPersona}
          onSelectPreset={handleChatSelectPreset}
          onOpenChatbox={() => setChatboxStudioOpen(true)}
          onOpenCustomize={() => setGlobalCustomizeOpen(true)}
          onOpenCommandPalette={handleOpenCommandPalette}
          onOpenDice={() => setDiceTrayOpen((v) => !v)}
          onOpenTackRoom={() => setTackRoomModalOpen(true)}
          onEditCharacter={(card) => setEditorModal({ mode: 'edit', card })}
        />
      )}

      {/* Shared Tack Room Manager Modal (accessible from Settings or Chat Header) */}
      {tackRoomModalOpen && (
        <ErrorBoundary scope="Tack Room" compact onReset={() => setTackRoomModalOpen(false)}>
          <Suspense fallback={null}>
            <TackRoomModal
              open={tackRoomModalOpen}
              tackRoom={store.settings.tackRoom ?? DEFAULT_TACK_ROOM_SETTINGS}
              onChangeTackRoom={(nextTackRoom: TackRoomSettings) =>
                handleUpdateSettingsPatch({ tackRoom: nextTackRoom })
              }
              onClose={() => setTackRoomModalOpen(false)}
              onNotify={notify}
              onTestDiceRoll={() => {
                setTackRoomModalOpen(false);
                setDiceTrayOpen(true);
              }}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Lazy-Loaded Slide-Out Dice Side Tray */}
      {diceTrayOpen && (
        <ErrorBoundary scope="Dice Tray" compact onReset={() => setDiceTrayOpen(false)}>
          <Suspense fallback={null}>
            <DiceSideTray
              open={diceTrayOpen}
              config={getActiveDiceRollConfig(store.settings.tackRoom)}
              pendingRoll={pendingDiceRoll}
              pendingDraft={pendingDiceDraft}
              lastManualRoll={lastManualDiceRoll}
              recentRolls={activeThread ? (recentDiceRollsByThread[activeThread.id] ?? []) : []}
              canSendToStory={Boolean(activeThread && chatOpen && !isStreaming)}
              onClose={() => setDiceTrayOpen(false)}
              onRoll={(params) => handleExecuteDiceRoll(params)}
              onContinueWithDraft={handleContinueWithDraftDiceRoll}
              onSendRecordToStory={handleSendManualDiceToAi}
              onDismissPending={handleDismissPendingDiceRoll}
              onOpenTackRoom={() => {
                setDiceTrayOpen(false);
                setTackRoomModalOpen(true);
              }}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      <HorseQuickstartModal
        open={quickstartOpen}
        layoutId={activeLayoutPreset?.id ?? 'studio-classic'}
        config={store.backendConfig}
        persona={activeChatPersona}
        onSaveProvider={({ backend, apiKey, baseUrl }) => {
          let secretId: string | undefined;
          if (apiKey) {
            const label =
              backend === 'gemini'
                ? 'Gemini Quickstart'
                : backend === 'anthropic'
                  ? 'Anthropic Quickstart'
                  : backend === 'llamacpp'
                    ? 'llama.cpp Quickstart'
                    : 'OpenAI-compat Quickstart';
            secretId = handleAddSecret(label, apiKey);
          }
          setStore((prev) => {
            const nextCfg = { ...prev.backendConfig, activeBackend: backend };
            if (backend === 'gemini') {
              if (secretId) nextCfg.geminiSecretId = secretId;
            } else if (backend === 'anthropic') {
              nextCfg.anthropic = {
                ...DEFAULT_ANTHROPIC_CONFIG,
                ...nextCfg.anthropic,
                ...(secretId ? { secretId } : {}),
              };
            } else if (backend === 'llamacpp') {
              nextCfg.llamaCpp = {
                ...nextCfg.llamaCpp,
                ...(baseUrl ? { baseUrl } : {}),
                ...(secretId ? { secretId } : {}),
              };
            } else {
              nextCfg.openaiCompat = {
                ...nextCfg.openaiCompat,
                ...(baseUrl ? { baseUrl } : {}),
                ...(secretId ? { secretId } : {}),
              };
            }
            return { ...prev, backendConfig: nextCfg };
          });
        }}
        onSavePersona={({ name, description }) => {
          setStore((prev) => {
            const targetId = prev.activePersonaId || prev.personas[0]?.id;
            if (!targetId) return prev;
            return {
              ...prev,
              personas: prev.personas.map((p) =>
                p.id === targetId ? { ...p, name, description, updatedAt: Date.now() } : p
              ),
            };
          });
        }}
        onFinishToTour={() => {
          handleUpdateSettingsPatch({ onboardingSeen: true });
          setQuickstartOpen(false);
          setChatOpen(false);
          setActiveTab('settings');
          window.setTimeout(() => setTourOpen(true), 120);
        }}
        onSkip={() => {
          handleUpdateSettingsPatch({ onboardingSeen: true });
          setQuickstartOpen(false);
        }}
      />

      <HorseSpotlightTour
        open={tourOpen}
        layoutId={activeLayoutPreset?.id ?? 'studio-classic'}
        onClose={() => {
          handleUpdateSettingsPatch({ onboardingSeen: true });
          setTourOpen(false);
        }}
      />

      {showUltraZenBlob && !isArenaShell && (
        <UltraZenBlobNav
          tabs={tabs.map((t) => ({ id: t.id, label: t.label, icon: t.icon }))}
          activeTab={activeTab}
          onSelectTab={(id) => handleTabSelect(id as AppTab)}
          onStepTab={handleStepTab}
        />
      )}

      {chatboxStudioOpen && (
        <Suspense fallback={null}>
          <ChatboxStudioModal
            settings={store.settings}
            onPatchSettings={handleUpdateSettingsPatch}
            onClose={() => setChatboxStudioOpen(false)}
          />
        </Suspense>
      )}

      {globalCustomizeOpen && (
        <Suspense fallback={null}>
          <ThemePickerModal
            currentTheme={store.settings.theme}
            currentCustomCss={store.settings.customCss || ''}
            settings={store.settings}
            onPatchSettings={handleUpdateSettingsPatch}
            onSelectTheme={(t) => handleSelectTheme(t, true)}
            onSelectLayout={(preset) => {
              const nextSettings = applyLayoutPresetToSettings(store.settings, preset);
              setStore((prev) => ({ ...prev, settings: nextSettings }));
              notify(
                preset.id === 'studio-classic'
                  ? 'Reset layout to Studio Classic'
                  : `Applied ${preset.label} layout`
              );
            }}
            onClose={() => setGlobalCustomizeOpen(false)}
          />
        </Suspense>
      )}

      {/* Draft-First Create / Edit Character Modal */}
      {editorModal && (
        <ErrorBoundary scope="Character Editor" compact onReset={() => setEditorModal(null)}>
        <Suspense fallback={null}>
          <CharacterEditorModal
            mode={editorModal.mode}
            initialCard={editorModal.mode === 'edit' ? editorModal.card : undefined}
            existingTags={existingTags}
            standaloneBooks={store.standaloneBooks}
            settings={store.settings}
            onSave={handleSaveCharacterFromModal}
            onDelete={(charId) => {
              setEditorModal(null);
              handleDeleteCharacter(charId);
            }}
            onOpenLorebooks={() => {
              setEditorModal(null);
              setActiveTab('lorebooks');
            }}
            onCancel={() => setEditorModal(null)}
            onNotify={notify}
          />
        </Suspense>
        </ErrorBoundary>
      )}

      {/* Ask-on-Import Tag Selection Modal */}
      {pendingTagImport && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Select imported card tags"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="stable-modal-panel w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4">
            <div>
              <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Import tags for {pendingTagImport.card.name}
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Choose which tags to keep from this character card
                {pendingTagImportQueue.length > 1
                  ? ` (${pendingTagImportQueue.length - 1} more queued).`
                  : '.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto">
              {pendingTagImport.card.tags.map((tag) => {
                const active = pendingTagImport.selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() =>
                      setPendingTagImportQueue((prev) =>
                        prev.length === 0
                          ? prev
                          : [
                              {
                                ...prev[0],
                                selectedTags: active
                                  ? prev[0].selectedTags.filter((t) => t !== tag)
                                  : [...prev[0].selectedTags, tag],
                              },
                              ...prev.slice(1),
                            ]
                      )
                    }
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-muted)]'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() =>
                    setPendingTagImportQueue((prev) =>
                      prev.length === 0
                        ? prev
                        : [{ ...prev[0], selectedTags: [...prev[0].card.tags] }, ...prev.slice(1)]
                    )
                  }
                  className="text-[var(--accent)] hover:underline"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPendingTagImportQueue((prev) =>
                      prev.length === 0
                        ? prev
                        : [{ ...prev[0], selectedTags: [] }, ...prev.slice(1)]
                    )
                  }
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  None
                </button>
              </div>
              <div className="flex items-center gap-2 flex-wrap justify-end">
                <button
                  type="button"
                  onClick={() => setPendingTagImportQueue((prev) => prev.slice(1))}
                  className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
                >
                  {pendingTagImportQueue.length > 1 ? 'Skip' : 'Cancel'}
                </button>
                {pendingTagImportQueue.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const batch = pendingTagImportQueue.map((item) => ({
                        ...item.card,
                        tags: item.selectedTags,
                      }));
                      setPendingTagImportQueue([]);
                      finalizeCardImports(batch);
                    }}
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    Accept all ({pendingTagImportQueue.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const { card, selectedTags } = pendingTagImport;
                    setPendingTagImportQueue((prev) => prev.slice(1));
                    finalizeCardImport({ ...card, tags: selectedTags });
                  }}
                  className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)]"
                >
                  Import Card
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Global Ctrl+K Command Palette */}
      {paletteOpen && (
        <ErrorBoundary scope="Command Palette" compact onReset={() => setPaletteOpen(false)}>
        <Suspense fallback={null}>
          <CommandPalette
            open={paletteOpen}
            onClose={() => setPaletteOpen(false)}
            searchThreads={store.threads
              .filter((t) => !t._summaryOnly && t.messages.length > 0)
              .map((t): PaletteSearchThread => ({
                threadId: t.id,
                title: getThreadDisplayName(t, store.characters),
                messages: t.messages
                  .filter((m) => m.role !== 'system')
                  .map((m) => ({
                    id: m.id,
                    text: getActiveMessageText(m),
                    speaker:
                      m.role === 'user'
                        ? store.personas.find((p) => p.id === t.personaId)?.name || 'You'
                        : m.speakerName ||
                          store.characters.find((c) => c.id === t.characterId)?.name ||
                          'Assistant',
                  })),
              }))}
            onJumpToMessage={(threadId) => {
              const target = store.threads.find((t) => t.id === threadId);
              if (!target) return;
              if (target._summaryOnly) void ensureThreadHydrated(target.id);
              setStore((prev) => ({
                ...prev,
                activeCharacterId: target.characterId,
                activeThreadId: target.id,
              }));
              setActiveTab('characters');
              setChatOpen(true);
            }}
            actions={[
              ...store.characters.map((c): PaletteAction => ({
                id: `char-${c.id}`,
                group: 'Characters',
                label: getCharacterDisplayTitle(c),
                hint: c.tags[0] || 'Character',
                onSelect: () => {
                  const existing = store.threads.find((t) => !t.isGroup && t.characterId === c.id);
                  if (existing?._summaryOnly) {
                    void ensureThreadHydrated(existing.id);
                  }
                  setStore((prev) => ({
                    ...prev,
                    activeCharacterId: c.id,
                    ...(existing ? { activeThreadId: existing.id } : {}),
                  }));
                  setActiveTab('characters');
                  if (existing) setChatOpen(true);
                },
              })),
              ...store.threads.slice(0, 20).map((t): PaletteAction => ({
                id: `chat-${t.id}`,
                group: 'Chats',
                label: getThreadDisplayName(t, store.characters),
                hint: `${t._summaryOnly ? (t.messageCount ?? 0) : t.messages.length} msgs`,
                onSelect: () => {
                  if (t._summaryOnly) void ensureThreadHydrated(t.id);
                  setStore((prev) => ({
                    ...prev,
                    activeCharacterId: t.characterId,
                    activeThreadId: t.id,
                  }));
                  setActiveTab('characters');
                  setChatOpen(true);
                },
              })),
              ...store.presets.map((p): PaletteAction => ({
                id: `preset-${p.id}`,
                group: 'Presets',
                label: p.name,
                hint: p.id === activePreset.id ? 'Active' : 'Switch',
                onSelect: () => {
                  setStore((prev) => ({ ...prev, activePresetId: p.id }));
                  notify(`Preset: ${p.name}`);
                },
              })),
              ...store.personas.map((p): PaletteAction => ({
                id: `persona-${p.id}`,
                group: 'Personas',
                label: p.name,
                hint: activeThread && p.id === activeThread.personaId ? 'Active' : 'Use',
                onSelect: () => {
                  if (activeThread) {
                    updateThread(activeThread.id, (t) => ({ ...t, personaId: p.id }));
                    notify(`Switched chat persona to ${p.name}`);
                  } else {
                    setStore((prev) => ({ ...prev, activePersonaId: p.id }));
                  }
                },
              })),
              ...store.standaloneBooks.map((b): PaletteAction => ({
                id: `book-${b.id}`,
                group: 'Lorebooks',
                label: b.name || 'Lorebook',
                hint: b.format === 'script' ? 'Script' : 'Lorebook',
                onSelect: () => setActiveTab('lorebooks'),
              })),
              {
                id: 'act-toggle-avatar-place',
                group: 'Actions',
                label: `Avatar Placement → ${(store.settings.avatarPlacement ?? 'above') === 'above' ? 'Side' : 'Above'}`,
                onSelect: () => {
                  const next = (store.settings.avatarPlacement ?? 'above') === 'above' ? 'side' : 'above';
                  setStore((prev) => ({ ...prev, settings: { ...prev.settings, avatarPlacement: next } }));
                  notify(`Avatar placement: ${next}`);
                },
              },
              {
                id: 'act-toggle-colorful',
                group: 'Actions',
                label: `Colorful Editing → ${store.settings.colorfulEditing !== false ? 'Off' : 'On'}`,
                onSelect: () =>
                  setStore((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, colorfulEditing: prev.settings.colorfulEditing === false },
                  })),
              },
              {
                id: 'act-toggle-genstats',
                group: 'Actions',
                label: `Generation Stats (tok/s) → ${store.settings.showGenStats ? 'Off' : 'On'}`,
                onSelect: () =>
                  setStore((prev) => ({
                    ...prev,
                    settings: { ...prev.settings, showGenStats: !prev.settings.showGenStats },
                  })),
              },
              {
                id: 'act-tab-settings',
                group: 'Actions',
                label: 'Open Settings',
                onSelect: () => setActiveTab('settings'),
              },
              {
                id: 'act-tab-api',
                group: 'Actions',
                label: 'Open Connections / API',
                onSelect: () => setActiveTab('api'),
              },
              {
                id: 'act-tab-lore',
                group: 'Actions',
                label: 'Open Lorebooks & Scripts',
                onSelect: () => setActiveTab('lorebooks'),
              },
              {
                id: 'act-tab-system',
                group: 'Actions',
                label: 'Open System & Prompts',
                onSelect: () => setActiveTab('system'),
              },
            ]}
          />
        </Suspense>
        </ErrorBoundary>
      )}

      {/* Optional Proxy Access Token Modal (in-memory only, never persisted to localStorage) */}
      {authModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Enter server access token"
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAccessToken(authTokenDraft.trim());
              setAuthTokenDraft('');
              setAuthModalOpen(false);
              notify('Access token saved for this session.');
            }}
            className="stable-modal-panel w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-3"
          >
            <div>
              <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Server access token required
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                This proxy requires an access token. It is kept in memory for this tab only.
              </p>
            </div>
            <input
              type="password"
              autoFocus
              value={authTokenDraft}
              onChange={(e) => setAuthTokenDraft(e.target.value)}
              placeholder="Enter STABLE_ACCESS_TOKEN"
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setAuthTokenDraft('');
                  setAuthModalOpen(false);
                }}
                className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)]"
              >
                Unlock
              </button>
            </div>
          </form>
        </div>
      )}

      </div>
      {/* Duplicate / Handed-Over Tab Standby Lock Overlay (outside inert shell so it stays interactive) */}
      {tabStandbyReason && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Active tab session lock"
          data-testid="tab-standby-modal"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="stable-modal-panel w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-3">
            <div>
              <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                {tabStandbyReason === 'taken-over'
                  ? 'Session moved to another tab'
                  : 'Stable is already open in another tab'}
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-1.5 leading-relaxed">
                {tabStandbyReason === 'taken-over'
                  ? 'Another tab took over editing and flushed your latest changes. Editing and background saves are paused here so tabs never overwrite each other.'
                  : 'To keep your chats, characters, and images from overwriting each other across tabs, this duplicate tab is paused in read-only standby.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => void activateTabSession()}
                className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
              >
                Resume if other tab closed
              </button>
              <button
                type="button"
                onClick={() => {
                  clearTakeoverTimer();
                  takingOverRef.current = true;
                  broadcastTabControlEvent('TAKEOVER_REQUEST');
                  takeoverTimerRef.current = window.setTimeout(() => {
                    takeoverTimerRef.current = null;
                    if (takingOverRef.current) {
                      void activateTabSession().finally(() => {
                        if (!activeLeaseRef.current?.acquired) {
                          takingOverRef.current = false;
                        }
                      });
                    }
                  }, 450);
                }}
                className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)]"
              >
                Take over in this tab
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PWA Offline Banner */}
      <OfflineIndicator />

      {/* Centered Toast Feedback (isolated slice — never re-renders App) */}
      <ToastHost />
    </WorkspaceStoreProvider>
  );
}
