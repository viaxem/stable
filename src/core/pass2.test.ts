import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkspaceStore } from './workspaceStore';
import {
  estimateTokensCalibrated,
  getModelCalibrationMultiplier,
  getTokenCalibrationSnapshot,
  loadTokenCalibrationSnapshot,
  recordActualPromptTokens,
  resetTokenCalibration,
} from './tokenEstimator';
import { assemblePrompt } from './promptBuilder';
import { resolveGenerationOutcome } from './generationFinalize';
import { createInitialState } from '../services/storage';
import { createMessage } from './chatTree';
import { FALLBACK_PERSONA } from './personas';

test('workspaceStore isolates slice listeners and tracks navOnly & dirty thread IDs', () => {
  const baseChar = {
    id: 'char-pass2',
    spec: 'chara_card_v2' as const,
    spec_version: '2.0' as const,
    name: 'Test Char',
    description: 'Archivist.',
    personality: 'Calm.',
    scenario: 'Library.',
    first_mes: 'Hello.',
    alternate_greetings: [],
    mes_example: '',
    system_prompt: '',
    post_history_instructions: '',
    creator_notes: '',
    tags: [],
    avatar: '',
    character_book: {
      name: '',
      scan_depth: 4,
      token_budget: 256,
      recursive_scanning: false,
      entries: [],
      extensions: {},
    },
    extensions: {},
    updatedAt: 1,
  };
  const seedThread = {
    id: 'chat-pass2-main',
    characterId: baseChar.id,
    personaId: FALLBACK_PERSONA.id,
    branchName: 'Main',
    messages: [createMessage('assistant', 'Hello.')],
    updatedAt: 1,
  };
  const initial = {
    ...createInitialState(),
    characters: [baseChar],
    threads: [seedThread],
    activeCharacterId: baseChar.id,
    activeThreadId: seedThread.id,
  };
  const store = createWorkspaceStore(initial);

  let navCalls = 0;
  let threadCalls = 0;
  let metaCalls = 0;
  let charCalls = 0;

  store.subscribe('nav', () => navCalls++);
  store.subscribe('threads', () => threadCalls++);
  store.subscribe('meta', () => metaCalls++);
  store.subscribe('characters', () => charCalls++);

  // Add a second thread cleanly so we can switch nav
  const firstThread = initial.threads[0];
  assert.ok(firstThread, 'seed state should have at least one thread');
  const secondThread = {
    ...firstThread,
    id: 'chat-pass2-second',
    branchName: 'Second Branch',
  };
  store.setState((prev) => ({
    ...prev,
    threads: [...prev.threads, secondThread],
  }));
  assert.equal(threadCalls, 1);
  assert.equal(metaCalls, 0);
  assert.equal(charCalls, 0);

  // Consume dirty snapshot from thread addition
  const addSnap = store.consumeDirtySnapshot();
  assert.equal(addSnap.navOnly, false);
  assert.equal(addSnap.threadOrderDirty, true);
  assert.deepEqual(addSnap.dirtyThreadIds, ['chat-pass2-second']);

  // Pure navigation switch should ONLY notify 'nav' and set navOnly=true
  navCalls = 0;
  threadCalls = 0;
  metaCalls = 0;
  charCalls = 0;
  store.selectActiveThread(secondThread.id, secondThread.characterId);
  assert.equal(navCalls, 1);
  assert.equal(threadCalls, 0);
  assert.equal(metaCalls, 0);
  assert.equal(charCalls, 0);

  const navSnap = store.consumeDirtySnapshot();
  assert.equal(navSnap.navOnly, true);
  assert.equal(navSnap.metaDirty, true);
  assert.equal(navSnap.dirtyThreadIds.length, 0);
  assert.equal(navSnap.dirtyCharacterIds.length, 0);

  // O(1) updateThread should NOT mark metaDirty or notify nav/meta/chars
  navCalls = 0;
  threadCalls = 0;
  metaCalls = 0;
  charCalls = 0;
  store.updateThread(secondThread.id, (t) => ({ ...t, branchName: 'Renamed Branch' }));
  assert.equal(threadCalls, 1);
  assert.equal(navCalls, 0);
  assert.equal(metaCalls, 0);
  assert.equal(charCalls, 0);
  assert.equal(store.getThreadById(secondThread.id)?.branchName, 'Renamed Branch');

  const editSnap = store.consumeDirtySnapshot();
  assert.equal(editSnap.metaDirty, false);
  assert.equal(editSnap.navOnly, false);
  assert.deepEqual(editSnap.dirtyThreadIds, [secondThread.id]);

  // Summary-only stubs must never be mutated by updateThread
  const stubThread = {
    ...firstThread,
    id: 'chat-pass2-stub',
    branchName: 'Stub',
    _summaryOnly: true as const,
  };
  store.setState((prev) => ({
    ...prev,
    threads: [...prev.threads, stubThread],
  }));
  store.consumeDirtySnapshot();
  store.updateThread('chat-pass2-stub', (t) => ({ ...t, branchName: 'ShouldNotChange' }));
  assert.equal(store.getThreadById('chat-pass2-stub')?.branchName, 'Stub');
  assert.equal(store.peekDirtySnapshot().dirtyThreadIds.length, 0);

  // replaceStateClean resets all dirty tracking
  store.replaceStateClean(initial);
  const cleanSnap = store.peekDirtySnapshot();
  assert.equal(cleanSnap.metaDirty, false);
  assert.equal(cleanSnap.navOnly, false);
  assert.equal(cleanSnap.dirtyThreadIds.length, 0);
  assert.equal(cleanSnap.dirtyCharacterIds.length, 0);
});

test('tokenEstimator calibration persists via snapshot round-trip and ignores invalid entries', () => {
  resetTokenCalibration();
  recordActualPromptTokens('gemini-test-model', 1000, 1250);
  recordActualPromptTokens('gemini-test-model', 1000, 1250);
  const beforeFactor = getModelCalibrationMultiplier('gemini-test-model');
  assert.ok(beforeFactor > 1.1 && beforeFactor <= 1.3, `expected factor ~1.17, got ${beforeFactor}`);

  const snapshot = getTokenCalibrationSnapshot();
  assert.equal(snapshot['gemini-test-model']?.samples, 2);

  resetTokenCalibration();
  assert.equal(getModelCalibrationMultiplier('gemini-test-model'), 1.0);

  loadTokenCalibrationSnapshot({
    ...snapshot,
    'bad-too-high': { factor: 99, samples: 5 },
    'bad-too-low': { factor: 0.1, samples: 5 },
    'bad-nan': { factor: Number.NaN, samples: 1 },
  });
  assert.equal(
    getModelCalibrationMultiplier('gemini-test-model'),
    snapshot['gemini-test-model'].factor
  );
  assert.equal(getModelCalibrationMultiplier('bad-too-high'), 1.0);
  assert.equal(getModelCalibrationMultiplier('bad-too-low'), 1.0);
  assert.equal(getModelCalibrationMultiplier('bad-nan'), 1.0);

  // estimateTokensCalibrated honors learned model factor
  const sample = 'The quick brown fox jumps over the lazy dog while exploring the observatory.';
  const rawEst = estimateTokensCalibrated(sample);
  const calEst = estimateTokensCalibrated(sample, 'gemini-test-model');
  assert.ok(calEst >= rawEst, `expected calibrated ${calEst} >= raw ${rawEst}`);

  resetTokenCalibration();
});

test('promptBuilder applies calibrationMultiplier and modelKey scaling cleanly', () => {
  resetTokenCalibration();
  const state = createInitialState();
  const character = {
    id: 'char-pass2-cal',
    spec: 'chara_card_v2' as const,
    spec_version: '2.0' as const,
    name: 'Test Char',
    description: 'Archivist.',
    personality: 'Calm.',
    scenario: 'Library.',
    first_mes: 'Hello.',
    alternate_greetings: [],
    mes_example: '',
    system_prompt: '',
    post_history_instructions: '',
    creator_notes: '',
    tags: [],
    avatar: '',
    character_book: {
      name: '',
      scan_depth: 4,
      token_budget: 256,
      recursive_scanning: false,
      entries: [],
      extensions: {},
    },
    extensions: {},
    updatedAt: 1,
  };
  const persona = state.personas[0] ?? FALLBACK_PERSONA;
  const preset = state.presets[0];
  const messages = [
    createMessage('user', 'Tell me about the brass astrolabe in the gallery.'),
    createMessage('assistant', 'Its outer rings click softly whenever the harbor tide shifts.'),
  ];

  const base = assemblePrompt({
    character,
    persona,
    preset,
    globalBook: state.globalBook,
    messages,
  });

  const scaled = assemblePrompt({
    character,
    persona,
    preset,
    globalBook: state.globalBook,
    messages,
    calibrationMultiplier: 1.25,
  });

  assert.equal(scaled.systemInstruction, base.systemInstruction);
  assert.deepEqual(scaled.messages, base.messages);
  assert.ok(
    scaled.totalTokens > base.totalTokens,
    `expected scaled tokens (${scaled.totalTokens}) > base (${base.totalTokens})`
  );

  // Learned modelKey path matches explicit multiplier when no override is supplied
  recordActualPromptTokens('model-scale-check', 1000, 1500);
  const byModel = assemblePrompt({
    character,
    persona,
    preset,
    globalBook: state.globalBook,
    messages,
    modelKey: 'model-scale-check',
  });
  assert.ok(byModel.totalTokens > base.totalTokens);
  resetTokenCalibration();
});

test('resolveGenerationOutcome prefers actualCompletionTokens over local estimate', () => {
  const withActual = resolveGenerationOutcome({
    reason: 'completed',
    accumulated: 'Hello world from the observatory.',
    accumulatedReasoning: '',
    stripSpeakerPrefix: false,
    speakerAliases: [],
    regexRules: [],
    startedAt: 100,
    firstTokenAt: 200,
    finishedAt: 1200,
    model: 'test-model',
    actualCompletionTokens: 42,
  });
  assert.equal(withActual.action, 'commit');
  assert.equal(withActual.stats.tokens, 42);

  const fallback = resolveGenerationOutcome({
    reason: 'completed',
    accumulated: 'Hello world from the observatory.',
    accumulatedReasoning: '',
    stripSpeakerPrefix: false,
    speakerAliases: [],
    regexRules: [],
    startedAt: 100,
    firstTokenAt: 200,
    finishedAt: 1200,
    model: 'test-model',
    actualCompletionTokens: 0,
  });
  assert.equal(fallback.action, 'commit');
  assert.ok((fallback.stats.tokens ?? 0) > 0 && fallback.stats.tokens !== 42);
});

test('CUSTOM_CSS_PRESETS pass privacy CSS sanitization unchanged and match all 21 app-wide Layouts & Layout Default palettes', async () => {
  const { CUSTOM_CSS_PRESETS, findMatchingCssPreset } = await import('./cssPresets');
  const {
    DEFAULT_USER_SETTINGS,
    THEME_OPTIONS,
    getThemeProseDefaults,
    isLightTheme,
    normalizeLoadedStoreState,
    sanitizeCustomCssForPrivacy,
  } = await import('../services/storage');
  const { DEFAULT_PRESETS } = await import('./seedData');
  const { extractCreatorNotesPreview } = await import('./safeHtml');

  assert.deepEqual(
    CUSTOM_CSS_PRESETS.map((p) => p.id),
    [
      'studio-classic',
      'bubbles',
      'relay',
      'strife',
      'telegraph',
      'manuscript',
      'wireframe',
      'liquid-glass',
      'atelier-rail',
      'floating-dock',
      'vellum',
      'phosphor',
      'prism-grid',
      'soft-tactile',
      'velvet-stage',
      'obsidian-ink',
      'ribbon-ledger',
      'broadsheet',
      'cyberdeck',
      'split-deck',
      'gallery-zine',
    ]
  );
  assert.equal(findMatchingCssPreset('')?.id, 'studio-classic');
  for (const preset of CUSTOM_CSS_PRESETS) {
    assert.equal(preset.defaultPalette.swatches.length, 3, `${preset.id} needs 3 swatches`);
    if (preset.id === 'studio-classic') {
      assert.equal(preset.css, '');
      continue;
    }
    assert.ok(
      preset.css.includes(':root[data-theme="layout-default"]'),
      `${preset.id} must define layout-default signature palette`
    );
    assert.ok(preset.css.includes('.stable-'), `${preset.id} must target stable-* hooks`);
    assert.ok(preset.css.length <= 200_000, `${preset.id} exceeds customCss limit`);
    assert.equal(preset.css.includes('/*'), false, `${preset.id} should stay comment-free`);
    assert.equal(preset.css.includes('url('), false, `${preset.id} should not use url()`);
    assert.equal(sanitizeCustomCssForPrivacy(preset.css, true), preset.css);
    assert.equal(findMatchingCssPreset(preset.css)?.id, preset.id);
  }

  assert.equal(THEME_OPTIONS[0]?.id, 'layout-default');
  assert.equal(THEME_OPTIONS[1]?.id, 'layout-default-light');
  assert.ok(THEME_OPTIONS.some((t) => t.id === 'monochrome'));
  assert.ok(THEME_OPTIONS.some((t) => t.id === 'lsd-dark'));
  assert.ok(THEME_OPTIONS.some((t) => t.id === 'vice-dark'));
  assert.ok(THEME_OPTIONS.some((t) => t.id === 'vice-light'));

  const vellum = CUSTOM_CSS_PRESETS.find((p) => p.id === 'vellum');
  const prism = CUSTOM_CSS_PRESETS.find((p) => p.id === 'prism-grid');
  const wireframe = CUSTOM_CSS_PRESETS.find((p) => p.id === 'wireframe');
  assert.ok(vellum && prism && wireframe);

  assert.equal(isLightTheme('layout-default', vellum.css), true);
  assert.equal(isLightTheme('layout-default', prism.css), true);
  assert.equal(isLightTheme('layout-default', wireframe.css), false);
  assert.equal(
    getThemeProseDefaults('layout-default', vellum.css).proseColor,
    vellum.defaultProseColors.light.proseColor
  );
  assert.equal(
    getThemeProseDefaults('layout-default', wireframe.css).proseColor,
    wireframe.defaultProseColors.dark.proseColor
  );

  assert.equal(DEFAULT_PRESETS.length, 1);
  assert.equal(DEFAULT_PRESETS[0]?.name, 'Default');
  assert.equal(DEFAULT_USER_SETTINGS.showGuidedBeatBar, false);
  assert.equal(DEFAULT_USER_SETTINGS.showBrandLogo, true);

  const normalizedCustom = normalizeLoadedStoreState({
    settings: {
      theme: 'layout-default',
      showBrandLogo: false,
    },
  });
  assert.equal(normalizedCustom.settings.theme, 'layout-default');
  assert.equal(normalizedCustom.settings.showBrandLogo, false);

  const normalizedDefault = normalizeLoadedStoreState({});
  assert.equal(normalizedDefault.settings.showBrandLogo, true);

  const previewAllowed = extractCreatorNotesPreview(
    '<b>Hello</b> world ![banner](https://cdn.example.com/art.png)',
    { forbidExternalMedia: false }
  );
  assert.equal(previewAllowed.text, 'Hello world');
  assert.equal(previewAllowed.thumbnailUrl, 'https://cdn.example.com/art.png');

  const previewBlocked = extractCreatorNotesPreview(
    '<b>Hello</b> world ![banner](https://cdn.example.com/art.png)',
    { forbidExternalMedia: true }
  );
  assert.equal(previewBlocked.text, 'Hello world');
  assert.equal(previewBlocked.thumbnailUrl, null);
});
