/**
 * Tack Room module manifest schema, strict validator, built-in Stable registry,
 * and `/modules` discovery client.
 *
 * Modules combine declarative JSON hooks (prompt injections, variable ops,
 * regex transforms, custom tags, star commands, header actions, Status HUD
 * widgets) with the sandboxed, zero-eval LoreScript interpreter.
 */
import { isUnsafeObjectKey, sanitizeHeaderValue, stripPrototypeKeys } from './coreUtils';
import {
  buildDicePromptInstruction,
  DEFAULT_DICE_ROLL_CONFIG,
  sanitizeDiceRollConfig,
  type DiceRollConfig,
} from './diceEngine';
import {
  EXPERIENCE_PACK_FORMAT,
  EXPERIENCE_PACK_VERSION,
  isExperiencePackJson,
  isValidVarKey,
  sanitizeScopedThemeTokens,
  type CharacterTackRoomPin,
  type ScopedThemeTokens,
} from './tackRoomVars';

import {
  DEFAULT_STATUS_HUD_CONFIG,
  sanitizeStatusHudConfig,
  type StatusHudConfig,
} from './statusHud';

export type { CharacterTackRoomPin, ScopedThemeTokens, StatusHudConfig };

export type TackRoomModuleSource = 'stable' | 'custom';
export type TackRoomViewLayout = 'default' | 'compact';
export type TackRoomModuleKind = 'dice-roll' | 'status-hud' | 'declarative';
export type TackRoomModuleOrigin = 'builtin' | 'folder' | 'imported';
export type TackRoomModuleCategory =
  | 'romance'
  | 'rpg'
  | 'mystery'
  | 'world'
  | 'scifi'
  | 'craft'
  | 'utility';

export type TackRoomPromptPosition =
  | 'system'
  | 'before_char'
  | 'after_char'
  | 'post_history'
  | 'in_chat';

export type TackRoomRegexPlacement = 'user_input' | 'ai_output' | 'display' | 'prompt';

export type TackRoomHudSlot = 'top-meter' | 'side-drawer';
export type TackRoomHudFormat =
  | 'bar'
  | 'counter'
  | 'list'
  | 'text'
  | 'checklist'
  | 'toggle'
  | 'select'
  | 'button';
export type TackRoomHudTone = 'accent' | 'emerald' | 'amber' | 'danger' | 'indigo';

export type TackRoomTagMode =
  | 'strip'
  | 'capture_var'
  | 'callout'
  | 'delta_var'
  | 'list_diff'
  | 'checklist_add'
  | 'skill_check'
  | 'card'
  | 'mood';

export interface TackRoomPromptRule {
  id: string;
  label?: string;
  position: TackRoomPromptPosition;
  depth?: number;
  content: string;
  keys?: string[];
  enabled?: boolean;
}

export interface TackRoomRegexRule {
  id: string;
  label?: string;
  pattern: string;
  flags?: string;
  replacement: string;
  placements: TackRoomRegexPlacement[];
  enabled?: boolean;
}

export interface TackRoomTagRule {
  id: string;
  /** XML-like tag name, e.g. `hp` matching `<hp=85>` or `<hp>85</hp>` */
  tag: string;
  mode: TackRoomTagMode;
  /** Variable key updated for capture/delta/list/checklist/mood rules. */
  varKey?: string;
  /** Optional secondary variable mutation triggered alongside a `card` rule. */
  alsoVarKey?: string;
  /** Operation used for `alsoVarKey` (defaults to `set`). */
  alsoOp?: 'set' | 'delta' | 'list_diff' | 'checklist';
  /** Explicit mutation operation hint. */
  op?: 'set' | 'delta' | 'list_diff' | 'checklist';
  /** Optional lower clamp for `delta_var`. */
  min?: number;
  /** Optional upper clamp for `delta_var`. */
  max?: number;
  /** Human label used on delta pills or card headers. */
  label?: string;
  /** Accent tone used by interactive cards/checks/delta strips. */
  cardTone?: TackRoomHudTone;
  /** Display template for `mode === 'callout'`, supports `{{value}}`, `{{tag}}`, and `{{var:...}}`. */
  template?: string;
  enabled?: boolean;
}

export type TackRoomCommandAction =
  | 'insert'
  | 'send'
  | 'set_var'
  | 'inc_var'
  | 'run_script'
  | 'open_hud';

export interface TackRoomModuleCommand {
  trigger: string;
  description: string;
  action?: TackRoomCommandAction;
  varKey?: string;
  value?: string;
  template?: string;
}

export type TackRoomHeaderActionKind =
  | 'command'
  | 'set_var'
  | 'inc_var'
  | 'run_script'
  | 'toggle_hud';

export type TackRoomIconName =
  | 'sparkles'
  | 'heart'
  | 'shield'
  | 'coins'
  | 'backpack'
  | 'flame'
  | 'compass'
  | 'scroll'
  | 'bolt'
  | 'sliders'
  | 'wand'
  | 'eye';

export interface TackRoomHeaderAction {
  id: string;
  label: string;
  icon?: TackRoomIconName;
  action: TackRoomHeaderActionKind;
  target?: string;
  varKey?: string;
  value?: string;
}

export interface TackRoomHudWidget {
  id: string;
  label: string;
  slot: TackRoomHudSlot;
  /** Optional tab name grouping `side-drawer` widgets cleanly. */
  tab?: string;
  format: TackRoomHudFormat;
  varKey: string;
  maxVarKey?: string;
  min?: number;
  max?: number;
  unit?: string;
  tone?: TackRoomHudTone;
  defaultValue?: string;
  /** Allowed option values when `format === 'select'`. */
  options?: string[];
  /** Action triggered when `format === 'button'`. */
  action?: TackRoomCommandAction;
  /** Action argument/delta/text when `format === 'button'`. */
  actionValue?: string;
  /** Optional short helper note below the widget. */
  hint?: string;
}

export interface TackRoomLifecycleHooks {
  onUserSend?: string;
  onTagCaptured?: string;
  onTurnEnd?: string;
  onCommand?: string;
}

export interface TackRoomModuleEngine {
  /** Optional category badge for Tack Room shelf grouping. */
  category?: TackRoomModuleCategory;
  /** Short one-line summary shown on module cards. */
  tagline?: string;
  /** Optional compact prompt instruction injected when the module is enabled. */
  promptHint?: string;
  /** Optional XML-like tag name (e.g. "roll_dice") the engine listens for. */
  triggerTag?: string;
  /** Optional default variable values applied softly when missing on a thread. */
  defaultVars?: Record<string, string>;
  /** Opt-in scoped CSS custom property overrides (light/dark) for this module. */
  themeTokens?: ScopedThemeTokens;
  /** Structured prompt injection rules. */
  promptRules?: TackRoomPromptRule[];
  /** Scoped safe regex replacement rules. */
  regexRules?: TackRoomRegexRule[];
  /** Declarative custom stream/output tag hooks. */
  tagRules?: TackRoomTagRule[];
  /** Custom `*\cmd` star commands surfaced in the chat composer. */
  commands?: TackRoomModuleCommand[];
  /** Custom quick-action buttons added to the chat header / skewer menu. */
  headerActions?: TackRoomHeaderAction[];
  /** Declarative Status HUD meters & side-drawer inventory/note widgets. */
  hudWidgets?: TackRoomHudWidget[];
  /** Optional sandboxed, zero-eval LoreScript source code (runs onPrompt). */
  script?: string;
  /** Optional lifecycle hook scripts executed on user send, tag capture, turn end, or command. */
  hooks?: TackRoomLifecycleHooks;
  /** Optional JSON-safe module configuration defaults. */
  config?: Record<string, string | number | boolean>;
}

export interface TackRoomModuleManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  source: TackRoomModuleSource;
  kind?: TackRoomModuleKind;
  engine?: TackRoomModuleEngine;
}

export interface DiscoveredTackRoomModule extends TackRoomModuleManifest {
  filename: string;
  origin: 'folder';
}

export interface TackRoomSettings {
  /** Master kill-switch: when false, zero modules load or execute. */
  enabled: boolean;
  /** Manager display layout: card view vs compact single-line rows. */
  viewLayout: TackRoomViewLayout;
  /** IDs of modules currently installed in Tack Room. */
  installedIds: string[];
  /** IDs of installed modules currently toggled ON. */
  enabledIds: string[];
  /** Module IDs whose opt-in scoped theme tokens the user allowed to apply. */
  themeOptInIds?: string[];
  /** User-imported or folder-installed custom module snapshots. */
  customModules: TackRoomModuleManifest[];
  /** Hyper-customizable settings for the built-in Dice Roll module. */
  diceRoll?: DiceRollConfig;
  /** Hyper-customizable blank-first settings for the built-in Status HUD module. */
  statusHud?: StatusHudConfig;
}

export const TACK_ROOM_MODULE_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
export const TACK_ROOM_TRIGGER_TAG_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/;
const VAR_KEY_RE = /^[a-zA-Z0-9._-]{1,48}$/;
const MAX_CUSTOM_MODULES = 256;
const MAX_PROMPT_HINT_CHARS = 12_000;
const MAX_DESCRIPTION_CHARS = 2000;
const MAX_NAME_CHARS = 128;
const MAX_AUTHOR_CHARS = 96;
const MAX_VERSION_CHARS = 24;
const MAX_COMMANDS = 64;
const MAX_PROMPT_RULES = 64;
const MAX_REGEX_RULES = 128;
const MAX_TAG_RULES = 64;
const MAX_HEADER_ACTIONS = 32;
const MAX_HUD_WIDGETS = 64;
const MAX_SCRIPT_CHARS = 128_000;
const MAX_CONFIG_KEYS = 128;

export const DEFAULT_TACK_ROOM_SETTINGS: TackRoomSettings = {
  enabled: false,
  viewLayout: 'default',
  installedIds: ['dice-roll'],
  enabledIds: [],
  themeOptInIds: [],
  customModules: [],
  diceRoll: { ...DEFAULT_DICE_ROLL_CONFIG },
  statusHud: sanitizeStatusHudConfig(DEFAULT_STATUS_HUD_CONFIG),
};

/**
 * First-party Stable modules shipped directly with the app.
 */
export const BUILTIN_STABLE_MODULES: readonly TackRoomModuleManifest[] = [
  {
    id: 'dice-roll',
    name: 'Dice Roll',
    version: '0.3.0',
    description:
      'Model-triggered <roll_dice=...> checks with persistent inline continuation anchors, top roll strip, slide-out tray, formulas (2d20kh1, 4d6dl1, !), and DC targets.',
    author: 'Stable',
    source: 'stable',
    kind: 'dice-roll',
    engine: {
      category: 'rpg',
      tagline: 'Model-triggered dice checks · formulas · DC targets',
      triggerTag: 'roll_dice',
      promptHint:
        'When an action has a risky or uncertain outcome, emit <roll_dice=20> (or <roll_dice=2d6+2 dc=10 label="Check">) and stop immediately so the user can roll.',
      commands: [{ trigger: '*\\roll <expr>', description: 'Open tray or roll dice (e.g. *\\roll 2d20kh1+4)' }],
      config: {
        defaultSides: 20,
        mode: 'side-tray',
      },
    },
  },
  {
    id: 'status-hud',
    name: 'Status HUD',
    version: '1.0.0',
    description:
      'Blank-first dynamic tracker with configurable HP, Mana, Stamina, Shield, Money, Inventory, Equipped Gear, Buffs/Debuffs, and custom stats. AI fills only what you toggle on via stream-hidden tags.',
    author: 'Stable',
    source: 'stable',
    kind: 'status-hud',
    engine: {
      category: 'rpg',
      tagline: 'Blank-first vitals · gear & effects · custom fields · Zen toggle',
      triggerTag: 'status',
      commands: [{ trigger: '*\\status', description: 'Toggle the dynamic Status HUD' }],
      config: {
        placement: 'both',
      },
    },
  },
];

export const TACK_ROOM_STARTER_TEMPLATES: readonly TackRoomModuleManifest[] = [
  {
    id: 'rpg-status-hud',
    name: 'RPG Status HUD',
    version: '1.0.0',
    description:
      'Adds a peek-down HP/MP/Gold meter bar, side inventory drawer, <stat=...>/<loot=...> auto-tracking tags, and quick heal command.',
    author: 'Community',
    source: 'custom',
    kind: 'status-hud',
    engine: {
      promptHint:
        'When HP, MP, or Gold changes, emit a compact tag like <hp=85>, <mp=30>, or <gold=120>. When the player finds an item, emit <inventory=Silver Key, Health Potion>.',
      tagRules: [
        { id: 'tag-hp', tag: 'hp', mode: 'capture_var', varKey: 'hp', enabled: true },
        { id: 'tag-mp', tag: 'mp', mode: 'capture_var', varKey: 'mp', enabled: true },
        { id: 'tag-gold', tag: 'gold', mode: 'capture_var', varKey: 'gold', enabled: true },
        { id: 'tag-inv', tag: 'inventory', mode: 'capture_var', varKey: 'inventory', enabled: true },
      ],
      hudWidgets: [
        {
          id: 'hud-hp',
          label: 'HP',
          slot: 'top-meter',
          format: 'bar',
          varKey: 'hp',
          maxVarKey: 'hp_max',
          max: 100,
          tone: 'emerald',
          defaultValue: '100',
        },
        {
          id: 'hud-mp',
          label: 'MP',
          slot: 'top-meter',
          format: 'bar',
          varKey: 'mp',
          maxVarKey: 'mp_max',
          max: 50,
          tone: 'indigo',
          defaultValue: '50',
        },
        {
          id: 'hud-gold',
          label: 'Gold',
          slot: 'top-meter',
          format: 'counter',
          varKey: 'gold',
          unit: 'g',
          tone: 'amber',
          defaultValue: '0',
        },
        {
          id: 'hud-inv',
          label: 'Inventory',
          slot: 'side-drawer',
          format: 'list',
          varKey: 'inventory',
          tone: 'accent',
          defaultValue: '',
        },
      ],
      commands: [
        {
          trigger: '*\\heal',
          description: 'Restore 15 HP',
          action: 'inc_var',
          varKey: 'hp',
          value: '15',
        },
      ],
      headerActions: [
        {
          id: 'act-hud',
          label: 'HUD',
          icon: 'shield',
          action: 'toggle_hud',
        },
      ],
      script: `// Keeps HP clamped cleanly between 0 and hp_max.\nvar maxHp = parseInt(context.vars.hp_max || "100", 10);\nvar hp = parseInt(context.vars.hp || String(maxHp), 10);\nif (isNaN(hp)) hp = maxHp;\nif (hp > maxHp) hp = maxHp;\nif (hp < 0) hp = 0;\ncontext.vars.hp = String(hp);\ncontext.vars.hp_max = String(maxHp);\nif (hp <= 25) {\n  context.character.scenario += "\\n[Condition: The protagonist is badly wounded and low on strength.]";\n}\n`,
    },
  },
  {
    id: 'scene-mood-director',
    name: 'Scene Director',
    version: '1.0.0',
    description:
      'Captures <scene=...> tags as inline atmospheric dividers and shifts pacing automatically after long exchanges using sandboxed LoreScript.',
    author: 'Community',
    source: 'custom',
    kind: 'declarative',
    engine: {
      promptRules: [
        {
          id: 'pr-scene',
          label: 'Scene Cue Rule',
          position: 'post_history',
          content:
            'Whenever the time of day, weather, or location changes noticeably, add a single cue tag like <scene=Rainy Alley · Dusk>.',
          enabled: true,
        },
      ],
      tagRules: [
        {
          id: 'tag-scene',
          tag: 'scene',
          mode: 'callout',
          varKey: 'scene',
          template: 'Scene: {{value}}',
          enabled: true,
        },
      ],
      hudWidgets: [
        {
          id: 'hud-scene',
          label: 'Scene',
          slot: 'top-meter',
          format: 'text',
          varKey: 'scene',
          tone: 'accent',
          defaultValue: 'Opening',
        },
      ],
      script: `var count = context.chat.message_count || 0;\nif (count >= 12) {\n  context.character.scenario += "\\n[Pacing: Deepen character tension and bring unresolved threads forward.]";\n}\n`,
    },
  },
  {
    id: 'prose-polish-pack',
    name: 'Prose Polish Pack',
    version: '1.0.0',
    description:
      'Example regex formatting & prompt style module that cleans repeated dashes, strips stray AI meta tags, and adds a concise style note.',
    author: 'Community',
    source: 'custom',
    kind: 'declarative',
    engine: {
      promptRules: [
        {
          id: 'pr-style',
          label: 'Tight Prose',
          position: 'after_char',
          content: 'Keep prose vivid, grounded, and concrete. Avoid cliché filler transitions.',
          enabled: true,
        },
      ],
      regexRules: [
        {
          id: 'rx-emdash',
          label: 'Normalize triple hyphen',
          pattern: '---',
          flags: 'g',
          replacement: '—',
          placements: ['display'],
          enabled: true,
        },
      ],
      commands: [
        {
          trigger: '*\\focus',
          description: 'Insert a concise sensory direction note',
          action: 'insert',
          template: '(Focus tightly on sensory detail and subtext in this next beat.)',
        },
      ],
    },
  },
];

function sanitizeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeId(raw: unknown, fallback: string): string {
  const s = sanitizeString(raw, 48).toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
  return s || fallback;
}

const VALID_PROMPT_POSITIONS = new Set<TackRoomPromptPosition>([
  'system',
  'before_char',
  'after_char',
  'post_history',
  'in_chat',
]);

const VALID_REGEX_PLACEMENTS = new Set<TackRoomRegexPlacement>([
  'user_input',
  'ai_output',
  'display',
  'prompt',
]);

const VALID_COMMAND_ACTIONS = new Set<TackRoomCommandAction>([
  'insert',
  'send',
  'set_var',
  'inc_var',
  'run_script',
  'open_hud',
]);

const VALID_HEADER_ACTIONS = new Set<TackRoomHeaderActionKind>([
  'command',
  'set_var',
  'inc_var',
  'run_script',
  'toggle_hud',
]);

const VALID_ICONS = new Set<TackRoomIconName>([
  'sparkles',
  'heart',
  'shield',
  'coins',
  'backpack',
  'flame',
  'compass',
  'scroll',
  'bolt',
  'sliders',
  'wand',
  'eye',
]);

const VALID_HUD_TONES = new Set<TackRoomHudTone>([
  'accent',
  'emerald',
  'amber',
  'danger',
  'indigo',
]);

const VALID_CATEGORIES = new Set<TackRoomModuleCategory>([
  'romance',
  'rpg',
  'mystery',
  'world',
  'scifi',
  'craft',
  'utility',
]);

const VALID_TAG_MODES = new Set<TackRoomTagMode>([
  'strip',
  'capture_var',
  'callout',
  'delta_var',
  'list_diff',
  'checklist_add',
  'skill_check',
  'card',
  'mood',
]);

const VALID_HUD_FORMATS = new Set<TackRoomHudFormat>([
  'bar',
  'counter',
  'list',
  'text',
  'checklist',
  'toggle',
  'select',
  'button',
]);

const VALID_VAR_OPS = new Set<'set' | 'delta' | 'list_diff' | 'checklist'>([
  'set',
  'delta',
  'list_diff',
  'checklist',
]);

function sanitizeEngine(raw: unknown): TackRoomModuleEngine | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = stripPrototypeKeys(raw) as Record<string, unknown>;
  const out: TackRoomModuleEngine = {};

  if (typeof obj.category === 'string' && VALID_CATEGORIES.has(obj.category as TackRoomModuleCategory)) {
    out.category = obj.category as TackRoomModuleCategory;
  }
  if (typeof obj.tagline === 'string' && obj.tagline.trim()) {
    out.tagline = obj.tagline.trim().slice(0, 120);
  }
  if (typeof obj.promptHint === 'string' && obj.promptHint.trim()) {
    out.promptHint = obj.promptHint.trim().slice(0, MAX_PROMPT_HINT_CHARS);
  }
  if (typeof obj.triggerTag === 'string' && TACK_ROOM_TRIGGER_TAG_RE.test(obj.triggerTag.trim())) {
    out.triggerTag = obj.triggerTag.trim();
  }
  if (obj.defaultVars && typeof obj.defaultVars === 'object' && !Array.isArray(obj.defaultVars)) {
    const dv: Record<string, string> = {};
    let dvCount = 0;
    for (const [k, v] of Object.entries(stripPrototypeKeys(obj.defaultVars) as Record<string, unknown>)) {
      if (dvCount >= 128) break;
      const cleanKey = k.trim();
      if (!isValidVarKey(cleanKey)) continue;
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        dv[cleanKey] = String(v).slice(0, 4000);
        dvCount++;
      }
    }
    if (dvCount > 0) out.defaultVars = dv;
  }
  const themeTokens = sanitizeScopedThemeTokens(obj.themeTokens);
  if (themeTokens) out.themeTokens = themeTokens;
  if (Array.isArray(obj.promptRules)) {
    const rules: TackRoomPromptRule[] = [];
    for (let i = 0; i < obj.promptRules.length && rules.length < MAX_PROMPT_RULES; i++) {
      const item = obj.promptRules[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rec = stripPrototypeKeys(item) as Record<string, unknown>;
      const content = sanitizeString(rec.content, 12_000);
      if (!content) continue;
      const posRaw = typeof rec.position === 'string' ? rec.position : 'post_history';
      const position: TackRoomPromptPosition = VALID_PROMPT_POSITIONS.has(
        posRaw as TackRoomPromptPosition
      )
        ? (posRaw as TackRoomPromptPosition)
        : 'post_history';
      const keys = Array.isArray(rec.keys)
        ? rec.keys
            .filter((k): k is string => typeof k === 'string' && Boolean(k.trim()))
            .map((k) => k.trim().slice(0, 64))
            .slice(0, 64)
        : undefined;
      const depth =
        typeof rec.depth === 'number' && Number.isFinite(rec.depth)
          ? Math.max(0, Math.min(20, Math.round(rec.depth)))
          : undefined;
      const label = sanitizeString(rec.label, 64);
      rules.push({
        id: sanitizeId(rec.id, `pr-${i}`),
        ...(label ? { label } : {}),
        position,
        ...(depth !== undefined ? { depth } : {}),
        content,
        ...(keys && keys.length > 0 ? { keys } : {}),
        enabled: rec.enabled !== false,
      });
    }
    if (rules.length > 0) out.promptRules = rules;
  }
  if (Array.isArray(obj.regexRules)) {
    const rules: TackRoomRegexRule[] = [];
    for (let i = 0; i < obj.regexRules.length && rules.length < MAX_REGEX_RULES; i++) {
      const item = obj.regexRules[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rec = stripPrototypeKeys(item) as Record<string, unknown>;
      const pattern = typeof rec.pattern === 'string' ? rec.pattern.slice(0, 1024) : '';
      if (!pattern) continue;
      const replacement = typeof rec.replacement === 'string' ? rec.replacement.slice(0, 8000) : '';
      const rawFlags = typeof rec.flags === 'string' ? rec.flags.replace(/[^gimsu]/g, '') : 'gi';
      const flags = Array.from(new Set(rawFlags.split(''))).join('') || 'g';
      const placementsRaw = Array.isArray(rec.placements) ? rec.placements : ['display'];
      const placements = placementsRaw.filter(
        (p): p is TackRoomRegexPlacement =>
          typeof p === 'string' && VALID_REGEX_PLACEMENTS.has(p as TackRoomRegexPlacement)
      );
      if (placements.length === 0) continue;
      const label = sanitizeString(rec.label, 64);
      rules.push({
        id: sanitizeId(rec.id, `rx-${i}`),
        ...(label ? { label } : {}),
        pattern,
        flags,
        replacement,
        placements: Array.from(new Set(placements)),
        enabled: rec.enabled !== false,
      });
    }
    if (rules.length > 0) out.regexRules = rules;
  }
  if (Array.isArray(obj.tagRules)) {
    const rules: TackRoomTagRule[] = [];
    for (let i = 0; i < obj.tagRules.length && rules.length < MAX_TAG_RULES; i++) {
      const item = obj.tagRules[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rec = stripPrototypeKeys(item) as Record<string, unknown>;
      const tag = sanitizeString(rec.tag, 32);
      if (!TACK_ROOM_TRIGGER_TAG_RE.test(tag)) continue;
      const modeRaw = typeof rec.mode === 'string' ? rec.mode : 'strip';
      const mode: TackRoomTagMode = VALID_TAG_MODES.has(modeRaw as TackRoomTagMode)
        ? (modeRaw as TackRoomTagMode)
        : 'strip';
      const rawVarKey = sanitizeString(rec.varKey, 48);
      const varKey = VAR_KEY_RE.test(rawVarKey) && isValidVarKey(rawVarKey) ? rawVarKey : undefined;
      const rawAlsoKey = sanitizeString(rec.alsoVarKey, 48);
      const alsoVarKey =
        VAR_KEY_RE.test(rawAlsoKey) && isValidVarKey(rawAlsoKey) ? rawAlsoKey : undefined;
      const alsoOp =
        typeof rec.alsoOp === 'string' && VALID_VAR_OPS.has(rec.alsoOp as 'set' | 'delta' | 'list_diff' | 'checklist')
          ? (rec.alsoOp as 'set' | 'delta' | 'list_diff' | 'checklist')
          : undefined;
      const op =
        typeof rec.op === 'string' && VALID_VAR_OPS.has(rec.op as 'set' | 'delta' | 'list_diff' | 'checklist')
          ? (rec.op as 'set' | 'delta' | 'list_diff' | 'checklist')
          : undefined;
      const min =
        typeof rec.min === 'number' && Number.isFinite(rec.min) ? Math.max(-1_000_000, Math.min(1_000_000, rec.min)) : undefined;
      const max =
        typeof rec.max === 'number' && Number.isFinite(rec.max) ? Math.max(-1_000_000, Math.min(10_000_000, rec.max)) : undefined;
      const label = sanitizeString(rec.label, 40);
      const cardTone =
        typeof rec.cardTone === 'string' && VALID_HUD_TONES.has(rec.cardTone as TackRoomHudTone)
          ? (rec.cardTone as TackRoomHudTone)
          : undefined;
      const template = sanitizeString(rec.template, 2000);
      rules.push({
        id: sanitizeId(rec.id, `tag-${i}`),
        tag,
        mode,
        ...(varKey ? { varKey } : {}),
        ...(alsoVarKey ? { alsoVarKey } : {}),
        ...(alsoOp ? { alsoOp } : {}),
        ...(op ? { op } : {}),
        ...(min !== undefined ? { min } : {}),
        ...(max !== undefined ? { max } : {}),
        ...(label ? { label } : {}),
        ...(cardTone ? { cardTone } : {}),
        ...(template ? { template } : {}),
        enabled: rec.enabled !== false,
      });
    }
    if (rules.length > 0) out.tagRules = rules;
  }
  if (Array.isArray(obj.commands)) {
    const cmds: TackRoomModuleCommand[] = [];
    for (const item of obj.commands) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rec = stripPrototypeKeys(item) as Record<string, unknown>;
      const trigger = sanitizeString(rec.trigger, 48);
      const description = sanitizeString(rec.description, 160);
      if (!trigger) continue;
      const actionRaw = typeof rec.action === 'string' ? rec.action : undefined;
      const action =
        actionRaw && VALID_COMMAND_ACTIONS.has(actionRaw as TackRoomCommandAction)
          ? (actionRaw as TackRoomCommandAction)
          : undefined;
      const rawVarKey = sanitizeString(rec.varKey, 48);
      const varKey = VAR_KEY_RE.test(rawVarKey) ? rawVarKey : undefined;
      const value = sanitizeString(rec.value, 1000);
      const template = sanitizeString(rec.template, 4000);
      cmds.push({
        trigger,
        description,
        ...(action ? { action } : {}),
        ...(varKey ? { varKey } : {}),
        ...(value ? { value } : {}),
        ...(template ? { template } : {}),
      });
      if (cmds.length >= MAX_COMMANDS) break;
    }
    if (cmds.length > 0) out.commands = cmds;
  }
  if (Array.isArray(obj.headerActions)) {
    const actions: TackRoomHeaderAction[] = [];
    for (let i = 0; i < obj.headerActions.length && actions.length < MAX_HEADER_ACTIONS; i++) {
      const item = obj.headerActions[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rec = stripPrototypeKeys(item) as Record<string, unknown>;
      const label = sanitizeString(rec.label, 24);
      if (!label) continue;
      const actRaw = typeof rec.action === 'string' ? rec.action : 'toggle_hud';
      const action: TackRoomHeaderActionKind = VALID_HEADER_ACTIONS.has(
        actRaw as TackRoomHeaderActionKind
      )
        ? (actRaw as TackRoomHeaderActionKind)
        : 'toggle_hud';
      const iconRaw = typeof rec.icon === 'string' ? rec.icon : undefined;
      const icon =
        iconRaw && VALID_ICONS.has(iconRaw as TackRoomIconName)
          ? (iconRaw as TackRoomIconName)
          : undefined;
      const target = sanitizeString(rec.target, 64);
      const rawVarKey = sanitizeString(rec.varKey, 48);
      const varKey = VAR_KEY_RE.test(rawVarKey) ? rawVarKey : undefined;
      const value = sanitizeString(rec.value, 160);
      actions.push({
        id: sanitizeId(rec.id, `ha-${i}`),
        label,
        ...(icon ? { icon } : {}),
        action,
        ...(target ? { target } : {}),
        ...(varKey ? { varKey } : {}),
        ...(value ? { value } : {}),
      });
    }
    if (actions.length > 0) out.headerActions = actions;
  }
  if (Array.isArray(obj.hudWidgets)) {
    const widgets: TackRoomHudWidget[] = [];
    for (let i = 0; i < obj.hudWidgets.length && widgets.length < MAX_HUD_WIDGETS; i++) {
      const item = obj.hudWidgets[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rec = stripPrototypeKeys(item) as Record<string, unknown>;
      const label = sanitizeString(rec.label, 36);
      const rawVarKey = sanitizeString(rec.varKey, 48);
      if (!label || !VAR_KEY_RE.test(rawVarKey) || !isValidVarKey(rawVarKey)) continue;
      const slot: TackRoomHudSlot = rec.slot === 'side-drawer' ? 'side-drawer' : 'top-meter';
      const tab = sanitizeString(rec.tab, 24);
      const fmtRaw = typeof rec.format === 'string' ? rec.format : 'counter';
      const format: TackRoomHudFormat = VALID_HUD_FORMATS.has(fmtRaw as TackRoomHudFormat)
        ? (fmtRaw as TackRoomHudFormat)
        : 'counter';
      const rawMaxKey = sanitizeString(rec.maxVarKey, 48);
      const maxVarKey = VAR_KEY_RE.test(rawMaxKey) && isValidVarKey(rawMaxKey) ? rawMaxKey : undefined;
      const min =
        typeof rec.min === 'number' && Number.isFinite(rec.min)
          ? Math.max(-1_000_000, Math.min(1_000_000, Math.round(rec.min)))
          : undefined;
      const max =
        typeof rec.max === 'number' && Number.isFinite(rec.max) && rec.max > 0
          ? Math.min(1_000_000, Math.round(rec.max))
          : undefined;
      const unit = sanitizeString(rec.unit, 12);
      const toneRaw = typeof rec.tone === 'string' ? rec.tone : 'accent';
      const tone: TackRoomHudTone = VALID_HUD_TONES.has(toneRaw as TackRoomHudTone)
        ? (toneRaw as TackRoomHudTone)
        : 'accent';
      const defaultValue = sanitizeString(rec.defaultValue, 4000);
      const options = Array.isArray(rec.options)
        ? rec.options
            .filter((o): o is string => typeof o === 'string' && Boolean(o.trim()))
            .map((o) => o.trim().slice(0, 64))
            .slice(0, 64)
        : undefined;
      const actionRaw = typeof rec.action === 'string' ? rec.action : undefined;
      const action =
        actionRaw && VALID_COMMAND_ACTIONS.has(actionRaw as TackRoomCommandAction)
          ? (actionRaw as TackRoomCommandAction)
          : undefined;
      const actionValue = sanitizeString(rec.actionValue, 320);
      const hint = sanitizeString(rec.hint, 120);
      widgets.push({
        id: sanitizeId(rec.id, `hud-${i}`),
        label,
        slot,
        ...(tab ? { tab } : {}),
        format,
        varKey: rawVarKey,
        ...(maxVarKey ? { maxVarKey } : {}),
        ...(min !== undefined ? { min } : {}),
        ...(max !== undefined ? { max } : {}),
        ...(unit ? { unit } : {}),
        tone,
        ...(defaultValue ? { defaultValue } : {}),
        ...(options && options.length > 0 ? { options } : {}),
        ...(action ? { action } : {}),
        ...(actionValue ? { actionValue } : {}),
        ...(hint ? { hint } : {}),
      });
    }
    if (widgets.length > 0) out.hudWidgets = widgets;
  }
  if (typeof obj.script === 'string' && obj.script.trim()) {
    out.script = obj.script.slice(0, MAX_SCRIPT_CHARS);
  }
  if (obj.hooks && typeof obj.hooks === 'object' && !Array.isArray(obj.hooks)) {
    const h = stripPrototypeKeys(obj.hooks) as Record<string, unknown>;
    const hooks: TackRoomLifecycleHooks = {};
    if (typeof h.onUserSend === 'string' && h.onUserSend.trim()) {
      hooks.onUserSend = h.onUserSend.slice(0, MAX_SCRIPT_CHARS);
    }
    if (typeof h.onTagCaptured === 'string' && h.onTagCaptured.trim()) {
      hooks.onTagCaptured = h.onTagCaptured.slice(0, MAX_SCRIPT_CHARS);
    }
    if (typeof h.onTurnEnd === 'string' && h.onTurnEnd.trim()) {
      hooks.onTurnEnd = h.onTurnEnd.slice(0, MAX_SCRIPT_CHARS);
    }
    if (typeof h.onCommand === 'string' && h.onCommand.trim()) {
      hooks.onCommand = h.onCommand.slice(0, MAX_SCRIPT_CHARS);
    }
    if (Object.keys(hooks).length > 0) out.hooks = hooks;
  }
  if (obj.config && typeof obj.config === 'object' && !Array.isArray(obj.config)) {
    const cfg: Record<string, string | number | boolean> = {};
    let count = 0;
    for (const [k, v] of Object.entries(obj.config as Record<string, unknown>)) {
      if (count >= MAX_CONFIG_KEYS) break;
      const key = k.trim();
      if (!key || key.length > 40 || isUnsafeObjectKey(key)) {
        continue;
      }
      if (typeof v === 'string') {
        cfg[key] = v.slice(0, 160);
        count++;
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        cfg[key] = v;
        count++;
      } else if (typeof v === 'boolean') {
        cfg[key] = v;
        count++;
      }
    }
    if (count > 0) out.config = cfg;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

export type ModuleValidationResult =
  | { ok: true; module: TackRoomModuleManifest }
  | { ok: false; error: string };

/**
 * Validates and normalizes an untrusted Tack Room module JSON object.
 * Never executes arbitrary JS; rejects malformed IDs, missing fields, or oversized strings.
 */
export function validateTackRoomModuleJson(
  raw: unknown,
  options?: { defaultSource?: TackRoomModuleSource; forceSource?: TackRoomModuleSource }
): ModuleValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Module file must be a JSON object.' };
  }
  const obj = stripPrototypeKeys(raw) as Record<string, unknown>;
  const id = sanitizeString(obj.id, 64).toLowerCase();
  if (!id || !TACK_ROOM_MODULE_ID_RE.test(id)) {
    return {
      ok: false,
      error: 'Module "id" must be 2–64 lowercase chars (letters, numbers, ".", "_", "-").',
    };
  }
  const name = sanitizeString(obj.name, MAX_NAME_CHARS);
  if (!name) {
    return { ok: false, error: 'Module "name" is required.' };
  }
  const author = sanitizeString(obj.author, MAX_AUTHOR_CHARS) || 'Unknown';
  const description =
    sanitizeString(obj.description, MAX_DESCRIPTION_CHARS) || 'No description provided.';
  const version = sanitizeString(obj.version, MAX_VERSION_CHARS) || '1.0.0';

  const rawSource =
    obj.source === 'stable' || obj.source === 'custom'
      ? obj.source
      : options?.defaultSource ?? 'custom';
  const source: TackRoomModuleSource = options?.forceSource ?? rawSource;

  const kind: TackRoomModuleKind =
    obj.kind === 'dice-roll' || obj.kind === 'status-hud' || obj.kind === 'declarative'
      ? obj.kind
      : 'declarative';

  const engine = sanitizeEngine(obj.engine);

  return {
    ok: true,
    module: {
      id,
      name,
      version,
      description,
      author,
      source,
      kind,
      ...(engine ? { engine } : {}),
    },
  };
}

/**
 * Normalizes persisted TackRoomSettings safely during store hydration.
 */
export function sanitizeTackRoomSettings(raw: unknown): TackRoomSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      enabled: DEFAULT_TACK_ROOM_SETTINGS.enabled,
      viewLayout: DEFAULT_TACK_ROOM_SETTINGS.viewLayout,
      installedIds: [...DEFAULT_TACK_ROOM_SETTINGS.installedIds],
      enabledIds: [...DEFAULT_TACK_ROOM_SETTINGS.enabledIds],
      customModules: [],
      diceRoll: { ...DEFAULT_DICE_ROLL_CONFIG },
      statusHud: sanitizeStatusHudConfig(DEFAULT_STATUS_HUD_CONFIG),
    };
  }
  const obj = stripPrototypeKeys(raw) as Record<string, unknown>;
  const builtinIds = new Set(BUILTIN_STABLE_MODULES.map((m) => m.id));

  const seenCustomIds = new Set<string>();
  const customModules: TackRoomModuleManifest[] = [];
  if (Array.isArray(obj.customModules)) {
    for (const item of obj.customModules) {
      const checked = validateTackRoomModuleJson(item, { forceSource: 'custom' });
      if (!checked.ok) continue;
      if (builtinIds.has(checked.module.id) || seenCustomIds.has(checked.module.id)) continue;
      seenCustomIds.add(checked.module.id);
      customModules.push(checked.module);
      if (customModules.length >= MAX_CUSTOM_MODULES) break;
    }
  }

  const validIdSet = new Set<string>([...builtinIds, ...seenCustomIds]);

  const rawInstalled = Array.isArray(obj.installedIds)
    ? obj.installedIds
    : DEFAULT_TACK_ROOM_SETTINGS.installedIds;
  const installedIds: string[] = [];
  const installedSet = new Set<string>();
  for (const id of rawInstalled) {
    if (typeof id !== 'string') continue;
    const clean = id.trim().toLowerCase();
    if (!validIdSet.has(clean) || installedSet.has(clean)) continue;
    installedSet.add(clean);
    installedIds.push(clean);
  }

  const rawEnabled = Array.isArray(obj.enabledIds) ? obj.enabledIds : [];
  const enabledIds: string[] = [];
  const enabledSet = new Set<string>();
  for (const id of rawEnabled) {
    if (typeof id !== 'string') continue;
    const clean = id.trim().toLowerCase();
    if (!installedSet.has(clean) || enabledSet.has(clean)) continue;
    enabledSet.add(clean);
    enabledIds.push(clean);
  }

  const rawThemeOptIn = Array.isArray(obj.themeOptInIds) ? obj.themeOptInIds : [];
  const themeOptInIds: string[] = [];
  const themeOptInSet = new Set<string>();
  for (const id of rawThemeOptIn) {
    if (typeof id !== 'string') continue;
    const clean = id.trim().toLowerCase();
    if (!validIdSet.has(clean) || themeOptInSet.has(clean)) continue;
    themeOptInSet.add(clean);
    themeOptInIds.push(clean);
  }

  return {
    enabled: obj.enabled === true,
    viewLayout: obj.viewLayout === 'compact' ? 'compact' : 'default',
    installedIds,
    enabledIds,
    themeOptInIds,
    customModules,
    diceRoll: sanitizeDiceRollConfig(obj.diceRoll),
    statusHud: sanitizeStatusHudConfig(obj.statusHud),
  };
}

export function isTackRoomModuleActive(
  tackRoom: TackRoomSettings | undefined,
  moduleId: string
): boolean {
  if (!tackRoom?.enabled) return false;
  return tackRoom.installedIds.includes(moduleId) && tackRoom.enabledIds.includes(moduleId);
}

export function getActiveDiceRollConfig(tackRoom?: TackRoomSettings): DiceRollConfig {
  return sanitizeDiceRollConfig(tackRoom?.diceRoll);
}

export function getActiveStatusHudConfig(tackRoom?: TackRoomSettings): StatusHudConfig {
  return sanitizeStatusHudConfig(tackRoom?.statusHud);
}

export function getActiveDiceTriggerTag(tackRoom?: TackRoomSettings): string {
  const customTag = tackRoom?.diceRoll?.customTag?.trim();
  if (customTag && TACK_ROOM_TRIGGER_TAG_RE.test(customTag)) return customTag;
  const builtin = BUILTIN_STABLE_MODULES.find((m) => m.id === 'dice-roll');
  const tag = builtin?.engine?.triggerTag?.trim();
  if (tag && TACK_ROOM_TRIGGER_TAG_RE.test(tag)) return tag;
  return 'roll_dice';
}

export function getActiveTackRoomModules(
  tackRoom: TackRoomSettings | undefined
): TackRoomModuleManifest[] {
  if (!tackRoom?.enabled) return [];
  const installed = new Set(tackRoom.installedIds);
  const enabled = new Set(tackRoom.enabledIds);
  const active: TackRoomModuleManifest[] = [];
  const seen = new Set<string>();
  // Custom modules always resolve before Stable so creators see their workflows prioritized cleanly.
  for (const mod of tackRoom.customModules) {
    if (installed.has(mod.id) && enabled.has(mod.id) && !seen.has(mod.id)) {
      seen.add(mod.id);
      active.push(mod);
    }
  }
  for (const mod of BUILTIN_STABLE_MODULES) {
    if (installed.has(mod.id) && enabled.has(mod.id) && !seen.has(mod.id)) {
      seen.add(mod.id);
      active.push(mod);
    }
  }
  return active;
}

/**
 * Builds compact system prompt cue text from currently enabled Tack Room modules.
 * Returns empty string immediately (zero cost) when Tack Room is off.
 */
export function getActiveTackRoomPromptHints(tackRoom?: TackRoomSettings): string {
  if (!tackRoom?.enabled) return '';
  const active = getActiveTackRoomModules(tackRoom);
  if (active.length === 0) return '';

  const hints: string[] = [];
  for (const mod of active) {
    if (mod.id === 'dice-roll' || mod.kind === 'dice-roll') {
      const cfg = getActiveDiceRollConfig(tackRoom);
      const cue = buildDicePromptInstruction(
        cfg,
        mod.engine?.promptHint,
        cfg.customTag || mod.engine?.triggerTag || 'roll_dice'
      );
      if (cue) hints.push(cue);
      continue;
    }
    const hint = mod.engine?.promptHint?.trim();
    if (hint) hints.push(`[${mod.name}] ${hint}`);
  }
  return hints.join('\n');
}

export function exportTackRoomModuleJson(mod: TackRoomModuleManifest): string {
  return JSON.stringify(
    {
      id: mod.id,
      name: mod.name,
      version: mod.version,
      description: mod.description,
      author: mod.author,
      source: mod.source,
      kind: mod.kind ?? 'declarative',
      ...(mod.engine ? { engine: mod.engine } : {}),
    },
    null,
    2
  );
}

/**
 * Exports a self-contained Experience Pack JSON envelope bundling a module
 * manifest (including default vars, theme tokens, prompt/regex/tag rules, and hooks).
 */
export function exportExperiencePackJson(mod: TackRoomModuleManifest): string {
  return JSON.stringify(
    {
      format: EXPERIENCE_PACK_FORMAT,
      version: EXPERIENCE_PACK_VERSION,
      exportedAt: new Date().toISOString(),
      module: {
        id: mod.id,
        name: mod.name,
        version: mod.version,
        description: mod.description,
        author: mod.author,
        source: 'custom',
        kind: mod.kind ?? 'declarative',
        ...(mod.engine ? { engine: mod.engine } : {}),
      },
    },
    null,
    2
  );
}

/**
 * Accepts either a standalone Tack Room module JSON OR a wrapped
 * `stable-experience-pack` bundle and validates through the exact same sanitizer.
 */
export function validateModuleOrExperiencePack(
  raw: unknown,
  options?: { defaultSource?: TackRoomModuleSource; forceSource?: TackRoomModuleSource }
): ModuleValidationResult & { isExperiencePack?: boolean } {
  if (isExperiencePackJson(raw)) {
    const inner = validateTackRoomModuleJson(raw.module, options);
    return inner.ok ? { ...inner, isExperiencePack: true } : inner;
  }
  return validateTackRoomModuleJson(raw, options);
}

/**
 * Fetches validated module manifests from the server's `/modules` directory.
 * Returns `available: false` on static-only hosts or offline sessions.
 */
export async function discoverServerModules(
  accessToken?: string
): Promise<{ available: boolean; modules: DiscoveredTackRoomModule[] }> {
  try {
    const headers: Record<string, string> = {};
    const safeToken = accessToken ? sanitizeHeaderValue(accessToken) : '';
    if (safeToken) headers['x-stable-token'] = safeToken;
    const resp = await fetch('/api/modules', { headers });
    if (
      resp.status === 401 &&
      resp.headers.get('x-stable-auth-required') === '1' &&
      typeof window !== 'undefined'
    ) {
      window.dispatchEvent(new CustomEvent('stable:auth-required'));
    }
    if (!resp.ok) {
      return { available: false, modules: [] };
    }
    const data = (await resp.json()) as { modules?: unknown };
    if (!Array.isArray(data.modules)) {
      return { available: true, modules: [] };
    }
    const modules: DiscoveredTackRoomModule[] = [];
    const seen = new Set<string>();
    for (const entry of data.modules) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as { filename?: unknown; manifest?: unknown };
      const filename = typeof rec.filename === 'string' ? rec.filename : '';
      if (!filename) continue;
      const checked = validateTackRoomModuleJson(rec.manifest, { defaultSource: 'custom' });
      if (!checked.ok || seen.has(checked.module.id)) continue;
      seen.add(checked.module.id);
      modules.push({
        ...checked.module,
        filename,
        origin: 'folder',
      });
    }
    return { available: true, modules };
  } catch {
    return { available: false, modules: [] };
  }
}
