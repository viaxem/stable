import type {
  CharacterBook,
  CharacterCard,
  ChatLorebookMode,
  GlobalLoreSettings,
  LoreEntry,
  LoreInsertionStrategy,
  LoreMatcherStats,
  LoreMatchMode,
  LorePosition,
  LoreSelectiveLogic,
  MacroContext,
  PromptRole,
  TriggeredLoreInfo,
} from '../types/sable';
import { AhoCorasickAutomaton, type AutomatonPattern } from './ahoCorasick';
import { BoundedCache, fnv1a32, stripPrototypeKeys } from './coreUtils';
import { resolveMacros } from './macros';
import { computeInt8Embedding, cosineInt8 } from './memoryRecall';
import { isSafeRegexPattern } from './prose';
import { estimateTokensCalibrated } from './tokenEstimator';

const MAX_LOREBOOK_JSON_BYTES = 5 * 1024 * 1024;
const MAX_LOREBOOK_SCRIPT_BYTES = 32_000;
export const MAX_LOREBOOK_ENTRIES = 2000;
export const MAX_LOREBOOK_SCAN_DEPTH = 200;
export const MAX_LOREBOOK_TOKEN_BUDGET = 64_000;

const utf8ByteEncoder = new TextEncoder();
function exceedsUtf8ByteLimit(text: string, maxBytes: number): boolean {
  if (text.length > maxBytes) return true;
  if (text.length * 3 <= maxBytes) return false;
  return utf8ByteEncoder.encode(text).byteLength > maxBytes;
}

export function estimateTokens(text: string): number {
  return estimateTokensCalibrated(text);
}

interface CandidateEntry {
  entry: LoreEntry;
  source: 'character' | 'global' | 'book';
  bookKey: string;
}

function parseRegexLiteral(raw: string, caseSensitive: boolean): RegExp | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const slashMatch = trimmed.match(/^\/(.+)\/([gimsuy]*)$/);
  if (slashMatch) {
    const pattern = slashMatch[1];
    if (!isSafeRegexPattern(pattern)) return null;
    try {
      const flags = slashMatch[2].replace(/[gy]/g, '');
      const finalFlags = caseSensitive ? flags : flags.includes('i') ? flags : `${flags}i`;
      return new RegExp(pattern, finalFlags);
    } catch {
      return null;
    }
  }
  if (!isSafeRegexPattern(trimmed)) return null;
  try {
    return new RegExp(trimmed, caseSensitive ? '' : 'i');
  } catch {
    return null;
  }
}

interface CompiledKeyMatcher {
  rawKey: string;
  regex: RegExp | null;
  exactCaseKey: string | null;
  lowerKey: string | null;
  wholeWord: boolean;
}

function compileKeyMatcher(key: string, entry: LoreEntry): CompiledKeyMatcher | null {
  const cleanKey = key.trim();
  if (!cleanKey) return null;

  if (entry.use_regex || /^\/.+\/[gimsuy]*$/.test(cleanKey)) {
    const rx = parseRegexLiteral(cleanKey, entry.case_sensitive);
    if (rx) {
      return { rawKey: cleanKey, regex: rx, exactCaseKey: null, lowerKey: null, wholeWord: false };
    }
  }

  // Whole-word literal keys now run inside the single-pass Aho-Corasick automaton
  // with zero-allocation Unicode boundary checks at match time!
  if (entry.case_sensitive) {
    return {
      rawKey: cleanKey,
      regex: null,
      exactCaseKey: cleanKey,
      lowerKey: null,
      wholeWord: Boolean(entry.match_whole_words),
    };
  }

  return {
    rawKey: cleanKey,
    regex: null,
    exactCaseKey: null,
    lowerKey: cleanKey.toLowerCase(),
    wholeWord: Boolean(entry.match_whole_words),
  };
}

interface AcPatternPayload {
  candIdx: number;
  isSecondary: boolean;
  rawKey: string;
}

interface CachedAutomatonBundle {
  ci: AhoCorasickAutomaton<AcPatternPayload>;
  cs: AhoCorasickAutomaton<AcPatternPayload>;
  totalKeys: number;
}

const AUTOMATON_CACHE = new BoundedCache<string, CachedAutomatonBundle>(24);
const LORE_EMBEDDING_CACHE = new WeakMap<LoreEntry, { sig: string; vec: Int8Array }>();

function getLoreEntryEmbedding(entry: LoreEntry): Int8Array {
  const contentHash = fnv1a32(entry.content);
  const sig = `${entry.name ?? ''}|${entry.keys.join(',')}|${entry.content.length}:${contentHash}`;
  const cached = LORE_EMBEDDING_CACHE.get(entry);
  if (cached && cached.sig === sig) return cached.vec;
  const text = `${entry.name ?? ''} ${entry.keys.join(' ')} ${entry.content}`;
  const vec = computeInt8Embedding(text);
  LORE_EMBEDDING_CACHE.set(entry, { sig, vec });
  return vec;
}

interface CompiledEntryCacheItem {
  keysRef: string[];
  secKeysRef: string[];
  keysSig: number;
  secKeysSig: number;
  useRegex: boolean;
  caseSensitive: boolean;
  matchWholeWords: boolean;
  primaryMatchers: CompiledKeyMatcher[];
  secondaryMatchers: CompiledKeyMatcher[];
  primaryRegex: CompiledKeyMatcher[];
  secondaryRegex: CompiledKeyMatcher[];
}

const COMPILED_ENTRY_CACHE = new WeakMap<LoreEntry, CompiledEntryCacheItem>();

function signatureForKeys(keys: string[]): number {
  let h = keys.length >>> 0;
  for (let i = 0; i < keys.length; i++) {
    h = fnv1a32(keys[i] ?? '', h ^ 0x9e3779b9);
  }
  return h >>> 0;
}

function getCompiledMatchersForEntry(
  rawEntry: LoreEntry,
  effectiveCaseSensitive: boolean,
  effectiveMatchWholeWords: boolean
): {
  primaryMatchers: CompiledKeyMatcher[];
  secondaryMatchers: CompiledKeyMatcher[];
  primaryRegex: CompiledKeyMatcher[];
  secondaryRegex: CompiledKeyMatcher[];
  keysSig: number;
  secKeysSig: number;
  effectiveEntry: LoreEntry;
} {
  const effectiveEntry: LoreEntry =
    rawEntry.case_sensitive === effectiveCaseSensitive &&
    rawEntry.match_whole_words === effectiveMatchWholeWords
      ? rawEntry
      : {
          ...rawEntry,
          case_sensitive: effectiveCaseSensitive,
          match_whole_words: effectiveMatchWholeWords,
        };

  const keysSig = signatureForKeys(rawEntry.keys);
  const secKeysSig = signatureForKeys(rawEntry.secondary_keys);
  const cached = COMPILED_ENTRY_CACHE.get(rawEntry);
  if (
    cached &&
    cached.keysRef === rawEntry.keys &&
    cached.secKeysRef === rawEntry.secondary_keys &&
    cached.keysSig === keysSig &&
    cached.secKeysSig === secKeysSig &&
    cached.useRegex === Boolean(rawEntry.use_regex) &&
    cached.caseSensitive === effectiveCaseSensitive &&
    cached.matchWholeWords === effectiveMatchWholeWords
  ) {
    return {
      primaryMatchers: cached.primaryMatchers,
      secondaryMatchers: cached.secondaryMatchers,
      primaryRegex: cached.primaryRegex,
      secondaryRegex: cached.secondaryRegex,
      keysSig,
      secKeysSig,
      effectiveEntry,
    };
  }

  const primaryMatchers: CompiledKeyMatcher[] = [];
  const primaryRegex: CompiledKeyMatcher[] = [];
  for (let i = 0; i < rawEntry.keys.length; i++) {
    const m = compileKeyMatcher(rawEntry.keys[i], effectiveEntry);
    if (m) {
      primaryMatchers.push(m);
      if (m.regex) primaryRegex.push(m);
    }
  }
  const secondaryMatchers: CompiledKeyMatcher[] = [];
  const secondaryRegex: CompiledKeyMatcher[] = [];
  for (let i = 0; i < rawEntry.secondary_keys.length; i++) {
    const m = compileKeyMatcher(rawEntry.secondary_keys[i], effectiveEntry);
    if (m) {
      secondaryMatchers.push(m);
      if (m.regex) secondaryRegex.push(m);
    }
  }
  COMPILED_ENTRY_CACHE.set(rawEntry, {
    keysRef: rawEntry.keys,
    secKeysRef: rawEntry.secondary_keys,
    keysSig,
    secKeysSig,
    useRegex: Boolean(rawEntry.use_regex),
    caseSensitive: effectiveCaseSensitive,
    matchWholeWords: effectiveMatchWholeWords,
    primaryMatchers,
    secondaryMatchers,
    primaryRegex,
    secondaryRegex,
  });
  return {
    primaryMatchers,
    secondaryMatchers,
    primaryRegex,
    secondaryRegex,
    keysSig,
    secKeysSig,
    effectiveEntry,
  };
}

/**
 * Evaluates secondary selectiveLogic against pre-gathered hit sets:
 * 0 = AND ANY, 1 = NOT ALL, 2 = NOT ANY, 3 = AND ALL
 */
type HitSlot = string | Set<string> | undefined;

function evaluateSecondaryLogic(
  secHitSlot: HitSlot,
  secondaryMatchers: CompiledKeyMatcher[],
  entry: LoreEntry
): { ok: boolean; matched: string[]; reason: string } {
  if (secondaryMatchers.length === 0) {
    return { ok: true, matched: [], reason: 'primary key match' };
  }

  const hits: string[] = [];
  if (typeof secHitSlot === 'string') {
    for (let i = 0; i < secondaryMatchers.length; i++) {
      if (secondaryMatchers[i].rawKey === secHitSlot) {
        hits.push(secHitSlot);
        break;
      }
    }
  } else if (secHitSlot && secHitSlot.size > 0) {
    if (secondaryMatchers.length <= 8) {
      for (let i = 0; i < secondaryMatchers.length; i++) {
        const rk = secondaryMatchers[i].rawKey;
        if (secHitSlot.has(rk) && hits.indexOf(rk) === -1) {
          hits.push(rk);
        }
      }
    } else {
      const seen = new Set<string>();
      for (let i = 0; i < secondaryMatchers.length; i++) {
        const rk = secondaryMatchers[i].rawKey;
        if (secHitSlot.has(rk) && !seen.has(rk)) {
          seen.add(rk);
          hits.push(rk);
        }
      }
    }
  }
  const logic: LoreSelectiveLogic = entry.selective_logic ?? 0;

  if (logic === 0) {
    return {
      ok: hits.length > 0,
      matched: hits,
      reason: hits.length > 0 ? 'AND ANY matched' : 'AND ANY missing secondary key',
    };
  }
  if (logic === 1) {
    const ok = hits.length < secondaryMatchers.length;
    return {
      ok,
      matched: hits,
      reason: ok ? 'NOT ALL passed' : 'blocked by NOT ALL',
    };
  }
  if (logic === 2) {
    const ok = hits.length === 0;
    return {
      ok,
      matched: [],
      reason: ok ? 'NOT ANY passed' : 'blocked by NOT ANY',
    };
  }
  const ok = hits.length === secondaryMatchers.length;
  return {
    ok,
    matched: hits,
    reason: ok ? 'AND ALL matched' : 'AND ALL missing secondary key',
  };
}

interface SliceHitIndex {
  primary: HitSlot[];
  secondary: HitSlot[];
  /** Tracks which candidates were hit by a regex key so UI shows matchMode accurately */
  primaryRegex: Uint8Array;
  /** Sparse list of touched candidate indices for O(hits) merging across windows */
  touchedPrimary: number[];
  touchedSecondary: number[];
  touchedRegex: number[];
}

function createSliceHitIndex(candCount: number): SliceHitIndex {
  return {
    primary: new Array(candCount),
    secondary: new Array(candCount),
    primaryRegex: new Uint8Array(candCount),
    touchedPrimary: [],
    touchedSecondary: [],
    touchedRegex: [],
  };
}

function recordHit(
  target: HitSlot[],
  touched: number[],
  candIdx: number,
  rawKey: string
): void {
  const existing = target[candIdx];
  if (existing === undefined) {
    target[candIdx] = rawKey;
    touched.push(candIdx);
    return;
  }
  if (typeof existing === 'string') {
    if (existing === rawKey) return;
    const set = new Set<string>();
    set.add(existing);
    set.add(rawKey);
    target[candIdx] = set;
    return;
  }
  existing.add(rawKey);
}

function mergeSlot(
  destTarget: HitSlot[],
  destTouched: number[],
  idx: number,
  srcSlot: HitSlot
): void {
  if (srcSlot === undefined) return;
  if (typeof srcSlot === 'string') {
    recordHit(destTarget, destTouched, idx, srcSlot);
    return;
  }
  let destSlot = destTarget[idx];
  if (destSlot === undefined) {
    const copy = new Set<string>(srcSlot);
    destTarget[idx] = copy;
    destTouched.push(idx);
    return;
  }
  if (typeof destSlot === 'string') {
    const set = new Set<string>(srcSlot);
    set.add(destSlot);
    destTarget[idx] = set;
    return;
  }
  for (const k of srcSlot) destSlot.add(k);
}

function mergeHitIndex(dest: SliceHitIndex, src: SliceHitIndex): void {
  for (let t = 0; t < src.touchedPrimary.length; t++) {
    const i = src.touchedPrimary[t];
    mergeSlot(dest.primary, dest.touchedPrimary, i, src.primary[i]);
  }
  for (let t = 0; t < src.touchedSecondary.length; t++) {
    const i = src.touchedSecondary[t];
    mergeSlot(dest.secondary, dest.touchedSecondary, i, src.secondary[i]);
  }
  for (let t = 0; t < src.touchedRegex.length; t++) {
    const i = src.touchedRegex[t];
    if (!dest.primaryRegex[i]) {
      dest.primaryRegex[i] = 1;
      dest.touchedRegex.push(i);
    }
  }
}

function evaluateCandidateHits(
  entry: LoreEntry,
  candIdx: number,
  hitIndex: SliceHitIndex,
  secondaryMatchers: CompiledKeyMatcher[]
): {
  matched: boolean;
  keys: string[];
  primary: string[];
  secondary: string[];
  reason: string;
  matchMode: LoreMatchMode;
} {
  if (entry.is_constant) {
    return {
      matched: true,
      keys: ['constant'],
      primary: ['constant'],
      secondary: [],
      reason: 'constant (always active)',
      matchMode: 'constant',
    };
  }
  const pSlot = hitIndex.primary[candIdx];
  if (pSlot === undefined || (typeof pSlot !== 'string' && pSlot.size === 0)) {
    return {
      matched: false,
      keys: [],
      primary: [],
      secondary: [],
      reason: 'no primary key matched',
      matchMode: 'exact',
    };
  }
  const primaryHits = typeof pSlot === 'string' ? [pSlot] : Array.from(pSlot);
  const sec = evaluateSecondaryLogic(hitIndex.secondary[candIdx], secondaryMatchers, entry);
  if (!sec.ok) {
    return {
      matched: false,
      keys: [],
      primary: primaryHits,
      secondary: [],
      reason: sec.reason,
      matchMode: hitIndex.primaryRegex[candIdx] ? 'regex' : 'exact',
    };
  }
  return {
    matched: true,
    keys: sec.matched.length > 0 ? [...primaryHits, ...sec.matched] : primaryHits,
    primary: primaryHits,
    secondary: sec.matched,
    reason: sec.reason,
    matchMode: hitIndex.primaryRegex[candIdx] ? 'regex' : 'exact',
  };
}

function deterministicRoll(seedText: string): number {
  return (fnv1a32(seedText) % 10000) / 100;
}

export interface LoreScanOutput {
  beforeChar: TriggeredLoreInfo[];
  afterChar: TriggeredLoreInfo[];
  beforeExample: TriggeredLoreInfo[];
  afterExample: TriggeredLoreInfo[];
  atDepth: TriggeredLoreInfo[];
  triggered: TriggeredLoreInfo[];
  totalTokens: number;
  matcherStats: LoreMatcherStats;
  /** Updated branch-local activation turns when loreLastFired tracking is active */
  nextLoreLastFired?: Record<string, number>;
}

export function scanLorebooks(params: {
  characterBook?: CharacterBook;
  globalBook?: CharacterBook;
  extraBooks?: CharacterBook[];
  globalSettings?: GlobalLoreSettings;
  recentMessages: string[];
  macroContext: MacroContext;
  evaluateProbability?: boolean;
  activePersonaId?: string;
  /** True branch-local last-fired turn map for accurate sticky/cooldown state */
  loreLastFired?: Record<string, number>;
  /** Optional entry IDs forced active by LoreScript `context.lore.activate(id)` */
  forcedIds?: Set<string>;
  /** Optional entry IDs suppressed by LoreScript `context.lore.suppress(id)` */
  suppressedIds?: Set<string>;
}): LoreScanOutput {
  const {
    characterBook,
    globalBook,
    extraBooks = [],
    globalSettings,
    recentMessages,
    macroContext,
    evaluateProbability = true,
    activePersonaId,
    loreLastFired,
    forcedIds,
    suppressedIds,
  } = params;

  const activeExtraBooks = extraBooks.filter(
    (b) => b.format !== 'script' && b.enabled !== false
  );

  const scanDepth = Math.max(
    1,
    globalSettings?.scanDepth ??
      characterBook?.scan_depth ??
      activeExtraBooks[0]?.scan_depth ??
      12
  );
  const tokenBudget = Math.max(
    50,
    Math.min(
      MAX_LOREBOOK_TOKEN_BUDGET,
      globalSettings?.tokenBudget ??
        characterBook?.token_budget ??
        activeExtraBooks[0]?.token_budget ??
        900
    )
  );
  const recursive =
    globalSettings?.recursiveScanning ??
    (Boolean(characterBook?.recursive_scanning) ||
      Boolean(globalBook?.recursive_scanning) ||
      activeExtraBooks.some((b) => Boolean(b.recursive_scanning)));

  const maxRecursionSteps = Math.max(1, globalSettings?.maxRecursionSteps ?? 3);
  const insertionStrategy: LoreInsertionStrategy =
    globalSettings?.insertionStrategy ?? 'sorted_evenly';
  const defaultCaseSensitive = Boolean(globalSettings?.caseSensitive);
  const defaultMatchWholeWords = Boolean(globalSettings?.matchWholeWords);

  const messageCount = recentMessages.length;

  const sortByStrategy = (a: CandidateEntry, b: CandidateEntry) => {
    if (insertionStrategy === 'char_first') {
      const aChar = a.source === 'character' ? 0 : 1;
      const bChar = b.source === 'character' ? 0 : 1;
      if (aChar !== bChar) return aChar - bChar;
    } else if (insertionStrategy === 'global_first') {
      const aGlobal = a.source === 'character' ? 1 : 0;
      const bGlobal = b.source === 'character' ? 1 : 0;
      if (aGlobal !== bGlobal) return aGlobal - bGlobal;
    }
    return a.entry.insertion_order - b.entry.insertion_order;
  };

  const compileCandidate = (
    rawEntry: LoreEntry,
    source: CandidateEntry['source'],
    bookKey: string,
    bookScanDepth: number,
    bookTokenBudget: number | null,
    bookRecursive: boolean
  ) => {
    const effectiveCaseSensitive = rawEntry.case_sensitive || defaultCaseSensitive;
    const effectiveMatchWholeWords = rawEntry.match_whole_words || defaultMatchWholeWords;
    const {
      primaryMatchers,
      secondaryMatchers,
      primaryRegex,
      secondaryRegex,
      keysSig,
      secKeysSig,
      effectiveEntry,
    } = getCompiledMatchersForEntry(
      rawEntry,
      effectiveCaseSensitive,
      effectiveMatchWholeWords
    );
    const bookScopeKey = `${source}:${bookKey}`;
    return {
      entry: effectiveEntry,
      source,
      bookKey,
      bookScopeKey,
      mapKey: `${bookScopeKey}:${rawEntry.id}`,
      hasGroup: Boolean(rawEntry.group?.trim()),
      bookScanDepth: Math.max(1, Math.min(MAX_LOREBOOK_SCAN_DEPTH, bookScanDepth)),
      bookTokenBudget:
        bookTokenBudget !== null
          ? Math.max(50, Math.min(MAX_LOREBOOK_TOKEN_BUDGET, bookTokenBudget))
          : null,
      bookRecursive,
      primaryMatchers,
      secondaryMatchers,
      primaryRegex,
      secondaryRegex,
      keysSig,
      secKeysSig,
    };
  };

  const candidates: Array<ReturnType<typeof compileCandidate>> = [];
  if (characterBook?.entries) {
    const useOwn = characterBook.useGlobalSettings === false;
    const d = useOwn ? characterBook.scan_depth : scanDepth;
    const b = useOwn ? characterBook.token_budget : null;
    const r = useOwn ? Boolean(characterBook.recursive_scanning) : recursive;
    for (let i = 0; i < characterBook.entries.length; i++) {
      const entry = characterBook.entries[i];
      if (entry.enabled) candidates.push(compileCandidate(entry, 'character', 'char', d, b, r));
    }
  }
  if (globalBook?.entries) {
    const useOwn = globalBook.useGlobalSettings === false;
    const d = useOwn ? globalBook.scan_depth : scanDepth;
    const b = useOwn ? globalBook.token_budget : null;
    const r = useOwn ? Boolean(globalBook.recursive_scanning) : recursive;
    for (let i = 0; i < globalBook.entries.length; i++) {
      const entry = globalBook.entries[i];
      if (entry.enabled) candidates.push(compileCandidate(entry, 'global', 'global', d, b, r));
    }
  }
  for (let bIdx = 0; bIdx < activeExtraBooks.length; bIdx++) {
    const book = activeExtraBooks[bIdx];
    const useOwn = book.useGlobalSettings === false;
    const d = useOwn ? book.scan_depth : scanDepth;
    const b = useOwn ? book.token_budget : null;
    const r = useOwn ? Boolean(book.recursive_scanning) : recursive;
    const bookKey = book.id || `book-${bIdx}`;
    for (let i = 0; i < book.entries.length; i++) {
      const entry = book.entries[i];
      if (entry.enabled) candidates.push(compileCandidate(entry, 'book', bookKey, d, b, r));
    }
  }
  candidates.sort(sortByStrategy);

  // Build or reuse cached single-pass Aho-Corasick automatons across ALL literal keys
  const candCount = candidates.length;
  let sigHash = candCount >>> 0;
  let hasDuplicateMapKey = false;
  const seenMapKeys = new Set<string>();
  const regexCandidates: Array<{
    candIdx: number;
    primary: CompiledKeyMatcher[];
    secondary: CompiledKeyMatcher[];
  }> = [];

  for (let i = 0; i < candCount; i++) {
    const c = candidates[i];
    const e = c.entry;
    if (!hasDuplicateMapKey) {
      if (seenMapKeys.has(c.mapKey)) hasDuplicateMapKey = true;
      else seenMapKeys.add(c.mapKey);
    }
    const flags =
      (e.is_constant ? 1 : 0) |
      (e.use_regex ? 2 : 0) |
      (e.case_sensitive ? 4 : 0) |
      (e.match_whole_words ? 8 : 0);
    sigHash = Math.imul(sigHash ^ i ^ (flags << 16), 0x01000193) >>> 0;
    sigHash = fnv1a32(e.id, sigHash ^ 0x9e3779b9);
    sigHash = Math.imul(sigHash ^ c.keysSig, 0x85ebca6b) >>> 0;
    sigHash = Math.imul(sigHash ^ c.secKeysSig, 0xc2b2ae35) >>> 0;
    if (c.primaryRegex.length > 0 || c.secondaryRegex.length > 0) {
      regexCandidates.push({ candIdx: i, primary: c.primaryRegex, secondary: c.secondaryRegex });
    }
  }

  const autoCacheKey = `${candCount}:${sigHash >>> 0}`;
  let autoBundle = AUTOMATON_CACHE.get(autoCacheKey);
  if (!autoBundle) {
    const ciPatterns: AutomatonPattern<AcPatternPayload>[] = [];
    const csPatterns: AutomatonPattern<AcPatternPayload>[] = [];
    for (let i = 0; i < candCount; i++) {
      const c = candidates[i];
      if (c.entry.is_constant) continue;
      for (let k = 0; k < c.primaryMatchers.length; k++) {
        const m = c.primaryMatchers[k];
        if (m.exactCaseKey !== null) {
          csPatterns.push({
            needle: m.exactCaseKey,
            payload: { candIdx: i, isSecondary: false, rawKey: m.rawKey },
            wholeWord: m.wholeWord,
          });
        } else if (m.lowerKey !== null) {
          ciPatterns.push({
            needle: m.lowerKey,
            payload: { candIdx: i, isSecondary: false, rawKey: m.rawKey },
            wholeWord: m.wholeWord,
          });
        }
      }
      for (let k = 0; k < c.secondaryMatchers.length; k++) {
        const m = c.secondaryMatchers[k];
        if (m.exactCaseKey !== null) {
          csPatterns.push({
            needle: m.exactCaseKey,
            payload: { candIdx: i, isSecondary: true, rawKey: m.rawKey },
            wholeWord: m.wholeWord,
          });
        } else if (m.lowerKey !== null) {
          ciPatterns.push({
            needle: m.lowerKey,
            payload: { candIdx: i, isSecondary: true, rawKey: m.rawKey },
            wholeWord: m.wholeWord,
          });
        }
      }
    }
    autoBundle = {
      ci: new AhoCorasickAutomaton(ciPatterns),
      cs: new AhoCorasickAutomaton(csPatterns),
      totalKeys: ciPatterns.length + csPatterns.length,
    };
    AUTOMATON_CACHE.set(autoCacheKey, autoBundle);
  }

  const matcherStats: LoreMatcherStats = {
    automatonKeys: autoBundle.totalKeys,
    literalHits: 0,
    regexChecks: 0,
    regexHits: 0,
    semanticHits: 0,
    recursionPasses: 0,
    corpusCharsScanned: 0,
  };

  const scanTextIntoIndex = (raw: string, lower: string): SliceHitIndex => {
    const idx = createSliceHitIndex(candCount);
    if (!raw) return idx;
    matcherStats.corpusCharsScanned += raw.length;
    const boundarySrc = lower.length === raw.length ? raw : lower;
    if (autoBundle!.ci.patternCount > 0) {
      autoBundle!.ci.scan(
        lower,
        (payload) => {
          matcherStats.literalHits++;
          if (payload.isSecondary) recordHit(idx.secondary, idx.touchedSecondary, payload.candIdx, payload.rawKey);
          else recordHit(idx.primary, idx.touchedPrimary, payload.candIdx, payload.rawKey);
        },
        boundarySrc
      );
    }
    if (autoBundle!.cs.patternCount > 0) {
      autoBundle!.cs.scan(
        raw,
        (payload) => {
          matcherStats.literalHits++;
          if (payload.isSecondary) recordHit(idx.secondary, idx.touchedSecondary, payload.candIdx, payload.rawKey);
          else recordHit(idx.primary, idx.touchedPrimary, payload.candIdx, payload.rawKey);
        },
        raw
      );
    }
    for (let r = 0; r < regexCandidates.length; r++) {
      const rc = regexCandidates[r];
      for (let k = 0; k < rc.primary.length; k++) {
        matcherStats.regexChecks++;
        if (rc.primary[k].regex!.test(raw)) {
          matcherStats.regexHits++;
          recordHit(idx.primary, idx.touchedPrimary, rc.candIdx, rc.primary[k].rawKey);
          if (!idx.primaryRegex[rc.candIdx]) {
            idx.primaryRegex[rc.candIdx] = 1;
            idx.touchedRegex.push(rc.candIdx);
          }
        }
      }
      for (let k = 0; k < rc.secondary.length; k++) {
        matcherStats.regexChecks++;
        if (rc.secondary[k].regex!.test(raw)) {
          matcherStats.regexHits++;
          recordHit(idx.secondary, idx.touchedSecondary, rc.candIdx, rc.secondary[k].rawKey);
        }
      }
    }
    return idx;
  };

  // Per-message memoized hit indexes: scan each individual message AT MOST ONCE
  // regardless of how many distinct book scanDepth / sticky / cooldown windows exist.
  const perMessageHits = new Map<number, SliceHitIndex>();
  const getMessageHits = (msgIdx: number): SliceHitIndex => {
    let hit = perMessageHits.get(msgIdx);
    if (!hit) {
      const raw = recentMessages[msgIdx] ?? '';
      hit = scanTextIntoIndex(raw, raw.toLowerCase());
      perMessageHits.set(msgIdx, hit);
    }
    return hit;
  };

  // Memoized merged slice hit indexes per [startIdx, endIdx) range
  const rangeHitsCache = new Map<string, SliceHitIndex>();
  const getRangeHits = (startIdx: number, endIdx: number): SliceHitIndex => {
    const s = Math.max(0, startIdx);
    const e = Math.min(messageCount, endIdx);
    if (s >= e) return createSliceHitIndex(candCount);
    if (e - s === 1) return getMessageHits(s);
    const cacheKey = `${s}:${e}`;
    let merged = rangeHitsCache.get(cacheKey);
    if (!merged) {
      merged = createSliceHitIndex(candCount);
      for (let i = s; i < e; i++) {
        mergeHitIndex(merged, getMessageHits(i));
      }
      rangeHitsCache.set(cacheKey, merged);
    }
    return merged;
  };

  const getBaseHits = (depth: number): SliceHitIndex => getRangeHits(messageCount - depth, messageCount);
  const getCooldownHits = (cooldown: number): SliceHitIndex =>
    getRangeHits(messageCount - (cooldown + 1), messageCount - 1);

  // Cumulative hit index for recursive delta text only (avoids re-scanning base corpus every pass)
  const cumulativeRecursiveHits = createSliceHitIndex(candCount);
  const activeHitsByDepth = new Map<number, SliceHitIndex>();
  const getActiveHits = (depth: number): SliceHitIndex => {
    const base = getBaseHits(depth);
    if (matcherStats.recursionPasses <= 1 && !hasRecursiveDelta) return base;
    let merged = activeHitsByDepth.get(depth);
    if (!merged) {
      merged = createSliceHitIndex(candCount);
      mergeHitIndex(merged, base);
      mergeHitIndex(merged, cumulativeRecursiveHits);
      activeHitsByDepth.set(depth, merged);
    }
    return merged;
  };

  // Namespaced key prevents entries with identical IDs ("0", "1") across books from clobbering each other
  const triggeredMap = new Map<string, TriggeredLoreInfo>();
  const triggeredFlags = new Uint8Array(candCount);
  type GroupedBucketItem = {
    mapKey: string;
    info: TriggeredLoreInfo;
    cand: (typeof candidates)[number];
  };
  let groupedEntries: Map<string, GroupedBucketItem[]> | null = null;
  const addGroupedEntry = (
    mapKey: string,
    info: TriggeredLoreInfo,
    cand: (typeof candidates)[number]
  ) => {
    const groupName = cand.entry.group!.trim();
    if (!groupedEntries) groupedEntries = new Map();
    let bucket = groupedEntries.get(groupName);
    if (!bucket) {
      bucket = [];
      groupedEntries.set(groupName, bucket);
    }
    bucket.push({ mapKey, info, cand });
  };
  const getGroupedEntries = (): Map<string, GroupedBucketItem[]> | null => groupedEntries;
  let usedTokens = 0;
  let hasRecursiveDelta = false;

  const maxPasses =
    recursive || candidates.some((c) => c.bookRecursive) ? maxRecursionSteps : 1;
  const bookUsedTokens = new Map<string, number>();

  for (let pass = 0; pass < maxPasses; pass++) {
    matcherStats.recursionPasses = pass + 1;
    let addedInPass = false;
    const passDeltaParts: string[] = [];

    for (let candIdx = 0; candIdx < candCount; candIdx++) {
      if (triggeredFlags[candIdx]) continue;
      const cand = candidates[candIdx];
      const {
        entry,
        source,
        bookScopeKey,
        mapKey,
        hasGroup,
        bookScanDepth,
        bookTokenBudget,
        bookRecursive,
        secondaryMatchers,
      } = cand;
      if (hasDuplicateMapKey && triggeredMap.has(mapKey)) continue;
      if (pass > 0 && (!bookRecursive || entry.exclude_recursion)) continue;
      if (
        entry.personaIds &&
        entry.personaIds.length > 0 &&
        (!activePersonaId || !entry.personaIds.includes(activePersonaId))
      ) {
        continue;
      }

      // Skip capped-out non-constant, non-grouped entries before hit evaluation,
      // probability rolling, macro resolution, and token estimation.
      if (!entry.is_constant && !hasGroup) {
        if (bookTokenBudget !== null) {
          if ((bookUsedTokens.get(bookScopeKey) ?? 0) >= bookTokenBudget) continue;
        } else if (usedTokens >= tokenBudget) {
          continue;
        }
      }

      const delay = entry.delay ?? 0;
      if (!entry.is_constant && delay > 0 && messageCount < delay) {
        continue;
      }

      const sticky = entry.sticky ?? 0;
      const cooldown = entry.cooldown ?? 0;
      const lastFiredTurn = loreLastFired ? loreLastFired[mapKey] : undefined;
      const hasStatefulHistory = loreLastFired !== undefined && lastFiredTurn !== undefined;
      let isStatefulSticky = false;
      let isStatefulCoolingDown = false;
      if (hasStatefulHistory && !entry.is_constant) {
        const elapsed = messageCount - lastFiredTurn;
        if (sticky > 0 && elapsed > 0 && elapsed <= sticky) {
          isStatefulSticky = true;
        } else if (cooldown > 0 && elapsed > sticky && elapsed <= sticky + cooldown) {
          isStatefulCoolingDown = true;
        }
      }

      if (isStatefulCoolingDown) {
        continue;
      }

      const effectiveDepth = Math.max(1, bookScanDepth);
      const localHits = getActiveHits(effectiveDepth);

      if (suppressedIds && (suppressedIds.has(entry.id) || suppressedIds.has(mapKey))) {
        continue;
      }

      const isScriptForced = Boolean(
        forcedIds && (forcedIds.has(entry.id) || forcedIds.has(mapKey))
      );

      let check = isScriptForced
        ? {
            matched: true,
            keys: [] as string[],
            primary: [] as string[],
            secondary: [] as string[],
            reason: 'script hook',
            matchMode: 'manual' as LoreMatchMode,
          }
        : isStatefulSticky
          ? {
              matched: true,
              keys: [] as string[],
              primary: [] as string[],
              secondary: [] as string[],
              reason: `sticky (${sticky}t)`,
              matchMode: 'sticky' as LoreMatchMode,
            }
          : evaluateCandidateHits(entry, candIdx, localHits, secondaryMatchers);
      let triggerReason = check.reason;
      let matchMode: LoreMatchMode = check.matchMode;

      if (!check.matched && !loreLastFired && sticky > 0 && recentMessages.length > 0) {
        const stickyHits = getBaseHits(effectiveDepth + sticky);
        const stickyCheck = evaluateCandidateHits(entry, candIdx, stickyHits, secondaryMatchers);
        if (stickyCheck.matched) {
          check = stickyCheck;
          triggerReason = `sticky (${sticky}t)`;
          matchMode = 'sticky';
        }
      }

      if (!check.matched) continue;

      if (!loreLastFired && !entry.is_constant && cooldown > 0 && recentMessages.length >= 2) {
        const prevHits = getCooldownHits(cooldown);
        if (evaluateCandidateHits(entry, candIdx, prevHits, secondaryMatchers).matched) {
          continue;
        }
      }

      const prob = typeof entry.probability === 'number' ? entry.probability : 100;
      if (evaluateProbability && !entry.is_constant && prob < 100) {
        if (prob <= 0) continue;
        const roll = deterministicRoll(
          `${mapKey}:${messageCount}:${recentMessages[messageCount - 1] ?? ''}`
        );
        if (roll >= prob) continue;
        triggerReason = `${triggerReason} (${prob}% roll)`;
      }

      const resolvedContent = resolveMacros(entry.content, macroContext).trim();
      if (!resolvedContent) continue;

      const tokens = estimateTokens(resolvedContent);
      // Defer budget deduction for grouped entries until inclusion-group winners are picked
      // so losing members never leak global or per-book token budget.
      if (!hasGroup) {
        if (bookTokenBudget !== null) {
          const bookUsed = bookUsedTokens.get(bookScopeKey) ?? 0;
          if (!entry.is_constant && bookUsed + tokens > bookTokenBudget) {
            continue;
          }
          bookUsedTokens.set(bookScopeKey, bookUsed + tokens);
        } else {
          if (!entry.is_constant && usedTokens + tokens > tokenBudget) {
            continue;
          }
          usedTokens += tokens;
        }
      }
      const info: TriggeredLoreInfo = {
        entryId: entry.id,
        name: entry.name?.trim() || entry.comment?.trim() || entry.id,
        bookKey: mapKey,
        source,
        matchedKeys: check.keys,
        matchedPrimary: check.primary,
        matchedSecondary: check.secondary,
        pass: pass + 1,
        isConstant: entry.is_constant,
        position: entry.position,
        depth: entry.position === 'at_depth' ? (entry.depth ?? 4) : undefined,
        role: entry.position === 'at_depth' ? (entry.role ?? 'system') : undefined,
        reason: pass > 0 ? `recursion pass ${pass + 1} · ${triggerReason}` : triggerReason,
        matchMode,
        tokens,
        content: resolvedContent,
      };
      triggeredMap.set(mapKey, info);
      triggeredFlags[candIdx] = 1;
      if (hasGroup) addGroupedEntry(mapKey, info, cand);
      if (!entry.prevent_recursion) {
        passDeltaParts.push(resolvedContent);
      }
      addedInPass = true;
    }

    if (!addedInPass) break;
    if (pass + 1 < maxPasses && passDeltaParts.length > 0) {
      const deltaRaw = passDeltaParts.join('\n');
      const deltaHits = scanTextIntoIndex(deltaRaw, deltaRaw.toLowerCase());
      mergeHitIndex(cumulativeRecursiveHits, deltaHits);
      hasRecursiveDelta = true;
      activeHitsByDepth.clear();
    }
  }

  // Opt-in Int8 semantic fallback for unmatched lore entries (disabled by default)
  if (globalSettings?.semanticFallback === true && recentMessages.length > 0) {
    const threshold = Math.max(
      0.25,
      Math.min(0.85, Number(globalSettings.semanticThreshold ?? 0.42))
    );
    const maxSemantic = Math.max(
      1,
      Math.min(6, Math.floor(globalSettings.semanticMaxEntries ?? 2))
    );
    const queryWindow = recentMessages.slice(-Math.min(4, scanDepth)).join(' ').trim();
    if (queryWindow) {
      const queryVec = computeInt8Embedding(queryWindow);
      const semanticCandidates: Array<{ candIdx: number; sim: number; mapKey: string }> = [];

      for (let candIdx = 0; candIdx < candCount; candIdx++) {
        if (triggeredFlags[candIdx]) continue;
        const { entry, mapKey } = candidates[candIdx];
        if (entry.is_constant || !entry.content.trim()) continue;
        if (hasDuplicateMapKey && triggeredMap.has(mapKey)) continue;
        if (
          entry.personaIds &&
          entry.personaIds.length > 0 &&
          (!activePersonaId || !entry.personaIds.includes(activePersonaId))
        ) {
          continue;
        }
        const delay = entry.delay ?? 0;
        if (delay > 0 && messageCount < delay) continue;

        const cooldown = entry.cooldown ?? 0;
        if (cooldown > 0 && recentMessages.length >= 2) {
          const prevHits = getCooldownHits(cooldown);
          if (evaluateCandidateHits(entry, candIdx, prevHits, candidates[candIdx].secondaryMatchers).matched) {
            continue;
          }
        }

        const entryVec = getLoreEntryEmbedding(entry);
        const sim = cosineInt8(queryVec, entryVec);
        if (sim >= threshold) {
          semanticCandidates.push({ candIdx, sim, mapKey });
        }
      }

      semanticCandidates.sort((a, b) => b.sim - a.sim);
      let addedSemantic = 0;
      for (const sc of semanticCandidates) {
        if (addedSemantic >= maxSemantic) break;
        const cand = candidates[sc.candIdx];
        const { entry, source, bookTokenBudget, bookScopeKey, hasGroup } = cand;
        const resolvedContent = resolveMacros(entry.content, macroContext).trim();
        if (!resolvedContent) continue;
        const tokens = estimateTokens(resolvedContent);
        if (!hasGroup) {
          if (bookTokenBudget !== null) {
            const bookUsed = bookUsedTokens.get(bookScopeKey) ?? 0;
            if (bookUsed + tokens > bookTokenBudget) continue;
            bookUsedTokens.set(bookScopeKey, bookUsed + tokens);
          } else {
            if (usedTokens + tokens > tokenBudget) continue;
            usedTokens += tokens;
          }
        }
        const info: TriggeredLoreInfo = {
          entryId: entry.id,
          name: entry.name?.trim() || entry.comment?.trim() || entry.id,
          bookKey: sc.mapKey,
          source,
          matchedKeys: [],
          matchedPrimary: [],
          matchedSecondary: [],
          pass: matcherStats.recursionPasses,
          isConstant: false,
          position: entry.position,
          depth: entry.position === 'at_depth' ? (entry.depth ?? 4) : undefined,
          role: entry.position === 'at_depth' ? (entry.role ?? 'system') : undefined,
          reason: `semantic (${Math.round(sc.sim * 100)}% sim)`,
          matchMode: 'semantic',
          semanticScore: Number(sc.sim.toFixed(3)),
          tokens,
          content: resolvedContent,
        };
        triggeredMap.set(sc.mapKey, info);
        triggeredFlags[sc.candIdx] = 1;
        if (hasGroup) addGroupedEntry(sc.mapKey, info, cand);
        matcherStats.semanticHits++;
        addedSemantic++;
      }
    }
  }

  // Inclusion Groups: when multiple triggered entries share the same non-empty group, keep one winner.
  // Deduct budget ONLY for winning grouped entries so losing members never starve other entries.
  const finalGroups = getGroupedEntries();
  if (finalGroups) {
    for (const [groupName, bucket] of finalGroups.entries()) {
      let winner = bucket[0];
      if (bucket.length > 1) {
        const prioritizeOrder = bucket.some((b) => b.cand.entry.prioritize_inclusion);
        if (prioritizeOrder) {
          winner = bucket.reduce((best, cur) =>
            cur.cand.entry.insertion_order > best.cand.entry.insertion_order ? cur : best
          );
        } else {
          const weights = bucket.map((b) =>
            typeof b.cand.entry.group_weight === 'number' && Number.isFinite(b.cand.entry.group_weight) && b.cand.entry.group_weight > 0
              ? b.cand.entry.group_weight
              : 100
          );
          const totalWeight = weights.reduce((sum, w) => sum + w, 0);
          const pick = (deterministicRoll(`group:${groupName}:${messageCount}:${recentMessages[messageCount - 1] ?? ''}`) / 100) * totalWeight;
          let acc = 0;
          for (let i = 0; i < bucket.length; i++) {
            acc += weights[i];
            if (pick < acc) {
              winner = bucket[i];
              break;
            }
          }
        }
        for (const item of bucket) {
          if (item.mapKey !== winner.mapKey) {
            triggeredMap.delete(item.mapKey);
          }
        }
      }
      // Enforce budget on winning grouped entry
      const bookScopeKey = winner.cand.bookScopeKey;
      if (!winner.info.isConstant) {
        if (winner.cand.bookTokenBudget !== null) {
          const bookUsed = bookUsedTokens.get(bookScopeKey) ?? 0;
          if (bookUsed + winner.info.tokens > winner.cand.bookTokenBudget) {
            triggeredMap.delete(winner.mapKey);
          } else {
            bookUsedTokens.set(bookScopeKey, bookUsed + winner.info.tokens);
          }
        } else if (usedTokens + winner.info.tokens > tokenBudget) {
          triggeredMap.delete(winner.mapKey);
        } else {
          usedTokens += winner.info.tokens;
        }
      } else if (winner.cand.bookTokenBudget !== null) {
        bookUsedTokens.set(bookScopeKey, (bookUsedTokens.get(bookScopeKey) ?? 0) + winner.info.tokens);
      } else {
        usedTokens += winner.info.tokens;
      }
    }
  }

  const allTriggered = Array.from(triggeredMap.values());
  const nextLoreLastFired: Record<string, number> | undefined = loreLastFired
    ? { ...loreLastFired }
    : undefined;
  const beforeChar: TriggeredLoreInfo[] = [];
  const afterChar: TriggeredLoreInfo[] = [];
  const beforeExample: TriggeredLoreInfo[] = [];
  const afterExample: TriggeredLoreInfo[] = [];
  const atDepth: TriggeredLoreInfo[] = [];
  let totalTokens = 0;
  for (let i = 0; i < allTriggered.length; i++) {
    const item = allTriggered[i];
    totalTokens += item.tokens;
    if (nextLoreLastFired && !item.isConstant && item.matchMode !== 'sticky' && item.bookKey) {
      nextLoreLastFired[item.bookKey] = messageCount;
    }
    switch (item.position) {
      case 'before_char':
        beforeChar.push(item);
        break;
      case 'after_char':
        afterChar.push(item);
        break;
      case 'before_example':
        beforeExample.push(item);
        break;
      case 'after_example':
        afterExample.push(item);
        break;
      case 'at_depth':
        atDepth.push(item);
        break;
    }
  }
  return {
    beforeChar,
    afterChar,
    beforeExample,
    afterExample,
    atDepth,
    triggered: allTriggered,
    totalTokens,
    matcherStats,
    ...(nextLoreLastFired ? { nextLoreLastFired } : {}),
  };
}

// =============================================================================
// Indexed Worldbook + Compact Lorebook / Script Import & Export
// =============================================================================

function mapPositionFromAny(raw: unknown): LorePosition {
  if (raw === 0 || raw === 'before_char') return 'before_char';
  if (raw === 1 || raw === 'after_char') return 'after_char';
  if (raw === 2 || raw === 'before_example') return 'before_example';
  if (raw === 3 || raw === 'after_example') return 'after_example';
  if (raw === 4 || raw === 'at_depth') return 'at_depth';
  return 'before_char';
}

function mapPositionToInt(pos: LorePosition): number {
  if (pos === 'before_char') return 0;
  if (pos === 'after_char') return 1;
  if (pos === 'before_example') return 2;
  if (pos === 'after_example') return 3;
  return 4;
}

function mapRoleFromAny(raw: unknown): PromptRole {
  if (raw === 'user' || raw === 1) return 'user';
  if (raw === 'assistant' || raw === 2) return 'assistant';
  return 'system';
}

function toStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v).trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

export function normalizeLoreEntry(raw: Record<string, unknown>, idx: number): LoreEntry {
  const keys = toStringArray(raw.keys ?? raw.key);
  const secondaryKeys = toStringArray(raw.secondary_keys ?? raw.keysecondary);
  const enabled =
    typeof raw.enabled === 'boolean'
      ? raw.enabled
      : typeof raw.disable === 'boolean'
        ? !raw.disable
        : true;

  const logicRaw = raw.selective_logic ?? raw.selectiveLogic;
  const selectiveLogic: LoreSelectiveLogic =
    logicRaw === 1 || logicRaw === 2 || logicRaw === 3 ? logicRaw : 0;

  const probability =
    typeof raw.probability === 'number' && Number.isFinite(raw.probability)
      ? Math.max(0, Math.min(100, Math.round(raw.probability)))
      : 100;

  const rawOrder = raw.insertion_order ?? raw.order;
  const orderNum = Number(rawOrder);
  const insertionOrder =
    rawOrder !== undefined && rawOrder !== null && rawOrder !== '' && Number.isFinite(orderNum)
      ? orderNum
      : (idx + 1) * 10;

  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `lore-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
    name:
      typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim()
        : typeof raw.comment === 'string' && raw.comment.trim()
          ? raw.comment.trim()
          : `Entry ${idx + 1}`,
    comment: typeof raw.comment === 'string' ? raw.comment : '',
    keys,
    secondary_keys: secondaryKeys,
    content: typeof raw.content === 'string' ? raw.content : '',
    enabled,
    is_constant: Boolean(raw.is_constant ?? raw.constant),
    insertion_order: insertionOrder,
    case_sensitive: Boolean(raw.case_sensitive ?? raw.caseSensitive),
    position: mapPositionFromAny(raw.position),
    depth:
      typeof raw.depth === 'number' && Number.isFinite(raw.depth)
        ? Math.max(0, Math.floor(raw.depth))
        : 4,
    role: mapRoleFromAny(raw.role),
    selective_logic: selectiveLogic,
    use_regex: Boolean(raw.use_regex ?? raw.useRegex),
    match_whole_words: Boolean(raw.match_whole_words ?? raw.matchWholeWords),
    probability,
    sticky:
      typeof raw.sticky === 'number' && Number.isFinite(raw.sticky) && raw.sticky > 0
        ? Math.min(10_000, Math.floor(raw.sticky))
        : 0,
    cooldown:
      typeof raw.cooldown === 'number' && Number.isFinite(raw.cooldown) && raw.cooldown > 0
        ? Math.min(10_000, Math.floor(raw.cooldown))
        : 0,
    delay:
      typeof raw.delay === 'number' && Number.isFinite(raw.delay) && raw.delay > 0
        ? Math.min(10_000, Math.floor(raw.delay))
        : 0,
    exclude_recursion: Boolean(raw.exclude_recursion ?? raw.excludeRecursion),
    prevent_recursion: Boolean(raw.prevent_recursion ?? raw.preventRecursion),
    ...(Array.isArray(raw.personaIds)
      ? { personaIds: raw.personaIds.map((p) => String(p).trim()).filter(Boolean) }
      : raw.extensions &&
          typeof raw.extensions === 'object' &&
          Array.isArray((raw.extensions as Record<string, unknown>).stable_persona_ids)
        ? {
            personaIds: ((raw.extensions as Record<string, unknown>).stable_persona_ids as unknown[])
              .map((p) => String(p).trim())
              .filter(Boolean),
          }
        : {}),
    extensions:
      raw.extensions && typeof raw.extensions === 'object'
        ? (raw.extensions as Record<string, unknown>)
        : {},
  };
}

export interface ImportedBookResult {
  book: CharacterBook;
  detectedFormat: 'indexed_worldbook' | 'compact_lorebook' | 'lore_script' | 'stable';
}

export function importLorebookFromText(
  rawText: string,
  filename = 'Imported Book'
): ImportedBookResult {
  const baseName = filename.replace(/\.(json|js|txt)$/i, '').trim() || 'Imported Book';
  const trimmed = rawText.replace(/^\uFEFF/, '').trim();

  // Only treat explicit .js files as scripts; never silently convert broken JSON into executable scripts.
  if (filename.toLowerCase().endsWith('.js')) {
    if (exceedsUtf8ByteLimit(rawText, MAX_LOREBOOK_SCRIPT_BYTES)) {
      throw new Error('Lore script file exceeds the 32 KB safety size limit.');
    }
    return {
      detectedFormat: 'lore_script',
      book: {
        id: `script-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: baseName,
        description: 'Imported dynamic lore script (disabled by default until reviewed)',
        format: 'script',
        scriptCode: rawText,
        enabled: false,
        scan_depth: 10,
        token_budget: 700,
        recursive_scanning: false,
        entries: [],
        extensions: {},
      },
    };
  }

  if (exceedsUtf8ByteLimit(trimmed, MAX_LOREBOOK_JSON_BYTES)) {
    throw new Error('Lorebook JSON file exceeds the 5 MB safety size limit.');
  }

  let parsed: unknown;
  try {
    parsed = stripPrototypeKeys(JSON.parse(trimmed));
  } catch {
    throw new Error('Could not parse lorebook file as valid JSON. Use a .js file extension for dynamic scripts.');
  }

  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    typeof (parsed as Record<string, unknown>).script === 'string' &&
    !(parsed as Record<string, unknown>).entries
  ) {
    const obj = parsed as Record<string, unknown>;
    const scriptStr = obj.script as string;
    if (exceedsUtf8ByteLimit(scriptStr, MAX_LOREBOOK_SCRIPT_BYTES)) {
      throw new Error('Lore script exceeds the 32 KB safety size limit.');
    }
    return {
      detectedFormat: 'lore_script',
      book: {
        id: `script-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : baseName,
        description:
          typeof obj.description === 'string'
            ? obj.description
            : 'Imported dynamic lore script (disabled until reviewed)',
        format: 'script',
        scriptCode: scriptStr,
        enabled: false,
        scan_depth: 10,
        token_budget: 700,
        recursive_scanning: false,
        entries: [],
        extensions: {},
      },
    };
  }

  const root = (
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed
      : { entries: parsed }
  ) as Record<string, unknown>;

  const rawEntries = root.entries;
  let detectedFormat: ImportedBookResult['detectedFormat'] = 'stable';
  let entryRecords: Record<string, unknown>[] = [];

  if (Array.isArray(rawEntries)) {
    entryRecords = rawEntries
      .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
      .slice(0, MAX_LOREBOOK_ENTRIES);
    const looksCompact = entryRecords.some(
      (e) => 'key' in e || 'keysecondary' in e || 'uid' in e
    );
    detectedFormat = looksCompact ? 'compact_lorebook' : 'stable';
  } else if (rawEntries && typeof rawEntries === 'object') {
    entryRecords = Object.values(rawEntries as Record<string, unknown>)
      .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
      .slice(0, MAX_LOREBOOK_ENTRIES);
    detectedFormat = 'indexed_worldbook';
  } else {
    throw new Error('Unrecognized lorebook JSON — expected an "entries" object or array.');
  }

  const entries = entryRecords.map((rec, idx) => normalizeLoreEntry(rec, idx));

  return {
    detectedFormat,
    book: {
      id: `book-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: typeof root.name === 'string' && root.name.trim() ? root.name.trim() : baseName,
      description: typeof root.description === 'string' ? root.description : '',
      format: 'lorebook',
      enabled: false,
      scan_depth: Math.max(
        1,
        Math.min(MAX_LOREBOOK_SCAN_DEPTH, Number(root.scan_depth ?? root.scanDepth ?? 12) || 12)
      ),
      token_budget: Math.max(
        50,
        Math.min(MAX_LOREBOOK_TOKEN_BUDGET, Number(root.token_budget ?? root.tokenBudget ?? 900) || 900)
      ),
      recursive_scanning: Boolean(root.recursive_scanning ?? root.recursiveScanning ?? true),
      entries,
      extensions:
        root.extensions && typeof root.extensions === 'object'
          ? (root.extensions as Record<string, unknown>)
          : {},
    },
  };
}

export interface LoreBundleJson {
  format: 'stable-lore-bundle-v1';
  exportedAt: number;
  scope: 'all' | 'lorebooks' | 'scripts';
  books: CharacterBook[];
}

export function exportLoreBundleJson(
  books: CharacterBook[],
  scope: 'all' | 'lorebooks' | 'scripts' = 'all'
): LoreBundleJson {
  const filtered = books.filter((b) => {
    const isScript = b.format === 'script';
    if (scope === 'lorebooks') return !isScript;
    if (scope === 'scripts') return isScript;
    return true;
  });
  return {
    format: 'stable-lore-bundle-v1',
    exportedAt: Date.now(),
    scope,
    books: filtered.map((b) => ({
      ...b,
      enabled: false,
    })),
  };
}

export function normalizeImportedBook(
  rawBook: CharacterBook,
  fallbackName = 'Imported Item',
  idx = 0
): CharacterBook {
  const isScript = rawBook.format === 'script';
  return {
    ...rawBook,
    id:
      typeof rawBook.id === 'string' && rawBook.id.trim()
        ? rawBook.id.trim()
        : `${isScript ? 'script' : 'book'}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
    name:
      typeof rawBook.name === 'string' && rawBook.name.trim()
        ? rawBook.name.trim()
        : fallbackName,
    description: typeof rawBook.description === 'string' ? rawBook.description : '',
    format: isScript ? 'script' : 'lorebook',
    enabled: false,
    revealed: true,
    useGlobalSettings: rawBook.useGlobalSettings !== false,
    scan_depth: Math.max(
      1,
      Math.min(MAX_LOREBOOK_SCAN_DEPTH, Number(rawBook.scan_depth ?? 12) || 12)
    ),
    token_budget: Math.max(
      50,
      Math.min(MAX_LOREBOOK_TOKEN_BUDGET, Number(rawBook.token_budget ?? 900) || 900)
    ),
    recursive_scanning: Boolean(rawBook.recursive_scanning),
    entries: Array.isArray(rawBook.entries)
      ? rawBook.entries
          .filter((e) => Boolean(e && typeof e === 'object'))
          .slice(0, MAX_LOREBOOK_ENTRIES)
          .map((e, entryIdx) => normalizeLoreEntry(e as unknown as Record<string, unknown>, entryIdx))
      : [],
    extensions:
      rawBook.extensions && typeof rawBook.extensions === 'object'
        ? (rawBook.extensions as Record<string, unknown>)
        : {},
  };
}

export function tryImportLoreBundleFromText(rawText: string): CharacterBook[] | null {
  const trimmed = rawText.replace(/^\uFEFF/, '').trim();
  if (!trimmed || exceedsUtf8ByteLimit(trimmed, MAX_LOREBOOK_JSON_BYTES * 2)) return null;
  let parsed: unknown;
  try {
    parsed = stripPrototypeKeys(JSON.parse(trimmed));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== 'stable-lore-bundle-v1' || !Array.isArray(obj.books)) return null;
  const books = obj.books
    .filter((b): b is CharacterBook => Boolean(b && typeof b === 'object' && !Array.isArray(b)))
    .map((b, idx) => normalizeImportedBook(b, `Imported Item ${idx + 1}`, idx));
  return books;
}

export function exportAsIndexedWorldbookJson(book: CharacterBook): Record<string, unknown> {
  const entriesDict: Record<string, Record<string, unknown>> = {};
  const usedUids = new Set<number>();
  book.entries.forEach((entry, idx) => {
    const numericId =
      typeof entry.id === 'string' && /^\d+$/.test(entry.id.trim())
        ? Number.parseInt(entry.id.trim(), 10)
        : NaN;
    let uid = Number.isSafeInteger(numericId) && numericId >= 0 && !usedUids.has(numericId)
      ? numericId
      : idx;
    while (usedUids.has(uid)) uid += 1;
    usedUids.add(uid);
    entriesDict[String(uid)] = {
      uid,
      key: entry.keys,
      keysecondary: entry.secondary_keys,
      comment: entry.name?.trim() || entry.comment || '',
      content: entry.content,
      constant: entry.is_constant,
      selective: entry.secondary_keys.length > 0,
      selectiveLogic: entry.selective_logic ?? 0,
      order: entry.insertion_order,
      position: mapPositionToInt(entry.position),
      depth: entry.depth ?? 4,
      role: entry.role === 'user' ? 1 : entry.role === 'assistant' ? 2 : 0,
      disable: !entry.enabled,
      caseSensitive: entry.case_sensitive,
      matchWholeWords: Boolean(entry.match_whole_words),
      useRegex: Boolean(entry.use_regex),
      probability: entry.probability ?? 100,
      useProbability: (entry.probability ?? 100) < 100,
      sticky: entry.sticky ?? 0,
      cooldown: entry.cooldown ?? 0,
      delay: entry.delay ?? 0,
      excludeRecursion: Boolean(entry.exclude_recursion),
      preventRecursion: Boolean(entry.prevent_recursion),
      extensions: {
        ...(entry.extensions ?? {}),
        ...(entry.personaIds && entry.personaIds.length > 0
          ? { stable_persona_ids: entry.personaIds }
          : {}),
      },
    };
  });

  return {
    name: book.name ?? 'Stable Lorebook',
    description: book.description ?? '',
    scan_depth: book.scan_depth,
    token_budget: book.token_budget,
    recursive_scanning: book.recursive_scanning,
    entries: entriesDict,
  };
}

export function exportAsCompactJson(book: CharacterBook): Record<string, unknown> {
  return {
    name: book.name ?? 'Stable Lorebook',
    entries: book.entries.map((entry, idx) => ({
      uid: idx,
      id: idx,
      name: entry.name?.trim() || `Entry ${idx + 1}`,
      comment: entry.comment || entry.name || '',
      key: entry.keys,
      keysecondary: entry.secondary_keys,
      content: entry.content,
      constant: entry.is_constant,
      selective: entry.secondary_keys.length > 0,
      insertion_order: entry.insertion_order,
      priority: entry.insertion_order,
      enabled: entry.enabled,
      case_sensitive: entry.case_sensitive,
      position:
        entry.position === 'before_char' || entry.position === 'before_example'
          ? 'before_char'
          : 'after_char',
      exclude_recursion: Boolean(entry.exclude_recursion),
      prevent_recursion: Boolean(entry.prevent_recursion),
      use_regex: Boolean(entry.use_regex),
    })),
  };
}

export function exportAsLoreScript(book: CharacterBook): string {
  if (book.format === 'script' && book.scriptCode) {
    return book.scriptCode;
  }
  const rules = book.entries
    .filter((e) => e.enabled && e.content.trim())
    .map((e) => ({
      keys: e.keys,
      content: e.content,
      isConstant: e.is_constant,
      caseSensitive: e.case_sensitive,
      position: e.position,
    }));

  const safeBookName = String(book.name ?? 'Lorebook').replace(/[\r\n]+/g, ' ');
  return `// Exported from Stable: ${safeBookName}
(function () {
  var rules = ${JSON.stringify(rules, null, 2)};
  var msg = (context.chat && context.chat.last_message) || "";
  var msgLower = msg.toLowerCase();
  var i = 0;

  while (i < rules.length) {
    var r = rules[i];
    var hit = !!r.isConstant;
    if (!hit && r.keys) {
      var k = 0;
      while (k < r.keys.length && !hit) {
        var kw = r.keys[k];
        if (kw) {
          if (r.caseSensitive) {
            if (msg.indexOf(kw) !== -1) {
              hit = true;
            }
          } else {
            if (msgLower.indexOf(kw.toLowerCase()) !== -1) {
              hit = true;
            }
          }
        }
        k += 1;
      }
    }
    if (hit) {
      if (r.position === "before_char" || r.position === "before_example") {
        context.character.personality += "\\n" + r.content;
      } else {
        context.character.scenario += "\\n" + r.content;
      }
    }
    i += 1;
  }
})();
`;
}

export const CHAT_LOREBOOK_MODE_ORDER: readonly ChatLorebookMode[] = [
  'off',
  'card',
  'custom',
  'all',
];

export const GLOBAL_DEFAULT_BOOK_ID = 'global:default';

export function normalizeChatLorebookMode(mode: unknown): ChatLorebookMode {
  if (mode === 'off' || mode === 'card' || mode === 'custom' || mode === 'all') {
    return mode;
  }
  return 'card';
}

export function getNextChatLorebookMode(mode: ChatLorebookMode): ChatLorebookMode {
  const idx = CHAT_LOREBOOK_MODE_ORDER.indexOf(mode);
  return CHAT_LOREBOOK_MODE_ORDER[(idx + 1) % CHAT_LOREBOOK_MODE_ORDER.length];
}

export interface ResolvedThreadLorebooks {
  mode: ChatLorebookMode;
  includeCharacterBook: boolean;
  globalBook?: CharacterBook;
  extraBooks: CharacterBook[];
}

/**
 * Single source of truth for per-chat lorebook & script gating across
 * normal generation, Prompt Inspector, and OOC side-chat prompts.
 */
export function resolveThreadLorebooks(params: {
  mode: ChatLorebookMode | undefined;
  character?: CharacterCard;
  persona?: { linkedLorebookId?: string };
  characters?: CharacterCard[];
  standaloneBooks: CharacterBook[];
  activeGlobalBookIds: string[];
  globalBook?: CharacterBook;
  chatLorebookIds?: string[];
}): ResolvedThreadLorebooks {
  const mode = normalizeChatLorebookMode(params.mode);
  if (mode === 'off') {
    return {
      mode,
      includeCharacterBook: false,
      globalBook: undefined,
      extraBooks: [],
    };
  }

  const {
    character,
    persona,
    characters = [],
    standaloneBooks,
    activeGlobalBookIds,
    globalBook,
    chatLorebookIds = [],
  } = params;

  const findEnabledBook = (id: string | undefined): CharacterBook | undefined => {
    if (!id) return undefined;
    const hit = standaloneBooks.find((b) => b.id === id);
    return hit && hit.enabled !== false ? hit : undefined;
  };

  if (mode === 'card') {
    const linked = findEnabledBook(character?.linkedLorebookId);
    return {
      mode,
      includeCharacterBook: true,
      globalBook: undefined,
      extraBooks: linked ? [linked] : [],
    };
  }

  const out: CharacterBook[] = [];
  const seenIds = new Set<string>();
  const pushBook = (book: CharacterBook | undefined, keyOverride?: string) => {
    if (!book || book.enabled === false) return;
    const key = keyOverride ?? book.id;
    if (key) {
      if (seenIds.has(key)) return;
      seenIds.add(key);
    }
    out.push(book);
  };

  if (mode === 'custom') {
    const selected = new Set(chatLorebookIds);
    const includeCharacterBook = Boolean(character?.id && selected.has(`char:${character.id}`));
    const includeGlobalDefault = Boolean(
      globalBook && globalBook.entries.length > 0 && selected.has(GLOBAL_DEFAULT_BOOK_ID)
    );
    for (const book of standaloneBooks) {
      if (book.id && selected.has(book.id)) {
        pushBook(book);
      }
    }
    for (const c of characters) {
      if (
        c.id !== character?.id &&
        c.character_book.revealed === true &&
        c.character_book.entries.length > 0 &&
        selected.has(`char:${c.id}`)
      ) {
        pushBook(c.character_book, `char:${c.id}`);
      }
    }
    return {
      mode,
      includeCharacterBook,
      globalBook: includeGlobalDefault ? globalBook : undefined,
      extraBooks: out,
    };
  }

  // mode === 'all'
  const globalSet = new Set(activeGlobalBookIds);
  const personaLinkedId = persona?.linkedLorebookId;
  const charLinkedId = character?.linkedLorebookId;
  const chatSet = new Set(chatLorebookIds);

  for (const book of standaloneBooks) {
    if (!book.id) continue;
    if (
      globalSet.has(book.id) ||
      (personaLinkedId && book.id === personaLinkedId) ||
      (charLinkedId && book.id === charLinkedId) ||
      chatSet.has(book.id)
    ) {
      pushBook(book);
    }
  }
  for (const c of characters) {
    const charKey = `char:${c.id}`;
    if (
      c.id !== character?.id &&
      c.character_book.revealed === true &&
      c.character_book.entries.length > 0 &&
      (globalSet.has(charKey) || chatSet.has(charKey))
    ) {
      pushBook(c.character_book, charKey);
    }
  }

  return {
    mode,
    includeCharacterBook: true,
    globalBook,
    extraBooks: out,
  };
}

