import { performance } from 'node:perf_hooks';
import { scanLorebooks } from '../src/core/lorebook';
import { assemblePrompt } from '../src/core/promptBuilder';
import {
  buildLocalSceneDigest,
  computeInt8Embedding,
  encodeDigestVector,
  MemorySlabSession,
  recallMemoryDigests,
} from '../src/core/memoryRecall';
import { decodeStblBundle, encodeStblBundle, sha256Bytes } from '../src/core/stbl';
import { createWorkspaceStore } from '../src/core/workspaceStore';
import { createInitialState } from '../src/services/storage';
import type {
  CharacterBook,
  CharacterCard,
  ChatMessage,
  ContextTemplateConfig,
  GlobalLoreSettings,
  LoreEntry,
  SamplingPreset,
  SceneDigest,
  UserPersona,
} from '../src/types/sable';

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function bench(
  name: string,
  warmup: number,
  iterations: number,
  fn: () => void | Promise<void>
) {
  for (let i = 0; i < warmup; i++) await fn();
  const times: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    await fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  const p50 = percentile(times, 50);
  const p95 = percentile(times, 95);
  return { name, meanMs: +mean.toFixed(3), p50Ms: +p50.toFixed(3), p95Ms: +p95.toFixed(3), iterations };
}

function makeLoreBook1000(): CharacterBook {
  const entries: LoreEntry[] = [];
  const themes = ['citadel', 'obsidian', 'moonlight', 'cipher', 'archive', 'merchant', 'harbor', 'lantern', 'relic', 'sanctuary'];
  for (let i = 0; i < 1000; i++) {
    const theme = themes[i % themes.length];
    const nextTheme = themes[(i + 1) % themes.length];
    entries.push({
      id: `entry-${i}`,
      name: `Entry ${i}`,
      keys: [`${theme}_${i % 20}`, i % 7 === 0 ? `alias${i}` : theme],
      secondary_keys: i % 5 === 0 ? ['ember'] : [],
      content: `Record ${i}: Ancient lore regarding ${theme}_${i % 20} connected to ${nextTheme}_${(i + 1) % 20} inside the obsidian harbor vault.`,
      enabled: true,
      is_constant: i % 100 === 0,
      insertion_order: (i % 50) * 10,
      case_sensitive: false,
      position: i % 3 === 0 ? 'at_depth' : 'before_char',
      depth: (i % 6) + 1,
      role: 'system',
      selective_logic: 0,
      match_whole_words: i % 2 === 0,
      probability: 100,
      extensions: {},
    });
  }
  return {
    id: 'bench-book-1000',
    name: 'Bench 1000 Book',
    description: '',
    scan_depth: 20,
    token_budget: 2400,
    recursive_scanning: true,
    entries,
    extensions: {},
  };
}

function makeMessages(count: number): ChatMessage[] {
  const msgs: ChatMessage[] = [];
  const snippets = [
    'We crossed the obsidian harbor under dim moonlight while carrying the cipher ember ledger.',
    'The merchant whispered about citadel_3 and the sealed relic hidden beneath the archive stairs.',
    'A lantern flickered along the sanctuary archway as footsteps echoed across cold stone.',
    'She checked the brass astrolabe, noting the harbor tide would retreat before midnight.',
  ];
  for (let i = 0; i < count; i++) {
    msgs.push({
      id: `msg-${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      swipes: [`Turn ${i}: ${snippets[i % snippets.length]} Details: ${'a'.repeat(160)}`],
      activeSwipeIndex: 0,
      createdAt: 1700000000000 + i * 60_000,
    });
  }
  return msgs;
}

const persona: UserPersona = {
  id: 'p-1',
  name: 'Rowan',
  description: 'A careful cartographer who documents ruins.',
  pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themself' },
  updatedAt: 1,
};

const book1000 = makeLoreBook1000();

const character: CharacterCard = {
  id: 'c-1',
  spec: 'chara_card_v2',
  spec_version: '2.0',
  name: 'Aria',
  description: 'Keeper of the Obsidian Archive with dry wit and deep memory.',
  personality: 'Measured, perceptive, protective of forbidden maps.',
  scenario: 'Rain falls over the sunken harbor as Rowan arrives with an unsealed cipher.',
  first_mes: 'You are late, {user}.',
  alternate_greetings: [],
  mes_example: '<START>\n{{user}}: Show me the map.\n{{char}}: *Sets a brass weight on the parchment.* Only if you know what it costs.',
  system_prompt: 'Write vivid, grounded prose with clear sensory continuity.',
  post_history_instructions: 'Stay in character and honor established scene state.',
  creator_notes: '',
  tags: ['fantasy', 'mystery'],
  avatar: '',
  character_book: { ...book1000, entries: book1000.entries.slice(0, 120) },
  extensions: {},
  updatedAt: 1,
};

const preset: SamplingPreset = {
  id: 'pr-1',
  name: 'Default',
  systemPrompt: 'You are a roleplay narrator.',
  postHistoryInstructions: '',
  authorNote: 'Maintain brisk pacing.',
  authorNoteDepth: 2,
  contextTokenBudget: 8192,
  maxTokens: 512,
  temperature: 0.8,
  topP: 0.95,
  topK: 40,
  minP: 0.05,
  repetitionPenalty: 1.05,
  thinkingLevel: 'low',
};

const globalLoreSettings: GlobalLoreSettings = {
  insertionStrategy: 'sorted_evenly',
  scanDepth: 20,
  tokenBudget: 2400,
  recursiveScanning: true,
  maxRecursionSteps: 3,
  caseSensitive: false,
  matchWholeWords: false,
};

const messages500 = makeMessages(500);
const context32k = messages500
  .slice(-90)
  .map((m) => m.swipes[0])
  .join('\n')
  .slice(0, 32_768);

const digests200: SceneDigest[] = Array.from({ length: 200 }, (_, i) => {
  const start = (i * 2) % 400;
  const text = `Scene ${i}: In the obsidian harbor near citadel_${i % 20}, Rowan and Aria deciphered relic_${i % 15} beside the lantern arch.`;
  const vec = encodeDigestVector(computeInt8Embedding(text));
  return (
    buildLocalSceneDigest({
      messages: messages500,
      rangeStart: start,
      rangeEnd: start + 2,
      userName: persona.name,
      charName: character.name,
      id: `dig-${i}`,
      createdAt: 1700000000000 + i * 1000,
    }) ?? {
      id: `dig-${i}`,
      rangeStart: start,
      rangeEnd: start + 2,
      text,
      keywords: ['obsidian', 'harbor', `citadel_${i % 20}`, 'relic', 'lantern'],
      vec,
      createdAt: 1700000000000 + i * 1000,
    }
  );
});

async function main() {
  const results = [];

  results.push(
    await bench('Lorebook scan (1000 entries, 32KB, recursive)', 3, 25, () => {
      scanLorebooks({
        characterBook: { ...book1000, entries: [] },
        globalBook: book1000,
        recentMessages: [context32k],
        globalSettings: globalLoreSettings,
        macroContext: {
          user: persona.name,
          char: character.name,
          pronouns: persona.pronouns,
        },
        activePersonaId: persona.id,
        loreLastFired: {},
      });
    })
  );

  results.push(
    await bench('Prompt assembly + KV-cache (500 turns)', 3, 30, () => {
      assemblePrompt({
        character,
        persona,
        preset,
        globalBook: book1000,
        globalLoreSettings,
        messages: messages500,
        kvCacheLayout: true,
        kvCacheAnchorTurns: 2,
        kvCacheStrideTurns: 8,
      });
    })
  );

  const slab = new MemorySlabSession();
  results.push(
    await bench('Hybrid Memory Recall cold (200 digests + 500 msgs)', 2, 15, () => {
      recallMemoryDigests({
        mode: 'hybrid',
        digests: digests200,
        messages: messages500,
        excludeAfterIndex: 420,
        topK: 6,
        maxTokens: 480,
        userName: persona.name,
        charName: character.name,
      });
    })
  );
  // Warm slab session
  results.push(
    await bench('Hybrid Memory Recall warm slab (200 digests + 500 msgs)', 3, 30, () => {
      recallMemoryDigests({
        mode: 'hybrid',
        digests: digests200,
        messages: messages500,
        excludeAfterIndex: 420,
        topK: 6,
        maxTokens: 480,
        userName: persona.name,
        charName: character.name,
        session: slab,
      });
    })
  );

  const assetBytes = new Uint8Array(256 * 1024);
  for (let i = 0; i < assetBytes.length; i++) assetBytes[i] = (i * 31 + 17) & 0xff;
  const assetSha = await sha256Bytes(assetBytes);
  const metaPayload = { format: 'bench-v3', card: character, messages: messages500.slice(0, 120) };
  let encoded: Uint8Array = new Uint8Array(0);
  results.push(
    await bench('STBL v3 encode (120 msgs + 256KB asset, compressed)', 2, 12, async () => {
      encoded = await encodeStblBundle({
        kind: 'character',
        tier: 'balanced',
        meta: metaPayload,
        assets: [{ id: 'avatar_primary', mime: 'image/webp', sha256: assetSha, bytes: assetBytes }],
        compress: true,
      });
    })
  );
  results.push(
    await bench('STBL v3 decode + CRC-32C verify', 2, 15, async () => {
      await decodeStblBundle(encoded, 'character');
    })
  );

  const instructTemplate: ContextTemplateConfig = {
    useInstructFormatting: true,
    storyString: '{{system}}\n{{description}}\n{{personality}}\n{{scenario}}\n{{persona}}\n{{lore}}\n{{mesExamples}}',
    systemPrefix: '### System:\n',
    systemSuffix: '\n',
    userPrefix: '### User:\n',
    userSuffix: '\n',
    assistantPrefix: '### Assistant:\n',
    assistantSuffix: '\n',
    chatSeparator: '\n',
  };
  results.push(
    await bench('Instruct storyString prompt assembly (500 turns)', 3, 25, () => {
      assemblePrompt({
        character,
        persona,
        preset,
        globalBook: book1000,
        globalLoreSettings,
        messages: messages500,
        contextTemplate: instructTemplate,
      });
    })
  );

  const initialState = createInitialState();
  const benchThreadId = initialState.threads[0]?.id ?? 'bench-thread-1';
  if (initialState.threads.length === 0) {
    initialState.characters = [character];
    initialState.personas = [persona];
    initialState.defaultPersonaId = persona.id;
    initialState.activeCharacterId = character.id;
    initialState.activePersonaId = persona.id;
    initialState.activeThreadId = benchThreadId;
    initialState.threads = [
      {
        id: benchThreadId,
        characterId: character.id,
        personaId: persona.id,
        branchName: 'Main Story',
        messages: messages500.slice(0, 40),
        updatedAt: 1000,
      },
    ];
  }
  const sliceStore = createWorkspaceStore(initialState);
  let unrelatedCalls = 0;
  let threadCalls = 0;
  const unsubSlice = [
    sliceStore.subscribe('nav', () => { unrelatedCalls += 1; }),
    sliceStore.subscribe('meta', () => { unrelatedCalls += 1; }),
    sliceStore.subscribe('characters', () => { unrelatedCalls += 1; }),
    sliceStore.subscribe('personas', () => { unrelatedCalls += 1; }),
    sliceStore.subscribe('threads', () => { threadCalls += 1; }),
  ];
  results.push(
    await bench('WorkspaceStore slice update (1000 thread mutations)', 1, 5, () => {
      unrelatedCalls = 0;
      threadCalls = 0;
      for (let i = 0; i < 1000; i++) {
        sliceStore.updateThread(benchThreadId, (t) => ({ ...t, updatedAt: 1000 + i }));
      }
      if (unrelatedCalls !== 0 || threadCalls !== 1000) {
        throw new Error(`Slice isolation violated: unrelated=${unrelatedCalls}, threads=${threadCalls}`);
      }
    })
  );
  for (const u of unsubSlice) u();

  // Synthetic SSE stream burst benchmark (2000 delta events split across random 64-byte chunks)
  const ssePayload = Array.from(
    { length: 2000 },
    (_, i) => `data: {"delta":"token_${i} ","reasoning":""}\n\n`
  ).join('');
  const sseBytes = new TextEncoder().encode(ssePayload);
  results.push(
    await bench('SSE line framing (2000 events, 64B chunks, split)', 2, 15, () => {
      const dec = new TextDecoder();
      let buf = '';
      let count = 0;
      for (let off = 0; off < sseBytes.byteLength; off += 64) {
        buf += dec.decode(sseBytes.subarray(off, Math.min(off + 64, sseBytes.byteLength)), {
          stream: true,
        });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const raw of lines) {
          const line = raw.trim();
          if (line.startsWith('data:')) count++;
        }
      }
      buf += dec.decode();
      if (buf.trim().startsWith('data:')) count++;
      if (count !== 2000) throw new Error(`Expected 2000 SSE events, got ${count}`);
    })
  );
  results.push(
    await bench('SSE line framing (2000 events, 64B chunks, byte-scan)', 2, 15, () => {
      const dec = new TextDecoder();
      let pending = new Uint8Array(0);
      let count = 0;
      for (let off = 0; off < sseBytes.byteLength; off += 64) {
        const chunk = sseBytes.subarray(off, Math.min(off + 64, sseBytes.byteLength));
        let work: Uint8Array;
        if (pending.byteLength === 0) {
          work = chunk;
        } else {
          work = new Uint8Array(pending.byteLength + chunk.byteLength);
          work.set(pending, 0);
          work.set(chunk, pending.byteLength);
        }
        let start = 0;
        let nl = work.indexOf(10, start);
        while (nl !== -1) {
          if (nl > start) {
            const line = dec.decode(work.subarray(start, nl)).trim();
            if (line.startsWith('data:')) count++;
          }
          start = nl + 1;
          nl = work.indexOf(10, start);
        }
        pending = start < work.byteLength ? work.slice(start) : new Uint8Array(0);
      }
      if (pending.byteLength > 0) {
        const line = dec.decode(pending).trim();
        if (line.startsWith('data:')) count++;
      }
      if (count !== 2000) throw new Error(`Expected 2000 SSE events, got ${count}`);
    })
  );
  results.push(
    await bench('SSE line framing (2000 events, 64B chunks, cursor-indexOf)', 2, 15, () => {
      const dec = new TextDecoder();
      let buf = '';
      let count = 0;
      for (let off = 0; off < sseBytes.byteLength; off += 64) {
        buf += dec.decode(sseBytes.subarray(off, Math.min(off + 64, sseBytes.byteLength)), {
          stream: true,
        });
        let lineStart = 0;
        let nlIdx = buf.indexOf('\n', lineStart);
        while (nlIdx !== -1) {
          const line = buf.slice(lineStart, nlIdx).trim();
          lineStart = nlIdx + 1;
          if (line.startsWith('data:')) count++;
          nlIdx = buf.indexOf('\n', lineStart);
        }
        if (lineStart > 0) buf = buf.slice(lineStart);
      }
      buf += dec.decode();
      if (buf.trim().startsWith('data:')) count++;
      if (count !== 2000) throw new Error(`Expected 2000 SSE events, got ${count}`);
    })
  );

  console.log(
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        node: process.version,
        stblEncodedBytes: encoded.byteLength,
        benchmarks: results,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
