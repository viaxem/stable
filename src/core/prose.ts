import type { RegexPlacement, RegexRule } from '../types/sable';
import { BoundedCache } from './coreUtils';
import { isVideoMediaUrl, sanitizeLinkUrl, sanitizeMediaUrl } from './safeHtml';

const SAFE_PATTERN_CACHE = new BoundedCache<string, boolean>(512);
const COMPILED_REGEX_CACHE = new BoundedCache<string, RegExp | null>(256);
const REASONING_PAIR_CACHE = new BoundedCache<string, { openLower: string; closeLower: string }>(32);
const SPEAKER_PREFIX_CACHE = new BoundedCache<string, { wrapped: RegExp; action: RegExp; trailing: RegExp; bare: RegExp }>(128);
const HTML_ATTR_CACHE = new BoundedCache<string, RegExp>(32);

const DROPPED_HTML_BLOCKS_RE =
  /<(script|style|iframe|object|embed|svg|math|noscript|template)\b[^>]*>(?:[\s\S]*?<\/\1\s*>|[\s\S]*$)/gi;

const PRESERVED_MEDIA_TAGS_RE =
  /(<(?:img\b[^>]*\/?>|video\b[^>]*>(?:\s*<source\b[^>]*\/?>\s*)*<\/video>))/gi;

const GENERIC_TAG_STRIP_RE =
  /<\/?[a-zA-Z][a-zA-Z0-9_:-]*(?:\s+[^<>]*|:[^<>]*)?\/?>/g;

const FENCED_CODE_SPLIT_RE = /(```(?:[a-zA-Z0-9_-]+)?\n?[\s\S]*?```)/g;
const TILDE_HIDDEN_BLOCK_RE = /(?<!~)~~~(?!~)[\s\S]*?(?<!~)~~~(?!~)/g;
const MARKDOWN_HR_RE = /^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;

/**
 * Returns true if a standalone line is a Markdown thematic break (`---`, `***`, or `___`,
 * optionally spaced like `- - -`). Does not match prose like `***bold italic***`.
 */
export function isMarkdownHorizontalRule(line: string): boolean {
  return MARKDOWN_HR_RE.test(line);
}

/**
 * Strips inline or multi-line OOC / HTML-like tags (e.g. <ooc: ...>, <thinking>...</thinking>,
 * <aside: ...>, <br/>) and ~~~hidden~~~ blocks without eating prose between
 * `<3` or `hp < 10` and a later `>`, `~~strikethrough~~`, or fenced ```code``` blocks.
 * When `preserveMediaTags` is true, keeps `<img>` and `<video>` tags intact for safe rendering.
 */
export function stripHiddenTags(
  raw: string,
  options?: { preserveMediaTags?: boolean }
): string {
  if (!raw) return '';
  if (!raw.includes('<') && !raw.includes('~~~')) {
    return raw
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  const chunks = raw.split(FENCED_CODE_SPLIT_RE);
  const cleaned = chunks
    .map((chunk, chunkIdx) => {
      if (chunkIdx % 2 === 1) return chunk;
      const withoutTildeHidden = chunk.replace(TILDE_HIDDEN_BLOCK_RE, '');
      const withoutDangerous = withoutTildeHidden.replace(DROPPED_HTML_BLOCKS_RE, '');
      if (options?.preserveMediaTags) {
        const parts = withoutDangerous.split(PRESERVED_MEDIA_TAGS_RE);
        return parts
          .map((part, idx) => (idx % 2 === 1 ? part : part.replace(GENERIC_TAG_STRIP_RE, '')))
          .join('');
      }
      // Match only tags that start with `<` followed immediately by an optional `/` and an ASCII letter.
      // This safely leaves `<3`, `x < 5 and y > 2`, and `<-` untouched.
      return withoutDangerous.replace(GENERIC_TAG_STRIP_RE, '');
    })
    .join('');
  return cleaned
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function escapeRegexLiteral(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const MAX_REGEX_QUANTIFIER_BOUND = 50;
const MAX_REGEX_GROUP_DEPTH = 6;

interface ParsedQuantifier {
  repeatsMany: boolean;
  isUnbounded: boolean;
  isOptional: boolean;
  exceedsLimit: boolean;
  endIndex: number;
}

interface AnalyzedSequence {
  hasRepeatingQuantifier: boolean;
  hasAnyQuantifier: boolean;
  hasAlternation: boolean;
  wildcardRepeatCount: number;
  unsafe: boolean;
  endIndex: number;
}

function readRegexQuantifier(pattern: string, start: number): ParsedQuantifier | null {
  if (start >= pattern.length) return null;
  const ch = pattern[start];
  let end = start;
  let repeatsMany = false;
  let isUnbounded = false;
  let isOptional = false;
  let exceedsLimit = false;

  if (ch === '+' || ch === '*') {
    end = start + 1;
    repeatsMany = true;
    isUnbounded = true;
    if (ch === '*') isOptional = true;
  } else if (ch === '?') {
    end = start + 1;
    isOptional = true;
  } else if (ch === '{') {
    const m = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(start));
    if (!m) return null;
    const min = Number(m[1]);
    const hasComma = m[0].includes(',');
    const maxRaw = m[2];
    if (!Number.isSafeInteger(min) || min > MAX_REGEX_QUANTIFIER_BOUND) {
      exceedsLimit = true;
    }
    if (hasComma) {
      if (min === 0) isOptional = true;
      if (!maxRaw) {
        isUnbounded = true;
        repeatsMany = true;
      } else {
        const max = Number(maxRaw);
        if (!Number.isSafeInteger(max) || max < min || max > MAX_REGEX_QUANTIFIER_BOUND) {
          exceedsLimit = true;
        }
        repeatsMany = max >= 2;
      }
    } else {
      repeatsMany = min >= 2;
    }
    end = start + m[0].length;
  } else {
    return null;
  }

  // Consume optional non-greedy `?` modifier
  if (end < pattern.length && pattern[end] === '?') {
    end += 1;
  }

  return { repeatsMany, isUnbounded, isOptional, exceedsLimit, endIndex: end };
}

function skipCharClass(pattern: string, start: number): { endIndex: number; isWildcard: boolean } | null {
  let i = start + 1;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === ']') {
      const inner = pattern.slice(start + 1, i);
      const isWildcard =
        inner === '^' ||
        inner.includes('\\s\\S') ||
        inner.includes('\\S\\s') ||
        inner.includes('\\d\\D') ||
        inner.includes('\\w\\W') ||
        /^\^(?:\\0|\\x00|\\u0000|\\u\{0+\})$/i.test(inner);
      return { endIndex: i + 1, isWildcard };
    }
    i += 1;
  }
  return null;
}

function analyzeRegexSequence(
  pattern: string,
  start: number,
  depth: number,
  stopAtParen: boolean
): AnalyzedSequence {
  if (depth > MAX_REGEX_GROUP_DEPTH) {
    return {
      hasRepeatingQuantifier: false,
      hasAnyQuantifier: false,
      hasAlternation: false,
      wildcardRepeatCount: 0,
      unsafe: true,
      endIndex: pattern.length,
    };
  }

  let i = start;
  let hasRepeatingQuantifier = false;
  let hasAnyQuantifier = false;
  let hasAlternation = false;
  let branchWildcardRepeats = 0;
  let maxWildcardRepeats = 0;
  let prevRepeatedKind: 'none' | 'wildcard' | 'class' | 'literal' | 'group' = 'none';
  let consecutiveRepeatedCount = 0;
  let consecutiveOptionalCount = 0;
  let branchOptionalCount = 0;

  while (i < pattern.length) {
    const ch = pattern[i];
    if (stopAtParen && ch === ')') {
      maxWildcardRepeats = Math.max(maxWildcardRepeats, branchWildcardRepeats);
      return {
        hasRepeatingQuantifier,
        hasAnyQuantifier,
        hasAlternation,
        wildcardRepeatCount: maxWildcardRepeats,
        unsafe: false,
        endIndex: i + 1,
      };
    }

    if (ch === '|') {
      hasAlternation = true;
      maxWildcardRepeats = Math.max(maxWildcardRepeats, branchWildcardRepeats);
      branchWildcardRepeats = 0;
      prevRepeatedKind = 'none';
      consecutiveRepeatedCount = 0;
      consecutiveOptionalCount = 0;
      branchOptionalCount = 0;
      i += 1;
      continue;
    }

    let atomKind: 'wildcard' | 'class' | 'literal' | 'group' | 'lookaround' = 'literal';
    let groupInner: AnalyzedSequence | null = null;

    if (ch === '\\') {
      const next = pattern[i + 1] ?? '';
      if (/[1-9]/.test(next) || next === 'k') {
        return {
          hasRepeatingQuantifier: false,
          hasAnyQuantifier: false,
          hasAlternation: false,
          wildcardRepeatCount: 0,
          unsafe: true,
          endIndex: pattern.length,
        };
      }
      if (next === 'w' || next === 'W' || next === 'd' || next === 'D' || next === 's' || next === 'S') {
        atomKind = 'class';
      } else if (next === 'p' || next === 'P') {
        atomKind = 'class';
        const braceEnd = pattern[i + 2] === '{' ? pattern.indexOf('}', i + 3) : -1;
        if (braceEnd !== -1) i = braceEnd - 1;
      } else if (next === 'x' && i + 3 < pattern.length) {
        i += 2;
      } else if (next === 'u') {
        if (pattern[i + 2] === '{') {
          const braceEnd = pattern.indexOf('}', i + 3);
          if (braceEnd !== -1) i = braceEnd - 1;
        } else if (i + 5 < pattern.length) {
          i += 4;
        }
      }
      i += 2;
    } else if (ch === '[') {
      const cc = skipCharClass(pattern, i);
      if (!cc) {
        return {
          hasRepeatingQuantifier: false,
          hasAnyQuantifier: false,
          hasAlternation: false,
          wildcardRepeatCount: 0,
          unsafe: true,
          endIndex: pattern.length,
        };
      }
      atomKind = cc.isWildcard ? 'wildcard' : 'class';
      i = cc.endIndex;
    } else if (ch === '(') {
      let groupStart = i + 1;
      let isLookaround = false;
      if (pattern.startsWith('?:', groupStart)) {
        groupStart += 2;
      } else if (pattern.startsWith('?<', groupStart)) {
        const prefixAfter = pattern[groupStart + 2];
        if (prefixAfter === '=' || prefixAfter === '!') {
          isLookaround = true;
          groupStart += 3;
        } else {
          const closeAngle = pattern.indexOf('>', groupStart + 2);
          if (closeAngle !== -1) {
            groupStart = closeAngle + 1;
          }
        }
      } else if (pattern.startsWith('?=', groupStart) || pattern.startsWith('?!', groupStart)) {
        isLookaround = true;
        groupStart += 2;
      }
      groupInner = analyzeRegexSequence(pattern, groupStart, depth + 1, true);
      if (groupInner.unsafe) {
        return {
          hasRepeatingQuantifier: false,
          hasAnyQuantifier: false,
          hasAlternation: false,
          wildcardRepeatCount: 0,
          unsafe: true,
          endIndex: pattern.length,
        };
      }
      if (groupInner.hasRepeatingQuantifier) hasRepeatingQuantifier = true;
      if (groupInner.hasAnyQuantifier) hasAnyQuantifier = true;
      if (groupInner.hasAlternation) hasAlternation = true;
      branchWildcardRepeats += groupInner.wildcardRepeatCount;
      if (branchWildcardRepeats >= 3) {
        return {
          hasRepeatingQuantifier: false,
          hasAnyQuantifier,
          hasAlternation: false,
          wildcardRepeatCount: branchWildcardRepeats,
          unsafe: true,
          endIndex: pattern.length,
        };
      }
      atomKind = isLookaround ? 'lookaround' : 'group';
      i = groupInner.endIndex;
    } else if (ch === '.') {
      atomKind = 'wildcard';
      i += 1;
    } else {
      i += 1;
    }

    const q = readRegexQuantifier(pattern, i);
    if (q) {
      hasAnyQuantifier = true;
      if (q.exceedsLimit) {
        return {
          hasRepeatingQuantifier: false,
          hasAnyQuantifier: true,
          hasAlternation: false,
          wildcardRepeatCount: 0,
          unsafe: true,
          endIndex: pattern.length,
        };
      }
      if (atomKind === 'lookaround') {
        return {
          hasRepeatingQuantifier: false,
          hasAnyQuantifier: true,
          hasAlternation: false,
          wildcardRepeatCount: 0,
          unsafe: true,
          endIndex: pattern.length,
        };
      }
      if (q.isOptional) {
        consecutiveOptionalCount += 1;
        branchOptionalCount += 1;
        if (consecutiveOptionalCount >= 8 || branchOptionalCount >= 12) {
          return {
            hasRepeatingQuantifier,
            hasAnyQuantifier: true,
            hasAlternation,
            wildcardRepeatCount: branchWildcardRepeats,
            unsafe: true,
            endIndex: pattern.length,
          };
        }
      } else {
        consecutiveOptionalCount = 0;
      }
      if (q.repeatsMany) {
        hasRepeatingQuantifier = true;
        consecutiveRepeatedCount += 1;
        if (atomKind === 'group' && groupInner) {
          if (
            groupInner.hasRepeatingQuantifier ||
            groupInner.hasAnyQuantifier ||
            groupInner.hasAlternation
          ) {
            return {
              hasRepeatingQuantifier: true,
              hasAnyQuantifier: true,
              hasAlternation: groupInner.hasAlternation,
              wildcardRepeatCount: branchWildcardRepeats,
              unsafe: true,
              endIndex: pattern.length,
            };
          }
        }
        if (atomKind === 'wildcard' && q.isUnbounded) {
          branchWildcardRepeats += 1;
          if (branchWildcardRepeats >= 3) {
            return {
              hasRepeatingQuantifier: true,
              hasAnyQuantifier: true,
              hasAlternation,
              wildcardRepeatCount: branchWildcardRepeats,
              unsafe: true,
              endIndex: pattern.length,
            };
          }
        }
        if (consecutiveRepeatedCount >= 3) {
          return {
            hasRepeatingQuantifier: true,
            hasAnyQuantifier: true,
            hasAlternation,
            wildcardRepeatCount: branchWildcardRepeats,
            unsafe: true,
            endIndex: pattern.length,
          };
        }
        if (atomKind === 'wildcard' || atomKind === 'class') {
          if (
            prevRepeatedKind === 'wildcard' ||
            (prevRepeatedKind === 'class' && atomKind === 'wildcard') ||
            (prevRepeatedKind === 'class' && atomKind === 'class')
          ) {
            return {
              hasRepeatingQuantifier: true,
              hasAnyQuantifier: true,
              hasAlternation,
              wildcardRepeatCount: branchWildcardRepeats,
              unsafe: true,
              endIndex: pattern.length,
            };
          }
          prevRepeatedKind = atomKind;
        } else if (atomKind === 'literal' || atomKind === 'group') {
          prevRepeatedKind = atomKind;
        } else {
          prevRepeatedKind = 'none';
        }
      } else if (prevRepeatedKind !== 'wildcard' && atomKind !== 'wildcard') {
        prevRepeatedKind = 'none';
        consecutiveRepeatedCount = 0;
      }
      i = q.endIndex;
    } else {
      prevRepeatedKind = 'none';
      consecutiveRepeatedCount = 0;
      consecutiveOptionalCount = 0;
    }
  }

  maxWildcardRepeats = Math.max(maxWildcardRepeats, branchWildcardRepeats);
  return {
    hasRepeatingQuantifier,
    hasAnyQuantifier,
    hasAlternation,
    wildcardRepeatCount: maxWildcardRepeats,
    unsafe: maxWildcardRepeats >= 3,
    endIndex: i,
  };
}

/**
 * Structural safety guard rejecting ReDoS-vulnerable regex patterns
 * (nested quantifiers across arbitrary group depth, quantified alternations,
 * excessive {m,n} bounds, backreferences, lookaround quantifiers, and wildcard chains).
 */
export function isSafeRegexPattern(pattern: string): boolean {
  if (!pattern || pattern.length > 256) return false;
  const cached = SAFE_PATTERN_CACHE.get(pattern);
  if (cached !== undefined) return cached;

  let safe = true;
  try {
    // Reject invalid regex syntax early
    void new RegExp(pattern);
    const analyzed = analyzeRegexSequence(pattern, 0, 0, false);
    if (analyzed.unsafe) {
      safe = false;
    }
  } catch {
    safe = false;
  }

  SAFE_PATTERN_CACHE.set(pattern, safe);
  return safe;
}

export function safeCompileRegex(pattern: string, flags = 'gi'): RegExp | null {
  if (!isSafeRegexPattern(pattern)) return null;
  try {
    const cleanFlags = flags.replace(/[^gimsuy]/g, '');
    return new RegExp(pattern, cleanFlags);
  } catch {
    return null;
  }
}

function normalizeRegexFlags(flags: string): string {
  switch (flags) {
    case 'gi':
    case 'g':
    case 'i':
    case 'm':
    case 'gm':
    case 'gim':
    case 'ig':
    case '':
      return flags;
    default:
      return flags.replace(/[^gimsuy]/g, '');
  }
}

/**
 * Internal cached compiler for stateless `.replace()` calls (always resets `lastIndex = 0`).
 */
function getCachedRegexForReplace(pattern: string, flags = 'gi'): RegExp | null {
  const cleanFlags = normalizeRegexFlags(flags);
  const key = `${cleanFlags}\0${pattern}`;
  const hit = COMPILED_REGEX_CACHE.get(key);
  if (hit !== undefined) {
    return hit;
  }
  if (!isSafeRegexPattern(pattern)) {
    COMPILED_REGEX_CACHE.set(key, null);
    return null;
  }
  let rx: RegExp | null = null;
  try {
    rx = new RegExp(pattern, cleanFlags);
  } catch {
    rx = null;
  }
  COMPILED_REGEX_CACHE.set(key, rx);
  return rx;
}

const MAX_ENABLED_REGEX_RULES = 256;
const MAX_REGEX_REPLACEMENT_LENGTH = 8000;

/**
 * Applies Regex Extension rules for a given placement pipeline.
 * Caps input length per rule and guards against catastrophic backtracking.
 */
export function applyRegexRules(
  text: string,
  rules: RegexRule[] | undefined,
  placement: RegexPlacement
): string {
  if (!text || !rules || rules.length === 0) return text;
  if (text.length > 250_000) return text;
  let current = text;
  let applied = 0;
  for (const rule of rules) {
    if (applied >= MAX_ENABLED_REGEX_RULES) break;
    if (!rule.enabled || !rule.placements.includes(placement)) continue;
    if (typeof rule.replacement !== 'string' || rule.replacement.length > MAX_REGEX_REPLACEMENT_LENGTH) {
      continue;
    }
    const rx = getCachedRegexForReplace(rule.pattern, rule.flags || 'gi');
    if (!rx) continue;
    applied += 1;
    rx.lastIndex = 0;
    try {
      current = current.replace(rx, rule.replacement);
      if (current.length > 500_000) {
        current = current.slice(0, 500_000);
        break;
      }
    } catch {
      // Skip failing rule gracefully
    }
  }
  return current;
}

export interface ParsedReasoningResult {
  thinking: string;
  content: string;
  isUnclosed: boolean;
}

function getReasoningPairMatchers(open: string, close: string) {
  const key = `${open}\0${close}`;
  let hit = REASONING_PAIR_CACHE.get(key);
  if (hit) return hit;
  hit = {
    openLower: open.toLowerCase(),
    closeLower: close.toLowerCase(),
  };
  REASONING_PAIR_CACHE.set(key, hit);
  return hit;
}

/**
 * Splits reasoning/thinking blocks (using custom prefix/suffix markers like <think>...</think>,
 * plus <thought>...</thought> and <reasoning>...</reasoning> when using default tags)
 * out of a raw assistant reply. Handles unclosed opening tags smoothly while streaming,
 * keeps fenced code examples containing <think> untouched outside reasoning blocks,
 * and ensures closed code blocks INSIDE an open reasoning block stay inside thinking.
 */
export function splitReasoning(
  raw: string,
  prefix = '<think>',
  suffix = '</think>'
): ParsedReasoningResult {
  if (!raw) return { thinking: '', content: '', isUnclosed: false };

  const startTag = prefix.trim() || '<think>';
  const endTag = suffix.trim() || '</think>';
  const isDefault = startTag.toLowerCase() === '<think>' && endTag.toLowerCase() === '</think>';

  // Fast exit when none of the opening markers exist
  const rawLower = raw.toLowerCase();
  const startLower = startTag.toLowerCase();
  const hasAnyMarker =
    rawLower.includes(startLower) ||
    (isDefault && (rawLower.includes('<thought>') || rawLower.includes('<reasoning>')));
  if (!hasAnyMarker) {
    return {
      thinking: '',
      content: raw.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(),
      isUnclosed: false,
    };
  }

  const pairs: Array<[string, string]> = [[startTag, endTag]];
  if (isDefault) {
    pairs.push(['<thought>', '</thought>'], ['<reasoning>', '</reasoning>']);
  }

  // Guard against length-changing Unicode case folding (e.g. Turkish İ -> i\u0307)
  // so sliced indices always align with the original string.
  const searchSrc = rawLower.length === raw.length ? rawLower : raw;
  const activePairs: Array<{ open: string; close: string; nextIdx: number }> = [];
  for (let p = 0; p < pairs.length; p++) {
    const matcher = getReasoningPairMatchers(pairs[p][0], pairs[p][1]);
    const openNeedle = searchSrc === rawLower ? matcher.openLower : pairs[p][0];
    const closeNeedle = searchSrc === rawLower ? matcher.closeLower : pairs[p][1];
    const first = searchSrc.indexOf(openNeedle);
    if (first !== -1) {
      activePairs.push({ open: openNeedle, close: closeNeedle, nextIdx: first });
    }
  }

  if (activePairs.length === 0) {
    return {
      thinking: '',
      content: raw.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(),
      isUnclosed: false,
    };
  }

  // Single-pass state-aware scanner: ignores fenced code blocks OUTSIDE reasoning,
  // consumes fenced code blocks INSIDE an active reasoning block verbatim,
  // and caches each marker's next offset to avoid redundant full-string rescans.
  const collected: string[] = [];
  const outParts: string[] = [];
  let isUnclosed = false;
  let pos = 0;
  let activeClose: string | null = null;
  let thinkStart = 0;
  let outStart = 0;
  const len = raw.length;
  let nextFence = raw.indexOf('```');

  while (pos < len) {
    if (activeClose !== null) {
      const closeIdx = searchSrc.indexOf(activeClose, pos);
      if (closeIdx === -1) {
        const cleaned = raw.slice(thinkStart).trim();
        if (cleaned) collected.push(cleaned);
        isUnclosed = true;
        pos = len;
        break;
      }
      const cleaned = raw.slice(thinkStart, closeIdx).trim();
      if (cleaned) collected.push(cleaned);
      pos = closeIdx + activeClose.length;
      outStart = pos;
      activeClose = null;
      continue;
    }

    if (nextFence !== -1 && nextFence < pos) {
      nextFence = raw.indexOf('```', pos);
    }

    let bestPair: { open: string; close: string; nextIdx: number } | null = null;
    for (let p = 0; p < activePairs.length; p++) {
      const ap = activePairs[p];
      if (ap.nextIdx !== -1 && ap.nextIdx < pos) {
        ap.nextIdx = searchSrc.indexOf(ap.open, pos);
      }
      if (ap.nextIdx !== -1 && (!bestPair || ap.nextIdx < bestPair.nextIdx)) {
        bestPair = ap;
      }
    }

    if (nextFence !== -1 && (!bestPair || nextFence < bestPair.nextIdx)) {
      const fenceClose = raw.indexOf('```', nextFence + 3);
      if (fenceClose === -1) {
        pos = len;
        break;
      }
      pos = fenceClose + 3;
      continue;
    }

    if (bestPair !== null) {
      if (bestPair.nextIdx > outStart) {
        outParts.push(raw.slice(outStart, bestPair.nextIdx));
      }
      activeClose = bestPair.close;
      thinkStart = bestPair.nextIdx + bestPair.open.length;
      pos = thinkStart;
      continue;
    }

    break;
  }

  if (activeClose === null && outStart < len) {
    outParts.push(raw.slice(outStart));
  }

  const working = outParts.length === 1 ? outParts[0] : outParts.join('');
  const content = working
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    thinking: collected.join('\n\n').trim(),
    content,
    isUnclosed,
  };
}

export type ProseSegmentKind = 'plain' | 'quote' | 'italic' | 'bold' | 'code' | 'media';

export interface ProseSegment {
  kind: ProseSegmentKind;
  text: string;
  children?: ProseSegment[];
  url?: string;
  href?: string;
  mediaType?: 'image' | 'video';
}

export interface ProseFormatOptions {
  formatInMonospace?: boolean;
}

function readParenDestination(
  str: string,
  openParenIdx: number
): { url: string; endIdx: number } | null {
  if (str[openParenIdx] !== '(') return null;
  let i = openParenIdx + 1;
  while (i < str.length && (str[i] === ' ' || str[i] === '\t')) i += 1;

  // Optional <url> syntax
  if (str[i] === '<') {
    const closeAngle = str.indexOf('>', i + 1);
    if (closeAngle < 0) return null;
    const rawUrl = str.slice(i + 1, closeAngle).trim();
    const closeParen = str.indexOf(')', closeAngle + 1);
    if (closeParen < 0 || !rawUrl) return null;
    return { url: rawUrl, endIdx: closeParen + 1 };
  }

  let depth = 1;
  let urlEnd = -1;
  let closeParen = -1;
  for (let j = i; j < str.length; j += 1) {
    const ch = str[j];
    if (ch === '\n' || ch === '\r') return null;
    if (ch === '\\' && j + 1 < str.length) {
      j += 1;
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        if (urlEnd < 0) urlEnd = j;
        closeParen = j;
        break;
      }
    } else if ((ch === ' ' || ch === '\t') && urlEnd < 0 && depth === 1) {
      urlEnd = j;
    }
  }
  if (closeParen < 0 || urlEnd <= i) return null;
  const url = str.slice(i, urlEnd).trim();
  if (!url) return null;
  return { url, endIdx: closeParen + 1 };
}

function decodeHtmlEntitiesOnce(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw.replace(/&(amp|quot|apos|lt|gt|#39);/gi, (match, ent: string) => {
    switch (ent.toLowerCase()) {
      case 'amp':
        return '&';
      case 'quot':
        return '"';
      case 'apos':
      case '#39':
        return "'";
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      default:
        return match;
    }
  });
}

function readProseHtmlOpenTag(
  src: string,
  startIdx: number,
  tagName: 'img' | 'video' | 'source'
): { endIdx: number; attrs: string; selfClosing: boolean } | null {
  if (src[startIdx] !== '<') return null;
  const afterName = startIdx + 1 + tagName.length;
  if (src.slice(startIdx + 1, afterName).toLowerCase() !== tagName) return null;
  const boundary = src[afterName];
  if (boundary !== ' ' && boundary !== '\t' && boundary !== '\n' && boundary !== '\r' && boundary !== '/' && boundary !== '>') {
    return null;
  }
  let quote: '"' | "'" | null = null;
  for (let i = afterName; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      let attrsEnd = i;
      while (attrsEnd > afterName && (src[attrsEnd - 1] === ' ' || src[attrsEnd - 1] === '\t')) {
        attrsEnd -= 1;
      }
      const selfClosing = src[attrsEnd - 1] === '/';
      const rawAttrs = selfClosing ? src.slice(afterName, attrsEnd - 1) : src.slice(afterName, i);
      return { endIdx: i + 1, attrs: rawAttrs, selfClosing };
    }
  }
  return null;
}

function extractAttrValue(attrs: string, attrName: string): string {
  let re = HTML_ATTR_CACHE.get(attrName);
  if (!re) {
    re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
    HTML_ATTR_CACHE.set(attrName, re);
  }
  const m = re.exec(attrs);
  const raw = (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
  return decodeHtmlEntitiesOnce(raw);
}

function tryMatchMarkdownMedia(
  line: string,
  startIdx: number
): { endIdx: number; segment: ProseSegment | null } | null {
  // 1) Linked Markdown image: [![alt](imgUrl)](linkUrl)
  if (line.startsWith('[![', startIdx)) {
    const altEnd = line.indexOf('](', startIdx + 3);
    if (altEnd >= 0) {
      const alt = line.slice(startIdx + 3, altEnd);
      const imgDest = readParenDestination(line, altEnd + 1);
      if (imgDest && line.startsWith('](', imgDest.endIdx)) {
        const linkDest = readParenDestination(line, imgDest.endIdx + 1);
        if (linkDest) {
          const sanitizedImg = sanitizeMediaUrl(imgDest.url);
          const safeHref = sanitizeLinkUrl(linkDest.url) ?? undefined;
          if (!sanitizedImg) {
            return {
              endIdx: linkDest.endIdx,
              segment: alt ? { kind: 'plain', text: alt } : null,
            };
          }
          return {
            endIdx: linkDest.endIdx,
            segment: {
              kind: 'media',
              text: alt,
              url: sanitizedImg.safeUrl,
              ...(safeHref ? { href: safeHref } : {}),
              mediaType: isVideoMediaUrl(sanitizedImg.safeUrl) ? 'video' : 'image',
            },
          };
        }
      }
    }
  }

  // 2) Standard Markdown image: ![alt](imgUrl)
  if (line.startsWith('![', startIdx)) {
    const altEnd = line.indexOf('](', startIdx + 2);
    if (altEnd >= 0) {
      const alt = line.slice(startIdx + 2, altEnd);
      const imgDest = readParenDestination(line, altEnd + 1);
      if (imgDest) {
        const sanitizedImg = sanitizeMediaUrl(imgDest.url);
        if (!sanitizedImg) {
          return {
            endIdx: imgDest.endIdx,
            segment: alt ? { kind: 'plain', text: alt } : null,
          };
        }
        return {
          endIdx: imgDest.endIdx,
          segment: {
            kind: 'media',
            text: alt,
            url: sanitizedImg.safeUrl,
            mediaType: isVideoMediaUrl(sanitizedImg.safeUrl) ? 'video' : 'image',
          },
        };
      }
    }
  }

  return null;
}

function tryMatchHtmlMedia(
  line: string,
  startIdx: number
): { endIdx: number; segment: ProseSegment | null } | null {
  const imgOpen = readProseHtmlOpenTag(line, startIdx, 'img');
  if (imgOpen) {
    const rawSrc = extractAttrValue(imgOpen.attrs, 'src');
    const alt = extractAttrValue(imgOpen.attrs, 'alt');
    const sanitized = sanitizeMediaUrl(rawSrc);
    return {
      endIdx: imgOpen.endIdx,
      segment: sanitized
        ? {
            kind: 'media',
            text: alt,
            url: sanitized.safeUrl,
            mediaType: isVideoMediaUrl(sanitized.safeUrl) ? 'video' : 'image',
          }
        : null,
    };
  }

  const videoOpen = readProseHtmlOpenTag(line, startIdx, 'video');
  if (videoOpen) {
    let endIdx = videoOpen.endIdx;
    let inner = '';
    if (!videoOpen.selfClosing) {
      const closeMatch = /<\/video\s*>/i.exec(line.slice(videoOpen.endIdx));
      if (!closeMatch) return null;
      inner = line.slice(videoOpen.endIdx, videoOpen.endIdx + closeMatch.index);
      endIdx = videoOpen.endIdx + closeMatch.index + closeMatch[0].length;
    }
    let rawSrc = extractAttrValue(videoOpen.attrs, 'src');
    if (!rawSrc && inner) {
      const srcIdx = inner.toLowerCase().indexOf('<source');
      if (srcIdx >= 0) {
        const sourceOpen = readProseHtmlOpenTag(inner, srcIdx, 'source');
        if (sourceOpen) rawSrc = extractAttrValue(sourceOpen.attrs, 'src');
      }
    }
    const sanitized = sanitizeMediaUrl(rawSrc);
    return {
      endIdx,
      segment: sanitized
        ? {
            kind: 'media',
            text: '',
            url: sanitized.safeUrl,
            mediaType: 'video',
          }
        : null,
    };
  }

  return null;
}

const MAX_INLINE_NEST_DEPTH = 4;

function findClosingDoubleStar(input: string, fromIdx: number): number {
  let singleStarBalance = 0;
  for (let j = fromIdx; j < input.length - 1; j += 1) {
    if (input[j] === '\n') return -1;
    if (input[j] === '*') {
      if (input[j + 1] === '*') {
        // Handle `**bold *italic***`: let the single `*` close first, then `**` closes bold.
        if (input[j + 2] === '*' && singleStarBalance > 0 && j + 1 > fromIdx) {
          return j + 1;
        }
        return j > fromIdx ? j : -1;
      }
      singleStarBalance = singleStarBalance > 0 ? 0 : 1;
    }
  }
  return -1;
}

function findClosingSingleStar(input: string, fromIdx: number): number {
  for (let j = fromIdx; j < input.length; j += 1) {
    if (input[j] === '\n') return -1;
    if (input[j] === '*') {
      // Skip `**` bold markers inside an italic span so `**` doesn't terminate `*`.
      if (input[j + 1] === '*') {
        j += 1;
        continue;
      }
      return j > fromIdx ? j : -1;
    }
  }
  return -1;
}

function findClosingTripleStar(input: string, fromIdx: number): number {
  const idx = input.indexOf('***', fromIdx);
  if (idx < 0 || idx === fromIdx) return -1;
  const nl = input.indexOf('\n', fromIdx);
  if (nl >= 0 && nl < idx) return -1;
  return idx;
}

function parseInlineSegments(
  input: string,
  state: {
    formatInMonospace: boolean;
    insideCode: boolean;
    allowQuotes: boolean;
    allowBold: boolean;
    allowItalic: boolean;
    depth: number;
  }
): ProseSegment[] {
  if (!input) return [];
  if (state.depth > MAX_INLINE_NEST_DEPTH) {
    return [{ kind: 'plain', text: input }];
  }

  const segments: ProseSegment[] = [];
  const pushPlain = (txt: string) => {
    if (!txt) return;
    const prev = segments[segments.length - 1];
    if (prev && prev.kind === 'plain') {
      prev.text += txt;
    } else {
      segments.push({ kind: 'plain', text: txt });
    }
  };

  let i = 0;
  let plainStart = 0;

  while (i < input.length) {
    const ch = input[i];

    // Check Markdown images only at top-level outside code
    if (
      state.depth === 0 &&
      !state.insideCode &&
      ((ch === '[' && input.startsWith('[![', i)) || (ch === '!' && input.startsWith('![', i)))
    ) {
      const mediaMatch = tryMatchMarkdownMedia(input, i);
      if (mediaMatch) {
        if (i > plainStart) pushPlain(input.slice(plainStart, i));
        if (mediaMatch.segment) segments.push(mediaMatch.segment);
        i = mediaMatch.endIdx;
        plainStart = i;
        continue;
      }
    }

    // Check HTML <img> or <video> tags only at top-level outside code
    if (
      state.depth === 0 &&
      !state.insideCode &&
      ch === '<' &&
      i + 4 < input.length &&
      (((input.charCodeAt(i + 1) | 32) === 105 &&
        (input.charCodeAt(i + 2) | 32) === 109 &&
        (input.charCodeAt(i + 3) | 32) === 103) ||
        ((input.charCodeAt(i + 1) | 32) === 118 &&
          (input.charCodeAt(i + 2) | 32) === 105 &&
          (input.charCodeAt(i + 3) | 32) === 100 &&
          (input.charCodeAt(i + 4) | 32) === 101 &&
          (input.charCodeAt(i + 5) | 32) === 111))
    ) {
      const htmlMedia = tryMatchHtmlMedia(input, i);
      if (htmlMedia) {
        if (i > plainStart) pushPlain(input.slice(plainStart, i));
        if (htmlMedia.segment) segments.push(htmlMedia.segment);
        i = htmlMedia.endIdx;
        plainStart = i;
        continue;
      }
    }

    // Inline `code`
    if (ch === '`' && !state.insideCode) {
      const closeIdx = input.indexOf('`', i + 1);
      const nlIdx = input.indexOf('\n', i + 1);
      if (closeIdx > i + 1 && (nlIdx < 0 || closeIdx < nlIdx)) {
        const inner = input.slice(i + 1, closeIdx);
        if (i > plainStart) pushPlain(input.slice(plainStart, i));
        if (state.formatInMonospace) {
          const children = parseInlineSegments(inner, {
            ...state,
            insideCode: true,
            allowQuotes: true,
            allowBold: true,
            allowItalic: true,
            depth: state.depth + 1,
          });
          segments.push({ kind: 'code', text: inner, children });
        } else {
          segments.push({ kind: 'code', text: inner });
        }
        i = closeIdx + 1;
        plainStart = i;
        continue;
      }
    }

    // ***bold + italic***
    if (
      ch === '*' &&
      state.allowBold &&
      state.allowItalic &&
      input.startsWith('***', i) &&
      input[i + 3] !== ' ' &&
      input[i + 3] !== '*'
    ) {
      const closeIdx = findClosingTripleStar(input, i + 3);
      if (closeIdx > i + 3) {
        const inner = input.slice(i + 3, closeIdx);
        if (inner.trim()) {
          if (i > plainStart) pushPlain(input.slice(plainStart, i));
          const innerChildren = parseInlineSegments(inner, {
            ...state,
            allowBold: false,
            allowItalic: false,
            depth: state.depth + 1,
          });
          segments.push({
            kind: 'bold',
            text: inner,
            children: [{ kind: 'italic', text: inner, children: innerChildren }],
          });
          i = closeIdx + 3;
          plainStart = i;
          continue;
        }
      }
    }

    // **bold**
    if (
      ch === '*' &&
      state.allowBold &&
      input.startsWith('**', i) &&
      input[i + 2] !== ' ' &&
      input[i + 2] !== '*'
    ) {
      const closeIdx = findClosingDoubleStar(input, i + 2);
      if (closeIdx > i + 2) {
        const inner = input.slice(i + 2, closeIdx);
        if (inner.trim()) {
          if (i > plainStart) pushPlain(input.slice(plainStart, i));
          const children = parseInlineSegments(inner, {
            ...state,
            allowBold: false,
            depth: state.depth + 1,
          });
          segments.push({ kind: 'bold', text: inner, children });
          i = closeIdx + 2;
          plainStart = i;
          continue;
        }
      }
    }

    // *italic*
    if (
      ch === '*' &&
      state.allowItalic &&
      !input.startsWith('**', i) &&
      input[i + 1] !== undefined &&
      input[i + 1] !== ' ' &&
      input[i + 1] !== '\t'
    ) {
      const closeIdx = findClosingSingleStar(input, i + 1);
      if (closeIdx > i + 1) {
        const inner = input.slice(i + 1, closeIdx);
        if (inner.trim() && !inner.endsWith(' ')) {
          if (i > plainStart) pushPlain(input.slice(plainStart, i));
          const children = parseInlineSegments(inner, {
            ...state,
            allowItalic: false,
            depth: state.depth + 1,
          });
          segments.push({ kind: 'italic', text: inner, children });
          i = closeIdx + 1;
          plainStart = i;
          continue;
        }
      }
    }

    // Dialogue quotes: "...", “...”, «...», 「...」, 『...』
    if (state.allowQuotes) {
      const closeCh =
        ch === '"'
          ? '"'
          : ch === '“'
            ? '”'
            : ch === '«'
              ? '»'
              : ch === '「'
                ? '」'
                : ch === '『'
                  ? '』'
                  : '';
      if (closeCh) {
        const closeIdx = input.indexOf(closeCh, i + 1);
        const nlIdx = input.indexOf('\n', i + 1);
        if (closeIdx > i + 1 && (nlIdx < 0 || closeIdx < nlIdx)) {
          const inner = input.slice(i + 1, closeIdx);
          if (i > plainStart) pushPlain(input.slice(plainStart, i));
          const innerChildren = parseInlineSegments(inner, {
            ...state,
            allowQuotes: false,
            depth: state.depth + 1,
          });
          const children: ProseSegment[] = [
            { kind: 'plain', text: ch },
            ...innerChildren,
            { kind: 'plain', text: closeCh },
          ];
          segments.push({ kind: 'quote', text: input.slice(i, closeIdx + 1), children });
          i = closeIdx + 1;
          plainStart = i;
          continue;
        }
      }
    }

    i += 1;
  }

  if (plainStart < input.length) {
    pushPlain(input.slice(plainStart));
  }

  return segments;
}

/**
 * Splits a single line of prose into recursively styled spans:
 * `code`, safe Markdown/HTML media (`![alt](url)`, `<img ...>`, `<video ...>`),
 * **bold**, *italic*, "dialogue", and plain text.
 * When `formatInMonospace` is true, parses inline formatting inside `code` spans as well.
 */
export function tokenizeProseLine(
  line: string,
  options?: ProseFormatOptions
): ProseSegment[] {
  return parseInlineSegments(line, {
    formatInMonospace: Boolean(options?.formatInMonospace),
    insideCode: false,
    allowQuotes: true,
    allowBold: true,
    allowItalic: true,
    depth: 0,
  });
}

/**
 * Parses inline formatting inside a fenced monospace code block body when
 * `formatInMonospace` is enabled (preserves newlines).
 */
export function tokenizeCodeBlockContent(content: string): ProseSegment[] {
  if (!content) return [];
  const lines = content.split('\n');
  const out: ProseSegment[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (i > 0) out.push({ kind: 'plain', text: '\n' });
    const parsed = parseInlineSegments(lines[i], {
      formatInMonospace: true,
      insideCode: true,
      allowQuotes: true,
      allowBold: true,
      allowItalic: true,
      depth: 1,
    });
    out.push(...parsed);
  }
  return out;
}

/**
 * Validates and normalizes #RGB or #RRGGBB hex strings into lowercase #rrggbb.
 * Returns null when invalid.
 */
export function normalizeHexColor(raw: string): string | null {
  const trimmed = raw.trim();
  const shortMatch = trimmed.match(/^#?([0-9a-fA-F]{3})$/);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].toLowerCase().split('');
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const fullMatch = trimmed.match(/^#?([0-9a-fA-F]{6})$/);
  if (fullMatch) {
    return `#${fullMatch[1].toLowerCase()}`;
  }
  return null;
}

function getSpeakerPrefixRegexes(namePattern: string) {
  let hit = SPEAKER_PREFIX_CACHE.get(namePattern);
  if (hit) return hit;
  hit = {
    wrapped: new RegExp(
      `^(\\*{1,3})[ \\t]*${namePattern}(?:\\1[ \\t]*:[ \\t]*|[ \\t]*:\\1[ \\t]*)`,
      'i'
    ),
    action: new RegExp(`^(\\*{1,3})(${namePattern}[ \\t]*:[ \\t]*)`, 'i'),
    trailing: new RegExp(
      `^${namePattern}[ \\t]*:\\*{1,3}(?=[ \\t\\r\\n]|$)`,
      'i'
    ),
    bare: new RegExp(`^${namePattern}[ \\t]*:[ \\t]*`, 'i'),
  };
  SPEAKER_PREFIX_CACHE.set(namePattern, hit);
  return hit;
}

function stripSpeakerPatternOnce(
  input: string,
  namePattern: string
): { text: string; matched: boolean } {
  const rx = getSpeakerPrefixRegexes(namePattern);
  // 1) Matched wrapped speaker label (`**Name:** ...`, `*Name:* ...`, `***Name:*** ...`, `**Name**: ...`):
  //    Only consumes trailing stars when a matching opening star run wrapped the label.
  if (rx.wrapped.test(input)) {
    return { text: input.replace(rx.wrapped, ''), matched: true };
  }

  // 2) Action-wrapped label (`*Name: nods quickly.*` -> `*nods quickly.*`):
  //    Opening `*`/`**`/`***` wraps the entire action, so preserve the stars after stripping `Name: `.
  //    If the remainder already begins with `*` (e.g. `*Name: *She nods.*`), don't duplicate stars.
  const actionMatch = input.match(rx.action);
  if (actionMatch) {
    const rest = input.slice(actionMatch[0].length);
    if (rest.startsWith('*')) {
      return { text: rest, matched: true };
    }
    return { text: `${actionMatch[1]}${rest}`, matched: true };
  }

  // 3) Unmatched closing stars right after colon followed by whitespace/newline/EOL
  //    (`Name:** *She nods.*` -> `*She nods.*`, `Name:* *She nods.*` -> `*She nods.*`).
  //    Does NOT match `Name: *She nods.*` or `Name:**Bold**` because those `*` attach to prose.
  if (rx.trailing.test(input)) {
    return { text: input.replace(rx.trailing, ''), matched: true };
  }

  // 4) Bare speaker label (`Name: *She nods.*` -> `*She nods.*`):
  //    Never consumes `*` belonging to the start of the actual response.
  if (rx.bare.test(input)) {
    return { text: input.replace(rx.bare, ''), matched: true };
  }

  return { text: input, matched: false };
}

/**
 * Strips leading speaker prefixes like `{char}:`, `{{char}}:`, `CharacterName:`,
 * or bold/italic variants like `**CharacterName:**` from the start of an assistant reply
 * without touching colons later in the message or eating unmatched action `*` markers.
 */
export function stripLeadingSpeakerPrefix(raw: string, speakerNames: string[]): string {
  if (!raw) return '';
  let candidate = raw.trimStart();
  let strippedAny = false;

  // Deduplicate & sort longest-first so "Alice Vance" matches before "Alice"
  const names = Array.from(
    new Set(speakerNames.map((n) => n.trim()).filter(Boolean))
  ).sort((a, b) => b.length - a.length);

  // Up to 2 passes to handle rare stacked prefixes like `Alice: {char}: *nods.*`
  for (let pass = 0; pass < 2; pass++) {
    let passMatched = false;

    // Try literal macro prefixes (`{char}:`, `{{char}}:`, `**{char}:**`, `*{char}: ...*`)
    const macroRes = stripSpeakerPatternOnce(candidate, '\\{\\{?char\\}?\\}');
    if (macroRes.matched) {
      candidate = macroRes.text;
      strippedAny = true;
      passMatched = true;
    } else {
      for (const name of names) {
        const res = stripSpeakerPatternOnce(candidate, escapeRegexLiteral(name));
        if (res.matched) {
          candidate = res.text;
          strippedAny = true;
          passMatched = true;
          break;
        }
      }
    }

    if (!passMatched) break;
    // Strip spaces/newlines left directly after the removed prefix (e.g. `Name:\n\n*nods.*`)
    candidate = candidate.replace(/^[ \t\r\n]+/, '');
  }

  if (!strippedAny) return raw;
  return candidate;
}

export type RawFormatKind = 'plain' | 'delimiter' | 'italic' | 'bold' | 'code' | 'quote';

export interface RawFormatSegment {
  kind: RawFormatKind;
  text: string;
  /** True when nested inside an outer styled span (keeps parent color in editor mirror) */
  inheritColor?: boolean;
  italic?: boolean;
  bold?: boolean;
}

function tokenizeRawInline(
  text: string,
  state: {
    formatInMonospace: boolean;
    insideCode: boolean;
    allowQuotes: boolean;
    allowBold: boolean;
    allowItalic: boolean;
    nested: boolean;
    italic: boolean;
    bold: boolean;
    depth: number;
    parentKind: RawFormatKind;
  },
  out: RawFormatSegment[]
): void {
  if (!text) return;
  if (state.depth > MAX_INLINE_NEST_DEPTH) {
    out.push({
      kind: state.parentKind,
      text,
      inheritColor: state.nested,
      italic: state.italic,
      bold: state.bold,
    });
    return;
  }

  const pushCurrent = (str: string) => {
    if (!str) return;
    out.push({
      kind: state.parentKind,
      text: str,
      inheritColor: state.nested,
      italic: state.italic,
      bold: state.bold,
    });
  };

  let i = 0;
  let plainStart = 0;

  while (i < text.length) {
    const ch = text[i];

    // Fenced ```code``` block at top level
    if (state.depth === 0 && !state.insideCode && ch === '`' && text.startsWith('```', i)) {
      const closeIdx = text.indexOf('```', i + 3);
      if (closeIdx >= i + 3) {
        if (i > plainStart) pushCurrent(text.slice(plainStart, i));
        const inner = text.slice(i + 3, closeIdx);
        out.push({ kind: 'delimiter', text: '```' });
        if (state.formatInMonospace) {
          const lines = inner.split('\n');
          for (let li = 0; li < lines.length; li += 1) {
            if (li > 0) out.push({ kind: 'code', text: '\n' });
            tokenizeRawInline(
              lines[li],
              {
                ...state,
                insideCode: true,
                allowQuotes: true,
                allowBold: true,
                allowItalic: true,
                nested: true,
                parentKind: 'code',
                depth: state.depth + 1,
              },
              out
            );
          }
        } else if (inner) {
          out.push({ kind: 'code', text: inner });
        }
        out.push({ kind: 'delimiter', text: '```' });
        i = closeIdx + 3;
        plainStart = i;
        continue;
      }
    }

    // Inline `code`
    if (ch === '`' && !state.insideCode) {
      const closeIdx = text.indexOf('`', i + 1);
      const nlIdx = text.indexOf('\n', i + 1);
      if (closeIdx > i + 1 && (nlIdx < 0 || closeIdx < nlIdx)) {
        if (i > plainStart) pushCurrent(text.slice(plainStart, i));
        const inner = text.slice(i + 1, closeIdx);
        out.push({
          kind: 'delimiter',
          text: '`',
          inheritColor: state.nested,
        });
        if (state.formatInMonospace) {
          tokenizeRawInline(
            inner,
            {
              ...state,
              insideCode: true,
              allowQuotes: true,
              allowBold: true,
              allowItalic: true,
              nested: true,
              parentKind: 'code',
              depth: state.depth + 1,
            },
            out
          );
        } else {
          out.push({
            kind: 'code',
            text: inner,
            inheritColor: state.nested,
            italic: state.italic,
            bold: state.bold,
          });
        }
        out.push({
          kind: 'delimiter',
          text: '`',
          inheritColor: state.nested,
        });
        i = closeIdx + 1;
        plainStart = i;
        continue;
      }
    }

    // ***bold+italic***
    if (
      ch === '*' &&
      state.allowBold &&
      state.allowItalic &&
      text.startsWith('***', i) &&
      text[i + 3] !== ' ' &&
      text[i + 3] !== '*'
    ) {
      const closeIdx = findClosingTripleStar(text, i + 3);
      if (closeIdx > i + 3) {
        const inner = text.slice(i + 3, closeIdx);
        if (inner.trim()) {
          if (i > plainStart) pushCurrent(text.slice(plainStart, i));
          out.push({ kind: 'delimiter', text: '***', inheritColor: state.nested });
          tokenizeRawInline(
            inner,
            {
              ...state,
              allowBold: false,
              allowItalic: false,
              nested: state.nested || state.parentKind !== 'plain',
              bold: true,
              italic: true,
              parentKind: state.nested ? state.parentKind : 'bold',
              depth: state.depth + 1,
            },
            out
          );
          out.push({ kind: 'delimiter', text: '***', inheritColor: state.nested });
          i = closeIdx + 3;
          plainStart = i;
          continue;
        }
      }
    }

    // **bold**
    if (
      ch === '*' &&
      state.allowBold &&
      text.startsWith('**', i) &&
      text[i + 2] !== ' ' &&
      text[i + 2] !== '*'
    ) {
      const closeIdx = findClosingDoubleStar(text, i + 2);
      if (closeIdx > i + 2) {
        const inner = text.slice(i + 2, closeIdx);
        if (inner.trim()) {
          if (i > plainStart) pushCurrent(text.slice(plainStart, i));
          out.push({ kind: 'delimiter', text: '**', inheritColor: state.nested });
          tokenizeRawInline(
            inner,
            {
              ...state,
              allowBold: false,
              nested: state.nested || state.parentKind !== 'plain',
              bold: true,
              parentKind: state.nested ? state.parentKind : 'bold',
              depth: state.depth + 1,
            },
            out
          );
          out.push({ kind: 'delimiter', text: '**', inheritColor: state.nested });
          i = closeIdx + 2;
          plainStart = i;
          continue;
        }
      }
    }

    // *italic*
    if (
      ch === '*' &&
      state.allowItalic &&
      !text.startsWith('**', i) &&
      text[i + 1] !== undefined &&
      text[i + 1] !== ' ' &&
      text[i + 1] !== '\t'
    ) {
      const closeIdx = findClosingSingleStar(text, i + 1);
      if (closeIdx > i + 1) {
        const inner = text.slice(i + 1, closeIdx);
        if (inner.trim() && !inner.endsWith(' ')) {
          if (i > plainStart) pushCurrent(text.slice(plainStart, i));
          out.push({ kind: 'delimiter', text: '*', inheritColor: state.nested });
          tokenizeRawInline(
            inner,
            {
              ...state,
              allowItalic: false,
              nested: state.nested || state.parentKind !== 'plain',
              italic: true,
              parentKind: state.nested ? state.parentKind : 'italic',
              depth: state.depth + 1,
            },
            out
          );
          out.push({ kind: 'delimiter', text: '*', inheritColor: state.nested });
          i = closeIdx + 1;
          plainStart = i;
          continue;
        }
      }
    }

    // Dialogue quotes: "...", “...”, «...», 「...」, 『...』
    if (state.allowQuotes) {
      const closeCh =
        ch === '"'
          ? '"'
          : ch === '“'
            ? '”'
            : ch === '«'
              ? '»'
              : ch === '「'
                ? '」'
                : ch === '『'
                  ? '』'
                  : '';
      if (closeCh) {
        const closeIdx = text.indexOf(closeCh, i + 1);
        const nlIdx = text.indexOf('\n', i + 1);
        if (closeIdx > i + 1 && (nlIdx < 0 || closeIdx < nlIdx)) {
          if (i > plainStart) pushCurrent(text.slice(plainStart, i));
          const inner = text.slice(i + 1, closeIdx);
          const quoteKind: RawFormatKind = state.nested ? state.parentKind : 'quote';
          out.push({
            kind: quoteKind,
            text: ch,
            inheritColor: state.nested,
            italic: state.italic,
            bold: state.bold,
          });
          tokenizeRawInline(
            inner,
            {
              ...state,
              allowQuotes: false,
              nested: true,
              parentKind: quoteKind,
              depth: state.depth + 1,
            },
            out
          );
          out.push({
            kind: quoteKind,
            text: closeCh,
            inheritColor: state.nested,
            italic: state.italic,
            bold: state.bold,
          });
          i = closeIdx + 1;
          plainStart = i;
          continue;
        }
      }
    }

    i += 1;
  }

  if (plainStart < text.length) {
    pushCurrent(text.slice(plainStart));
  }
}

/**
 * Tokenizes raw markdown/RP text into syntax-highlighted spans recursively WHILE preserving
 * every single character, delimiter (*, **, `, "), and newline verbatim so a
 * transparent overlay <textarea> aligns pixel-for-pixel with its mirror layer.
 */
export function tokenizeRawFormatting(
  text: string,
  options?: ProseFormatOptions
): RawFormatSegment[] {
  if (!text) return [];
  const segments: RawFormatSegment[] = [];
  tokenizeRawInline(
    text,
    {
      formatInMonospace: Boolean(options?.formatInMonospace),
      insideCode: false,
      allowQuotes: true,
      allowBold: true,
      allowItalic: true,
      nested: false,
      italic: false,
      bold: false,
      depth: 0,
      parentKind: 'plain',
    },
    segments
  );
  return segments;
}
