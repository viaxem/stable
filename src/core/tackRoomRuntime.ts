/**
 * Compiled Tack Room runtime & zero-overhead hook dispatcher.
 *
 * Pre-compiles active module manifests into cached lookup tables and safe Regex
 * rules using a BoundedCache so disabled sessions execute a single boolean check
 * and enabled sessions stay sub-millisecond per turn.
 */
import type { RegexRule } from '../types/sable';
import { BoundedCache } from './coreUtils';
import { runLoreScript } from './loreScript';
import {
  getActiveTackRoomModules,
  type TackRoomHeaderAction,
  type TackRoomHudWidget,
  type TackRoomModuleCommand,
  type TackRoomModuleManifest,
  type TackRoomPromptRule,
  type TackRoomSettings,
  type TackRoomTagRule,
} from './tackRoom';

export interface CompiledTackRoomCommand extends TackRoomModuleCommand {
  moduleId: string;
  moduleName: string;
}

export interface CompiledTackRoomHeaderAction extends TackRoomHeaderAction {
  moduleId: string;
  moduleName: string;
}

export interface CompiledTackRoomHudWidget extends TackRoomHudWidget {
  moduleId: string;
  moduleName: string;
}

export interface CompiledTackRoomScript {
  moduleId: string;
  moduleName: string;
  code: string;
}

export interface CompiledTackRoomRuntime {
  key: string;
  active: boolean;
  modules: TackRoomModuleManifest[];
  promptRules: Array<TackRoomPromptRule & { moduleId: string; moduleName: string }>;
  regexRules: RegexRule[];
  tagRules: Array<TackRoomTagRule & { moduleId: string; moduleName: string }>;
  commands: CompiledTackRoomCommand[];
  headerActions: CompiledTackRoomHeaderAction[];
  hudWidgets: CompiledTackRoomHudWidget[];
  topMeters: CompiledTackRoomHudWidget[];
  sideWidgets: CompiledTackRoomHudWidget[];
  scripts: CompiledTackRoomScript[];
}

export const EMPTY_TACK_ROOM_RUNTIME: CompiledTackRoomRuntime = Object.freeze({
  key: 'off',
  active: false,
  modules: [],
  promptRules: [],
  regexRules: [],
  tagRules: [],
  commands: [],
  headerActions: [],
  hudWidgets: [],
  topMeters: [],
  sideWidgets: [],
  scripts: [],
});

const RUNTIME_CACHE = new BoundedCache<string, CompiledTackRoomRuntime>(16);

function computeTackRoomCacheKey(tackRoom: TackRoomSettings): string {
  const enabledKey = tackRoom.enabledIds.join(',');
  const installedKey = tackRoom.installedIds.join(',');
  const customHash = JSON.stringify(tackRoom.customModules);
  return `${installedKey}|${enabledKey}|${customHash}`;
}

/**
 * Compiles enabled Tack Room modules into cached runtime hook lists.
 * Returns `EMPTY_TACK_ROOM_RUNTIME` immediately when disabled.
 */
export function compileTackRoomRuntime(
  tackRoom: TackRoomSettings | undefined
): CompiledTackRoomRuntime {
  if (!tackRoom?.enabled || tackRoom.enabledIds.length === 0) {
    return EMPTY_TACK_ROOM_RUNTIME;
  }
  const key = computeTackRoomCacheKey(tackRoom);
  const hit = RUNTIME_CACHE.get(key);
  if (hit) return hit;

  const modules = getActiveTackRoomModules(tackRoom);
  if (modules.length === 0) {
    return EMPTY_TACK_ROOM_RUNTIME;
  }

  const promptRules: CompiledTackRoomRuntime['promptRules'] = [];
  const regexRules: RegexRule[] = [];
  const tagRules: CompiledTackRoomRuntime['tagRules'] = [];
  const commands: CompiledTackRoomCommand[] = [];
  const headerActions: CompiledTackRoomHeaderAction[] = [];
  const hudWidgets: CompiledTackRoomHudWidget[] = [];
  const topMeters: CompiledTackRoomHudWidget[] = [];
  const sideWidgets: CompiledTackRoomHudWidget[] = [];
  const scripts: CompiledTackRoomScript[] = [];

  for (const mod of modules) {
    const eng = mod.engine;
    if (!eng) continue;
    if (eng.promptRules) {
      for (const r of eng.promptRules) {
        if (r.enabled === false || !r.content.trim()) continue;
        promptRules.push({ ...r, moduleId: mod.id, moduleName: mod.name });
      }
    }
    if (eng.regexRules) {
      for (const rx of eng.regexRules) {
        if (rx.enabled === false || !rx.pattern) continue;
        regexRules.push({
          id: `tr:${mod.id}:${rx.id}`,
          name: rx.label || `${mod.name} (${rx.id})`,
          pattern: rx.pattern,
          flags: rx.flags || 'g',
          replacement: rx.replacement,
          placements: rx.placements,
          enabled: true,
        });
      }
    }
    if (eng.tagRules) {
      for (const tr of eng.tagRules) {
        if (tr.enabled === false) continue;
        tagRules.push({ ...tr, moduleId: mod.id, moduleName: mod.name });
      }
    }
    if (eng.commands && mod.id !== 'dice-roll') {
      for (const cmd of eng.commands) {
        commands.push({ ...cmd, moduleId: mod.id, moduleName: mod.name });
      }
    }
    if (eng.headerActions) {
      for (const ha of eng.headerActions) {
        headerActions.push({ ...ha, moduleId: mod.id, moduleName: mod.name });
      }
    }
    if (eng.hudWidgets) {
      for (const hw of eng.hudWidgets) {
        const compiled: CompiledTackRoomHudWidget = {
          ...hw,
          moduleId: mod.id,
          moduleName: mod.name,
        };
        hudWidgets.push(compiled);
        if (hw.slot === 'side-drawer') sideWidgets.push(compiled);
        else topMeters.push(compiled);
      }
    }
    if (eng.script?.trim()) {
      scripts.push({ moduleId: mod.id, moduleName: mod.name, code: eng.script });
    }
  }

  const runtime: CompiledTackRoomRuntime = {
    key,
    active: true,
    modules,
    promptRules,
    regexRules,
    tagRules,
    commands,
    headerActions,
    hudWidgets,
    topMeters,
    sideWidgets,
    scripts,
  };
  RUNTIME_CACHE.set(key, runtime);
  return runtime;
}

/**
 * Merges user regex rules with active Tack Room module regex rules without
 * allocating a new array when no module rules exist.
 */
export function mergeRegexRules(
  baseRules: RegexRule[] | undefined,
  tackRoom: TackRoomSettings | undefined
): RegexRule[] | undefined {
  const runtime = compileTackRoomRuntime(tackRoom);
  if (runtime.regexRules.length === 0) return baseRules;
  return baseRules && baseRules.length > 0
    ? [...baseRules, ...runtime.regexRules]
    : runtime.regexRules;
}

export interface TagCaptureResult {
  cleanedText: string;
  variablePatch: Record<string, string>;
  capturedCount: number;
}

const TAG_REGEX_CACHE = new BoundedCache<string, RegExp>(64);

function getTagPairRegex(tag: string): RegExp {
  const cached = TAG_REGEX_CACHE.get(tag);
  if (cached) {
    cached.lastIndex = 0;
    return cached;
  }
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = new RegExp(`<${escaped}(?:=([^<>\\n]{0,240})|>([\\s\\S]{0,400}?)<\\/${escaped})\\s*>?`, 'gi');
  TAG_REGEX_CACHE.set(tag, rx);
  return rx;
}

/**
 * Evaluates declarative custom tag rules against model output text.
 * Supports:
 * - `<tag=value>` (compact attribute syntax)
 * - `<tag>value</tag>` (paired tag syntax)
 * Safely ignores fenced code blocks so documentation examples never mutate variables.
 */
export function applyTackRoomTagRules(
  rawText: string,
  runtime: CompiledTackRoomRuntime
): TagCaptureResult {
  if (!runtime.active || runtime.tagRules.length === 0 || !rawText || rawText.indexOf('<') === -1) {
    return { cleanedText: rawText, variablePatch: {}, capturedCount: 0 };
  }

  const variablePatch: Record<string, string> = {};
  let capturedCount = 0;
  const parts = rawText.split(/(```[\s\S]*?```)/g);

  for (let p = 0; p < parts.length; p += 2) {
    let chunk = parts[p];
    if (!chunk || chunk.indexOf('<') === -1) continue;
    for (const rule of runtime.tagRules) {
      const rx = getTagPairRegex(rule.tag);
      rx.lastIndex = 0;
      chunk = chunk.replace(rx, (_full, attrVal: string | undefined, innerVal: string | undefined) => {
        const value = (attrVal ?? innerVal ?? '').trim().slice(0, 240);
        capturedCount++;
        if (rule.varKey && value) {
          variablePatch[rule.varKey] = value;
        }
        if (rule.mode === 'callout') {
          const tpl = rule.template?.trim() || `${rule.tag}: {{value}}`;
          const rendered = tpl
            .replace(/\{\{\s*value\s*\}\}/gi, value)
            .replace(/\{\{\s*tag\s*\}\}/gi, rule.tag);
          return `\n> *${rendered}*\n`;
        }
        return '';
      });
    }
    parts[p] = chunk;
  }

  const cleanedText = parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleanedText, variablePatch, capturedCount };
}

export interface TackRoomScriptEvalOutput {
  personalityAppend: string;
  scenarioAppend: string;
  systemAppend: string;
  variablePatch: Record<string, string>;
  deletedVars: string[];
  logs: string[];
  errors: Array<{ moduleId: string; moduleName: string; error: string }>;
}

/**
 * Evaluates prompt injection rules (keyword-gated) and sandboxed LoreScript
 * blocks from active Tack Room modules in deterministic order.
 */
export function evaluateTackRoomHooks(params: {
  runtime: CompiledTackRoomRuntime;
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  characterName: string;
  characterDescription?: string;
  characterPersonality?: string;
  characterScenario?: string;
  chatVariables?: Record<string, string>;
  singleModuleScript?: { moduleId: string; moduleName: string; code: string };
}): TackRoomScriptEvalOutput {
  const {
    runtime,
    messages,
    characterName,
    characterDescription,
    characterPersonality,
    characterScenario,
    chatVariables,
    singleModuleScript,
  } = params;

  const out: TackRoomScriptEvalOutput = {
    personalityAppend: '',
    scenarioAppend: '',
    systemAppend: '',
    variablePatch: {},
    deletedVars: [],
    logs: [],
    errors: [],
  };

  if (!singleModuleScript && !runtime.active) return out;

  const recentJoined = messages
    .slice(-6)
    .map((m) => m.content)
    .join('\n')
    .toLowerCase();

  if (!singleModuleScript && runtime.promptRules.length > 0) {
    const sysBits: string[] = [];
    for (const pr of runtime.promptRules) {
      if (pr.keys && pr.keys.length > 0) {
        const matched = pr.keys.some((k) => recentJoined.includes(k.toLowerCase()));
        if (!matched) continue;
      }
      if (pr.position === 'before_char' || pr.position === 'after_char') {
        out.scenarioAppend = [out.scenarioAppend, pr.content].filter(Boolean).join('\n');
      } else {
        sysBits.push(pr.content);
      }
    }
    if (sysBits.length > 0) out.systemAppend = sysBits.join('\n');
  }

  const scriptsToRun = singleModuleScript ? [singleModuleScript] : runtime.scripts;
  if (scriptsToRun.length === 0) return out;

  const workingVars: Record<string, string> = { ...(chatVariables ?? {}) };
  const deletedSet = new Set<string>();

  for (const script of scriptsToRun) {
    const res = runLoreScript({
      scriptCode: script.code,
      messages,
      characterName,
      characterDescription,
      characterPersonality,
      characterScenario,
      chatVariables: workingVars,
    });
    if (res.personalityAppend) {
      out.personalityAppend = [out.personalityAppend, res.personalityAppend]
        .filter(Boolean)
        .join('\n');
    }
    if (res.scenarioAppend) {
      out.scenarioAppend = [out.scenarioAppend, res.scenarioAppend].filter(Boolean).join('\n');
    }
    for (const [k, v] of Object.entries(res.variablePatch)) {
      workingVars[k] = v;
      out.variablePatch[k] = v;
      deletedSet.delete(k);
    }
    for (const dk of res.deletedVars) {
      delete workingVars[dk];
      delete out.variablePatch[dk];
      deletedSet.add(dk);
    }
    for (const line of res.logs) {
      out.logs.push(`[${script.moduleName}] ${line}`);
    }
    if (res.error) {
      out.errors.push({
        moduleId: script.moduleId,
        moduleName: script.moduleName,
        error: res.error,
      });
    }
  }
  out.deletedVars = Array.from(deletedSet);
  return out;
}

/**
 * Resolves a HUD widget's display string/value from branch chatVariables,
 * falling back to its declared `defaultValue`.
 */
export function resolveHudWidgetValue(
  widget: TackRoomHudWidget,
  chatVariables: Record<string, string> | undefined
): string {
  const raw = chatVariables?.[widget.varKey];
  if (raw !== undefined && raw !== '') return raw;
  return widget.defaultValue ?? '';
}

export function resolveHudWidgetMax(
  widget: TackRoomHudWidget,
  chatVariables: Record<string, string> | undefined
): number {
  if (widget.maxVarKey) {
    const parsed = Number.parseFloat(chatVariables?.[widget.maxVarKey] ?? '');
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return widget.max && widget.max > 0 ? widget.max : 100;
}
