/**
 * Compiled Tack Room runtime & zero-overhead hook dispatcher.
 *
 * Supports:
 * - Global + per-character pinned module merging (`resolveEffectiveTackRoomSettings`)
 * - Opt-in allowlisted scoped theme tokens (light/dark aware)
 * - Relative/list/checklist/nested tag operations (`delta_var`, `list_diff`, `checklist_add`)
 * - Interactive in-message tag emitters (`choice`, `skill_check`, `card`, `mood`)
 * - Conditional template interpolation (`{{var:key}}`, `{{if var:key}}...{{/if}}`)
 * - Sandboxed zero-eval LoreScript v2 lifecycle hooks (`onPrompt`, `onUserSend`,
 *   `onTagCaptured`, `onTurnEnd`, `onCommand`) with safe UI/audio/theme/dice capabilities
 */
import type { CharacterCard, RegexRule } from '../types/stable';
import { BoundedCache } from './coreUtils';
import type { TackRoomAudioCueName } from './audioCues';
import {
  runLoreScript,
  type LoreScriptHookEvent,
  type LoreScriptToastEvent,
} from './loreScript';
import {
  formatCardMarker,
  formatCheckMarker,
  formatChoiceMarker,
  formatDeltaMarker,
  parseTagAttributes,
} from './tackRoomBlocks';
import {
  getActiveTackRoomModules,
  type CharacterTackRoomPin,
  type ScopedThemeTokens,
  type TackRoomHeaderAction,
  type TackRoomHudTone,
  type TackRoomHudWidget,
  type TackRoomLifecycleHooks,
  type TackRoomModuleCommand,
  type TackRoomModuleManifest,
  type TackRoomPromptRule,
  type TackRoomSettings,
  type TackRoomTagRule,
} from './tackRoom';
import {
  applyTackRoomVarOp,
  interpolateTackRoomTemplate,
  isValidVarKey,
} from './tackRoomVars';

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
  hooks?: TackRoomLifecycleHooks;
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
  lifecycleHooks: Record<
    Exclude<LoreScriptHookEvent, 'onPrompt'>,
    Array<{ moduleId: string; moduleName: string; code: string }>
  >;
  defaultVars: Record<string, string>;
  themeTokensLight: Record<string, string>;
  themeTokensDark: Record<string, string>;
}

const EMPTY_HOOKS: CompiledTackRoomRuntime['lifecycleHooks'] = Object.freeze({
  onUserSend: [],
  onTagCaptured: [],
  onTurnEnd: [],
  onCommand: [],
});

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
  lifecycleHooks: EMPTY_HOOKS,
  defaultVars: {},
  themeTokensLight: {},
  themeTokensDark: {},
});

const RUNTIME_CACHE = new BoundedCache<string, CompiledTackRoomRuntime>(24);

/**
 * Merges global Tack Room settings with an active character's optional pin
 * configuration. Character pins can auto-mount modules, suppress specific
 * globals, and opt in module theme tokens for that character only.
 */
export function resolveEffectiveTackRoomSettings(
  globalTackRoom: TackRoomSettings | undefined,
  characterPin: CharacterTackRoomPin | undefined
): TackRoomSettings | undefined {
  if (!characterPin) return globalTackRoom;
  const hasPins = Boolean(
    characterPin.moduleIds?.length ||
      characterPin.disabledModuleIds?.length ||
      characterPin.themeOptInIds?.length
  );
  if (!hasPins) return globalTackRoom;

  const base: TackRoomSettings = globalTackRoom ?? {
    enabled: false,
    viewLayout: 'default',
    installedIds: ['dice-roll'],
    enabledIds: [],
    themeOptInIds: [],
    customModules: [],
  };

  const disabledSet = new Set(characterPin.disabledModuleIds ?? []);
  const installedSet = new Set(base.installedIds);
  const enabledSet = new Set(base.enabledIds.filter((id) => !disabledSet.has(id)));
  const themeOptInSet = new Set(base.themeOptInIds ?? []);

  for (const id of characterPin.moduleIds ?? []) {
    if (disabledSet.has(id)) continue;
    installedSet.add(id);
    enabledSet.add(id);
  }
  for (const id of characterPin.themeOptInIds ?? []) {
    if (!disabledSet.has(id)) themeOptInSet.add(id);
  }

  return {
    ...base,
    enabled: base.enabled || enabledSet.size > 0,
    installedIds: Array.from(installedSet),
    enabledIds: Array.from(enabledSet),
    themeOptInIds: Array.from(themeOptInSet),
  };
}

function mergeScopedTokens(
  target: Record<string, string>,
  source: ScopedThemeTokens['light'] | undefined
): void {
  if (!source) return;
  for (const [k, v] of Object.entries(source)) {
    target[k] = v;
  }
}

function computeTackRoomCacheKey(tackRoom: TackRoomSettings): string {
  const enabledKey = tackRoom.enabledIds.join(',');
  const installedKey = tackRoom.installedIds.join(',');
  const themeKey = (tackRoom.themeOptInIds ?? []).join(',');
  const customHash =
    tackRoom.customModules.length > 0 ? JSON.stringify(tackRoom.customModules) : '';
  return `${installedKey}|${enabledKey}|${themeKey}|${customHash}`;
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

  const themeOptIn = new Set(tackRoom.themeOptInIds ?? []);
  const promptRules: CompiledTackRoomRuntime['promptRules'] = [];
  const regexRules: RegexRule[] = [];
  const tagRules: CompiledTackRoomRuntime['tagRules'] = [];
  const commands: CompiledTackRoomCommand[] = [];
  const headerActions: CompiledTackRoomHeaderAction[] = [];
  const hudWidgets: CompiledTackRoomHudWidget[] = [];
  const topMeters: CompiledTackRoomHudWidget[] = [];
  const sideWidgets: CompiledTackRoomHudWidget[] = [];
  const scripts: CompiledTackRoomScript[] = [];
  const lifecycleHooks: CompiledTackRoomRuntime['lifecycleHooks'] = {
    onUserSend: [],
    onTagCaptured: [],
    onTurnEnd: [],
    onCommand: [],
  };
  const defaultVars: Record<string, string> = {};
  const themeTokensLight: Record<string, string> = {};
  const themeTokensDark: Record<string, string> = {};

  for (const mod of modules) {
    const eng = mod.engine;
    if (!eng) continue;
    if (eng.defaultVars) {
      for (const [k, v] of Object.entries(eng.defaultVars)) {
        if (defaultVars[k] === undefined && isValidVarKey(k)) {
          defaultVars[k] = v;
        }
      }
    }
    if (eng.themeTokens && themeOptIn.has(mod.id)) {
      mergeScopedTokens(themeTokensLight, eng.themeTokens.light);
      mergeScopedTokens(themeTokensDark, eng.themeTokens.dark);
    }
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
      scripts.push({
        moduleId: mod.id,
        moduleName: mod.name,
        code: eng.script,
        ...(eng.hooks ? { hooks: eng.hooks } : {}),
      });
    }
    if (eng.hooks) {
      if (eng.hooks.onUserSend?.trim()) {
        lifecycleHooks.onUserSend.push({
          moduleId: mod.id,
          moduleName: mod.name,
          code: eng.hooks.onUserSend,
        });
      }
      if (eng.hooks.onTagCaptured?.trim()) {
        lifecycleHooks.onTagCaptured.push({
          moduleId: mod.id,
          moduleName: mod.name,
          code: eng.hooks.onTagCaptured,
        });
      }
      if (eng.hooks.onTurnEnd?.trim()) {
        lifecycleHooks.onTurnEnd.push({
          moduleId: mod.id,
          moduleName: mod.name,
          code: eng.hooks.onTurnEnd,
        });
      }
      if (eng.hooks.onCommand?.trim()) {
        lifecycleHooks.onCommand.push({
          moduleId: mod.id,
          moduleName: mod.name,
          code: eng.hooks.onCommand,
        });
      }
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
    lifecycleHooks,
    defaultVars,
    themeTokensLight,
    themeTokensDark,
  };
  RUNTIME_CACHE.set(key, runtime);
  return runtime;
}

/**
 * Returns the active opt-in scoped CSS custom properties for the chat surface.
 * Returns `undefined` when no opted-in tokens are active (zero style overhead).
 */
export function resolveActiveThemeTokens(
  runtime: CompiledTackRoomRuntime,
  isDark: boolean,
  dynamicPatch?: Record<string, string>
): Record<string, string> | undefined {
  const base = isDark ? runtime.themeTokensDark : runtime.themeTokensLight;
  const hasBase = Object.keys(base).length > 0;
  const hasDyn = dynamicPatch && Object.keys(dynamicPatch).length > 0;
  if (!hasBase && !hasDyn) return undefined;
  return { ...base, ...(dynamicPatch ?? {}) };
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
  capturedTags: Array<{ tag: string; value: string }>;
}

const TAG_REGEX_CACHE = new BoundedCache<string, RegExp>(64);

function getTagPairRegex(tag: string): RegExp {
  const cached = TAG_REGEX_CACHE.get(tag);
  if (cached) {
    cached.lastIndex = 0;
    return cached;
  }
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Supports `<tag=val>`, `<tag attr="val">`, `<tag attr="val" />`, and `<tag>inner</tag>`
  const rx = new RegExp(
    `<${escaped}(?:=([^<>\\n]{0,240})\\s*/?>|\\s+([^<>\\n]{1,240}?)\\s*/?>|>([\\s\\S]{0,400}?)<\\/${escaped}\\s*>)`,
    'gi'
  );
  TAG_REGEX_CACHE.set(tag, rx);
  return rx;
}

function inferDeltaTone(rawVal: string, fallback: TackRoomHudTone): TackRoomHudTone {
  const trimmed = rawVal.trim();
  if (trimmed.startsWith('-')) return 'danger';
  if (trimmed.startsWith('+')) return fallback === 'danger' ? 'danger' : 'emerald';
  return fallback;
}

/**
 * Evaluates declarative custom tag rules against model output text.
 * Supports:
 * - `<tag=value>` (compact attribute syntax)
 * - `<tag attr="v" attr2="v2">` (multi-attribute self-closing syntax)
 * - `<tag>value</tag>` (paired tag syntax)
 * Safely ignores fenced code blocks so documentation examples never mutate state.
 */
export function applyTackRoomTagRules(
  rawText: string,
  runtime: CompiledTackRoomRuntime,
  currentVariables?: Record<string, string>
): TagCaptureResult {
  if (!runtime.active || runtime.tagRules.length === 0 || !rawText || rawText.indexOf('<') === -1) {
    return { cleanedText: rawText, variablePatch: {}, capturedCount: 0, capturedTags: [] };
  }

  const workingVars: Record<string, string> = {
    ...runtime.defaultVars,
    ...(currentVariables ?? {}),
  };
  const variablePatch: Record<string, string> = {};
  const capturedTags: Array<{ tag: string; value: string }> = [];
  let capturedCount = 0;
  const parts = rawText.split(/(```[\s\S]*?```)/g);

  for (let p = 0; p < parts.length; p += 2) {
    let chunk = parts[p];
    if (!chunk || chunk.indexOf('<') === -1) continue;
    for (const rule of runtime.tagRules) {
      const rx = getTagPairRegex(rule.tag);
      rx.lastIndex = 0;
      chunk = chunk.replace(
        rx,
        (_full, eqVal: string | undefined, attrTail: string | undefined, innerVal: string | undefined) => {
          const rawValue = (eqVal ?? innerVal ?? attrTail ?? '').trim().slice(0, 320);
          const attrs = attrTail ? parseTagAttributes(attrTail) : {};
          capturedCount++;
          capturedTags.push({ tag: rule.tag, value: rawValue });

          const applySecondary = (val: string) => {
            if (!rule.alsoVarKey || !val) return;
            const next = applyTackRoomVarOp(
              workingVars,
              rule.alsoVarKey,
              val,
              rule.alsoOp ?? 'set',
              { min: rule.min, max: rule.max }
            );
            if (next !== null) {
              workingVars[rule.alsoVarKey] = next;
              variablePatch[rule.alsoVarKey] = next;
            }
          };

          if (rule.mode === 'delta_var') {
            if (rule.varKey && rawValue) {
              const next = applyTackRoomVarOp(workingVars, rule.varKey, rawValue, 'delta', {
                min: rule.min,
                max: rule.max,
              });
              if (next !== null) {
                workingVars[rule.varKey] = next;
                variablePatch[rule.varKey] = next;
              }
            }
            const label = rule.label || rule.tag;
            const tone = inferDeltaTone(rawValue, rule.cardTone ?? 'accent');
            return `\n${formatDeltaMarker(label, rawValue, tone)}\n`;
          }

          if (rule.mode === 'list_diff') {
            if (rule.varKey && rawValue) {
              const next = applyTackRoomVarOp(workingVars, rule.varKey, rawValue, 'list_diff');
              if (next !== null) {
                workingVars[rule.varKey] = next;
                variablePatch[rule.varKey] = next;
              }
            }
            return '';
          }

          if (rule.mode === 'checklist_add') {
            if (rule.varKey && rawValue) {
              const next = applyTackRoomVarOp(workingVars, rule.varKey, rawValue, 'checklist');
              if (next !== null) {
                workingVars[rule.varKey] = next;
                variablePatch[rule.varKey] = next;
              }
            }
            return '';
          }

          if (rule.mode === 'choice') {
            const label = (attrs.label ?? innerVal ?? eqVal ?? rawValue).trim();
            if (!label) return '';
            const mode = attrs.action === 'send' || rule.choiceAction === 'send' ? 'send' : 'insert';
            return `\n${formatChoiceMarker(label, mode)}\n`;
          }

          if (rule.mode === 'skill_check') {
            const skill = attrs.skill || attrs.stat || rule.label || 'Check';
            const dcParsed = Number.parseInt(attrs.dc ?? '', 10);
            const dc = Number.isFinite(dcParsed) && dcParsed > 0 ? dcParsed : undefined;
            const expr = attrs.expr || attrs.dice || '1d20';
            const label = attrs.label || innerVal || `${skill} Check`;
            return `\n${formatCheckMarker({
              skill,
              dc,
              expr,
              label,
              tone: rule.cardTone ?? 'indigo',
            })}\n`;
          }

          if (rule.mode === 'card') {
            const title = attrs.title || rule.label || rule.tag;
            const body = (attrs.body ?? innerVal ?? eqVal ?? rawValue).trim();
            applySecondary(body);
            if (!title && !body) return '';
            return `\n${formatCardMarker({
              title,
              body,
              tone: rule.cardTone ?? 'accent',
            })}\n`;
          }

          if (rule.mode === 'mood') {
            const moodVal = (attrs.mood ?? attrs.value ?? rawValue).trim().toLowerCase().slice(0, 48);
            const targetKey = rule.varKey || 'char_mood';
            if (moodVal && isValidVarKey(targetKey)) {
              workingVars[targetKey] = moodVal;
              variablePatch[targetKey] = moodVal;
            }
            return '';
          }

          if (rule.varKey && rawValue) {
            const op = rule.op ?? 'set';
            const next = applyTackRoomVarOp(workingVars, rule.varKey, rawValue, op, {
              min: rule.min,
              max: rule.max,
            });
            if (next !== null) {
              workingVars[rule.varKey] = next;
              variablePatch[rule.varKey] = next;
            }
          }

          if (rule.mode === 'callout') {
            const tpl = rule.template?.trim() || `${rule.tag}: {{value}}`;
            const rendered = interpolateTackRoomTemplate(tpl, workingVars, {
              value: rawValue,
              tag: rule.tag,
            });
            return `\n> *${rendered}*\n`;
          }
          return '';
        }
      );
    }
    parts[p] = chunk;
  }

  const cleanedText = parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleanedText, variablePatch, capturedCount, capturedTags };
}

export interface TackRoomScriptEvalOutput {
  personalityAppend: string;
  scenarioAppend: string;
  systemAppend: string;
  variablePatch: Record<string, string>;
  deletedVars: string[];
  toasts: LoreScriptToastEvent[];
  audioCues: TackRoomAudioCueName[];
  openHudTab?: string;
  themeTokenPatch: Record<string, string>;
  logs: string[];
  errors: Array<{ moduleId: string; moduleName: string; error: string }>;
}

/**
 * Evaluates prompt injection rules (keyword-gated + `{{var:...}}` / `{{if ...}}`)
 * and sandboxed LoreScript v2 blocks from active Tack Room modules in deterministic order.
 */
export function evaluateTackRoomHooks(params: {
  runtime: CompiledTackRoomRuntime;
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  characterName: string;
  characterDescription?: string;
  characterPersonality?: string;
  characterScenario?: string;
  chatVariables?: Record<string, string>;
  hookEvent?: LoreScriptHookEvent;
  eventPayload?: Record<string, string>;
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
    hookEvent = 'onPrompt',
    eventPayload,
    singleModuleScript,
  } = params;

  const out: TackRoomScriptEvalOutput = {
    personalityAppend: '',
    scenarioAppend: '',
    systemAppend: '',
    variablePatch: {},
    deletedVars: [],
    toasts: [],
    audioCues: [],
    themeTokenPatch: {},
    logs: [],
    errors: [],
  };

  if (!singleModuleScript && !runtime.active) return out;

  const workingVars: Record<string, string> = {
    ...runtime.defaultVars,
    ...(chatVariables ?? {}),
  };

  const recentJoined = messages
    .slice(-6)
    .map((m) => m.content)
    .join('\n')
    .toLowerCase();

  if (!singleModuleScript && hookEvent === 'onPrompt' && runtime.promptRules.length > 0) {
    const sysBits: string[] = [];
    for (const pr of runtime.promptRules) {
      if (pr.keys && pr.keys.length > 0) {
        const matched = pr.keys.some((k) => recentJoined.includes(k.toLowerCase()));
        if (!matched) continue;
      }
      const interpolated = interpolateTackRoomTemplate(pr.content, workingVars, {
        char: characterName,
      });
      if (!interpolated) continue;
      if (pr.position === 'before_char' || pr.position === 'after_char') {
        out.scenarioAppend = [out.scenarioAppend, interpolated].filter(Boolean).join('\n');
      } else {
        sysBits.push(interpolated);
      }
    }
    if (sysBits.length > 0) out.systemAppend = sysBits.join('\n');
  }

  const scriptsToRun = singleModuleScript
    ? [singleModuleScript]
    : hookEvent === 'onPrompt'
      ? runtime.scripts
      : runtime.lifecycleHooks[hookEvent];

  if (scriptsToRun.length === 0) return out;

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
      hookEvent,
      eventPayload,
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
    if (res.toasts && res.toasts.length > 0) {
      out.toasts.push(...res.toasts);
    }
    if (res.audioCues && res.audioCues.length > 0) {
      out.audioCues.push(...res.audioCues);
    }
    if (res.openHudTab) {
      out.openHudTab = res.openHudTab;
    }
    if (res.themeTokenPatch) {
      Object.assign(out.themeTokenPatch, res.themeTokenPatch);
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

/**
 * Resolves an alternate CCv3 expression portrait URI matching the current `<mood=...>`.
 * Returns `undefined` when no matching expression asset exists so the base avatar stays intact.
 */
export function resolveCharacterMoodAvatar(
  character: Pick<CharacterCard, 'assets' | 'avatar'> | undefined,
  mood: string | undefined
): string | undefined {
  if (!character?.assets?.length || !mood) return undefined;
  const target = mood.trim().toLowerCase();
  if (!target) return undefined;
  for (const asset of character.assets) {
    if (!asset?.uri || !asset.name) continue;
    const type = (asset.type ?? '').toLowerCase();
    if (type !== 'emotion' && type !== 'expression' && type !== 'icon' && type !== 'portrait') {
      continue;
    }
    const name = asset.name.toLowerCase();
    if (name === target || name.startsWith(`${target}.`) || name.includes(`_${target}`)) {
      return asset.uri;
    }
  }
  return undefined;
}
