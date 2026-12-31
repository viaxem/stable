import type {
  AssembledPrompt,
  CharacterBook,
  CharacterCard,
  ChatMessage,
  ContextTemplateConfig,
  GlobalLoreSettings,
  MacroContext,
  MemoryRecallMode,
  PromptCacheMetrics,
  PromptImageAttachment,
  PromptManagerConfig,
  PromptSectionPreview,
  ReasoningConfig,
  RegexRule,
  SamplingPreset,
  SceneDigest,
  StateTrackerEntry,
  UserPersona,
} from '../types/sable';
import {
  cloneSafeStringRecord,
  findLastMessageByRole,
  fnv1a32,
  getActiveMessageText,
  isUnsafeObjectKey,
} from './coreUtils';
import { estimateTokens, scanLorebooks } from './lorebook';
import { getModelCalibrationMultiplier } from './tokenEstimator';
import { analyzeLoreScriptUsage, runLoreScript } from './loreScript';
import { resolveMacros } from './macros';
import {
  DEFAULT_RECALL_BUDGET,
  DEFAULT_RECALL_TOP_K,
  recallMemoryDigests,
  type MemoryRecallResult,
} from './memoryRecall';
import { applyRegexRules, splitReasoning, stripHiddenTags } from './prose';
import { DEFAULT_OOC_SYSTEM_PROMPT } from './seedData';

export { getActiveMessageText };

const PURE_TURN_CACHE = new WeakMap<ChatMessage, { rawText: string; text: string; tokens: number }>();

/**
 * Cached token estimator for an individual message's active swipe text.
 * Used by both prompt assembly and the pre-send recall cutoff scan.
 */
export function estimateMessageTokensCached(msg: ChatMessage, rawText?: string): number {
  const raw = rawText ?? getActiveMessageText(msg);
  let cached = PURE_TURN_CACHE.get(msg);
  if (!cached || cached.rawText !== raw) {
    const trimmed = raw.trim();
    cached = { rawText: raw, text: trimmed, tokens: trimmed ? estimateTokens(trimmed) : 0 };
    PURE_TURN_CACHE.set(msg, cached);
  }
  return cached.tokens;
}

const VOLATILE_MACRO_RE = /\{\{\s*(?:last(?:User|Char)?Message|random|roll|pick|time|date|weekday|idle_duration)\b/i;

function hasVolatileMacro(raw?: string | null): boolean {
  return typeof raw === 'string' && raw.length > 0 && VOLATILE_MACRO_RE.test(raw);
}

function computeMaxLoreWindow(
  books: Array<CharacterBook | undefined>,
  globalLoreSettings?: GlobalLoreSettings
): number {
  let maxLoreWindow = 0;
  for (let i = 0; i < books.length; i++) {
    const book = books[i];
    if (!book || book.format === 'script' || book.enabled === false) continue;
    const baseDepth =
      book.useGlobalSettings && globalLoreSettings
        ? globalLoreSettings.scanDepth
        : (book.scan_depth ?? globalLoreSettings?.scanDepth ?? 8);
    let maxState = 0;
    const entries = book.entries ?? [];
    for (let j = 0; j < entries.length; j++) {
      const e = entries[j];
      if (!e || e.enabled === false) continue;
      if (e.sticky && e.sticky > maxState) maxState = e.sticky;
      if (e.cooldown && e.cooldown > maxState) maxState = e.cooldown;
    }
    const bookWindow = Math.max(0, Math.floor(baseDepth)) + Math.max(0, Math.floor(maxState)) + 4;
    if (bookWindow > maxLoreWindow) maxLoreWindow = bookWindow;
  }
  return maxLoreWindow;
}

/**
 * Fast deterministic FNV-1a 32-bit hex fingerprint for measuring KV-cache
 * prefix stability across conversation turns.
 */
export function computePrefixHash(text: string): string {
  return fnv1a32(text).toString(16).padStart(8, '0');
}

export interface CacheMetricsExtra {
  anchorTokens?: number;
  anchorTurns?: number;
  anchorHash?: string;
  strideBlockSize?: number;
  evictedMessages?: number;
  evictedBlockCount?: number;
  turnsUntilNextEviction?: number;
  previousMetrics?: PromptCacheMetrics;
}

export function computePromptCacheMetrics(
  sections: PromptSectionPreview[],
  historyTokens: number,
  totalTokens: number,
  enabled: boolean,
  extra?: CacheMetricsExtra
): PromptCacheMetrics {
  const systemSections = sections.filter((s) => s.role === 'system');
  const staticPrefixParts: string[] = [];
  let staticPrefixTokens = 0;
  let dynamicTailTokens = 0;
  let insideStaticPrefix = true;
  let systemHashText = '';

  for (const sec of systemSections) {
    if (insideStaticPrefix && sec.cacheTier === 'static') {
      if (!systemHashText) systemHashText = sec.content;
      staticPrefixParts.push(sec.content);
      staticPrefixTokens += sec.tokens;
    } else {
      insideStaticPrefix = false;
      dynamicTailTokens += sec.tokens;
    }
  }

  const prefixHash = computePrefixHash(staticPrefixParts.join('\n\n'));
  const systemHash = computePrefixHash(systemHashText);
  const canonHash = prefixHash;
  const anchorTokens = extra?.anchorTokens ?? 0;
  const anchorHash = extra?.anchorHash ?? '';

  const denom = Math.max(1, totalTokens);
  // Preserve exact backward-compatible ratio when no anchor sink is active
  const cacheableTokens = anchorTokens > 0 ? staticPrefixTokens + anchorTokens : staticPrefixTokens;
  const cacheHitRatio = Math.min(1, Math.max(0, cacheableTokens / denom));

  let prefixMatchedTokens: number | undefined;
  const prev = extra?.previousMetrics;
  if (prev && prev.enabled && enabled) {
    let matched = 0;
    if (prev.systemHash === systemHash || (!prev.systemHash && prev.prefixHash === prefixHash)) {
      if (prev.canonHash === canonHash || prev.prefixHash === prefixHash) {
        matched += Math.min(prev.staticPrefixTokens, staticPrefixTokens);
        if (
          anchorTokens > 0 &&
          prev.anchorHash === anchorHash &&
          (prev.evictedBlockCount ?? 0) === (extra?.evictedBlockCount ?? 0)
        ) {
          matched += Math.min(prev.anchorTokens ?? 0, anchorTokens);
          const prevTail = Math.max(0, prev.historyTokens - (prev.anchorTokens ?? 0));
          const currTail = Math.max(0, historyTokens - anchorTokens);
          matched += Math.min(prevTail, currTail);
        } else if (
          anchorTokens === 0 &&
          (prev.evictedBlockCount ?? 0) === (extra?.evictedBlockCount ?? 0) &&
          (prev.evictedMessages ?? 0) === (extra?.evictedMessages ?? 0)
        ) {
          matched += Math.min(prev.historyTokens, historyTokens);
        }
      } else {
        const sharedStatic = Math.min(staticPrefixTokens, prev.staticPrefixTokens);
        matched += sharedStatic > 0 ? Math.min(sharedStatic, estimateTokens(systemHashText)) : 0;
      }
    }
    prefixMatchedTokens = Math.min(totalTokens, matched);
  }

  return {
    enabled,
    staticPrefixTokens,
    dynamicTailTokens,
    historyTokens,
    totalTokens,
    cacheHitRatio,
    prefixHash,
    systemHash,
    canonHash,
    ...(anchorHash ? { anchorHash } : {}),
    anchorTokens,
    anchorTurns: extra?.anchorTurns ?? 0,
    strideBlockSize: extra?.strideBlockSize ?? 1,
    evictedMessages: extra?.evictedMessages ?? 0,
    evictedBlockCount: extra?.evictedBlockCount ?? 0,
    ...(extra?.turnsUntilNextEviction !== undefined
      ? { turnsUntilNextEviction: extra.turnsUntilNextEviction }
      : {}),
    ...(prefixMatchedTokens !== undefined ? { prefixMatchedTokens } : {}),
  };
}

interface StoryStringSlots {
  system: string;
  description: string;
  personality: string;
  scenario: string;
  persona: string;
  lore: string;
  mesExamples: string;
  memory?: string;
  tracker?: string;
  ooc?: string;
  authorNote?: string;
  postHistory?: string;
}

function renderStoryString(
  template: string,
  slots: StoryStringSlots,
  macroCtx: MacroContext
): { header: string; includesPostHistory: boolean } {
  const lowerTemplate = template.toLowerCase();
  const includesPostHistory =
    lowerTemplate.includes('{{posthistory}}') ||
    lowerTemplate.includes('{{post_history}}') ||
    lowerTemplate.includes('{{post_history_instructions}}');
  const includesMemory = lowerTemplate.includes('{{memory}}');
  const includesTracker = lowerTemplate.includes('{{tracker}}');
  const includesOoc = lowerTemplate.includes('{{ooc}}');
  const includesAuthorNote =
    lowerTemplate.includes('{{authorsnote}}') ||
    lowerTemplate.includes('{{authornote}}') ||
    lowerTemplate.includes('{{author_note}}');

  const slotMap: Record<string, string> = {
    system: slots.system,
    description: slots.description,
    personality: slots.personality,
    scenario: slots.scenario,
    persona: slots.persona,
    lore: slots.lore,
    mesexamples: slots.mesExamples,
    mes_examples: slots.mesExamples,
    examples: slots.mesExamples,
    memory: slots.memory ?? '',
    tracker: slots.tracker ?? '',
    ooc: slots.ooc ?? '',
    authorsnote: slots.authorNote ?? '',
    authornote: slots.authorNote ?? '',
    author_note: slots.authorNote ?? '',
    posthistory: slots.postHistory ?? '',
    post_history: slots.postHistory ?? '',
    post_history_instructions: slots.postHistory ?? '',
  };

  const substituted = template.replace(
    /\{\{\s*(system|description|personality|scenario|persona|lore|mesExamples|mes_examples|examples|memory|tracker|ooc|authorsNote|authorNote|author_note|postHistory|post_history|post_history_instructions)\s*\}\}/gi,
    (_m, key: string) => slotMap[key.toLowerCase()] ?? ''
  );

  const extraParts: string[] = [];
  if (!includesMemory && slots.memory) extraParts.push(`[Story Summary]\n${slots.memory}`);
  if (!includesTracker && slots.tracker) extraParts.push(slots.tracker);
  if (!includesOoc && slots.ooc) extraParts.push(slots.ooc);
  if (!includesAuthorNote && slots.authorNote) extraParts.push(slots.authorNote);

  const combined = [resolveMacros(substituted, macroCtx).trim(), ...extraParts]
    .filter(Boolean)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { header: combined, includesPostHistory };
}

function buildInstructPrompt(
  cfg: ContextTemplateConfig,
  systemInstruction: string,
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  macroCtx: MacroContext,
  slots?: StoryStringSlots
): string {
  const sysPre = resolveMacros(cfg.systemPrefix, macroCtx);
  const sysSuf = resolveMacros(cfg.systemSuffix, macroCtx);
  const userPre = resolveMacros(cfg.userPrefix, macroCtx);
  const userSuf = resolveMacros(cfg.userSuffix, macroCtx);
  const asstPre = resolveMacros(cfg.assistantPrefix, macroCtx);
  const asstSuf = resolveMacros(cfg.assistantSuffix, macroCtx);

  const rawStoryTemplate = (cfg.storyString ?? '').trim();
  let topSystemText = systemInstruction.trim();
  let tailPostHistory = '';

  const phi = slots?.postHistory?.trim() ?? '';
  if (rawStoryTemplate && slots) {
    const rendered = renderStoryString(rawStoryTemplate, slots, macroCtx);
    topSystemText = rendered.header;
    if (phi && !rendered.includesPostHistory) {
      tailPostHistory = phi;
    }
  } else if (phi && topSystemText.endsWith(phi)) {
    topSystemText = topSystemText.slice(0, topSystemText.length - phi.length).trim();
    tailPostHistory = phi;
  } else if (phi) {
    tailPostHistory = phi;
  }

  const parts: string[] = [];
  if (topSystemText) {
    parts.push(`${sysPre}${topSystemText}${sysSuf}`);
  }
  for (const m of messages) {
    if (m.role === 'user') {
      parts.push(`${userPre}${m.content}${userSuf}`);
    } else {
      parts.push(`${asstPre}${m.content}${asstSuf}`);
    }
  }
  if (tailPostHistory) {
    parts.push(`${sysPre}${tailPostHistory}${sysSuf}`);
  }
  parts.push(asstPre.trimEnd());
  return parts.join(cfg.chatSeparator || '\n');
}

export function assemblePrompt(params: {
  character: CharacterCard;
  persona: UserPersona;
  preset: SamplingPreset;
  globalBook?: CharacterBook;
  extraBooks?: CharacterBook[];
  globalLoreSettings?: GlobalLoreSettings;
  messages: ChatMessage[];
  reasoning?: ReasoningConfig;
  promptManager?: PromptManagerConfig;
  contextTemplate?: ContextTemplateConfig;
  regexRules?: RegexRule[];
  authorNoteOverride?: string;
  memorySummary?: string;
  stateTracker?: StateTrackerEntry[];
  sceneDigests?: SceneDigest[];
  memoryRecallMode?: MemoryRecallMode;
  memoryRecallTopK?: number;
  memoryRecallBudget?: number;
  /** Optional dense neural query embedding vector (Int8 quantized) for hybrid neural recall. */
  queryNeuralVec?: Int8Array | null;
  /** Optional neural embedding model identifier matching SceneDigest.neuralModel. */
  neuralModel?: string;
  pendingGuide?: string;
  groupMembers?: CharacterCard[];
  preferCharPrompt?: boolean;
  preferCharInstructions?: boolean;
  stripSpeakerPrefix?: boolean;
  /** Group static blocks ahead of dynamic lore/notes to maximize provider KV-cache hits */
  kvCacheLayout?: boolean;
  /** Opening story turns retained as StreamingLLM-style anchor sink during overflow (0..8, default 2) */
  kvCacheAnchorTurns?: number;
  /** Stride block size in messages for KV-prefix aligned history eviction (1..32, default 8) */
  kvCacheStrideTurns?: number;
  /** Optional previous-turn cache metrics to measure cross-turn prefix reuse */
  previousCacheMetrics?: PromptCacheMetrics;
  /** When false, suppresses character.character_book during lore scanning (Off/Custom modes) */
  includeCharacterBook?: boolean;
  /** Optional worker-computed recall result to avoid synchronous scoring on the main thread */
  precomputedRecall?: MemoryRecallResult;
  /** Optional branch-local last-fired turn map for stateful lorebook sticky/cooldown */
  loreLastFired?: Record<string, number>;
  /** Optional branch-local variables accessible via {{getvar::k}} / {{setvar::k::v}} */
  chatVariables?: Record<string, string>;
  /** Optional model identifier for learned per-model EWMA token calibration */
  modelKey?: string;
  /** Optional explicit multiplier override (used to keep Web Worker previews in sync) */
  calibrationMultiplier?: number;
  /** Optional pre-resolved multimodal image attachments keyed by ChatMessage.id */
  attachmentsByMessageId?: Record<string, PromptImageAttachment[]>;
  /** Optional prompt instructions injected by enabled Tack Room modules */
  tackRoomHints?: string;
  /** Optional transient trailing user turn (e.g. resolved dice roll continuation cue) */
  trailingUserCue?: string;
}): AssembledPrompt {
  const {
    character,
    persona,
    preset,
    globalBook,
    extraBooks = [],
    globalLoreSettings,
    messages,
    reasoning,
    promptManager,
    contextTemplate,
    regexRules,
    authorNoteOverride,
    memorySummary,
    stateTracker,
    sceneDigests = [],
    memoryRecallMode = 'off',
    includeCharacterBook = true,
    memoryRecallTopK = DEFAULT_RECALL_TOP_K,
    memoryRecallBudget = DEFAULT_RECALL_BUDGET,
    queryNeuralVec,
    neuralModel,
    pendingGuide,
    groupMembers,
    preferCharPrompt = true,
    preferCharInstructions = true,
    stripSpeakerPrefix = true,
    kvCacheLayout = true,
    kvCacheAnchorTurns = 2,
    kvCacheStrideTurns = 8,
    previousCacheMetrics,
    precomputedRecall,
    loreLastFired,
    chatVariables,
    modelKey,
    calibrationMultiplier,
    attachmentsByMessageId,
    tackRoomHints,
    trailingUserCue,
  } = params;

  const calFactor =
    typeof calibrationMultiplier === 'number' &&
    Number.isFinite(calibrationMultiplier) &&
    calibrationMultiplier > 0
      ? calibrationMultiplier
      : modelKey
        ? getModelCalibrationMultiplier(modelKey)
        : 1.0;
  const scaleTokens = (n: number): number =>
    calFactor === 1.0 || n <= 0 ? n : Math.max(1, Math.ceil(n * calFactor));

  const nonSystemMsgs = messages.filter((m) => m.role !== 'system' && !m.ooc);
  const lastMsgEntry = nonSystemMsgs.length > 0 ? nonSystemMsgs[nonSystemMsgs.length - 1] : undefined;
  const lastMsg = lastMsgEntry ? getActiveMessageText(lastMsgEntry) : '';
  const lastUserEntry = findLastMessageByRole(nonSystemMsgs, 'user');
  const lastUserMsg = lastUserEntry ? getActiveMessageText(lastUserEntry) : '';
  const lastCharEntry = findLastMessageByRole(nonSystemMsgs, 'assistant');
  const lastCharMsg = lastCharEntry ? getActiveMessageText(lastCharEntry) : '';

  const workingVars: Record<string, string> = cloneSafeStringRecord(chatVariables);
  let varsMutated = false;

  const macroCtx: MacroContext = {
    user: persona.name,
    char: character.name,
    pronouns: persona.pronouns,
    personaDescription: persona.description,
    charDescription: character.description,
    charPrompt: character.system_prompt,
    charVersion: character.character_version,
    groupNames: groupMembers?.map((g) => g.name),
    lastMessage: lastMsg,
    lastUserMessage: lastUserMsg,
    lastCharMessage: lastCharMsg,
    lastMessageAt: lastMsgEntry?.createdAt,
    variables: workingVars,
    onSetVariable: (key, value) => {
      if (!key || isUnsafeObjectKey(key)) return;
      if (!Object.hasOwn(workingVars, key) || workingVars[key] !== value) {
        workingVars[key] = value;
        varsMutated = true;
      }
    },
    seed: `${character.id}:${nonSystemMsgs.length}:${lastMsgEntry?.id ?? ''}`,
  };

  const persistentOocNotes = messages
    .filter((m) => m.ooc && m.oocPersist)
    .map((m) => ({
      role: m.role,
      text: resolveMacros(getActiveMessageText(m), macroCtx).trim(),
    }))
    .filter((n) => n.text);

  const activeScripts = extraBooks.filter(
    (b) => b.format === 'script' && b.enabled !== false && (b.scriptCode ?? '').trim()
  );
  const scriptPersonalityNotes: string[] = [];
  const scriptScenarioNotes: string[] = [];
  const scriptForcedLoreIds = new Set<string>();
  const scriptSuppressedLoreIds = new Set<string>();

  if (activeScripts.length > 0) {
    const readOnlyMacroCtx: MacroContext = {
      ...macroCtx,
      onSetVariable: undefined,
    };
    let scriptAllMsgsCache: Array<{ role: 'user' | 'assistant' | 'system'; content: string }> | null = null;
    let scriptTailMsgsCache: Array<{ role: 'user' | 'assistant' | 'system'; content: string }> | null = null;
    let scriptMinMsgsCache: Array<{ role: 'user' | 'assistant' | 'system'; content: string }> | null = null;
    const lastUserIdx = lastUserEntry ? nonSystemMsgs.lastIndexOf(lastUserEntry) : -1;
    const buildPartialScriptMsgs = (tailCount: number) => {
      const tailStart = Math.max(0, nonSystemMsgs.length - tailCount);
      return nonSystemMsgs.map((m, idx) => {
        const needContent = idx >= tailStart || idx === lastUserIdx;
        return {
          role: m.role,
          content: needContent
            ? resolveMacros(getActiveMessageText(m), {
                ...readOnlyMacroCtx,
                seed: `${character.id}:script:${idx}:${m.id}`,
              })
            : '',
        };
      });
    };

    for (const scriptBook of activeScripts) {
      const scriptCode = scriptBook.scriptCode ?? '';
      const usage = analyzeLoreScriptUsage(scriptCode);
      let scriptMessages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
      if (usage.usesMessages) {
        if (!scriptAllMsgsCache) {
          scriptAllMsgsCache = nonSystemMsgs.map((m, idx) => ({
            role: m.role,
            content: resolveMacros(getActiveMessageText(m), {
              ...readOnlyMacroCtx,
              seed: `${character.id}:script:${idx}:${m.id}`,
            }),
          }));
        }
        scriptMessages = scriptAllMsgsCache;
      } else if (usage.usesLastMessages) {
        if (!scriptTailMsgsCache) {
          scriptTailMsgsCache = buildPartialScriptMsgs(10);
        }
        scriptMessages = scriptTailMsgsCache;
      } else {
        if (!scriptMinMsgsCache) {
          scriptMinMsgsCache = buildPartialScriptMsgs(1);
        }
        scriptMessages = scriptMinMsgsCache;
      }
      const res = runLoreScript({
        scriptCode,
        messages: scriptMessages,
        characterName: character.name,
        characterDescription: character.description,
        characterPersonality: character.personality,
        characterScenario: character.scenario,
        chatVariables: workingVars,
      });
      for (const delKey of res.deletedVars) {
        if (!isUnsafeObjectKey(delKey) && Object.hasOwn(workingVars, delKey)) {
          delete workingVars[delKey];
          varsMutated = true;
        }
      }
      for (const [patchKey, patchVal] of Object.entries(res.variablePatch)) {
        if (!patchKey || isUnsafeObjectKey(patchKey)) continue;
        if (!Object.hasOwn(workingVars, patchKey) || workingVars[patchKey] !== patchVal) {
          workingVars[patchKey] = patchVal;
          varsMutated = true;
        }
      }
      for (const fid of res.activatedLoreIds) {
        scriptSuppressedLoreIds.delete(fid);
        scriptForcedLoreIds.add(fid);
      }
      for (const sid of res.suppressedLoreIds) {
        scriptForcedLoreIds.delete(sid);
        scriptSuppressedLoreIds.add(sid);
      }
      if (res.personalityAppend) {
        scriptPersonalityNotes.push(resolveMacros(res.personalityAppend, macroCtx));
      }
      if (res.scenarioAppend) {
        scriptScenarioNotes.push(resolveMacros(res.scenarioAppend, macroCtx));
      }
    }
  }

  const maxLoreWindow = computeMaxLoreWindow(
    [includeCharacterBook ? character.character_book : undefined, globalBook, ...extraBooks],
    globalLoreSettings
  );
  const loreStripStart = Math.max(0, nonSystemMsgs.length - maxLoreWindow);
  const thinkOpen = reasoning?.prefix || '<think>';
  const thinkClose = reasoning?.suffix || '</think>';
  const recentTexts = nonSystemMsgs.map((m, idx) => {
    const raw = getActiveMessageText(m);
    if (idx < loreStripStart || m.role !== 'assistant') return raw;
    return splitReasoning(raw, thinkOpen, thinkClose).content;
  });
  const lore = scanLorebooks({
    characterBook: includeCharacterBook ? character.character_book : undefined,
    globalBook,
    extraBooks,
    globalSettings: globalLoreSettings,
    recentMessages: recentTexts,
    macroContext: macroCtx,
    activePersonaId: persona.id,
    loreLastFired,
    ...(scriptForcedLoreIds.size > 0 ? { forcedIds: scriptForcedLoreIds } : {}),
    ...(scriptSuppressedLoreIds.size > 0 ? { suppressedIds: scriptSuppressedLoreIds } : {}),
  });

  const sections: PromptSectionPreview[] = [];

  const preHistoryRaw = preset.preHistoryInstructions ?? '';
  const preHistoryText = preHistoryRaw.trim()
    ? resolveMacros(preHistoryRaw, macroCtx).trim()
    : '';
  if (preHistoryText) {
    sections.push({
      label: 'Pre-History Instructions',
      role: 'system',
      content: preHistoryText,
      tokens: estimateTokens(preHistoryText),
      cacheTier: hasVolatileMacro(preHistoryRaw) ? 'dynamic' : 'static',
    });
  }

  const mainSystem = resolveMacros(preset.systemPrompt, macroCtx).trim();
  const charOverrideSys = character.system_prompt
    ? resolveMacros(character.system_prompt, { ...macroCtx, original: mainSystem }).trim()
    : '';
  const effectiveSystem = preferCharPrompt
    ? charOverrideSys || mainSystem
    : mainSystem || charOverrideSys;
  const rawEffectiveSystem = preferCharPrompt
    ? (character.system_prompt?.trim() ? character.system_prompt : preset.systemPrompt)
    : (preset.systemPrompt?.trim() ? preset.systemPrompt : character.system_prompt);
  if (effectiveSystem) {
    sections.push({
      label: 'System Prompt',
      role: 'system',
      content: effectiveSystem,
      tokens: estimateTokens(effectiveSystem),
      cacheTier: hasVolatileMacro(rawEffectiveSystem) ? 'dynamic' : 'static',
    });
  }

  // Rolling Memory Summary (from Quiet Prompt or user note)
  const resolvedMemory = memorySummary ? resolveMacros(memorySummary, macroCtx).trim() : '';
  // Optional Scene / State Tracker scratchpad
  const cleanTracker = (stateTracker ?? [])
    .map((item) => ({ key: item.key.trim(), value: resolveMacros(item.value, macroCtx).trim() }))
    .filter((item) => item.key && item.value);
  // Persistent OOC notes stay active even when OOC mode is toggled off
  const persistentOocBlock =
    persistentOocNotes.length > 0
      ? `[Persistent OOC Notes]\n${persistentOocNotes.map((n) => `- ${n.role === 'user' ? 'User' : 'Note'}: ${n.text}`).join('\n')}`
      : '';

  // Author's Note resolution (per-chat override wins) + frequency gating
  const rawAuthorNote =
    authorNoteOverride !== undefined && authorNoteOverride.trim() !== ''
      ? authorNoteOverride
      : preset.authorNote;
  const noteFreq = Math.max(1, preset.authorNoteFrequency ?? 1);
  const userTurnCount = nonSystemMsgs.filter((m) => m.role === 'user').length;
  const authorNoteActive =
    Boolean(rawAuthorNote.trim()) &&
    (noteFreq === 1 || (userTurnCount > 0 && userTurnCount % noteFreq === 0));
  const authorNoteResolved = authorNoteActive
    ? resolveMacros(rawAuthorNote, macroCtx).trim()
    : '';
  const authorNotePosition = preset.authorNotePosition ?? 'in_chat';

  const baseResolvedPersonality = character.personality.trim()
    ? resolveMacros(character.personality, macroCtx).trim()
    : '';
  const baseResolvedScenario = character.scenario.trim()
    ? resolveMacros(character.scenario, macroCtx).trim()
    : '';
  const effectivePersonality = [baseResolvedPersonality, ...scriptPersonalityNotes]
    .filter(Boolean)
    .join('\n');
  const effectiveScenario = [baseResolvedScenario, ...scriptScenarioNotes]
    .filter(Boolean)
    .join('\n');

  // Split character block into strictly static canon vs dynamic script appends when KV-cache layout is enabled
  const buildCharacterSection = (includeScriptNotes: boolean): string => {
    const parts: string[] = [];
    if (groupMembers && groupMembers.length > 1) {
      parts.push(
        `[Group Chat Participants: ${groupMembers.map((g) => g.name).join(', ')}. Respond ONLY as ${character.name}.]`
      );
    }
    if (character.description.trim()) {
      parts.push(`[${character.name}'s Description]\n${resolveMacros(character.description, macroCtx)}`);
    }
    const pers = includeScriptNotes ? effectivePersonality : baseResolvedPersonality;
    if (pers) {
      parts.push(`[Personality]\n${pers}`);
    }
    const scen = includeScriptNotes ? effectiveScenario : baseResolvedScenario;
    if (scen) {
      parts.push(`[Scenario]\n${scen}`);
    }
    if (persona.description.trim()) {
      parts.push(
        `[${persona.name}'s Persona (${persona.pronouns.sub}/${persona.pronouns.obj}/${persona.pronouns.poss})]\n${resolveMacros(persona.description, macroCtx)}`
      );
    }
    return parts.join('\n\n');
  };

  const exampleText = character.mes_example.trim()
    ? `[Example Dialogue]\n${resolveMacros(character.mes_example, macroCtx)}`
    : '';

  const staticCharHasVolatileMacro =
    hasVolatileMacro(character.description) ||
    hasVolatileMacro(character.personality) ||
    hasVolatileMacro(character.scenario) ||
    hasVolatileMacro(persona.description);

  if (kvCacheLayout) {
    // ── STATIC PREFIX (stays bit-for-bit stable across turns for KV-cache hits) ──
    const staticCharBlock = buildCharacterSection(false);
    if (staticCharBlock) {
      sections.push({
        label: 'Character & Persona',
        role: 'system',
        content: staticCharBlock,
        tokens: estimateTokens(staticCharBlock),
        cacheTier: staticCharHasVolatileMacro ? 'dynamic' : 'static',
      });
    }
    if (exampleText) {
      sections.push({
        label: 'Example Dialogue',
        role: 'system',
        content: exampleText,
        tokens: estimateTokens(exampleText),
        cacheTier: hasVolatileMacro(character.mes_example) ? 'dynamic' : 'static',
      });
    }
    const constantLore = [
      ...lore.beforeChar.filter((l) => l.isConstant),
      ...lore.afterChar.filter((l) => l.isConstant),
      ...lore.beforeExample.filter((l) => l.isConstant),
      ...lore.afterExample.filter((l) => l.isConstant),
    ];
    if (constantLore.length > 0) {
      const constantText = constantLore.map((l) => l.content).join('\n\n');
      sections.push({
        label: `World Info · Constant (${constantLore.length})`,
        role: 'system',
        content: constantText,
        tokens: estimateTokens(constantText),
        cacheTier: 'static',
      });
    }

    // ── DYNAMIC TAIL (shifts turn-to-turn without invalidating the static prefix) ──
    if (resolvedMemory) {
      const memBlock = `[Story Summary]\n${resolvedMemory}`;
      sections.push({
        label: 'Memory Summary',
        role: 'system',
        content: memBlock,
        tokens: estimateTokens(memBlock),
        cacheTier: 'dynamic',
      });
    }
    if (cleanTracker.length > 0) {
      const trackerBlock = `[Current Scene State]\n${cleanTracker.map((i) => `- ${i.key}: ${i.value}`).join('\n')}`;
      sections.push({
        label: 'Scene State Tracker',
        role: 'system',
        content: trackerBlock,
        tokens: estimateTokens(trackerBlock),
        cacheTier: 'dynamic',
      });
    }
    if (persistentOocBlock) {
      sections.push({
        label: 'Persistent OOC Notes',
        role: 'system',
        content: persistentOocBlock,
        tokens: estimateTokens(persistentOocBlock),
        cacheTier: 'dynamic',
      });
    }
    const scriptParts: string[] = [];
    if (scriptPersonalityNotes.length > 0) {
      scriptParts.push(`[Active Traits]\n${scriptPersonalityNotes.join('\n')}`);
    }
    if (scriptScenarioNotes.length > 0) {
      scriptParts.push(`[Active Situation]\n${scriptScenarioNotes.join('\n')}`);
    }
    if (scriptParts.length > 0) {
      const scriptBlock = scriptParts.join('\n\n');
      sections.push({
        label: 'Dynamic Script Context',
        role: 'system',
        content: scriptBlock,
        tokens: estimateTokens(scriptBlock),
        cacheTier: 'dynamic',
      });
    }
    if (authorNoteResolved && (authorNotePosition === 'before_char' || authorNotePosition === 'after_char')) {
      const noteLine = `[Author's Note: ${authorNoteResolved}]`;
      sections.push({
        label:
          authorNotePosition === 'before_char'
            ? "Author's Note · Before Char"
            : "Author's Note · After Char",
        role: 'system',
        content: noteLine,
        tokens: estimateTokens(noteLine),
        cacheTier: 'dynamic',
      });
    }
    const dynBefore = lore.beforeChar.filter((l) => !l.isConstant);
    const dynAfter = lore.afterChar.filter((l) => !l.isConstant);
    const dynBeforeEx = lore.beforeExample.filter((l) => !l.isConstant);
    const dynAfterEx = lore.afterExample.filter((l) => !l.isConstant);
    if (dynBefore.length > 0) {
      const txt = dynBefore.map((l) => l.content).join('\n\n');
      sections.push({
        label: `World Info · Before Char (${dynBefore.length})`,
        role: 'system',
        content: txt,
        tokens: estimateTokens(txt),
        cacheTier: 'dynamic',
      });
    }
    if (dynAfter.length > 0) {
      const txt = dynAfter.map((l) => l.content).join('\n\n');
      sections.push({
        label: `World Info · After Char (${dynAfter.length})`,
        role: 'system',
        content: txt,
        tokens: estimateTokens(txt),
        cacheTier: 'dynamic',
      });
    }
    if (dynBeforeEx.length > 0) {
      const txt = dynBeforeEx.map((l) => l.content).join('\n\n');
      sections.push({
        label: `World Info · Before Examples (${dynBeforeEx.length})`,
        role: 'system',
        content: txt,
        tokens: estimateTokens(txt),
        cacheTier: 'dynamic',
      });
    }
    if (dynAfterEx.length > 0) {
      const txt = dynAfterEx.map((l) => l.content).join('\n\n');
      sections.push({
        label: `World Info · After Examples (${dynAfterEx.length})`,
        role: 'system',
        content: txt,
        tokens: estimateTokens(txt),
        cacheTier: 'dynamic',
      });
    }
  } else {
    // ── Legacy interleaved layout (when kvCacheLayout is explicitly disabled) ──
    if (resolvedMemory) {
      const memBlock = `[Story Summary]\n${resolvedMemory}`;
      sections.push({
        label: 'Memory Summary',
        role: 'system',
        content: memBlock,
        tokens: estimateTokens(memBlock),
        cacheTier: 'dynamic',
      });
    }
    if (cleanTracker.length > 0) {
      const trackerBlock = `[Current Scene State]\n${cleanTracker.map((i) => `- ${i.key}: ${i.value}`).join('\n')}`;
      sections.push({
        label: 'Scene State Tracker',
        role: 'system',
        content: trackerBlock,
        tokens: estimateTokens(trackerBlock),
        cacheTier: 'dynamic',
      });
    }
    if (persistentOocBlock) {
      sections.push({
        label: 'Persistent OOC Notes',
        role: 'system',
        content: persistentOocBlock,
        tokens: estimateTokens(persistentOocBlock),
        cacheTier: 'dynamic',
      });
    }
    if (authorNoteResolved && authorNotePosition === 'before_char') {
      const noteLine = `[Author's Note: ${authorNoteResolved}]`;
      sections.push({
        label: "Author's Note · Before Char",
        role: 'system',
        content: noteLine,
        tokens: estimateTokens(noteLine),
        cacheTier: 'dynamic',
      });
    }
    if (lore.beforeChar.length > 0) {
      const loreBeforeText = lore.beforeChar.map((l) => l.content).join('\n\n');
      sections.push({
        label: `World Info · Before Char (${lore.beforeChar.length})`,
        role: 'system',
        content: loreBeforeText,
        tokens: estimateTokens(loreBeforeText),
        cacheTier: lore.beforeChar.every((l) => l.isConstant) ? 'static' : 'dynamic',
      });
    }
    const charBlock = buildCharacterSection(true);
    if (charBlock) {
      sections.push({
        label: 'Character & Persona',
        role: 'system',
        content: charBlock,
        tokens: estimateTokens(charBlock),
        cacheTier:
          !staticCharHasVolatileMacro &&
          scriptPersonalityNotes.length === 0 &&
          scriptScenarioNotes.length === 0
            ? 'static'
            : 'dynamic',
      });
    }
    if (authorNoteResolved && authorNotePosition === 'after_char') {
      const noteLine = `[Author's Note: ${authorNoteResolved}]`;
      sections.push({
        label: "Author's Note · After Char",
        role: 'system',
        content: noteLine,
        tokens: estimateTokens(noteLine),
        cacheTier: 'dynamic',
      });
    }
    if (lore.afterChar.length > 0) {
      const loreAfterText = lore.afterChar.map((l) => l.content).join('\n\n');
      sections.push({
        label: `World Info · After Char (${lore.afterChar.length})`,
        role: 'system',
        content: loreAfterText,
        tokens: estimateTokens(loreAfterText),
        cacheTier: lore.afterChar.every((l) => l.isConstant) ? 'static' : 'dynamic',
      });
    }
    if (lore.beforeExample.length > 0) {
      const beforeExText = lore.beforeExample.map((l) => l.content).join('\n\n');
      sections.push({
        label: `World Info · Before Examples (${lore.beforeExample.length})`,
        role: 'system',
        content: beforeExText,
        tokens: estimateTokens(beforeExText),
        cacheTier: lore.beforeExample.every((l) => l.isConstant) ? 'static' : 'dynamic',
      });
    }
    if (exampleText) {
      sections.push({
        label: 'Example Dialogue',
        role: 'system',
        content: exampleText,
        tokens: estimateTokens(exampleText),
        cacheTier: hasVolatileMacro(character.mes_example) ? 'dynamic' : 'static',
      });
    }
    if (lore.afterExample.length > 0) {
      const afterExText = lore.afterExample.map((l) => l.content).join('\n\n');
      sections.push({
        label: `World Info · After Examples (${lore.afterExample.length})`,
        role: 'system',
        content: afterExText,
        tokens: estimateTokens(afterExText),
        cacheTier: lore.afterExample.every((l) => l.isConstant) ? 'static' : 'dynamic',
      });
    }
  }

  const charPostHistory = character.post_history_instructions ?? '';
  const presetPostHistory = preset.postHistoryInstructions ?? '';
  const basePostHistoryText = resolveMacros(
    preferCharInstructions
      ? charPostHistory.trim() || presetPostHistory
      : presetPostHistory.trim() || charPostHistory,
    macroCtx
  ).trim();
  const isMultiChar = Boolean(groupMembers && groupMembers.length > 1);
  const antiPrefixRule =
    stripSpeakerPrefix && !isMultiChar
      ? `Write directly in character as ${character.name}, starting immediately with prose, action, or dialogue without any name label or colon prefix.`
      : '';
  const resolvedGuide = pendingGuide ? resolveMacros(pendingGuide, macroCtx).trim() : '';
  const guideRule = resolvedGuide ? `[Direction for next reply only: ${resolvedGuide}]` : '';
  const cleanTackRoomHints = tackRoomHints?.trim() ?? '';
  const postHistoryText = [basePostHistoryText, cleanTackRoomHints, antiPrefixRule, guideRule]
    .filter(Boolean)
    .join('\n');

  const formattedInChatAuthorNote =
    authorNoteResolved && authorNotePosition === 'in_chat'
      ? `[Author's Note: ${authorNoteResolved}]`
      : '';
  const fixedSystemTokens =
    sections.reduce((sum, s) => sum + s.tokens, 0) +
    estimateTokens(postHistoryText) +
    (formattedInChatAuthorNote ? estimateTokens(formattedInChatAuthorNote) : 0) +
    lore.atDepth.reduce((sum, l) => sum + l.tokens, 0);

  const effectiveContextBudget =
    preset.contextTokenBudget > 0 ? preset.contextTokenBudget : Number.POSITIVE_INFINITY;
  const reservedResponseTokens = preset.maxTokens > 0 ? preset.maxTokens : 0;

  const effectiveRecallBudget = Math.max(48, Math.min(2048, Math.floor(memoryRecallBudget)));
  const recallEnabled = memoryRecallMode !== 'off' && (sceneDigests.length > 0 || messages.length > 8);
  const reservedRecallTokens = recallEnabled
    ? Number.isFinite(effectiveContextBudget)
      ? Math.min(effectiveRecallBudget, Math.max(0, Math.floor(effectiveContextBudget * 0.25)))
      : effectiveRecallBudget
    : 0;

  const historyBudget = Math.max(
    0,
    effectiveContextBudget - reservedResponseTokens - fixedSystemTokens - reservedRecallTokens
  );

  // Pre-process all eligible story messages in chronological order
  interface ProcessedTurn {
    origIdx: number;
    role: 'user' | 'assistant';
    content: string;
    tokens: number;
    attachments?: PromptImageAttachment[];
  }
  const processedTurns: ProcessedTurn[] = [];
  let totalProcessedTokens = 0;
  const reasoningSeparator = reasoning?.separator !== undefined ? reasoning.separator : '\n\n';
  const requestReasoning = reasoning?.requestReasoning !== false;
  const maxThoughts =
    reasoning?.maxInPrompts && reasoning.maxInPrompts > 0
      ? reasoning.maxInPrompts
      : Number.POSITIVE_INFINITY;

  // Determine which assistant message indices keep inline reasoning (newest `maxThoughts` only)
  const keepReasoningIndices = new Set<number>();
  if (reasoning && requestReasoning && reasoning.addToPrompts) {
    let thoughtCount = 0;
    const prefixCheck = reasoning.prefix.trim() || '<think>';
    for (let i = messages.length - 1; i >= 0 && thoughtCount < maxThoughts; i--) {
      const m = messages[i];
      if (!m || m.role !== 'assistant' || m.ooc) continue;
      const stored = (m.swipesReasoning?.[m.activeSwipeIndex] ?? '').trim();
      const raw = getActiveMessageText(m);
      if (stored || raw.includes(prefixCheck)) {
        keepReasoningIndices.add(i);
        thoughtCount++;
      }
    }
  }

  const hasGroupSpeakerPrefix = Boolean(groupMembers && groupMembers.length > 1);
  const hasPromptRegex = Boolean(regexRules && regexRules.length > 0);
  const reasoningPrefix = reasoning ? reasoning.prefix.trim() || '<think>' : '';
  const reasoningSuffix = reasoning ? reasoning.suffix.trim() || '</think>' : '';
  const reasoningPrefixLower = reasoningPrefix.toLowerCase();
  const isDefaultReasoningTags =
    reasoningPrefixLower === '<think>' && reasoningSuffix.toLowerCase() === '</think>';

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role === 'system' || msg.ooc) continue;
    const rawText = getActiveMessageText(msg);
    const resolvedAttachments = attachmentsByMessageId?.[msg.id];
    const hasAttachments = Boolean(resolvedAttachments && resolvedAttachments.length > 0);
    const hasMacros = rawText.indexOf('{') !== -1;
    const needsGroupPrefix = hasGroupSpeakerPrefix && Boolean(msg.speakerName) && msg.role === 'assistant';
    const storedReasoning =
      msg.role === 'assistant' && reasoning
        ? (msg.swipesReasoning?.[msg.activeSwipeIndex] ?? '').trim()
        : '';
    const mayHaveReasoningTransform =
      msg.role === 'assistant' &&
      Boolean(reasoning) &&
      (keepReasoningIndices.has(i)
        ? Boolean(storedReasoning) && !rawText.includes(reasoningPrefix)
        : rawText.indexOf(' \n') !== -1 ||
          rawText.indexOf('\t\n') !== -1 ||
          rawText.indexOf('\n\n\n') !== -1 ||
          rawText.indexOf('<') !== -1 ||
          (reasoningPrefixLower.length > 0 &&
            (isDefaultReasoningTags
              ? rawText.indexOf('<') !== -1
              : rawText.toLowerCase().includes(reasoningPrefixLower))));

    if (!hasMacros && !hasPromptRegex && !needsGroupPrefix && !mayHaveReasoningTransform) {
      let cached = PURE_TURN_CACHE.get(msg);
      if (!cached || cached.rawText !== rawText) {
        const trimmed = rawText.trim();
        cached = { rawText, text: trimmed, tokens: trimmed ? estimateTokens(trimmed) : 0 };
        PURE_TURN_CACHE.set(msg, cached);
      }
      if (!cached.text && !hasAttachments) continue;
      processedTurns.push({
        origIdx: i,
        role: msg.role === 'user' ? 'user' : 'assistant',
        content: cached.text,
        tokens: cached.tokens,
        ...(hasAttachments ? { attachments: resolvedAttachments } : {}),
      });
      totalProcessedTokens += cached.tokens;
      continue;
    }

    let text = resolveMacros(rawText, macroCtx).trim();

    if (needsGroupPrefix) {
      text = `${msg.speakerName}: ${text}`;
    }

    if (msg.role === 'assistant' && reasoning) {
      const hasInlineReasoning = text.includes(reasoningPrefix);

      if (keepReasoningIndices.has(i)) {
        if (storedReasoning && !hasInlineReasoning) {
          text = `${reasoningPrefix}\n${storedReasoning}\n${reasoningSuffix}${text ? `${reasoningSeparator}${text}` : ''}`;
        }
      } else {
        text = splitReasoning(text, reasoningPrefix, reasoningSuffix).content;
      }
    }

    if (hasPromptRegex) {
      text = applyRegexRules(text, regexRules!, 'prompt');
    }

    if (!text && !hasAttachments) continue;
    const tok = text ? estimateTokens(text) : 0;
    processedTurns.push({
      origIdx: i,
      role: msg.role === 'user' ? 'user' : 'assistant',
      content: text,
      tokens: tok,
      ...(hasAttachments ? { attachments: resolvedAttachments } : {}),
    });
    totalProcessedTokens += tok;
  }

  // StreamingLLM-inspired Anchor Sink + PagedAttention/RadixAttention-inspired Stride-Block Eviction
  const safeAnchorCfg = kvCacheLayout
    ? Math.max(0, Math.min(8, Math.floor(kvCacheAnchorTurns)))
    : 0;
  const safeStride = kvCacheLayout
    ? Math.max(1, Math.min(32, Math.floor(kvCacheStrideTurns)))
    : 1;

  let resolvedHistory: Array<{
    role: 'user' | 'assistant';
    content: string;
    tokens: number;
    attachments?: PromptImageAttachment[];
  }> = [];
  let historyTokens = 0;
  let oldestHistoryMsgIdx = messages.length;
  let anchorTokens = 0;
  let anchorTurnsUsed = 0;
  let anchorHash = '';
  let evictedMessages = 0;
  let evictedBlockCount = 0;
  let turnsUntilNextEviction: number | undefined;

  const avgTurnTokens =
    processedTurns.length > 0 ? Math.max(1, totalProcessedTokens / processedTurns.length) : 1;

  if (totalProcessedTokens <= historyBudget || processedTurns.length === 0) {
    // No overflow — keep every turn verbatim and hash optional leading anchor sink
    resolvedHistory = processedTurns.map((t) => ({
      role: t.role,
      content: t.content,
      tokens: t.tokens,
      ...(t.attachments ? { attachments: t.attachments } : {}),
    }));
    historyTokens = totalProcessedTokens;
    oldestHistoryMsgIdx = processedTurns[0]?.origIdx ?? messages.length;
    if (safeAnchorCfg > 0 && processedTurns.length > 0) {
      const aCount = Math.min(safeAnchorCfg, processedTurns.length);
      const aSlice = processedTurns.slice(0, aCount);
      anchorTurnsUsed = aCount;
      anchorTokens = aSlice.reduce((s, t) => s + t.tokens, 0);
      anchorHash = computePrefixHash(aSlice.map((t) => `${t.role}:${t.content}`).join('\n'));
    }
    if (Number.isFinite(historyBudget)) {
      turnsUntilNextEviction = Math.max(0, Math.floor((historyBudget - historyTokens) / avgTurnTokens));
    }
  } else {
    // Overflow: retain Anchor Sink (if it fits <= 35% of historyBudget), then stride-evict middle history
    let anchorSlice: ProcessedTurn[] = [];
    if (safeAnchorCfg > 0 && processedTurns.length > 2) {
      const candidateCount = Math.min(safeAnchorCfg, processedTurns.length - 1);
      let aTok = 0;
      const maxAnchorBudget = historyBudget * 0.35;
      for (let i = 0; i < candidateCount; i++) {
        if (aTok + processedTurns[i].tokens > maxAnchorBudget) break;
        aTok += processedTurns[i].tokens;
        anchorSlice.push(processedTurns[i]);
      }
      anchorTokens = aTok;
      anchorTurnsUsed = anchorSlice.length;
      if (anchorSlice.length > 0) {
        anchorHash = computePrefixHash(
          anchorSlice.map((t) => `${t.role}:${t.content}`).join('\n')
        );
      }
    }

    const postAnchor = processedTurns.slice(anchorSlice.length);
    const tailBudget = Math.max(0, historyBudget - anchorTokens);

    // Find tightest tail start that fits inside tailBudget (always keep newest turn)
    let tailTok = 0;
    let minKeepStart = postAnchor.length - 1;
    for (let i = postAnchor.length - 1; i >= 0; i--) {
      const t = postAnchor[i].tokens;
      if (tailTok + t > tailBudget && i < postAnchor.length - 1) {
        break;
      }
      tailTok += t;
      minKeepStart = i;
    }

    // Align drop count to fixed stride blocks so the surviving prefix stays identical across turns
    let alignedStart = minKeepStart;
    if (safeStride >= 2 && minKeepStart > 0) {
      const blockCount = Math.ceil(minKeepStart / safeStride);
      const candidateStart = blockCount * safeStride;
      // Leave at least 2 newest turns (when available) so stride alignment never starves active context
      const maxAllowedStart = Math.max(0, postAnchor.length - Math.min(2, postAnchor.length));
      if (candidateStart <= maxAllowedStart) {
        alignedStart = candidateStart;
        evictedBlockCount = blockCount;
      } else {
        alignedStart = minKeepStart;
        evictedBlockCount = Math.max(1, Math.floor(minKeepStart / safeStride));
      }
    } else if (minKeepStart > 0) {
      evictedBlockCount = minKeepStart;
    }

    const tailSlice = postAnchor.slice(alignedStart);
    const keptTailTokens = tailSlice.reduce((s, t) => s + t.tokens, 0);
    evictedMessages = alignedStart;
    oldestHistoryMsgIdx = tailSlice[0]?.origIdx ?? messages.length;
    if (Number.isFinite(tailBudget)) {
      turnsUntilNextEviction = Math.max(
        0,
        Math.floor((tailBudget - keptTailTokens) / avgTurnTokens)
      );
    }

    resolvedHistory = [...anchorSlice, ...tailSlice].map((t) => ({
      role: t.role,
      content: t.content,
      tokens: t.tokens,
      ...(t.attachments ? { attachments: t.attachments } : {}),
    }));
    historyTokens = anchorTokens + keptTailTokens;
  }

  // Hybrid BM25 + 128-dim Int8 vector recall strictly over earlier scenes/turns
  const recalledMemorySection: PromptSectionPreview | null = (() => {
    if (!recallEnabled) return null;
    const recallCutoff =
      oldestHistoryMsgIdx < messages.length
        ? oldestHistoryMsgIdx
        : Math.max(0, messages.length - 8);
    const result =
      precomputedRecall ??
      recallMemoryDigests({
        mode: memoryRecallMode,
        digests: sceneDigests,
        messages,
        excludeAfterIndex: recallCutoff,
        topK: memoryRecallTopK,
        maxTokens: reservedRecallTokens || effectiveRecallBudget,
        userName: persona.name,
        charName: character.name,
        ...(queryNeuralVec ? { queryNeuralVec } : {}),
        ...(neuralModel ? { neuralModel } : {}),
      });
    if (!result.formattedBlock) return null;
    return {
      label: `Recalled Memory (${result.items.length})`,
      role: 'system',
      content: result.formattedBlock,
      tokens: estimateTokens(result.formattedBlock),
      cacheTier: 'dynamic',
    };
  })();

  const insertRecalledSection = (target: PromptSectionPreview[], sec: PromptSectionPreview | null) => {
    if (!sec) return;
    const memIdx = target.findIndex((s) => s.label === 'Memory Summary');
    if (memIdx >= 0) {
      target.splice(memIdx + 1, 0, sec);
      return;
    }
    if (kvCacheLayout) {
      const firstDynIdx = target.findIndex((s) => s.role === 'system' && s.cacheTier === 'dynamic');
      if (firstDynIdx >= 0) {
        target.splice(firstDynIdx, 0, sec);
        return;
      }
    }
    target.push(sec);
  };

  // Helper to inject @ Depth lore & Author's Note WITHOUT duplicating into systemInstruction
  const injectInChatItems = (
    baseMessages: Array<{
      role: 'user' | 'assistant';
      content: string;
      attachments?: PromptImageAttachment[];
    }>,
    targetSections: PromptSectionPreview[],
    extraItems: Array<{ depth: number; order?: number; label: string; content: string; role: 'system' | 'user' | 'assistant'; tokens: number }> = []
  ) => {
    const nextMessages = [...baseMessages];
    const itemsToInject: Array<{ depth: number; order: number; label: string; content: string; role: 'system' | 'user' | 'assistant'; tokens: number }> = [];

    for (const depthEntry of lore.atDepth) {
      itemsToInject.push({
        depth: Math.max(0, Math.min(depthEntry.depth ?? 4, nextMessages.length)),
        order: 100,
        label: `World Info · @ Depth ${depthEntry.depth ?? 4}`,
        content: `[World Info: ${depthEntry.content}]`,
        role: depthEntry.role ?? 'system',
        tokens: depthEntry.tokens,
      });
    }

    for (const extra of extraItems) {
      itemsToInject.push({
        depth: Math.max(0, Math.min(extra.depth, nextMessages.length)),
        order: extra.order ?? 100,
        label: extra.label,
        content: extra.content,
        role: extra.role,
        tokens: extra.tokens,
      });
    }

    if (formattedInChatAuthorNote) {
      const noteDepth = Math.max(0, Math.min(preset.authorNoteDepth, nextMessages.length));
      itemsToInject.push({
        depth: noteDepth,
        order: 999,
        label: `Author's Note (depth ${noteDepth})`,
        content: formattedInChatAuthorNote,
        role: 'system',
        tokens: estimateTokens(formattedInChatAuthorNote),
      });
    }

    // Sort descending by depth so insertions from deeper positions don't shift shallower indices
    itemsToInject.sort((a, b) => b.depth - a.depth || a.order - b.order);

    for (const item of itemsToInject) {
      const insertIdx = Math.max(0, nextMessages.length - item.depth);
      if (item.role === 'user' || item.role === 'assistant') {
        nextMessages.splice(insertIdx, 0, { role: item.role, content: item.content });
        targetSections.push({
          label: item.label,
          role: item.role,
          content: item.content,
          tokens: item.tokens,
        });
      } else {
        // Insert into the closest user message when available (single injection, never duplicated in systemInstruction)
        if (insertIdx < nextMessages.length && nextMessages[insertIdx]?.role === 'user') {
          nextMessages[insertIdx] = {
            ...nextMessages[insertIdx],
            role: 'user',
            content: `${item.content}\n\n${nextMessages[insertIdx].content}`,
          };
        } else {
          // No user turn at target slot — place cleanly into system sections once
          targetSections.push({
            label: item.label,
            role: 'system',
            content: item.content,
            tokens: item.tokens,
            cacheTier: 'dynamic',
          });
        }
      }
    }

    return nextMessages;
  };

  // Optional Prompt Manager override when enabled
  const activePmProfile = promptManager?.enabled
    ? promptManager.profiles.find((p) => p.id === promptManager.activeProfileId) ??
      promptManager.profiles[0]
    : undefined;

  if (activePmProfile) {
    const rebuiltSections: PromptSectionPreview[] = [];
    const preHistoryTurns: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    const postHistoryTurns: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    const inChatPmBlocks: Array<{
      depth: number;
      order: number;
      label: string;
      role: 'system' | 'user' | 'assistant';
      content: string;
      tokens: number;
    }> = [];
    let sawHistoryMarker = false;

    const hasEnabledMesExample = activePmProfile.blocks.some(
      (b) => b.enabled && b.marker === 'mes_example'
    );
    const hasEnabledCharPersonality = activePmProfile.blocks.some(
      (b) => b.enabled && b.marker === 'char_personality'
    );
    const hasEnabledScenario = activePmProfile.blocks.some(
      (b) => b.enabled && b.marker === 'scenario'
    );
    const loreBeforeText = lore.beforeChar.map((l) => l.content).join('\n\n');
    const loreBeforeExText = lore.beforeExample.map((l) => l.content).join('\n\n');
    const loreAfterExText = lore.afterExample.map((l) => l.content).join('\n\n');
    const loreAfterText = [
      ...lore.afterChar.map((l) => l.content),
      ...(!hasEnabledMesExample ? lore.beforeExample.map((l) => l.content) : []),
      ...(!hasEnabledMesExample ? lore.afterExample.map((l) => l.content) : []),
    ]
      .filter(Boolean)
      .join('\n\n');

    for (const blk of activePmProfile.blocks) {
      if (!blk.enabled) continue;
      if (blk.marker === 'chat_history') {
        sawHistoryMarker = true;
        continue;
      }
      if (blk.marker === 'mes_example') {
        if (loreBeforeExText) {
          rebuiltSections.push({
            label: `World Info · Before Examples (${lore.beforeExample.length})`,
            role: 'system',
            content: loreBeforeExText,
            tokens: estimateTokens(loreBeforeExText),
            cacheTier: lore.beforeExample.every((l) => l.isConstant) ? 'static' : 'dynamic',
          });
        }
        const exText = character.mes_example.trim()
          ? `[Example Dialogue]\n${resolveMacros(character.mes_example, macroCtx)}`
          : '';
        if (exText) {
          rebuiltSections.push({
            label: blk.name || blk.identifier,
            role: blk.role,
            content: exText,
            tokens: estimateTokens(exText),
            cacheTier: hasVolatileMacro(character.mes_example) ? 'dynamic' : 'static',
          });
        }
        if (loreAfterExText) {
          rebuiltSections.push({
            label: `World Info · After Examples (${lore.afterExample.length})`,
            role: 'system',
            content: loreAfterExText,
            tokens: estimateTokens(loreAfterExText),
            cacheTier: lore.afterExample.every((l) => l.isConstant) ? 'static' : 'dynamic',
          });
        }
        continue;
      }
      let blockText = '';
      let pmCacheTier: 'static' | 'dynamic' = 'static';
      if (blk.marker === 'world_info_before') {
        blockText = loreBeforeText;
        pmCacheTier = lore.beforeChar.every((l) => l.isConstant) ? 'static' : 'dynamic';
      } else if (blk.marker === 'world_info_after') {
        blockText = loreAfterText;
        const afterEntries = [
          ...lore.afterChar,
          ...(!hasEnabledMesExample ? lore.beforeExample : []),
          ...(!hasEnabledMesExample ? lore.afterExample : []),
        ];
        pmCacheTier = afterEntries.every((l) => l.isConstant) ? 'static' : 'dynamic';
      } else if (blk.marker === 'char_description') {
        blockText = character.description.trim()
          ? `[${character.name}'s Description]\n${resolveMacros(character.description, macroCtx)}`
          : '';
        pmCacheTier = hasVolatileMacro(character.description) ? 'dynamic' : 'static';
      } else if (blk.marker === 'char_personality') {
        blockText = effectivePersonality ? `[Personality]\n${effectivePersonality}` : '';
        pmCacheTier =
          scriptPersonalityNotes.length > 0 || hasVolatileMacro(character.personality)
            ? 'dynamic'
            : 'static';
      } else if (blk.marker === 'scenario') {
        blockText = effectiveScenario ? `[Scenario]\n${effectiveScenario}` : '';
        pmCacheTier =
          scriptScenarioNotes.length > 0 || hasVolatileMacro(character.scenario)
            ? 'dynamic'
            : 'static';
      } else if (blk.marker === 'persona') {
        blockText = persona.description.trim()
          ? `[${persona.name}'s Persona (${persona.pronouns.sub}/${persona.pronouns.obj}/${persona.pronouns.poss})]\n${resolveMacros(persona.description, macroCtx)}`
          : '';
        pmCacheTier = hasVolatileMacro(persona.description) ? 'dynamic' : 'static';
      } else {
        const raw = blk.identifier === 'main' && !blk.content.trim() ? effectiveSystem : blk.content;
        const rawTemplate =
          blk.identifier === 'main' && !blk.content.trim() ? rawEffectiveSystem : blk.content;
        blockText = resolveMacros(raw, macroCtx).trim();
        pmCacheTier = hasVolatileMacro(rawTemplate) ? 'dynamic' : 'static';
      }

      if (!blockText) continue;
      if (blk.marker === 'custom' && blk.injection_position === 1) {
        const depth = Math.max(0, Math.floor(blk.injection_depth ?? 4));
        const order = typeof blk.injection_order === 'number' ? blk.injection_order : 100;
        inChatPmBlocks.push({
          depth,
          order,
          label: `${blk.name || blk.identifier} @${depth}`,
          role: blk.role,
          content: blockText,
          tokens: estimateTokens(blockText),
        });
        continue;
      }
      if (blk.role === 'user' || blk.role === 'assistant') {
        if (sawHistoryMarker) postHistoryTurns.push({ role: blk.role, content: blockText });
        else preHistoryTurns.push({ role: blk.role, content: blockText });
      }
      rebuiltSections.push({
        label: blk.name || blk.identifier,
        role: blk.role,
        content: blockText,
        tokens: estimateTokens(blockText),
        cacheTier: pmCacheTier,
      });
    }

    if (resolvedMemory) {
      const memBlock = `[Story Summary]\n${resolvedMemory}`;
      rebuiltSections.push({
        label: 'Memory Summary',
        role: 'system',
        content: memBlock,
        tokens: estimateTokens(memBlock),
        cacheTier: 'dynamic',
      });
    }

    if (cleanTracker.length > 0) {
      const trackerBlock = `[Current Scene State]\n${cleanTracker.map((i) => `- ${i.key}: ${i.value}`).join('\n')}`;
      rebuiltSections.push({
        label: 'Scene State Tracker',
        role: 'system',
        content: trackerBlock,
        tokens: estimateTokens(trackerBlock),
        cacheTier: 'dynamic',
      });
    }

    if (persistentOocBlock) {
      rebuiltSections.push({
        label: 'Persistent OOC Notes',
        role: 'system',
        content: persistentOocBlock,
        tokens: estimateTokens(persistentOocBlock),
        cacheTier: 'dynamic',
      });
    }

    const fallbackScriptParts: string[] = [];
    if (!hasEnabledCharPersonality && scriptPersonalityNotes.length > 0) {
      fallbackScriptParts.push(`[Active Traits]\n${scriptPersonalityNotes.join('\n')}`);
    }
    if (!hasEnabledScenario && scriptScenarioNotes.length > 0) {
      fallbackScriptParts.push(`[Active Situation]\n${scriptScenarioNotes.join('\n')}`);
    }
    if (fallbackScriptParts.length > 0) {
      const scriptBlock = fallbackScriptParts.join('\n\n');
      rebuiltSections.push({
        label: 'Dynamic Script Context',
        role: 'system',
        content: scriptBlock,
        tokens: estimateTokens(scriptBlock),
        cacheTier: 'dynamic',
      });
    }

    if (authorNoteResolved && (authorNotePosition === 'before_char' || authorNotePosition === 'after_char')) {
      const noteLine = `[Author's Note: ${authorNoteResolved}]`;
      rebuiltSections.push({
        label: authorNotePosition === 'before_char' ? "Author's Note · Before Char" : "Author's Note · After Char",
        role: 'system',
        content: noteLine,
        tokens: estimateTokens(noteLine),
        cacheTier: 'dynamic',
      });
    }

    const baseHistory = resolvedHistory.map((m) => ({
      role: m.role,
      content: m.content,
      ...(m.attachments ? { attachments: m.attachments } : {}),
    }));
    const injectedHistory = injectInChatItems(baseHistory, rebuiltSections, inChatPmBlocks);

    if (recalledMemorySection) {
      rebuiltSections.push(recalledMemorySection);
    }

    if (postHistoryText) {
      rebuiltSections.push({
        label: 'Post-History Instructions',
        role: 'system',
        content: postHistoryText,
        tokens: estimateTokens(postHistoryText),
        cacheTier: 'dynamic',
      });
    }

    const systemInstructionPm = rebuiltSections
      .filter((s) => s.role === 'system')
      .map((s) => s.content)
      .join('\n\n');
    const cleanTrailingCue = trailingUserCue?.trim() ?? '';
    const pmMessages = [
      ...preHistoryTurns,
      ...injectedHistory,
      ...postHistoryTurns,
      ...(cleanTrailingCue ? [{ role: 'user' as const, content: cleanTrailingCue }] : []),
    ];
    const pmHistoryTokens = pmMessages.reduce((sum, m) => sum + estimateTokens(m.content), 0);

    const cacheExtra: CacheMetricsExtra = {
      anchorTokens,
      anchorTurns: anchorTurnsUsed,
      anchorHash,
      strideBlockSize: safeStride,
      evictedMessages,
      evictedBlockCount,
      turnsUntilNextEviction,
      previousMetrics: previousCacheMetrics,
    };

    if (kvCacheLayout && anchorTurnsUsed > 0) {
      const anchorText = resolvedHistory
        .slice(0, anchorTurnsUsed)
        .map((m) => `${m.role === 'user' ? persona.name : character.name}: ${m.content}`)
        .join('\n\n');
      rebuiltSections.push({
        label: `Anchor Sink (${anchorTurnsUsed}t)`,
        role: 'user',
        content: anchorText,
        tokens: anchorTokens,
        cacheTier: 'anchor',
      });
    }

    const finalSectionsPm =
      calFactor === 1.0
        ? rebuiltSections
        : rebuiltSections.map((s) => ({ ...s, tokens: scaleTokens(s.tokens) }));
    const scaledHistoryTokensPm = scaleTokens(pmHistoryTokens);
    const totalTokensPm =
      finalSectionsPm.filter((s) => s.role === 'system').reduce((sum, s) => sum + s.tokens, 0) +
      scaledHistoryTokensPm;

    const buildStorySlots = (): StoryStringSlots => ({
      system: effectiveSystem,
      description: character.description.trim()
        ? resolveMacros(character.description, macroCtx).trim()
        : '',
      personality: effectivePersonality,
      scenario: effectiveScenario,
      persona: persona.description.trim()
        ? resolveMacros(persona.description, macroCtx).trim()
        : '',
      lore: [
        ...lore.beforeChar,
        ...lore.afterChar,
        ...lore.beforeExample,
        ...lore.afterExample,
      ]
        .map((l) => l.content)
        .filter(Boolean)
        .join('\n\n'),
      mesExamples: character.mes_example.trim()
        ? resolveMacros(character.mes_example, macroCtx).trim()
        : '',
      memory: resolvedMemory || undefined,
      tracker:
        cleanTracker.length > 0
          ? `[Current Scene State]\n${cleanTracker.map((i) => `- ${i.key}: ${i.value}`).join('\n')}`
          : undefined,
      ooc: persistentOocBlock || undefined,
      authorNote:
        authorNoteResolved &&
        (authorNotePosition === 'before_char' ||
          authorNotePosition === 'after_char' ||
          finalSectionsPm.some((s) => s.role === 'system' && s.label.startsWith("Author's Note")))
          ? `[Author's Note: ${authorNoteResolved}]`
          : undefined,
      postHistory: postHistoryText || undefined,
    });

    return {
      systemInstruction: systemInstructionPm,
      ...(postHistoryText ? { postHistoryInstructions: postHistoryText } : {}),
      ...(contextTemplate?.useInstructFormatting
        ? {
            instructPrompt: buildInstructPrompt(
              contextTemplate,
              systemInstructionPm,
              pmMessages,
              macroCtx,
              buildStorySlots()
            ),
          }
        : {}),
      messages: pmMessages,
      sections: finalSectionsPm,
      triggeredLore: lore.triggered,
      loreMatcherStats: lore.matcherStats,
      ...(lore.nextLoreLastFired ? { nextLoreLastFired: lore.nextLoreLastFired } : {}),
      ...(varsMutated ? { nextChatVariables: workingVars } : {}),
      totalTokens: totalTokensPm,
      cacheMetrics: computePromptCacheMetrics(
        finalSectionsPm,
        scaledHistoryTokensPm,
        totalTokensPm,
        kvCacheLayout,
        cacheExtra
      ),
    };
  }

  // Default prompt assembly path
  insertRecalledSection(sections, recalledMemorySection);
  const baseMessages = resolvedHistory.map((m) => ({
    role: m.role,
    content: m.content,
    ...(m.attachments ? { attachments: m.attachments } : {}),
  }));
  const chatMessagesForModel = injectInChatItems(baseMessages, sections);
  if (trailingUserCue?.trim()) {
    chatMessagesForModel.push({ role: 'user', content: trailingUserCue.trim() });
  }

  if (postHistoryText) {
    sections.push({
      label: 'Post-History Instructions',
      role: 'system',
      content: postHistoryText,
      tokens: estimateTokens(postHistoryText),
      cacheTier: 'dynamic',
    });
  }

  if (kvCacheLayout && anchorTurnsUsed > 0) {
    const anchorText = resolvedHistory
      .slice(0, anchorTurnsUsed)
      .map((m) => `${m.role === 'user' ? persona.name : character.name}: ${m.content}`)
      .join('\n\n');
    sections.push({
      label: `Anchor Sink (${anchorTurnsUsed}t)`,
      role: 'user',
      content: anchorText,
      tokens: anchorTokens,
      cacheTier: 'anchor',
    });
  }

  const systemInstruction = sections
    .filter((s) => s.role === 'system')
    .map((s) => s.content)
    .join('\n\n');
  const finalHistoryTokens = chatMessagesForModel.reduce((sum, m) => sum + estimateTokens(m.content), 0);
  const finalSections =
    calFactor === 1.0
      ? sections
      : sections.map((s) => ({ ...s, tokens: scaleTokens(s.tokens) }));
  const scaledHistoryTokens = scaleTokens(finalHistoryTokens);
  const totalTokens =
    finalSections.filter((s) => s.role === 'system').reduce((sum, s) => sum + s.tokens, 0) +
    scaledHistoryTokens;

  const defaultCacheExtra: CacheMetricsExtra = {
    anchorTokens,
    anchorTurns: anchorTurnsUsed,
    anchorHash,
    strideBlockSize: safeStride,
    evictedMessages,
    evictedBlockCount,
    turnsUntilNextEviction,
    previousMetrics: previousCacheMetrics,
  };

  const defaultStorySlots: StoryStringSlots | undefined = contextTemplate?.useInstructFormatting
    ? {
        system: effectiveSystem,
        description: character.description.trim()
          ? resolveMacros(character.description, macroCtx).trim()
          : '',
        personality: effectivePersonality,
        scenario: effectiveScenario,
        persona: persona.description.trim()
          ? resolveMacros(persona.description, macroCtx).trim()
          : '',
        lore: [
          ...lore.beforeChar,
          ...lore.afterChar,
          ...lore.beforeExample,
          ...lore.afterExample,
        ]
          .map((l) => l.content)
          .filter(Boolean)
          .join('\n\n'),
        mesExamples: character.mes_example.trim()
          ? resolveMacros(character.mes_example, macroCtx).trim()
          : '',
        memory: resolvedMemory || undefined,
        tracker:
          cleanTracker.length > 0
            ? `[Current Scene State]\n${cleanTracker.map((i) => `- ${i.key}: ${i.value}`).join('\n')}`
            : undefined,
        ooc: persistentOocBlock || undefined,
        authorNote:
          authorNoteResolved &&
          (authorNotePosition === 'before_char' ||
            authorNotePosition === 'after_char' ||
            finalSections.some((s) => s.role === 'system' && s.label.startsWith("Author's Note")))
            ? `[Author's Note: ${authorNoteResolved}]`
            : undefined,
        postHistory: postHistoryText || undefined,
      }
    : undefined;

  return {
    systemInstruction,
    ...(postHistoryText ? { postHistoryInstructions: postHistoryText } : {}),
    ...(contextTemplate?.useInstructFormatting
      ? {
          instructPrompt: buildInstructPrompt(
            contextTemplate,
            systemInstruction,
            chatMessagesForModel,
            macroCtx,
            defaultStorySlots
          ),
        }
      : {}),
    messages: chatMessagesForModel,
    sections: finalSections,
    triggeredLore: lore.triggered,
    loreMatcherStats: lore.matcherStats,
    ...(lore.nextLoreLastFired ? { nextLoreLastFired: lore.nextLoreLastFired } : {}),
    ...(varsMutated ? { nextChatVariables: workingVars } : {}),
    totalTokens,
    cacheMetrics: computePromptCacheMetrics(
      finalSections,
      scaledHistoryTokens,
      totalTokens,
      kvCacheLayout,
      defaultCacheExtra
    ),
  };
}

/**
 * Token-optimized prompt builder for in-chat OOC mode.
 * - Uses ONLY the preset's OOC System Prompt (or DEFAULT_OOC_SYSTEM_PROMPT) — skips
 *   the RP Main System Prompt, Post-History Instructions, Author's Note, Example Dialogue,
 *   Prompt Manager blocks, and previous reasoning traces.
 * - Includes compact canon reference (character, scenario, persona, summary, scene state)
 *   and ONLY lorebook entries triggered by recent RP messages or the current OOC question.
 * - Preserves strict user/assistant turn alternation across recent RP + prior OOC turns.
 */
export function assembleOocPrompt(params: {
  character: CharacterCard;
  persona: UserPersona;
  preset: SamplingPreset;
  globalBook?: CharacterBook;
  extraBooks?: CharacterBook[];
  globalLoreSettings?: GlobalLoreSettings;
  messages: ChatMessage[];
  oocUserMessage: string;
  memorySummary?: string;
  stateTracker?: StateTrackerEntry[];
  groupMembers?: CharacterCard[];
  stripOocTags?: boolean;
  reasoning?: ReasoningConfig;
  /** When false, suppresses character.character_book during lore scanning (Off/Custom modes) */
  includeCharacterBook?: boolean;
  /** Optional branch-local variables accessible via {{getvar::k}} */
  chatVariables?: Record<string, string>;
}): AssembledPrompt {
  const {
    character,
    persona,
    preset,
    globalBook,
    extraBooks = [],
    globalLoreSettings,
    messages,
    oocUserMessage,
    memorySummary,
    stateTracker,
    groupMembers,
    stripOocTags = true,
    reasoning,
    includeCharacterBook = true,
    chatVariables,
  } = params;

  const cleanQuestion = oocUserMessage.trim();
  const nonOocMsgs = messages.filter((m) => m.role !== 'system' && !m.ooc);
  const priorOocMsgs = messages.filter((m) => m.role !== 'system' && m.ooc);

  const lastOocRpEntry = nonOocMsgs.length > 0 ? nonOocMsgs[nonOocMsgs.length - 1] : undefined;
  const lastUserObj = [...nonOocMsgs].reverse().find((m) => m.role === 'user');
  const lastCharObj = [...nonOocMsgs].reverse().find((m) => m.role === 'assistant');
  const macroCtx: MacroContext = {
    user: persona.name,
    char: character.name,
    pronouns: persona.pronouns,
    personaDescription: persona.description,
    charDescription: character.description,
    charPrompt: character.system_prompt,
    charVersion: character.character_version,
    groupNames: groupMembers?.map((g) => g.name),
    lastMessage: lastOocRpEntry ? getActiveMessageText(lastOocRpEntry) : '',
    lastUserMessage: lastUserObj ? getActiveMessageText(lastUserObj) : '',
    lastCharMessage: lastCharObj ? getActiveMessageText(lastCharObj) : '',
    lastMessageAt: lastOocRpEntry?.createdAt,
    variables: cloneSafeStringRecord(chatVariables),
    seed: `ooc:${character.id}:${nonOocMsgs.length}:${priorOocMsgs.length}`,
  };

  // Scan triggered lorebook entries using full non-OOC RP history (stripped of <think> blocks) + new OOC question
  const maxOocLoreWindow = computeMaxLoreWindow(
    [includeCharacterBook ? character.character_book : undefined, globalBook, ...extraBooks],
    globalLoreSettings
  );
  const oocLoreStripStart = Math.max(0, nonOocMsgs.length - maxOocLoreWindow);
  const oocThinkOpen = reasoning?.prefix || '<think>';
  const oocThinkClose = reasoning?.suffix || '</think>';
  const recentRpTextsForScan = nonOocMsgs.map((m, idx) => {
    const raw = getActiveMessageText(m);
    if (idx < oocLoreStripStart || m.role !== 'assistant') return raw;
    return splitReasoning(raw, oocThinkOpen, oocThinkClose).content;
  });
  if (cleanQuestion) {
    recentRpTextsForScan.push(cleanQuestion);
  }
  const lore = scanLorebooks({
    characterBook: includeCharacterBook ? character.character_book : undefined,
    globalBook,
    extraBooks,
    globalSettings: globalLoreSettings,
    recentMessages: recentRpTextsForScan,
    macroContext: macroCtx,
    activePersonaId: persona.id,
  });

  const sections: PromptSectionPreview[] = [];

  const rawOocSys = preset.oocSystemPrompt?.trim() || DEFAULT_OOC_SYSTEM_PROMPT;
  const resolvedOocSys = resolveMacros(rawOocSys, macroCtx).trim();
  sections.push({
    label: 'OOC System Prompt',
    role: 'system',
    content: resolvedOocSys,
    tokens: estimateTokens(resolvedOocSys),
  });

  const canonParts: string[] = [];
  if (groupMembers && groupMembers.length > 1) {
    canonParts.push(
      `[Group Chat Characters: ${groupMembers.map((g) => g.name).join(', ')}]`
    );
  } else {
    canonParts.push(`[Character: ${character.name}]`);
  }
  if (character.description.trim()) {
    canonParts.push(`Description: ${resolveMacros(character.description, macroCtx).trim()}`);
  }
  if (character.personality.trim()) {
    canonParts.push(`Personality: ${resolveMacros(character.personality, macroCtx).trim()}`);
  }
  if (character.scenario.trim()) {
    canonParts.push(`Scenario: ${resolveMacros(character.scenario, macroCtx).trim()}`);
  }
  if (persona.description.trim()) {
    canonParts.push(
      `User Persona (${persona.name}): ${resolveMacros(persona.description, macroCtx).trim()}`
    );
  }
  const resolvedMemory = memorySummary ? resolveMacros(memorySummary, macroCtx).trim() : '';
  if (resolvedMemory) {
    canonParts.push(`Story Summary: ${resolvedMemory}`);
  }
  const cleanTracker = (stateTracker ?? [])
    .map((item) => ({ key: item.key.trim(), value: resolveMacros(item.value, macroCtx).trim() }))
    .filter((item) => item.key && item.value);
  if (cleanTracker.length > 0) {
    canonParts.push(
      `Scene State:\n${cleanTracker.map((i) => `- ${i.key}: ${i.value}`).join('\n')}`
    );
  }
  const canonBlock = canonParts.join('\n\n');
  sections.push({
    label: 'Canon Context',
    role: 'system',
    content: canonBlock,
    tokens: estimateTokens(canonBlock),
  });

  if (lore.triggered.length > 0) {
    const loreContent = lore.triggered
      .map((l) => (l.name ? `[${l.name}]\n${l.content}` : l.content))
      .join('\n\n');
    sections.push({
      label: `Triggered Lorebook (${lore.triggered.length})`,
      role: 'system',
      content: loreContent,
      tokens: estimateTokens(loreContent),
    });
  }

  const thinkPrefix = reasoning?.prefix?.trim() || '<think>';
  const thinkSuffix = reasoning?.suffix?.trim() || '</think>';

  const transcriptLines = nonOocMsgs
    .slice(-14)
    .map((m) => {
      let text = resolveMacros(getActiveMessageText(m), macroCtx);
      if (m.role === 'assistant') {
        text = splitReasoning(text, thinkPrefix, thinkSuffix).content;
      }
      if (stripOocTags) {
        text = stripHiddenTags(text);
      }
      text = text.trim();
      if (!text) return '';
      const who =
        m.role === 'user' ? persona.name : m.speakerName || character.name || 'AI';
      return `${who}: ${text}`;
    })
    .filter(Boolean);

  const turns: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  const pushTurn = (role: 'user' | 'assistant', content: string) => {
    const trimmed = content.trim();
    if (!trimmed) return;
    const prev = turns[turns.length - 1];
    if (prev && prev.role === role) {
      prev.content = `${prev.content}\n\n${trimmed}`;
    } else {
      turns.push({ role, content: trimmed });
    }
  };

  if (transcriptLines.length > 0) {
    pushTurn('user', `[Recent RP Transcript]\n${transcriptLines.join('\n\n')}`);
  }

  const MAX_OOC_HISTORY_CHARS = 8_000;
  let oocHistoryChars = 0;
  const oocHistoryTurns: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  for (const m of [...priorOocMsgs.slice(-10)].reverse()) {
    let text = resolveMacros(getActiveMessageText(m), macroCtx);
    if (m.role === 'assistant') {
      text = splitReasoning(text, thinkPrefix, thinkSuffix).content;
    }
    if (stripOocTags) {
      text = stripHiddenTags(text);
    }
    text = text.trim();
    if (!text) continue;
    const role: 'user' | 'assistant' = m.role === 'user' ? 'user' : 'assistant';
    const wrapperLen = role === 'user' ? '[User OOC]\n'.length : 0;
    const projectedLen = text.length + wrapperLen;
    if (oocHistoryChars + projectedLen > MAX_OOC_HISTORY_CHARS) {
      const remaining = MAX_OOC_HISTORY_CHARS - oocHistoryChars - wrapperLen;
      if (remaining > 80) {
        let startIdx = Math.max(0, text.length - remaining + 1);
        if (startIdx > 0 && startIdx < text.length) {
          const code = text.charCodeAt(startIdx);
          if (code >= 0xdc00 && code <= 0xdfff) startIdx += 1;
        }
        text = `…${text.slice(startIdx)}`;
      } else {
        break;
      }
    }
    oocHistoryChars += text.length + wrapperLen + 2;
    oocHistoryTurns.push({ role, text });
  }
  for (const item of oocHistoryTurns.reverse()) {
    pushTurn(item.role, item.role === 'user' ? `[User OOC]\n${item.text}` : item.text);
  }

  if (cleanQuestion) {
    pushTurn('user', `[User OOC]\n${cleanQuestion}`);
  }

  const systemInstruction = sections
    .filter((s) => s.role === 'system')
    .map((s) => s.content)
    .join('\n\n');
  const totalTokens =
    sections.filter((s) => s.role === 'system').reduce((sum, s) => sum + s.tokens, 0) +
    turns.reduce((sum, m) => sum + estimateTokens(m.content), 0);

  return {
    systemInstruction,
    messages: turns,
    sections,
    triggeredLore: lore.triggered,
    loreMatcherStats: lore.matcherStats,
    totalTokens,
  };
}
