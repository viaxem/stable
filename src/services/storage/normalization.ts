import type {
  AvatarPlacement,
  AvatarShape,
  BackendConfig,
  CharacterBook,
  CharacterCard,
  CharacterViewMode,
  ChatThread,
  GlobalLoreSettings,
  ImportTagMode,
  MediaCompressionPreset,
  MemoryRecallMode,
  OptimizationTier,
  SamplingPreset,
  SecretEntry,
  SyncTombstones,
  ThemeId,
  ThreadSummary,
  UserPersona,
  UserSettings,
} from '../../types/sable';
import {
  DEFAULT_BACKEND_CONFIG,
  DEFAULT_CHARACTERS,
  DEFAULT_CONTEXT_TEMPLATE,
  DEFAULT_GLOBAL_BOOK,
  DEFAULT_GLOBAL_LORE_SETTINGS,
  DEFAULT_PERSONAS,
  DEFAULT_PRESETS,
  DEFAULT_PROMPT_MANAGER,
  DEFAULT_REASONING_CONFIG,
  DEFAULT_STANDALONE_BOOKS,
  buildInitialThreads,
} from '../../core/seedData';
import { cloneSafeStringRecord, stripPrototypeKeys } from '../../core/coreUtils';
import { stripSecretsFromPayload } from '../../core/stblLite';
import { isValidFontRef, sanitizeFontFamilyName } from '../../core/fonts';
import { isSafeRegexPattern } from '../../core/prose';
import {
  DEFAULT_RECALL_BUDGET,
  DEFAULT_RECALL_TOP_K,
  normalizeMemoryRecallMode,
  sanitizeSceneDigests,
} from '../../core/recallLite';
import { normalizeChatWindowSize } from '../../core/chatWindow';
import { DEFAULT_TACK_ROOM_SETTINGS, sanitizeTackRoomSettings } from '../../core/tackRoom';
import { sanitizeForgeWidgets } from '../../core/forge';
import { sanitizeDiceRollRecord, type DiceRollRecord } from '../../core/diceEngine';
import { sanitizeAdditionalParamsJson } from '../../core/providerUtils';
import { notifyStorageError } from './shared';
import {
  DEFAULT_CUSTOM_CSS,
  DEFAULT_USER_SETTINGS,
  STORAGE_KEY,
  THEME_OPTIONS,
  type SableStoreState,
} from './themes';
import { sanitizeCustomCssForPrivacy, stripStyleBreakout } from './cssPrivacy';
import {
  normalizeAvatarBorderStyle,
  normalizeAvatarFitMode,
  normalizeExperienceConfig,
  normalizeExperiencePresetId,
  normalizeSavedExperiences,
} from '../../core/experiences';
import { normalizeShellId, normalizeShellPrefs } from '../../core/shells';

export function createInitialState(): SableStoreState {
  const defaultPersonaId = DEFAULT_PERSONAS[0]?.id ?? '';
  const threads = buildInitialThreads(DEFAULT_CHARACTERS, defaultPersonaId);
  const initialTags = Array.from(
    new Set(
      DEFAULT_CHARACTERS.flatMap((c) => c.tags)
        .map((t) => t.trim())
        .filter(Boolean)
    )
  );
  return {
    characters: DEFAULT_CHARACTERS,
    managedTags: initialTags,
    personas: DEFAULT_PERSONAS,
    personaGroups: [],
    defaultPersonaId,
    presets: DEFAULT_PRESETS,
    threads,
    globalBook: DEFAULT_GLOBAL_BOOK,
    standaloneBooks: DEFAULT_STANDALONE_BOOKS.map((b) => ({
      ...b,
      entries: b.entries.map((e) => ({ ...e })),
    })),
    activeGlobalBookIds: DEFAULT_STANDALONE_BOOKS.map((b) => b.id as string),
    globalLoreSettings: { ...DEFAULT_GLOBAL_LORE_SETTINGS },
    secrets: [],
    backendConfig: DEFAULT_BACKEND_CONFIG,
    settings: DEFAULT_USER_SETTINGS,
    activeCharacterId: DEFAULT_CHARACTERS[0]?.id ?? '',
    activeThreadId: threads[0]?.id ?? '',
    activePersonaId: defaultPersonaId,
    activePresetId: DEFAULT_PRESETS[0].id,
  };
}

function normalizeAvatarShape(shape: unknown): AvatarShape {
  if (shape === 'none') return 'none';
  if (shape === 'rectangle' || shape === 'arch') return 'rectangle';
  return 'square';
}

function normalizeAvatarCornerRadius(rawRadius: unknown, legacyShape: unknown): number {
  const n = Number(rawRadius);
  if (typeof rawRadius === 'number' && Number.isFinite(n)) {
    return Math.max(0, Math.min(50, Math.round(n)));
  }
  switch (legacyShape) {
    case 'circle':
      return 50;
    case 'square':
      return 0;
    case 'squircle':
      return 30;
    case 'rectangle':
      return 12;
    case 'arch':
      return 28;
    case 'diamond':
    case 'hexagon':
    case 'octagon':
      return 18;
    case 'rounded':
    default:
      return 20;
  }
}

function sanitizeHexToken(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return undefined;
}

function normalizeThemeColorOverrides(
  raw: unknown
): Record<string, { primary?: string; secondary?: string; tertiary?: string; surface?: string; text?: string }> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = stripPrototypeKeys(raw as Record<string, unknown>);
  const out: Record<
    string,
    { primary?: string; secondary?: string; tertiary?: string; surface?: string; text?: string }
  > = {};
  for (const [themeKey, entry] of Object.entries(src)) {
    if (!/^[a-z0-9-]{1,48}$/i.test(themeKey)) continue;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    const clean: {
      primary?: string;
      secondary?: string;
      tertiary?: string;
      surface?: string;
      text?: string;
    } = {};
    const primary = sanitizeHexToken(obj.primary);
    const secondary = sanitizeHexToken(obj.secondary);
    const tertiary = sanitizeHexToken(obj.tertiary);
    const surface = sanitizeHexToken(obj.surface);
    const text = sanitizeHexToken(obj.text);
    if (primary) clean.primary = primary;
    if (secondary) clean.secondary = secondary;
    if (tertiary) clean.tertiary = tertiary;
    if (surface) clean.surface = surface;
    if (text) clean.text = text;
    if (Object.keys(clean).length > 0) {
      out[themeKey] = clean;
    }
  }
  return out;
}

const VALID_FORMAT_COLOR_KEYS = new Set([
  'proseColor',
  'quoteColor',
  'actionColor',
  'boldColor',
  'codeColor',
]);

function normalizeCustomFormatSwatches(
  raw: unknown
): Partial<Record<'proseColor' | 'quoteColor' | 'actionColor' | 'boldColor' | 'codeColor', string[]>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = stripPrototypeKeys(raw as Record<string, unknown>);
  const out: Partial<
    Record<'proseColor' | 'quoteColor' | 'actionColor' | 'boldColor' | 'codeColor', string[]>
  > = {};
  for (const [k, list] of Object.entries(src)) {
    if (!VALID_FORMAT_COLOR_KEYS.has(k) || !Array.isArray(list)) continue;
    const seen = new Set<string>();
    const cleanList: string[] = [];
    for (const item of list) {
      const hex = sanitizeHexToken(item);
      if (!hex || seen.has(hex)) continue;
      seen.add(hex);
      cleanList.push(hex);
      if (cleanList.length >= 12) break;
    }
    if (cleanList.length > 0) {
      out[k as 'proseColor' | 'quoteColor' | 'actionColor' | 'boldColor' | 'codeColor'] = cleanList;
    }
  }
  return out;
}

function normalizeAvatarPlacement(placement: unknown): AvatarPlacement {
  return placement === 'side' ? 'side' : 'above';
}

function normalizeCharacterViewMode(mode: unknown): CharacterViewMode {
  if (mode === 'gallery' || mode === 'compact') return mode;
  return 'default';
}

export function clampAvatarScale(scale: unknown): number {
  const n = Number(scale);
  if (!Number.isFinite(n)) return 100;
  if (n <= 0) return 0;
  return Math.max(10, Math.min(500, Math.round(n / 5) * 5));
}

export function normalizeImportTagMode(mode: unknown): ImportTagMode {
  if (mode === 'none' || mode === 'ask' || mode === 'all' || mode === 'existing') {
    return mode;
  }
  return 'ask';
}

function normalizeOptimizationTier(tier: unknown): OptimizationTier {
  if (tier === 'portable' || tier === 'balanced' || tier === 'ultra') {
    return tier;
  }
  return 'balanced';
}

function normalizeMediaCompressionPreset(preset: unknown): MediaCompressionPreset {
  if (
    preset === 'preserve' ||
    preset === 'balanced' ||
    preset === 'lightweight' ||
    preset === 'ultra_light'
  ) {
    return preset;
  }
  return 'preserve';
}

export function stripThreadSummaryFields(thread: ChatThread): ChatThread {
  if (
    thread._summaryOnly === undefined &&
    thread.messageCount === undefined &&
    thread.lastMessagePreview === undefined &&
    thread.lastSpeakerName === undefined &&
    thread._loadedStartPage === undefined &&
    thread._totalPageCount === undefined &&
    thread._unloadedEarlierCount === undefined
  ) {
    return thread;
  }
  const {
    _summaryOnly,
    messageCount,
    lastMessagePreview,
    lastSpeakerName,
    _loadedStartPage,
    _totalPageCount,
    _unloadedEarlierCount,
    ...clean
  } = thread;
  void _summaryOnly;
  void messageCount;
  void lastMessagePreview;
  void lastSpeakerName;
  void _loadedStartPage;
  void _totalPageCount;
  void _unloadedEarlierCount;
  return clean;
}

export function buildThreadSummary(
  thread: ChatThread,
  characters: Array<{ id: string; name: string }> = [],
  personas: Array<{ id: string; name: string }> = []
): ThreadSummary {
  if (thread._summaryOnly) {
    return {
      id: thread.id,
      characterId: thread.characterId,
      personaId: thread.personaId,
      branchName: thread.branchName,
      ...(thread.parentChatId ? { parentChatId: thread.parentChatId } : {}),
      ...(thread.forkedFromMessageId ? { forkedFromMessageId: thread.forkedFromMessageId } : {}),
      updatedAt: thread.updatedAt,
      ...(thread.isGroup ? { isGroup: true } : {}),
      ...(thread.groupMemberIds ? { groupMemberIds: thread.groupMemberIds } : {}),
      ...(thread.groupStrategy ? { groupStrategy: thread.groupStrategy } : {}),
      messageCount: thread.messageCount ?? 0,
      lastMessagePreview: thread.lastMessagePreview ?? '',
      lastSpeakerName: thread.lastSpeakerName ?? '',
      ...(thread.lorebookMode && thread.lorebookMode !== 'all'
        ? { lorebookMode: thread.lorebookMode }
        : {}),
    };
  }

  const msgs = Array.isArray(thread.messages) ? thread.messages : [];
  const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : undefined;
  let lastMessagePreview = '';
  let lastSpeakerName = '';
  if (lastMsg) {
    const rawText = (lastMsg.swipes?.[lastMsg.activeSwipeIndex] ?? '').replace(/\s+/g, ' ').trim();
    lastMessagePreview = rawText.length > 140 ? `${rawText.slice(0, 140)}…` : rawText;
    if (lastMsg.speakerName) {
      lastSpeakerName = lastMsg.speakerName;
    } else if (lastMsg.role === 'user') {
      lastSpeakerName = personas.find((p) => p.id === thread.personaId)?.name ?? 'You';
    } else if (lastMsg.role === 'assistant') {
      lastSpeakerName = characters.find((c) => c.id === thread.characterId)?.name ?? 'Character';
    }
  }

  return {
    id: thread.id,
    characterId: thread.characterId,
    personaId: thread.personaId,
    branchName: thread.branchName,
    ...(thread.parentChatId ? { parentChatId: thread.parentChatId } : {}),
    ...(thread.forkedFromMessageId ? { forkedFromMessageId: thread.forkedFromMessageId } : {}),
    updatedAt: thread.updatedAt,
    ...(thread.isGroup ? { isGroup: true } : {}),
    ...(thread.groupMemberIds ? { groupMemberIds: thread.groupMemberIds } : {}),
    ...(thread.groupStrategy ? { groupStrategy: thread.groupStrategy } : {}),
    messageCount: msgs.length,
    lastMessagePreview,
    lastSpeakerName,
    ...(thread.lorebookMode && thread.lorebookMode !== 'all'
      ? { lorebookMode: thread.lorebookMode }
      : {}),
  };
}

export function stubFromThreadSummary(summary: ThreadSummary): ChatThread {
  return {
    id: summary.id,
    characterId: summary.characterId,
    personaId: summary.personaId,
    branchName: summary.branchName,
    ...(summary.parentChatId ? { parentChatId: summary.parentChatId } : {}),
    ...(summary.forkedFromMessageId ? { forkedFromMessageId: summary.forkedFromMessageId } : {}),
    updatedAt: summary.updatedAt,
    ...(summary.isGroup ? { isGroup: true } : {}),
    ...(summary.groupMemberIds ? { groupMemberIds: summary.groupMemberIds } : {}),
    ...(summary.groupStrategy ? { groupStrategy: summary.groupStrategy } : {}),
    ...(summary.lorebookMode && summary.lorebookMode !== 'all'
      ? { lorebookMode: summary.lorebookMode }
      : {}),
    messages: [],
    _summaryOnly: true,
    messageCount: summary.messageCount,
    lastMessagePreview: summary.lastMessagePreview,
    lastSpeakerName: summary.lastSpeakerName,
  };
}

const VALID_THEME_IDS = new Set<ThemeId>(THEME_OPTIONS.map((t) => t.id));

function normalizeThemeId(theme: unknown): ThemeId {
  if (typeof theme === 'string' && VALID_THEME_IDS.has(theme as ThemeId)) {
    return theme as ThemeId;
  }
  return 'default-dark';
}

function normalizeTombstoneBucket(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, number> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 500) break;
    if (typeof k === 'string' && k && typeof v === 'number' && Number.isFinite(v) && v > 0) {
      out[k] = v;
      count += 1;
    }
  }
  return count > 0 ? out : undefined;
}

function normalizeSyncTombstones(raw: unknown): SyncTombstones | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const threads = normalizeTombstoneBucket(obj.threads);
  const characters = normalizeTombstoneBucket(obj.characters);
  const lorebooks = normalizeTombstoneBucket(obj.lorebooks);
  const personas = normalizeTombstoneBucket(obj.personas);
  const presets = normalizeTombstoneBucket(obj.presets);
  if (!threads && !characters && !lorebooks && !personas && !presets) return undefined;
  return {
    ...(threads ? { threads } : {}),
    ...(characters ? { characters } : {}),
    ...(lorebooks ? { lorebooks } : {}),
    ...(personas ? { personas } : {}),
    ...(presets ? { presets } : {}),
  };
}

export function normalizeLoadedStoreState(parsedInput: unknown): SableStoreState {
  const fallback = createInitialState();
  if (!parsedInput || typeof parsedInput !== 'object') {
    return fallback;
  }
  try {
    const parsed = stripPrototypeKeys(parsedInput) as Partial<SableStoreState>;
    const characters = Array.isArray(parsed.characters)
      ? parsed.characters
          .filter(
            (c): c is CharacterCard => Boolean(c && typeof c === 'object' && typeof c.id === 'string')
          )
          .map((c) => {
            let next = c;
            if (c.expressions !== undefined) {
              const cleanExpr =
                c.expressions && typeof c.expressions === 'object' && !Array.isArray(c.expressions)
                  ? cloneSafeStringRecord(c.expressions as Record<string, unknown>)
                  : undefined;
              next = cleanExpr && Object.keys(cleanExpr).length > 0
                ? { ...next, expressions: cleanExpr }
                : { ...next, expressions: undefined };
            }
            if (typeof c.stageBackdrop === 'string') {
              const trimmed = c.stageBackdrop.trim().slice(0, 512);
              next = trimmed ? { ...next, stageBackdrop: trimmed } : { ...next, stageBackdrop: undefined };
            }
            if (typeof c.kokoroVoice === 'string') {
              const trimmed = c.kokoroVoice.trim().slice(0, 64);
              next = trimmed ? { ...next, kokoroVoice: trimmed } : { ...next, kokoroVoice: undefined };
            }
            if (typeof c.piperVoice === 'string') {
              const trimmed = c.piperVoice.trim().slice(0, 80);
              next = trimmed ? { ...next, piperVoice: trimmed } : { ...next, piperVoice: undefined };
            }
            if (typeof c.chatterboxVoice === 'string') {
              const trimmed = c.chatterboxVoice.trim().slice(0, 64);
              next = trimmed ? { ...next, chatterboxVoice: trimmed } : { ...next, chatterboxVoice: undefined };
            }
            return next;
          })
      : fallback.characters;
    const personas = Array.isArray(parsed.personas)
      ? parsed.personas.filter(
          (p): p is UserPersona =>
            Boolean(p && typeof p === 'object' && typeof p.id === 'string')
        )
      : fallback.personas;
    const rawPresets = Array.isArray(parsed.presets)
      ? parsed.presets.filter(
          (p): p is SamplingPreset => Boolean(p && typeof p === 'object' && typeof p.id === 'string')
        )
      : [];
    const presets = rawPresets.length > 0 ? rawPresets : fallback.presets;
    const threads = Array.isArray(parsed.threads)
      ? parsed.threads
          .filter(
            (t): t is ChatThread =>
              Boolean(t && typeof t === 'object' && typeof t.id === 'string' && Array.isArray(t.messages))
          )
          .map((t) => ({
            ...t,
            messages: t.messages.map((m) => {
              const swipes =
                Array.isArray(m?.swipes) && m.swipes.length > 0
                  ? m.swipes.map((s) => String(s ?? ''))
                  : [''];
              const rawIdx =
                typeof m?.activeSwipeIndex === 'number' && Number.isFinite(m.activeSwipeIndex)
                  ? Math.floor(m.activeSwipeIndex)
                  : 0;
              const activeSwipeIndex = Math.max(0, Math.min(swipes.length - 1, rawIdx));
              const swipesDiceRolls = Array.isArray(m?.swipesDiceRolls)
                ? swipes.map((_, sIdx) => {
                    const entry = m.swipesDiceRolls?.[sIdx];
                    if (!Array.isArray(entry)) return null;
                    const clean = entry
                      .map((r) => sanitizeDiceRollRecord(r))
                      .filter((r): r is DiceRollRecord => Boolean(r));
                    return clean.length > 0 ? clean.slice(-20) : null;
                  })
                : undefined;
              return {
                ...m,
                swipes,
                activeSwipeIndex,
                ...(swipesDiceRolls ? { swipesDiceRolls } : {}),
              };
            }),
            ...(t.chatVariables && typeof t.chatVariables === 'object'
              ? { chatVariables: cloneSafeStringRecord(t.chatVariables as Record<string, unknown>) }
              : {}),
            ...(Array.isArray(t.sceneDigests)
              ? { sceneDigests: sanitizeSceneDigests(t.sceneDigests) }
              : {}),
          }))
      : buildInitialThreads(characters, personas[0]?.id ?? '');

    const activeCharacterId = characters.some((c) => c.id === parsed.activeCharacterId)
      ? (parsed.activeCharacterId as string)
      : (characters[0]?.id ?? '');
    const activeThreadId = threads.some((t) => t.id === parsed.activeThreadId)
      ? (parsed.activeThreadId as string)
      : (threads.find((t) => t.characterId === activeCharacterId)?.id ?? threads[0]?.id ?? '');
    const activePersonaId = personas.some((p) => p.id === parsed.activePersonaId)
      ? (parsed.activePersonaId as string)
      : (personas[0]?.id ?? '');
    const activePresetId = presets.some((p) => p.id === parsed.activePresetId)
      ? (parsed.activePresetId as string)
      : presets[0].id;

    const rawSettings = (parsed.settings ?? {}) as Partial<UserSettings> & { avatarShape?: unknown };
    const theme = normalizeThemeId(rawSettings.theme);

    const secrets: SecretEntry[] = Array.isArray(parsed.secrets)
      ? parsed.secrets.filter(
          (s): s is SecretEntry =>
            Boolean(s && typeof s.id === 'string' && typeof s.label === 'string' && typeof s.value === 'string')
        )
      : [];

    const storedGroups = Array.isArray(parsed.personaGroups)
      ? parsed.personaGroups
          .filter((g): g is string => typeof g === 'string')
          .map((g) => g.trim())
          .filter(Boolean)
      : [];
    const mergedGroupMap = new Map<string, string>();
    for (const g of storedGroups) {
      const k = g.toLowerCase();
      if (!mergedGroupMap.has(k)) mergedGroupMap.set(k, g);
    }
    for (const p of personas) {
      const g = (p.group ?? '').trim();
      if (!g) continue;
      const k = g.toLowerCase();
      if (!mergedGroupMap.has(k)) mergedGroupMap.set(k, g);
    }

    const defaultPersonaId = personas.some((p) => p.id === parsed.defaultPersonaId)
      ? (parsed.defaultPersonaId as string)
      : (personas[0]?.id ?? '');

    const storedTags = Array.isArray(parsed.managedTags)
      ? parsed.managedTags
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
    const mergedTagMap = new Map<string, string>();
    for (const t of storedTags) {
      const k = t.toLowerCase();
      if (!mergedTagMap.has(k)) mergedTagMap.set(k, t);
    }
    for (const c of characters) {
      if (!Array.isArray(c.tags)) continue;
      for (const rawTag of c.tags) {
        const t = String(rawTag).trim();
        if (!t) continue;
        const k = t.toLowerCase();
        if (!mergedTagMap.has(k)) mergedTagMap.set(k, t);
      }
    }

    return {
      characters,
      managedTags: Array.from(mergedTagMap.values()),
      personas,
      personaGroups: Array.from(mergedGroupMap.values()),
      defaultPersonaId,
      presets,
      threads,
      globalBook:
        parsed.globalBook && typeof parsed.globalBook === 'object' && Array.isArray(parsed.globalBook.entries)
          ? {
              ...fallback.globalBook,
              ...parsed.globalBook,
              entries: parsed.globalBook.entries.filter(
                (e) => Boolean(e && typeof e === 'object')
              ),
            }
          : fallback.globalBook,
      standaloneBooks: Array.isArray(parsed.standaloneBooks)
        ? parsed.standaloneBooks
            .filter(
              (b): b is CharacterBook => Boolean(b && typeof b === 'object' && Array.isArray(b.entries))
            )
            .map((b) => {
              const rawFormat = String((b as { format?: string }).format ?? '');
              const normalizedFormat: CharacterBook['format'] =
                rawFormat === 'script' || rawFormat.endsWith('_script') ? 'script' : 'lorebook';
              const cleanEntries = b.entries.filter((e) => Boolean(e && typeof e === 'object'));
              return b.format === normalizedFormat && cleanEntries.length === b.entries.length
                ? b
                : { ...b, format: normalizedFormat, entries: cleanEntries };
            })
        : fallback.standaloneBooks,
      activeGlobalBookIds: Array.isArray(parsed.activeGlobalBookIds)
        ? parsed.activeGlobalBookIds.filter(
            (id): id is string => typeof id === 'string' && id !== 'global'
          )
        : fallback.activeGlobalBookIds,
      globalLoreSettings: {
        ...DEFAULT_GLOBAL_LORE_SETTINGS,
        ...(parsed.globalLoreSettings && typeof parsed.globalLoreSettings === 'object'
          ? parsed.globalLoreSettings
          : {}),
        semanticFallback: Boolean(parsed.globalLoreSettings?.semanticFallback),
        semanticThreshold:
          typeof parsed.globalLoreSettings?.semanticThreshold === 'number' &&
          Number.isFinite(parsed.globalLoreSettings.semanticThreshold)
            ? Math.max(0.25, Math.min(0.85, parsed.globalLoreSettings.semanticThreshold))
            : 0.42,
        semanticMaxEntries:
          typeof parsed.globalLoreSettings?.semanticMaxEntries === 'number' &&
          Number.isFinite(parsed.globalLoreSettings.semanticMaxEntries)
            ? Math.max(1, Math.min(6, Math.floor(parsed.globalLoreSettings.semanticMaxEntries)))
            : 2,
      },
      secrets,
      backendConfig: {
        ...DEFAULT_BACKEND_CONFIG,
        ...(parsed.backendConfig && typeof parsed.backendConfig === 'object'
          ? parsed.backendConfig
          : {}),
        enableStreaming: parsed.backendConfig?.enableStreaming ?? true,
        reasoning: {
          ...DEFAULT_REASONING_CONFIG,
          ...(parsed.backendConfig?.reasoning && typeof parsed.backendConfig.reasoning === 'object'
            ? parsed.backendConfig.reasoning
            : {}),
          requestReasoning: parsed.backendConfig?.reasoning?.requestReasoning ?? true,
          maxInPrompts:
            typeof parsed.backendConfig?.reasoning?.maxInPrompts === 'number' &&
            Number.isFinite(parsed.backendConfig.reasoning.maxInPrompts)
              ? parsed.backendConfig.reasoning.maxInPrompts
              : DEFAULT_REASONING_CONFIG.maxInPrompts,
          separator:
            typeof parsed.backendConfig?.reasoning?.separator === 'string'
              ? parsed.backendConfig.reasoning.separator
              : DEFAULT_REASONING_CONFIG.separator,
        },
        contextTemplate: {
          ...DEFAULT_CONTEXT_TEMPLATE,
          ...(parsed.backendConfig?.contextTemplate &&
          typeof parsed.backendConfig.contextTemplate === 'object'
            ? parsed.backendConfig.contextTemplate
            : {}),
        },
        promptManager:
          parsed.backendConfig?.promptManager &&
          typeof parsed.backendConfig.promptManager === 'object' &&
          Array.isArray(parsed.backendConfig.promptManager.profiles) &&
          parsed.backendConfig.promptManager.profiles.some(
            (prof) => Boolean(prof && typeof prof === 'object' && typeof prof.id === 'string' && Array.isArray(prof.blocks))
          )
            ? {
                ...DEFAULT_PROMPT_MANAGER,
                ...parsed.backendConfig.promptManager,
                profiles: parsed.backendConfig.promptManager.profiles.filter(
                  (prof) =>
                    Boolean(
                      prof &&
                        typeof prof === 'object' &&
                        typeof prof.id === 'string' &&
                        Array.isArray(prof.blocks)
                    )
                ),
              }
            : DEFAULT_PROMPT_MANAGER,
        connectionProfiles: Array.isArray(parsed.backendConfig?.connectionProfiles)
          ? parsed.backendConfig.connectionProfiles
              .filter(
                (cp) =>
                  Boolean(
                    cp &&
                      typeof cp === 'object' &&
                      typeof cp.id === 'string' &&
                      typeof cp.name === 'string'
                  )
              )
              .map((cp) => ({
                ...cp,
                anthropic: {
                  ...DEFAULT_BACKEND_CONFIG.anthropic!,
                  ...(cp.anthropic && typeof cp.anthropic === 'object' ? cp.anthropic : {}),
                },
                llamaCpp: {
                  ...DEFAULT_BACKEND_CONFIG.llamaCpp,
                  ...(cp.llamaCpp && typeof cp.llamaCpp === 'object' ? cp.llamaCpp : {}),
                },
                openaiCompat: {
                  ...DEFAULT_BACKEND_CONFIG.openaiCompat,
                  ...(cp.openaiCompat && typeof cp.openaiCompat === 'object' ? cp.openaiCompat : {}),
                },
              }))
          : [],
        activeConnectionProfileId:
          typeof parsed.backendConfig?.activeConnectionProfileId === 'string'
            ? parsed.backendConfig.activeConnectionProfileId
            : '',
        anthropic: {
          ...DEFAULT_BACKEND_CONFIG.anthropic!,
          ...(parsed.backendConfig?.anthropic && typeof parsed.backendConfig.anthropic === 'object'
            ? parsed.backendConfig.anthropic
            : {}),
        },
        llamaCpp: {
          ...DEFAULT_BACKEND_CONFIG.llamaCpp,
          ...(parsed.backendConfig?.llamaCpp && typeof parsed.backendConfig.llamaCpp === 'object'
            ? parsed.backendConfig.llamaCpp
            : {}),
        },
        openaiCompat: {
          ...DEFAULT_BACKEND_CONFIG.openaiCompat,
          ...(parsed.backendConfig?.openaiCompat && typeof parsed.backendConfig.openaiCompat === 'object'
            ? parsed.backendConfig.openaiCompat
            : {}),
        },
      },
      settings: {
        ...DEFAULT_USER_SETTINGS,
        ...rawSettings,
        theme,
        hasChosenTheme: true,
        fontFamily: typeof rawSettings.fontFamily === 'string' ? rawSettings.fontFamily : 'system-ui',
        customFonts: Array.isArray(rawSettings.customFonts)
          ? rawSettings.customFonts.filter(
              (f) =>
                Boolean(
                  f &&
                    typeof f.id === 'string' &&
                    sanitizeFontFamilyName(f.familyName) &&
                    isValidFontRef(f.dataUrl)
                )
            )
          : [],
        avatarShape: normalizeAvatarShape(rawSettings.avatarShape),
        avatarFitMode: normalizeAvatarFitMode(rawSettings.avatarFitMode),
        avatarBorderStyle: normalizeAvatarBorderStyle(rawSettings.avatarBorderStyle),
        avatarCornerRadius: normalizeAvatarCornerRadius(
          rawSettings.avatarCornerRadius,
          rawSettings.avatarShape
        ),
        themeColorOverrides: normalizeThemeColorOverrides(rawSettings.themeColorOverrides),
        customFormatSwatches: normalizeCustomFormatSwatches(rawSettings.customFormatSwatches),
        avatarPlacement: normalizeAvatarPlacement(rawSettings.avatarPlacement),
        avatarScale: clampAvatarScale(rawSettings.avatarScale),
        shellId: normalizeShellId(rawSettings.shellId),
        shellPrefs: normalizeShellPrefs(rawSettings.shellPrefs),
        experiencePresetId: normalizeExperiencePresetId(rawSettings.experiencePresetId),
        experienceConfig: normalizeExperienceConfig(rawSettings.experienceConfig),
        customExperiences: normalizeSavedExperiences(rawSettings.customExperiences),
        bubbleAlignment:
          rawSettings.bubbleAlignment === 'left' ||
          rawSettings.bubbleAlignment === 'split' ||
          rawSettings.bubbleAlignment === 'compact'
            ? rawSettings.bubbleAlignment
            : 'default',
        colorfulEditing: rawSettings.colorfulEditing !== false,
        stripSpeakerPrefix: rawSettings.stripSpeakerPrefix !== false,
        wrapCodeBlocks: rawSettings.wrapCodeBlocks !== false,
        formatInMonospace: Boolean(rawSettings.formatInMonospace),
        italicizeActions: rawSettings.italicizeActions !== false,
        proseFontSize:
          typeof rawSettings.proseFontSize === 'number' && Number.isFinite(rawSettings.proseFontSize)
            ? Math.max(11, Math.min(28, rawSettings.proseFontSize))
            : DEFAULT_USER_SETTINGS.proseFontSize,
        proseLineHeight:
          typeof rawSettings.proseLineHeight === 'number' && Number.isFinite(rawSettings.proseLineHeight)
            ? Math.max(1.15, Math.min(2.6, rawSettings.proseLineHeight))
            : DEFAULT_USER_SETTINGS.proseLineHeight,
        showTimestamps: Boolean(rawSettings.showTimestamps),
        showMessageIds: Boolean(rawSettings.showMessageIds),
        showGenStats: Boolean(rawSettings.showGenStats),
        enableVoiceAndAudio:
          typeof rawSettings.enableVoiceAndAudio === 'boolean'
            ? rawSettings.enableVoiceAndAudio
            : false,
        enableCrossDeviceSync: Boolean(rawSettings.enableCrossDeviceSync),
        enableTts: Boolean(rawSettings.enableTts),
        enableSwipeTabSwitch: Boolean(rawSettings.enableSwipeTabSwitch),
        autoSummarizeEvery:
          typeof rawSettings.autoSummarizeEvery === 'number' && Number.isFinite(rawSettings.autoSummarizeEvery)
            ? Math.max(0, Math.min(100, Math.floor(rawSettings.autoSummarizeEvery)))
            : 0,
        importCardTags: normalizeImportTagMode(rawSettings.importCardTags),
        preferCharPrompt: rawSettings.preferCharPrompt ?? true,
        preferCharInstructions: rawSettings.preferCharInstructions ?? true,
        spoilerFreeMode: Boolean(rawSettings.spoilerFreeMode),
        customCss:
          typeof rawSettings.customCss === 'string'
            ? stripStyleBreakout(rawSettings.customCss.slice(0, 200_000))
            : '',
        customCssDisabled: Boolean(rawSettings.customCssDisabled),
        ...(Array.isArray(rawSettings.forgeWidgets)
          ? { forgeWidgets: sanitizeForgeWidgets(rawSettings.forgeWidgets) }
          : {}),
        autoScrollOnStream: rawSettings.autoScrollOnStream ?? true,
        sendOnEnter: rawSettings.sendOnEnter ?? true,
        stripOocTags: rawSettings.stripOocTags ?? true,
        compactChatMode: Boolean(rawSettings.compactChatMode),
        characterViewMode: normalizeCharacterViewMode(rawSettings.characterViewMode),
        forbidExternalMedia:
          typeof rawSettings.forbidExternalMedia === 'boolean'
            ? rawSettings.forbidExternalMedia
            : true,
        cacheExternalImagesOffline: Boolean(rawSettings.cacheExternalImagesOffline),
        optimizationTier: normalizeOptimizationTier(rawSettings.optimizationTier),
        mediaCompressionPreset: normalizeMediaCompressionPreset(rawSettings.mediaCompressionPreset),
        lazyHydrateThreads: rawSettings.lazyHydrateThreads !== false,
        chatWindowSize: normalizeChatWindowSize(rawSettings.chatWindowSize),
        compressIdbStorage: rawSettings.compressIdbStorage !== false,
        kvCacheLayout: rawSettings.kvCacheLayout !== false,
        kvCacheAnchorTurns:
          typeof rawSettings.kvCacheAnchorTurns === 'number' && Number.isFinite(rawSettings.kvCacheAnchorTurns)
            ? Math.max(0, Math.min(8, Math.floor(rawSettings.kvCacheAnchorTurns)))
            : 2,
        kvCacheStrideTurns:
          typeof rawSettings.kvCacheStrideTurns === 'number' && Number.isFinite(rawSettings.kvCacheStrideTurns)
            ? Math.max(1, Math.min(32, Math.floor(rawSettings.kvCacheStrideTurns)))
            : 8,
        memoryRecallMode: normalizeMemoryRecallMode(rawSettings.memoryRecallMode) as MemoryRecallMode,
        memoryRecallTopK:
          typeof rawSettings.memoryRecallTopK === 'number' && Number.isFinite(rawSettings.memoryRecallTopK)
            ? Math.max(1, Math.min(12, Math.floor(rawSettings.memoryRecallTopK)))
            : DEFAULT_RECALL_TOP_K,
        memoryRecallBudget:
          typeof rawSettings.memoryRecallBudget === 'number' && Number.isFinite(rawSettings.memoryRecallBudget)
            ? Math.max(48, Math.min(2048, Math.floor(rawSettings.memoryRecallBudget)))
            : DEFAULT_RECALL_BUDGET,
        ...(rawSettings.neuralEmbeddings && typeof rawSettings.neuralEmbeddings === 'object'
          ? {
              neuralEmbeddings: {
                enabled: Boolean(rawSettings.neuralEmbeddings.enabled),
                provider: rawSettings.neuralEmbeddings.provider === 'openai' ? 'openai' : 'gemini',
                model:
                  typeof rawSettings.neuralEmbeddings.model === 'string' &&
                  rawSettings.neuralEmbeddings.model.trim()
                    ? rawSettings.neuralEmbeddings.model.trim().slice(0, 120)
                    : rawSettings.neuralEmbeddings.provider === 'openai'
                      ? 'text-embedding-3-small'
                      : 'gemini-embedding-2',
                ...(typeof rawSettings.neuralEmbeddings.dimensions === 'number' &&
                Number.isFinite(rawSettings.neuralEmbeddings.dimensions)
                  ? {
                      dimensions: Math.max(
                        64,
                        Math.min(3072, Math.floor(rawSettings.neuralEmbeddings.dimensions))
                      ),
                    }
                  : {}),
                ...(typeof rawSettings.neuralEmbeddings.autoIndex === 'boolean'
                  ? { autoIndex: rawSettings.neuralEmbeddings.autoIndex }
                  : {}),
              },
            }
          : {}),
        ultraZenMode: rawSettings.ultraZenMode === true,
        tackRoom: sanitizeTackRoomSettings(rawSettings.tackRoom),
        showExtrasTab: rawSettings.showExtrasTab === true,
        showExtrasScratchpad: Boolean(rawSettings.showExtrasScratchpad),
        showBubbleNames: rawSettings.showBubbleNames !== false,
        bubbleToolsMode: rawSettings.bubbleToolsMode === 'gestures' ? 'gestures' : 'default',
        showSidebarButton: rawSettings.showSidebarButton !== false,
        showBrandLogo: rawSettings.showBrandLogo !== false,
        hideNavLabels: rawSettings.hideNavLabels === true,
        onboardingSeen: rawSettings.onboardingSeen === true,
        showGuidedBeatBar: rawSettings.showGuidedBeatBar === true,
        showFindButton: rawSettings.showFindButton !== false,
        showOocButton: rawSettings.showOocButton !== false,
        showCommandPaletteButton: rawSettings.showCommandPaletteButton !== false,
        showChatTreeTab: rawSettings.showChatTreeTab !== false,
        showMemoryTab: rawSettings.showMemoryTab !== false,
        showTokensTab: rawSettings.showTokensTab !== false,
        showCardGalleryButton: rawSettings.showCardGalleryButton !== false,
        showChatLorebookPanel: rawSettings.showChatLorebookPanel !== false,
        showCompareSwipesButton: rawSettings.showCompareSwipesButton !== false,
        ttsProvider: (['kokoro', 'piper', 'chatterbox', 'openai', 'browser'] as const).includes(
          rawSettings.ttsProvider as 'kokoro' | 'piper' | 'chatterbox' | 'openai' | 'browser'
        )
          ? (rawSettings.ttsProvider as 'kokoro' | 'piper' | 'chatterbox' | 'openai' | 'browser')
          : 'browser',
        ttsComputeBackend:
          rawSettings.ttsComputeBackend === 'webgpu' || rawSettings.ttsComputeBackend === 'wasm'
            ? rawSettings.ttsComputeBackend
            : 'auto',
        ttsCascade: (() => {
          const valid = new Set(['kokoro', 'piper', 'chatterbox', 'openai', 'browser']);
          const fallbackCascade: Array<'kokoro' | 'piper' | 'chatterbox' | 'openai' | 'browser'> = [
            'kokoro',
            'piper',
            'chatterbox',
            'openai',
            'browser',
          ];
          if (!Array.isArray(rawSettings.ttsCascade)) return fallbackCascade;
          const out: Array<'kokoro' | 'piper' | 'chatterbox' | 'openai' | 'browser'> = [];
          for (const item of rawSettings.ttsCascade) {
            if (typeof item === 'string' && valid.has(item) && !out.includes(item as 'kokoro')) {
              out.push(item as 'kokoro' | 'piper' | 'chatterbox' | 'openai' | 'browser');
            }
          }
          for (const def of fallbackCascade) {
            if (!out.includes(def)) out.push(def);
          }
          return out;
        })(),
        kokoroVoice:
          typeof rawSettings.kokoroVoice === 'string' && rawSettings.kokoroVoice.trim()
            ? rawSettings.kokoroVoice.trim().slice(0, 64)
            : 'af_heart',
        piperVoice:
          typeof rawSettings.piperVoice === 'string' && rawSettings.piperVoice.trim()
            ? rawSettings.piperVoice.trim().slice(0, 80)
            : 'en_US-lessac-medium',
        chatterboxUrl:
          typeof rawSettings.chatterboxUrl === 'string'
            ? rawSettings.chatterboxUrl.trim().slice(0, 512)
            : '',
        chatterboxVoice:
          typeof rawSettings.chatterboxVoice === 'string' && rawSettings.chatterboxVoice.trim()
            ? rawSettings.chatterboxVoice.trim().slice(0, 64)
            : 'default',
        chatterboxExaggeration:
          typeof rawSettings.chatterboxExaggeration === 'number' &&
          Number.isFinite(rawSettings.chatterboxExaggeration)
            ? Math.max(0.25, Math.min(2, Number(rawSettings.chatterboxExaggeration.toFixed(2))))
            : 0.5,
        ttsSentenceChunking: rawSettings.ttsSentenceChunking !== false,
        ttsAutoFallback: rawSettings.ttsAutoFallback !== false,
        micVadAutoStop: rawSettings.micVadAutoStop === true,
        ttsModel:
          typeof rawSettings.ttsModel === 'string' && rawSettings.ttsModel.trim()
            ? rawSettings.ttsModel.trim().slice(0, 128)
            : 'tts-1',
        ttsVoice:
          typeof rawSettings.ttsVoice === 'string' && rawSettings.ttsVoice.trim()
            ? rawSettings.ttsVoice.trim().slice(0, 64)
            : 'alloy',
        sttModel:
          typeof rawSettings.sttModel === 'string' && rawSettings.sttModel.trim()
            ? rawSettings.sttModel.trim().slice(0, 128)
            : 'whisper-1',
        tokenizerFamily: (['auto', 'o200k', 'cl100k', 'llama3', 'claude', 'gemma'] as const).includes(
          rawSettings.tokenizerFamily as 'auto' | 'o200k' | 'cl100k' | 'llama3' | 'claude' | 'gemma'
        )
          ? (rawSettings.tokenizerFamily as 'auto' | 'o200k' | 'cl100k' | 'llama3' | 'claude' | 'gemma')
          : 'auto',
        vnStageEnabled: rawSettings.vnStageEnabled === true,
        vnStageExpanded: rawSettings.vnStageExpanded !== false,
        vnStageAutoMood: rawSettings.vnStageAutoMood !== false,
        vnStageBackdrop:
          typeof rawSettings.vnStageBackdrop === 'string' && rawSettings.vnStageBackdrop.trim()
            ? rawSettings.vnStageBackdrop.trim().slice(0, 256)
            : 'dusk',
        vnStageDim:
          typeof rawSettings.vnStageDim === 'number' && Number.isFinite(rawSettings.vnStageDim)
            ? Math.max(0, Math.min(80, Math.round(rawSettings.vnStageDim)))
            : 35,
        vnStageSpriteScale:
          typeof rawSettings.vnStageSpriteScale === 'number' &&
          Number.isFinite(rawSettings.vnStageSpriteScale)
            ? Math.max(60, Math.min(140, Math.round(rawSettings.vnStageSpriteScale)))
            : 100,
        globalScriptVars: (() => {
          const out: Record<string, string> = {};
          if (!rawSettings.globalScriptVars || typeof rawSettings.globalScriptVars !== 'object') {
            return out;
          }
          const src = stripPrototypeKeys(rawSettings.globalScriptVars as Record<string, unknown>);
          let count = 0;
          for (const [k, v] of Object.entries(src)) {
            if (count >= 256) break;
            if (!k || k.length > 64) continue;
            if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
              out[k] = String(v).slice(0, 4096);
              count += 1;
            }
          }
          return out;
        })(),
        vaultSyncUrl:
          typeof rawSettings.vaultSyncUrl === 'string' && rawSettings.vaultSyncUrl.trim()
            ? rawSettings.vaultSyncUrl.trim().slice(0, 512)
            : undefined,
        lastSyncAt:
          typeof rawSettings.lastSyncAt === 'number' && Number.isFinite(rawSettings.lastSyncAt)
            ? rawSettings.lastSyncAt
            : undefined,
        syncDeviceId:
          typeof rawSettings.syncDeviceId === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(rawSettings.syncDeviceId)
            ? rawSettings.syncDeviceId
            : undefined,
        syncTombstones: normalizeSyncTombstones(rawSettings.syncTombstones),
        showQuickRepliesBar: Boolean(rawSettings.showQuickRepliesBar),
        quickReplies: Array.isArray(rawSettings.quickReplies)
          ? rawSettings.quickReplies
              .filter(
                (q) =>
                  Boolean(
                    q &&
                      typeof q.id === 'string' &&
                      typeof q.label === 'string' &&
                      typeof q.command === 'string'
                  )
              )
              .map((q) => ({
                id: q.id,
                label: q.label.slice(0, 48),
                command: q.command.slice(0, 8000),
                autoSend: Boolean(q.autoSend),
                ...(typeof q.showInBar === 'boolean' ? { showInBar: q.showInBar } : {}),
                ...(typeof q.description === 'string' && q.description.trim()
                  ? { description: q.description.trim().slice(0, 200) }
                  : {}),
              }))
          : [],
        regexRules: Array.isArray(rawSettings.regexRules)
          ? rawSettings.regexRules.filter(
              (r) =>
                Boolean(
                  r &&
                    typeof r.id === 'string' &&
                    typeof r.pattern === 'string' &&
                    isSafeRegexPattern(r.pattern) &&
                    Array.isArray(r.placements)
                )
            )
          : [],
      },
      activeCharacterId,
      activeThreadId,
      activePersonaId,
      activePresetId,
    };
  } catch {
    return fallback;
  }
}

export function loadStoreState(): SableStoreState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    return normalizeLoadedStoreState(JSON.parse(raw));
  } catch {
    return createInitialState();
  }
}

export function saveStoreState(state: SableStoreState): boolean {
  try {
    const scrubbed = stripSecretsFromPayload(state);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(scrubbed));
    return true;
  } catch {
    notifyStorageError(
      'Browser storage is full or unavailable — recent changes could not be saved locally.'
    );
    return false;
  }
}

export function resolveSecretKey(
  secrets: SecretEntry[],
  secretId?: string,
  legacyApiKey?: string
): string {
  if (secretId) {
    const found = secrets.find((s) => s.id === secretId);
    if (found) return found.value.trim();
  }
  return (legacyApiKey ?? '').trim();
}

