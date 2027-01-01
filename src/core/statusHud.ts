/**
 * First-party blank-first Status HUD core engine.
 *
 * Philosophy:
 * - Zero fake starter state: every enabled vital, slot, list, and effect starts
 *   unset (`null` / empty) until the story establishes it or the user edits it.
 * - Zero provider tool-schema overhead: uses a compact, stream-hidden in-house
 *   tag (`<status .../>`) that only instructs the model about currently enabled
 *   fields.
 * - Per-branch isolation: live values live in `thread.chatVariables` under `sh_`
 *   keys and preserve explicit empty values so clearing items never snaps back.
 */
import { stripPrototypeKeys } from './coreUtils';
import { formatDeltaMarker, parseTagAttributes } from './tackRoomBlocks';
import type { TackRoomHudTone } from './tackRoom';

export type StatusHudPlacement = 'bar' | 'drawer' | 'both';
export type StatusHudSkin = 'adaptive' | 'brass' | 'arcane' | 'mono';
export type StatusHudPresetId =
  | 'fantasy-rpg'
  | 'arcane-caster'
  | 'minimal-vitals'
  | 'survival'
  | 'blank-slate'
  | 'custom';

export type StatusHudVitalKey = 'hp' | 'mp' | 'stamina' | 'shield';
export type StatusHudCustomFieldType =
  | 'bar'
  | 'counter'
  | 'text'
  | 'toggle'
  | 'list'
  | 'attributes';

export interface StatusHudVitalConfig {
  enabled: boolean;
  label: string;
  defaultMax: number;
  showBar: boolean;
  tone: TackRoomHudTone;
}

export interface StatusHudMoneyConfig {
  enabled: boolean;
  label: string;
  symbol: string;
  position: 'prefix' | 'suffix';
}

export interface StatusHudInventoryConfig {
  enabled: boolean;
  label: string;
  showQuantity: boolean;
  maxSlots: number;
}

export interface StatusHudGearConfig {
  enabled: boolean;
  label: string;
  slots: string[];
}

export interface StatusHudConditionsConfig {
  enabled: boolean;
  label: string;
  showDuration: boolean;
  autoTickDown: boolean;
}

export interface StatusHudCustomField {
  id: string;
  key: string;
  label: string;
  type: StatusHudCustomFieldType;
  unit?: string;
  defaultMax?: number;
  tone?: TackRoomHudTone;
  enabled: boolean;
}

export interface StatusHudConfig {
  presetId: StatusHudPresetId;
  placement: StatusHudPlacement;
  skin: StatusHudSkin;
  showHeaderButton: boolean;
  showInZenMode: boolean;
  showEditControls: boolean;
  compactMode: boolean;
  injectPromptHint: boolean;
  showInlineDeltas: boolean;
  customTag: string;
  customPromptHint: string;
  vitals: Record<StatusHudVitalKey, StatusHudVitalConfig>;
  money: StatusHudMoneyConfig;
  inventory: StatusHudInventoryConfig;
  equippedGear: StatusHudGearConfig;
  conditions: StatusHudConditionsConfig;
  customFields: StatusHudCustomField[];
}

export interface StatusHudInventoryItem {
  name: string;
  qty: number;
}

export type StatusHudConditionKind = 'buff' | 'debuff' | 'neutral';

export interface StatusHudCondition {
  name: string;
  kind: StatusHudConditionKind;
  turns?: number;
  note?: string;
}

export interface StatusHudAttributeEntry {
  key: string;
  value: string;
}

export const STATUS_HUD_VAR_PREFIX = 'sh_';
export const STATUS_HUD_CUSTOM_PREFIX = 'sh_c_';
export const DEFAULT_GEAR_SLOTS = ['Weapon', 'Armor', 'Accessory', 'Helm', 'Boots'];

export const MAX_STATUS_HUD_GEAR_SLOTS = 48;
export const MAX_STATUS_HUD_CUSTOM_FIELDS = 64;
export const MAX_STATUS_HUD_SLOT_NAME_CHARS = 48;
export const MAX_STATUS_HUD_FIELD_KEY_CHARS = 48;
export const MAX_STATUS_HUD_FIELD_LABEL_CHARS = 48;
export const MAX_STATUS_HUD_ITEM_NAME_CHARS = 96;
export const MAX_STATUS_HUD_GEAR_VALUE_CHARS = 96;
export const MAX_STATUS_HUD_CONDITION_NAME_CHARS = 64;
export const MAX_STATUS_HUD_CONDITION_NOTE_CHARS = 240;
export const MAX_STATUS_HUD_ATTR_KEY_CHARS = 48;
export const MAX_STATUS_HUD_ATTR_VALUE_CHARS = 96;
export const MAX_STATUS_HUD_INVENTORY_ITEMS = 500;
export const MAX_STATUS_HUD_CONDITIONS = 128;
export const MAX_STATUS_HUD_ATTRIBUTES = 128;
export const MAX_STATUS_HUD_PROMPT_HINT_CHARS = 8000;

const VALID_TONES = new Set<TackRoomHudTone>(['accent', 'emerald', 'amber', 'danger', 'indigo']);
const VALID_PLACEMENTS = new Set<StatusHudPlacement>(['bar', 'drawer', 'both']);
const VALID_SKINS = new Set<StatusHudSkin>(['adaptive', 'brass', 'arcane', 'mono']);
const VALID_CUSTOM_TYPES = new Set<StatusHudCustomFieldType>([
  'bar',
  'counter',
  'text',
  'toggle',
  'list',
  'attributes',
]);
const CUSTOM_TAG_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/;
const FIELD_KEY_RE = new RegExp(`^[a-z][a-z0-9_]{0,${MAX_STATUS_HUD_FIELD_KEY_CHARS - 1}}$`);

export const DEFAULT_STATUS_HUD_CONFIG: StatusHudConfig = {
  presetId: 'fantasy-rpg',
  placement: 'both',
  skin: 'adaptive',
  showHeaderButton: true,
  showInZenMode: true,
  showEditControls: true,
  compactMode: false,
  injectPromptHint: true,
  showInlineDeltas: true,
  customTag: 'status',
  customPromptHint: '',
  vitals: {
    hp: { enabled: true, label: 'HP', defaultMax: 100, showBar: true, tone: 'emerald' },
    mp: { enabled: true, label: 'Mana', defaultMax: 100, showBar: true, tone: 'indigo' },
    stamina: { enabled: true, label: 'Stamina', defaultMax: 100, showBar: true, tone: 'amber' },
    shield: { enabled: false, label: 'Shield', defaultMax: 50, showBar: true, tone: 'accent' },
  },
  money: { enabled: true, label: 'Money', symbol: 'g', position: 'suffix' },
  inventory: { enabled: true, label: 'Inventory', showQuantity: true, maxSlots: 0 },
  equippedGear: { enabled: true, label: 'Equipped', slots: [...DEFAULT_GEAR_SLOTS] },
  conditions: { enabled: true, label: 'Effects', showDuration: true, autoTickDown: false },
  customFields: [],
};

export interface StatusHudPresetDef {
  id: Exclude<StatusHudPresetId, 'custom'>;
  label: string;
  description: string;
  apply: (curr: StatusHudConfig) => Partial<StatusHudConfig>;
}

/**
 * Blank-first presets toggle WHICH fields are active without ever pre-filling
 * fake numbers, items, money, or conditions.
 */
export const STATUS_HUD_PRESETS: Record<Exclude<StatusHudPresetId, 'custom'>, StatusHudPresetDef> = {
  'fantasy-rpg': {
    id: 'fantasy-rpg',
    label: 'Fantasy RPG',
    description: 'HP, Mana, Stamina, Money, Inventory, Equipped Gear, Effects',
    apply: (c) => ({
      vitals: {
        hp: { ...c.vitals.hp, enabled: true, label: 'HP' },
        mp: { ...c.vitals.mp, enabled: true, label: 'Mana' },
        stamina: { ...c.vitals.stamina, enabled: true, label: 'Stamina' },
        shield: { ...c.vitals.shield, enabled: false, label: 'Shield' },
      },
      money: { ...c.money, enabled: true, label: 'Gold', symbol: 'g', position: 'suffix' },
      inventory: { ...c.inventory, enabled: true },
      equippedGear: { ...c.equippedGear, enabled: true },
      conditions: { ...c.conditions, enabled: true },
    }),
  },
  'arcane-caster': {
    id: 'arcane-caster',
    label: 'Arcane Caster',
    description: 'HP, Mana, Ward Shield, Effects, Inventory',
    apply: (c) => ({
      vitals: {
        hp: { ...c.vitals.hp, enabled: true, label: 'HP' },
        mp: { ...c.vitals.mp, enabled: true, label: 'Mana' },
        stamina: { ...c.vitals.stamina, enabled: false },
        shield: { ...c.vitals.shield, enabled: true, label: 'Ward' },
      },
      money: { ...c.money, enabled: false },
      inventory: { ...c.inventory, enabled: true },
      equippedGear: { ...c.equippedGear, enabled: true },
      conditions: { ...c.conditions, enabled: true },
    }),
  },
  'minimal-vitals': {
    id: 'minimal-vitals',
    label: 'Minimal',
    description: 'Only HP, Money, and Inventory — ultra-lean prompt cost',
    apply: (c) => ({
      vitals: {
        hp: { ...c.vitals.hp, enabled: true },
        mp: { ...c.vitals.mp, enabled: false },
        stamina: { ...c.vitals.stamina, enabled: false },
        shield: { ...c.vitals.shield, enabled: false },
      },
      money: { ...c.money, enabled: true },
      inventory: { ...c.inventory, enabled: true },
      equippedGear: { ...c.equippedGear, enabled: false },
      conditions: { ...c.conditions, enabled: false },
    }),
  },
  survival: {
    id: 'survival',
    label: 'Survival',
    description: 'HP, Stamina, Shield, Effects, Inventory, Gear',
    apply: (c) => ({
      vitals: {
        hp: { ...c.vitals.hp, enabled: true },
        mp: { ...c.vitals.mp, enabled: false },
        stamina: { ...c.vitals.stamina, enabled: true },
        shield: { ...c.vitals.shield, enabled: true, label: 'Armor' },
      },
      money: { ...c.money, enabled: false },
      inventory: { ...c.inventory, enabled: true },
      equippedGear: { ...c.equippedGear, enabled: true },
      conditions: { ...c.conditions, enabled: true },
    }),
  },
  'blank-slate': {
    id: 'blank-slate',
    label: 'Blank Slate',
    description: 'Disable built-ins so you only show custom trackers',
    apply: (c) => ({
      vitals: {
        hp: { ...c.vitals.hp, enabled: false },
        mp: { ...c.vitals.mp, enabled: false },
        stamina: { ...c.vitals.stamina, enabled: false },
        shield: { ...c.vitals.shield, enabled: false },
      },
      money: { ...c.money, enabled: false },
      inventory: { ...c.inventory, enabled: false },
      equippedGear: { ...c.equippedGear, enabled: false },
      conditions: { ...c.conditions, enabled: false },
    }),
  },
};

function safeStr(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, maxLen);
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function safeTone(val: unknown, fallback: TackRoomHudTone): TackRoomHudTone {
  return typeof val === 'string' && VALID_TONES.has(val as TackRoomHudTone)
    ? (val as TackRoomHudTone)
    : fallback;
}

function sanitizeVital(raw: unknown, fallback: StatusHudVitalConfig): StatusHudVitalConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...fallback };
  const obj = stripPrototypeKeys(raw) as Record<string, unknown>;
  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : fallback.enabled,
    label: safeStr(obj.label, 24, fallback.label) || fallback.label,
    defaultMax: clampInt(obj.defaultMax, 1, 999999, fallback.defaultMax),
    showBar: typeof obj.showBar === 'boolean' ? obj.showBar : fallback.showBar,
    tone: safeTone(obj.tone, fallback.tone),
  };
}

export function sanitizeFieldKey(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, MAX_STATUS_HUD_FIELD_KEY_CHARS);
  if (!cleaned) return '';
  return /^[a-z]/.test(cleaned) ? cleaned : `f_${cleaned}`.slice(0, MAX_STATUS_HUD_FIELD_KEY_CHARS);
}

export function sanitizeStatusHudConfig(raw: unknown): StatusHudConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ...DEFAULT_STATUS_HUD_CONFIG,
      vitals: {
        hp: { ...DEFAULT_STATUS_HUD_CONFIG.vitals.hp },
        mp: { ...DEFAULT_STATUS_HUD_CONFIG.vitals.mp },
        stamina: { ...DEFAULT_STATUS_HUD_CONFIG.vitals.stamina },
        shield: { ...DEFAULT_STATUS_HUD_CONFIG.vitals.shield },
      },
      money: { ...DEFAULT_STATUS_HUD_CONFIG.money },
      inventory: { ...DEFAULT_STATUS_HUD_CONFIG.inventory },
      equippedGear: {
        ...DEFAULT_STATUS_HUD_CONFIG.equippedGear,
        slots: [...DEFAULT_STATUS_HUD_CONFIG.equippedGear.slots],
      },
      conditions: { ...DEFAULT_STATUS_HUD_CONFIG.conditions },
      customFields: [],
    };
  }
  const obj = stripPrototypeKeys(raw) as Record<string, unknown>;
  const vitalsObj =
    obj.vitals && typeof obj.vitals === 'object' && !Array.isArray(obj.vitals)
      ? (stripPrototypeKeys(obj.vitals) as Record<string, unknown>)
      : {};
  const moneyObj =
    obj.money && typeof obj.money === 'object' && !Array.isArray(obj.money)
      ? (stripPrototypeKeys(obj.money) as Record<string, unknown>)
      : {};
  const invObj =
    obj.inventory && typeof obj.inventory === 'object' && !Array.isArray(obj.inventory)
      ? (stripPrototypeKeys(obj.inventory) as Record<string, unknown>)
      : {};
  const gearObj =
    obj.equippedGear && typeof obj.equippedGear === 'object' && !Array.isArray(obj.equippedGear)
      ? (stripPrototypeKeys(obj.equippedGear) as Record<string, unknown>)
      : {};
  const condObj =
    obj.conditions && typeof obj.conditions === 'object' && !Array.isArray(obj.conditions)
      ? (stripPrototypeKeys(obj.conditions) as Record<string, unknown>)
      : {};

  const slotsRaw = Array.isArray(gearObj.slots) ? gearObj.slots : DEFAULT_GEAR_SLOTS;
  const slots: string[] = [];
  const seenSlots = new Set<string>();
  for (const s of slotsRaw) {
    if (typeof s !== 'string') continue;
    const clean = s.trim().slice(0, MAX_STATUS_HUD_SLOT_NAME_CHARS);
    const key = clean.toLowerCase();
    if (!clean || seenSlots.has(key)) continue;
    seenSlots.add(key);
    slots.push(clean);
    if (slots.length >= MAX_STATUS_HUD_GEAR_SLOTS) break;
  }

  const customFields: StatusHudCustomField[] = [];
  const seenCustom = new Set<string>();
  if (Array.isArray(obj.customFields)) {
    for (let i = 0; i < obj.customFields.length && customFields.length < MAX_STATUS_HUD_CUSTOM_FIELDS; i++) {
      const entry = obj.customFields[i];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const rec = stripPrototypeKeys(entry) as Record<string, unknown>;
      const label = safeStr(rec.label, MAX_STATUS_HUD_FIELD_LABEL_CHARS);
      const rawKey = typeof rec.key === 'string' ? sanitizeFieldKey(rec.key) : sanitizeFieldKey(label);
      if (!label || !rawKey || !FIELD_KEY_RE.test(rawKey) || seenCustom.has(rawKey)) continue;
      seenCustom.add(rawKey);
      const type: StatusHudCustomFieldType =
        typeof rec.type === 'string' && VALID_CUSTOM_TYPES.has(rec.type as StatusHudCustomFieldType)
          ? (rec.type as StatusHudCustomFieldType)
          : 'counter';
      const id = safeStr(rec.id, 36) || `cf-${rawKey}`;
      const unit = safeStr(rec.unit, 8);
      const defaultMax =
        type === 'bar' ? clampInt(rec.defaultMax, 1, 999999, 100) : undefined;
      customFields.push({
        id,
        key: rawKey,
        label,
        type,
        ...(unit ? { unit } : {}),
        ...(defaultMax !== undefined ? { defaultMax } : {}),
        tone: safeTone(rec.tone, 'accent'),
        enabled: rec.enabled !== false,
      });
    }
  }

  const rawTag = safeStr(obj.customTag, 32, DEFAULT_STATUS_HUD_CONFIG.customTag);
  const customTag = CUSTOM_TAG_RE.test(rawTag) ? rawTag : DEFAULT_STATUS_HUD_CONFIG.customTag;
  const rawPreset = typeof obj.presetId === 'string' ? obj.presetId : DEFAULT_STATUS_HUD_CONFIG.presetId;
  const presetId: StatusHudPresetId =
    rawPreset === 'fantasy-rpg' ||
    rawPreset === 'arcane-caster' ||
    rawPreset === 'minimal-vitals' ||
    rawPreset === 'survival' ||
    rawPreset === 'blank-slate' ||
    rawPreset === 'custom'
      ? rawPreset
      : 'custom';

  return {
    presetId,
    placement:
      typeof obj.placement === 'string' && VALID_PLACEMENTS.has(obj.placement as StatusHudPlacement)
        ? (obj.placement as StatusHudPlacement)
        : DEFAULT_STATUS_HUD_CONFIG.placement,
    skin:
      typeof obj.skin === 'string' && VALID_SKINS.has(obj.skin as StatusHudSkin)
        ? (obj.skin as StatusHudSkin)
        : DEFAULT_STATUS_HUD_CONFIG.skin,
    showHeaderButton: obj.showHeaderButton !== false,
    showInZenMode: obj.showInZenMode !== false,
    showEditControls: obj.showEditControls !== false,
    compactMode: Boolean(obj.compactMode),
    injectPromptHint: obj.injectPromptHint !== false,
    showInlineDeltas: obj.showInlineDeltas !== false,
    customTag,
    customPromptHint: safeStr(obj.customPromptHint, MAX_STATUS_HUD_PROMPT_HINT_CHARS, ''),
    vitals: {
      hp: sanitizeVital(vitalsObj.hp, DEFAULT_STATUS_HUD_CONFIG.vitals.hp),
      mp: sanitizeVital(vitalsObj.mp, DEFAULT_STATUS_HUD_CONFIG.vitals.mp),
      stamina: sanitizeVital(vitalsObj.stamina, DEFAULT_STATUS_HUD_CONFIG.vitals.stamina),
      shield: sanitizeVital(vitalsObj.shield, DEFAULT_STATUS_HUD_CONFIG.vitals.shield),
    },
    money: {
      enabled:
        typeof moneyObj.enabled === 'boolean'
          ? moneyObj.enabled
          : DEFAULT_STATUS_HUD_CONFIG.money.enabled,
      label: safeStr(moneyObj.label, 24, DEFAULT_STATUS_HUD_CONFIG.money.label) || 'Money',
      symbol: safeStr(moneyObj.symbol, 6, DEFAULT_STATUS_HUD_CONFIG.money.symbol),
      position: moneyObj.position === 'prefix' ? 'prefix' : 'suffix',
    },
    inventory: {
      enabled:
        typeof invObj.enabled === 'boolean'
          ? invObj.enabled
          : DEFAULT_STATUS_HUD_CONFIG.inventory.enabled,
      label: safeStr(invObj.label, 24, DEFAULT_STATUS_HUD_CONFIG.inventory.label) || 'Inventory',
      showQuantity: invObj.showQuantity !== false,
      maxSlots: clampInt(invObj.maxSlots, 0, 200, 0),
    },
    equippedGear: {
      enabled:
        typeof gearObj.enabled === 'boolean'
          ? gearObj.enabled
          : DEFAULT_STATUS_HUD_CONFIG.equippedGear.enabled,
      label: safeStr(gearObj.label, 24, DEFAULT_STATUS_HUD_CONFIG.equippedGear.label) || 'Equipped',
      slots: slots.length > 0 ? slots : [...DEFAULT_GEAR_SLOTS],
    },
    conditions: {
      enabled:
        typeof condObj.enabled === 'boolean'
          ? condObj.enabled
          : DEFAULT_STATUS_HUD_CONFIG.conditions.enabled,
      label: safeStr(condObj.label, 24, DEFAULT_STATUS_HUD_CONFIG.conditions.label) || 'Effects',
      showDuration: condObj.showDuration !== false,
      autoTickDown: Boolean(condObj.autoTickDown),
    },
    customFields,
  };
}

// ---------------------------------------------------------------------------
// Per-branch live state parsers & serializers (strictly blank-first)
// ---------------------------------------------------------------------------

export function getVitalVarKeys(key: StatusHudVitalKey | string): { valKey: string; maxKey: string } {
  const base =
    key === 'hp' || key === 'mp' || key === 'stamina' || key === 'shield'
      ? `${STATUS_HUD_VAR_PREFIX}${key}`
      : `${STATUS_HUD_CUSTOM_PREFIX}${key}`;
  return { valKey: base, maxKey: `${base}_max` };
}

export function getMoneyVarKey(): string {
  return `${STATUS_HUD_VAR_PREFIX}money`;
}

export function getInventoryVarKey(): string {
  return `${STATUS_HUD_VAR_PREFIX}inv`;
}

export function getGearVarKey(): string {
  return `${STATUS_HUD_VAR_PREFIX}gear`;
}

export function getConditionsVarKey(): string {
  return `${STATUS_HUD_VAR_PREFIX}cond`;
}

export function getCustomVarKey(fieldKey: string): string {
  return `${STATUS_HUD_CUSTOM_PREFIX}${fieldKey}`;
}

export function readVitalState(
  vars: Record<string, string> | undefined,
  key: StatusHudVitalKey | string
): { value: number | null; max: number | null } {
  const { valKey, maxKey } = getVitalVarKeys(key);
  const rawVal = vars?.[valKey];
  const rawMax = vars?.[maxKey];
  const parsedVal = rawVal !== undefined && rawVal.trim() !== '' ? Number.parseFloat(rawVal) : NaN;
  const parsedMax = rawMax !== undefined && rawMax.trim() !== '' ? Number.parseFloat(rawMax) : NaN;
  return {
    value: Number.isFinite(parsedVal) ? parsedVal : null,
    max: Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : null,
  };
}

export function formatMoneyDisplay(
  rawValue: string | undefined,
  moneyCfg: StatusHudMoneyConfig
): string {
  if (rawValue === undefined || rawValue.trim() === '') return '—';
  const num = Number.parseFloat(rawValue);
  const formatted = Number.isFinite(num)
    ? Math.round(num * 100) / 100 === Math.round(num)
      ? Math.round(num).toLocaleString()
      : num.toLocaleString(undefined, { maximumFractionDigits: 2 })
    : rawValue.trim();
  if (!moneyCfg.symbol) return formatted;
  return moneyCfg.position === 'prefix'
    ? `${moneyCfg.symbol}${formatted}`
    : `${formatted} ${moneyCfg.symbol}`;
}

export function parseInventoryItems(raw: string | undefined): StatusHudInventoryItem[] {
  if (!raw || !raw.trim()) return [];
  const parts = raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: StatusHudInventoryItem[] = [];
  for (const part of parts) {
    const qtyMatch = part.match(/^(.*?)\s+[x×](\d{1,5})$/i);
    if (qtyMatch && qtyMatch[1].trim()) {
      out.push({
        name: qtyMatch[1].trim().slice(0, MAX_STATUS_HUD_ITEM_NAME_CHARS),
        qty: Math.max(1, Number.parseInt(qtyMatch[2], 10)),
      });
    } else {
      const leadMatch = part.match(/^(\d{1,5})x?\s+(.+)$/i);
      if (leadMatch && leadMatch[2].trim()) {
        out.push({
          name: leadMatch[2].trim().slice(0, MAX_STATUS_HUD_ITEM_NAME_CHARS),
          qty: Math.max(1, Number.parseInt(leadMatch[1], 10)),
        });
      } else {
        out.push({ name: part.slice(0, MAX_STATUS_HUD_ITEM_NAME_CHARS), qty: 1 });
      }
    }
    if (out.length >= MAX_STATUS_HUD_INVENTORY_ITEMS) break;
  }
  return out;
}

export function serializeInventoryItems(items: StatusHudInventoryItem[]): string {
  return items
    .map((it) => {
      const name = it.name.trim().slice(0, MAX_STATUS_HUD_ITEM_NAME_CHARS);
      if (!name) return '';
      const qty = Math.max(1, Math.round(it.qty || 1));
      return qty > 1 ? `${name} x${qty}` : name;
    })
    .filter(Boolean)
    .join('\n');
}

export function applyInventoryDiff(
  currentRaw: string | undefined,
  diffRaw: string
): string {
  if (diffRaw.trim().toLowerCase() === 'clear') return '';
  const items = parseInventoryItems(currentRaw);
  const findIdx = (name: string) =>
    items.findIndex((it) => it.name.toLowerCase() === name.toLowerCase());

  const tokens = diffRaw
    .split(/(?:\s*\/\s*(?=[+-])|,|\n)/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const tok of tokens) {
    if (tok.startsWith('-')) {
      const body = tok.slice(1).trim();
      const parsed = parseInventoryItems(body)[0];
      if (!parsed) continue;
      const idx = findIdx(parsed.name);
      if (idx === -1) continue;
      const nextQty = items[idx].qty - parsed.qty;
      if (nextQty <= 0) items.splice(idx, 1);
      else items[idx] = { ...items[idx], qty: nextQty };
    } else {
      const body = tok.startsWith('+') ? tok.slice(1).trim() : tok;
      const parsed = parseInventoryItems(body)[0];
      if (!parsed) continue;
      const idx = findIdx(parsed.name);
      if (idx === -1) {
        items.push(parsed);
      } else {
        items[idx] = { ...items[idx], qty: items[idx].qty + parsed.qty };
      }
    }
  }
  return serializeInventoryItems(items);
}

export function parseEquippedGear(raw: string | undefined): Record<string, string> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const cleaned = stripPrototypeKeys(parsed) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(cleaned)) {
      if (typeof v === 'string' && v.trim()) {
        out[k.trim().slice(0, MAX_STATUS_HUD_SLOT_NAME_CHARS)] = v
          .trim()
          .slice(0, MAX_STATUS_HUD_GEAR_VALUE_CHARS);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function serializeEquippedGear(gear: Record<string, string>): string {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(gear)) {
    const ck = k.trim().slice(0, MAX_STATUS_HUD_SLOT_NAME_CHARS);
    const cv = v.trim().slice(0, MAX_STATUS_HUD_GEAR_VALUE_CHARS);
    if (ck && cv) out[ck] = cv;
  }
  return Object.keys(out).length > 0 ? JSON.stringify(out) : '';
}

export function parseConditions(raw: string | undefined): StatusHudCondition[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: StatusHudCondition[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rec = stripPrototypeKeys(item) as Record<string, unknown>;
      const name = safeStr(rec.name, MAX_STATUS_HUD_CONDITION_NAME_CHARS);
      if (!name) continue;
      const kind: StatusHudConditionKind =
        rec.kind === 'buff' || rec.kind === 'debuff' ? rec.kind : 'neutral';
      const turns =
        typeof rec.turns === 'number' && Number.isFinite(rec.turns) && rec.turns > 0
          ? Math.min(999, Math.round(rec.turns))
          : undefined;
      const note = safeStr(rec.note, MAX_STATUS_HUD_CONDITION_NOTE_CHARS);
      out.push({
        name,
        kind,
        ...(turns !== undefined ? { turns } : {}),
        ...(note ? { note } : {}),
      });
      if (out.length >= MAX_STATUS_HUD_CONDITIONS) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function serializeConditions(conditions: StatusHudCondition[]): string {
  const clean = conditions
    .filter((c) => Boolean(c.name.trim()))
    .map((c) => ({
      name: c.name.trim().slice(0, MAX_STATUS_HUD_CONDITION_NAME_CHARS),
      kind: c.kind === 'buff' || c.kind === 'debuff' ? c.kind : 'neutral',
      ...(c.turns !== undefined && c.turns > 0 ? { turns: Math.min(999, Math.round(c.turns)) } : {}),
      ...(c.note?.trim() ? { note: c.note.trim().slice(0, MAX_STATUS_HUD_CONDITION_NOTE_CHARS) } : {}),
    }));
  return clean.length > 0 ? JSON.stringify(clean) : '';
}

export function tickConditionDurations(
  vars: Record<string, string> | undefined
): { changed: boolean; nextValue: string; expired: string[] } {
  const current = parseConditions(vars?.[getConditionsVarKey()]);
  if (current.length === 0) return { changed: false, nextValue: '', expired: [] };
  const expired: string[] = [];
  const next: StatusHudCondition[] = [];
  let changed = false;
  for (const c of current) {
    if (c.turns === undefined) {
      next.push(c);
      continue;
    }
    changed = true;
    const remaining = c.turns - 1;
    if (remaining <= 0) {
      expired.push(c.name);
    } else {
      next.push({ ...c, turns: remaining });
    }
  }
  return { changed, nextValue: serializeConditions(next), expired };
}

export function parseAttributes(raw: string | undefined): StatusHudAttributeEntry[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(/[\n,;]+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.search(/[:=]/);
      if (idx === -1) return { key: line.slice(0, MAX_STATUS_HUD_ATTR_KEY_CHARS), value: '' };
      return {
        key: line.slice(0, idx).trim().slice(0, MAX_STATUS_HUD_ATTR_KEY_CHARS),
        value: line.slice(idx + 1).trim().slice(0, MAX_STATUS_HUD_ATTR_VALUE_CHARS),
      };
    })
    .filter((entry) => Boolean(entry.key))
    .slice(0, MAX_STATUS_HUD_ATTRIBUTES);
}

export function serializeAttributes(entries: StatusHudAttributeEntry[]): string {
  return entries
    .filter((e) => Boolean(e.key.trim()))
    .map((e) => (e.value.trim() ? `${e.key.trim()}=${e.value.trim()}` : e.key.trim()))
    .join('\n');
}

export function applyAttributesDiff(currentRaw: string | undefined, diffRaw: string): string {
  const list = parseAttributes(currentRaw);
  const tokens = diffRaw
    .split(/(?:\s*\/\s*|,|\n)/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const tok of tokens) {
    if (tok.startsWith('-') && !tok.includes('=')) {
      const target = tok.slice(1).trim().toLowerCase();
      const idx = list.findIndex((e) => e.key.toLowerCase() === target);
      if (idx !== -1) list.splice(idx, 1);
      continue;
    }
    const eqIdx = tok.search(/[:=]/);
    if (eqIdx === -1) continue;
    const k = tok.slice(0, eqIdx).trim().slice(0, MAX_STATUS_HUD_ATTR_KEY_CHARS);
    const vRaw = tok.slice(eqIdx + 1).trim().slice(0, MAX_STATUS_HUD_ATTR_VALUE_CHARS);
    if (!k) continue;
    const idx = list.findIndex((e) => e.key.toLowerCase() === k.toLowerCase());
    if (/^[+-]\d+(?:\.\d+)?$/.test(vRaw) && idx !== -1) {
      const curr = Number.parseFloat(list[idx].value);
      const delta = Number.parseFloat(vRaw);
      const next = Number.isFinite(curr) ? String(curr + delta) : vRaw.replace(/^\+/, '');
      list[idx] = { key: list[idx].key, value: next };
    } else if (idx !== -1) {
      list[idx] = { key: list[idx].key, value: vRaw };
    } else {
      list.push({ key: k, value: vRaw.replace(/^\+/, '') });
    }
  }
  return serializeAttributes(list);
}

// ---------------------------------------------------------------------------
// Stream-safe hiding + in-house tool tag parsing
// ---------------------------------------------------------------------------

/**
 * Checks whether the tail of a streaming message ends inside an incomplete
 * `<status...` tag (outside fenced code blocks and `<think>`). When found,
 * returns the safe truncation index so raw tag markup never flashes mid-stream.
 */
export function scanStreamForPartialStatusTag(
  text: string,
  tagName = 'status'
): number | null {
  if (!text) return null;
  const cleanTag = CUSTOM_TAG_RE.test(tagName) ? tagName.toLowerCase() : 'status';
  const lastLt = text.lastIndexOf('<');
  if (lastLt === -1) return null;
  const tail = text.slice(lastLt);
  if (tail.includes('>')) return null;

  // Ensure we aren't inside a fenced code block
  const before = text.slice(0, lastLt);
  const fenceCount = (before.match(/```/g) ?? []).length;
  if (fenceCount % 2 === 1) return null;

  const lowerTail = tail.toLowerCase();
  const openPrefix = `<${cleanTag}`;
  const closePrefix = `</${cleanTag}`;
  if (
    openPrefix.startsWith(lowerTail) ||
    (lowerTail.startsWith(openPrefix) &&
      (lowerTail.length === openPrefix.length || /[\s=/]/.test(lowerTail[openPrefix.length]))) ||
    closePrefix.startsWith(lowerTail) ||
    lowerTail.startsWith(closePrefix)
  ) {
    return lastLt;
  }
  return null;
}

function parseNumericToken(raw: string): { isDelta: boolean; num: number } | null {
  const clean = raw.trim();
  if (!clean) return null;
  if (/^[+-]\d+(?:\.\d+)?$/.test(clean)) {
    const n = Number.parseFloat(clean);
    return Number.isFinite(n) ? { isDelta: true, num: n } : null;
  }
  if (/^\d+(?:\.\d+)?$/.test(clean)) {
    const n = Number.parseFloat(clean);
    return Number.isFinite(n) ? { isDelta: false, num: n } : null;
  }
  return null;
}

function parseConditionOp(
  raw: string,
  defaultKind: StatusHudConditionKind,
  list: StatusHudCondition[]
): string | null {
  const tokens = raw
    .split(/(?:\s*\/\s*(?=[+-])|,|\n)/)
    .map((s) => s.trim())
    .filter(Boolean);
  let lastLabel: string | null = null;
  for (const tok of tokens) {
    if (tok.startsWith('-')) {
      const name = tok.slice(1).trim().toLowerCase();
      const idx = list.findIndex((c) => c.name.toLowerCase() === name);
      if (idx !== -1) {
        lastLabel = `-${list[idx].name}`;
        list.splice(idx, 1);
      }
      continue;
    }
    const clean = tok.startsWith('+') ? tok.slice(1).trim() : tok;
    const noteMatch = clean.match(/\(([^)]+)\)\s*$/);
    const parenText = noteMatch ? noteMatch[1].trim() : '';
    const parenTurnsMatch = parenText.match(/^(\d{1,3})\s*(?:t|turns?)?$/i);
    const note =
      noteMatch && !parenTurnsMatch ? parenText.slice(0, MAX_STATUS_HUD_CONDITION_NOTE_CHARS) : undefined;
    const withoutNote = noteMatch ? clean.slice(0, noteMatch.index).trim() : clean;
    const durMatch = withoutNote.match(/^(.*?):(\d{1,3})$/);
    const name = (durMatch ? durMatch[1] : withoutNote).trim().slice(0, MAX_STATUS_HUD_CONDITION_NAME_CHARS);
    const turnsRaw = durMatch
      ? Number.parseInt(durMatch[2], 10)
      : parenTurnsMatch
        ? Number.parseInt(parenTurnsMatch[1], 10)
        : undefined;
    const turns = turnsRaw !== undefined ? Math.max(1, turnsRaw) : undefined;
    if (!name) continue;
    const idx = list.findIndex((c) => c.name.toLowerCase() === name.toLowerCase());
    const entry: StatusHudCondition = {
      name,
      kind: defaultKind,
      ...(turns !== undefined ? { turns } : {}),
      ...(note ? { note } : {}),
    };
    if (idx !== -1) list[idx] = entry;
    else list.push(entry);
    lastLabel = `+${name}${turns ? ` (${turns}t)` : ''}`;
  }
  return lastLabel;
}

export interface StatusHudTagApplyResult {
  cleanedText: string;
  variablePatch: Record<string, string>;
  capturedCount: number;
}

/**
 * Captures `<status .../>` (and paired `<status>...</status>`) in-house tool
 * tags outside fenced code blocks, updating only enabled trackers.
 */
export function applyStatusHudTags(
  rawText: string,
  config: StatusHudConfig,
  currentVariables?: Record<string, string>
): StatusHudTagApplyResult {
  if (!rawText || rawText.indexOf('<') === -1) {
    return { cleanedText: rawText, variablePatch: {}, capturedCount: 0 };
  }
  const tagName = CUSTOM_TAG_RE.test(config.customTag) ? config.customTag : 'status';
  const rx = new RegExp(
    `<${tagName}(?:\\s+([^>]*?))?\\s*(?:/>|>(?:([\\s\\S]*?)</${tagName}>)?)`,
    'gi'
  );

  const working: Record<string, string> = { ...(currentVariables ?? {}) };
  const variablePatch: Record<string, string> = {};
  let capturedCount = 0;

  const setVar = (k: string, v: string) => {
    working[k] = v;
    variablePatch[k] = v;
  };

  const parts = rawText.split(/(```[\s\S]*?```)/g);
  for (let p = 0; p < parts.length; p += 2) {
    let chunk = parts[p];
    if (!chunk || chunk.indexOf('<') === -1) continue;
    rx.lastIndex = 0;
    chunk = chunk.replace(rx, (_full, attrRaw: string | undefined, innerRaw: string | undefined) => {
      const attrs = parseTagAttributes(`${attrRaw ?? ''} ${innerRaw ? '' : ''}`.trim());
      if (innerRaw && Object.keys(attrs).length === 0) {
        // Allow simple key=value lines inside paired tag
        const innerLines = innerRaw.split(/[\n;]+/);
        for (const ln of innerLines) {
          const parsed = parseTagAttributes(ln);
          Object.assign(attrs, parsed);
        }
      }
      if (Object.keys(attrs).length === 0) return '';

      capturedCount++;
      const deltas: Array<{ label: string; value: string; tone: TackRoomHudTone }> = [];

      const applyVital = (vKey: StatusHudVitalKey, rawVal: string | undefined, rawMax: string | undefined) => {
        const vCfg = config.vitals[vKey];
        if (!vCfg.enabled) return;
        const { valKey, maxKey } = getVitalVarKeys(vKey);
        const state = readVitalState(working, vKey);

        if (rawMax !== undefined) {
          const parsedMax = parseNumericToken(rawMax);
          if (parsedMax && !parsedMax.isDelta && parsedMax.num > 0) {
            setVar(maxKey, String(Math.round(parsedMax.num)));
          }
        }
        if (rawVal === undefined) return;
        const cleanVal = rawVal.trim();
        if (cleanVal.toLowerCase() === 'clear') {
          setVar(valKey, '');
          setVar(maxKey, '');
          return;
        }
        // Support "64/100" shorthand
        const slashMatch = cleanVal.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
        if (slashMatch) {
          const v = Math.max(0, Math.round(Number.parseFloat(slashMatch[1])));
          const m = Math.max(1, Math.round(Number.parseFloat(slashMatch[2])));
          setVar(valKey, String(v));
          setVar(maxKey, String(m));
          deltas.push({ label: vCfg.label, value: `${v}/${m}`, tone: vCfg.tone });
          return;
        }
        const parsed = parseNumericToken(cleanVal);
        if (!parsed) return;
        const maxVal = readVitalState(working, vKey).max;
        if (parsed.isDelta) {
          const base = state.value ?? maxVal ?? vCfg.defaultMax;
          const next = Math.max(0, maxVal ? Math.min(maxVal, Math.round(base + parsed.num)) : Math.round(base + parsed.num));
          setVar(valKey, String(next));
          deltas.push({
            label: vCfg.label,
            value: parsed.num > 0 ? `+${Math.round(parsed.num)}` : String(Math.round(parsed.num)),
            tone: parsed.num < 0 ? 'danger' : vCfg.tone,
          });
        } else {
          const next = Math.max(0, maxVal ? Math.min(maxVal, Math.round(parsed.num)) : Math.round(parsed.num));
          setVar(valKey, String(next));
          deltas.push({ label: vCfg.label, value: maxVal ? `${next}/${maxVal}` : String(next), tone: vCfg.tone });
        }
      };

      applyVital('hp', attrs.hp, attrs.hp_max);
      applyVital('mp', attrs.mp ?? attrs.mana, attrs.mp_max ?? attrs.mana_max);
      applyVital('stamina', attrs.stamina ?? attrs.stam, attrs.stamina_max);
      applyVital('shield', attrs.shield ?? attrs.armor ?? attrs.ward, attrs.shield_max ?? attrs.armor_max);

      if (config.money.enabled && attrs.money !== undefined) {
        const moneyKey = getMoneyVarKey();
        const rawM = attrs.money.trim();
        if (rawM.toLowerCase() === 'clear') {
          setVar(moneyKey, '');
        } else {
          const parsed = parseNumericToken(rawM);
          if (parsed) {
            const curr = Number.parseFloat(working[moneyKey] ?? '');
            const base = Number.isFinite(curr) ? curr : 0;
            const next = parsed.isDelta ? Math.max(0, Math.round((base + parsed.num) * 100) / 100) : Math.max(0, Math.round(parsed.num * 100) / 100);
            setVar(moneyKey, String(next));
            const sym = config.money.symbol ? ` ${config.money.symbol}` : '';
            deltas.push({
              label: config.money.label,
              value: parsed.isDelta
                ? `${parsed.num > 0 ? '+' : ''}${parsed.num}${sym}`
                : `${next}${sym}`,
              tone: parsed.isDelta && parsed.num < 0 ? 'danger' : 'amber',
            });
          }
        }
      }

      if (config.inventory.enabled && (attrs.inv !== undefined || attrs.inventory !== undefined)) {
        const rawInv = (attrs.inv ?? attrs.inventory ?? '').trim();
        const invKey = getInventoryVarKey();
        if (rawInv.toLowerCase() === 'clear') {
          setVar(invKey, '');
        } else if (rawInv) {
          setVar(invKey, applyInventoryDiff(working[invKey], rawInv));
          deltas.push({ label: config.inventory.label, value: rawInv.slice(0, 48), tone: 'accent' });
        }
      }

      if (config.equippedGear.enabled && (attrs.equip !== undefined || attrs.gear !== undefined)) {
        const rawGear = (attrs.equip ?? attrs.gear ?? '').trim();
        const gearKey = getGearVarKey();
        if (rawGear.toLowerCase() === 'clear') {
          setVar(gearKey, '');
        } else if (rawGear) {
          const curr = parseEquippedGear(working[gearKey]);
          const tokens = rawGear.split(/(?:\s*\/\s*|,|\n)/).map((s) => s.trim()).filter(Boolean);
          for (const tok of tokens) {
            if (tok.startsWith('-') && !tok.includes(':') && !tok.includes('=')) {
              const slotName = tok.slice(1).trim().toLowerCase();
              for (const k of Object.keys(curr)) {
                if (k.toLowerCase() === slotName) delete curr[k];
              }
              continue;
            }
            const sep = tok.search(/[:=]/);
            if (sep === -1) continue;
            const slot = tok.slice(0, sep).trim();
            const item = tok.slice(sep + 1).trim();
            const matchSlot = config.equippedGear.slots.find(
              (s) => s.toLowerCase() === slot.toLowerCase()
            ) ?? slot;
            if (!item || item.toLowerCase() === 'none' || item.toLowerCase() === 'clear') {
              delete curr[matchSlot];
            } else {
              curr[matchSlot] = item.slice(0, MAX_STATUS_HUD_GEAR_VALUE_CHARS);
            }
          }
          setVar(gearKey, serializeEquippedGear(curr));
          deltas.push({ label: config.equippedGear.label, value: rawGear.slice(0, 48), tone: 'accent' });
        }
      }

      if (config.conditions.enabled) {
        const condKey = getConditionsVarKey();
        const list = parseConditions(working[condKey]);
        let changed = false;
        const handleCond = (val: string | undefined, kind: StatusHudConditionKind) => {
          if (!val) return;
          if (val.trim().toLowerCase() === 'clear') {
            list.length = 0;
            changed = true;
            return;
          }
          const deltaLabel = parseConditionOp(val, kind, list);
          if (deltaLabel) {
            changed = true;
            deltas.push({
              label: kind === 'buff' ? 'Buff' : kind === 'debuff' ? 'Debuff' : config.conditions.label,
              value: deltaLabel,
              tone: kind === 'buff' ? 'emerald' : kind === 'debuff' ? 'danger' : 'amber',
            });
          }
        };
        handleCond(attrs.buff, 'buff');
        handleCond(attrs.debuff, 'debuff');
        handleCond(attrs.cond ?? attrs.condition ?? attrs.effect, 'neutral');
        if (changed) {
          setVar(condKey, serializeConditions(list));
        }
      }

      // Custom fields
      for (const cf of config.customFields) {
        if (!cf.enabled) continue;
        const rawVal = attrs[cf.key];
        if (rawVal === undefined) continue;
        const varKey = getCustomVarKey(cf.key);
        const cleanVal = rawVal.trim();
        if (cleanVal.toLowerCase() === 'clear') {
          setVar(varKey, '');
          continue;
        }
        if (cf.type === 'bar') {
          const slashMatch = cleanVal.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
          if (slashMatch) {
            setVar(varKey, String(Math.max(0, Math.round(Number.parseFloat(slashMatch[1])))));
            setVar(`${varKey}_max`, String(Math.max(1, Math.round(Number.parseFloat(slashMatch[2])))));
            deltas.push({ label: cf.label, value: `${slashMatch[1]}/${slashMatch[2]}`, tone: cf.tone ?? 'accent' });
          } else {
            const p = parseNumericToken(cleanVal);
            if (p) {
              const st = readVitalState(working, cf.key);
              const maxVal = st.max ?? cf.defaultMax ?? 100;
              const base = st.value ?? 0;
              const next = p.isDelta ? Math.max(0, Math.min(maxVal, Math.round(base + p.num))) : Math.max(0, Math.min(maxVal, Math.round(p.num)));
              setVar(varKey, String(next));
              deltas.push({ label: cf.label, value: p.isDelta ? `${p.num > 0 ? '+' : ''}${p.num}` : String(next), tone: cf.tone ?? 'accent' });
            }
          }
        } else if (cf.type === 'counter') {
          const p = parseNumericToken(cleanVal);
          if (p) {
            const curr = Number.parseFloat(working[varKey] ?? '');
            const next = p.isDelta ? (Number.isFinite(curr) ? curr : 0) + p.num : p.num;
            setVar(varKey, String(Math.round(next * 100) / 100));
            deltas.push({ label: cf.label, value: p.isDelta ? `${p.num > 0 ? '+' : ''}${p.num}` : String(next), tone: cf.tone ?? 'accent' });
          }
        } else if (cf.type === 'list') {
          setVar(varKey, applyInventoryDiff(working[varKey], cleanVal));
        } else if (cf.type === 'attributes') {
          setVar(varKey, applyAttributesDiff(working[varKey], cleanVal));
        } else if (cf.type === 'toggle') {
          const on = /^(true|1|yes|on)$/i.test(cleanVal);
          setVar(varKey, on ? 'true' : 'false');
        } else {
          setVar(varKey, cleanVal.slice(0, 120));
        }
      }

      if (config.showInlineDeltas && deltas.length > 0) {
        return `\n${deltas.map((d) => formatDeltaMarker(d.label, d.value, d.tone)).join('\n')}\n`;
      }
      return '';
    });
    parts[p] = chunk;
  }

  const cleanedText = parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleanedText, variablePatch, capturedCount };
}

/**
 * Generates an ultra-compact dynamic prompt cue mentioning ONLY currently
 * toggled-ON trackers and non-empty current values. Returns '' when disabled
 * or all categories are off.
 */
export function buildStatusHudPromptInstruction(
  config: StatusHudConfig,
  vars?: Record<string, string>
): string {
  if (!config.injectPromptHint) return '';
  const tag = CUSTOM_TAG_RE.test(config.customTag) ? config.customTag : 'status';
  const examples: string[] = [];
  const stateBits: string[] = [];

  for (const vKey of ['hp', 'mp', 'stamina', 'shield'] as StatusHudVitalKey[]) {
    const vCfg = config.vitals[vKey];
    if (!vCfg.enabled) continue;
    examples.push(`${vKey}="+/-N or N/max"`);
    const st = readVitalState(vars, vKey);
    if (st.value !== null) {
      stateBits.push(`${vCfg.label} ${st.value}${st.max ? `/${st.max}` : ''}`);
    }
  }
  if (config.money.enabled) {
    examples.push(`money="+/-N"`);
    const rawM = vars?.[getMoneyVarKey()];
    if (rawM !== undefined && rawM.trim() !== '') {
      stateBits.push(`${config.money.label} ${formatMoneyDisplay(rawM, config.money)}`);
    }
  }
  if (config.inventory.enabled) {
    examples.push(`inv="+Item x1/-Item"`);
    const items = parseInventoryItems(vars?.[getInventoryVarKey()]);
    if (items.length > 0) {
      stateBits.push(
        `${config.inventory.label}: ${items
          .slice(0, 12)
          .map((i) => (i.qty > 1 ? `${i.name} x${i.qty}` : i.name))
          .join(', ')}${items.length > 12 ? ', ...' : ''}`
      );
    }
  }
  if (config.equippedGear.enabled) {
    const slotSample = config.equippedGear.slots[0] || 'Weapon';
    examples.push(`equip="${slotSample}:Item"`);
    const gear = parseEquippedGear(vars?.[getGearVarKey()]);
    const entries = Object.entries(gear);
    if (entries.length > 0) {
      stateBits.push(`${config.equippedGear.label}: ${entries.map(([s, it]) => `${s}=${it}`).join(', ')}`);
    }
  }
  if (config.conditions.enabled) {
    examples.push(`buff="Name:turns" debuff="Name:turns"`);
    const conds = parseConditions(vars?.[getConditionsVarKey()]);
    if (conds.length > 0) {
      stateBits.push(
        `${config.conditions.label}: ${conds
          .map((c) => `${c.name}${c.turns ? ` (${c.turns}t)` : ''}`)
          .join(', ')}`
      );
    }
  }
  for (const cf of config.customFields) {
    if (!cf.enabled) continue;
    examples.push(cf.type === 'attributes' ? `${cf.key}="STR=12"` : `${cf.key}="..."`);
    const raw = vars?.[getCustomVarKey(cf.key)];
    if (raw !== undefined && raw.trim() !== '') {
      stateBits.push(`${cf.label}: ${raw.replace(/\n/g, ', ').slice(0, 80)}`);
    }
  }

  if (examples.length === 0) return '';

  const lines: string[] = [];
  if (stateBits.length > 0) {
    lines.push(`[Current Status: ${stateBits.join(' · ')}]`);
  }
  if (config.customPromptHint.trim()) {
    lines.push(config.customPromptHint.trim());
  } else {
    lines.push(
      `[Status HUD Tool] Only when a tracked stat changes or is first established in-scene, emit one compact self-closing tag at the end: <${tag} ${examples.slice(0, 6).join(' ')} />. Never invent fake values for unset stats.`
    );
  }
  return lines.join('\n');
}

export function hasAnyEnabledStatusHudField(config: StatusHudConfig): boolean {
  return (
    config.vitals.hp.enabled ||
    config.vitals.mp.enabled ||
    config.vitals.stamina.enabled ||
    config.vitals.shield.enabled ||
    config.money.enabled ||
    config.inventory.enabled ||
    config.equippedGear.enabled ||
    config.conditions.enabled ||
    config.customFields.some((f) => f.enabled)
  );
}
