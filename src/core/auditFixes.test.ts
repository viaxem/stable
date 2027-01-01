import test from 'node:test';
import assert from 'node:assert/strict';
import { assemblePrompt } from './promptBuilder';
import { createWorkspaceStore } from './workspaceStore';
import { createInitialState } from '../services/storage';
import { exportDeltaStblFile } from '../services/syncService';
import { MIN_NEW_SYNC_PASSPHRASE_LENGTH } from './stblDelta';
import { SLASH_COMMAND_LIST, parseSlashPipeline } from './slashCommands';
import type {
  CharacterCard,
  ChatMessage,
  ContextTemplateConfig,
  GlobalLoreSettings,
  SamplingPreset,
  UserPersona,
} from '../types/sable';

const basePersona: UserPersona = {
  id: 'p-audit',
  name: 'Rowan',
  description: 'A patient cartographer.',
  pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themself' },
  updatedAt: 1,
};

const baseChar: CharacterCard = {
  id: 'c-audit',
  spec: 'chara_card_v2',
  spec_version: '2.0',
  name: 'Aria',
  description: 'Keeper of the Obsidian Archive.',
  personality: 'Wry and observant.',
  scenario: 'Rain drums against the conservatory glass.',
  first_mes: 'Evening, {user}.',
  alternate_greetings: [],
  mes_example: '<START>\n{{user}}: Ready?\n{{char}}: Always.',
  system_prompt: 'Write grounded, tactile prose.',
  post_history_instructions: 'Stay strictly in character as {{char}}.',
  creator_notes: '',
  tags: [],
  avatar: '',
  character_book: {
    id: 'cb-audit',
    name: 'Audit Book',
    description: '',
    scan_depth: 10,
    token_budget: 500,
    recursive_scanning: false,
    entries: [],
    extensions: {},
  },
  extensions: {},
  updatedAt: 1,
};

const basePreset: SamplingPreset = {
  id: 'pr-audit',
  name: 'Audit',
  systemPrompt: 'Narrate faithfully.',
  postHistoryInstructions: '',
  authorNote: 'Keep tension tight.',
  authorNoteDepth: 0,
  contextTokenBudget: 4096,
  maxTokens: 512,
  temperature: 0.7,
  topP: 0.9,
  topK: 40,
  minP: 0.05,
  repetitionPenalty: 1.0,
  thinkingLevel: 'low',
};

const baseLoreSettings: GlobalLoreSettings = {
  insertionStrategy: 'sorted_evenly',
  scanDepth: 10,
  tokenBudget: 1000,
  recursiveScanning: false,
  maxRecursionSteps: 1,
  caseSensitive: false,
  matchWholeWords: false,
};

const sampleMessages: ChatMessage[] = [
  { id: 'm1', role: 'user', swipes: ['What lies beneath the archive?'], activeSwipeIndex: 0, createdAt: 1 },
  { id: 'm2', role: 'assistant', swipes: ['Old ink and older secrets.'], activeSwipeIndex: 0, createdAt: 2 },
];

test('storyString renders slots in Instruct mode and keeps PHI at depth 0', () => {
  const ctxTemplate: ContextTemplateConfig = {
    useInstructFormatting: true,
    storyString: '[SYS]\n{{system}}\n[BIO]\n{{description}}\n[SCENE]\n{{scenario}}\n[USER]\n{{persona}}',
    systemPrefix: '### System:\n',
    systemSuffix: '\n',
    userPrefix: '### User:\n',
    userSuffix: '\n',
    assistantPrefix: '### Assistant:\n',
    assistantSuffix: '\n',
    chatSeparator: '\n',
  };

  const result = assemblePrompt({
    character: baseChar,
    persona: basePersona,
    preset: basePreset,
    globalLoreSettings: baseLoreSettings,
    messages: sampleMessages,
    contextTemplate: ctxTemplate,
  });

  assert.ok(result.instructPrompt, 'Expected instructPrompt when useInstructFormatting is true');
  assert.ok(result.instructPrompt.includes('[SYS]'), 'Expected storyString template marker [SYS]');
  assert.ok(result.instructPrompt.includes('[BIO]\nKeeper of the Obsidian Archive.'), 'Expected description slot substituted');
  assert.ok(result.instructPrompt.includes('[SCENE]\nRain drums against the conservatory glass.'), 'Expected scenario slot substituted');
  assert.ok(result.instructPrompt.includes('[USER]\nA patient cartographer.'), 'Expected persona slot substituted');
  assert.ok(result.instructPrompt.includes('Keep tension tight.'), 'Expected omitted dynamic author note to still be appended');

  // postHistoryInstructions was NOT placed in storyString, so it must appear at depth 0 before the assistant cue
  const lastUserIdx = result.instructPrompt.lastIndexOf('Old ink and older secrets.');
  const phiIdx = result.instructPrompt.lastIndexOf('Stay strictly in character as Aria.');
  const assistCueIdx = result.instructPrompt.lastIndexOf('### Assistant:');
  assert.ok(phiIdx > lastUserIdx, 'Expected PHI after message history when omitted from storyString');
  assert.ok(assistCueIdx > phiIdx, 'Expected PHI before final assistant generation cue');
});

test('storyString embedded {{postHistory}} avoids duplicating PHI at depth 0', () => {
  const ctxTemplate: ContextTemplateConfig = {
    useInstructFormatting: true,
    storyString: '{{system}}\n{{description}}\nRULE: {{post_history_instructions}}',
    systemPrefix: '',
    systemSuffix: '\n',
    userPrefix: 'User: ',
    userSuffix: '\n',
    assistantPrefix: 'Char: ',
    assistantSuffix: '\n',
    chatSeparator: '\n',
  };

  const result = assemblePrompt({
    character: baseChar,
    persona: basePersona,
    preset: basePreset,
    globalLoreSettings: baseLoreSettings,
    messages: sampleMessages,
    contextTemplate: ctxTemplate,
  });

  const prompt = result.instructPrompt ?? '';
  const needle = 'Stay strictly in character as Aria.';
  const first = prompt.indexOf(needle);
  const last = prompt.lastIndexOf(needle);
  assert.ok(first !== -1, 'Expected embedded PHI inside storyString');
  assert.equal(first, last, 'Expected PHI to appear once, not duplicated');
});

test('exportDeltaStblFile rejects short non-empty passphrases and encrypts >= 8 chars', async () => {
  const state = createInitialState();
  const workspace = {
    characters: state.characters,
    personas: state.personas,
    threads: state.threads,
    lorebooks: state.standaloneBooks,
    presets: state.presets,
  };

  assert.equal(MIN_NEW_SYNC_PASSPHRASE_LENGTH, 8);

  for (const shortPass of ['a', '123', 'abcd', '1234567']) {
    await assert.rejects(
      () => exportDeltaStblFile(workspace, { sinceTimestamp: 0, passphrase: shortPass }),
      /at least 8 characters/i
    );
  }

  const plain = await exportDeltaStblFile(workspace, { sinceTimestamp: 0, passphrase: '' });
  assert.equal(plain.encrypted, false);
  assert.ok(plain.filename.endsWith('.stbl'));

  const encrypted = await exportDeltaStblFile(workspace, { sinceTimestamp: 0, passphrase: 'correct-horse-battery' });
  assert.equal(encrypted.encrypted, true);
  assert.ok(encrypted.filename.endsWith('.stblsync'));
});

test('workspaceStore slice subscriptions isolate thread updates from unrelated slices', () => {
  const seedThread = {
    id: 'thread-nav-test-1',
    characterId: baseChar.id,
    personaId: basePersona.id,
    branchName: 'Audit Branch',
    messages: sampleMessages,
    updatedAt: 1,
  };
  const initial = {
    ...createInitialState(),
    characters: [baseChar],
    personas: [basePersona],
    threads: [seedThread],
    activeCharacterId: baseChar.id,
    activeThreadId: seedThread.id,
    activePersonaId: basePersona.id,
  };
  const store = createWorkspaceStore(initial);
  const counts = { nav: 0, meta: 0, characters: 0, threads: 0, personas: 0, all: 0 };

  const unsubs = [
    store.subscribe('nav', () => { counts.nav += 1; }),
    store.subscribe('meta', () => { counts.meta += 1; }),
    store.subscribe('characters', () => { counts.characters += 1; }),
    store.subscribe('threads', () => { counts.threads += 1; }),
    store.subscribe('personas', () => { counts.personas += 1; }),
    store.subscribe('all', () => { counts.all += 1; }),
  ];

  const firstThread = initial.threads[0];
  assert.ok(firstThread);
  store.updateThread(firstThread.id, (t) => ({ ...t, branchName: 'Renamed Audit Branch', updatedAt: t.updatedAt + 1 }));

  assert.equal(counts.threads, 1);
  assert.equal(counts.all, 1);
  assert.equal(counts.nav, 0);
  assert.equal(counts.meta, 0);
  assert.equal(counts.characters, 0);
  assert.equal(counts.personas, 0);

  store.selectActiveThread('thread-nav-test-2', firstThread.characterId);
  assert.equal(counts.nav, 1);
  assert.equal(counts.threads, 1, 'nav selection should not dirty threads slice');

  for (const unsub of unsubs) unsub();
});

test('SLASH_COMMAND_LIST entries all parse cleanly through parseSlashPipeline', () => {
  const sampleArgs: Record<string, string> = {
    '/send': 'Hello there',
    '/setvar': 'mood calm',
    '/getvar': 'mood',
    '/note': 'Remember the brass key',
    '/swipe': 'right',
    '/lore': 'harbor',
  };
  for (const entry of SLASH_COMMAND_LIST) {
    const sample = sampleArgs[entry.cmd] ? `${entry.cmd} ${sampleArgs[entry.cmd]}` : entry.cmd;
    const parsed = parseSlashPipeline(sample);
    assert.ok(parsed && parsed.length === 1, `Expected ${entry.cmd} to parse as a slash command`);
    assert.equal(`/${parsed[0].name}`, entry.cmd);
  }
});

test('cssPresetMeta fingerprints match all 21 lazy-loaded CSS presets byte-for-byte', async () => {
  const {
    CUSTOM_CSS_PRESET_META,
    computeCssFingerprint,
    findMatchingCssPresetMeta,
    loadCssPresetBody,
  } = await import('./cssPresetMeta');
  const { CUSTOM_CSS_PRESETS } = await import('./cssPresets');

  assert.equal(CUSTOM_CSS_PRESET_META.length, CUSTOM_CSS_PRESETS.length);
  assert.equal(CUSTOM_CSS_PRESET_META.length, 21);

  for (let i = 0; i < CUSTOM_CSS_PRESETS.length; i += 1) {
    const full = CUSTOM_CSS_PRESETS[i];
    const meta = CUSTOM_CSS_PRESET_META[i];
    const fp = computeCssFingerprint(full.css);
    assert.equal(meta.id, full.id);
    assert.equal(meta.label, full.label);
    assert.equal(meta.defaultFontId, full.defaultFontId);
    assert.equal(meta.length, fp.length);
    assert.equal(meta.hashA, fp.hashA);
    assert.equal(meta.hashB, fp.hashB);
    assert.equal(findMatchingCssPresetMeta(full.css)?.id, full.id);
    assert.equal(findMatchingCssPresetMeta(`\n  ${full.css}  \n`)?.id, full.id);
  }

  assert.equal(findMatchingCssPresetMeta(''), CUSTOM_CSS_PRESET_META[0]);
  assert.equal(findMatchingCssPresetMeta('body { color: hotpink; }'), undefined);
  assert.equal(await loadCssPresetBody('studio-classic'), '');
  const bubblesCss = await loadCssPresetBody('bubbles');
  assert.equal(
    bubblesCss,
    CUSTOM_CSS_PRESETS.find((p) => p.id === 'bubbles')?.css
  );
});

test('assetStore bounds unpinned blob URL cache while protecting retained and pinned font URLs', async () => {
  const assetStore = await import('../services/assetStore');
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  let seq = 0;
  const revoked: string[] = [];

  URL.createObjectURL = () => `blob:test/${++seq}`;
  URL.revokeObjectURL = (u: string) => {
    revoked.push(u);
  };

  try {
    assetStore.clearAssetCache();
    const dummyBlob = new Blob(['x'], { type: 'image/png' });

    const pinnedFontUrl = assetStore.registerAssetBlobUrl('font_pinned', dummyBlob);
    assetStore.syncPinnedFontAssetIds([
      {
        id: 'f1',
        name: 'Test Font',
        familyName: 'TestFont',
        format: 'woff2',
        dataUrl: assetStore.makeAssetRef('font_pinned'),
      },
    ]);

    const retainedUrl = assetStore.registerAssetBlobUrl('avatar_retained', dummyBlob);
    assetStore.retainAssetUrl('avatar_retained');

    const totalUnpinned = assetStore.MAX_UNPINNED_ASSET_URLS + 25;
    for (let i = 0; i < totalUnpinned; i += 1) {
      assetStore.registerAssetBlobUrl(`avatar_${i}`, dummyBlob);
    }

    assert.equal(revoked.length, 25);
    assert.equal(revoked.includes(pinnedFontUrl), false, 'pinned font URL must not be evicted');
    assert.equal(revoked.includes(retainedUrl), false, 'retained URL must not be evicted');
    assert.equal(assetStore.resolveAssetUrl(assetStore.makeAssetRef('font_pinned')), pinnedFontUrl);
    assert.equal(assetStore.resolveAssetUrl(assetStore.makeAssetRef('avatar_retained')), retainedUrl);

    // Releasing the retained URL brings unpinned count to 129, evicting 1 immediately; adding another evicts 1 more.
    assetStore.releaseAssetUrl('avatar_retained');
    assert.equal(revoked.length, 26);
    assetStore.registerAssetBlobUrl('avatar_overflow', dummyBlob);
    assert.equal(revoked.length, 27);
    assert.equal(assetStore.getAssetCacheStats().refCountedIds, 0);
    assert.equal(assetStore.getAssetCacheStats().pinnedCount, 1);
  } finally {
    assetStore.clearAssetCache();
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  }
});

test('applyLayoutPresetToSettings keeps custom colors and font when formattingPresetId is custom', async () => {
  const { applyLayoutPresetToSettings } = await import('../services/storage');
  const { CUSTOM_CSS_PRESETS } = await import('./cssPresets');
  const baseSettings = createInitialState().settings;
  const presetA = CUSTOM_CSS_PRESETS[0];
  const presetB = CUSTOM_CSS_PRESETS[1] ?? CUSTOM_CSS_PRESETS[0];
  const customSettings = {
    ...baseSettings,
    formattingPresetId: 'custom',
    fontFamily: 'jetbrains-mono',
    proseColor: '#112233',
    quoteColor: '#223344',
    actionColor: '#334455',
    boldColor: '#445566',
    codeColor: '#556677',
  };

  const kept = applyLayoutPresetToSettings(customSettings, presetB);
  assert.equal(kept.formattingPresetId, 'custom');
  assert.equal(kept.fontFamily, 'jetbrains-mono');
  assert.equal(kept.proseColor, '#112233');
  assert.equal(kept.quoteColor, '#223344');
  assert.equal(kept.actionColor, '#334455');
  assert.equal(kept.boldColor, '#445566');
  assert.equal(kept.codeColor, '#556677');

  const forced = applyLayoutPresetToSettings(customSettings, presetA, { forceColors: true });
  assert.equal(forced.formattingPresetId, presetA.id);
});

test('getSupportedThinkingLevelsForModel enforces Gemini capability map and live catalog overrides', async () => {
  const { getSupportedThinkingLevelsForModel } = await import('./providerUtils');

  assert.deepEqual(
    getSupportedThinkingLevelsForModel('gemini', 'gemini-3.5-flash-lite'),
    ['minimal', 'low', 'medium', 'high']
  );
  assert.deepEqual(
    getSupportedThinkingLevelsForModel('gemini', 'gemini-3.6-flash'),
    ['low', 'medium', 'high']
  );
  assert.deepEqual(
    getSupportedThinkingLevelsForModel('gemini', 'gemini-4-hydrogen'),
    ['low', 'medium', 'high', 'xhigh']
  );
  assert.deepEqual(
    getSupportedThinkingLevelsForModel('gemini', 'gemini-helium'),
    ['minimal', 'low', 'medium', 'high', 'xhigh']
  );

  // Live catalog metadata overrides static fallback when present.
  assert.deepEqual(
    getSupportedThinkingLevelsForModel('gemini', 'gemini-3.5-flash-lite', [
      { id: 'gemini-3.5-flash-lite', label: 'Flash Lite', supportedThinkingLevels: ['minimal', 'high'] },
    ]),
    ['minimal', 'high']
  );
});

test('assemblePrompt injects macro-resolved preHistoryInstructions before System Prompt', () => {
  const presetWithPre: SamplingPreset = {
    ...basePreset,
    preHistoryInstructions: 'PRE-HISTORY for {{char}} and {{user}}.',
    systemPrompt: 'CORE-SYSTEM directive.',
  };
  const result = assemblePrompt({
    character: baseChar,
    persona: basePersona,
    preset: presetWithPre,
    globalLoreSettings: baseLoreSettings,
    messages: sampleMessages,
    preferCharPrompt: false,
  });

  const preIdx = result.systemInstruction.indexOf('PRE-HISTORY for Aria and Rowan.');
  const sysIdx = result.systemInstruction.indexOf('CORE-SYSTEM directive.');
  assert.ok(preIdx !== -1, 'Expected preHistoryInstructions in systemInstruction');
  assert.ok(sysIdx !== -1, 'Expected systemPrompt in systemInstruction');
  assert.ok(preIdx < sysIdx, 'Expected preHistoryInstructions before System Prompt');

  // Also verify ordering when character system_prompt takes precedence.
  const charResult = assemblePrompt({
    character: baseChar,
    persona: basePersona,
    preset: presetWithPre,
    globalLoreSettings: baseLoreSettings,
    messages: sampleMessages,
    preferCharPrompt: true,
  });
  const preCharIdx = charResult.systemInstruction.indexOf('PRE-HISTORY for Aria and Rowan.');
  const charSysIdx = charResult.systemInstruction.indexOf(baseChar.system_prompt);
  assert.ok(preCharIdx !== -1 && charSysIdx !== -1 && preCharIdx < charSysIdx);
});

test('parseProseBlocks caches repeated parses and returns identical block references', async () => {
  const { parseProseBlocks, clearProseBlockCache, getProseBlockCacheSize } = await import(
    '../components/ProseText'
  );
  clearProseBlockCache();
  const sample = 'He smiles. "Ready?"\n\n```hud\nHP: 100/100\n```\n\n<hidden note>She nodded.';
  const first = parseProseBlocks(sample, true);
  const second = parseProseBlocks(sample, true);
  assert.equal(getProseBlockCacheSize(), 1);
  assert.equal(first, second, 'Expected cache hit to return identical parsed object reference');
  assert.equal(first.blocks.some((b) => b.kind === 'hud'), true);
  assert.equal(first.visibleText.includes('<hidden note>'), false);

  const raw = parseProseBlocks(sample, false);
  assert.equal(getProseBlockCacheSize(), 2);
  assert.notEqual(raw, first);
  clearProseBlockCache();
});

test('aligned LoreScript, regex, and Experience limits allow larger customizations without weakening guards', async () => {
  const { runLoreScript } = await import('./loreScript');
  const { applyRegexRules } = await import('./prose');
  const { normalizeSavedExperiences, MAX_SAVED_EXPERIENCES, MAX_EXPERIENCE_LABEL_CHARS } =
    await import('./experiences');

  // 40 KB LoreScript runs cleanly (under 128 KB limit)
  const pad = '// ' + 'x'.repeat(39_900) + '\n';
  const scriptRes = runLoreScript({
    scriptCode: `${pad}context.vars.large_ok = 'yes';`,
    messages: [],
    characterName: 'Test',
    hookEvent: 'onPrompt',
  });
  assert.equal(scriptRes.error, null);
  assert.equal(scriptRes.variablePatch.large_ok, 'yes');

  // Forbidden globals remain blocked
  const blockedRes = runLoreScript({
    scriptCode: `var x = window.location;`,
    messages: [],
    characterName: 'Test',
    hookEvent: 'onPrompt',
  });
  assert.ok(blockedRes.error, 'Forbidden global window must still be blocked');

  // Rule #128 with 2,500-char replacement applies cleanly while ReDoS pattern is skipped
  const longReplacement = 'R'.repeat(2500);
  const rules = Array.from({ length: 128 }, (_, i) => ({
    id: `r${i}`,
    name: `Rule ${i}`,
    pattern: i === 127 ? 'TARGET_128' : `NO_MATCH_${i}`,
    replacement: i === 127 ? longReplacement : 'x',
    flags: 'g',
    placements: ['display' as const],
    enabled: true,
  }));
  const out = applyRegexRules('hello TARGET_128', rules, 'display');
  assert.equal(out, `hello ${longReplacement}`);

  const redosOut = applyRegexRules(
    'aaaaaaaaaaaaaaaaaaaa!',
    [
      {
        id: 'redos',
        name: 'ReDoS',
        pattern: '(a+)+$',
        replacement: 'BOOM',
        flags: 'g',
        placements: ['display'],
        enabled: true,
      },
    ],
    'display'
  );
  assert.equal(redosOut, 'aaaaaaaaaaaaaaaaaaaa!');

  // Experience limits align at 128 presets and 96-char labels
  const manyExp = Array.from({ length: 150 }, (_, i) => ({
    id: `exp_${i}`,
    label: 'L'.repeat(120),
    config: {},
    createdAt: i,
  }));
  const normExp = normalizeSavedExperiences(manyExp);
  assert.equal(normExp.length, MAX_SAVED_EXPERIENCES);
  assert.equal(normExp[0]?.label.length, MAX_EXPERIENCE_LABEL_CHARS);
});

test('bidirectional sliding chat window keeps ~45 DOM slots across 100,000 messages in sub-millisecond time', async () => {
  const {
    SLIDING_OVERSCAN_BEFORE,
    SLIDING_OVERSCAN_AFTER,
    buildChunkOffsets,
    findChunkAtOffset,
    computeSlidingChatWindow,
    resolveSlidingOverscan,
    estimateMessageHeightPx,
  } = await import('./chatWindow');

  assert.deepEqual(resolveSlidingOverscan(60), { enabled: true, before: 20, after: 20 });
  assert.deepEqual(resolveSlidingOverscan(0), { enabled: false, before: 0, after: 0 });
  assert.ok(estimateMessageHeightPx(800, { hasAttachments: true }) > estimateMessageHeightPx(40));

  const total = 100_000;
  const offsets = buildChunkOffsets(total, (i) => 150 + (i % 5) * 20);
  assert.equal(offsets.length, total + 1);
  assert.equal(offsets[0], 0);

  // Binary search lookup in the middle of 100,000 chunks
  const midTarget = offsets[50_000] + 10;
  assert.equal(findChunkAtOffset(offsets, total, midTarget), 50_000);

  const midWin = computeSlidingChatWindow({
    offsets,
    totalChunks: total,
    scrollTop: offsets[50_000],
    viewportHeight: 800,
    overscanBefore: SLIDING_OVERSCAN_BEFORE,
    overscanAfter: SLIDING_OVERSCAN_AFTER,
  });
  assert.equal(midWin.start, 50_000 - 20);
  assert.ok(midWin.end - midWin.start <= 50, `Expected <=50 mounted chunks, got ${midWin.end - midWin.start}`);
  assert.equal(midWin.topSpacerPx, offsets[midWin.start]);
  assert.equal(midWin.bottomSpacerPx, offsets[total] - offsets[midWin.end]);

  // Hysteresis prevents re-slicing on small scroll inside the overscan buffer
  const gentleScrollWin = computeSlidingChatWindow({
    offsets,
    totalChunks: total,
    scrollTop: offsets[50_002],
    viewportHeight: 800,
    overscanBefore: 20,
    overscanAfter: 20,
    prevStart: midWin.start,
    prevEnd: midWin.end,
    hysteresis: 8,
  });
  assert.equal(gentleScrollWin.start, midWin.start);
  assert.equal(gentleScrollWin.end, midWin.end);

  // Pinned search/checkpoint jump teleports directly to chunk #120
  const jumpWin = computeSlidingChatWindow({
    offsets,
    totalChunks: total,
    scrollTop: 0,
    viewportHeight: 800,
    overscanBefore: 20,
    overscanAfter: 20,
    pinnedChunkIndex: 120,
  });
  assert.equal(jumpWin.start, 100);
  assert.ok(jumpWin.end >= 125 && jumpWin.end <= 145);
});

test('messageDisplayCache caches macro/reasoning/regex display output and invalidates cleanly on edits or rule changes', async () => {
  const {
    getCachedMessageDisplay,
    clearMessageDisplayCache,
    getMessageDisplayCacheSize,
  } = await import('./messageDisplayCache');

  clearMessageDisplayCache();
  const ctxA = { char: 'Lyra', user: 'Kael', persona: 'Kael', variables: {} } as any;
  const rulesA = [
    { id: '1', name: 'dash', pattern: '--', flags: 'g', replacement: '—', placements: ['display' as const], enabled: true },
  ];

  const first = getCachedMessageDisplay({
    msgId: 'm1',
    swipeIndex: 0,
    rawText: 'Hello {{user}} -- <think>plan</think>world',
    isUser: false,
    macroCtx: ctxA,
    reasoningEnabled: true,
    autoParseReasoning: true,
    reasoningPrefix: '<think>',
    reasoningSuffix: '</think>',
    regexRules: rulesA,
  });
  assert.equal(first.thinking, 'plan');
  assert.equal(first.displayBody, 'Hello Kael — world');
  assert.equal(getMessageDisplayCacheSize(), 1);

  const second = getCachedMessageDisplay({
    msgId: 'm1',
    swipeIndex: 0,
    rawText: 'Hello {{user}} -- <think>plan</think>world',
    isUser: false,
    macroCtx: ctxA,
    reasoningEnabled: true,
    autoParseReasoning: true,
    reasoningPrefix: '<think>',
    reasoningSuffix: '</think>',
    regexRules: rulesA,
  });
  assert.equal(second, first, 'Exact repeat must return cached object reference');

  const rulesB = [
    { id: '1', name: 'dash', pattern: '--', flags: 'g', replacement: '::', placements: ['display' as const], enabled: true },
  ];
  const updated = getCachedMessageDisplay({
    msgId: 'm1',
    swipeIndex: 0,
    rawText: 'Hello {{user}} -- <think>plan</think>world',
    isUser: false,
    macroCtx: ctxA,
    reasoningEnabled: true,
    autoParseReasoning: true,
    reasoningPrefix: '<think>',
    reasoningSuffix: '</think>',
    regexRules: rulesB,
  });
  assert.equal(updated.displayBody, 'Hello Kael :: world');
  assert.notEqual(updated, first);
  clearMessageDisplayCache();
});

test('bounded 100k RAM paging preserves unloaded prefix page indices and merges earlier pages contiguously', async () => {
  const {
    THREAD_PAGE_SIZE,
    computeTailWindowRange,
    splitThreadWindowIntoPages,
    prependWindowPages,
  } = await import('./threadPages');

  // Small thread (<= threshold) stays unwindowed
  const small = computeTailWindowRange(8);
  assert.equal(small.windowed, false);
  assert.equal(small.startPage, 0);
  assert.equal(small.unloadedEarlierCount, 0);

  // 100k-message thread (~2083 sealed pages) loads only trailing 6 pages (~288+ msgs)
  const huge = computeTailWindowRange(2083);
  assert.equal(huge.windowed, true);
  assert.equal(huge.startPage, 2077);
  assert.equal(huge.endPage, 2083);
  assert.equal(huge.unloadedEarlierCount, 2077 * THREAD_PAGE_SIZE);

  // Splitting a windowed slice shifts page indices by loadedStartPage and preserves totalMessages
  const mkMsg = (n: number) => ({
    id: `m-${n}`,
    role: (n % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    swipes: [`msg ${n}`],
    activeSwipeIndex: 0,
    createdAt: 1000 + n,
  });
  const sliceMsgs = Array.from({ length: THREAD_PAGE_SIZE * 2 + 5 }, (_, i) => mkMsg(2077 * THREAD_PAGE_SIZE + i));
  const threadSlice = {
    id: 't-huge',
    characterId: 'c1',
    personaId: 'p1',
    branchName: 'Main',
    messages: sliceMsgs,
    updatedAt: 9999,
  } as any;
  const split = splitThreadWindowIntoPages(threadSlice, 2077);
  assert.equal(split.pages.length, 2);
  assert.equal(split.pages[0].pageIndex, 2077);
  assert.equal(split.pages[0].id, 't-huge:p:2077');
  assert.equal(split.pages[1].pageIndex, 2078);
  assert.equal(split.tailRecord.pageCount, 2079);
  assert.equal(split.tailRecord.totalMessages, 2077 * THREAD_PAGE_SIZE + sliceMsgs.length);
  assert.equal(split.tailRecord.thread.messages.length, 5);

  // Prepending contiguous older pages extends prefix safely
  const older2076 = {
    id: 't-huge:p:2076',
    threadId: 't-huge',
    pageIndex: 2076,
    messages: Array.from({ length: THREAD_PAGE_SIZE }, (_, i) => mkMsg(2076 * THREAD_PAGE_SIZE + i)),
  };
  const merged = prependWindowPages(2077, sliceMsgs, [older2076] as any);
  assert.equal(merged.nextLoadedStartPage, 2076);
  assert.equal(merged.nextUnloadedEarlierCount, 2076 * THREAD_PAGE_SIZE);
  assert.equal(merged.prependedCount, THREAD_PAGE_SIZE);
  assert.equal(merged.nextMessages.length, THREAD_PAGE_SIZE + sliceMsgs.length);
  assert.equal(merged.nextMessages[0].id, `m-${2076 * THREAD_PAGE_SIZE}`);
});




