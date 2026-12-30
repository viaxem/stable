import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenizeProseLine } from './prose';
import { CUSTOM_CSS_PRESETS, findMatchingCssPreset } from './cssPresets';
import {
  exportLoreBundleJson,
  normalizeChatLorebookMode,
  tryImportLoreBundleFromText,
} from './lorebook';
import {
  MAX_ADDITIONAL_PARAMS_CHARS,
  PROVIDER_PRESETS,
  inspectModelLifecycle,
  normalizeDiscoveredModelsPayload,
  resolveOpenAiSubpath,
  sanitizeAdditionalParamsJson,
} from './providerUtils';
import { suggestSmartTags } from './smartTagging';
import { runLoreScript } from './loreScript';
import { BUILTIN_FONTS } from './fonts';
import {
  DEFAULT_USER_SETTINGS,
  THEME_FAMILIES,
  THEME_OPTIONS,
  applyLayoutPresetToSettings,
  clampAvatarScale,
  isLightTheme,
  normalizeImportTagMode,
  normalizeLoadedStoreState,
  sanitizeCustomCssForPrivacy,
} from '../services/storage';
import { compileRulesToLoreScript } from '../components/ScriptsHelperModal';
import type { CharacterCard } from '../types/sable';

function makeChar(overrides: Partial<CharacterCard>): CharacterCard {
  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    id: 'c-1',
    name: 'Test',
    description: '',
    personality: '',
    scenario: '',
    first_mes: '',
    mes_example: '',
    creator_notes: '',
    system_prompt: '',
    post_history_instructions: '',
    alternate_greetings: [],
    tags: [],
    character_book: {
      name: '',
      scan_depth: 4,
      token_budget: 512,
      recursive_scanning: false,
      entries: [],
      extensions: {},
    },
    extensions: {},
    avatar: '',
    updatedAt: 0,
    ...overrides,
  };
}

test('multi-delimiter quote parser styles straight, curly, guillemet, and CJK quotes without breaking apostrophes', () => {
  const straight = tokenizeProseLine('He said "don\'t leave" quietly.');
  assert.equal(straight.some((s) => s.kind === 'quote' && s.text.includes('"don\'t leave"')), true);

  const curly = tokenizeProseLine('She whispered “hello there” softly.');
  assert.equal(curly.some((s) => s.kind === 'quote' && s.text.includes('“hello there”')), true);

  const guillemet = tokenizeProseLine('Ils dirent «bonjour à tous» ensemble.');
  assert.equal(guillemet.some((s) => s.kind === 'quote' && s.text.includes('«bonjour à tous»')), true);

  const cjk = tokenizeProseLine('彼は「おはよう」と『元気？』と言った。');
  assert.equal(cjk.some((s) => s.kind === 'quote' && s.text === '「おはよう」'), true);
  assert.equal(cjk.some((s) => s.kind === 'quote' && s.text === '『元気？』'), true);

  const apostrophes = tokenizeProseLine("It's Alice's turn, isn't it?");
  assert.equal(apostrophes.some((s) => s.kind === 'quote'), false);
});

test('new defaults: importCardTags ask, lorebookMode card, avatarScale 0 off / 10..500', () => {
  assert.equal(normalizeImportTagMode(undefined), 'ask');
  assert.equal(normalizeImportTagMode('invalid'), 'ask');
  assert.equal(normalizeImportTagMode('none'), 'none');
  assert.equal(normalizeImportTagMode('all'), 'all');

  assert.equal(normalizeChatLorebookMode(undefined), 'card');
  assert.equal(normalizeChatLorebookMode('bogus'), 'card');

  assert.equal(clampAvatarScale(0), 0);
  assert.equal(clampAvatarScale(3), 10);
  assert.equal(clampAvatarScale(10), 10);
  assert.equal(clampAvatarScale(150), 150);
  assert.equal(clampAvatarScale(500), 500);
  assert.equal(clampAvatarScale(999), 500);
});

test('THEME_FAMILIES are all paired, ordered properly, and new pairs exist', () => {
  assert.equal(THEME_FAMILIES.length, 15);
  assert.equal(THEME_FAMILIES[0].id, 'layout-default');
  assert.equal(THEME_FAMILIES[1].id, 'stable');
  assert.equal(THEME_FAMILIES[2].id, 'kitty');
  assert.equal(THEME_FAMILIES[3].id, 'espresso');
  assert.equal(THEME_FAMILIES[4].id, 'monochrome');
  assert.ok(THEME_FAMILIES.some((f) => f.id === 'lsd'));
  assert.ok(THEME_FAMILIES.some((f) => f.id === 'vice'));
  assert.ok(THEME_FAMILIES.some((f) => f.id === 'sakura'));
  assert.ok(THEME_FAMILIES.some((f) => f.id === 'amber'));
  assert.ok(THEME_FAMILIES.some((f) => f.id === 'ocean'));
  assert.ok(THEME_FAMILIES.some((f) => f.id === 'gilded'));
  assert.equal(THEME_OPTIONS.length, 30);
  assert.equal(isLightTheme('monochrome'), false);
  assert.equal(isLightTheme('monochrome-light'), true);
  assert.equal(isLightTheme('lsd-dark'), false);
  assert.equal(isLightTheme('lsd-light'), true);
  assert.equal(isLightTheme('vice-dark'), false);
  assert.equal(isLightTheme('vice-light'), true);
  assert.equal(isLightTheme('sakura-dark'), false);
  assert.equal(isLightTheme('sakura-light'), true);
  assert.equal(isLightTheme('gilded-dark'), false);
  assert.equal(isLightTheme('gilded-light'), true);
});

test('all 21 layout presets have valid fonts, dual prose colors, clean privacy CSS, and zero external app names', () => {
  const validFonts = new Set(BUILTIN_FONTS.map((f) => f.id));
  const hexRe = /^#[0-9a-fA-F]{6}$/;
  const bannedBrandRe = /\b(imessage|whatsapp|discord|telegram|ios|android|gta|tailscale|sillytavern|character\.ai|janitorai)\b/i;

  assert.equal(CUSTOM_CSS_PRESETS.length, 21);
  for (const preset of CUSTOM_CSS_PRESETS) {
    assert.ok(validFonts.has(preset.defaultFontId), `${preset.id} invalid defaultFontId ${preset.defaultFontId}`);
    for (const mode of ['dark', 'light'] as const) {
      const pc = preset.defaultProseColors[mode];
      for (const [k, v] of Object.entries(pc)) {
        assert.match(v, hexRe, `${preset.id}.${mode}.${k} invalid hex ${v}`);
      }
    }
    assert.equal(bannedBrandRe.test(preset.label), false, `${preset.id} label contains banned brand`);
    assert.equal(bannedBrandRe.test(preset.tagline), false, `${preset.id} tagline contains banned brand`);
    assert.equal(bannedBrandRe.test(preset.description), false, `${preset.id} description contains banned brand`);
    assert.equal(preset.css.includes('/*'), false, `${preset.id} should not contain CSS comments`);
    assert.equal(preset.css.includes('url('), false, `${preset.id} should not use url()`);
    assert.equal(sanitizeCustomCssForPrivacy(preset.css, true), preset.css);
    assert.equal(findMatchingCssPreset(preset.css)?.id, preset.id);
  }

  const bubbles = CUSTOM_CSS_PRESETS.find((p) => p.id === 'bubbles')!;
  const appliedDark = applyLayoutPresetToSettings({ ...DEFAULT_USER_SETTINGS, theme: 'default-dark' }, bubbles);
  assert.equal(appliedDark.fontFamily, bubbles.defaultFontId);
  assert.equal(appliedDark.quoteColor, bubbles.defaultProseColors.dark.quoteColor);
  assert.equal(appliedDark.customCss, bubbles.css);
  assert.equal(appliedDark.bubbleToolsMode, 'gestures');

  const appliedLight = applyLayoutPresetToSettings({ ...DEFAULT_USER_SETTINGS, theme: 'default-light' }, bubbles);
  assert.equal(appliedLight.fontFamily, bubbles.defaultFontId);
  assert.equal(appliedLight.quoteColor, bubbles.defaultProseColors.light.quoteColor);
  assert.equal(appliedLight.bubbleToolsMode, 'gestures');
});

test('Extras tab defaults to false, new UX defaults match spec, and explicit overrides persist', () => {
  assert.equal(DEFAULT_USER_SETTINGS.showExtrasTab, false);
  assert.equal(DEFAULT_USER_SETTINGS.fontFamily, 'system-ui');
  assert.equal(DEFAULT_USER_SETTINGS.ultraZenMode, false);
  assert.equal(DEFAULT_USER_SETTINGS.showBubbleNames, true);
  assert.equal(DEFAULT_USER_SETTINGS.bubbleToolsMode, 'default');
  assert.equal(DEFAULT_USER_SETTINGS.showSidebarButton, true);
  assert.equal(DEFAULT_USER_SETTINGS.showFindButton, true);
  assert.equal(DEFAULT_USER_SETTINGS.showOocButton, true);
  assert.equal(DEFAULT_USER_SETTINGS.showCommandPaletteButton, true);
  assert.equal(DEFAULT_USER_SETTINGS.showChatTreeTab, true);
  assert.equal(DEFAULT_USER_SETTINGS.showMemoryTab, true);
  assert.equal(DEFAULT_USER_SETTINGS.showTokensTab, true);
  assert.equal(DEFAULT_USER_SETTINGS.showCardGalleryButton, true);
  assert.equal(DEFAULT_USER_SETTINGS.showChatLorebookPanel, true);
  assert.equal(DEFAULT_USER_SETTINGS.showCompareSwipesButton, true);

  const fresh = normalizeLoadedStoreState({});
  assert.equal(fresh.settings.showExtrasTab, false);
  assert.equal(fresh.settings.fontFamily, 'system-ui');
  assert.equal(fresh.settings.ultraZenMode, false);
  assert.equal(fresh.settings.showBubbleNames, true);
  assert.equal(fresh.settings.bubbleToolsMode, 'default');
  assert.equal(fresh.settings.showSidebarButton, true);
  assert.equal(fresh.settings.showChatTreeTab, true);

  const custom = normalizeLoadedStoreState({
    settings: {
      showExtrasTab: true,
      ultraZenMode: true,
      showBubbleNames: false,
      bubbleToolsMode: 'gestures',
      showSidebarButton: false,
      showFindButton: false,
      showOocButton: false,
      showChatTreeTab: false,
    },
  });
  assert.equal(custom.settings.showExtrasTab, true);
  assert.equal(custom.settings.ultraZenMode, true);
  assert.equal(custom.settings.showBubbleNames, false);
  assert.equal(custom.settings.bubbleToolsMode, 'gestures');
  assert.equal(custom.settings.showSidebarButton, false);
  assert.equal(custom.settings.showFindButton, false);
  assert.equal(custom.settings.showOocButton, false);
  assert.equal(custom.settings.showChatTreeTab, false);
  assert.equal(custom.settings.showMemoryTab, true);
});

test('suggestSmartTags matches managed tags and built-in archetypes deterministically', () => {
  const chars = [
    makeChar({
      id: 'c-mage',
      name: 'Lyra',
      description: 'An elven mage who runs an alchemy shop in the kingdom.',
      tags: [],
    }),
    makeChar({
      id: 'c-noir',
      name: 'Vance',
      description: 'A cynical noir detective investigating a cold case murder.',
      tags: ['mystery'],
    }),
  ];

  const found = suggestSmartTags(chars, ['alchemy', 'favorite'], { maxPerChar: 4 });
  assert.equal(found.some((s) => s.charId === 'c-mage' && s.tag === 'alchemy'), true);
  assert.equal(found.some((s) => s.charId === 'c-mage' && s.tag === 'fantasy'), true);
  // Already tagged 'mystery' must not be suggested again
  assert.equal(found.some((s) => s.charId === 'c-noir' && s.tag === 'mystery'), false);
});

test('compileRulesToLoreScript executes cleanly inside zero-eval sandbox', () => {
  const code = compileRulesToLoreScript([
    {
      id: 'r1',
      trigger: 'last_user_contains',
      value: 'hug, comfort',
      action: 'set_var',
      target: 'trust',
      payload: 'high',
      logMessage: 'warm hit',
    },
    {
      id: 'r2',
      trigger: 'turn_gte',
      value: '3',
      action: 'activate_lore',
      target: 'entry_tavern',
      payload: '',
    },
  ]);

  const res = runLoreScript({
    scriptCode: code,
    characterName: 'Aria',
    messages: [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello!' },
      { role: 'user', content: 'I offer a warm hug.' },
    ],
  });

  assert.equal(res.error, null);
  assert.equal(res.variablePatch.trust, 'high');
  assert.deepEqual(res.activatedLoreIds, ['entry_tavern']);
  assert.deepEqual(res.logs, ['warm hit']);
});

test('sanitizeAdditionalParamsJson validates objects and strips reserved/prototype keys', () => {
  assert.deepEqual(sanitizeAdditionalParamsJson(''), { ok: true, params: {} });

  const valid = sanitizeAdditionalParamsJson('{"thinkingConfig":{"thinkingBudget":1024}}');
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.params, { thinkingConfig: { thinkingBudget: 1024 } });
  assert.equal(valid.strippedKeys, undefined);

  const stripped = sanitizeAdditionalParamsJson(
    '{"model":"override","apiKey":"secret","__proto__":{"polluted":true},"reasoning_effort":"medium","nested":{"constructor":"x","ok":true}}'
  );
  assert.equal(stripped.ok, true);
  assert.deepEqual(stripped.params, {
    reasoning_effort: 'medium',
    nested: { ok: true },
  });
  assert.ok(stripped.strippedKeys?.includes('model'));
  assert.ok(stripped.strippedKeys?.includes('apiKey'));
  assert.ok(stripped.strippedKeys?.includes('__proto__'));
  assert.ok(stripped.strippedKeys?.includes('constructor'));

  assert.equal(sanitizeAdditionalParamsJson('[1,2,3]').ok, false);
  assert.equal(sanitizeAdditionalParamsJson('{bad json').ok, false);
  assert.equal(sanitizeAdditionalParamsJson('{"a":{"b":{"c":{"d":{"e":{"f":{"g":1}}}}}}}').ok, false);
  assert.equal(
    sanitizeAdditionalParamsJson(`{"pad":"${'a'.repeat(MAX_ADDITIONAL_PARAMS_CHARS)}"}`).ok,
    false
  );
});

test('exportLoreBundleJson and tryImportLoreBundleFromText support scopes and default imported books OFF', () => {
  const books = [
    {
      id: 'b-lore',
      name: 'World Lore',
      format: 'lorebook' as const,
      enabled: true,
      scan_depth: 4,
      token_budget: 512,
      recursive_scanning: false,
      entries: [],
      extensions: {},
    },
    {
      id: 'b-script',
      name: 'Mood Script',
      format: 'script' as const,
      scriptCode: '// mood',
      enabled: true,
      scan_depth: 0,
      token_budget: 0,
      recursive_scanning: false,
      entries: [],
      extensions: {},
    },
  ];

  const allJson = JSON.stringify(exportLoreBundleJson(books, 'all'));
  const allImported = tryImportLoreBundleFromText(allJson);
  assert.ok(allImported);
  assert.equal(allImported.length, 2);
  assert.equal(allImported[0].enabled, false);
  assert.equal(allImported[1].enabled, false);

  const loreOnlyJson = JSON.stringify(exportLoreBundleJson(books, 'lorebooks'));
  const loreImported = tryImportLoreBundleFromText(loreOnlyJson);
  assert.ok(loreImported);
  assert.equal(loreImported.length, 1);
  assert.equal(loreImported[0].name, 'World Lore');
  assert.equal(loreImported[0].enabled, false);

  const scriptsOnlyJson = JSON.stringify(exportLoreBundleJson(books, 'scripts'));
  const scriptsImported = tryImportLoreBundleFromText(scriptsOnlyJson);
  assert.ok(scriptsImported);
  assert.equal(scriptsImported.length, 1);
  assert.equal(scriptsImported[0].name, 'Mood Script');
  assert.equal(scriptsImported[0].enabled, false);
});

test('PROVIDER_PRESETS covers 31 unique providers and resolveOpenAiSubpath handles custom prefixes', () => {
  assert.equal(PROVIDER_PRESETS.length, 31);
  const ids = new Set(PROVIDER_PRESETS.map((p) => p.id));
  assert.equal(ids.size, 31, 'provider preset IDs must all be unique');

  for (const id of [
    'openrouter',
    'openai',
    'anthropic',
    'deepseek',
    'groq',
    'xai',
    'mistral',
    'cerebras',
    'together',
    'fireworks',
    'featherless',
    'chutes',
    'venice',
    'nanogpt',
    'huggingface',
    'nvidia',
    'cohere',
    'perplexity',
    'moonshot',
    'zai',
    'siliconflow',
    'novita',
    'llamacpp',
    'ollama',
    'lmstudio',
    'koboldcpp',
    'vllm',
    'tabbyapi',
    'oobabooga',
    'gemini',
    'openai-custom',
  ]) {
    assert.ok(ids.has(id), `expected provider preset ${id}`);
  }

  assert.equal(resolveOpenAiSubpath('/v1', 'models', 'api.openai.com'), '/v1/models');
  assert.equal(resolveOpenAiSubpath('', 'models', 'api.openai.com'), '/v1/models');
  assert.equal(resolveOpenAiSubpath('/api/paas/v4', 'chat/completions', 'api.z.ai'), '/api/paas/v4/chat/completions');
  assert.equal(resolveOpenAiSubpath('/v3/openai', 'models', 'api.novita.ai'), '/v3/openai/models');
  assert.equal(resolveOpenAiSubpath('', 'chat/completions', 'api.perplexity.ai'), '/chat/completions');
});

test('normalizeDiscoveredModelsPayload parses OpenAI, Together, Gemini, Anthropic lifecycle, Ollama, and KoboldCpp', () => {
  // OpenAI / OpenRouter / Anthropic unified object payload
  const openAiParsed = normalizeDiscoveredModelsPayload({
    data: [
      {
        id: 'claude-sonnet-5-6',
        display_name: 'Claude Sonnet 5.6',
        context_length: 1000000,
        capabilities: { thinking: { supported: true } },
        lifecycle: 'active',
      },
      {
        id: 'claude-sonnet-4-20250514',
        lifecycle: 'deprecated',
      },
      {
        id: 'claude-2.1',
        lifecycle: 'retired',
      },
    ],
  });
  assert.deepEqual(openAiParsed.models, ['claude-sonnet-5-6', 'claude-sonnet-4-20250514', 'claude-2.1']);
  assert.equal(openAiParsed.entries[0].contextLength, 1000000);
  assert.equal(openAiParsed.entries[0].thinkingSupported, true);
  assert.equal(openAiParsed.entries[1].deprecated, true);
  assert.equal(openAiParsed.entries[2].retired, true);

  // Together AI bare array payload
  const togetherParsed = normalizeDiscoveredModelsPayload([
    { id: 'meta-llama/Llama-3.3-70B-Instruct-Turbo', context_length: 131072 },
  ]);
  assert.deepEqual(togetherParsed.models, ['meta-llama/Llama-3.3-70B-Instruct-Turbo']);
  assert.equal(togetherParsed.entries[0].contextLength, 131072);

  // Gemini /v1beta/models payload (filters out embedContent-only models)
  const geminiParsed = normalizeDiscoveredModelsPayload({
    models: [
      {
        name: 'models/gemini-3.8-flash',
        displayName: 'Gemini 3.8 Flash',
        inputTokenLimit: 1048576,
        supportedGenerationMethods: ['generateContent'],
        thinking: true,
      },
      {
        name: 'models/text-embedding-004',
        supportedGenerationMethods: ['embedContent'],
      },
    ],
  });
  assert.deepEqual(geminiParsed.models, ['gemini-3.8-flash']);
  assert.equal(geminiParsed.entries[0].thinkingSupported, true);

  // Ollama /api/tags payload
  const ollamaParsed = normalizeDiscoveredModelsPayload({
    models: [{ name: 'qwen3:32b', details: { parameter_size: '32B' } }],
  });
  assert.deepEqual(ollamaParsed.models, ['qwen3:32b']);
  assert.equal(ollamaParsed.entries[0].label, 'qwen3:32b · 32B');

  // KoboldCpp /api/v1/model payload
  const koboldParsed = normalizeDiscoveredModelsPayload({ result: 'koboldcpp/Mistral-Small' });
  assert.deepEqual(koboldParsed.models, ['koboldcpp/Mistral-Small']);
});

test('inspectModelLifecycle flags deprecated/retired models from both live catalogs and baseline rules', () => {
  const fromCatalog = inspectModelLifecycle('openai', 'custom-old-model', [
    { id: 'custom-old-model', retired: true, recommendedReplacement: 'custom-v2' },
  ]);
  assert.equal(fromCatalog.status, 'retired');
  assert.equal(fromCatalog.replacement, 'custom-v2');

  assert.equal(inspectModelLifecycle('openai', 'gpt-5').status, 'retired');
  assert.equal(inspectModelLifecycle('openai', 'gpt-4o').status, 'deprecated');
  assert.equal(inspectModelLifecycle('openai', 'gpt-6.2-sol').status, 'active');

  assert.equal(inspectModelLifecycle('anthropic', 'claude-sonnet-4-20250514').status, 'deprecated');
  assert.equal(inspectModelLifecycle('anthropic', 'claude-sonnet-5-6').status, 'active');

  assert.equal(inspectModelLifecycle('gemini', 'gemini-4-argon').replacement, 'gemini-4-carbon');
  assert.equal(inspectModelLifecycle('gemini', 'gemini-3.8-flash').status, 'active');
});

