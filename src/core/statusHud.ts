import type { ChatMessage, StatusHudData, StatusHudField } from '../types/stable';

export const STATUS_HUD_MAX_FIELDS = 16;

const DEFAULT_HUD_KEYS = ['Location', 'Mood', 'Condition', 'Holding'];

export interface ParsedHudMeter {
  kind: 'fraction' | 'percent';
  current: number;
  max: number;
  pct: number;
  suffix: string;
}

/**
 * Extracts the last fenced ```hud or ```status block from a message's text.
 */
export function extractLatestHudBlock(text: string): string | null {
  if (!text || !text.includes('```')) return null;
  const lines = text.split(/\r?\n/);
  let inHud = false;
  let buf: string[] = [];
  let latest: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!inHud) {
      const open = line.match(/^ {0,3}```(hud|status)\s*$/i);
      if (open) {
        inHud = true;
        buf = [];
      }
    } else if (/^ {0,3}```\s*$/.test(line)) {
      const content = buf.join('\n').trim();
      if (content) latest = content;
      inHud = false;
      buf = [];
    } else {
      buf.push(line);
    }
  }

  return latest;
}

function stripSimpleTags(input: string): string {
  return input.replace(/<[^>]{1,120}>/g, '').trim();
}

/**
 * Parses Key: Value lines out of a ```hud / ```status block into clean StatusHudFields.
 */
export function parseHudFields(rawContent: string): StatusHudField[] {
  if (!rawContent) return [];
  const fields: StatusHudField[] = [];
  const seen = new Map<string, number>();

  for (const rawLine of rawContent.split(/\r?\n/)) {
    const line = stripSimpleTags(rawLine).replace(/^[-*•]\s*/, '').trim();
    if (!line) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0 || colonIdx > 40) continue;
    const key = line.slice(0, colonIdx).replace(/^[*_`]+|[*_`]+$/g, '').trim();
    const value = line.slice(colonIdx + 1).replace(/^[*_`]+|[*_`]+$/g, '').trim();
    if (!key || !value) continue;

    const norm = key.toLowerCase();
    const existingIdx = seen.get(norm);
    if (existingIdx !== undefined) {
      fields[existingIdx] = { key, value: value.slice(0, 400) };
    } else if (fields.length < STATUS_HUD_MAX_FIELDS) {
      seen.set(norm, fields.length);
      fields.push({ key: key.slice(0, 48), value: value.slice(0, 400) });
    }
  }

  return fields;
}

/**
 * Scans visible assistant messages backward for the newest valid HUD block.
 */
export function findLatestHudInMessages(
  messages: readonly ChatMessage[]
): { fields: StatusHudField[]; messageId: string } | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'assistant' || m.ooc) continue;
    const text = m.swipes[m.activeSwipeIndex] ?? '';
    const block = extractLatestHudBlock(text);
    if (!block) continue;
    const fields = parseHudFields(block);
    if (fields.length > 0) {
      return { fields, messageId: m.id };
    }
  }
  return null;
}

/**
 * Detects numeric gauges like "80/100", "75 / 100 HP", or "65%" inside a HUD value.
 */
export function parseHudMeter(value: string): ParsedHudMeter | null {
  const trimmed = value.trim();
  const frac = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)(.*)$/);
  if (frac) {
    const current = Number(frac[1]);
    const max = Number(frac[2]);
    if (Number.isFinite(current) && Number.isFinite(max) && max > 0) {
      const pct = Math.max(0, Math.min(100, (current / max) * 100));
      return {
        kind: 'fraction',
        current,
        max,
        pct,
        suffix: frac[3] ?? '',
      };
    }
  }

  const pctMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*%(.*)$/);
  if (pctMatch) {
    const current = Number(pctMatch[1]);
    if (Number.isFinite(current)) {
      const pct = Math.max(0, Math.min(100, current));
      return {
        kind: 'percent',
        current,
        max: 100,
        pct,
        suffix: pctMatch[2] ?? '',
      };
    }
  }

  return null;
}

export function stepHudMeter(value: string, delta: number): string {
  const meter = parseHudMeter(value);
  if (!meter) return value;
  const nextVal = Math.max(0, Math.min(meter.max, Math.round((meter.current + delta) * 10) / 10));
  if (meter.kind === 'fraction') {
    return `${nextVal}/${meter.max}${meter.suffix}`;
  }
  return `${nextVal}%${meter.suffix}`;
}

export function isInventoryHudKey(key: string): boolean {
  const k = key.trim().toLowerCase();
  return (
    k === 'holding' ||
    k === 'inventory' ||
    k === 'items' ||
    k === 'bag' ||
    k === 'gear' ||
    k === 'carrying' ||
    k === 'pockets'
  );
}

export function parseInventoryList(value: string): string[] {
  const trimmed = value.trim();
  if (!trimmed || /^(none|nothing|empty|n\/a|-)$/i.test(trimmed)) return [];
  return trimmed
    .split(/[,;|•]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/^(none|nothing|empty|n\/a)$/i.test(s))
    .slice(0, 20);
}

export function formatInventoryList(items: readonly string[]): string {
  const clean = items.map((s) => s.trim()).filter(Boolean);
  return clean.length > 0 ? clean.join(', ') : 'none';
}

export function createStarterHudFields(): StatusHudField[] {
  return DEFAULT_HUD_KEYS.map((key) => ({
    key,
    value: key === 'Holding' ? 'none' : 'Unspecified',
  }));
}

export function sanitizeStatusHudData(raw: unknown): StatusHudData | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const rawFields = Array.isArray(rec.fields) ? rec.fields : [];
  const fields: StatusHudField[] = [];
  for (const item of rawFields.slice(0, STATUS_HUD_MAX_FIELDS)) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Record<string, unknown>;
    const key = typeof f.key === 'string' ? f.key.trim().slice(0, 48) : '';
    const value = typeof f.value === 'string' ? f.value.trim().slice(0, 400) : '';
    if (key && value) fields.push({ key, value });
  }
  if (fields.length === 0 && rec.pinnedBar === undefined) return undefined;
  return {
    fields,
    ...(typeof rec.pinnedBar === 'boolean' ? { pinnedBar: rec.pinnedBar } : {}),
    updatedAt: typeof rec.updatedAt === 'number' ? rec.updatedAt : Date.now(),
    ...(typeof rec.sourceMessageId === 'string'
      ? { sourceMessageId: rec.sourceMessageId.slice(0, 96) }
      : {}),
  };
}

/**
 * Formats active HUD fields cleanly into a compact system-context block for the next AI turn.
 */
export function formatHudPromptContext(hud?: StatusHudData): string {
  if (!hud || hud.fields.length === 0) return '';
  const lines = hud.fields
    .map((f) => `- ${f.key.trim()}: ${f.value.trim()}`)
    .filter((l) => l.length > 3);
  if (lines.length === 0) return '';
  return `[Active Status HUD]\n${lines.join('\n')}`;
}
