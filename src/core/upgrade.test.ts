import test from 'node:test';
import assert from 'node:assert/strict';
import type { CharacterCard, ChatThread, MessageAttachment } from '../types/sable';
import {
  cardHasV3Fields,
  embedCardInPng,
  extractCardFromPng,
  normalizeCardJson,
  toCharaCardV3Object,
} from './cardV2';
import {
  appendSwipeAndSelect,
  createMessage,
  deleteSwipe,
  exportThreadAsJsonl,
  forkBranchFromMessage,
  importThreadFromJsonl,
  setSwipeAttachments,
} from './chatTree';
import { assemblePrompt } from './promptBuilder';
import {
  DEFAULT_BACKEND_CONFIG,
  DEFAULT_PERSONAS,
  DEFAULT_PRESETS,
} from './seedData';
import {
  MIN_NEW_PASSPHRASE_LENGTH,
  decryptSecretsWithPassphrase,
  encryptSecretsWithPassphrase,
  getPassphraseStrength,
  isWeakPassphrase,
} from './secretVault';
import {
  MIN_NEW_SYNC_PASSPHRASE_LENGTH,
  decodeEncryptedSyncEnvelope,
  encodeEncryptedSyncEnvelope,
} from './stblDelta';
import { stripSecretsFromPayload } from './stbl';
import {
  isDeprecatedGeminiModel,
  isGeminiNoSamplingOverride,
  isGeminiXhighModel,
  isLocalHttpUrl,
  isValidGeminiModelId,
  resolveSamplerMode,
  supportsGeminiMinimalThinking,
} from './providerUtils';

// Minimal 1x1 PNG bytes for dual chunk round-trip tests
const MINIMAL_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

function makeSampleCard(overrides: Partial<CharacterCard> = {}): CharacterCard {
  return {
    id: 'char-v3-test',
    spec: 'chara_card_v2',
    spec_version: '2.0',
    name: 'Lyra',
    description: 'Cartographer of the glass sea.',
    personality: 'Sharp, curious.',
    scenario: 'Aboard a lantern-lit skiff.',
    first_mes: 'Ready the oars.',
    alternate_greetings: ['Watch the tide.'],
    mes_example: '',
    system_prompt: '',
    post_history_instructions: '',
    creator: 'tester',
    character_version: '1.2',
    creator_notes: 'Notes',
    tags: ['fantasy'],
    avatar: '',
    character_book: {
      name: 'Glass Sea Lore',
      description: '',
      scan_depth: 8,
      token_budget: 500,
      recursive_scanning: false,
      entries: [],
      extensions: {},
    },
    extensions: {},
    updatedAt: 1000,
    ...overrides,
  };
}

test('W1: CCv3 normalize, unsafe asset filtering, and dual PNG chara+ccv3 chunk round-trip', () => {
  const normalized = normalizeCardJson({
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: 'Lyra V3',
      nickname: 'Ly',
      description: 'Desc',
      first_mes: 'Hello',
      group_only_greetings: ['Welcome everyone!'],
      source: ['https://example.com/lyra', 'javascript:alert(1)'],
      assets: [
        { type: 'icon', uri: 'ccdefault:', name: 'main', ext: 'png' },
        { type: 'emotion', uri: 'idb-asset://abc123', name: 'happy', ext: 'webp' },
        { type: 'emotion', uri: 'javascript:evil()', name: 'xss', ext: 'png' },
        { type: 'background', uri: 'data:text/html,<script>', name: 'html', ext: 'html' },
      ],
      creation_date: 1700000000,
      modification_date: 1700000500,
    },
  });

  assert.equal(normalized.spec, 'chara_card_v3');
  assert.equal(normalized.spec_version, '3.0');
  assert.equal(normalized.nickname, 'Ly');
  assert.deepEqual(normalized.group_only_greetings, ['Welcome everyone!']);
  assert.equal(normalized.assets?.length, 2, 'unsafe asset URIs must be filtered out');
  assert.equal(normalized.assets?.[0].uri, 'ccdefault:');
  assert.equal(normalized.assets?.[1].uri, 'idb-asset://abc123');
  assert.equal(cardHasV3Fields(normalized), true);

  const v3Obj = toCharaCardV3Object(normalized);
  assert.equal(v3Obj.spec, 'chara_card_v3');
  assert.equal(v3Obj.spec_version, '3.0');
  assert.equal(v3Obj.data.nickname, 'Ly');

  // Dual chunk PNG contains both chara (V2) and ccv3 (V3)
  const embeddedPng = embedCardInPng(MINIMAL_PNG, normalized);
  const rawAscii = new TextDecoder('latin1').decode(embeddedPng);
  assert.ok(rawAscii.includes('chara\0'), 'PNG must retain backward-compatible chara chunk');
  assert.ok(rawAscii.includes('ccv3\0'), 'PNG must include ccv3 chunk when V3 fields exist');

  const extracted = extractCardFromPng(embeddedPng);
  assert.equal(extracted.nickname, 'Ly');
  assert.deepEqual(extracted.group_only_greetings, ['Welcome everyone!']);
  assert.equal(extracted.spec, 'chara_card_v3');
});

test('W1: swipesAttachments lifecycle across set, swipe, delete, fork, JSONL, and promptBuilder', () => {
  const att1: MessageAttachment = {
    id: 'att-1',
    assetRef: 'idb-asset://img-one',
    mime: 'image/webp',
    name: 'map.webp',
    sizeBytes: 2048,
  };
  const att2: MessageAttachment = {
    id: 'att-2',
    assetRef: 'idb-asset://img-two',
    mime: 'image/png',
    name: 'note.png',
    sizeBytes: 1024,
  };

  let thread: ChatThread = {
    id: 't-att',
    characterId: 'char-v3-test',
    personaId: 'p-1',
    branchName: 'Attachments',
    messages: [createMessage('user', '')],
    updatedAt: 100,
  };
  const msgId = thread.messages[0].id;
  thread = setSwipeAttachments(thread, msgId, [att1]);
  assert.deepEqual(thread.messages[0].swipesAttachments?.[0], [att1]);

  thread = appendSwipeAndSelect(thread, msgId, 'second swipe');
  thread = setSwipeAttachments(thread, msgId, [att2], 1);
  assert.equal(thread.messages[0].activeSwipeIndex, 1);
  assert.deepEqual(thread.messages[0].swipesAttachments?.[1], [att2]);

  // Fork clones attachments cleanly without aliasing
  const forked = forkBranchFromMessage(thread, msgId, 'Fork');
  assert.ok(forked, 'forkBranchFromMessage must return a forked thread');
  forked.messages[0].swipesAttachments![1]![0].name = 'mutated.png';
  assert.equal(thread.messages[0].swipesAttachments?.[1]?.[0].name, 'note.png');

  // Deleting swipe 0 shifts swipe 1 attachments to index 0
  thread = deleteSwipe(thread, msgId, 0);
  assert.deepEqual(thread.messages[0].swipesAttachments?.[0], [att2]);

  // JSONL export/import preserves valid idb-asset:// attachments and rejects unsafe refs
  const jsonl = exportThreadAsJsonl(thread, 'Lyra', 'You');
  const injected = `${jsonl}\n${JSON.stringify({
    name: 'You',
    is_user: true,
    mes: 'unsafe',
    swipes: ['unsafe'],
    swipesAttachments: [[{ id: 'bad', assetRef: 'javascript:alert(1)', mime: 'image/png' }]],
  })}`;
  const imported = importThreadFromJsonl(injected, 'char-v3-test', 'p-1', 'Imported');
  assert.ok(imported, 'importThreadFromJsonl must return a parsed thread');
  assert.equal(imported.messages[0].swipesAttachments?.[0]?.[0].assetRef, 'idb-asset://img-two');
  assert.equal(
    imported.messages[1].swipesAttachments?.[0]?.length ?? 0,
    0,
    'unsafe attachment refs must be stripped on JSONL import'
  );

  // promptBuilder retains image-only turns and carries attachments payload
  const assembled = assemblePrompt({
    character: makeSampleCard(),
    persona: DEFAULT_PERSONAS[0] ?? {
      id: 'p-1',
      name: 'Traveler',
      pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themselves' },
      description: '',
      avatar: '',
      updatedAt: 1,
    },
    preset: DEFAULT_PRESETS[0],
    messages: [createMessage('user', '')],
    attachmentsByMessageId: {
      [thread.messages[0].id]: [],
    },
  });
  const imageOnlyMsg = createMessage('user', '');
  const assembledWithImg = assemblePrompt({
    character: makeSampleCard(),
    persona: DEFAULT_PERSONAS[0] ?? {
      id: 'p-1',
      name: 'Traveler',
      pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themselves' },
      description: '',
      avatar: '',
      updatedAt: 1,
    },
    preset: DEFAULT_PRESETS[0],
    messages: [imageOnlyMsg],
    attachmentsByMessageId: {
      [imageOnlyMsg.id]: [{ mimeType: 'image/webp', dataBase64: 'AAAA', name: 'map.webp' }],
    },
  });
  assert.ok(assembled);
  const imgTurn = assembledWithImg.messages.find((m) => m.attachments && m.attachments.length > 0);
  assert.ok(imgTurn, 'promptBuilder must keep image-only turns with attachments');
  assert.equal(imgTurn?.attachments?.[0].mimeType, 'image/webp');
});

test('W3: vault and sync passphrase 8+ enforcement with legacy 4-char decrypt compatibility', async () => {
  assert.equal(MIN_NEW_PASSPHRASE_LENGTH, 8);
  assert.equal(MIN_NEW_SYNC_PASSPHRASE_LENGTH, 8);
  assert.equal(isWeakPassphrase('1234'), true);
  assert.equal(isWeakPassphrase('longpass1'), false);
  assert.ok(getPassphraseStrength('Str0ng!Passphrase#2026').score >= 3);

  const sampleSecrets = [
    {
      id: 'sec-1',
      label: 'Anthropic Key',
      value: 'sk-ant-test-1234567890',
      maskedPreview: 'sk-ant…7890',
      createdAt: 1000,
    },
  ];

  // New vault encryption rejects short passphrase unless allowLegacy is explicit
  await assert.rejects(
    () => encryptSecretsWithPassphrase(sampleSecrets, '1234'),
    /at least 8 characters/i
  );

  // Legacy vault created with 4 chars can still be decrypted cleanly
  const legacyEnc = await encryptSecretsWithPassphrase(sampleSecrets, '1234', undefined, {
    allowLegacy: true,
  });
  const decryptedLegacy = await decryptSecretsWithPassphrase(legacyEnc, '1234');
  assert.equal(decryptedLegacy[0].value, 'sk-ant-test-1234567890');

  // Strong passphrase succeeds
  const strongEnc = await encryptSecretsWithPassphrase(sampleSecrets, 'correct horse battery');
  const decryptedStrong = await decryptSecretsWithPassphrase(strongEnc, 'correct horse battery');
  assert.equal(decryptedStrong[0].label, 'Anthropic Key');

  // Sync envelope rejects < 8 chars for new encryption
  await assert.rejects(
    () => encodeEncryptedSyncEnvelope(new Uint8Array([1, 2, 3]), '1234'),
    /at least 8 characters/i
  );
  const syncEnv = await encodeEncryptedSyncEnvelope(
    new Uint8Array([9, 8, 7, 6]),
    'sync-passphrase-ok'
  );
  const decodedSync = await decodeEncryptedSyncEnvelope(syncEnv, 'sync-passphrase-ok');
  assert.deepEqual(Array.from(decodedSync), [9, 8, 7, 6]);

  // stripSecretsFromPayload strips anthropic credentials on both top-level and profiles
  const stripped = stripSecretsFromPayload({
    backendConfig: {
      ...DEFAULT_BACKEND_CONFIG,
      anthropic: {
        baseUrl: 'https://api.anthropic.com',
        model: 'claude-sonnet-4-20250514',
        apiKey: 'sk-ant-secret',
        secretId: 'sec-1',
        thinkingBudgetTokens: 2048,
        enablePromptCaching: true,
      },
      connectionProfiles: [
        {
          id: 'p1',
          name: 'Claude',
          activeBackend: 'anthropic',
          geminiModel: 'gemini-3.5-flash-lite',
          anthropic: {
            baseUrl: 'https://api.anthropic.com',
            model: 'claude-sonnet-4-20250514',
            apiKey: 'sk-ant-profile-secret',
            secretId: 'sec-2',
          },
          llamaCpp: { ...DEFAULT_BACKEND_CONFIG.llamaCpp },
          openaiCompat: { ...DEFAULT_BACKEND_CONFIG.openaiCompat },
        },
      ],
    },
  });
  assert.equal(stripped.backendConfig.anthropic?.apiKey, '');
  assert.equal(stripped.backendConfig.anthropic?.secretId, '');
  assert.equal(stripped.backendConfig.connectionProfiles?.[0].anthropic?.apiKey, '');
  assert.equal(stripped.backendConfig.connectionProfiles?.[0].anthropic?.secretId, '');
});

test('W4: flexible Gemini validation, deprecated rejection, samplerMode, and local HTTP detection', () => {
  assert.equal(isValidGeminiModelId('gemini-3.5-flash-lite'), true);
  assert.equal(isValidGeminiModelId('gemini-4-hydrogen'), true);
  assert.equal(isValidGeminiModelId('gemini-3.9-custom-preview'), true);
  assert.equal(isValidGeminiModelId('gemini-1.5-pro'), false);
  assert.equal(isValidGeminiModelId('gemini-2.0-flash'), false);
  assert.equal(isValidGeminiModelId('gemini-pro'), false);
  assert.equal(isValidGeminiModelId('gpt-4o'), false);
  assert.equal(isDeprecatedGeminiModel('gemini-1.5-flash'), true);
  assert.equal(isDeprecatedGeminiModel('gemini-2.0-flash-exp'), true);
  assert.equal(isDeprecatedGeminiModel('gemini-3.6-flash'), false);

  assert.equal(supportsGeminiMinimalThinking('gemini-helium'), true);
  assert.equal(supportsGeminiMinimalThinking('gemini-3.5-flash-lite'), true);
  assert.equal(supportsGeminiMinimalThinking('gemini-3.6-flash'), false);
  assert.equal(isGeminiXhighModel('gemini-helium'), true);
  assert.equal(isGeminiXhighModel('gemini-4-hydrogen'), true);
  assert.equal(isGeminiXhighModel('gemini-4-neon'), true);
  assert.equal(isGeminiXhighModel('gemini-4-carbon'), false);
  assert.equal(isGeminiXhighModel('gemini-3.6-flash'), false);
  assert.equal(isGeminiXhighModel('gemini-3.5-flash-lite'), false);
  assert.equal(isGeminiNoSamplingOverride('gemini-4-hydrogen'), true);
  assert.equal(isGeminiNoSamplingOverride('gemini-3.6-flash'), false);

  assert.equal(resolveSamplerMode('https://api.openai.com/v1', 'extended'), 'extended');
  assert.equal(resolveSamplerMode('http://127.0.0.1:9931', 'strict-openai'), 'strict-openai');
  assert.equal(resolveSamplerMode('http://127.0.0.1:9931', 'auto'), 'extended');
  assert.equal(resolveSamplerMode('https://api.openai.com/v1', 'auto'), 'strict-openai');
  assert.equal(resolveSamplerMode('http://127.0.0.1:11434/v1', 'auto'), 'extended');

  assert.equal(isLocalHttpUrl('http://127.0.0.1:9931'), true);
  assert.equal(isLocalHttpUrl('http://localhost:11434/v1'), true);
  assert.equal(isLocalHttpUrl('https://api.openai.com/v1'), false);
});
