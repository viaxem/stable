import type {
  QuickReplyItem,
  RegexPlacement,
  RegexRule,
  SamplingPreset,
  StatusHudData,
  UserSettings,
} from '../types/stable';
import type { CustomCssPresetPreviewKind } from './cssPresetMeta';
import { isSafeRegexPattern } from './prose';
import { stripPrototypeKeys } from './coreUtils';
import { formatHudPromptContext } from './statusHud';

export const TACK_MODULE_SCHEMA = 'stable-module-v1' as const;
export const TACK_MODULE_MAX_BYTES = 256 * 1024;
export const TACK_MODULE_MAX_PROMPTS = 16;
export const TACK_MODULE_MAX_COMMANDS = 16;
export const TACK_MODULE_MAX_REGEX = 24;
export const TACK_MODULE_MAX_TEXT_LEN = 8000;

export type TackModulePromptSlot = 'preHistory' | 'systemPrompt' | 'authorNote' | 'postHistory';

export type TackModuleWidgetKind = 'status-hud';

const VALID_WIDGETS = new Set<TackModuleWidgetKind>(['status-hud']);

export interface TackModulePromptHook {
  id: string;
  slot: TackModulePromptSlot;
  content: string;
}

export interface TackModuleManifest {
  schema: typeof TACK_MODULE_SCHEMA;
  id: string;
  name: string;
  version: string;
  author?: string;
  category?: string;
  widget?: TackModuleWidgetKind;
  description: string;
  prompts: TackModulePromptHook[];
  commands: QuickReplyItem[];
  regexRules: RegexRule[];
}

export function isOfficialStableModule(manifest: Pick<TackModuleManifest, 'author'>): boolean {
  return (manifest.author ?? '').trim().toLowerCase() === 'stable';
}

export type TackModuleSource = 'builtin' | 'disk' | 'imported';

export interface CachedTackModule {
  manifest: TackModuleManifest;
  source: TackModuleSource;
  filename?: string;
  cachedAt: number;
}

export interface TackModuleValidationResult {
  ok: boolean;
  manifest?: TackModuleManifest;
  errors: string[];
}

const VALID_ID_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;
const VALID_SLOTS = new Set<TackModulePromptSlot>([
  'preHistory',
  'systemPrompt',
  'authorNote',
  'postHistory',
]);
const VALID_PLACEMENTS = new Set<RegexPlacement>([
  'user_input',
  'ai_output',
  'prompt',
  'display',
]);

function clampString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.slice(0, maxLen);
}

/**
 * Validates and sanitizes an untrusted Tack Module JSON object.
 * Strictly strips prototype keys, enforces field/count limits, rejects unsafe regex patterns,
 * and ignores any arbitrary code fields (zero eval).
 */
export function validateTackModule(raw: unknown): TackModuleValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['Module must be a JSON object.'] };
  }

  const obj = stripPrototypeKeys(raw as Record<string, unknown>) as Record<string, unknown>;
  if (obj.schema !== TACK_MODULE_SCHEMA) {
    errors.push(`Unsupported schema (expected "${TACK_MODULE_SCHEMA}").`);
  }

  const id = typeof obj.id === 'string' ? obj.id.trim().toLowerCase() : '';
  if (!VALID_ID_RE.test(id)) {
    errors.push('Module id must be 2–64 lowercase letters, digits, hyphens, or underscores.');
  }

  const name = clampString(obj.name, 80).trim();
  if (!name) errors.push('Module name is required.');

  const version = clampString(obj.version || '1.0.0', 24).trim() || '1.0.0';
  const author = clampString(obj.author, 60).trim() || undefined;
  const category = clampString(obj.category, 32).trim() || undefined;
  const rawWidget = typeof obj.widget === 'string' ? obj.widget.trim() : '';
  const widget = VALID_WIDGETS.has(rawWidget as TackModuleWidgetKind)
    ? (rawWidget as TackModuleWidgetKind)
    : undefined;
  const description = clampString(obj.description, 400).trim();

  const prompts: TackModulePromptHook[] = [];
  if (obj.prompts !== undefined) {
    if (!Array.isArray(obj.prompts)) {
      errors.push('prompts must be an array.');
    } else {
      if (obj.prompts.length > TACK_MODULE_MAX_PROMPTS) {
        errors.push(`Too many prompt hooks (max ${TACK_MODULE_MAX_PROMPTS}).`);
      }
      obj.prompts.slice(0, TACK_MODULE_MAX_PROMPTS).forEach((entry, idx) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.push(`prompts[${idx}] must be an object.`);
          return;
        }
        const rec = entry as Record<string, unknown>;
        const slot = rec.slot as TackModulePromptSlot;
        const content = clampString(rec.content, TACK_MODULE_MAX_TEXT_LEN).trim();
        if (!VALID_SLOTS.has(slot)) {
          errors.push(`prompts[${idx}].slot is invalid.`);
          return;
        }
        if (!content) {
          errors.push(`prompts[${idx}].content cannot be empty.`);
          return;
        }
        const hookId = clampString(rec.id, 64).trim() || `${id}-prompt-${idx}`;
        prompts.push({ id: hookId, slot, content });
      });
    }
  }

  const commands: QuickReplyItem[] = [];
  if (obj.commands !== undefined) {
    if (!Array.isArray(obj.commands)) {
      errors.push('commands must be an array.');
    } else {
      if (obj.commands.length > TACK_MODULE_MAX_COMMANDS) {
        errors.push(`Too many commands (max ${TACK_MODULE_MAX_COMMANDS}).`);
      }
      obj.commands.slice(0, TACK_MODULE_MAX_COMMANDS).forEach((entry, idx) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.push(`commands[${idx}] must be an object.`);
          return;
        }
        const rec = entry as Record<string, unknown>;
        const label = clampString(rec.label, 48).trim();
        const command = clampString(rec.command, 1000).trim();
        if (!label || !command) {
          errors.push(`commands[${idx}] requires label and command.`);
          return;
        }
        const cmdId = clampString(rec.id, 64).trim() || `${id}-cmd-${idx}`;
        commands.push({
          id: `mod:${id}:${cmdId}`,
          label,
          command,
          autoSend: Boolean(rec.autoSend),
        });
      });
    }
  }

  const regexRules: RegexRule[] = [];
  if (obj.regexRules !== undefined) {
    if (!Array.isArray(obj.regexRules)) {
      errors.push('regexRules must be an array.');
    } else {
      if (obj.regexRules.length > TACK_MODULE_MAX_REGEX) {
        errors.push(`Too many regex rules (max ${TACK_MODULE_MAX_REGEX}).`);
      }
      obj.regexRules.slice(0, TACK_MODULE_MAX_REGEX).forEach((entry, idx) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.push(`regexRules[${idx}] must be an object.`);
          return;
        }
        const rec = entry as Record<string, unknown>;
        const ruleName = clampString(rec.name, 80).trim() || `${name} rule ${idx + 1}`;
        const pattern = clampString(rec.pattern, 400);
        const flags = clampString(rec.flags, 10).replace(/[^gimsuy]/g, '');
        const replacement = clampString(rec.replacement, 1000);
        if (!pattern || !isSafeRegexPattern(pattern)) {
          errors.push(`regexRules[${idx}] has an empty or unsafe regex pattern.`);
          return;
        }
        try {
          new RegExp(pattern, flags);
        } catch {
          errors.push(`regexRules[${idx}] has invalid regex syntax.`);
          return;
        }
        const rawPlacements = Array.isArray(rec.placements) ? rec.placements : ['display'];
        const placements = rawPlacements.filter(
          (p): p is RegexPlacement => typeof p === 'string' && VALID_PLACEMENTS.has(p as RegexPlacement)
        );
        if (placements.length === 0) {
          errors.push(`regexRules[${idx}] needs at least one valid placement.`);
          return;
        }
        const ruleId = clampString(rec.id, 64).trim() || `${id}-rx-${idx}`;
        regexRules.push({
          id: `mod:${id}:${ruleId}`,
          name: ruleName,
          pattern,
          flags,
          replacement,
          placements,
          enabled: rec.enabled !== false,
        });
      });
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: [],
    manifest: {
      schema: TACK_MODULE_SCHEMA,
      id,
      name,
      version,
      ...(author ? { author } : {}),
      ...(category ? { category } : {}),
      ...(widget ? { widget } : {}),
      description,
      prompts,
      commands,
      regexRules,
    },
  };
}

/**
 * Bundled starter packs mirroring /modules/*.stblmod.json so Tack Room works even offline/static.
 */
export const BUNDLED_STARTER_MODULES: readonly TackModuleManifest[] = [
  {
    schema: TACK_MODULE_SCHEMA,
    id: 'status-hud',
    name: 'Status HUD',
    version: '1.0.0',
    author: 'Stable',
    category: 'hud',
    widget: 'status-hud',
    description:
      "Appends a compact inline status card (location, mood, condition, inventory) at the end of replies and unlocks the interactive Status HUD UI inside chat.",
    prompts: [
      {
        id: 'status-hud-note',
        slot: 'authorNote',
        content:
          'At the very end of each reply, include a concise ```hud block with these 4 lines only:\nLocation: <current place>\nMood: <character emotional state>\nCondition: <physical state>\nHolding: <notable items or none>',
      },
    ],
    commands: [
      {
        id: 'mod:status-hud:status-hud-cmd',
        label: 'Refresh HUD',
        command: '*\\guide Include an updated ```hud status card reflecting the latest turn.',
        autoSend: true,
      },
    ],
    regexRules: [
      {
        id: 'mod:status-hud:status-hud-trim',
        name: 'Clean trailing spaces before HUD',
        pattern: '\\n{3,}```hud',
        flags: 'g',
        replacement: '\n\n```hud',
        placements: ['display'],
        enabled: true,
      },
    ],
  },
  {
    schema: TACK_MODULE_SCHEMA,
    id: 'affinity-tracker',
    name: 'Affinity & Bond Tracker',
    version: '1.0.0',
    author: 'Stable',
    category: 'tracker',
    description:
      'Tracks evolving trust, tension, and rapport between {{char}} and {{user}} with subtle behavioral cues and a quick check command.',
    prompts: [
      {
        id: 'affinity-note',
        slot: 'authorNote',
        content:
          'Reflect the evolving bond and trust between {{char}} and {{user}} naturally through body language, eye contact, hesitation, and word choice. Do not jump straight to extreme devotion or hostility without earned moments.',
      },
    ],
    commands: [
      {
        id: 'mod:affinity-tracker:affinity-cmd',
        label: 'Check Bond',
        command:
          '*\\side Summarize the current trust, tension, and unspoken feeling between {{char}} and {{user}} in 3 short bullets.',
        autoSend: true,
      },
    ],
    regexRules: [],
  },
  {
    schema: TACK_MODULE_SCHEMA,
    id: 'slow-burn-pacer',
    name: 'Slow-Burn Beat Pacer',
    version: '1.0.0',
    author: 'Stable',
    category: 'pacing',
    description:
      'Keeps scenes grounded and unhurried—lingering on subtext, sensory detail, and natural back-and-forth instead of rushing plot beats.',
    prompts: [
      {
        id: 'slow-burn-pre',
        slot: 'preHistory',
        content:
          'Pacing directive: Advance the scene one natural beat at a time. Leave room for {{user}} to react and speak. Favor subtext, small pauses, and concrete sensory details over rapid time skips or dramatic monologues.',
      },
    ],
    commands: [
      {
        id: 'mod:slow-burn-pacer:slow-burn-cmd',
        label: 'Hold Beat',
        command:
          '*\\guide Slow the pacing slightly; linger on atmosphere and subtext instead of resolving the moment.',
        autoSend: true,
      },
    ],
    regexRules: [],
  },
  {
    schema: TACK_MODULE_SCHEMA,
    id: 'scene-stamp',
    name: 'Scene Time & Weather Stamp',
    version: '1.0.0',
    author: 'Stable',
    category: 'atmosphere',
    description:
      'Adds crisp one-line time and weather markers when scenes shift, plus quick timeskip and weather cue commands.',
    prompts: [
      {
        id: 'scene-stamp-post',
        slot: 'postHistory',
        content:
          'Whenever the scene transitions to a new location or notable time passes, begin the reply with a single compact italicized marker line like: *[Evening · Light Rain · Harbor District]*.',
      },
    ],
    commands: [
      {
        id: 'mod:scene-stamp:scene-stamp-skip',
        label: 'Time Skip',
        command: '---\n*Later that evening...*',
        autoSend: false,
      },
      {
        id: 'mod:scene-stamp:scene-stamp-weather',
        label: 'Weather Cue',
        command: '*\\guide Note a subtle shift in time, lighting, or weather in the opening line.',
        autoSend: true,
      },
    ],
    regexRules: [
      {
        id: 'mod:scene-stamp:scene-stamp-hr',
        name: 'Normalize wide scene dividers',
        pattern: '^\\*{3,}$',
        flags: 'gm',
        replacement: '---',
        placements: ['display'],
        enabled: true,
      },
    ],
  },
];

export interface ComposedModuleHooks {
  preset: SamplingPreset;
  regexRules: RegexRule[] | undefined;
  quickReplies: QuickReplyItem[] | undefined;
  activeCount: number;
  statusHudActive: boolean;
}

/**
 * Pure, non-destructive hook composition for active Tack Room modules.
 * Fast-path: returns exact input object references with zero allocations when Tack Room is OFF
 * or when no modules are installed.
 */
export function composeActiveModuleHooks(params: {
  settings: Pick<UserSettings, 'tackRoomEnabled' | 'installedModuleIds' | 'regexRules' | 'quickReplies'>;
  preset: SamplingPreset;
  cachedModules: readonly CachedTackModule[];
  hudState?: StatusHudData;
}): ComposedModuleHooks {
  const { settings, preset, cachedModules, hudState } = params;
  if (
    !settings.tackRoomEnabled ||
    !settings.installedModuleIds ||
    settings.installedModuleIds.length === 0 ||
    cachedModules.length === 0
  ) {
    return {
      preset,
      regexRules: settings.regexRules,
      quickReplies: settings.quickReplies,
      activeCount: 0,
      statusHudActive: false,
    };
  }

  const installedSet = new Set(settings.installedModuleIds);
  const active = cachedModules.filter((entry) => installedSet.has(entry.manifest.id));
  if (active.length === 0) {
    return {
      preset,
      regexRules: settings.regexRules,
      quickReplies: settings.quickReplies,
      activeCount: 0,
      statusHudActive: false,
    };
  }

  const preParts: string[] = [];
  const sysParts: string[] = [];
  const noteParts: string[] = [];
  const postParts: string[] = [];
  const extraRegex: RegexRule[] = [];
  const extraCommands: QuickReplyItem[] = [];
  let statusHudActive = false;

  for (const entry of active) {
    const m = entry.manifest;
    if (m.widget === 'status-hud' || m.id === 'status-hud') {
      statusHudActive = true;
    }
    for (const hook of m.prompts) {
      if (hook.slot === 'preHistory') preParts.push(hook.content);
      else if (hook.slot === 'systemPrompt') sysParts.push(hook.content);
      else if (hook.slot === 'authorNote') noteParts.push(hook.content);
      else if (hook.slot === 'postHistory') postParts.push(hook.content);
    }
    for (const rx of m.regexRules) extraRegex.push(rx);
    for (const cmd of m.commands) extraCommands.push(cmd);
  }

  if (statusHudActive && hudState && hudState.fields.length > 0) {
    const hudBlock = formatHudPromptContext(hudState);
    if (hudBlock) noteParts.push(hudBlock);
  }

  const appendBlock = (base: string | undefined, parts: string[]): string | undefined => {
    if (parts.length === 0) return base;
    const trimmedBase = (base ?? '').trim();
    const joined = parts.join('\n\n');
    return trimmedBase ? `${trimmedBase}\n\n${joined}` : joined;
  };

  const nextPreset =
    preParts.length || sysParts.length || noteParts.length || postParts.length
      ? {
          ...preset,
          preHistoryInstructions: appendBlock(preset.preHistoryInstructions, preParts),
          systemPrompt: appendBlock(preset.systemPrompt, sysParts) ?? '',
          authorNote: appendBlock(preset.authorNote, noteParts) ?? '',
          postHistoryInstructions: appendBlock(preset.postHistoryInstructions, postParts) ?? '',
        }
      : preset;

  const nextRegexRules =
    extraRegex.length > 0
      ? [...(settings.regexRules ?? []), ...extraRegex]
      : settings.regexRules;

  const nextQuickReplies =
    extraCommands.length > 0
      ? [...(settings.quickReplies ?? []), ...extraCommands]
      : settings.quickReplies;

  return {
    preset: nextPreset,
    regexRules: nextRegexRules,
    quickReplies: nextQuickReplies,
    activeCount: active.length,
    statusHudActive,
  };
}

export interface MergeModuleCatalogOptions {
  /**
   * When true, scannedDisk is treated as the authoritative contents of /modules:
   * deleted disk/builtin packs are removed and BUNDLED_STARTER_MODULES are not re-injected.
   */
  authoritativeDiskScan?: boolean;
  /**
   * When false, skips seeding BUNDLED_STARTER_MODULES (used when restoring a previously disk-synced locker).
   */
  includeBuiltins?: boolean;
}

/**
 * Merges bundled, disk-scanned, and user-imported module catalogs by ID.
 * Priority: disk overrides bundled/imported with same ID; authoritative disk scans prune removed files.
 */
export function mergeModuleCatalogs(
  existing: readonly CachedTackModule[],
  scannedDisk: readonly CachedTackModule[],
  options: MergeModuleCatalogOptions = {}
): CachedTackModule[] {
  const byId = new Map<string, CachedTackModule>();
  const now = Date.now();
  const authoritative = Boolean(options.authoritativeDiskScan);
  const includeBuiltins = options.includeBuiltins !== false && !authoritative;

  if (includeBuiltins) {
    for (const manifest of BUNDLED_STARTER_MODULES) {
      byId.set(manifest.id, { manifest, source: 'builtin', cachedAt: now });
    }
  }

  for (const entry of existing) {
    if (entry.source === 'imported') {
      byId.set(entry.manifest.id, entry);
    } else if (!authoritative && (entry.source === 'disk' || entry.source === 'builtin')) {
      byId.set(entry.manifest.id, entry);
    }
  }

  for (const diskEntry of scannedDisk) {
    byId.set(diskEntry.manifest.id, diskEntry);
  }

  return Array.from(byId.values()).sort((a, b) =>
    a.manifest.name.localeCompare(b.manifest.name, undefined, { sensitivity: 'base' })
  );
}

export type TackRoomFxKind =
  | 'scanline'
  | 'glass'
  | 'drafting'
  | 'ink'
  | 'prism'
  | 'velvet'
  | 'lantern';

/**
 * Maps each of Stable's 21 layout presets to a distinct Tack Room activation animation.
 */
export function getLayoutTackFxKind(
  layoutId?: string,
  previewKind?: CustomCssPresetPreviewKind
): TackRoomFxKind {
  if (layoutId === 'phosphor' || layoutId === 'cyberdeck' || previewKind === 'terminal' || previewKind === 'cyberdeck') {
    return 'scanline';
  }
  if (layoutId === 'liquid-glass' || layoutId === 'floating-dock' || layoutId === 'soft-tactile' || previewKind === 'liquid' || previewKind === 'dock' || previewKind === 'tactile') {
    return 'glass';
  }
  if (layoutId === 'wireframe' || layoutId === 'ribbon-ledger' || layoutId === 'split-deck' || previewKind === 'wireframe' || previewKind === 'ledger' || previewKind === 'splitdeck') {
    return 'drafting';
  }
  if (layoutId === 'vellum' || layoutId === 'manuscript' || layoutId === 'broadsheet' || layoutId === 'obsidian-ink' || layoutId === 'gallery-zine' || previewKind === 'vellum' || previewKind === 'manuscript' || previewKind === 'broadsheet' || previewKind === 'ink' || previewKind === 'zine') {
    return 'ink';
  }
  if (layoutId === 'prism-grid' || layoutId === 'bubbles' || layoutId === 'relay' || layoutId === 'strife' || previewKind === 'prism') {
    return 'prism';
  }
  if (layoutId === 'velvet-stage' || layoutId === 'atelier-rail' || layoutId === 'telegraph' || previewKind === 'stage' || previewKind === 'rail') {
    return 'velvet';
  }
  return 'lantern';
}

export function getTackFxLabel(fx: TackRoomFxKind): string {
  switch (fx) {
    case 'scanline':
      return 'Phosphor scanline sync';
    case 'glass':
      return 'Frosted refraction bloom';
    case 'drafting':
      return 'Drafting crosshair lock';
    case 'ink':
      return 'Ink-stamp settle';
    case 'prism':
      return 'Prism facet flash';
    case 'velvet':
      return 'Stage curtain glow';
    case 'lantern':
    default:
      return 'Terracotta lantern pulse';
  }
}

export function summarizeModuleHooks(manifest: TackModuleManifest): string {
  const parts: string[] = [`v${manifest.version}`];
  if (manifest.widget) {
    parts.push('Interactive UI');
  }
  if (manifest.prompts.length > 0) {
    parts.push(`${manifest.prompts.length} prompt${manifest.prompts.length === 1 ? '' : 's'}`);
  }
  if (manifest.commands.length > 0) {
    parts.push(`${manifest.commands.length} command${manifest.commands.length === 1 ? '' : 's'}`);
  }
  if (manifest.regexRules.length > 0) {
    parts.push(`${manifest.regexRules.length} regex`);
  }
  return parts.join(' · ');
}
