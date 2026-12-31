import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BUILTIN_STABLE_MODULES,
  DEFAULT_TACK_ROOM_SETTINGS,
  exportTackRoomModuleJson,
  getActiveTackRoomModules,
  getActiveTackRoomPromptHints,
  isTackRoomModuleActive,
  sanitizeTackRoomSettings,
  TACK_ROOM_STARTER_TEMPLATES,
  validateTackRoomModuleJson,
} from './tackRoom';
import {
  applyTackRoomTagRules,
  compileTackRoomRuntime,
  EMPTY_TACK_ROOM_RUNTIME,
  evaluateTackRoomHooks,
  mergeRegexRules,
} from './tackRoomRuntime';

test('Tack Room validator accepts valid module JSON and strips unsafe keys', () => {
  const raw = JSON.parse(
    '{"id":"my-dice","name":"My Dice","version":"1.2.0","description":"Custom roller","author":"Tester","source":"custom","__proto__":{"polluted":true},"engine":{"triggerTag":"roll_dice","promptHint":"Roll on uncertainty.","commands":[{"trigger":"*\\\\r","description":"Roll"}],"config":{"sides":20,"manual":true}}}'
  ) as unknown;

  const res = validateTackRoomModuleJson(raw, { forceSource: 'custom' });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.module.id, 'my-dice');
  assert.equal(res.module.name, 'My Dice');
  assert.equal(res.module.author, 'Tester');
  assert.equal(res.module.source, 'custom');
  assert.equal(res.module.engine?.triggerTag, 'roll_dice');
  assert.equal(res.module.engine?.config?.sides, 20);
  assert.equal(Object.prototype.hasOwnProperty.call(res.module, '__proto__'), false);

  const exported = exportTackRoomModuleJson(res.module);
  const revalidated = validateTackRoomModuleJson(JSON.parse(exported));
  assert.equal(revalidated.ok, true);
});

test('Tack Room validator rejects invalid module IDs, missing names, and non-objects', () => {
  assert.equal(validateTackRoomModuleJson(null).ok, false);
  assert.equal(validateTackRoomModuleJson([]).ok, false);
  assert.equal(validateTackRoomModuleJson({ id: '../evil', name: 'Bad' }).ok, false);
  assert.equal(validateTackRoomModuleJson({ id: 'a', name: 'Too Short' }).ok, false);
  assert.equal(validateTackRoomModuleJson({ id: 'valid-id', name: '   ' }).ok, false);
});

test('sanitizeTackRoomSettings enforces defaults, layout values, and prevents overriding built-ins', () => {
  assert.equal(DEFAULT_TACK_ROOM_SETTINGS.enabled, false);
  assert.equal(DEFAULT_TACK_ROOM_SETTINGS.viewLayout, 'default');
  assert.ok(BUILTIN_STABLE_MODULES.some((m) => m.id === 'dice-roll' && m.source === 'stable'));

  const sanitized = sanitizeTackRoomSettings({
    enabled: true,
    viewLayout: 'compact',
    installedIds: ['dice-roll', 'custom-one', 'ghost-id', 'dice-roll'],
    enabledIds: ['dice-roll', 'custom-one', 'ghost-id'],
    customModules: [
      { id: 'dice-roll', name: 'Spoofed Builtin', author: 'Mallory' },
      { id: 'custom-one', name: 'Custom One', author: 'Alice', description: 'Hi' },
      { id: 'custom-one', name: 'Duplicate', author: 'Bob' },
    ],
  });

  assert.equal(sanitized.enabled, true);
  assert.equal(sanitized.viewLayout, 'compact');
  assert.deepEqual(sanitized.customModules.map((m) => m.id), ['custom-one']);
  assert.deepEqual(sanitized.installedIds, ['dice-roll', 'custom-one']);
  assert.deepEqual(sanitized.enabledIds, ['dice-roll', 'custom-one']);

  const fallback = sanitizeTackRoomSettings({ viewLayout: 'weird' });
  assert.equal(fallback.enabled, false);
  assert.equal(fallback.viewLayout, 'default');
});

test('isTackRoomModuleActive and getActiveTackRoomPromptHints stay silent when disabled', () => {
  const off = sanitizeTackRoomSettings({
    enabled: false,
    installedIds: ['dice-roll'],
    enabledIds: ['dice-roll'],
  });
  assert.equal(isTackRoomModuleActive(off, 'dice-roll'), false);
  assert.equal(getActiveTackRoomPromptHints(off), '');

  const on = sanitizeTackRoomSettings({
    enabled: true,
    installedIds: ['dice-roll'],
    enabledIds: ['dice-roll'],
    diceRoll: { presetId: 'narrative-2d6', defaultExpression: '2d6' },
  });
  assert.equal(isTackRoomModuleActive(on, 'dice-roll'), true);
  const hints = getActiveTackRoomPromptHints(on);
  assert.match(hints, /<roll_dice=2d6>/);
  assert.match(hints, /2d6 Narrative/);
});

test('all Tack Room starter templates pass strict manifest validation', () => {
  assert.ok(TACK_ROOM_STARTER_TEMPLATES.length >= 3);
  for (const tpl of TACK_ROOM_STARTER_TEMPLATES) {
    const res = validateTackRoomModuleJson(tpl, { forceSource: 'custom' });
    assert.equal(res.ok, true, `Starter template ${tpl.id} should be valid`);
  }
});

test('compileTackRoomRuntime returns EMPTY when off, caches when on, and orders custom before stable', () => {
  const off = sanitizeTackRoomSettings({
    enabled: false,
    installedIds: ['dice-roll'],
    enabledIds: ['dice-roll'],
  });
  assert.equal(compileTackRoomRuntime(off), EMPTY_TACK_ROOM_RUNTIME);

  const hudTpl = TACK_ROOM_STARTER_TEMPLATES.find((t) => t.id === 'rpg-status-hud')!;
  const on = sanitizeTackRoomSettings({
    enabled: true,
    installedIds: ['dice-roll', hudTpl.id],
    enabledIds: ['dice-roll', hudTpl.id],
    customModules: [hudTpl],
  });
  const active = getActiveTackRoomModules(on);
  assert.equal(active[0].source, 'custom');
  assert.equal(active[1].source, 'stable');

  const rt1 = compileTackRoomRuntime(on);
  const rt2 = compileTackRoomRuntime(on);
  assert.equal(rt1, rt2);
  assert.equal(rt1.active, true);
  assert.ok(rt1.topMeters.length > 0);
  assert.ok(rt1.sideWidgets.length > 0);

  const merged = mergeRegexRules([], on);
  assert.equal(Array.isArray(merged), true);
});

test('applyTackRoomTagRules captures paired & attribute tags and ignores fenced code blocks', () => {
  const modRes = validateTackRoomModuleJson(
    {
      id: 'tag-capture',
      name: 'Tag Capture',
      author: 'Tester',
      engine: {
        tagRules: [
          { id: 'hp', tag: 'hp', mode: 'capture_var', varKey: 'hp' },
          { id: 'mood', tag: 'mood', mode: 'callout', template: 'Mood: {{value}}' },
          { id: 'secret', tag: 'secret', mode: 'strip' },
        ],
      },
    },
    { forceSource: 'custom' }
  );
  assert.equal(modRes.ok, true);
  if (!modRes.ok) return;

  const settings = sanitizeTackRoomSettings({
    enabled: true,
    installedIds: ['tag-capture'],
    enabledIds: ['tag-capture'],
    customModules: [modRes.module],
  });
  const rt = compileTackRoomRuntime(settings);
  const sample = [
    'You dodge the blade. <hp=82> <mood>Tense</mood> <secret>hidden</secret>',
    '```xml',
    '<hp=1>',
    '```',
  ].join('\n');

  const out = applyTackRoomTagRules(sample, rt);
  assert.equal(out.variablePatch.hp, '82');
  assert.equal(out.capturedCount, 3);
  assert.doesNotMatch(out.cleanedText, /<secret>/);
  assert.match(out.cleanedText, /Mood: Tense/);
  assert.match(out.cleanedText, /<hp=1>/);
});

test('evaluateTackRoomHooks respects keyword-gated prompt rules and runs sandboxed LoreScript', () => {
  const modRes = validateTackRoomModuleJson(
    {
      id: 'hook-tester',
      name: 'Hook Tester',
      author: 'Tester',
      engine: {
        promptRules: [
          {
            id: 'combat',
            position: 'system',
            content: 'Describe tactical positioning.',
            keys: ['sword', 'goblin'],
          },
          {
            id: 'stealth',
            position: 'system',
            content: 'Emphasize shadows.',
            keys: ['sneak'],
          },
        ],
        script: 'var n = parseInt(context.vars.turns || "0", 10); context.vars.turns = String(n + 1); context.character.scenario += "\\nActive turn";',
      },
    },
    { forceSource: 'custom' }
  );
  assert.equal(modRes.ok, true);
  if (!modRes.ok) return;

  const settings = sanitizeTackRoomSettings({
    enabled: true,
    installedIds: ['hook-tester'],
    enabledIds: ['hook-tester'],
    customModules: [modRes.module],
  });
  const rt = compileTackRoomRuntime(settings);
  const res = evaluateTackRoomHooks({
    runtime: rt,
    messages: [{ role: 'user', content: 'I draw my sword against the goblin.' }],
    characterName: 'Aria',
    chatVariables: { turns: '2' },
  });

  assert.match(res.systemAppend, /tactical positioning/);
  assert.doesNotMatch(res.systemAppend, /shadows/);
  assert.equal(res.variablePatch.turns, '3');
  assert.match(res.scenarioAppend, /Active turn/);
  assert.equal(res.errors.length, 0);
});

