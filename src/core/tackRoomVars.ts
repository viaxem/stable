/**
 * Pure, zero-DOM variable operations, conditional template interpolation,
 * allowlisted scoped theme token sanitization, character pin normalization,
 * and Experience Pack validation/serialization for Tack Room.
 */
import { isUnsafeObjectKey, stripPrototypeKeys } from './coreUtils';

export interface ChecklistItem {
  checked: boolean;
  text: string;
}

export interface CharacterTackRoomPin {
  /** Module IDs automatically mounted when chatting with this character. */
  moduleIds?: string[];
  /** Global module IDs explicitly suppressed for this character. */
  disabledModuleIds?: string[];
  /** Module IDs whose scoped theme tokens are opted-in for this character. */
  themeOptInIds?: string[];
  /** Optional Stable theme ID override while chatting with this character. */
  themeId?: string;
  /** Optional Stable layout CSS preset ID override for this character. */
  layoutPresetId?: string;
}

export interface ScopedThemeTokens {
  light?: Record<string, string>;
  dark?: Record<string, string>;
}

const MAX_LIST_ITEMS = 64;
const MAX_ITEM_CHARS = 120;
const MAX_VAR_CHARS = 4000;
const MAX_TEMPLATE_DEPTH = 4;
const MAX_THEME_TOKENS = 24;
const MAX_PINNED_IDS = 32;
const MODULE_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const VAR_KEY_RE = /^[a-zA-Z0-9._-]{1,48}$/;

/**
 * Strictly allowlisted CSS custom properties that Tack Room modules may override
 * when the user opts in. Prevents arbitrary selector/layout hijacking.
 */
export const ALLOWED_MODULE_THEME_TOKENS: ReadonlySet<string> = new Set([
  '--bg-app',
  '--bg-surface',
  '--bg-surface-2',
  '--bg-hover',
  '--bg-input',
  '--border-subtle',
  '--border-strong',
  '--accent',
  '--accent-hover',
  '--text-primary',
  '--text-secondary',
  '--text-muted',
  '--danger',
  '--tr-meter-accent',
  '--tr-meter-emerald',
  '--tr-meter-amber',
  '--tr-meter-danger',
  '--tr-meter-indigo',
  '--tr-card-bg',
  '--tr-card-border',
  '--tr-choice-bg',
  '--tr-choice-border',
  '--tr-choice-hover',
]);

const SAFE_COLOR_VALUE_RE =
  /^(#[0-9a-fA-F]{3,8}|(?:rgba?|hsla?)\(\s*[0-9.%\s,/+deg-]{1,64}\)|var\(--[a-zA-Z0-9-]{1,48}\)|transparent|currentColor)$/;

const UNSAFE_CSS_VALUE_RE = /url\s*\(|expression\s*\(|javascript:|import|;|\\|\{|\}|\/\*|\*\/|<|>/i;

export function isValidVarKey(key: string): boolean {
  if (!VAR_KEY_RE.test(key)) return false;
  return key.split('.').every((seg) => Boolean(seg) && !isUnsafeObjectKey(seg));
}

export function sanitizeThemeTokenValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 80) return null;
  if (UNSAFE_CSS_VALUE_RE.test(trimmed)) return null;
  if (!SAFE_COLOR_VALUE_RE.test(trimmed)) return null;
  return trimmed;
}

export function sanitizeThemeTokenMap(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const cleaned = stripPrototypeKeys(raw) as Record<string, unknown>;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(cleaned)) {
    if (count >= MAX_THEME_TOKENS) break;
    const key = k.trim();
    if (!ALLOWED_MODULE_THEME_TOKENS.has(key)) continue;
    const safeVal = sanitizeThemeTokenValue(v);
    if (!safeVal) continue;
    out[key] = safeVal;
    count++;
  }
  return count > 0 ? out : undefined;
}

export function sanitizeScopedThemeTokens(raw: unknown): ScopedThemeTokens | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const cleaned = stripPrototypeKeys(raw) as Record<string, unknown>;
  const light = sanitizeThemeTokenMap(cleaned.light);
  const dark = sanitizeThemeTokenMap(cleaned.dark);
  if (!light && !dark) return undefined;
  return {
    ...(light ? { light } : {}),
    ...(dark ? { dark } : {}),
  };
}

export function sanitizeCharacterTackRoomPin(raw: unknown): CharacterTackRoomPin | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = stripPrototypeKeys(raw) as Record<string, unknown>;
  const cleanIdList = (val: unknown): string[] | undefined => {
    if (!Array.isArray(val)) return undefined;
    const out: string[] = [];
    const seen = new Set<string>();
    for (const entry of val) {
      if (typeof entry !== 'string') continue;
      const id = entry.trim().toLowerCase();
      if (!MODULE_ID_RE.test(id) || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
      if (out.length >= MAX_PINNED_IDS) break;
    }
    return out.length > 0 ? out : undefined;
  };
  const moduleIds = cleanIdList(obj.moduleIds);
  const disabledModuleIds = cleanIdList(obj.disabledModuleIds);
  const themeOptInIds = cleanIdList(obj.themeOptInIds);
  const themeId =
    typeof obj.themeId === 'string' && MODULE_ID_RE.test(obj.themeId.trim().toLowerCase())
      ? obj.themeId.trim().toLowerCase()
      : undefined;
  const layoutPresetId =
    typeof obj.layoutPresetId === 'string' && MODULE_ID_RE.test(obj.layoutPresetId.trim().toLowerCase())
      ? obj.layoutPresetId.trim().toLowerCase()
      : undefined;

  if (!moduleIds && !disabledModuleIds && !themeOptInIds && !themeId && !layoutPresetId) {
    return undefined;
  }
  return {
    ...(moduleIds ? { moduleIds } : {}),
    ...(disabledModuleIds ? { disabledModuleIds } : {}),
    ...(themeOptInIds ? { themeOptInIds } : {}),
    ...(themeId ? { themeId } : {}),
    ...(layoutPresetId ? { layoutPresetId } : {}),
  };
}

export function parseListItems(raw: string): string[] {
  if (!raw) return [];
  return raw
    .split(/[,\n]/)
    .map((s) => s.trim().slice(0, MAX_ITEM_CHARS))
    .filter(Boolean)
    .slice(0, MAX_LIST_ITEMS);
}

export function serializeListItems(items: string[]): string {
  return items
    .map((s) => s.trim().slice(0, MAX_ITEM_CHARS))
    .filter(Boolean)
    .slice(0, MAX_LIST_ITEMS)
    .join(', ');
}

/**
 * Parses checklist entries serialized as newline- or pipe-delimited items:
 * `[x] Done item` / `[ ] Open item` (plain entries default to unchecked).
 */
export function parseChecklist(raw: string): ChecklistItem[] {
  if (!raw || !raw.trim()) return [];
  const parts = raw
    .split(/\r?\n|\|/)
    .map((s) => s.trim())
    .filter(Boolean);
  const items: ChecklistItem[] = [];
  for (const part of parts) {
    if (items.length >= MAX_LIST_ITEMS) break;
    const match = /^\[([ xX])\]\s*(.+)$/.exec(part);
    if (match) {
      const text = match[2].trim().slice(0, MAX_ITEM_CHARS);
      if (text) items.push({ checked: match[1].toLowerCase() === 'x', text });
    } else {
      items.push({ checked: false, text: part.slice(0, MAX_ITEM_CHARS) });
    }
  }
  return items;
}

export function serializeChecklist(items: ChecklistItem[]): string {
  return items
    .filter((item) => item.text.trim().length > 0)
    .slice(0, MAX_LIST_ITEMS)
    .map((item) => `[${item.checked ? 'x' : ' '}] ${item.text.trim().slice(0, MAX_ITEM_CHARS)}`)
    .join('\n')
    .slice(0, MAX_VAR_CHARS);
}

/**
 * Applies a relative list diff such as `+Brass Key, -Torch, +Potion`.
 * Entries without a `+`/`-` prefix are treated as additions.
 */
export function applyListDiff(currentRaw: string, diffRaw: string): string {
  const items = parseListItems(currentRaw);
  const tokens = diffRaw
    .split(/\s*(?:,|\r?\n|\/(?=[+-]))\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const token of tokens) {
    if (token.startsWith('-')) {
      const target = token.slice(1).trim().toLowerCase();
      if (!target) continue;
      const idx = items.findIndex((entry) => entry.toLowerCase() === target);
      if (idx !== -1) items.splice(idx, 1);
    } else {
      const entry = (token.startsWith('+') ? token.slice(1) : token).trim().slice(0, MAX_ITEM_CHARS);
      if (!entry) continue;
      const exists = items.some((it) => it.toLowerCase() === entry.toLowerCase());
      if (!exists && items.length < MAX_LIST_ITEMS) {
        items.push(entry);
      }
    }
  }
  return serializeListItems(items);
}

/**
 * Applies a checklist mutation (`+New clue`, `[x] Existing clue`, `-Removed clue`).
 */
export function applyChecklistOp(currentRaw: string, opRaw: string): string {
  const items = parseChecklist(currentRaw);
  const tokens = opRaw
    .split(/\r?\n|\|/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const token of tokens) {
    if (token.startsWith('-')) {
      const target = token.slice(1).trim().toLowerCase();
      const idx = items.findIndex((it) => it.text.toLowerCase() === target);
      if (idx !== -1) items.splice(idx, 1);
      continue;
    }
    const checkedMatch = /^\[([ xX])\]\s*(.+)$/.exec(token);
    if (checkedMatch) {
      const checked = checkedMatch[1].toLowerCase() === 'x';
      const text = checkedMatch[2].trim().slice(0, MAX_ITEM_CHARS);
      if (!text) continue;
      const existing = items.find((it) => it.text.toLowerCase() === text.toLowerCase());
      if (existing) existing.checked = checked;
      else if (items.length < MAX_LIST_ITEMS) items.push({ checked, text });
      continue;
    }
    const text = (token.startsWith('+') ? token.slice(1) : token).trim().slice(0, MAX_ITEM_CHARS);
    if (!text) continue;
    const existing = items.find((it) => it.text.toLowerCase() === text.toLowerCase());
    if (!existing && items.length < MAX_LIST_ITEMS) {
      items.push({ checked: false, text });
    }
  }
  return serializeChecklist(items);
}

/**
 * Applies a numeric delta (`+10`, `-12`, or absolute `85`) with optional clamping.
 */
export function applyNumericDeltaOrSet(
  currentRaw: string | undefined,
  valueRaw: string,
  bounds?: { min?: number; max?: number; defaultBase?: number }
): string {
  const trimmed = valueRaw.trim();
  const isRelative = /^[+-]\s*\d+(?:\.\d+)?$/.test(trimmed);
  const parsedVal = Number.parseFloat(trimmed.replace(/\s+/g, ''));
  if (!Number.isFinite(parsedVal)) return currentRaw ?? '';
  let next: number;
  if (isRelative) {
    const curr = Number.parseFloat(currentRaw ?? '');
    const base = Number.isFinite(curr) ? curr : (bounds?.defaultBase ?? 0);
    next = base + parsedVal;
  } else {
    next = parsedVal;
  }
  if (bounds?.min !== undefined && Number.isFinite(bounds.min)) {
    next = Math.max(bounds.min, next);
  }
  if (bounds?.max !== undefined && Number.isFinite(bounds.max)) {
    next = Math.min(bounds.max, next);
  }
  return String(Math.round(next * 100) / 100);
}

export type TackRoomVarOpKind = 'set' | 'delta' | 'list_diff' | 'checklist';

export function applyTackRoomVarOp(
  vars: Record<string, string>,
  key: string,
  rawValue: string,
  op: TackRoomVarOpKind,
  bounds?: { min?: number; max?: number }
): string | null {
  if (!isValidVarKey(key)) return null;
  const current = vars[key] ?? '';
  let next: string;
  if (op === 'delta') {
    next = applyNumericDeltaOrSet(current, rawValue, bounds);
  } else if (op === 'list_diff') {
    next = applyListDiff(current, rawValue);
  } else if (op === 'checklist') {
    next = applyChecklistOp(current, rawValue);
  } else {
    // Auto-detect explicit +/- numeric delta only if the rule explicitly asked for delta;
    // otherwise keep plain set behavior intact for backward compatibility.
    next = rawValue.trim().slice(0, MAX_VAR_CHARS);
  }
  return next;
}

function evalIfCondition(expr: string, vars: Record<string, string>): boolean {
  const clean = expr.trim();
  if (!clean.startsWith('var:')) return false;
  const rest = clean.slice(4).trim();
  const cmpMatch = /^([a-zA-Z0-9._-]{1,48})\s*(==|!=|>=|<=|>|<)\s*(.+)$/.exec(rest);
  if (!cmpMatch) {
    const val = (vars[rest] ?? '').trim().toLowerCase();
    return Boolean(val) && val !== 'false' && val !== '0' && val !== 'no' && val !== 'off';
  }
  const [, varKey, operator, rawRhs] = cmpMatch;
  if (!isValidVarKey(varKey)) return false;
  const lhsRaw = (vars[varKey] ?? '').trim();
  const rhsRaw = rawRhs.trim().replace(/^["']|["']$/g, '');
  const lhsNum = Number.parseFloat(lhsRaw);
  const rhsNum = Number.parseFloat(rhsRaw);
  const rhsIsNum = Number.isFinite(rhsNum) && /^-?\d+(?:\.\d+)?$/.test(rhsRaw);
  const bothNum = Number.isFinite(lhsNum) && rhsIsNum;

  switch (operator) {
    case '==':
      return bothNum ? lhsNum === rhsNum : lhsRaw.toLowerCase() === rhsRaw.toLowerCase();
    case '!=':
      return bothNum ? lhsNum !== rhsNum : lhsRaw.toLowerCase() !== rhsRaw.toLowerCase();
    case '>=':
      return bothNum ? lhsNum >= rhsNum : !rhsIsNum && Boolean(lhsRaw) && lhsRaw >= rhsRaw;
    case '<=':
      return bothNum ? lhsNum <= rhsNum : !rhsIsNum && Boolean(lhsRaw) && lhsRaw <= rhsRaw;
    case '>':
      return bothNum ? lhsNum > rhsNum : !rhsIsNum && Boolean(lhsRaw) && lhsRaw > rhsRaw;
    case '<':
      return bothNum ? lhsNum < rhsNum : !rhsIsNum && Boolean(lhsRaw) && lhsRaw < rhsRaw;
    default:
      return false;
  }
}

function resolveConditionalsOnce(
  text: string,
  vars: Record<string, string>
): { output: string; changed: boolean } {
  const rx = /\{\{\s*if\s+([^{}]{1,96})\s*\}\}((?:(?!\{\{\s*if\s)[\s\S])*?)\{\{\s*\/if\s*\}\}/i;
  let changed = false;
  const output = text.replace(rx, (_full, cond: string, body: string) => {
    changed = true;
    const elseSplit = body.split(/\{\{\s*else\s*\}\}/i);
    const truthy = evalIfCondition(cond, vars);
    return truthy ? (elseSplit[0] ?? '') : (elseSplit[1] ?? '');
  });
  return { output, changed };
}

/**
 * Safely interpolates `{{var:key}}`, `{{var:key|fallback}}`, and bounded
 * `{{if var:key}}...{{else}}...{{/if}}` expressions against branch variables.
 */
export function interpolateTackRoomTemplate(
  template: string,
  vars: Record<string, string> | undefined,
  extra?: { char?: string; user?: string; value?: string; tag?: string }
): string {
  if (!template || template.indexOf('{{') === -1) return template;
  const safeVars = vars ?? {};
  let out = template;

  for (let depth = 0; depth < MAX_TEMPLATE_DEPTH; depth++) {
    const res = resolveConditionalsOnce(out, safeVars);
    out = res.output;
    if (!res.changed) break;
  }

  out = out.replace(/\{\{\s*var:([a-zA-Z0-9._-]{1,48})(?:\|([^{}]{0,80}))?\s*\}\}/gi, (_m, k: string, fb?: string) => {
    if (!isValidVarKey(k)) return '';
    const v = safeVars[k];
    if (v !== undefined && v !== '') return v;
    return fb ?? '';
  });

  if (extra) {
    if (extra.value !== undefined) {
      out = out.replace(/\{\{\s*value\s*\}\}/gi, extra.value);
    }
    if (extra.tag !== undefined) {
      out = out.replace(/\{\{\s*tag\s*\}\}/gi, extra.tag);
    }
    if (extra.char !== undefined) {
      out = out.replace(/\{\{\s*char\s*\}\}/gi, extra.char);
    }
    if (extra.user !== undefined) {
      out = out.replace(/\{\{\s*user\s*\}\}/gi, extra.user);
    }
  }
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

export const EXPERIENCE_PACK_FORMAT = 'stable-experience-pack' as const;
export const EXPERIENCE_PACK_VERSION = 1;

export interface ExperiencePackEnvelope {
  format: typeof EXPERIENCE_PACK_FORMAT;
  version: typeof EXPERIENCE_PACK_VERSION;
  exportedAt: string;
  module: Record<string, unknown>;
}

export function isExperiencePackJson(raw: unknown): raw is ExperiencePackEnvelope {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.format === EXPERIENCE_PACK_FORMAT &&
    obj.version === EXPERIENCE_PACK_VERSION &&
    Boolean(obj.module) &&
    typeof obj.module === 'object' &&
    !Array.isArray(obj.module)
  );
}
