export interface PronounSet {
  /** Subject pronoun: he, she, they, ze */
  sub: string;
  /** Object pronoun: him, her, them, zir */
  obj: string;
  /** Possessive determiner: his, her, their, zir */
  poss: string;
  /** Possessive pronoun: his, hers, theirs, zirs */
  poss_p: string;
  /** Reflexive pronoun: himself, herself, themselves, zirself */
  ref: string;
}

export interface UserPersona {
  id: string;
  name: string;
  description: string;
  avatar?: string;
  /** Optional category/group name for organizing personas */
  group?: string;
  /** Optional standalone lorebook or script ID linked to this persona */
  linkedLorebookId?: string;
  pronouns: PronounSet;
  updatedAt: number;
}

export type LorePosition =
  | 'before_char'
  | 'after_char'
  | 'before_example'
  | 'after_example'
  | 'at_depth';

/** Secondary key matching logic: 0 = AND ANY, 1 = NOT ALL, 2 = NOT ANY, 3 = AND ALL */
export type LoreSelectiveLogic = 0 | 1 | 2 | 3;

export type PromptRole = 'system' | 'user' | 'assistant';

export interface LoreEntry {
  id: string;
  /** V2/V3 World Info human-readable entry title (not sent to LLM) */
  name?: string;
  /** V2/V3 World Info author notes / comment (not sent to LLM) */
  comment?: string;
  keys: string[];
  secondary_keys: string[];
  content: string;
  enabled: boolean;
  is_constant: boolean;
  insertion_order: number;
  case_sensitive: boolean;
  position: LorePosition;
  /** Insertion depth (messages up from bottom) when position === 'at_depth' */
  depth?: number;
  /** Prompt role when position === 'at_depth' (default 'system') */
  role?: PromptRole;
  /** Secondary key logic (0=AND ANY, 1=NOT ALL, 2=NOT ANY, 3=AND ALL) */
  selective_logic?: LoreSelectiveLogic;
  /** Allow /pattern/flags or regex strings in keys */
  use_regex?: boolean;
  /** Match whole words only (non-regex keys) */
  match_whole_words?: boolean;
  /** 0..100 trigger chance when matched (default 100) */
  probability?: number;
  /** Turns entry stays active after matching */
  sticky?: number;
  /** Turns before entry can trigger again */
  cooldown?: number;
  /** Turns to wait before entry can trigger */
  delay?: number;
  /** Prevent this entry from being triggered during recursive scan passes */
  exclude_recursion?: boolean;
  /** Prevent this entry's content from triggering other entries recursively */
  prevent_recursion?: boolean;
  /** Optional persona IDs that restrict this entry to specific user personas */
  personaIds?: string[];
  /** Optional Inclusion Group label — when multiple entries in the same group match, one winner is chosen */
  group?: string;
  /** Relative selection weight within an Inclusion Group (default 100) */
  group_weight?: number;
  /** When true, deterministically pick the highest insertion_order inside an Inclusion Group */
  prioritize_inclusion?: boolean;
  extensions: Record<string, unknown>;
}

export type LoreInsertionStrategy = 'sorted_evenly' | 'char_first' | 'global_first';

export interface GlobalLoreSettings {
  insertionStrategy: LoreInsertionStrategy;
  scanDepth: number;
  tokenBudget: number;
  recursiveScanning: boolean;
  maxRecursionSteps: number;
  caseSensitive: boolean;
  matchWholeWords: boolean;
  /** Opt-in Int8 semantic fallback for unmatched lore entries (default false) */
  semanticFallback?: boolean;
  /** Conservative similarity threshold for semantic fallback (0.25..0.85, default 0.42) */
  semanticThreshold?: number;
  /** Cap on semantic fallback lore entries injected per prompt (1..6, default 2) */
  semanticMaxEntries?: number;
}

export interface CharacterBook {
  id?: string;
  name?: string;
  description?: string;
  /** 'lorebook' (default) or 'script' (dynamic script) */
  format?: 'lorebook' | 'script';
  /** Script source code when format === 'script' */
  scriptCode?: string;
  /** Master enabled flag for standalone books/scripts (default true) */
  enabled?: boolean;
  /** When true (default), inherit Global Activation Settings; false overrides with book's own */
  useGlobalSettings?: boolean;
  /** Whether a character-integrated lorebook is revealed in Global Lorebooks lists */
  revealed?: boolean;
  /** Optional per-book insertion strategy override */
  insertionStrategy?: LoreInsertionStrategy;
  /** Optional per-book max recursion steps override */
  maxRecursionSteps?: number;
  scan_depth: number;
  token_budget: number;
  recursive_scanning: boolean;
  entries: LoreEntry[];
  extensions: Record<string, unknown>;
}

export interface CharacterAsset {
  type: string;
  uri: string;
  name: string;
  ext: string;
}

export interface CharacterCard {
  id: string;
  spec: 'chara_card_v2' | 'chara_card_v3';
  spec_version: '2.0' | '3.0';
  name: string;
  /** Optional display card title. Defaults to name when empty. */
  title?: string;
  /** CCv3 optional nickname overriding {{char}} display references */
  nickname?: string;
  description: string;
  personality: string;
  scenario: string;
  first_mes: string;
  alternate_greetings: string[];
  /** CCv3 optional greetings used only inside multi-character group rooms */
  group_only_greetings?: string[];
  /** CCv3 structured media assets (portraits, expression sprites, audio, etc.) */
  assets?: CharacterAsset[];
  /** CCv3 canonical source URLs or identifiers */
  source?: string[];
  /** CCv3 localized creator notes keyed by ISO language code */
  creator_notes_multilingual?: Record<string, string>;
  /** CCv3 Unix timestamps (seconds) */
  creation_date?: number;
  modification_date?: number;
  mes_example: string;
  system_prompt: string;
  post_history_instructions: string;
  creator?: string;
  character_version?: string;
  creator_notes: string;
  tags: string[];
  avatar: string;
  /** Optional talkativeness 0..1 for group chats (default 0.5) */
  talkativeness?: number;
  /** Optional standalone lorebook or script linked to this character card */
  linkedLorebookId?: string;
  /** Optional browser Web Speech voice URI for this character */
  voiceUri?: string;
  /** Optional OpenAI-compatible TTS voice name (e.g. alloy, nova, shimmer) */
  ttsVoice?: string;
  /** Optional speech pitch multiplier (0.5..2.0, default 1.0) */
  ttsPitch?: number;
  /** Optional speech rate multiplier (0.5..2.0, default 1.0) */
  ttsRate?: number;
  /** Automatically speak new assistant replies for this character */
  autoSpeak?: boolean;
  /** v0.1.2-alpha: Visual Novel expression sprites mapped by mood key (e.g. happy, sad, angry) */
  expressions?: Record<string, string>;
  /** v0.1.2-alpha: Optional default scene backdrop image for this character */
  stageBackdrop?: string;
  /** v0.1.2-alpha: Per-character Kokoro neural worker voice ID */
  kokoroVoice?: string;
  /** v0.1.2-alpha: Per-character Piper neural worker voice ID */
  piperVoice?: string;
  /** v0.1.2-alpha: Per-character Chatterbox remote voice ID / prompt label */
  chatterboxVoice?: string;
  /** Optional pinned Tack Room modules and theme/layout overrides for this character */
  tackRoomPin?: import('../core/tackRoomVars').CharacterTackRoomPin;
  character_book: CharacterBook;
  extensions: Record<string, unknown>;
  updatedAt: number;
}

export interface MessageGenStats {
  ttftMs?: number;
  durationMs?: number;
  tokens?: number;
  tps?: number;
  model?: string;
}

export interface GenerationUsage {
  promptTokens?: number;
  completionTokens?: number;
}

export interface MessageAttachment {
  id: string;
  /** IndexedDB asset ref (`idb-asset://...`) storing the raw binary image blob */
  assetRef: string;
  mime: string;
  name?: string;
  width?: number;
  height?: number;
  sizeBytes: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  swipes: string[];
  /** Optional reasoning/thinking text parallel to swipes */
  swipesReasoning?: string[];
  /** Optional generation telemetry parallel to swipes (TTFT, tokens, tok/s) */
  swipesStats?: Array<MessageGenStats | null>;
  /** Optional multimodal image attachment descriptors parallel to swipes */
  swipesAttachments?: Array<MessageAttachment[] | null>;
  /** Optional resolved Tack Room dice rolls parallel to swipes */
  swipesDiceRolls?: Array<import('../core/diceEngine').DiceRollRecord[] | null>;
  /** Indices of favorite/starred swipes */
  starredSwipes?: number[];
  /** Optional user bookmark / pin flag for quick navigation */
  pinned?: boolean;
  /** True when sent in OOC mode (hidden in normal RP chat, excluded from story history unless oocPersist is true) */
  ooc?: boolean;
  /** When true on an OOC message, keep injecting it as a persistent note for the model even when OOC mode is off */
  oocPersist?: boolean;
  activeSwipeIndex: number;
  /** Optional speaker metadata for group chats */
  speakerId?: string;
  speakerName?: string;
  createdAt: number;
  editedAt?: number;
}

export interface ChatCheckpoint {
  id: string;
  name: string;
  messageId: string;
  forkedThreadId?: string;
  createdAt: number;
}

export type GroupReplyStrategy = 'natural' | 'list' | 'manual' | 'pooled';

export type CharacterOverrideKey =
  | 'name'
  | 'title'
  | 'description'
  | 'personality'
  | 'scenario'
  | 'system_prompt'
  | 'post_history_instructions'
  | 'mes_example';

export type CharacterOverrides = Partial<Pick<CharacterCard, CharacterOverrideKey>>;

export interface StateTrackerEntry {
  key: string;
  value: string;
}

export type MemoryRecallMode = 'off' | 'bm25' | 'hybrid';

export interface NeuralEmbeddingSettings {
  enabled: boolean;
  provider: 'gemini' | 'openai';
  model: string;
  dimensions?: number;
  autoIndex?: boolean;
}

export interface SceneDigest {
  id: string;
  rangeStart: number;
  rangeEnd: number;
  title?: string;
  text: string;
  keywords: string[];
  /** Base64-encoded 128-dim symmetric Int8 quantized embedding (128 bytes) */
  vec?: string;
  /** Optional API-backed dense neural embedding (base64 symmetric Int8 quantized vector) */
  neuralVec?: string;
  /** Model identifier that produced neuralVec (e.g. gemini-embedding-2) */
  neuralModel?: string;
  createdAt: number;
  pinned?: boolean;
}

export type ChatLorebookMode = 'off' | 'card' | 'custom' | 'all';

export interface SideChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
}

export interface ChatThread {
  id: string;
  characterId: string;
  personaId: string;
  branchName: string;
  parentChatId?: string;
  forkedFromMessageId?: string;
  /** Optional per-chat Author's Note override */
  authorNoteOverride?: string;
  /** Optional rolling memory / summary note (generated via Quiet Prompt or manual edit) */
  memorySummary?: string;
  /** Previous rolling memory snapshot for 1-click Undo */
  previousMemorySummary?: string;
  /** Optional one-shot guided direction injected on the next generation only */
  pendingGuide?: string;
  /** Optional structured scene/state scratchpad injected quietly into system context */
  stateTracker?: StateTrackerEntry[];
  /** Compact episodic Scene Digest chunks indexed with BM25 + 128-dim Int8 vectors */
  sceneDigests?: SceneDigest[];
  /** Optional sparse per-chat overrides applied over the base character card */
  characterOverrides?: CharacterOverrides;
  /** Optional OOC side-chat scratchpad isolated from main story history */
  sideChat?: SideChatMessage[];
  /** Saved checkpoints pointing to frozen snapshot threads */
  checkpoints?: ChatCheckpoint[];
  /** Group chat fields (when isGroup === true) */
  isGroup?: boolean;
  groupMemberIds?: string[];
  groupStrategy?: GroupReplyStrategy;
  groupPooledUsedIds?: string[];
  /** Group members temporarily muted from auto-rotation */
  groupMutedIds?: string[];
  /** Optional per-member talkativeness weight multipliers (0.1..2.0) */
  groupWeights?: Record<string, number>;
  /** Optional one-shot forced next speaker ID in group rooms */
  groupForcedNextSpeakerId?: string;
  /** Branch-scoped Macros 2.0 variables ({{setvar::k::v}} / {{getvar::k}}) */
  chatVariables?: Record<string, string>;
  /** Optional character/lorebook state tracking for sticky/cooldown */
  loreLastFired?: Record<string, number>;
  /** Optional standalone/revealed lorebook IDs attached solely to this chat thread */
  chatLorebookIds?: string[];
  /** Per-chat lorebook & script mode ('off' | 'card' | 'custom' | 'all'; defaults to 'all') */
  lorebookMode?: ChatLorebookMode;
  messages: ChatMessage[];
  updatedAt: number;
  /** True when loaded lazily as a lightweight header stub before full message hydration */
  _summaryOnly?: boolean;
  /** Cached message count for fast listing of unhydrated threads */
  messageCount?: number;
  /** Cached snippet of the latest visible message for unhydrated threads */
  lastMessagePreview?: string;
  /** Cached speaker label of the latest visible message for unhydrated threads */
  lastSpeakerName?: string;
  /** First sealed page index currently loaded in RAM when using bounded paging */
  _loadedStartPage?: number;
  /** Total sealed page count persisted in IndexedDB for a windowed thread */
  _totalPageCount?: number;
  /** Exact count of archived messages before `messages[0]` when partially paged */
  _unloadedEarlierCount?: number;
}

export interface ThreadSummary {
  id: string;
  characterId: string;
  personaId: string;
  branchName: string;
  parentChatId?: string;
  forkedFromMessageId?: string;
  updatedAt: number;
  isGroup?: boolean;
  groupMemberIds?: string[];
  groupStrategy?: GroupReplyStrategy;
  messageCount: number;
  lastMessagePreview: string;
  lastSpeakerName: string;
  lorebookMode?: ChatLorebookMode;
}

export interface SamplingPreset {
  id: string;
  name: string;
  preHistoryInstructions?: string;
  systemPrompt: string;
  postHistoryInstructions: string;
  impersonateInstructions?: string;
  oocSystemPrompt?: string;
  authorNote: string;
  authorNoteDepth: number;
  authorNotePosition?: 'before_char' | 'after_char' | 'in_chat';
  authorNoteFrequency?: number;
  contextTokenBudget: number;
  maxTokens: number;
  temperature: number;
  topP: number;
  topK: number;
  minP: number;
  typicalP?: number;
  tfsZ?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  xtcThreshold?: number;
  xtcProbability?: number;
  stopStrings?: string[];
  repetitionPenalty: number;
  seed?: number;
  thinkingLevel: 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
  updatedAt?: number;
}

export type BackendKind = 'gemini' | 'anthropic' | 'llamacpp' | 'openai';

export type SamplerMode = 'auto' | 'extended' | 'strict-openai';

export interface SecretEntry {
  id: string;
  label: string;
  value: string;
  maskedPreview: string;
  createdAt: number;
}

export interface ReasoningConfig {
  requestReasoning: boolean;
  showThinking: boolean;
  addToPrompts: boolean;
  maxInPrompts: number;
  autoParse: boolean;
  autoExpand: boolean;
  prefix: string;
  suffix: string;
  separator: string;
}

export interface ContextTemplateConfig {
  storyString: string;
  systemPrefix: string;
  systemSuffix: string;
  userPrefix: string;
  userSuffix: string;
  assistantPrefix: string;
  assistantSuffix: string;
  chatSeparator: string;
  useInstructFormatting: boolean;
}

export type PromptBlockMarker =
  | 'custom'
  | 'world_info_before'
  | 'char_description'
  | 'char_personality'
  | 'scenario'
  | 'persona'
  | 'world_info_after'
  | 'mes_example'
  | 'chat_history';

export interface PromptBlock {
  id: string;
  identifier: string;
  name: string;
  role: PromptRole;
  content: string;
  enabled: boolean;
  marker: PromptBlockMarker;
  injection_position?: number;
  injection_depth?: number;
  injection_order?: number;
  forbid_overrides?: boolean;
}

export interface PromptProfile {
  id: string;
  name: string;
  blocks: PromptBlock[];
}

export interface PromptManagerConfig {
  enabled: boolean;
  activeProfileId: string;
  profiles: PromptProfile[];
}

export interface AnthropicConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  secretId?: string;
  thinkingBudgetTokens?: number;
  enablePromptCaching?: boolean;
  additionalParamsJson?: string;
}

export interface ConnectionProfile {
  id: string;
  name: string;
  activeBackend: BackendKind;
  geminiModel: string;
  geminiSecretId?: string;
  geminiAdditionalParamsJson?: string;
  anthropic?: AnthropicConfig;
  llamaCpp: BackendConfig['llamaCpp'];
  openaiCompat: BackendConfig['openaiCompat'];
  presetId?: string;
}

export interface BackendConfig {
  activeBackend: BackendKind;
  geminiModel: string;
  geminiSecretId?: string;
  geminiAdditionalParamsJson?: string;
  enableStreaming?: boolean;
  reasoning?: ReasoningConfig;
  contextTemplate?: ContextTemplateConfig;
  promptManager?: PromptManagerConfig;
  connectionProfiles?: ConnectionProfile[];
  activeConnectionProfileId?: string;
  anthropic?: AnthropicConfig;
  llamaCpp: {
    baseUrl: string;
    model: string;
    apiKey: string;
    secretId?: string;
    directBrowser: boolean;
    samplerMode?: SamplerMode;
    additionalParamsJson?: string;
  };
  openaiCompat: {
    baseUrl: string;
    model: string;
    apiKey: string;
    secretId?: string;
    directBrowser: boolean;
    samplerMode?: SamplerMode;
    additionalParamsJson?: string;
  };
}

export type ThemeId =
  | 'layout-default'
  | 'layout-default-light'
  | 'monochrome'
  | 'monochrome-light'
  | 'default-dark'
  | 'default-light'
  | 'catppuccin-dark'
  | 'catppuccin-light'
  | 'espresso-dark'
  | 'espresso-light'
  | 'lsd-dark'
  | 'lsd-light'
  | 'nordic-dark'
  | 'nordic-light'
  | 'matcha-dark'
  | 'matcha-light'
  | 'tokyo-dark'
  | 'tokyo-light'
  | 'rosewood-dark'
  | 'rosewood-light'
  | 'vice-dark'
  | 'vice-light'
  | 'sakura-dark'
  | 'sakura-light'
  | 'amber-dark'
  | 'amber-light'
  | 'ocean-dark'
  | 'ocean-light'
  | 'gilded-dark'
  | 'gilded-light';

export type AvatarShape =
  | 'square'
  | 'circle'
  | 'rounded'
  | 'squircle'
  | 'rectangle'
  | 'diamond'
  | 'hexagon'
  | 'octagon'
  | 'arch'
  | 'none';

export type AvatarPlacement = 'above' | 'side';

export type AvatarFitMode = 'fill' | 'fit';

export type AvatarBorderStyle = 'subtle' | 'accent' | 'bold' | 'none';

export type ShellId = 'stable' | 'outrider';

export type OutriderSystemTab = 'sampling' | 'prompts' | 'handling' | 'order' | 'all';
export type OutriderProviderTab = 'profile' | 'reasoning' | 'template' | 'reset';
export type OutriderSettingsCategory =
  | 'appearance'
  | 'voice'
  | 'optimization'
  | 'cache'
  | 'reset';

export interface ShellPrefs {
  railCollapsed: boolean;
  chatCastOpen: boolean;
  chatInspectorOpen: boolean;
  charactersDossierOpen: boolean;
  systemSubTab: OutriderSystemTab;
  providerSubTab: OutriderProviderTab;
  settingsCategory: OutriderSettingsCategory;
}

export type ExperiencePresetId =
  | 'balanced'
  | 'deep-reader'
  | 'compact-relay'
  | 'nocturne-stage'
  | 'ink-paper'
  | 'zen-sanctuary'
  | 'custom';

export type ExperienceMeasure = 'narrow' | 'standard' | 'wide' | 'full';
export type ExperienceDensity = 'compact' | 'balanced' | 'airy';
export type ExperienceCorners = 'theme' | 'sharp' | 'soft' | 'pill';
export type ExperienceSurface = 'flat' | 'hairline' | 'layered' | 'glass';
export type ExperienceTexture = 'none' | 'dots' | 'grid' | 'paper';
export type ExperienceMotion = 'expressive' | 'subtle' | 'off';

export interface ExperienceConfig {
  measure: ExperienceMeasure;
  density: ExperienceDensity;
  corners: ExperienceCorners;
  surface: ExperienceSurface;
  texture: ExperienceTexture;
  motion: ExperienceMotion;
  compactComposer: boolean;
  /** Empty string inherits the active theme's accent color */
  accentOverride: string;
}

export interface SavedExperiencePreset {
  id: string;
  label: string;
  description?: string;
  config: ExperienceConfig;
  avatarFitMode?: AvatarFitMode;
  avatarBorderStyle?: AvatarBorderStyle;
  avatarShape?: AvatarShape;
  bubbleAlignment?: BubbleAlignment;
  ultraZenMode?: boolean;
  proseFontSize?: number;
  proseLineHeight?: number;
  theme?: ThemeId;
  layoutId?: string;
  createdAt: number;
}

export type BubbleAlignment = 'default' | 'left' | 'split' | 'compact';

export type CharacterViewMode = 'default' | 'gallery' | 'compact';

export type ImportTagMode = 'none' | 'ask' | 'all' | 'existing';

export type OptimizationTier = 'portable' | 'balanced' | 'ultra';

export type MediaCompressionPreset = 'preserve' | 'balanced' | 'lightweight' | 'ultra_light';

export interface CustomFontEntry {
  id: string;
  name: string;
  familyName: string;
  dataUrl: string;
  format: 'ttf' | 'otf' | 'woff' | 'woff2';
}

export interface QuickReplyItem {
  id: string;
  label: string;
  command: string;
  autoSend: boolean;
  /** v0.1.2-alpha: Whether to surface this script in the chat Quick Replies strip */
  showInBar?: boolean;
  /** v0.1.2-alpha: Optional short description shown in Script Library */
  description?: string;
}

export type TokenizerFamilyPreference = 'auto' | 'o200k' | 'cl100k' | 'llama3' | 'claude' | 'gemma';
export type TtsEngineId = 'kokoro' | 'piper' | 'chatterbox' | 'openai' | 'browser';
export type TtsComputeBackend = 'auto' | 'webgpu' | 'wasm';

export type RegexPlacement = 'user_input' | 'ai_output' | 'prompt' | 'display';

export interface RegexRule {
  id: string;
  name: string;
  pattern: string;
  flags: string;
  replacement: string;
  placements: RegexPlacement[];
  enabled: boolean;
}

export interface ThemeColorOverride {
  primary?: string;
  secondary?: string;
  tertiary?: string;
  surface?: string;
  text?: string;
}

export type FormatColorFieldKey =
  | 'proseColor'
  | 'quoteColor'
  | 'actionColor'
  | 'boldColor'
  | 'codeColor';

export interface UserSettings {
  theme: ThemeId;
  hasChosenTheme: boolean;
  actionColor: string;
  quoteColor: string;
  boldColor: string;
  proseColor: string;
  codeColor: string;
  italicizeActions: boolean;
  /** Per-theme custom palette overrides (primary/accent, secondary/bg, tertiary/surface, text) */
  themeColorOverrides?: Record<string, ThemeColorOverride>;
  /** Saved custom color swatches per formatting role */
  customFormatSwatches?: Partial<Record<FormatColorFieldKey, string[]>>;
  /** Tracks whether prose colors/font follow a layout preset or persistent 'custom' overrides */
  formattingPresetId?: string;
  /** Master toggle for Cross-Device Sync section in Settings */
  enableCrossDeviceSync?: boolean;
  fontFamily: string;
  customFonts: CustomFontEntry[];
  proseFontSize: number;
  proseLineHeight: number;
  avatarShape: AvatarShape;
  /** Continuous corner rounding percentage (0 = sharp, 50 = circle/pill) */
  avatarCornerRadius?: number;
  /** How portrait images fit inside avatar borders ('fill' crops to fill, 'fit' preserves full image) */
  avatarFitMode?: AvatarFitMode;
  /** Outer border treatment around avatars ('subtle' | 'accent' | 'bold' | 'none') */
  avatarBorderStyle?: AvatarBorderStyle;
  /** Where to render the speaker avatar relative to each chat message */
  avatarPlacement?: AvatarPlacement;
  /** Avatar size multiplier percentage (0 = off, 10 to 500, default 100) */
  avatarScale?: number;
  /** Active workspace architecture ('stable' | 'outrider') */
  shellId?: ShellId;
  /** Persistent pane and sub-tab preferences for Outrider mode */
  shellPrefs?: ShellPrefs;
  /** Active top-level Experience UX bundle ('balanced' | 'deep-reader' | 'compact-relay' | 'nocturne-stage' | 'ink-paper' | 'zen-sanctuary' | 'custom') */
  experiencePresetId?: ExperiencePresetId;
  /** Fine-tuned Chatbox Studio overrides compiled to lightweight root CSS custom properties */
  experienceConfig?: ExperienceConfig;
  /** User-saved reusable Chatbox Studio snapshots (up to 24) */
  customExperiences?: SavedExperiencePreset[];
  /** Chat message horizontal alignment ('default' defers to active layout, 'left', 'split', 'compact') */
  bubbleAlignment?: BubbleAlignment;
  /** Syntax-color *actions*, **bold**, `code`, and "quotes" while editing raw message text */
  colorfulEditing?: boolean;
  /** Strip leading "{char}:", "{{char}}:", or "CharacterName:" prefixes from AI replies */
  stripSpeakerPrefix?: boolean;
  /** Soft-wrap fenced code blocks instead of scrolling horizontally */
  wrapCodeBlocks?: boolean;
  /** Parse inline formatting (*italics*, **bold**, "quotes") inside monospace spans and code blocks */
  formatInMonospace?: boolean;
  showTimestamps: boolean;
  /** Display 0-based message index (#0, #1, ...) in chat message headers */
  showMessageIds?: boolean;
  /** Display generation stats (TTFT, tok/s, reply tokens) in message headers */
  showGenStats?: boolean;
  /** Master toggle for Voice & Audio (hides mic button & collapses section when false) */
  enableVoiceAndAudio?: boolean;
  /** Show browser-native read-aloud (speechSynthesis) action on messages */
  enableTts?: boolean;
  /** Enable mobile left/right swipe on empty space of main screens to switch tabs (disabled inside chatbox) */
  enableSwipeTabSwitch?: boolean;
  /** Optional auto-summarize interval in assistant/user turn count (0 = manual only) */
  autoSummarizeEvery?: number;
  importCardTags: ImportTagMode;
  preferCharPrompt: boolean;
  preferCharInstructions: boolean;
  spoilerFreeMode: boolean;
  customCss: string;
  /** Safe-reset toggle: temporarily pause Custom CSS without deleting it */
  customCssDisabled?: boolean;
  /** User-authored Forge widgets persisted alongside appearance customization */
  forgeWidgets?: import('../core/forge').ForgeWidgetDef[];
  autoScrollOnStream: boolean;
  sendOnEnter: boolean;
  stripOocTags: boolean;
  compactChatMode: boolean;
  /** Layout density mode for the Characters library grid ('default' | 'gallery' | 'compact') */
  characterViewMode?: CharacterViewMode;
  forbidExternalMedia: boolean;
  /** Opt-in bounded LRU offline cache (max 50) for viewed external images in PWA */
  cacheExternalImagesOffline?: boolean;
  /** Overall storage & portability optimization tier */
  optimizationTier?: OptimizationTier;
  /** Compression profile used when importing/uploading/compacting portraits */
  mediaCompressionPreset?: MediaCompressionPreset;
  /** Load only the active chat thread on startup and hydrate others on demand */
  lazyHydrateThreads?: boolean;
  /** Number of latest messages shown initially in chat (60 minimum; 0 = show all messages) */
  chatWindowSize?: number;
  /** Compress IndexedDB chat/character records using deflate-raw binary envelopes */
  compressIdbStorage?: boolean;
  /** Group static prompt blocks ahead of dynamic lore/notes to maximize provider KV-cache hits */
  kvCacheLayout?: boolean;
  /** Opening story turns retained as StreamingLLM-style anchor sink during overflow (0..8, default 2) */
  kvCacheAnchorTurns?: number;
  /** Block size in messages for stride-aligned middle history eviction (1..32, default 8) */
  kvCacheStrideTurns?: number;
  /** Phase 3 Smart Memory Recall mode ('off' | 'bm25' | 'hybrid') */
  memoryRecallMode?: MemoryRecallMode;
  /** Max episodic Scene Digests / older turns recalled per prompt (1..12) */
  memoryRecallTopK?: number;
  /** Max token budget allocated for recalled earlier scenes (48..2048) */
  memoryRecallBudget?: number;
  /** Optional API-backed dense neural embeddings fused with offline StableSlab recall */
  neuralEmbeddings?: NeuralEmbeddingSettings;
  /** Beta mode: replaces top nav bar outside chat with a floating droplet blob navigator and condenses chat header controls */
  ultraZenMode?: boolean;
  /** Master toggle & registry for Tack Room modules/extensions (disabled by default for zero overhead) */
  tackRoom?: import('../core/tackRoom').TackRoomSettings;
  /** Toggle in Settings tab that reveals the icon-only Extras tab beside Settings */
  showExtrasTab?: boolean;
  /** Toggle for the lazy-loaded infinite whiteboard scratchpad inside Extras */
  showExtrasScratchpad?: boolean;
  /** Toggle display of speaker names on chat bubbles */
  showBubbleNames?: boolean;
  /** How chat bubble tools are surfaced ('default' inline row vs 'gestures' hold/right-click menu + swipe-to-swipe) */
  bubbleToolsMode?: 'default' | 'gestures';
  /** Show top-right sidebar button in chat header (tapping name/avatar still opens sidebar) */
  showSidebarButton?: boolean;
  /** Show the adaptive minimalist Stable horse logo in the main navigation chrome */
  showBrandLogo?: boolean;
  /** Hide text labels on top navigation bar tabs (icon-only mode) */
  hideNavLabels?: boolean;
  /** Marks that the first-launch Horse Quickstart has been completed or skipped */
  onboardingSeen?: boolean;
  /** Show compact Guided Beat Bar above the chat composer */
  showGuidedBeatBar?: boolean;
  /** Show in-chat Find search button & bar */
  showFindButton?: boolean;
  /** Show OOC mode toggle & bar in chat */
  showOocButton?: boolean;
  /** Show Command Palette button in chat header */
  showCommandPaletteButton?: boolean;
  /** Show Chat Tree tab in chat sidebar */
  showChatTreeTab?: boolean;
  /** Show Memory tab in chat sidebar */
  showMemoryTab?: boolean;
  /** Show Token Breakdown tab & token counter in chat sidebar */
  showTokensTab?: boolean;
  /** Show Card Gallery button in character sidebar */
  showCardGalleryButton?: boolean;
  /** Show Lorebooks & Scripts mode panel inside character sidebar */
  showChatLorebookPanel?: boolean;
  /** Show side-by-side Compare Swipes button on messages with multiple swipes */
  showCompareSwipesButton?: boolean;
  /** TTS provider: 'kokoro', 'piper', 'chatterbox', 'openai', or 'browser' (Web Speech) */
  ttsProvider?: TtsEngineId;
  /** v0.1.2-alpha: Compute backend for local neural TTS ('auto' prefers WebGPU when available, else WASM) */
  ttsComputeBackend?: TtsComputeBackend;
  /** v0.1.2-alpha: Ordered engine cascade for Smart Voice Pipeline */
  ttsCascade?: TtsEngineId[];
  /** v0.1.2-alpha: Default Kokoro neural worker voice ID */
  kokoroVoice?: string;
  /** v0.1.2-alpha: Default Piper neural worker voice ID */
  piperVoice?: string;
  /** v0.1.2-alpha: Optional self-hosted Chatterbox remote TTS endpoint */
  chatterboxUrl?: string;
  /** v0.1.2-alpha: Default Chatterbox voice ID or reference label */
  chatterboxVoice?: string;
  /** v0.1.2-alpha: Chatterbox emotion exaggeration factor (0.25..2.0) */
  chatterboxExaggeration?: number;
  /** v0.1.2-alpha: Pre-synthesize replies sentence-by-sentence for zero-gap playback */
  ttsSentenceChunking?: boolean;
  /** v0.1.2-alpha: Automatically cascade to the next engine when primary fails or is uncached */
  ttsAutoFallback?: boolean;
  /** v0.1.2-alpha: Auto-stop mic dictation on sustained silence */
  micVadAutoStop?: boolean;
  /** Default OpenAI-compatible TTS model (e.g. gpt-4o-mini-tts, tts-1) */
  ttsModel?: string;
  /** Default OpenAI-compatible TTS voice */
  ttsVoice?: string;
  /** Default OpenAI-compatible STT model (e.g. whisper-1, gpt-4o-mini-transcribe) */
  sttModel?: string;
  /** v0.1.2-alpha: Preferred BPE tokenizer family ('auto' detects from active model ID) */
  tokenizerFamily?: TokenizerFamilyPreference;
  /** v0.1.2-alpha: Docked collapsible Visual Novel Expressions stage inside chats */
  vnStageEnabled?: boolean;
  /** v0.1.2-alpha: Whether the VN stage starts expanded */
  vnStageExpanded?: boolean;
  /** v0.1.2-alpha: Automatically detect mood cues from assistant replies */
  vnStageAutoMood?: boolean;
  /** v0.1.2-alpha: Global fallback backdrop preset ID or safe image ref */
  vnStageBackdrop?: string;
  /** v0.1.2-alpha: Backdrop scrim opacity percentage (0..80) */
  vnStageDim?: number;
  /** v0.1.2-alpha: Standing sprite scale percentage (60..140) */
  vnStageSpriteScale?: number;
  /** v0.1.2-alpha: Workspace-scoped global STscript variables */
  globalScriptVars?: Record<string, string>;
  /** Opt-in Rust companion vault sync URL (same-origin relative or LAN/VPN URL) */
  vaultSyncUrl?: string;
  /** Optional last successful delta sync timestamp (ms since epoch) */
  lastSyncAt?: number;
  /** Stable random identifier for this browser/device */
  syncDeviceId?: string;
  /** Cross-device deletion tombstones (record ID -> deletion timestamp ms) */
  syncTombstones?: SyncTombstones;
  /** Toggle compact horizontal Quick Replies strip above the chat composer */
  showQuickRepliesBar?: boolean;
  quickReplies?: QuickReplyItem[];
  regexRules?: RegexRule[];
}

export interface SyncTombstones {
  threads?: Record<string, number>;
  characters?: Record<string, number>;
  lorebooks?: Record<string, number>;
  personas?: Record<string, number>;
  presets?: Record<string, number>;
}

export interface MacroContext {
  user: string;
  char: string;
  pronouns: PronounSet;
  personaDescription?: string;
  charDescription?: string;
  charPrompt?: string;
  charVersion?: string;
  original?: string;
  groupNames?: string[];
  lastMessage?: string;
  lastUserMessage?: string;
  lastCharMessage?: string;
  /** Branch-scoped Macros 2.0 variables for {{getvar::x}} / {{setvar::x::y}} */
  variables?: Record<string, string>;
  /** Optional callback triggered by {{setvar::x::y}} */
  onSetVariable?: (key: string, value: string) => void;
  /** Timestamp of the previous message (ms) used by {{idle_duration}} */
  lastMessageAt?: number;
  /** Explicit elapsed idle duration (ms) override for {{idle_duration}} */
  idleDurationMs?: number;
  /** Optional deterministic seed for {{random:...}} and {{roll:...}} */
  seed?: string;
  now?: Date;
}

export type LoreMatchMode = 'constant' | 'exact' | 'regex' | 'sticky' | 'semantic';

export interface LoreMatcherStats {
  automatonKeys: number;
  literalHits: number;
  regexChecks: number;
  regexHits: number;
  semanticHits: number;
  recursionPasses: number;
  corpusCharsScanned: number;
}

export interface TriggeredLoreInfo {
  entryId: string;
  name?: string;
  bookKey?: string;
  source: 'character' | 'global' | 'book';
  matchedKeys: string[];
  matchedPrimary?: string[];
  matchedSecondary?: string[];
  pass?: number;
  isConstant: boolean;
  position: LorePosition;
  depth?: number;
  role?: PromptRole;
  reason?: string;
  matchMode?: LoreMatchMode;
  semanticScore?: number;
  tokens: number;
  content: string;
}

export interface PromptSectionPreview {
  label: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
  tokens: number;
  /** Marks whether this section stays constant ('static'), pinned anchor ('anchor'), or shifts per turn ('dynamic') */
  cacheTier?: 'static' | 'anchor' | 'dynamic';
}

export interface PromptCacheMetrics {
  enabled: boolean;
  staticPrefixTokens: number;
  dynamicTailTokens: number;
  historyTokens: number;
  totalTokens: number;
  cacheHitRatio: number;
  /** Deterministic FNV-1a 32-bit hex fingerprint of the static prefix */
  prefixHash: string;
  /** Multi-tier FNV-1a checkpoints for granular KV-cache tracking */
  systemHash?: string;
  canonHash?: string;
  anchorHash?: string;
  anchorTokens?: number;
  anchorTurns?: number;
  strideBlockSize?: number;
  evictedMessages?: number;
  evictedBlockCount?: number;
  turnsUntilNextEviction?: number;
  /** Measured reusable leading tokens matching previous turn snapshot (when supplied) */
  prefixMatchedTokens?: number;
}

export interface PromptImageAttachment {
  mimeType: string;
  dataBase64: string;
  name?: string;
}

export interface AssembledPrompt {
  systemInstruction: string;
  /** Depth-0 Post-History Instructions for backends supporting trailing system turns (OpenAI/llama.cpp) */
  postHistoryInstructions?: string;
  /** Formatted raw prompt string when Instruct Mode / Context Template is enabled */
  instructPrompt?: string;
  messages: Array<{
    role: 'user' | 'assistant';
    content: string;
    attachments?: PromptImageAttachment[];
  }>;
  sections: PromptSectionPreview[];
  triggeredLore: TriggeredLoreInfo[];
  loreMatcherStats?: LoreMatcherStats;
  /** Updated branch-local lore activation turn numbers for stateful sticky/cooldown */
  nextLoreLastFired?: Record<string, number>;
  /** Updated branch-local variables if a {{setvar::...}} macro ran during assembly */
  nextChatVariables?: Record<string, string>;
  totalTokens: number;
  cacheMetrics?: PromptCacheMetrics;
}
