import type {
  AssembledPrompt,
  AvatarPlacement,
  AvatarShape,
  BackendConfig,
  CharacterBook,
  CharacterCard,
  CharacterViewMode,
  ChatThread,
  GenerationUsage,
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
} from '../types/sable';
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
} from '../core/seedData';
import { findMatchingCssPresetMeta, type CustomCssPreset } from '../core/cssPresetMeta';
import { cloneSafeStringRecord, stripPrototypeKeys } from '../core/coreUtils';
import { stripSecretsFromPayload } from '../core/stblLite';
import { isValidFontRef, sanitizeFontFamilyName } from '../core/fonts';
import { isSafeRegexPattern } from '../core/prose';
import {
  DEFAULT_RECALL_BUDGET,
  DEFAULT_RECALL_TOP_K,
  normalizeMemoryRecallMode,
  sanitizeSceneDigests,
} from '../core/recallLite';
import { DEFAULT_CHAT_WINDOW_SIZE, normalizeChatWindowSize } from '../core/chatWindow';
import { DEFAULT_TACK_ROOM_SETTINGS, sanitizeTackRoomSettings } from '../core/tackRoom';
import { sanitizeDiceRollRecord, type DiceRollRecord } from '../core/diceEngine';
import {
  isGeminiNoSamplingOverride,
  normalizeDiscoveredModelsPayload,
  resolveOpenAiSubpath,
  resolveSamplerMode,
  sanitizeAdditionalParamsJson,
  getSupportedGeminiThinkingLevels,
  supportsGeminiMinimalThinking,
  type DiscoveredModelInfo,
} from '../core/providerUtils';
import { saveCachedModelCatalog } from './modelCatalog';

export function getSupportedGeminiDepths(
  model: string
): Array<'minimal' | 'low' | 'medium' | 'high' | 'xhigh'> {
  return getSupportedGeminiThinkingLevels(model);
}

// Mirrors backend capability classification: Interactions API deprecates
// temperature/top_p overrides on Helium and Gemini 4 models.
export const GEMINI_NO_SAMPLING_OVERRIDE_MODELS = new Set([
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-carbon',
]);

export function isGeminiSamplingOverrideUnsupported(model: string): boolean {
  return isGeminiNoSamplingOverride(model);
}

export const DEFAULT_SAMPLING_VALUES = {
  temperature: 0.7,
  topP: 0.9,
  topK: 40,
  minP: 0.05,
  repetitionPenalty: 1.08,
} as const;

export function resolveSamplingParams(preset: SamplingPreset): {
  contextTokenBudget: number | undefined;
  maxTokens: number | undefined;
  temperature: number;
  topP: number;
  topK: number;
  minP: number;
  repetitionPenalty: number;
} {
  return {
    contextTokenBudget:
      preset.contextTokenBudget > 0 ? preset.contextTokenBudget : undefined,
    maxTokens: preset.maxTokens > 0 ? preset.maxTokens : undefined,
    temperature:
      typeof preset.temperature === 'number' && Number.isFinite(preset.temperature) && preset.temperature >= 0
        ? preset.temperature
        : DEFAULT_SAMPLING_VALUES.temperature,
    topP:
      typeof preset.topP === 'number' && Number.isFinite(preset.topP) && preset.topP >= 0
        ? preset.topP
        : DEFAULT_SAMPLING_VALUES.topP,
    topK:
      typeof preset.topK === 'number' && Number.isFinite(preset.topK) && preset.topK > 0
        ? preset.topK
        : DEFAULT_SAMPLING_VALUES.topK,
    minP:
      typeof preset.minP === 'number' && Number.isFinite(preset.minP) && preset.minP >= 0
        ? preset.minP
        : DEFAULT_SAMPLING_VALUES.minP,
    repetitionPenalty:
      typeof preset.repetitionPenalty === 'number' &&
      Number.isFinite(preset.repetitionPenalty) &&
      preset.repetitionPenalty > 0
        ? preset.repetitionPenalty
        : DEFAULT_SAMPLING_VALUES.repetitionPenalty,
  };
}

let inMemoryAccessToken = '';
let storageErrorHandler: ((message: string) => void) | null = null;

export function setAccessToken(token: string): void {
  inMemoryAccessToken = token.trim();
}

export function getAccessToken(): string {
  return inMemoryAccessToken;
}

export function setStorageErrorHandler(handler: ((message: string) => void) | null): void {
  storageErrorHandler = handler;
}

export function notifyStorageError(message: string): void {
  storageErrorHandler?.(message);
}

function buildProxyHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (inMemoryAccessToken) {
    headers['x-stable-token'] = inMemoryAccessToken;
  }
  return headers;
}

function handleProxyUnauthorized(resp: Response): void {
  if (
    resp.status === 401 &&
    resp.headers.get('x-stable-auth-required') === '1' &&
    typeof window !== 'undefined'
  ) {
    window.dispatchEvent(new CustomEvent('stable:auth-required'));
  }
}

export function maskSecretValue(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '••••';
  if (trimmed.length <= 6) {
    return `••${trimmed.slice(-2)}`;
  }
  if (trimmed.length < 12) {
    return `••••${trimmed.slice(-3)}`;
  }
  const prefix = trimmed.startsWith('sk-') || trimmed.startsWith('AIza') ? trimmed.slice(0, 4) : '';
  const suffix = trimmed.slice(-4);
  return `${prefix}••••${suffix}`;
}

export interface ThemeFamilyDefinition {
  id:
    | 'layout-default'
    | 'stable'
    | 'kitty'
    | 'espresso'
    | 'monochrome'
    | 'lsd'
    | 'nordic'
    | 'matcha'
    | 'tokyo'
    | 'rosewood'
    | 'vice'
    | 'sakura'
    | 'amber'
    | 'ocean'
    | 'gilded';
  label: string;
  description: string;
  modeLabels: [string, string];
  darkId: ThemeId;
  lightId: ThemeId;
  darkSwatches: [string, string, string];
  lightSwatches: [string, string, string];
  badge?: string;
}

export const THEME_FAMILIES: ThemeFamilyDefinition[] = [
  {
    id: 'layout-default',
    label: 'Layout Default',
    description: "Uses the active CSS Layout's signature palette.",
    modeLabels: ['Dark', 'Light'],
    darkId: 'layout-default',
    lightId: 'layout-default-light',
    darkSwatches: ['#0b0a0c', '#141216', '#d97a5c'],
    lightSwatches: ['#f6f3ee', '#ffffff', '#b8563a'],
  },
  {
    id: 'stable',
    label: 'Stable',
    description: 'Obsidian velvet or warm parchment paper with terracotta.',
    modeLabels: ['Dark', 'Light'],
    darkId: 'default-dark',
    lightId: 'default-light',
    darkSwatches: ['#0b0a0c', '#181419', '#d97a5c'],
    lightSwatches: ['#f6f3ee', '#ffffff', '#b8563a'],
  },
  {
    id: 'kitty',
    label: 'Kitty',
    description: 'Cozy Mocha slate or airy Latte cream with mauve accents.',
    modeLabels: ['Dark', 'Light'],
    darkId: 'catppuccin-dark',
    lightId: 'catppuccin-light',
    darkSwatches: ['#1e1e2e', '#313244', '#cba6f7'],
    lightSwatches: ['#eff1f5', '#ffffff', '#8839ef'],
  },
  {
    id: 'espresso',
    label: 'Espresso',
    description: 'Roasted dark bean & crema, or steamed oat latte.',
    modeLabels: ['Dark', 'Light'],
    darkId: 'espresso-dark',
    lightId: 'espresso-light',
    darkSwatches: ['#140f0c', '#2b1f17', '#d4a373'],
    lightSwatches: ['#f3ece2', '#fcf9f4', '#6f4e37'],
  },
  {
    id: 'monochrome',
    label: 'Full Monochrome',
    description: 'True film noir greyscale — desaturates even images & avatars.',
    modeLabels: ['Original', 'Inverted'],
    darkId: 'monochrome',
    lightId: 'monochrome-light',
    darkSwatches: ['#000000', '#1a1a1a', '#ffffff'],
    lightSwatches: ['#ffffff', '#efefef', '#000000'],
  },
  {
    id: 'lsd',
    label: 'LSD',
    description: 'Spectral aurora drift & hue-shifting psychedelic chrome.',
    modeLabels: ['Dark', 'Light'],
    darkId: 'lsd-dark',
    lightId: 'lsd-light',
    darkSwatches: ['#0c0018', '#ff00d4', '#00ffd5'],
    lightSwatches: ['#fff6fd', '#ff0088', '#00b8d9'],
    badge: 'Trip',
  },
  {
    id: 'nordic',
    label: 'Nordic Frost',
    description: 'Arctic slate fjord or crisp glacial snow.',
    modeLabels: ['Dark', 'Light'],
    darkId: 'nordic-dark',
    lightId: 'nordic-light',
    darkSwatches: ['#242933', '#3b4252', '#88c0d0'],
    lightSwatches: ['#eef2f6', '#ffffff', '#5e81ac'],
  },
  {
    id: 'matcha',
    label: 'Matcha',
    description: 'Deep forest moss or sunlit washi green tea.',
    modeLabels: ['Dark', 'Light'],
    darkId: 'matcha-dark',
    lightId: 'matcha-light',
    darkSwatches: ['#101612', '#223026', '#8fbf88'],
    lightSwatches: ['#f3f6ef', '#fbfcf9', '#4c7c46'],
  },
  {
    id: 'tokyo',
    label: 'Tokyo Neon',
    description: 'Midnight blue Shibuya glow or clean daylight indigo.',
    modeLabels: ['Dark', 'Light'],
    darkId: 'tokyo-dark',
    lightId: 'tokyo-light',
    darkSwatches: ['#1a1b26', '#292e42', '#7aa2f7'],
    lightSwatches: ['#e6e7ed', '#f5f5f9', '#2e7de9'],
  },
  {
    id: 'rosewood',
    label: 'Rosewood',
    description: 'Velvet burgundy night or soft blush petal.',
    modeLabels: ['Dark', 'Light'],
    darkId: 'rosewood-dark',
    lightId: 'rosewood-light',
    darkSwatches: ['#160c11', '#311a25', '#e88da8'],
    lightSwatches: ['#faf1f4', '#fffafd', '#b0466c'],
  },
  {
    id: 'vice',
    label: 'Vice',
    description: 'Electric twilight skyline or coastal sunset boardwalk glow.',
    modeLabels: ['Night', 'Sunset'],
    darkId: 'vice-dark',
    lightId: 'vice-light',
    darkSwatches: ['#0d0818', '#17102a', '#ff3e9d'],
    lightSwatches: ['#fff4ef', '#ffe9e1', '#e11d74'],
    badge: 'Neon',
  },
  {
    id: 'sakura',
    label: 'Sakura Dusk',
    description: 'Plum twilight night or warm rice-paper blush with cherry accents.',
    modeLabels: ['Dusk', 'Paper'],
    darkId: 'sakura-dark',
    lightId: 'sakura-light',
    darkSwatches: ['#18101b', '#2b1c30', '#f497b6'],
    lightSwatches: ['#fdf6f7', '#ffffff', '#c94a73'],
  },
  {
    id: 'amber',
    label: 'Amber Phosphor',
    description: 'Warm dark cathode charcoal or antique newsprint with burnished amber.',
    modeLabels: ['CRT', 'Print'],
    darkId: 'amber-dark',
    lightId: 'amber-light',
    darkSwatches: ['#12100b', '#211c12', '#f5a623'],
    lightSwatches: ['#f7f1e3', '#fffdf8', '#b06d0f'],
  },
  {
    id: 'ocean',
    label: 'Deep Trench',
    description: 'Abyssal marine slate or crisp coastal mist with bioluminescent teal.',
    modeLabels: ['Abyss', 'Mist'],
    darkId: 'ocean-dark',
    lightId: 'ocean-light',
    darkSwatches: ['#07131c', '#102433', '#22d3ee'],
    lightSwatches: ['#eef7f8', '#ffffff', '#0e7490'],
  },
  {
    id: 'gilded',
    label: 'Gilded Obsidian',
    description: 'Pure matte carbon or gallery ivory marble with champagne gold.',
    modeLabels: ['Carbon', 'Marble'],
    darkId: 'gilded-dark',
    lightId: 'gilded-light',
    darkSwatches: ['#09090b', '#18181b', '#e5c07b'],
    lightSwatches: ['#f8f7f4', '#ffffff', '#9a7228'],
  },
];

export const THEME_OPTIONS: Array<{
  id: ThemeId;
  family: ThemeFamilyDefinition['id'];
  mode: 'dark' | 'light';
  label: string;
  shortLabel: string;
  description: string;
  swatches: [string, string, string];
}> = THEME_FAMILIES.flatMap((fam) => [
  {
    id: fam.darkId,
    family: fam.id,
    mode: 'dark' as const,
    label: `${fam.label} · ${fam.modeLabels[0]}`,
    shortLabel: `${fam.label} ${fam.modeLabels[0]}`,
    description: fam.description,
    swatches: fam.darkSwatches,
  },
  {
    id: fam.lightId,
    family: fam.id,
    mode: 'light' as const,
    label: `${fam.label} · ${fam.modeLabels[1]}`,
    shortLabel: `${fam.label} ${fam.modeLabels[1]}`,
    description: fam.description,
    swatches: fam.lightSwatches,
  },
]);

export function isLightTheme(theme: ThemeId, customCss?: string): boolean {
  if (
    theme === 'layout-default-light' ||
    theme === 'default-light' ||
    theme === 'catppuccin-light' ||
    theme === 'espresso-light' ||
    theme === 'monochrome-light' ||
    theme === 'lsd-light' ||
    theme === 'nordic-light' ||
    theme === 'matcha-light' ||
    theme === 'tokyo-light' ||
    theme === 'rosewood-light' ||
    theme === 'vice-light' ||
    theme === 'sakura-light' ||
    theme === 'amber-light' ||
    theme === 'ocean-light' ||
    theme === 'gilded-light'
  ) {
    return true;
  }
  if (theme === 'layout-default' && customCss) {
    return Boolean(findMatchingCssPresetMeta(customCss)?.defaultPalette.isLight);
  }
  return false;
}

export function getThemeProseDefaults(theme: ThemeId, customCss?: string): {
  quoteColor: string;
  actionColor: string;
  boldColor: string;
  proseColor: string;
  codeColor: string;
} {
  const light = isLightTheme(theme, customCss);
  const preset = customCss ? findMatchingCssPresetMeta(customCss) : null;
  if (preset?.defaultProseColors) {
    return { ...preset.defaultProseColors[light ? 'light' : 'dark'] };
  }
  if (light) {
    return {
      quoteColor: '#2563eb',
      actionColor: '#6b7280',
      boldColor: '#18181b',
      proseColor: '#27272a',
      codeColor: '#15803d',
    };
  }
  return {
    quoteColor: '#60a5fa',
    actionColor: '#8b8589',
    boldColor: '#ffffff',
    proseColor: '#ffffff',
    codeColor: '#4ade80',
  };
}

/**
 * Applies a layout preset's stylesheet together with its curated default font
 * and dark/light-matched prose formatting colors.
 */
export function applyLayoutPresetToSettings(
  settings: UserSettings,
  preset: CustomCssPreset,
  options?: { forceColors?: boolean }
): UserSettings {
  const nextCss = preset.css;
  const keepCustom = settings.formattingPresetId === 'custom' && !options?.forceColors;
  const light = isLightTheme(settings.theme, nextCss);
  const proseColors = preset.defaultProseColors[light ? 'light' : 'dark'];
  return {
    ...settings,
    customCss: nextCss,
    ...(keepCustom
      ? {}
      : {
          formattingPresetId: preset.id,
          fontFamily: preset.defaultFontId,
          proseColor: proseColors.proseColor,
          quoteColor: proseColors.quoteColor,
          actionColor: proseColors.actionColor,
          boldColor: proseColors.boldColor,
          codeColor: proseColors.codeColor,
        }),
    ...(preset.defaultBubbleToolsMode
      ? { bubbleToolsMode: preset.defaultBubbleToolsMode }
      : {}),
  };
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  theme: 'default-dark',
  hasChosenTheme: true,
  quoteColor: '#60a5fa',
  actionColor: '#8b8589',
  boldColor: '#ffffff',
  proseColor: '#ffffff',
  codeColor: '#4ade80',
  italicizeActions: true,
  fontFamily: 'system-ui',
  customFonts: [],
  proseFontSize: 15.5,
  proseLineHeight: 1.7,
  avatarShape: 'rounded',
  avatarPlacement: 'above',
  avatarScale: 100,
  bubbleAlignment: 'default',
  colorfulEditing: true,
  stripSpeakerPrefix: true,
  wrapCodeBlocks: true,
  formatInMonospace: false,
  showTimestamps: false,
  showMessageIds: false,
  showGenStats: false,
  enableVoiceAndAudio: true,
  enableTts: false,
  enableSwipeTabSwitch: false,
  autoSummarizeEvery: 0,
  importCardTags: 'ask',
  preferCharPrompt: true,
  preferCharInstructions: true,
  spoilerFreeMode: false,
  customCss: '',
  autoScrollOnStream: true,
  sendOnEnter: true,
  stripOocTags: true,
  compactChatMode: false,
  characterViewMode: 'default',
  forbidExternalMedia: true,
  cacheExternalImagesOffline: false,
  optimizationTier: 'balanced',
  mediaCompressionPreset: 'preserve',
  lazyHydrateThreads: true,
  chatWindowSize: DEFAULT_CHAT_WINDOW_SIZE,
  compressIdbStorage: true,
  kvCacheLayout: true,
  kvCacheAnchorTurns: 2,
  kvCacheStrideTurns: 8,
  memoryRecallMode: 'hybrid',
  memoryRecallTopK: DEFAULT_RECALL_TOP_K,
  memoryRecallBudget: DEFAULT_RECALL_BUDGET,
  ultraZenMode: false,
  tackRoom: DEFAULT_TACK_ROOM_SETTINGS,
  showExtrasTab: false,
  showExtrasScratchpad: false,
  showBubbleNames: true,
  bubbleToolsMode: 'default',
  showSidebarButton: true,
  showBrandLogo: true,
  hideNavLabels: false,
  onboardingSeen: false,
  showGuidedBeatBar: false,
  showFindButton: true,
  showOocButton: true,
  showCommandPaletteButton: true,
  showChatTreeTab: true,
  showMemoryTab: true,
  showTokensTab: true,
  showCardGalleryButton: true,
  showChatLorebookPanel: true,
  showCompareSwipesButton: true,
  ttsProvider: 'browser',
  ttsModel: 'tts-1',
  ttsVoice: 'alloy',
  sttModel: 'whisper-1',
  showQuickRepliesBar: false,
  quickReplies: [],
  regexRules: [],
};

export const DEFAULT_CUSTOM_CSS = `/* Stable Default Theme Variables — edit freely to customize every UI element */
:root {
  /* Backgrounds */
  /* --bg-app: #0b0a0c; */
  /* --bg-header: #0e0c10; */
  /* --bg-surface: #141216; */
  /* --bg-input: #0e0c10; */

  /* Accents & Typography */
  /* --accent: #d97a5c; */
  /* --text-primary: #f5efea; */
  /* --text-secondary: #c9beb9; */
  /* --text-muted: #8f8480; */
}
`;

export interface SableStoreState {
  characters: CharacterCard[];
  managedTags: string[];
  personas: UserPersona[];
  personaGroups: string[];
  defaultPersonaId: string;
  presets: SamplingPreset[];
  threads: ChatThread[];
  globalBook: CharacterBook;
  standaloneBooks: CharacterBook[];
  activeGlobalBookIds: string[];
  globalLoreSettings: GlobalLoreSettings;
  secrets: SecretEntry[];
  backendConfig: BackendConfig;
  settings: UserSettings;
  activeCharacterId: string;
  activeThreadId: string;
  activePersonaId: string;
  activePresetId: string;
}

export const STORAGE_KEY = 'sable.studio.v2';
export const DRAFT_STORAGE_PREFIX = 'stable.draft.';

export function clearDraftForThread(threadId: string): void {
  if (!threadId || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`${DRAFT_STORAGE_PREFIX}${threadId}`);
  } catch {
    // Ignore storage errors
  }
}

export function clearAllComposerDrafts(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(DRAFT_STORAGE_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage errors
  }
}

function stripCssComments(css: string): string {
  let out = css;
  let prev: string;
  do {
    prev = out;
    out = out.replace(/\/\*[\s\S]*?\*\//g, '');
  } while (out !== prev);
  return out;
}

function isCssNewline(ch: string): boolean {
  return ch === '\n' || ch === '\r' || ch === '\f';
}

function advanceCssStringEscape(src: string, idx: number): number {
  if (idx + 1 >= src.length) return 1;
  if (src[idx + 1] === '\r' && idx + 2 < src.length && src[idx + 2] === '\n') {
    return 3;
  }
  return 2;
}

function decodeCssEscapes(css: string): string {
  const withoutComments = stripCssComments(css);
  const escRe = /\\(?:([0-9a-fA-F]{1,6})[\t \r\n\f]?|(?:\r\n|[\n\r\f])|([^\n\r\f]))/y;
  let out = '';
  let quote: string | null = null;
  let i = 0;

  while (i < withoutComments.length) {
    const ch = withoutComments[i];
    if (ch === '\\') {
      escRe.lastIndex = i;
      const m = escRe.exec(withoutComments);
      if (m) {
        const hex = m[1];
        const escapedChar = m[2];
        let decoded = '';
        if (hex) {
          const code = parseInt(hex, 16);
          decoded =
            Number.isFinite(code) && code > 0 && code <= 0x10ffff
              ? String.fromCodePoint(code)
              : '\uFFFD';
        } else {
          decoded = escapedChar ?? '';
        }
        // Keep quote parity intact inside string tokens so escapes like \22 cannot desync scanners.
        if (quote && (decoded === '"' || decoded === "'" || decoded === '\\')) {
          out += `\\${decoded}`;
        } else if (quote && isCssNewline(decoded)) {
          out += ' ';
        } else {
          out += decoded;
        }
        i = escRe.lastIndex;
        continue;
      }
    }
    if (quote) {
      if (isCssNewline(ch) || ch === quote) {
        quote = null;
      }
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    }
    out += ch;
    i += 1;
  }

  return stripCssComments(out);
}

function stripStyleBreakout(css: string): string {
  let out = String(css || '');
  let prev: string;
  do {
    prev = out;
    out = out.replace(/<\/?\s*style\b[^>]*>?/gi, '').replace(/<\/style/gi, '');
  } while (out !== prev);
  return out;
}

function findBalancedCloseParen(src: string, openParenIdx: number): number {
  let depth = 1;
  let quote: string | null = null;
  for (let i = openParenIdx + 1; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\' && i + 1 < src.length) {
        i += advanceCssStringEscape(src, i) - 1;
        continue;
      }
      if (isCssNewline(ch) || ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findBalancedCloseBrace(src: string, openBraceIdx: number): number {
  let depth = 1;
  let quote: string | null = null;
  for (let i = openBraceIdx + 1; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\' && i + 1 < src.length) {
        i += advanceCssStringEscape(src, i) - 1;
        continue;
      }
      if (isCssNewline(ch) || ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function isAllowedCssUrlValue(rawInner: string): boolean {
  let cleaned = rawInner.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned) return false;
  if (/^#[a-zA-Z0-9_:-]+$/.test(cleaned)) return true;
  if (/^\/(?![/\\])[^\s"'<>()\\]*$/.test(cleaned)) {
    return !/^\/api(?:\/|$|\?|#)/i.test(cleaned);
  }

  const compact = cleaned.replace(/\s+/g, '');
  if (
    /^data:image\/(?:png|jpe?g|webp|gif|avif)[;,]/i.test(compact) ||
    /^data:(?:font\/(?:woff2?|ttf|otf|sfnt)|application\/(?:font-woff2?|font-ttf|font-sfnt|x-font-woff|x-font-ttf|vnd\.ms-fontobject))[;,]/i.test(
      compact
    )
  ) {
    return true;
  }
  return false;
}

function sanitizeCssUrlCalls(css: string): { text: string; blockedCount: number } {
  let out = '';
  let i = 0;
  let quote: string | null = null;
  let blockedCount = 0;
  const re = /(?:url|src)\s*\(/iy;

  while (i < css.length) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\' && i + 1 < css.length) {
        const step = advanceCssStringEscape(css, i);
        out += css.slice(i, i + step);
        i += step;
        continue;
      }
      out += ch;
      if (isCssNewline(ch) || ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    if ((ch === 'u' || ch === 'U' || ch === 's' || ch === 'S') && (i === 0 || !/[a-zA-Z0-9_-]/.test(css[i - 1]))) {
      re.lastIndex = i;
      const m = re.exec(css);
      if (m) {
        const openIdx = i + m[0].length - 1;
        const closeIdx = findBalancedCloseParen(css, openIdx);
        if (closeIdx === -1) {
          blockedCount += 1;
          out += 'none';
          break;
        }
        const inner = css.slice(openIdx + 1, closeIdx);
        if (isAllowedCssUrlValue(inner)) {
          out += css.slice(i, closeIdx + 1);
        } else {
          blockedCount += 1;
          out += 'none';
        }
        i = closeIdx + 1;
        continue;
      }
    }

    out += ch;
    i += 1;
  }

  return { text: out, blockedCount };
}

function hasUnsafeBareStringInImageSet(inner: string): boolean {
  if (/\bvar\s*\(/i.test(inner)) return true;
  const re = /(["'])((?:\\.|(?!\1)[^\\])*)\1/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(inner)) !== null) {
    const before = inner.slice(0, m.index).trimEnd();
    if (/type\s*\($/i.test(before)) {
      continue;
    }
    if (!isAllowedCssUrlValue(m[0])) {
      return true;
    }
  }
  return false;
}

function sanitizeCssImageSetCalls(css: string): string {
  let out = '';
  let i = 0;
  let quote: string | null = null;
  const re = /(?:(?:(?:-webkit-|-moz-)?(?:image-set|cross-fade)|image)\s*\()/iy;

  while (i < css.length) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\' && i + 1 < css.length) {
        const step = advanceCssStringEscape(css, i);
        out += css.slice(i, i + step);
        i += step;
        continue;
      }
      out += ch;
      if (isCssNewline(ch) || ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    if (
      (i === 0 || !/[a-zA-Z0-9_-]/.test(css[i - 1])) &&
      (ch === '-' || ch === 'i' || ch === 'I' || ch === 'c' || ch === 'C')
    ) {
      re.lastIndex = i;
      const m = re.exec(css);
      if (m) {
        const openIdx = i + m[0].length - 1;
        const closeIdx = findBalancedCloseParen(css, openIdx);
        if (closeIdx === -1) {
          out += 'none';
          break;
        }
        const inner = css.slice(openIdx + 1, closeIdx);
        const urlSan = sanitizeCssUrlCalls(inner);
        if (urlSan.blockedCount > 0 || hasUnsafeBareStringInImageSet(urlSan.text)) {
          out += 'none';
        } else {
          out += `${css.slice(i, openIdx + 1)}${urlSan.text})`;
        }
        i = closeIdx + 1;
        continue;
      }
    }

    out += ch;
    i += 1;
  }

  return out;
}

function stripCssAtImports(css: string): string {
  let out = '';
  let i = 0;
  let quote: string | null = null;
  while (i < css.length) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\' && i + 1 < css.length) {
        const step = advanceCssStringEscape(css, i);
        out += css.slice(i, i + step);
        i += step;
        continue;
      }
      out += ch;
      if (isCssNewline(ch) || ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '@' && /^@import\b/i.test(css.slice(i, i + 16))) {
      let j = i + 7;
      let innerQuote: string | null = null;
      let parenDepth = 0;
      while (j < css.length) {
        const c = css[j];
        if (innerQuote) {
          if (c === '\\' && j + 1 < css.length) {
            j += advanceCssStringEscape(css, j);
            continue;
          }
          if (isCssNewline(c) || c === innerQuote) {
            innerQuote = null;
            if (isCssNewline(c) && parenDepth === 0) break;
          }
          j += 1;
          continue;
        }
        if (c === '"' || c === "'") {
          innerQuote = c;
        } else if (c === '(') {
          parenDepth += 1;
        } else if (c === ')') {
          if (parenDepth > 0) parenDepth -= 1;
        } else if (parenDepth === 0 && (c === ';' || c === '\n' || c === '\r')) {
          if (c === ';') j += 1;
          break;
        }
        j += 1;
      }
      out += '/* external @import blocked */';
      i = j;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function stripUnsafeFontFaceBlocks(css: string): string {
  let out = '';
  let i = 0;
  let quote: string | null = null;
  while (i < css.length) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\' && i + 1 < css.length) {
        const step = advanceCssStringEscape(css, i);
        out += css.slice(i, i + step);
        i += step;
        continue;
      }
      out += ch;
      if (isCssNewline(ch) || ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '@') {
      const m = /^@font-face\s*\{/i.exec(css.slice(i, i + 32));
      if (m) {
        const openBrace = i + m[0].length - 1;
        const closeBrace = findBalancedCloseBrace(css, openBrace);
        if (closeBrace === -1) {
          out += '/* external @font-face blocked */';
          break;
        }
        const body = css.slice(openBrace + 1, closeBrace);
        const sanitized = sanitizeCssUrlCalls(body);
        if (sanitized.blockedCount > 0) {
          out += '/* external @font-face blocked */';
        } else {
          out += css.slice(i, closeBrace + 1);
        }
        i = closeBrace + 1;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function sanitizeCustomCssForPrivacy(css: string, forbidExternalMedia: boolean): string {
  const safeStyleTag = stripStyleBreakout(css);
  if (!forbidExternalMedia) return safeStyleTag;
  const decoded = decodeCssEscapes(safeStyleTag);
  const withoutImports = stripCssAtImports(decoded);
  const withoutUnsafeFontFaces = stripUnsafeFontFaceBlocks(withoutImports);
  const withoutUnsafeImageSets = sanitizeCssImageSetCalls(withoutUnsafeFontFaces);
  const withoutUnsafeUrls = sanitizeCssUrlCalls(withoutUnsafeImageSets).text;
  return stripStyleBreakout(withoutUnsafeUrls);
}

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
  if (
    shape === 'square' ||
    shape === 'circle' ||
    shape === 'rounded' ||
    shape === 'squircle' ||
    shape === 'rectangle' ||
    shape === 'diamond' ||
    shape === 'hexagon' ||
    shape === 'octagon' ||
    shape === 'arch' ||
    shape === 'none'
  ) {
    return shape;
  }
  return 'rounded';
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
    thread.lastSpeakerName === undefined
  ) {
    return thread;
  }
  const { _summaryOnly, messageCount, lastMessagePreview, lastSpeakerName, ...clean } = thread;
  void _summaryOnly;
  void messageCount;
  void lastMessagePreview;
  void lastSpeakerName;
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
      ? parsed.characters.filter(
          (c): c is CharacterCard => Boolean(c && typeof c === 'object' && typeof c.id === 'string')
        )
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
        avatarPlacement: normalizeAvatarPlacement(rawSettings.avatarPlacement),
        avatarScale: clampAvatarScale(rawSettings.avatarScale),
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
            : true,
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
        ttsProvider: rawSettings.ttsProvider === 'openai' ? 'openai' : 'browser',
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
          ? rawSettings.quickReplies.filter(
              (q) =>
                Boolean(
                  q &&
                    typeof q.id === 'string' &&
                    typeof q.label === 'string' &&
                    typeof q.command === 'string'
                )
            )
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

export type StreamCallbacks = {
  onDelta: (chunk: string) => void;
  onReasoningDelta?: (chunk: string) => void;
  onUsage?: (usage: GenerationUsage) => void;
  signal?: AbortSignal;
};

function extractGenerationUsage(raw: unknown, mode: 'proxy' | 'openai-direct'): GenerationUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  if (mode === 'proxy') {
    const p = typeof rec.promptTokens === 'number' && Number.isFinite(rec.promptTokens) ? rec.promptTokens : undefined;
    const c = typeof rec.completionTokens === 'number' && Number.isFinite(rec.completionTokens) ? rec.completionTokens : undefined;
    return p !== undefined || c !== undefined ? { promptTokens: p, completionTokens: c } : undefined;
  }
  const p = typeof rec.prompt_tokens === 'number' && Number.isFinite(rec.prompt_tokens) ? rec.prompt_tokens : undefined;
  const c = typeof rec.completion_tokens === 'number' && Number.isFinite(rec.completion_tokens) ? rec.completion_tokens : undefined;
  return p !== undefined || c !== undefined ? { promptTokens: p, completionTokens: c } : undefined;
}

async function readSseStream(
  response: Response,
  onDelta: (delta: string) => void,
  mode: 'proxy' | 'openai-direct',
  onReasoningDelta?: (delta: string) => void,
  onUsage?: (usage: GenerationUsage) => void
) {
  if (!response.body) {
    throw new Error('Streaming response body is empty.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  let sawDone = false;
  let failed = false;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const payloadStr = line.slice(5).trim();
    if (!payloadStr) return;
    if (payloadStr === '[DONE]') {
      sawDone = true;
      return;
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(payloadStr);
    } catch {
      return;
    }

    if (typeof parsed.error === 'string' && parsed.error) {
      throw new Error(parsed.error);
    }

    if (mode === 'proxy') {
      if (typeof parsed.reasoning === 'string' && parsed.reasoning.length > 0) {
        onReasoningDelta?.(parsed.reasoning);
      }
      if (typeof parsed.delta === 'string' && parsed.delta.length > 0) {
        onDelta(parsed.delta);
      }
      const usage = extractGenerationUsage(parsed.usage, 'proxy');
      if (usage) onUsage?.(usage);
    } else {
      const choices = parsed.choices as
        | Array<{
            delta?: { content?: string; reasoning_content?: string; reasoning?: string };
            text?: string;
          }>
        | undefined;
      const reasoningDelta =
        choices?.[0]?.delta?.reasoning_content ??
        choices?.[0]?.delta?.reasoning ??
        '';
      if (typeof reasoningDelta === 'string' && reasoningDelta.length > 0) {
        onReasoningDelta?.(reasoningDelta);
      }
      const delta =
        choices?.[0]?.delta?.content ??
        choices?.[0]?.text ??
        (typeof parsed.content === 'string' ? parsed.content : '');
      if (typeof delta === 'string' && delta.length > 0) {
        onDelta(delta);
      }
      const usage = extractGenerationUsage(parsed.usage, 'openai-direct');
      if (usage) onUsage?.(usage);
    }
  };

  try {
    while (!sawDone) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let lineStart = 0;
      let nlIdx = buffer.indexOf('\n', lineStart);
      while (nlIdx !== -1) {
        const rawLine = buffer.slice(lineStart, nlIdx);
        lineStart = nlIdx + 1;
        processLine(rawLine);
        if (sawDone) break;
        nlIdx = buffer.indexOf('\n', lineStart);
      }

      if (lineStart > 0) {
        buffer = buffer.slice(lineStart);
      }
      if (buffer.length > 512_000) {
        throw new Error('Streaming response line exceeded safety limit.');
      }
    }

    if (!sawDone) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        processLine(buffer);
      }
    }
  } catch (err) {
    failed = true;
    throw err;
  } finally {
    if (sawDone || failed) {
      await reader.cancel().catch(() => {});
    }
    reader.releaseLock();
  }
}

export async function streamCompletion(params: {
  assembled: AssembledPrompt;
  preset: SamplingPreset;
  backend: BackendConfig;
  secrets?: SecretEntry[];
  callbacks: StreamCallbacks;
}): Promise<void> {
  const { assembled, preset, backend, secrets = [], callbacks } = params;
  const resolvedSampling = resolveSamplingParams(preset);
  const enableStreaming = backend.enableStreaming !== false;
  const requestReasoning = backend.reasoning?.requestReasoning !== false;
  const seed =
    typeof preset.seed === 'number' && Number.isFinite(preset.seed) && preset.seed > 0
      ? Math.floor(preset.seed)
      : undefined;

  if (backend.activeBackend === 'gemini') {
    const overrideApiKey = resolveSecretKey(secrets, backend.geminiSecretId);
    const stopStrings = Array.isArray(preset.stopStrings)
      ? preset.stopStrings.map((s) => s.trim()).filter(Boolean)
      : [];
    const allowSamplingOverrides = !isGeminiSamplingOverrideUnsupported(backend.geminiModel);
    const geminiExtra = sanitizeAdditionalParamsJson(backend.geminiAdditionalParamsJson);
    const resp = await fetch('/api/chat/gemini', {
      method: 'POST',
      headers: buildProxyHeaders(),
      signal: callbacks.signal,
      body: JSON.stringify({
        model: backend.geminiModel,
        overrideApiKey: overrideApiKey || undefined,
        systemInstruction: assembled.systemInstruction,
        ...(assembled.postHistoryInstructions
          ? { postHistoryInstructions: assembled.postHistoryInstructions }
          : {}),
        messages: assembled.messages,
        thinkingLevel: requestReasoning ? preset.thinkingLevel : 'minimal',
        requestReasoning,
        stream: enableStreaming,
        ...(allowSamplingOverrides
          ? {
              temperature: resolvedSampling.temperature,
              topP: resolvedSampling.topP,
            }
          : {}),
        maxTokens: preset.maxTokens > 0 ? Math.floor(preset.maxTokens) : undefined,
        stopStrings: stopStrings.length > 0 ? stopStrings : undefined,
        seed,
        ...(geminiExtra.ok && Object.keys(geminiExtra.params).length > 0
          ? { additionalParams: geminiExtra.params }
          : {}),
      }),
    });

    if (!resp.ok) {
      handleProxyUnauthorized(resp);
      const errBody = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
      throw new Error(errBody.error || `Gemini request failed (${resp.status}).`);
    }

    if (!enableStreaming) {
      const json = (await resp.json()) as { delta?: string; reasoning?: string; error?: string; usage?: unknown };
      if (json.reasoning) callbacks.onReasoningDelta?.(json.reasoning);
      if (json.delta) callbacks.onDelta(json.delta);
      const usage = extractGenerationUsage(json.usage, 'proxy');
      if (usage) callbacks.onUsage?.(usage);
      if (json.error) throw new Error(json.error);
      return;
    }

    await readSseStream(resp, callbacks.onDelta, 'proxy', callbacks.onReasoningDelta, callbacks.onUsage);
    return;
  }

  if (backend.activeBackend === 'anthropic') {
    const cfg = backend.anthropic ?? DEFAULT_BACKEND_CONFIG.anthropic!;
    const resolvedApiKey = resolveSecretKey(secrets, cfg.secretId, cfg.apiKey);
    if (!resolvedApiKey) {
      throw new Error('Add or select an Anthropic API key in Connections → Secrets Vault.');
    }
    const stopStrings = Array.isArray(preset.stopStrings)
      ? preset.stopStrings.map((s) => s.trim()).filter(Boolean)
      : [];
    const thinkingBudget =
      requestReasoning && typeof cfg.thinkingBudgetTokens === 'number' && cfg.thinkingBudgetTokens >= 1024
        ? Math.floor(cfg.thinkingBudgetTokens)
        : 0;
    const anthropicExtra = sanitizeAdditionalParamsJson(cfg.additionalParamsJson);
    const resp = await fetch('/api/chat/anthropic', {
      method: 'POST',
      headers: buildProxyHeaders(),
      signal: callbacks.signal,
      body: JSON.stringify({
        baseUrl: cfg.baseUrl || 'https://api.anthropic.com',
        model: cfg.model || 'claude-sonnet-5-6',
        apiKey: resolvedApiKey,
        systemInstruction: assembled.systemInstruction,
        ...(assembled.postHistoryInstructions
          ? { postHistoryInstructions: assembled.postHistoryInstructions }
          : {}),
        messages: assembled.messages,
        maxTokens: resolvedSampling.maxTokens ?? 2048,
        ...(thinkingBudget === 0
          ? {
              temperature: Math.min(1, resolvedSampling.temperature),
              topP: resolvedSampling.topP,
            }
          : { thinkingBudgetTokens: thinkingBudget }),
        enablePromptCaching: cfg.enablePromptCaching !== false,
        stopStrings: stopStrings.length > 0 ? stopStrings : undefined,
        stream: enableStreaming,
        ...(anthropicExtra.ok && Object.keys(anthropicExtra.params).length > 0
          ? { additionalParams: anthropicExtra.params }
          : {}),
      }),
    });

    if (!resp.ok) {
      handleProxyUnauthorized(resp);
      const errBody = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
      throw new Error(errBody.error || `Anthropic request failed (${resp.status}).`);
    }

    if (!enableStreaming) {
      const json = (await resp.json()) as { delta?: string; reasoning?: string; error?: string; usage?: unknown };
      if (json.reasoning && requestReasoning) callbacks.onReasoningDelta?.(json.reasoning);
      if (json.delta) callbacks.onDelta(json.delta);
      const usage = extractGenerationUsage(json.usage, 'proxy');
      if (usage) callbacks.onUsage?.(usage);
      if (json.error) throw new Error(json.error);
      return;
    }

    await readSseStream(
      resp,
      callbacks.onDelta,
      'proxy',
      requestReasoning ? callbacks.onReasoningDelta : undefined,
      callbacks.onUsage
    );
    return;
  }

  const endpointCfg =
    backend.activeBackend === 'llamacpp' ? backend.llamaCpp : backend.openaiCompat;

  if (!endpointCfg.baseUrl.trim()) {
    throw new Error('Please configure a Base URL for your selected endpoint.');
  }

  const resolvedApiKey = resolveSecretKey(secrets, endpointCfg.secretId, endpointCfg.apiKey);

  const useInstruct =
    Boolean(backend.contextTemplate?.useInstructFormatting) && Boolean(assembled.instructPrompt);
  const stopStrings = Array.isArray(preset.stopStrings)
    ? preset.stopStrings.map((s) => s.trim()).filter(Boolean)
    : [];
  const effectiveSamplerMode = resolveSamplerMode(endpointCfg.baseUrl, endpointCfg.samplerMode);
  const isStrictOpenAi = effectiveSamplerMode === 'strict-openai';

  if (endpointCfg.directBrowser) {
    const cleanBase = normalizeDirectBrowserBaseUrl(endpointCfg.baseUrl);
    const parsedDirect = new URL(cleanBase);
    const cleanPath = parsedDirect.pathname.replace(/\/+$/, '');
    const suffixName = useInstruct ? 'completions' : 'chat/completions';
    const nextPath =
      cleanPath.endsWith('/chat/completions') || cleanPath.endsWith('/completions')
        ? cleanPath
        : resolveOpenAiSubpath(cleanPath, suffixName, parsedDirect.hostname);
    parsedDirect.pathname = nextPath;
    const url = parsedDirect.toString();

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: enableStreaming ? 'text/event-stream' : 'application/json',
    };
    if (resolvedApiKey) {
      headers.Authorization = `Bearer ${resolvedApiKey}`;
    }

    const mappedTurns = assembled.messages.map((m) => {
      if (!m.attachments || m.attachments.length === 0) {
        return { role: m.role, content: m.content };
      }
      const parts: Array<Record<string, unknown>> = [];
      if (m.content) parts.push({ type: 'text', text: m.content });
      for (const att of m.attachments) {
        parts.push({
          type: 'image_url',
          image_url: { url: `data:${att.mimeType};base64,${att.dataBase64}` },
        });
      }
      return { role: m.role, content: parts };
    });

    const phiRaw = (assembled.postHistoryInstructions ?? '').trim();
    const messages: Array<{ role: string; content: string | Array<Record<string, unknown>> }> = [];
    if (assembled.systemInstruction) {
      let sysText = assembled.systemInstruction;
      if (phiRaw && sysText.endsWith(phiRaw)) {
        sysText = sysText.slice(0, sysText.length - phiRaw.length).trimEnd();
      }
      if (sysText.trim()) {
        messages.push({ role: 'system', content: sysText });
      }
    }
    messages.push(...mappedTurns);
    if (phiRaw) {
      messages.push({ role: 'system', content: phiRaw });
    }

    const payload: Record<string, unknown> = {
      model: endpointCfg.model || 'local-model',
      ...(useInstruct ? { prompt: assembled.instructPrompt } : { messages }),
      stream: enableStreaming,
      temperature: resolvedSampling.temperature,
      top_p: resolvedSampling.topP,
    };
    if (!isStrictOpenAi) {
      if (resolvedSampling.topK > 0) payload.top_k = resolvedSampling.topK;
      if (resolvedSampling.minP >= 0 && resolvedSampling.minP <= 1) payload.min_p = resolvedSampling.minP;
      if (resolvedSampling.repetitionPenalty !== 1) {
        payload.repeat_penalty = resolvedSampling.repetitionPenalty;
      }
      if (typeof preset.typicalP === 'number' && Number.isFinite(preset.typicalP) && preset.typicalP > 0 && preset.typicalP < 1) {
        payload.typical_p = preset.typicalP;
      }
      if (typeof preset.tfsZ === 'number' && Number.isFinite(preset.tfsZ) && preset.tfsZ > 0 && preset.tfsZ < 1) {
        payload.tfs_z = preset.tfsZ;
      }
      if (typeof preset.xtcThreshold === 'number' && Number.isFinite(preset.xtcThreshold) && preset.xtcThreshold > 0) {
        payload.xtc_threshold = preset.xtcThreshold;
      }
      if (typeof preset.xtcProbability === 'number' && Number.isFinite(preset.xtcProbability) && preset.xtcProbability > 0) {
        payload.xtc_probability = preset.xtcProbability;
      }
    }
    if (resolvedSampling.maxTokens !== undefined) {
      payload.max_tokens = resolvedSampling.maxTokens;
    }
    if (seed !== undefined) payload.seed = seed;
    if (typeof preset.frequencyPenalty === 'number' && Number.isFinite(preset.frequencyPenalty) && preset.frequencyPenalty !== 0) {
      payload.frequency_penalty = preset.frequencyPenalty;
    }
    if (typeof preset.presencePenalty === 'number' && Number.isFinite(preset.presencePenalty) && preset.presencePenalty !== 0) {
      payload.presence_penalty = preset.presencePenalty;
    }
    if (stopStrings.length > 0) payload.stop = stopStrings;
    const directExtra = sanitizeAdditionalParamsJson(endpointCfg.additionalParamsJson);
    if (directExtra.ok) {
      for (const [key, val] of Object.entries(directExtra.params)) {
        payload[key] = val;
      }
    }

    const resp = await fetch(url, {
      method: 'POST',
      headers,
      signal: callbacks.signal,
      body: JSON.stringify(payload),
    });

    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new Error(txt || `Endpoint returned HTTP ${resp.status}`);
    }

    if (!enableStreaming) {
      const json = (await resp.json()) as {
        choices?: Array<{
          message?: { content?: string; reasoning_content?: string; reasoning?: string };
          text?: string;
        }>;
        usage?: unknown;
      };
      const reasoning =
        json?.choices?.[0]?.message?.reasoning_content ??
        json?.choices?.[0]?.message?.reasoning ??
        '';
      const content = json?.choices?.[0]?.message?.content ?? json?.choices?.[0]?.text ?? '';
      if (reasoning && requestReasoning) callbacks.onReasoningDelta?.(reasoning);
      if (content) callbacks.onDelta(content);
      const usage = extractGenerationUsage(json.usage, 'openai-direct');
      if (usage) callbacks.onUsage?.(usage);
      return;
    }

    await readSseStream(
      resp,
      callbacks.onDelta,
      'openai-direct',
      requestReasoning ? callbacks.onReasoningDelta : undefined,
      callbacks.onUsage
    );
    return;
  }

  const openAiExtra = sanitizeAdditionalParamsJson(endpointCfg.additionalParamsJson);
  const resp = await fetch('/api/chat/openai', {
    method: 'POST',
    headers: buildProxyHeaders(),
    signal: callbacks.signal,
    body: JSON.stringify({
      baseUrl: endpointCfg.baseUrl,
      model: endpointCfg.model,
      apiKey: resolvedApiKey,
      systemInstruction: assembled.systemInstruction,
      ...(assembled.postHistoryInstructions
        ? { postHistoryInstructions: assembled.postHistoryInstructions }
        : {}),
      messages: assembled.messages,
      maxTokens: resolvedSampling.maxTokens ?? 0,
      temperature: resolvedSampling.temperature,
      topP: resolvedSampling.topP,
      topK: resolvedSampling.topK,
      minP: resolvedSampling.minP,
      repetitionPenalty: resolvedSampling.repetitionPenalty,
      stream: enableStreaming,
      samplerMode: effectiveSamplerMode,
      seed,
      requestReasoning,
      instructPrompt: useInstruct ? assembled.instructPrompt : undefined,
      typicalP: preset.typicalP,
      tfsZ: preset.tfsZ,
      frequencyPenalty: preset.frequencyPenalty,
      presencePenalty: preset.presencePenalty,
      xtcThreshold: preset.xtcThreshold,
      xtcProbability: preset.xtcProbability,
      stopStrings: stopStrings.length > 0 ? stopStrings : undefined,
      ...(openAiExtra.ok && Object.keys(openAiExtra.params).length > 0
        ? { additionalParams: openAiExtra.params }
        : {}),
    }),
  });

  if (!resp.ok) {
    handleProxyUnauthorized(resp);
    const errBody = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
    throw new Error(errBody.error || `Endpoint request failed (${resp.status}).`);
  }

  if (!enableStreaming) {
    const json = (await resp.json()) as { delta?: string; reasoning?: string; error?: string; usage?: unknown };
    if (json.reasoning && requestReasoning) callbacks.onReasoningDelta?.(json.reasoning);
    if (json.delta) callbacks.onDelta(json.delta);
    const usage = extractGenerationUsage(json.usage, 'proxy');
    if (usage) callbacks.onUsage?.(usage);
    if (json.error) throw new Error(json.error);
    return;
  }

  await readSseStream(
    resp,
    callbacks.onDelta,
    'proxy',
    requestReasoning ? callbacks.onReasoningDelta : undefined,
    callbacks.onUsage
  );
}

/**
 * Runs a single background completion (e.g., rolling memory summary or impersonation draft)
 * without polluting chat history. Always forces non-streaming reasoning-off for speed.
 */
export async function runQuietPrompt(params: {
  prompt: string;
  systemInstruction?: string;
  preset: SamplingPreset;
  backend: BackendConfig;
  secrets?: SecretEntry[];
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<string> {
  const { prompt, systemInstruction = '', preset, backend, secrets = [], maxTokens = 400, signal } = params;
  let result = '';
  // Non-Helium Gemini models clamp minimal thinking to 'low', which consumes part of max_output_tokens.
  const effectiveMaxTokens =
    backend.activeBackend === 'gemini' && !supportsGeminiMinimalThinking(backend.geminiModel) && maxTokens > 0
      ? Math.max(maxTokens, 1024)
      : maxTokens;
  const quietPreset: SamplingPreset = {
    ...preset,
    maxTokens: effectiveMaxTokens,
    thinkingLevel: 'minimal',
  };
  const quietBackend: BackendConfig = {
    ...backend,
    enableStreaming: false,
    reasoning: backend.reasoning
      ? { ...backend.reasoning, requestReasoning: false }
      : undefined,
    contextTemplate: backend.contextTemplate
      ? { ...backend.contextTemplate, useInstructFormatting: false }
      : undefined,
  };
  await streamCompletion({
    assembled: {
      systemInstruction,
      messages: [{ role: 'user', content: prompt }],
      sections: [],
      triggeredLore: [],
      totalTokens: Math.ceil((systemInstruction.length + prompt.length) / 4),
    },
    preset: quietPreset,
    backend: quietBackend,
    secrets,
    callbacks: {
      signal,
      onDelta: (chunk) => {
        result += chunk;
      },
    },
  });
  return result.trim();
}

export function normalizeDirectBrowserBaseUrl(rawBaseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl.trim());
  } catch {
    throw new Error('Invalid endpoint URL. Include http:// or https://.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Endpoint URL must use http:// or https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials in endpoint URL are not allowed.');
  }
  parsed.hash = '';
  parsed.search = '';
  const pathOnly = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${pathOnly}`;
}

export async function fetchAvailableModelsDetailed(params: {
  baseUrl: string;
  apiKey: string;
  directBrowser: boolean;
}): Promise<{ models: string[]; entries: DiscoveredModelInfo[] }> {
  const { baseUrl, apiKey, directBrowser } = params;
  if (!baseUrl.trim()) throw new Error('Enter a Base URL first.');

  if (directBrowser) {
    const cleanBase = normalizeDirectBrowserBaseUrl(baseUrl);
    const parsed = new URL(cleanBase);
    const p = parsed.pathname.replace(/\/+$/, '');
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;

    const tryDirectJson = async (pathname: string) => {
      const candidate = new URL(cleanBase);
      candidate.pathname = pathname;
      const url = candidate.toString();
      const resp = await fetch(url, { headers });
      if (!resp.ok) return { ok: false as const, status: resp.status, url, json: null as unknown };
      const json = await resp.json().catch(() => null);
      return { ok: true as const, status: resp.status, url, json };
    };

    const primaryPath = resolveOpenAiSubpath(p, 'models', parsed.hostname);
    const primary = await tryDirectJson(primaryPath);
    if (primary.ok && primary.json) {
      const normalized = normalizeDiscoveredModelsPayload(primary.json);
      if (normalized.models.length > 0) return normalized;
    }

    const rootBase = p.endsWith('/v1') ? p.slice(0, -3) : '';
    for (const fallbackPath of [`${rootBase}/api/tags`, `${rootBase}/api/v1/model`]) {
      const fb = await tryDirectJson(fallbackPath).catch(() => null);
      if (fb?.ok && fb.json) {
        const normalized = normalizeDiscoveredModelsPayload(fb.json);
        if (normalized.models.length > 0) return normalized;
      }
    }

    if (!primary.ok) {
      throw new Error(`HTTP ${primary.status} from ${primary.url}`);
    }
    return { models: [], entries: [] };
  }

  const resp = await fetch('/api/models/openai', {
    method: 'POST',
    headers: buildProxyHeaders(),
    body: JSON.stringify({ baseUrl, apiKey }),
  });
  if (!resp.ok) handleProxyUnauthorized(resp);
  const json = await resp.json();
  if (!resp.ok) throw new Error(json.error || `HTTP ${resp.status}`);
  const models: string[] = Array.isArray(json.models) ? json.models : [];
  const entries: DiscoveredModelInfo[] = Array.isArray(json.entries)
    ? json.entries
    : models.map((id) => ({ id }));
  return { models, entries };
}

export async function fetchAvailableModels(params: {
  baseUrl: string;
  apiKey: string;
  directBrowser: boolean;
}): Promise<string[]> {
  const res = await fetchAvailableModelsDetailed(params);
  return res.models;
}

export async function fetchProviderModelCatalog(params: {
  backend: BackendConfig;
  secrets: SecretEntry[];
}): Promise<{ models: string[]; entries: DiscoveredModelInfo[] }> {
  const { backend, secrets } = params;

  if (backend.activeBackend === 'gemini') {
    const overrideApiKey = resolveSecretKey(secrets, backend.geminiSecretId);
    const resp = await fetch('/api/models/gemini', {
      method: 'POST',
      headers: buildProxyHeaders(),
      body: JSON.stringify({
        overrideApiKey: overrideApiKey || undefined,
      }),
    });
    if (!resp.ok) handleProxyUnauthorized(resp);
    const json = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
    if (!resp.ok) throw new Error(json.error || `Failed to list Gemini models (${resp.status}).`);
    const models: string[] = Array.isArray(json.models) ? json.models : [];
    const entries: DiscoveredModelInfo[] = Array.isArray(json.entries)
      ? json.entries
      : models.map((id) => ({ id }));
    saveCachedModelCatalog('gemini', undefined, entries);
    return { models, entries };
  }

  if (backend.activeBackend === 'anthropic') {
    const cfg = backend.anthropic ?? DEFAULT_BACKEND_CONFIG.anthropic!;
    const resolvedApiKey = resolveSecretKey(secrets, cfg.secretId, cfg.apiKey);
    if (!resolvedApiKey) {
      throw new Error('Add or select an Anthropic API key in Secrets Vault first.');
    }
    const baseUrl = cfg.baseUrl || 'https://api.anthropic.com';
    const resp = await fetch('/api/models/anthropic', {
      method: 'POST',
      headers: buildProxyHeaders(),
      body: JSON.stringify({ baseUrl, apiKey: resolvedApiKey }),
    });
    if (!resp.ok) handleProxyUnauthorized(resp);
    const json = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
    if (!resp.ok) throw new Error(json.error || `Failed to list Anthropic models (${resp.status}).`);
    const models: string[] = Array.isArray(json.models) ? json.models : [];
    const entries: DiscoveredModelInfo[] = Array.isArray(json.entries)
      ? json.entries
      : models.map((id) => ({ id }));
    saveCachedModelCatalog('anthropic', baseUrl, entries);
    return { models, entries };
  }

  const isLlama = backend.activeBackend === 'llamacpp';
  const cfg = isLlama ? backend.llamaCpp : backend.openaiCompat;
  const resolvedApiKey = resolveSecretKey(secrets, cfg.secretId, cfg.apiKey);
  const res = await fetchAvailableModelsDetailed({
    baseUrl: cfg.baseUrl,
    apiKey: resolvedApiKey,
    directBrowser: cfg.directBrowser,
  });
  saveCachedModelCatalog(isLlama ? 'llamacpp' : 'openai', cfg.baseUrl, res.entries);
  return res;
}

export async function testBackendConnection(params: {
  backend: BackendConfig;
  secrets: SecretEntry[];
}): Promise<{ ok: boolean; message: string; models?: string[]; entries?: DiscoveredModelInfo[] }> {
  const { backend, secrets } = params;

  if (backend.activeBackend === 'gemini') {
    const overrideApiKey = resolveSecretKey(secrets, backend.geminiSecretId);
    const [probeResp, catalogRes] = await Promise.all([
      fetch('/api/test/gemini', {
        method: 'POST',
        headers: buildProxyHeaders(),
        body: JSON.stringify({
          model: backend.geminiModel,
          overrideApiKey: overrideApiKey || undefined,
        }),
      }),
      fetchProviderModelCatalog({ backend, secrets }).catch(() => null),
    ]);
    if (!probeResp.ok) handleProxyUnauthorized(probeResp);
    const json = await probeResp.json().catch(() => ({ error: `HTTP ${probeResp.status}` }));
    if (!probeResp.ok || !json.ok) {
      throw new Error(json.error || `Gemini check failed (${probeResp.status}).`);
    }
    const modelCount = catalogRes?.models.length ?? 0;
    return {
      ok: true,
      ...(catalogRes ? { models: catalogRes.models, entries: catalogRes.entries } : {}),
      message:
        modelCount > 0
          ? `Connected to Google AI Studio (${json.model ?? backend.geminiModel}) · ${modelCount} live models.`
          : `Connected to Google AI Studio (${json.model ?? backend.geminiModel}).`,
    };
  }

  if (backend.activeBackend === 'anthropic') {
    const cfg = backend.anthropic ?? DEFAULT_BACKEND_CONFIG.anthropic!;
    const resolvedApiKey = resolveSecretKey(secrets, cfg.secretId, cfg.apiKey);
    if (!resolvedApiKey) {
      throw new Error('Add or select an Anthropic API key in Secrets Vault first.');
    }
    const [probeResp, catalogRes] = await Promise.all([
      fetch('/api/test/anthropic', {
        method: 'POST',
        headers: buildProxyHeaders(),
        body: JSON.stringify({
          baseUrl: cfg.baseUrl || 'https://api.anthropic.com',
          model: cfg.model || 'claude-sonnet-5-6',
          apiKey: resolvedApiKey,
        }),
      }),
      fetchProviderModelCatalog({ backend, secrets }).catch(() => null),
    ]);
    if (!probeResp.ok) handleProxyUnauthorized(probeResp);
    const json = await probeResp.json().catch(() => ({ error: `HTTP ${probeResp.status}` }));
    if (!probeResp.ok || !json.ok) {
      throw new Error(json.error || `Anthropic check failed (${probeResp.status}).`);
    }
    const modelCount = catalogRes?.models.length ?? 0;
    return {
      ok: true,
      ...(catalogRes ? { models: catalogRes.models, entries: catalogRes.entries } : {}),
      message:
        modelCount > 0
          ? `Connected to Anthropic (${json.model ?? cfg.model}) · ${modelCount} live models.`
          : `Connected to Anthropic (${json.model ?? cfg.model}).`,
    };
  }

  const res = await fetchProviderModelCatalog({ backend, secrets });

  return {
    ok: true,
    models: res.models,
    entries: res.entries,
    message:
      res.models.length > 0
        ? `Connected · ${res.models.length} model${res.models.length === 1 ? '' : 's'} reachable.`
        : 'Connected cleanly (endpoint returned 0 listed models).',
  };
}
