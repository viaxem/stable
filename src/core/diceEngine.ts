/**
 * Lightweight, zero-dependency Tack Room Dice Roll engine.
 * - Unbiased Web Crypto CSPRNG (rejection-sampled, zero modulo bias)
 * - Strict bounded parser for RPG formulas (XdY, kh/kl/dh/dl, ! exploding, +/- mod)
 * - Stream-safe <roll_dice=...> detector (ignores code fences, ~~~, and <think>)
 * - Hyper-customizable preset & prompt cue builder
 */
import { stripPrototypeKeys } from './coreUtils';

export type DiceKeepMode = 'all' | 'kh' | 'kl' | 'dh' | 'dl';
export type DiceAdvantageMode = 'normal' | 'adv' | 'dis';
export type DiceOutcomeBand = 'crit' | 'fumble' | 'success' | 'fail' | 'rolled';
export type DiceRollMode = 'side-tray' | 'auto' | 'manual';
export type DiceRollPresetId =
  | 'dnd-d20'
  | 'narrative-2d6'
  | 'percentile-d100'
  | 'brutal-d20'
  | 'custom';

export type DiceMarkerPlacement = 'both' | 'inline' | 'top' | 'footer' | 'off';
export type DiceDividerStyle = 'hairline' | 'callout' | 'compact';

export interface DiceRollConfig {
  mode: DiceRollMode;
  presetId: DiceRollPresetId;
  defaultExpression: string;
  defaultModifier: number;
  allowAdvantage: boolean;
  allowExploding: boolean;
  allowReroll: boolean;
  critThreshold: 'max' | 'top2' | 'off';
  fumbleThreshold: 'min' | 'off';
  showBreakdown: boolean;
  showRollBadges: boolean;
  showOutcomeText: boolean;
  markerPlacement: DiceMarkerPlacement;
  dividerStyle: DiceDividerStyle;
  traySide: 'right' | 'left';
  animationSpeed: 'snappy' | 'dramatic' | 'instant';
  soundFx: boolean;
  autoRollDelayMs: number;
  autoScrollOnContinue: boolean;
  showHeaderButton: boolean;
  showDiceButton: boolean;
  injectPromptHint: boolean;
  customTag: string;
  customPromptHint: string;
  continueCueTemplate: string;
}

export interface ParsedDiceExpression {
  normalized: string;
  count: number;
  sides: number;
  keepMode: DiceKeepMode;
  keepCount: number;
  exploding: boolean;
  modifier: number;
}

export interface DiceTriggerMatch {
  rawTag: string;
  startIndex: number;
  endIndex: number;
  expression: string;
  dc?: number;
  label?: string;
  advantage?: DiceAdvantageMode;
  modifier?: number;
}

export type StreamDiceScanResult =
  | { status: 'none' }
  | { status: 'pending-partial'; safeEndIndex: number }
  | {
      status: 'triggered';
      match: DiceTriggerMatch;
      textBefore: string;
      textAfter: string;
    };

export interface DiceRollRecord {
  id: string;
  expression: string;
  baseExpression: string;
  rolls: number[];
  keptIndices: number[];
  explodedRolls?: number[];
  modifier: number;
  total: number;
  dc?: number;
  label?: string;
  advantage: DiceAdvantageMode;
  outcome: DiceOutcomeBand;
  natural?: number;
  createdAt: number;
  source: 'model' | 'manual' | 'command';
  /** Character offset in the message raw swipe text where generation paused for this roll. */
  anchorCharOffset?: number;
}

export interface PendingDiceRoll {
  id: string;
  threadId: string;
  messageId: string;
  swipeIndex: number;
  expression: string;
  dc?: number;
  label?: string;
  advantage: DiceAdvantageMode;
  extraModifier: number;
  partialText: string;
  source: 'model' | 'manual' | 'command';
  createdAt: number;
}

export const DICE_MAX_COUNT = 30;
export const DICE_MIN_SIDES = 2;
export const DICE_MAX_SIDES = 10_000;
export const DICE_MAX_MODIFIER = 9_999;
export const DICE_MAX_EXPLOSIONS_PER_DIE = 10;

export const QUICK_DIE_PRESETS = [
  '1d4',
  '1d6',
  '1d8',
  '1d10',
  '1d12',
  '1d20',
  '1d100',
  '2d6',
  '2d20kh1',
  '4d6dl1',
] as const;

export const DICE_ROLL_PRESETS: Record<
  Exclude<DiceRollPresetId, 'custom'>,
  {
    label: string;
    summary: string;
    patch: Partial<DiceRollConfig>;
  }
> = {
  'dnd-d20': {
    label: 'd20 Heroic',
    summary: 'Classic 1d20 checks, DC targets, Advantage/Disadvantage, Nat 20 Crit & Nat 1 Fumble.',
    patch: {
      defaultExpression: '1d20',
      defaultModifier: 0,
      allowAdvantage: true,
      allowExploding: false,
      critThreshold: 'max',
      fumbleThreshold: 'min',
    },
  },
  'narrative-2d6': {
    label: '2d6 Narrative',
    summary: 'Story-driven 2d6 (DC 7 partial / DC 10 full), balanced tension without swingy crits.',
    patch: {
      defaultExpression: '2d6',
      defaultModifier: 0,
      allowAdvantage: true,
      allowExploding: false,
      critThreshold: 'off',
      fumbleThreshold: 'off',
    },
  },
  'percentile-d100': {
    label: 'd100 Percentile',
    summary: '1d100 skill checks with top-2 criticals and dramatic precision rolls.',
    patch: {
      defaultExpression: '1d100',
      defaultModifier: 0,
      allowAdvantage: false,
      allowExploding: false,
      critThreshold: 'top2',
      fumbleThreshold: 'min',
    },
  },
  'brutal-d20': {
    label: 'Exploding Chaos',
    summary: '1d20 exploding dice where rolling max adds another die, high-risk high-reward.',
    patch: {
      defaultExpression: '1d20!',
      defaultModifier: 0,
      allowAdvantage: true,
      allowExploding: true,
      critThreshold: 'top2',
      fumbleThreshold: 'min',
    },
  },
};

export const DEFAULT_DICE_ROLL_CONFIG: DiceRollConfig = {
  mode: 'side-tray',
  presetId: 'dnd-d20',
  defaultExpression: '1d20',
  defaultModifier: 0,
  allowAdvantage: true,
  allowExploding: true,
  allowReroll: true,
  critThreshold: 'max',
  fumbleThreshold: 'min',
  showBreakdown: true,
  showRollBadges: true,
  showOutcomeText: true,
  markerPlacement: 'inline',
  dividerStyle: 'hairline',
  traySide: 'right',
  animationSpeed: 'snappy',
  soundFx: true,
  autoRollDelayMs: 450,
  autoScrollOnContinue: true,
  showHeaderButton: true,
  showDiceButton: true,
  injectPromptHint: true,
  customTag: 'roll_dice',
  customPromptHint: '',
  continueCueTemplate: '',
};

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, Math.round(raw)));
}

export function sanitizeDiceRollConfig(raw: unknown): DiceRollConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_DICE_ROLL_CONFIG };
  }
  const obj = stripPrototypeKeys(raw) as Record<string, unknown>;
  const rawExpr = typeof obj.defaultExpression === 'string' ? obj.defaultExpression.trim() : '';
  const parsedExpr = rawExpr ? parseDiceExpression(rawExpr) : null;

  const mode: DiceRollMode =
    obj.mode === 'auto' || obj.mode === 'manual' || obj.mode === 'side-tray'
      ? obj.mode
      : DEFAULT_DICE_ROLL_CONFIG.mode;

  const presetId: DiceRollPresetId =
    obj.presetId === 'dnd-d20' ||
    obj.presetId === 'narrative-2d6' ||
    obj.presetId === 'percentile-d100' ||
    obj.presetId === 'brutal-d20' ||
    obj.presetId === 'custom'
      ? obj.presetId
      : DEFAULT_DICE_ROLL_CONFIG.presetId;

  const critThreshold =
    obj.critThreshold === 'max' || obj.critThreshold === 'top2' || obj.critThreshold === 'off'
      ? obj.critThreshold
      : DEFAULT_DICE_ROLL_CONFIG.critThreshold;

  const fumbleThreshold =
    obj.fumbleThreshold === 'min' || obj.fumbleThreshold === 'off'
      ? obj.fumbleThreshold
      : DEFAULT_DICE_ROLL_CONFIG.fumbleThreshold;

  const traySide = obj.traySide === 'left' ? 'left' : 'right';
  const animationSpeed =
    obj.animationSpeed === 'dramatic' || obj.animationSpeed === 'instant' || obj.animationSpeed === 'snappy'
      ? obj.animationSpeed
      : DEFAULT_DICE_ROLL_CONFIG.animationSpeed;

  const markerPlacement: DiceMarkerPlacement =
    obj.markerPlacement === 'both' ||
    obj.markerPlacement === 'inline' ||
    obj.markerPlacement === 'top' ||
    obj.markerPlacement === 'footer' ||
    obj.markerPlacement === 'off'
      ? obj.markerPlacement
      : DEFAULT_DICE_ROLL_CONFIG.markerPlacement;

  const dividerStyle: DiceDividerStyle =
    obj.dividerStyle === 'hairline' || obj.dividerStyle === 'callout' || obj.dividerStyle === 'compact'
      ? obj.dividerStyle
      : DEFAULT_DICE_ROLL_CONFIG.dividerStyle;

  const rawTag = typeof obj.customTag === 'string' ? obj.customTag.trim() : '';
  const customTag = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(rawTag)
    ? rawTag
    : DEFAULT_DICE_ROLL_CONFIG.customTag;

  return {
    mode,
    presetId,
    defaultExpression: parsedExpr ? parsedExpr.normalized : DEFAULT_DICE_ROLL_CONFIG.defaultExpression,
    defaultModifier: clampInt(obj.defaultModifier, -50, 50, DEFAULT_DICE_ROLL_CONFIG.defaultModifier),
    allowAdvantage: obj.allowAdvantage !== false,
    allowExploding: obj.allowExploding !== false,
    allowReroll: obj.allowReroll !== false,
    critThreshold,
    fumbleThreshold,
    showBreakdown: obj.showBreakdown !== false,
    showRollBadges: obj.showRollBadges !== false,
    showOutcomeText: obj.showOutcomeText !== false,
    markerPlacement,
    dividerStyle,
    traySide,
    animationSpeed,
    soundFx: obj.soundFx !== false,
    autoRollDelayMs: clampInt(obj.autoRollDelayMs, 0, 3000, DEFAULT_DICE_ROLL_CONFIG.autoRollDelayMs),
    autoScrollOnContinue: obj.autoScrollOnContinue !== false,
    showHeaderButton: obj.showHeaderButton !== false,
    showDiceButton: obj.showDiceButton !== false,
    injectPromptHint: obj.injectPromptHint !== false,
    customTag,
    customPromptHint:
      typeof obj.customPromptHint === 'string' ? obj.customPromptHint.trim().slice(0, 1200) : '',
    continueCueTemplate:
      typeof obj.continueCueTemplate === 'string' ? obj.continueCueTemplate.trim().slice(0, 1200) : '',
  };
}

const FORMULA_RE =
  /^(\d{1,3})?\s*d\s*(\d{1,5})(?:\s*(kh|kl|dh|dl)\s*(\d{1,3})?)?(\s*!)?(?:\s*([+-])\s*(\d{1,4}))?$/i;

/**
 * Parses bare side counts (`20` -> `1d20`) or full RPG expressions
 * (`2d20kh1+4`, `4d6dl1`, `1d10!`, `d100-5`) with strict overflow bounds.
 */
export function parseDiceExpression(
  input: string,
  fallbackExpression = '1d20'
): ParsedDiceExpression | null {
  const compact = input.trim().replace(/\s+/g, '');
  if (!compact || compact.length > 48) return null;

  if (/^\d{1,5}$/.test(compact)) {
    const sides = Number.parseInt(compact, 10);
    if (!Number.isFinite(sides) || sides < DICE_MIN_SIDES || sides > DICE_MAX_SIDES) return null;
    return {
      normalized: `1d${sides}`,
      count: 1,
      sides,
      keepMode: 'all',
      keepCount: 1,
      exploding: false,
      modifier: 0,
    };
  }

  // Handle pure shorthand like "+3" or "-2" applied atop fallback? Only explicit d-notation here.
  const m = FORMULA_RE.exec(compact);
  if (!m) {
    if (fallbackExpression && fallbackExpression !== input) {
      const fbCompact = fallbackExpression.trim().replace(/\s+/g, '');
      if (fbCompact && compact !== fbCompact) return null;
    }
    return null;
  }

  const count = m[1] ? Number.parseInt(m[1], 10) : 1;
  const sides = Number.parseInt(m[2], 10);
  if (
    !Number.isFinite(count) ||
    !Number.isFinite(sides) ||
    count < 1 ||
    count > DICE_MAX_COUNT ||
    sides < DICE_MIN_SIDES ||
    sides > DICE_MAX_SIDES
  ) {
    return null;
  }

  const rawKeep = m[3]?.toLowerCase() as 'kh' | 'kl' | 'dh' | 'dl' | undefined;
  let keepMode: DiceKeepMode = rawKeep ?? 'all';
  let keepCount = count;
  if (rawKeep) {
    const rawK = m[4] ? Number.parseInt(m[4], 10) : 1;
    if (!Number.isFinite(rawK) || rawK < 1) return null;
    keepCount = Math.min(count, rawK);
    if (keepCount === count && (rawKeep === 'dh' || rawKeep === 'dl')) {
      // Dropping all dice doesn't make sense — clamp to drop at most count - 1
      if (count > 1) keepCount = count - 1;
      else keepMode = 'all';
    }
  }

  const exploding = Boolean(m[5]);
  let modifier = 0;
  if (m[6] && m[7]) {
    const val = Number.parseInt(m[7], 10);
    if (!Number.isFinite(val) || val > DICE_MAX_MODIFIER) return null;
    modifier = m[6] === '-' ? -val : val;
  }

  const keepPart = keepMode === 'all' ? '' : `${keepMode}${keepCount}`;
  const explPart = exploding ? '!' : '';
  const modPart = modifier === 0 ? '' : modifier > 0 ? `+${modifier}` : `${modifier}`;

  return {
    normalized: `${count}d${sides}${keepPart}${explPart}${modPart}`,
    count,
    sides,
    keepMode,
    keepCount,
    exploding,
    modifier,
  };
}

/**
 * Rejection-sampled CSPRNG die roll in `[1, sides]` with zero modulo bias.
 */
export function rollUnbiasedDie(sides: number): number {
  const safeSides = Math.max(2, Math.min(DICE_MAX_SIDES, Math.floor(sides)));
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    const limit = Math.floor(0x100000000 / safeSides) * safeSides;
    while (true) {
      globalThis.crypto.getRandomValues(buf);
      const val = buf[0];
      if (val < limit) {
        return (val % safeSides) + 1;
      }
    }
  }
  return Math.floor(Math.random() * safeSides) + 1;
}

function makeRollId(): string {
  return `roll-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function rollDiceExpression(params: {
  expression: string;
  config?: Partial<DiceRollConfig>;
  dc?: number;
  label?: string;
  advantage?: DiceAdvantageMode;
  extraModifier?: number;
  source?: 'model' | 'manual' | 'command';
  rng?: (sides: number) => number;
}): DiceRollRecord {
  const cfg = sanitizeDiceRollConfig(params.config);
  const parsed =
    parseDiceExpression(params.expression) ??
    parseDiceExpression(cfg.defaultExpression) ?? {
      normalized: '1d20',
      count: 1,
      sides: 20,
      keepMode: 'all' as const,
      keepCount: 1,
      exploding: false,
      modifier: 0,
    };

  const advantage: DiceAdvantageMode =
    cfg.allowAdvantage && (params.advantage === 'adv' || params.advantage === 'dis')
      ? params.advantage
      : 'normal';

  const draw = params.rng ?? rollUnbiasedDie;
  const extraMod =
    typeof params.extraModifier === 'number' && Number.isFinite(params.extraModifier)
      ? clampInt(params.extraModifier, -DICE_MAX_MODIFIER, DICE_MAX_MODIFIER, 0)
      : 0;
  const totalMod = clampInt(parsed.modifier + extraMod, -DICE_MAX_MODIFIER, DICE_MAX_MODIFIER, 0);

  let effectiveCount = parsed.count;
  let effectiveKeepMode = parsed.keepMode;
  let effectiveKeepCount = parsed.keepCount;

  // Advantage / Disadvantage turns a single standard die into 2dYkh1 / 2dYkl1
  if (advantage !== 'normal' && parsed.count === 1 && parsed.keepMode === 'all') {
    effectiveCount = 2;
    effectiveKeepMode = advantage === 'adv' ? 'kh' : 'kl';
    effectiveKeepCount = 1;
  }

  const rolls: number[] = [];
  for (let i = 0; i < effectiveCount; i++) {
    rolls.push(Math.max(1, Math.min(parsed.sides, Math.floor(draw(parsed.sides)))));
  }

  // Select kept indices cleanly
  let keptIndices: number[];
  if (effectiveKeepMode === 'all') {
    keptIndices = rolls.map((_, idx) => idx);
  } else {
    const ranked = rolls.map((val, idx) => ({ val, idx }));
    if (effectiveKeepMode === 'kh' || effectiveKeepMode === 'dl') {
      ranked.sort((a, b) => b.val - a.val || a.idx - b.idx);
    } else {
      ranked.sort((a, b) => a.val - b.val || a.idx - b.idx);
    }
    const targetKeep =
      effectiveKeepMode === 'dh' || effectiveKeepMode === 'dl'
        ? Math.max(1, effectiveCount - effectiveKeepCount)
        : Math.max(1, Math.min(effectiveCount, effectiveKeepCount));

    if (effectiveKeepMode === 'dl') {
      // Dropped lowest => sorted descending kept top `targetKeep`
      keptIndices = ranked.slice(0, targetKeep).map((r) => r.idx);
    } else if (effectiveKeepMode === 'dh') {
      // Dropped highest => ranked sorted ascending to drop highest or slice off top
      const asc = [...rolls.map((val, idx) => ({ val, idx }))].sort(
        (a, b) => a.val - b.val || a.idx - b.idx
      );
      keptIndices = asc.slice(0, targetKeep).map((r) => r.idx);
    } else {
      keptIndices = ranked.slice(0, targetKeep).map((r) => r.idx);
    }
    keptIndices.sort((a, b) => a - b);
  }

  // Exploding dice (applies to kept dice matching `sides`, bounded to avoid infinite loops)
  const explodedRolls: number[] = [];
  if (parsed.exploding && cfg.allowExploding && parsed.sides >= 2) {
    for (const idx of keptIndices) {
      let current = rolls[idx];
      let hops = 0;
      while (current === parsed.sides && hops < DICE_MAX_EXPLOSIONS_PER_DIE) {
        current = Math.max(1, Math.min(parsed.sides, Math.floor(draw(parsed.sides))));
        explodedRolls.push(current);
        hops++;
      }
    }
  }

  const keptSum = keptIndices.reduce((acc, idx) => acc + rolls[idx], 0);
  const explodedSum = explodedRolls.reduce((acc, v) => acc + v, 0);
  const total = keptSum + explodedSum + totalMod;

  const natural =
    keptIndices.length === 1
      ? rolls[keptIndices[0]]
      : rolls.length > 0 && rolls.every((v) => v === rolls[0])
        ? rolls[0]
        : undefined;

  const dc =
    typeof params.dc === 'number' && Number.isFinite(params.dc)
      ? Math.round(params.dc)
      : undefined;

  let outcome: DiceOutcomeBand = 'rolled';
  const isCrit =
    natural !== undefined &&
    ((cfg.critThreshold === 'max' && natural === parsed.sides) ||
      (cfg.critThreshold === 'top2' && natural >= Math.max(2, parsed.sides - 1)));
  const isFumble = natural !== undefined && cfg.fumbleThreshold === 'min' && natural === 1;

  if (isCrit) outcome = 'crit';
  else if (isFumble) outcome = 'fumble';
  else if (dc !== undefined) outcome = total >= dc ? 'success' : 'fail';

  const modSuffix = totalMod === 0 ? '' : totalMod > 0 ? `+${totalMod}` : `${totalMod}`;
  const explSuffix = parsed.exploding && cfg.allowExploding ? '!' : '';
  const advSuffix =
    advantage === 'adv' && parsed.count === 1 && parsed.keepMode === 'all'
      ? ' (Adv)'
      : advantage === 'dis' && parsed.count === 1 && parsed.keepMode === 'all'
        ? ' (Dis)'
        : '';
  const baseKeep =
    parsed.keepMode === 'all' ? '' : `${parsed.keepMode}${parsed.keepCount}`;
  const displayExpr = `${parsed.count}d${parsed.sides}${baseKeep}${explSuffix}${modSuffix}${advSuffix}`;

  const cleanLabel = typeof params.label === 'string' ? params.label.trim().slice(0, 80) : '';

  return {
    id: makeRollId(),
    expression: displayExpr,
    baseExpression: parsed.normalized,
    rolls,
    keptIndices,
    ...(explodedRolls.length > 0 ? { explodedRolls } : {}),
    modifier: totalMod,
    total,
    ...(dc !== undefined ? { dc } : {}),
    ...(cleanLabel ? { label: cleanLabel } : {}),
    advantage,
    outcome,
    ...(natural !== undefined ? { natural } : {}),
    createdAt: Date.now(),
    source: params.source ?? 'manual',
  };
}

function parseTagAttributes(rawBody: string): {
  expression: string;
  dc?: number;
  label?: string;
  advantage?: DiceAdvantageMode;
  modifier?: number;
} | null {
  const trimmed = rawBody.trim();
  if (!trimmed) return null;

  // Tokenize supporting quoted values: e.g. `20 dc=15 label="Stealth Check" adv mod="+2"`
  const tokens: string[] = [];
  let i = 0;
  while (i < trimmed.length) {
    while (i < trimmed.length && /\s/.test(trimmed[i])) i++;
    if (i >= trimmed.length) break;
    let tok = '';
    while (i < trimmed.length && !/\s/.test(trimmed[i])) {
      const ch = trimmed[i];
      if (ch === '"' || ch === "'") {
        const q = ch;
        i++;
        while (i < trimmed.length && trimmed[i] !== q) {
          tok += trimmed[i++];
        }
        if (i < trimmed.length && trimmed[i] === q) i++;
      } else {
        tok += ch;
        i++;
      }
    }
    if (tok) tokens.push(tok);
  }
  if (tokens.length === 0) return null;

  const firstExprRaw = tokens[0].replace(/^['"]|['"]$/g, '').trim();
  const parsedMain = parseDiceExpression(firstExprRaw);
  if (!parsedMain) return null;

  let dc: number | undefined;
  let label: string | undefined;
  let advantage: DiceAdvantageMode | undefined;
  let modifier: number | undefined;

  for (let idx = 1; idx < tokens.length; idx++) {
    const t = tokens[idx];
    const lower = t.toLowerCase();
    if (lower === 'adv' || lower === 'advantage') {
      advantage = 'adv';
      continue;
    }
    if (lower === 'dis' || lower === 'disadvantage') {
      advantage = 'dis';
      continue;
    }
    const eq = t.indexOf('=');
    if (eq <= 0) continue;
    const key = t.slice(0, eq).trim().toLowerCase();
    const val = t.slice(eq + 1).trim();
    if (!val) continue;
    if (key === 'dc' || key === 'target') {
      const n = Number.parseInt(val, 10);
      if (Number.isFinite(n) && n >= -999 && n <= 99999) dc = n;
    } else if (key === 'label' || key === 'check' || key === 'reason' || key === 'skill') {
      label = val.slice(0, 80);
    } else if (key === 'mod' || key === 'modifier' || key === 'bonus') {
      const n = Number.parseInt(val, 10);
      if (Number.isFinite(n) && Math.abs(n) <= DICE_MAX_MODIFIER) modifier = n;
    } else if (key === 'adv' || key === 'advantage') {
      if (val.toLowerCase() === 'true' || val === '1') advantage = 'adv';
    } else if (key === 'dis' || key === 'disadvantage') {
      if (val.toLowerCase() === 'true' || val === '1') advantage = 'dis';
    }
  }

  return {
    expression: parsedMain.normalized,
    ...(dc !== undefined ? { dc } : {}),
    ...(label ? { label } : {}),
    ...(advantage ? { advantage } : {}),
    ...(modifier !== undefined ? { modifier } : {}),
  };
}

/**
 * Finds the first `<tagName=...>` outside fenced code blocks (` ``` `),
 * `~~~...~~~` blocks, and `<think>...</think>` blocks. Also detects a
 * trailing unclosed `<tagName...` at the tail of an active SSE stream so
 * raw markup never flashes in the bubble before `>` arrives.
 */
export function scanStreamForDiceTrigger(
  raw: string,
  tagName = 'roll_dice'
): StreamDiceScanResult {
  if (!raw || raw.indexOf('<') === -1) return { status: 'none' };

  const cleanTag = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(tagName) ? tagName : 'roll_dice';
  const openPrefix = `<${cleanTag.toLowerCase()}`;
  const lower = raw.toLowerCase();
  const alignedLower = lower.length === raw.length ? lower : raw;

  let inFence = false;
  let inTilde = false;
  let inThink = false;
  let atLineStart = true;

  let i = 0;
  const len = raw.length;
  while (i < len) {
    const ch = raw.charCodeAt(i);
    if (atLineStart && ch === 96 /* ` */ && !inTilde && !inThink) {
      if (raw.charCodeAt(i + 1) === 96 && raw.charCodeAt(i + 2) === 96) {
        inFence = !inFence;
        atLineStart = false;
        i += 3;
        continue;
      }
    }
    if (!inFence && ch === 126 /* ~ */ && !inThink) {
      if (raw.charCodeAt(i + 1) === 126 && raw.charCodeAt(i + 2) === 126) {
        inTilde = !inTilde;
        atLineStart = false;
        i += 3;
        continue;
      }
    }
    if (!inFence && !inTilde && ch === 60 /* < */) {
      if (alignedLower.startsWith('<think>', i)) {
        inThink = true;
        i += 7;
        atLineStart = false;
        continue;
      }
      if (inThink && alignedLower.startsWith('</think>', i)) {
        inThink = false;
        i += 8;
        atLineStart = false;
        continue;
      }
      if (!inThink) {
        // Check if this `<` starts or could partially start `<roll_dice=`
        const remaining = len - i;
        if (remaining < openPrefix.length + 1) {
          const tailLower = alignedLower.slice(i);
          if (`${openPrefix}=`.startsWith(tailLower) || `${openPrefix} `.startsWith(tailLower)) {
            return { status: 'pending-partial', safeEndIndex: i };
          }
        } else if (
          alignedLower.startsWith(`${openPrefix}=`, i) ||
          alignedLower.startsWith(`${openPrefix} `, i)
        ) {
          // Search for closing `>` outside quotes
          let quote: string | null = null;
          let closeIdx = -1;
          for (let j = i + openPrefix.length + 1; j < len && j - i < 240; j++) {
            const c = raw[j];
            if (quote) {
              if (c === quote) quote = null;
            } else if (c === '"' || c === "'") {
              quote = c;
            } else if (c === '>') {
              closeIdx = j;
              break;
            } else if (c === '\n') {
              break;
            }
          }
          if (closeIdx === -1) {
            // Still streaming inside `<roll_dice=...` before `>` (or malformed newline)
            if (len - i < 240 && raw.indexOf('\n', i) === -1) {
              return { status: 'pending-partial', safeEndIndex: i };
            }
          } else {
            const body = raw.slice(i + openPrefix.length + 1, closeIdx);
            const parsed = parseTagAttributes(body);
            if (parsed) {
              return {
                status: 'triggered',
                match: {
                  rawTag: raw.slice(i, closeIdx + 1),
                  startIndex: i,
                  endIndex: closeIdx + 1,
                  expression: parsed.expression,
                  ...(parsed.dc !== undefined ? { dc: parsed.dc } : {}),
                  ...(parsed.label ? { label: parsed.label } : {}),
                  ...(parsed.advantage ? { advantage: parsed.advantage } : {}),
                  ...(parsed.modifier !== undefined ? { modifier: parsed.modifier } : {}),
                },
                textBefore: raw.slice(0, i),
                textAfter: raw.slice(closeIdx + 1),
              };
            }
          }
        }
      }
    }

    if (ch === 10 /* \n */) atLineStart = true;
    else if (ch !== 32 && ch !== 9 && ch !== 13) atLineStart = false;
    i++;
  }

  return { status: 'none' };
}

export function buildDicePromptInstruction(
  config: DiceRollConfig,
  manifestHint?: string,
  tagName?: string
): string {
  if (!config.injectPromptHint) return '';
  if (config.customPromptHint.trim()) {
    return config.customPromptHint.trim();
  }
  const candidateTag = (tagName || config.customTag || 'roll_dice').trim();
  const cleanTag = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(candidateTag) ? candidateTag : 'roll_dice';
  const preset =
    config.presetId !== 'custom' ? DICE_ROLL_PRESETS[config.presetId] : undefined;
  const exampleExpr =
    config.defaultExpression === '1d20'
      ? '20'
      : config.defaultExpression;
  const ruleLine = preset
    ? `Rule set: ${preset.label} (default ${config.defaultExpression}).`
    : `Default formula: ${config.defaultExpression}.`;
  const advHint = config.allowAdvantage
    ? ' Optional attributes: dc=15 label="Stealth" adv/dis.'
    : ' Optional attributes: dc=15 label="Check".';
  void manifestHint;
  return [
    `[Dice Check Rule]`,
    `When an action has a risky or uncertain outcome, emit <${cleanTag}=${exampleExpr}> (or a formula like <${cleanTag}=2d6+2 dc=10 label="Persuade">) and STOP writing immediately after '>' so the user can roll.${advHint} ${ruleLine} Never invent or state the roll result yourself.`,
  ].join(' ');
}

export function formatDiceRollOutcomeText(record: DiceRollRecord): string {
  if (record.outcome === 'crit') return 'Critical Hit';
  if (record.outcome === 'fumble') return 'Critical Fumble';
  if (record.outcome === 'success') return `Success (DC ${record.dc})`;
  if (record.outcome === 'fail') return `Failed (DC ${record.dc})`;
  return 'Rolled';
}

export function formatDiceRollBreakdown(record: DiceRollRecord): string {
  const keptSet = new Set(record.keptIndices);
  const diceDetail = record.rolls
    .map((v, idx) => (keptSet.has(idx) ? `${v}` : `~${v}~`))
    .join(', ');
  const explText =
    record.explodedRolls && record.explodedRolls.length > 0
      ? ` +${record.explodedRolls.join('+')}`
      : '';
  const modText =
    record.modifier === 0
      ? ''
      : record.modifier > 0
        ? `+${record.modifier}`
        : `${record.modifier}`;
  return `[${diceDetail}${explText}]${modText}`;
}

export function formatDiceRollForModel(
  record: DiceRollRecord,
  config?: Partial<Pick<DiceRollConfig, 'continueCueTemplate' | 'customTag'>>
): string {
  const keptSet = new Set(record.keptIndices);
  const diceDetail = record.rolls
    .map((v, idx) => (keptSet.has(idx) ? `${v}` : `~${v}~`))
    .join(', ');
  const explText =
    record.explodedRolls && record.explodedRolls.length > 0
      ? ` + exploded [${record.explodedRolls.join(', ')}]`
      : '';
  const modText =
    record.modifier === 0
      ? ''
      : record.modifier > 0
        ? ` + ${record.modifier}`
        : ` - ${Math.abs(record.modifier)}`;
  const outcomeLabel =
    record.outcome === 'crit'
      ? 'CRITICAL SUCCESS'
      : record.outcome === 'fumble'
        ? 'CRITICAL FAILURE'
        : record.outcome === 'success'
          ? `SUCCESS vs DC ${record.dc}`
          : record.outcome === 'fail'
            ? `FAILURE vs DC ${record.dc}`
            : 'RESOLVED';
  const rawTag = config?.customTag?.trim() || 'roll_dice';
  const cleanTag = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(rawTag) ? rawTag : 'roll_dice';
  const customTpl = config?.continueCueTemplate?.trim();
  if (customTpl) {
    return customTpl
      .replace(/\{\{\s*label\s*\}\}/gi, record.label || 'Check')
      .replace(/\{\{\s*expression\s*\}\}/gi, record.expression)
      .replace(/\{\{\s*total\s*\}\}/gi, String(record.total))
      .replace(/\{\{\s*outcome\s*\}\}/gi, outcomeLabel)
      .replace(/\{\{\s*dc\s*\}\}/gi, record.dc !== undefined ? String(record.dc) : 'none')
      .replace(/\{\{\s*rolls\s*\}\}/gi, diceDetail)
      .replace(/\{\{\s*modifier\s*\}\}/gi, String(record.modifier))
      .replace(/\{\{\s*tag\s*\}\}/gi, cleanTag);
  }
  const labelPart = record.label ? ` for "${record.label}"` : '';
  return `[Dice Roll Result${labelPart}: ${record.expression} -> [${diceDetail}]${explText}${modText} = ${record.total} (${outcomeLabel}). Continue seamlessly from where your previous text paused, weaving this roll result naturally into the scene without repeating already-written sentences or immediately emitting another <${cleanTag}> tag unless a separate check is genuinely required.]`;
}

export function sanitizeDiceRollRecord(raw: unknown): DiceRollRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = stripPrototypeKeys(raw) as Record<string, unknown>;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 64) : makeRollId();
  const expression =
    typeof obj.expression === 'string' && obj.expression.trim()
      ? obj.expression.trim().slice(0, 64)
      : '1d20';
  const baseExpression =
    typeof obj.baseExpression === 'string' && obj.baseExpression.trim()
      ? obj.baseExpression.trim().slice(0, 48)
      : '1d20';
  const rolls = Array.isArray(obj.rolls)
    ? obj.rolls
        .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
        .slice(0, DICE_MAX_COUNT)
        .map((n) => Math.round(n))
    : [];
  if (rolls.length === 0) return null;
  const keptIndices = Array.isArray(obj.keptIndices)
    ? obj.keptIndices
        .filter(
          (i): i is number =>
            typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < rolls.length
        )
        .slice(0, DICE_MAX_COUNT)
    : rolls.map((_, idx) => idx);
  const explodedRolls = Array.isArray(obj.explodedRolls)
    ? obj.explodedRolls
        .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
        .slice(0, 64)
        .map((n) => Math.round(n))
    : undefined;
  const modifier = clampInt(obj.modifier, -DICE_MAX_MODIFIER, DICE_MAX_MODIFIER, 0);
  const total =
    typeof obj.total === 'number' && Number.isFinite(obj.total) ? Math.round(obj.total) : rolls[0];
  const dc =
    typeof obj.dc === 'number' && Number.isFinite(obj.dc) ? Math.round(obj.dc) : undefined;
  const label = typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim().slice(0, 80) : undefined;
  const advantage: DiceAdvantageMode =
    obj.advantage === 'adv' || obj.advantage === 'dis' ? obj.advantage : 'normal';
  const outcome: DiceOutcomeBand =
    obj.outcome === 'crit' ||
    obj.outcome === 'fumble' ||
    obj.outcome === 'success' ||
    obj.outcome === 'fail' ||
    obj.outcome === 'rolled'
      ? obj.outcome
      : 'rolled';
  const natural =
    typeof obj.natural === 'number' && Number.isFinite(obj.natural) ? Math.round(obj.natural) : undefined;
  const createdAt =
    typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : Date.now();
  const source: 'model' | 'manual' | 'command' =
    obj.source === 'model' || obj.source === 'command' ? obj.source : 'manual';
  const anchorCharOffset =
    typeof obj.anchorCharOffset === 'number' &&
    Number.isInteger(obj.anchorCharOffset) &&
    obj.anchorCharOffset >= 0 &&
    obj.anchorCharOffset <= 200_000
      ? obj.anchorCharOffset
      : undefined;

  return {
    id,
    expression,
    baseExpression,
    rolls,
    keptIndices,
    ...(explodedRolls && explodedRolls.length > 0 ? { explodedRolls } : {}),
    modifier,
    total,
    ...(dc !== undefined ? { dc } : {}),
    ...(label ? { label } : {}),
    advantage,
    outcome,
    ...(natural !== undefined ? { natural } : {}),
    createdAt,
    source,
    ...(anchorCharOffset !== undefined ? { anchorCharOffset } : {}),
  };
}
