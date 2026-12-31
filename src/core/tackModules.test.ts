import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  BUNDLED_STARTER_MODULES,
  TACK_MODULE_SCHEMA,
  composeActiveModuleHooks,
  getLayoutTackFxKind,
  getTackFxLabel,
  isOfficialStableModule,
  mergeModuleCatalogs,
  summarizeModuleHooks,
  validateTackModule,
  type CachedTackModule,
} from './tackModules';
import {
  extractLatestHudBlock,
  findLatestHudInMessages,
  formatHudPromptContext,
  formatInventoryList,
  parseHudFields,
  parseHudMeter,
  parseInventoryList,
  sanitizeStatusHudData,
  stepHudMeter,
} from './statusHud';
import type { ChatMessage, QuickReplyItem, RegexRule, SamplingPreset } from '../types/stable';

const BASE_PRESET: SamplingPreset = {
  id: 'test-preset',
  name: 'Test Preset',
  systemPrompt: 'Base system.',
  preHistoryInstructions: 'Base pre.',
  authorNote: 'Base note.',
  postHistoryInstructions: 'Base post.',
  temperature: 0.9,
  topP: 0.95,
  topK: 0,
  minP: 0.05,
  repetitionPenalty: 1.0,
  maxTokens: 512,
  contextTokenBudget: 8192,
  authorNoteDepth: 2,
  thinkingLevel: 'medium',
};

const BASE_REGEX: RegexRule[] = [
  {
    id: 'user-rx-1',
    name: 'User rule',
    pattern: 'foo',
    flags: 'g',
    replacement: 'bar',
    placements: ['display'],
    enabled: true,
  },
];

const BASE_QR: QuickReplyItem[] = [
  {
    id: 'user-qr-1',
    label: 'Wave',
    command: '*waves*',
    autoSend: false,
  },
];

describe('Tack Room starter packs on disk', () => {
  it('ships manifest.json and four valid starter packs matching BUNDLED_STARTER_MODULES', () => {
    const modulesDir = path.resolve(process.cwd(), 'modules');
    const manifestPath = path.join(modulesDir, 'manifest.json');
    assert.ok(fs.existsSync(manifestPath), 'modules/manifest.json must exist');

    const indexJson = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      version?: number;
      modules?: string[];
    };
    assert.equal(indexJson.version, 1);
    assert.ok(Array.isArray(indexJson.modules));
    assert.equal(indexJson.modules.length, 4);

    const bundledById = new Map(BUNDLED_STARTER_MODULES.map((m) => [m.id, m]));
    assert.equal(bundledById.size, 4);

    const seenIds = new Set<string>();
    for (const filename of indexJson.modules) {
      const filePath = path.join(modulesDir, filename);
      assert.ok(fs.existsSync(filePath), `Missing module file: ${filename}`);
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
      const result = validateTackModule(raw);
      assert.equal(result.ok, true, `${filename} failed validation: ${result.errors.join(', ')}`);
      assert.ok(result.manifest);
      seenIds.add(result.manifest.id);

      const bundled = bundledById.get(result.manifest.id);
      assert.ok(bundled, `Bundled copy missing for ${result.manifest.id}`);
      assert.deepEqual(result.manifest, bundled, `${filename} drifted from BUNDLED_STARTER_MODULES`);
    }
    assert.equal(seenIds.size, 4);
  });
});

describe('validateTackModule hardening', () => {
  it('rejects wrong schema, invalid id, unsafe ReDoS regex, and invalid prompt slot', () => {
    assert.equal(validateTackModule(null).ok, false);
    assert.equal(validateTackModule([]).ok, false);

    const badSchema = validateTackModule({
      schema: 'other-v2',
      id: 'ok-id',
      name: 'Bad Schema',
    });
    assert.equal(badSchema.ok, false);

    const badId = validateTackModule({
      schema: TACK_MODULE_SCHEMA,
      id: '../escape',
      name: 'Bad Id',
    });
    assert.equal(badId.ok, false);

    const badRegex = validateTackModule({
      schema: TACK_MODULE_SCHEMA,
      id: 'redos-pack',
      name: 'ReDoS Pack',
      regexRules: [
        {
          id: 'evil',
          name: 'Evil',
          pattern: '(a+)+$',
          flags: 'g',
          replacement: 'x',
          placements: ['display'],
        },
      ],
    });
    assert.equal(badRegex.ok, false);

    const badSlot = validateTackModule({
      schema: TACK_MODULE_SCHEMA,
      id: 'slot-pack',
      name: 'Bad Slot',
      prompts: [{ id: 'p1', slot: 'injectedScript', content: 'hi' }],
    });
    assert.equal(badSlot.ok, false);
  });

  it('strips prototype keys and ignores arbitrary code/script fields', () => {
    const raw = JSON.parse(
      `{
        "schema": "${TACK_MODULE_SCHEMA}",
        "id": "safe-pack",
        "name": "Safe Pack",
        "description": "Test",
        "__proto__": { "polluted": true },
        "constructor": { "prototype": { "polluted": true } },
        "script": "globalThis.pwned = 1",
        "code": "eval('1')",
        "prompts": [{ "id": "p1", "slot": "authorNote", "content": "Keep calm." }],
        "commands": [{ "id": "c1", "label": "Ping", "command": "*pings*", "autoSend": true }],
        "regexRules": []
      }`
    ) as unknown;

    const result = validateTackModule(raw);
    assert.equal(result.ok, true);
    assert.ok(result.manifest);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    assert.equal('script' in result.manifest, false);
    assert.equal('code' in result.manifest, false);
    assert.equal(result.manifest.commands[0].id, 'mod:safe-pack:c1');
  });
});

describe('composeActiveModuleHooks', () => {
  const cached: CachedTackModule[] = BUNDLED_STARTER_MODULES.map((manifest) => ({
    manifest,
    source: 'builtin',
    cachedAt: 1000,
  }));

  it('returns exact input references when Tack Room is OFF or no modules installed', () => {
    const offRes = composeActiveModuleHooks({
      settings: {
        tackRoomEnabled: false,
        installedModuleIds: ['status-hud', 'affinity-tracker'],
        regexRules: BASE_REGEX,
        quickReplies: BASE_QR,
      },
      preset: BASE_PRESET,
      cachedModules: cached,
    });
    assert.equal(offRes.activeCount, 0);
    assert.equal(offRes.preset, BASE_PRESET);
    assert.equal(offRes.regexRules, BASE_REGEX);
    assert.equal(offRes.quickReplies, BASE_QR);

    const emptyRes = composeActiveModuleHooks({
      settings: {
        tackRoomEnabled: true,
        installedModuleIds: [],
        regexRules: BASE_REGEX,
        quickReplies: BASE_QR,
      },
      preset: BASE_PRESET,
      cachedModules: cached,
    });
    assert.equal(emptyRes.activeCount, 0);
    assert.equal(emptyRes.preset, BASE_PRESET);
    assert.equal(emptyRes.regexRules, BASE_REGEX);
    assert.equal(emptyRes.quickReplies, BASE_QR);
  });

  it('merges active modules non-destructively and drops hooks on uninstall', () => {
    const activeRes = composeActiveModuleHooks({
      settings: {
        tackRoomEnabled: true,
        installedModuleIds: ['status-hud', 'slow-burn-pacer', 'scene-stamp'],
        regexRules: BASE_REGEX,
        quickReplies: BASE_QR,
      },
      preset: BASE_PRESET,
      cachedModules: cached,
    });
    assert.equal(activeRes.activeCount, 3);
    assert.ok(activeRes.preset.authorNote.includes('Base note.'));
    assert.ok(activeRes.preset.authorNote.includes('```hud'));
    assert.ok(activeRes.preset.preHistoryInstructions?.includes('Base pre.'));
    assert.ok(activeRes.preset.preHistoryInstructions?.includes('Pacing directive:'));
    assert.ok(activeRes.preset.postHistoryInstructions.includes('Base post.'));
    assert.ok(activeRes.regexRules && activeRes.regexRules.length === BASE_REGEX.length + 2);
    assert.ok(activeRes.quickReplies && activeRes.quickReplies.length === BASE_QR.length + 4);

    // Originals remain untouched
    assert.equal(BASE_PRESET.authorNote, 'Base note.');
    assert.equal(BASE_REGEX.length, 1);
    assert.equal(BASE_QR.length, 1);

    // Uninstall one module -> hooks disappear while catalog stays intact
    const afterUninstall = composeActiveModuleHooks({
      settings: {
        tackRoomEnabled: true,
        installedModuleIds: ['slow-burn-pacer'],
        regexRules: BASE_REGEX,
        quickReplies: BASE_QR,
      },
      preset: BASE_PRESET,
      cachedModules: cached,
    });
    assert.equal(afterUninstall.activeCount, 1);
    assert.equal(afterUninstall.preset.authorNote, 'Base note.');
    assert.equal(afterUninstall.regexRules, BASE_REGEX);
    assert.equal(cached.length, 4);
  });
});

describe('mergeModuleCatalogs and layout FX mapping', () => {
  it('prefers disk overrides over builtin while keeping imported packs cached', () => {
    const imported: CachedTackModule = {
      manifest: {
        schema: TACK_MODULE_SCHEMA,
        id: 'custom-dice',
        name: 'Custom Dice',
        version: '0.2.0',
        description: 'Dice helper',
        prompts: [],
        commands: [],
        regexRules: [],
      },
      source: 'imported',
      cachedAt: 2000,
    };
    const diskOverride: CachedTackModule = {
      manifest: {
        ...BUNDLED_STARTER_MODULES[0],
        version: '1.1.0',
      },
      source: 'disk',
      filename: 'status-hud.stblmod.json',
      cachedAt: 3000,
    };

    const merged = mergeModuleCatalogs([imported], [diskOverride]);
    assert.equal(merged.length, 5);
    const hud = merged.find((e) => e.manifest.id === 'status-hud');
    assert.ok(hud);
    assert.equal(hud.source, 'disk');
    assert.equal(hud.manifest.version, '1.1.0');
    assert.ok(merged.some((e) => e.manifest.id === 'custom-dice' && e.source === 'imported'));

    // Authoritative scan when status-hud.stblmod.json is deleted from /modules -> only 3 disk + imported
    const remainingDisk = BUNDLED_STARTER_MODULES.filter((m) => m.id !== 'status-hud').map(
      (manifest): CachedTackModule => ({
        manifest,
        source: 'disk',
        filename: `${manifest.id}.stblmod.json`,
        cachedAt: 4000,
      })
    );
    const pruned = mergeModuleCatalogs(merged, remainingDisk, { authoritativeDiskScan: true });
    assert.equal(pruned.length, 4);
    assert.equal(
      pruned.some((e) => e.manifest.id === 'status-hud'),
      false
    );
    assert.ok(pruned.some((e) => e.manifest.id === 'custom-dice' && e.source === 'imported'));

    // Reloading after an authoritative scan (includeBuiltins: false) keeps deleted pack gone
    const reloaded = mergeModuleCatalogs(pruned, [], { includeBuiltins: false });
    assert.equal(reloaded.length, 4);
    assert.equal(
      reloaded.some((e) => e.manifest.id === 'status-hud'),
      false
    );
  });

  it('maps layout IDs to distinct activation FX kinds and labels', () => {
    assert.equal(getLayoutTackFxKind('phosphor'), 'scanline');
    assert.equal(getLayoutTackFxKind('liquid-glass'), 'glass');
    assert.equal(getLayoutTackFxKind('wireframe'), 'drafting');
    assert.equal(getLayoutTackFxKind('vellum'), 'ink');
    assert.equal(getLayoutTackFxKind('prism-grid'), 'prism');
    assert.equal(getLayoutTackFxKind('velvet-stage'), 'velvet');
    assert.equal(getLayoutTackFxKind('studio-classic'), 'lantern');
    assert.ok(getTackFxLabel('scanline').length > 0);
    assert.ok(summarizeModuleHooks(BUNDLED_STARTER_MODULES[0]).includes('Interactive UI'));
  });

  it('classifies author "Stable" separately from custom module authors', () => {
    assert.equal(isOfficialStableModule({ author: 'Stable' }), true);
    assert.equal(isOfficialStableModule({ author: ' stable ' }), true);
    assert.equal(isOfficialStableModule({ author: 'Kael' }), false);
    assert.equal(isOfficialStableModule({}), false);
  });
});

describe('Status HUD engine & Tack Room UI sync', () => {
  it('extracts and parses the newest HUD block and ignores non-HUD code fences', () => {
    const text = [
      'Earlier text',
      '```js',
      'Location: fake',
      '```',
      '```hud',
      'Location: Harbor Pier',
      'Mood: Watchful',
      'HP: 80/100',
      'Holding: Brass Key, Lantern',
      '```',
    ].join('\n');

    const raw = extractLatestHudBlock(text);
    assert.ok(raw);
    const fields = parseHudFields(raw);
    assert.equal(fields.length, 4);
    assert.equal(fields[0].key, 'Location');
    assert.equal(fields[0].value, 'Harbor Pier');
    assert.equal(fields[2].key, 'HP');
    assert.equal(fields[2].value, '80/100');
  });

  it('parses and steps numeric gauges and inventory chip lists cleanly', () => {
    const frac = parseHudMeter('80/100');
    assert.ok(frac && frac.kind === 'fraction' && frac.pct === 80);
    assert.equal(stepHudMeter('80/100', -15), '65/100');
    assert.equal(stepHudMeter('80/100', 50), '100/100');
    assert.equal(stepHudMeter('40%', -60), '0%');

    const items = parseInventoryList('Brass Key, Lantern, Dried Herbs');
    assert.deepEqual(items, ['Brass Key', 'Lantern', 'Dried Herbs']);
    assert.equal(formatInventoryList(['Lantern']), 'Lantern');
    assert.equal(formatInventoryList([]), 'none');
    assert.deepEqual(parseInventoryList('none'), []);
  });

  it('finds latest HUD in visible assistant messages and injects edits when Status HUD is active', () => {
    const messages: ChatMessage[] = [
      {
        id: 'm1',
        role: 'user',
        swipes: ['hello'],
        activeSwipeIndex: 0,
        createdAt: 1,
      },
      {
        id: 'm2',
        role: 'assistant',
        swipes: ['Hi\n```status\nLocation: Tavern\nMood: Warm\nCondition: Rested\nHolding: Mug\n```'],
        activeSwipeIndex: 0,
        createdAt: 2,
      },
    ];
    const latest = findLatestHudInMessages(messages);
    assert.ok(latest);
    assert.equal(latest.messageId, 'm2');
    assert.equal(latest.fields[0].value, 'Tavern');

    const sanitized = sanitizeStatusHudData({
      fields: latest.fields,
      pinnedBar: true,
      updatedAt: 100,
    });
    assert.ok(sanitized);
    assert.ok(formatHudPromptContext(sanitized).includes('[Active Status HUD]'));

    const cached: CachedTackModule[] = BUNDLED_STARTER_MODULES.map((manifest) => ({
      manifest,
      source: 'builtin',
      cachedAt: 1000,
    }));

    const active = composeActiveModuleHooks({
      settings: {
        tackRoomEnabled: true,
        installedModuleIds: ['status-hud'],
        regexRules: BASE_REGEX,
        quickReplies: BASE_QR,
      },
      preset: BASE_PRESET,
      cachedModules: cached,
      hudState: sanitized,
    });
    assert.equal(active.statusHudActive, true);
    assert.ok(active.preset.authorNote.includes('[Active Status HUD]'));
    assert.ok(active.preset.authorNote.includes('- Location: Tavern'));

    const inactive = composeActiveModuleHooks({
      settings: {
        tackRoomEnabled: false,
        installedModuleIds: ['status-hud'],
        regexRules: BASE_REGEX,
        quickReplies: BASE_QR,
      },
      preset: BASE_PRESET,
      cachedModules: cached,
      hudState: sanitized,
    });
    assert.equal(inactive.statusHudActive, false);
    assert.equal(inactive.preset, BASE_PRESET);
  });
});
