import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDicePromptInstruction,
  DEFAULT_DICE_ROLL_CONFIG,
  formatDiceRollBreakdown,
  formatDiceRollForModel,
  parseDiceExpression,
  rollDiceExpression,
  sanitizeDiceRollConfig,
  sanitizeDiceRollRecord,
  scanStreamForDiceTrigger,
} from './diceEngine';
import { appendDiceRollToActiveSwipe, deleteSwipe } from './chatTree';
import type { ChatThread } from '../types/stable';

test('parseDiceExpression handles bare sides, RPG keep/drop, exploding, modifiers, and rejects overflows', () => {
  assert.deepEqual(parseDiceExpression('20'), {
    normalized: '1d20',
    count: 1,
    sides: 20,
    keepMode: 'all',
    keepCount: 1,
    exploding: false,
    modifier: 0,
  });

  assert.deepEqual(parseDiceExpression(' 2d20kh1 + 4 '), {
    normalized: '2d20kh1+4',
    count: 2,
    sides: 20,
    keepMode: 'kh',
    keepCount: 1,
    exploding: false,
    modifier: 4,
  });

  assert.deepEqual(parseDiceExpression('4d6dl1-2'), {
    normalized: '4d6dl1-2',
    count: 4,
    sides: 6,
    keepMode: 'dl',
    keepCount: 1,
    exploding: false,
    modifier: -2,
  });

  assert.deepEqual(parseDiceExpression('d10!'), {
    normalized: '1d10!',
    count: 1,
    sides: 10,
    keepMode: 'all',
    keepCount: 1,
    exploding: true,
    modifier: 0,
  });

  // Safety limits
  assert.equal(parseDiceExpression('1000d20'), null);
  assert.equal(parseDiceExpression('1d1'), null);
  assert.equal(parseDiceExpression('1d999999'), null);
  assert.equal(parseDiceExpression('evil()'), null);
});

test('rollDiceExpression evaluates advantage, drop-lowest, explosions, DC, crit, and fumble deterministically', () => {
  // Advantage picks highest die on 1d20
  const seqAdv = [4, 17];
  let idxAdv = 0;
  const advRec = rollDiceExpression({
    expression: '1d20+3',
    advantage: 'adv',
    dc: 18,
    label: 'Athletics',
    rng: () => seqAdv[idxAdv++],
  });
  assert.deepEqual(advRec.rolls, [4, 17]);
  assert.deepEqual(advRec.keptIndices, [1]);
  assert.equal(advRec.natural, 17);
  assert.equal(advRec.total, 20);
  assert.equal(advRec.outcome, 'success');
  assert.equal(advRec.label, 'Athletics');

  // 4d6dl1 drops the lowest roll (1)
  const seq4d6 = [5, 1, 6, 4];
  let idx4 = 0;
  const statRec = rollDiceExpression({
    expression: '4d6dl1',
    rng: () => seq4d6[idx4++],
  });
  assert.deepEqual(statRec.keptIndices, [0, 2, 3]);
  assert.equal(statRec.total, 15);

  // Exploding 1d6! adds bonus dice capped safely
  const seqExp = [6, 6, 3];
  let idxExp = 0;
  const expRec = rollDiceExpression({
    expression: '1d6!',
    rng: () => seqExp[idxExp++],
  });
  assert.deepEqual(expRec.rolls, [6]);
  assert.deepEqual(expRec.explodedRolls, [6, 3]);
  assert.equal(expRec.total, 15);
  assert.equal(expRec.outcome, 'crit');

  // Natural 1 fumble even if total with modifier beats DC
  const fumbleRec = rollDiceExpression({
    expression: '1d20+15',
    dc: 10,
    rng: () => 1,
  });
  assert.equal(fumbleRec.natural, 1);
  assert.equal(fumbleRec.outcome, 'fumble');
});

test('scanStreamForDiceTrigger parses attributes, holds back partial tails, and ignores code/think blocks', () => {
  // Ignore inside <think> and fenced ``` blocks
  const ignored =
    '<think>Maybe emit <roll_dice=20> here.</think>\n```md\n<roll_dice=20>\n```\nThe door creaks open.';
  assert.deepEqual(scanStreamForDiceTrigger(ignored), { status: 'none' });

  // Hold back incomplete tag mid-stream
  const partial = 'She reaches for the lock <roll_dice=2d20kh1 dc=15 label="Lock';
  assert.deepEqual(scanStreamForDiceTrigger(partial), {
    status: 'pending-partial',
    safeEndIndex: 'She reaches for the lock '.length,
  });

  // Triggered with attributes
  const triggered =
    'You lunge forward <roll_dice=20 dc=16 label="Acrobatics" adv mod="+2"> as the ledge gives way!';
  const scan = scanStreamForDiceTrigger(triggered);
  assert.equal(scan.status, 'triggered');
  if (scan.status === 'triggered') {
    assert.equal(scan.match.expression, '1d20');
    assert.equal(scan.match.dc, 16);
    assert.equal(scan.match.label, 'Acrobatics');
    assert.equal(scan.match.advantage, 'adv');
    assert.equal(scan.match.modifier, 2);
    assert.equal(scan.textBefore, 'You lunge forward ');
  }
});

test('sanitizeDiceRollConfig, sanitizeDiceRollRecord, prompt cue, and model summary handle invalid inputs cleanly', () => {
  const cfg = sanitizeDiceRollConfig({
    mode: 'auto',
    defaultExpression: 'evil',
    defaultModifier: 999,
    traySide: 'left',
    __proto__: { hacked: true },
  });
  assert.equal(cfg.mode, 'auto');
  assert.equal(cfg.defaultExpression, DEFAULT_DICE_ROLL_CONFIG.defaultExpression);
  assert.equal(cfg.defaultModifier, 50);
  assert.equal(cfg.traySide, 'left');

  const cue = buildDicePromptInstruction(cfg);
  assert.match(cue, /<roll_dice=/);

  const rec = rollDiceExpression({ expression: '1d20+2', dc: 14, label: 'Stealth', rng: () => 15 });
  const serialized = formatDiceRollForModel(rec);
  assert.match(serialized, /17/);
  assert.match(serialized, /SUCCESS vs DC 14/);

  const restored = sanitizeDiceRollRecord({ ...rec, __proto__: { x: 1 } });
  assert.ok(restored);
  assert.equal(restored?.total, 17);
  assert.equal(sanitizeDiceRollRecord({ rolls: [] }), null);
});

test('chatTree preserves swipesDiceRolls per swipe across append and swipe deletion', () => {
  const r0 = rollDiceExpression({ expression: '1d20', label: 'Swipe0', rng: () => 11 });
  const r1 = rollDiceExpression({ expression: '1d20', label: 'Swipe1', rng: () => 19 });
  let thread: ChatThread = {
    id: 't1',
    branchName: 'Test',
    characterId: 'c1',
    personaId: 'p1',
    updatedAt: 1,
    messages: [
      {
        id: 'm1',
        role: 'assistant',
        swipes: ['First branch', 'Second branch'],
        activeSwipeIndex: 1,
        createdAt: 1,
      },
    ],
  };

  thread = appendDiceRollToActiveSwipe(thread, 'm1', r0, 0);
  thread = appendDiceRollToActiveSwipe(thread, 'm1', r1, 1);
  assert.equal(thread.messages[0].swipesDiceRolls?.[0]?.[0].label, 'Swipe0');
  assert.equal(thread.messages[0].swipesDiceRolls?.[1]?.[0].label, 'Swipe1');

  const pruned = deleteSwipe(thread, 'm1', 0);
  assert.equal(pruned.messages[0].swipes.length, 1);
  assert.equal(pruned.messages[0].activeSwipeIndex, 0);
  assert.equal(pruned.messages[0].swipesDiceRolls?.[0]?.[0].label, 'Swipe1');
});

test('v0.1.1-alpha dice customization: anchorCharOffset, customTag, dividerStyle, continueCueTemplate', () => {
  const cfg = sanitizeDiceRollConfig({
    markerPlacement: 'both',
    dividerStyle: 'callout',
    showOutcomeText: false,
    autoScrollOnContinue: false,
    customTag: 'fate_check',
    continueCueTemplate: 'Result {{total}} ({{expression}}) — {{outcome}}',
  });
  assert.equal(cfg.markerPlacement, 'both');
  assert.equal(cfg.dividerStyle, 'callout');
  assert.equal(cfg.showOutcomeText, false);
  assert.equal(cfg.autoScrollOnContinue, false);
  assert.equal(cfg.customTag, 'fate_check');

  const cue = buildDicePromptInstruction(cfg);
  assert.match(cue, /<fate_check=/);

  const fallbackCfg = sanitizeDiceRollConfig({
    markerPlacement: 'bogus',
    dividerStyle: 'bogus',
    customTag: 'Fate Check!!',
  });
  assert.equal(fallbackCfg.markerPlacement, 'inline');
  assert.equal(fallbackCfg.dividerStyle, 'hairline');
  assert.equal(fallbackCfg.customTag, 'roll_dice');

  const rec = rollDiceExpression({
    expression: '1d20+3',
    dc: 15,
    label: 'Lockpick',
    rng: () => 14,
  });
  const anchored = sanitizeDiceRollRecord({ ...rec, anchorCharOffset: 42 });
  assert.equal(anchored?.anchorCharOffset, 42);
  const badAnchor = sanitizeDiceRollRecord({ ...rec, anchorCharOffset: -5 });
  assert.equal(badAnchor?.anchorCharOffset, undefined);

  const modelMsg = formatDiceRollForModel(rec, cfg);
  assert.equal(modelMsg, 'Result 17 (1d20+3) — SUCCESS vs DC 15');
  assert.match(formatDiceRollBreakdown(rec), /\[14\]/);
});

