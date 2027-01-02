import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  Backpack,
  Bookmark,
  BookOpen,
  BookPlus,
  Brain,
  BrainCircuit,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  Coins,
  Columns2,

  Compass,
  Copy,
  Dices,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileImage,
  FileJson,
  FileText,
  Flame,
  GitBranch,
  Heart,
  Image as ImageIcon,
  ImagePlus,
  Info,
  Menu,
  MessageSquare,
  MessageSquareText,
  Minimize2,
  MoreVertical,
  Package,
  PanelRight,
  PenTool,
  Pin,
  Plus,
  RotateCcw,
  Scroll,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Star,
  Trash2,
  Terminal,
  Theater,
  Undo2,
  Upload,
  User,
  Users,
  Volume2,
  VolumeX,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import type {
  AssembledPrompt,
  BackendConfig,
  CharacterBook,
  CharacterCard,
  CharacterOverrideKey,
  ChatCheckpoint,
  ChatLorebookMode,
  ChatMessage,
  ChatThread,
  GroupReplyStrategy,
  LoreEntry,
  MacroContext,
  MemoryRecallMode,
  MessageAttachment,
  SamplingPreset,
  SceneDigest,
  SecretEntry,
  UserPersona,
  UserSettings,
} from '../types/sable';
import { getAccessToken, resolveSecretKey } from '../services/storage';
import { resolveMacros } from '../core/macros';
import { applyRegexRules, splitReasoning, stripHiddenTags } from '../core/prose';
import { ANTHROPIC_QUICK_MODELS, GEMINI_QUICK_MODELS } from '../core/providerUtils';
import {
  exportThreadAsHtml,
  exportThreadAsJsonl,
  exportThreadAsMarkdown,
  getRoomPlaceholderName,
  getThreadDisplayName,
  importThreadFromJsonl,
} from '../core/chatTree';
import {
  CHAT_LOREBOOK_MODE_ORDER,
  GLOBAL_DEFAULT_BOOK_ID,
  normalizeChatLorebookMode,
} from '../core/lorebookLite';
const IDLE_DURATION_MACRO_RE = /\{\{\s*idle_duration\b/i;
import { findMatchingCssPresetMeta } from '../core/cssPresetMeta';
import {
  DEFAULT_TACK_ROOM_SETTINGS,
  getActiveDiceRollConfig,
  getActiveStatusHudConfig,
  isTackRoomModuleActive,
  type TackRoomIconName,
} from '../core/tackRoom';
import type { StatusHudConfig } from '../core/statusHud';
import {
  compileTackRoomRuntime,
  mergeRegexRules,
  resolveActiveThemeTokens,
  resolveCharacterMoodAvatar,
  resolveEffectiveTackRoomSettings,
  type CompiledTackRoomCommand,
  type CompiledTackRoomHeaderAction,
} from '../core/tackRoomRuntime';
import { isLightTheme } from '../services/storage';
import { formatDiceRollOutcomeText, type PendingDiceRoll } from '../core/diceEngine';
import { estimateTokensCalibrated as estimateTokens } from '../core/tokenEstimator';
import {
  detectTokenizerFamily,
  isExactTokenizerLoaded,
  preloadCachedTokenizer,
  resolveTokenizerFamily,
} from '../core/bpeTokenizer';
import { executeStScript, parseStScript } from '../core/stScript';
import { detectMoodFromText } from '../core/vnExpressions';
import { compressAvatarFileToBlob, deferredDownload } from '../core/media';
import { resolveAssetToDataUrl, storeBlobAsAsset } from '../services/assetStore';
import { getActiveMessageText } from '../core/coreUtils';
import { DEFAULT_REASONING_CONFIG } from '../core/seedData';
import {
  CHARACTER_OVERRIDE_KEYS,
  estimateCardTokens,
  getCharacterDisplayTitle,
  getOverriddenCharacterKeys,
} from '../core/characters';
import {
  DEFAULT_CHAT_WINDOW_SIZE,
  DEFAULT_ESTIMATED_ROW_HEIGHT_PX,
  SLIDING_ACTIVATE_CHUNK_COUNT,
  buildChunkOffsets,
  computeSlidingChatWindow,
  estimateMessageHeightPx,
  resolveSlidingOverscan,
} from '../core/chatWindow';
import {
  DEFAULT_RECALL_BUDGET,
  DEFAULT_RECALL_TOP_K,
  computeDigestStorageBytes,
  getNextDigestRange,
} from '../core/recallLite';
import type { MemoryRecallResult } from '../core/memoryRecall';
import { workerRecallThreadMemory } from '../services/workerClient';
import { streamBufferStore } from '../core/streamBuffer';
import { AvatarPortrait, StackedRoomAvatars } from './AvatarPortrait';
import { BetaLabel } from './BetaLabel';
import { PortalMenu } from './PortalMenu';
import { SegmentedToggle } from './SegmentedToggle';
import {
  ImageLightboxModal,
  ScrollableFieldCard,
  TagChipEditor,
} from './CharacterFieldsShared';
import { ColorfulEditor } from './ColorfulEditor';
import { ProseText, parseProseBlocks, type FindHighlightOptions } from './ProseText';
import { getCachedMessageDisplay } from '../core/messageDisplayCache';
import { StreamingMessageBody } from './StreamingMessageBody';
import {
  AttachmentThumb,
  ChatComposer,
  type ChatComposerHandle,
  type StarCommandDef,
} from './ChatComposer';
import {
  GUIDED_BEATS,
  getProviderModelOptions,
  renderPortraitToPngBytes,
} from './chat/chatUtils';
import { MemoizedMessageRow } from './chat/MessageRow';

const ChangePersonaModal = lazy(() =>
  import('./chat/ChatModals').then((m) => ({ default: m.ChangePersonaModal }))
);
const CompareSwipesModal = lazy(() =>
  import('./chat/ChatModals').then((m) => ({ default: m.CompareSwipesModal }))
);
const ManageChatsModal = lazy(() =>
  import('./chat/ChatModals').then((m) => ({ default: m.ManageChatsModal }))
);
const NeuralRecallPanel = lazy(() =>
  import('./chat/NeuralRecallPanel').then((m) => ({ default: m.NeuralRecallPanel }))
);

const ChatTreeCanvas = lazy(() =>
  import('./ChatTreeCanvas').then((m) => ({ default: m.ChatTreeCanvas }))
);
const DraftLoreModal = lazy(() =>
  import('./DraftLoreModal').then((m) => ({ default: m.DraftLoreModal }))
);
const RichTextEditorModal = lazy(() =>
  import('./RichTextEditorModal').then((m) => ({ default: m.RichTextEditorModal }))
);
const SimpleMarkdownPreview = lazy(() =>
  import('./RichTextEditorModal').then((m) => ({ default: m.SimpleMarkdownPreview }))
);
const RoomEditorModal = lazy(() =>
  import('./RoomEditorModal').then((m) => ({ default: m.RoomEditorModal }))
);
const CardGalleryModal = lazy(() =>
  import('./CardGalleryModal').then((m) => ({ default: m.CardGalleryModal }))
);
const ExtrasWhiteboard = lazy(() =>
  import('./ExtrasWhiteboard').then((m) => ({ default: m.ExtrasWhiteboard }))
);
const StatusHudBar = lazy(() =>
  import('./StatusHudBar').then((m) => ({ default: m.StatusHudBar }))
);
const StatusHudOverlay = lazy(() =>
  import('./StatusHudOverlay').then((m) => ({ default: m.StatusHudOverlay }))
);
const VnStageBar = lazy(() =>
  import('./VnStageBar').then((m) => ({ default: m.VnStageBar }))
);
const ScriptLibraryModal = lazy(() =>
  import('./ScriptLibraryModal').then((m) => ({ default: m.ScriptLibraryModal }))
);

function renderTackRoomIcon(name: TackRoomIconName | undefined, className = 'w-3.5 h-3.5') {
  switch (name) {
    case 'heart':
      return <Heart className={className} />;
    case 'shield':
      return <Shield className={className} />;
    case 'coins':
      return <Coins className={className} />;
    case 'backpack':
      return <Backpack className={className} />;
    case 'flame':
      return <Flame className={className} />;
    case 'compass':
      return <Compass className={className} />;
    case 'scroll':
      return <Scroll className={className} />;
    case 'bolt':
      return <Zap className={className} />;
    case 'sliders':
      return <Sliders className={className} />;
    case 'wand':
      return <Wand2 className={className} />;
    case 'eye':
      return <Eye className={className} />;
    default:
      return <Sparkles className={className} />;
  }
}

interface ChatViewProps {
  character: CharacterCard;
  baseCharacter?: CharacterCard;
  allCharacters?: CharacterCard[];
  thread: ChatThread;
  characterThreads: ChatThread[];
  allThreads: ChatThread[];
  persona: UserPersona;
  personas: UserPersona[];
  preset: SamplingPreset;
  presets?: SamplingPreset[];
  onSelectPreset?: (presetId: string) => void;
  backendConfig: BackendConfig;
  secrets?: SecretEntry[];
  onUpdateBackendConfig?: (next: BackendConfig) => void;
  settings: UserSettings;
  onUpdateSettings?: (patch: Partial<UserSettings>) => void;
  assembledPrompt: AssembledPrompt;
  existingTags?: string[];
  isStreaming: boolean;
  activeStreamingMessageId?: string | null;
  activeOocStreamingMessageId?: string | null;
  isImpersonating?: boolean;
  isSummarizing?: boolean;
  streamError: string | null;
  onDismissError: () => void;
  onSendMessage: (text: string, attachments?: MessageAttachment[]) => void;
  onContinueReply: () => void;
  onImpersonate?: (fillComposer: (text: string) => void) => void;
  onGenerateAsSpeaker?: (charId: string) => void;
  onCreateCheckpoint?: (msgId: string, name?: string) => void;
  onRemoveCheckpoint?: (checkpointId: string) => void;
  onRespawnCheckpoint?: (threadId?: string, checkpointId?: string) => void;
  onUpdateThread: (threadId: string, updater: (t: ChatThread) => ChatThread) => void;
  onUpdateRoom?: (
    threadId: string,
    params: {
      name: string;
      memberIds: string[];
      strategy: GroupReplyStrategy;
      mutedIds?: string[];
      weights?: Record<string, number>;
      forcedNextSpeakerId?: string;
    }
  ) => void;
  onSummarizeThread?: (threadId: string) => void;
  onBuildSceneDigest?: (threadId: string, mode: 'local' | 'ai') => void | Promise<void>;
  onImportJsonl?: (thread: ChatThread) => void;
  onStopStreaming: () => void;
  onRegenerateLast: (backendOverride?: Partial<BackendConfig>) => void;
  onDeleteCurrentThread: () => void;
  onSwipeMessage: (msgId: string, delta: -1 | 1) => void;
  onDeleteSwipe?: (msgId: string, swipeIdx?: number) => void;
  onToggleStarSwipe?: (msgId: string, swipeIdx?: number) => void;
  onTogglePinMessage?: (msgId: string) => void;
  onSaveEditMessage: (msgId: string, rawText: string) => void;
  onDeleteMessage: (msgId: string) => void;
  onForkAtMessage: (msgId: string) => void;
  onSelectThread: (threadId: string) => void;
  onCreateNewChat: (customName?: string) => void;
  onDeleteThread: (threadId: string) => void;
  onSelectPersona: (personaId: string) => void;
  onUpdateCharacter: (updated: CharacterCard) => void;
  onDeleteCharacter: (charId: string) => void;
  canDeleteCharacter: boolean;
  onBackToCharacters: () => void;
  onOpenApiProfile: () => void;

  onSwitchToFlashLite: () => void;
  onOpenLorebooks: () => void;
  onNotify: (msg: string) => void;
  standaloneBooks?: CharacterBook[];
  activeGlobalBookIds?: string[];
  globalBook?: CharacterBook;
  revealedGlobalCharBooks?: Array<{
    id: string;
    name: string;
    entryCount: number;
    isGlobal: boolean;
  }>;
  onToggleChatLorebook?: (bookId: string) => void;
  onSetChatLorebookMode?: (mode: ChatLorebookMode) => void;
  onJumpToThreadMessage?: (threadId: string, msgId: string, swipeIdx?: number) => void;
  onAiUpdateStateTracker?: (threadId: string) => Promise<void>;
  onSendSideChat?: (threadId: string, promptText: string) => Promise<void>;
  onSendOocMessage?: (threadId: string, promptText: string, persist?: boolean) => Promise<void>;
  isOocStreaming?: boolean;
  onStopOocStreaming?: () => void;
  onToggleOocPersist?: (msgId: string) => void;
  onAiDraftLore?: (text: string) => Promise<{ name: string; keys: string[]; content: string }>;
  onSaveDraftLore?: (target: { kind: 'character' | 'book'; bookId?: string }, entry: LoreEntry) => void;
  onEnsureThreadsHydrated?: (ids: string[]) => void;
  pendingDiceRoll?: PendingDiceRoll | null;
  diceTrayOpen?: boolean;
  onOpenTackRoom?: () => void;
  onOpenDiceTray?: () => void;
  onOpenChatboxStudio?: () => void;
  onRollCommand?: (expr: string) => void;
  onRunTackRoomScript?: (moduleId: string, threadId: string) => void;
  onResumePendingDiceRoll?: () => void;
  onDismissPendingDiceRoll?: () => void;
  zenMode?: boolean;
  ultraZenMode?: boolean;
  onSetZenMode?: (next: boolean) => void;
  isOutrider?: boolean;
}





export const ChatView: React.FC<ChatViewProps> = React.memo(({
  character,
  baseCharacter,
  allCharacters = [],
  thread,
  characterThreads,
  allThreads,
  persona,
  personas,
  preset,
  presets = [],
  onSelectPreset,
  backendConfig,
  secrets = [],
  onUpdateBackendConfig,
  settings,
  onUpdateSettings,
  assembledPrompt,
  existingTags = [],
  isStreaming,
  activeStreamingMessageId = null,
  activeOocStreamingMessageId = null,
  isImpersonating = false,
  isSummarizing = false,
  streamError,
  onDismissError,
  onSendMessage,
  onContinueReply,
  onImpersonate,
  onGenerateAsSpeaker,
  onCreateCheckpoint,
  onRemoveCheckpoint,
  onRespawnCheckpoint,
  onUpdateThread,
  onUpdateRoom,
  onSummarizeThread,
  onBuildSceneDigest,
  onImportJsonl,
  onStopStreaming,
  onRegenerateLast,
  onDeleteCurrentThread,
  onSwipeMessage,
  onDeleteSwipe,
  onToggleStarSwipe,
  onTogglePinMessage,
  onSaveEditMessage,
  onDeleteMessage,
  onForkAtMessage,
  onSelectThread,
  onCreateNewChat,
  onDeleteThread,
  onSelectPersona,
  onUpdateCharacter,
  onDeleteCharacter,
  canDeleteCharacter,
  onBackToCharacters,
  onOpenApiProfile,

  onSwitchToFlashLite,
  onOpenLorebooks,
  onNotify,
  standaloneBooks = [],
  activeGlobalBookIds = [],
  globalBook,
  revealedGlobalCharBooks = [],
  onToggleChatLorebook,
  onSetChatLorebookMode,
  onJumpToThreadMessage,
  onAiUpdateStateTracker,
  onSendSideChat,
  onSendOocMessage,
  isOocStreaming = false,
  onStopOocStreaming,
  onToggleOocPersist,
  onAiDraftLore,
  onSaveDraftLore,
  onEnsureThreadsHydrated,
  pendingDiceRoll = null,
  diceTrayOpen = false,
  onOpenTackRoom,
  onOpenDiceTray,
  onOpenChatboxStudio,
  onRollCommand,
  onRunTackRoomScript,
  onResumePendingDiceRoll,
  onDismissPendingDiceRoll,
  zenMode: controlledZenMode,
  ultraZenMode = false,
  onSetZenMode,
  isOutrider = false,
}) => {
  type SidebarExpandedField =
    | null
    | {
        key:
          | 'description'
          | 'first_mes'
          | 'scenario'
          | 'personality'
          | 'mes_example'
          | 'creator_notes'
          | 'system_prompt'
          | 'post_history_instructions';
        title: string;
        placeholder: string;
        monospace?: boolean;
      }
    | {
        key: 'alt_greeting';
        index: number;
        title: string;
        placeholder: string;
      };

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<'character' | 'tokens' | 'memory' | 'tree'>('character');
  const [cardSection, setCardSection] = useState<'overview' | 'advanced' | 'other'>('overview');
  const [showTokenPopover, setShowTokenPopover] = useState(false);
  const [showCreatorNotes, setShowCreatorNotes] = useState(false);
  const [showMisc, setShowMisc] = useState(false);
  const [showCreatorMeta, setShowCreatorMeta] = useState(true);
  const [showPromptOverrides, setShowPromptOverrides] = useState(false);
  const [expandedField, setExpandedField] = useState<SidebarExpandedField>(null);
  const [zoomedImage, setZoomedImage] = useState<{ src: string; alt: string } | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDeleteChat, setConfirmDeleteChat] = useState(false);
  const [personaModalOpen, setPersonaModalOpen] = useState(false);
  const [personaFilter, setPersonaFilter] = useState('');
  const [chatsModalOpen, setChatsModalOpen] = useState(false);
  const [chatsFilter, setChatsFilter] = useState('');
  const [newChatName, setNewChatName] = useState('');
  const [confirmDeleteChatId, setConfirmDeleteChatId] = useState<string | null>(null);
  const [confirmDeleteCharSidebar, setConfirmDeleteCharSidebar] = useState(false);
  const [roomEditorOpen, setRoomEditorOpen] = useState(false);
  const [expandedRoomMemberId, setExpandedRoomMemberId] = useState<string | null>(null);
  const [cardGalleryOpen, setCardGalleryOpen] = useState(false);
  const [scratchpadOpen, setScratchpadOpen] = useState(false);
  const [headerSkewerOpen, setHeaderSkewerOpen] = useState(false);
  const headerSkewerRef = useRef<HTMLDivElement>(null);
  const [hudTopOpen, setHudTopOpen] = useState(false);
  const [hudSideOpen, setHudSideOpen] = useState(false);
  const [hudSideTab, setHudSideTab] = useState<string>('');
  const [statusHudBarOpen, setStatusHudBarOpen] = useState(false);
  const [statusHudDrawerOpen, setStatusHudDrawerOpen] = useState(false);
  const [statusHudTab, setStatusHudTab] = useState<
    import('./StatusHudOverlay').StatusHudDrawerTab
  >('vitals');
  const effectiveTackRoom = useMemo(
    () => resolveEffectiveTackRoomSettings(settings.tackRoom, character.tackRoomPin),
    [settings.tackRoom, character.tackRoomPin]
  );
  const statusHudActive = useMemo(
    () => isTackRoomModuleActive(effectiveTackRoom, 'status-hud'),
    [effectiveTackRoom]
  );
  const statusHudCfg = useMemo(
    () => getActiveStatusHudConfig(effectiveTackRoom),
    [effectiveTackRoom]
  );
  const handleToggleStatusHud = useCallback(() => {
    const mode = statusHudCfg.placement;
    if (mode === 'drawer') {
      setStatusHudDrawerOpen((v) => !v);
    } else if (mode === 'bar') {
      setStatusHudBarOpen((v) => !v);
    } else {
      const anyOpen = statusHudBarOpen || statusHudDrawerOpen;
      if (anyOpen) {
        setStatusHudBarOpen(false);
        setStatusHudDrawerOpen(false);
      } else {
        setStatusHudBarOpen(true);
      }
    }
  }, [statusHudCfg.placement, statusHudBarOpen, statusHudDrawerOpen]);
  const handleOpenStatusHudConfigure = useCallback(() => {
    setStatusHudTab('configure');
    setStatusHudDrawerOpen(true);
  }, []);
  const handleUpdateStatusHudVars = useCallback(
    (patch: Record<string, string>) => {
      onUpdateThread(thread.id, (t) => ({
        ...t,
        chatVariables: {
          ...(t.chatVariables ?? {}),
          ...patch,
        },
      }));
    },
    [onUpdateThread, thread.id]
  );
  const handleClearStatusHudThreadState = useCallback(() => {
    onUpdateThread(thread.id, (t) => {
      const nextVars: Record<string, string> = {};
      for (const [k, v] of Object.entries(t.chatVariables ?? {})) {
        if (!k.startsWith('sh_')) nextVars[k] = v;
      }
      return { ...t, chatVariables: nextVars };
    });
    onNotify?.('Cleared Status HUD values for this chat.');
  }, [onUpdateThread, thread.id, onNotify]);
  const handleUpdateStatusHudConfig = useCallback(
    (nextCfg: StatusHudConfig) => {
      const base = settings.tackRoom ?? DEFAULT_TACK_ROOM_SETTINGS;
      onUpdateSettings?.({
        tackRoom: {
          ...base,
          statusHud: nextCfg,
        },
      });
    },
    [settings.tackRoom, onUpdateSettings]
  );
  const tackRoomRuntime = useMemo(
    () => compileTackRoomRuntime(effectiveTackRoom),
    [effectiveTackRoom]
  );
  const effectiveRegexRules = useMemo(
    () => mergeRegexRules(settings.regexRules, effectiveTackRoom),
    [settings.regexRules, effectiveTackRoom]
  );
  const defaultResolvedCharAvatar = useMemo(
    () => resolveCharacterMoodAvatar(character, thread.chatVariables?.char_mood) ?? character.avatar,
    [character, thread.chatVariables?.char_mood]
  );
  const isDarkSurface = useMemo(
    () => !isLightTheme(settings.theme, settings.customCss),
    [settings.theme, settings.customCss]
  );
  const scopedThemeStyle = useMemo(() => {
    const tokens = resolveActiveThemeTokens(tackRoomRuntime, isDarkSurface);
    return tokens ? (tokens as React.CSSProperties) : undefined;
  }, [tackRoomRuntime, isDarkSurface]);
  const tackRoomCallbacks = useMemo(
    () => ({
      onDiceCheckResult: (rec: import('../core/diceEngine').DiceRollRecord, label: string, dc?: number) => {
        const summary = formatDiceRollOutcomeText(rec);
        const passed = dc !== undefined ? (rec.total >= dc ? ' (Success)' : ' (Failure)') : '';
        const note = `[${label}: ${summary}${passed}]`;
        composerHandleRef.current?.setText((prev) => (prev.trim() ? `${prev.trim()} ${note}` : note));
        onNotify?.(`${label}: ${summary}${passed}`);
      },
    }),
    [onNotify]
  );
  const handleUpdateChatVar = useCallback(
    (varKey: string, value: string) => {
      onUpdateThread(thread.id, (t) => ({
        ...t,
        chatVariables: {
          ...(t.chatVariables ?? {}),
          [varKey]: value,
        },
      }));
    },
    [onUpdateThread, thread.id]
  );
  const runTackRoomAction = useCallback(
    (
      action:
        | Pick<CompiledTackRoomCommand, 'moduleId' | 'action' | 'varKey' | 'value' | 'template'>
        | CompiledTackRoomHeaderAction,
      arg = ''
    ) => {
      const kind = 'action' in action ? action.action : undefined;
      if (kind === 'open_hud' || kind === 'toggle_hud') {
        const target = 'target' in action ? action.target : undefined;
        if (target === 'side') setHudSideOpen((v) => !v);
        else if (target === 'top') setHudTopOpen((v) => !v);
        else {
          const hasTop = tackRoomRuntime.topMeters.length > 0;
          const hasSide = tackRoomRuntime.sideWidgets.length > 0;
          if (hasTop) setHudTopOpen((v) => !v);
          if (hasSide && !hasTop) setHudSideOpen((v) => !v);
        }
        return;
      }
      if (kind === 'set_var' && action.varKey) {
        const val = arg.trim() || action.value || '';
        handleUpdateChatVar(action.varKey, val);
        onNotify?.(`${action.varKey} = ${val}`);
        return;
      }
      if (kind === 'inc_var' && action.varKey) {
        const delta = Number.parseFloat(arg.trim() || action.value || '1');
        if (!Number.isFinite(delta)) return;
        onUpdateThread(thread.id, (t) => {
          const curr = Number.parseFloat(t.chatVariables?.[action.varKey!] ?? '0');
          const next = (Number.isFinite(curr) ? curr : 0) + delta;
          return {
            ...t,
            chatVariables: { ...(t.chatVariables ?? {}), [action.varKey!]: String(next) },
          };
        });
        return;
      }
      if (kind === 'run_script') {
        onRunTackRoomScript?.(action.moduleId, thread.id);
        return;
      }
      if (kind === 'command' && 'target' in action && action.target) {
        const cmd = tackRoomRuntime.commands.find(
          (c) => c.trigger.toLowerCase() === action.target!.toLowerCase()
        );
        if (cmd) {
          if (cmd.action === 'send' && cmd.template) {
            onSendMessage(cmd.template);
          } else if (cmd.action === 'insert' && cmd.template) {
            composerHandleRef.current?.setText(cmd.template);
          } else {
            runTackRoomAction(cmd);
          }
        }
        return;
      }
      if ('template' in action && action.template) {
        const resolved = arg.trim()
          ? `${action.template.replace(/\{\{\s*arg\s*\}\}/gi, arg.trim())}`
          : action.template.replace(/\{\{\s*arg\s*\}\}/gi, '').trim();
        if (kind === 'send') {
          onSendMessage(resolved);
        } else {
          composerHandleRef.current?.setText((prev) => {
            const stripped = prev.replace(/(?:^|\s)\*\\[^\s]*$/, '').trim();
            return stripped ? `${stripped} ${resolved}` : resolved;
          });
        }
      }
    },
    [
      tackRoomRuntime,
      handleUpdateChatVar,
      onUpdateThread,
      thread.id,
      onRunTackRoomScript,
      onSendMessage,
      onNotify,
    ]
  );
  const [exportCardMenuOpen, setExportCardMenuOpen] = useState(false);
  const [exportChatMenuOpen, setExportChatMenuOpen] = useState(false);
  const [exportPromptFormat, setExportPromptFormat] = useState<null | 'png' | 'json' | 'stbl'>(null);
  const [exportIncludeOverrides, setExportIncludeOverrides] = useState(true);
  const [exportJsonVersion, setExportJsonVersion] = useState<'v3' | 'v2'>('v3');
  const [slidingRange, setSlidingRange] = useState<{ start: number; end: number }>(() => {
    const initialLen = thread.messages.length;
    return {
      start: Math.max(0, initialLen - 32),
      end: initialLen,
    };
  });
  const [chunkHeightVersion, setChunkHeightVersion] = useState(0);
  const [pendingScrollMsgId, setPendingScrollMsgId] = useState<string | null>(null);
  const isNearBottomRef = useRef(true);
  const measuredChunkHeightsRef = useRef<Map<string, number>>(new Map());
  const chunkEstHeightByKeyRef = useRef<Map<string, number>>(new Map());
  const chunkOffsetsBufRef = useRef<Float64Array>(new Float64Array(0));
  const chunkNodeMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const chunkRefCallbacksRef = useRef<Map<string, (node: HTMLDivElement | null) => void>>(new Map());
  const chunkKeyByElRef = useRef<WeakMap<Element, string>>(new WeakMap());
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const heightBumpTimerRef = useRef<number | null>(null);
  const scrollWindowRafRef = useRef<number | null>(null);
  const topSpacerElRef = useRef<HTMLDivElement | null>(null);
  const topSpacerBiasRef = useRef(0);
  const topSpacerPxRef = useRef(0);
  const rawTopSpacerRef = useRef(0);
  const lastHeightVersionRef = useRef(0);
  const slidingRangeRef = useRef<{ start: number; end: number }>({
    start: Math.max(0, thread.messages.length - 32),
    end: thread.messages.length,
  });
  const pendingWindowAnchorRef = useRef<{ key: string; prevOffsetTop: number } | null>(null);
  const [searchBarOpen, setSearchBarOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchFilter, setSearchFilter] = useState<'all' | 'pinned'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchWholeWord, setSearchWholeWord] = useState(false);
  const [searchIdx, setSearchIdx] = useState(0);
  const [loadingEarlierPages, setLoadingEarlierPages] = useState(false);
  const [archiveSearchRunning, setArchiveSearchRunning] = useState(false);
  const [archiveSearchProgress, setArchiveSearchProgress] = useState<string | null>(null);
  const [archiveSearchHits, setArchiveSearchHits] = useState<
    Array<{ pageIndex: number; messageId: string; role: 'user' | 'assistant' | 'system'; snippet: string }>
  >([]);
  const archiveSearchAbortRef = useRef<AbortController | null>(null);
  const loadedStartPage =
    typeof thread._loadedStartPage === 'number' &&
    Number.isInteger(thread._loadedStartPage) &&
    thread._loadedStartPage > 0
      ? thread._loadedStartPage
      : 0;
  const unloadedEarlierCount =
    loadedStartPage > 0
      ? Math.max(0, thread._unloadedEarlierCount ?? loadedStartPage * 48)
      : 0;
  const activeLayoutPreset = useMemo(
    () => findMatchingCssPresetMeta(settings.customCss || ''),
    [settings.customCss]
  );
  const activeLayoutId = activeLayoutPreset?.id ?? '';
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [localZenMode, setLocalZenMode] = useState(false);
  const zenMode = controlledZenMode ?? localZenMode;
  const setZenMode = useCallback(
    (updater: boolean | ((prev: boolean) => boolean)) => {
      const next = typeof updater === 'function' ? updater(zenMode) : updater;
      if (onSetZenMode) onSetZenMode(next);
      else setLocalZenMode(next);
    },
    [onSetZenMode, zenMode]
  );
  const [zenExitVisible, setZenExitVisible] = useState(false);
  const zenLastScrollTopRef = useRef(0);
  const zenHideTimerRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);

  const revealZenExit = useCallback(() => {
    setZenExitVisible(true);
    if (zenHideTimerRef.current !== null) {
      window.clearTimeout(zenHideTimerRef.current);
    }
    zenHideTimerRef.current = window.setTimeout(() => {
      setZenExitVisible(false);
    }, 3000);
  }, []);

  useEffect(() => {
    if (!zenMode) {
      setZenExitVisible(false);
      if (zenHideTimerRef.current !== null) {
        window.clearTimeout(zenHideTimerRef.current);
        zenHideTimerRef.current = null;
      }
      return;
    }
    zenLastScrollTopRef.current = messagesScrollRef.current?.scrollTop ?? 0;
    revealZenExit();
    return () => {
      if (zenHideTimerRef.current !== null) {
        window.clearTimeout(zenHideTimerRef.current);
        zenHideTimerRef.current = null;
      }
    };
  }, [zenMode, revealZenExit]);

  const [quickSwitchOpen, setQuickSwitchOpen] = useState(false);
  const quickSwitchRef = useRef<HTMLDivElement>(null);
  const [compareSwipeMsg, setCompareSwipeMsg] = useState<ChatMessage | null>(null);
  const [compareOtherIdx, setCompareOtherIdx] = useState(0);
  const [draftLoreSource, setDraftLoreSource] = useState<string | null>(null);
  const [oocMode, setOocMode] = useState(false);
  const [oocPersistNext, setOocPersistNext] = useState(false);
  const [oocBusy, setOocBusy] = useState(false);
  const providerModelOptions = useMemo(
    () => getProviderModelOptions(backendConfig),
    [backendConfig]
  );
  const speakerCharMap = useMemo(() => {
    const map = new Map<string, CharacterCard>();
    for (let i = 0; i < allCharacters.length; i++) {
      const c = allCharacters[i];
      map.set(c.id, c);
    }
    return map;
  }, [allCharacters]);
  useEffect(() => {
    setOocMode(false);
  }, [thread.id]);
  const [composerAttachMeta, setComposerAttachMeta] = useState<{
    count: number;
    max: number;
    attaching: boolean;
  }>({ count: 0, max: 6, attaching: false });
  useEffect(() => {
    if (settings.showOocButton === false && oocMode) {
      setOocMode(false);
    }
  }, [settings.showOocButton, oocMode]);
  useEffect(() => {
    if (settings.showFindButton === false && searchBarOpen) {
      setSearchBarOpen(false);
      setSearchQuery('');
      setSearchFilter('all');
    }
  }, [settings.showFindButton, searchBarOpen]);
  useEffect(() => {
    if (
      (sidebarTab === 'tokens' && settings.showTokensTab === false) ||
      (sidebarTab === 'memory' && settings.showMemoryTab === false) ||
      (sidebarTab === 'tree' && settings.showChatTreeTab === false)
    ) {
      setSidebarTab('character');
    }
  }, [
    sidebarTab,
    settings.showTokensTab,
    settings.showMemoryTab,
    settings.showChatTreeTab,
  ]);
  const [trackerOpen, setTrackerOpen] = useState(true);
  const [trackerKeyDraft, setTrackerKeyDraft] = useState('');
  const [trackerValDraft, setTrackerValDraft] = useState('');
  const [trackerBusy, setTrackerBusy] = useState(false);
  const [digestsOpen, setDigestsOpen] = useState(true);
  const [recallQueryDraft, setRecallQueryDraft] = useState('');
  const [recallPreview, setRecallPreview] = useState<MemoryRecallResult | null>(null);
  const [digestBusy, setDigestBusy] = useState(false);
  const [lorebookInfoOpen, setLorebookInfoOpen] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const speakingMsgIdRef = useRef<string | null>(null);
  useEffect(() => {
    speakingMsgIdRef.current = speakingMsgId;
  }, [speakingMsgId]);
  const [isRecordingMic, setIsRecordingMic] = useState(false);
  const [isTranscribingMic, setIsTranscribingMic] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const vadCleanupRef = useRef<(() => void) | null>(null);
  const prevWasStreamingRef = useRef<boolean>(false);
  const lastAutoSpokenMsgIdRef = useRef<string | null>(null);
  const stopAllSpeechRef = useRef<(() => void) | null>(null);
  const [vnMoodOverride, setVnMoodOverride] = useState<string | null>(null);
  const [vnBackdropOverride, setVnBackdropOverride] = useState<string | undefined>(undefined);
  const [scriptLibraryOpen, setScriptLibraryOpen] = useState(false);
  const [askModal, setAskModal] = useState<{
    prompt: string;
    defaultValue?: string;
    resolve: (value: string | null) => void;
  } | null>(null);
  const [askInput, setAskInput] = useState('');

  const recallMode: MemoryRecallMode = settings.memoryRecallMode ?? 'hybrid';
  const recallTopK = settings.memoryRecallTopK ?? DEFAULT_RECALL_TOP_K;
  const recallBudget = settings.memoryRecallBudget ?? DEFAULT_RECALL_BUDGET;
  const digestBytes = useMemo(
    () => computeDigestStorageBytes(thread.sceneDigests ?? []),
    [thread.sceneDigests]
  );
  const nextLocalDigestRange = useMemo(
    () =>
      getNextDigestRange(thread.messages.length, thread.sceneDigests ?? [], 8, 10) ??
      (thread.messages.length >= 2
        ? getNextDigestRange(thread.messages.length, thread.sceneDigests ?? [], 0, 10)
        : null),
    [thread.messages.length, thread.sceneDigests]
  );

  useEffect(() => {
    if (recallMode === 'off') {
      if (sidebarTab !== 'memory') return;
      setRecallPreview(null);
      return;
    }
    const isMemoryOpen = sidebarTab === 'memory';
    const q = isMemoryOpen ? recallQueryDraft.trim() : '';
    const hasLongHistory = (thread.sceneDigests?.length ?? 0) > 0 || thread.messages.length > 8;
    if (!q && !hasLongHistory) {
      if (isMemoryOpen) setRecallPreview(null);
      return;
    }
    if (!isMemoryOpen && isStreaming) return;
    let cancelled = false;
    const delayMs = isMemoryOpen ? 120 : 320;
    const timer = window.setTimeout(() => {
      void workerRecallThreadMemory(thread.id, {
        mode: recallMode,
        digests: thread.sceneDigests ?? [],
        messages: thread.messages,
        queryText: q || undefined,
        excludeAfterIndex: q ? thread.messages.length : Math.max(0, thread.messages.length - 8),
        topK: recallTopK,
        maxTokens: recallBudget,
        userName: persona.name,
        charName: character.name,
      }).then((res) => {
        if (!cancelled && isMemoryOpen) setRecallPreview(res);
      });
    }, delayMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    thread.id,
    sidebarTab,
    isStreaming,
    recallMode,
    recallQueryDraft,
    recallTopK,
    recallBudget,
    thread.sceneDigests,
    thread.messages,
    persona.name,
    character.name,
  ]);
  const jsonlInputRef = useRef<HTMLInputElement>(null);
  const composerHandleRef = useRef<ChatComposerHandle>(null);
  const prevThreadIdRef = useRef<string>(thread.id);
  const prevSummaryOnlyRef = useRef<boolean>(Boolean(thread._summaryOnly));
  const lastSnappedThreadIdRef = useRef<string | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const tokenPopoverRef = useRef<HTMLDivElement>(null);

  const baseCard = baseCharacter ?? character;
  const overriddenKeys = useMemo(
    () => (thread.isGroup ? [] : getOverriddenCharacterKeys(baseCard, thread)),
    [baseCard, thread]
  );

  const updateCharField = useCallback(
    (key: CharacterOverrideKey, value: string) => {
      if (thread.isGroup) {
        onUpdateCharacter({ ...baseCard, [key]: value, updatedAt: Date.now() });
        return;
      }
      const baseVal = baseCard[key] ?? '';
      onUpdateThread(thread.id, (t) => {
        const nextOverrides = { ...(t.characterOverrides ?? {}) };
        if (value === baseVal) {
          delete nextOverrides[key];
        } else {
          nextOverrides[key] = value;
        }
        const hasAny = Object.keys(nextOverrides).length > 0;
        return {
          ...t,
          characterOverrides: hasAny ? nextOverrides : undefined,
          updatedAt: Date.now(),
        };
      });
    },
    [baseCard, onUpdateCharacter, onUpdateThread, thread.id, thread.isGroup]
  );

  const resetCharOverride = useCallback(
    (key: CharacterOverrideKey) => {
      onUpdateThread(thread.id, (t) => {
        if (!t.characterOverrides) return t;
        const nextOverrides = { ...t.characterOverrides };
        delete nextOverrides[key];
        return {
          ...t,
          characterOverrides: Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined,
          updatedAt: Date.now(),
        };
      });
    },
    [onUpdateThread, thread.id]
  );

  const saveOverridesToCard = useCallback(() => {
    if (!thread.characterOverrides || overriddenKeys.length === 0) return;
    const merged: CharacterCard = { ...baseCard, updatedAt: Date.now() };
    for (const k of CHARACTER_OVERRIDE_KEYS) {
      const val = thread.characterOverrides[k];
      if (typeof val === 'string') {
        merged[k] = val;
      }
    }
    onUpdateCharacter(merged);
    onUpdateThread(thread.id, (t) => ({
      ...t,
      characterOverrides: undefined,
      updatedAt: Date.now(),
    }));
    onNotify(`Saved ${overriddenKeys.length} chat edit${overriddenKeys.length === 1 ? '' : 's'} to ${baseCard.name}`);
  }, [baseCard, onNotify, onUpdateCharacter, onUpdateThread, overriddenKeys.length, thread.characterOverrides, thread.id]);

  const revertAllOverrides = useCallback(() => {
    onUpdateThread(thread.id, (t) => ({
      ...t,
      characterOverrides: undefined,
      updatedAt: Date.now(),
    }));
    onNotify('Reverted chat-only character edits');
  }, [onNotify, onUpdateThread, thread.id]);

  useEffect(() => {
    if (prevThreadIdRef.current !== thread.id) {
      prevThreadIdRef.current = thread.id;
      measuredChunkHeightsRef.current.clear();
      chunkEstHeightByKeyRef.current.clear();
      chunkRefCallbacksRef.current.clear();
      pendingWindowAnchorRef.current = null;
      topSpacerBiasRef.current = 0;
      topSpacerPxRef.current = 0;
      rawTopSpacerRef.current = 0;
      lastHeightVersionRef.current = chunkHeightVersion;
      archiveSearchAbortRef.current?.abort();
      archiveSearchAbortRef.current = null;
      setArchiveSearchRunning(false);
      setArchiveSearchProgress(null);
      setArchiveSearchHits([]);
      setLoadingEarlierPages(false);
      setPendingScrollMsgId(null);
      isNearBottomRef.current = true;
      const len = thread.messages.length;
      setSlidingRange({ start: Math.max(0, len - 32), end: len });
    }
  }, [thread.id, thread.messages.length, chunkHeightVersion]);

  // Snap to the bottom (latest message) when opening a chat, switching threads, or finishing lazy hydration
  useLayoutEffect(() => {
    const threadChanged = lastSnappedThreadIdRef.current !== thread.id;
    const wasSummaryOnly = prevSummaryOnlyRef.current;
    prevSummaryOnlyRef.current = Boolean(thread._summaryOnly);
    const hydrationFinished = wasSummaryOnly && !thread._summaryOnly;
    if (!threadChanged && !hydrationFinished) return;
    if (pendingScrollMsgId) {
      lastSnappedThreadIdRef.current = thread.id;
      return;
    }
    if (thread._summaryOnly) return;
    const el = messagesScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
    lastSnappedThreadIdRef.current = thread.id;
    const raf = requestAnimationFrame(() => {
      const node = messagesScrollRef.current;
      if (node && isNearBottomRef.current) {
        node.scrollTop = node.scrollHeight;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [thread.id, thread._summaryOnly, thread.messages.length, pendingScrollMsgId]);



  // Cancel TTS and active mic recording on unmount
  useEffect(() => {
    return () => {
      stopAllSpeechRef.current?.();
      try {
        mediaRecorderRef.current?.stop();
      } catch {
        // ignore
      }
      mediaStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      mediaRecorderRef.current = null;
      mediaStreamRef.current = null;
    };
  }, []);

  // Alt+Z toggles Reader / Zen Mode; Ctrl+F / Cmd+F opens Stable's full-thread Find
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        setZenMode((v) => !v);
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'f'
      ) {
        if (document.querySelector('[data-stable-region="modal"]')) return;
        e.preventDefault();
        setSearchBarOpen(true);
        requestAnimationFrame(() => {
          const el = searchInputRef.current;
          if (el) {
            el.focus();
            el.select();
          }
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setZenMode]);

  const cardTokenStats = useMemo(() => estimateCardTokens(character), [character]);

  useEffect(() => {
    if (!showTokenPopover) return;
    const handleOutside = (e: MouseEvent) => {
      if (tokenPopoverRef.current && !tokenPopoverRef.current.contains(e.target as Node)) {
        setShowTokenPopover(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showTokenPopover]);

  useEffect(() => {
    if (!isStreaming || !settings.autoScrollOnStream) return;
    const scrollIfNearBottom = () => {
      if (!isNearBottomRef.current) return;
      const el = messagesScrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    };
    scrollIfNearBottom();
    return streamBufferStore.subscribeFrame((evThreadId) => {
      if (evThreadId === thread.id) scrollIfNearBottom();
    });
  }, [thread.id, thread.messages.length, isStreaming, settings.autoScrollOnStream]);

  useEffect(() => {
    if (!pendingScrollMsgId) return;
    if (!thread.messages.some((m) => m.id === pendingScrollMsgId)) {
      setPendingScrollMsgId(null);
      return;
    }
    const raf = requestAnimationFrame(() => {
      const el = document.getElementById(`chat-msg-${pendingScrollMsgId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setPendingScrollMsgId(null);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [pendingScrollMsgId, slidingRange.start, slidingRange.end, thread.id, thread.messages, oocMode]);

  useEffect(() => {
    if (!personaModalOpen && !chatsModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPersonaModalOpen(false);
        setChatsModalOpen(false);
        setConfirmDeleteChatId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [personaModalOpen, chatsModalOpen]);

  const lastMessageAt = thread.messages.length > 0
    ? thread.messages[thread.messages.length - 1]?.createdAt
    : undefined;
  // Decouple lastMessageAt so appending a reply does not bust MemoizedMessageRow props across unchanged rows.
  const macroCtx: MacroContext = useMemo(
    () => ({
      user: persona.name,
      char: character.name,
      pronouns: persona.pronouns,
      personaDescription: persona.description,
      charDescription: character.description,
      charPrompt: character.system_prompt,
      variables: thread.chatVariables,
    }),
    [persona, character, thread.chatVariables]
  );

  const reasoningCfg = useMemo(
    () => ({
      ...DEFAULT_REASONING_CONFIG,
      ...(backendConfig.reasoning ?? {}),
    }),
    [backendConfig.reasoning]
  );

  const handleStartEdit = useCallback((msgId: string, rawText: string) => {
    setEditingMsgId(msgId);
    setEditingDraft(rawText);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingMsgId(null);
  }, []);

  const handleSaveEdit = useCallback(
    (msgId: string, rawText: string) => {
      onSaveEditMessage(msgId, rawText);
      setEditingMsgId(null);
    },
    [onSaveEditMessage]
  );

  const handleCopyMessage = useCallback(
    (resolvedText: string) => {
      const text = settings.stripOocTags ? stripHiddenTags(resolvedText) : resolvedText;
      navigator.clipboard?.writeText(text);
      onNotify('Copied message');
    },
    [onNotify, settings.stripOocTags]
  );

  const handleZoomImage = useCallback((img: { src: string; alt: string }) => {
    setZoomedImage(img);
  }, []);
  const handleZoomImageUrl = useCallback((src: string, alt: string) => {
    setZoomedImage({ src, alt });
  }, []);

  const handleToggleSpeak = useCallback(
    (msgId: string, text: string) => {
      if (speakingMsgIdRef.current === msgId) {
        stopAllSpeechRef.current?.();
        speakingMsgIdRef.current = null;
        setSpeakingMsgId(null);
        return;
      }
      stopAllSpeechRef.current?.();
      const cleaned = (settings.stripOocTags ? stripHiddenTags(text) : text)
        .replace(/[*_`#>]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned) return;

      const openAiBaseUrl = backendConfig.openaiCompat.baseUrl.trim();
      const openAiApiKey = resolveSecretKey(
        secrets,
        backendConfig.openaiCompat.secretId,
        backendConfig.openaiCompat.apiKey
      );
      setSpeakingMsgId(msgId);
      void import('../services/audioService')
        .then(({ speakWithSmartPipeline, stopAllSpeech }) => {
          stopAllSpeechRef.current = stopAllSpeech;
          return speakWithSmartPipeline({
            text: cleaned,
            settings,
            character,
            openAiBaseUrl,
            openAiApiKey,
            accessToken: getAccessToken(),
            onEngineUsed: (engine, note) => {
              if (note && engine === 'browser' && settings.ttsProvider !== 'browser') {
                onNotify(`Using Browser Speech fallback: ${note}`);
              }
            },
            onEnd: () => setSpeakingMsgId((cur) => (cur === msgId ? null : cur)),
            onError: (msg) => {
              setSpeakingMsgId((cur) => (cur === msgId ? null : cur));
              onNotify(msg);
            },
          });
        })
        .catch((err) => {
          setSpeakingMsgId((cur) => (cur === msgId ? null : cur));
          onNotify(err instanceof Error ? err.message : 'Speech playback failed.');
        });
    },
    [
      backendConfig.openaiCompat.apiKey,
      backendConfig.openaiCompat.baseUrl,
      backendConfig.openaiCompat.secretId,
      character,
      onNotify,
      secrets,
      settings,
    ]
  );

  useEffect(() => {
    const wasStreaming = prevWasStreamingRef.current;
    prevWasStreamingRef.current = isStreaming;
    if (wasStreaming && !isStreaming && character.autoSpeak) {
      const lastVisible = [...thread.messages].reverse().find((m) => !m.ooc);
      if (
        lastVisible &&
        lastVisible.role === 'assistant' &&
        lastAutoSpokenMsgIdRef.current !== lastVisible.id
      ) {
        const rawText = getActiveMessageText(lastVisible).trim();
        if (rawText) {
          lastAutoSpokenMsgIdRef.current = lastVisible.id;
          handleToggleSpeak(lastVisible.id, rawText);
        }
      }
    }
  }, [isStreaming, character.autoSpeak, thread.messages, handleToggleSpeak]);

  const handleToggleRecordingMic = useCallback(() => {
    if (isRecordingMic) {
      try {
        mediaRecorderRef.current?.stop();
      } catch {
        setIsRecordingMic(false);
      }
      return;
    }
    if (isTranscribingMic) return;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      onNotify('Microphone recording is unavailable in this browser.');
      return;
    }
    const baseUrl = backendConfig.openaiCompat.baseUrl.trim();
    if (!baseUrl) {
      onNotify('Configure an OpenAI-compatible Base URL in Connections for voice dictation.');
      return;
    }
    const apiKey = resolveSecretKey(
      secrets,
      backendConfig.openaiCompat.secretId,
      backendConfig.openaiCompat.apiKey
    );

    void navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        mediaStreamRef.current = stream;
        const mimeType = MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';
        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);
        const chunks: BlobPart[] = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };
        recorder.onstop = () => {
          vadCleanupRef.current?.();
          vadCleanupRef.current = null;
          setIsRecordingMic(false);
          stream.getTracks().forEach((tr) => tr.stop());
          mediaStreamRef.current = null;
          mediaRecorderRef.current = null;
          if (chunks.length === 0) return;
          const audioBlob = new Blob(chunks, {
            type: recorder.mimeType || mimeType || 'audio/webm',
          });
          setIsTranscribingMic(true);
          void import('../services/audioService')
            .then(({ transcribeAudioBlob }) =>
              transcribeAudioBlob({
                blob: audioBlob,
                baseUrl,
                apiKey,
                model: settings.sttModel || 'whisper-1',
                accessToken: getAccessToken(),
              })
            )
            .then((transcript) => {
              if (!transcript) {
                onNotify('No speech detected in recording.');
                return;
              }
              composerHandleRef.current?.setText((prev) => {
                const base = prev.trimEnd();
                return base ? `${base} ${transcript}` : transcript;
              });
              composerHandleRef.current?.focus();
            })
            .catch((err) => {
              onNotify(err instanceof Error ? err.message : 'Audio transcription failed.');
            })
            .finally(() => setIsTranscribingMic(false));
        };
        recorder.onerror = () => {
          vadCleanupRef.current?.();
          vadCleanupRef.current = null;
          setIsRecordingMic(false);
          stream.getTracks().forEach((tr) => tr.stop());
          mediaStreamRef.current = null;
          mediaRecorderRef.current = null;
          onNotify('Microphone recording failed.');
        };
        mediaRecorderRef.current = recorder;
        setIsRecordingMic(true);
        recorder.start();
        if (settings.micVadAutoStop) {
          void import('../services/audioService').then(({ createMicSilenceDetector }) => {
            if (mediaRecorderRef.current === recorder && recorder.state === 'recording') {
              vadCleanupRef.current = createMicSilenceDetector(stream, {
                onSilence: () => {
                  if (recorder.state === 'recording') {
                    recorder.stop();
                    onNotify('Auto-stopped recording on silence.');
                  }
                },
              });
            }
          });
        }
      })
      .catch(() => {
        onNotify('Microphone permission denied or unavailable.');
      });
  }, [
    backendConfig.openaiCompat.apiKey,
    backendConfig.openaiCompat.baseUrl,
    backendConfig.openaiCompat.secretId,
    isRecordingMic,
    isTranscribingMic,
    onNotify,
    secrets,
    settings.micVadAutoStop,
    settings.sttModel,
  ]);

  const handleCompareSwipes = useCallback((msg: ChatMessage) => {
    setCompareSwipeMsg(msg);
    setCompareOtherIdx(msg.activeSwipeIndex > 0 ? msg.activeSwipeIndex - 1 : Math.min(1, msg.swipes.length - 1));
  }, []);

  const handleDraftLore = useCallback((text: string) => {
    setDraftLoreSource(text);
  }, []);

  const handleRespawnCheckpointRow = useCallback(
    (cpId: string) => {
      onRespawnCheckpoint?.(thread.id, cpId);
    },
    [onRespawnCheckpoint, thread.id]
  );

  const hasCheckpoint = (thread.checkpoints?.length ?? 0) > 0;

  const starCommands = useMemo<StarCommandDef[]>(() => {
    const builtins: StarCommandDef[] = [
      {
        trigger: '*\\impersonate',
        label: 'Impersonate',
        description: `Draft the next message as ${persona.name}`,
        disabled: isStreaming || isImpersonating,
        disabledReason: isStreaming ? 'Wait for reply to finish' : 'Drafting...',
        run: () => {
          onImpersonate?.((draft) => composerHandleRef.current?.setText(draft));
        },
      },
      {
        trigger: '*\\checkpoint',
        label: 'Checkpoint',
        description: 'Pin a checkpoint on the latest message (optional label)',
        needsArg: true,
        disabled: thread.messages.length === 0,
        disabledReason: 'No messages yet',
        run: (arg) => {
          const last = thread.messages[thread.messages.length - 1];
          if (last && onCreateCheckpoint) {
            onCreateCheckpoint(last.id, arg.trim() || undefined);
          }
        },
      },
      {
        trigger: '*\\respawn',
        label: 'Respawn',
        description: 'Auto-fork timeline and rewind back to checkpoint',
        disabled: !hasCheckpoint || isStreaming,
        disabledReason: !hasCheckpoint ? 'Requires a checkpoint' : 'Wait for reply to finish',
        run: () => {
          if (!hasCheckpoint) {
            onNotify('Set a checkpoint first (*\\checkpoint) before respawning.');
            return;
          }
          onRespawnCheckpoint?.(thread.id);
        },
      },
      {
        trigger: '*\\continue',
        label: 'Continue',
        description: 'Prompt the character to keep writing',
        disabled: isStreaming,
        disabledReason: 'Streaming...',
        run: () => onContinueReply(),
      },
      {
        trigger: '*\\summarize',
        label: 'Summarize',
        description: 'Update Rolling Memory Summary via AI',
        disabled: isSummarizing || thread.messages.length < 2,
        disabledReason: isSummarizing ? 'Summarizing...' : 'Need at least 2 messages',
        run: () => onSummarizeThread?.(thread.id),
      },
      {
        trigger: '*\\guide',
        label: 'Guide',
        description: 'One-shot direction hint for the next reply only',
        needsArg: true,
        run: (arg) => {
          const hint = arg.trim();
          onUpdateThread(thread.id, (t) => ({
            ...t,
            pendingGuide: hint || undefined,
            updatedAt: Date.now(),
          }));
          onNotify(hint ? 'Guided direction queued for next reply' : 'Cleared guided direction');
        },
      },
      {
        trigger: '*\\track',
        label: 'Track',
        description: 'Set scene state (key: value) or open tracker',
        needsArg: true,
        run: (arg) => {
          const raw = arg.trim();
          if (!raw) {
            setSidebarTab('memory');
            setSidebarOpen(true);
            return;
          }
          const colonIdx = raw.indexOf(':');
          if (colonIdx <= 0) {
            setSidebarTab('memory');
            setSidebarOpen(true);
            onNotify('Use *\\track Key: Value to add a state entry');
            return;
          }
          const k = raw.slice(0, colonIdx).trim();
          const v = raw.slice(colonIdx + 1).trim();
          onUpdateThread(thread.id, (t) => {
            const list = [...(t.stateTracker ?? [])];
            const existingIdx = list.findIndex((e) => e.key.toLowerCase() === k.toLowerCase());
            if (!v && existingIdx >= 0) {
              list.splice(existingIdx, 1);
            } else if (existingIdx >= 0) {
              list[existingIdx] = { key: k, value: v };
            } else if (v) {
              list.push({ key: k, value: v });
            }
            return { ...t, stateTracker: list, updatedAt: Date.now() };
          });
          onNotify(v ? `Tracked ${k}` : `Removed ${k}`);
        },
      },
      {
        trigger: '*\\side',
        label: 'OOC Mode',
        description: 'Toggle in-chatbox OOC mode (optional message)',
        needsArg: true,
        run: (arg) => {
          setOocMode(true);
          const q = arg.trim();
          if (q && onSendOocMessage) {
            setOocBusy(true);
            void onSendOocMessage(thread.id, q, oocPersistNext).finally(() => setOocBusy(false));
          } else if (q && onSendSideChat) {
            setOocBusy(true);
            void onSendSideChat(thread.id, q).finally(() => setOocBusy(false));
          }
        },
      },
      {
        trigger: '*\\roll',
        label: 'Roll Dice',
        description: 'Roll RPG dice (e.g. *\\roll 1d20 or *\\roll 2d20kh1+4)',
        needsArg: true,
        run: (arg) => {
          onRollCommand?.(arg);
        },
      },
      ...(statusHudActive
        ? [
            {
              trigger: '*\\status',
              label: 'Status HUD',
              description: 'Toggle Status HUD panel or pass "config" to configure',
              run: (arg: string) => {
                if (/^config/i.test(arg.trim())) {
                  handleOpenStatusHudConfigure();
                } else {
                  handleToggleStatusHud();
                }
              },
            },
          ]
        : []),
    ];

    const customItems: StarCommandDef[] = (settings.quickReplies ?? []).map((qr) => {
      const rawCmd = qr.command.trim();
      const firstWord = rawCmd.split(/\s+/)[0] ?? '';
      const slug = qr.label.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || 'custom';
      const trigger = firstWord.startsWith('*\\') ? firstWord : `*\\${slug}`;
      return {
        trigger,
        label: qr.label,
        description: rawCmd,
        disabled: isStreaming,
        run: (arg) => {
          const resolved = arg.trim() ? `${rawCmd} ${arg.trim()}` : rawCmd;
          if (resolved.startsWith('*\\')) {
            composerHandleRef.current?.setText(resolved);
          } else if (qr.autoSend) {
            onSendMessage(resolved);
          } else {
            composerHandleRef.current?.setText((prev) => {
              const stripped = prev.replace(/(?:^|\s)\*\\[^\s]*$/, '').trim();
              return stripped ? `${stripped} ${resolved}` : resolved;
            });
          }
        },
      };
    });

    const tackRoomItems: StarCommandDef[] = tackRoomRuntime.commands.map((cmd) => {
      const normalized = cmd.trigger.startsWith('*\\') ? cmd.trigger : `*\\${cmd.trigger.replace(/^\/+/, '')}`;
      return {
        trigger: normalized,
        label: cmd.moduleName,
        description: cmd.description,
        needsArg: cmd.action === 'set_var' || cmd.action === 'inc_var',
        run: (arg) => runTackRoomAction(cmd, arg),
      };
    });

    if (tackRoomRuntime.hudWidgets.length > 0) {
      tackRoomItems.push({
        trigger: '*\\hud',
        label: 'Toggle Status HUD',
        description: 'Open or collapse the Status HUD (top | side)',
        run: (arg) => {
          const target = arg.trim().toLowerCase();
          if (target === 'side') setHudSideOpen((v) => !v);
          else if (target === 'top') setHudTopOpen((v) => !v);
          else {
            if (tackRoomRuntime.topMeters.length > 0) setHudTopOpen((v) => !v);
            if (tackRoomRuntime.sideWidgets.length > 0) setHudSideOpen((v) => !v);
          }
        },
      });
    }

    return [...builtins, ...tackRoomItems, ...customItems];
  }, [
    persona.name,
    isStreaming,
    isImpersonating,
    isSummarizing,
    thread.messages,
    thread.id,
    hasCheckpoint,
    settings.quickReplies,
    tackRoomRuntime,
    runTackRoomAction,
    onImpersonate,
    onCreateCheckpoint,
    onRespawnCheckpoint,
    onContinueReply,
    onSummarizeThread,
    onSendMessage,
    onSendSideChat,
    onSendOocMessage,
    oocPersistNext,
    onUpdateThread,
    onRollCommand,
    onNotify,
  ]);

  const activeModelKey =
    backendConfig.activeBackend === 'gemini'
      ? backendConfig.geminiModel
      : backendConfig.activeBackend === 'anthropic'
        ? backendConfig.anthropic?.model || 'claude-sonnet-5-6'
        : backendConfig.activeBackend === 'llamacpp'
          ? backendConfig.llamaCpp.model
          : backendConfig.openaiCompat.model;

  const activeTokenizerFamily = useMemo(
    () => resolveTokenizerFamily(activeModelKey, settings.tokenizerFamily ?? 'auto'),
    [activeModelKey, settings.tokenizerFamily]
  );

  useEffect(() => {
    void preloadCachedTokenizer(activeTokenizerFamily);
  }, [activeTokenizerFamily]);

  const activeVnMood = useMemo(() => {
    if (vnMoodOverride) return vnMoodOverride;
    if (settings.vnStageAutoMood === false) return 'neutral';
    const lastAssistant = [...thread.messages]
      .reverse()
      .find((m) => m.role === 'assistant');
    if (!lastAssistant) return 'neutral';
    const txt = getActiveMessageText(lastAssistant);
    return detectMoodFromText(txt, Object.keys(character.expressions ?? {}));
  }, [vnMoodOverride, settings.vnStageAutoMood, thread.messages, character.expressions]);

  const runStScriptCommand = useCallback(
    async (rawText: string): Promise<boolean> => {
      const parsed = parseStScript(rawText);
      if (!parsed) return false;
      const result = await executeStScript(parsed, {
        send: async (msg) => {
          onSendMessage(msg);
        },
        continueReply: async () => {
          onContinueReply();
        },
        impersonate: async () => {
          onImpersonate?.((draft) => composerHandleRef.current?.setText(draft));
        },
        setVar: (key, val) => {
          onUpdateThread(thread.id, (t) => ({
            ...t,
            chatVariables: { ...(t.chatVariables ?? {}), [key]: val },
            updatedAt: Date.now(),
          }));
        },
        getVar: (key) => thread.chatVariables?.[key],
        deleteVar: (key) => {
          onUpdateThread(thread.id, (t) => {
            const next = { ...(t.chatVariables ?? {}) };
            delete next[key];
            return { ...t, chatVariables: next, updatedAt: Date.now() };
          });
        },
        setGlobalVar: (key, val) => {
          onUpdateSettings?.({
            globalScriptVars: { ...(settings.globalScriptVars ?? {}), [key]: val },
          });
        },
        getGlobalVar: (key) => settings.globalScriptVars?.[key],
        setNote: (noteText) => {
          onUpdateThread(thread.id, (t) => ({
            ...t,
            authorNote: noteText,
            updatedAt: Date.now(),
          }));
        },
        swipe: (dir) => {
          const lastAssistant = [...thread.messages].reverse().find((m) => m.role === 'assistant');
          if (!lastAssistant) return;
          if (dir === 'left') onSwipeMessage(lastAssistant.id, -1);
          else if (dir === 'right') onSwipeMessage(lastAssistant.id, 1);
          else {
            const delta = dir - lastAssistant.activeSwipeIndex;
            if (delta < 0) onSwipeMessage(lastAssistant.id, -1);
            else if (delta > 0) onSwipeMessage(lastAssistant.id, 1);
          }
        },
        searchLore: (query) => {
          const q = query.trim().toLowerCase();
          if (!q) return [];
          const hits: string[] = [];
          for (const book of standaloneBooks) {
            for (const entry of book.entries) {
              if (
                (entry.keys ?? []).some((k) => k.toLowerCase().includes(q)) ||
                (entry.comment ?? '').toLowerCase().includes(q)
              ) {
                hits.push(entry.comment || entry.keys?.[0] || 'entry');
              }
            }
          }
          return hits.slice(0, 12);
        },
        notify: onNotify,
        askUser: (prompt, defaultValue) =>
          new Promise<string | null>((resolve) => {
            setAskInput(defaultValue ?? '');
            setAskModal({ prompt, defaultValue, resolve });
          }),
        setMood: (mood) => {
          setVnMoodOverride(mood);
          if (!settings.vnStageEnabled) {
            onUpdateSettings?.({ vnStageEnabled: true });
          }
        },
        setBackdrop: (bg) => {
          setVnBackdropOverride(bg || undefined);
          if (!settings.vnStageEnabled) {
            onUpdateSettings?.({ vnStageEnabled: true });
          }
        },
        speak: async (line) => {
          handleToggleSpeak(`script_${Date.now()}`, line);
        },
      });
      if (result.abortedReason && result.abortedReason !== 'Cancelled.') {
        onNotify(result.abortedReason);
      }
      return result.handled;
    },
    [
      onContinueReply,
      onImpersonate,
      onNotify,
      onSendMessage,
      onSwipeMessage,
      onUpdateSettings,
      onUpdateThread,
      settings.globalScriptVars,
      settings.vnStageEnabled,
      handleToggleSpeak,
      standaloneBooks,
      thread.chatVariables,
      thread.id,
      thread.messages,
    ]
  );

  const handleComposerSubmit = useCallback(
    (current: string, attachments?: MessageAttachment[]) => {
      if (oocMode) {
        const clean = current.trim();
        if (!clean || oocBusy || !onSendOocMessage) return;
        setOocBusy(true);
        void onSendOocMessage(thread.id, clean, oocPersistNext).finally(() => setOocBusy(false));
      } else if (!attachments?.length && current.trim().startsWith('/') && parseStScript(current)) {
        void runStScriptCommand(current);
      } else {
        onSendMessage(current, attachments);
      }
    },
    [onSendMessage, onSendOocMessage, oocMode, oocBusy, oocPersistNext, thread.id, runStScriptCommand]
  );

  const backendSummary =
    backendConfig.activeBackend === 'gemini'
      ? backendConfig.geminiModel
      : backendConfig.activeBackend === 'anthropic'
        ? `Anthropic · ${backendConfig.anthropic?.model || 'claude'}`
        : backendConfig.activeBackend === 'llamacpp'
          ? `llama.cpp · ${backendConfig.llamaCpp.model || 'local'}`
          : `OpenAI · ${backendConfig.openaiCompat.model || 'custom'}`;

  const hasBudget = preset.contextTokenBudget > 0;
  const tokenPercent = hasBudget
    ? Math.min(100, Math.round((assembledPrompt.totalTokens / preset.contextTokenBudget) * 100))
    : 0;

  const linkedAndChatBooksForExport = useMemo(() => {
    const ids = new Set<string>();
    if (character.linkedLorebookId) ids.add(character.linkedLorebookId);
    for (const id of thread.chatLorebookIds ?? []) ids.add(id);
    return standaloneBooks.filter(
      (b) => b.id && ids.has(b.id) && b.format !== 'script' && b.entries.length > 0
    );
  }, [character.linkedLorebookId, thread.chatLorebookIds, standaloneBooks]);

  const executeExportJson = async (
    includeLinkedBooks: boolean,
    includeOverrides = true,
    version: 'v3' | 'v2' = 'v3'
  ) => {
    try {
      const { mergeBooksForExport, toCharaCardV2Object, toCharaCardV3Object } = await import(
        '../core/cardV2'
      );
      const srcCard = includeOverrides ? character : baseCard;
      const cardToExport =
        includeLinkedBooks && linkedAndChatBooksForExport.length > 0
          ? {
              ...srcCard,
              character_book: mergeBooksForExport(
                srcCard.character_book,
                linkedAndChatBooksForExport
              ),
            }
          : srcCard;
      const payloadObj =
        version === 'v3' ? toCharaCardV3Object(cardToExport) : toCharaCardV2Object(cardToExport);
      const payload = JSON.stringify(payloadObj, null, 2);
      deferredDownload(
        `${srcCard.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'character'}.${version}.json`,
        payload,
        'application/json'
      );
      const verLabel = version.toUpperCase();
      onNotify(
        includeLinkedBooks && linkedAndChatBooksForExport.length > 0
          ? `Exported ${srcCard.name} with linked lorebooks (${verLabel} JSON)`
          : `Exported ${srcCard.name} as ${verLabel} JSON`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'JSON export failed');
    }
  };

  const executeExportPng = async (includeLinkedBooks: boolean, includeOverrides = true) => {
    try {
      const { embedCardInPng, mergeBooksForExport } = await import('../core/cardV2');
      const srcCard = includeOverrides ? character : baseCard;
      const cardToExport =
        includeLinkedBooks && linkedAndChatBooksForExport.length > 0
          ? {
              ...srcCard,
              character_book: mergeBooksForExport(
                srcCard.character_book,
                linkedAndChatBooksForExport
              ),
            }
          : srcCard;
      const resolvedAvatar = await resolveAssetToDataUrl(srcCard.avatar);
      const pngBytes = await renderPortraitToPngBytes(
        resolvedAvatar,
        srcCard.name,
        settings.forbidExternalMedia
      );
      const cardPng = embedCardInPng(pngBytes, cardToExport);
      deferredDownload(
        `${srcCard.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'character'}.png`,
        new Uint8Array(cardPng),
        'image/png'
      );
      onNotify(
        includeLinkedBooks && linkedAndChatBooksForExport.length > 0
          ? `Exported ${srcCard.name} with linked lorebooks (PNG)`
          : `Exported ${srcCard.name} as V2 PNG`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'PNG export failed');
    }
  };

  const executeExportStbl = async (includeLinkedBooks: boolean, includeOverrides = true) => {
    try {
      const { encodeCharacterStbl, mergeBooksForExport } = await import('../core/cardV2');
      const srcCard = includeOverrides ? character : baseCard;
      const cardToExport =
        includeLinkedBooks && linkedAndChatBooksForExport.length > 0
          ? {
              ...srcCard,
              character_book: mergeBooksForExport(
                srcCard.character_book,
                linkedAndChatBooksForExport
              ),
            }
          : srcCard;
      const { getBinaryAssetBytes } = await import('../services/assetStore');
      const avatarData = await getBinaryAssetBytes(srcCard.avatar);
      const bundle = await encodeCharacterStbl({
        card: cardToExport,
        avatarBytes: avatarData?.bytes,
        avatarMime: avatarData?.mime,
        tier: settings.optimizationTier ?? 'balanced',
      });
      deferredDownload(
        `${srcCard.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'character'}.stbl`,
        new Uint8Array(bundle),
        'application/octet-stream'
      );
      onNotify(
        includeLinkedBooks && linkedAndChatBooksForExport.length > 0
          ? `Exported ${srcCard.name} with linked lorebooks (.stbl)`
          : `Exported ${srcCard.name} as .stbl bundle`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '.stbl export failed');
    }
  };

  const handleExportJson = () => {
    setExportIncludeOverrides(overriddenKeys.length > 0);
    setExportJsonVersion('v3');
    setExportPromptFormat('json');
  };

  const handleExportPng = async () => {
    if (linkedAndChatBooksForExport.length > 0 || overriddenKeys.length > 0) {
      setExportIncludeOverrides(true);
      setExportPromptFormat('png');
      return;
    }
    await executeExportPng(false, false);
  };

  const handleExportStbl = async () => {
    if (linkedAndChatBooksForExport.length > 0 || overriddenKeys.length > 0) {
      setExportIncludeOverrides(true);
      setExportPromptFormat('stbl');
      return;
    }
    await executeExportStbl(false, false);
  };

  const makeChatExportSlug = () => {
    const exportTitle = getThreadDisplayName(thread, allCharacters);
    return (
      `${character.name}-${exportTitle}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'chat'
    );
  };

  const hydrateThreadForExport = async (source: ChatThread): Promise<ChatThread> => {
    const startP =
      typeof source._loadedStartPage === 'number' && source._loadedStartPage > 0
        ? source._loadedStartPage
        : 0;
    if (startP === 0) return source;
    const { idbStreamThreadPages } = await import('../services/idbStore');
    const archived: ChatMessage[] = [];
    await idbStreamThreadPages(source.id, startP, (_pageIdx, msgs) => {
      for (let i = 0; i < msgs.length; i++) archived.push(msgs[i]);
    });
    return {
      ...source,
      messages: [...archived, ...source.messages],
      _loadedStartPage: 0,
      _unloadedEarlierCount: 0,
    };
  };

  const handleLoadEarlierPages = async (pagesToLoad = 4, targetPageIndex?: number) => {
    if (loadingEarlierPages || loadedStartPage <= 0) return;
    setLoadingEarlierPages(true);
    try {
      const { idbGetThreadPageRange } = await import('../services/idbStore');
      const { prependWindowPages } = await import('../core/threadPages');
      const nextStart =
        targetPageIndex !== undefined
          ? Math.max(0, Math.min(loadedStartPage - 1, targetPageIndex - 1))
          : Math.max(0, loadedStartPage - pagesToLoad);
      const fetched = await idbGetThreadPageRange(thread.id, nextStart, loadedStartPage, {
        onWarning: onNotify,
      });
      if (fetched.length === 0) {
        onNotify('No additional archived pages found.');
        return;
      }
      const el = messagesScrollRef.current;
      const prevHeight = el?.scrollHeight ?? 0;
      const prevTop = el?.scrollTop ?? 0;
      const merged = prependWindowPages(loadedStartPage, thread.messages, fetched);
      if (merged.prependedCount === 0) return;
      onUpdateThread(thread.id, (prev) => ({
        ...prev,
        messages: merged.nextMessages,
        _loadedStartPage: merged.nextLoadedStartPage,
        _unloadedEarlierCount: merged.nextUnloadedEarlierCount,
      }));
      if (targetPageIndex === undefined && el) {
        requestAnimationFrame(() => {
          const delta = el.scrollHeight - prevHeight;
          if (delta > 0) {
            el.scrollTop = prevTop + delta;
          }
        });
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load archived messages');
    } finally {
      setLoadingEarlierPages(false);
    }
  };

  const handleSearchArchivedPages = async () => {
    const q = searchQuery.trim();
    if (!q || loadedStartPage <= 0) return;
    archiveSearchAbortRef.current?.abort();
    const ac = new AbortController();
    archiveSearchAbortRef.current = ac;
    setArchiveSearchRunning(true);
    setArchiveSearchProgress(`0/${loadedStartPage}`);
    setArchiveSearchHits([]);
    try {
      const { idbSearchThreadPages } = await import('../services/idbStore');
      const hits = await idbSearchThreadPages(thread.id, loadedStartPage, q, {
        caseSensitive: searchCaseSensitive,
        wholeWord: searchWholeWord,
        maxHits: 100,
        signal: ac.signal,
        onProgress: (done, total) => {
          if (done === 1 || done % 4 === 0 || done === total) {
            setArchiveSearchProgress(`${done}/${total}`);
          }
        },
      });
      if (!ac.signal.aborted) {
        setArchiveSearchHits(hits);
        setArchiveSearchProgress(null);
      }
    } catch (err) {
      if (!ac.signal.aborted) {
        onNotify(err instanceof Error ? err.message : 'Archive search failed');
        setArchiveSearchProgress(null);
      }
    } finally {
      if (archiveSearchAbortRef.current === ac) {
        archiveSearchAbortRef.current = null;
        setArchiveSearchRunning(false);
      }
    }
  };

  const handleExportJsonl = async () => {
    if (loadedStartPage > 0) {
      onNotify('Streaming archived history for JSONL export…');
      const full = await hydrateThreadForExport(thread);
      const jsonl = exportThreadAsJsonl(full, character.name, persona.name);
      deferredDownload(`${makeChatExportSlug()}.jsonl`, jsonl, 'application/x-ndjson;charset=utf-8');
      onNotify('Exported full chat as JSONL');
      return;
    }
    const jsonl = exportThreadAsJsonl(thread, character.name, persona.name);
    deferredDownload(`${makeChatExportSlug()}.jsonl`, jsonl, 'application/x-ndjson;charset=utf-8');
    onNotify('Exported chat as JSONL');
  };

  const handleExportMarkdown = async () => {
    if (loadedStartPage > 0) {
      onNotify('Streaming archived history for Markdown export…');
      const full = await hydrateThreadForExport(thread);
      const md = exportThreadAsMarkdown(full, character.name, persona.name);
      deferredDownload(`${makeChatExportSlug()}.md`, md, 'text/markdown;charset=utf-8');
      onNotify('Exported full chat as Markdown');
      return;
    }
    const md = exportThreadAsMarkdown(thread, character.name, persona.name);
    deferredDownload(`${makeChatExportSlug()}.md`, md, 'text/markdown;charset=utf-8');
    onNotify('Exported chat as Markdown');
  };

  const handleExportHtml = async () => {
    if (loadedStartPage > 0) {
      onNotify('Streaming archived history for HTML export…');
      const full = await hydrateThreadForExport(thread);
      const html = exportThreadAsHtml(full, character.name, persona.name);
      deferredDownload(`${makeChatExportSlug()}.html`, html, 'text/html;charset=utf-8');
      onNotify('Exported full chat as standalone HTML');
      return;
    }
    const html = exportThreadAsHtml(thread, character.name, persona.name);
    deferredDownload(`${makeChatExportSlug()}.html`, html, 'text/html;charset=utf-8');
    onNotify('Exported chat as standalone HTML');
  };

  const handleExportAllChatsBundle = async () => {
    const needsFull = characterThreads.some(
      (t) => t._summaryOnly || (typeof t._loadedStartPage === 'number' && t._loadedStartPage > 0)
    );
    let threadsToExport = characterThreads;
    if (needsFull) {
      onNotify('Loading archived pages for full bundle export…');
      const { idbGetThread } = await import('../services/idbStore');
      threadsToExport = await Promise.all(
        characterThreads.map(async (t) => {
          if (t._summaryOnly || (typeof t._loadedStartPage === 'number' && t._loadedStartPage > 0)) {
            return (await idbGetThread(t.id)) ?? t;
          }
          return t;
        })
      );
    }
    const payload = {
      format: 'stable-chats-bundle-v1',
      version: 1,
      characterName: character.name,
      exportedAt: new Date().toISOString(),
      count: threadsToExport.length,
      threads: threadsToExport,
    };
    const stamp = new Date().toISOString().slice(0, 10);
    deferredDownload(
      `${makeChatExportSlug()}-all-${stamp}.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
    onNotify(`Exported ${threadsToExport.length} chat${threadsToExport.length === 1 ? '' : 's'} bundle`);
  };

  const handleImportJsonlFiles = async (files: File[]) => {
    let importedCount = 0;
    let firstError: string | null = null;
    for (const file of files) {
      try {
        if (file.size > 25 * 1024 * 1024) {
          throw new Error(`${file.name} exceeds the 25 MB safety limit.`);
        }
        const raw = await file.text();
        const baseName = file.name.replace(/\.(jsonl|ndjson|txt)$/i, '').trim() || 'Imported Chat';
        const imported = importThreadFromJsonl(raw, character.id, persona.id, baseName);
        onImportJsonl?.(imported);
        importedCount += 1;
      } catch (err) {
        if (!firstError) {
          firstError = err instanceof Error ? err.message : `Failed to import ${file.name}`;
        }
      }
    }
    if (importedCount > 0) {
      setChatsModalOpen(false);
      onNotify(
        importedCount === 1
          ? 'Imported 1 chat'
          : `Imported ${importedCount} chats`
      );
    }
    if (firstError) {
      onNotify(firstError);
    }
  };

  const groupMembers = useMemo(() => {
    if (!thread.isGroup || !thread.groupMemberIds?.length) return [];
    return thread.groupMemberIds
      .map((id) => allCharacters.find((c) => c.id === id))
      .filter((c): c is CharacterCard => Boolean(c));
  }, [thread.isGroup, thread.groupMemberIds, allCharacters]);

  const roomPlaceholder = useMemo(
    () => getRoomPlaceholderName(thread, allCharacters),
    [thread, allCharacters]
  );

  const oocPersistCount = useMemo(
    () => thread.messages.filter((m) => Boolean(m.ooc && m.oocPersist)).length,
    [thread.messages]
  );

  const oocCount = useMemo(
    () => thread.messages.filter((m) => Boolean(m.ooc)).length,
    [thread.messages]
  );

  const rpMessages = useMemo(
    () => thread.messages.filter((m) => !m.ooc),
    [thread.messages]
  );

  const rpIndexById = useMemo(() => {
    const map = new Map<string, number>();
    rpMessages.forEach((m, i) => map.set(m.id, i));
    return map;
  }, [rpMessages]);

  const lastRpMessage = rpMessages[rpMessages.length - 1];
  const lastRpAssistantId =
    lastRpMessage?.role === 'assistant' ? lastRpMessage.id : null;

  const displaySourceMessages = useMemo(
    () => (oocMode ? thread.messages : rpMessages),
    [thread.messages, rpMessages, oocMode]
  );

  const activeFindHighlight = useMemo<FindHighlightOptions | undefined>(() => {
    const q = searchQuery.trim();
    if (!searchBarOpen || !q) return undefined;
    return {
      query: q,
      caseSensitive: searchCaseSensitive,
      wholeWord: searchWholeWord,
    };
  }, [searchBarOpen, searchQuery, searchCaseSensitive, searchWholeWord]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim();
    const base =
      searchFilter === 'pinned'
        ? displaySourceMessages.filter((m) => (m.ooc ? m.oocPersist : m.pinned))
        : displaySourceMessages;
    if (!q) {
      return searchFilter === 'pinned' ? base.map((m) => m.id) : [];
    }
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = searchWholeWord
      ? `(?<![a-zA-Z0-9_])${escaped}(?![a-zA-Z0-9_])`
      : escaped;
    let re: RegExp | null = null;
    try {
      re = new RegExp(pattern, searchCaseSensitive ? '' : 'i');
    } catch {
      re = null;
    }
    return base
      .filter((m) => {
        const txt = getActiveMessageText(m);
        if (re) return re.test(txt);
        return searchCaseSensitive
          ? txt.includes(q)
          : txt.toLowerCase().includes(q.toLowerCase());
      })
      .map((m) => m.id);
  }, [searchQuery, searchCaseSensitive, searchWholeWord, searchFilter, displaySourceMessages]);

  const searchMatchSet = useMemo(() => new Set(searchMatches), [searchMatches]);

  useEffect(() => {
    setSearchIdx(0);
  }, [searchQuery, searchCaseSensitive, searchWholeWord, searchFilter, thread.id, oocMode]);

  const checkpointByMsgId = useMemo(() => {
    const map = new Map<string, ChatCheckpoint>();
    for (const cp of thread.checkpoints ?? []) {
      map.set(cp.messageId, cp);
    }
    return map;
  }, [thread.checkpoints]);

  const chunkGapPx = settings.compactChatMode ? 8 : 16;

  const { displayChunks, chunkIndexByMsgId } = useMemo(() => {
    type ChunkItem =
      | { kind: 'rp'; key: string; msg: ChatMessage; idx: number; estHeight: number }
      | {
          kind: 'ooc-group';
          key: string;
          items: Array<{ msg: ChatMessage; idx: number }>;
          estHeight: number;
        };
    const chunks: ChunkItem[] = [];
    const byMsgId = new Map<string, number>();
    const estByKey = new Map<string, number>();

    for (let idx = 0; idx < displaySourceMessages.length; idx++) {
      const msg = displaySourceMessages[idx];
      const activeSwipeAtts = msg.swipesAttachments?.[msg.activeSwipeIndex ?? 0];
      const msgEst = estimateMessageHeightPx(getActiveMessageText(msg).length, {
        hasAttachments: Boolean(activeSwipeAtts && activeSwipeAtts.length > 0),
        hasCheckpoint: !msg.ooc && checkpointByMsgId.has(msg.id),
        compact: Boolean(settings.compactChatMode),
        gapPx: msg.ooc ? 8 : chunkGapPx,
      });
      if (msg.ooc) {
        const prev = chunks[chunks.length - 1];
        if (prev && prev.kind === 'ooc-group') {
          prev.items.push({ msg, idx });
          prev.estHeight += msgEst;
          estByKey.set(prev.key, prev.estHeight);
          byMsgId.set(msg.id, chunks.length - 1);
          continue;
        }
        const key = `ooc-${msg.id}`;
        const estHeight = msgEst + 56 + chunkGapPx;
        chunks.push({ kind: 'ooc-group', key, items: [{ msg, idx }], estHeight });
        estByKey.set(key, estHeight);
        byMsgId.set(msg.id, chunks.length - 1);
      } else {
        chunks.push({ kind: 'rp', key: msg.id, msg, idx, estHeight: msgEst });
        estByKey.set(msg.id, msgEst);
        byMsgId.set(msg.id, chunks.length - 1);
      }
    }
    chunkEstHeightByKeyRef.current = estByKey;
    return { displayChunks: chunks, chunkIndexByMsgId: byMsgId };
  }, [displaySourceMessages, checkpointByMsgId, settings.compactChatMode, chunkGapPx]);

  const slidingOverscan = useMemo(
    () => resolveSlidingOverscan(DEFAULT_CHAT_WINDOW_SIZE),
    []
  );
  const totalChunks = displayChunks.length;
  const slidingEnabled = slidingOverscan.enabled && totalChunks > SLIDING_ACTIVATE_CHUNK_COUNT;

  const chunkOffsets = useMemo(() => {
    const next = buildChunkOffsets(
      totalChunks,
      (i) => {
        const c = displayChunks[i];
        return measuredChunkHeightsRef.current.get(c.key) ?? c.estHeight;
      },
      chunkOffsetsBufRef.current
    );
    chunkOffsetsBufRef.current = next;
    return next;
  }, [displayChunks, totalChunks, chunkHeightVersion]);

  const effectiveStart = !slidingEnabled
    ? 0
    : Math.max(0, Math.min(slidingRange.start, Math.max(0, totalChunks - 1)));
  const effectiveEnd = !slidingEnabled
    ? totalChunks
    : Math.min(totalChunks, Math.max(effectiveStart + 1, slidingRange.end));

  slidingRangeRef.current = { start: effectiveStart, end: effectiveEnd };

  // Keep slidingRange locked to the latest messages when opening a thread, hydrating, or receiving new replies near bottom
  const prevTotalChunksRef = useRef(totalChunks);
  useLayoutEffect(() => {
    const prevTotal = prevTotalChunksRef.current;
    prevTotalChunksRef.current = totalChunks;
    if (!slidingEnabled) return;
    if (pendingScrollMsgId) return;
    const grew = totalChunks !== prevTotal;
    const outOfRange = slidingRangeRef.current.end > totalChunks || slidingRangeRef.current.end === 0;
    if (outOfRange || (grew && isNearBottomRef.current)) {
      const nextStart = Math.max(0, totalChunks - (slidingOverscan.before + 12));
      const nextEnd = totalChunks;
      if (slidingRangeRef.current.start !== nextStart || slidingRangeRef.current.end !== nextEnd) {
        pendingWindowAnchorRef.current = null;
        setSlidingRange({ start: nextStart, end: nextEnd });
      }
    }
  }, [totalChunks, slidingEnabled, slidingOverscan.before, pendingScrollMsgId]);

  const visibleChunks = slidingEnabled
    ? displayChunks.slice(effectiveStart, effectiveEnd)
    : displayChunks;
  const scheduleIdleHeightRebuild = useCallback(() => {
    if (heightBumpTimerRef.current !== null) {
      window.clearTimeout(heightBumpTimerRef.current);
    }
    heightBumpTimerRef.current = window.setTimeout(() => {
      heightBumpTimerRef.current = null;
      setChunkHeightVersion((v) => v + 1);
    }, 180);
  }, []);

  const totalHeightPx = chunkOffsets[totalChunks] ?? 0;
  const rawTopSpacerPx = slidingEnabled ? (chunkOffsets[effectiveStart] ?? 0) : 0;
  const topSpacerPx =
    !slidingEnabled || effectiveStart === 0
      ? 0
      : Math.max(0, rawTopSpacerPx + topSpacerBiasRef.current);
  const bottomSpacerPx = slidingEnabled
    ? Math.max(0, totalHeightPx - (chunkOffsets[effectiveEnd] ?? totalHeightPx))
    : 0;

  // Preserve exact visual topSpacerPx whenever chunkOffsets rebuilds after scrolling goes idle
  useLayoutEffect(() => {
    const heightVersionChanged = lastHeightVersionRef.current !== chunkHeightVersion;
    lastHeightVersionRef.current = chunkHeightVersion;
    if (!slidingEnabled || effectiveStart === 0) {
      topSpacerBiasRef.current = 0;
      topSpacerPxRef.current = 0;
      rawTopSpacerRef.current = 0;
      return;
    }
    if (heightVersionChanged) {
      const targetSpacer = topSpacerPxRef.current;
      topSpacerBiasRef.current = targetSpacer - rawTopSpacerPx;
      rawTopSpacerRef.current = rawTopSpacerPx;
      if (topSpacerElRef.current) {
        topSpacerElRef.current.style.height = `${targetSpacer}px`;
      }
      return;
    }
    rawTopSpacerRef.current = rawTopSpacerPx;
    topSpacerPxRef.current = topSpacerPx;
  }, [chunkHeightVersion, effectiveStart, rawTopSpacerPx, slidingEnabled, topSpacerPx]);

  // Absorb layout shifts above the viewport into the top spacer instead of mutating scrollTop (keeps GPU fling intact)
  const applyAnchorDeltaWithoutFlingCancel = useCallback(
    (delta: number, scrollEl: HTMLDivElement | null) => {
      if (Math.abs(delta) < 1) return;
      const start = slidingRangeRef.current.start;
      const currentSpacer = topSpacerPxRef.current;
      const rawSpacer = rawTopSpacerRef.current;
      const desiredSpacer = currentSpacer - delta;
      const topSpacerEl = topSpacerElRef.current;

      if (start > 0 && topSpacerEl && desiredSpacer >= 0) {
        topSpacerBiasRef.current = desiredSpacer - rawSpacer;
        topSpacerPxRef.current = desiredSpacer;
        topSpacerEl.style.height = `${desiredSpacer}px`;
        return;
      }

      if (start > 0 && topSpacerEl && currentSpacer > 0) {
        // Clamp spacer to 0 and apply only the leftover remainder to scrollTop
        const remaining = delta - currentSpacer;
        topSpacerBiasRef.current = -rawSpacer;
        topSpacerPxRef.current = 0;
        topSpacerEl.style.height = '0px';
        if (scrollEl) scrollEl.scrollTop += remaining;
        return;
      }

      if (scrollEl) {
        scrollEl.scrollTop += delta;
      }
    },
    []
  );

  // Observe post-mount chunk resizes (e.g. expanding <think>, images loading, editing) without DPR subpixel wobble
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      let anyChanged = false;
      const scrollEl = messagesScrollRef.current;
      const scrollRect = scrollEl?.getBoundingClientRect();
      const canCompensateScroll =
        Boolean(scrollEl && scrollRect) &&
        !isNearBottomRef.current &&
        pendingWindowAnchorRef.current === null;
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const key = chunkKeyByElRef.current.get(el) ?? el.dataset.chunkKey;
        if (!key) continue;
        const boxH = entry.borderBoxSize?.[0]?.blockSize ?? el.getBoundingClientRect().height;
        const h = Math.round(boxH);
        if (h <= 0) continue;
        const est = chunkEstHeightByKeyRef.current.get(key) ?? DEFAULT_ESTIMATED_ROW_HEIGHT_PX;
        const prevH = measuredChunkHeightsRef.current.get(key) ?? est;
        const delta = h - prevH;
        if (Math.abs(delta) >= 2) {
          measuredChunkHeightsRef.current.set(key, h);
          anyChanged = true;
          if (canCompensateScroll && scrollEl && scrollRect) {
            const rect = el.getBoundingClientRect();
            if (rect.bottom <= scrollRect.top) {
              applyAnchorDeltaWithoutFlingCancel(delta, scrollEl);
            }
          }
        }
      }
      if (anyChanged) {
        scheduleIdleHeightRebuild();
      }
    });
    resizeObserverRef.current = ro;
    chunkNodeMapRef.current.forEach((node) => ro.observe(node));
    return () => {
      ro.disconnect();
      resizeObserverRef.current = null;
      if (heightBumpTimerRef.current !== null) {
        window.clearTimeout(heightBumpTimerRef.current);
        heightBumpTimerRef.current = null;
      }
      if (scrollWindowRafRef.current !== null) {
        cancelAnimationFrame(scrollWindowRafRef.current);
        scrollWindowRafRef.current = null;
      }
    };
  }, [applyAnchorDeltaWithoutFlingCancel, scheduleIdleHeightRebuild]);

  // Stable per-key ref callbacks prevent ResizeObserver detach/reattach churn on every render
  const bindChunkRef = useCallback((key: string) => {
    const existing = chunkRefCallbacksRef.current.get(key);
    if (existing) return existing;
    const cb = (node: HTMLDivElement | null) => {
      const prevNode = chunkNodeMapRef.current.get(key);
      if (prevNode && prevNode !== node) {
        resizeObserverRef.current?.unobserve(prevNode);
        chunkKeyByElRef.current.delete(prevNode);
        chunkNodeMapRef.current.delete(key);
      }
      if (node) {
        chunkNodeMapRef.current.set(key, node);
        chunkKeyByElRef.current.set(node, key);
        resizeObserverRef.current?.observe(node);
      } else {
        chunkRefCallbacksRef.current.delete(key);
      }
    };
    chunkRefCallbacksRef.current.set(key, cb);
    return cb;
  }, []);

  // Measure newly mounted chunks & lock exact visual position synchronously BEFORE paint
  useLayoutEffect(() => {
    if (!slidingEnabled) {
      pendingWindowAnchorRef.current = null;
      return;
    }
    const scrollEl = messagesScrollRef.current;
    const anchor = pendingWindowAnchorRef.current;

    let anyMeasuredNew = false;
    chunkNodeMapRef.current.forEach((node, key) => {
      const h = Math.round(node.getBoundingClientRect().height);
      if (h <= 0) return;
      const est = chunkEstHeightByKeyRef.current.get(key) ?? DEFAULT_ESTIMATED_ROW_HEIGHT_PX;
      const prevH = measuredChunkHeightsRef.current.get(key) ?? est;
      if (Math.abs(h - prevH) >= 2) {
        measuredChunkHeightsRef.current.set(key, h);
        anyMeasuredNew = true;
      }
    });

    if (anchor && scrollEl) {
      const node = chunkNodeMapRef.current.get(anchor.key);
      if (node) {
        const delta = node.offsetTop - anchor.prevOffsetTop;
        if (Math.abs(delta) >= 1) {
          applyAnchorDeltaWithoutFlingCancel(delta, scrollEl);
        }
      }
    }
    pendingWindowAnchorRef.current = null;

    if (anyMeasuredNew) {
      scheduleIdleHeightRebuild();
    }
  }, [
    effectiveStart,
    effectiveEnd,
    slidingEnabled,
    applyAnchorDeltaWithoutFlingCancel,
    scheduleIdleHeightRebuild,
  ]);

  // Idle pre-warm: parse +/- 8 adjacent chunks ahead of the sliding window so first-visit fast flicks hit warm LRU cache
  useEffect(() => {
    if (!slidingEnabled) return;
    const prewarmRadius = 8;
    const queue: ChatMessage[] = [];
    const beforeStart = Math.max(0, effectiveStart - prewarmRadius);
    for (let i = effectiveStart - 1; i >= beforeStart; i--) {
      const c = displayChunks[i];
      if (!c) continue;
      if (c.kind === 'rp') queue.push(c.msg);
      else for (const item of c.items) queue.push(item.msg);
    }
    const afterEnd = Math.min(totalChunks, effectiveEnd + prewarmRadius);
    for (let i = effectiveEnd; i < afterEnd; i++) {
      const c = displayChunks[i];
      if (!c) continue;
      if (c.kind === 'rp') queue.push(c.msg);
      else for (const item of c.items) queue.push(item.msg);
    }
    if (queue.length === 0) return;

    let cancelled = false;
    let cursor = 0;
    let idleId: number | null = null;
    let timerId: number | null = null;
    const stripOocTags = Boolean(settings.stripOocTags);
    const reasoningEnabled = reasoningCfg.requestReasoning !== false;

    const runSlice = () => {
      if (cancelled || cursor >= queue.length) return;
      const limit = Math.min(queue.length, cursor + 2);
      for (; cursor < limit; cursor++) {
        const msg = queue[cursor];
        const rawText = getActiveMessageText(msg);
        if (!rawText || (rawText.includes('{') && /\{\{\s*idle_duration\b/i.test(rawText))) continue;
        const cached = getCachedMessageDisplay({
          msgId: msg.id,
          swipeIndex: msg.activeSwipeIndex ?? 0,
          rawText,
          isUser: msg.role === 'user',
          macroCtx,
          reasoningEnabled,
          autoParseReasoning: Boolean(reasoningCfg.autoParse),
          reasoningPrefix: reasoningCfg.prefix,
          reasoningSuffix: reasoningCfg.suffix,
          regexRules: effectiveRegexRules,
        });
        parseProseBlocks(cached.displayBody, stripOocTags);
      }
      if (!cancelled && cursor < queue.length) {
        schedule();
      }
    };

    const schedule = () => {
      if (typeof window !== 'undefined' && typeof (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback === 'function') {
        idleId = (window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback(runSlice, { timeout: 250 });
      } else {
        timerId = window.setTimeout(runSlice, 40);
      }
    };

    schedule();
    return () => {
      cancelled = true;
      if (idleId !== null && typeof window !== 'undefined' && typeof (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback === 'function') {
        (window as Window & { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(idleId);
      }
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [
    slidingEnabled,
    effectiveStart,
    effectiveEnd,
    totalChunks,
    displayChunks,
    macroCtx,
    reasoningCfg,
    effectiveRegexRules,
    settings.stripOocTags,
  ]);

  const syncSlidingWindowFromScroll = useCallback(() => {
    if (!slidingEnabled) return;
    const el = messagesScrollRef.current;
    if (!el) return;
    const prev = slidingRangeRef.current;
    // Convert DOM scrollTop back into unbiased chunkOffsets coordinate space
    const offsetSpaceScrollTop = Math.max(0, el.scrollTop - topSpacerBiasRef.current);
    const next = computeSlidingChatWindow({
      offsets: chunkOffsets,
      totalChunks,
      scrollTop: offsetSpaceScrollTop,
      viewportHeight: el.clientHeight,
      overscanBefore: slidingOverscan.before,
      overscanAfter: slidingOverscan.after,
      prevStart: prev.start,
      prevEnd: prev.end,
    });
    if (next.start !== prev.start || next.end !== prev.end) {
      if (next.start !== prev.start) {
        const scrollTop = el.scrollTop;
        const overlapStart = Math.max(prev.start, next.start);
        const overlapEnd = Math.min(prev.end, next.end);
        let anchor: { key: string; prevOffsetTop: number } | null = null;
        for (let i = overlapStart; i < overlapEnd; i++) {
          const chunk = displayChunks[i];
          if (!chunk) continue;
          const node = chunkNodeMapRef.current.get(chunk.key);
          if (!node) continue;
          if (node.offsetTop + node.offsetHeight > scrollTop) {
            anchor = { key: chunk.key, prevOffsetTop: node.offsetTop };
            break;
          }
        }
        pendingWindowAnchorRef.current = anchor;
      } else {
        pendingWindowAnchorRef.current = null;
      }
      setSlidingRange({ start: next.start, end: next.end });
    }
  }, [slidingEnabled, chunkOffsets, totalChunks, slidingOverscan.before, slidingOverscan.after, displayChunks]);

  const ensureMessageVisible = (msgId: string) => {
    const chunkIdx = chunkIndexByMsgId.get(msgId);
    if (chunkIdx === undefined) return;
    pendingWindowAnchorRef.current = null;
    topSpacerBiasRef.current = 0;
    isNearBottomRef.current = false;
    if (slidingEnabled) {
      const win = computeSlidingChatWindow({
        offsets: chunkOffsets,
        totalChunks,
        scrollTop: 0,
        viewportHeight: messagesScrollRef.current?.clientHeight || 720,
        overscanBefore: slidingOverscan.before,
        overscanAfter: slidingOverscan.after,
        pinnedChunkIndex: chunkIdx,
      });
      setSlidingRange({ start: win.start, end: win.end });
      const scrollEl = messagesScrollRef.current;
      if (scrollEl) {
        scrollEl.scrollTop = Math.max(0, (chunkOffsets[chunkIdx] ?? 0) - 120);
      }
    }
    setPendingScrollMsgId(msgId);
  };

  const jumpToMatch = (idx: number) => {
    if (searchMatches.length === 0) return;
    const wrapped = (idx + searchMatches.length) % searchMatches.length;
    setSearchIdx(wrapped);
    ensureMessageVisible(searchMatches[wrapped]);
  };

  useEffect(() => {
    if (sidebarTab !== 'tree' || !onEnsureThreadsHydrated) return;
    const unhydratedIds = characterThreads.filter((t) => t._summaryOnly).map((t) => t.id);
    if (unhydratedIds.length > 0) {
      onEnsureThreadsHydrated(unhydratedIds);
    }
  }, [sidebarTab, characterThreads, onEnsureThreadsHydrated]);

  const handleAvatarUpload = async (file: File) => {
    try {
      const compressedBlob = await compressAvatarFileToBlob(
        file,
        settings.mediaCompressionPreset ?? 'preserve'
      );
      const ref = await storeBlobAsAsset(compressedBlob, 'avatar', compressedBlob.type);
      onUpdateCharacter({ ...baseCard, avatar: ref, updatedAt: Date.now() });
      onNotify('Updated portrait');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update portrait');
    }
  };

  return (
    <div
      data-outrider-chat={isOutrider ? 'true' : undefined}
      className="stable-view stable-view-chat flex-1 min-h-0 min-w-0 flex flex-col relative overflow-x-hidden"
    >
      {/* Main Chat Box */}
      <main
        className="stable-chat-main flex-1 min-h-0 min-w-0 flex flex-col bg-[var(--bg-app)] relative overflow-x-hidden"
        style={scopedThemeStyle}
      >
        {oocMode && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-20 shadow-[inset_0_0_46px_rgba(99,102,241,0.3),inset_0_0_0_1.5px_rgba(129,140,248,0.55)]"
          />
        )}
        {/* Centered Top Exit-Zen Bar (slides down from middle top when scrolling up) */}
        {zenMode && (
          <div
            onMouseEnter={() => {
              if (zenHideTimerRef.current !== null) {
                window.clearTimeout(zenHideTimerRef.current);
                zenHideTimerRef.current = null;
              }
              setZenExitVisible(true);
            }}
            onMouseLeave={() => revealZenExit()}
            className={`fixed top-3 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1.5 transition-all duration-200 ${
              zenExitVisible
                ? 'translate-y-0 opacity-100'
                : '-translate-y-12 opacity-0 pointer-events-none'
            }`}
          >
            {statusHudActive && statusHudCfg.showInZenMode && (
              <button
                type="button"
                data-testid="zen-status-hud-button"
                onClick={handleToggleStatusHud}
                onFocus={() => {
                  if (zenHideTimerRef.current !== null) {
                    window.clearTimeout(zenHideTimerRef.current);
                    zenHideTimerRef.current = null;
                  }
                  setZenExitVisible(true);
                }}
                onBlur={() => revealZenExit()}
                aria-label="Toggle Status HUD"
                aria-pressed={statusHudBarOpen || statusHudDrawerOpen}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-medium backdrop-blur-md shadow-xl transition-colors ${
                  statusHudBarOpen || statusHudDrawerOpen
                    ? 'border-[var(--accent)] bg-[var(--bg-active)]/95 text-[var(--accent)]'
                    : 'border-[var(--border-strong)] bg-[var(--bg-surface)]/92 text-[var(--text-primary)] hover:border-[var(--accent)]'
                }`}
              >
                <Sliders className="w-3.5 h-3.5" />
                HUD
              </button>
            )}
            <button
              type="button"
              data-testid="exit-zen-button"
              onClick={() => setZenMode(false)}
              onFocus={() => {
                if (zenHideTimerRef.current !== null) {
                  window.clearTimeout(zenHideTimerRef.current);
                  zenHideTimerRef.current = null;
                }
                setZenExitVisible(true);
              }}
              onBlur={() => revealZenExit()}
              aria-label="Exit Reader mode"
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)]/92 px-3.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] backdrop-blur-md shadow-xl"
            >
              <Minimize2 className="w-3.5 h-3.5 text-[var(--accent)]" />
              Exit Reader (Alt+Z)
            </button>
          </div>
        )}
        {!zenMode && (
        <div
          data-stable-region="chat-header"
          className={`stable-chat-header shrink-0 flex items-center justify-between gap-2 px-3 sm:px-5 border-b border-[var(--border-subtle)] bg-[var(--bg-header)] ${
            activeLayoutId === 'bubbles' ? 'py-2.5 relative' : 'py-2'
          }`}
        >
          {activeLayoutId === 'bubbles' ? (
            <>
              <button
                type="button"
                onClick={onBackToCharacters}
                aria-label="Back to Character List"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 text-[var(--accent)] shadow-sm hover:border-[var(--accent)] hover:bg-[var(--bg-hover)] shrink-0 z-10 transition-colors"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>

              <button
                type="button"
                data-testid="bubbles-centered-header-contact"
                onClick={() => setSidebarOpen(true)}
                className="flex flex-col items-center justify-center min-w-0 flex-1 max-w-[60%] mx-auto group focus:outline-none"
                title="Open contact info"
              >
                {thread.isGroup && groupMembers.length > 0 ? (
                  <StackedRoomAvatars
                    members={groupMembers}
                    shape="circle"
                    fitMode={settings.avatarFitMode}
                    borderStyle={settings.avatarBorderStyle}
                    size="sm"
                    forbidExternalMedia={settings.forbidExternalMedia}
                  />
                ) : (
                  <AvatarPortrait
                    src={character.avatar}
                    name={getCharacterDisplayTitle(character)}
                    shape="circle"
                    fitMode={settings.avatarFitMode}
                    borderStyle={settings.avatarBorderStyle}
                    size="sm"
                    forbidExternalMedia={settings.forbidExternalMedia}
                  />
                )}
                <span className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-semibold text-[var(--text-primary)] max-w-full truncate">
                  <span className="truncate">
                    {thread.isGroup ? (thread.branchName || roomPlaceholder || 'Group') : getCharacterDisplayTitle(character)}
                  </span>
                  <ChevronRight className="w-3 h-3 text-[var(--text-muted)] shrink-0 group-hover:translate-x-0.5 transition-transform" />
                </span>
              </button>
            </>
          ) : (
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={onBackToCharacters}
              aria-label="Back to Character List"
              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            {activeLayoutId === 'strife' && (
              <span className="text-lg font-bold text-[var(--text-muted)] shrink-0 leading-none select-none" aria-hidden="true">
                #
              </span>
            )}

            {thread.isGroup && groupMembers.length > 0 && settings.avatarShape !== 'none' && (
              <div className="hidden sm:block shrink-0">
                <StackedRoomAvatars
                  members={groupMembers}
                  shape={settings.avatarShape}
                  fitMode={settings.avatarFitMode}
                  borderStyle={settings.avatarBorderStyle}
                  size="xs"
                  forbidExternalMedia={settings.forbidExternalMedia}
                />
              </div>
            )}

            <div className="min-w-0 flex-1">
              <button
                type="button"
                data-testid="chat-header-title-btn"
                onClick={() => setSidebarOpen(true)}
                title="Open character info and sidebar"
                className="group max-w-full inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-left hover:bg-[var(--bg-hover)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)] transition-colors"
              >
                {!thread.isGroup && settings.avatarShape !== 'none' && (
                  <AvatarPortrait
                    src={character.avatar}
                    name={getCharacterDisplayTitle(character)}
                    shape={settings.avatarShape}
                    fitMode={settings.avatarFitMode}
                    borderStyle={settings.avatarBorderStyle}
                    size="xs"
                    forbidExternalMedia={settings.forbidExternalMedia}
                    className="shrink-0"
                  />
                )}
                <span className="font-display text-sm sm:text-base font-semibold text-[var(--text-primary)] truncate leading-tight">
                  {thread.isGroup ? (thread.branchName || roomPlaceholder || 'Group') : getCharacterDisplayTitle(character)}
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 group-hover:translate-x-0.5 transition-transform" />
              </button>
              <div className="flex items-center gap-1.5 px-1.5 text-[11px] text-[var(--text-muted)] min-w-0 overflow-hidden">
                <span className="truncate">
                  {thread.isGroup
                    ? `Room · ${thread.groupStrategy ?? 'natural'} · ${groupMembers.length} chars`
                    : thread.branchName}
                </span>
                {overriddenKeys.length > 0 && (
                  <span className="hidden sm:inline text-[10px] text-[var(--accent)]/80 shrink-0">
                    · chat edits
                  </span>
                )}
                <span aria-hidden="true" className="hidden sm:inline">
                  ·
                </span>
                <div ref={quickSwitchRef} className="relative hidden sm:inline-flex items-center min-w-0">
                  <button
                    type="button"
                    onClick={() => setQuickSwitchOpen((v) => !v)}
                    className="inline-flex items-center gap-1 font-mono hover:text-[var(--accent)] transition-colors truncate"
                    title="Quick switch model or preset"
                  >
                    <span className="truncate">{backendSummary}</span>
                    <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
                  </button>
                  <PortalMenu
                    open={quickSwitchOpen}
                    anchorEl={quickSwitchRef.current}
                    align="start"
                    widthHint={240}
                    role="dialog"
                    ariaLabel="Quick switch model or preset"
                    className="w-60 p-2 space-y-2 text-[11px]"
                    onClose={() => setQuickSwitchOpen(false)}
                  >
                      {presets.length > 0 && onSelectPreset && (
                        <div className="space-y-0.5">
                          <div className="px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                            Preset
                          </div>
                          {presets.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                onSelectPreset(p.id);
                                setQuickSwitchOpen(false);
                              }}
                              className={`w-full flex items-center justify-between rounded-md px-2 py-1 text-left ${
                                p.id === preset.id
                                  ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                                  : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                              }`}
                            >
                              <span className="truncate">{p.name}</span>
                              {p.id === preset.id && <Check className="w-3 h-3 shrink-0" />}
                            </button>
                          ))}
                        </div>
                      )}
                      {onUpdateBackendConfig && providerModelOptions.length > 0 && (
                        <div className="space-y-0.5 border-t border-[var(--border-subtle)] pt-1.5">
                          <div className="px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                            Model ({backendConfig.activeBackend})
                          </div>
                          {providerModelOptions.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                onUpdateBackendConfig({
                                  ...backendConfig,
                                  ...opt.override,
                                });
                                setQuickSwitchOpen(false);
                              }}
                              className={`w-full flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left ${
                                opt.active
                                  ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                                  : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                              }`}
                            >
                              <span className="truncate">{opt.label}</span>
                              {opt.active && <Check className="w-3 h-3 shrink-0" />}
                            </button>
                          ))}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setQuickSwitchOpen(false);
                          onOpenApiProfile();
                        }}
                        className="w-full text-left px-2 py-1 border-t border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--accent)]"
                      >
                        Open Provider settings...
                      </button>
                  </PortalMenu>
                </div>
              </div>
            </div>
          </div>
          )}

          <div className="flex items-center gap-1.5 shrink-0">
            {(() => {
              const tackEnabled = Boolean(settings.tackRoom?.enabled);
              const diceActive = isTackRoomModuleActive(settings.tackRoom, 'dice-roll');
              const diceCfg = diceActive ? getActiveDiceRollConfig(settings.tackRoom) : null;
              const pendingForThread =
                pendingDiceRoll && pendingDiceRoll.threadId === thread.id ? pendingDiceRoll : null;
              const showDiceHeaderBtn = Boolean(
                diceActive && diceCfg?.showDiceButton !== false && onOpenDiceTray
              );
              const showTackHeaderBtn = Boolean(
                tackEnabled && (diceCfg ? diceCfg.showHeaderButton !== false : true) && onOpenTackRoom
              );

              if (ultraZenMode || activeLayoutId === 'bubbles') {
                return (
                  <div ref={headerSkewerRef} className="relative flex items-center gap-1.5">
                    {pendingForThread && onOpenDiceTray && (
                      <button
                        type="button"
                        onClick={onOpenDiceTray}
                        aria-label="Open pending dice roll"
                        title="Roll check waiting"
                        className="inline-flex items-center justify-center rounded-full border border-[var(--accent)] bg-[var(--bg-active)] min-w-[40px] min-h-[40px] p-1.5 text-[var(--accent)] shadow-sm"
                      >
                        <Dices className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setHeaderSkewerOpen((v) => !v)}
                      aria-label="Chat actions skewer menu"
                      aria-expanded={headerSkewerOpen}
                      aria-haspopup="menu"
                      title="Chat actions"
                      className={`inline-flex items-center justify-center border border-[var(--border-subtle)] bg-[var(--bg-surface)] min-w-[40px] min-h-[40px] p-1.5 text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors cursor-pointer ${
                        activeLayoutId === 'bubbles' ? 'rounded-full shadow-sm' : 'rounded-lg'
                      }`}
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>
                    <PortalMenu
                      open={headerSkewerOpen}
                      anchorEl={headerSkewerRef.current}
                      align="end"
                      widthHint={196}
                      ariaLabel="Chat header skewer menu"
                      className="w-48 p-1 text-xs space-y-0.5"
                      onClose={() => setHeaderSkewerOpen(false)}
                    >
                      {showDiceHeaderBtn && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setHeaderSkewerOpen(false);
                            onOpenDiceTray?.();
                          }}
                          className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <Dices className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>{pendingForThread ? 'Roll Check' : 'Dice Tray'}</span>
                        </button>
                      )}
                      {statusHudActive && statusHudCfg.showHeaderButton && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setHeaderSkewerOpen(false);
                            handleToggleStatusHud();
                          }}
                          className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <Sliders className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>Status HUD</span>
                        </button>
                      )}
                      {showTackHeaderBtn && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setHeaderSkewerOpen(false);
                            onOpenTackRoom?.();
                          }}
                          className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <Package className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>Tack Room</span>
                        </button>
                      )}
                      {onOpenChatboxStudio && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setHeaderSkewerOpen(false);
                            onOpenChatboxStudio();
                          }}
                          className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <MessageSquareText className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>Customize Chatbox</span>
                        </button>
                      )}
                      {tackRoomRuntime.headerActions.map((ha) => (
                        <button
                          key={`${ha.moduleId}:${ha.id}`}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setHeaderSkewerOpen(false);
                            runTackRoomAction(ha);
                          }}
                          className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <span className="text-[var(--accent)]">
                            {renderTackRoomIcon(ha.icon, 'w-3.5 h-3.5')}
                          </span>
                          <span className="truncate">{ha.label}</span>
                        </button>
                      ))}
                      {settings.showFindButton !== false && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setHeaderSkewerOpen(false);
                            setSearchBarOpen((v) => !v);
                            if (searchBarOpen) {
                              setSearchQuery('');
                              setSearchFilter('all');
                            }
                          }}
                          className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <Search className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>{searchBarOpen ? 'Hide Find' : 'Find'}</span>
                        </button>
                      )}
                      {settings.showOocButton !== false && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setHeaderSkewerOpen(false);
                            const shouldScrollBottom = isNearBottomRef.current;
                            setOocMode((prev) => !prev);
                            if (shouldScrollBottom) {
                              window.setTimeout(() => {
                                messagesEndRef.current?.scrollIntoView({ block: 'end' });
                              }, 0);
                            }
                          }}
                          className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <EyeOff className="w-3.5 h-3.5 text-indigo-400" />
                          <span>{oocMode ? 'Exit OOC Mode' : 'OOC Mode'}</span>
                        </button>
                      )}
                      {settings.showSidebarButton === false && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setHeaderSkewerOpen(false);
                            setSidebarOpen(true);
                          }}
                          className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <PanelRight className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>Open Sidebar</span>
                        </button>
                      )}
                    </PortalMenu>
                  </div>
                );
              }

              return (
                <>
                  {showDiceHeaderBtn && (
                    <button
                      type="button"
                      data-testid="chat-header-dice-btn"
                      onClick={onOpenDiceTray}
                      aria-label={pendingForThread ? 'Open pending dice roll' : 'Open dice tray'}
                      aria-pressed={diceTrayOpen}
                      title={pendingForThread ? 'Roll waiting check' : 'Dice Tray (*\\roll)'}
                      className={`inline-flex items-center justify-center gap-1 rounded-lg border min-w-[34px] min-h-[34px] px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                        pendingForThread || diceTrayOpen
                          ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <Dices className="w-3.5 h-3.5 shrink-0" />
                      {pendingForThread && <span className="hidden sm:inline">Roll</span>}
                    </button>
                  )}
                  {statusHudActive && statusHudCfg.showHeaderButton && (
                    <button
                      type="button"
                      data-testid="chat-header-status-hud-btn"
                      onClick={handleToggleStatusHud}
                      aria-label="Toggle Status HUD"
                      aria-pressed={statusHudBarOpen || statusHudDrawerOpen}
                      title="Status HUD (*\\status)"
                      className={`inline-flex items-center justify-center gap-1 rounded-lg border min-w-[34px] min-h-[34px] px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                        statusHudBarOpen || statusHudDrawerOpen
                          ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <Sliders className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">HUD</span>
                    </button>
                  )}
                  {tackRoomRuntime.headerActions.map((ha) => (
                    <button
                      key={`${ha.moduleId}:${ha.id}`}
                      type="button"
                      data-testid={`tack-room-header-action-${ha.id}`}
                      onClick={() => runTackRoomAction(ha)}
                      aria-label={ha.label}
                      title={`${ha.label} (${ha.moduleName})`}
                      className="hidden sm:inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] min-w-[34px] min-h-[34px] p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
                    >
                      {renderTackRoomIcon(ha.icon, 'w-3.5 h-3.5')}
                    </button>
                  ))}
                  {showTackHeaderBtn && (
                    <button
                      type="button"
                      data-testid="chat-header-tack-room-btn"
                      onClick={onOpenTackRoom}
                      aria-label="Manage Tack Room modules"
                      title="Tack Room Modules"
                      className="hidden sm:inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] min-w-[34px] min-h-[34px] p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
                    >
                      <Package className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {onOpenChatboxStudio && (
                    <button
                      type="button"
                      data-testid="chat-header-chatbox-btn"
                      onClick={onOpenChatboxStudio}
                      aria-label="Customize chatbox"
                      title="Customize Chatbox"
                      className="hidden sm:inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] min-w-[34px] min-h-[34px] px-2 py-1.5 gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors whitespace-nowrap"
                    >
                      <MessageSquareText className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                      <span className="hidden md:inline">Chatbox</span>
                    </button>
                  )}
                  {settings.showOocButton !== false && (
                    <button
                      type="button"
                      data-testid="ooc-mode-toggle"
                      onClick={() => {
                        const shouldScrollBottom = isNearBottomRef.current;
                        setOocMode((prev) => !prev);
                        if (shouldScrollBottom) {
                          window.setTimeout(() => {
                            messagesEndRef.current?.scrollIntoView({ block: 'end' });
                          }, 0);
                        }
                      }}
                      aria-label={oocMode ? 'Exit OOC mode' : 'Enter OOC mode'}
                      aria-pressed={oocMode}
                      title={
                        oocMode
                          ? 'Exit OOC Mode (hide inline OOC blocks)'
                          : oocPersistCount > 0
                            ? `OOC Mode (${oocPersistCount} persistent note${oocPersistCount === 1 ? '' : 's'} active)`
                            : 'OOC Mode (show & send inline OOC notes)'
                      }
                      className={`relative inline-flex items-center justify-center gap-1 rounded-lg border min-w-[34px] min-h-[34px] px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                        oocMode
                          ? 'border-indigo-400/70 bg-indigo-500/20 text-indigo-300 shadow-[0_0_14px_rgba(99,102,241,0.3)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-indigo-300 hover:border-indigo-400/40'
                      }`}
                    >
                      <EyeOff className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">OOC</span>
                      {!oocMode && oocPersistCount > 0 && (
                        <span
                          aria-hidden="true"
                          className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-indigo-400 ring-2 ring-[var(--bg-header)]"
                        />
                      )}
                    </button>
                  )}
                  {settings.showFindButton !== false && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchBarOpen((v) => !v);
                        if (searchBarOpen) {
                          setSearchQuery('');
                          setSearchFilter('all');
                        }
                      }}
                      aria-label="Search messages in chat"
                      aria-pressed={searchBarOpen}
                      className={`inline-flex items-center justify-center rounded-lg border min-w-[34px] min-h-[34px] p-1.5 transition-colors ${
                        searchBarOpen
                          ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <Search className="w-4 h-4" />
                    </button>
                  )}
                  {settings.showSidebarButton !== false && (
                    <button
                      type="button"
                      onClick={() => setSidebarOpen(true)}
                      aria-label="Open character, prompt, memory, and chat tree sidebar"
                      className="inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] min-w-[34px] min-h-[34px] p-1.5 text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
                    >
                      <PanelRight className="w-4 h-4 text-[var(--accent)]" />
                    </button>
                  )}
                </>
              );
            })()}
          </div>
        </div>
        )}

        {/* In-Chat Search Bar (Ctrl+F always opens even if header icon is hidden) */}
        {searchBarOpen && (
          <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 sm:px-5 py-1.5">
            <div className="max-w-3xl mx-auto flex items-center gap-2">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <input
                ref={searchInputRef}
                type="search"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    jumpToMatch(e.shiftKey ? searchIdx - 1 : searchIdx + 1);
                  } else if (e.key === 'Escape') {
                    setSearchBarOpen(false);
                    setSearchQuery('');
                  }
                }}
                placeholder="Find in messages..."
                aria-label="Find in messages"
                className="flex-1 min-w-0 bg-transparent text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
              />
              <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5 text-[10px] shrink-0">
                <button
                  type="button"
                  data-testid="find-case-sensitive"
                  aria-pressed={searchCaseSensitive}
                  title="Case sensitive"
                  onClick={() => setSearchCaseSensitive((v) => !v)}
                  className={`rounded px-1.5 py-0.5 font-mono font-semibold ${
                    searchCaseSensitive
                      ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Aa
                </button>
                <button
                  type="button"
                  data-testid="find-whole-word"
                  aria-pressed={searchWholeWord}
                  title="Match whole word"
                  onClick={() => setSearchWholeWord((v) => !v)}
                  className={`rounded px-1.5 py-0.5 font-mono font-semibold ${
                    searchWholeWord
                      ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  W
                </button>
              </div>
              <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5 text-[10px] shrink-0">
                <button
                  type="button"
                  onClick={() => setSearchFilter('all')}
                  className={`rounded px-1.5 py-0.5 ${
                    searchFilter === 'all'
                      ? 'bg-[var(--bg-active)] text-[var(--accent)] font-medium'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setSearchFilter('pinned')}
                  className={`rounded px-1.5 py-0.5 inline-flex items-center gap-0.5 ${
                    searchFilter === 'pinned'
                      ? 'bg-[var(--bg-active)] text-[var(--accent)] font-medium'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  <Pin className="w-2.5 h-2.5" />
                  Pinned
                </button>
              </div>
              {(searchQuery.trim() || searchFilter === 'pinned') && (
                <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] shrink-0">
                  {searchMatches.length === 0 ? '0 hits' : `${searchIdx + 1}/${searchMatches.length}`}
                </span>
              )}
              <button
                type="button"
                disabled={searchMatches.length === 0}
                onClick={() => jumpToMatch(searchIdx - 1)}
                aria-label="Previous match"
                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-35"
              >
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={searchMatches.length === 0}
                onClick={() => jumpToMatch(searchIdx + 1)}
                aria-label="Next match"
                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-35"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  archiveSearchAbortRef.current?.abort();
                  setArchiveSearchHits([]);
                  setArchiveSearchProgress(null);
                  setSearchBarOpen(false);
                  setSearchQuery('');
                }}
                aria-label="Close message search"
                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {loadedStartPage > 0 && searchQuery.trim() && (
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                <button
                  type="button"
                  disabled={archiveSearchRunning}
                  onClick={() => void handleSearchArchivedPages()}
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-0.5 font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
                >
                  {archiveSearchRunning
                    ? `Scanning archive (${archiveSearchProgress ?? '…'})`
                    : `Search ${unloadedEarlierCount.toLocaleString()} archived`}
                </button>
                {archiveSearchHits.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {archiveSearchHits.slice(0, 8).map((hit) => (
                      <button
                        key={hit.messageId}
                        type="button"
                        onClick={() => {
                          void handleLoadEarlierPages(4, hit.pageIndex).then(() => {
                            setPendingScrollMsgId(hit.messageId);
                          });
                        }}
                        className="rounded border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--text-primary)] hover:border-[var(--accent)] truncate max-w-[180px]"
                        title={hit.snippet}
                      >
                        p.{hit.pageIndex + 1}: {hit.snippet}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {statusHudActive && (
          <Suspense fallback={null}>
            <StatusHudOverlay
              config={statusHudCfg}
              chatVariables={thread.chatVariables}
              barOpen={statusHudBarOpen}
              drawerOpen={statusHudDrawerOpen}
              activeTab={statusHudTab}
              onSelectTab={setStatusHudTab}
              onToggleBar={() => setStatusHudBarOpen((v) => !v)}
              onToggleDrawer={() => setStatusHudDrawerOpen((v) => !v)}
              onOpenConfigure={handleOpenStatusHudConfigure}
              onUpdateVars={handleUpdateStatusHudVars}
              onChangeConfig={handleUpdateStatusHudConfig}
              onClearThreadState={handleClearStatusHudThreadState}
            />
          </Suspense>
        )}

        {tackRoomRuntime.hudWidgets.length > 0 && (
          <Suspense fallback={null}>
            <StatusHudBar
              topMeters={tackRoomRuntime.topMeters}
              sideWidgets={tackRoomRuntime.sideWidgets}
              chatVariables={thread.chatVariables}
              topOpen={hudTopOpen}
              sideOpen={hudSideOpen}
              activeSideTab={hudSideTab || undefined}
              onSelectSideTab={setHudSideTab}
              onToggleTop={() => setHudTopOpen((v) => !v)}
              onToggleSide={() => setHudSideOpen((v) => !v)}
              onUpdateVar={handleUpdateChatVar}
              onTriggerWidgetAction={(widget, action, value) => {
                if (action === 'send' && value) {
                  onSendMessage(value);
                } else if (action === 'insert' && value) {
                  composerHandleRef.current?.setText((prev) => (prev.trim() ? `${prev.trim()} ${value}` : value));
                } else if (action === 'run_script') {
                  onRunTackRoomScript?.(widget.moduleId, thread.id);
                }
              }}
            />
          </Suspense>
        )}

        {/* Docked collapsible Visual Novel Stage (beta) */}
        {Boolean(settings.vnStageEnabled) && !zenMode && (
          <Suspense fallback={null}>
            <VnStageBar
              character={character}
              activeMood={activeVnMood}
              expanded={settings.vnStageExpanded !== false}
              backdropOverride={vnBackdropOverride ?? settings.vnStageBackdrop}
              dimPercent={settings.vnStageDim ?? 35}
              spriteScalePercent={settings.vnStageSpriteScale ?? 100}
              autoMood={settings.vnStageAutoMood !== false}
              forbidExternalMedia={settings.forbidExternalMedia}
              onToggleExpanded={() =>
                onUpdateSettings?.({ vnStageExpanded: settings.vnStageExpanded === false })
              }
              onCloseStage={() => onUpdateSettings?.({ vnStageEnabled: false })}
              onSelectMood={(mood) => setVnMoodOverride(mood)}
              onSelectBackdrop={(bg) => {
                setVnBackdropOverride(bg);
                onUpdateSettings?.({ vnStageBackdrop: bg });
              }}
              onToggleAutoMood={() => {
                const next = settings.vnStageAutoMood === false;
                if (next) setVnMoodOverride(null);
                onUpdateSettings?.({ vnStageAutoMood: next });
              }}
            />
          </Suspense>
        )}

        {/* Message Stream */}
        <div
          ref={messagesScrollRef}
          onWheel={(e) => {
            if (!zenMode) return;
            if (e.deltaY < -8) revealZenExit();
            else if (e.deltaY > 12) setZenExitVisible(false);
          }}
          onTouchStart={(e) => {
            touchStartYRef.current = e.touches[0]?.clientY ?? null;
          }}
          onTouchMove={(e) => {
            if (!zenMode || touchStartYRef.current === null) return;
            const dy = (e.touches[0]?.clientY ?? touchStartYRef.current) - touchStartYRef.current;
            if (dy > 18) revealZenExit();
            else if (dy < -18) setZenExitVisible(false);
          }}
          onScroll={() => {
            const el = messagesScrollRef.current;
            if (!el) return;
            const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
            isNearBottomRef.current = distanceFromBottom < 140;
            setShowScrollBottom(distanceFromBottom > 240);
            if (zenMode) {
              const delta = el.scrollTop - zenLastScrollTopRef.current;
              if (delta < -6) {
                revealZenExit();
              } else if (delta > 12) {
                setZenExitVisible(false);
              }
              zenLastScrollTopRef.current = el.scrollTop;
            }
            if (slidingEnabled) {
              if (heightBumpTimerRef.current !== null) {
                scheduleIdleHeightRebuild();
              }
              if (scrollWindowRafRef.current === null) {
                scrollWindowRafRef.current = requestAnimationFrame(() => {
                  scrollWindowRafRef.current = null;
                  syncSlidingWindowFromScroll();
                });
              }
            }
          }}
          data-stable-region="chat-scroll"
          className={`stable-chat-scroll flex-1 min-w-0 overflow-y-auto overflow-x-hidden px-3 sm:px-6 py-4 relative ${
            slidingEnabled ? '[overflow-anchor:none]' : ''
          }`}
        >
          <div
            data-bubble-align={settings.bubbleAlignment ?? 'default'}
            className={`stable-chat-column ${zenMode ? 'max-w-2xl' : 'max-w-3xl'} mx-auto min-w-0`}
          >
            {thread._summaryOnly && (
              <div
                data-testid="thread-hydrating-banner"
                className="flex items-center justify-center py-8 text-xs text-[var(--text-muted)]"
              >
                Loading chat history...
              </div>
            )}

            {!thread._summaryOnly && loadedStartPage > 0 && (
              <div
                data-sliding-spacer="true"
                className="mb-3 flex items-center justify-center"
              >
                <button
                  type="button"
                  disabled={loadingEarlierPages}
                  onClick={() => void handleLoadEarlierPages(4)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] disabled:opacity-50 transition-colors"
                >
                  {loadingEarlierPages
                    ? 'Loading archived pages…'
                    : `Load earlier (${unloadedEarlierCount.toLocaleString()} archived on disk)`}
                </button>
              </div>
            )}

            {slidingEnabled && (
              <div
                ref={topSpacerElRef}
                aria-hidden="true"
                data-sliding-spacer="true"
                data-testid="sliding-top-spacer"
                style={{ height: `${topSpacerPx}px` }}
              />
            )}

            {(() => {
              const renderRow = (msg: ChatMessage, idx: number) => {
                const isOoc = Boolean(msg.ooc);
                const rpIdx = rpIndexById.get(msg.id) ?? idx;
                const isLastAssistant = !isOoc && msg.id === lastRpAssistantId;
                const isEditing = editingMsgId === msg.id;
                const speakerCard =
                  !isOoc && msg.role === 'assistant' && msg.speakerId
                    ? speakerCharMap.get(msg.speakerId)
                    : undefined;
                const cp = !isOoc ? checkpointByMsgId.get(msg.id) : undefined;

                return (
                  <MemoizedMessageRow
                    key={msg.id}
                    msg={msg}
                    threadId={thread.id}
                    messageIndex={rpIdx}
                    checkpoint={cp}
                    hasMessagesAfterCheckpoint={Boolean(cp && rpIdx < rpMessages.length - 1)}
                    isSearchMatch={searchMatchSet.has(msg.id)}
                    findHighlight={activeFindHighlight}
                    activeLayoutId={activeLayoutId}
                    disableContentVisibility={slidingEnabled}
                    isLastAssistant={isLastAssistant}
                    canDeleteMessage={isOoc ? true : rpMessages.length > 1}
                    isStreaming={isStreaming}
                    isStreamingRow={
                      (isStreaming && msg.id === activeStreamingMessageId) ||
                      (isOocStreaming && msg.id === activeOocStreamingMessageId)
                    }
                    isEditing={isEditing}
                    editingDraft={isEditing ? editingDraft : ''}
                    characterName={speakerCard?.name ?? character.name}
                    characterAvatar={
                      speakerCard
                        ? resolveCharacterMoodAvatar(
                            speakerCard,
                            thread.chatVariables?.char_mood
                          ) ?? speakerCard.avatar
                        : defaultResolvedCharAvatar
                    }
                    personaName={persona.name}
                    personaAvatar={persona.avatar || ''}
                    macroCtx={macroCtx}
                    lastMessageAt={(() => {
                      const raw = getActiveMessageText(msg);
                      return raw.includes('{') && IDLE_DURATION_MACRO_RE.test(raw)
                        ? lastMessageAt
                        : undefined;
                    })()}
                    settings={settings}
                    reasoningCfg={reasoningCfg}
                    effectiveTackRoom={effectiveTackRoom}
                    effectiveRegexRules={effectiveRegexRules}
                    onStartEdit={handleStartEdit}
                    onEditingDraftChange={setEditingDraft}
                    onCancelEdit={handleCancelEdit}
                    onSaveEdit={handleSaveEdit}
                    onForkAtMessage={onForkAtMessage}
                    onCreateCheckpoint={onCreateCheckpoint}
                    onRemoveCheckpoint={onRemoveCheckpoint}
                    onRespawnCheckpoint={
                      onRespawnCheckpoint ? handleRespawnCheckpointRow : undefined
                    }
                    onCopyMessage={handleCopyMessage}
                    onDeleteMessage={onDeleteMessage}
                    onSwipeMessage={onSwipeMessage}
                    onDeleteSwipe={onDeleteSwipe}
                    onToggleStarSwipe={onToggleStarSwipe}
                    onCompareSwipes={handleCompareSwipes}
                    onTogglePinMessage={onTogglePinMessage}
                    onToggleOocPersist={onToggleOocPersist}
                    onDraftLore={onSaveDraftLore ? handleDraftLore : undefined}
                    isSpeaking={speakingMsgId === msg.id}
                    onToggleSpeak={handleToggleSpeak}
                    onRegenerateLast={onRegenerateLast}
                    onZoomImage={handleZoomImage}
                    tackRoomCallbacks={tackRoomRuntime.active ? tackRoomCallbacks : undefined}
                  />
                );
              };

              const chunkPadCls = settings.compactChatMode ? 'flow-root pb-2' : 'flow-root pb-4';

              return visibleChunks.map((chunk) => {
                if (chunk.kind === 'rp') {
                  return (
                    <div
                      key={chunk.key}
                      data-chunk-key={chunk.key}
                      ref={bindChunkRef(chunk.key)}
                      className={chunkPadCls}
                    >
                      {renderRow(chunk.msg, chunk.idx)}
                    </div>
                  );
                }
                return (
                  <div
                    key={chunk.key}
                    data-chunk-key={chunk.key}
                    ref={bindChunkRef(chunk.key)}
                    className={chunkPadCls}
                  >
                    <div
                      data-testid="ooc-inline-block"
                      className="my-2 space-y-2"
                    >
                      <div className="flex items-center gap-2.5 text-[10px] font-semibold uppercase tracking-widest text-indigo-300/90">
                        <span className="h-px flex-1 bg-gradient-to-r from-transparent via-indigo-400/75 to-indigo-400/45 shadow-[0_0_8px_rgba(129,140,248,0.65)]" />
                        <span className="inline-flex items-center gap-1 px-1">
                          <EyeOff className="w-3 h-3" />
                          OOC
                        </span>
                        <span className="h-px flex-1 bg-gradient-to-l from-transparent via-indigo-400/75 to-indigo-400/45 shadow-[0_0_8px_rgba(129,140,248,0.65)]" />
                      </div>
                      <div className="space-y-3 rounded-xl border border-indigo-400/40 bg-indigo-950/25 p-3 shadow-[0_0_24px_rgba(99,102,241,0.22),inset_0_0_18px_rgba(99,102,241,0.14)]">
                        {chunk.items.map(({ msg, idx }) => renderRow(msg, idx))}
                      </div>
                      <div
                        aria-hidden="true"
                        className="h-px bg-gradient-to-r from-transparent via-indigo-400/70 to-transparent shadow-[0_0_8px_rgba(129,140,248,0.65)]"
                      />
                    </div>
                  </div>
                );
              });
            })()}

            {slidingEnabled && (
              <div
                aria-hidden="true"
                data-sliding-spacer="true"
                data-testid="sliding-bottom-spacer"
                style={{ height: `${bottomSpacerPx}px` }}
              />
            )}

            <div ref={messagesEndRef} />
          </div>

          {showScrollBottom && (
            <button
              type="button"
              onClick={() => {
                pendingWindowAnchorRef.current = null;
                topSpacerBiasRef.current = 0;
                isNearBottomRef.current = true;
                setShowScrollBottom(false);
                if (slidingEnabled) {
                  const win = computeSlidingChatWindow({
                    offsets: chunkOffsets,
                    totalChunks,
                    scrollTop: totalHeightPx,
                    viewportHeight: messagesScrollRef.current?.clientHeight || 720,
                    overscanBefore: slidingOverscan.before,
                    overscanAfter: slidingOverscan.after,
                    anchorBottom: true,
                  });
                  setSlidingRange({ start: win.start, end: win.end });
                }
                requestAnimationFrame(() => {
                  const el = messagesScrollRef.current;
                  if (el) {
                    el.scrollTop = el.scrollHeight;
                  } else {
                    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
                  }
                });
              }}
              aria-label="Scroll to latest message"
              className="sticky bottom-3 left-full -translate-x-2 inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 px-3 py-1.5 text-[11px] font-medium text-[var(--text-primary)] shadow-lg hover:border-[var(--accent)] backdrop-blur-sm"
            >
              <ArrowDown className="w-3.5 h-3.5 text-[var(--accent)]" />
              Latest
            </button>
          )}
        </div>

        {/* Inline Error Banner */}
        {streamError && (
          <div
            role="alert"
            className="mx-3 sm:mx-6 mb-2 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--danger)]"
          >
            <span className="min-w-0 flex-1 break-words">{streamError}</span>
            <div className="flex items-center gap-2 shrink-0">
              {backendConfig.activeBackend === 'gemini' &&
                backendConfig.geminiModel !== 'gemini-3.5-flash-lite' &&
                /high demand|unavailable|overloaded|timeout|empty/i.test(streamError) && (
                  <button
                    type="button"
                    onClick={onSwitchToFlashLite}
                    className="rounded-md border border-[var(--danger)]/40 px-2 py-0.5 font-semibold hover:bg-[var(--danger)]/15 transition-colors"
                  >
                    Use Flash Lite
                  </button>
                )}
              <button
                type="button"
                onClick={onOpenApiProfile}
                className="font-medium underline"
              >
                Provider
              </button>
              <button
                type="button"
                onClick={onDismissError}
                aria-label="Dismiss error"
                className="p-1"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Composer with Left Burger Menu + Integrated *\ Commands + Room Responder Bar */}
        <div data-stable-region="composer" className="stable-composer-dock shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-header)] px-3 sm:px-6 py-2">
          <div className="max-w-3xl mx-auto space-y-1.5 relative">
            {thread.isGroup && groupMembers.length > 0 && onGenerateAsSpeaker && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-[11px]">
                <button
                  type="button"
                  data-testid="room-edit-icon-btn"
                  onClick={() => setRoomEditorOpen(true)}
                  aria-label="Edit Room settings and members"
                  title="Edit Room (add/remove characters & reply strategy)"
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] shrink-0 transition-colors"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span className="text-[10px] font-medium">Room</span>
                </button>
                {groupMembers.map((member) => (
                  <button
                    key={member.id}
                    type="button"
                    disabled={isStreaming}
                    onClick={() => onGenerateAsSpeaker(member.id)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] disabled:opacity-40 whitespace-nowrap transition-colors"
                  >
                    <span>{member.name}</span>
                  </button>
                ))}
                {thread.groupStrategy === 'manual' && (
                  <span className="text-[10px] text-[var(--text-muted)] whitespace-nowrap pl-1">
                    Manual · tap a character to reply
                  </span>
                )}
              </div>
            )}

            {pendingDiceRoll && pendingDiceRoll.threadId === thread.id && (
              <div
                data-testid="pending-dice-roll-banner"
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--accent)]/50 bg-[var(--bg-active)] px-2.5 py-1.5 text-[11px]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Dices className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  <span className="truncate font-medium text-[var(--text-primary)]">
                    {pendingDiceRoll.label ? `${pendingDiceRoll.label} · ` : 'Check waiting · '}
                    <span className="font-mono text-[var(--accent)]">
                      {pendingDiceRoll.expression}
                    </span>
                    {pendingDiceRoll.dc !== undefined ? ` vs DC ${pendingDiceRoll.dc}` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onResumePendingDiceRoll && (
                    <button
                      type="button"
                      onClick={onResumePendingDiceRoll}
                      className="rounded-md bg-[var(--accent)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
                    >
                      Open Tray
                    </button>
                  )}
                  {onDismissPendingDiceRoll && (
                    <button
                      type="button"
                      onClick={onDismissPendingDiceRoll}
                      aria-label="Dismiss pending dice check"
                      className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {thread.pendingGuide && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--accent)]/40 bg-[var(--bg-active)]/50 px-2.5 py-1 text-[11px]">
                <span className="min-w-0 truncate text-[var(--text-secondary)]">
                  <span className="text-[var(--accent)] font-medium">Next reply guide:</span>{' '}
                  {thread.pendingGuide}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateThread(thread.id, (t) => ({
                      ...t,
                      pendingGuide: undefined,
                      updatedAt: Date.now(),
                    }))
                  }
                  aria-label="Clear guided direction"
                  className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {oocMode && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-400/40 bg-indigo-950/40 px-2.5 py-1.5 text-[11px]">
                <div className="flex items-center gap-2 min-w-0 text-indigo-200">
                  <EyeOff className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                  <span className="font-medium truncate">
                    OOC Mode · inline (hidden when off)
                    {oocBusy ? ' · Thinking...' : oocCount === 0 ? ' · ask or leave a note' : ''}
                  </span>
                  {oocPersistCount > 0 && (
                    <span className="rounded px-1.5 py-0.5 text-[10px] bg-indigo-500/20 text-indigo-300 border border-indigo-400/35 shrink-0">
                      {oocPersistCount} pinned
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    aria-pressed={oocPersistNext}
                    onClick={() => setOocPersistNext((v) => !v)}
                    title="Keep newly sent OOC note injected for the AI even when OOC mode is off"
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                      oocPersistNext
                        ? 'border-indigo-400/70 bg-indigo-500/30 text-indigo-100'
                        : 'border-indigo-400/25 bg-transparent text-indigo-300/80 hover:border-indigo-400/50'
                    }`}
                  >
                    <Pin className={`w-2.5 h-2.5 ${oocPersistNext ? 'fill-current' : ''}`} />
                    Persist for AI
                  </button>
                  <button
                    type="button"
                    onClick={() => setOocMode(false)}
                    className="rounded px-1.5 py-0.5 text-[10px] font-medium text-indigo-300 hover:text-white"
                  >
                    Exit
                  </button>
                </div>
              </div>
            )}

            {!oocMode && Boolean(settings.showGuidedBeatBar) && (
              <div
                data-testid="guided-beat-bar"
                className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-[11px]"
              >
                <span className="text-[10px] font-medium text-[var(--text-muted)] whitespace-nowrap shrink-0 pr-0.5">
                  Beat
                </span>
                {GUIDED_BEATS.map((beat) => {
                  const isActive = thread.pendingGuide === beat.hint;
                  return (
                    <button
                      key={beat.id}
                      type="button"
                      disabled={isStreaming}
                      aria-pressed={isActive}
                      onClick={() =>
                        onUpdateThread(thread.id, (t) => ({
                          ...t,
                          pendingGuide: isActive ? undefined : beat.hint,
                          updatedAt: Date.now(),
                        }))
                      }
                      className={`min-h-[28px] px-2.5 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-40 ${
                        isActive
                          ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {beat.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Quick Replies / STscript strip (beta) */}
            {Boolean(settings.showQuickRepliesBar) && !oocMode && (settings.quickReplies ?? []).some((q) => q.showInBar !== false) && (
              <div
                aria-label="Quick Replies"
                className="mb-1.5 flex items-center gap-1.5 overflow-x-auto pb-0.5"
              >
                {(settings.quickReplies ?? [])
                  .filter((q) => q.showInBar !== false)
                  .map((qr) => (
                    <button
                      key={qr.id}
                      type="button"
                      disabled={isStreaming}
                      title={qr.description || qr.command}
                      onClick={() => {
                        if (qr.command.trim().startsWith('/') && parseStScript(qr.command)) {
                          void runStScriptCommand(qr.command);
                        } else if (qr.autoSend) {
                          onSendMessage(qr.command);
                        } else {
                          composerHandleRef.current?.setText((prev) =>
                            prev.trim() ? `${prev.trim()} ${qr.command}` : qr.command
                          );
                          composerHandleRef.current?.focus();
                        }
                      }}
                      className="min-h-[34px] sm:min-h-[30px] shrink-0 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40 transition-colors"
                    >
                      {qr.label}
                    </button>
                  ))}
                <button
                  type="button"
                  onClick={() => setScriptLibraryOpen(true)}
                  title="Open STscript Library"
                  className="min-h-[34px] sm:min-h-[30px] shrink-0 flex items-center gap-1 rounded-lg border border-dashed border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors"
                >
                  <Terminal className="w-3 h-3" />
                  <span className="hidden sm:inline">Scripts</span>
                </button>
              </div>
            )}

            <ChatComposer
              ref={composerHandleRef}
              threadId={thread.id}
              starCommands={starCommands}
              sendOnEnter={settings.sendOnEnter}
              isStreaming={isStreaming}
              oocMode={oocMode}
              oocBusy={oocBusy}
              isOocStreaming={isOocStreaming}
              hasStopOoc={Boolean(onStopOocStreaming)}
              modelKey={activeModelKey}
              isRecording={isRecordingMic}
              isTranscribing={isTranscribingMic}
              onToggleRecording={
                Boolean(settings.enableVoiceAndAudio) ? handleToggleRecordingMic : undefined
              }
              onStopStreaming={onStopStreaming}
              onStopOocStreaming={onStopOocStreaming}
              onSubmitText={handleComposerSubmit}
              onNotify={onNotify}
              allowAttachments={true}
              mediaCompressionPreset={settings.mediaCompressionPreset ?? 'preserve'}
              onAttachmentStateChange={setComposerAttachMeta}
              detachLeftMenu={activeLayoutId === 'bubbles'}
              leftMenuSlot={
              <div ref={menuContainerRef} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen((v) => !v);
                    setConfirmDeleteChat(false);
                  }}
                  aria-label="Chat actions menu"
                  aria-expanded={menuOpen}
                  className={
                    activeLayoutId === 'bubbles'
                      ? 'min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors'
                      : 'min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors'
                  }
                >
                  {activeLayoutId === 'bubbles' ? (
                    <Plus className="w-5 h-5" />
                  ) : (
                    <Menu className="w-4 h-4" />
                  )}
                </button>
                <PortalMenu
                  open={menuOpen}
                  anchorEl={menuContainerRef.current}
                  align="start"
                  widthHint={224}
                  ariaLabel="Chat actions"
                  className="w-56 p-1.5 space-y-0.5 text-xs"
                  onClose={() => {
                    setMenuOpen(false);
                    setConfirmDeleteChat(false);
                  }}
                >
                    {!oocMode && (
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="menu-attach-image"
                        disabled={
                          composerAttachMeta.attaching ||
                          composerAttachMeta.count >= composerAttachMeta.max
                        }
                        onClick={() => {
                          setMenuOpen(false);
                          composerHandleRef.current?.openAttachImage();
                        }}
                        className="w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 transition-colors"
                      >
                        <span className="inline-flex items-center gap-2">
                          <ImagePlus className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>
                            {composerAttachMeta.attaching ? 'Attaching...' : 'Attach Image'}
                          </span>
                        </span>
                        {composerAttachMeta.count > 0 && (
                          <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                            {composerAttachMeta.count}/{composerAttachMeta.max}
                          </span>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setPersonaFilter('');
                        setPersonaModalOpen(true);
                      }}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <User className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>Change Persona</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setChatsFilter('');
                        setNewChatName('');
                        setConfirmDeleteChatId(null);
                        setChatsModalOpen(true);
                      }}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>Manage Chats</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onUpdateSettings?.({ vnStageEnabled: !settings.vnStageEnabled });
                      }}
                      className="w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Theater className="w-3.5 h-3.5 text-[var(--accent)]" />
                        <span>{settings.vnStageEnabled ? 'Hide VN Stage' : 'Visual Novel Stage'}</span>
                      </span>
                      <BetaLabel />
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setScriptLibraryOpen(true);
                      }}
                      className="w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Terminal className="w-3.5 h-3.5 text-[var(--accent)]" />
                        <span>Script Library</span>
                      </span>
                      <BetaLabel />
                    </button>

                    <div className="my-1 h-px bg-[var(--border-subtle)]" />

                    <button
                      type="button"
                      role="menuitem"
                      disabled={isStreaming}
                      onClick={() => {
                        setMenuOpen(false);
                        onContinueReply();
                      }}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>Continue</span>
                    </button>

                    {onImpersonate && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={isStreaming || isImpersonating}
                        onClick={() => {
                          setMenuOpen(false);
                          onImpersonate((draft) => composerHandleRef.current?.setText(draft));
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 transition-colors"
                      >
                        <User className="w-3.5 h-3.5 text-[var(--accent)]" />
                        <span>{isImpersonating ? 'Drafting...' : 'Impersonate'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      disabled={isStreaming || !lastRpAssistantId}
                      onClick={() => {
                        setMenuOpen(false);
                        onRegenerateLast();
                      }}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>Regenerate</span>
                    </button>

                    {settings.showExtrasScratchpad && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          setScratchpadOpen(true);
                        }}
                        title="Open Scratchpad"
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                      >
                        <PenTool className="w-3.5 h-3.5 text-[var(--accent)]" />
                        <span>Scratchpad</span>
                      </button>
                    )}

                    <div className="my-1 h-px bg-[var(--border-subtle)]" />

                    {confirmDeleteChat ? (
                      <div className="px-2 py-1.5 flex items-center justify-between gap-1.5 rounded-lg bg-[var(--danger-bg)]">
                        <span className="text-[11px] font-medium text-[var(--danger)]">
                          Delete chat?
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteChat(false);
                              setMenuOpen(false);
                              onDeleteCurrentThread();
                            }}
                            className="rounded px-2 py-0.5 text-[11px] font-semibold bg-[var(--danger)] text-white"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteChat(false)}
                            className="rounded px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]"
                          >
                            No
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={isStreaming}
                        onClick={() => setConfirmDeleteChat(true)}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--danger)] hover:bg-[var(--danger-bg)] disabled:opacity-40 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete current chat</span>
                      </button>
                    )}
                </PortalMenu>
              </div>
              }
            />
          </div>
        </div>
      </main>

      {/* Full-Screen Character Info, Token Breakdown, Memory & Chat Tree Sidebar */}
      {sidebarOpen && (
        <aside
          role="dialog"
          aria-modal="true"
          aria-label="Character info, system prompts, token context, memory, and chat tree"
          className="stable-chat-sidebar absolute inset-0 z-30 flex flex-col bg-[var(--bg-app)]"
        >
          {/* Full-Screen Sidebar Top Header */}
          <div className="stable-chat-sidebar-header shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-header)] px-4 sm:px-6 py-2.5">
            <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => setSidebarOpen(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[var(--accent)]" />
                  Back to Chat
                </button>
                <div className="flex-1 min-w-0 max-w-xs px-2 py-1 font-display text-sm font-semibold text-[var(--text-primary)] truncate">
                  {thread.isGroup ? (thread.branchName || roomPlaceholder || 'Group') : getCharacterDisplayTitle(character)}
                </div>
              </div>

              <div className="flex items-center gap-3 text-xs shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setSidebarOpen(false);
                    onOpenLorebooks();
                  }}
                  className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--accent)]"
                >
                  <BookOpen className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span className="font-mono-tabular">
                    {assembledPrompt.triggeredLore.length} lore
                  </span>
                </button>
                {settings.showTokensTab !== false && (
                  <span
                    className="font-mono-tabular text-[var(--accent)] inline-flex items-center gap-1"
                    title={`Tokenizer: ${activeTokenizerFamily || detectTokenizerFamily(activeModelKey)} (${isExactTokenizerLoaded(activeTokenizerFamily) ? 'exact cached BPE' : 'starter BPE / EWMA fallback'})`}
                  >
                    {hasBudget
                      ? `~${assembledPrompt.totalTokens} / ${preset.contextTokenBudget} tok (${tokenPercent}%)`
                      : `~${assembledPrompt.totalTokens} / Model Max tok`}
                    <span className="text-[10px] text-[var(--text-muted)]">
                      · {activeTokenizerFamily}
                    </span>
                  </span>
                )}
              </div>
            </div>

            {/* Context Meter & Sub-Tabs */}
            <div className="max-w-4xl mx-auto mt-2.5 space-y-2">
              {settings.showTokensTab !== false && hasBudget && (
                <div className="h-1 w-full rounded-full bg-[var(--border-subtle)] overflow-hidden">
                  <div
                    className="h-full bg-[var(--accent)] transition-all duration-200"
                    style={{ width: `${tokenPercent}%` }}
                  />
                </div>
              )}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {(
                  [
                    { id: 'character', label: thread.isGroup ? 'Room Roster' : 'Character Info', show: true },
                    { id: 'tokens', label: 'Token Breakdown', show: settings.showTokensTab !== false },
                    { id: 'memory', label: 'Memory', show: settings.showMemoryTab !== false },
                    { id: 'tree', label: 'Chat Tree', show: settings.showChatTreeTab !== false },
                  ] as const
                )
                  .filter((tab) => tab.show)
                  .map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      data-testid={`sidebar-tab-${tab.id}`}
                      onClick={() => setSidebarTab(tab.id)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        sidebarTab === tab.id
                          ? 'bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--accent)]/50'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
              </div>
            </div>
          </div>

          {/* Full-Screen Content (Edge-to-edge for Chat Tree) */}
          <div
            className={
              sidebarTab === 'tree'
                ? 'flex-1 min-h-0 flex flex-col overflow-hidden p-0'
                : 'flex-1 overflow-y-auto px-4 sm:px-6 py-5'
            }
          >
            <div
              className={
                sidebarTab === 'tree'
                  ? 'flex-1 min-h-0 flex flex-col w-full h-full'
                  : 'max-w-4xl mx-auto space-y-4 text-xs'
              }
            >
              {sidebarTab === 'character' && thread.isGroup && (
                (() => {
                  const strategyLabel =
                    thread.groupStrategy === 'list'
                      ? 'List Order'
                      : thread.groupStrategy === 'pooled'
                        ? 'Pooled'
                        : thread.groupStrategy === 'manual'
                          ? 'Manual'
                          : 'Natural';
                  const mutedSet = new Set(thread.groupMutedIds ?? []);
                  const activeCount = groupMembers.filter((m) => !mutedSet.has(m.id)).length;
                  const totalGroupLore = groupMembers.reduce(
                    (sum, m) => sum + (m.character_book?.entries?.length ?? 0),
                    0
                  );
                  const toggleMemberMute = (memberId: string) => {
                    onUpdateThread(thread.id, (t) => {
                      const nextMuted = new Set(t.groupMutedIds ?? []);
                      if (nextMuted.has(memberId)) nextMuted.delete(memberId);
                      else nextMuted.add(memberId);
                      return {
                        ...t,
                        groupMutedIds: Array.from(nextMuted),
                        updatedAt: Date.now(),
                      };
                    });
                  };
                  return (
                    <div className="space-y-4" data-testid="room-roster-sidebar">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          {groupMembers.length > 0 && settings.avatarShape !== 'none' && (
                            <StackedRoomAvatars
                              members={groupMembers}
                              shape={settings.avatarShape}
                              forbidExternalMedia={settings.forbidExternalMedia}
                            />
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <h2 className="font-display text-base font-semibold text-[var(--text-primary)] truncate">
                              {thread.branchName || roomPlaceholder || 'Group Room'}
                            </h2>
                            <p className="text-[11px] text-[var(--text-muted)]">
                              {strategyLabel} · {groupMembers.length} included · {activeCount} active
                              {totalGroupLore > 0 ? ` · ${totalGroupLore} lore` : ''}
                            </p>
                          </div>
                        </div>
                        {onUpdateRoom && (
                          <button
                            type="button"
                            data-testid="room-sidebar-edit-btn"
                            onClick={() => setRoomEditorOpen(true)}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[var(--accent)]/55 bg-[var(--bg-active)]/50 px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors shrink-0"
                          >
                            <Users className="w-3.5 h-3.5 text-[var(--accent)]" />
                            <span>Edit Room</span>
                          </button>
                        )}
                      </div>

                      {activeCount === 0 && groupMembers.length > 0 && (
                        <div className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
                          All participants are muted. Unmute a character or tap Speak Next to continue.
                        </div>
                      )}

                      <div className="space-y-2.5">
                        {groupMembers.map((member) => {
                          const isMuted = mutedSet.has(member.id);
                          const isExpanded = expandedRoomMemberId === member.id;
                          const talkPct = Math.round((member.talkativeness ?? 0.5) * 100);
                          const weight = thread.groupWeights?.[member.id];
                          const loreCount = member.character_book?.entries?.length ?? 0;
                          const hasSpoilerHidden = Boolean(settings.spoilerFreeMode);
                          return (
                            <div
                              key={member.id}
                              data-testid={`room-member-${member.id}`}
                              className={`rounded-xl border transition-colors ${
                                isMuted
                                  ? 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 opacity-80'
                                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                              }`}
                            >
                              <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  <AvatarPortrait
                                    src={member.avatar}
                                    name={member.name}
                                    shape={settings.avatarShape}
                                    fitMode={settings.avatarFitMode}
                                    borderStyle={settings.avatarBorderStyle}
                                    size="md"
                                    forbidExternalMedia={settings.forbidExternalMedia}
                                    className="shrink-0"
                                  />
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="font-display text-sm font-semibold text-[var(--text-primary)] truncate">
                                        {getCharacterDisplayTitle(member)}
                                      </span>
                                      {isMuted && (
                                        <span className="text-[10px] font-medium text-[var(--text-muted)] shrink-0">
                                          Muted
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[11px] text-[var(--text-muted)]">
                                      {talkPct}% talkativeness
                                      {weight !== undefined && weight !== 1
                                        ? ` · ×${Number(weight.toFixed(2))} weight`
                                        : ''}
                                      {loreCount > 0 ? ` · ${loreCount} lore` : ''}
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    data-testid={`room-member-mute-${member.id}`}
                                    aria-label={isMuted ? `Unmute ${member.name}` : `Mute ${member.name}`}
                                    aria-pressed={isMuted}
                                    onClick={() => toggleMemberMute(member.id)}
                                    className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition-colors ${
                                      isMuted
                                        ? 'border-[var(--border-strong)] bg-[var(--bg-surface-2)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                        : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]'
                                    }`}
                                  >
                                    {isMuted ? (
                                      <VolumeX className="w-3.5 h-3.5" />
                                    ) : (
                                      <Volume2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                                    )}
                                    <span className="hidden sm:inline">{isMuted ? 'Unmute' : 'Mute'}</span>
                                  </button>

                                  {onGenerateAsSpeaker && (
                                    <button
                                      type="button"
                                      data-testid={`room-member-speak-${member.id}`}
                                      disabled={isStreaming}
                                      onClick={() => {
                                        setSidebarOpen(false);
                                        onGenerateAsSpeaker(member.id);
                                      }}
                                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[var(--accent)]/50 bg-[var(--bg-active)]/40 px-3 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--bg-active)] disabled:opacity-40 transition-colors whitespace-nowrap"
                                    >
                                      <MessageSquare className="w-3.5 h-3.5" />
                                      <span>Speak Next</span>
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    data-testid={`room-member-inspect-${member.id}`}
                                    aria-expanded={isExpanded}
                                    aria-label={`${isExpanded ? 'Hide' : 'Inspect'} ${member.name} details`}
                                    onClick={() =>
                                      setExpandedRoomMemberId((cur) =>
                                        cur === member.id ? null : member.id
                                      )
                                    }
                                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] transition-colors"
                                  >
                                    {isExpanded ? (
                                      <ChevronUp className="w-4 h-4" />
                                    ) : (
                                      <ChevronDown className="w-4 h-4" />
                                    )}
                                  </button>
                                </div>
                              </div>

                              {isExpanded && (
                                <div className="border-t border-[var(--border-subtle)] px-3.5 py-3 space-y-2.5 text-xs">
                                  {hasSpoilerHidden ? (
                                    <p className="italic text-[var(--text-muted)]">
                                      Spoiler-Free Mode is enabled. Card description and lore details are hidden.
                                    </p>
                                  ) : (
                                    <>
                                      {member.description?.trim() ? (
                                        <div>
                                          <div className="text-[10px] font-medium text-[var(--text-muted)] mb-0.5">
                                            Description
                                          </div>
                                          <p className="text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed line-clamp-6">
                                            {member.description}
                                          </p>
                                        </div>
                                      ) : null}
                                      {member.personality?.trim() ? (
                                        <div>
                                          <div className="text-[10px] font-medium text-[var(--text-muted)] mb-0.5">
                                            Personality
                                          </div>
                                          <p className="text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed line-clamp-4">
                                            {member.personality}
                                          </p>
                                        </div>
                                      ) : null}
                                      {member.scenario?.trim() ? (
                                        <div>
                                          <div className="text-[10px] font-medium text-[var(--text-muted)] mb-0.5">
                                            Scenario
                                          </div>
                                          <p className="text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed line-clamp-4">
                                            {member.scenario}
                                          </p>
                                        </div>
                                      ) : null}
                                      {!member.description?.trim() &&
                                        !member.personality?.trim() &&
                                        !member.scenario?.trim() && (
                                          <p className="italic text-[var(--text-muted)]">
                                            No character profile text added yet.
                                          </p>
                                        )}
                                    </>
                                  )}
                                  <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                                    <span>
                                      Card lorebook: {loreCount} {loreCount === 1 ? 'entry' : 'entries'}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSidebarOpen(false);
                                        onOpenLorebooks();
                                      }}
                                      className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                                    >
                                      <BookOpen className="w-3 h-3" />
                                      Open Lorebooks
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()
              )}
              {sidebarTab === 'character' && !thread.isGroup && (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <div className="flex flex-col items-center gap-1.5 shrink-0">
                        {character.avatar ? (
                          <button
                            type="button"
                            data-testid="sidebar-avatar-zoom"
                            aria-label="Expand character portrait"
                            onClick={() =>
                              setZoomedImage({
                                src: character.avatar,
                                alt: getCharacterDisplayTitle(character),
                              })
                            }
                            className="rounded-xl cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                          >
                            <AvatarPortrait
                              src={character.avatar}
                              name={character.name}
                              shape={settings.avatarShape}
                              fitMode={settings.avatarFitMode}
                              borderStyle={settings.avatarBorderStyle}
                              size="lg"
                              forbidExternalMedia={settings.forbidExternalMedia}
                            />
                          </button>
                        ) : (
                          <AvatarPortrait
                            src={character.avatar}
                            name={character.name}
                            shape={settings.avatarShape}
                            fitMode={settings.avatarFitMode}
                            borderStyle={settings.avatarBorderStyle}
                            size="lg"
                            forbidExternalMedia={settings.forbidExternalMedia}
                          />
                        )}
                        <label className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-0.5 text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                          <Upload className="w-2.5 h-2.5" />
                          Portrait
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleAvatarUpload(f);
                              e.currentTarget.value = '';
                            }}
                          />
                        </label>
                      </div>

                      <div className="min-w-0 flex-1 space-y-2">
                        {!thread.isGroup && (
                          <div>
                            <div className="flex items-center gap-2 mb-1">
                              <label className="text-[10px] text-[var(--text-muted)]">Title</label>
                              {overriddenKeys.includes('title') && (
                                <span className="inline-flex items-center gap-1 text-[10px] text-[var(--accent)]/85">
                                  chat only
                                  <button
                                    type="button"
                                    onClick={() => resetCharOverride('title')}
                                    className="hover:underline"
                                  >
                                    reset
                                  </button>
                                </span>
                              )}
                            </div>
                            <input
                              type="text"
                              aria-label="Character title"
                              value={character.title ?? ''}
                              placeholder={character.name.trim() || 'Character Title'}
                              onChange={(e) => updateCharField('title', e.target.value)}
                              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                            />
                          </div>
                        )}
                        <div>
                          <div className="flex items-center gap-2 mb-1">
                            <label className="text-[10px] text-[var(--text-muted)]">Name *</label>
                            {overriddenKeys.includes('name') && (
                              <span className="inline-flex items-center gap-1 text-[10px] text-[var(--accent)]/85">
                                chat only
                                <button
                                  type="button"
                                  onClick={() => resetCharOverride('name')}
                                  className="hover:underline"
                                >
                                  reset
                                </button>
                              </span>
                            )}
                          </div>
                          <input
                            type="text"
                            aria-label="Character name"
                            value={character.name}
                            onChange={(e) => updateCharField('name', e.target.value)}
                            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-sm font-display font-semibold text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Consolidated Export as... + Card Gallery (beta) */}
                    <div className="relative flex flex-col gap-1.5 w-full sm:w-36 shrink-0">
                      <button
                        type="button"
                        data-testid="sidebar-export-as-btn"
                        onClick={() => setExportCardMenuOpen((v) => !v)}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--accent)]/55 bg-[var(--bg-active)]/50 px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
                      >
                        <Download className="w-3.5 h-3.5 text-[var(--accent)]" />
                        <span>Export as...</span>
                        <ChevronDown className="w-3 h-3 opacity-75" />
                      </button>
                      {exportCardMenuOpen && (
                        <div
                          role="menu"
                          className="absolute top-9 right-0 z-30 w-44 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1 shadow-xl space-y-0.5"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            data-testid="sidebar-export-stbl"
                            onClick={() => {
                              setExportCardMenuOpen(false);
                              void handleExportStbl();
                            }}
                            className="w-full inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            <Package className="w-3.5 h-3.5 text-[var(--accent)]" />
                            <span>.stbl Bundle</span>
                            <BetaLabel title="Stable's custom binary container format." />
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            data-testid="sidebar-export-png"
                            onClick={() => {
                              setExportCardMenuOpen(false);
                              handleExportPng();
                            }}
                            className="w-full inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            <FileImage className="w-3.5 h-3.5 text-[var(--accent)]" />
                            <span>PNG Card</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            data-testid="sidebar-export-json"
                            onClick={() => {
                              setExportCardMenuOpen(false);
                              handleExportJson();
                            }}
                            className="w-full inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                          >
                            <FileJson className="w-3.5 h-3.5 text-[var(--accent)]" />
                            <span>JSON Card</span>
                          </button>
                        </div>
                      )}
                      {settings.showCardGalleryButton !== false && (
                        <button
                          type="button"
                          data-testid="sidebar-card-gallery-btn"
                          onClick={() => setCardGalleryOpen(true)}
                          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
                        >
                          <ImageIcon className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>Gallery</span>
                          <BetaLabel title="View all images inside this character card." />
                        </button>
                      )}
                    </div>
                  </div>

                  {overriddenKeys.length > 0 && (
                    <div
                      data-testid="chat-overrides-bar"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--accent)]/40 bg-[var(--bg-active)]/40 px-3 py-2 text-[11px]"
                    >
                      <span className="text-[var(--text-secondary)]">
                        {overriddenKeys.length} chat-only edit{overriddenKeys.length === 1 ? '' : 's'} ({overriddenKeys.join(', ')})
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={revertAllOverrides}
                          className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          Revert
                        </button>
                        <button
                          type="button"
                          onClick={saveOverridesToCard}
                          className="rounded-md bg-[var(--accent)] px-2.5 py-1 font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                        >
                          Save to Card
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Character Section Switcher + Token Breakdown */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: 'overview', label: 'Overview' },
                          { id: 'advanced', label: 'Advanced' },
                          { id: 'other', label: 'Other' },
                        ] as const
                      ).map((sec) => (
                        <button
                          key={sec.id}
                          type="button"
                          onClick={() => setCardSection(sec.id)}
                          className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                            cardSection === sec.id
                              ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {sec.label}
                        </button>
                      ))}
                    </div>

                    {settings.showTokensTab !== false && (
                      <div ref={tokenPopoverRef} className="relative">
                        <button
                          type="button"
                          onClick={() => setShowTokenPopover((v) => !v)}
                          data-testid="sidebar-token-counter"
                          className="font-mono-tabular text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors"
                        >
                          {cardTokenStats.total} Tokens | {cardTokenStats.permanent} Permanent
                        </button>
                        {showTokenPopover && (
                          <div className="absolute right-0 mt-1.5 w-60 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 shadow-2xl z-40 space-y-1.5 text-[11px]">
                            <div className="font-semibold text-[var(--text-primary)] pb-1 border-b border-[var(--border-subtle)]">
                              Card Token Breakdown
                            </div>
                            {[
                              ['Description', cardTokenStats.description],
                              ['Scenario', cardTokenStats.scenario],
                              ['Personality', cardTokenStats.personality],
                              ['Example Dialogues', cardTokenStats.mesExample],
                              ['First Greeting', cardTokenStats.firstMes],
                            ].map(([lbl, count]) => (
                              <div key={String(lbl)} className="flex items-center justify-between">
                                <span className="text-[var(--text-secondary)]">{lbl}</span>
                                <span className="font-mono-tabular text-[var(--text-primary)]">
                                  {count} tok
                                </span>
                              </div>
                            ))}
                            <div className="pt-1 border-t border-[var(--border-subtle)] flex items-center justify-between font-semibold">
                              <span className="text-[var(--text-primary)]">Permanent</span>
                              <span className="font-mono-tabular text-[var(--accent)]">
                                {cardTokenStats.permanent} tok
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {cardSection === 'overview' && (
                    <div className="space-y-4">
                      <div>
                        <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1.5">
                          Tags
                        </label>
                        <TagChipEditor
                          tags={baseCard.tags}
                          suggestions={existingTags}
                          onChange={(next) =>
                            onUpdateCharacter({ ...baseCard, tags: next, updatedAt: Date.now() })
                          }
                        />
                      </div>

                      {/* Creator Notes Dropdown (above Description, default collapsed, not sent to prompts) */}
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
                        <button
                          type="button"
                          data-testid="sidebar-creator-notes-toggle"
                          aria-expanded={showCreatorNotes}
                          onClick={() => setShowCreatorNotes((v) => !v)}
                          className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-[var(--bg-hover)] transition-colors"
                        >
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                            {showCreatorNotes ? (
                              <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                            )}
                            Creator Notes
                          </span>
                          <span className="text-[10px] text-[var(--text-muted)]">Not sent to AI</span>
                        </button>

                        {showCreatorNotes && (
                          <div className="border-t border-[var(--border-subtle)]">
                            <div className="flex items-center justify-between gap-2 px-3.5 py-1.5 bg-[var(--bg-surface-2)] border-b border-[var(--border-subtle)]">
                              <span className="text-[10px] text-[var(--text-muted)]">
                                {character.creator?.trim()
                                  ? `By ${character.creator.trim()}`
                                  : 'Card bio, trigger warnings & media'}
                              </span>
                              <button
                                type="button"
                                data-testid="sidebar-creator-notes-edit-btn"
                                onClick={() =>
                                  setExpandedField({
                                    key: 'creator_notes',
                                    title: 'Creator Notes',
                                    placeholder: 'Notes, credits, images/GIFs/videos, or setup guidance...',
                                  })
                                }
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
                              >
                                <Edit3 className="w-3 h-3" />
                                Edit
                              </button>
                            </div>
                            <div
                              data-testid="sidebar-creator-notes-body"
                              className="max-h-[260px] overflow-y-auto p-3.5 bg-[var(--bg-input)]"
                            >
                              <Suspense fallback={null}>
                                <SimpleMarkdownPreview
                                  content={character.creator_notes}
                                  emptyText="No creator notes yet."
                                  forbidExternalMedia={settings.forbidExternalMedia}
                                  onImageClick={handleZoomImageUrl}
                                />
                              </Suspense>
                            </div>
                          </div>
                        )}
                      </div>

                      {settings.spoilerFreeMode ? (
                        <div className="space-y-1.5">
                          <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                            Description
                          </span>
                          <div
                            data-testid="spoiler-hidden-description"
                            className="w-full rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-4 text-xs text-[var(--text-muted)] italic"
                          >
                            Hidden by Spoiler Free mode. Turn off in System → Character Handling to view or edit.
                          </div>
                        </div>
                      ) : (
                        <ScrollableFieldCard
                          label={overriddenKeys.includes('description') ? 'Description · chat only' : 'Description'}
                          value={character.description}
                          placeholder="Tap to write character appearance, lore, and traits..."
                          testId="sidebar-description-card"
                          minHeightClass="min-h-[150px]"
                          maxHeightClass="max-h-[280px]"
                          forbidExternalMedia={settings.forbidExternalMedia}
                          onImageClick={handleZoomImageUrl}
                          actionSlot={
                            overriddenKeys.includes('description') ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  resetCharOverride('description');
                                }}
                                className="text-[10px] text-[var(--accent)] hover:underline"
                              >
                                Reset
                              </button>
                            ) : undefined
                          }
                          onOpen={() =>
                            setExpandedField({
                              key: 'description',
                              title: 'Description',
                              placeholder: 'Describe character appearance, background, and behavior...',
                            })
                          }
                        />
                      )}

                      {/* Chat-Specific Lorebooks & Scripts (Off | Card | Custom | All) */}
                      {settings.showChatLorebookPanel !== false && (() => {
                        const mode = normalizeChatLorebookMode(thread.lorebookMode);
                        const modeMeta: Record<
                          ChatLorebookMode,
                          { label: string; summary: string }
                        > = {
                          off: {
                            label: 'Off',
                            summary: 'Pauses all lorebooks and scripts for this chat.',
                          },
                          card: {
                            label: 'Card',
                            summary:
                              "Only this character's embedded card book and linked book/script.",
                          },
                          custom: {
                            label: 'Custom',
                            summary:
                              'Nothing is forced on — pick any lorebooks or scripts individually below.',
                          },
                          all: {
                            label: 'All',
                            summary:
                              'Global, card, and linked items auto-on, plus any extra picks below.',
                          },
                        };
                        const attachedSet = new Set(thread.chatLorebookIds ?? []);
                        const globalSet = new Set(activeGlobalBookIds);
                        const charBookId = `char:${character.id}`;
                        const hasEmbeddedCardBook = character.character_book.entries.length > 0;
                        const hasGlobalDefault = Boolean(
                          globalBook && globalBook.entries.length > 0
                        );

                        type ItemRow = {
                          id: string;
                          name: string;
                          kind: 'lorebook' | 'script';
                          detail: string;
                          tags: string[];
                          checked: boolean;
                          lockedAuto: boolean;
                          toggleable: boolean;
                        };

                        const makeStandaloneRow = (book: CharacterBook): ItemRow | null => {
                          if (!book.id) return null;
                          const id = book.id;
                          const isScript = book.format === 'script';
                          const isGlobal = globalSet.has(id);
                          const isCharLinked = character.linkedLorebookId === id;
                          const isPersonaLinked = persona.linkedLorebookId === id;
                          const isChatAttached = attachedSet.has(id);
                          const tags: string[] = [];
                          if (isCharLinked) tags.push('Card-linked');
                          if (isPersonaLinked) tags.push('Persona-linked');
                          if (isGlobal) tags.push('Global');
                          const autoActive =
                            mode === 'all' && (isGlobal || isCharLinked || isPersonaLinked);
                          return {
                            id,
                            name: book.name || (isScript ? 'Untitled Script' : 'Untitled Lorebook'),
                            kind: isScript ? 'script' : 'lorebook',
                            detail: isScript ? '' : `${book.entries.length} entries`,
                            tags,
                            checked:
                              mode === 'card'
                                ? isCharLinked
                                : mode === 'custom'
                                  ? isChatAttached
                                  : autoActive || isChatAttached,
                            lockedAuto: autoActive,
                            toggleable: mode === 'custom' || (mode === 'all' && !autoActive),
                          };
                        };

                        const lorebookRows: ItemRow[] = [];
                        const scriptRows: ItemRow[] = [];

                        if (mode === 'card') {
                          if (hasEmbeddedCardBook) {
                            lorebookRows.push({
                              id: charBookId,
                              name: character.character_book.name || `${character.name}'s Book`,
                              kind: 'lorebook',
                              detail: `${character.character_book.entries.length} entries`,
                              tags: ['Card'],
                              checked: true,
                              lockedAuto: true,
                              toggleable: false,
                            });
                          }
                          const linked = character.linkedLorebookId
                            ? standaloneBooks.find((b) => b.id === character.linkedLorebookId)
                            : undefined;
                          if (linked) {
                            const row = makeStandaloneRow(linked);
                            if (row) {
                              if (row.kind === 'script') scriptRows.push(row);
                              else lorebookRows.push(row);
                            }
                          }
                        } else if (mode === 'custom' || mode === 'all') {
                          if (hasEmbeddedCardBook) {
                            const autoOn = mode === 'all';
                            lorebookRows.push({
                              id: charBookId,
                              name: character.character_book.name || `${character.name}'s Book`,
                              kind: 'lorebook',
                              detail: `${character.character_book.entries.length} entries`,
                              tags: ['Card'],
                              checked: autoOn ? true : attachedSet.has(charBookId),
                              lockedAuto: autoOn,
                              toggleable: mode === 'custom',
                            });
                          }
                          if (hasGlobalDefault && globalBook) {
                            const autoOn = mode === 'all';
                            lorebookRows.push({
                              id: GLOBAL_DEFAULT_BOOK_ID,
                              name: globalBook.name || 'Global Lorebook',
                              kind: 'lorebook',
                              detail: `${globalBook.entries.length} entries`,
                              tags: ['Global'],
                              checked: autoOn ? true : attachedSet.has(GLOBAL_DEFAULT_BOOK_ID),
                              lockedAuto: autoOn,
                              toggleable: mode === 'custom',
                            });
                          }
                          for (const rcb of revealedGlobalCharBooks) {
                            const autoOn = mode === 'all' && rcb.isGlobal;
                            if (mode === 'all' && !rcb.isGlobal && !attachedSet.has(rcb.id)) {
                              continue;
                            }
                            lorebookRows.push({
                              id: rcb.id,
                              name: rcb.name,
                              kind: 'lorebook',
                              detail: `${rcb.entryCount} entries`,
                              tags: rcb.isGlobal ? ['Global', 'Char'] : ['Char'],
                              checked: autoOn ? true : attachedSet.has(rcb.id),
                              lockedAuto: autoOn,
                              toggleable: mode === 'custom',
                            });
                          }
                          for (const book of standaloneBooks) {
                            const row = makeStandaloneRow(book);
                            if (!row) continue;
                            if (row.kind === 'script') scriptRows.push(row);
                            else lorebookRows.push(row);
                          }
                        }

                        const renderRow = (row: ItemRow) => {
                          const Icon = row.kind === 'script' ? Code2 : BookOpen;
                          const body = (
                            <>
                              <div className="flex items-start gap-2 min-w-0 flex-1">
                                <Icon className="w-3.5 h-3.5 mt-0.5 text-[var(--accent)] shrink-0" />
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                                    {row.name}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-[var(--text-muted)]">
                                    <span>{row.kind === 'script' ? 'Script' : 'Lorebook'}</span>
                                    {row.detail && <span>· {row.detail}</span>}
                                    {row.tags.map((tag) => (
                                      <span key={tag} className="text-[var(--accent)]">
                                        · {tag}
                                      </span>
                                    ))}
                                    {row.lockedAuto && mode === 'all' && (
                                      <span className="opacity-75">· Auto</span>
                                    )}
                                  </div>
                                </div>
                              </div>
                              {row.toggleable ? (
                                <SegmentedToggle
                                  testId={`lorebook-check-${row.id}`}
                                  ariaLabel={`Toggle ${row.name}`}
                                  checked={row.checked}
                                  disabled={!onToggleChatLorebook}
                                  onChange={() => onToggleChatLorebook?.(row.id)}
                                />
                              ) : (
                                <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                              )}
                            </>
                          );
                          const cls = `flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 transition-colors ${
                            row.checked
                              ? 'border-[var(--accent)]/60 bg-[var(--bg-active)]/70'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
                          } ${row.toggleable ? 'cursor-pointer' : 'opacity-90'}`;
                          return row.toggleable ? (
                            <label key={row.id} className={cls}>
                              {body}
                            </label>
                          ) : (
                            <div key={row.id} className={cls}>
                              {body}
                            </div>
                          );
                        };

                        return (
                          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <BookOpen className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                                <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                                  Lorebooks & Scripts
                                </span>
                                <button
                                  type="button"
                                  data-testid="toggle-lorebook-mode-info"
                                  aria-label="Explain lorebook and script modes"
                                  aria-expanded={lorebookInfoOpen}
                                  onClick={() => setLorebookInfoOpen((prev) => !prev)}
                                  className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors shrink-0"
                                >
                                  <Info className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <div
                                role="group"
                                aria-label="Lorebook and script mode"
                                className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5 shrink-0"
                              >
                                {CHAT_LOREBOOK_MODE_ORDER.map((step) => {
                                  const active = step === mode;
                                  return (
                                    <button
                                      key={step}
                                      type="button"
                                      data-testid={`lorebook-mode-${step}`}
                                      disabled={!onSetChatLorebookMode}
                                      aria-pressed={active}
                                      onClick={() => onSetChatLorebookMode?.(step)}
                                      className={`px-1.5 py-1 rounded-md text-[10px] font-medium leading-none transition-colors disabled:opacity-50 ${
                                        active
                                          ? 'bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--accent)]/60'
                                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                      }`}
                                    >
                                      {modeMeta[step].label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            <p className="text-[11px] text-[var(--text-muted)] leading-snug">
                              {modeMeta[mode].summary}
                            </p>

                            {lorebookInfoOpen && (
                              <div
                                data-testid="lorebook-mode-info-panel"
                                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 space-y-1.5 text-[10.5px] leading-snug"
                              >
                                {CHAT_LOREBOOK_MODE_ORDER.map((step) => (
                                  <div key={step} className="flex items-start gap-1.5">
                                    <span
                                      className={`font-semibold shrink-0 w-11 ${
                                        step === mode
                                          ? 'text-[var(--accent)]'
                                          : 'text-[var(--text-primary)]'
                                      }`}
                                    >
                                      {modeMeta[step].label}
                                    </span>
                                    <span className="text-[var(--text-muted)]">
                                      {modeMeta[step].summary}
                                    </span>
                                  </div>
                                ))}
                                <div className="pt-1 border-t border-[var(--border-subtle)] text-[10px] text-[var(--text-muted)]">
                                  Press the toggle to cycle left-to-right. Applies to both Lorebooks and Scripts in this chat only.
                                </div>
                              </div>
                            )}

                            {mode !== 'off' && (
                              <>
                                {lorebookRows.length === 0 && scriptRows.length === 0 ? (
                                  <div className="text-[11px] text-[var(--text-muted)] italic">
                                    {mode === 'card'
                                      ? 'No embedded or linked lorebooks or scripts on this character.'
                                      : 'No standalone lorebooks or scripts created yet.'}
                                  </div>
                                ) : (
                                  <div className="space-y-2.5 max-h-48 overflow-y-auto pr-0.5">
                                    {lorebookRows.length > 0 && (
                                      <div className="space-y-1.5">
                                        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                                          <BookOpen className="w-3 h-3 text-[var(--accent)]" />
                                          <span>Lorebooks</span>
                                        </div>
                                        {lorebookRows.map(renderRow)}
                                      </div>
                                    )}
                                    {scriptRows.length > 0 && (
                                      <div className="space-y-1.5">
                                        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                                          <Code2 className="w-3 h-3 text-[var(--accent)]" />
                                          <span>Scripts</span>
                                        </div>
                                        {scriptRows.map(renderRow)}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </>
                            )}

                            <div className="flex justify-end pt-1 border-t border-[var(--border-subtle)]">
                              <button
                                type="button"
                                data-testid="manage-lorebooks-btn"
                                onClick={() => {
                                  setSidebarOpen(false);
                                  onOpenLorebooks();
                                }}
                                className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                              >
                                Manage
                              </button>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {cardSection === 'advanced' && (
                    <div className="space-y-4">
                      <ScrollableFieldCard
                        label="First Greeting"
                        value={character.first_mes}
                        placeholder="Tap to write the opening message..."
                        testId="sidebar-first-mes-card"
                        minHeightClass="min-h-[120px]"
                        maxHeightClass="max-h-[220px]"
                        forbidExternalMedia={settings.forbidExternalMedia}
                        onImageClick={handleZoomImageUrl}
                        onOpen={() =>
                          setExpandedField({
                            key: 'first_mes',
                            title: 'First Greeting',
                            placeholder: 'Write the opening message for this character...',
                          })
                        }
                      />

                      <div className="space-y-2.5 pt-1 border-t border-[var(--border-subtle)]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                            Additional Greetings ({character.alternate_greetings.length})
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateCharacter({
                                ...baseCard,
                                alternate_greetings: [
                                  ...baseCard.alternate_greetings,
                                  `*${baseCard.name} notices {user}.* "What brings {obj} here?"`,
                                ],
                                updatedAt: Date.now(),
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] hover:border-[var(--accent)]"
                          >
                            <Plus className="w-3 h-3" />
                            Add Greeting
                          </button>
                        </div>

                        {character.alternate_greetings.length === 0 ? (
                          <p className="text-[11px] text-[var(--text-muted)] italic">
                            No alternate greetings added yet.
                          </p>
                        ) : (
                          character.alternate_greetings.map((greeting, idx) => (
                            <ScrollableFieldCard
                              key={idx}
                              label={`Greeting #${idx + 2}`}
                              value={greeting}
                              placeholder="Tap to write alternate greeting..."
                              minHeightClass="min-h-[84px]"
                              maxHeightClass="max-h-[160px]"
                              forbidExternalMedia={settings.forbidExternalMedia}
                              onImageClick={handleZoomImageUrl}
                              onOpen={() =>
                                setExpandedField({
                                  key: 'alt_greeting',
                                  index: idx,
                                  title: `Greeting #${idx + 2}`,
                                  placeholder: 'Write alternate opening scene...',
                                })
                              }
                              actionSlot={
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onUpdateCharacter({
                                      ...baseCard,
                                      alternate_greetings: baseCard.alternate_greetings.filter(
                                        (_, i) => i !== idx
                                      ),
                                      updatedAt: Date.now(),
                                    });
                                  }}
                                  className="text-[10px] text-[var(--text-muted)] hover:text-[var(--danger)]"
                                >
                                  Remove
                                </button>
                              }
                            />
                          ))
                        )}
                      </div>

                      {/* Collapsible Misc */}
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
                        <button
                          type="button"
                          aria-expanded={showMisc}
                          onClick={() => setShowMisc((v) => !v)}
                          className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                        >
                          <span>Misc</span>
                          {showMisc ? (
                            <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                          )}
                        </button>
                        {showMisc && (
                          <div className="border-t border-[var(--border-subtle)] p-3.5 space-y-3.5">
                            {settings.spoilerFreeMode ? (
                              <div className="space-y-1.5">
                                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                                  Scenario
                                </span>
                                <div
                                  data-testid="spoiler-hidden-scenario"
                                  className="w-full rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-4 text-xs text-[var(--text-muted)] italic"
                                >
                                  Hidden by Spoiler Free mode.
                                </div>
                              </div>
                            ) : (
                              <ScrollableFieldCard
                                label="Scenario"
                                value={character.scenario}
                                placeholder="Current scene context and setting..."
                                minHeightClass="min-h-[92px]"
                                maxHeightClass="max-h-[180px]"
                                forbidExternalMedia={settings.forbidExternalMedia}
                                onImageClick={handleZoomImageUrl}
                                onOpen={() =>
                                  setExpandedField({
                                    key: 'scenario',
                                    title: 'Scenario',
                                    placeholder: 'Set the starting scene, location, or premise...',
                                  })
                                }
                              />
                            )}
                            <ScrollableFieldCard
                              label="Personality"
                              value={character.personality}
                              placeholder="Short personality summary..."
                              minHeightClass="min-h-[84px]"
                              maxHeightClass="max-h-[160px]"
                              forbidExternalMedia={settings.forbidExternalMedia}
                              onImageClick={handleZoomImageUrl}
                              onOpen={() =>
                                setExpandedField({
                                  key: 'personality',
                                  title: 'Personality',
                                  placeholder: 'Concise traits and demeanor...',
                                })
                              }
                            />
                            <ScrollableFieldCard
                              label="Example Dialogues"
                              value={character.mes_example}
                              placeholder="<START>\n{{user}}: ...\n{{char}}: ..."
                              monospace
                              minHeightClass="min-h-[92px]"
                              maxHeightClass="max-h-[180px]"
                              forbidExternalMedia={settings.forbidExternalMedia}
                              onOpen={() =>
                                setExpandedField({
                                  key: 'mes_example',
                                  title: 'Example Dialogues',
                                  placeholder: '<START>\n{{user}}: Hello\n{{char}}: *nods*',
                                  monospace: true,
                                })
                              }
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {cardSection === 'other' && (
                    <div className="space-y-3.5">
                      {/* Creator's Metadata (open by default) */}
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
                        <button
                          type="button"
                          aria-expanded={showCreatorMeta}
                          onClick={() => setShowCreatorMeta((v) => !v)}
                          className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                        >
                          <span>Creator&apos;s Metadata</span>
                          {showCreatorMeta ? (
                            <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                          )}
                        </button>
                        {showCreatorMeta && (
                          <div className="border-t border-[var(--border-subtle)] p-3.5 space-y-3">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div>
                                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                                  Created by
                                </label>
                                <input
                                  type="text"
                                  value={baseCard.creator ?? ''}
                                  placeholder="Author name"
                                  onChange={(e) =>
                                    onUpdateCharacter({
                                      ...baseCard,
                                      creator: e.target.value,
                                      updatedAt: Date.now(),
                                    })
                                  }
                                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                                  Character version
                                </label>
                                <input
                                  type="text"
                                  value={baseCard.character_version ?? ''}
                                  placeholder="1.0"
                                  onChange={(e) =>
                                    onUpdateCharacter({
                                      ...baseCard,
                                      character_version: e.target.value,
                                      updatedAt: Date.now(),
                                    })
                                  }
                                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono text-[var(--text-primary)]"
                                />
                              </div>
                            </div>

                            <div>
                              <label className="block text-[11px] text-[var(--text-secondary)] mb-1.5">
                                Tags to embed
                              </label>
                              <TagChipEditor
                                tags={baseCard.tags}
                                suggestions={existingTags}
                                onChange={(next) =>
                                  onUpdateCharacter({
                                    ...baseCard,
                                    tags: next,
                                    updatedAt: Date.now(),
                                  })
                                }
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Prompt Override (collapsed by default) */}
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
                        <button
                          type="button"
                          aria-expanded={showPromptOverrides}
                          onClick={() => setShowPromptOverrides((v) => !v)}
                          className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                        >
                          <span>Prompt Override</span>
                          {showPromptOverrides ? (
                            <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                          )}
                        </button>
                        {showPromptOverrides && (
                          <div className="border-t border-[var(--border-subtle)] p-3.5 space-y-3">
                            <ScrollableFieldCard
                              label="Main Prompt"
                              value={character.system_prompt}
                              placeholder="Supports {{original}} to wrap the global prompt..."
                              minHeightClass="min-h-[96px]"
                              maxHeightClass="max-h-[180px]"
                              forbidExternalMedia={settings.forbidExternalMedia}
                              onOpen={() =>
                                setExpandedField({
                                  key: 'system_prompt',
                                  title: 'Main Prompt Override',
                                  placeholder: 'Supports {{original}}...',
                                })
                              }
                            />
                            <ScrollableFieldCard
                              label="Post-History Instruction"
                              value={character.post_history_instructions}
                              placeholder="Override trailing instructions for this card..."
                              minHeightClass="min-h-[96px]"
                              maxHeightClass="max-h-[180px]"
                              forbidExternalMedia={settings.forbidExternalMedia}
                              onOpen={() =>
                                setExpandedField({
                                  key: 'post_history_instructions',
                                  title: 'Post-History Instruction Override',
                                  placeholder: 'Optional post-history override...',
                                })
                              }
                            />
                          </div>
                        )}
                      </div>

                      {canDeleteCharacter && (
                        <div className="pt-2 border-t border-[var(--border-subtle)]">
                          {confirmDeleteCharSidebar ? (
                            <div className="flex items-center gap-2 text-xs">
                              <span className="text-[var(--danger)] font-medium">
                                Delete {character.name} and all chats?
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteCharSidebar(false);
                                  onDeleteCharacter(character.id);
                                }}
                                className="rounded-md bg-[var(--danger)] px-2.5 py-1 text-[11px] font-semibold text-white"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCharSidebar(false)}
                                className="rounded-md px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCharSidebar(true)}
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--danger)] hover:opacity-80"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete Character Card
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              {sidebarTab === 'tokens' && settings.showTokensTab !== false && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-[var(--text-primary)]">
                        Triggered Lorebook Entries
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSidebarOpen(false);
                          onOpenLorebooks();
                        }}
                        className="text-[11px] text-[var(--accent)] hover:underline"
                      >
                        Edit Lorebook
                      </button>
                    </div>
                    {assembledPrompt.loreMatcherStats && (
                      <div
                        data-testid="lore-matcher-stats"
                        className="text-[10px] font-mono-tabular text-[var(--text-muted)] pb-1.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center gap-x-2 gap-y-0.5"
                      >
                        <span>{assembledPrompt.loreMatcherStats.automatonKeys} keys indexed</span>
                        <span aria-hidden="true">·</span>
                        <span>{assembledPrompt.loreMatcherStats.literalHits} literal hits</span>
                        {assembledPrompt.loreMatcherStats.regexChecks > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{assembledPrompt.loreMatcherStats.regexHits}/{assembledPrompt.loreMatcherStats.regexChecks} regex</span>
                          </>
                        )}
                        {assembledPrompt.loreMatcherStats.semanticHits > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{assembledPrompt.loreMatcherStats.semanticHits} semantic</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{assembledPrompt.loreMatcherStats.recursionPasses} pass{assembledPrompt.loreMatcherStats.recursionPasses === 1 ? '' : 'es'}</span>
                      </div>
                    )}
                    {assembledPrompt.triggeredLore.length === 0 ? (
                      <p className="text-xs text-[var(--text-muted)]">
                        No lorebook keywords triggered in current context.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {assembledPrompt.triggeredLore.map((hit) => (
                          <div
                            key={hit.bookKey ?? `${hit.source}:${hit.entryId}`}
                            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] text-[var(--accent)] font-medium truncate">
                                {hit.name ? `${hit.name} · ` : ''}
                                {hit.source === 'character'
                                  ? 'Character'
                                  : hit.source === 'global'
                                    ? 'Global'
                                    : 'Lorebook'}
                                {hit.matchMode ? ` · ${hit.matchMode}` : ''}
                                {hit.pass && hit.pass > 1 ? ` · pass ${hit.pass}` : ''}
                              </span>
                              <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] shrink-0">
                                {hit.tokens} tok
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-[var(--text-muted)]">
                              <span>{hit.reason}</span>
                              {hit.semanticScore !== undefined && (
                                <span className="font-mono-tabular text-[var(--text-secondary)]">
                                  cos {hit.semanticScore.toFixed(2)}
                                </span>
                              )}
                              {hit.matchedPrimary && hit.matchedPrimary.length > 0 && (
                                <span className="font-mono text-[var(--text-secondary)]">
                                  key: {hit.matchedPrimary.join(', ')}
                                </span>
                              )}
                              {hit.matchedSecondary && hit.matchedSecondary.length > 0 && (
                                <span className="font-mono text-[var(--text-secondary)]">
                                  2nd: {hit.matchedSecondary.join(', ')}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-[var(--text-secondary)]">{hit.content}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-[var(--text-primary)]">Prompt Sections</span>
                      <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                        Max reply: {preset.maxTokens > 0 ? `${preset.maxTokens} tok` : 'Model Max'}
                      </span>
                    </div>
                    {assembledPrompt.cacheMetrics && (
                      <div
                        data-testid="kv-cache-metrics"
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2.5 text-[11px] space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5">
                            <span>
                              KV Prefix Cache · {assembledPrompt.cacheMetrics.enabled ? 'Stable Layout' : 'Legacy Order'}
                            </span>
                            <BetaLabel title="Experimental Stable KV-cache-friendly prompt ordering." />
                          </span>
                          <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                            #{assembledPrompt.cacheMetrics.prefixHash}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono-tabular text-[10px]">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                            <span className="whitespace-nowrap text-emerald-400">
                              Static {assembledPrompt.cacheMetrics.staticPrefixTokens} tok
                            </span>
                            {(assembledPrompt.cacheMetrics.anchorTokens ?? 0) > 0 && (
                              <span className="whitespace-nowrap text-sky-400">
                                Anchor {assembledPrompt.cacheMetrics.anchorTokens} ({assembledPrompt.cacheMetrics.anchorTurns ?? 0}t)
                              </span>
                            )}
                            <span className="whitespace-nowrap text-amber-400">
                              Dynamic {assembledPrompt.cacheMetrics.dynamicTailTokens} tok
                            </span>
                          </div>
                          <span className="whitespace-nowrap text-[var(--text-secondary)]">
                            {Math.round(assembledPrompt.cacheMetrics.cacheHitRatio * 100)}% cacheable
                          </span>
                        </div>
                        {assembledPrompt.cacheMetrics.enabled && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pt-1 border-t border-[var(--border-subtle)] font-mono-tabular text-[10px] text-[var(--text-muted)]">
                            {assembledPrompt.cacheMetrics.systemHash && (
                              <span className="whitespace-nowrap">sys #{assembledPrompt.cacheMetrics.systemHash}</span>
                            )}
                            {assembledPrompt.cacheMetrics.anchorHash && (
                              <span className="whitespace-nowrap">sink #{assembledPrompt.cacheMetrics.anchorHash}</span>
                            )}
                            <span className="whitespace-nowrap">stride {assembledPrompt.cacheMetrics.strideBlockSize ?? 8}t</span>
                            {(assembledPrompt.cacheMetrics.evictedBlockCount ?? 0) > 0 && (
                              <span className="whitespace-nowrap">
                                {assembledPrompt.cacheMetrics.evictedMessages ?? 0} evicted ({assembledPrompt.cacheMetrics.evictedBlockCount} blk)
                              </span>
                            )}
                            {assembledPrompt.cacheMetrics.turnsUntilNextEviction !== undefined && (
                              <span className="whitespace-nowrap">~{assembledPrompt.cacheMetrics.turnsUntilNextEviction}t headroom</span>
                            )}
                            {assembledPrompt.cacheMetrics.prefixMatchedTokens !== undefined && (
                              <span className="whitespace-nowrap text-emerald-400/90">
                                {assembledPrompt.cacheMetrics.prefixMatchedTokens} tok reused
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    <div className="space-y-1.5">
                      {assembledPrompt.sections.map((sec, idx) => (
                        <details
                          key={idx}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2"
                        >
                          <summary className="cursor-pointer flex items-center justify-between gap-2 font-medium text-[var(--text-primary)]">
                            <span className="truncate">{sec.label}</span>
                            <span className="flex items-center gap-2 shrink-0">
                              {sec.cacheTier && (
                                <span
                                  className={`font-mono text-[9px] uppercase tracking-wider ${
                                    sec.cacheTier === 'static'
                                      ? 'text-emerald-400/90'
                                      : sec.cacheTier === 'anchor'
                                        ? 'text-sky-400/90'
                                        : 'text-amber-400/80'
                                  }`}
                                >
                                  {sec.cacheTier}
                                </span>
                              )}
                              <span className="font-mono-tabular text-[11px] text-[var(--accent)]">
                                {sec.tokens} tok
                              </span>
                            </span>
                          </summary>
                          <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-[var(--text-secondary)]">
                            {sec.content}
                          </pre>
                        </details>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              {sidebarTab === 'memory' && settings.showMemoryTab !== false && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
                      <div>
                        <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                          <BrainCircuit className="w-4 h-4 text-[var(--accent)]" />
                          <span>Chat Memory &amp; Author&apos;s Note</span>
                        </h2>
                        <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                          {getThreadDisplayName(thread, allCharacters)} · {thread.messages.length} msgs · ~
                          {estimateTokens(thread.memorySummary ?? '')} summary tok
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {thread.previousMemorySummary !== undefined && (
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateThread(thread.id, (t) => ({
                                ...t,
                                memorySummary: t.previousMemorySummary ?? '',
                                previousMemorySummary: undefined,
                                updatedAt: Date.now(),
                              }))
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
                          >
                            <Undo2 className="w-3 h-3" />
                            Undo
                          </button>
                        )}
                        {(thread.memorySummary ?? '').trim().length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateThread(thread.id, (t) => ({
                                ...t,
                                previousMemorySummary: t.memorySummary ?? '',
                                memorySummary: '',
                                updatedAt: Date.now(),
                              }))
                            }
                            className="rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--danger)] hover:border-[var(--danger)]/50 transition-colors"
                          >
                            Clear
                          </button>
                        )}
                        {onSummarizeThread && (
                          <button
                            type="button"
                            disabled={isSummarizing || thread.messages.length < 2}
                            onClick={() => onSummarizeThread(thread.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-45 transition-colors"
                          >
                            <BrainCircuit className="w-3.5 h-3.5" />
                            {isSummarizing ? 'Summarizing...' : 'Auto-Summarize'}
                          </button>
                        )}
                      </div>
                    </div>

                    {onUpdateSettings && (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                        <label htmlFor="auto-summarize-every">
                          Auto-summarize every N turns (0 = off)
                        </label>
                        <input
                          id="auto-summarize-every"
                          type="number"
                          min={0}
                          max={200}
                          value={settings.autoSummarizeEvery ?? 0}
                          onChange={(e) =>
                            onUpdateSettings({
                              autoSummarizeEvery: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-16 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono-tabular text-[var(--text-primary)]"
                        />
                      </div>
                    )}

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label
                          htmlFor="sidebar-memory-summary"
                          className="text-[11px] font-medium text-[var(--text-secondary)]"
                        >
                          Rolling Memory Summary
                        </label>
                        <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                          ~{estimateTokens(thread.memorySummary ?? '')} tok
                        </span>
                      </div>
                      <textarea
                        id="sidebar-memory-summary"
                        rows={6}
                        value={thread.memorySummary ?? ''}
                        onChange={(e) =>
                          onUpdateThread(thread.id, (t) => ({
                            ...t,
                            memorySummary: e.target.value,
                            updatedAt: Date.now(),
                          }))
                        }
                        placeholder="Key facts, promises, locations, and current state from earlier turns..."
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 text-xs leading-relaxed text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label
                          htmlFor="sidebar-authors-note"
                          className="text-[11px] font-medium text-[var(--text-secondary)]"
                        >
                          Chat Author&apos;s Note Override
                        </label>
                        <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                          ~{estimateTokens(thread.authorNoteOverride ?? '')} tok
                        </span>
                      </div>
                      <textarea
                        id="sidebar-authors-note"
                        rows={3}
                        value={thread.authorNoteOverride ?? ''}
                        onChange={(e) =>
                          onUpdateThread(thread.id, (t) => ({
                            ...t,
                            authorNoteOverride: e.target.value,
                            updatedAt: Date.now(),
                          }))
                        }
                        placeholder="Overrides the global preset Author's Note for this chat only..."
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 text-xs leading-relaxed text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Scene / State Tracker Card */}
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
                    <div className="flex items-center justify-between px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => setTrackerOpen((v) => !v)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]"
                      >
                        {trackerOpen ? (
                          <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        )}
                        Scene / State Tracker ({thread.stateTracker?.length ?? 0})
                      </button>
                      <div className="flex items-center gap-2">
                        {onAiUpdateStateTracker && (
                          <button
                            type="button"
                            disabled={trackerBusy || thread.messages.length < 1}
                            onClick={() => {
                              setTrackerBusy(true);
                              void onAiUpdateStateTracker(thread.id).finally(() =>
                                setTrackerBusy(false)
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px] font-medium text-[var(--accent)] hover:border-[var(--accent)] disabled:opacity-40"
                          >
                            <Sparkles className="w-3 h-3" />
                            {trackerBusy ? 'Updating...' : 'AI Update'}
                          </button>
                        )}
                        {(onSendOocMessage || onSendSideChat) && (
                          <button
                            type="button"
                            onClick={() => {
                              setSidebarOpen(false);
                              setOocMode(true);
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-indigo-400/35 bg-[var(--bg-input)] px-2 py-1 text-[11px] font-medium text-indigo-300 hover:border-indigo-400/70"
                          >
                            <EyeOff className="w-3 h-3" />
                            OOC Mode
                          </button>
                        )}
                      </div>
                    </div>
                    {trackerOpen && (
                      <div className="border-t border-[var(--border-subtle)] p-4 space-y-2.5">
                        {(thread.stateTracker ?? []).map((entry, idx) => (
                          <div key={`${entry.key}-${idx}`} className="flex items-center gap-2">
                            <input
                              type="text"
                              value={entry.key}
                              aria-label="Tracker key"
                              onChange={(e) => {
                                const val = e.target.value;
                                onUpdateThread(thread.id, (t) => {
                                  const next = [...(t.stateTracker ?? [])];
                                  next[idx] = { ...next[idx], key: val };
                                  return { ...t, stateTracker: next, updatedAt: Date.now() };
                                });
                              }}
                              className="w-32 shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-medium text-[var(--accent)]"
                            />
                            <input
                              type="text"
                              value={entry.value}
                              aria-label="Tracker value"
                              onChange={(e) => {
                                const val = e.target.value;
                                onUpdateThread(thread.id, (t) => {
                                  const next = [...(t.stateTracker ?? [])];
                                  next[idx] = { ...next[idx], value: val };
                                  return { ...t, stateTracker: next, updatedAt: Date.now() };
                                });
                              }}
                              className="flex-1 min-w-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs text-[var(--text-primary)]"
                            />
                            <button
                              type="button"
                              aria-label={`Remove ${entry.key}`}
                              onClick={() =>
                                onUpdateThread(thread.id, (t) => ({
                                  ...t,
                                  stateTracker: (t.stateTracker ?? []).filter((_, i) => i !== idx),
                                  updatedAt: Date.now(),
                                }))
                              }
                              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--danger)]"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const k = trackerKeyDraft.trim();
                            const v = trackerValDraft.trim();
                            if (!k || !v) return;
                            onUpdateThread(thread.id, (t) => ({
                              ...t,
                              stateTracker: [...(t.stateTracker ?? []), { key: k, value: v }],
                              updatedAt: Date.now(),
                            }));
                            setTrackerKeyDraft('');
                            setTrackerValDraft('');
                          }}
                          className="flex items-center gap-2 pt-1"
                        >
                          <input
                            type="text"
                            value={trackerKeyDraft}
                            onChange={(e) => setTrackerKeyDraft(e.target.value)}
                            placeholder="Key (e.g. Location)"
                            className="w-32 shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)]"
                          />
                          <input
                            type="text"
                            value={trackerValDraft}
                            onChange={(e) => setTrackerValDraft(e.target.value)}
                            placeholder="Value (e.g. Harbor dock)"
                            className="flex-1 min-w-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)]"
                          />
                          <button
                            type="submit"
                            className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                          >
                            Add
                          </button>
                        </form>
                      </div>
                    )}
                  </div>

                  {/* Scene Digests & Smart Recall Card (Phase 3) */}
                  <div
                    data-testid="scene-digests-panel"
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => setDigestsOpen((v) => !v)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]"
                      >
                        {digestsOpen ? (
                          <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        )}
                        <span className="inline-flex items-center gap-1.5">
                          <span>Scene Digests &amp; Recall ({digestBytes.count})</span>
                          <BetaLabel title="Experimental in-house BM25 + Int8 vector memory recall." />
                        </span>
                      </button>
                      <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                        {digestBytes.vectorBytes > 0
                          ? `${digestBytes.vectorBytes} B Int8 vecs`
                          : 'Int8 ready'}
                      </span>
                    </div>

                    {digestsOpen && (
                      <div className="border-t border-[var(--border-subtle)] p-4 space-y-3">
                        {/* Mode selector & compact budget */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5">
                            {(
                              [
                                ['off', 'Off'],
                                ['bm25', 'BM25'],
                                ['hybrid', 'Hybrid · Int8'],
                              ] as Array<[MemoryRecallMode, string]>
                            ).map(([val, label]) => (
                              <button
                                key={val}
                                type="button"
                                data-testid={`recall-mode-${val}`}
                                aria-pressed={recallMode === val}
                                onClick={() => onUpdateSettings?.({ memoryRecallMode: val })}
                                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                                  recallMode === val
                                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                          {onUpdateSettings && (
                            <div className="flex items-center gap-2 text-[10px] text-[var(--text-muted)]">
                              <label className="inline-flex items-center gap-1">
                                <span>Top</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={12}
                                  aria-label="Recall top K"
                                  value={recallTopK}
                                  onChange={(e) =>
                                    onUpdateSettings({
                                      memoryRecallTopK: Math.max(1, Math.min(12, Number(e.target.value) || 4)),
                                    })
                                  }
                                  className="w-11 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1.5 py-0.5 text-[11px] font-mono-tabular text-[var(--text-primary)]"
                                />
                              </label>
                              <label className="inline-flex items-center gap-1">
                                <span>Budget</span>
                                <input
                                  type="number"
                                  min={48}
                                  max={2048}
                                  step={32}
                                  aria-label="Recall token budget"
                                  value={recallBudget}
                                  onChange={(e) =>
                                    onUpdateSettings({
                                      memoryRecallBudget: Math.max(48, Math.min(2048, Number(e.target.value) || 320)),
                                    })
                                  }
                                  className="w-16 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1.5 py-0.5 text-[11px] font-mono-tabular text-[var(--text-primary)]"
                                />
                              </label>
                            </div>
                          )}
                        </div>

                        {recallMode !== 'off' && onUpdateSettings && (
                          <Suspense fallback={null}>
                            <NeuralRecallPanel
                              digests={thread.sceneDigests ?? []}
                              neuralSettings={settings.neuralEmbeddings}
                              backendConfig={backendConfig}
                              secrets={secrets}
                              onUpdateNeuralSettings={(next) =>
                                onUpdateSettings({ neuralEmbeddings: next })
                              }
                              onReplaceDigests={(nextDigests) =>
                                onUpdateThread(thread.id, (t) => ({
                                  ...t,
                                  sceneDigests: nextDigests,
                                  updatedAt: Date.now(),
                                }))
                              }
                              onNotify={onNotify}
                            />
                          </Suspense>
                        )}

                        {/* Build digest actions */}
                        <div className="flex flex-wrap items-center gap-2">
                          {onBuildSceneDigest && (
                            <>
                              <button
                                type="button"
                                data-testid="build-local-digest-btn"
                                disabled={!nextLocalDigestRange || digestBusy}
                                onClick={() => void onBuildSceneDigest(thread.id, 'local')}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-40 transition-colors"
                              >
                                <Plus className="w-3 h-3 text-[var(--accent)]" />
                                {nextLocalDigestRange
                                  ? `Local Digest (#${nextLocalDigestRange.start}–#${nextLocalDigestRange.end})`
                                  : thread.messages.length < 2
                                    ? 'Need 2+ messages'
                                    : 'All turns digested'}
                              </button>
                              <button
                                type="button"
                                data-testid="build-ai-digest-btn"
                                disabled={!nextLocalDigestRange || digestBusy || isSummarizing}
                                onClick={() => {
                                  setDigestBusy(true);
                                  void Promise.resolve(onBuildSceneDigest(thread.id, 'ai')).finally(() =>
                                    setDigestBusy(false)
                                  );
                                }}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--accent)] hover:border-[var(--accent)] disabled:opacity-40 transition-colors"
                              >
                                <Sparkles className="w-3 h-3" />
                                {digestBusy ? 'Compressing...' : 'AI Digest'}
                              </button>
                            </>
                          )}
                          {(thread.sceneDigests?.length ?? 0) > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateThread(thread.id, (t) => ({
                                  ...t,
                                  sceneDigests: [],
                                  updatedAt: Date.now(),
                                }))
                              }
                              className="ml-auto text-[11px] text-[var(--text-muted)] hover:text-[var(--danger)] transition-colors"
                            >
                              Clear all
                            </button>
                          )}
                        </div>

                        {/* Live recall test input */}
                        {recallMode !== 'off' && (
                          <div className="space-y-2">
                            <div className="relative">
                              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                type="text"
                                data-testid="recall-test-query"
                                value={recallQueryDraft}
                                onChange={(e) => setRecallQueryDraft(e.target.value)}
                                placeholder="Test recall query (e.g. lantern, charter, bridge)..."
                                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-8 pr-3 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                              />
                            </div>
                            {recallPreview && (recallQueryDraft.trim() || recallPreview.items.length > 0) && (
                              <div
                                data-testid="recall-preview-results"
                                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)]/60 p-2.5 space-y-1.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] text-[var(--text-muted)] font-mono-tabular">
                                  <span>
                                    {recallPreview.items.length} hit{recallPreview.items.length === 1 ? '' : 's'} · {recallPreview.candidateCount} indexed
                                    {recallPreview.slabStats
                                      ? ` · ${((recallPreview.slabStats.vectorArenaBytes + recallPreview.slabStats.simhashBytes) / 1024).toFixed(1)} KB slab`
                                      : ''}
                                  </span>
                                  <span>~{recallPreview.totalTokens} tok</span>
                                </div>
                                {recallPreview.slabStats && (
                                  <div
                                    data-testid="recall-slab-stats"
                                    className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono-tabular text-[var(--text-muted)] pb-1.5 border-b border-[var(--border-subtle)]"
                                  >
                                    <span>{recallPreview.slabStats.entityCount} entities</span>
                                    <span aria-hidden="true">·</span>
                                    <span>{recallPreview.slabStats.pprActivatedDocs} PPR linked</span>
                                    {recallPreview.slabStats.simhashScreened > 0 && (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span>{recallPreview.slabStats.simhashScreened} SimHash pruned</span>
                                      </>
                                    )}
                                  </div>
                                )}
                                {recallPreview.items.length === 0 ? (
                                  <p className="text-[11px] text-[var(--text-muted)]">
                                    No earlier scenes matched that query.
                                  </p>
                                ) : (
                                  recallPreview.items.map((hit) => (
                                    <div
                                      key={hit.id}
                                      className="pt-1.5 first:pt-0 border-t first:border-t-0 border-[var(--border-subtle)] space-y-0.5"
                                    >
                                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[10px]">
                                        <span className="font-medium text-[var(--accent)] truncate">
                                          {hit.title}
                                          {hit.pinned ? ' · pinned' : ''}
                                        </span>
                                        <span className="font-mono-tabular text-[var(--text-muted)] shrink-0">
                                          RRF {(hit.rrfScore ?? hit.score).toFixed(3)} · BM25+ {hit.bm25Score.toFixed(2)}
                                          {recallMode === 'hybrid'
                                            ? ` · Vec ${hit.vectorScore.toFixed(2)} · PPR ${(hit.graphScore ?? 0).toFixed(2)}`
                                            : ''}
                                          {hit.actrScore !== undefined ? ` · ACT-R ${hit.actrScore.toFixed(2)}` : ''}
                                          {(hit.mmrPenalty ?? 0) > 0.01 ? ` · MMR -${hit.mmrPenalty!.toFixed(2)}` : ''}
                                        </span>
                                      </div>
                                      <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2">
                                        {hit.text}
                                      </p>
                                    </div>
                                  ))
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Stored Scene Digests */}
                        {(thread.sceneDigests?.length ?? 0) === 0 ? (
                          <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                            Build compact Scene Digests from older turns to recall promises, items, and plot beats with BM25 + 128-byte Int8 vectors without breaking your KV-cache prefix.
                          </p>
                        ) : (
                          <div className="space-y-2">
                            {(thread.sceneDigests ?? []).map((digest: SceneDigest) => (
                              <div
                                key={digest.id}
                                data-testid="scene-digest-card"
                                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-medium text-[var(--text-primary)] truncate">
                                    {digest.title || `Turns #${digest.rangeStart}–#${digest.rangeEnd}`}
                                  </span>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      aria-label={digest.pinned ? 'Unpin digest' : 'Pin digest'}
                                      onClick={() =>
                                        onUpdateThread(thread.id, (t) => ({
                                          ...t,
                                          sceneDigests: (t.sceneDigests ?? []).map((d) =>
                                            d.id === digest.id ? { ...d, pinned: !d.pinned } : d
                                          ),
                                          updatedAt: Date.now(),
                                        }))
                                      }
                                      className={`p-1 rounded transition-colors ${
                                        digest.pinned
                                          ? 'text-[var(--accent)]'
                                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                      }`}
                                    >
                                      <Pin className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      aria-label="Delete digest"
                                      onClick={() =>
                                        onUpdateThread(thread.id, (t) => ({
                                          ...t,
                                          sceneDigests: (t.sceneDigests ?? []).filter((d) => d.id !== digest.id),
                                          updatedAt: Date.now(),
                                        }))
                                      }
                                      className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--danger)] transition-colors"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                </div>
                                <textarea
                                  rows={2}
                                  aria-label={`Scene digest ${digest.rangeStart}-${digest.rangeEnd}`}
                                  value={digest.text}
                                  onChange={(e) => {
                                    const nextText = e.target.value;
                                    onUpdateThread(thread.id, (t) => ({
                                      ...t,
                                      sceneDigests: (t.sceneDigests ?? []).map((d) =>
                                        d.id === digest.id ? { ...d, text: nextText } : d
                                      ),
                                      updatedAt: Date.now(),
                                    }));
                                    void import('../core/memoryRecall').then(
                                      ({
                                        computeInt8Embedding,
                                        encodeDigestVector,
                                        extractSalientKeywords,
                                      }) => {
                                        const nextKeywords = extractSalientKeywords(nextText, 6);
                                        const nextVec = encodeDigestVector(
                                          computeInt8Embedding(`${nextKeywords.join(' ')} ${nextText}`)
                                        );
                                        onUpdateThread(thread.id, (t) => ({
                                          ...t,
                                          sceneDigests: (t.sceneDigests ?? []).map((d) =>
                                            d.id === digest.id && d.text === nextText
                                              ? { ...d, keywords: nextKeywords, vec: nextVec }
                                              : d
                                          ),
                                          updatedAt: Date.now(),
                                        }));
                                      }
                                    );
                                  }}
                                  className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] leading-relaxed text-[var(--text-secondary)] focus:border-[var(--accent)] focus:outline-none"
                                />
                                {digest.keywords.length > 0 && (
                                  <div className="text-[10px] font-mono text-[var(--text-muted)] truncate">
                                    keys: {digest.keywords.join(', ')}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {sidebarTab === 'tree' && settings.showChatTreeTab !== false && (
                <Suspense fallback={null}>
                  <ChatTreeCanvas
                    activeThread={thread}
                    activeCharacter={character}
                    allThreads={allThreads}
                    allCharacters={allCharacters}
                    avatarShape={settings.avatarShape}
                    forbidExternalMedia={settings.forbidExternalMedia}
                    onSelectThread={(targetId) => onSelectThread(targetId)}
                    onJumpToMessage={(msgId, swipeIdx, targetThreadId) => {
                      const tid = targetThreadId ?? thread.id;
                      if (onJumpToThreadMessage) {
                        onJumpToThreadMessage(tid, msgId, swipeIdx);
                      } else if (tid !== thread.id) {
                        onSelectThread(tid);
                      }
                      setSidebarOpen(false);
                      if (tid === thread.id) {
                        ensureMessageVisible(msgId);
                      } else {
                        setPendingScrollMsgId(msgId);
                      }
                    }}
                    onRespawnThread={onRespawnCheckpoint}
                  />
                </Suspense>
              )}
            </div>
          </div>
        </aside>
      )}

      {/* Change Persona Modal */}
      {personaModalOpen && (
        <Suspense fallback={null}>
          <ChangePersonaModal
            characterName={character.name}
            persona={persona}
            personas={personas}
            personaFilter={personaFilter}
            onPersonaFilterChange={setPersonaFilter}
            settings={settings}
            onSelectPersona={onSelectPersona}
            onClose={() => setPersonaModalOpen(false)}
          />
        </Suspense>
      )}

      {/* Manage Chats Modal (for this character) */}
      {chatsModalOpen && (
        <Suspense fallback={null}>
          <ManageChatsModal
            character={character}
            allCharacters={allCharacters}
            thread={thread}
            characterThreads={characterThreads}
            macroCtx={macroCtx}
            chatsFilter={chatsFilter}
            onChatsFilterChange={setChatsFilter}
            newChatName={newChatName}
            onNewChatNameChange={setNewChatName}
            exportChatMenuOpen={exportChatMenuOpen}
            onToggleExportChatMenu={() => setExportChatMenuOpen((v) => !v)}
            onCloseExportChatMenu={() => setExportChatMenuOpen(false)}
            confirmDeleteChatId={confirmDeleteChatId}
            onConfirmDeleteChatIdChange={setConfirmDeleteChatId}
            jsonlInputRef={jsonlInputRef}
            hasImportJsonl={Boolean(onImportJsonl)}
            onImportJsonlFiles={handleImportJsonlFiles}
            onCreateNewChat={onCreateNewChat}
            onSelectThread={onSelectThread}
            onDeleteThread={onDeleteThread}
            onExportJsonl={handleExportJsonl}
            onExportMarkdown={handleExportMarkdown}
            onExportHtml={handleExportHtml}
            onExportAllChatsBundle={handleExportAllChatsBundle}
            onEnsureMessageVisible={ensureMessageVisible}
            onRespawnCheckpoint={onRespawnCheckpoint}
            onClose={() => {
              setChatsModalOpen(false);
              setConfirmDeleteChatId(null);
            }}
          />
        </Suspense>
      )}
      {/* Full-Screen Field Editor Modal for Sidebar */}
      {expandedField && (
        <Suspense fallback={null}>
          <RichTextEditorModal
            title={expandedField.title}
            initialValue={
              expandedField.key === 'alt_greeting'
                ? character.alternate_greetings[expandedField.index] ?? ''
                : character[expandedField.key] ?? ''
            }
            placeholder={expandedField.placeholder}
            monospace={'monospace' in expandedField ? expandedField.monospace : false}
            forbidExternalMedia={settings.forbidExternalMedia}
            onSave={(nextVal) => {
              if (expandedField.key === 'alt_greeting') {
                const next = [...baseCard.alternate_greetings];
                next[expandedField.index] = nextVal;
                onUpdateCharacter({
                  ...baseCard,
                  alternate_greetings: next,
                  updatedAt: Date.now(),
                });
              } else if (
                expandedField.key !== 'first_mes' &&
                expandedField.key !== 'creator_notes'
              ) {
                updateCharField(expandedField.key, nextVal);
              } else {
                onUpdateCharacter({
                  ...baseCard,
                  [expandedField.key]: nextVal,
                  updatedAt: Date.now(),
                });
              }
              setExpandedField(null);
            }}
            onClose={() => setExpandedField(null)}
          />
        </Suspense>
      )}

      {zoomedImage && (
        <ImageLightboxModal
          src={zoomedImage.src}
          alt={zoomedImage.alt}
          forbidExternalMedia={settings.forbidExternalMedia}
          onClose={() => setZoomedImage(null)}
        />
      )}

      {roomEditorOpen && thread.isGroup && onUpdateRoom && (
        <Suspense fallback={null}>
          <RoomEditorModal
            mode="edit"
            characters={allCharacters}
            avatarShape={settings.avatarShape}
            forbidExternalMedia={settings.forbidExternalMedia}
            initialName={thread.branchName}
            initialMemberIds={thread.groupMemberIds ?? []}
            initialStrategy={thread.groupStrategy ?? 'natural'}
            initialMutedIds={thread.groupMutedIds ?? []}
            initialWeights={thread.groupWeights ?? {}}
            initialForcedNextSpeakerId={thread.groupForcedNextSpeakerId ?? ''}
            onSave={(params) => {
              onUpdateRoom(thread.id, params);
              setRoomEditorOpen(false);
            }}
            onClose={() => setRoomEditorOpen(false)}
          />
        </Suspense>
      )}
      {exportPromptFormat && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Export character options"
          onClick={() => setExportPromptFormat(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="stable-modal-panel w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4"
          >
            <div className="space-y-1.5">
              <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Export {exportPromptFormat.toUpperCase()} Card
              </h3>
              <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                {linkedAndChatBooksForExport.length > 0
                  ? `Bundle ${linkedAndChatBooksForExport.length} linked/chat lorebook${linkedAndChatBooksForExport.length === 1 ? '' : 's'} into the exported card, or export the character card only?`
                  : 'Choose whether to include your chat-only edits in this export.'}
              </p>
            </div>
            {overriddenKeys.length > 0 && (
              <label className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <SegmentedToggle
                  ariaLabel="Include chat edits"
                  checked={exportIncludeOverrides}
                  onChange={setExportIncludeOverrides}
                />
                <span>Include chat edits ({overriddenKeys.length})</span>
              </label>
            )}
            {exportPromptFormat === 'json' && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-[var(--text-muted)] shrink-0">Spec:</span>
                <button
                  type="button"
                  onClick={() => setExportJsonVersion('v3')}
                  className={`flex-1 rounded-lg border px-2.5 py-1.5 font-medium transition-colors ${
                    exportJsonVersion === 'v3'
                      ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                  }`}
                >
                  CCv3 (Modern)
                </button>
                <button
                  type="button"
                  onClick={() => setExportJsonVersion('v2')}
                  className={`flex-1 rounded-lg border px-2.5 py-1.5 font-medium transition-colors ${
                    exportJsonVersion === 'v2'
                      ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                  }`}
                >
                  CCv2 (Legacy)
                </button>
              </div>
            )}
            <div className="flex flex-col gap-2">
              {linkedAndChatBooksForExport.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const fmt = exportPromptFormat;
                    setExportPromptFormat(null);
                    if (fmt === 'png') void executeExportPng(true, exportIncludeOverrides);
                    else if (fmt === 'stbl') void executeExportStbl(true, exportIncludeOverrides);
                    else executeExportJson(true, exportIncludeOverrides, exportJsonVersion);
                  }}
                  className="w-full rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                >
                  Include Lorebooks
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const fmt = exportPromptFormat;
                  setExportPromptFormat(null);
                  if (fmt === 'png') void executeExportPng(false, exportIncludeOverrides);
                  else if (fmt === 'stbl') void executeExportStbl(false, exportIncludeOverrides);
                  else executeExportJson(false, exportIncludeOverrides, exportJsonVersion);
                }}
                className={`w-full rounded-lg px-3.5 py-2 text-xs font-semibold ${
                  linkedAndChatBooksForExport.length > 0
                    ? 'border border-[var(--border-strong)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:border-[var(--accent)] font-medium'
                    : 'bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]'
                }`}
              >
                {linkedAndChatBooksForExport.length > 0 ? 'Character Only' : `Export ${exportPromptFormat.toUpperCase()}`}
              </button>
              <button
                type="button"
                onClick={() => setExportPromptFormat(null)}
                className="w-full rounded-lg px-3.5 py-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Side-by-Side Swipe Compare Modal */}
      {compareSwipeMsg && (
        <Suspense fallback={null}>
          <CompareSwipesModal
            message={compareSwipeMsg}
            compareOtherIdx={compareOtherIdx}
            onCompareOtherIdxChange={setCompareOtherIdx}
            macroCtx={macroCtx}
            settings={settings}
            onImageClick={handleZoomImageUrl}
            onClose={() => setCompareSwipeMsg(null)}
          />
        </Suspense>
      )}



      {/* Draft Lorebook Entry Modal */}
      {draftLoreSource !== null && onSaveDraftLore && (
        <Suspense fallback={null}>
          <DraftLoreModal
            sourceText={draftLoreSource}
            characterName={character.name}
            standaloneBooks={standaloneBooks}
            onAiDraft={onAiDraftLore}
            onSave={(target, entry) => {
              onSaveDraftLore(target, entry);
              setDraftLoreSource(null);
            }}
            onClose={() => setDraftLoreSource(null)}
          />
        </Suspense>
      )}
      {cardGalleryOpen && (
        <Suspense fallback={null}>
          <CardGalleryModal
            character={character}
            forbidExternalMedia={settings.forbidExternalMedia}
            onClose={() => setCardGalleryOpen(false)}
          />
        </Suspense>
      )}
      {scratchpadOpen && settings.showExtrasScratchpad && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Scratchpad"
          className="fixed inset-0 z-50 flex flex-col bg-black/75 backdrop-blur-sm p-2 sm:p-4"
        >
          <div className="mx-auto flex h-full w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-app)] shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-header)] px-4 py-2.5 shrink-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <PenTool className="w-4 h-4 text-[var(--accent)]" />
                <span>Scratchpad</span>
                <BetaLabel title="Experimental infinite canvas scratchpad." />
              </div>
              <button
                type="button"
                onClick={() => setScratchpadOpen(false)}
                aria-label="Close scratchpad"
                className="inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] min-w-[36px] min-h-[36px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-3">
              <Suspense
                fallback={
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center text-xs text-[var(--text-muted)]">
                    Loading scratchpad canvas...
                  </div>
                }
              >
                <ExtrasWhiteboard onNotify={onNotify} />
              </Suspense>
            </div>
          </div>
        </div>
      )}
      {scriptLibraryOpen && (
        <Suspense fallback={null}>
          <ScriptLibraryModal
            open={scriptLibraryOpen}
            items={settings.quickReplies ?? []}
            showQuickRepliesBar={Boolean(settings.showQuickRepliesBar)}
            onClose={() => setScriptLibraryOpen(false)}
            onUpdateItems={(nextItems) => onUpdateSettings?.({ quickReplies: nextItems })}
            onToggleBar={(show) => onUpdateSettings?.({ showQuickRepliesBar: show })}
            onRunScript={(cmd, autoSend) => {
              if (cmd.trim().startsWith('/') && parseStScript(cmd)) {
                void runStScriptCommand(cmd);
              } else if (autoSend) {
                onSendMessage(cmd);
              } else {
                composerHandleRef.current?.setText(cmd);
                composerHandleRef.current?.focus();
              }
            }}
            onNotify={onNotify}
          />
        </Suspense>
      )}
      {askModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-4 shadow-2xl space-y-3">
            <div className="text-xs font-semibold text-[var(--text-primary)]">{askModal.prompt}</div>
            <input
              type="text"
              autoFocus
              value={askInput}
              onChange={(e) => setAskInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const res = askModal.resolve;
                  setAskModal(null);
                  res(askInput);
                } else if (e.key === 'Escape') {
                  const res = askModal.resolve;
                  setAskModal(null);
                  res(null);
                }
              }}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-primary)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const res = askModal.resolve;
                  setAskModal(null);
                  res(null);
                }}
                className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const res = askModal.resolve;
                  setAskModal(null);
                  res(askInput);
                }}
                className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--bg-primary)]"
              >
                Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
