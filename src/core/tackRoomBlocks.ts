/**
 * Pure-React AST extractor & parser for declarative interactive Tack Room
 * message blocks persisted safely as readable `:::kind ...` tokens inside
 * assistant message text. Zero HTML injection, zero eval, and skipped inside
 * fenced code blocks.
 */
import type { TackRoomHudTone } from './tackRoom';

export type TackRoomMessageBlock =
  | {
      kind: 'choice';
      items: Array<{ label: string; sendText: string; mode: 'insert' | 'send' }>;
    }
  | {
      kind: 'check';
      skill: string;
      dc?: number;
      expr: string;
      label: string;
      tone: TackRoomHudTone;
    }
  | {
      kind: 'card';
      title: string;
      body: string;
      tone: TackRoomHudTone;
    }
  | {
      kind: 'delta';
      items: Array<{ label: string; value: string; tone: TackRoomHudTone }>;
    };

export type TackRoomProseChunk =
  | { kind: 'text'; text: string }
  | { kind: 'block'; block: TackRoomMessageBlock };

const VALID_TONES = new Set<TackRoomHudTone>(['accent', 'emerald', 'amber', 'danger', 'indigo']);

function safeTone(raw: string | undefined, fallback: TackRoomHudTone = 'accent'): TackRoomHudTone {
  const clean = (raw ?? '').trim().toLowerCase() as TackRoomHudTone;
  return VALID_TONES.has(clean) ? clean : fallback;
}

/** Parses simple `key="value"` or `key=value` pairs safely without regex backtracking. */
export function parseTagAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (!raw || !raw.trim()) return attrs;
  let i = 0;
  const len = raw.length;
  while (i < len && Object.keys(attrs).length < 12) {
    while (i < len && /\s/.test(raw[i])) i++;
    if (i >= len) break;
    const keyStart = i;
    while (i < len && /[a-zA-Z0-9_-]/.test(raw[i])) i++;
    const key = raw.slice(keyStart, i).toLowerCase();
    while (i < len && /\s/.test(raw[i])) i++;
    if (!key || raw[i] !== '=') {
      while (i < len && !/\s/.test(raw[i])) i++;
      continue;
    }
    i++; // skip '='
    while (i < len && /\s/.test(raw[i])) i++;
    let value = '';
    const quote = raw[i];
    if (quote === '"' || quote === "'") {
      i++;
      const vStart = i;
      while (i < len && raw[i] !== quote) i++;
      value = raw.slice(vStart, i);
      if (raw[i] === quote) i++;
    } else {
      const vStart = i;
      while (i < len && !/\s/.test(raw[i])) i++;
      value = raw.slice(vStart, i);
    }
    if (key !== '__proto__' && key !== 'constructor' && key !== 'prototype') {
      attrs[key] = value.trim().slice(0, 240);
    }
  }
  return attrs;
}

function unescapeAttrPipe(val: string): string {
  return val.replace(/&#124;/g, '|').replace(/&#10;/g, ' ').trim();
}

export function encodeBlockText(val: string): string {
  return val.replace(/\r?\n/g, ' ').replace(/\|/g, '&#124;').trim().slice(0, 320);
}

export function formatChoiceMarker(label: string, mode: 'insert' | 'send' = 'insert'): string {
  return `:::choice ${mode}|${encodeBlockText(label)}`;
}

export function formatCheckMarker(opts: {
  skill: string;
  dc?: number;
  expr?: string;
  label?: string;
  tone?: TackRoomHudTone;
}): string {
  const dcPart = opts.dc !== undefined && Number.isFinite(opts.dc) ? String(Math.round(opts.dc)) : '';
  return `:::check ${encodeBlockText(opts.skill || 'Check')}|${dcPart}|${encodeBlockText(
    opts.expr || '1d20'
  )}|${encodeBlockText(opts.label || opts.skill || 'Skill Check')}|${opts.tone ?? 'indigo'}`;
}

export function formatCardMarker(opts: {
  title: string;
  body: string;
  tone?: TackRoomHudTone;
}): string {
  return `:::card ${opts.tone ?? 'accent'}|${encodeBlockText(opts.title)}|${encodeBlockText(opts.body)}`;
}

export function formatDeltaMarker(label: string, value: string, tone: TackRoomHudTone): string {
  return `:::delta ${tone}|${encodeBlockText(label)}|${encodeBlockText(value)}`;
}

/** Fast check avoiding allocations for ordinary prose messages. */
export function hasTackRoomBlocks(text: string): boolean {
  return Boolean(text && text.includes(':::'));
}

/**
 * Splits message prose into alternating plain-text and structured interactive
 * block chunks while strictly ignoring fenced code blocks.
 * Adjacent `:::choice` and `:::delta` lines are coalesced into compact strips.
 */
export function splitTackRoomMessageBlocks(rawText: string): TackRoomProseChunk[] {
  if (!hasTackRoomBlocks(rawText)) {
    return [{ kind: 'text', text: rawText }];
  }

  const out: TackRoomProseChunk[] = [];
  const textBuf: string[] = [];
  let inFence = false;

  const flushText = () => {
    if (textBuf.length === 0) return;
    const joined = textBuf.join('\n').replace(/^\n+|\n+$/g, '');
    textBuf.length = 0;
    if (joined) out.push({ kind: 'text', text: joined });
  };

  const pushChoice = (label: string, mode: 'insert' | 'send') => {
    if (!label) return;
    const prev = out[out.length - 1];
    if (prev && prev.kind === 'block' && prev.block.kind === 'choice' && prev.block.items.length < 6) {
      prev.block.items.push({ label, sendText: label, mode });
      return;
    }
    out.push({ kind: 'block', block: { kind: 'choice', items: [{ label, sendText: label, mode }] } });
  };

  const pushDelta = (label: string, value: string, tone: TackRoomHudTone) => {
    if (!label || !value) return;
    const prev = out[out.length - 1];
    if (prev && prev.kind === 'block' && prev.block.kind === 'delta' && prev.block.items.length < 8) {
      prev.block.items.push({ label, value, tone });
      return;
    }
    out.push({ kind: 'block', block: { kind: 'delta', items: [{ label, value, tone }] } });
  };

  const lines = rawText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      textBuf.push(line);
      continue;
    }
    if (!inFence && trimmed.startsWith(':::')) {
      if (trimmed.startsWith(':::choice ')) {
        const rest = trimmed.slice(':::choice '.length);
        const barIdx = rest.indexOf('|');
        const mode: 'insert' | 'send' =
          barIdx !== -1 && rest.slice(0, barIdx).trim() === 'send' ? 'send' : 'insert';
        const label = unescapeAttrPipe(barIdx !== -1 ? rest.slice(barIdx + 1) : rest);
        if (label) {
          flushText();
          pushChoice(label, mode);
          continue;
        }
      } else if (trimmed.startsWith(':::check ')) {
        const parts = trimmed.slice(':::check '.length).split('|');
        const skill = unescapeAttrPipe(parts[0] ?? 'Check') || 'Check';
        const dcRaw = Number.parseInt((parts[1] ?? '').trim(), 10);
        const dc = Number.isFinite(dcRaw) && dcRaw > 0 && dcRaw <= 100 ? dcRaw : undefined;
        const exprRaw = unescapeAttrPipe(parts[2] ?? '1d20');
        const expr = /^[0-9dDkKhHlL+\-! ]{1,24}$/.test(exprRaw) ? exprRaw : '1d20';
        const label = unescapeAttrPipe(parts[3] ?? skill) || skill;
        const tone = safeTone(parts[4], 'indigo');
        flushText();
        out.push({ kind: 'block', block: { kind: 'check', skill, dc, expr, label, tone } });
        continue;
      } else if (trimmed.startsWith(':::card ')) {
        const parts = trimmed.slice(':::card '.length).split('|');
        const tone = safeTone(parts[0], 'accent');
        const title = unescapeAttrPipe(parts[1] ?? '');
        const body = unescapeAttrPipe(parts.slice(2).join('|'));
        if (title || body) {
          flushText();
          out.push({ kind: 'block', block: { kind: 'card', title, body, tone } });
          continue;
        }
      } else if (trimmed.startsWith(':::delta ')) {
        const parts = trimmed.slice(':::delta '.length).split('|');
        const tone = safeTone(parts[0], 'accent');
        const label = unescapeAttrPipe(parts[1] ?? '');
        const value = unescapeAttrPipe(parts[2] ?? '');
        if (label && value) {
          flushText();
          pushDelta(label, value, tone);
          continue;
        }
      }
    }
    textBuf.push(line);
  }
  flushText();
  return out.length > 0 ? out : [{ kind: 'text', text: rawText }];
}
