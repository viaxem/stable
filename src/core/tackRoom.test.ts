import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BUILTIN_STABLE_MODULES,
  DEFAULT_TACK_ROOM_SETTINGS,
  exportTackRoomModuleJson,
  getActiveTackRoomPromptHints,
  isTackRoomModuleActive,
  sanitizeTackRoomSettings,
  validateTackRoomModuleJson,
} from './tackRoom';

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
