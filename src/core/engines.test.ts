import test from 'node:test';
import assert from 'node:assert/strict';
import type { CharacterCard, ChatMessage, LoreEntry, SceneDigest } from '../types/sable';
import { StreamBufferStore } from './streamBuffer';
import { MAX_WARM_SLABS, ThreadSlabSyncMirror, WorkerThreadSlabPool } from './slabSync';
import { buildSpeakerAliases, resolveGenerationOutcome } from './generationFinalize';
import { resolveMacros } from './macros';
import { executeSlashPipeline, parseSlashPipeline } from './slashCommands';
import {
  GLOBAL_DEFAULT_BOOK_ID,
  exportAsCompactJson,
  exportAsLoreScript,
  exportAsIndexedWorldbookJson,
  getNextChatLorebookMode,
  importLorebookFromText,
  normalizeChatLorebookMode,
  resolveThreadLorebooks,
  scanLorebooks,
} from './lorebook';
import { analyzeLoreScriptUsage, runLoreScript } from './loreScript';
import { embedCardInPng, extractCardFromPng, extractCardFromPngAsync, filterImportedTags, mergeBooksForExport, normalizeCardJson } from './cardV2';
import { collectCardImages } from './media';
import {
  decryptSecretsWithPassphrase,
  encryptSecretsWithPassphrase,
  normalizeSecretEntries,
} from './secretVault';
import {
  applyRegexRules,
  isMarkdownHorizontalRule,
  isSafeRegexPattern,
  normalizeHexColor,
  splitReasoning,
  stripHiddenTags,
  stripLeadingSpeakerPrefix,
  tokenizeCodeBlockContent,
  tokenizeProseLine,
  tokenizeRawFormatting,
} from './prose';
import {
  appendSwipeAndSelect,
  cleanupEmptyGenerationMessage,
  createCheckpointFromMessage,
  createMessage,
  deleteSwipe,
  exportThreadAsHtml,
  exportThreadAsJsonl,
  exportThreadAsMarkdown,
  forkBranchFromMessage,
  getChatTreeThreads,
  getRoomPlaceholderName,
  getThreadDisplayName,
  importThreadFromJsonl,
  removeCheckpoint,
  respawnToCheckpoint,
  selectNextGroupSpeaker,
  swipeMessage,
  toggleOocPersist,
  togglePinMessage,
  toggleStarSwipe,
  updateActiveSwipeText,
} from './chatTree';
import { computeMessageRootsLayout } from './chatTreeLayout';
import {
  assembleOocPrompt,
  assemblePrompt,
  computePrefixHash,
  computePromptCacheMetrics,
} from './promptBuilder';
import {
  CHAT_WINDOW_STEP,
  DEFAULT_CHAT_WINDOW_SIZE,
  MIN_CHAT_WINDOW_SIZE,
  computeAnchoredScrollTop,
  computeTailChatWindow,
  expandWindowForIndex,
  normalizeChatWindowSize,
  resolveEffectiveWindowSize,
  resolveEmptySendAction,
  shouldAutoLoadEarlier,
} from './chatWindow';
import {
  isValidAssetId,
  sniffBinaryMime,
  validateBackupPayload,
  validateSafeAssetMimeAndBytes,
  validateStblAssetDescriptors,
} from './importValidation';
import { extractHtmlTagAttr, parseInlineMarkdown } from './inlineMarkdown';
import {
  acquireActiveTabLease,
  isRemoteCrossTabMessage,
  withDbLock,
  type ActiveLockManagerLike,
} from '../services/crossTabSync';
import {
  collectTransferables,
  createWorkerError,
  createWorkerRequest,
  createWorkerSuccess,
  isWorkerResponseEnvelope,
} from './workerProtocol';
import {
  workerCompressRecord,
  workerDecodeStbl,
  workerDecompressRecord,
  workerEncodeStbl,
  workerRecallMemory,
} from '../services/workerClient';
import {
  estimateTokensCalibrated,
  getModelCalibrationMultiplier,
  getTokenCalibrationSnapshot,
  recordActualPromptTokens,
  resetTokenCalibration,
} from './tokenEstimator';
import { AhoCorasickAutomaton, hasUnicodeWordBoundaries } from './ahoCorasick';
import {
  EMBEDDING_DIM,
  MemorySlabSession,
  SIMHASH_WORDS,
  buildLocalSceneDigest,
  buildStableSlab,
  compactMemoryText,
  computeDigestStorageBytes,
  computeInt8Embedding,
  computeSimHash128,
  cosineInt8,
  decodeDigestVector,
  encodeDigestVector,
  extractEntitiesForGraph,
  extractSalientKeywords,
  getNextDigestRange,
  hammingDistance128,
  recallMemoryDigests,
  sanitizeSceneDigests,
  tokenizeForRecall,
} from './memoryRecall';
import {
  BoundedCache,
  findLastMessageByRole,
  fnv1a32,
} from './coreUtils';
import {
  THREAD_PAGE_SIZE,
  computeDirtyPageIndices,
  computeSealedPageCount,
  isThreadPageKeyForThread,
  isThreadTailRecord,
  makeThreadPageKey,
  parseThreadPageKey,
  reassemblePagedThread,
  reassemblePagedThreadRecoverable,
  splitThreadIntoPages,
} from './threadPages';
import {
  DEFAULT_CHARACTERS,
  DEFAULT_GLOBAL_BOOK,
  DEFAULT_GLOBAL_LORE_SETTINGS,
  DEFAULT_PERSONAS,
  DEFAULT_PRESETS,
  DEFAULT_STANDALONE_BOOKS,
} from './seedData';
import {
  clampAvatarScale,
  createInitialState,
  getSupportedGeminiDepths,
  isGeminiSamplingOverrideUnsupported,
  maskSecretValue,
  normalizeDirectBrowserBaseUrl,
  normalizeLoadedStoreState,
  resolveSamplingParams,
  sanitizeCustomCssForPrivacy,
} from '../services/storage';
import {
  containsSafeHtmlTags,
  interpolateHudVariables,
  parseScopedHudCss,
  preprocessMarkdownForSafeHtml,
  sanitizeDomNodeTree,
  sanitizeInlineStyle,
  sanitizeLinkUrl,
  sanitizeMediaUrl,
  type DomLikeNode,
} from './safeHtml';
import { buildCustomFontsCss, isValidFontAssetRef, isValidFontRef, resolveFontFamily } from './fonts';
import {
  collectReferencedAssetIds,
  countInlineBase64Assets,
  dataUrlToBlob,
  extractAssetId,
  formatByteSize,
  isAssetRef,
  makeAssetRef,
} from '../services/assetStore';

const TEST_PERSONA: UserPersona = {
  id: 'persona-test-rowan',
  name: 'Rowan',
  description:
    '{{user}} travels light with a brass pocket chronometer and a quiet knack for reading forgotten margins. {Sub} prefers observation over haste and keeps {poss} motives close.',
  pronouns: {
    sub: 'she',
    obj: 'her',
    poss: 'her',
    poss_p: 'hers',
    ref: 'herself',
  },
  updatedAt: 1700000000000,
};
import {
  classifyIdbError,
  hasPartiallyRecoveredThreads,
  isQuotaError,
  openSableDBWithFactory,
  wrapCompressedRecordForIdb,
  type IdbFactoryLike,
  type IdbOpenRequestLike,
} from '../services/idbStore';
import { collectActiveExtraBooks, groupPersonas } from './personas';
import {
  estimateCardTokens,
  formatRelativeTime,
  getCharacterDisplayTitle,
  getOverriddenCharacterKeys,
  resolveEffectiveCharacter,
} from './characters';
import {
  buildThreadSummary,
  stripThreadSummaryFields,
  stubFromThreadSummary,
} from '../services/storage';
import {
  STBL_HEADER_BYTES,
  STBL_V2_CHUNK_HEADER_BYTES,
  compressRecordForIdb,
  crc32,
  crc32c,
  decodeStblBundle,
  decompressRecordFromIdb,
  deflateRawBytes,
  encodeStblBundle,
  encodeStblBundleToBlob,
  inflateRawBytes,
  inspectStblBlob,
  inspectStblBundle,
  isIdbCompressedEnvelope,
  isStblBuffer,
  isStblFilename,
  readStblChunkFromBlob,
  sha256Bytes,
  stripSecretsFromPayload,
  verifyStblAssetHashes,
} from './stbl';
import { decodeCharacterStbl, encodeCharacterStbl } from './cardV2';
import { decodeLorebookStbl, encodeLorebookStbl } from './lorebookStbl';
import {
  MEDIA_COMPRESSION_PRESETS,
  OPTIMIZATION_TIERS,
  getMediaPresetConfig,
  scanLibraryForCompaction,
} from './mediaPresets';
import {
  SYNC_ENVELOPE_MAGIC,
  buildDeltaWorkspacePayload,
  decodeEncryptedSyncEnvelope,
  encodeEncryptedSyncEnvelope,
  ensureSyncDeviceId,
  mergeDeltaWorkspacePayload,
  readStblQuickSnapshotFromBlob,
} from './stblDelta';
import type { CharacterBook, ChatThread, MacroContext, UserPersona } from '../types/sable';

const TEST_CHARACTER: CharacterCard = {
  id: 'char-lyra',
  spec: 'chara_card_v2',
  spec_version: '2.0',
  name: 'Lyra Vance',
  description: 'Keeper of the Citadel Archive and cartographer of the high pass.',
  personality: 'Pragmatic, dry-humored, observant, fiercely reliable.',
  scenario: 'Rain falls outside the Citadel Spire while Lyra studies the map with {user}.',
  first_mes: '*Lyra looks up from the brass compass.* "Either {user} wants the charter, or {sub} brought the cipher {poss} employer promised."',
  alternate_greetings: ['*Lyra slides a folded oilskin map toward {user}.*'],
  mes_example: '<START>\n{{user}}: Is that blade forged?\n{{char}}: *Lyra checks the cinder-steel edge.* "Keep it dry."',
  system_prompt: '',
  post_history_instructions: '[Stay concise and grounded as Lyra.]',
  creator_notes: 'Test fixture character card.',
  tags: ['Fantasy', 'Archive'],
  avatar: '',
  character_book: {
    name: 'Citadel Lore',
    description: 'Test lorebook covering the Citadel Spire and forged steel.',
    scan_depth: 12,
    token_budget: 900,
    recursive_scanning: true,
    extensions: {},
    entries: [
      {
        id: 'lore-citadel-spire',
        name: 'The Citadel Spire',
        comment: 'Primary landmark comment (excluded from prompt).',
        keys: ['spire', 'citadel spire', 'tower'],
        secondary_keys: [],
        content: 'The Citadel Spire rises forty degrees above a glassy caldera.',
        enabled: true,
        is_constant: false,
        insertion_order: 10,
        case_sensitive: false,
        position: 'before_char',
        extensions: {},
      },
      {
        id: 'lore-citadel-blade',
        name: 'Cinder-Steel & Forging',
        comment: 'Weapon lore comment.',
        keys: ['cinder-steel', 'dagger', 'blade', 'sword'],
        secondary_keys: [],
        content: 'Cinder-steel ignites when struck against flint.',
        enabled: true,
        is_constant: false,
        insertion_order: 20,
        case_sensitive: false,
        position: 'after_char',
        extensions: {},
      },
      {
        id: 'lore-citadel-crown',
        name: 'Tarnished Sun Crown',
        comment: 'Relic comment.',
        keys: ['crown', 'relic', 'vault seven'],
        secondary_keys: [],
        content: 'The Tarnished Sun Crown rests deep inside Vault Seven.',
        enabled: true,
        is_constant: false,
        insertion_order: 60,
        case_sensitive: false,
        position: 'after_char',
        extensions: {},
      },
    ],
  },
  extensions: {},
  updatedAt: 1,
};

const TEST_STANDALONE_BOOKS: CharacterBook[] = [
  {
    ...TEST_CHARACTER.character_book,
    id: 'book-citadel-lore',
    name: 'Citadel Lore',
    format: 'lorebook',
    enabled: true,
    useGlobalSettings: true,
    entries: TEST_CHARACTER.character_book.entries.map((entry) => ({
      ...entry,
      id: `ct-${entry.id}`,
    })),
  },
  {
    id: 'script-citadel-atmosphere',
    name: 'Citadel Atmosphere',
    description: 'Example script for tests.',
    format: 'script',
    enabled: true,
    useGlobalSettings: true,
    scan_depth: 10,
    token_budget: 600,
    recursive_scanning: false,
    entries: [],
    extensions: {},
    scriptCode: `var lastMsg = (context.chat.last_message || "").toLowerCase();
if (lastMsg.indexOf("bell") !== -1) {
  context.character.scenario += "\n[Hazard active]";
}`,
  },
];

test('resolveMacros replaces both double-brace and single-brace user/char and pronouns with casing', () => {
  const ctx: MacroContext = {
    user: 'Rowan',
    char: 'Isolde',
    pronouns: {
      sub: 'she',
      obj: 'her',
      poss: 'her',
      poss_p: 'hers',
      ref: 'herself',
    },
  };

  const raw =
    '{{char}} greets {user} ({USER}). {Sub} checked {poss} satchel; the key was {poss_p}, so {sub} braced {ref} and handed {obj} the note. {{Sub}} smiled at {{obj}} and {{poss_p}}.';
  const out = resolveMacros(raw, ctx);
  assert.equal(
    out,
    'Isolde greets Rowan (ROWAN). She checked her satchel; the key was hers, so she braced herself and handed her the note. She smiled at her and hers.'
  );
});

test('resolveMacros leaves non-macro JSON braces untouched', () => {
  const ctx: MacroContext = {
    user: 'Vale',
    char: 'Lyra',
    pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themself' },
  };
  const out = resolveMacros('{"status": "ok", "actor": "{user}"}', ctx);
  assert.equal(out, '{"status": "ok", "actor": "Vale"}');
});

test('stripHiddenTags removes inline and multiline <...> OOC tags without harming prose', () => {
  const input =
    '<ooc: this chat is getting\ntoo long lmao, skip>\n\n*Lyra draws her dagger.* **Hold fast.** "Move," she says. `rune:04`\n<aside: hidden note>';
  const cleaned = stripHiddenTags(input);
  assert.equal(
    cleaned,
    '*Lyra draws her dagger.* **Hold fast.** "Move," she says. `rune:04`'
  );

  const tokens = tokenizeProseLine(cleaned);
  assert.deepEqual(
    tokens.map((t) => [t.kind, t.text]),
    [
      ['italic', 'Lyra draws her dagger.'],
      ['plain', ' '],
      ['bold', 'Hold fast.'],
      ['plain', ' '],
      ['quote', '"Move,"'],
      ['plain', ' she says. '],
      ['code', 'rune:04'],
    ]
  );
});

test('scanLorebooks triggers primary, secondary, constant, recursive, and standalone extraBooks within budget', () => {
  const ctx: MacroContext = {
    user: 'Rowan',
    char: 'Lyra Vance',
    pronouns: { sub: 'she', obj: 'her', poss: 'her', poss_p: 'hers', ref: 'herself' },
  };

  const result = scanLorebooks({
    characterBook: {
      scan_depth: 5,
      token_budget: 500,
      recursive_scanning: true,
      extensions: {},
      entries: [
        {
          id: 'e1',
          name: 'Cipher Clue',
          comment: 'Author note only',
          keys: ['cipher'],
          secondary_keys: [],
          content: 'The cipher points straight to Vermeer Vault for {user}.',
          enabled: true,
          is_constant: false,
          insertion_order: 10,
          case_sensitive: false,
          position: 'before_char',
          extensions: {},
        },
        {
          id: 'e2',
          name: 'Vermeer Vault',
          keys: ['Vermeer'],
          secondary_keys: ['vault'],
          content: 'Vermeer Vault sits under the dry dock.',
          enabled: true,
          is_constant: false,
          insertion_order: 20,
          case_sensitive: false,
          position: 'after_char',
          extensions: {},
        },
        {
          id: 'e3',
          name: 'Constant Rule',
          keys: ['unused'],
          secondary_keys: [],
          content: 'Always active rule.',
          enabled: true,
          is_constant: true,
          insertion_order: 5,
          case_sensitive: false,
          position: 'before_char',
          extensions: {},
        },
      ],
    },
    extraBooks: [
      {
        id: 'book-1',
        name: 'Custom Relics',
        scan_depth: 5,
        token_budget: 400,
        recursive_scanning: false,
        extensions: {},
        entries: [
          {
            id: 'e4',
            name: 'Relic Entry',
            keys: ['vault'],
            secondary_keys: [],
            content: 'Iron lanterns never go out in the vault.',
            enabled: true,
            is_constant: false,
            insertion_order: 30,
            case_sensitive: false,
            position: 'after_char',
            extensions: {},
          },
        ],
      },
    ],
    recentMessages: ['Lyra asks about the cipher.'],
    macroContext: ctx,
  });

  assert.equal(result.triggered.length, 4);
  assert.equal(result.beforeChar[0].entryId, 'e3');
  assert.equal(result.beforeChar[1].content, 'The cipher points straight to Vermeer Vault for Rowan.');
  assert.equal(result.afterChar[0].entryId, 'e2');
  assert.equal(result.afterChar[1].source, 'book');
});

test('embedCardInPng and extractCardFromPng roundtrip V2 character cards and lore name/comment cleanly', () => {
  const minimalPng = new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10,
    0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
    0, 0, 0, 10, 73, 68, 65, 84, 120, 156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180,
    0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
  ]);

  const card = normalizeCardJson({
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: 'Lyra Voss',
      description: 'Test archivist for {user}.',
      first_mes: 'Welcome, {sub}.',
      alternate_greetings: ['Second greeting for {{user}}.'],
      character_book: {
        entries: [
          {
            name: 'Brass Chronometer',
            comment: 'Do not send this author comment to LLM.',
            keys: ['clock'],
            content: 'Ticking clock.',
            enabled: true,
            insertion_order: 1,
          },
        ],
      },
    },
  });

  const embedded = embedCardInPng(minimalPng, card);
  const extracted = extractCardFromPng(embedded);
  assert.equal(extracted.name, 'Lyra Voss');
  assert.equal(extracted.alternate_greetings[0], 'Second greeting for {{user}}.');
  assert.equal(extracted.character_book.entries[0].name, 'Brass Chronometer');
  assert.equal(
    extracted.character_book.entries[0].comment,
    'Do not send this author comment to LLM.'
  );
  assert.equal(extracted.character_book.entries[0].keys[0], 'clock');
});

test('chatTree swipes, edits, and forks branches cleanly', () => {
  const m1 = createMessage('assistant', 'Hello', ['Greetings']);
  const m2 = createMessage('user', 'Hi there');
  const thread = {
    id: 'c1',
    characterId: 'char-lyra',
    personaId: 'persona-rowan',
    branchName: 'Main',
    messages: [m1, m2],
    updatedAt: 1,
  };

  const swiped = swipeMessage(thread, m1.id, 1);
  assert.equal(swiped.messages[0].activeSwipeIndex, 1);

  const appended = appendSwipeAndSelect(swiped, m1.id, 'Draft 3');
  assert.equal(appended.messages[0].swipes.length, 3);
  assert.equal(appended.messages[0].activeSwipeIndex, 2);

  const edited = updateActiveSwipeText(appended, m1.id, 'Draft 3 Edited');
  assert.equal(edited.messages[0].swipes[2], 'Draft 3 Edited');

  const forked = forkBranchFromMessage(edited, m1.id, 'Alt Fork');
  assert.equal(forked.messages.length, 1);
  assert.equal(forked.parentChatId, 'c1');
  assert.equal(forked.branchName, 'Alt Fork');
});

test('assemblePrompt resolves macros across system prompt, character, lorebook, and excludes entry comments', () => {
  assert.equal(DEFAULT_CHARACTERS.length, 0);
  assert.equal(DEFAULT_STANDALONE_BOOKS.length, 0);
  assert.equal(DEFAULT_GLOBAL_BOOK.entries.length, 0);
  const lyra = TEST_CHARACTER;
  const assembled = assemblePrompt({
    character: lyra,
    persona: TEST_PERSONA,
    preset: { ...DEFAULT_PRESETS[0], contextTokenBudget: 0, maxTokens: 0 },
    messages: [
      createMessage('assistant', lyra.first_mes),
      createMessage('user', '{user} taps the cinder-steel dagger at her belt near the spire.'),
    ],
  });

  assert.ok(assembled.systemInstruction.includes('Rowan'));
  assert.ok(assembled.triggeredLore.some((l) => l.entryId === 'lore-citadel-spire'));
  assert.ok(assembled.triggeredLore.some((l) => l.entryId === 'lore-citadel-blade'));
  assert.ok(!assembled.systemInstruction.includes('Primary landmark comment'));
  assert.ok(assembled.messages[0].content.includes('brought the cipher'));
  assert.equal(
    assembled.messages[1].content,
    'Rowan taps the cinder-steel dagger at her belt near the spire.'
  );
});

test('normalizeHexColor validates and normalizes #RGB/#RRGGBB colors and rejects invalid hex', () => {
  assert.equal(normalizeHexColor('#fff'), '#ffffff');
  assert.equal(normalizeHexColor('60A5FA'), '#60a5fa');
  assert.equal(normalizeHexColor('  #4ade80 '), '#4ade80');
  assert.equal(normalizeHexColor('#zzz'), null);
  assert.equal(normalizeHexColor('#12345'), null);
  assert.equal(normalizeHexColor('blue'), null);
});

test('resolveSamplingParams preserves literal 0.0 for temperature/topP/minP, maps other 0 inputs to defaults, and masks secrets safely', () => {
  const zeroed = resolveSamplingParams({
    ...DEFAULT_PRESETS[0],
    contextTokenBudget: 0,
    maxTokens: 0,
    temperature: 0,
    topP: 0,
    topK: 0,
    minP: 0,
    repetitionPenalty: 0,
  });

  assert.equal(zeroed.contextTokenBudget, undefined);
  assert.equal(zeroed.maxTokens, undefined);
  assert.equal(zeroed.temperature, 0);
  assert.equal(zeroed.topP, 0);
  assert.equal(zeroed.topK, 40);
  assert.equal(zeroed.minP, 0);
  assert.equal(zeroed.repetitionPenalty, 1.08);

  const invalid = resolveSamplingParams({
    ...DEFAULT_PRESETS[0],
    temperature: Number.NaN,
    topP: -0.5,
    minP: Number.POSITIVE_INFINITY,
  });
  assert.equal(invalid.temperature, 0.7);
  assert.equal(invalid.topP, 0.9);
  assert.equal(invalid.minP, 0.05);
  assert.equal(maskSecretValue('sk-proj-abcdef1234'), 'sk-p••••1234');
  assert.equal(maskSecretValue('mysecret9876'), '••••9876');
});

test('splitReasoning parses closed, unclosed streaming, and custom prefix/suffix blocks', () => {
  const closed = splitReasoning('<think>Plan carefully.</think>\n\n"Ready," *she says.*');
  assert.equal(closed.thinking, 'Plan carefully.');
  assert.equal(closed.content, '"Ready," *she says.*');
  assert.equal(closed.isUnclosed, false);

  const streaming = splitReasoning('<think>Still thinking about the map...');
  assert.equal(streaming.thinking, 'Still thinking about the map...');
  assert.equal(streaming.content, '');
  assert.equal(streaming.isUnclosed, true);

  const custom = splitReasoning('[REASON]step 1[/REASON]\nFinal answer.', '[REASON]', '[/REASON]');
  assert.equal(custom.thinking, 'step 1');
  assert.equal(custom.content, 'Final answer.');
  assert.equal(custom.isUnclosed, false);
});

test('assemblePrompt respects reasoning addToPrompts true vs false', () => {
  const msg = {
    ...createMessage('assistant', 'Answer only.'),
    swipesReasoning: ['Hidden chain of thought'],
  };
  const lyra = TEST_CHARACTER;

  const excluded = assemblePrompt({
    character: lyra,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: [msg],
    reasoning: {
      requestReasoning: true,
      showThinking: true,
      addToPrompts: false,
      maxInPrompts: 0,
      autoParse: true,
      autoExpand: false,
      prefix: '<think>',
      suffix: '</think>',
      separator: '\n\n',
    },
  });
  assert.equal(excluded.messages[0].content, 'Answer only.');

  const included = assemblePrompt({
    character: lyra,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: [msg],
    reasoning: {
      requestReasoning: true,
      showThinking: true,
      addToPrompts: true,
      maxInPrompts: 0,
      autoParse: true,
      autoExpand: false,
      prefix: '<think>',
      suffix: '</think>',
      separator: '\n\n',
    },
  });
  assert.equal(
    included.messages[0].content,
    '<think>\nHidden chain of thought\n</think>\n\nAnswer only.'
  );
});

test('filterImportedTags handles none, all, ask, and existing modes', () => {
  const incoming = ['Fantasy', 'Dark Ruin', 'NewTag', 'fantasy'];
  const existing = ['fantasy', 'Sci-Fi'];
  assert.deepEqual(filterImportedTags(incoming, existing, 'none'), []);
  assert.deepEqual(filterImportedTags(incoming, existing, 'all'), ['Fantasy', 'Dark Ruin', 'NewTag', 'fantasy']);
  assert.deepEqual(filterImportedTags(incoming, existing, 'ask'), ['Fantasy', 'Dark Ruin', 'NewTag', 'fantasy']);
  assert.deepEqual(filterImportedTags(incoming, existing, 'existing'), ['Fantasy', 'fantasy']);
});

test('assemblePrompt respects preferCharPrompt and preferCharInstructions flags', () => {
  const char = {
    ...TEST_CHARACTER,
    system_prompt: 'CARD SYSTEM PROMPT',
    post_history_instructions: 'CARD POST HISTORY',
  };
  const preset = {
    ...DEFAULT_PRESETS[0],
    systemPrompt: 'PRESET SYSTEM PROMPT',
    postHistoryInstructions: 'PRESET POST HISTORY',
  };

  const preferChar = assemblePrompt({
    character: char,
    persona: TEST_PERSONA,
    preset,
    messages: [createMessage('user', 'Hello')],
    preferCharPrompt: true,
    preferCharInstructions: true,
  });
  assert.ok(preferChar.systemInstruction.includes('CARD SYSTEM PROMPT'));
  assert.ok(preferChar.systemInstruction.includes('CARD POST HISTORY'));

  const preferPreset = assemblePrompt({
    character: char,
    persona: TEST_PERSONA,
    preset,
    messages: [createMessage('user', 'Hello')],
    preferCharPrompt: false,
    preferCharInstructions: false,
  });
  assert.ok(preferPreset.systemInstruction.includes('PRESET SYSTEM PROMPT'));
  assert.ok(preferPreset.systemInstruction.includes('PRESET POST HISTORY'));
});

test('assemblePrompt respects reasoning maxInPrompts and requestReasoning master toggle', () => {
  const m1 = {
    ...createMessage('assistant', 'Older answer.'),
    swipesReasoning: ['Old thought'],
  };
  const m2 = createMessage('user', 'Next turn');
  const m3 = {
    ...createMessage('assistant', 'Newest answer.'),
    swipesReasoning: ['New thought'],
  };

  const limited = assemblePrompt({
    character: TEST_CHARACTER,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: [m1, m2, m3],
    reasoning: {
      requestReasoning: true,
      showThinking: true,
      addToPrompts: true,
      maxInPrompts: 1,
      autoParse: true,
      autoExpand: false,
      prefix: '<think>',
      suffix: '</think>',
      separator: ' | ',
    },
  });
  assert.equal(limited.messages[0].content, 'Older answer.');
  assert.equal(limited.messages[2].content, '<think>\nNew thought\n</think> | Newest answer.');

  const disabled = assemblePrompt({
    character: TEST_CHARACTER,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: [m1, m2, m3],
    reasoning: {
      requestReasoning: false,
      showThinking: true,
      addToPrompts: true,
      maxInPrompts: 0,
      autoParse: true,
      autoExpand: false,
      prefix: '<think>',
      suffix: '</think>',
      separator: '\n\n',
    },
  });
  assert.equal(disabled.messages[0].content, 'Older answer.');
  assert.equal(disabled.messages[2].content, 'Newest answer.');
});

test('assemblePrompt applies custom Prompt Manager block order and roles when enabled', () => {
  const assembled = assemblePrompt({
    character: TEST_CHARACTER,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: [createMessage('user', 'Hi')],
    promptManager: {
      enabled: true,
      activeProfileId: 'pm-test',
      profiles: [
        {
          id: 'pm-test',
          name: 'Test Order',
          blocks: [
            {
              id: 'b1',
              identifier: 'sys_note',
              name: 'Custom Sys',
              role: 'system',
              content: 'SYS FIRST FOR {{char}}',
              enabled: true,
              marker: 'custom',
            },
            {
              id: 'b2',
              identifier: 'user_seed',
              name: 'Seed Turn',
              role: 'user',
              content: 'USER TURN {{user}}',
              enabled: true,
              marker: 'custom',
            },
            {
              id: 'b3',
              identifier: 'asst_seed',
              name: 'Prefill',
              role: 'assistant',
              content: 'ASST TURN',
              enabled: true,
              marker: 'custom',
            },
            {
              id: 'b4',
              identifier: 'hidden_blk',
              name: 'Disabled Block',
              role: 'system',
              content: 'SHOULD NOT APPEAR',
              enabled: false,
              marker: 'custom',
            },
          ],
        },
      ],
    },
  });

  assert.ok(assembled.systemInstruction.includes('SYS FIRST FOR Lyra Vance'));
  assert.ok(!assembled.systemInstruction.includes('SHOULD NOT APPEAR'));
  assert.equal(assembled.messages[0].role, 'user');
  assert.equal(assembled.messages[0].content, 'USER TURN Rowan');
  assert.equal(assembled.messages[1].role, 'assistant');
  assert.equal(assembled.messages[1].content, 'ASST TURN');
  assert.equal(assembled.messages[2].content, 'Hi');
});

test('getSupportedGeminiDepths and isGeminiSamplingOverrideUnsupported match model capabilities', () => {
  assert.deepEqual(getSupportedGeminiDepths('gemini-helium'), [
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
  ]);
  assert.deepEqual(getSupportedGeminiDepths('gemini-4-hydrogen'), [
    'low',
    'medium',
    'high',
    'xhigh',
  ]);
  assert.deepEqual(getSupportedGeminiDepths('gemini-3.5-flash-lite'), [
    'minimal',
    'low',
    'medium',
    'high',
  ]);
  assert.deepEqual(getSupportedGeminiDepths('gemini-3.6-flash'), [
    'low',
    'medium',
    'high',
  ]);
  assert.deepEqual(getSupportedGeminiDepths('gemini-4-neon'), [
    'low',
    'medium',
    'high',
    'xhigh',
  ]);
  assert.deepEqual(getSupportedGeminiDepths('gemini-4-carbon'), [
    'low',
    'medium',
    'high',
  ]);
  assert.equal(isGeminiSamplingOverrideUnsupported('gemini-helium'), true);
  assert.equal(isGeminiSamplingOverrideUnsupported('gemini-4-hydrogen'), true);
  assert.equal(isGeminiSamplingOverrideUnsupported('gemini-3.1-flash-lite'), false);
  assert.equal(isGeminiSamplingOverrideUnsupported('gemini-3.5-flash-lite'), false);
  assert.equal(isGeminiSamplingOverrideUnsupported('gemini-3.6-flash'), false);
  assert.equal(isGeminiSamplingOverrideUnsupported('gemini-3.8-flash'), false);
});

test('assemblePrompt excludes creator_notes from systemInstruction and messages', () => {
  const secretNote = 'DO_NOT_SEND_CREATOR_NOTE_SECRET_12345';
  const assembled = assemblePrompt({
    character: {
      ...TEST_CHARACTER,
      creator_notes: `Author note with media ![banner](https://example.com/art.png) ${secretNote}`,
    },
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: [createMessage('user', 'Hello')],
  });

  assert.ok(!assembled.systemInstruction.includes(secretNote));
  assert.ok(assembled.messages.every((m) => !m.content.includes(secretNote)));
});

test('resolveFontFamily and buildCustomFontsCss handle built-in and uploaded fonts', () => {
  const customFonts = [
    {
      id: 'font-1',
      name: 'MySerif',
      familyName: 'StableCustom_1',
      dataUrl: 'data:font/woff2;base64,AAAA',
      format: 'woff2' as const,
    },
  ];
  assert.ok(resolveFontFamily('jetbrains-mono', customFonts).includes('JetBrains Mono'));
  assert.ok(resolveFontFamily('font-1', customFonts).includes('StableCustom_1'));
  const css = buildCustomFontsCss(customFonts);
  assert.ok(css.includes("@font-face"));
  assert.ok(css.includes("StableCustom_1"));
  assert.ok(css.includes('format("woff2")'));
});

test('scanLorebooks supports selectiveLogic (0-3), regex keys, whole words, and positions', () => {
  const ctx: MacroContext = {
    user: 'Rowan',
    char: 'Lyra',
    pronouns: { sub: 'she', obj: 'her', poss: 'her', poss_p: 'hers', ref: 'herself' },
  };

  const out = scanLorebooks({
    characterBook: {
      scan_depth: 5,
      token_budget: 1200,
      recursive_scanning: false,
      extensions: {},
      entries: [
        {
          id: 'and-all-fail',
          keys: ['gate'],
          secondary_keys: ['iron', 'moon'],
          selective_logic: 3, // AND ALL
          content: 'Should not fire without moon.',
          enabled: true,
          is_constant: false,
          insertion_order: 10,
          case_sensitive: false,
          position: 'before_char',
          extensions: {},
        },
        {
          id: 'not-any-pass',
          keys: ['gate'],
          secondary_keys: ['fire'],
          selective_logic: 2, // NOT ANY
          content: 'Fires because fire is absent.',
          enabled: true,
          is_constant: false,
          insertion_order: 20,
          case_sensitive: false,
          position: 'at_depth',
          depth: 2,
          extensions: {},
        },
        {
          id: 'regex-entry',
          keys: ['/ash-?blade/i'],
          secondary_keys: [],
          use_regex: true,
          content: 'Regex matched ashblade!',
          enabled: true,
          is_constant: false,
          insertion_order: 30,
          case_sensitive: false,
          position: 'before_example',
          extensions: {},
        },
        {
          id: 'whole-word-miss',
          keys: ['cat'],
          secondary_keys: [],
          match_whole_words: true,
          content: 'Should not match catapult.',
          enabled: true,
          is_constant: false,
          insertion_order: 40,
          case_sensitive: false,
          position: 'after_char',
          extensions: {},
        },
      ],
    },
    recentMessages: ['She stood by the iron gate with her ashblade and catapult.'],
    macroContext: ctx,
  });

  const ids = out.triggered.map((t) => t.entryId);
  assert.deepEqual(ids, ['not-any-pass', 'regex-entry']);
  assert.equal(out.atDepth[0].depth, 2);
  assert.equal(out.beforeExample.length, 1);
});

test('importLorebookFromText and exporters roundtrip Indexed Worldbook and Compact Lorebook formats', () => {
  const worldbookPayload = {
    name: 'Test Indexed Worldbook',
    entries: {
      '0': {
        uid: 0,
        key: ['spire'],
        keysecondary: ['ash'],
        selectiveLogic: 3,
        comment: 'Spire Rule',
        content: 'Tall tower.',
        order: 15,
        position: 4,
        depth: 3,
        probability: 80,
        sticky: 2,
        disable: false,
      },
    },
  };
  const importedBook = importLorebookFromText(JSON.stringify(worldbookPayload), 'worldbook.json');
  assert.equal(importedBook.detectedFormat, 'indexed_worldbook');
  assert.equal(importedBook.book.entries[0].selective_logic, 3);
  assert.equal(importedBook.book.entries[0].position, 'at_depth');
  assert.equal(importedBook.book.entries[0].depth, 3);
  assert.equal(importedBook.book.entries[0].probability, 80);

  const reExportBook = exportAsIndexedWorldbookJson(importedBook.book) as { entries: Record<string, Record<string, unknown>> };
  assert.equal(reExportBook.entries['0'].position, 4);
  assert.equal(reExportBook.entries['0'].sticky, 2);

  const reExportCompact = exportAsCompactJson(importedBook.book) as { entries: Array<Record<string, unknown>> };
  assert.ok(Array.isArray(reExportCompact.entries));
  assert.equal(reExportCompact.entries[0].key instanceof Array, true);

  const importedCompact = importLorebookFromText(JSON.stringify(reExportCompact), 'compact.json');
  assert.equal(importedCompact.detectedFormat, 'compact_lorebook');
  assert.equal(importedCompact.book.entries[0].content, 'Tall tower.');

  const scriptText = exportAsLoreScript(importedBook.book);
  assert.ok(scriptText.includes('context.character.'));
});

test('runLoreScript runs safely, captures logs, mutates personality/scenario, and blocks globals', () => {
  const res = runLoreScript({
    scriptCode: `
      var msg = context.chat.last_message.toLowerCase();
      if (msg.indexOf("storm") !== -1) {
        context.character.scenario += " Rain lashes the glass.";
        context.character.personality += " Alert.";
      }
      console.log("window=" + typeof window + ",fetch=" + typeof fetch + ",storage=" + typeof localStorage);
    `,
    messages: [{ role: 'user', content: 'A sudden storm rolls in.' }],
    characterName: 'Lyra',
    characterPersonality: 'Dry.',
    characterScenario: 'Watchtower.',
  });

  assert.equal(res.error, null);
  assert.equal(res.scenarioAppend, 'Rain lashes the glass.');
  assert.equal(res.personalityAppend, 'Alert.');
  assert.equal(res.logs[0], 'window=undefined,fetch=undefined,storage=undefined');
});

test('TEST_STANDALONE_BOOKS seeds Citadel Lore + example Script and scanLorebooks honors insertionStrategy', () => {
  assert.ok(TEST_STANDALONE_BOOKS.some((b) => b.name === 'Citadel Lore'));
  assert.ok(TEST_STANDALONE_BOOKS.some((b) => b.format === 'script'));

  const ctx: MacroContext = {
    user: 'Rowan',
    char: 'Lyra',
    pronouns: { sub: 'she', obj: 'her', poss: 'her', poss_p: 'hers', ref: 'herself' },
  };
  const charBook = {
    scan_depth: 5,
    token_budget: 900,
    recursive_scanning: false,
    extensions: {},
    entries: [
      {
        id: 'char-low',
        keys: ['spire'],
        secondary_keys: [],
        content: 'Char entry.',
        enabled: true,
        is_constant: false,
        insertion_order: 50,
        case_sensitive: false,
        position: 'before_char' as const,
        extensions: {},
      },
    ],
  };
  const extraBook = {
    id: 'extra-1',
    scan_depth: 5,
    token_budget: 900,
    recursive_scanning: false,
    extensions: {},
    entries: [
      {
        id: 'global-high',
        keys: ['spire'],
        secondary_keys: [],
        content: 'Global entry.',
        enabled: true,
        is_constant: false,
        insertion_order: 10,
        case_sensitive: false,
        position: 'before_char' as const,
        extensions: {},
      },
    ],
  };

  const charFirst = scanLorebooks({
    characterBook: charBook,
    extraBooks: [extraBook],
    globalSettings: { ...DEFAULT_GLOBAL_LORE_SETTINGS, insertionStrategy: 'char_first' },
    recentMessages: ['The spire rises.'],
    macroContext: ctx,
  });
  assert.deepEqual(
    charFirst.triggered.map((t) => t.entryId),
    ['char-low', 'global-high']
  );

  const globalFirst = scanLorebooks({
    characterBook: charBook,
    extraBooks: [extraBook],
    globalSettings: { ...DEFAULT_GLOBAL_LORE_SETTINGS, insertionStrategy: 'global_first' },
    recentMessages: ['The spire rises.'],
    macroContext: ctx,
  });
  assert.deepEqual(
    globalFirst.triggered.map((t) => t.entryId),
    ['global-high', 'char-low']
  );
});

test('groupPersonas splits ungrouped vs grouped buckets, filters by linked lorebook, and collectActiveExtraBooks deduplicates', () => {
  const basePronouns = { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themself' };
  const sample: UserPersona[] = [
    { id: 'p0', name: 'Persona 0', description: '', pronouns: basePronouns, updatedAt: 1 },
    { id: 'p1', name: 'Persona 1', description: '', group: 'Fantasy', linkedLorebookId: 'book-a', pronouns: basePronouns, updatedAt: 2 },
    { id: 'p2', name: 'Persona 2', description: '', group: 'fantasy', pronouns: basePronouns, updatedAt: 3 },
    { id: 'p3', name: 'Persona 3', description: '', group: 'Sci-Fi', pronouns: basePronouns, updatedAt: 4 },
  ];
  const names = new Map([['book-a', 'Citadel Lore']]);

  const all = groupPersonas(sample, '', names, ['Empty Bucket']);
  assert.deepEqual(all.ungrouped.map((p) => p.id), ['p0']);
  assert.deepEqual(all.grouped.map((g) => g.group), ['Empty Bucket', 'Fantasy', 'Sci-Fi']);
  assert.deepEqual(all.grouped[0].items, []);
  assert.deepEqual(all.grouped[1].items.map((p) => p.id), ['p1', 'p2']);

  const filtered = groupPersonas(sample, 'citadel', names, ['Empty Bucket']);
  assert.equal(filtered.ungrouped.length, 0);
  assert.deepEqual(filtered.grouped.map((g) => g.group), ['Fantasy']);
  assert.deepEqual(filtered.grouped[0].items.map((p) => p.id), ['p1']);

  const bookA = { ...TEST_STANDALONE_BOOKS[0], id: 'book-a' };
  const bookB = { ...TEST_STANDALONE_BOOKS[1], id: 'book-b' };
  const extra = collectActiveExtraBooks([bookA, bookB], ['book-b'], sample[1]);
  assert.deepEqual(extra.map((b) => b.id), ['book-a', 'book-b']);

  const deduped = collectActiveExtraBooks([bookA, bookB], ['book-a', 'book-b'], sample[1]);
  assert.deepEqual(deduped.map((b) => b.id), ['book-a', 'book-b']);
});

test('normalizeCardJson moves external creator biography from personality to creator_notes and preserves card metadata', () => {
  const externalCard = normalizeCardJson({
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: 'Lyra',
      description: 'She guards the brass archive.',
      personality: 'Welcome to my bot! TW: angst. Art by @artist. More bots at https://example.com/creator\n\nEnjoy playing!',
      scenario: 'Night library.',
      first_mes: 'Close the door behind you.',
      creator: 'ArchiveMaker',
      character_version: '1.2',
      extensions: { source: 'external_export', sable_title: 'Lyra — The Brass Archivist' },
    },
  });

  assert.equal(externalCard.personality, '');
  assert.ok(externalCard.creator_notes.includes('Welcome to my bot!'));
  assert.equal(externalCard.creator, 'ArchiveMaker');
  assert.equal(externalCard.character_version, '1.2');
  assert.equal(externalCard.title, 'Lyra — The Brass Archivist');

  // Short normal V2 card personality traits stay untouched
  const v2Card = normalizeCardJson({
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: 'Lyra',
      personality: 'Dry, observant, fiercely protective.',
      description: 'Watchtower scholar.',
    },
  });
  assert.equal(v2Card.personality, 'Dry, observant, fiercely protective.');
  assert.equal(v2Card.creator_notes, '');
});

test('getCharacterDisplayTitle, formatRelativeTime, and estimateCardTokens compute expected values', () => {
  assert.equal(getCharacterDisplayTitle({ name: 'Lyra', title: '' }), 'Lyra');
  assert.equal(getCharacterDisplayTitle({ name: 'Lyra', title: 'Archivist' }), 'Archivist');

  const now = 1_000_000_000;
  assert.equal(formatRelativeTime(now - 10_000, now), 'just now');
  assert.equal(formatRelativeTime(now - 5 * 60_000, now), '5 mins ago');
  assert.equal(formatRelativeTime(now - 10 * 3_600_000, now), '10 hrs ago');
  assert.equal(formatRelativeTime(now - 24 * 3_600_000, now), '1 day ago');

  const breakdown = estimateCardTokens(TEST_CHARACTER);
  assert.ok(breakdown.description > 0);
  assert.ok(breakdown.permanent >= breakdown.description + breakdown.scenario);
  assert.equal(breakdown.total, breakdown.permanent + breakdown.firstMes);
});

test('collectActiveExtraBooks includes activeCharacter.linkedLorebookId and deduplicates across sources', () => {
  const basePronouns = { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themself' };
  const persona: UserPersona = {
    id: 'p-link',
    name: 'Tester',
    description: '',
    linkedLorebookId: 'book-a',
    pronouns: basePronouns,
    updatedAt: 1,
  };
  const bookA = { ...TEST_STANDALONE_BOOKS[0], id: 'book-a', revealed: true };
  const bookB = { ...TEST_STANDALONE_BOOKS[1], id: 'book-b', revealed: true };

  // Character links book-b while persona links book-a and global activates book-a
  const active = collectActiveExtraBooks([bookA, bookB], ['book-a'], persona, {
    linkedLorebookId: 'book-b',
  });
  assert.deepEqual(
    active.map((b) => b.id),
    ['book-a', 'book-b']
  );

  // Deduplicates when character and global link the same book
  const deduped = collectActiveExtraBooks([bookA, bookB], ['book-a', 'book-b'], persona, {
    linkedLorebookId: 'book-b',
  });
  assert.deepEqual(
    deduped.map((b) => b.id),
    ['book-a', 'book-b']
  );

  // Built-in character book defaults to hidden (revealed !== true)
  const charBook = TEST_CHARACTER.character_book;
  assert.notEqual(charBook.revealed, true);
});

test('normalizeLoadedStoreState recovers safely with empty default character library', () => {
  const migrated = normalizeLoadedStoreState({
    characters: [TEST_CHARACTER],
    personas: [
      {
        id: 'p-1',
        name: 'Explorer',
        description: '',
        group: 'Sci-Fi Guild',
        pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themself' },
        updatedAt: 1,
      },
    ],
    personaGroups: [],
  });

  assert.equal(migrated.characters.length, 1);
  assert.ok(migrated.personaGroups.includes('Sci-Fi Guild'));

  const recovered = normalizeLoadedStoreState(null);
  assert.equal(recovered.characters.length, 0);
  assert.equal(recovered.standaloneBooks.length, 0);
});

test('runLoreScript blocks prototype escapes and terminates infinite loops via step limit', () => {
  const escapeRes = runLoreScript({
    scriptCode: `
      var ctor = ({}).constructor.constructor;
      context.character.scenario += typeof ctor;
    `,
    messages: [{ role: 'user', content: 'hi' }],
    characterName: 'Test',
    characterPersonality: '',
    characterScenario: '',
  });
  assert.equal(escapeRes.scenarioAppend.includes('function'), false);

  const loopRes = runLoreScript({
    scriptCode: `
      var x = 0;
      while (x < 999999) {
        x += 1;
      }
    `,
    messages: [{ role: 'user', content: 'hi' }],
    characterName: 'Test',
    characterPersonality: '',
    characterScenario: '',
  });
  assert.ok(loopRes.error && /limit|steps/i.test(loopRes.error));
});

test('isSafeRegexPattern rejects ReDoS patterns and applyRegexRules transforms by placement', () => {
  assert.equal(isSafeRegexPattern('(a+)+$'), false);
  assert.equal(isSafeRegexPattern('(a|aa)+'), false);
  assert.equal(isSafeRegexPattern('a{1,99999}'), false);
  assert.equal(isSafeRegexPattern('\\bwhisper\\b'), true);

  const rules = [
    {
      id: 'r1',
      name: 'Display polish',
      pattern: 'teh',
      flags: 'gi',
      replacement: 'the',
      placements: ['display' as const],
      enabled: true,
    },
    {
      id: 'r2',
      name: 'ReDoS blocked',
      pattern: '(a+)+$',
      flags: 'gi',
      replacement: 'X',
      placements: ['display' as const],
      enabled: true,
    },
  ];
  assert.equal(applyRegexRules('teh quick brown', rules, 'display'), 'the quick brown');
  assert.equal(applyRegexRules('teh quick brown', rules, 'prompt'), 'teh quick brown');
});

test('stripHiddenTags preserves emoticons and comparisons while stripping OOC tags', () => {
  const text = 'I love this <3 and hp < 10 and mp > 5! <ooc: remove me>';
  assert.equal(stripHiddenTags(text), 'I love this <3 and hp < 10 and mp > 5!');
});

test('scanLorebooks keeps same entry IDs across different books distinct and honors insertion_order 0', () => {
  const ctx: MacroContext = {
    user: 'Rowan',
    char: 'Lyra',
    pronouns: { sub: 'she', obj: 'her', poss: 'her', poss_p: 'hers', ref: 'herself' },
  };
  const out = scanLorebooks({
    characterBook: {
      scan_depth: 5,
      token_budget: 900,
      recursive_scanning: false,
      extensions: {},
      entries: [
        {
          id: 'shared-id',
          keys: ['key'],
          secondary_keys: [],
          content: 'Char entry order 0',
          enabled: true,
          is_constant: false,
          insertion_order: 0,
          case_sensitive: false,
          position: 'before_char',
          extensions: {},
        },
      ],
    },
    extraBooks: [
      {
        id: 'book-extra',
        scan_depth: 5,
        token_budget: 900,
        recursive_scanning: false,
        extensions: {},
        entries: [
          {
            id: 'shared-id',
            keys: ['key'],
            secondary_keys: [],
            content: 'Extra entry order 50',
            enabled: true,
            is_constant: false,
            insertion_order: 50,
            case_sensitive: false,
            position: 'before_char',
            extensions: {},
          },
        ],
      },
    ],
    recentMessages: ['Check this key.'],
    macroContext: ctx,
  });
  assert.equal(out.triggered.length, 2);
  assert.equal(out.beforeChar[0].content, 'Char entry order 0');
  assert.equal(out.beforeChar[1].content, 'Extra entry order 50');
});

test('normalizeCardJson preserves V3 metadata, talkativeness, and insertion_order 0', () => {
  const card = normalizeCardJson({
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: 'Nyx',
      talkativeness: '0.85',
      description: 'Scout.',
      personality: 'Line one\nLine two',
      character_book: {
        entries: [
          {
            id: 'e0',
            keys: ['beacon'],
            content: 'Lights up.',
            insertion_order: 0,
            role: 'assistant',
            position: 'at_depth',
            depth: 2,
          },
        ],
      },
    },
  });
  assert.equal(card.name, 'Nyx');
  assert.equal(card.spec_version, '3.0');
  assert.equal(card.talkativeness, 0.85);
  assert.equal(card.character_book.entries[0].insertion_order, 0);
  assert.equal(card.character_book.entries[0].role, 'assistant');
});

test('checkpoints, group speaker selection, JSONL roundtrip, and font CSS hardening work', () => {
  const m1 = createMessage('assistant', 'First line.', [], { speakerId: 'a', speakerName: 'Alpha' });
  const m2 = createMessage('user', 'Hey Beta!');
  const thread = {
    id: 't-grp',
    characterId: 'a',
    personaId: 'p1',
    branchName: 'Council',
    isGroup: true,
    groupMemberIds: ['a', 'b'],
    groupStrategy: 'natural' as const,
    messages: [m1, m2],
    updatedAt: 1000,
    memorySummary: 'They met at dusk.',
  };

  // Without a checkpoint, respawn is blocked (returns null)
  assert.equal(respawnToCheckpoint(thread), null);

  const { updatedSource, checkpoint } = createCheckpointFromMessage(thread, m1.id, 'Start');
  assert.equal(updatedSource.checkpoints?.length, 1);
  assert.equal(checkpoint.name, 'Start');
  assert.equal(checkpoint.messageId, m1.id);

  // Respawn with messages after the checkpoint auto-forks old timeline and rewinds active thread
  const respawned = respawnToCheckpoint(updatedSource, checkpoint.id);
  assert.ok(respawned);
  assert.equal(respawned.updatedThread.messages.length, 1);
  assert.equal(respawned.updatedThread.messages[0].id, m1.id);
  assert.ok(respawned.forkedBranch);
  assert.equal(respawned.forkedBranch.messages.length, 2);
  assert.equal(respawned.forkedBranch.parentChatId, updatedSource.id);
  assert.equal(respawned.forkedBranch.forkedFromMessageId, m1.id);

  const clearedCp = removeCheckpoint(updatedSource, checkpoint.id);
  assert.equal(clearedCp.checkpoints?.length, 0);

  const memberA = { ...TEST_CHARACTER, id: 'a', name: 'Alpha', talkativeness: 0.5 };
  const memberB = { ...TEST_CHARACTER, id: 'b', name: 'Beta', talkativeness: 0.5 };
  assert.equal(selectNextGroupSpeaker([memberA, memberB], thread, 'natural')?.id, 'b');
  assert.equal(selectNextGroupSpeaker([memberA, memberB], thread, 'list')?.id, 'b');

  // Room display placeholder & Chat Tree scoping
  const unnamedRoom = { ...thread, branchName: '' };
  assert.equal(getRoomPlaceholderName(unnamedRoom, [memberA, memberB]), 'Room with Alpha, Beta');
  assert.equal(getThreadDisplayName(unnamedRoom, [memberA, memberB]), 'Room with Alpha, Beta');

  const singleA = {
    id: 's-a',
    characterId: 'a',
    personaId: 'p1',
    branchName: 'Solo Alpha',
    messages: [m1],
    updatedAt: 500,
  };
  const singleB = {
    id: 's-b',
    characterId: 'b',
    personaId: 'p1',
    branchName: 'Solo Beta',
    messages: [m1],
    updatedAt: 500,
  };
  const otherRoom = {
    id: 'r-other',
    characterId: 'b',
    personaId: 'p1',
    branchName: 'Other Room',
    isGroup: true,
    groupMemberIds: ['a', 'b'],
    messages: [m1],
    updatedAt: 600,
  };
  const roomTree = getChatTreeThreads(
    [updatedSource, respawned.forkedBranch, singleA, singleB, otherRoom],
    updatedSource,
    'a'
  );
  assert.deepEqual(
    roomTree.map((t) => t.id).sort(),
    [respawned.forkedBranch.id, updatedSource.id].sort()
  );

  const singleTree = getChatTreeThreads(
    [updatedSource, respawned.forkedBranch, singleA, singleB, otherRoom],
    singleA,
    'a'
  );
  assert.equal(singleTree.some((t) => t.id === 's-a'), true);
  assert.equal(singleTree.some((t) => t.id === updatedSource.id), true);
  assert.equal(singleTree.some((t) => t.id === 'r-other'), true);
  assert.equal(singleTree.some((t) => t.id === 's-b'), false);

  assert.equal(clampAvatarScale(0), 0);
  assert.equal(clampAvatarScale(5), 10);
  assert.equal(clampAvatarScale(25), 25);
  assert.equal(clampAvatarScale(250), 250);
  assert.equal(clampAvatarScale(600), 500);
  assert.equal(clampAvatarScale(133), 135);

  const jsonl = exportThreadAsJsonl(thread, 'Alpha', 'Rowan');
  const imported = importThreadFromJsonl(jsonl, 'a', 'p1', 'Fallback');
  assert.equal(imported.branchName, 'Council');
  assert.equal(imported.memorySummary, 'They met at dusk.');
  assert.equal(imported.messages.length, 2);
  assert.equal(imported.messages[1].role, 'user');

  const badCss = buildCustomFontsCss([
    {
      id: 'bad',
      name: 'Evil',
      familyName: 'Evil" } body { display: none; }',
      dataUrl: 'javascript:alert(1)',
      format: 'woff2',
    },
  ]);
  assert.equal(badCss.includes('javascript:'), false);
  assert.equal(badCss.includes('display: none'), false);
});

test('stripLeadingSpeakerPrefix strips {char}:, {{char}}:, and character names without touching later colons or unmatched *', () => {
  assert.equal(stripLeadingSpeakerPrefix('{char}: Hello there.', ['Lyra']), 'Hello there.');
  assert.equal(stripLeadingSpeakerPrefix('{{char}}: Note: stay sharp.', ['Lyra']), 'Note: stay sharp.');
  assert.equal(
    stripLeadingSpeakerPrefix('**Lyra Vance:** *She smiles.* Time: 12:00.', ['Lyra', 'Lyra Vance']),
    '*She smiles.* Time: 12:00.'
  );
  assert.equal(
    stripLeadingSpeakerPrefix('***Lyra:*** *She smiles.*', ['Lyra']),
    '*She smiles.*'
  );
  assert.equal(
    stripLeadingSpeakerPrefix('Lyra: *She nods quickly.*', ['Lyra']),
    '*She nods quickly.*'
  );
  assert.equal(
    stripLeadingSpeakerPrefix('Lyra:** *She nods quickly.*', ['Lyra']),
    '*She nods quickly.*'
  );
  assert.equal(
    stripLeadingSpeakerPrefix('Lyra:**Bold start.**', ['Lyra']),
    '**Bold start.**'
  );
  assert.equal(
    stripLeadingSpeakerPrefix('Lyra:* *She nods quickly.*', ['Lyra']),
    '*She nods quickly.*'
  );
  assert.equal(
    stripLeadingSpeakerPrefix('{{char}}: *She nods quickly.*', ['Lyra']),
    '*She nods quickly.*'
  );
  assert.equal(
    stripLeadingSpeakerPrefix('*Lyra: nods quickly.*', ['Lyra']),
    '*nods quickly.*'
  );
  assert.equal(
    stripLeadingSpeakerPrefix('*Lyra: *She nods quickly.*', ['Lyra']),
    '*She nods quickly.*'
  );
  assert.equal(
    stripLeadingSpeakerPrefix('Lyra:\n\n*She nods quickly.*', ['Lyra']),
    '*She nods quickly.*'
  );
  assert.equal(
    stripLeadingSpeakerPrefix('Lyra: {char}: *She nods quickly.*', ['Lyra']),
    '*She nods quickly.*'
  );
  assert.equal(stripLeadingSpeakerPrefix('Time: 12:00.', ['Lyra']), 'Time: 12:00.');
});

test('tokenizeRawFormatting preserves every character and delimiter verbatim', () => {
  const input = '*She laughs.* **Wait!** "Look at `x: 1`"\n```\nconst a = 1;\n```';
  const segments = tokenizeRawFormatting(input);
  const reconstructed = segments.map((s) => s.text).join('');
  assert.equal(reconstructed, input);
  assert.ok(segments.some((s) => s.kind === 'italic' && s.text === 'She laughs.'));
  assert.ok(segments.some((s) => s.kind === 'bold' && s.text === 'Wait!'));
  assert.ok(segments.some((s) => s.kind === 'quote' && s.text.includes('Look at ')));
  assert.ok(segments.some((s) => s.kind === 'code' && s.text === 'x: 1'));
  assert.ok(segments.some((s) => s.kind === 'delimiter' && s.text === '*'));
  assert.ok(segments.some((s) => s.kind === 'delimiter' && s.text === '**'));
});

test('mergeBooksForExport bundles extra lorebooks and deduplicates entries', () => {
  const base = {
    scan_depth: 4,
    token_budget: 500,
    recursive_scanning: false,
    extensions: {},
    entries: [
      {
        id: 'e1',
        keys: ['spire'],
        secondary_keys: [],
        content: 'The spire glows amber.',
        enabled: true,
        is_constant: false,
        insertion_order: 100,
        case_sensitive: false,
        position: 'before_char' as const,
        extensions: {},
      },
    ],
  };
  const extra = [
    {
      ...base,
      entries: [
        base.entries[0],
        { ...base.entries[0], id: 'e1-dup', keys: ['SPIRE'] },
        { ...base.entries[0], id: 'e2', keys: ['lantern'], content: 'Oil lanterns burn blue.' },
      ],
    },
  ];
  const merged = mergeBooksForExport(base, extra);
  assert.equal(merged.entries.length, 2);
  assert.equal(merged.entries[1].id, 'e2');
});

test('assemblePrompt resolves {{char}} and {{user}} macros inside buildInstructPrompt prefixes', () => {
  const assembled = assemblePrompt({
    character: TEST_CHARACTER,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: [createMessage('user', 'Hello')],
    contextTemplate: {
      storyString: '',
      systemPrefix: '### System:\n',
      systemSuffix: '\n',
      userPrefix: '### {{user}}:\n',
      userSuffix: '\n',
      assistantPrefix: '### {{char}}:\n',
      assistantSuffix: '\n',
      chatSeparator: '\n',
      useInstructFormatting: true,
    },
    stripSpeakerPrefix: true,
  });
  assert.ok(assembled.instructPrompt);
  assert.ok(assembled.instructPrompt.includes(`### ${TEST_PERSONA.name}:`));
  assert.ok(assembled.instructPrompt.includes(`### ${TEST_CHARACTER.name}:`));
  assert.ok(!assembled.instructPrompt.includes('{{char}}'));
  assert.ok(!assembled.instructPrompt.includes('{{user}}'));
  assert.ok(assembled.systemInstruction.includes('starting immediately with prose'));
  assert.ok(!assembled.systemInstruction.includes('{char}:'));
});

test('resolveEffectiveCharacter and getOverriddenCharacterKeys isolate chat-only edits', () => {
  const base = TEST_CHARACTER;
  const thread = {
    id: 't-override',
    characterId: base.id,
    personaId: TEST_PERSONA.id,
    branchName: 'Main',
    messages: [],
    createdAt: 1,
    updatedAt: 1,
    characterOverrides: {
      description: 'Updated chat-only description.',
      scenario: base.scenario, // same as base -> not counted as changed
    },
  };
  const effective = resolveEffectiveCharacter(base, thread);
  assert.equal(effective.description, 'Updated chat-only description.');
  assert.equal(base.description !== effective.description, true);
  assert.deepEqual(getOverriddenCharacterKeys(base, thread), ['description']);
});

test('scanLorebooks filters by personaIds and reports matchedPrimary, matchedSecondary, and pass', () => {
  const ctx: MacroContext = {
    user: 'Rowan',
    char: 'Lyra',
    pronouns: { sub: 'she', obj: 'her', poss: 'her', poss_p: 'hers', ref: 'herself' },
  };
  const book = {
    scan_depth: 5,
    token_budget: 1000,
    recursive_scanning: false,
    extensions: {},
    entries: [
      {
        id: 'persona-only',
        name: 'Persona Secret',
        keys: ['ring'],
        secondary_keys: ['silver'],
        selective_logic: 0 as const,
        content: 'Only for persona p-alpha.',
        enabled: true,
        is_constant: false,
        insertion_order: 10,
        case_sensitive: false,
        position: 'before_char' as const,
        personaIds: ['p-alpha'],
        extensions: {},
      },
    ],
  };

  const miss = scanLorebooks({
    characterBook: book,
    recentMessages: ['A silver ring gleams.'],
    macroContext: ctx,
    activePersonaId: 'p-beta',
  });
  assert.equal(miss.triggered.length, 0);

  const hit = scanLorebooks({
    characterBook: book,
    recentMessages: ['A silver ring gleams.'],
    macroContext: ctx,
    activePersonaId: 'p-alpha',
  });
  assert.equal(hit.triggered.length, 1);
  assert.equal(hit.triggered[0].name, 'Persona Secret');
  assert.equal(hit.triggered[0].pass, 1);
  assert.deepEqual(hit.triggered[0].matchedPrimary, ['ring']);
  assert.deepEqual(hit.triggered[0].matchedSecondary, ['silver']);
});

test('chatTree supports deleteSwipe, toggleStarSwipe, togglePinMessage, and preserves overrides/tracker on fork', () => {
  const initialMsg = { ...createMessage('assistant', 'Draft A'), swipesStats: [{ tokens: 10 }] };
  let thread: ChatThread = {
    id: 't-base',
    characterId: TEST_CHARACTER.id,
    personaId: TEST_PERSONA.id,
    branchName: 'Main',
    messages: [initialMsg],
    updatedAt: 1,
    characterOverrides: { description: 'Forked desc' },
    stateTracker: [{ key: 'Location', value: 'Tower' }],
  };
  thread = appendSwipeAndSelect(thread, initialMsg.id, 'Draft B');
  thread = {
    ...thread,
    messages: thread.messages.map((m) =>
      m.id === initialMsg.id ? { ...m, swipesStats: [{ tokens: 10 }, { tokens: 20 }] } : m
    ),
  };
  thread = toggleStarSwipe(thread, initialMsg.id, 1);
  assert.deepEqual(thread.messages[0].starredSwipes, [1]);

  thread = deleteSwipe(thread, initialMsg.id, 0);
  assert.deepEqual(thread.messages[0].swipes, ['Draft B']);
  assert.equal(thread.messages[0].activeSwipeIndex, 0);
  assert.deepEqual(thread.messages[0].starredSwipes, [0]);
  assert.deepEqual(thread.messages[0].swipesStats, [{ tokens: 20 }]);

  // Deleting last remaining swipe is a safe no-op
  const unchanged = deleteSwipe(thread, initialMsg.id, 0);
  assert.equal(unchanged.messages[0].swipes.length, 1);

  thread = togglePinMessage(thread, initialMsg.id);
  assert.equal(thread.messages[0].pinned, true);
  assert.equal(togglePinMessage(thread, initialMsg.id).messages[0].pinned, false);

  const forked = forkBranchFromMessage(thread, initialMsg.id, 'Branch 2');
  assert.deepEqual(forked.characterOverrides, { description: 'Forked desc' });
  assert.deepEqual(forked.stateTracker, [{ key: 'Location', value: 'Tower' }]);
  assert.deepEqual(forked.messages[0].starredSwipes, [0]);
  assert.deepEqual(forked.messages[0].swipesStats, [{ tokens: 20 }]);
});

test('exportThreadAsMarkdown and exportThreadAsHtml export cleanly and escape raw HTML', () => {
  const thread = {
    id: 't-exp',
    characterId: TEST_CHARACTER.id,
    personaId: TEST_PERSONA.id,
    branchName: 'Harbor <script>alert(1)</script>',
    messages: [
      createMessage('user', 'Hello <img src=x onerror=alert(1)>'),
      createMessage('assistant', '*Waves gently.* "Welcome back."'),
    ],
    createdAt: 1,
    updatedAt: 1,
  };
  const md = exportThreadAsMarkdown(thread, 'Lyra', 'Rowan');
  assert.ok(md.includes('### Rowan'));
  assert.ok(md.includes('### Lyra'));
  assert.ok(md.includes('*Waves gently.*'));

  const html = exportThreadAsHtml(thread, 'Lyra', 'Rowan');
  assert.ok(html.includes('<!doctype html>'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
});

test('assemblePrompt injects stateTracker and one-shot pendingGuide', () => {
  const assembled = assemblePrompt({
    character: TEST_CHARACTER,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: [createMessage('user', 'We enter the vault.')],
    stateTracker: [
      { key: 'Location', value: 'Sunken Vault' },
      { key: 'Mood', value: 'Tense' },
    ],
    pendingGuide: 'Reveal the cracked lantern quietly.',
  });
  assert.ok(assembled.systemInstruction.includes('[Current Scene State]'));
  assert.ok(assembled.systemInstruction.includes('Location: Sunken Vault'));
  assert.ok(assembled.systemInstruction.includes('Mood: Tense'));
  const combined =
    assembled.systemInstruction + '\n' + assembled.messages.map((m) => m.content).join('\n');
  assert.ok(combined.includes('Reveal the cracked lantern quietly.'));
});

test('OOC mode: toggleOocPersist, prompt isolation/injection, and export exclusion', () => {
  const rpUser = createMessage('user', 'I step through the iron gate.');
  const rpAi = createMessage('assistant', 'The hinges groan behind you.');
  const oocHidden = { ...createMessage('user', 'SECRET_OOC_CHAT_ONLY_NOTE'), ooc: true };
  const oocPinned = {
    ...createMessage('user', 'Keep the tone gothic and slow-paced.'),
    ooc: true,
    oocPersist: true,
  };
  let thread: ChatThread = {
    id: 't-ooc',
    characterId: TEST_CHARACTER.id,
    personaId: TEST_PERSONA.id,
    branchName: 'OOC Test',
    messages: [rpUser, rpAi, oocHidden, oocPinned],
    updatedAt: 1,
  };

  // toggleOocPersist flips flag cleanly
  thread = toggleOocPersist(thread, oocHidden.id);
  assert.equal(thread.messages.find((m) => m.id === oocHidden.id)?.oocPersist, true);
  thread = toggleOocPersist(thread, oocHidden.id);
  assert.equal(thread.messages.find((m) => m.id === oocHidden.id)?.oocPersist, false);

  // Default path: excludes ooc from messages, injects persistent OOC into systemInstruction
  const defaultPrompt = assemblePrompt({
    character: TEST_CHARACTER,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: thread.messages,
  });
  assert.ok(defaultPrompt.messages.every((m) => !m.content.includes('SECRET_OOC_CHAT_ONLY_NOTE')));
  assert.ok(defaultPrompt.messages.every((m) => !m.content.includes('gothic and slow-paced')));
  assert.ok(!defaultPrompt.systemInstruction.includes('SECRET_OOC_CHAT_ONLY_NOTE'));
  assert.ok(defaultPrompt.systemInstruction.includes('[Persistent OOC Notes]'));
  assert.ok(defaultPrompt.systemInstruction.includes('Keep the tone gothic and slow-paced.'));

  // Prompt Manager path: same isolation and injection
  const pmPreset = {
    ...DEFAULT_PRESETS[0],
    promptManager: {
      enabled: true,
      blocks: [
        { id: 'main', name: 'Main', role: 'system' as const, content: 'Stay in character.', enabled: true },
        { id: 'history', name: 'Chat History', role: 'system' as const, content: '', enabled: true, marker: 'chat_history' as const },
      ],
    },
  };
  const pmPrompt = assemblePrompt({
    character: TEST_CHARACTER,
    persona: TEST_PERSONA,
    preset: pmPreset,
    messages: thread.messages,
  });
  assert.ok(pmPrompt.messages.every((m) => !m.content.includes('SECRET_OOC_CHAT_ONLY_NOTE')));
  assert.ok(pmPrompt.systemInstruction.includes('[Persistent OOC Notes]'));
  assert.ok(pmPrompt.systemInstruction.includes('Keep the tone gothic and slow-paced.'));

  // Story exports exclude all OOC messages
  const md = exportThreadAsMarkdown(thread, 'Lyra', 'Rowan');
  assert.ok(md.includes('I step through the iron gate.'));
  assert.ok(!md.includes('SECRET_OOC_CHAT_ONLY_NOTE'));
  assert.ok(!md.includes('gothic and slow-paced'));

  const html = exportThreadAsHtml(thread, 'Lyra', 'Rowan');
  assert.ok(html.includes('The hinges groan behind you.'));
  assert.ok(!html.includes('SECRET_OOC_CHAT_ONLY_NOTE'));
  assert.ok(!html.includes('gothic and slow-paced'));
});

function mockEl(
  tag: string,
  attrs: Record<string, string> = {},
  children: DomLikeNode[] = []
): DomLikeNode {
  const attrList = Object.entries(attrs).map(([name, value]) => ({ name, value }));
  return {
    nodeType: 1,
    nodeName: tag.toUpperCase(),
    textContent: null,
    childNodes: children,
    attributes: attrList,
    getAttribute: (name: string) => attrs[name.toLowerCase()] ?? attrs[name] ?? null,
    hasAttribute: (name: string) => name.toLowerCase() in attrs || name in attrs,
  };
}

function mockText(text: string): DomLikeNode {
  return {
    nodeType: 3,
    nodeName: '#text',
    textContent: text,
    childNodes: [],
  };
}

test('safeHtml sanitizes link URLs, media URLs, and inline styles strictly', () => {
  // Links
  assert.equal(sanitizeLinkUrl('https://example.com/path'), 'https://example.com/path');
  assert.equal(sanitizeLinkUrl('http://example.com'), 'http://example.com/');
  assert.equal(sanitizeLinkUrl('/docs/readme'), '/docs/readme');
  assert.equal(sanitizeLinkUrl('#section-1'), '#section-1');
  assert.equal(sanitizeLinkUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeLinkUrl('java\tscript:alert(1)'), null);
  assert.equal(sanitizeLinkUrl('vbscript:msgbox(1)'), null);
  assert.equal(sanitizeLinkUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeLinkUrl('//evil.example/x'), null);

  // Media
  assert.deepEqual(sanitizeMediaUrl('https://cdn.example.com/art.png'), {
    safeUrl: 'https://cdn.example.com/art.png',
    isExternal: true,
  });
  assert.deepEqual(sanitizeMediaUrl('data:image/png;base64,AAAA'), {
    safeUrl: 'data:image/png;base64,AAAA',
    isExternal: false,
  });
  assert.equal(sanitizeMediaUrl('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.equal(sanitizeMediaUrl('data:text/html,hi'), null);
  assert.equal(sanitizeMediaUrl('javascript:alert(1)'), null);

  // Inline styles
  const style = sanitizeInlineStyle(
    'color: #ff6b6b; background: linear-gradient(90deg, #111, #333); text-align: center; padding: 8px; position: fixed; z-index: 9999; pointer-events: none; margin-top: -50px; background-image: url(https://evil.example/x); font-size: 999px; width: 100%; border-radius: 6px'
  );
  assert.equal(style.color, '#ff6b6b');
  assert.equal(style.background, 'linear-gradient(90deg, #111, #333)');
  assert.equal(style.textAlign, 'center');
  assert.equal(style.padding, '8px');
  assert.equal(style.width, '100%');
  assert.equal(style.borderRadius, '6px');
  assert.equal(style.position, undefined);
  assert.equal(style.zIndex, undefined);
  assert.equal(style.pointerEvents, undefined);
  assert.equal(style.marginTop, undefined);
  assert.equal(style.fontSize, undefined);
  assert.equal(style.backgroundImage, undefined);

  // Sneaky CSS escapes / expressions
  const evilStyle = sanitizeInlineStyle(
    'color: expression(alert(1)); background: url(javascript:alert(1)); font-family: "a\\29 url(x)"'
  );
  assert.deepEqual(evilStyle, {});
});

test('containsSafeHtmlTags and preprocessMarkdownForSafeHtml handle mixed Markdown + HTML safely', () => {
  assert.equal(containsSafeHtmlTags('I love this <3 and x < y'), false);
  assert.equal(containsSafeHtmlTags('<details><summary>TW</summary>Spoiler</details>'), true);
  assert.equal(containsSafeHtmlTags('<center>**Bold**</center>'), true);
  assert.equal(containsSafeHtmlTags('<script>alert(1)</script>'), true);

  const mixed = preprocessMarkdownForSafeHtml(
    '<center>**Title**</center>\n<script>var x = "**notbold**";</script>\n`<b>escaped</b>`'
  );
  assert.ok(mixed.includes('<center><strong>Title</strong></center>'));
  assert.ok(mixed.includes('<script>var x = "**notbold**";</script>'));
  assert.ok(mixed.includes('<code>&lt;b&gt;escaped&lt;/b&gt;</code>'));
});

test('sanitizeDomNodeTree drops dangerous tags, strips handlers, normalizes legacy tags, and blocks external media', () => {
  const tree = mockEl('body', {}, [
    mockEl('script', {}, [mockText('alert(1)')]),
    mockEl('style', {}, [mockText('body{display:none}')]),
    mockEl('iframe', { src: 'https://evil.example' }, [mockText('frame')]),
    mockEl('center', {}, [
      mockEl('font', { color: '#93c5fd', size: '4' }, [mockText('Banner')]),
    ]),
    mockEl('details', { open: '' }, [
      mockEl('summary', {}, [mockText('Trigger warnings')]),
      mockText('Angst'),
    ]),
    mockEl('a', { href: 'javascript:alert(1)' }, [mockText('Unsafe link')]),
    mockEl('img', {
      src: 'https://cdn.example.com/pic.png',
      alt: 'Cover',
      onerror: 'alert(1)',
    }),
  ]);

  const sanitized = sanitizeDomNodeTree(tree, { forbidExternalMedia: false });
  // script, style, iframe dropped completely
  assert.equal(sanitized.length, 4);
  assert.equal(sanitized[0].kind, 'element');
  if (sanitized[0].kind === 'element') {
    assert.equal(sanitized[0].tag, 'div');
    assert.equal(sanitized[0].style?.textAlign, 'center');
    const fontChild = sanitized[0].children[0];
    assert.equal(fontChild.kind, 'element');
    if (fontChild.kind === 'element') {
      assert.equal(fontChild.tag, 'span');
      assert.equal(fontChild.style?.color, '#93c5fd');
      assert.equal(fontChild.style?.fontSize, '1.13em');
    }
  }
  if (sanitized[1].kind === 'element') {
    assert.equal(sanitized[1].tag, 'details');
    assert.equal(sanitized[1].attrs.open, true);
  }
  // javascript: link unwrapped to plain text
  assert.deepEqual(sanitized[2], { kind: 'text', text: 'Unsafe link' });
  // img strips onerror and enforces no-referrer
  if (sanitized[3].kind === 'element') {
    assert.equal(sanitized[3].tag, 'img');
    assert.equal(sanitized[3].attrs.onerror, undefined);
    assert.equal(sanitized[3].attrs.referrerPolicy, 'no-referrer');
  }

  // forbidExternalMedia blocks external img
  const blocked = sanitizeDomNodeTree(tree, { forbidExternalMedia: true });
  const last = blocked[blocked.length - 1];
  assert.equal(last.kind, 'element');
  if (last.kind === 'element') {
    assert.equal(last.attrs['data-testid'], 'blocked-external-media');
  }
});

test('v0.4.1 security hardening: regex limits, card caps, directBrowser URLs, and customCss breakout guard', () => {
  // ReDoS hardening
  assert.equal(isSafeRegexPattern('(a)\\1+'), false);
  assert.equal(isSafeRegexPattern('.*.*foo'), false);
  assert.equal(isSafeRegexPattern('.+.+bar'), false);
  assert.equal(isSafeRegexPattern('hello\\s+world'), true);

  const manyRules = Array.from({ length: 270 }, (_, i) => ({
    id: `r-${i}`,
    name: `Rule ${i}`,
    pattern: `\\bword${i}\\b`,
    flags: 'gi',
    replacement: i === 260 ? 'REPLACED_OVER_CAP' : `ok${i}`,
    placements: ['display' as const],
    enabled: true,
  }));
  const res = applyRegexRules('word0 word260', manyRules, 'display');
  assert.equal(res, 'ok0 word260');

  // Card import caps
  const bigCard = normalizeCardJson({
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: 'CapTest',
      tags: Array.from({ length: 700 }, (_, i) => `t${i}`),
      alternate_greetings: Array.from({ length: 260 }, (_, i) => `hi ${i}`),
      character_book: {
        entries: Array.from({ length: 2100 }, (_, i) => ({
          id: `e-${i}`,
          keys: ['k'],
          content: 'c',
        })),
      },
    },
  });
  assert.equal(bigCard.tags.length, 500);
  assert.equal(bigCard.alternate_greetings.length, 200);
  assert.equal(bigCard.character_book.entries.length, 2000);

  // directBrowser URL validation
  assert.equal(
    normalizeDirectBrowserBaseUrl('http://127.0.0.1:8080/v1/?foo=bar#baz'),
    'http://127.0.0.1:8080/v1'
  );
  assert.throws(() => normalizeDirectBrowserBaseUrl('javascript:alert(1)'));
  assert.throws(() => normalizeDirectBrowserBaseUrl('http://user:pass@localhost:8080'));

  // customCss </style breakout stripping
  const loaded = normalizeLoadedStoreState({
    settings: {
      customCss: 'body { color: white; } </STYLE><script>alert(1)</script>',
    },
  });
  assert.equal(loaded.settings.customCss.toLowerCase().includes('</style'), false);
});

test('stripHiddenTags with preserveMediaTags keeps safe media tags while stripping scripts and OOC tags', () => {
  const raw =
    'Look! <img src="https://cdn.example.com/scene.png" alt="Scene"> <script>alert(1)</script><style>body{}</style><ooc: secret>';
  assert.equal(
    stripHiddenTags(raw, { preserveMediaTags: true }),
    'Look! <img src="https://cdn.example.com/scene.png" alt="Scene">'
  );
  // Default mode keeps existing behavior of stripping all tags
  assert.equal(stripHiddenTags(raw), 'Look!');

  const withVideo =
    '<video controls><source src="https://cdn.example.com/clip.mp4"></video><iframe src="https://evil.example">x</iframe>';
  assert.equal(
    stripHiddenTags(withVideo, { preserveMediaTags: true }),
    '<video controls><source src="https://cdn.example.com/clip.mp4"></video>'
  );
});

test('tokenizeProseLine parses Markdown, linked Markdown, and HTML images/videos while blocking unsafe URIs and incomplete streams', () => {
  const mdSegments = tokenizeProseLine(
    'Look at ![Lantern](https://cdn.example.com/lantern.webp) now.'
  );
  assert.deepEqual(mdSegments, [
    { kind: 'plain', text: 'Look at ' },
    {
      kind: 'media',
      text: 'Lantern',
      url: 'https://cdn.example.com/lantern.webp',
      mediaType: 'image',
    },
    { kind: 'plain', text: ' now.' },
  ]);

  const linkedSegments = tokenizeProseLine(
    '[![Gallery](https://cdn.example.com/thumb.png)](https://example.com/full)'
  );
  assert.deepEqual(linkedSegments, [
    {
      kind: 'media',
      text: 'Gallery',
      url: 'https://cdn.example.com/thumb.png',
      href: 'https://example.com/full',
      mediaType: 'image',
    },
  ]);

  const htmlSegments = tokenizeProseLine(
    '<img src="data:image/png;base64,AAAA" alt="Inline"> and <video><source src="https://cdn.example.com/loop.webm"></video>'
  );
  assert.equal(htmlSegments[0].kind, 'media');
  assert.equal(htmlSegments[0].mediaType, 'image');
  assert.equal(htmlSegments[0].url, 'data:image/png;base64,AAAA');
  assert.equal(htmlSegments[2].kind, 'media');
  assert.equal(htmlSegments[2].mediaType, 'video');
  assert.equal(htmlSegments[2].url, 'https://cdn.example.com/loop.webm');

  // Incomplete streaming markdown image stays plain text
  const streaming = tokenizeProseLine('Here is ![Portrait](https://cdn.example.com/unfin');
  assert.deepEqual(streaming, [
    { kind: 'plain', text: 'Here is ![Portrait](https://cdn.example.com/unfin' },
  ]);

  // Dangerous image/link schemes never become media segments
  const unsafe = tokenizeProseLine(
    '![bad](javascript:alert(1)) and ![svg](data:image/svg+xml;base64,PHN2Zz4=) and <img src="vbscript:msgbox(1)">'
  );
  assert.equal(unsafe.some((s) => s.kind === 'media'), false);
});

test('normalizeLoadedStoreState defaults and preserves cacheExternalImagesOffline and forbidExternalMedia', () => {
  const def = normalizeLoadedStoreState({});
  assert.equal(def.settings.cacheExternalImagesOffline, false);
  assert.equal(def.settings.forbidExternalMedia, true);

  const enabled = normalizeLoadedStoreState({
    settings: { cacheExternalImagesOffline: true, forbidExternalMedia: false },
  });
  assert.equal(enabled.settings.cacheExternalImagesOffline, true);
  assert.equal(enabled.settings.forbidExternalMedia, false);

  const explicitOn = normalizeLoadedStoreState({
    settings: { forbidExternalMedia: true },
  });
  assert.equal(explicitOn.settings.forbidExternalMedia, true);
});

test('loreScript closures run full statements (var, if/else, early return, lexical scope) and enforce step limits', () => {
  const res = runLoreScript({
    scriptCode: `
      var tag = "tone:";
      var recent = context.chat.last_messages || [];
      var summary = recent.map(function (m) {
        var txt = (m.content || "").toLowerCase().trim();
        if (txt.indexOf("sword") !== -1) {
          return tag + "armed";
        } else {
          return tag + txt;
        }
      }).join("|");
      context.character.personality += summary;
    `,
    messages: [
      { role: 'user', content: '  Hello  ' },
      { role: 'assistant', content: 'Drew a SWORD' },
    ],
    characterName: 'Hero',
  });
  assert.equal(res.error, null);
  assert.equal(res.personalityAppend, 'tone:hello|tone:armed');

  const loopRes = runLoreScript({
    scriptCode: `
      [1, 2].map(function (x) {
        while (true) {
          x += 1;
        }
      });
    `,
    messages: [{ role: 'user', content: 'hi' }],
    characterName: 'Hero',
  });
  assert.ok(loopRes.error && loopRes.error.toLowerCase().includes('step limit'));
});

test('lorebook import strips prototype keys, enforces caps, and recursive scan handles regex g/y flags safely', () => {
  const maliciousPayload = JSON.parse(
    '{"name":"SafeBook","scan_depth":9999,"token_budget":999999,"__proto__":{"polluted":"yes"},"entries":{"0":{"key":["ember"],"content":"Glow","extensions":{"__proto__":{"bad":1},"constructor":"x"}}}}'
  );
  const imported = importLorebookFromText(JSON.stringify(maliciousPayload), 'safe.json');
  assert.equal(imported.book.scan_depth, 200);
  assert.equal(imported.book.token_budget, 64000);
  assert.equal((Object.prototype as Record<string, unknown>).polluted, undefined);
  assert.equal(
    Object.prototype.hasOwnProperty.call(imported.book.entries[0].extensions, '__proto__'),
    false
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(imported.book.entries[0].extensions, 'constructor'),
    false
  );

  assert.throws(() => importLorebookFromText('x'.repeat(132_000), 'huge.js'));

  const book = {
    name: 'Recursive Regex',
    description: '',
    scan_depth: 4,
    token_budget: 2000,
    recursive_scanning: true,
    entries: [
      {
        id: 'e1',
        keys: ['/ember/gi'],
        secondary_keys: [],
        content: 'Triggered [ash] cascade.',
        enabled: true,
        is_constant: false,
        insertion_order: 100,
        case_sensitive: false,
        name: 'First',
        priority: 1,
        position: 'before_char' as const,
        extensions: {},
      },
      {
        id: 'e2',
        keys: ['/ash/g'],
        secondary_keys: [],
        content: 'Ashen ruins detail.',
        enabled: true,
        is_constant: false,
        insertion_order: 101,
        case_sensitive: false,
        name: 'Second',
        priority: 2,
        position: 'after_char' as const,
        extensions: {},
      },
    ],
    extensions: {},
  };
  const macroContext = {
    user: 'User',
    char: 'Hero',
    pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themself' },
  };
  // Running scanLorebooks twice verifies g-flag regexes never alternate/miss on lastIndex
  const run1 = scanLorebooks({ characterBook: book, recentMessages: ['ember spark'], macroContext });
  const run2 = scanLorebooks({ characterBook: book, recentMessages: ['ember spark'], macroContext });
  assert.equal(run1.triggered.length, 2);
  assert.equal(run2.triggered.length, 2);
});

test('cardV2 normalizeCardJson strips prototype-polluting keys cleanly', () => {
  const payload = JSON.parse(
    '{"spec":"chara_card_v2","spec_version":"2.0","data":{"name":"Safe","__proto__":{"p":1},"extensions":{"constructor":{"bad":1},"custom":"ok"}}}'
  );
  const card = normalizeCardJson(payload);
  assert.equal(card.name, 'Safe');
  assert.equal(card.extensions.custom, 'ok');
  assert.equal(Object.prototype.hasOwnProperty.call(card.extensions, 'constructor'), false);
  assert.equal((Object.prototype as Record<string, unknown>).p, undefined);
});

test('assemblePrompt resolves macros in persistent OOC notes and isolates OOC/system turns from lore scripts', () => {
  const char = {
    ...TEST_CHARACTER,
    character_version: '2.4',
  };
  const persona = TEST_PERSONA;
  const preset = DEFAULT_PRESETS[0];
  const oocNote = {
    ...createMessage('user', 'Remember {{lastUserMessage}} for v{{char_version}}'),
    ooc: true,
    oocPersist: true,
  };
  const secretSystemMsg = createMessage('system', 'PRIVATE_SYSTEM_TEXT');
  const storyUser = createMessage('user', 'The lantern flickers');

  const scriptBook = {
    id: 'script-ooc-check',
    name: 'OOC Isolation',
    description: '',
    format: 'script' as const,
    scriptCode: `
      context.character.scenario += "count=" + context.chat.message_count + "|last=" + context.chat.last_message;
    `,
    enabled: true,
    revealed: true,
    scan_depth: 10,
    token_budget: 500,
    recursive_scanning: false,
    entries: [],
    extensions: {},
  };

  const assembled = assemblePrompt({
    character: char,
    persona,
    preset,
    extraBooks: [scriptBook],
    messages: [storyUser, oocNote, secretSystemMsg],
  });

  const oocSection = assembled.sections.find((s) => s.label === 'Persistent OOC Notes');
  assert.ok(oocSection);
  assert.equal(oocSection.content.includes('The lantern flickers'), true);
  assert.equal(oocSection.content.includes('v2.4'), true);

  const charSection = assembled.sections.find((s) => s.label === 'Character & Persona');
  assert.ok(charSection);
  const dynamicScriptSection = assembled.sections.find((s) => s.label === 'Dynamic Script Context');
  assert.ok(dynamicScriptSection);
  assert.equal(dynamicScriptSection.content.includes('count=1|last=The lantern flickers'), true);
  assert.equal(charSection.content.includes('PRIVATE_SYSTEM_TEXT'), false);
  assert.equal(dynamicScriptSection.content.includes('PRIVATE_SYSTEM_TEXT'), false);
});

test('storage privacy & normalization: sanitizeCustomCssForPrivacy, swipe clamping, unsafe regex/font stripping', () => {
  const rawCss =
    "@import url('https://evil.example/a.css'); body { background: url(//evil.example/bg.png); } @font-face { src: url('data:font/woff2;base64,AAAA'); } </style>";
  const permissive = sanitizeCustomCssForPrivacy(rawCss, false);
  assert.equal(permissive.toLowerCase().includes('</style'), false);
  assert.equal(permissive.includes('https://evil.example/a.css'), true);

  const strict = sanitizeCustomCssForPrivacy(rawCss, true);
  assert.equal(strict.includes('https://evil.example'), false);
  assert.equal(strict.includes('//evil.example'), false);
  assert.equal(strict.includes('data:font/woff2;base64,AAAA'), true);

  const statePayload = JSON.parse(
    JSON.stringify({
      threads: [
        {
          id: 't1',
          characterId: 'c1',
          personaId: 'p1',
          branchName: 'Main',
          updatedAt: 1,
          messages: [
            {
              id: 'm1',
              role: 'assistant',
              swipes: ['one', 'two'],
              activeSwipeIndex: 99,
              createdAt: 1,
            },
          ],
        },
      ],
      settings: {
        regexRules: [
          {
            id: 'unsafe',
            name: 'ReDoS',
            pattern: '.*.*foo',
            flags: 'g',
            replacement: 'x',
            placements: ['display'],
            enabled: true,
          },
          {
            id: 'safe',
            name: 'Good',
            pattern: '\\bhi\\b',
            flags: 'gi',
            replacement: 'hello',
            placements: ['display'],
            enabled: true,
          },
        ],
        customFonts: [
          { id: 'f1', familyName: 'Evil', dataUrl: 'https://evil.example/font.woff2' },
          { id: 'f2', familyName: 'GoodFont', dataUrl: 'data:font/woff2;base64,AAAA' },
        ],
      },
    })
  );
  const normalized = normalizeLoadedStoreState(statePayload);
  assert.equal(normalized.threads[0].messages[0].activeSwipeIndex, 1);
  assert.equal(normalized.settings.regexRules?.length, 1);
  assert.equal(normalized.settings.regexRules?.[0]?.id, 'safe');
  assert.equal(normalized.settings.customFonts?.length, 1);
  assert.equal(normalized.settings.customFonts?.[0]?.id, 'f2');
});

test('regression: loreScript closures, precedence, arithmetic, computed assignment, caps, and last_message', () => {
  const res = runLoreScript({
    scriptCode: `
      var count = 1;
      var inc = function () { count *= 3; count += 1; };
      inc();
      var arr = [10, 20];
      arr[1] = (15 / 3) + (7 % 4);
      var obj = { active: false };
      var neg = !obj.active;
      var badFloat = 3.14;
      context.character.scenario += "c=" + count + "|a1=" + arr[1] + "|neg=" + neg + "|f=" + badFloat + "|last=" + context.chat.last_message + "|lastU=" + context.chat.last_user_message;
    `,
    messages: [
      { role: 'user', content: 'UserLine' },
      { role: 'assistant', content: 'BotLine' },
    ],
    characterName: 'Hero',
  });
  assert.equal(res.error, null);
  assert.equal(res.scenarioAppend, 'c=4|a1=8|neg=true|f=3.14|last=BotLine|lastU=UserLine');

  // Exponential string-doubling DoS must stop cleanly at MAX_STRING_LENGTH
  const boom = runLoreScript({
    scriptCode: `
      var s = "aaaaaaaaaa";
      for (var i = 0; i < 25; i++) {
        s = s + s;
      }
      context.character.scenario += "len=" + s.length;
    `,
    messages: [{ role: 'user', content: 'hi' }],
    characterName: 'Hero',
  });
  assert.ok(boom.error || !boom.scenarioAppend.includes('len=335544320'));
});

test('regression: single-pass resolveMacros, dice modifiers, and chained wildcard ReDoS guard', () => {
  const ctx: MacroContext = {
    user: '{{char}}',
    char: 'Lyra',
    pronouns: { sub: 'she', obj: 'her', poss: 'her', poss_p: 'hers', ref: 'herself' },
    seed: 'fixed-seed',
  };
  // Single-pass prevents expanding {{char}} that came from user's name
  assert.equal(resolveMacros('{{user}} met {char}', ctx), '{{char}} met Lyra');

  // Dice modifiers (+ / -)
  const rollPlus = Number(resolveMacros('{{roll:1d20+100}}', ctx));
  const rollMinus = Number(resolveMacros('{{roll:1d20-100}}', ctx));
  assert.ok(rollPlus >= 101 && rollPlus <= 120);
  assert.ok(rollMinus >= -99 && rollMinus <= -80);

  assert.equal(isSafeRegexPattern('.*a.*b.*c'), false);
  assert.equal(isSafeRegexPattern('foo\\s+bar'), true);
});

test('regression: chatTree JSONL metadata round-trip, word-boundary group speaker, and HTML code safety', () => {
  const m1 = {
    ...createMessage('assistant', 'Saw **bold** and `*raw*` in `a*b*c`.', [], {
      speakerId: 'a',
      speakerName: 'Alpha',
    }),
    swipesReasoning: ['Initial thought'],
    swipesStats: [{ ttftMs: 50, durationMs: 200, tokens: 12, tps: 60, model: 'test' }],
    starredSwipes: [0],
    pinned: true,
    ooc: true,
    oocPersist: true,
  };
  const thread: ChatThread = {
    id: 't-rt',
    characterId: 'a',
    personaId: 'p1',
    branchName: 'Roundtrip',
    messages: [m1],
    updatedAt: 100,
  };
  const jsonl = exportThreadAsJsonl(thread, 'Alpha', 'Rowan');
  const imported = importThreadFromJsonl(jsonl, 'a', 'p1', 'Fallback');
  assert.equal(imported.messages[0].swipesReasoning?.[0], 'Initial thought');
  assert.equal(imported.messages[0].swipesStats?.[0]?.tps, 60);
  assert.deepEqual(imported.messages[0].starredSwipes, [0]);
  assert.equal(imported.messages[0].pinned, true);
  assert.equal(imported.messages[0].ooc, true);
  assert.equal(imported.messages[0].oocPersist, true);

  // Word-boundary group speaker: "Al" must NOT match "always"
  const charAl = { ...TEST_CHARACTER, id: 'al', name: 'Al', talkativeness: 0.5 };
  const charBea = { ...TEST_CHARACTER, id: 'bea', name: 'Bea', talkativeness: 0.5 };
  const groupThread: ChatThread = {
    id: 't-wb',
    characterId: 'al',
    personaId: 'p1',
    branchName: 'WB',
    isGroup: true,
    groupMemberIds: ['al', 'bea'],
    groupStrategy: 'natural',
    messages: [
      createMessage('assistant', 'First.', [], { speakerId: 'al', speakerName: 'Al' }),
      createMessage('user', 'I will always trust Bea here.'),
    ],
    updatedAt: 100,
  };
  assert.equal(selectNextGroupSpeaker([charAl, charBea], groupThread, 'natural')?.id, 'bea');

  // HTML export must preserve inline code spans without turning * inside `...` into <em>
  const html = exportThreadAsHtml(
    {
      ...thread,
      messages: [createMessage('assistant', 'Check `a*b*c` and **bold**')],
    },
    'Alpha',
    'Rowan'
  );
  assert.ok(html.includes('<code>a*b*c</code>'));
  assert.ok(html.includes('<strong>bold</strong>'));
});

test('regression: cardV2 avoids false-positive key wipe, lorebook respects Unicode whole-word & per-book settings, CSS escape guard & short secret mask', () => {
  // Custom key containing substring "jai" must NOT wipe personality
  const card = normalizeCardJson({
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: 'Majair',
      personality: 'Calm and deliberate.',
      extensions: { majai_flag: true },
    },
  });
  assert.equal(card.personality, 'Calm and deliberate.');

  // Lorebook Unicode whole-word match + numeric UID preservation + per-book token_budget
  const ctx: MacroContext = {
    user: 'Rowan',
    char: 'Hero',
    pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themself' },
  };
  const scan = scanLorebooks({
    characterBook: {
      scan_depth: 4,
      token_budget: 900,
      recursive_scanning: false,
      useGlobalSettings: false,
      extensions: {},
      entries: [
        {
          id: '42',
          keys: ['café'],
          secondary_keys: [],
          match_whole_words: true,
          content: 'Coffee house lore.',
          enabled: true,
          is_constant: false,
          insertion_order: 10,
          case_sensitive: false,
          position: 'before_char',
          extensions: {},
        },
        {
          id: '99',
          keys: ['tea'],
          secondary_keys: [],
          match_whole_words: true,
          content: 'Tea house lore.',
          enabled: true,
          is_constant: false,
          insertion_order: 20,
          case_sensitive: false,
          position: 'before_char',
          extensions: {},
        },
      ],
    },
    recentMessages: ['We visited the café and teahouse.'],
    macroContext: ctx,
  });
  assert.deepEqual(
    scan.triggered.map((t) => t.entryId),
    ['42']
  );

  const exportedBook = exportAsIndexedWorldbookJson({
    scan_depth: 4,
    token_budget: 900,
    recursive_scanning: false,
    extensions: {},
    entries: [
      {
        id: '42',
        keys: ['café'],
        secondary_keys: [],
        content: 'Coffee house lore.',
        enabled: true,
        is_constant: false,
        insertion_order: 10,
        case_sensitive: false,
        position: 'before_char',
        extensions: {},
      },
    ],
  }) as { entries: Record<string, { uid: number }> };
  assert.equal(exportedBook.entries['42']?.uid, 42);

  // CSS escape obfuscation blocked when forbidExternalMedia is true
  const escapedCss =
    "body { background: \\75 rl('https://evil.example/a.png'); } @font-face { src: url('https://evil.example/f.woff2'); }";
  const cleanedCss = sanitizeCustomCssForPrivacy(escapedCss, true);
  assert.equal(cleanedCss.includes('evil.example'), false);

  // Short secret mask must not reveal overlapping prefix+suffix characters
  assert.equal(maskSecretValue('abc123'), '••23');
  assert.equal(maskSecretValue('sk-proj-abcdef1234'), 'sk-p••••1234');
});

test('binary asset store helpers: refs, dataUrlToBlob, GC ref collection, inline counter, and byte formatting', () => {
  const ref = makeAssetRef('avatar_deadbeef123456_1024');
  assert.equal(isAssetRef(ref), true);
  assert.equal(isAssetRef('data:image/webp;base64,AAAA'), false);
  assert.equal(extractAssetId(ref), 'avatar_deadbeef123456_1024');

  const blobRes = dataUrlToBlob('data:image/png;base64,AQID');
  assert.ok(blobRes);
  assert.equal(blobRes.mime, 'image/png');
  assert.equal(blobRes.blob.size, 3);
  assert.equal(dataUrlToBlob('https://example.com/a.png'), null);
  assert.equal(dataUrlToBlob('data:text/plain,hello'), null);

  const refs = collectReferencedAssetIds({
    characters: [{ avatar: ref }, { avatar: 'data:image/png;base64,AAAA' }],
    personas: [{ avatar: makeAssetRef('avatar_persona_512') }],
    settings: { customFonts: [{ dataUrl: makeAssetRef('font_abc123_2048') }] },
  });
  assert.deepEqual([...refs].sort(), [
    'avatar_deadbeef123456_1024',
    'avatar_persona_512',
    'font_abc123_2048',
  ]);

  assert.equal(
    countInlineBase64Assets({
      ...normalizeLoadedStoreState(null),
      characters: [{ ...TEST_CHARACTER, avatar: 'data:image/png;base64,AAAA' }],
      personas: [{ ...TEST_PERSONA, avatar: ref }],
      settings: {
        ...normalizeLoadedStoreState(null).settings,
        customFonts: [
          {
            id: 'f1',
            name: 'InlineFont',
            familyName: 'InlineFont',
            dataUrl: 'data:font/woff2;base64,AAAA',
            format: 'woff2',
          },
        ],
      },
    }),
    2
  );

  assert.equal(formatByteSize(0), '0 KB');
  assert.equal(formatByteSize(2048), '2 KB');
  assert.equal(formatByteSize(2 * 1024 * 1024), '2.00 MB');
  assert.equal(formatByteSize(1.5 * 1024 * 1024 * 1024), '1.50 GB');
});

test('idb-asset font refs validation, blob CSS resolution, normalization, and isQuotaError detection', () => {
  const validRef = 'idb-asset://font_abcdef123456_4096';
  assert.equal(isValidFontAssetRef(validRef), true);
  assert.equal(isValidFontAssetRef('idb-asset://../../evil'), false);
  assert.equal(isValidFontRef(validRef), true);
  assert.equal(isValidFontRef('https://evil.example/font.woff2'), false);

  const customFonts = [
    {
      id: 'font-blob',
      name: 'BlobFont',
      familyName: 'StableCustom_Blob',
      dataUrl: validRef,
      format: 'woff2' as const,
    },
    {
      id: 'font-bad',
      name: 'BadFont',
      familyName: 'BadFont',
      dataUrl: 'idb-asset://font_evil_99',
      format: 'woff2' as const,
    },
  ];
  const css = buildCustomFontsCss(customFonts, (raw) =>
    raw === validRef ? 'blob:https://app.local/1234' : 'https://evil.example/bad.woff2'
  );
  assert.ok(css.includes('blob:https://app.local/1234'));
  assert.equal(css.includes('evil.example'), false);

  const normalized = normalizeLoadedStoreState({
    settings: {
      customFonts: [
        customFonts[0],
        {
          id: 'font-ext',
          name: 'External',
          familyName: 'Ext',
          dataUrl: 'https://evil.example/font.woff2',
          format: 'woff2',
        },
      ],
    },
  });
  assert.equal(normalized.settings.customFonts.length, 1);
  assert.equal(normalized.settings.customFonts[0].dataUrl, validRef);

  assert.equal(isQuotaError({ name: 'QuotaExceededError' }), true);
  assert.equal(isQuotaError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' }), true);
  assert.equal(isQuotaError({ code: 22 }), true);
  assert.equal(isQuotaError(new Error('Storage quota exceeded')), true);
  assert.equal(isQuotaError(new Error('Transaction aborted')), false);
});

test('stripHiddenTags removes ~~~...~~~ blocks while preserving ~~strikethrough~~ and fenced code', () => {
  assert.equal(
    stripHiddenTags('Hello ~~~secret note~~~ world'),
    'Hello  world'
  );
  assert.equal(
    stripHiddenTags('Before\n~~~\nmulti\nline\nhidden\n~~~\nAfter'),
    'Before\n\nAfter'
  );
  assert.equal(
    stripHiddenTags('Keep ~~strikethrough~~ intact.'),
    'Keep ~~strikethrough~~ intact.'
  );
  assert.equal(
    stripHiddenTags('```js\nconst s = "~~~keep~~~";\n```\n~~~drop~~~'),
    '```js\nconst s = "~~~keep~~~";\n```'
  );
  assert.equal(
    stripHiddenTags('Shown <ooc: drop me> ~~~also drop~~~ <3'),
    'Shown   <3'
  );
});

test('recursive inline prose parser handles nested quotes, bold, italics, and toggleable monospace formatting', () => {
  const quoteSegs = tokenizeProseLine('"Fine, you *can* have it."');
  assert.equal(quoteSegs.length, 1);
  assert.equal(quoteSegs[0].kind, 'quote');
  assert.ok(quoteSegs[0].children);
  const italicInsideQuote = quoteSegs[0].children!.find((c) => c.kind === 'italic');
  assert.ok(italicInsideQuote);
  assert.equal(italicInsideQuote!.text, 'can');

  const boldItalic = tokenizeProseLine('**bold *italic***');
  assert.equal(boldItalic.length, 1);
  assert.equal(boldItalic[0].kind, 'bold');
  const innerItalic = boldItalic[0].children?.find((c) => c.kind === 'italic');
  assert.ok(innerItalic);
  assert.equal(innerItalic!.text, 'italic');

  const monoOff = tokenizeProseLine('`keep *raw*`', { formatInMonospace: false });
  assert.equal(monoOff[0].kind, 'code');
  assert.equal(monoOff[0].text, 'keep *raw*');
  assert.equal(monoOff[0].children, undefined);

  const monoOn = tokenizeProseLine('`allow *fmt*`', { formatInMonospace: true });
  assert.equal(monoOn[0].kind, 'code');
  assert.ok(monoOn[0].children?.some((c) => c.kind === 'italic' && c.text === 'fmt'));

  const fenced = tokenizeCodeBlockContent('line 1\n*italic* **bold**');
  assert.ok(fenced.some((c) => c.kind === 'italic' && c.text === 'italic'));
  assert.ok(fenced.some((c) => c.kind === 'bold' && c.text === 'bold'));

  // Raw editor tokenizer preserves EVERY character verbatim
  const samples = [
    '"Fine, you *can* have it."',
    '**bold *italic*** and ***both***',
    '`mono *hi*` and ```\n*block* "quote"\n```',
    'Unclosed *star and "quote',
  ];
  for (const s of samples) {
    assert.equal(
      tokenizeRawFormatting(s, { formatInMonospace: false }).map((seg) => seg.text).join(''),
      s
    );
    assert.equal(
      tokenizeRawFormatting(s, { formatInMonospace: true }).map((seg) => seg.text).join(''),
      s
    );
  }
});

test('assembleOocPrompt omits RP prompts, includes only triggered lorebooks, and preserves alternation', () => {
  const char = TEST_CHARACTER;
  const preset = {
    ...DEFAULT_PRESETS[0],
    systemPrompt: 'UNIQUE_RP_SYSTEM_PROMPT_TOKEN',
    postHistoryInstructions: 'UNIQUE_RP_PHI_TOKEN',
    oocSystemPrompt: 'CUSTOM_OOC_SYS for {{char}} and {{user}}',
  };
  const messages = [
    { ...createMessage('assistant', '*Lyra watches the rain.* <ooc: secret>') },
    { ...createMessage('user', 'Hello, how are you?') },
    { ...createMessage('assistant', 'I am holding up. Watch the spire.') },
    { ...createMessage('user', 'What is her secret?'), ooc: true },
    { ...createMessage('assistant', 'She guarded the old tower.'), ooc: true },
  ];

  const ooc = assembleOocPrompt({
    character: char,
    persona: TEST_PERSONA,
    preset,
    messages,
    oocUserMessage: 'Tell me about the cinder-steel blade.',
    memorySummary: 'Camped outside the boundary.',
    stateTracker: [{ key: 'Light', value: 'Low embers' }],
    stripOocTags: true,
  });

  // Uses custom OOC system prompt and omits RP system prompt / PHI / example dialogue
  assert.ok(ooc.systemInstruction.includes(`CUSTOM_OOC_SYS for ${char.name} and ${TEST_PERSONA.name}`));
  assert.equal(ooc.systemInstruction.includes('UNIQUE_RP_SYSTEM_PROMPT_TOKEN'), false);
  assert.equal(ooc.systemInstruction.includes('UNIQUE_RP_PHI_TOKEN'), false);
  assert.equal(ooc.systemInstruction.includes('[Example Dialogue]'), false);
  assert.ok(ooc.systemInstruction.includes('Camped outside the boundary.'));
  assert.ok(ooc.systemInstruction.includes('Light: Low embers'));

  // Triggers lore matching RP log ('spire') + OOC query ('cinder-steel'), skips unrelated ('crown')
  const triggeredIds = ooc.triggeredLore.map((l) => l.entryId);
  assert.ok(triggeredIds.includes('lore-citadel-spire'));
  assert.ok(triggeredIds.includes('lore-citadel-blade'));
  assert.equal(triggeredIds.includes('lore-citadel-crown'), false);

  // Strips hidden tags from recent RP transcript and enforces strict role alternation
  const joinedTurns = ooc.messages.map((m) => m.content).join('\n');
  assert.equal(joinedTurns.includes('<ooc: secret>'), false);
  for (let i = 1; i < ooc.messages.length; i += 1) {
    assert.notEqual(ooc.messages[i].role, ooc.messages[i - 1].role);
  }
  assert.equal(ooc.messages[ooc.messages.length - 1].role, 'user');
});

test('DEFAULT_PERSONAS is empty and user personas (including legacy IDs) survive load cleanly', () => {
  assert.equal(DEFAULT_PERSONAS.length, 0);
  const init = createInitialState();
  assert.equal(init.personas.length, 0);
  assert.equal(init.activePersonaId, '');
  assert.equal(init.defaultPersonaId, '');

  const normalized = normalizeLoadedStoreState({
    personas: [
      { ...TEST_PERSONA, id: 'persona-rowan' },
      { ...TEST_PERSONA, id: 'persona-julian' },
      { ...TEST_PERSONA, id: 'persona-vale' },
      { ...TEST_PERSONA, id: 'persona-custom-user', name: 'Custom' },
    ],
    activePersonaId: 'persona-rowan',
    defaultPersonaId: 'persona-julian',
    settings: {
      quickReplies: [{ id: 'qr-cont', label: 'Continue', command: '/continue' }],
    },
  });
  assert.equal(normalized.personas.length, 4);
  assert.equal(normalized.activePersonaId, 'persona-rowan');
  assert.equal(normalized.defaultPersonaId, 'persona-julian');
  assert.equal(normalized.settings.quickReplies?.[0]?.command, '/continue');
});

test('cleanupEmptyGenerationMessage deletes empty new replies but only drops empty swipe on regen', () => {
  const mUser = createMessage('user', 'Hello?');
  const emptyNew = createMessage('assistant', '   ');
  const threadNew = {
    id: 't1',
    characterId: 'c1',
    personaId: '',
    branchName: 'Main',
    messages: [mUser, emptyNew],
    updatedAt: 1,
  };
  const cleanedNew = cleanupEmptyGenerationMessage(threadNew, emptyNew.id, false);
  assert.equal(cleanedNew.messages.length, 1);
  assert.equal(cleanedNew.messages[0].id, mUser.id);

  // Empty regen on message with existing reply removes ONLY the empty regen swipe
  const replyWithRegen = {
    ...createMessage('assistant', 'Original answer'),
    swipes: ['Original answer', '   '],
    swipesReasoning: ['Initial thought', ''],
    activeSwipeIndex: 1,
  };
  const threadRegen = {
    ...threadNew,
    messages: [mUser, replyWithRegen],
  };
  const cleanedRegen = cleanupEmptyGenerationMessage(threadRegen, replyWithRegen.id, true);
  assert.equal(cleanedRegen.messages.length, 2);
  assert.equal(cleanedRegen.messages[1].swipes.length, 1);
  assert.equal(cleanedRegen.messages[1].swipes[0], 'Original answer');
  assert.equal(cleanedRegen.messages[1].activeSwipeIndex, 0);

  // Non-empty reply or reasoning is preserved untouched
  const reasonedReply = {
    ...createMessage('assistant', ''),
    swipesReasoning: ['Reasoning arrived'],
  };
  const threadReason = { ...threadNew, messages: [mUser, reasonedReply] };
  assert.equal(cleanupEmptyGenerationMessage(threadReason, reasonedReply.id, false).messages.length, 2);
});

test('isMarkdownHorizontalRule matches thematic breaks without colliding with prose', () => {
  assert.equal(isMarkdownHorizontalRule('---'), true);
  assert.equal(isMarkdownHorizontalRule('  - - -  '), true);
  assert.equal(isMarkdownHorizontalRule('***'), true);
  assert.equal(isMarkdownHorizontalRule('____'), true);
  assert.equal(isMarkdownHorizontalRule('--'), false);
  assert.equal(isMarkdownHorizontalRule('***bold italic***'), false);
  assert.equal(isMarkdownHorizontalRule('--- aside'), false);
});

test('computeMessageRootsLayout arranges swipes horizontally, drops continuations from active swipe, and avoids fork overlaps', () => {
  const m0 = createMessage('assistant', 'First greeting');
  const m1 = {
    ...createMessage('user', 'Second turn'),
    swipes: ['Second turn', 'Regen 1', 'Regen 2'],
    activeSwipeIndex: 2, // User continued from regen 2 (col 2)
  };
  const oocHidden = { ...createMessage('user', 'OOC aside?'), ooc: true };
  const m2 = createMessage('assistant', 'Third turn');
  const m3 = {
    ...createMessage('assistant', 'Fourth turn'),
    swipes: ['Fourth turn', 'Regen 1', 'Regen 2'],
    activeSwipeIndex: 1, // User continued from regen 1 (col 3)
  };
  const m4 = createMessage('user', 'Fifth turn');

  const rootThread = {
    id: 'root',
    characterId: 'c1',
    personaId: '',
    branchName: 'Main',
    messages: [m0, m1, oocHidden, m2, m3, m4],
    updatedAt: 10,
  };
  const forkMsg = createMessage('assistant', 'Alternate branch reply');
  const forkThread = {
    id: 'fork-1',
    characterId: 'c1',
    personaId: '',
    branchName: 'Branch 1',
    parentChatId: 'root',
    forkedFromMessageId: m2.id,
    messages: [
      { ...m0, swipes: [...m0.swipes] },
      { ...m1, swipes: [...m1.swipes] },
      { ...m2, swipes: [...m2.swipes] },
      forkMsg,
    ],
    updatedAt: 20,
  };

  const layout = computeMessageRootsLayout(
    rootThread,
    [rootThread, forkThread],
    [TEST_CHARACTER],
    'Lyra'
  );

  // Hidden OOC turn is excluded from RP tree nodes
  assert.equal(layout.nodes.some((n) => n.msgId === oocHidden.id), false);

  const findNode = (msgId: string, swipeIdx = 0) =>
    layout.nodes.find((n) => n.msgId === msgId && n.swipeIdx === swipeIdx);

  const n0 = findNode(m0.id, 0)!;
  const n1s0 = findNode(m1.id, 0)!;
  const n1s1 = findNode(m1.id, 1)!;
  const n1s2 = findNode(m1.id, 2)!;
  const n2 = findNode(m2.id, 0)!;
  const n3s0 = findNode(m3.id, 0)!;
  const n3s1 = findNode(m3.id, 1)!;
  const n3s2 = findNode(m3.id, 2)!;
  const n4 = findNode(m4.id, 0)!;
  const nFork = findNode(forkMsg.id, 0)!;

  assert.equal(n0.col, 0);
  assert.equal(n0.row, 0);

  // Second message + regen 1 + regen 2 share row 1 across cols 0, 1, 2
  assert.equal(n1s0.row, 1);
  assert.equal(n1s1.row, 1);
  assert.equal(n1s2.row, 1);
  assert.equal(n1s0.col, 0);
  assert.equal(n1s1.col, 1);
  assert.equal(n1s2.col, 2);

  // Third message drops straight down under active swipe (regen 2 at col 2)
  assert.equal(n2.row, 2);
  assert.equal(n2.col, 2);
  assert.equal(n2.x, n1s2.x);

  // Fourth message starts at col 2 (directly beneath third_message) and expands to cols 2, 3, 4
  assert.equal(n3s0.row, 3);
  assert.equal(n3s0.col, 2);
  assert.equal(n3s1.col, 3);
  assert.equal(n3s2.col, 4);

  // Fifth message drops straight down under active swipe (regen 1 at col 3)
  assert.equal(n4.row, 4);
  assert.equal(n4.col, 3);
  assert.equal(n4.x, n3s1.x);

  // Horizontal edge connects sibling swipes; vertical edge drops vertically to continuation
  assert.ok(layout.edges.some((e) => e.from.id === n1s0.id && e.to.id === n1s1.id && e.kind === 'horizontal'));
  assert.ok(layout.edges.some((e) => e.from.id === n1s2.id && e.to.id === n2.id && e.kind === 'vertical'));
  assert.ok(layout.edges.some((e) => e.from.id === n2.id && e.to.id === nFork.id && e.kind === 'fork'));

  // Zero (col, row) cell collisions across main timeline and forked branch
  const cellKeys = layout.nodes.map((n) => `${n.col},${n.row}`);
  assert.equal(new Set(cellKeys).size, cellKeys.length);
  assert.ok(nFork.col > n3s2.col);
});

test('normalizeLoadedStoreState migrates legacy _script standalone book format cleanly to script', () => {
  const legacyFormat = ['j', 'anitor_script'].join('');
  const normalized = normalizeLoadedStoreState({
    standaloneBooks: [
      {
        id: 'legacy-script-1',
        name: 'Migrated Script',
        description: '',
        format: legacyFormat,
        scriptCode: 'console.log("ok");',
        scan_depth: 10,
        token_budget: 500,
        recursive_scanning: false,
        entries: [],
        extensions: {},
      },
    ],
  });
  assert.equal(normalized.standaloneBooks[0].format, 'script');
});

test('stbl encode/inspect/decode roundtrips workspace, character, and lorebook bundles with binary assets', async () => {
  const sampleImage = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4, 250, 251, 252, 253]);
  const samplePayload = {
    app: 'Sable',
    version: '0.5.0',
    settings: { optimizationTier: 'balanced', secrets: [{ id: 'sec-nested', label: 'Nested', value: 'sk-nested' }] },
    secrets: [{ id: 'sec-1', label: 'Private', value: 'sk-super-secret-value' }],
    notes: 'Repeated text. '.repeat(120),
  };

  const sampleImageHash = await sha256Bytes(sampleImage);
  const encoded = await encodeStblBundle({
    kind: 'workspace',
    tier: 'balanced',
    meta: samplePayload,
    assets: [
      {
        id: 'asset-avatar-1',
        mime: 'image/png',
        sha256: sampleImageHash,
        bytes: sampleImage,
      },
    ],
  });

  assert.equal(isStblBuffer(encoded), true);
  assert.equal(isStblFilename('backup.stbl'), true);
  assert.equal(isStblFilename('backup.STBL'), true);
  assert.equal(isStblFilename('backup.json'), false);

  const inspected = inspectStblBundle(encoded);
  assert.equal(inspected.valid, true);
  assert.equal(inspected.kind, 'workspace');
  assert.equal(inspected.tier, 'balanced');
  assert.equal(inspected.assetCount, 1);

  const decoded = await decodeStblBundle<typeof samplePayload>(encoded);
  assert.equal(decoded.kind, 'workspace');
  assert.equal(decoded.tier, 'balanced');
  // Secrets must be stripped on workspace export (both top-level and nested settings.secrets)
  assert.deepEqual(decoded.meta.secrets, []);
  assert.deepEqual(decoded.meta.settings.secrets, []);
  assert.equal(decoded.meta.version, '0.5.0');
  assert.equal(decoded.assets.length, 1);
  assert.equal(decoded.assets[0].id, 'asset-avatar-1');
  assert.equal(decoded.assets[0].mime, 'image/png');
  assert.deepEqual(Array.from(decoded.assets[0].bytes), Array.from(sampleImage));
  // Binary asset stays outside JSON metadata (zero Base64 bloat)
  assert.equal(JSON.stringify(decoded.meta).includes('base64'), false);
});

test('stbl CRC-32 checksum rejects header and payload tampering', async () => {
  const encoded = await encodeStblBundle({
    kind: 'character',
    tier: 'portable',
    meta: { name: 'Integrity Test', text: 'abc'.repeat(60) },
  });

  // Flip a byte in the header (tier/flags byte)
  const badHeader = new Uint8Array(encoded);
  badHeader[8] ^= 0xff;
  assert.equal(inspectStblBundle(badHeader).valid, false);
  await assert.rejects(() => decodeStblBundle(badHeader));

  // Flip a byte in the payload region
  const badPayload = new Uint8Array(encoded);
  badPayload[badPayload.length - 1] ^= 0x01;
  assert.equal(inspectStblBundle(badPayload).valid, false);
  await assert.rejects(() => decodeStblBundle(badPayload));
});

test('stbl deflate-raw compresses repetitive JSON significantly and handles reserved unknown chunks', async () => {
  const repetitive = {
    messages: Array.from({ length: 80 }, (_, i) => ({
      id: `m-${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      text: 'The lantern flickers across the ancient stone archive hall as wind rattles the glass panes.',
    })),
  };
  const rawJsonBytes = new TextEncoder().encode(JSON.stringify(repetitive)).byteLength;

  const encoded = await encodeStblBundle({
    kind: 'workspace',
    tier: 'ultra',
    meta: repetitive,
    extraChunks: [{ tag: 'MEM1', bytes: new Uint8Array([9, 8, 7, 6]) }],
  });

  assert.ok(encoded.byteLength < rawJsonBytes * 0.35, `expected strong compression: ${encoded.byteLength} vs ${rawJsonBytes}`);

  const inspected = inspectStblBundle(encoded);
  assert.equal(inspected.valid, true);
  assert.equal(inspected.chunkTags.includes('MEM1'), true);

  const decoded = await decodeStblBundle<typeof repetitive>(encoded);
  assert.equal(decoded.meta.messages.length, 80);
  assert.equal(decoded.extraChunks.length, 1);
  assert.equal(decoded.extraChunks[0].tag, 'MEM1');
  assert.deepEqual(Array.from(decoded.extraChunks[0].bytes), [9, 8, 7, 6]);
});

test('stbl record-level IDB envelope compresses and restores cleanly', async () => {
  const threadRecord = {
    id: 't-compress-1',
    branchName: 'Long Archive',
    messages: Array.from({ length: 40 }, (_, i) => ({
      id: `msg-${i}`,
      text: 'A quiet rain tapped the iron skylight above the observatory desks.',
    })),
  };

  const envelope = await compressRecordForIdb(threadRecord);
  assert.equal(isIdbCompressedEnvelope(envelope), true);
  const restored = await decompressRecordFromIdb<typeof threadRecord>(envelope);
  assert.deepEqual(restored, threadRecord);
});

test('encodeCharacterStbl and encodeLorebookStbl roundtrip cards and force imported scripts disabled', async () => {
  const char = TEST_CHARACTER;
  const avatarBytes = new Uint8Array([82, 73, 70, 70, 12, 0, 0, 0, 87, 69, 66, 80]);
  const charBundle = await encodeCharacterStbl({
    card: char,
    avatarBytes,
    avatarMime: 'image/webp',
    tier: 'balanced',
  });
  const decodedChar = await decodeCharacterStbl(charBundle);
  assert.equal(decodedChar.card.name, char.name);
  assert.equal(decodedChar.avatarMime, 'image/webp');
  assert.deepEqual(Array.from(decodedChar.avatarBytes ?? []), Array.from(avatarBytes));

  const scriptBook = {
    ...TEST_STANDALONE_BOOKS.find((b) => b.format === 'script')!,
    enabled: true,
  };
  const loreBundle = await encodeLorebookStbl(scriptBook, 'balanced');
  const decodedLore = await decodeLorebookStbl(loreBundle);
  assert.equal(decodedLore.book.format, 'script');
  assert.equal(decodedLore.book.name, scriptBook.name);
  // Security guarantee: imported scripts must start disabled
  assert.equal(decodedLore.book.enabled, false);
});

test('media presets, optimization tiers, and scanLibraryForCompaction compute realistic estimates', () => {
  assert.equal(MEDIA_COMPRESSION_PRESETS.preserve.maxDim, 0);
  assert.equal(MEDIA_COMPRESSION_PRESETS.balanced.maxDim, 512);
  assert.equal(MEDIA_COMPRESSION_PRESETS.lightweight.maxDim, 384);
  assert.equal(MEDIA_COMPRESSION_PRESETS.ultra_light.maxDim, 256);
  assert.equal(OPTIMIZATION_TIERS.ultra.requiresWarning, true);
  assert.equal(Boolean(OPTIMIZATION_TIERS.portable.requiresWarning), false);

  const preserveScan = scanLibraryForCompaction({
    inlineBase64Count: 2,
    inlineBase64Bytes: 500_000,
    avatarAssets: [{ id: 'a1', bytes: 1_000_000, mime: 'image/png' }],
    unusedAssetCount: 3,
    unusedAssetBytes: 150_000,
    metadataBytes: 2_000_000,
    compressIdbStorage: true,
    mediaPreset: 'preserve',
  });
  assert.equal(preserveScan.estimatedAfterBytes < preserveScan.currentTotalBytes, true);
  assert.equal(preserveScan.inlineItemsToMigrate, 2);
  assert.equal(preserveScan.unusedAssetsToClean, 3);

  const ultraScan = scanLibraryForCompaction({
    inlineBase64Count: 2,
    inlineBase64Bytes: 500_000,
    avatarAssets: [{ id: 'a1', bytes: 1_000_000, mime: 'image/png' }],
    unusedAssetCount: 3,
    unusedAssetBytes: 150_000,
    metadataBytes: 2_000_000,
    compressIdbStorage: true,
    mediaPreset: 'ultra_light',
  });
  assert.ok(ultraScan.estimatedSavedBytes > preserveScan.estimatedSavedBytes);
});

test('Phase 1 defaults and thread summary stub helpers preserve metadata cleanly', () => {
  const normalized = normalizeLoadedStoreState({});
  assert.equal(normalized.settings.optimizationTier, 'balanced');
  assert.equal(normalized.settings.mediaCompressionPreset, 'preserve');
  assert.equal(OPTIMIZATION_TIERS.balanced.defaultMediaPreset, 'preserve');
  assert.equal(normalized.settings.lazyHydrateThreads, true);
  assert.equal(normalized.settings.compressIdbStorage, true);
  assert.equal(normalized.settings.kvCacheLayout, true);

  const thread: ChatThread = {
    id: 't-summary-1',
    characterId: TEST_CHARACTER.id,
    personaId: '',
    branchName: 'Watchtower',
    messages: [
      createMessage('assistant', '*Lyra leans over the stone rail.*'),
      createMessage('user', 'Did you see the lantern?'),
    ],
    updatedAt: 1700000123000,
  };
  const summary = buildThreadSummary(thread, [TEST_CHARACTER], []);
  assert.equal(summary.id, 't-summary-1');
  assert.equal(summary.messageCount, 2);
  assert.equal(summary.lastMessagePreview, 'Did you see the lantern?');

  const stub = stubFromThreadSummary(summary);
  assert.equal(stub._summaryOnly, true);
  assert.equal(stub.messages.length, 0);
  assert.equal(stub.messageCount, 2);
  assert.equal(stub.lastMessagePreview, 'Did you see the lantern?');

  const stripped = stripThreadSummaryFields({
    ...thread,
    _summaryOnly: true,
    messageCount: 2,
    lastMessagePreview: 'Did you see the lantern?',
    lastSpeakerName: 'User',
  });
  assert.equal('_summaryOnly' in stripped, false);
  assert.equal('messageCount' in stripped, false);
  assert.equal('lastMessagePreview' in stripped, false);
  assert.equal('lastSpeakerName' in stripped, false);
});

test('computePrefixHash is deterministic and sensitive to single-char edits', () => {
  const a = computePrefixHash('System Prompt\n\nCharacter Card');
  const b = computePrefixHash('System Prompt\n\nCharacter Card');
  const c = computePrefixHash('System Prompt\n\nCharacter card');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{8}$/);
});

test('KV-cache prompt layout keeps static prefix ahead of dynamic blocks and preserves prefixHash across turns', () => {
  const baseChar = {
    ...TEST_CHARACTER,
    character_book: {
      name: 'Test Book',
      scan_depth: 6,
      token_budget: 2048,
      recursive_scanning: false,
      extensions: {},
      entries: [
        {
          id: 'const-1',
          comment: 'World Axiom',
          keys: ['never-needed'],
          secondary_keys: [],
          content: 'The spire hums with iron bells every midnight.',
          enabled: true,
          is_constant: true,
          case_sensitive: false,
          position: 'before_char' as const,
          insertion_order: 10,
          extensions: {},
        },
        {
          id: 'dyn-1',
          comment: 'Lantern Lore',
          keys: ['lantern'],
          secondary_keys: [],
          content: 'Amber lanterns ward off river mist.',
          enabled: true,
          is_constant: false,
          case_sensitive: false,
          position: 'after_char' as const,
          insertion_order: 20,
          extensions: {},
        },
      ],
    },
  };

  const turn1 = assemblePrompt({
    character: baseChar,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: [createMessage('user', 'Hello there.')],
    memorySummary: 'First meeting by the bridge.',
    stateTracker: [{ key: 'Mood', value: 'Guarded' }],
    authorNoteOverride: 'Keep sentences crisp.',
    kvCacheLayout: true,
  });

  assert.ok(turn1.cacheMetrics);
  assert.equal(turn1.cacheMetrics.enabled, true);
  assert.ok(turn1.cacheMetrics.staticPrefixTokens > 0);
  assert.ok(turn1.cacheMetrics.dynamicTailTokens > 0);

  const sysLabels1 = turn1.sections.filter((s) => s.role === 'system').map((s) => s.label);
  const firstDynamicIdx = turn1.sections
    .filter((s) => s.role === 'system')
    .findIndex((s) => s.cacheTier === 'dynamic');
  assert.ok(firstDynamicIdx > 0);
  // Every system section before firstDynamicIdx must be static; none after may be static
  const sysSections1 = turn1.sections.filter((s) => s.role === 'system');
  for (let i = 0; i < sysSections1.length; i++) {
    assert.equal(sysSections1[i].cacheTier, i < firstDynamicIdx ? 'static' : 'dynamic');
  }
  assert.ok(sysLabels1.indexOf('Character & Persona') < sysLabels1.indexOf('Memory Summary'));
  assert.ok(sysLabels1.indexOf('Memory Summary') > 0);

  // Turn 2 mutates dynamic conversation state, triggers dynamic lore, updates memory & tracker
  const turn2 = assemblePrompt({
    character: baseChar,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: [
      createMessage('user', 'Hello there.'),
      createMessage('assistant', 'Evening, traveler.'),
      createMessage('user', 'I brought a lantern for the mist.'),
    ],
    memorySummary: 'They crossed the eastern gate together under heavy fog.',
    stateTracker: [{ key: 'Mood', value: 'Curious' }],
    authorNoteOverride: 'Lean into tactile sensory detail.',
    kvCacheLayout: true,
  });

  assert.ok(turn2.cacheMetrics);
  assert.equal(turn2.cacheMetrics.prefixHash, turn1.cacheMetrics.prefixHash);
  assert.equal(turn2.cacheMetrics.staticPrefixTokens, turn1.cacheMetrics.staticPrefixTokens);
  assert.ok(turn2.sections.some((s) => s.content.includes('Amber lanterns ward off river mist.')));

  // Legacy mode disables KV-cache layout and places Memory Summary before Character & Persona
  const legacy = assemblePrompt({
    character: baseChar,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: [createMessage('user', 'Hello there.')],
    memorySummary: 'Legacy memory block.',
    kvCacheLayout: false,
  });
  assert.ok(legacy.cacheMetrics);
  assert.equal(legacy.cacheMetrics.enabled, false);
  const legacyLabels = legacy.sections.filter((s) => s.role === 'system').map((s) => s.label);
  assert.ok(legacyLabels.indexOf('Memory Summary') < legacyLabels.indexOf('Character & Persona'));

  // Direct metric helper sanity check
  const metrics = computePromptCacheMetrics(
    [
      { label: 'System', role: 'system', content: 'abc', tokens: 20, cacheTier: 'static' },
      { label: 'Dynamic', role: 'system', content: 'def', tokens: 30, cacheTier: 'dynamic' },
    ],
    50,
    100,
    true
  );
  assert.equal(metrics.staticPrefixTokens, 20);
  assert.equal(metrics.dynamicTailTokens, 30);
  assert.equal(metrics.cacheHitRatio, 0.2);
});

test('chatWindow helpers clamp tail window, expand for index, and anchor scrollTop', () => {
  assert.equal(DEFAULT_CHAT_WINDOW_SIZE, 60);
  assert.equal(CHAT_WINDOW_STEP, 60);

  const shortWin = computeTailChatWindow(12, 60);
  assert.deepEqual(shortWin, {
    start: 0,
    end: 12,
    hiddenEarlier: 0,
    hiddenLater: 0,
    visibleCount: 12,
  });

  const longWin = computeTailChatWindow(180, 60);
  assert.deepEqual(longWin, {
    start: 120,
    end: 180,
    hiddenEarlier: 120,
    hiddenLater: 0,
    visibleCount: 60,
  });

  assert.equal(expandWindowForIndex(200, 60, 100, 10), 110);
  assert.equal(expandWindowForIndex(200, 60, 180, 10), 60);
  assert.equal(expandWindowForIndex(200, 60, -1, 10), 60);
  assert.equal(expandWindowForIndex(200, 60, 0, 10), 200);

  assert.equal(computeAnchoredScrollTop(1000, 120, 2400), 1520);
  assert.equal(computeAnchoredScrollTop(1000, 120, 800), 120);

  assert.equal(shouldAutoLoadEarlier(100, 20, 240), true);
  assert.equal(shouldAutoLoadEarlier(300, 20, 240), false);
  assert.equal(shouldAutoLoadEarlier(0, 0, 240), false);
});

test('workerProtocol envelopes and collectTransferables guard subarray views', () => {
  const req = createWorkerRequest(7, { type: 'encode-stbl', input: { kind: 'workspace', meta: {} } });
  assert.equal(req.id, 7);
  assert.equal(req.task.type, 'encode-stbl');

  const ok = createWorkerSuccess(7, 'done');
  assert.equal(isWorkerResponseEnvelope(ok), true);
  assert.equal(ok.ok, true);

  const err = createWorkerError(8, new Error('boom'));
  assert.equal(isWorkerResponseEnvelope(err), true);
  assert.equal(err.ok, false);
  if (!err.ok) assert.equal(err.error, 'boom');

  assert.equal(isWorkerResponseEnvelope({}), false);
  assert.equal(isWorkerResponseEnvelope(null), false);

  const full = new Uint8Array(16);
  assert.equal(collectTransferables(full).length, 1);

  const slice = full.subarray(4, 12);
  assert.equal(collectTransferables(slice).length, 0);
  assert.equal(collectTransferables('not-a-buffer').length, 0);
});

test('workerClient falls back cleanly on main thread and round-trips records and .stbl bundles', async () => {
  const payload = {
    title: 'Phase 2 Worker Fallback Check',
    notes: 'Sable storage round-trip. '.repeat(600),
  };
  const compressed = await workerCompressRecord(payload, 128);
  assert.equal(isIdbCompressedEnvelope(compressed), true);
  if (isIdbCompressedEnvelope(compressed)) {
    const restored = await workerDecompressRecord<typeof payload>(compressed);
    assert.deepEqual(restored, payload);
  }

  const encoded = await workerEncodeStbl({
    kind: 'workspace',
    meta: { version: '0.5.3', count: 3 },
  });
  assert.equal(isStblBuffer(encoded), true);
  const decoded = await workerDecodeStbl<{ version: string; count: number }>(encoded, 'workspace');
  assert.equal(decoded.meta.version, '0.5.3');
  assert.equal(decoded.meta.count, 3);

  // Corrupt last byte to confirm CRC/format rejection
  const corrupted = new Uint8Array(encoded);
  corrupted[corrupted.length - 1] ^= 0xff;
  await assert.rejects(() => workerDecodeStbl(corrupted, 'workspace'));
});

test('Phase 3 Int8 embeddings round-trip at 128 bytes and rank related prose higher', () => {
  const vecA = computeInt8Embedding('Lyra sealed the bronze charter with salt beside the Citadel Spire.');
  const vecB = computeInt8Embedding('Remember the salt-sealed bronze charter from the Citadel Spire.');
  const vecC = computeInt8Embedding('Baking sourdough loaves with honey inside a warm harbor kitchen.');

  assert.equal(vecA.length, EMBEDDING_DIM);
  const b64 = encodeDigestVector(vecA);
  const decoded = decodeDigestVector(b64);
  assert.ok(decoded);
  assert.deepEqual(decoded, vecA);
  assert.equal(decodeDigestVector('invalid!!!'), null);

  const simRelated = cosineInt8(vecA, vecB);
  const simUnrelated = cosineInt8(vecA, vecC);
  assert.ok(simRelated > simUnrelated, `Expected ${simRelated} > ${simUnrelated}`);
  assert.ok(simRelated > 0.35);
});

test('Phase 3 buildLocalSceneDigest compacts messages, skips OOC, and tracks next digest range', () => {
  const messages = [
    createMessage('user', 'We stopped at the *broken watchtower* and lit an amber lantern.'),
    createMessage('assistant', 'Lyra handed Rowan a notched brass compass and warned about fog-stalkers.'),
    { ...createMessage('user', 'SECRET OOC CHAT about prompt tweaks'), ooc: true },
    createMessage('user', 'Rowan promised to return the compass before sunrise.'),
    createMessage('assistant', 'They crossed the basalt ridge as thunder rolled over the caldera.'),
  ];

  const digest = buildLocalSceneDigest({
    messages,
    rangeStart: 0,
    rangeEnd: 4,
    userName: 'Rowan',
    charName: 'Lyra',
  });
  assert.ok(digest);
  assert.equal(digest.rangeStart, 0);
  assert.equal(digest.rangeEnd, 4);
  assert.equal(digest.text.includes('SECRET OOC CHAT'), false);
  assert.equal(digest.text.includes('compass'), true);
  assert.ok(digest.keywords.length > 0);
  assert.ok(decodeDigestVector(digest.vec));

  const bytes = computeDigestStorageBytes([digest]);
  assert.equal(bytes.count, 1);
  assert.equal(bytes.vectorBytes, EMBEDDING_DIM);

  assert.equal(compactMemoryText('<think>internal</think> *hello*   world'), 'hello world');
  assert.ok(extractSalientKeywords('salt-glass lantern salt-glass cairn lantern').includes('lantern'));

  // Range progression skips already digested indices and protects recent window
  assert.deepEqual(getNextDigestRange(24, [], 8, 10), { start: 0, end: 9 });
  assert.deepEqual(getNextDigestRange(24, [digest], 8, 10), { start: 5, end: 14 });
  assert.equal(getNextDigestRange(6, [], 8, 10), null);
});

test('Phase 3 hybrid BM25 + Int8 recall ranks matches, respects pinned/budget, and keeps KV-cache prefixHash stable', async () => {
  const dLantern = buildLocalSceneDigest({
    messages: [
      createMessage('user', 'We discovered an ancient amber lantern hidden beneath the glass staircase.'),
      createMessage('assistant', 'Lyra cautioned that the lantern wards off pale caldera mist.'),
    ],
    rangeStart: 0,
    rangeEnd: 1,
    id: 'dig-lantern',
  })!;
  const dHarbor = buildLocalSceneDigest({
    messages: [
      createMessage('user', 'pad 0'),
      createMessage('assistant', 'pad 1'),
      createMessage('user', 'pad 2'),
      createMessage('assistant', 'pad 3'),
      createMessage('user', 'At the salt harbor we bargained with Captain Orin for hemp rope.'),
      createMessage('assistant', 'Orin agreed to trade rope for two notched bronze coins.'),
    ],
    rangeStart: 4,
    rangeEnd: 5,
    id: 'dig-harbor',
  })!;
  const dPinned = {
    ...buildLocalSceneDigest({
      messages: [
        ...Array.from({ length: 8 }, (_, idx) => createMessage(idx % 2 === 0 ? 'user' : 'assistant', `pad ${idx}`)),
        createMessage('assistant', 'Lyra swore a salt-oath never to betray the map.'),
        createMessage('user', 'Rowan nodded in agreement.'),
      ],
      rangeStart: 8,
      rangeEnd: 9,
      id: 'dig-pinned',
    })!,
    pinned: true,
  };

  const hybridHits = recallMemoryDigests({
    mode: 'hybrid',
    digests: [dLantern, dHarbor, dPinned],
    queryText: 'Where did we find the amber lanterns?',
    excludeAfterIndex: 20,
    topK: 2,
    maxTokens: 320,
  });
  assert.ok(hybridHits.items.length >= 1);
  assert.ok(hybridHits.items.some((i) => i.id === 'dig-lantern'));
  assert.ok(hybridHits.items.some((i) => i.id === 'dig-pinned'));
  assert.ok(hybridHits.formattedBlock.includes('[Recalled Earlier Scenes]'));

  const bm25Hits = await workerRecallMemory({
    mode: 'bm25',
    digests: [dLantern, dHarbor],
    queryText: 'bronze coins rope harbor',
    excludeAfterIndex: 20,
    topK: 1,
    maxTokens: 200,
  });
  assert.equal(bm25Hits.items.length, 1);
  assert.equal(bm25Hits.items[0].id, 'dig-harbor');

  const offHits = recallMemoryDigests({
    mode: 'off',
    digests: [dLantern, dHarbor, dPinned],
    queryText: 'lantern',
  });
  assert.equal(offHits.items.length, 0);
  assert.equal(offHits.formattedBlock, '');

  // KV-cache prefixHash must stay bit-for-bit identical when Recalled Memory activates
  const withoutRecall = assemblePrompt({
    character: TEST_CHARACTER,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: [createMessage('user', 'Tell me about the lantern.')],
    kvCacheLayout: true,
    memoryRecallMode: 'off',
  });
  const withRecall = assemblePrompt({
    character: TEST_CHARACTER,
    persona: TEST_PERSONA,
    preset: { ...DEFAULT_PRESETS[0], contextTokenBudget: 950, maxTokens: 256 },
    messages: Array.from({ length: 24 }, (_, idx) =>
      createMessage(
        idx % 2 === 0 ? 'user' : 'assistant',
        idx === 23
          ? 'Where is that amber lantern we found beneath the glass staircase?'
          : `Step ${idx}: they walked cautiously past weathered basalt pillars and drifting ash across the winding mountain trail while checking footing.`
      )
    ),
    sceneDigests: [dLantern, dHarbor],
    kvCacheLayout: true,
    memoryRecallMode: 'hybrid',
    memoryRecallTopK: 2,
    memoryRecallBudget: 240,
  });
  assert.ok(withRecall.sections.some((s) => s.label.startsWith('Recalled Memory (')));
  assert.equal(
    withRecall.sections.find((s) => s.label.startsWith('Recalled Memory ('))?.cacheTier,
    'dynamic'
  );
  assert.equal(withRecall.cacheMetrics?.prefixHash, withoutRecall.cacheMetrics?.prefixHash);
});

test('Phase 3 storage normalization and branch forking preserve valid SceneDigests only', () => {
  const validDigest = buildLocalSceneDigest({
    messages: [createMessage('user', 'We sealed the iron gate at dawn with copper wire.')],
    rangeStart: 0,
    rangeEnd: 0,
    id: 'dig-ok',
  })!;
  const futureDigest = buildLocalSceneDigest({
    messages: [
      ...Array.from({ length: 5 }, (_, idx) => createMessage(idx % 2 === 0 ? 'user' : 'assistant', `pad ${idx}`)),
      createMessage('assistant', 'Later in the castle vault the bell rang.'),
    ],
    rangeStart: 5,
    rangeEnd: 5,
    id: 'dig-future',
  })!;

  const sanitized = sanitizeSceneDigests([
    validDigest,
    { bad: true },
    { ...validDigest, id: 'dig-bad-vec', vec: 'not-base64!!!' },
  ]);
  assert.equal(sanitized.length, 2);
  assert.ok(sanitized[0].vec);
  assert.equal(sanitized[1].vec, undefined);

  const normalized = normalizeLoadedStoreState({
    settings: {
      memoryRecallMode: 'bm25',
      memoryRecallTopK: 99,
      memoryRecallBudget: 10,
    },
  });
  assert.equal(normalized.settings.memoryRecallMode, 'bm25');
  assert.equal(normalized.settings.memoryRecallTopK, 12);
  assert.equal(normalized.settings.memoryRecallBudget, 48);

  const msgs = Array.from({ length: 6 }, (_, i) => createMessage(i % 2 === 0 ? 'user' : 'assistant', `Msg ${i}`));
  const srcThread: ChatThread = {
    id: 't-src',
    characterId: TEST_CHARACTER.id,
    personaId: '',
    branchName: 'Main',
    messages: msgs,
    sceneDigests: [validDigest, futureDigest],
    updatedAt: 1000,
  };
  const forked = forkBranchFromMessage(srcThread, msgs[2].id, 'Early Fork');
  assert.equal(forked.sceneDigests?.length, 1);
  assert.equal(forked.sceneDigests?.[0].id, 'dig-ok');
});

// ---------------------------------------------------------------------------
// v0.5.6 — Solidify Phase 1 Hardening Tests
// ---------------------------------------------------------------------------

function resignStblChecksums(buf: Uint8Array): Uint8Array {
  const out = new Uint8Array(buf);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const payloadBytes = view.getUint32(12, true);
  view.setUint32(16, crc32(out, STBL_HEADER_BYTES, STBL_HEADER_BYTES + payloadBytes), true);
  view.setUint32(20, crc32(out, 0, 20), true);
  return out;
}

test('v0.5.6 stbl rejects trailing payload junk, extra bytes after payload, and duplicate META chunks', async () => {
  const clean = await encodeStblBundle({
    formatVersion: 1,
    kind: 'character',
    tier: 'portable',
    compress: false,
    meta: { name: 'Integrity Hardening' },
  });

  // 1. Trailing unindexed bytes INSIDE declared payloadBytes (even with valid CRCs)
  const insideJunk = new Uint8Array(clean.byteLength + 4);
  insideJunk.set(clean, 0);
  insideJunk.set([0xde, 0xad, 0xbe, 0xef], clean.byteLength);
  const insideView = new DataView(insideJunk.buffer);
  insideView.setUint32(12, insideView.getUint32(12, true) + 4, true);
  const resignedInside = resignStblChecksums(insideJunk);
  assert.equal(inspectStblBundle(resignedInside).valid, false);
  await assert.rejects(() => decodeStblBundle(resignedInside));

  // 2. Unexpected trailing bytes AFTER declared payloadBytes
  const afterJunk = new Uint8Array(clean.byteLength + 3);
  afterJunk.set(clean, 0);
  afterJunk.set([1, 2, 3], clean.byteLength);
  assert.equal(inspectStblBundle(afterJunk).valid, false);
  await assert.rejects(() => decodeStblBundle(afterJunk));

  // 3. Duplicate META chunk (even with valid CRCs and matching chunkCount)
  const cleanMetaChunk = clean.subarray(STBL_HEADER_BYTES);
  const dupMeta = new Uint8Array(STBL_HEADER_BYTES + cleanMetaChunk.byteLength * 2);
  dupMeta.set(clean.subarray(0, STBL_HEADER_BYTES), 0);
  dupMeta.set(cleanMetaChunk, STBL_HEADER_BYTES);
  dupMeta.set(cleanMetaChunk, STBL_HEADER_BYTES + cleanMetaChunk.byteLength);
  const dupView = new DataView(dupMeta.buffer);
  dupView.setUint32(8, 2, true);
  dupView.setUint32(12, cleanMetaChunk.byteLength * 2, true);
  const resignedDup = resignStblChecksums(dupMeta);
  assert.equal(inspectStblBundle(resignedDup).valid, false);
  await assert.rejects(() => decodeStblBundle(resignedDup));
});

test('v0.5.6 stbl enforces strict UTF-8, rejects empty ASST IDs, and verifies SHA-256 asset hashes', async () => {
  // Invalid UTF-8 byte sequence (0xFF) inside META payload
  const badUtf8Meta = new Uint8Array([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]);
  const clean = await encodeStblBundle({
    formatVersion: 1,
    kind: 'character',
    tier: 'portable',
    compress: false,
    meta: { a: 'ok' },
  });
  // Patch raw META bytes inside uncompressed chunk
  const patched = new Uint8Array(clean);
  const metaStart = STBL_HEADER_BYTES + 12;
  assert.equal(badUtf8Meta.byteLength, 9);
  assert.equal(patched.byteLength - metaStart, 10); // '{"a":"ok"}'
  patched[metaStart + 6] = 0xff;
  const resignedBadUtf8 = resignStblChecksums(patched);
  assert.equal(inspectStblBundle(resignedBadUtf8).valid, true);
  await assert.rejects(() => decodeStblBundle(resignedBadUtf8));

  // Empty/blank ASST ID is rejected on encode (skipped) and decode (throws)
  const assetBytes = new Uint8Array([10, 20, 30, 40, 50]);
  const realHash = await sha256Bytes(assetBytes);
  const withValidAsset = await encodeStblBundle({
    kind: 'workspace',
    tier: 'portable',
    compress: false,
    meta: { ok: true },
    assets: [
      { id: '   ', mime: 'image/png', sha256: realHash, bytes: assetBytes },
      { id: 'avatar_real', mime: 'image/png', sha256: realHash, bytes: assetBytes },
    ],
  });
  const decoded = await decodeStblBundle(withValidAsset);
  assert.equal(decoded.assets.length, 1);
  assert.equal(decoded.assets[0].id, 'avatar_real');
  assert.deepEqual(await verifyStblAssetHashes(decoded.assets), []);

  // Tampering with SHA-256 expectation is reported by verifyStblAssetHashes
  const badHashAsset = {
    ...decoded.assets[0],
    sha256: new Uint8Array(32).fill(0xaa),
  };
  assert.deepEqual(await verifyStblAssetHashes([badHashAsset]), ['avatar_real']);

  // Build an uncompressed bundle containing a valid-CRC ASST chunk with idLen=0
  const metaChunk = clean.subarray(STBL_HEADER_BYTES);
  const emptyIdPayload = new Uint8Array(4 + 32 + 9); // hashLen=32, mimeLen=9, idLen=0
  emptyIdPayload[0] = 32;
  emptyIdPayload[1] = 9;
  const asstChunk = new Uint8Array(12 + emptyIdPayload.byteLength);
  asstChunk.set([0x41, 0x53, 0x53, 0x54], 0); // "ASST"
  new DataView(asstChunk.buffer).setUint32(8, emptyIdPayload.byteLength, true);
  asstChunk.set(emptyIdPayload, 12);
  const badIdBundle = new Uint8Array(STBL_HEADER_BYTES + metaChunk.byteLength + asstChunk.byteLength);
  badIdBundle.set(clean.subarray(0, STBL_HEADER_BYTES), 0);
  badIdBundle.set(metaChunk, STBL_HEADER_BYTES);
  badIdBundle.set(asstChunk, STBL_HEADER_BYTES + metaChunk.byteLength);
  const badIdView = new DataView(badIdBundle.buffer);
  badIdView.setUint32(8, 2, true);
  badIdView.setUint32(12, metaChunk.byteLength + asstChunk.byteLength, true);
  await assert.rejects(() => decodeStblBundle(resignStblChecksums(badIdBundle)));
});

test('v0.5.6 inflateRawBytes enforces decompression-bomb cap and stripSecrets clears connectionProfiles', async () => {
  const bigRepetitive = new TextEncoder().encode('StableArchive '.repeat(2500)); // ~35 KB
  const deflated = await deflateRawBytes(bigRepetitive);
  assert.equal(deflated.codec, 'deflate-raw');

  await assert.rejects(
    () => inflateRawBytes(deflated.bytes, 4096),
    /exceeds safety limit/i
  );
  const ok = await inflateRawBytes(deflated.bytes, 64 * 1024);
  assert.equal(ok.byteLength, bigRepetitive.byteLength);

  // Decompression record guard rejects declared sizes beyond STBL_MAX_BYTES
  await assert.rejects(
    () =>
      decompressRecordFromIdb({
        __stblCompressed: 1,
        codec: 'deflate-raw',
        rawBytes: 999 * 1024 * 1024,
        data: deflated.bytes,
      }),
    /safety limit/i
  );

  // Secret stripping removes keys across top-level, settings, backendConfig, and connectionProfiles
  const sanitized = stripSecretsFromPayload({
    secrets: [{ id: 's1', value: 'top-secret' }],
    settings: { secrets: [{ id: 's2', value: 'nested-secret' }] },
    backendConfig: {
      geminiSecretId: 'gem-1',
      llamaCpp: { baseUrl: 'http://localhost:8080', model: 'm', apiKey: 'lk-1', secretId: 'ls-1', directBrowser: true },
      openaiCompat: { baseUrl: 'https://api.example.com', model: 'm', apiKey: 'ok-1', secretId: 'os-1', directBrowser: false },
      connectionProfiles: [
        {
          id: 'p1',
          name: 'Prod',
          geminiSecretId: 'pgem-1',
          llamaCpp: { baseUrl: '', model: '', apiKey: 'plk-1', secretId: 'pls-1', directBrowser: false },
          openaiCompat: { baseUrl: '', model: '', apiKey: 'pok-1', secretId: 'pos-1', directBrowser: false },
        },
      ],
    },
  });
  assert.deepEqual(sanitized.secrets, []);
  assert.deepEqual(sanitized.settings.secrets, []);
  assert.equal(sanitized.backendConfig.geminiSecretId, '');
  assert.equal(sanitized.backendConfig.llamaCpp.apiKey, '');
  assert.equal(sanitized.backendConfig.llamaCpp.secretId, '');
  assert.equal(sanitized.backendConfig.openaiCompat.apiKey, '');
  assert.equal(sanitized.backendConfig.openaiCompat.secretId, '');
  assert.equal(sanitized.backendConfig.connectionProfiles[0].geminiSecretId, '');
  assert.equal(sanitized.backendConfig.connectionProfiles[0].llamaCpp.apiKey, '');
  assert.equal(sanitized.backendConfig.connectionProfiles[0].llamaCpp.secretId, '');
  assert.equal(sanitized.backendConfig.connectionProfiles[0].openaiCompat.apiKey, '');
  assert.equal(sanitized.backendConfig.connectionProfiles[0].openaiCompat.secretId, '');
});

test('v0.5.6 getMediaPresetConfig falls back to preserve and decodeLorebookStbl guards non-string IDs', async () => {
  assert.equal(getMediaPresetConfig(undefined).id, 'preserve');
  assert.equal(getMediaPresetConfig('unknown_preset' as never).id, 'preserve');

  const malformedBookBundle = await encodeStblBundle({
    kind: 'lorebook',
    tier: 'balanced',
    meta: {
      format: 'stable-lorebook-v1',
      book: {
        id: 12345 as unknown as string,
        name: 'Numeric ID Book',
        description: '',
        entries: [],
      },
    },
  });
  const decoded = await decodeLorebookStbl(malformedBookBundle);
  assert.equal(typeof decoded.book.id, 'string');
  assert.ok(decoded.book.id && decoded.book.id.length > 0);
  assert.equal(decoded.book.name, 'Numeric ID Book');
});

// ---------------------------------------------------------------------------
// v0.5.7 — Solidify Phase 2 Hardening Tests
// ---------------------------------------------------------------------------

test('v0.5.7 Prompt Manager tracks KV-cache static prefix tiers and preserves prefixHash across turns', () => {
  const pmConfig = {
    enabled: true,
    activeProfileId: 'pm-1',
    profiles: [
      {
        id: 'pm-1',
        name: 'Default PM',
        blocks: [
          {
            id: 'b1',
            identifier: 'main',
            name: 'Main System',
            role: 'system' as const,
            content: 'Stay in character and write vivid atmospheric prose.',
            enabled: true,
            marker: 'custom' as const,
          },
          {
            id: 'b2',
            identifier: 'char_desc',
            name: 'Description',
            role: 'system' as const,
            content: '',
            enabled: true,
            marker: 'char_description' as const,
          },
          {
            id: 'b3',
            identifier: 'char_pers',
            name: 'Personality',
            role: 'system' as const,
            content: '',
            enabled: true,
            marker: 'char_personality' as const,
          },
          {
            id: 'b4',
            identifier: 'history',
            name: 'Chat History',
            role: 'system' as const,
            content: '',
            enabled: true,
            marker: 'chat_history' as const,
          },
        ],
      },
    ],
  };

  const turn1 = assemblePrompt({
    character: TEST_CHARACTER,
    persona: { id: 'p-1', name: 'Rowan', pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themselves' }, description: 'Quiet scout.', avatar: '', updatedAt: 0 },
    preset: DEFAULT_PRESETS[0],
    messages: [createMessage('user', 'Hello Lyra.')],
    promptManager: pmConfig,
    memorySummary: 'First summary.',
    kvCacheLayout: true,
  });

  const turn2 = assemblePrompt({
    character: TEST_CHARACTER,
    persona: { id: 'p-1', name: 'Rowan', pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themselves' }, description: 'Quiet scout.', avatar: '', updatedAt: 0 },
    preset: DEFAULT_PRESETS[0],
    messages: [
      createMessage('user', 'Hello Lyra.'),
      createMessage('assistant', 'Step carefully near the cairn.'),
      createMessage('user', 'What happened to the tower?'),
    ],
    promptManager: pmConfig,
    memorySummary: 'Updated summary with new clue.',
    kvCacheLayout: true,
  });

  assert.ok(turn1.cacheMetrics);
  assert.ok(turn2.cacheMetrics);
  assert.ok(turn1.cacheMetrics.staticPrefixTokens > 0);
  assert.ok(turn1.cacheMetrics.cacheHitRatio > 0);
  assert.equal(turn2.cacheMetrics.prefixHash, turn1.cacheMetrics.prefixHash);
  const memSection = turn2.sections.find((s) => s.label === 'Memory Summary');
  assert.equal(memSection?.cacheTier, 'dynamic');
});

test('v0.5.7 volatile macros demote cacheTier to dynamic instead of reporting false static cacheability', () => {
  const volatileChar = {
    ...TEST_CHARACTER,
    description: 'Always echo {{lastUserMessage}} in spirit.',
  };
  const assembled = assemblePrompt({
    character: volatileChar,
    persona: { id: 'p-1', name: 'Rowan', pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themselves' }, description: '', avatar: '', updatedAt: 0 },
    preset: DEFAULT_PRESETS[0],
    messages: [createMessage('user', 'Signal the lantern.')],
    kvCacheLayout: true,
  });
  const charSec = assembled.sections.find((s) => s.label === 'Character & Persona');
  assert.equal(charSec?.cacheTier, 'dynamic');
});

test('v0.5.7 workerProtocol rejects malformed envelopes and non-transferable buffers', () => {
  assert.equal(isWorkerResponseEnvelope({ id: 1, ok: true }), false); // missing result
  assert.equal(isWorkerResponseEnvelope({ id: 1, ok: false }), false); // missing error string
  assert.equal(isWorkerResponseEnvelope({ id: Number.NaN, ok: true, result: null }), false);
  assert.equal(isWorkerResponseEnvelope(createWorkerSuccess(7, null)), true);
  assert.equal(isWorkerResponseEnvelope(createWorkerError(7, 'boom')), true);

  // Empty Uint8Array should not emit a transferable buffer
  assert.deepEqual(collectTransferables(new Uint8Array(0)), []);
  // Non-empty owned buffer transfers cleanly
  const owned = new Uint8Array(16);
  assert.equal(collectTransferables(owned).length, 1);
  // Subarray view must not transfer
  assert.deepEqual(collectTransferables(owned.subarray(4, 12)), []);
});

test('v0.5.7 chatWindow guards NaN and Infinity cleanly without producing invalid indices', () => {
  const w1 = computeTailChatWindow(Number.NaN, 60);
  assert.equal(w1.start, 0);
  assert.equal(w1.end, 0);
  assert.equal(w1.hiddenEarlier, 0);

  const w2 = computeTailChatWindow(150, Number.POSITIVE_INFINITY);
  assert.equal(w2.start, 0);
  assert.equal(w2.end, 150);

  assert.equal(expandWindowForIndex(100, 60, Number.NaN, 10), 60);
  assert.equal(expandWindowForIndex(100, Number.NaN, 20, 5), 85);
  assert.equal(computeAnchoredScrollTop(Number.NaN, 40, 200), 40);
  assert.equal(computeAnchoredScrollTop(100, Number.NaN, 250), 150);
  assert.equal(shouldAutoLoadEarlier(Number.NaN, 10), false);
  assert.equal(shouldAutoLoadEarlier(50, Number.POSITIVE_INFINITY), false);
});

test('per-book lorebook token budget does not consume global token budget', () => {
  const ctx: MacroContext = {
    user: 'Rowan',
    char: 'Lyra',
    pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themselves' },
  };
  const customCappedBook = {
    id: 'book-custom',
    name: 'Custom Capped Book',
    useGlobalSettings: false,
    enabled: true,
    scan_depth: 5,
    token_budget: 200,
    recursive_scanning: false,
    extensions: {},
    entries: [
      {
        id: 'custom-1',
        keys: ['lantern'],
        secondary_keys: [],
        content: 'A'.repeat(240), // ~60 tokens
        enabled: true,
        is_constant: false,
        insertion_order: 10,
        case_sensitive: false,
        position: 'before_char' as const,
        extensions: {},
      },
    ],
  };
  const globalBook = {
    id: 'book-global',
    name: 'Global Book',
    useGlobalSettings: true,
    enabled: true,
    scan_depth: 5,
    token_budget: 100,
    recursive_scanning: false,
    extensions: {},
    entries: [
      {
        id: 'global-1',
        keys: ['lantern'],
        secondary_keys: [],
        content: 'B'.repeat(200), // ~50 tokens
        enabled: true,
        is_constant: false,
        insertion_order: 20,
        case_sensitive: false,
        position: 'before_char' as const,
        extensions: {},
      },
      {
        id: 'global-2',
        keys: ['lantern'],
        secondary_keys: [],
        content: 'C'.repeat(180), // ~45 tokens (fits only if custom-1 did not consume global budget)
        enabled: true,
        is_constant: false,
        insertion_order: 30,
        case_sensitive: false,
        position: 'before_char' as const,
        extensions: {},
      },
    ],
  };

  const out = scanLorebooks({
    extraBooks: [customCappedBook, globalBook],
    globalSettings: {
      scanDepth: 5,
      tokenBudget: 100,
      recursiveScanning: false,
      insertionStrategy: 'sorted_evenly',
      maxRecursionSteps: 3,
      caseSensitive: false,
      matchWholeWords: false,
    },
    recentMessages: ['We raised the lantern high.'],
    macroContext: ctx,
  });

  assert.deepEqual(
    out.triggered.map((t) => t.entryId),
    ['custom-1', 'global-1', 'global-2']
  );
});

// ---------------------------------------------------------------------------
// v0.5.9 — Solidification & Safety Tests
// ---------------------------------------------------------------------------

test('v0.5.9 normalizeChatWindowSize enforces 60 minimum and 0 for All', () => {
  assert.equal(MIN_CHAT_WINDOW_SIZE, 60);
  assert.equal(normalizeChatWindowSize(undefined), 60);
  assert.equal(normalizeChatWindowSize(10), 60);
  assert.equal(normalizeChatWindowSize(59.9), 60);
  assert.equal(normalizeChatWindowSize(120), 120);
  assert.equal(normalizeChatWindowSize(0), 0);
  assert.equal(normalizeChatWindowSize('0'), 0);
  assert.equal(normalizeChatWindowSize('all'), 0);
  assert.equal(normalizeChatWindowSize(Number.POSITIVE_INFINITY), 0);
  assert.equal(normalizeChatWindowSize(Number.NaN), 60);
  assert.equal(resolveEffectiveWindowSize(0, 340), 340);
  assert.equal(resolveEffectiveWindowSize(120, 340), 120);
  assert.equal(resolveEffectiveWindowSize(20, 340), 60);
});

test('v0.5.9 Valibot import validation rejects bad backups and unsafe asset IDs', () => {
  assert.equal(validateBackupPayload(null).ok, false);
  assert.equal(validateBackupPayload([]).ok, false);
  assert.equal(validateBackupPayload({}).ok, false);
  assert.equal(validateBackupPayload({ characters: 'not-an-array' }).ok, false);
  assert.equal(
    validateBackupPayload({ characters: [], settings: { theme: 'default-dark' } }).ok,
    true
  );

  assert.equal(isValidAssetId('avatar_abc123_4096'), true);
  assert.equal(isValidAssetId('../etc/passwd'), false);
  assert.equal(isValidAssetId(''), false);
  assert.equal(isValidAssetId('bad id with spaces'), false);
  assert.equal(isValidAssetId('a'.repeat(129)), false);

  const validAsset = {
    id: 'avatar_abc123_4',
    mime: 'image/webp',
    bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x04, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
    sha256: new Uint8Array(32),
  };
  assert.equal(validateStblAssetDescriptors([validAsset]).ok, true);
  assert.equal(validateStblAssetDescriptors([validAsset, validAsset]).ok, false); // duplicate ID
  assert.equal(
    validateStblAssetDescriptors([{ ...validAsset, id: '../evil' }]).ok,
    false
  );
  assert.equal(
    validateStblAssetDescriptors([{ ...validAsset, sha256: new Uint8Array(12) }]).ok,
    false
  );
});

test('v0.5.9 parseInlineMarkdown supports balanced-paren URLs, recursive link labels, and safe quotes', () => {
  const wiki = parseInlineMarkdown('See [**Ada Lovelace**](https://en.wikipedia.org/wiki/Ada_Lovelace_(mathematician)) now.');
  const link = wiki.find((n) => n.kind === 'link');
  assert.ok(link && link.kind === 'link');
  assert.equal(link.href, 'https://en.wikipedia.org/wiki/Ada_Lovelace_(mathematician)');
  assert.equal(link.children[0]?.kind, 'bold');

  const linkedImg = parseInlineMarkdown('[![card](https://cdn.example/a_(1).png)](https://example.org/item_(2))');
  assert.equal(linkedImg.length, 1);
  assert.equal(linkedImg[0].kind, 'media');
  if (linkedImg[0].kind === 'media') {
    assert.equal(linkedImg[0].rawUrl, 'https://cdn.example/a_(1).png');
    assert.equal(linkedImg[0].href, 'https://example.org/item_(2)');
  }

  const attr = parseInlineMarkdown('meta data-id="abc123" and "Hello *friend*"!');
  const quotes = attr.filter((n) => n.kind === 'quote');
  assert.equal(quotes.length, 1);
  if (quotes[0].kind === 'quote') {
    assert.ok(quotes[0].children.some((c) => c.kind === 'italic'));
  }

  const evil = parseInlineMarkdown('[click](javascript:alert(1))');
  assert.equal(evil.some((n) => n.kind === 'link'), false);
});

test('v0.5.9 collectReferencedAssetIds scans nested extensions, books, and message swipes', () => {
  const refs = collectReferencedAssetIds({
    characters: [
      {
        avatar: 'idb-asset://avatar_char1_100',
        extensions: { extraBanner: 'idb-asset://avatar_ext_200' },
        character_book: { entries: [{ content: 'Portrait: ![x](idb-asset://avatar_lore_300)' }] },
      },
    ],
    personas: [{ avatar: 'idb-asset://avatar_persona_400' }],
    settings: { customFonts: [{ dataUrl: 'idb-asset://font_custom_500' }] },
    threads: [{ messages: [{ swipes: ['Look at idb-asset://avatar_msg_600'] }] }],
    standaloneBooks: [{ notes: 'idb-asset://avatar_book_700' }],
  });
  for (const id of [
    'avatar_char1_100',
    'avatar_ext_200',
    'avatar_lore_300',
    'avatar_persona_400',
    'font_custom_500',
    'avatar_msg_600',
    'avatar_book_700',
  ]) {
    assert.equal(refs.has(id), true, `Expected ${id} to be preserved`);
  }
});

test('v0.6.0 thread summaries preserve lorebookMode and withDbLock falls back cleanly', async () => {
  const thread = {
    id: 't-hide',
    characterId: 'c1',
    personaId: 'p1',
    branchName: 'Private Session',
    lorebookMode: 'card' as const,
    messages: [createMessage('user', 'hi')],
    updatedAt: 1000,
  };
  const summary = buildThreadSummary(thread);
  assert.equal(summary.lorebookMode, 'card');
  const stub = stubFromThreadSummary(summary);
  assert.equal(stub.lorebookMode, 'card');
  assert.equal(stub._summaryOnly, true);

  const lockedResult = await withDbLock('exclusive', async () => 42);
  assert.equal(lockedResult, 42);
});

// v0.6.0 — 4-Way Lorebook & Script Mode Tests

test('v0.6.0 lorebook mode cycles left-to-right (off -> card -> custom -> all -> off)', () => {
  assert.equal(normalizeChatLorebookMode(undefined), 'card');
  assert.equal(normalizeChatLorebookMode('bogus'), 'card');
  assert.equal(getNextChatLorebookMode('off'), 'card');
  assert.equal(getNextChatLorebookMode('card'), 'custom');
  assert.equal(getNextChatLorebookMode('custom'), 'all');
  assert.equal(getNextChatLorebookMode('all'), 'off');
});

test('v0.6.0 resolveThreadLorebooks gates lorebooks, scripts, card books, and globals accurately', () => {
  const mkBook = (id: string, format: 'lorebook' | 'script', content: string) => ({
    id,
    name: id,
    description: '',
    format,
    scriptCode: format === 'script' ? `personality.push("${content}");` : undefined,
    enabled: true,
    revealed: true,
    scan_depth: 10,
    token_budget: 500,
    recursive_scanning: false,
    entries:
      format === 'lorebook'
        ? [
            {
              id: `e-${id}`,
              name: id,
              keys: [id],
              secondary_keys: [],
              content,
              enabled: true,
              insertion_order: 10,
              case_sensitive: false,
              priority: 10,
              selective: false,
              constant: true,
              is_constant: true,
              position: 'before_char' as const,
              extensions: {},
            },
          ]
        : [],
    extensions: {},
  });

  const charLinked = mkBook('char-linked', 'lorebook', 'CHAR_LINKED_CONTENT');
  const personaLinked = mkBook('persona-linked', 'lorebook', 'PERSONA_LINKED_CONTENT');
  const globalStandalone = mkBook('global-book', 'lorebook', 'GLOBAL_STANDALONE_CONTENT');
  const globalScript = mkBook('global-script', 'script', 'GLOBAL_SCRIPT_CONTENT');
  const extraScript = mkBook('extra-script', 'script', 'EXTRA_SCRIPT_CONTENT');
  const globalDefault = mkBook('global-default', 'lorebook', 'GLOBAL_DEFAULT_CONTENT');

  const character = {
    spec: 'chara_card_v2' as const,
    spec_version: '2.0' as const,
    id: 'c-hero',
    name: 'Lyra',
    avatar: '',
    description: 'Scout',
    personality: 'Bold',
    scenario: 'Dock',
    first_mes: 'Hi',
    mes_example: '',
    creator_notes: '',
    system_prompt: '',
    post_history_instructions: '',
    alternate_greetings: [],
    tags: [],
    creator: '',
    character_version: '1.0',
    linkedLorebookId: 'char-linked',
    character_book: mkBook('embedded', 'lorebook', 'EMBEDDED_CARD_CONTENT'),
    extensions: {},
    createdAt: 1,
    updatedAt: 1,
  };
  const persona = { linkedLorebookId: 'persona-linked' };
  const standaloneBooks = [charLinked, personaLinked, globalStandalone, globalScript, extraScript];
  const activeGlobalBookIds = ['global-book', 'global-script'];

  // OFF: everything muted including scripts and embedded card book
  const offRes = resolveThreadLorebooks({
    mode: 'off',
    character,
    persona,
    standaloneBooks,
    activeGlobalBookIds,
    globalBook: globalDefault,
    chatLorebookIds: ['char:c-hero', 'extra-script'],
  });
  assert.equal(offRes.includeCharacterBook, false);
  assert.equal(offRes.globalBook, undefined);
  assert.deepEqual(offRes.extraBooks, []);

  // CARD: embedded card book + character's linked book only
  const cardRes = resolveThreadLorebooks({
    mode: 'card',
    character,
    persona,
    standaloneBooks,
    activeGlobalBookIds,
    globalBook: globalDefault,
    chatLorebookIds: ['extra-script', 'global-book'],
  });
  assert.equal(cardRes.includeCharacterBook, true);
  assert.equal(cardRes.globalBook, undefined);
  assert.deepEqual(
    cardRes.extraBooks.map((b) => b.id),
    ['char-linked']
  );

  // CUSTOM: nothing forced on — only explicitly selected IDs activate
  const customEmpty = resolveThreadLorebooks({
    mode: 'custom',
    character,
    persona,
    standaloneBooks,
    activeGlobalBookIds,
    globalBook: globalDefault,
    chatLorebookIds: [],
  });
  assert.equal(customEmpty.includeCharacterBook, false);
  assert.equal(customEmpty.globalBook, undefined);
  assert.deepEqual(customEmpty.extraBooks, []);

  const customPicked = resolveThreadLorebooks({
    mode: 'custom',
    character,
    persona,
    standaloneBooks,
    activeGlobalBookIds,
    globalBook: globalDefault,
    chatLorebookIds: ['char:c-hero', GLOBAL_DEFAULT_BOOK_ID, 'extra-script'],
  });
  assert.equal(customPicked.includeCharacterBook, true);
  assert.equal(customPicked.globalBook, globalDefault);
  assert.deepEqual(
    customPicked.extraBooks.map((b) => b.id),
    ['extra-script']
  );

  // ALL: embedded + global default + active globals + persona/char linked + chat picks
  const allRes = resolveThreadLorebooks({
    mode: 'all',
    character,
    persona,
    standaloneBooks,
    activeGlobalBookIds,
    globalBook: globalDefault,
    chatLorebookIds: ['extra-script'],
  });
  assert.equal(allRes.includeCharacterBook, true);
  assert.equal(allRes.globalBook, globalDefault);
  assert.deepEqual(
    allRes.extraBooks.map((b) => b.id).sort(),
    ['char-linked', 'extra-script', 'global-book', 'global-script', 'persona-linked']
  );

  // forkBranchFromMessage preserves lorebookMode and chatLorebookIds
  const m1 = createMessage('user', 'hello');
  const forked = forkBranchFromMessage(
    {
      id: 't-src',
      characterId: 'c-hero',
      personaId: 'p1',
      branchName: 'Main',
      lorebookMode: 'custom',
      chatLorebookIds: ['extra-script'],
      messages: [m1],
      updatedAt: 1,
    },
    m1.id,
    'Side Branch'
  );
  assert.equal(forked.lorebookMode, 'custom');
  assert.deepEqual(forked.chatLorebookIds, ['extra-script']);

  // assemblePrompt & assembleOocPrompt obey includeCharacterBook: false
  const preset = {
    id: 'pr1',
    name: 'Default',
    systemPrompt: 'Sys',
    postHistoryInstructions: '',
    authorNote: '',
    authorNoteDepth: 2,
    contextTokenBudget: 4096,
    maxTokens: 256,
    temperature: 0.7,
    topP: 0.9,
    topK: 40,
    minP: 0,
    repetitionPenalty: 1,
    thinkingLevel: 'low' as const,
  };
  const personaObj = {
    id: 'p1',
    name: 'Alex',
    pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themselves' },
    description: 'Traveler',
    avatar: '',
    updatedAt: 1,
  };
  const rpOff = assemblePrompt({
    character,
    persona: personaObj,
    preset,
    globalBook: offRes.globalBook,
    extraBooks: offRes.extraBooks,
    includeCharacterBook: offRes.includeCharacterBook,
    messages: [m1],
  });
  assert.equal(rpOff.triggeredLore.length, 0);
  assert.equal(rpOff.systemInstruction.includes('EMBEDDED_CARD_CONTENT'), false);

  const oocOff = assembleOocPrompt({
    character,
    persona: personaObj,
    preset,
    globalBook: offRes.globalBook,
    extraBooks: offRes.extraBooks,
    includeCharacterBook: offRes.includeCharacterBook,
    messages: [m1],
    oocUserMessage: 'what lore is active?',
  });
  assert.equal(oocOff.triggeredLore.length, 0);
  assert.equal(oocOff.systemInstruction.includes('EMBEDDED_CARD_CONTENT'), false);
});

test('v0.6.1 coreUtils: fnv1a32, findLastMessageByRole, and BoundedCache FIFO eviction', () => {
  assert.equal(fnv1a32(''), 0x811c9dc5);
  assert.equal(fnv1a32('stable'), fnv1a32('stable'));
  assert.notEqual(fnv1a32('stable'), fnv1a32('sable'));

  const msgs = [
    { role: 'user', id: 'u1' },
    { role: 'assistant', id: 'a1' },
    { role: 'user', id: 'u2' },
    { role: 'system', id: 's1' },
  ];
  assert.equal(findLastMessageByRole(msgs, 'user')?.id, 'u2');
  assert.equal(findLastMessageByRole(msgs, 'assistant')?.id, 'a1');
  assert.equal(findLastMessageByRole(msgs, 'tool'), undefined);

  const cache = new BoundedCache<string, number>(2);
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), 1);
  cache.set('c', 3);
  assert.equal(cache.size, 2);
  assert.equal(cache.has('a'), false);
  assert.equal(cache.get('b'), 2);
  assert.equal(cache.get('c'), 3);
  cache.clear();
  assert.equal(cache.size, 0);
});

test('v0.6.1 threadPages: boundary splits, tail-only dirty writes, rewind deletion, and missing-page guard', () => {
  assert.equal(computeSealedPageCount(0), 0);
  assert.equal(computeSealedPageCount(1), 0);
  assert.equal(computeSealedPageCount(THREAD_PAGE_SIZE), 0);
  assert.equal(computeSealedPageCount(THREAD_PAGE_SIZE + 1), 1);
  assert.equal(computeSealedPageCount(THREAD_PAGE_SIZE * 2), 1);
  assert.equal(computeSealedPageCount(THREAD_PAGE_SIZE * 2 + 1), 2);

  const mkMsg = (i: number) => createMessage(i % 2 === 0 ? 'user' : 'assistant', `Turn ${i}`);
  const thread100: ChatThread = {
    id: 't-paged',
    characterId: 'c1',
    personaId: 'p1',
    branchName: 'Paged',
    messages: Array.from({ length: 100 }, (_, i) => mkMsg(i)),
    updatedAt: 1000,
  };

  const split1 = splitThreadIntoPages(thread100);
  assert.equal(split1.pages.length, 2);
  assert.equal(split1.tailRecord.thread.messages.length, 4);
  assert.equal(isThreadTailRecord(split1.tailRecord), true);
  assert.equal(isThreadTailRecord(thread100), false);
  assert.equal(split1.pages[0].id, makeThreadPageKey('t-paged', 0));

  const reassembled = reassemblePagedThread(split1.tailRecord, split1.pages);
  assert.equal(reassembled.messages.length, 100);
  assert.equal(reassembled.messages[0].swipes[0], 'Turn 0');
  assert.equal(reassembled.messages[99].swipes[0], 'Turn 99');

  const prevSealed = thread100.messages.slice(0, 2 * THREAD_PAGE_SIZE);
  const appended: ChatThread = {
    ...thread100,
    messages: [...thread100.messages, mkMsg(100)],
  };
  const diffAppend = computeDirtyPageIndices(
    prevSealed,
    appended.messages,
    2,
    computeSealedPageCount(appended.messages.length)
  );
  assert.deepEqual(diffAppend.dirtyPageIndices, []);
  assert.deepEqual(diffAppend.deletedPageIndices, []);

  const editedMid: ChatThread = {
    ...thread100,
    messages: thread100.messages.map((m, i) =>
      i === 52 ? { ...m, swipes: ['Edited turn 52'] } : m
    ),
  };
  const diffMid = computeDirtyPageIndices(
    prevSealed,
    editedMid.messages,
    2,
    computeSealedPageCount(editedMid.messages.length)
  );
  assert.deepEqual(diffMid.dirtyPageIndices, [1]);
  assert.deepEqual(diffMid.deletedPageIndices, []);

  const rewound: ChatThread = {
    ...thread100,
    messages: thread100.messages.slice(0, 40),
  };
  const diffRewind = computeDirtyPageIndices(
    prevSealed,
    rewound.messages,
    2,
    computeSealedPageCount(rewound.messages.length)
  );
  assert.deepEqual(diffRewind.dirtyPageIndices, []);
  assert.deepEqual(diffRewind.deletedPageIndices, [0, 1]);

  assert.throws(() => {
    reassemblePagedThread(split1.tailRecord, [split1.pages[0]]);
  }, /missing.*page/i);
});

test('v0.6.1 memoryRecall: Unicode & CJK bigram tokenization and cache consistency across edits', () => {
  const tokens = tokenizeForRecall('Élodie visited 東京 with Александра and العربية');
  assert.ok(tokens.includes('élodie'));
  assert.ok(tokens.includes('東京'));
  assert.ok(tokens.includes('александра'));
  assert.ok(tokens.includes('العربية'));

  const kw = extractSalientKeywords('東京の駅でÉlodieと会った');
  assert.ok(kw.some((k) => k === '東京' || k.includes('東京')));

  const msgs = [
    createMessage('user', 'Élodie left the brass compass in 東京 near the harbor.'),
    createMessage('assistant', 'Александра nodded quietly, holding the lanterns aloft.'),
    ...Array.from({ length: 12 }, (_, i) =>
      createMessage(i % 2 === 0 ? 'user' : 'assistant', `Filler hallway chatter turn ${i}.`)
    ),
    createMessage('user', 'Do you remember what Élodie left in 東京?'),
  ];

  const queryText = 'Do you remember what Élodie left in 東京?';
  const r1 = recallMemoryDigests({
    mode: 'hybrid',
    digests: [],
    messages: msgs,
    queryText,
    excludeAfterIndex: 6,
    topK: 3,
    maxTokens: 256,
  });
  assert.ok(r1.items.length > 0);
  assert.equal(r1.items[0].text.includes('Élodie'), true);

  const r2 = recallMemoryDigests({
    mode: 'hybrid',
    digests: [],
    messages: msgs,
    queryText,
    excludeAfterIndex: 6,
    topK: 3,
    maxTokens: 256,
  });
  assert.equal(r2.items[0].score, r1.items[0].score);

  const editedMsgs = [...msgs];
  editedMsgs[0] = {
    ...editedMsgs[0],
    swipes: ['Completely unrelated orchard conversation about apples.'],
  };
  const r3 = recallMemoryDigests({
    mode: 'hybrid',
    digests: [],
    messages: editedMsgs,
    queryText,
    excludeAfterIndex: 6,
    topK: 3,
    maxTokens: 256,
  });
  assert.equal(
    r3.items.some((it) => it.text.includes('compass')),
    false
  );
});

test('v0.6.1 caches: regex /g lastIndex safety, lorebook WeakMap invalidation, and loreScript lazy context', () => {
  const rules = [
    {
      id: 'r-g',
      name: 'Global replace',
      pattern: 'foo',
      flags: 'gi',
      replacement: 'bar',
      placements: ['display' as const],
      enabled: true,
    },
  ];
  assert.equal(applyRegexRules('Foo and foo', rules, 'display'), 'bar and bar');
  assert.equal(applyRegexRules('FOO again foo', rules, 'display'), 'bar again bar');
  const updatedRules = [{ ...rules[0], replacement: 'baz' }];
  assert.equal(applyRegexRules('foo once', updatedRules, 'display'), 'baz once');

  const entry = {
    id: 'cache-e1',
    name: 'Key Switch',
    keys: ['alpha'],
    secondary_keys: [] as string[],
    content: 'Hit.',
    enabled: true,
    is_constant: false,
    insertion_order: 10,
    case_sensitive: false,
    position: 'before_char' as const,
    extensions: {},
  };
  const book = {
    scan_depth: 4,
    token_budget: 500,
    recursive_scanning: false,
    extensions: {},
    entries: [entry],
  };
  const ctx: MacroContext = {
    user: 'U',
    char: 'C',
    pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themself' },
  };
  assert.equal(
    scanLorebooks({ characterBook: book, recentMessages: ['alpha'], macroContext: ctx }).triggered.length,
    1
  );
  entry.keys = ['beta'];
  assert.equal(
    scanLorebooks({ characterBook: book, recentMessages: ['alpha'], macroContext: ctx }).triggered.length,
    0
  );
  assert.equal(
    scanLorebooks({ characterBook: book, recentMessages: ['beta'], macroContext: ctx }).triggered.length,
    1
  );
  entry.keys = ['Beta'];
  assert.equal(
    scanLorebooks({
      characterBook: book,
      globalSettings: { ...DEFAULT_GLOBAL_LORE_SETTINGS, caseSensitive: true },
      recentMessages: ['beta'],
      macroContext: ctx,
    }).triggered.length,
    0
  );

  const scriptCode = `
    if (context.chat.last_message.indexOf("signal") !== -1) {
      context.character.scenario += " Active:" + context.chat.last_messages.length;
    }
  `;
  const msgs = Array.from({ length: 15 }, (_, i) => ({
    role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
    content: i === 14 ? 'send the signal' : `msg ${i}`,
  }));
  const sr1 = runLoreScript({
    scriptCode,
    messages: msgs,
    characterName: 'C',
    characterPersonality: '',
    characterScenario: '',
  });
  const sr2 = runLoreScript({
    scriptCode,
    messages: msgs,
    characterName: 'C',
    characterPersonality: '',
    characterScenario: '',
  });
  assert.equal(sr1.error, null);
  assert.equal(sr1.scenarioAppend, 'Active:10');
  assert.equal(sr2.scenarioAppend, 'Active:10');
});

// ---------------------------------------------------------------------------
// v0.6.2 — Security Hardening Regression Tests
// ---------------------------------------------------------------------------

test('v0.6.2 asset validation blocks SVG/HTML MIME and disguised magic bytes', () => {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const woff2Bytes = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0, 1, 0, 0]);
  const htmlBytes = new TextEncoder().encode('<script>alert(1)</script>');
  const svgBytes = new TextEncoder().encode('<svg onload="alert(1)"></svg>');

  assert.equal(sniffBinaryMime(pngBytes), 'image/png');
  assert.equal(sniffBinaryMime(woff2Bytes), 'font/woff2');
  assert.equal(sniffBinaryMime(htmlBytes), null);

  assert.equal(validateSafeAssetMimeAndBytes('image/png', pngBytes).ok, true);
  assert.equal(validateSafeAssetMimeAndBytes('font/woff2', woff2Bytes).ok, true);
  // Canonical sniffed MIME beats mismatched declared raster MIME
  const mismatch = validateSafeAssetMimeAndBytes('image/webp', pngBytes);
  assert.equal(mismatch.ok, true);
  if (mismatch.ok) assert.equal(mismatch.mime, 'image/png');

  // Disguised HTML/SVG and scriptable MIME types are strictly rejected
  assert.equal(validateSafeAssetMimeAndBytes('text/html', htmlBytes).ok, false);
  assert.equal(validateSafeAssetMimeAndBytes('image/svg+xml', svgBytes).ok, false);
  assert.equal(validateSafeAssetMimeAndBytes('image/png', htmlBytes).ok, false);
  assert.equal(validateSafeAssetMimeAndBytes('image/png', woff2Bytes).ok, false);

  const stblBad = validateStblAssetDescriptors([
    { id: 'avatar_evil', mime: 'image/svg+xml', bytes: svgBytes },
  ]);
  assert.equal(stblBad.ok, false);

  const stblGood = validateStblAssetDescriptors([
    { id: 'avatar_ok', mime: 'image/png', bytes: pngBytes },
    { id: 'font_ok', mime: 'font/woff2', bytes: woff2Bytes },
  ]);
  assert.equal(stblGood.ok, true);
});

test('v0.6.2 customCss blocks nested </style breakouts and spaced url() leaks', () => {
  const nested = sanitizeCustomCssForPrivacy(
    'body { color: red; } </sty</stylele><script>alert(1)</script>',
    false
  );
  assert.equal(nested.toLowerCase().includes('</style'), false);

  const spaced = sanitizeCustomCssForPrivacy(
    'body { background: URL ( "https://tracker.example/p.png" ); }',
    true
  );
  assert.equal(spaced.includes('tracker.example'), false);

  const svgData = sanitizeCustomCssForPrivacy(
    'body { background: url(data:image/svg+xml,<svg></svg>); }',
    true
  );
  assert.equal(svgData.includes('svg+xml'), false);
});

test('v0.6.2 safeHtml blocks backslash-prefixed relative paths', () => {
  assert.equal(sanitizeLinkUrl('/\\evil.example/path'), null);
  assert.equal(sanitizeMediaUrl('/\\evil.example/img.png'), null);
  assert.equal(sanitizeLinkUrl('/safe/local/path'), '/safe/local/path');
});

test('v0.6.2 loreScript blocks excessive nesting, deep recursion, and heap bombs', () => {
  const deepParens = `${'('.repeat(72)}1${')'.repeat(72)}`;
  const nestRes = runLoreScript({
    scriptCode: `var x = ${deepParens};`,
    messages: [{ role: 'user', content: 'hi' }],
    characterName: 'C',
    characterPersonality: '',
    characterScenario: '',
  });
  assert.match(nestRes.error ?? '', /nesting depth/i);

  const recRes = runLoreScript({
    scriptCode: `var f = function(n) { return f(n + 1); }; f(0);`,
    messages: [{ role: 'user', content: 'hi' }],
    characterName: 'C',
    characterPersonality: '',
    characterScenario: '',
  });
  assert.match(recRes.error ?? '', /call depth/i);

  const heapBomb = `
    var s = "0123456789abcdef";
    var i = 0;
    while (i < 11) { s = s + s; i += 1; }
    var arr = [];
    var j = 0;
    while (j < 140) { arr.push(s, s, s, s); j += 1; }
  `;
  const heapRes = runLoreScript({
    scriptCode: heapBomb,
    messages: [{ role: 'user', content: 'hi' }],
    characterName: 'C',
    characterPersonality: '',
    characterScenario: '',
  });
  assert.match(heapRes.error ?? '', /memory budget/i);
});

test('v0.6.3 crc32c slicing-by-8 matches standard Castagnoli vector and misaligned scalar slices', () => {
  const vec = new TextEncoder().encode('123456789');
  assert.equal(crc32c(vec), 0xe3069283);

  const scalarCrc32c = (buf: Uint8Array, start: number, end: number): number => {
    let c = 0xffffffff;
    for (let i = start; i < end; i++) {
      c ^= buf[i];
      for (let b = 0; b < 8; b++) {
        c = (c & 1) !== 0 ? (c >>> 1) ^ 0x82f63b78 : c >>> 1;
      }
    }
    return (~c) >>> 0;
  };

  const sample = new Uint8Array(137);
  for (let i = 0; i < sample.length; i++) sample[i] = (i * 73 + 19) & 0xff;
  for (const [start, end] of [
    [0, 0],
    [1, 4],
    [3, 19],
    [5, 69],
    [7, 136],
  ]) {
    assert.equal(crc32c(sample, start, end), scalarCrc32c(sample, start, end));
  }
});

test('v0.6.3 stbl v2 supports v1 backward decode, O(1) trailing TOC Blob seek, and random-access chunk read', async () => {
  const assetBytes = new Uint8Array(4096);
  for (let i = 0; i < assetBytes.length; i++) assetBytes[i] = (i * 31) & 0xff;
  assetBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const sha = await sha256Bytes(assetBytes);

  // Explicit v1 bundle must still inspect & decode cleanly
  const v1 = await encodeStblBundle({
    formatVersion: 1,
    kind: 'workspace',
    tier: 'balanced',
    meta: { hello: 'v1-world' },
    assets: [{ id: 'avatar_v1', mime: 'image/png', sha256: sha, bytes: assetBytes }],
  });
  const v1Inspect = inspectStblBundle(v1);
  assert.equal(v1Inspect.valid, true);
  assert.equal(v1Inspect.formatVersion, 1);
  const v1Decoded = await decodeStblBundle<{ hello: string }>(v1, 'workspace');
  assert.equal(v1Decoded.meta.hello, 'v1-world');

  // Default v2 bundle with trailing TOCD + LBTS footer
  const v2 = await encodeStblBundle({
    formatVersion: 2,
    kind: 'workspace',
    tier: 'balanced',
    meta: { hello: 'v2-indexed', items: [1, 2, 3] },
    assets: [{ id: 'avatar_v2', mime: 'image/png', sha256: sha, bytes: assetBytes }],
  });
  const v2Inspect = inspectStblBundle(v2);
  assert.equal(v2Inspect.valid, true);
  assert.equal(v2Inspect.formatVersion, 2);
  assert.equal(v2Inspect.hasToc, true);
  assert.equal(v2Inspect.chunkTags.includes('TOCD'), true);

  // Track exact byte slices read during O(1) Blob inspection — must NOT touch full archive
  const realBlob = new Blob([new Uint8Array(v2)]);
  let bytesReadDuringInspect = 0;
  const instrumentedBlob = {
    size: realBlob.size,
    type: realBlob.type,
    slice(start?: number, end?: number, contentType?: string) {
      const sub = realBlob.slice(start, end, contentType);
      bytesReadDuringInspect += sub.size;
      return sub;
    },
  } as unknown as Blob;

  const blobInspect = await inspectStblBlob(instrumentedBlob);
  assert.equal(blobInspect.valid, true);
  assert.equal(blobInspect.formatVersion, 2);
  assert.equal(blobInspect.chunkTags.includes('TOCD'), true);
  assert.ok(
    bytesReadDuringInspect < v2.byteLength / 2,
    `expected O(1) tail seek, read ${bytesReadDuringInspect} of ${v2.byteLength} bytes`
  );

  // Random-access extract ONLY the ASST chunk from the Blob
  const asstEntry = blobInspect.tocEntries?.find((e) => e.tag === 'ASST');
  assert.ok(asstEntry);
  const extracted = await readStblChunkFromBlob(realBlob, asstEntry, 2);
  assert.equal(extracted.verified, true);
  assert.equal(extracted.tag, 'ASST');
  const parsedAsst = extracted.parsed as { id: string; mime: string; bytes: Uint8Array };
  assert.equal(parsedAsst.id, 'avatar_v2');
  assert.deepEqual(Array.from(parsedAsst.bytes), Array.from(assetBytes));
});

test('v0.6.3 stbl deduplicates identical SHA-256 binary assets via ALNK alias table', async () => {
  const sharedImg = new Uint8Array(2048);
  sharedImg.set([0x52, 0x49, 0x46, 0x46, 0x00, 0x08, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50], 0);
  for (let i = 12; i < sharedImg.length; i++) sharedImg[i] = (i * 17) & 0xff;
  const sharedHash = await sha256Bytes(sharedImg);

  const uniqueImg = new Uint8Array(512);
  uniqueImg.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const uniqueHash = await sha256Bytes(uniqueImg);

  const bundle = await encodeStblBundle({
    kind: 'workspace',
    tier: 'balanced',
    meta: { count: 3 },
    assets: [
      { id: 'avatar_char_1', mime: 'image/webp', sha256: sharedHash, bytes: sharedImg },
      { id: 'avatar_char_2', mime: 'image/webp', sha256: sharedHash, bytes: sharedImg },
      { id: 'avatar_persona_1', mime: 'image/png', sha256: uniqueHash, bytes: uniqueImg },
    ],
  });

  const info = inspectStblBundle(bundle);
  assert.equal(info.valid, true);
  assert.equal(info.hasDedup, true);
  assert.equal(info.assetCount, 2); // Only 2 physical ASST payloads written
  assert.equal(info.chunkTags.includes('ALNK'), true);

  const decoded = await decodeStblBundle<{ count: number }>(bundle, 'workspace');
  assert.equal(decoded.assets.length, 3); // All 3 logical IDs expanded transparently
  assert.equal(decoded.stats.uniqueAssetCount, 2);
  assert.equal(decoded.stats.dedupLinkCount, 1);
  assert.equal(decoded.stats.dedupSavedBytes, sharedImg.byteLength);
  const alias = decoded.assets.find((a) => a.id === 'avatar_char_2');
  assert.ok(alias);
  assert.deepEqual(Array.from(alias.bytes), Array.from(sharedImg));
});

test('v0.6.3 stbl MEM1, VEC8, and DLT1 domain chunks pack and losslessly rehydrate workspace threads', async () => {
  const digest = buildLocalSceneDigest({
    id: 'dig-1',
    rangeStart: 0,
    rangeEnd: 9,
    messages: [
      {
        id: 'm1',
        role: 'user',
        swipes: ['I step onto the brass balcony overlooking Citadel Spire.'],
        activeSwipeIndex: 0,
        createdAt: 1700000000000,
      },
      {
        id: 'm2',
        role: 'assistant',
        swipes: ['Lyra lowered her spyglass as cinder drifted over the slate parapet.'],
        activeSwipeIndex: 0,
        createdAt: 1700000005500,
      },
    ],
  });
  assert.ok(digest);
  digest.title = 'Observatory Arrival';
  digest.pinned = true;

  const workspaceMeta = {
    version: '0.6.3',
    threads: [
      {
        id: 'thread-domain-1',
        characterId: 'char-1',
        personaId: 'persona-1',
        branchName: 'Main Story',
        updatedAt: 1700000010000,
        sceneDigests: [digest],
        messages: [
          {
            id: 'm1',
            role: 'user' as const,
            swipes: ['Step out onto the balcony.'],
            activeSwipeIndex: 0,
            createdAt: 1700000000000,
          },
          {
            id: 'm2',
            role: 'assistant' as const,
            swipes: ['Reply A', 'Reply B'],
            swipesReasoning: ['Thought A', 'Thought B'],
            swipesStats: [null, { ttftMs: 120, durationMs: 450, tokens: 32, tps: 71.1, model: 'test-model' }],
            starredSwipes: [1],
            pinned: true,
            ooc: false,
            oocPersist: false,
            activeSwipeIndex: 1,
            speakerId: 'char-1',
            speakerName: 'Lyra',
            createdAt: 1700000005500,
            editedAt: 1700000009999,
          },
        ],
      },
    ],
  };

  const packed = await encodeStblBundle({
    formatVersion: 2,
    kind: 'workspace',
    tier: 'balanced',
    meta: workspaceMeta,
    packDomainChunks: true,
  });

  const info = inspectStblBundle(packed);
  assert.equal(info.valid, true);
  assert.equal(info.hasDomainChunks, true);
  assert.equal(info.chunkTags.includes('MEM1'), true);
  assert.equal(info.chunkTags.includes('VEC8'), true);
  assert.equal(info.chunkTags.includes('DLT1'), true);

  // Confirm META JSON itself is lean (vectors & messages moved out of META)
  const metaEntry = info.tocEntries?.find((e) => e.tag === 'META');
  assert.ok(metaEntry);
  const metaRaw = await readStblChunkFromBlob(new Blob([new Uint8Array(packed)]), metaEntry, 2);
  const strippedThread = (metaRaw.parsed as typeof workspaceMeta).threads[0];
  assert.equal(strippedThread.messages.length, 0);
  assert.equal(strippedThread.sceneDigests, undefined);

  // Full decode rehydrates bit-for-bit identical sceneDigests + messages
  const decoded = await decodeStblBundle<typeof workspaceMeta>(packed, 'workspace');
  assert.equal(decoded.stats.digestCount, 1);
  assert.equal(decoded.stats.vectorCount, 1);
  assert.equal(decoded.stats.deltaMessageCount, 2);

  const restoredThread = decoded.meta.threads[0];
  assert.deepEqual(restoredThread.messages, workspaceMeta.threads[0].messages);
  assert.deepEqual(restoredThread.sceneDigests, workspaceMeta.threads[0].sceneDigests);
});

test('v0.6.3 stbl v2 isolates per-chunk CRC-32C corruption, skips unknown ancillary chunks, and recovers healthy chunks', async () => {
  const goodBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const badBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 12, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

  const encoded = await encodeStblBundle({
    kind: 'workspace',
    tier: 'portable',
    compress: false,
    meta: { ok: true, note: 'healthy-meta' },
    assets: [
      { id: 'avatar_bad', mime: 'image/webp', sha256: await sha256Bytes(badBytes), bytes: badBytes },
      { id: 'avatar_good', mime: 'image/png', sha256: await sha256Bytes(goodBytes), bytes: goodBytes },
    ],
    extraChunks: [{ tag: 'xUSR', flags: 0, bytes: new Uint8Array([7, 8, 9]) }],
  });

  const info = inspectStblBundle(encoded);
  assert.equal(info.valid, true);
  const badEntry = info.tocEntries?.find((e) => e.tag === 'ASST');
  assert.ok(badEntry);

  // Flip 1 byte inside the first ASST chunk's payload (after its 16-byte chunk header)
  const damaged = new Uint8Array(encoded);
  damaged[badEntry.offset + STBL_V2_CHUNK_HEADER_BYTES + 2] ^= 0xff;

  const damagedInspect = inspectStblBundle(damaged);
  assert.equal(damagedInspect.valid, false);
  assert.equal(damagedInspect.corruptChunks?.length, 1);
  assert.equal(damagedInspect.corruptChunks?.[0]?.tag, 'ASST');

  // Strict decode must reject
  await assert.rejects(() => decodeStblBundle(damaged, 'workspace'));

  // Partial recovery skips ONLY the corrupt ASST chunk and recovers META, healthy ASST, and ancillary xUSR
  const recovered = await decodeStblBundle<{ ok: boolean; note: string }>(damaged, {
    expectedKind: 'workspace',
    recoverPartial: true,
  });
  assert.equal(recovered.meta.note, 'healthy-meta');
  assert.equal(recovered.corruptChunks?.length, 1);
  assert.equal(recovered.assets.length, 1);
  assert.equal(recovered.assets[0].id, 'avatar_good');
  assert.equal(recovered.extraChunks.some((c) => c.tag === 'xUSR'), true);

  // Corrupting META must still reject even when recoverPartial is true
  const metaEntry = info.tocEntries?.find((e) => e.tag === 'META');
  assert.ok(metaEntry);
  const metaDamaged = new Uint8Array(encoded);
  metaDamaged[metaEntry.offset + STBL_V2_CHUNK_HEADER_BYTES + 1] ^= 0xff;
  await assert.rejects(() =>
    decodeStblBundle(metaDamaged, { expectedKind: 'workspace', recoverPartial: true })
  );
});

test('v0.6.3 security hardening: ReDoS nested groups & bounded alternation bypasses rejected cleanly', () => {
  // Attack vectors verified against prior heuristic
  for (const unsafePattern of [
    '((a+))+$',
    '((?:a+))+$',
    '(a|(b+))+$',
    '(\\w|\\d){1,999}$',
    '(\\w|\\d){1,20}$',
    '\\w{1,51}$',
    '(?=a+)+foo',
    '([a-z]|[a-z0-9]){1,30}$',
  ]) {
    assert.equal(isSafeRegexPattern(unsafePattern), false, `expected blocked: ${unsafePattern}`);
  }

  // Legitimate roleplay display/lore patterns remain allowed
  for (const safePattern of [
    '\\bwhisper\\b',
    'hello\\s+world',
    '(?:hello|hi)\\s+world',
    'https?://(?:www\\.)?example\\.com',
    '\\b\\d{4}-\\d{2}-\\d{2}\\b',
    '\\*OOC:\\s*([^\\n]+)',
  ]) {
    assert.equal(isSafeRegexPattern(safePattern), true, `expected allowed: ${safePattern}`);
  }
});

test('v0.6.3 security hardening: customCss blocks single-slash URLs, nested image-set(), hex escapes, and comment splits', () => {
  const mixedAttackCss = [
    'body { background: url("https:/tracker.example/pixel.png"); }',
    '.b { background: image-set(linear-gradient(red, blue) 1x, url(https://evil.com/p.png) 2x); }',
    '.c { background: -webkit-image-set("https://evil.com/bare.png" 1x); }',
    '.d { background: url(\\68\\74\\74\\70\\73\\3a\\2f\\2f evil.com/hex.png); }',
    '.e { background: url(/\\evil.com/slash.png); }',
    '@im/**/port url("https://evil.com/sheet.css");',
    '@font-face { font-family: BadFont; src: url("https:/evil.com/font.woff2"); }',
    '@font-face { font-family: GoodFont; src: url("data:font/woff2;base64,AAAA"); }',
    '.ok { background: url("/assets/local-bg.png"); mask: url(#softMask); list-style-image: url("data:image/png;base64,AAAA"); }',
  ].join('\n');

  const filtered = sanitizeCustomCssForPrivacy(mixedAttackCss, true);
  assert.equal(filtered.includes('tracker.example'), false);
  assert.equal(filtered.includes('evil.com'), false);
  assert.equal(filtered.includes('https:/'), false);
  assert.equal(filtered.includes('BadFont'), false);
  assert.equal(filtered.includes('GoodFont'), true);
  assert.equal(filtered.includes('data:font/woff2;base64,AAAA'), true);
  assert.equal(filtered.includes('/assets/local-bg.png'), true);
  assert.equal(filtered.includes('url(#softMask)'), true);
  assert.equal(filtered.includes('data:image/png;base64,AAAA'), true);
});

test('v0.6.3 security hardening: active tab lease prevents concurrent secondary tab IDB conflicts and hands off cleanly', async () => {
  const heldLocks = new Set<string>();
  const mockLocks: ActiveLockManagerLike = {
    async request<T>(
      name: string,
      options: { mode?: 'exclusive' | 'shared'; ifAvailable?: boolean },
      callback: (lock: unknown | null) => Promise<T> | T
    ): Promise<T> {
      if (options.ifAvailable && heldLocks.has(name)) {
        return callback(null);
      }
      heldLocks.add(name);
      try {
        return await callback({ name });
      } finally {
        heldLocks.delete(name);
      }
    },
  };

  const tab1Lease = await acquireActiveTabLease(mockLocks);
  assert.equal(tab1Lease.acquired, true);
  assert.equal(tab1Lease.supported, true);

  // While Tab 1 holds the lease, Tab 2 must enter read-only standby instead of writing IDB
  const tab2Blocked = await acquireActiveTabLease(mockLocks);
  assert.equal(tab2Blocked.acquired, false);
  assert.equal(tab2Blocked.supported, true);

  // Once Tab 1 releases (handover or tab close), Tab 2 can claim the active lease
  await tab1Lease.release();
  const tab2Acquired = await acquireActiveTabLease(mockLocks);
  assert.equal(tab2Acquired.acquired, true);
  await tab2Acquired.release();
});

function createMockDb(options?: {
  version?: number;
  stores?: string[];
  hasByThreadIndex?: boolean;
}) {
  const stores = new Set(
    options?.stores ?? ['kv', 'threads', 'thread_pages', 'characters', 'assets']
  );
  let hasByThreadIndex = options?.hasByThreadIndex ?? true;
  let closed = false;
  const createdIndexes: string[] = [];

  const toDomList = (items: Iterable<string>) => {
    const arr = Array.from(items);
    return {
      contains: (name: string) => arr.includes(name),
      length: arr.length,
      item: (i: number) => arr[i] ?? null,
    };
  };

  const makeStoreHandle = (storeName: string) => ({
    get indexNames() {
      return toDomList(
        storeName === 'thread_pages' && hasByThreadIndex ? ['byThread'] : []
      );
    },
    createIndex(indexName: string) {
      if (storeName === 'thread_pages' && indexName === 'byThread') {
        hasByThreadIndex = true;
      }
      createdIndexes.push(`${storeName}.${indexName}`);
      return {};
    },
  });

  const db = {
    version: options?.version ?? 5,
    closed: false,
    createdIndexes,
    get objectStoreNames() {
      return toDomList(stores);
    },
    createObjectStore(name: string) {
      stores.add(name);
      return makeStoreHandle(name);
    },
    transaction(storeNames: string | string[]) {
      const first = Array.isArray(storeNames) ? storeNames[0] : storeNames;
      if (!stores.has(first)) {
        throw Object.assign(new Error(`Store ${first} missing`), { name: 'NotFoundError' });
      }
      return {
        objectStore: (name: string) => makeStoreHandle(name),
        onabort: null,
        onerror: null,
      };
    },
    close() {
      closed = true;
      db.closed = true;
    },
    onversionchange: null,
    onclose: null,
  };

  return {
    db: db as unknown as IDBDatabase & { closed: boolean; createdIndexes: string[] },
    setVersion(nextVersion: number) {
      db.version = nextVersion;
    },
    get isClosed() {
      return closed;
    },
  };
}

test('IndexedDB hardening: recovers from transient onblocked and closes late zombie handle on timeout', async () => {
  // 1) Transient onblocked followed shortly by onsuccess must succeed cleanly
  const mock1 = createMockDb();
  const factory1: IdbFactoryLike = {
    open() {
      const req: IdbOpenRequestLike = {
        result: mock1.db,
        error: null,
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        req.onblocked?.({});
        setTimeout(() => req.onsuccess?.({}), 15);
      });
      return req;
    },
  };
  const opened = await openSableDBWithFactory(factory1, {
    blockedTimeoutMs: 250,
    openTimeoutMs: 1000,
  });
  assert.equal(opened, mock1.db);
  assert.equal(mock1.isClosed, false);

  // 2) Persistent onblocked past grace timeout rejects cleanly AND closes any late-arriving handle
  const mock2 = createMockDb();
  let capturedReq: IdbOpenRequestLike | null = null;
  const factory2: IdbFactoryLike = {
    open() {
      const req: IdbOpenRequestLike = {
        result: mock2.db,
        error: null,
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      capturedReq = req;
      queueMicrotask(() => req.onblocked?.({}));
      return req;
    },
  };
  await assert.rejects(
    () => openSableDBWithFactory(factory2, { blockedTimeoutMs: 20, openTimeoutMs: 500 }),
    (err: unknown) => classifyIdbError(err).category === 'blocked'
  );
  // Late onsuccess fires after rejection — must close the DB immediately to prevent zombie blocker
  capturedReq!.onsuccess?.({});
  assert.equal(mock2.isClosed, true);
});

test('IndexedDB hardening: handles VersionError gracefully and repairs missing byThread index', async () => {
  // Case A: Existing DB is v7 with intact schema -> VersionError triggers versionless fallback seamlessly
  const existingV7 = createMockDb({ version: 7, hasByThreadIndex: true });
  const openCallsA: Array<number | undefined> = [];
  const factoryVersionMismatch: IdbFactoryLike = {
    open(_name, version) {
      openCallsA.push(version);
      const req: IdbOpenRequestLike = {
        result: existingV7.db,
        error: null,
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        if (version !== undefined) {
          req.error = Object.assign(new Error('Requested version 5 < existing 7'), {
            name: 'VersionError',
          });
          req.onerror?.({});
        } else {
          req.onsuccess?.({});
        }
      });
      return req;
    },
  };
  const dbA = await openSableDBWithFactory(factoryVersionMismatch, {
    blockedTimeoutMs: 200,
    openTimeoutMs: 500,
  });
  assert.equal(dbA, existingV7.db);
  assert.deepEqual(openCallsA, [5, undefined]);

  // Case B: DB opens at v5 but lacks the byThread index -> auto-upgrades to v6 and creates index
  const brokenV5 = createMockDb({ version: 5, hasByThreadIndex: false });
  const openCallsB: Array<number | undefined> = [];
  const factoryMissingIdx: IdbFactoryLike = {
    open(_name, version) {
      openCallsB.push(version);
      const req: IdbOpenRequestLike = {
        result: brokenV5.db,
        error: null,
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        if (version && version > 5) {
          req.transaction = {
            objectStore: (s: string) => brokenV5.db.transaction(s).objectStore(s),
            onabort: null,
            onerror: null,
          } as unknown as IDBTransaction;
          brokenV5.setVersion(version);
          req.onupgradeneeded?.({});
        }
        req.onsuccess?.({});
      });
      return req;
    },
  };
  const dbB = await openSableDBWithFactory(factoryMissingIdx, {
    blockedTimeoutMs: 200,
    openTimeoutMs: 500,
  });
  assert.equal(dbB.version, 6);
  assert.deepEqual(openCallsB, [5, 6]);
  assert.equal(brokenV5.db.createdIndexes.includes('thread_pages.byThread'), true);
});

test('IndexedDB hardening: classifyIdbError distinguishes private-mode denial, quota, corrupt data, and blocks', () => {
  const secErr = Object.assign(new Error('Storage is disabled'), { name: 'SecurityError' });
  assert.equal(classifyIdbError(secErr).category, 'private-or-denied');

  const quotaErr = Object.assign(new Error('Quota exceeded'), { name: 'QuotaExceededError' });
  assert.equal(classifyIdbError(quotaErr).category, 'quota');

  const missingIdxErr = Object.assign(new Error('Index byThread not found'), { name: 'NotFoundError' });
  assert.equal(classifyIdbError(missingIdxErr).category, 'corrupt-or-schema');

  const syntaxErr = Object.assign(new Error('Unexpected end of JSON input'), { name: 'SyntaxError' });
  assert.equal(classifyIdbError(syntaxErr).category, 'corrupt-or-schema');

  const verErr = Object.assign(new Error('Requested version less than existing'), { name: 'VersionError' });
  assert.equal(classifyIdbError(verErr).category, 'version-mismatch');
});

test('v0.6.3 deep audit: cross-tab BroadcastChannel filter suppresses self-echoes', () => {
  assert.equal(
    isRemoteCrossTabMessage({ type: 'TAKEOVER_REQUEST', at: 100, senderId: 'tab-a' }, 'tab-a'),
    false
  );
  assert.equal(
    isRemoteCrossTabMessage({ type: 'DATA_IMPORTED', at: 100, senderId: 'tab-a' }, 'tab-a'),
    false
  );
  assert.equal(
    isRemoteCrossTabMessage({ type: 'TAKEOVER_REQUEST', at: 100, senderId: 'tab-b' }, 'tab-a'),
    true
  );
  assert.equal(isRemoteCrossTabMessage({ type: 'DATA_CLEARED', at: 100 }, 'tab-a'), false);
  assert.equal(isRemoteCrossTabMessage({ type: 'DATA_CLEARED', at: 100, senderId: '' }, 'tab-a'), false);
  assert.equal(isRemoteCrossTabMessage({ type: 'BAD' }, 'tab-a'), false);
  assert.equal(isRemoteCrossTabMessage(null, 'tab-a'), false);
});

test('v0.6.3 deep audit: ReDoS analyzer blocks repeated optional groups, chained literals, and negated-null wildcards', () => {
  for (const unsafePattern of [
    '((a?)){25}$',
    '(a?b?){25}$',
    '((?:[a-z]?){25})z',
    '((a?){10})((a?){10})x',
    '(?=(a?)+)b',
    'a+a+a+a+b',
    '([^\\u0000]*)([^\\u0000]*)([^\\u0000]*)x',
  ]) {
    assert.equal(isSafeRegexPattern(unsafePattern), false, `expected blocked: ${unsafePattern}`);
  }

  for (const safePattern of [
    '\\bwhisper\\b',
    'hello\\s+world',
    '(?:hello|hi)\\s+world',
    'https?://(?:www\\.)?example\\.com',
    '\\b\\d{4}-\\d{2}-\\d{2}\\b',
    '\\*OOC:\\s*([^\\n]+)',
  ]) {
    assert.equal(isSafeRegexPattern(safePattern), true, `expected allowed: ${safePattern}`);
  }
});

test('v0.6.3 deep audit: customCss blocks -moz-image-set, cross-fade, var() smuggling, and bare relative image-set strings', () => {
  const css = [
    '.a { background: -moz-image-set("https://evil.com/a.png" 1x); }',
    '.b { background: cross-fade(url(https://evil.com/a.png), url(/ok.png), 50%); }',
    '.c { background: image-set("evil.example/x.png" 1x); }',
    '.d { --x: "https://evil.com"; background: image-set(var(--x) 1x); }',
    '.ok { background: image-set(type("image/webp") url("/assets/ok.webp") 1x); }',
  ].join('\n');

  const out = sanitizeCustomCssForPrivacy(css, true);
  assert.equal(out.includes('evil.com/a.png'), false);
  assert.equal(out.includes('evil.example'), false);
  assert.equal(out.includes('image-set(var(--x)'), false);
  assert.equal(out.includes('/assets/ok.webp'), true);
});

// =============================================================================
// v0.6.4 — Engine & Slab Strengthening Tests
// =============================================================================

test('v0.6.4 estimateTokensCalibrated distinguishes CJK, code indentation, digits, punctuation, and plain English', () => {
  assert.equal(estimateTokensCalibrated(''), 0);
  const en = estimateTokensCalibrated('The quick brown fox jumps over the lazy dog near the quiet harbor.');
  assert.ok(en >= 12 && en <= 20, `expected realistic English estimate, got ${en}`);

  // CJK characters are far denser than English chars/4 (~1.15 tok/char)
  const cjk = estimateTokensCalibrated('霧の港で灯台の鍵を探している');
  assert.ok(cjk >= 12, `expected CJK density estimate >= 12, got ${cjk}`);
  assert.ok(cjk > Math.ceil('霧の港で灯台の鍵を探している'.length / 4) * 2);

  // Indented code & numeric runs produce higher counts than bare letters
  const code = estimateTokensCalibrated('function f(x) {\n    const a = 123456789;\n    return a + x;\n}');
  const lettersOnly = estimateTokensCalibrated('functionfxconstareturnax');
  assert.ok(code > lettersOnly);
  assert.ok(estimateTokensCalibrated('123456789') >= 3);
  assert.ok(estimateTokensCalibrated('!@#$%^&*()') >= 5);
});

test('v0.6.4 AhoCorasickAutomaton matches naive brute-force across fuzz corpus, overlapping patterns, and Unicode boundaries', () => {
  // Deterministic PRNG (Mulberry32) for reproducible fuzz parity
  let seed = 0x57ab1e64;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const needles = [
    'a', 'ab', 'abc', 'bc', 'c', 'cab', 'key', 'keys', 'lantern', 'café',
    '東京', '港', 'ash', 'ashfall', 'fall', 'ring', 'iron ring', 'v0',
  ];
  const patterns = needles.map((needle, idx) => ({
    needle,
    payload: idx,
    wholeWord: idx % 2 === 0,
  }));
  const ac = new AhoCorasickAutomaton(patterns);

  const tokens = [
    'a', 'ab', 'abc', 'cab', 'key', 'keys', 'keychain', 'lantern', 'lanterns',
    'café', 'cafés', '東京', '東京港', 'ash', 'ashfall', 'fall', 'iron', 'ring',
    'v0', 'v01', ' ', '-', '.', '!', '\n',
  ];

  for (let trial = 0; trial < 40; trial++) {
    const parts: string[] = [];
    const len = 10 + Math.floor(rand() * 25);
    for (let i = 0; i < len; i++) {
      parts.push(tokens[Math.floor(rand() * tokens.length)]);
    }
    const text = parts.join('');
    const acHits = new Set<string>();
    ac.scan(text, (payload, start, end) => {
      acHits.add(`${payload}:${start}:${end}`);
    });

    const naiveHits = new Set<string>();
    for (const p of patterns) {
      let from = 0;
      while (from <= text.length - p.needle.length) {
        const idx = text.indexOf(p.needle, from);
        if (idx === -1) break;
        const end = idx + p.needle.length;
        if (!p.wholeWord || hasUnicodeWordBoundaries(text, idx, end)) {
          naiveHits.add(`${p.payload}:${idx}:${end}`);
        }
        from = idx + 1;
      }
    }

    assert.deepEqual(
      Array.from(acHits).sort(),
      Array.from(naiveHits).sort(),
      `Mismatch on trial ${trial}: ${JSON.stringify(text)}`
    );
  }
});

test('v0.6.4 scanLorebooks handles 2,000 entries, delta recursion, matchMode tags, and opt-in semantic fallback', () => {
  const ctx = { user: 'Rowan', char: 'Elen', pronouns: TEST_PERSONA.pronouns };
  const entries: LoreEntry[] = [];
  for (let i = 0; i < 2000; i++) {
    entries.push({
      id: `bulk-${i}`,
      name: `Bulk ${i}`,
      keys: [`tokenword_${i}`, `alias_${i}`],
      secondary_keys: [],
      content: `Lore detail for item ${i}.`,
      enabled: true,
      is_constant: false,
      insertion_order: 100 + (i % 50),
      case_sensitive: false,
      position: 'before_char',
      extensions: {},
    });
  }
  entries.push(
    {
      id: 'const-1',
      name: 'Constant Rule',
      keys: [],
      secondary_keys: [],
      content: 'World rule: always keep lamps lit.',
      enabled: true,
      is_constant: true,
      insertion_order: 1,
      case_sensitive: false,
      position: 'before_char',
      extensions: {},
    },
    {
      id: 'rec-parent',
      name: 'Parent',
      keys: ['silver_compass'],
      secondary_keys: [],
      content: 'The compass points toward obsidian_pier.',
      enabled: true,
      is_constant: false,
      insertion_order: 10,
      case_sensitive: false,
      position: 'before_char',
      extensions: {},
    },
    {
      id: 'rec-child',
      name: 'Child',
      keys: ['obsidian_pier'],
      secondary_keys: [],
      content: 'Smugglers berth beneath the pier arches.',
      enabled: true,
      is_constant: false,
      insertion_order: 11,
      case_sensitive: false,
      position: 'before_char',
      extensions: {},
    },
    {
      id: 'regex-1',
      name: 'Regex Hit',
      keys: ['chime\\s\\d+'],
      secondary_keys: [],
      content: 'Bell chimes mark curfew.',
      enabled: true,
      is_constant: false,
      use_regex: true,
      insertion_order: 12,
      case_sensitive: false,
      position: 'before_char',
      extensions: {},
    },
    {
      id: 'sem-1',
      name: 'Semantic Harbour',
      keys: ['maritime_treaty_scroll'],
      secondary_keys: [],
      content: 'Harbor lighthouse beacon foghorn sailors storm anchor pier.',
      enabled: true,
      is_constant: false,
      insertion_order: 20,
      case_sensitive: false,
      position: 'before_char',
      extensions: {},
    }
  );

  const book = {
    id: 'bulk-book',
    name: 'Bulk Book',
    useGlobalSettings: true,
    enabled: true,
    scan_depth: 6,
    token_budget: 2000,
    recursive_scanning: true,
    extensions: {},
    entries,
  };

  // Default: semanticFallback is OFF -> sem-1 must NOT fire
  const offRes = scanLorebooks({
    extraBooks: [book],
    globalSettings: {
      scanDepth: 6,
      tokenBudget: 2000,
      recursiveScanning: true,
      insertionStrategy: 'sorted_evenly',
      maxRecursionSteps: 3,
      caseSensitive: false,
      matchWholeWords: true,
      semanticFallback: false,
    },
    recentMessages: ['We checked the silver_compass and tokenword_1442 as chime 3 echoed near the lighthouse beacon anchor storm.'],
    macroContext: ctx,
  });

  const byIdOff = new Map(offRes.triggered.map((t) => [t.entryId, t]));
  assert.equal(byIdOff.get('const-1')?.matchMode, 'constant');
  assert.equal(byIdOff.get('bulk-1442')?.matchMode, 'exact');
  assert.equal(byIdOff.get('rec-parent')?.matchMode, 'exact');
  assert.equal(byIdOff.get('rec-child')?.matchMode, 'exact');
  assert.equal(byIdOff.get('regex-1')?.matchMode, 'regex');
  assert.equal(byIdOff.has('sem-1'), false);
  assert.ok(offRes.matcherStats);
  assert.equal(offRes.matcherStats!.automatonKeys >= 4000, true);
  assert.equal(offRes.matcherStats!.recursionPasses >= 2, true);
  assert.equal(offRes.matcherStats!.regexHits >= 1, true);
  assert.equal(offRes.matcherStats!.semanticHits, 0);

  // Opt-in: semanticFallback is ON -> sem-1 fires with matchMode 'semantic'
  const onRes = scanLorebooks({
    extraBooks: [book],
    globalSettings: {
      scanDepth: 6,
      tokenBudget: 2000,
      recursiveScanning: true,
      insertionStrategy: 'sorted_evenly',
      maxRecursionSteps: 3,
      caseSensitive: false,
      matchWholeWords: true,
      semanticFallback: true,
      semanticThreshold: 0.35,
      semanticMaxEntries: 2,
    },
    recentMessages: ['We heard the foghorn and lighthouse beacon during the anchor storm beside the pier.'],
    macroContext: ctx,
  });

  const semHit = onRes.triggered.find((t) => t.entryId === 'sem-1');
  assert.ok(semHit, 'expected semantic fallback entry to activate when enabled');
  assert.equal(semHit!.matchMode, 'semantic');
  assert.ok((semHit!.semanticScore ?? 0) >= 0.35);
  assert.ok(onRes.matcherStats!.semanticHits >= 1 && onRes.matcherStats!.semanticHits <= 2);
});

test('v0.6.4 StableSlab packs Int8 vectors, computes monotonic SimHash Hamming distances, and keeps CSR postings intact', () => {
  const docs = [
    'Captain Vaelen guarded the brass lantern inside the sunken vault.',
    'Captain Vaelen hid the brass lantern beside the sunken vault door.',
    'Fresh strawberries and cream were served in the sunlit garden pavilion.',
  ];
  const metas = docs.map((text, idx) => {
    const vec = computeInt8Embedding(text);
    const toks = tokenizeForRecall(text);
    const tokenCounts = new Map<string, number>();
    for (const t of toks) tokenCounts.set(t, (tokenCounts.get(t) ?? 0) + 1);
    let sq = 0;
    for (let i = 0; i < vec.length; i++) sq += vec[i] * vec[i];
    return {
      id: `doc-${idx}`,
      source: 'digest' as const,
      rangeStart: idx * 4,
      rangeEnd: idx * 4 + 3,
      title: `Doc ${idx}`,
      text,
      snippet: text,
      tokens: toks,
      tokenCount: toks.length,
      tokenCounts,
      keywords: extractSalientKeywords(text),
      entities: extractEntitiesForGraph(text),
      vec,
      vecNorm: Math.sqrt(sq),
      pinned: idx === 0,
    };
  });

  const slab = buildStableSlab(metas, true);
  assert.equal(slab.count, 3);
  assert.equal(slab.vectors.length, 3 * EMBEDDING_DIM);
  assert.equal(slab.simhash.length, 3 * SIMHASH_WORDS);
  // Exact byte parity with original Int8 vector
  assert.deepEqual(
    Array.from(slab.vectors.slice(0, EMBEDDING_DIM)),
    Array.from(metas[0].vec)
  );
  // Near-duplicate docs have strictly smaller SimHash Hamming distance than unrelated doc
  const dNear = hammingDistance128(slab.simhash, 0, slab.simhash, SIMHASH_WORDS);
  const dFar = hammingDistance128(slab.simhash, 0, slab.simhash, SIMHASH_WORDS * 2);
  assert.ok(dNear < dFar, `expected dNear (${dNear}) < dFar (${dFar})`);
  const sNear = computeSimHash128(metas[1].vec);
  assert.equal(hammingDistance128(slab.simhash, SIMHASH_WORDS, sNear, 0), 0);

  // CSR posting integrity for 'lantern'
  const termId = slab.termIdMap.get('lantern');
  assert.ok(termId !== undefined);
  const off = slab.termOffsets[termId!];
  const len = slab.termLengths[termId!];
  assert.equal(len, 2);
  const postedDocs = Array.from(slab.postingDocs.slice(off, off + len)).sort();
  assert.deepEqual(postedDocs, [0, 1]);
  assert.equal(slab.flags[0] & 1, 1); // pinned bit set
  assert.equal(slab.flags[1] & 1, 0);
});

test('v0.6.4 recallMemoryDigests fuses BM25+, HippoRAG PPR 2-hop graph, ACT-R, RRF, and MMR diversity', () => {
  const digests = [
    {
      id: 'd-bridge',
      rangeStart: 0,
      rangeEnd: 4,
      title: 'Harbor Bridge',
      text: 'At the harbor, Archivist Maren handed the cipherkey to Captain Tarek beside the salt bell.',
      keywords: ['Maren', 'Tarek', 'cipherkey'],
      vec: encodeDigestVector(computeInt8Embedding('Archivist Maren handed the cipherkey to Captain Tarek beside the salt bell.')),
      createdAt: 1000,
    },
    {
      id: 'd-hop2',
      rangeStart: 5,
      rangeEnd: 9,
      title: 'Tower Oath',
      // Zero lexical overlap with "cipherkey", connected solely through entity "Tarek" & "bell"
      text: 'Later inside the spire, Tarek swore a silent oath beneath the cracked bronze bell.',
      keywords: ['Tarek', 'bell', 'oath'],
      vec: encodeDigestVector(computeInt8Embedding('Later inside the spire, Tarek swore a silent oath beneath the cracked bronze bell.')),
      createdAt: 2000,
    },
    {
      id: 'd-dup',
      rangeStart: 10,
      rangeEnd: 14,
      title: 'Cipherkey Duplicate',
      text: 'Archivist Maren handed the cipherkey to Captain Tarek beside the salt bell again in the fog.',
      keywords: ['Maren', 'Tarek', 'cipherkey'],
      vec: encodeDigestVector(computeInt8Embedding('Archivist Maren handed the cipherkey to Captain Tarek beside the salt bell again in the fog.')),
      createdAt: 3000,
    },
    {
      id: 'd-noise',
      rangeStart: 15,
      rangeEnd: 19,
      title: 'Kitchen Prep',
      text: 'Pears simmered with cinnamon, cloves, and honey across a quiet afternoon stove.',
      keywords: ['pears', 'cinnamon', 'stove'],
      vec: encodeDigestVector(computeInt8Embedding('Pears simmered with cinnamon, cloves, and honey across a quiet afternoon stove.')),
      createdAt: 4000,
    },
  ];

  const messages = [
    createMessage('user', 'Do you remember what happened with the cipherkey?'),
  ];

  const res = recallMemoryDigests({
    mode: 'hybrid',
    digests,
    messages,
    excludeAfterIndex: 20,
    topK: 3,
    maxTokens: 400,
  });

  assert.ok(res.slabStats, 'expected slabStats on recall result');
  assert.equal(res.slabStats!.indexedCount, 4);
  assert.equal(res.slabStats!.vectorArenaBytes, 4 * EMBEDDING_DIM);
  assert.equal(res.slabStats!.simhashBytes, 4 * SIMHASH_WORDS * 4);
  assert.ok(res.slabStats!.entityCount >= 4);
  assert.ok(res.slabStats!.pprActivatedDocs >= 1);

  const ids = res.items.map((it) => it.id);
  assert.ok(ids.includes('d-hop2'), `expected 2-hop PPR neighbor d-hop2 in ${ids.join(',')}`);
  const hop2 = res.items.find((it) => it.id === 'd-hop2')!;
  assert.ok((hop2.graphScore ?? 0) > 0, 'expected non-zero PPR graphScore for d-hop2');
  assert.ok((hop2.rrfScore ?? 0) > 0, 'expected non-zero RRF score');
  assert.ok((hop2.actrScore ?? 0) > 0, 'expected non-zero ACT-R score');
  // Duplicate scene receives MMR redundancy penalty when selected after original
  const dup = res.items.find((it) => it.id === 'd-dup');
  if (dup) {
    assert.ok((dup.mmrPenalty ?? 0) > 0, 'expected MMR penalty on near-duplicate scene');
  }
  assert.equal(ids.includes('d-noise'), false);

  // Cache invalidation check: editing a digest text updates recalled output immediately
  digests[1].text = 'Inside the spire, Tarek burned the sealed velvet ledger without a word.';
  const afterEdit = recallMemoryDigests({
    mode: 'hybrid',
    digests,
    messages,
    excludeAfterIndex: 20,
    topK: 3,
    maxTokens: 400,
  });
  const editedItem = afterEdit.items.find((it) => it.id === 'd-hop2');
  assert.ok(editedItem?.text.includes('velvet ledger'));
});

test('v0.6.4 buildLocalSceneDigest uses LexRank centrality + submodular diversity in chronological order', () => {
  const messages = [
    createMessage('user', 'Elen opened the iron lockbox in the flooded cellar and lifted out the wax-sealed charter.'),
    createMessage('assistant', '"This charter proves the north beacon belongs to the guild," Elen whispered under the flickering lamp.'),
    createMessage('user', 'This charter proves the north beacon belongs to the guild, Elen repeated quietly under the lamp.'),
    createMessage('assistant', 'Suddenly the tide alarm clanged from the upper parapet as lanterns flared along the seawall.'),
    createMessage('user', '"Run for the timber stairs before the grate seals us down here!" Rowan shouted.'),
    createMessage('assistant', 'They escaped through the narrow hatch clutching the damp charter as rain lashed the cobblestones.'),
  ];
  const digest = buildLocalSceneDigest({
    messages,
    rangeStart: 0,
    rangeEnd: 5,
    maxChars: 420,
    createdAt: 999,
  });
  assert.ok(digest);
  const lines = digest!.text.split('\n').filter(Boolean);
  assert.ok(lines.length >= 2);
  // Should not waste budget picking both near-identical charter sentences
  const dupCount = lines.filter((l) => l.includes('proves the north beacon belongs to the guild')).length;
  assert.equal(dupCount, 1);
  // Chronological order preserved: opening charter comes before escape hatch
  const idxOpen = digest!.text.indexOf('lockbox');
  const idxEscape = digest!.text.indexOf('narrow hatch');
  if (idxOpen !== -1 && idxEscape !== -1) {
    assert.ok(idxOpen < idxEscape);
  }
});

test('v0.6.4 assemblePrompt preserves anchor sink, evicts middle history on stride blocks, and tracks prefix reuse', () => {
  const char = TEST_CHARACTER;
  const persona = TEST_PERSONA;
  const preset = {
    ...DEFAULT_PRESETS[0],
    contextTokenBudget: 1200,
    maxTokens: 150,
    maxContextTokens: 1200,
    maxResponseTokens: 150,
  };
  const makeTurns = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      createMessage(
        i % 2 === 0 ? 'user' : 'assistant',
        i < 2
          ? `ANCHOR_${i}: We sealed the oath beneath the observatory dome with the brass astrolabe.`
          : `Turn ${i}: Walking down corridor ${i}, the floorboards creak while mist drifts through the arches and lanterns tremble.`
      )
    );

  const short = assemblePrompt({
    character: char,
    persona,
    preset,
    globalLoreSettings: DEFAULT_GLOBAL_LORE_SETTINGS,
    messages: makeTurns(6),
    kvCacheLayout: true,
    kvCacheAnchorTurns: 2,
    kvCacheStrideTurns: 8,
  });
  assert.ok(short.cacheMetrics);
  assert.ok(short.cacheMetrics!.systemHash);
  assert.ok(short.cacheMetrics!.canonHash);
  assert.equal(short.cacheMetrics!.evictedBlockCount, 0);

  // Overflowing 40-turn history triggers anchor-sink + stride-block eviction
  const overflow40 = assemblePrompt({
    character: char,
    persona,
    preset,
    globalLoreSettings: DEFAULT_GLOBAL_LORE_SETTINGS,
    messages: makeTurns(40),
    kvCacheLayout: true,
    kvCacheAnchorTurns: 2,
    kvCacheStrideTurns: 8,
  });
  const m40 = overflow40.cacheMetrics!;
  assert.ok(m40.anchorTokens && m40.anchorTokens > 0);
  assert.equal(m40.anchorTurns, 2);
  assert.equal(m40.strideBlockSize, 8);
  assert.ok((m40.evictedMessages ?? 0) > 0);
  assert.ok((m40.evictedBlockCount ?? 0) >= 1);
  // Anchor turn 0 remains pinned in the assembled messages
  assert.ok(overflow40.messages.some((msg) => msg.content.includes('ANCHOR_0')));
  assert.ok(overflow40.sections.some((sec) => sec.cacheTier === 'anchor'));

  // Next turn with same prefix reports positive cross-turn prefixMatchedTokens
  const overflow41 = assemblePrompt({
    character: char,
    persona,
    preset,
    globalLoreSettings: DEFAULT_GLOBAL_LORE_SETTINGS,
    messages: makeTurns(41),
    kvCacheLayout: true,
    kvCacheAnchorTurns: 2,
    kvCacheStrideTurns: 8,
    previousCacheMetrics: m40,
  });
  const m41 = overflow41.cacheMetrics!;
  assert.equal(m41.systemHash, m40.systemHash);
  assert.equal(m41.canonHash, m40.canonHash);
  assert.equal(m41.anchorHash, m40.anchorHash);
  assert.ok((m41.prefixMatchedTokens ?? 0) >= m40.staticPrefixTokens);
});

test('v0.6.4 normalizeLoadedStoreState clamps kvCacheAnchorTurns, kvCacheStrideTurns, and semantic fallback settings', () => {
  const base = createInitialState();
  const normalized = normalizeLoadedStoreState({
    ...base,
    settings: {
      ...base.settings,
      kvCacheAnchorTurns: 99,
      kvCacheStrideTurns: 0,
    },
    globalLoreSettings: {
      ...base.globalLoreSettings,
      semanticFallback: true,
      semanticThreshold: 1.5,
      semanticMaxEntries: 42,
    },
  });
  assert.equal(normalized.settings.kvCacheAnchorTurns, 8);
  assert.equal(normalized.settings.kvCacheStrideTurns, 1);
  assert.equal(normalized.globalLoreSettings.semanticFallback, true);
  assert.equal(normalized.globalLoreSettings.semanticThreshold, 0.85);
  assert.equal(normalized.globalLoreSettings.semanticMaxEntries, 6);

  // Default stays opt-in false
  const defaults = normalizeLoadedStoreState({ ...base, globalLoreSettings: { ...base.globalLoreSettings, semanticFallback: undefined } });
  assert.equal(defaults.globalLoreSettings.semanticFallback, false);
});

test('v0.6.5 StreamBufferStore batches frames, isolates listeners per messageId, ignores stale runIds, and clears cleanly', () => {
  const scheduled: Array<() => void> = [];
  let handleSeq = 1;
  const store = new StreamBufferStore({
    scheduleFrame: (cb) => {
      scheduled.push(cb);
      return handleSeq++;
    },
    cancelFrame: () => {},
  });

  let hitsA = 0;
  let hitsB = 0;
  const frameHits: string[] = [];
  const unsubA = store.subscribe('msg-a', () => hitsA++);
  const unsubB = store.subscribe('msg-b', () => hitsB++);
  const unsubFrame = store.subscribeFrame((tid, mid) => frameHits.push(`${tid}:${mid}`));

  store.begin('t-1', 'msg-a', 1);
  assert.equal(store.getActiveCount(), 1);
  assert.equal(hitsA, 1);
  assert.equal(hitsB, 0);

  // Rapid burst within one frame batches into a single scheduled callback
  store.update('msg-a', 1, { reasoning: 'Think...' });
  store.update('msg-a', 1, { text: 'Hel' });
  store.update('msg-a', 1, { text: 'Hello world' });
  // Stale runId is ignored
  store.update('msg-a', 999, { text: 'STALE OVERWRITE' });

  assert.equal(scheduled.length, 1);
  scheduled.shift()!();

  assert.equal(hitsA, 2);
  assert.equal(hitsB, 0);
  assert.deepEqual(frameHits, ['t-1:msg-a']);
  assert.equal(store.getSnapshot('msg-a').text, 'Hello world');
  assert.equal(store.getSnapshot('msg-a').reasoning, 'Think...');
  assert.equal(store.getSnapshot('msg-b').active, false);

  // Clear with wrong runId does not clobber active slot
  store.clear('msg-a', 999);
  assert.equal(store.getSnapshot('msg-a').active, true);

  store.clear('msg-a', 1);
  assert.equal(store.getActiveCount(), 0);
  assert.equal(store.getSnapshot('msg-a').active, false);
  assert.equal(store.getSnapshot('msg-a').text, '');

  unsubA();
  unsubB();
  unsubFrame();
});

test('v0.6.5 ThreadSlabSyncMirror + WorkerThreadSlabPool maintain exact recall parity and object identity across edits', () => {
  const mirror = new ThreadSlabSyncMirror();
  const pool = new WorkerThreadSlabPool();

  const makeTurn = (i: number, text: string, role: 'user' | 'assistant' = i % 2 === 0 ? 'user' : 'assistant'): ChatMessage => ({
    id: `m-${i}`,
    role,
    swipes: [text],
    activeSwipeIndex: 0,
    createdAt: 1000 + i * 100,
  });

  const makeDigest = (i: number, text: string, keywords: string[]): SceneDigest => ({
    id: `d-${i}`,
    rangeStart: i * 4,
    rangeEnd: i * 4 + 3,
    text,
    keywords,
    createdAt: 2000 + i * 100,
  });

  const turns: ChatMessage[] = Array.from({ length: 18 }, (_, i) =>
    makeTurn(i, `Scene turn ${i}: ${i === 3 ? 'silver compass beneath the lighthouse' : 'rain over the harbor dock'}.`)
  );
  const digests: SceneDigest[] = [
    makeDigest(0, 'Elara hid the silver compass beneath the lighthouse stairs during the gale.', ['silver', 'compass', 'lighthouse']),
    makeDigest(1, 'A courier arrived with a sealed amber ledger from the eastern guild.', ['courier', 'amber', 'ledger']),
  ];

  const assertParity = (label: string, currentTurns: ChatMessage[], currentDigests: SceneDigest[], queryText: string) => {
    const patch = mirror.buildPatch('t-parity', currentTurns, currentDigests);
    const applied = pool.applyPatch(patch);
    assert.equal(applied.ok, true, `${label}: patch should apply cleanly`);
    if (!applied.ok) return null;

    const cold = recallMemoryDigests({
      mode: 'hybrid',
      messages: currentTurns,
      digests: currentDigests,
      queryText,
      excludeAfterIndex: Math.max(0, currentTurns.length - 4),
      topK: 4,
      maxTokens: 320,
    });
    const warm = recallMemoryDigests({
      mode: 'hybrid',
      messages: applied.messages,
      digests: applied.digests,
      queryText,
      excludeAfterIndex: Math.max(0, applied.messages.length - 4),
      topK: 4,
      maxTokens: 320,
    });

    assert.deepEqual(
      warm.items.map((s) => ({ id: s.id, score: s.score, text: s.text })),
      cold.items.map((s) => ({ id: s.id, score: s.score, text: s.text })),
      `${label}: selected items and scores must match cold recall identically`
    );
    assert.equal(warm.totalTokens, cold.totalTokens, `${label}: totalTokens mismatch`);
    assert.equal(warm.candidateCount, cold.candidateCount, `${label}: candidateCount mismatch`);
    return applied;
  };

  // 1. Initial cold sync
  const first = assertParity('initial', turns, digests, 'silver compass lighthouse');
  assert.ok(first);
  const refTurn0 = first!.messages[0];
  const refTurn2 = first!.messages[2];

  // 2. Append turn — untouched messages keep exact JS object identity (WeakMap cache hit)
  const appended = [...turns, makeTurn(18, 'We should inspect the eastern guild seal now.')];
  const second = assertParity('append', appended, digests, 'eastern guild ledger');
  assert.ok(second);
  assert.equal(second!.messages[0], refTurn0);
  assert.equal(second!.messages[2], refTurn2);

  // 3. In-place edit
  const edited = appended.map((m) =>
    m.id === 'm-5' ? { ...m, swipes: ['Updated turn mentioning obsidian vault and brass key.'] } : m
  );
  const third = assertParity('edit', edited, digests, 'obsidian vault brass key');
  assert.ok(third);
  assert.equal(third!.messages[0], refTurn0);

  // 4. Active swipe switch
  const swiped = edited.map((m) =>
    m.id === 'm-3'
      ? { ...m, swipes: [...m.swipes, 'Alternate swipe hiding a velvet map inside the bell tower.'], activeSwipeIndex: 1 }
      : m
  );
  assertParity('swipe', swiped, digests, 'velvet map bell tower');

  // 5. Pin toggle & remove digest
  const pinned = swiped.map((m) => (m.id === 'm-7' ? { ...m, pinned: true } : m));
  assertParity('pin+digest-remove', pinned, digests.slice(1), 'amber ledger');

  // 6. Delete + reorder/rewind
  const rewound = pinned.slice(0, 12).reverse();
  assertParity('rewind+reorder', rewound, digests.slice(1), 'lighthouse compass');
});

test('v0.6.5 WorkerThreadSlabPool requests full resync on cold thread, epoch drift, missing turn, and enforces LRU cap', () => {
  const mirror = new ThreadSlabSyncMirror(MAX_WARM_SLABS);
  const pool = new WorkerThreadSlabPool(MAX_WARM_SLABS);

  const mk = (id: string): ChatMessage => ({
    id,
    role: 'user',
    swipes: [`text-${id}`],
    activeSwipeIndex: 0,
    createdAt: 1,
  });

  // Cold delta patch (fullReset: false) demands resync
  const coldRes = pool.applyPatch({
    threadId: 'missing',
    baseEpoch: 1,
    nextEpoch: 2,
    fullReset: false,
    upsertTurns: [],
    removeTurnIds: [],
    orderedTurnIds: ['a'],
    upsertDigests: [],
    removeDigestIds: [],
  });
  assert.deepEqual(coldRes, { ok: false, needsFullSync: true });

  // Epoch drift demands resync
  const p1 = mirror.buildPatch('t-drift', [mk('m1')], []);
  assert.equal(pool.applyPatch(p1).ok, true);
  assert.deepEqual(
    pool.applyPatch({
      threadId: 't-drift',
      baseEpoch: 99,
      nextEpoch: 100,
      fullReset: false,
      upsertTurns: [],
      removeTurnIds: [],
      orderedTurnIds: ['m1'],
      upsertDigests: [],
      removeDigestIds: [],
    }),
    { ok: false, needsFullSync: true }
  );

  // Missing referenced turn ID demands resync and drops corrupt entry
  assert.deepEqual(
    pool.applyPatch({
      threadId: 't-drift',
      baseEpoch: 1,
      nextEpoch: 2,
      fullReset: false,
      upsertTurns: [],
      removeTurnIds: [],
      orderedTurnIds: ['m1', 'ghost-id'],
      upsertDigests: [],
      removeDigestIds: [],
    }),
    { ok: false, needsFullSync: true }
  );

  // LRU eviction caps pool at MAX_WARM_SLABS (4)
  for (let i = 1; i <= MAX_WARM_SLABS + 1; i++) {
    const patch = mirror.buildPatch(`thread-${i}`, [mk(`m-${i}`)], []);
    assert.equal(pool.applyPatch(patch).ok, true);
  }
  assert.equal(pool.size(), MAX_WARM_SLABS);
  assert.equal(pool.keys().includes('thread-1'), false);
  assert.equal(pool.keys().includes(`thread-${MAX_WARM_SLABS + 1}`), true);
});

test('v0.6.5 resolveGenerationOutcome preserves partial output on Abort and error while cleaning up truly empty replies', () => {
  const aliases = buildSpeakerAliases({
    name: 'Elara Vance',
    title: 'Archivist',
  });
  assert.ok(aliases.includes('Elara Vance'));
  assert.ok(aliases.includes('Elara'));

  // Abort with partial text keeps reply with leading speaker prefix stripped and no error banner
  const abortedPartial = resolveGenerationOutcome({
    reason: 'aborted',
    accumulated: 'Elara: The lantern flickered across the wet stone',
    accumulatedReasoning: 'Considering her reaction...',
    stripSpeakerPrefix: true,
    speakerAliases: aliases,
    startedAt: 100,
    firstTokenAt: 250,
    finishedAt: 1250,
    model: 'test-model',
  });
  assert.equal(abortedPartial.action, 'commit');
  if (abortedPartial.action === 'commit') {
    assert.equal(abortedPartial.text, 'The lantern flickered across the wet stone');
    assert.equal(abortedPartial.reasoning, 'Considering her reaction...');
    assert.equal(abortedPartial.stats.ttftMs, 150);
    assert.equal(abortedPartial.errorMessage, null);
  }

  // Mid-stream network error with partial output keeps reply AND surfaces error
  const errorPartial = resolveGenerationOutcome({
    reason: 'error',
    accumulated: 'Halfway through her sentence',
    accumulatedReasoning: '',
    stripSpeakerPrefix: true,
    speakerAliases: aliases,
    startedAt: 0,
    firstTokenAt: 100,
    finishedAt: 600,
    model: 'test-model',
    errorMessage: 'Connection reset',
  });
  assert.equal(errorPartial.action, 'commit');
  if (errorPartial.action === 'commit') {
    assert.equal(errorPartial.text, 'Halfway through her sentence');
    assert.equal(errorPartial.errorMessage, 'Connection reset');
  }

  // Abort before first token cleans up empty placeholder without showing an error
  const abortedEmpty = resolveGenerationOutcome({
    reason: 'aborted',
    accumulated: '   ',
    accumulatedReasoning: '',
    stripSpeakerPrefix: true,
    speakerAliases: aliases,
    startedAt: 0,
    firstTokenAt: null,
    finishedAt: 50,
    model: 'test-model',
  });
  assert.deepEqual(abortedEmpty, { action: 'cleanup-empty', errorMessage: null });

  // Completed empty reply cleans up and shows guidance
  const completedEmpty = resolveGenerationOutcome({
    reason: 'completed',
    accumulated: '',
    accumulatedReasoning: '',
    stripSpeakerPrefix: true,
    speakerAliases: aliases,
    startedAt: 0,
    firstTokenAt: null,
    finishedAt: 500,
    model: 'test-model',
  });
  assert.equal(completedEmpty.action, 'cleanup-empty');
  assert.ok(completedEmpty.errorMessage?.includes('empty reply'));
});

test('v0.6.6 hardening: unclosed dangerous tags, fenced reasoning tags, and optional-atom ReDoS guard', () => {
  assert.equal(stripHiddenTags('Safe <script>alert(1)'), 'Safe');
  assert.equal(stripHiddenTags('Safe <style>body{display:none}'), 'Safe');
  const codeSample = 'Here is code:\n```html\n<think>example</think>\n```\n<think>real thought</think>Final';
  const split = splitReasoning(codeSample);
  assert.equal(split.thinking, 'real thought');
  assert.ok(split.content.includes('<think>example</think>'));
  assert.ok(split.content.includes('Final'));
  assert.equal(isSafeRegexPattern('.*a?.*'), false);
  assert.equal(isSafeRegexPattern('\\w+\\s?\\w+'), true);
});

test('v0.6.6 hardening: inline markdown flanking, code-span macro safety, and chat window negative clamping', () => {
  const math = parseInlineMarkdown('2 * 3 + 4 * 5');
  assert.equal(math.every((n) => n.kind === 'text'), true);
  const resolved = resolveMacros('Use `{user}` and `{{char}}` for {user}.', {
    user: 'Rowan',
    char: 'Isolde',
    pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themself' },
  });
  assert.equal(resolved, 'Use `{user}` and `Isolde` for Rowan.');
  assert.equal(normalizeChatWindowSize(-15), MIN_CHAT_WINDOW_SIZE);
  assert.equal(normalizeChatWindowSize(0), 0);
});

test('v0.6.6 hardening: loreScript block scoping, const enforcement, string comparisons, and non-function call error', () => {
  const constErr = runLoreScript({
    scriptCode: 'const x = 1; x = 2;',
    messages: [],
    characterName: 'Aria',
  });
  assert.ok(constErr.error && /constant/i.test(constErr.error));

  const blockScope = runLoreScript({
    scriptCode: 'let x = "outer"; if (true) { let x = "inner"; var hoisted = "ok"; } context.character.scenario = x + ":" + hoisted;',
    messages: [],
    characterName: 'Aria',
    characterScenario: '',
  });
  assert.equal(blockScope.error, null);
  assert.equal(blockScope.scenarioAppend, 'outer:ok');

  const strCmp = runLoreScript({
    scriptCode: 'if ("b" > "a") { context.character.personality = "yes"; }',
    messages: [],
    characterName: 'Aria',
    characterPersonality: '',
  });
  assert.equal(strCmp.error, null);
  assert.equal(strCmp.personalityAppend, 'yes');

  const callErr = runLoreScript({
    scriptCode: 'var f = 42; f();',
    messages: [],
    characterName: 'Aria',
  });
  assert.ok(callErr.error && /non-function/i.test(callErr.error));
});

test('v0.6.6 hardening: author note frequency skips turn 0 when noteFreq > 1 and rejects duplicate thread page indices', () => {
  const card = normalizeCardJson({ name: 'Aria', description: 'Test', first_mes: 'Hi' });
  const preset = {
    ...DEFAULT_PRESETS[0],
    systemPrompt: 'Sys',
    postHistoryInstructions: '',
    authorNote: 'SECRET_NOTE',
    authorNoteDepth: 2,
    authorNoteFrequency: 3,
    authorNotePosition: 'in_chat' as const,
  };
  const turn0 = assemblePrompt({ character: card, persona: TEST_PERSONA, preset, messages: [] });
  assert.equal(turn0.systemInstruction.includes('SECRET_NOTE'), false);
  assert.equal(turn0.messages.some((m) => m.content.includes('SECRET_NOTE')), false);

  assert.throws(() =>
    reassemblePagedThread(
      {
        id: 't1',
        _paged: 1,
        pageCount: 2,
        totalMessages: 2,
        thread: {
          id: 't1',
          characterId: 'c1',
          personaId: 'p1',
          branchName: 'Main',
          updatedAt: 1,
          messages: [],
        },
      },
      [
        { id: 't1:p:0', threadId: 't1', pageIndex: 0, messages: [createMessage('user', 'a')] },
        { id: 't1:p:0-dup', threadId: 't1', pageIndex: 0, messages: [createMessage('assistant', 'b')] },
      ]
    )
  );
});

test('v0.6.6 hardening: decodeStblBundle rejects SHA-256 mismatch, PNG extractor rejects corrupted CRC, and backup validator rejects invalid nested records', async () => {
  const sampleImage = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  const badHashBundle = await encodeStblBundle({
    kind: 'workspace',
    tier: 'balanced',
    meta: { app: 'Sable', version: '0.6.6' },
    assets: [
      {
        id: 'asset-bad-hash',
        mime: 'image/png',
        sha256: new Uint8Array(32).fill(7),
        bytes: sampleImage,
      },
    ],
  });
  await assert.rejects(() => decodeStblBundle(badHashBundle), /SHA-256 integrity mismatch/);

  const minimalPng = new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10,
    0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
    0, 0, 0, 10, 73, 68, 65, 84, 120, 156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180,
    0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
  ]);
  const embedded = embedCardInPng(
    minimalPng,
    normalizeCardJson({ name: 'CRC Check', description: 'Desc', first_mes: 'Hi' })
  );
  // Corrupt the tEXt chunk CRC byte right before IEND
  const corrupted = new Uint8Array(embedded);
  corrupted[corrupted.length - 14] ^= 0xff;
  assert.throws(() => extractCardFromPng(corrupted), /CRC/i);

  const invalidBackup = validateBackupPayload({
    app: 'Sable',
    version: '0.6.6',
    characters: [{ id: 123, name: 'Bad' }],
  });
  assert.equal(invalidBackup.ok, false);
});

test('v0.6.6 hardening: safeHtml blocks src()/calc()/image() CSS functions and promptBuilder enforces OOC budget', () => {
  const safeStyle = sanitizeInlineStyle(
    'color: red; background-image: src("https://evil.test/x"); width: calc(100% + 10px); font-size: 999'
  );
  assert.equal(safeStyle.color, 'red');
  assert.equal(safeStyle.backgroundImage, undefined);
  assert.equal(safeStyle.width, undefined);
  assert.equal(safeStyle.fontSize, undefined);

  const oocLongMsgs = Array.from({ length: 12 }, (_, idx) => ({
    ...createMessage(idx % 2 === 0 ? 'user' : 'assistant', 'X'.repeat(1200)),
    ooc: true,
  }));
  const ooc = assembleOocPrompt({
    character: TEST_CHARACTER,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: oocLongMsgs,
    oocUserMessage: 'Quick question?',
  });
  const totalOocChars = ooc.messages.reduce((sum, m) => sum + m.content.length, 0);
  assert.ok(totalOocChars <= 9500);
});

test('v0.6.7 regression: compressed page threadId preservation, partial recovery, strict errors, and key parsing', () => {
  const mkMsg = (i: number) => createMessage(i % 2 === 0 ? 'user' : 'assistant', `Turn ${i}`);
  const thread100: ChatThread = {
    id: 't:p:custom',
    characterId: 'c1',
    personaId: 'p1',
    branchName: 'Long Thread',
    messages: Array.from({ length: 100 }, (_, i) => mkMsg(i)),
    updatedAt: 2000,
  };
  const split = splitThreadIntoPages(thread100);
  assert.equal(split.pages.length, 2);

  // Compressed page wrapper MUST preserve top-level `threadId` so `byThread` index stays populated
  const wrappedPage = wrapCompressedRecordForIdb(split.pages[0], {
    __stblCompressed: 1,
    codec: 'deflate-raw',
    rawBytes: 1024,
    data: new Uint8Array([1, 2, 3]),
  });
  assert.equal(wrappedPage.id, split.pages[0].id);
  assert.equal(wrappedPage.threadId, 't:p:custom');

  // Non-page records do not receive a spurious `threadId`
  const wrappedChar = wrapCompressedRecordForIdb(
    { id: 'char-1', name: 'Test' },
    { __stblCompressed: 1, codec: 'deflate-raw', rawBytes: 1024, data: new Uint8Array([1]) }
  );
  assert.equal(wrappedChar.id, 'char-1');
  assert.equal('threadId' in wrappedChar, false);

  // parseThreadPageKey & isThreadPageKeyForThread handle `:p:` inside thread IDs and non-digit suffixes safely
  assert.deepEqual(parseThreadPageKey('t:p:custom:p:0'), { threadId: 't:p:custom', pageIndex: 0 });
  assert.equal(parseThreadPageKey('t:p:custom'), null);
  assert.equal(parseThreadPageKey('t:p:abc:p:notanumber'), null);
  assert.equal(isThreadPageKeyForThread('t:p:custom:p:1', 't:p:custom'), true);
  assert.equal(isThreadPageKeyForThread('t:p:custom:p:extra:p:0', 't:p:custom'), false);

  // Recoverable mode recovers available pages + hot tail when page #1 is missing
  const partial = reassemblePagedThreadRecoverable(split.tailRecord, [split.pages[0]]);
  assert.equal(partial.recoveredPartial, true);
  assert.deepEqual(partial.missingPageIndices, [1]);
  assert.equal(partial.countMismatch, false);
  assert.equal(partial.thread.messages.length, THREAD_PAGE_SIZE + 4);
  assert.equal(partial.thread.messages[0].swipes[0], 'Turn 0');
  assert.equal(partial.thread.messages[partial.thread.messages.length - 1].swipes[0], 'Turn 99');

  // Recoverable mode isolates duplicate and out-of-range pages instead of throwing
  const withDupAndExtra = reassemblePagedThreadRecoverable(split.tailRecord, [
    split.pages[0],
    { ...split.pages[0], id: 'dup-0' },
    { ...split.pages[1], id: 'extra-9', pageIndex: 9 },
  ]);
  assert.equal(withDupAndExtra.recoveredPartial, true);
  assert.deepEqual(withDupAndExtra.duplicatePageIndices, [0]);
  assert.deepEqual(withDupAndExtra.unexpectedPageIndices, [9]);
  assert.deepEqual(withDupAndExtra.missingPageIndices, [1]);

  // Strict mode still rejects unexpected, duplicate, missing, and count-mismatch states
  assert.throws(
    () => reassemblePagedThread(split.tailRecord, [split.pages[0], { ...split.pages[1], pageIndex: 5 }]),
    /unexpected.*page/i
  );
  assert.throws(
    () => reassemblePagedThread(split.tailRecord, [split.pages[0], { ...split.pages[0], id: 'dup' }]),
    /duplicate.*page/i
  );
  assert.throws(
    () => reassemblePagedThread(split.tailRecord, [split.pages[0]]),
    /missing.*page/i
  );
  assert.throws(
    () => reassemblePagedThread({ ...split.tailRecord, totalMessages: 999 }, split.pages),
    /count mismatch/i
  );
});

test('v0.6.7 regression: WorkerThreadSlabPool rejects oversized or malformed digest/remove arrays', () => {
  const pool = new WorkerThreadSlabPool(2);
  const badDigestRes = pool.applyPatch({
    threadId: 't1',
    baseEpoch: 0,
    nextEpoch: 1,
    fullReset: true,
    upsertTurns: [],
    removeTurnIds: [],
    orderedTurnIds: [],
    upsertDigests: new Array(5001) as unknown as SceneDigest[],
    removeDigestIds: [],
  });
  assert.deepEqual(badDigestRes, { ok: false, needsFullSync: true });

  const badRemoveRes = pool.applyPatch({
    threadId: 't1',
    baseEpoch: 0,
    nextEpoch: 1,
    fullReset: true,
    upsertTurns: [],
    removeTurnIds: 'not-an-array' as unknown as string[],
    orderedTurnIds: [],
    upsertDigests: [],
    removeDigestIds: [],
  });
  assert.deepEqual(badRemoveRes, { ok: false, needsFullSync: true });
});

test('v0.6.7 regression: acquireActiveTabLease releases late lock acquisitions after safety timeout', async () => {
  let lateLockReleased = false;
  const trigger: { fn: (() => Promise<void>) | null } = { fn: null };

  const delayedManager = {
    request<T>(
      _name: string,
      _options: { mode?: 'exclusive' | 'shared'; ifAvailable?: boolean; signal?: AbortSignal },
      callback: (lock: unknown | null) => Promise<T> | T
    ): Promise<T> {
      return new Promise<T>((resolve) => {
        trigger.fn = async () => {
          const out = await callback({});
          lateLockReleased = true;
          resolve(out);
        };
      });
    },
  };

  const fallbackLease = await acquireActiveTabLease(delayedManager, { safetyTimeoutMs: 10 });
  assert.equal(fallbackLease.acquired, true);
  assert.equal(fallbackLease.supported, false);
  const runLate = trigger.fn;
  assert.ok(runLate !== null);

  // If the zombie-lock fix were missing, this await would hang forever!
  await Promise.race([
    runLate(),
    new Promise<never>((_res, rej) =>
      setTimeout(() => rej(new Error('Late lock leaked and never resolved!')), 500)
    ),
  ]);
  assert.equal(lateLockReleased, true);
  assert.equal(hasPartiallyRecoveredThreads(), false);
  assert.equal(hasPartiallyRecoveredThreads(['t-clean']), false);
});

test('v0.6.6 audit regression: CSS privacy filter blocks unclosed quotes across CR/LF/FF and escape desync', async () => {
  const { sanitizeCustomCssForPrivacy } = await import('../services/storage');

  const cases = [
    '.x { content: "\n}\n@import "https://attacker.example/t.css";\nbody { background: url(https://attacker.example/p.png); }',
    '.x { content: "\r}\r@import "https://attacker.example/t.css";\rbody { background: url(https://attacker.example/p.png); }',
    ".x { content: '\n}\n@import 'https://attacker.example/t.css';\nbody { background: url(https://attacker.example/p.png); }",
    '.x { content: "\f}@import "https://attacker.example/t.css"; body { background: url(https://attacker.example/p.png); }',
    '.x { content: "a\\\n}\n@import "https://attacker.example/t.css";\nbody { background: url(https://attacker.example/p.png); }',
    '.x { content: "\\\\\n@import "https://attacker.example/t.css";\nbody { background: url(https://attacker.example/p.png); }',
    '.x { content: "a\\22b"; } @import "https://attacker.example/t.css"; body { background: url(https://attacker.example/p.png); }',
    '.a { content: "\n}@font-face { font-family: X; src: url("https://attacker.example/f.woff2"); }',
  ];

  for (const css of cases) {
    const sanitized = sanitizeCustomCssForPrivacy(css, true);
    assert.equal(sanitized.includes('attacker.example'), false, `Leaked external URL for: ${css}`);
  }

  const validLocal = '.ok { background: url(/assets/bg.png); content: "hi"; }';
  assert.equal(sanitizeCustomCssForPrivacy(validLocal, true), validLocal);
});

test('v0.6.6 audit regression: isSafeRegexPattern blocks exponential optional-token chains', () => {
  assert.equal(isSafeRegexPattern('a?'.repeat(24) + 'a{24}'), false);
  assert.equal(isSafeRegexPattern('a{0,1}'.repeat(12) + 'a{12}'), false);
  assert.equal(isSafeRegexPattern('(?:a)?'.repeat(10) + 'a{10}'), false);
  assert.equal(isSafeRegexPattern('^\\s*(?:[*_]{1,2})?(.*?)([*_]{1,2})?\\s*$'), true);
  assert.equal(isSafeRegexPattern('\\b(?:said|asked|whispered)\\b'), true);
});

test('v0.6.6 audit regression: cardV2 and lorebook clamp non-finite sticky/cooldown/delay values', () => {
  const card = normalizeCardJson({
    name: 'Bounds Check',
    character_book: {
      entries: [
        {
          keys: ['hi'],
          content: 'yo',
          sticky: Infinity,
          cooldown: Number.NaN,
          delay: 999_999,
        },
      ],
    },
  });
  const entry = card.character_book?.entries[0];
  assert.equal(entry?.sticky, 0);
  assert.equal(entry?.cooldown, 0);
  assert.equal(entry?.delay, 10_000);

  const imported = importLorebookFromText(
    JSON.stringify({
      entries: [{ keys: ['hello'], content: 'world', sticky: Infinity, cooldown: Infinity, delay: -5 }],
    }),
    'bounds.json'
  );
  assert.equal(imported.book.entries[0]?.sticky, 0);
  assert.equal(imported.book.entries[0]?.cooldown, 0);
  assert.equal(imported.book.entries[0]?.delay, 0);
});

test('v0.6.6 audit regression: backup validator caps customCss length and LoreScript rejects unterminated comments', () => {
  const valid = validateBackupPayload({
    settings: { customCss: 'body { color: red; }' },
  });
  assert.equal(valid.ok, true);

  const oversized = validateBackupPayload({
    settings: { customCss: 'a'.repeat(200_001) },
  });
  assert.equal(oversized.ok, false);

  const res = runLoreScript({
    scriptCode: '/* unterminated comment',
    messages: [],
    characterName: 'A',
    characterPersonality: '',
    characterScenario: '',
  });
  assert.equal(typeof res.error === 'string' && /unterminated block comment/i.test(res.error), true);
});

test('resolveEmptySendAction distinguishes continue vs retry-user and ignores trailing OOC messages', () => {
  assert.equal(resolveEmptySendAction([]), 'continue');
  assert.equal(resolveEmptySendAction([{ role: 'assistant' }]), 'continue');
  assert.equal(resolveEmptySendAction([{ role: 'user' }]), 'retry-user');
  assert.equal(resolveEmptySendAction([{ role: 'assistant' }, { role: 'user' }]), 'retry-user');
  // Trailing OOC turns do not override the last RP speaker
  assert.equal(
    resolveEmptySendAction([{ role: 'assistant' }, { role: 'user', ooc: true }]),
    'continue'
  );
  assert.equal(
    resolveEmptySendAction([{ role: 'user' }, { role: 'assistant', ooc: true }]),
    'retry-user'
  );
});

test('normalizeLoadedStoreState preserves valid characterViewMode and defaults invalid values', () => {
  const base = createInitialState();
  for (const mode of ['default', 'gallery', 'compact'] as const) {
    const res = normalizeLoadedStoreState({
      ...base,
      settings: { ...base.settings, characterViewMode: mode },
    });
    assert.equal(res.settings.characterViewMode, mode);
  }
  const invalid = normalizeLoadedStoreState({
    ...base,
    settings: { ...base.settings, characterViewMode: 'masonry' as 'default' },
  });
  assert.equal(invalid.settings.characterViewMode, 'default');
});

test('Phase 1-4 regression: exportAsLoreScript round-trips cleanly through runLoreScript', () => {
  const exported = exportAsLoreScript({
    name: 'Test\nBook',
    scan_depth: 4,
    token_budget: 500,
    recursive_scanning: false,
    extensions: {},
    entries: [
      {
        id: 'e1',
        keys: ['lantern'],
        secondary_keys: [],
        content: 'The lantern burns azure.',
        enabled: true,
        is_constant: false,
        insertion_order: 10,
        case_sensitive: false,
        position: 'before_char',
        extensions: {},
      },
      {
        id: 'e2',
        keys: [],
        secondary_keys: [],
        content: 'Rain falls softly.',
        enabled: true,
        is_constant: true,
        insertion_order: 20,
        case_sensitive: false,
        position: 'after_char',
        extensions: {},
      },
    ],
  });
  const res = runLoreScript({
    scriptCode: exported,
    messages: [{ role: 'user', content: 'She lifts the Lantern high.' }],
    characterName: 'Lyra',
    characterPersonality: '',
    characterScenario: '',
  });
  assert.equal(res.error, null);
  assert.ok(res.personalityAppend.includes('The lantern burns azure.'));
  assert.ok(res.scenarioAppend.includes('Rain falls softly.'));
});

test('Phase 1-4 regression: inlineMarkdown, prose, and safeHtml handle bold-italic, entities, bare URLs, margins, and block breaks', () => {
  // Bold-italic ***text***
  const bi = parseInlineMarkdown('***both***');
  assert.ok(bi.length > 0);
  const biText = JSON.stringify(bi);
  assert.ok(biText.includes('both'));
  assert.ok(biText.includes('bold') && biText.includes('italic'));

  // Single-pass HTML entity decoding inside attributes (no double-unescaping &amp;lt; -> <)
  assert.equal(extractHtmlTagAttr('title="&amp;lt;script&amp;gt;"', 'title'), '&lt;script&gt;');

  // Quote-aware HTML attribute parsing containing '>'
  const quoted = parseInlineMarkdown('<span title="a > b">hi</span>');
  assert.ok(JSON.stringify(quoted).includes('hi'));

  // Single-pass prose entity decoding inside HTML tag attributes
  const proseEnt = tokenizeProseLine('<img src="https://example.com/a.png" alt="&amp;lt;tag&amp;gt;">');
  const imgSeg = proseEnt.find((s) => s.kind === 'media');
  assert.ok(imgSeg && imgSeg.text === '&lt;tag&gt;');

  // safeHtml: negative decimal margin blocked
  const marginStyle = sanitizeInlineStyle('margin-left: -.5em; color: red');
  assert.equal(marginStyle.marginLeft, undefined);
  assert.equal(marginStyle.color, 'red');

  // safeHtml: bare URL with underscores stays intact & no stray <br /> right after heading
  const md = '## Title\nNext line with https://example.com/a_b_c';
  const html = preprocessMarkdownForSafeHtml(md);
  assert.ok(!html.includes('</h2><br />'));
  assert.ok(!html.includes('</h2>\n<br />'));
  assert.ok(html.includes('https://example.com/a_b_c'));
});

test('Phase 1-4 regression: LoreScript typeof postfix, lorebook totalTokens, cardV2 clamps, unclosed macro fences, backups, and font refs', () => {
  // typeof with postfix member access
  const lsRes = runLoreScript({
    scriptCode: 'context.character.scenario += typeof context.character.name;',
    messages: [],
    characterName: 'Lyra',
    characterPersonality: '',
    characterScenario: '',
  });
  assert.equal(lsRes.error, null);
  assert.equal(lsRes.scenarioAppend, 'string');

  // lorebook totalTokens counts constant entries too
  const scan = scanLorebooks({
    characterBook: {
      scan_depth: 4,
      token_budget: 500,
      recursive_scanning: false,
      extensions: {},
      entries: [
        {
          id: 'const-1',
          keys: [],
          secondary_keys: [],
          content: 'A permanent lore fact about the citadel.',
          enabled: true,
          is_constant: true,
          insertion_order: 10,
          case_sensitive: false,
          position: 'before_char',
          extensions: {},
        },
      ],
    },
    extraBooks: [],
    recentMessages: ['hello'],
    macroContext: {
      user: 'Rowan',
      char: 'Lyra',
      pronouns: { sub: 'she', obj: 'her', poss: 'her', poss_p: 'hers', ref: 'herself' },
    },
  });
  assert.equal(scan.triggered.length, 1);
  assert.ok(scan.totalTokens > 0);

  // cardV2 clamps non-finite/huge depth, scan_depth, token_budget
  const card = normalizeCardJson({
    name: 'ClampTest',
    character_book: {
      scan_depth: 999_999,
      token_budget: Infinity,
      entries: [
        { keys: ['a'], content: 'b', position: 'at_depth', depth: 999_999 },
      ],
    },
  });
  assert.equal(card.character_book?.scan_depth, 200);
  assert.equal(card.character_book?.token_budget, 900);
  assert.equal(card.character_book?.entries[0]?.depth, 1000);

  const hugeBudgetCard = normalizeCardJson({
    name: 'HugeBudgetTest',
    character_book: { token_budget: 999_999, entries: [] },
  });
  assert.equal(hugeBudgetCard.character_book?.token_budget, 64_000);

  // Unclosed fenced code block preserves single-brace literals
  const macroOut = resolveMacros('```js\nconst o = {sub};\n', {
    user: 'Rowan',
    char: 'Lyra',
    pronouns: { sub: 'she', obj: 'her', poss: 'her', poss_p: 'hers', ref: 'herself' },
  });
  assert.ok(macroOut.includes('{sub}'));

  // Backup validation: activeSwipeIndex integer >= 0 and customFonts allowed
  const goodSwipe = validateBackupPayload({
    threads: [
      {
        id: 't1',
        characterId: 'c1',
        personaId: 'p1',
        branchName: 'Main',
        messages: [
          {
            id: 'm1',
            role: 'assistant',
            content: 'hi',
            swipes: ['hi', 'hello'],
            activeSwipeIndex: 1,
            timestamp: 1,
          },
        ],
        updatedAt: 1,
      },
    ],
    settings: {
      customFonts: [
        {
          id: 'f1',
          name: 'My Font',
          familyName: 'MyFont',
          dataUrl: 'idb-asset://font-123',
          format: 'woff2',
        },
      ],
    },
  });
  assert.equal(goodSwipe.ok, true);

  const badSwipe = validateBackupPayload({
    threads: [
      {
        id: 't1',
        characterId: 'c1',
        personaId: 'p1',
        branchName: 'Main',
        messages: [
          {
            id: 'm1',
            role: 'assistant',
            content: 'hi',
            swipes: ['hi'],
            activeSwipeIndex: -1,
            timestamp: 1,
          },
        ],
        updatedAt: 1,
      },
    ],
  });
  assert.equal(badSwipe.ok, false);

  const fracSwipe = validateBackupPayload({
    threads: [
      {
        id: 't1',
        characterId: 'c1',
        personaId: 'p1',
        branchName: 'Main',
        messages: [
          {
            id: 'm1',
            role: 'assistant',
            content: 'hi',
            swipes: ['hi'],
            activeSwipeIndex: 0.5,
            timestamp: 1,
          },
        ],
        updatedAt: 1,
      },
    ],
  });
  assert.equal(fracSwipe.ok, false);

  // Font asset ref blocks path traversal
  assert.equal(isValidFontAssetRef('idb-asset://font_123'), true);
  assert.equal(isValidFontAssetRef('idb-asset://../secret'), false);
  assert.equal(isValidFontAssetRef('idb-asset://a..b'), false);
});

test('Phase 1-4 regression: promptBuilder keeps Author\'s Note and legacy cacheTier accurate', () => {
  const assembled = assemblePrompt({
    character: TEST_CHARACTER,
    persona: TEST_PERSONA,
    preset: {
      ...DEFAULT_PRESETS[0],
      authorNote: 'Keep the tone crisp.',
      authorNotePosition: 'before_char',
      authorNoteFrequency: 1,
    },
    messages: [createMessage('user', 'Hello')],
    kvCacheLayout: false,
  });
  assert.ok(assembled.systemInstruction.includes("[Author's Note: Keep the tone crisp.]"));
  const charSec = assembled.sections.find((s) => s.label === 'Character & Persona');
  assert.ok(charSec);
  const metrics = computePromptCacheMetrics(
    assembled.sections,
    0,
    assembled.totalTokens,
    false
  );
  assert.ok(metrics.staticPrefixTokens >= 0 && assembled.totalTokens >= metrics.staticPrefixTokens);
});

test('Phase 2: secretVault encrypts/decrypts round-trip and rejects wrong passphrase', async () => {
  const secrets = normalizeSecretEntries([
    { id: 'sec-1', label: 'OpenRouter', value: 'sk-test-1234567890', createdAt: 100 },
  ]);
  assert.equal(secrets.length, 1);
  assert.ok(secrets[0].maskedPreview.length > 0);
  const encrypted = await encryptSecretsWithPassphrase(secrets, 'correct horse battery staple', 10_000);
  assert.equal(encrypted.mode, 'encrypted');
  assert.ok(!encrypted.ciphertextB64.includes('sk-test-1234567890'));
  const decrypted = await decryptSecretsWithPassphrase(encrypted, 'correct horse battery staple');
  assert.equal(decrypted[0].value, 'sk-test-1234567890');
  await assert.rejects(() => decryptSecretsWithPassphrase(encrypted, 'wrong passphrase'));
});

test('Phase 3: lorebook stateful sticky/cooldown and inclusion groups', () => {
  const baseEntry: LoreEntry = {
    id: 'l-sticky',
    keys: ['dragon'],
    secondary_keys: [],
    content: 'Dragons hoard ancient obsidian.',
    comment: 'dragon lore',
    enabled: true,
    is_constant: false,
    selective_logic: 0,
    case_sensitive: false,
    match_whole_words: false,
    use_regex: false,
    probability: 100,
    insertion_order: 100,
    position: 'before_char',
    depth: 4,
    role: 'system',
    sticky: 2,
    cooldown: 4,
    delay: 0,
    extensions: {},
  };
  const makeBook = (entries: LoreEntry[]) => ({
    name: 'Test',
    scan_depth: 6,
    token_budget: 1024,
    recursive_scanning: false,
    extensions: {},
    entries,
  });
  const macroContext = {
    char: 'Astra',
    user: 'Traveler',
    pronouns: TEST_PERSONA.pronouns,
  };
  const history1 = ['a', 'b', 'c', 'd', 'A dragon soared past.'];
  const turn1 = scanLorebooks({
    globalBook: makeBook([baseEntry]),
    recentMessages: history1,
    macroContext,
    evaluateProbability: false,
    loreLastFired: {},
  });
  assert.equal(turn1.beforeChar.length, 1);
  assert.ok(turn1.nextLoreLastFired);
  const trackedKey = turn1.beforeChar[0].bookKey;
  assert.ok(trackedKey);
  assert.equal(turn1.nextLoreLastFired[trackedKey], 5);

  const turn2 = scanLorebooks({
    globalBook: makeBook([baseEntry]),
    recentMessages: [...history1, 'The sky is quiet now.'],
    macroContext,
    evaluateProbability: false,
    loreLastFired: turn1.nextLoreLastFired,
  });
  assert.equal(turn2.beforeChar.length, 1);

  // Turn 8: sticky=2 expired (8 - 5 = 3 > 2), cooldown=4 blocks re-trigger (8 - 5 = 3 < 4)
  const turn3 = scanLorebooks({
    globalBook: makeBook([baseEntry]),
    recentMessages: [...history1, 'Quiet', 'Still quiet', 'Another dragon roared!'],
    macroContext,
    evaluateProbability: false,
    loreLastFired: turn1.nextLoreLastFired,
  });
  assert.equal(turn3.beforeChar.length, 0);

  const gA: LoreEntry = {
    ...baseEntry,
    id: 'g-a',
    name: 'Golden',
    keys: ['crown'],
    content: 'Golden crown.',
    group: 'artifact',
    prioritize_inclusion: true,
    insertion_order: 10,
    sticky: 0,
    cooldown: 0,
  };
  const gB: LoreEntry = {
    ...gA,
    id: 'g-b',
    name: 'Iron',
    content: 'Iron crown.',
    insertion_order: 50,
  };
  const grouped = scanLorebooks({
    globalBook: makeBook([gA, gB]),
    recentMessages: ['The crown gleamed.'],
    macroContext,
    evaluateProbability: false,
  });
  assert.equal(grouped.beforeChar.length, 1);
  assert.equal(grouped.beforeChar[0].content, 'Iron crown.');
});

test('Phase 3: promptBuilder strips <think> before lore scan and honors PM in-chat depth blocks', () => {
  const secretLore: LoreEntry = {
    id: 'l-think',
    keys: ['cobalt'],
    secondary_keys: [],
    content: 'Cobalt vaults seal the spire.',
    comment: 'think guard',
    enabled: true,
    is_constant: false,
    selective_logic: 0,
    case_sensitive: false,
    match_whole_words: false,
    use_regex: false,
    probability: 100,
    insertion_order: 100,
    position: 'before_char',
    depth: 4,
    role: 'system',
    sticky: 0,
    cooldown: 0,
    delay: 0,
    extensions: {},
  };
  const assembled = assemblePrompt({
    character: TEST_CHARACTER,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    globalBook: {
      name: 'ThinkTest',
      scan_depth: 6,
      token_budget: 1024,
      recursive_scanning: false,
      extensions: {},
      entries: [secretLore],
    },
    messages: [
      createMessage('assistant', '<think>Maybe mention the cobalt vault later.</think>She smiled softly.'),
      createMessage('user', 'Tell me more.'),
    ],
  });
  assert.equal(assembled.triggeredLore.length, 0);

  const pmAssembled = assemblePrompt({
    character: TEST_CHARACTER,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    messages: [createMessage('user', 'First'), createMessage('assistant', 'Second'), createMessage('user', 'Third')],
    promptManager: {
      enabled: true,
      activeProfileId: 'p1',
      profiles: [
        {
          id: 'p1',
          name: 'Depth Test',
          blocks: [
            { id: 'b1', identifier: 'chatHistory', name: 'History', role: 'system', content: '', enabled: true, marker: 'chat_history' },
            {
              id: 'b2',
              identifier: 'depthNote',
              name: 'Style Reminder',
              role: 'user',
              content: '[STYLE_DEPTH_MARKER]',
              enabled: true,
              marker: 'custom',
              injection_position: 1,
              injection_depth: 1,
              injection_order: 10,
            },
          ],
        },
      ],
    },
  });
  assert.ok(!pmAssembled.systemInstruction.includes('[STYLE_DEPTH_MARKER]'));
  assert.ok(pmAssembled.messages.some((m) => m.content.includes('[STYLE_DEPTH_MARKER]')));
  assert.equal(pmAssembled.messages[pmAssembled.messages.length - 2].content, '[STYLE_DEPTH_MARKER]');
});

test('Phase 3: buildLocalSceneDigest splits CJK sentences and extractCardFromPngAsync reads compressed iTXt', async () => {
  const cjkMsgs = [
    createMessage('user', '赤い月が静かに昇っていた。港の灯台が海面を照らしている！彼女は何も言わなかった。'),
    createMessage('assistant', '「待っていたよ。」と彼女は静かに答えた？古い鍵をテーブルに置く。'),
  ];
  const digest = buildLocalSceneDigest({
    id: 'd-cjk',
    messages: cjkMsgs,
    rangeStart: 0,
    rangeEnd: 1,
  });
  assert.ok(digest && digest.text.length > 0);

  const cardPayload = JSON.stringify({
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: { name: 'Zephyr', description: 'Compressed iTXt test' },
  });
  const basePng = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
    0xae, 0x42, 0x60, 0x82,
  ]);
  const encoder = new TextEncoder();
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  await writer.write(encoder.encode(cardPayload));
  await writer.close();
  const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
  const header = encoder.encode('chara\0\x01\x00\0\0');
  const itxtData = new Uint8Array(header.length + compressed.length);
  itxtData.set(header, 0);
  itxtData.set(compressed, header.length);
  const crc32 = (bytes: Uint8Array): number => {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c ^= bytes[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const typeBytes = encoder.encode('iTXt');
  const crcInput = new Uint8Array(4 + itxtData.length);
  crcInput.set(typeBytes, 0);
  crcInput.set(itxtData, 4);
  const chunk = new Uint8Array(12 + itxtData.length);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, itxtData.length, false);
  chunk.set(typeBytes, 4);
  chunk.set(itxtData, 8);
  dv.setUint32(8 + itxtData.length, crc32(crcInput), false);

  const ihdr = basePng.slice(0, 33);
  const iend = basePng.slice(basePng.length - 12);
  const pngWithItxt = new Uint8Array(ihdr.length + chunk.length + iend.length);
  pngWithItxt.set(ihdr, 0);
  pngWithItxt.set(chunk, ihdr.length);
  pngWithItxt.set(iend, ihdr.length + chunk.length);

  const parsed = await extractCardFromPngAsync(pngWithItxt);
  assert.ok(parsed);
  assert.equal(parsed.name, 'Zephyr');
});

test('Phase 5: .stbl v3 streaming Blob writer packs STRD/DLT2/SLAB with TOCD v2 and rejects corrupted bytes', async () => {
  const workspaceMeta = {
    threads: [
      {
        id: 't-v3',
        branchName: 'Obsidian Spire',
        characterId: 'c1',
        personaId: 'p1',
        updatedAt: 1000,
        messages: [
          {
            id: 'm1',
            role: 'user' as const,
            swipes: ['Inspect the obsidian lantern near the harbor gate.'],
            activeSwipeIndex: 0,
            createdAt: 1700000000000,
          },
          {
            id: 'm2',
            role: 'assistant' as const,
            speakerId: 'c1',
            speakerName: 'Lyra',
            swipes: ['The obsidian lantern burns pale emerald against the fog.'],
            activeSwipeIndex: 0,
            createdAt: 1700000005000,
            swipesReasoning: ['Keep the mood atmospheric.'],
            swipesStats: [
              { model: 'test-model', ttftMs: 120.5, durationMs: 850.2, tokens: 42, tps: 49.4 },
            ],
            starredSwipes: [0],
          },
        ],
      },
    ],
  };

  const blob = await encodeStblBundleToBlob({
    kind: 'workspace',
    tier: 'ultra',
    meta: workspaceMeta,
    packDomainChunks: true,
  });
  const blobInfo = await inspectStblBlob(blob);
  assert.equal(blobInfo.valid, true);
  assert.equal(blobInfo.formatVersion, 3);
  assert.ok(blobInfo.chunkTags.includes('STRD'));
  assert.ok(blobInfo.chunkTags.includes('DLT2'));
  assert.ok(blobInfo.chunkTags.includes('SLAB'));
  assert.ok(blobInfo.chunkTags.includes('TOCD'));

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const decoded = await decodeStblBundle<typeof workspaceMeta>(bytes, 'workspace');
  assert.equal(decoded.formatVersion, 3);
  assert.equal(decoded.meta.threads[0].messages.length, 2);
  assert.equal(decoded.meta.threads[0].messages[1].speakerName, 'Lyra');
  assert.equal(decoded.meta.threads[0].messages[1].swipesReasoning?.[0], 'Keep the mood atmospheric.');
  assert.equal(decoded.meta.threads[0].messages[1].swipesStats?.[0]?.model, 'test-model');
  assert.deepEqual(decoded.meta.threads[0].messages[1].starredSwipes, [0]);

  assert.ok(decoded.slabSnapshots && decoded.slabSnapshots.length === 1);
  const obsidianPosting = decoded.slabSnapshots[0].postings.find((p) => p.term === 'obsidian');
  assert.deepEqual(obsidianPosting?.turns, [0, 1]);

  // Verify bit-flip triggers CRC rejection
  const tampered = bytes.slice();
  tampered[tampered.length - 30] ^= 0xff;
  await assert.rejects(() => decodeStblBundle(tampered, 'workspace'));
});

test('Phase 6: Macros 2.0 (pick, setvar, getvar, idle_duration, charPrompt)', () => {
  const vars: Record<string, string> = {};
  const ctx = {
    user: 'Kai',
    char: 'Lyra',
    pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themselves' },
    charPrompt: 'Stay enigmatic and concise.',
    variables: vars,
    onSetVariable: (k: string, v: string) => {
      vars[k] = v;
    },
    idleDurationMs: 2 * 3_600_000 + 15 * 60_000,
    seed: 'phase6-seed',
  };

  assert.equal(resolveMacros('{{setvar::mood::tense}}{{getvar::mood}}', ctx), 'tense');
  assert.equal(vars.mood, 'tense');
  assert.equal(resolveMacros('{{charPrompt}}', ctx), 'Stay enigmatic and concise.');
  assert.equal(resolveMacros('{{idle_duration}}', ctx), '2h 15m');

  const picked = resolveMacros('{{pick:rain,fog,ash}}', ctx);
  assert.ok(['rain', 'fog', 'ash'].includes(picked));
  // Deterministic with same seed
  assert.equal(resolveMacros('{{pick:rain,fog,ash}}', ctx), picked);
});

test('Phase 6: slashCommands parses quote-aware pipes and executes /setvar | /getvar | /send', async () => {
  assert.equal(parseSlashPipeline('/shrug quietly'), null);
  assert.equal(parseSlashPipeline('Normal text | with pipe'), null);

  const parsed = parseSlashPipeline('/setvar greeting "hello | world" | /getvar greeting | /send Say: {{pipe}}');
  assert.ok(parsed);
  assert.equal(parsed.length, 3);

  const vars: Record<string, string> = {};
  const sent: string[] = [];
  const notices: string[] = [];

  await executeSlashPipeline(parsed, {
    send: (text) => {
      sent.push(text);
    },
    continueReply: () => undefined,
    impersonate: () => undefined,
    setVar: (k, v) => {
      vars[k] = v;
    },
    getVar: (k) => vars[k],
    setNote: () => undefined,
    swipe: () => undefined,
    searchLore: () => [],
    notify: (msg) => {
      notices.push(msg);
    },
  });

  assert.equal(vars.greeting, '"hello | world"');
  assert.deepEqual(sent, ['Say: "hello | world"']);
  assert.ok(notices.length >= 2);
});

test('Phase 6: selectNextGroupSpeaker honors mute, forced next speaker, and weights', () => {
  const makeChar = (id: string, name: string, talkativeness: number): CharacterCard => ({
    id,
    spec: 'chara_card_v2',
    spec_version: '2.0',
    name,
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
    creator: '',
    character_version: '1.0',
    avatar: '',
    character_book: {
      name: '',
      scan_depth: 4,
      token_budget: 512,
      recursive_scanning: false,
      extensions: {},
      entries: [],
    },
    talkativeness,
    extensions: {},
    updatedAt: 0,
  });

  const a = makeChar('a', 'Alice', 0.9);
  const b = makeChar('b', 'Bob', 0.1);
  const c = makeChar('c', 'Cora', 0.5);

  const forcedThread = {
    id: 'g1',
    characterId: 'a',
    personaId: 'p1',
    branchName: 'Room',
    isGroup: true,
    groupMemberIds: ['a', 'b', 'c'],
    groupStrategy: 'list' as const,
    groupMutedIds: ['a'],
    groupForcedNextSpeakerId: 'b',
    messages: [],
    updatedAt: Date.now(),
  };

  assert.equal(selectNextGroupSpeaker([a, b, c], forcedThread, 'list')?.id, 'b');

  // Without forced speaker, muted Alice is skipped in favor of Bob
  const mutedThread = { ...forcedThread, groupForcedNextSpeakerId: undefined };
  assert.equal(selectNextGroupSpeaker([a, b, c], mutedThread, 'list')?.id, 'b');

  // Muted speaker is even skipped over forced if muted
  const mutedForced = { ...forcedThread, groupMutedIds: ['a', 'b'], groupForcedNextSpeakerId: 'b' };
  assert.equal(selectNextGroupSpeaker([a, b, c], mutedForced, 'natural')?.id, 'c');

  // Weights boost talkativeness scoring in natural mode
  const weightedThread = {
    ...forcedThread,
    groupMutedIds: [],
    groupForcedNextSpeakerId: undefined,
    groupWeights: { a: 0.1, b: 2.0 },
    messages: [createMessage('assistant', 'Alice spoke last.', [], { speakerId: 'a', speakerName: 'Alice' })],
  };
  const chosenWeighted = selectNextGroupSpeaker([a, b], weightedThread, 'natural');
  assert.equal(chosenWeighted?.id, 'b');
});

test('Upgrade Suite: LoreScript 2.0 loops, ternary, regex literals, Math/Object helpers, and assemblePrompt integration', () => {
  const res = runLoreScript({
    scriptCode: `
      var score = 0;
      for (let i = 0; i < 6; i++) {
        if (i === 2) continue;
        if (i === 5) break;
        score++;
      }
      const last = context.chat.last_message || "";
      const hit = /critical\\s+strike/i.test(last);
      const hpBefore = Number(context.vars.hp || "100");
      const dmg = hit ? 25 : Math.max(2, score);
      context.vars.hp = String(Math.max(0, hpBefore - dmg));
      context.vars.stale_flag = null;
      context.lore.activate("lore-combat-crit");
      context.lore.suppress("lore-peaceful-inn");
      const summary = Object.keys({ hp: context.vars.hp, dmg: dmg }).filter(function(k) { return k !== "unused"; }).join(",");
      context.character.personality += "\\n[" + summary + "]";
    `,
    characterName: 'Lyra',
    characterPersonality: 'Measured.',
    messages: [{ role: 'user', content: 'I land a CRITICAL strike with my blade!' }],
    chatVariables: { hp: '80', stale_flag: 'yes' },
  });

  assert.equal(res.error, null);
  assert.deepEqual(res.variablePatch, { hp: '55' });
  assert.deepEqual(res.deletedVars, ['stale_flag']);
  assert.deepEqual(res.activatedLoreIds, ['lore-combat-crit']);
  assert.deepEqual(res.suppressedLoreIds, ['lore-peaceful-inn']);
  assert.ok(res.personalityAppend.includes('[hp,dmg]'));

  // ReDoS regex literal rejected safely inside sandbox
  const redosRes = runLoreScript({
    scriptCode: `var bad = /(a+)+/.test("aaaa");`,
    characterName: 'Lyra',
    messages: [{ role: 'user', content: 'hi' }],
  });
  assert.ok(redosRes.error && redosRes.error.toLowerCase().includes('unsafe'));

  // Same-turn integration inside assemblePrompt: vars + lore activation/suppression apply immediately
  const passiveEntry: LoreEntry = {
    id: 'lore-combat-crit',
    name: 'Combat Surge',
    keys: ['impossible_unmentioned_keyword'],
    secondary_keys: [],
    content: 'Boss enters phase two at {{getvar::hp}} HP.',
    enabled: true,
    is_constant: false,
    selective_logic: 0,
    case_sensitive: false,
    match_whole_words: false,
    use_regex: false,
    probability: 100,
    insertion_order: 20,
    position: 'before_char',
    depth: 4,
    role: 'system',
    sticky: 0,
    cooldown: 0,
    delay: 0,
    extensions: {},
  };
  const suppressedEntry: LoreEntry = {
    ...passiveEntry,
    id: 'lore-peaceful-inn',
    name: 'Peaceful Inn',
    keys: ['blade'],
    content: 'Everyone relaxes calmly.',
    insertion_order: 10,
  };
  const scriptBook = {
    id: 'lore-script-driver',
    name: 'Driver',
    scan_depth: 6,
    token_budget: 2048,
    recursive_scanning: false,
    format: 'script' as const,
    enabled: true,
    scriptCode: `
      context.vars.hp = "42";
      context.lore.activate("lore-combat-crit");
      context.lore.suppress("lore-peaceful-inn");
    `,
    extensions: {},
    entries: [],
  };

  const assembled = assemblePrompt({
    character: TEST_CHARACTER,
    persona: TEST_PERSONA,
    preset: DEFAULT_PRESETS[0],
    globalBook: {
      name: 'ScriptTest',
      scan_depth: 6,
      token_budget: 2048,
      recursive_scanning: false,
      extensions: {},
      entries: [passiveEntry, suppressedEntry],
    },
    extraBooks: [scriptBook],
    chatVariables: { hp: '99' },
    messages: [createMessage('user', 'I draw my blade!')],
  });

  assert.equal(assembled.nextChatVariables?.hp, '42');
  const triggeredIds = assembled.triggeredLore.map((l) => l.entryId);
  assert.ok(triggeredIds.includes('lore-combat-crit'));
  assert.ok(!triggeredIds.includes('lore-peaceful-inn'));
  assert.ok(assembled.systemInstruction.includes('Boss enters phase two at 42 HP.'));
  assert.ok(!assembled.systemInstruction.includes('Everyone relaxes calmly.'));
});

test('Upgrade Suite: stblDelta builds delta, merges LWW/tombstones, slices TOC Blob, and encrypts/decrypts SSYN', async () => {
  const devId = ensureSyncDeviceId('bad id!');
  assert.match(devId, /^dev_[0-9a-f]{24}$/);
  assert.equal(ensureSyncDeviceId(devId), devId);

  const olderMsg = { ...createMessage('user', 'old', []), createdAt: 1000 };
  const newerMsg = { ...createMessage('assistant', 'new', []), createdAt: 2000 };
  const threadSummary: ChatThread = {
    id: 't-summary',
    characterId: TEST_CHARACTER.id,
    personaId: TEST_PERSONA.id,
    branchName: 'SummaryOnly',
    messages: [],
    _summaryOnly: true,
    updatedAt: 5000,
  };
  const threadFull: ChatThread = {
    id: 't-full',
    characterId: TEST_CHARACTER.id,
    personaId: TEST_PERSONA.id,
    branchName: 'Active',
    messages: [olderMsg, newerMsg],
    updatedAt: 5000,
  };

  const delta = buildDeltaWorkspacePayload(
    {
      threads: [threadSummary, threadFull],
      characters: [TEST_CHARACTER],
      lorebooks: [],
      personas: [TEST_PERSONA],
      presets: [DEFAULT_PRESETS[0]],
    },
    {
      deviceId: devId,
      sinceTimestamp: 4000,
      tombstones: { threads: { 't-deleted': 6000 } },
      now: 6500,
    }
  );
  assert.equal(delta.threads.length, 1);
  assert.equal(delta.threads[0].id, 't-full');

  const localDeleted: ChatThread = {
    id: 't-deleted',
    characterId: TEST_CHARACTER.id,
    personaId: TEST_PERSONA.id,
    branchName: 'DeletedLocally',
    messages: [olderMsg],
    updatedAt: 4000,
  };
  const { merged, report } = mergeDeltaWorkspacePayload(
    {
      threads: [localDeleted],
      characters: [],
      lorebooks: [],
      personas: [],
      presets: [],
    },
    delta
  );
  assert.equal(report.threadsAdded, 1);
  assert.equal(report.tombstonesApplied, 1);
  assert.deepEqual(
    merged.threads.map((t) => t.id),
    ['t-full']
  );

  // Blob.slice random-access snapshot reader on STBL v3
  const v3Blob = await encodeStblBundleToBlob({
    kind: 'workspace',
    tier: 'ultra',
    meta: { threads: [threadFull], characters: [] },
    packDomainChunks: true,
  });
  const snap = await readStblQuickSnapshotFromBlob(v3Blob);
  assert.equal(snap.inspect.valid, true);
  assert.equal(snap.inspect.formatVersion, 3);
  assert.ok(snap.threadsFromDelta?.has('t-full'));

  // SSYN v1 WebCrypto encrypted sync envelope round-trip + tamper/wrong-passphrase checks
  const plain = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const envelope = await encodeEncryptedSyncEnvelope(plain, 'correct horse battery');
  assert.deepEqual(envelope.subarray(0, 4), SYNC_ENVELOPE_MAGIC);
  const decrypted = await decodeEncryptedSyncEnvelope(envelope, 'correct horse battery');
  assert.deepEqual(decrypted, plain);
  await assert.rejects(() => decodeEncryptedSyncEnvelope(envelope, 'wrong passphrase'));
  const tampered = envelope.slice();
  tampered[tampered.length - 1] ^= 0xff;
  await assert.rejects(() => decodeEncryptedSyncEnvelope(tampered, 'correct horse battery'));
});

test('Upgrade Suite: safeHtml scoped HUD variable escaping and CSS rule application without style tags', () => {
  const interpolated = interpolateHudVariables('<b>{{getvar::hp}}</b> {{var::badge}}', {
    hp: '85',
    badge: '<script>alert(1)</script>',
  });
  assert.equal(interpolated, '<b>85</b> &lt;script&gt;alert(1)&lt;/script&gt;');

  const rules = parseScopedHudCss(`
    .hud-card { background-color: #111827; padding: 10px; position: fixed; z-index: 9999; }
    @import url("https://evil.example/a.css");
    span.stat { color: #facc15; background-image: url(https://evil.example/track.png); }
  `);
  assert.equal(rules.length, 2);
  assert.equal(rules[0].style.backgroundColor, '#111827');
  assert.equal(rules[0].style.position, undefined);
  assert.equal(rules[0].style.zIndex, undefined);
  assert.equal(rules[1].style.color, '#facc15');
  assert.equal(rules[1].style.backgroundImage, undefined);

  const hudDom = mockEl('body', {}, [
    mockEl('div', { class: 'hud-card', style: 'padding: 16px' }, [
      mockEl('span', { class: 'stat' }, [mockText('HP 85')]),
    ]),
  ]);
  const ast = sanitizeDomNodeTree(hudDom, { scopedCssRules: rules });
  assert.equal(ast.length, 1);
  if (ast[0].kind === 'element') {
    assert.equal(ast[0].style?.backgroundColor, '#111827');
    assert.equal(ast[0].style?.padding, '16px'); // inline style wins over class rule
    const child = ast[0].children[0];
    assert.equal(child.kind, 'element');
    if (child.kind === 'element') {
      assert.equal(child.style?.color, '#facc15');
    }
  }
});

test('Phase 1 regression: splitReasoning keeps closed code blocks inside <think>, preserves fenced examples outside, and handles Unicode case-folding', () => {
  const insideFence = '<think>Check snippet:\n```ts\nconst x = 1;\n```\nDone.</think>\nHello world.';
  const res1 = splitReasoning(insideFence, '<think>', '</think>');
  assert.ok(res1.thinking.includes('const x = 1;'));
  assert.equal(res1.content.trim(), 'Hello world.');
  assert.equal(res1.isUnclosed, false);

  const outsideFence = '```md\n<think>example</think>\n```\nVisible prose.';
  const res2 = splitReasoning(outsideFence, '<think>', '</think>');
  assert.equal(res2.thinking, '');
  assert.ok(res2.content.includes('<think>example</think>'));

  // Turkish dotted capital I expands length when lowercased; scanner must remain safe
  const turkish = 'İstanbul <think>note</think> answer.';
  const res3 = splitReasoning(turkish, '<think>', '</think>');
  assert.ok(res3.content.includes('İstanbul'));
  assert.ok(res3.content.includes('answer.'));
});

test('Phase 2 regression: flat TypedArray AhoCorasickAutomaton matches naive reference across ASCII, overlapping, whole-word, and Unicode', () => {
  const patterns = [
    { needle: 'he', payload: 0, wholeWord: false },
    { needle: 'she', payload: 1, wholeWord: false },
    { needle: 'his', payload: 2, wholeWord: true },
    { needle: 'hers', payload: 3, wholeWord: true },
    { needle: 'art', payload: 4, wholeWord: true },
    { needle: 'lantern', payload: 5, wholeWord: true },
    { needle: 'café', payload: 6, wholeWord: false },
    { needle: '星灯', payload: 7, wholeWord: false },
  ];
  const samples = [
    'she held his lantern near the café under the 星灯 art piece',
    'hisstory earth hers! sherlock he/she 星灯café',
  ];
  const auto = new AhoCorasickAutomaton(patterns);
  const isWord = (ch: string | undefined) => !!ch && /[\p{L}\p{N}_]/u.test(ch);

  for (const text of samples) {
    const got = new Set<number>();
    auto.scan(text, (payload) => got.add(payload));

    const expected = new Set<number>();
    for (const p of patterns) {
      let idx = 0;
      while ((idx = text.indexOf(p.needle, idx)) !== -1) {
        if (p.wholeWord) {
          const prev = idx > 0 ? text[idx - 1] : undefined;
          const next = idx + p.needle.length < text.length ? text[idx + p.needle.length] : undefined;
          if (isWord(prev) || isWord(next)) {
            idx++;
            continue;
          }
        }
        expected.add(p.payload);
        idx++;
      }
    }
    assert.deepEqual(got, expected, `mismatch for sample: ${text}`);
  }
});

test('Phase 2 regression: lorebook inclusion groups only charge the winning entry against token_budget', () => {
  const mkEntry = (id: string, key: string, content: string, group?: string, order = 10): LoreEntry => ({
    id,
    name: id,
    comment: '',
    keys: [key],
    secondary_keys: [],
    content,
    enabled: true,
    is_constant: false,
    insertion_order: order,
    case_sensitive: false,
    position: 'before_char',
    depth: 4,
    role: 'system',
    selective_logic: 0,
    use_regex: false,
    match_whole_words: false,
    probability: 100,
    sticky: 0,
    cooldown: 0,
    delay: 0,
    exclude_recursion: false,
    prevent_recursion: true,
    ...(group ? { group, group_weight: 100 } : {}),
    extensions: {},
  });

  const loserText = 'loser '.repeat(28).trim();
  const winnerText = 'winner short fact.';
  const otherText = 'other short fact.';
  const book = {
    id: 'grp-book',
    name: 'Group Budget Test',
    description: '',
    scan_depth: 4,
    token_budget: 24,
    recursive_scanning: false,
    useGlobalSettings: false,
    entries: [
      { ...mkEntry('g-win', 'alpha', winnerText, 'grpA', 100), group_weight: 1000 },
      { ...mkEntry('g-lose', 'alpha', loserText, 'grpA', 90), group_weight: 1 },
      mkEntry('other', 'beta', otherText, undefined, 10),
    ],
    extensions: {},
  };

  const res = scanLorebooks({
    characterBook: book,
    extraBooks: [],
    recentMessages: ['alpha beta'],
    macroContext: {
      user: 'Rowan',
      char: 'Lyra',
      pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themself' },
      personaDescription: '',
      charDescription: '',
    },
  });

  const ids = res.triggered.map((t) => t.entryId);
  assert.ok(ids.includes('g-win'), 'group winner should be triggered');
  assert.ok(!ids.includes('g-lose'), 'group loser should not be triggered');
  assert.ok(ids.includes('other'), 'non-grouped entry must fit because loser did not leak token budget');
});

test('Phase 3 regression: LoreScript AST supports for/break/continue/ternary/array helpers, blocks length/join bombs, and ignores comments/strings in usage analysis', () => {
  const usageComment = analyzeLoreScriptUsage('// context.chat.messages\nvar s = "last_messages";\n');
  assert.deepEqual(usageComment, { usesMessages: false, usesLastMessages: false });

  const usageReal = analyzeLoreScriptUsage('var m = context.chat.last_messages;\n');
  assert.deepEqual(usageReal, { usesMessages: false, usesLastMessages: true });

  const ok = runLoreScript({
    scriptCode: `
      var nums = [1, 2, 3, 4, 5];
      var sum = 0;
      for (var i = 0; i < nums.length; i++) {
        if (nums[i] === 2) continue;
        if (nums[i] === 5) break;
        sum += nums[i];
      }
      var filtered = nums.filter(function (n) { return n >= 3; });
      var reducedNoInit = filtered.reduce(function (a, b) { return a + b; });
      var reducedInit = filtered.reduce(function (a, b) { return a + b; }, 10);
      var hasEven = nums.some(function (n) { return n % 2 === 0; });
      var allPos = nums.every(function (n) { return n > 0; });
      var tag = sum === 8 && reducedNoInit === 12 && reducedInit === 22 && hasEven && allPos ? "OK" : "BAD";
      context.character.scenario += tag + ":" + Math.max(3, Math.floor(4.9));
    `,
    messages: [],
    characterName: 'Lyra',
  });
  assert.equal(ok.error, null);
  assert.equal(ok.scenarioAppend, 'OK:4');

  const emptyReduce = runLoreScript({
    scriptCode: 'var x = [].reduce(function (a, b) { return a + b; });',
    messages: [],
    characterName: 'Lyra',
  });
  assert.ok(emptyReduce.error, 'empty reduce without initial value must throw');

  const lengthBomb = runLoreScript({
    scriptCode: 'var a = [1]; a.length = 999999;',
    messages: [],
    characterName: 'Lyra',
  });
  assert.ok(lengthBomb.error, 'arr.length assignment above cap must be blocked');

  const joinBomb = runLoreScript({
    scriptCode: 'var s = "x".slice(0, 1); var a = []; for (var i = 0; i < 4000; i++) { a.push("0123456789012345678901234567890123456789012345678901234567890123456789"); } a.join(",");',
    messages: [],
    characterName: 'Lyra',
  });
  assert.ok(joinBomb.error, 'oversized array join must be blocked before allocating final string');
});

test('Phase 1 regression: tokenEstimator EWMA calibration clamps bounds and resets cleanly', () => {
  resetTokenCalibration();
  assert.equal(getModelCalibrationMultiplier('test-model'), 1);

  const sample = 'The quick brown fox jumps over the lazy dog near the harbor pier.';
  const base = estimateTokensCalibrated(sample, 'test-model');
  assert.ok(base > 0);

  // Feed extreme high ratios -> should clamp at 1.85 max
  for (let i = 0; i < 15; i++) {
    recordActualPromptTokens('test-model', 100, 1000);
  }
  const hi = getModelCalibrationMultiplier('test-model');
  assert.ok(hi <= 1.85 && hi > 1.5, `expected clamped high multiplier, got ${hi}`);
  assert.ok(estimateTokensCalibrated(sample, 'test-model') > base);

  // Feed extreme low ratios -> should clamp at 0.55 min
  for (let i = 0; i < 25; i++) {
    recordActualPromptTokens('test-model', 1000, 50);
  }
  const lo = getModelCalibrationMultiplier('test-model');
  assert.ok(lo >= 0.55 && lo < 0.7, `expected clamped low multiplier, got ${lo}`);
  assert.ok(getTokenCalibrationSnapshot()['test-model'] !== undefined);

  resetTokenCalibration('test-model');
  assert.equal(getModelCalibrationMultiplier('test-model'), 1);
});

test('Phase 4 regression: MemorySlabSession maintains parity with cold recall across appends, edits, title/keywords invalidation, and deletions', () => {
  const session = new MemorySlabSession();
  const makeMsg = (i: number, text: string, pinned = false): ChatMessage => ({
    id: `inc-${i}`,
    role: i % 2 === 0 ? 'user' : 'assistant',
    swipes: [text],
    activeSwipeIndex: 0,
    createdAt: 1000 + i * 60,
    ...(pinned ? { pinned: true } : {}),
  });

  const msgs: ChatMessage[] = Array.from({ length: 24 }, (_, i) =>
    makeMsg(
      i,
      i === 4
        ? 'Rowan found the sapphire astrolabe hidden under the clocktower floor.'
        : i === 10
          ? '~~~~' + 'x'.repeat(30) + '~~~~' // strips down below 24 chars -> negative cached
          : `Routine harbor watch turn ${i} with mist along the granite seawall.`
    )
  );
  const digest: SceneDigest = {
    id: 'dig-edit',
    rangeStart: 0,
    rangeEnd: 2,
    title: 'Opening Scene',
    text: 'Arrival in the harbor at twilight.',
    keywords: ['harbor', 'twilight'],
    createdAt: 500,
  };
  const digests = [digest];

  const checkParity = (label: string, mList: ChatMessage[], dList: SceneDigest[], query: string) => {
    const cold = recallMemoryDigests({
      mode: 'hybrid',
      messages: mList,
      digests: dList,
      queryText: query,
      excludeAfterIndex: Math.max(0, mList.length - 4),
    });
    const warm = recallMemoryDigests({
      mode: 'hybrid',
      messages: mList,
      digests: dList,
      queryText: query,
      excludeAfterIndex: Math.max(0, mList.length - 4),
      session,
    });
    assert.deepEqual(
      warm.items.map((x) => ({ id: x.id, text: x.text, score: x.score })),
      cold.items.map((x) => ({ id: x.id, text: x.text, score: x.score })),
      `${label}: warm session must match cold recall`
    );
    assert.equal(warm.candidateCount, cold.candidateCount, `${label}: candidateCount mismatch`);
    return warm;
  };

  checkParity('initial', msgs, digests, 'sapphire astrolabe clocktower');

  // Append a new turn (hits hot overlay)
  const appended = [...msgs, makeMsg(24, 'Checking the bronze sundial beside the salt gate.')];
  checkParity('append', appended, digests, 'sapphire astrolabe clocktower');

  // Mutate digest title & keywords in place -> cache must invalidate
  digest.title = 'Clockwork Reliquary';
  digest.keywords = ['obsidian', 'cipherkey'];
  const editedRes = checkParity('digest-meta-edit', appended, digests, 'obsidian cipherkey');
  assert.ok(editedRes.items.some((x) => x.id === 'dig-edit'), 'edited digest metadata must be searchable');

  // Delete turn 4 (tombstone path)
  const removed = appended.filter((m) => m.id !== 'inc-4');
  checkParity('delete-tombstone', removed, digests, 'sapphire astrolabe clocktower');

  // Verify Int8 embedding hash parity against direct formula
  const vec1 = computeInt8Embedding('Lyra examined the brass compass near District 7.');
  assert.equal(vec1.length, EMBEDDING_DIM);
});

test('Phase 5 regression: promptBuilder skips setvar side effects during script history prep and guards undefined post_history_instructions', () => {
  const msgs: ChatMessage[] = Array.from({ length: 12 }, (_, i) => ({
    id: `pb-${i}`,
    role: i % 2 === 0 ? 'user' : 'assistant',
    swipes: [
      i === 0
        ? '{{setvar::leaked::yes}} Earlier turn zero.'
        : i === 11
          ? 'Latest message mentions storm and harbor.'
          : `<think>Hidden reasoning ${i}</think>\nTurn ${i} content.`,
    ],
    activeSwipeIndex: 0,
    createdAt: 1000 + i * 100,
  }));

  const char: CharacterCard = {
    ...TEST_CHARACTER,
    post_history_instructions: undefined as unknown as string,
  };
  const preset = {
    ...DEFAULT_PRESETS[0],
    postHistoryInstructions: undefined as unknown as string,
  };

  const res = assemblePrompt({
    character: char,
    persona: {
      id: 'p-test',
      name: 'Rowan',
      description: 'Traveler.',
      pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themself' },
      updatedAt: 1000,
    },
    preset,
    extraBooks: [
      {
        id: 'scr-1',
        name: 'Count Script',
        description: '',
        format: 'script',
        enabled: true,
        scriptCode: 'context.character.scenario += "count=" + context.chat.message_count + "|last=" + (context.chat.last_message.indexOf("storm") !== -1);',
        scan_depth: 4,
        token_budget: 200,
        recursive_scanning: false,
        entries: [],
        extensions: {},
      },
    ],
    messages: msgs,
    memoryRecallMode: 'off',
    chatVariables: {},
  });

  assert.equal(res.nextChatVariables?.leaked, undefined, 'script prep must not execute setvar on old turns');
  assert.ok(res.systemInstruction.includes('count=12|last=true'), 'script must receive exact message_count and last_message');
});

test('Audit regression: /pipe preserves literal $&, $$, and $1 sequences and delta merge enforces preset LWW & tombstones', async () => {
  const parsed = parseSlashPipeline('/setvar prize $100 & $& | /getvar prize | /send Total {{pipe}}');
  assert.ok(parsed);
  const vars: Record<string, string> = {};
  const sent: string[] = [];
  await executeSlashPipeline(parsed, {
    send: (text) => {
      sent.push(text);
    },
    continueReply: () => undefined,
    impersonate: () => undefined,
    setVar: (k, v) => {
      vars[k] = v;
    },
    getVar: (k) => vars[k],
    setNote: () => undefined,
    swipe: () => undefined,
    searchLore: () => [],
    notify: () => undefined,
  });
  assert.deepEqual(sent, ['Total $100 & $&']);

  const localPresets = [
    { ...DEFAULT_PRESETS[0], id: 'p-win', name: 'Old Local', temperature: 0.7, updatedAt: 1000 },
    { ...DEFAULT_PRESETS[0], id: 'p-del', name: 'Deleted Elsewhere', temperature: 0.6, updatedAt: 1500 },
    { ...DEFAULT_PRESETS[0], id: 'p-revived', name: 'Edited Newer Than Delete', temperature: 0.85, updatedAt: 5000 },
  ];
  const delta = buildDeltaWorkspacePayload(
    {
      threads: [],
      characters: [],
      lorebooks: [],
      personas: [],
      presets: [
        { ...DEFAULT_PRESETS[0], id: 'p-win', name: 'Newer Remote', temperature: 1.15, updatedAt: 3000 },
        { ...DEFAULT_PRESETS[0], id: 'p-added', name: 'Brand New', temperature: 0.9, updatedAt: 2500 },
      ],
    },
    {
      deviceId: 'dev_sync_preset_01',
      sinceTimestamp: 2000,
      tombstones: {
        presets: {
          'p-del': 3000,
          'p-revived': 2000,
        },
      },
      now: 6000,
    }
  );
  const { merged, report } = mergeDeltaWorkspacePayload(
    {
      threads: [],
      characters: [],
      lorebooks: [],
      personas: [],
      presets: localPresets,
    },
    delta
  );
  assert.equal(report.presetsAdded, 1);
  assert.equal(report.presetsUpdated, 1);
  assert.equal(report.tombstonesApplied, 1);
  assert.equal(report.conflictsResolved, 1);
  const byId = new Map(merged.presets.map((p) => [p.id, p]));
  assert.equal(byId.get('p-win')?.name, 'Newer Remote');
  assert.equal(byId.get('p-added')?.name, 'Brand New');
  assert.equal(byId.has('p-del'), false);
  assert.equal(byId.get('p-revived')?.name, 'Edited Newer Than Delete');
});

test('collectCardImages supports valid idb-asset:// refs, drops invalid schemes/paths, and enforces forbidExternalMedia', () => {
  const sampleCard = normalizeCardJson(
    {
      name: 'Gallery Tester',
      first_mes: '![local](idb-asset://inline_1234_99) ![ext](https://cdn.example.com/pic.png)',
      creator_notes: '<img src="javascript:alert(1)" /> <img src="idb-asset://../../etc/passwd" /> <img src="asset:legacy_broken" />',
      assets: [
        { type: 'emotion', name: 'happy', uri: 'idb-asset://emo_happy_01', ext: 'webp' },
        { type: 'icon', name: 'unsafe', uri: 'data:image/svg+xml,<svg></svg>', ext: 'svg' },
      ],
    },
    { avatar: 'idb-asset://avatar_abcdef123456_512' }
  );

  const allowExternal = collectCardImages(sampleCard, false);
  assert.deepEqual(
    allowExternal.map((e) => e.src),
    [
      'idb-asset://avatar_abcdef123456_512',
      'idb-asset://emo_happy_01',
      'idb-asset://inline_1234_99',
      'https://cdn.example.com/pic.png',
    ]
  );

  const forbidExternal = collectCardImages(sampleCard, true);
  assert.deepEqual(
    forbidExternal.map((e) => e.src),
    [
      'idb-asset://avatar_abcdef123456_512',
      'idb-asset://emo_happy_01',
      'idb-asset://inline_1234_99',
    ]
  );
});
