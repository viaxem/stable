import React, { useMemo } from 'react';
import { resolveFontFamily } from '../core/fonts';
import {
  isMarkdownHorizontalRule,
  stripHiddenTags,
  tokenizeCodeBlockContent,
  tokenizeProseLine,
  type ProseSegment,
} from '../core/prose';
import type { UserSettings } from '../types/sable';
import { SafeMedia } from './SafeMedia';
import { HudBlock } from './HudBlock';
import { hasTackRoomBlocks, splitTackRoomMessageBlocks } from '../core/tackRoomBlocks';
import { TackRoomBlockView, type TackRoomBlocksCallbacks } from './TackRoomBlocks';

export interface FindHighlightOptions {
  query: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
}

interface ProseTextProps {
  text: string;
  settings?: Partial<UserSettings>;
  variables?: Record<string, string>;
  onImageClick?: (src: string, alt: string) => void;
  findHighlight?: FindHighlightOptions;
  tackRoomCallbacks?: TackRoomBlocksCallbacks;
  interactiveBlocks?: boolean;
  className?: string;
}

function escapeFindRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildFindRegex(opts?: FindHighlightOptions): RegExp | null {
  const q = opts?.query?.trim();
  if (!q) return null;
  const escaped = escapeFindRegex(q);
  const pattern = opts?.wholeWord
    ? `(?<![a-zA-Z0-9_])${escaped}(?![a-zA-Z0-9_])`
    : escaped;
  try {
    return new RegExp(pattern, opts?.caseSensitive ? 'g' : 'gi');
  } catch {
    return null;
  }
}

function renderHighlightedText(
  text: string,
  regex: RegExp | null,
  keyPrefix: string
): React.ReactNode {
  if (!regex || !text) return text;
  regex.lastIndex = 0;
  const nodes: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let count = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match[0].length === 0) {
      regex.lastIndex += 1;
      continue;
    }
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }
    nodes.push(
      <mark
        key={`${keyPrefix}-m-${count++}`}
        className="stable-find-mark rounded-[3px] bg-amber-300/90 text-neutral-950 px-0.5"
      >
        {match[0]}
      </mark>
    );
    lastIdx = match.index + match[0].length;
    if (count > 200) break;
  }
  if (count === 0) return text;
  if (lastIdx < text.length) nodes.push(text.slice(lastIdx));
  return nodes;
}

const PROSE_LINE_CACHE_MAX = 2048;
const proseLineCache = new Map<string, ProseSegment[]>();

function getCachedProseLineSegments(line: string, formatInMonospace: boolean): ProseSegment[] {
  if (line.length > 2000) return tokenizeProseLine(line, { formatInMonospace });
  const key = `${formatInMonospace ? '1' : '0'}:${line}`;
  const cached = proseLineCache.get(key);
  if (cached) {
    // Refresh recency
    proseLineCache.delete(key);
    proseLineCache.set(key, cached);
    return cached;
  }
  const parsed = tokenizeProseLine(line, { formatInMonospace });
  if (proseLineCache.size >= PROSE_LINE_CACHE_MAX) {
    const oldest = proseLineCache.keys().next().value;
    if (oldest !== undefined) proseLineCache.delete(oldest);
  }
  proseLineCache.set(key, parsed);
  return parsed;
}

function areVariablesEqual(
  a?: Record<string, string>,
  b?: Record<string, string>
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i++) {
    const k = aKeys[i];
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function areProsePropsEqual(prev: ProseTextProps, next: ProseTextProps): boolean {
  if (
    prev.text !== next.text ||
    prev.onImageClick !== next.onImageClick ||
    prev.className !== next.className ||
    prev.findHighlight?.query !== next.findHighlight?.query ||
    Boolean(prev.findHighlight?.caseSensitive) !== Boolean(next.findHighlight?.caseSensitive) ||
    Boolean(prev.findHighlight?.wholeWord) !== Boolean(next.findHighlight?.wholeWord) ||
    prev.interactiveBlocks !== next.interactiveBlocks ||
    prev.tackRoomCallbacks !== next.tackRoomCallbacks
  ) {
    return false;
  }
  if (
    prev.text.includes('```') &&
    !areVariablesEqual(prev.variables, next.variables)
  ) {
    return false;
  }
  const a = prev.settings;
  const b = next.settings;
  if (a === b) return true;
  return (
    a?.quoteColor === b?.quoteColor &&
    a?.actionColor === b?.actionColor &&
    a?.boldColor === b?.boldColor &&
    a?.proseColor === b?.proseColor &&
    a?.codeColor === b?.codeColor &&
    a?.italicizeActions === b?.italicizeActions &&
    a?.proseFontSize === b?.proseFontSize &&
    a?.proseLineHeight === b?.proseLineHeight &&
    a?.stripOocTags === b?.stripOocTags &&
    a?.wrapCodeBlocks === b?.wrapCodeBlocks &&
    a?.formatInMonospace === b?.formatInMonospace &&
    a?.forbidExternalMedia === b?.forbidExternalMedia &&
    a?.fontFamily === b?.fontFamily &&
    a?.customFonts === b?.customFonts
  );
}

export interface ProseBlock {
  kind: 'codeblock' | 'hud' | 'prose';
  lang?: string;
  content: string;
}

export interface ParsedProseBlocks {
  visibleText: string;
  blocks: ProseBlock[];
}

const PROSE_BLOCK_CACHE_MAX = 256;
const PROSE_BLOCK_CACHE_MAX_LEN = 16_384;
const proseBlockCache = new Map<string, ParsedProseBlocks>();

export function clearProseBlockCache(): void {
  proseBlockCache.clear();
}

export function getProseBlockCacheSize(): number {
  return proseBlockCache.size;
}

export function parseProseBlocks(text: string, stripOocTags: boolean): ParsedProseBlocks {
  const rawSource = text.trim();
  if (!rawSource) {
    return {
      visibleText: '',
      blocks: [],
    };
  }

  const shouldCache = text.length <= PROSE_BLOCK_CACHE_MAX_LEN;
  const cacheKey = shouldCache ? `${stripOocTags ? '1' : '0'}:${text}` : '';
  if (shouldCache) {
    const cached = proseBlockCache.get(cacheKey);
    if (cached) {
      proseBlockCache.delete(cacheKey);
      proseBlockCache.set(cacheKey, cached);
      return cached;
    }
  }

  const parsedBlocks: ProseBlock[] = [];
  // Anchor opening fences at start of line; allow unclosed fence tail while streaming
  const lines = text.split('\n');
  let inFence = false;
  let fenceLang = '';
  let buf: string[] = [];

  const flushProse = () => {
    if (buf.length === 0) return;
    const prosePart = buf.join('\n');
    buf = [];
    const cleaned = stripOocTags
      ? stripHiddenTags(prosePart, { preserveMediaTags: true })
      : prosePart;
    if (cleaned.trim()) {
      parsedBlocks.push({ kind: 'prose', content: cleaned });
    }
  };

  const flushCode = () => {
    const codePart = buf.join('\n');
    buf = [];
    const normalizedLang = fenceLang.toLowerCase();
    if (normalizedLang === 'hud' || normalizedLang === 'status') {
      parsedBlocks.push({ kind: 'hud', lang: normalizedLang, content: codePart });
    } else {
      parsedBlocks.push({ kind: 'codeblock', lang: normalizedLang, content: codePart });
    }
    fenceLang = '';
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const openMatch = !inFence ? line.match(/^ {0,3}```([a-zA-Z0-9_+-]+)?\s*$/) : null;
    if (openMatch) {
      flushProse();
      inFence = true;
      fenceLang = openMatch[1] ?? '';
    } else if (inFence && /^ {0,3}```\s*$/.test(line)) {
      flushCode();
      inFence = false;
    } else {
      buf.push(line);
    }
  }
  if (inFence) {
    flushCode();
  } else {
    flushProse();
  }

  const result: ParsedProseBlocks = {
    visibleText: parsedBlocks.map((b) => b.content).join('\n').trim(),
    blocks: parsedBlocks,
  };

  if (shouldCache) {
    if (proseBlockCache.size >= PROSE_BLOCK_CACHE_MAX) {
      const oldest = proseBlockCache.keys().next().value;
      if (oldest !== undefined) proseBlockCache.delete(oldest);
    }
    proseBlockCache.set(cacheKey, result);
  }
  return result;
}

/**
 * Renders interactive fiction prose safely using React spans.
 * Automatically hides anything wrapped in <...> or ~~~...~~~,
 * renders safe Markdown/HTML images & videos (honoring forbidExternalMedia),
 * and recursively styles "dialogue", *italics*, **bold**, plain text, and `code`.
 */
export const ProseText: React.FC<ProseTextProps> = React.memo(({
  text,
  settings,
  variables,
  onImageClick,
  findHighlight,
  tackRoomCallbacks,
  interactiveBlocks = true,
  className = '',
}) => {
  const findRegex = useMemo(
    () => buildFindRegex(findHighlight),
    [findHighlight?.query, findHighlight?.caseSensitive, findHighlight?.wholeWord]
  );
  const quoteColor = settings?.quoteColor ?? '#60a5fa';
  const actionColor = settings?.actionColor ?? '#8b8589';
  const boldColor = settings?.boldColor ?? '#ffffff';
  const proseColor = settings?.proseColor ?? '#ffffff';
  const codeColor = settings?.codeColor ?? '#4ade80';
  const italicizeActions = settings?.italicizeActions ?? true;
  const fontSize = settings?.proseFontSize ?? 15.5;
  const lineHeight = settings?.proseLineHeight ?? 1.7;
  const stripOocTags = settings?.stripOocTags ?? true;
  const wrapCodeBlocks = settings?.wrapCodeBlocks !== false;
  const formatInMonospace = Boolean(settings?.formatInMonospace);
  const forbidExternalMedia = Boolean(settings?.forbidExternalMedia);

  const { visibleText, blocks } = useMemo(
    () => parseProseBlocks(text, stripOocTags),
    [text, stripOocTags]
  );

  const resolvedFontFamily = useMemo(
    () => resolveFontFamily(settings?.fontFamily || 'system-ui', settings?.customFonts),
    [settings?.fontFamily, settings?.customFonts]
  );

  if (!visibleText) {
    const isContinueMarker = text.trim().toLowerCase() === '<continue>';
    return (
      <div
        className={`italic text-xs opacity-60 ${className}`}
        style={{ color: actionColor }}
      >
        {isContinueMarker ? '(continue)' : '(hidden)'}
      </div>
    );
  }

  const renderSegments = (
    segments: ProseSegment[],
    keyPrefix: string,
    insideStyledParent = false
  ): React.ReactNode => {
    if (segments.length === 0) return '\u00A0';

    return segments.map((seg, segIdx) => {
      const key = `${keyPrefix}-${segIdx}`;
      const content = seg.children
        ? renderSegments(seg.children, key, true)
        : renderHighlightedText(seg.text, findRegex, key);

      switch (seg.kind) {
        case 'media':
          return seg.url ? (
            <SafeMedia
              key={key}
              rawUrl={seg.url}
              alt={seg.text}
              href={seg.href}
              forceVideo={seg.mediaType === 'video'}
              forbidExternalMedia={forbidExternalMedia}
              onImageClick={onImageClick}
            />
          ) : null;
        case 'code':
          return (
            <code
              key={key}
              className="font-mono rounded px-1.5 py-0.5 bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[0.9em] break-words"
              style={insideStyledParent ? undefined : { color: codeColor }}
            >
              {content}
            </code>
          );
        case 'bold':
          return (
            <strong
              key={key}
              className="font-semibold"
              style={insideStyledParent ? undefined : { color: boldColor }}
            >
              {content}
            </strong>
          );
        case 'italic':
          return (
            <em
              key={key}
              style={{
                ...(insideStyledParent ? {} : { color: actionColor }),
                fontStyle: italicizeActions ? 'italic' : 'normal',
              }}
            >
              {content}
            </em>
          );
        case 'quote':
          return (
            <span key={key} style={insideStyledParent ? undefined : { color: quoteColor }}>
              {content}
            </span>
          );
        case 'plain':
        default: {
          const textVal =
            segIdx > 0 && segments[segIdx - 1]?.kind === 'media'
              ? seg.text.replace(/^ +/, '')
              : seg.text;
          return textVal ? (
            <span key={key}>{renderHighlightedText(textVal, findRegex, key)}</span>
          ) : null;
        }
      }
    });
  };

  return (
    <div
      className={`stable-prose min-w-0 max-w-full space-y-2.5 ${className}`}
      style={{
        color: proseColor,
        fontSize: `${fontSize}px`,
        lineHeight,
        fontFamily: resolvedFontFamily,
      }}
    >
      {blocks.map((block, bIdx) => {
        if (block.kind === 'hud') {
          return (
            <HudBlock
              key={`hud-${bIdx}`}
              rawContent={block.content}
              label={block.lang === 'status' ? 'Status' : 'HUD'}
              variables={variables}
              forbidExternalMedia={forbidExternalMedia}
              onImageClick={onImageClick}
            />
          );
        }
        if (block.kind === 'codeblock') {
          return (
            <pre
              key={`cb-${bIdx}`}
              className={`max-w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-3 font-mono text-[0.88em] ${
                wrapCodeBlocks
                  ? 'whitespace-pre-wrap break-words overflow-x-hidden'
                  : 'overflow-x-auto'
              }`}
              style={{ color: codeColor }}
            >
              <code className={wrapCodeBlocks ? 'whitespace-pre-wrap break-words' : undefined}>
                {formatInMonospace
                  ? renderSegments(tokenizeCodeBlockContent(block.content), `cb-${bIdx}`, true)
                  : block.content}
              </code>
            </pre>
          );
        }

        const renderPlainLines = (raw: string, prefix: string) => {
          const lines = raw.split('\n');
          return lines.map((line, lIdx) => {
            if (line.trim().length === 0) {
              return <div key={`${prefix}-sp-${lIdx}`} className="h-0.5" aria-hidden="true" />;
            }
            if (isMarkdownHorizontalRule(line)) {
              return (
                <hr
                  key={`${prefix}-hr-${lIdx}`}
                  className="my-2 border-0 border-t border-[var(--border-strong)] opacity-75"
                />
              );
            }
            const segments = getCachedProseLineSegments(line, formatInMonospace);
            const hasMedia = segments.some((s) => s.kind === 'media');
            if (hasMedia) {
              return (
                <div key={`${prefix}-p-${lIdx}`} className="whitespace-pre-wrap break-words">
                  {renderSegments(segments, `${prefix}-${lIdx}`, false)}
                </div>
              );
            }
            return (
              <p key={`${prefix}-p-${lIdx}`} className="whitespace-pre-wrap break-words">
                {renderSegments(segments, `${prefix}-${lIdx}`, false)}
              </p>
            );
          });
        };

        if (hasTackRoomBlocks(block.content)) {
          const chunks = splitTackRoomMessageBlocks(block.content);
          return (
            <React.Fragment key={`trb-${bIdx}`}>
              {chunks.map((ch, cIdx) =>
                ch.kind === 'block' ? (
                  <TackRoomBlockView
                    key={`tr-blk-${bIdx}-${cIdx}`}
                    block={ch.block}
                    interactive={interactiveBlocks}
                    onInsertChoice={tackRoomCallbacks?.onInsertChoice}
                    onSendChoice={tackRoomCallbacks?.onSendChoice}
                    onDiceCheckResult={tackRoomCallbacks?.onDiceCheckResult}
                  />
                ) : (
                  <React.Fragment key={`tr-txt-${bIdx}-${cIdx}`}>
                    {renderPlainLines(ch.text, `${bIdx}-${cIdx}`)}
                  </React.Fragment>
                )
              )}
            </React.Fragment>
          );
        }

        return renderPlainLines(block.content, `${bIdx}`);
      })}
    </div>
  );
}, areProsePropsEqual);
