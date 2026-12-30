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
