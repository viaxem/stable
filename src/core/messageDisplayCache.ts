import type { MacroContext, RegexRule } from '../types/sable';
import { fnv1a32 } from './coreUtils';
import { resolveMacros } from './macros';
import { applyRegexRules, splitReasoning } from './prose';

export interface CachedMessageDisplay {
  resolvedText: string;
  thinking: string;
  content: string;
  isUnclosed: boolean;
  displayBody: string;
}

export interface MessageDisplayCacheInput {
  msgId: string;
  swipeIndex: number;
  rawText: string;
  isUser: boolean;
  macroCtx: MacroContext;
  lastMessageAt?: number;
  reasoningEnabled: boolean;
  autoParseReasoning: boolean;
  reasoningPrefix: string;
  reasoningSuffix: string;
  regexRules?: RegexRule[];
}

const EMPTY_RULES: RegexRule[] = [];
const MAX_DISPLAY_CACHE_ENTRIES = 512;
const MAX_DISPLAY_CACHE_TEXT_LEN = 32_768;

const displayCache = new Map<string, CachedMessageDisplay>();
const objectEpochMap = new WeakMap<object, number>();
let nextObjectEpoch = 1;

function getObjectEpoch(obj: object): number {
  const existing = objectEpochMap.get(obj);
  if (existing !== undefined) return existing;
  const id = nextObjectEpoch++;
  objectEpochMap.set(obj, id);
  return id;
}

function buildDisplayCacheKey(input: MessageDisplayCacheInput, rules: RegexRule[]): string {
  const macroEpoch = getObjectEpoch(input.macroCtx);
  const rulesEpoch = getObjectEpoch(rules);
  const textHash = fnv1a32(input.rawText);
  const lm = input.lastMessageAt !== undefined ? input.lastMessageAt : '';
  const rFlags =
    (input.isUser ? 'u' : 'a') +
    (input.reasoningEnabled ? '1' : '0') +
    (input.autoParseReasoning ? '1' : '0');
  return `${input.msgId}|${input.swipeIndex}|${input.rawText.length}|${textHash}|${rFlags}|${input.reasoningPrefix}|${input.reasoningSuffix}|${macroEpoch}|${rulesEpoch}|${lm}`;
}

export function clearMessageDisplayCache(): void {
  displayCache.clear();
}

export function getMessageDisplayCacheSize(): number {
  return displayCache.size;
}

/**
 * Computes (or returns from a bounded revision-keyed LRU) the full display
 * text pipeline for a single message: macros -> reasoning split -> display regex.
 * Guarantees freshness via WeakMap epochs on macro context and regex rule arrays
 * plus content hash, message id, and active swipe index.
 */
export function getCachedMessageDisplay(input: MessageDisplayCacheInput): CachedMessageDisplay {
  const rules = input.regexRules ?? EMPTY_RULES;
  const canCache =
    input.rawText.length <= MAX_DISPLAY_CACHE_TEXT_LEN && Boolean(input.msgId);
  const key = canCache ? buildDisplayCacheKey(input, rules) : '';
  if (canCache) {
    const hit = displayCache.get(key);
    if (hit) {
      displayCache.delete(key);
      displayCache.set(key, hit);
      return hit;
    }
  }

  const resolvedText = resolveMacros(
    input.rawText,
    input.lastMessageAt !== undefined
      ? { ...input.macroCtx, lastMessageAt: input.lastMessageAt, seed: input.msgId }
      : { ...input.macroCtx, seed: input.msgId }
  );

  const shouldSplit = !input.isUser && input.reasoningEnabled && input.autoParseReasoning;
  const parsed = shouldSplit
    ? splitReasoning(resolvedText, input.reasoningPrefix, input.reasoningSuffix)
    : { thinking: '', content: resolvedText, isUnclosed: false };

  const displayBody = applyRegexRules(parsed.content, rules, 'display');

  const result: CachedMessageDisplay = {
    resolvedText,
    thinking: parsed.thinking,
    content: parsed.content,
    isUnclosed: parsed.isUnclosed,
    displayBody,
  };

  if (canCache) {
    if (displayCache.size >= MAX_DISPLAY_CACHE_ENTRIES) {
      const oldest = displayCache.keys().next().value;
      if (oldest !== undefined) displayCache.delete(oldest);
    }
    displayCache.set(key, result);
  }

  return result;
}
