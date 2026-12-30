import type { MacroContext } from '../types/sable';
import { fnv1a32, isUnsafeObjectKey, safeGetOwnString } from './coreUtils';

function applyCasePattern(value: string, token: string): string {
  if (!value) return value;
  if (token.length > 1 && token === token.toUpperCase() && /[A-Z]/.test(token)) {
    return value.toUpperCase();
  }
  const first = token[0];
  if (first && first === first.toUpperCase() && first !== first.toLowerCase()) {
    return value.charAt(0).toUpperCase() + value.slice(1);
  }
  return value;
}

/** Simple FNV-1a hash returning unsigned 32-bit int for reproducible picks/rolls */
const hashSeed = fnv1a32;

function pickOption(optionsRaw: string, seed?: string, callIndex = 0): string {
  const options = optionsRaw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (options.length === 0) return '';
  if (seed !== undefined) {
    const idx = hashSeed(`${seed}:pick:${callIndex}:${optionsRaw}`) % options.length;
    return options[idx] ?? options[0];
  }
  const idx = Math.floor(Math.random() * options.length);
  return options[idx] ?? options[0];
}

function rollDice(expr: string, seed?: string, callIndex = 0): string {
  const match = expr.trim().match(/^(\d*)d(\d+)\s*([+-]\s*\d+)?$/i);
  if (!match) return expr;
  const count = Math.min(Math.max(Number(match[1] || '1'), 1), 20);
  const sides = Math.min(Math.max(Number(match[2] || '6'), 2), 1000);
  const mod = match[3] ? Number(match[3].replace(/\s+/g, '')) : 0;
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (seed !== undefined) {
      total += (hashSeed(`${seed}:roll:${callIndex}:${i}:${expr}`) % sides) + 1;
    } else {
      total += Math.floor(Math.random() * sides) + 1;
    }
  }
  return String(total + (Number.isFinite(mod) ? mod : 0));
}

const MACRO_TOKEN_RE = /\{\{([^{}\n]{1,120})\}\}|\{([^{}\n]{1,120})\}/g;
const DOUBLE_MACRO_TOKEN_RE = /\{\{([^{}\n]{1,120})\}\}/g;
const CODE_SPAN_SPLIT_RE = /(```[\s\S]*?(?:```|$)|`[^`\n]+`)/g;

/**
 * Resolves standard double-brace (`{{...}}`) and single-brace (`{...}`) macros,
 * including user pronoun macros (`sub`, `obj`, `poss`, `poss_p`, `ref`) with automatic
 * capitalization preservation (`{Sub}`, `{{Poss}}`, `{USER}`, etc.).
 */
export function resolveMacros(input: string, ctx: MacroContext): string {
  if (!input) return '';
  if (input.indexOf('{') === -1) return input;

  let cachedNow: Date | undefined;
  let cachedDate: string | undefined;
  let cachedTime: string | undefined;
  let cachedWeekday: string | undefined;
  const getNow = () => (cachedNow ??= ctx.now ?? new Date());
  const getDateStr = () =>
    (cachedDate ??= getNow().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }));
  const getTimeStr = () =>
    (cachedTime ??= getNow().toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    }));
  const getWeekdayStr = () =>
    (cachedWeekday ??= getNow().toLocaleDateString('en-US', { weekday: 'long' }));

  let callCounter = 0;

  const replaceToken = (rawFull: string, inner: string): string => {
    const trimmed = inner.trim();
    if (!trimmed) return rawFull;

    if (trimmed.includes('::')) {
      const parts = trimmed.split('::');
      const fnName = (parts[0] ?? '').trim().toLowerCase();
      if (fnName === 'getvar' && parts.length >= 2) {
        const key = parts[1].trim();
        return safeGetOwnString(ctx.variables, key) ?? '';
      }
      if (fnName === 'setvar' && parts.length >= 3) {
        const key = parts[1].trim();
        const val = parts.slice(2).join('::');
        if (key && !isUnsafeObjectKey(key)) {
          if (ctx.variables) ctx.variables[key] = val;
          ctx.onSetVariable?.(key, val);
        }
        return '';
      }
    }

    const colonIdx = trimmed.indexOf(':');
    if (colonIdx > 0) {
      const fnName = trimmed.slice(0, colonIdx).trim().toLowerCase();
      const arg = trimmed.slice(colonIdx + 1);
      if (fnName === 'random') {
        return pickOption(arg, ctx.seed, callCounter++);
      }
      if (fnName === 'pick') {
        return pickOption(arg, ctx.seed ?? `${ctx.char}:${ctx.user}`, callCounter++);
      }
      if (fnName === 'roll') {
        return rollDice(arg, ctx.seed, callCounter++);
      }
    }

    const lower = trimmed.toLowerCase();
    switch (lower) {
      case 'user':
        return trimmed.length > 1 && trimmed === trimmed.toUpperCase()
          ? ctx.user.toUpperCase()
          : ctx.user;
      case 'char':
        return trimmed.length > 1 && trimmed === trimmed.toUpperCase()
          ? ctx.char.toUpperCase()
          : ctx.char;
      case 'sub':
        return applyCasePattern(ctx.pronouns.sub, trimmed);
      case 'obj':
        return applyCasePattern(ctx.pronouns.obj, trimmed);
      case 'poss':
        return applyCasePattern(ctx.pronouns.poss, trimmed);
      case 'poss_p':
        return applyCasePattern(ctx.pronouns.poss_p, trimmed);
      case 'ref':
        return applyCasePattern(ctx.pronouns.ref, trimmed);
      case 'persona':
        return ctx.personaDescription ?? '';
      case 'char_desc':
        return ctx.charDescription ?? '';
      case 'charprompt':
      case 'char_prompt':
        return ctx.charPrompt ?? '';
      case 'char_version':
        return ctx.charVersion ?? '';
      case 'idle_duration': {
        const rawMs =
          typeof ctx.idleDurationMs === 'number' && Number.isFinite(ctx.idleDurationMs)
            ? ctx.idleDurationMs
            : typeof ctx.lastMessageAt === 'number' && Number.isFinite(ctx.lastMessageAt)
              ? getNow().getTime() - ctx.lastMessageAt
              : 0;
        const ms = Math.max(0, rawMs);
        const mins = Math.floor(ms / 60_000);
        if (mins < 1) return 'just now';
        if (mins < 60) return `${mins}m`;
        const hrs = Math.floor(mins / 60);
        if (hrs < 24) return `${hrs}h ${mins % 60}m`;
        const days = Math.floor(hrs / 24);
        return `${days}d ${hrs % 24}h`;
      }
      case 'group':
        return (ctx.groupNames ?? []).join(', ');
      case 'lastmessage':
        return ctx.lastMessage ?? '';
      case 'lastusermessage':
        return ctx.lastUserMessage ?? '';
      case 'lastcharmessage':
        return ctx.lastCharMessage ?? '';
      case 'original':
        return ctx.original ?? '';
      case 'date':
        return getDateStr();
      case 'time':
        return getTimeStr();
      case 'weekday':
        return getWeekdayStr();
      case 'newline':
        return '\n';
      case 'trim':
        return '';
      default:
        return rawFull;
    }
  };

  // Single-pass resolution matches {{...}} before {...} so values injected
  // from descriptions or messages are never double-resolved.
  // Fast path: skip code-span regex splitting when input contains no backticks.
  if (input.indexOf('`') === -1) {
    return input.replace(
      MACRO_TOKEN_RE,
      (full, doubleInner: string | undefined, singleInner: string | undefined) =>
        replaceToken(full, doubleInner ?? singleInner ?? '')
    );
  }

  // Inside fenced/inline code spans, only {{...}} is expanded so single-brace
  // code literals (like JSON/JS objects) are preserved verbatim.
  return input
    .split(CODE_SPAN_SPLIT_RE)
    .map((chunk, idx) =>
      idx % 2 === 1
        ? chunk.replace(DOUBLE_MACRO_TOKEN_RE, (full, doubleInner: string) =>
            replaceToken(full, doubleInner ?? '')
          )
        : chunk.replace(
            MACRO_TOKEN_RE,
            (full, doubleInner: string | undefined, singleInner: string | undefined) =>
              replaceToken(full, doubleInner ?? singleInner ?? '')
          )
    )
    .join('');
}

export const SUPPORTED_MACRO_REFERENCE: Array<{
  doubleBrace: string;
  singleBrace: string;
  meaning: string;
  example: string;
}> = [
  { doubleBrace: '{{user}}', singleBrace: '{user}', meaning: 'Active persona name', example: 'Rowan' },
  { doubleBrace: '{{char}}', singleBrace: '{char}', meaning: 'Active character name', example: 'Isolde' },
  { doubleBrace: '{{sub}}', singleBrace: '{sub}', meaning: 'Subject pronoun', example: 'she / he / they' },
  { doubleBrace: '{{obj}}', singleBrace: '{obj}', meaning: 'Object pronoun', example: 'her / him / them' },
  { doubleBrace: '{{poss}}', singleBrace: '{poss}', meaning: 'Possessive determiner', example: 'her / his / their' },
  { doubleBrace: '{{poss_p}}', singleBrace: '{poss_p}', meaning: 'Possessive pronoun', example: 'hers / his / theirs' },
  { doubleBrace: '{{ref}}', singleBrace: '{ref}', meaning: 'Reflexive pronoun', example: 'herself / himself / themself' },
  { doubleBrace: '{{Sub}}', singleBrace: '{Sub}', meaning: 'Capitalized pronoun form', example: 'She / He / They' },
  { doubleBrace: '{{group}}', singleBrace: '{group}', meaning: 'Active group members', example: 'Alice, Rowan' },
  { doubleBrace: '{{date}}', singleBrace: '{date}', meaning: 'Current date', example: 'Dec 25, 2026' },
  { doubleBrace: '{{time}}', singleBrace: '{time}', meaning: 'Current time', example: '01:10 PM' },
  { doubleBrace: '{{random:a,b}}', singleBrace: '{random:a,b}', meaning: 'Pick one option', example: 'a or b' },
  { doubleBrace: '{{pick:a,b}}', singleBrace: '{pick:a,b}', meaning: 'Deterministic option pick', example: 'a' },
  { doubleBrace: '{{roll:1d20}}', singleBrace: '{roll:1d20}', meaning: 'Roll dice', example: '14' },
  { doubleBrace: '{{setvar::k::v}}', singleBrace: '{setvar::k::v}', meaning: 'Set branch variable', example: '' },
  { doubleBrace: '{{getvar::k}}', singleBrace: '{getvar::k}', meaning: 'Read branch variable', example: 'tense' },
  { doubleBrace: '{{idle_duration}}', singleBrace: '{idle_duration}', meaning: 'Elapsed time since last reply', example: '2h 15m' },
  { doubleBrace: '{{charPrompt}}', singleBrace: '{charPrompt}', meaning: 'Character system prompt', example: '...' },
];
