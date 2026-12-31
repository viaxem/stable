import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BUILTIN_STABLE_MODULES,
  exportExperiencePackJson,
  sanitizeTackRoomSettings,
  validateModuleOrExperiencePack,
  validateTackRoomModuleJson,
} from './tackRoom';
import {
  applyTackRoomTagRules,
  compileTackRoomRuntime,
  evaluateTackRoomHooks,
  resolveActiveThemeTokens,
  resolveCharacterMoodAvatar,
  resolveEffectiveTackRoomSettings,
  resolveHudWidgetValue,
} from './tackRoomRuntime';
import {
  applyChecklistOp,
  applyListDiff,
  applyNumericDeltaOrSet,
  interpolateTackRoomTemplate,
  parseChecklist,
  sanitizeCharacterTackRoomPin,
  sanitizeScopedThemeTokens,
} from './tackRoomVars';
import {
  formatCardMarker,
  formatCheckMarker,
  splitTackRoomMessageBlocks,
} from './tackRoomBlocks';
import { StatusHudBar } from '../components/StatusHudBar';
import { TackRoomBlockView } from '../components/TackRoomBlocks';

test('Tack Room var ops handle numeric deltas, list diffs, and checklists safely', () => {
  assert.equal(applyNumericDeltaOrSet('40', '+15', { min: 0, max: 100 }), '55');
  assert.equal(applyNumericDeltaOrSet('8', '-20', { min: 0, max: 100 }), '0');
  assert.equal(applyNumericDeltaOrSet('90', '+30', { min: 0, max: 100 }), '100');
  assert.equal(applyNumericDeltaOrSet('40', '72', { min: 0, max: 100 }), '72');

  const inv = applyListDiff('Waterskin, Torch', '+Brass Key, -Torch, +Waterskin');
  assert.equal(inv, 'Waterskin, Brass Key');

  const checklist1 = applyChecklistOp('[ ] Clue A\n[ ] Clue B', '+Clue C');
  const checklist2 = applyChecklistOp(checklist1, '[x] Clue B');
  const checklist3 = applyChecklistOp(checklist2, '-Clue A');
  const parsed = parseChecklist(checklist3);
  assert.deepEqual(parsed, [
    { checked: true, text: 'Clue B' },
    { checked: false, text: 'Clue C' },
  ]);
});

test('interpolateTackRoomTemplate evaluates vars, fallbacks, and conditional comparisons', () => {
  const tpl =
    'HP {{var:hp|100}} · {{if var:hp<=30}}Wounded{{else}}Healthy{{/if}}{{if var:conditions}} · {{var:conditions}}{{/if}}';
  assert.equal(
    interpolateTackRoomTemplate(tpl, { hp: '25', conditions: 'Bleeding' }),
    'HP 25 · Wounded · Bleeding'
  );
  assert.equal(interpolateTackRoomTemplate(tpl, { hp: '80' }), 'HP 80 · Healthy');
  assert.equal(interpolateTackRoomTemplate(tpl, {}), 'HP 100 · Healthy');
});

test('sanitizeScopedThemeTokens enforces allowlist and rejects unsafe CSS values', () => {
  const sanitized = sanitizeScopedThemeTokens({
    light: {
      '--accent': '#be4b68',
      '--bg-app': 'url(javascript:alert(1))',
      '--unknown-prop': '#fff',
      '--text-primary': '#111; } body { display: none',
    },
    dark: {
      '--accent': 'rgba(45, 212, 191, 0.9)',
      '--tr-card-bg': 'expression(alert(1))',
    },
  });
  assert.deepEqual(sanitized, {
    light: { '--accent': '#be4b68' },
    dark: { '--accent': 'rgba(45, 212, 191, 0.9)' },
  });
});

test('BUILTIN_STABLE_MODULES stays minimal with Dice Roll and Status HUD', () => {
  assert.deepEqual(
    BUILTIN_STABLE_MODULES.map((m) => m.id),
    ['dice-roll', 'status-hud']
  );
});

test('Experience Pack export/import round-trips safely and rejects malformed envelopes', () => {
  const customModRes = validateTackRoomModuleJson(
    {
      id: 'custom-pack-test',
      name: 'Custom Pack Test',
      author: 'Tester',
      engine: {
        themeTokens: {
          light: { '--accent': '#be4b68' },
          dark: { '--accent': '#e57b96' },
        },
      },
    },
    { forceSource: 'custom' }
  );
  assert.equal(customModRes.ok, true);
  if (!customModRes.ok) return;

  const packed = exportExperiencePackJson(customModRes.module);
  const parsed = JSON.parse(packed) as unknown;
  const checked = validateModuleOrExperiencePack(parsed, { forceSource: 'custom' });
  assert.equal(checked.ok, true);
  assert.equal(checked.isExperiencePack, true);
  if (checked.ok) {
    assert.equal(checked.module.id, customModRes.module.id);
    assert.equal(checked.module.engine?.themeTokens?.light?.['--accent'], '#be4b68');
  }
  assert.equal(
    validateModuleOrExperiencePack({ format: 'stable-experience-pack', version: 1, module: null })
      .ok,
    false
  );
});

test('resolveEffectiveTackRoomSettings merges character pins, opt-in theme tokens, and mood portraits', () => {
  const modRes = validateTackRoomModuleJson(
    {
      id: 'romance-accent',
      name: 'Romance Accent',
      author: 'Tester',
      engine: {
        themeTokens: {
          light: { '--accent': '#be4b68' },
        },
      },
    },
    { forceSource: 'custom' }
  );
  assert.equal(modRes.ok, true);
  if (!modRes.ok) return;

  const pin = sanitizeCharacterTackRoomPin({
    moduleIds: ['romance-accent'],
    disabledModuleIds: ['dice-roll'],
    themeOptInIds: ['romance-accent'],
  });
  assert.ok(pin);

  const globalCfg = sanitizeTackRoomSettings({
    enabled: false,
    installedIds: ['dice-roll', 'romance-accent'],
    enabledIds: ['dice-roll'],
    customModules: [modRes.module],
  });
  const effective = resolveEffectiveTackRoomSettings(globalCfg, pin);
  assert.ok(effective?.enabled);
  assert.deepEqual(effective?.enabledIds, ['romance-accent']);

  const rt = compileTackRoomRuntime(effective);
  assert.equal(rt.active, true);
  const lightTokens = resolveActiveThemeTokens(rt, false);
  assert.equal(lightTokens?.['--accent'], '#be4b68');

  const sprite = resolveCharacterMoodAvatar(
    {
      avatar: 'base.png',
      assets: [{ type: 'emotion', uri: 'smile.png', name: 'warm', ext: 'png' }],
    },
    'warm'
  );
  assert.equal(sprite, 'smile.png');
});

test('resolveHudWidgetValue preserves explicit empty values instead of resetting lists', () => {
  const widget = {
    id: 'hud-inv',
    label: 'Inventory',
    slot: 'side-drawer' as const,
    format: 'list' as const,
    varKey: 'inventory',
    defaultValue: 'Fallback',
  };
  assert.equal(resolveHudWidgetValue(widget, undefined), 'Fallback');
  assert.equal(resolveHudWidgetValue(widget, {}), 'Fallback');
  assert.equal(resolveHudWidgetValue(widget, { inventory: '' }), '');
  assert.equal(resolveHudWidgetValue(widget, { inventory: 'Compass' }), 'Compass');
});

test('interactive tags parse deltas, list diffs, checklists, skill checks, cards, and moods safely', () => {
  const modRes = validateTackRoomModuleJson(
    {
      id: 'tag-engine-test',
      name: 'Tag Engine Test',
      author: 'Tester',
      engine: {
        tagRules: [
          { id: 'r1', tag: 'hp', mode: 'delta_var', varKey: 'hp', min: 0, max: 100, label: 'HP' },
          { id: 'r2', tag: 'mood', mode: 'mood', varKey: 'char_mood' },
          { id: 'r3', tag: 'inv', mode: 'list_diff', varKey: 'inventory' },
          { id: 'r4', tag: 'clue', mode: 'card', alsoVarKey: 'evidence', alsoOp: 'checklist', label: 'Clue' },
          { id: 'r5', tag: 'check', mode: 'skill_check' },
        ],
      },
    },
    { forceSource: 'custom' }
  );
  assert.equal(modRes.ok, true);
  if (!modRes.ok) return;

  const cfg = sanitizeTackRoomSettings({
    enabled: true,
    installedIds: ['tag-engine-test'],
    enabledIds: ['tag-engine-test'],
    customModules: [modRes.module],
  });
  const rt = compileTackRoomRuntime(cfg);
  const raw = [
    'She steps forward. <hp=-15> <mood=warm> <inv=+Iron Key/-Torch> <clue=Broken seal>',
    '<check skill="Stealth" dc="14" label="Slip past the guard">',
    '```xml',
    '<hp=-99>',
    '```',
  ].join('\n');

  const out = applyTackRoomTagRules(raw, rt, {
    hp: '80',
    inventory: 'Torch, Map',
    evidence: '',
  });
  assert.equal(out.variablePatch.hp, '65');
  assert.equal(out.variablePatch.char_mood, 'warm');
  assert.equal(out.variablePatch.inventory, 'Map, Iron Key');
  assert.match(out.variablePatch.evidence ?? '', /Broken seal/);
  assert.match(out.cleanedText, /:::check Stealth\|14/);
  assert.match(out.cleanedText, /<hp=-99>/);
});

test('LoreScript v2 lifecycle hooks execute safe audio, toast, hud tab, dice, and theme capabilities', () => {
  const modRes = validateTackRoomModuleJson(
    {
      id: 'hook-v2',
      name: 'Hook V2',
      author: 'Tester',
      engine: {
        hooks: {
          onTurnEnd: `
            var roll = context.dice.roll("1d6");
            context.vars.last_roll = String(roll.total);
            context.ui.toast("Rolled " + roll.total, "emerald");
            context.ui.openHudTab("Ops");
            context.audio.cue("chime");
            context.theme.setToken("--accent", "#10b981");
            context.theme.setToken("--bad-prop", "url(evil)");
          `,
        },
      },
    },
    { forceSource: 'custom' }
  );
  assert.equal(modRes.ok, true);
  if (!modRes.ok) return;

  const rt = compileTackRoomRuntime(
    sanitizeTackRoomSettings({
      enabled: true,
      installedIds: ['hook-v2'],
      enabledIds: ['hook-v2'],
      customModules: [modRes.module],
    })
  );

  const hookOut = evaluateTackRoomHooks({
    runtime: rt,
    messages: [{ role: 'assistant', content: 'Done.' }],
    characterName: 'Nova',
    hookEvent: 'onTurnEnd',
    eventPayload: { captured: '1' },
  });
  assert.equal(hookOut.errors.length, 0);
  assert.equal(hookOut.toasts.length, 1);
  assert.equal(hookOut.audioCues[0], 'chime');
  assert.equal(hookOut.openHudTab, 'Ops');
  assert.deepEqual(hookOut.themeTokenPatch, { '--accent': '#10b981' });
  const rolled = Number(hookOut.variablePatch.last_roll);
  assert.ok(rolled >= 1 && rolled <= 6);
});

test('StatusHudBar and TackRoomBlockView render cleanly via SSR without raw HTML risks', () => {
  const modRes = validateTackRoomModuleJson(
    {
      id: 'hud-ssr-test',
      name: 'HUD SSR Test',
      author: 'Tester',
      engine: {
        hudWidgets: [
          { id: 'w1', label: 'Counter', slot: 'top-meter', format: 'counter', varKey: 'count' },
          { id: 'w2', label: 'Notes', slot: 'side-drawer', tab: 'Notes', format: 'checklist', varKey: 'notes' },
        ],
      },
    },
    { forceSource: 'custom' }
  );
  assert.equal(modRes.ok, true);
  if (!modRes.ok) return;

  const rt = compileTackRoomRuntime(
    sanitizeTackRoomSettings({
      enabled: true,
      installedIds: ['hud-ssr-test'],
      enabledIds: ['hud-ssr-test'],
      customModules: [modRes.module],
    })
  );
  const hudHtml = renderToStaticMarkup(
    React.createElement(StatusHudBar, {
      topMeters: rt.topMeters,
      sideWidgets: rt.sideWidgets,
      chatVariables: { count: '2', notes: '[x] First item' },
      topOpen: true,
      sideOpen: true,
      onToggleTop: () => undefined,
      onToggleSide: () => undefined,
      onUpdateVar: () => undefined,
    })
  );
  assert.match(hudHtml, /HUD/);
  assert.match(hudHtml, /Notes/);
  assert.match(hudHtml, /First item/);

  const checkHtml = renderToStaticMarkup(
    React.createElement(TackRoomBlockView, {
      block: { kind: 'check', skill: 'Perception', dc: 14, expr: '1d20', label: 'Spot trap', tone: 'emerald' },
    })
  );
  assert.match(checkHtml, /DC 14/);
  assert.match(checkHtml, /Roll 1d20/);

  const joined = [
    formatCheckMarker({ skill: 'Lore', dc: 12 }),
    formatCardMarker({ title: 'Note', body: 'Locked door', tone: 'amber' }),
  ].join('\n');
  const parsed = splitTackRoomMessageBlocks(joined);
  assert.equal(parsed.length, 2);
});
