import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BUILTIN_SHOWCASE_MODULES,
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
  formatChoiceMarker,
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

test('all six built-in showcase modules pass strict validation and match /modules/*.json', () => {
  assert.equal(BUILTIN_SHOWCASE_MODULES.length, 6);
  for (const mod of BUILTIN_SHOWCASE_MODULES) {
    assert.ok(BUILTIN_STABLE_MODULES.some((b) => b.id === mod.id));
    const res = validateTackRoomModuleJson(mod, { forceSource: 'stable' });
    assert.equal(res.ok, true, `Showcase module ${mod.id} must validate cleanly`);

    const diskRaw = readFileSync(`modules/${mod.id}.json`, 'utf8');
    assert.ok(diskRaw.length < 256 * 1024);
    const diskParsed = JSON.parse(diskRaw) as unknown;
    const diskRes = validateTackRoomModuleJson(diskParsed, { defaultSource: 'custom' });
    assert.equal(diskRes.ok, true, `/modules/${mod.id}.json must validate cleanly`);
  }
});

test('Experience Pack export/import round-trips safely and rejects malformed envelopes', () => {
  const sample = BUILTIN_SHOWCASE_MODULES[0];
  const packed = exportExperiencePackJson(sample);
  const parsed = JSON.parse(packed) as unknown;
  const checked = validateModuleOrExperiencePack(parsed, { forceSource: 'custom' });
  assert.equal(checked.ok, true);
  assert.equal(checked.isExperiencePack, true);
  if (checked.ok) {
    assert.equal(checked.module.id, sample.id);
    assert.ok(checked.module.engine?.themeTokens?.light?.['--accent']);
  }
  assert.equal(
    validateModuleOrExperiencePack({ format: 'stable-experience-pack', version: 1, module: null })
      .ok,
    false
  );
});

test('resolveEffectiveTackRoomSettings merges character pins, opt-in theme tokens, and mood portraits', () => {
  const pin = sanitizeCharacterTackRoomPin({
    moduleIds: ['hearts-and-choices'],
    disabledModuleIds: ['dice-roll'],
    themeOptInIds: ['hearts-and-choices'],
  });
  assert.ok(pin);

  const globalCfg = sanitizeTackRoomSettings({
    enabled: false,
    installedIds: ['dice-roll'],
    enabledIds: ['dice-roll'],
  });
  const effective = resolveEffectiveTackRoomSettings(globalCfg, pin);
  assert.ok(effective?.enabled);
  assert.deepEqual(effective?.enabledIds, ['hearts-and-choices']);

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

test('interactive tags parse deltas, list diffs, choices, skill checks, cards, and moods safely', () => {
  const cfg = sanitizeTackRoomSettings({
    enabled: true,
    installedIds: ['hearts-and-choices', 'delve-ledger', 'casefile-noir'],
    enabledIds: ['hearts-and-choices', 'delve-ledger', 'casefile-noir'],
  });
  const rt = compileTackRoomRuntime(cfg);
  const raw = [
    'She smiles softly. <affinity=+6> <mood=warm> <inv=+Iron Key/-Torch> <clue=Broken seal>',
    '<check skill="Stealth" dc="14" label="Slip past the guard">',
    '<choice>Step closer</choice>',
    '<choice>Wait silently</choice>',
    '```xml',
    '<affinity=-99>',
    '```',
  ].join('\n');

  const out = applyTackRoomTagRules(raw, rt, {
    affinity: '40',
    inventory: 'Torch, Map',
    evidence: '',
  });
  assert.equal(out.variablePatch.affinity, '46');
  assert.equal(out.variablePatch.char_mood, 'warm');
  assert.equal(out.variablePatch.inventory, 'Map, Iron Key');
  assert.match(out.variablePatch.evidence ?? '', /Broken seal/);
  assert.match(out.cleanedText, /:::check Stealth\|14/);
  assert.match(out.cleanedText, /:::choice insert\|Step closer/);
  assert.match(out.cleanedText, /<affinity=-99>/);

  const chunks = splitTackRoomMessageBlocks(out.cleanedText);
  const choiceBlock = chunks.find((c) => c.kind === 'block' && c.block.kind === 'choice');
  assert.ok(choiceBlock && choiceBlock.kind === 'block' && choiceBlock.block.kind === 'choice');
  assert.equal(choiceBlock.block.items.length, 2);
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
  const rt = compileTackRoomRuntime(
    sanitizeTackRoomSettings({
      enabled: true,
      installedIds: ['casefile-noir'],
      enabledIds: ['casefile-noir'],
    })
  );
  const hudHtml = renderToStaticMarkup(
    React.createElement(StatusHudBar, {
      topMeters: rt.topMeters,
      sideWidgets: rt.sideWidgets,
      chatVariables: { heat: '25', leads: '2', evidence: '[x] Keycard\n[ ] Receipt' },
      topOpen: true,
      sideOpen: true,
      onToggleTop: () => undefined,
      onToggleSide: () => undefined,
      onUpdateVar: () => undefined,
    })
  );
  assert.match(hudHtml, /Clues/);
  assert.match(hudHtml, /Suspects/);
  assert.match(hudHtml, /Keycard/);

  const choiceHtml = renderToStaticMarkup(
    React.createElement(TackRoomBlockView, {
      block: {
        kind: 'choice',
        items: [{ label: 'Open the drawer', sendText: 'Open the drawer', mode: 'insert' }],
      },
    })
  );
  assert.match(choiceHtml, /Open the drawer/);

  const checkHtml = renderToStaticMarkup(
    React.createElement(TackRoomBlockView, {
      block: { kind: 'check', skill: 'Hack', dc: 15, expr: '1d20', label: 'Bypass ICE', tone: 'emerald' },
    })
  );
  assert.match(checkHtml, /DC 15/);
  assert.match(checkHtml, /Roll 1d20/);

  // Smoke marker formatting roundtrip
  const joined = [
    formatChoiceMarker('Wait', 'send'),
    formatCheckMarker({ skill: 'Lore', dc: 12 }),
    formatCardMarker({ title: 'Clue', body: 'Red wax seal', tone: 'amber' }),
  ].join('\n');
  const parsed = splitTackRoomMessageBlocks(joined);
  assert.equal(parsed.length, 3);
});
