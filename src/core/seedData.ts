import type {
  AnthropicConfig,
  BackendConfig,
  CharacterBook,
  CharacterCard,
  ChatThread,
  ContextTemplateConfig,
  GlobalLoreSettings,
  PromptManagerConfig,
  ReasoningConfig,
  SamplingPreset,
  UserPersona,
} from '../types/sable';
import { createMessage } from './chatTree';

export const DEFAULT_PERSONAS: UserPersona[] = [];

export const DEFAULT_OOC_SYSTEM_PROMPT =
  'You are a concise, helpful out-of-character (OOC) story assistant collaborating with {{user}} on their roleplay with {{char}}. Answer questions about lore, character details, continuity, motives, pacing, or scene ideas clearly and directly out of character. Stay brief and do NOT write roleplay prose or advance the story.';

export const DEFAULT_CHARACTERS: CharacterCard[] = [];

export const DEFAULT_GLOBAL_LORE_SETTINGS: GlobalLoreSettings = {
  insertionStrategy: 'sorted_evenly',
  scanDepth: 12,
  tokenBudget: 900,
  recursiveScanning: true,
  maxRecursionSteps: 3,
  caseSensitive: false,
  matchWholeWords: false,
};

export const DEFAULT_GLOBAL_BOOK: CharacterBook = {
  id: 'global',
  name: 'Global World Info',
  description: '',
  scan_depth: 12,
  token_budget: 600,
  recursive_scanning: false,
  extensions: {},
  entries: [],
};

export const DEFAULT_STANDALONE_BOOKS: CharacterBook[] = [];

export const DEFAULT_PRESETS: SamplingPreset[] = [
  {
    id: 'preset-nocturnal',
    name: 'Default',
    systemPrompt:
      'Write {{char}}\'s next turn in vivid, grounded interactive fiction. Stay strictly in character, advance the scene naturally, and never write dialogue or inner thoughts for {{user}} ({{sub}}/{{obj}}/{{poss}}). Wrap physical actions in *italics* and keep spoken dialogue natural.',
    postHistoryInstructions:
      '[Stay in character as {char}. Address {user} using {poss} natural perspective without controlling {obj}.]',
    authorNote: '',
    authorNoteDepth: 2,
    contextTokenBudget: 8192,
    maxTokens: 2048,
    temperature: 0.85,
    topP: 0.92,
    topK: 40,
    minP: 0.05,
    repetitionPenalty: 1.08,
    seed: 0,
    thinkingLevel: 'low',
  },
];

export const DEFAULT_REASONING_CONFIG: ReasoningConfig = {
  requestReasoning: true,
  showThinking: true,
  addToPrompts: false,
  maxInPrompts: 2,
  autoParse: true,
  autoExpand: false,
  prefix: '<think>',
  suffix: '</think>',
  separator: '\n\n',
};

export const DEFAULT_CONTEXT_TEMPLATE: ContextTemplateConfig = {
  storyString:
    '{{system}}\n\n{{description}}\n\n{{personality}}\n\n{{scenario}}\n\n{{persona}}\n\n{{lore}}',
  systemPrefix: '### System:\n',
  systemSuffix: '\n\n',
  userPrefix: '### {{user}}:\n',
  userSuffix: '\n\n',
  assistantPrefix: '### {{char}}:\n',
  assistantSuffix: '\n\n',
  chatSeparator: '\n***\n',
  useInstructFormatting: false,
};

export const DEFAULT_PROMPT_MANAGER: PromptManagerConfig = {
  enabled: false,
  activeProfileId: 'pm-default',
  profiles: [
    {
      id: 'pm-default',
      name: 'Default',
      blocks: [
        {
          id: 'blk-main',
          identifier: 'main',
          name: 'Main System Prompt',
          role: 'system',
          content: '',
          enabled: true,
          marker: 'custom',
        },
        {
          id: 'blk-lore-before',
          identifier: 'world_info_before',
          name: 'World Info (Before Char)',
          role: 'system',
          content: '',
          enabled: true,
          marker: 'world_info_before',
        },
        {
          id: 'blk-char-desc',
          identifier: 'char_description',
          name: 'Character Description',
          role: 'system',
          content: '',
          enabled: true,
          marker: 'char_description',
        },
        {
          id: 'blk-char-pers',
          identifier: 'char_personality',
          name: 'Character Personality',
          role: 'system',
          content: '',
          enabled: true,
          marker: 'char_personality',
        },
        {
          id: 'blk-scenario',
          identifier: 'scenario',
          name: 'Scenario',
          role: 'system',
          content: '',
          enabled: true,
          marker: 'scenario',
        },
        {
          id: 'blk-persona',
          identifier: 'persona',
          name: 'Persona Description',
          role: 'system',
          content: '',
          enabled: true,
          marker: 'persona',
        },
        {
          id: 'blk-lore-after',
          identifier: 'world_info_after',
          name: 'World Info (After Char)',
          role: 'system',
          content: '',
          enabled: true,
          marker: 'world_info_after',
        },
        {
          id: 'blk-examples',
          identifier: 'mes_example',
          name: 'Example Dialogue',
          role: 'system',
          content: '',
          enabled: true,
          marker: 'mes_example',
        },
        {
          id: 'blk-history',
          identifier: 'chat_history',
          name: 'Chat History',
          role: 'system',
          content: '',
          enabled: true,
          marker: 'chat_history',
        },
      ],
    },
  ],
};

export const DEFAULT_ANTHROPIC_CONFIG: AnthropicConfig = {
  baseUrl: 'https://api.anthropic.com',
  model: 'claude-sonnet-5-6',
  apiKey: '',
  secretId: '',
  thinkingBudgetTokens: 0,
  enablePromptCaching: true,
};

export const DEFAULT_BACKEND_CONFIG: BackendConfig = {
  activeBackend: 'gemini',
  geminiModel: 'gemini-3.5-flash-lite',
  geminiSecretId: '',
  enableStreaming: true,
  reasoning: DEFAULT_REASONING_CONFIG,
  contextTemplate: DEFAULT_CONTEXT_TEMPLATE,
  promptManager: DEFAULT_PROMPT_MANAGER,
  connectionProfiles: [],
  activeConnectionProfileId: '',
  anthropic: { ...DEFAULT_ANTHROPIC_CONFIG },
  llamaCpp: {
    baseUrl: 'http://127.0.0.1:9931',
    model: 'local-model',
    apiKey: '',
    secretId: '',
    directBrowser: true,
    samplerMode: 'auto',
  },
  openaiCompat: {
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-6-luna',
    apiKey: '',
    secretId: '',
    directBrowser: false,
    samplerMode: 'auto',
  },
};

export function buildInitialThreads(
  characters: CharacterCard[],
  defaultPersonaId: string
): ChatThread[] {
  return characters.map((char) => ({
    id: `chat-${char.id}-main`,
    characterId: char.id,
    personaId: defaultPersonaId,
    branchName: 'Main Story',
    messages: [
      createMessage('assistant', char.first_mes, char.alternate_greetings),
    ],
    updatedAt: Date.now(),
  }));
}
