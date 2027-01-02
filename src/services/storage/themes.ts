import type {
  BackendConfig,
  CharacterBook,
  CharacterCard,
  ChatThread,
  GlobalLoreSettings,
  ThemeId,
  UserPersona,
  UserSettings,
} from '../../types/sable';
import { findMatchingCssPresetMeta, type CustomCssPreset } from '../../core/cssPresetMeta';
import { DEFAULT_RECALL_BUDGET, DEFAULT_RECALL_TOP_K } from '../../core/recallLite';
import { DEFAULT_CHAT_WINDOW_SIZE } from '../../core/chatWindow';
import { DEFAULT_TACK_ROOM_SETTINGS } from '../../core/tackRoom';
import type { SamplingPreset, SecretEntry, SyncTombstones } from '../../types/sable';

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
  avatarShape: 'square',
  avatarCornerRadius: 20,
  avatarFitMode: 'fill',
  avatarBorderStyle: 'subtle',
  avatarPlacement: 'above',
  avatarScale: 100,
  themeColorOverrides: {},
  customFormatSwatches: {},
  shellId: 'stable',
  shellPrefs: {
    railCollapsed: false,
    chatCastOpen: true,
    chatInspectorOpen: true,
    charactersDossierOpen: true,
    systemSubTab: 'sampling',
    providerSubTab: 'profile',
    settingsCategory: 'appearance',
  },
  experiencePresetId: 'balanced',
  experienceConfig: {
    measure: 'standard',
    density: 'balanced',
    corners: 'theme',
    surface: 'hairline',
    texture: 'none',
    motion: 'expressive',
    compactComposer: false,
    accentOverride: '',
  },
  customExperiences: [],
  bubbleAlignment: 'default',
  colorfulEditing: true,
  stripSpeakerPrefix: true,
  wrapCodeBlocks: true,
  formatInMonospace: false,
  showTimestamps: false,
  showMessageIds: false,
  showGenStats: false,
  enableVoiceAndAudio: false,
  enableCrossDeviceSync: false,
  enableTts: false,
  enableSwipeTabSwitch: false,
  autoSummarizeEvery: 0,
  importCardTags: 'ask',
  preferCharPrompt: true,
  preferCharInstructions: true,
  spoilerFreeMode: false,
  customCss: '',
  customCssDisabled: false,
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
  ttsComputeBackend: 'auto',
  ttsCascade: ['kokoro', 'piper', 'chatterbox', 'openai', 'browser'],
  kokoroVoice: 'af_heart',
  piperVoice: 'en_US-lessac-medium',
  chatterboxUrl: '',
  chatterboxVoice: 'default',
  chatterboxExaggeration: 0.5,
  ttsSentenceChunking: true,
  ttsAutoFallback: true,
  micVadAutoStop: false,
  ttsModel: 'tts-1',
  ttsVoice: 'alloy',
  sttModel: 'whisper-1',
  tokenizerFamily: 'auto',
  vnStageEnabled: false,
  vnStageExpanded: true,
  vnStageAutoMood: true,
  vnStageBackdrop: 'dusk',
  vnStageDim: 35,
  vnStageSpriteScale: 100,
  globalScriptVars: {},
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

