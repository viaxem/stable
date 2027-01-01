import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DEFAULT_STATUS_HUD_CONFIG,
  STATUS_HUD_PRESETS,
  applyInventoryDiff,
  applyStatusHudTags,
  buildStatusHudPromptInstruction,
  getConditionsVarKey,
  getCustomVarKey,
  getGearVarKey,
  getInventoryVarKey,
  getMoneyVarKey,
  getVitalVarKeys,
  hasAnyEnabledStatusHudField,
  parseAttributes,
  parseConditions,
  parseEquippedGear,
  parseInventoryItems,
  readVitalState,
  sanitizeStatusHudConfig,
  scanStreamForPartialStatusTag,
  tickConditionDurations,
} from './statusHud';
import { DEFAULT_DICE_ROLL_CONFIG } from './diceEngine';
import { StatusHudConfigPanel } from '../components/StatusHudConfigPanel';
import { StatusHudOverlay } from '../components/StatusHudOverlay';

test('DEFAULT_DICE_ROLL_CONFIG defaults to single inline continuation marker', () => {
  assert.equal(DEFAULT_DICE_ROLL_CONFIG.markerPlacement, 'inline');
});

test('Status HUD presets and defaults remain strictly blank-first', () => {
  assert.equal(DEFAULT_STATUS_HUD_CONFIG.placement, 'both');
  assert.equal(DEFAULT_STATUS_HUD_CONFIG.skin, 'adaptive');
  assert.equal(DEFAULT_STATUS_HUD_CONFIG.showInZenMode, true);
  assert.equal(DEFAULT_STATUS_HUD_CONFIG.customFields.length, 0);

  // Every vital starts blank (value null, max null) with empty variables
  for (const vKey of ['hp', 'mp', 'stamina', 'shield'] as const) {
    const state = readVitalState({}, vKey);
    assert.equal(state.value, null);
    assert.equal(state.max, null);
  }

  for (const [presetId, preset] of Object.entries(STATUS_HUD_PRESETS)) {
    const cfg = sanitizeStatusHudConfig({
      ...DEFAULT_STATUS_HUD_CONFIG,
      ...preset.apply(DEFAULT_STATUS_HUD_CONFIG),
    });
    assert.ok(cfg.customTag.length > 0, `${presetId} keeps a valid customTag`);
    assert.equal(
      Object.values(cfg.vitals).every((v) => !('value' in v) && !('defaultValue' in v)),
      true
    );
  }
});

test('buildStatusHudPromptInstruction emits 0 tokens when off or all fields disabled', () => {
  const allOff = sanitizeStatusHudConfig({
    ...DEFAULT_STATUS_HUD_CONFIG,
    vitals: {
      hp: { ...DEFAULT_STATUS_HUD_CONFIG.vitals.hp, enabled: false },
      mp: { ...DEFAULT_STATUS_HUD_CONFIG.vitals.mp, enabled: false },
      stamina: { ...DEFAULT_STATUS_HUD_CONFIG.vitals.stamina, enabled: false },
      shield: { ...DEFAULT_STATUS_HUD_CONFIG.vitals.shield, enabled: false },
    },
    money: { ...DEFAULT_STATUS_HUD_CONFIG.money, enabled: false },
    inventory: { ...DEFAULT_STATUS_HUD_CONFIG.inventory, enabled: false },
    equippedGear: { ...DEFAULT_STATUS_HUD_CONFIG.equippedGear, enabled: false },
    conditions: { ...DEFAULT_STATUS_HUD_CONFIG.conditions, enabled: false },
    customFields: [],
  });

  assert.equal(hasAnyEnabledStatusHudField(allOff), false);
  assert.equal(buildStatusHudPromptInstruction(allOff, {}), '');

  const hintOff = sanitizeStatusHudConfig({ ...DEFAULT_STATUS_HUD_CONFIG, injectPromptHint: false });
  assert.equal(buildStatusHudPromptInstruction(hintOff, {}), '');

  const hpOnly = sanitizeStatusHudConfig({
    ...allOff,
    vitals: {
      ...allOff.vitals,
      hp: { ...allOff.vitals.hp, enabled: true },
    },
  });
  const cue = buildStatusHudPromptInstruction(hpOnly, {});
  assert.ok(cue.includes('hp='));
  assert.ok(!cue.includes('money='));
  assert.ok(!cue.includes('inv='));
});

test('scanStreamForPartialStatusTag hides partial streaming tags outside code blocks', () => {
  assert.equal(scanStreamForPartialStatusTag('She raises her shield. <stat', 'status'), 23);
  assert.equal(scanStreamForPartialStatusTag('Hit! <status hp="-10"', 'status'), 5);
  assert.equal(scanStreamForPartialStatusTag('Done. <status hp="-10" />', 'status'), null);
  assert.equal(scanStreamForPartialStatusTag('```xml\n<status hp="5', 'status'), null);
  assert.equal(scanStreamForPartialStatusTag('Normal prose with a < b comparison.', 'status'), null);
});

test('applyStatusHudTags updates vitals, money, inventory, gear, conditions, and custom fields', () => {
  const cfg = sanitizeStatusHudConfig({
    ...DEFAULT_STATUS_HUD_CONFIG,
    showInlineDeltas: false,
    vitals: {
      hp: { enabled: true, label: 'HP', defaultMax: 100, showBar: true, tone: 'emerald' },
      mp: { enabled: true, label: 'MP', defaultMax: 100, showBar: true, tone: 'indigo' },
      stamina: { enabled: false, label: 'Stamina', defaultMax: 100, showBar: true, tone: 'amber' },
      shield: { enabled: false, label: 'Shield', defaultMax: 50, showBar: true, tone: 'accent' },
    },
    money: { enabled: true, label: 'Gold', symbol: 'gp', position: 'suffix' },
    inventory: { enabled: true, label: 'Inventory', showQuantity: true, maxSlots: 0 },
    equippedGear: { enabled: true, label: 'Equipped', slots: ['Weapon', 'Armor'] },
    conditions: { enabled: true, label: 'Conditions', showDuration: true, autoTickDown: true },
    customFields: [
      { key: 'sanity', label: 'Sanity', type: 'bar', max: 100, unit: '%', tone: 'indigo' },
      { key: 'stats', label: 'Stats', type: 'attributes', tone: 'accent' },
    ],
  });

  const turn1 =
    'A cold breeze hits.\n```xml\n<status hp="1/1" />\n```\n<status hp="80/100" mp="25/40" money="50" inv="+Potion x2, +Key" gear="Weapon:Iron Blade" buff="+Focused (2)" debuff="+Chilled (1)" sanity="90/100" stats="STR:14, DEX:12" />';
  const res1 = applyStatusHudTags(turn1, cfg, {});
  assert.equal(res1.capturedCount, 1);
  // Code block untouched, live tag stripped cleanly when showInlineDeltas is false
  assert.ok(res1.cleanedText.includes('```xml\n<status hp="1/1" />\n```'));
  assert.ok(!res1.cleanedText.includes('Iron Blade'));

  // With showInlineDeltas: true, raw <status .../> tag is still stripped and replaced cleanly
  const resDelta = applyStatusHudTags(turn1, { ...cfg, showInlineDeltas: true }, {});
  assert.ok(!resDelta.cleanedText.includes('stats="STR:14'));
  assert.ok(resDelta.cleanedText.includes('A cold breeze hits.'));

  const vars1 = { ...res1.variablePatch };
  assert.equal(readVitalState(vars1, 'hp').value, 80);
  assert.equal(readVitalState(vars1, 'hp').max, 100);
  assert.equal(readVitalState(vars1, 'mp').value, 25);
  assert.equal(vars1[getMoneyVarKey()], '50');
  assert.deepEqual(parseInventoryItems(vars1[getInventoryVarKey()]), [
    { name: 'Potion', qty: 2 },
    { name: 'Key', qty: 1 },
  ]);
  assert.deepEqual(parseEquippedGear(vars1[getGearVarKey()]), { Weapon: 'Iron Blade' });
  assert.equal(parseConditions(vars1[getConditionsVarKey()]).length, 2);
  assert.equal(vars1[getCustomVarKey('sanity')], '90');
  assert.deepEqual(parseAttributes(vars1[getCustomVarKey('stats')]), [
    { key: 'STR', value: '14' },
    { key: 'DEX', value: '12' },
  ]);

  // Turn 2: deltas + removing last item keeps inventory empty without resetting
  const turn2 =
    'You drink a potion. <status hp="+15" money="-10" inv="-Potion x2, -Key" stats="STR:+1" />';
  const res2 = applyStatusHudTags(turn2, cfg, vars1);
  const vars2 = { ...vars1, ...res2.variablePatch };
  assert.equal(readVitalState(vars2, 'hp').value, 95);
  assert.equal(vars2[getMoneyVarKey()], '40');
  assert.equal(vars2[getInventoryVarKey()], '');
  assert.deepEqual(parseInventoryItems(vars2[getInventoryVarKey()]), []);
  assert.deepEqual(parseAttributes(vars2[getCustomVarKey('stats')]), [
    { key: 'STR', value: '15' },
    { key: 'DEX', value: '12' },
  ]);

  // Turn tick expires Chilled (1 -> 0) and decrements Focused (2 -> 1)
  const ticked = tickConditionDurations(vars2);
  assert.equal(ticked.changed, true);
  assert.deepEqual(ticked.expired, ['Chilled']);
  assert.deepEqual(parseConditions(ticked.nextValue), [
    { name: 'Focused', kind: 'buff', turns: 1 },
  ]);

  // Explicit vital clear
  const res3 = applyStatusHudTags('<status hp="clear" />', cfg, vars2);
  const hpKeys = getVitalVarKeys('hp');
  assert.equal(res3.variablePatch[hpKeys.valKey], '');
  assert.equal(res3.variablePatch[hpKeys.maxKey], '');
});

test('applyInventoryDiff merges quantities cleanly and supports clear', () => {
  const afterAdd = applyInventoryDiff('Torch x1', '+Torch x2, +Rope');
  assert.deepEqual(parseInventoryItems(afterAdd), [
    { name: 'Torch', qty: 3 },
    { name: 'Rope', qty: 1 },
  ]);
  const afterSub = applyInventoryDiff(afterAdd, '-Torch x3');
  assert.deepEqual(parseInventoryItems(afterSub), [{ name: 'Rope', qty: 1 }]);
  assert.equal(applyInventoryDiff(afterSub, 'clear'), '');
});

test('StatusHudConfigPanel and StatusHudOverlay render cleanly via SSR when blank', () => {
  const configHtml = renderToStaticMarkup(
    React.createElement(StatusHudConfigPanel, {
      config: DEFAULT_STATUS_HUD_CONFIG,
      chatVariables: {},
      onChange: () => undefined,
      onClearThreadState: () => undefined,
    })
  );
  assert.ok(configHtml.includes('Placement'));
  assert.ok(configHtml.includes('Skin Preset'));
  assert.ok(configHtml.includes('Clear Thread Data'));

  const overlayHtml = renderToStaticMarkup(
    React.createElement(StatusHudOverlay, {
      config: { ...DEFAULT_STATUS_HUD_CONFIG, placement: 'both' },
      chatVariables: {},
      barOpen: true,
      drawerOpen: true,
      activeTab: 'vitals',
      onSelectTab: () => undefined,
      onToggleBar: () => undefined,
      onToggleDrawer: () => undefined,
      onOpenConfigure: () => undefined,
      onUpdateVars: () => undefined,
      onChangeConfig: () => undefined,
      onClearThreadState: () => undefined,
    })
  );
  assert.ok(overlayHtml.includes('data-testid="status-hud-bar"'));
  assert.ok(overlayHtml.includes('data-testid="status-hud-drawer"'));
  assert.ok(overlayHtml.includes('—'));
  assert.ok(!overlayHtml.includes('100/100'));
});

test('Status HUD preserves aligned slot, field key, condition note, and attribute limits', () => {
  const slot48 = 's'.repeat(48);
  const key48 = `k${'a'.repeat(47)}`;
  const cfg = sanitizeStatusHudConfig({
    ...DEFAULT_STATUS_HUD_CONFIG,
    equippedGear: { enabled: true, label: 'Equipped', slots: [slot48] },
    customFields: [{ key: key48, label: 'L'.repeat(48), type: 'text', tone: 'accent' }],
  });
  assert.equal(cfg.equippedGear.slots[0]?.length, 48);
  assert.equal(cfg.customFields[0]?.key.length, 48);
  assert.equal(cfg.customFields[0]?.label.length, 48);

  const longNote = 'n'.repeat(200);
  const parsedConds = parseConditions(JSON.stringify([{ name: 'c'.repeat(64), kind: 'buff', note: longNote }]));
  assert.equal(parsedConds[0]?.name.length, 64);
  assert.equal(parsedConds[0]?.note?.length, 200);

  const longAttrVal = 'v'.repeat(96);
  const parsedAttrs = parseAttributes(`${'a'.repeat(48)}=${longAttrVal}`);
  assert.equal(parsedAttrs[0]?.key.length, 48);
  assert.equal(parsedAttrs[0]?.value.length, 96);
});

