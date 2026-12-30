/**
 * Pure, zero-dependency inline Markdown tokenizer for previews and Creator's Notes.
 * Produces typed AST nodes (never raw HTML strings) with:
 * - Balanced-parenthesis URL parsing (e.g. Wikipedia links like Foo_(bar))
 * - Recursive inline formatting inside link labels, bold, italic, and quotes
 * - Context-aware quote handling (ignores attribute-like `key="val"` substrings)
 * - Depth and length caps against pathological inputs
 */
import { sanitizeLinkUrl } from './safeHtml';

export type InlineMdNode =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; children: InlineMdNode[] }
  | { kind: 'italic'; children: InlineMdNode[] }
  | { kind: 'code'; text: string }
  | { kind: 'quote'; children: InlineMdNode[] }
  | { kind: 'link'; href: string; children: InlineMdNode[] }
  | {
      kind: 'media';
      rawUrl: string;
      alt: string;
      href?: string;
      forceVideo?: boolean;
    };

function decodeBasicHtmlEntities(raw: string): string {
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

function readHtmlOpenTag(
  src: string,
  startIdx: number,
  tagName: 'img' | 'video' | 'source'
): { endIndex: number; attrs: string; selfClosing: boolean } | null {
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
      return { endIndex: i + 1, attrs: rawAttrs, selfClosing };
    }
  }
  return null;
}

const HTML_ATTR_REGEX_CACHE = new Map<string, RegExp>();

export function extractHtmlTagAttr(attrs: string, attrName: string): string {
  let re = HTML_ATTR_REGEX_CACHE.get(attrName);
  if (!re) {
    re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
    if (HTML_ATTR_REGEX_CACHE.size >= 32) {
      const oldest = HTML_ATTR_REGEX_CACHE.keys().next().value;
      if (oldest !== undefined) HTML_ATTR_REGEX_CACHE.delete(oldest);
    }
    HTML_ATTR_REGEX_CACHE.set(attrName, re);
  }
  const m = re.exec(attrs);
  const val = (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
  return decodeBasicHtmlEntities(val);
}

/**
 * Reads a balanced Markdown link/image destination starting immediately after `(`.
 * Supports nested balanced parentheses like `https://en.wikipedia.org/wiki/Foo_(bar)`.
 * Returns `{ url, endIndex }` where `endIndex` points right after the closing `)`.
 */
function readBalancedDestination(
  src: string,
  openParenIndex: number
): { url: string; endIndex: number } | null {
  if (src[openParenIndex] !== '(') return null;
  let i = openParenIndex + 1;
  let depth = 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\' && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        const inner = src.slice(openParenIndex + 1, i).trim();
        if (!inner) return null;
        // Strip optional trailing "title"
        const withoutTitle = inner.replace(/\s+"[^"]*"\s*$/, '').trim();
        if (!withoutTitle || /\s/.test(withoutTitle)) return null;
        return { url: withoutTitle, endIndex: i + 1 };
      }
    }
    i += 1;
  }
  return null;
}

/**
 * Reads a bracketed span `[...]` starting at `openBracketIndex`, handling one
 * nested `[...]` (for `[![alt](img)](href)`).
 */
function readBracketed(
  src: string,
  openBracketIndex: number
): { content: string; endIndex: number } | null {
  if (src[openBracketIndex] !== '[') return null;
  let i = openBracketIndex + 1;
  let depth = 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\' && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        return {
          content: src.slice(openBracketIndex + 1, i),
          endIndex: i + 1,
        };
      }
    }
    i += 1;
  }
  return null;
}

function isLikelyProseQuoteStart(src: string, idx: number): boolean {
  if (idx === 0) return true;
  const prev = src[idx - 1];
  // Do not convert attribute-style `foo="bar"` or word-adjacent quotes
  if (prev === '=' || prev === '\\' || /[A-Za-z0-9_]/.test(prev)) return false;
  return true;
}

function pushText(out: InlineMdNode[], text: string): void {
  if (!text) return;
  const prev = out[out.length - 1];
  if (prev && prev.kind === 'text') {
    prev.text += text;
  } else {
    out.push({ kind: 'text', text });
  }
}

export function parseInlineMarkdown(line: string, depth = 0): InlineMdNode[] {
  if (!line) return [];
  if (line.length > 8000 || depth > 4) {
    return [{ kind: 'text', text: line }];
  }

  const out: InlineMdNode[] = [];
  let i = 0;
  let noMoreBacktick = false;
  let noMoreTripleStar = false;
  let noMoreDoubleStar = false;
  let noMoreStar = false;
  let noMoreQuote = false;

  while (i < line.length) {
    const ch = line[i];

    // Linked image: [![alt](imgUrl)](href)
    if (ch === '[' && line[i + 1] === '!' && line[i + 2] === '[') {
      const outer = readBracketed(line, i);
      if (outer && line[outer.endIndex] === '(') {
        const outerDest = readBalancedDestination(line, outer.endIndex);
        if (outerDest && outer.content.startsWith('![')) {
          const altPart = readBracketed(outer.content, 1);
          if (altPart && outer.content[altPart.endIndex] === '(') {
            const imgDest = readBalancedDestination(outer.content, altPart.endIndex);
            if (imgDest && imgDest.endIndex === outer.content.length) {
              const safeHref = sanitizeLinkUrl(outerDest.url) ?? undefined;
              out.push({
                kind: 'media',
                rawUrl: imgDest.url,
                alt: altPart.content,
                href: safeHref,
              });
              i = outerDest.endIndex;
              continue;
            }
          }
        }
      }
    }

    // Image: ![alt](imgUrl)
    if (ch === '!' && line[i + 1] === '[') {
      const altPart = readBracketed(line, i + 1);
      if (altPart && line[altPart.endIndex] === '(') {
        const dest = readBalancedDestination(line, altPart.endIndex);
        if (dest) {
          out.push({
            kind: 'media',
            rawUrl: dest.url,
            alt: altPart.content,
          });
          i = dest.endIndex;
          continue;
        }
      }
    }

    // Inline HTML <img> or <video> tags (rendered safely as React media nodes)
    if (ch === '<') {
      const imgOpen = readHtmlOpenTag(line, i, 'img');
      if (imgOpen) {
        const src = extractHtmlTagAttr(imgOpen.attrs, 'src');
        const alt = extractHtmlTagAttr(imgOpen.attrs, 'alt');
        if (src) {
          out.push({ kind: 'media', rawUrl: src, alt });
          i = imgOpen.endIndex;
          continue;
        }
      }
      const videoOpen = readHtmlOpenTag(line, i, 'video');
      if (videoOpen) {
        let tokenEnd = videoOpen.endIndex;
        let inner = '';
        if (!videoOpen.selfClosing) {
          const closeMatch = /<\/video\s*>/i.exec(line.slice(videoOpen.endIndex));
          if (!closeMatch) {
            // Unclosed <video> tag falls through as plain text
            pushText(out, ch);
            i += 1;
            continue;
          }
          inner = line.slice(videoOpen.endIndex, videoOpen.endIndex + closeMatch.index);
          tokenEnd = videoOpen.endIndex + closeMatch.index + closeMatch[0].length;
        }
        const directSrc = extractHtmlTagAttr(videoOpen.attrs, 'src');
        let nestedSrc = '';
        if (!directSrc && inner) {
          const srcIdx = inner.toLowerCase().indexOf('<source');
          if (srcIdx >= 0) {
            const sourceOpen = readHtmlOpenTag(inner, srcIdx, 'source');
            if (sourceOpen) nestedSrc = extractHtmlTagAttr(sourceOpen.attrs, 'src');
          }
        }
        const src = directSrc || nestedSrc;
        if (src) {
          out.push({ kind: 'media', rawUrl: src, alt: '', forceVideo: true });
          i = tokenEnd;
          continue;
        }
      }
    }

    // Markdown link: [label](url) with balanced parens and recursive label formatting
    if (ch === '[') {
      const labelPart = readBracketed(line, i);
      if (labelPart && labelPart.content.length > 0 && line[labelPart.endIndex] === '(') {
        const dest = readBalancedDestination(line, labelPart.endIndex);
        if (dest) {
          const safeHref = sanitizeLinkUrl(dest.url);
          if (safeHref) {
            out.push({
              kind: 'link',
              href: safeHref,
              children: parseInlineMarkdown(labelPart.content, depth + 1),
            });
            i = dest.endIndex;
            continue;
          }
          pushText(out, line.slice(i, dest.endIndex));
          i = dest.endIndex;
          continue;
        }
      }
    }

    // Inline code: `...`
    if (ch === '`' && !noMoreBacktick) {
      const close = line.indexOf('`', i + 1);
      if (close === -1) {
        noMoreBacktick = true;
      } else if (close > i + 1) {
        out.push({ kind: 'code', text: line.slice(i + 1, close) });
        i = close + 1;
        continue;
      }
    }

    // Bold + Italic: ***...*** (must run before **...** so ***hello*** is not mangled)
    if (
      ch === '*' &&
      !noMoreTripleStar &&
      line[i + 1] === '*' &&
      line[i + 2] === '*' &&
      line[i + 3] !== undefined &&
      line[i + 3] !== '*' &&
      !/\s/.test(line[i + 3])
    ) {
      const close = line.indexOf('***', i + 3);
      if (close === -1) {
        noMoreTripleStar = true;
      } else if (close > i + 3 && !/\s/.test(line[close - 1])) {
        const inner = line.slice(i + 3, close);
        out.push({
          kind: 'bold',
          children: [
            {
              kind: 'italic',
              children: parseInlineMarkdown(inner, depth + 1),
            },
          ],
        });
        i = close + 3;
        continue;
      }
    }

    // Bold: **...** (CommonMark-style flanking so spaced math/operators stay plain text)
    if (
      ch === '*' &&
      !noMoreDoubleStar &&
      line[i + 1] === '*' &&
      line[i + 2] !== undefined &&
      line[i + 2] !== '*' &&
      !/\s/.test(line[i + 2])
    ) {
      const close = line.indexOf('**', i + 2);
      if (close === -1) {
        noMoreDoubleStar = true;
      } else if (close > i + 2 && !/\s/.test(line[close - 1])) {
        out.push({
          kind: 'bold',
          children: parseInlineMarkdown(line.slice(i + 2, close), depth + 1),
        });
        i = close + 2;
        continue;
      }
    }

    // Italic: *...* (CommonMark-style flanking so `2 * 3 + 4 * 5` stays plain text)
    if (
      ch === '*' &&
      !noMoreStar &&
      line[i + 1] !== '*' &&
      line[i + 1] !== undefined &&
      !/\s/.test(line[i + 1])
    ) {
      const close = line.indexOf('*', i + 1);
      if (close === -1) {
        noMoreStar = true;
      } else if (close > i + 1 && !/\s/.test(line[close - 1])) {
        out.push({
          kind: 'italic',
          children: parseInlineMarkdown(line.slice(i + 1, close), depth + 1),
        });
        i = close + 1;
        continue;
      }
    }

    // Context-aware dialogue quote: "..." (avoids key="val" HTML/code attributes)
    if (ch === '"' && !noMoreQuote && isLikelyProseQuoteStart(line, i)) {
      const close = line.indexOf('"', i + 1);
      if (close === -1) {
        noMoreQuote = true;
      } else if (close > i + 1) {
        const inner = line.slice(i + 1, close);
        const after = line[close + 1] ?? '';
        const looksLikeAttrTail = /^[A-Za-z0-9_=]/.test(after);
        if (!looksLikeAttrTail) {
          out.push({
            kind: 'quote',
            children: parseInlineMarkdown(inner, depth + 1),
          });
          i = close + 1;
          continue;
        }
      }
    }

    pushText(out, ch);
    i += 1;
  }

  return out;
}
