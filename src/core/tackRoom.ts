/**
 * Tack Room module manifest schema, strict validator, built-in Stable registry,
 * and `/modules` discovery client.
 *
 * Modules are strictly declarative JSON + typed built-in engines (never raw eval
 * or arbitrary DOM scripts) so Tack Room stays fast, safe, and zero-bloat when off.
 */
import { stripPrototypeKeys } from './coreUtils';
import {
  buildDicePromptInstruction,
  DEFAULT_DICE_ROLL_CONFIG,
  sanitizeDiceRollConfig,
  type DiceRollConfig,
} from './diceEngine';

export type TackRoomModuleSource = 'stable' | 'custom';
export type TackRoomViewLayout = 'default' | 'compact';
export type TackRoomModuleKind = 'dice-roll' | 'status-hud' | 'declarative';
export type TackRoomModuleOrigin = 'builtin' | 'folder' | 'imported';

export interface TackRoomModuleCommand {
  trigger: string;
  description: string;
}

export interface TackRoomModuleEngine {
  /** Optional compact prompt instruction injected when the module is enabled. */
  promptHint?: string;
  /** Optional XML-like tag name (e.g. "roll_dice") the engine listens for. */
  triggerTag?: string;
  /** Optional command hints surfaced by the module. */
  commands?: TackRoomModuleCommand[];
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
  /** User-imported or folder-installed custom module snapshots. */
  customModules: TackRoomModuleManifest[];
  /** Hyper-customizable settings for the built-in Dice Roll module. */
  diceRoll?: DiceRollConfig;
}

export const TACK_ROOM_MODULE_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const TRIGGER_TAG_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/;
const MAX_CUSTOM_MODULES = 64;
const MAX_PROMPT_HINT_CHARS = 2000;
const MAX_DESCRIPTION_CHARS = 360;
const MAX_NAME_CHARS = 64;
const MAX_AUTHOR_CHARS = 48;
const MAX_VERSION_CHARS = 24;
const MAX_COMMANDS = 16;
const MAX_CONFIG_KEYS = 24;

export const DEFAULT_TACK_ROOM_SETTINGS: TackRoomSettings = {
  enabled: false,
  viewLayout: 'default',
  installedIds: ['dice-roll'],
  enabledIds: [],
  customModules: [],
  diceRoll: { ...DEFAULT_DICE_ROLL_CONFIG },
};

/**
 * First-party Stable modules shipped directly with the app.
 */
export const BUILTIN_STABLE_MODULES: readonly TackRoomModuleManifest[] = [
  {
    id: 'dice-roll',
    name: 'Dice Roll',
    version: '0.2.0',
    description:
      'Model-triggered <roll_dice=...> checks with slide-out dice tray, formulas (2d20kh1, 4d6dl1, !), DC targets, and seamless continuation.',
    author: 'Stable',
    source: 'stable',
    kind: 'dice-roll',
    engine: {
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
];

function sanitizeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeEngine(raw: unknown): TackRoomModuleEngine | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = stripPrototypeKeys(raw) as Record<string, unknown>;
  const out: TackRoomModuleEngine = {};

  if (typeof obj.promptHint === 'string' && obj.promptHint.trim()) {
    out.promptHint = obj.promptHint.trim().slice(0, MAX_PROMPT_HINT_CHARS);
  }
  if (typeof obj.triggerTag === 'string' && TRIGGER_TAG_RE.test(obj.triggerTag.trim())) {
    out.triggerTag = obj.triggerTag.trim();
  }
  if (Array.isArray(obj.commands)) {
    const cmds: TackRoomModuleCommand[] = [];
    for (const item of obj.commands) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const trigger = sanitizeString(rec.trigger, 48);
      const description = sanitizeString(rec.description, 160);
      if (trigger) cmds.push({ trigger, description });
      if (cmds.length >= MAX_COMMANDS) break;
    }
    if (cmds.length > 0) out.commands = cmds;
  }
  if (obj.config && typeof obj.config === 'object' && !Array.isArray(obj.config)) {
    const cfg: Record<string, string | number | boolean> = {};
    let count = 0;
    for (const [k, v] of Object.entries(obj.config as Record<string, unknown>)) {
      if (count >= MAX_CONFIG_KEYS) break;
      const key = k.trim();
      if (!key || key.length > 40 || key === '__proto__' || key === 'constructor' || key === 'prototype') {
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
 * Never executes code; rejects malformed IDs, missing fields, or oversized strings.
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

  return {
    enabled: obj.enabled === true,
    viewLayout: obj.viewLayout === 'compact' ? 'compact' : 'default',
    installedIds,
    enabledIds,
    customModules,
    diceRoll: sanitizeDiceRollConfig(obj.diceRoll),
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

export function getActiveDiceTriggerTag(tackRoom?: TackRoomSettings): string {
  const builtin = BUILTIN_STABLE_MODULES.find((m) => m.id === 'dice-roll');
  const tag = builtin?.engine?.triggerTag?.trim();
  if (tag && TRIGGER_TAG_RE.test(tag)) return tag;
  void tackRoom;
  return 'roll_dice';
}

/**
 * Builds compact system prompt cue text from currently enabled Tack Room modules.
 * Returns empty string immediately (zero cost) when Tack Room is off.
 */
export function getActiveTackRoomPromptHints(tackRoom?: TackRoomSettings): string {
  if (!tackRoom?.enabled) return '';
  const installed = new Set(tackRoom.installedIds);
  const enabled = new Set(tackRoom.enabledIds);
  const byId = new Map<string, TackRoomModuleManifest>();
  for (const m of BUILTIN_STABLE_MODULES) byId.set(m.id, m);
  for (const m of tackRoom.customModules) byId.set(m.id, m);

  const hints: string[] = [];
  for (const id of enabled) {
    if (!installed.has(id)) continue;
    const mod = byId.get(id);
    if (!mod) continue;
    if (mod.id === 'dice-roll' || mod.kind === 'dice-roll') {
      const cfg = getActiveDiceRollConfig(tackRoom);
      const cue = buildDicePromptInstruction(
        cfg,
        mod.engine?.promptHint,
        mod.engine?.triggerTag || 'roll_dice'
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
 * Fetches validated module manifests from the server's `/modules` directory.
 * Returns `available: false` on static-only hosts or offline sessions.
 */
export async function discoverServerModules(
  accessToken?: string
): Promise<{ available: boolean; modules: DiscoveredTackRoomModule[] }> {
  try {
    const headers: Record<string, string> = {};
    if (accessToken) headers['x-stable-token'] = accessToken;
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
