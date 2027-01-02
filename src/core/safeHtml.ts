/**
 * Safe, zero-dependency HTML + Markdown sanitizer for Creator's Notes and card previews.
 *
 * Security model:
 * - Never emits raw HTML strings or uses `dangerouslySetInnerHTML`.
 * - Never runs post-sanitization regex mutations on HTML (structurally immune to
 *   tag-breakout XSS vulnerabilities (e.g. GHSA-ggcp-mvjr-63cp).
 * - Drops dangerous elements (<script>, <style>, <iframe>, <svg>, <object>, etc.)
 *   along with all of their children.
 * - Parses inline `style` property-by-property, blocking `url()`, `expression()`,
 *   `position: fixed/absolute/sticky`, `z-index`, `pointer-events`, and negative margins.
 * - Caps recursion depth and total node count against deeply nested card bombs.
 */

export interface SafeMediaResult {
  safeUrl: string;
  isExternal: boolean;
}

export interface SafeHtmlNode {
  kind: 'element';
  tag: string;
  attrs: Record<string, string | number | boolean>;
  style?: Record<string, string>;
  children: SafeHtmlAst[];
}

export interface SafeHtmlText {
  kind: 'text';
  text: string;
}

export type SafeHtmlAst = SafeHtmlNode | SafeHtmlText;

export interface DomLikeNode {
  nodeType: number; // 1 = ELEMENT, 3 = TEXT
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<DomLikeNode>;
  attributes?: ArrayLike<{ name: string; value: string }>;
  getAttribute?: (name: string) => string | null;
  hasAttribute?: (name: string) => boolean;
}

export const DROPPED_HTML_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'svg',
  'math',
  'form',
  'input',
  'textarea',
  'select',
  'button',
  'option',
  'optgroup',
  'meta',
  'link',
  'base',
  'noscript',
  'template',
  'title',
  'head',
  'audio',
  'canvas',
  'dialog',
  'portal',
  'fencedframe',
  'marquee',
  'map',
  'area',
]);

export const ALLOWED_HTML_TAGS = new Set([
  'div',
  'p',
  'br',
  'hr',
  'span',
  'center',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'pre',
  'code',
  'blockquote',
  'details',
  'summary',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'del',
  'ins',
  'mark',
  'small',
  'big',
  'sub',
  'sup',
  'font',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'dl',
  'dt',
  'dd',
  'section',
  'article',
  'header',
  'footer',
  'a',
  'img',
  'video',
  'source',
]);

const VOID_TAGS = new Set(['br', 'hr', 'img', 'source']);

const ALLOWED_DISPLAY_VALUES = new Set([
  'block',
  'inline',
  'inline-block',
  'flex',
  'inline-flex',
  'grid',
  'inline-grid',
  'table',
  'table-row',
  'table-cell',
  'none',
]);

const ALLOWED_STYLE_PROPS = new Map<string, string>([
  ['color', 'color'],
  ['background-color', 'backgroundColor'],
  ['background', 'background'],
  ['font-size', 'fontSize'],
  ['font-weight', 'fontWeight'],
  ['font-style', 'fontStyle'],
  ['font-family', 'fontFamily'],
  ['text-align', 'textAlign'],
  ['text-decoration', 'textDecoration'],
  ['text-transform', 'textTransform'],
  ['letter-spacing', 'letterSpacing'],
  ['line-height', 'lineHeight'],
  ['word-break', 'wordBreak'],
  ['overflow-wrap', 'overflowWrap'],
  ['white-space', 'whiteSpace'],
  ['border', 'border'],
  ['border-top', 'borderTop'],
  ['border-right', 'borderRight'],
  ['border-bottom', 'borderBottom'],
  ['border-left', 'borderLeft'],
  ['border-color', 'borderColor'],
  ['border-width', 'borderWidth'],
  ['border-style', 'borderStyle'],
  ['border-radius', 'borderRadius'],
  ['border-collapse', 'borderCollapse'],
  ['padding', 'padding'],
  ['padding-top', 'paddingTop'],
  ['padding-right', 'paddingRight'],
  ['padding-bottom', 'paddingBottom'],
  ['padding-left', 'paddingLeft'],
  ['margin', 'margin'],
  ['margin-top', 'marginTop'],
  ['margin-right', 'marginRight'],
  ['margin-bottom', 'marginBottom'],
  ['margin-left', 'marginLeft'],
  ['max-width', 'maxWidth'],
  ['min-width', 'minWidth'],
  ['width', 'width'],
  ['max-height', 'maxHeight'],
  ['height', 'height'],
  ['display', 'display'],
  ['flex', 'flex'],
  ['flex-direction', 'flexDirection'],
  ['flex-wrap', 'flexWrap'],
  ['flex-grow', 'flexGrow'],
  ['flex-shrink', 'flexShrink'],
  ['gap', 'gap'],
  ['row-gap', 'rowGap'],
  ['column-gap', 'columnGap'],
  ['justify-content', 'justifyContent'],
  ['align-items', 'alignItems'],
  ['align-self', 'alignSelf'],
  ['vertical-align', 'verticalAlign'],
  ['opacity', 'opacity'],
  ['box-shadow', 'boxShadow'],
  ['text-shadow', 'textShadow'],
  ['list-style-type', 'listStyleType'],
  ['overflow', 'overflow'],
  ['overflow-x', 'overflowX'],
  ['overflow-y', 'overflowY'],
]);

const FONT_SIZE_LEGACY_MAP: Record<string, string> = {
  '1': '0.63em',
  '2': '0.82em',
  '3': '1em',
  '4': '1.13em',
  '5': '1.5em',
  '6': '2em',
  '7': '2.5em',
};

const MAX_DEPTH = 40;
const MAX_NODES = 1500;

function stripControlAndWhitespace(raw: string): string {
  // Strip ASCII control characters and leading/trailing spaces to prevent scheme smuggling
  // like `java\tscript:` or ` \x01javascript:`.
  return raw.replace(/[\u0000-\u001F\u007F]+/g, '').trim();
}

/**
 * Strict sanitizer for clickable `<a href>` links:
 * allows only `http:`, `https:`, and single-slash relative `/...` paths.
 */
export function sanitizeLinkUrl(raw: string): string | null {
  const cleaned = stripControlAndWhitespace(
    String(raw || '').replace(/^['"<]+|['">]+$/g, '')
  );
  if (!cleaned) return null;
  if (cleaned.startsWith('#')) {
    return /^#[a-zA-Z0-9_-]{1,64}$/.test(cleaned) ? cleaned : null;
  }
  if (cleaned.startsWith('/') && !cleaned.startsWith('//') && !cleaned.startsWith('/\\')) {
    return cleaned;
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Strict sanitizer for embedded `<img>` / `<video>` media URLs:
 * allows `http:`, `https:`, relative `/...`, `blob:`, and raster `data:image/*;base64,` URIs.
 * Blocks `javascript:`, `vbscript:`, `data:text/html`, and `data:image/svg+xml`.
 */
export function sanitizeMediaUrl(raw: string): SafeMediaResult | null {
  const cleaned = stripControlAndWhitespace(
    String(raw || '').replace(/^['"<]+|['">]+$/g, '')
  );
  if (!cleaned) return null;
  if (cleaned.startsWith('/') && !cleaned.startsWith('//') && !cleaned.startsWith('/\\')) {
    return { safeUrl: cleaned, isExternal: false };
  }
  if (/^data:image\/(png|jpe?g|gif|webp|avif);base64,/i.test(cleaned)) {
    return { safeUrl: cleaned, isExternal: false };
  }
  if (/^blob:/i.test(cleaned)) {
    return { safeUrl: cleaned, isExternal: false };
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return { safeUrl: parsed.toString(), isExternal: true };
    }
  } catch {
    return null;
  }
  return null;
}

export function isVideoMediaUrl(url: string): boolean {
  return /\.(mp4|webm|mov|m4v|ogv)(?:[?#]|$)/i.test(url);
}

/**
 * Parses an untrusted CSS `style="..."` string property-by-property into a safe
 * camelCase React style map. Blocks `url()`, `expression()`, `behavior`, CSS escapes,
 * positioning/z-index overlays, and negative margins.
 */
export function sanitizeInlineStyle(rawStyle: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!rawStyle || rawStyle.length > 2000) return out;

  const decls = rawStyle.split(';');
  for (const decl of decls) {
    const colonIdx = decl.indexOf(':');
    if (colonIdx <= 0) continue;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const camel = ALLOWED_STYLE_PROPS.get(prop);
    if (!camel) continue;

    let val = stripControlAndWhitespace(decl.slice(colonIdx + 1));
    if (!val || val.length > 240) continue;
    // Iteratively strip CSS comments to prevent `url/*bypass*/(...)` obfuscation
    for (let i = 0; i < 8; i++) {
      const next = val.replace(/\/\*[\s\S]*?\*\//g, '');
      if (next === val) break;
      val = next;
    }
    val = stripControlAndWhitespace(val);
    if (!val || val.includes('/*') || val.includes('*/')) continue;
    // Block CSS escapes, external fetches, legacy script expressions, and rule breaks
    if (
      /[\\{}<>]/.test(val) ||
      /url\s*\(|src\s*\(|cross-fade\s*\(|image\s*\(|image-set\s*\(|calc\s*\(|expression\s*\(|behavior\s*:|@import|javascript:|vbscript:/i.test(
        val
      )
    ) {
      continue;
    }

    if (prop === 'display') {
      if (!ALLOWED_DISPLAY_VALUES.has(val.toLowerCase())) continue;
    } else if (prop.startsWith('margin')) {
      // Prevent negative margins (including -.5em) that pull content outside the notes box over app UI
      if (/(?:^|\s)-\s*(?:\d|\.\d)/.test(val)) continue;
    } else if (prop === 'font-size') {
      const unitMatch = /^(\d+(?:\.\d+)?)(px|r?em|pt|pc|cm|mm|in|%|v[wh]|vmin|vmax)$/i.exec(val);
      if (unitMatch) {
        const num = Number(unitMatch[1]);
        const unit = unitMatch[2].toLowerCase();
        if (!Number.isFinite(num)) continue;
        if (unit === 'px' && (num < 8 || num > 48)) continue;
        if ((unit === 'em' || unit === 'rem') && (num < 0.5 || num > 3)) continue;
        if (unit === 'pt' && (num < 6 || num > 36)) continue;
        if (unit === 'pc' && (num < 0.5 || num > 3)) continue;
        if (unit === 'cm' && (num < 0.2 || num > 1.3)) continue;
        if (unit === 'mm' && (num < 2 || num > 13)) continue;
        if (unit === 'in' && (num < 0.08 || num > 0.5)) continue;
        if (unit === '%' && (num < 50 || num > 300)) continue;
        if ((unit === 'vw' || unit === 'vh' || unit === 'vmin' || unit === 'vmax') && (num < 1 || num > 8)) {
          continue;
        }
      } else if (!/^(?:xx-small|x-small|small|medium|large|x-large|xx-large|smaller|larger)$/i.test(val)) {
        continue;
      }
    } else if (prop === 'width' || prop === 'max-width' || prop === 'min-width') {
      const pxMatch = /^(\d+(?:\.\d+)?)px$/i.exec(val);
      if (pxMatch && Number(pxMatch[1]) > 2000) continue;
      const vpMatch = /^(\d+(?:\.\d+)?)(vw|vh|vmin|vmax)$/i.exec(val);
      if (vpMatch && Number(vpMatch[1]) > 100) continue;
    } else if (prop === 'height' || prop === 'max-height') {
      const pxMatch = /^(\d+(?:\.\d+)?)px$/i.exec(val);
      if (pxMatch && Number(pxMatch[1]) > 1600) continue;
      const vpMatch = /^(\d+(?:\.\d+)?)(vw|vh|vmin|vmax)$/i.exec(val);
      if (vpMatch && Number(vpMatch[1]) > 100) continue;
    } else if (prop.startsWith('overflow')) {
      if (!/^(?:auto|hidden|clip|visible|scroll)(?:\s+(?:auto|hidden|clip|visible|scroll))?$/i.test(val)) {
        continue;
      }
    }

    out[camel] = val;
  }

  return out;
}

/**
 * Detects whether a Creator Note contains any allowlisted or dropped HTML tag
 * (ignoring prose like `<3` or `a < b`).
 */
export function containsSafeHtmlTags(input: string): boolean {
  if (!input || !input.includes('<')) return false;
  const tagRe = /<\/?\s*([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(input)) !== null) {
    const name = m[1].toLowerCase();
    if (ALLOWED_HTML_TAGS.has(name) || DROPPED_HTML_TAGS.has(name)) {
      return true;
    }
  }
  return false;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isSafeColorToken(raw: string): boolean {
  const v = raw.trim();
  return /^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]{2,24}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/.test(
    v
  );
}

/**
 * Pre-converts common Markdown syntax into HTML tags while leaving allowlisted HTML
 * tags and dropped HTML blocks intact for the strict DOMParser -> React AST walker.
 * Because output is ALWAYS parsed inertly via DOMParser and converted to React elements
 * (never emitted as innerHTML), this step cannot introduce XSS.
 */
export function preprocessMarkdownForSafeHtml(input: string): string {
  // Split out raw dropped blocks (<script>, <style>, <iframe>, <svg>, etc.) verbatim so
  // markdown transforms don't interfere with their boundaries before DOMParser drops them.
  const dropBlockRe =
    /(<(script|style|iframe|object|embed|svg|math|noscript|template|textarea|title|frameset|portal|fencedframe)\b[^>]*>[\s\S]*?<\/\2\s*>)/gi;
  const parts = input.split(dropBlockRe);
  const out: string[] = [];

  // Note: split with 2 capturing groups emits [text, fullMatch, tagName, text, ...]
  for (let i = 0; i < parts.length; i += 3) {
    const chunk = parts[i] ?? '';
    if (chunk) {
      out.push(convertMarkdownChunk(chunk));
    }
    if (i + 1 < parts.length && parts[i + 1]) {
      out.push(parts[i + 1]);
    }
  }
  return out.join('');
}

function convertMarkdownChunk(raw: string): string {
  // Preserve inline/fenced code verbatim and HTML-escape its contents
  const codeParts = raw.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return codeParts
    .map((segment, idx) => {
      if (idx % 2 === 1) {
        if (segment.startsWith('```') && segment.endsWith('```')) {
          const inner = segment.slice(3, -3).replace(/^[a-zA-Z0-9_-]*\n/, '');
          return `<pre><code>${escapeHtmlText(inner)}</code></pre>`;
        }
        return `<code>${escapeHtmlText(segment.slice(1, -1))}</code>`;
      }
      // Split out HTML tags so Markdown rules never touch attribute values (e.g. URLs with _)
      const tokens = segment.split(/(<\/?[a-zA-Z][a-zA-Z0-9]*(?:\s+[^<>]*)?\/?>)/g);
      return tokens
        .map((tok, tIdx) => {
          if (tIdx % 2 === 1) return tok;
          let s = tok;
          // Linked images [![alt](img)](link)
          s = s.replace(
            /\[!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
            (_m, alt: string, imgUrl: string, linkUrl: string) =>
              `<a href="${escapeHtmlAttr(linkUrl)}"><img src="${escapeHtmlAttr(imgUrl)}" alt="${escapeHtmlAttr(alt)}" /></a>`
          );
          // Markdown images ![alt](url)
          s = s.replace(
            /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
            (_m, alt: string, imgUrl: string) =>
              `<img src="${escapeHtmlAttr(imgUrl)}" alt="${escapeHtmlAttr(alt)}" />`
          );
          // Markdown links [label](url)
          s = s.replace(
            /\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
            (_m, label: string, url: string) =>
              `<a href="${escapeHtmlAttr(url)}">${escapeHtmlText(label)}</a>`
          );
          // Protect newly emitted HTML tags and bare http(s) URLs before bold/italic transforms
          const protectedParts = s.split(/(<\/?[a-zA-Z][a-zA-Z0-9]*(?:\s+[^<>]*)?\/?>|https?:\/\/[^\s<>]+)/g);
          s = protectedParts
            .map((part, pIdx) => {
              if (pIdx % 2 === 1) return part;
              let p = part;
              // Bold & italic (CommonMark-style non-whitespace flanking)
              p = p.replace(/\*\*(?!\s)([^*\n]*?[^\s*])\*\*/g, '<strong>$1</strong>');
              p = p.replace(/(^|[^*])\*(?!\s)([^*\n]*?[^\s*])\*(?!\*)/g, '$1<em>$2</em>');
              return p;
            })
            .join('');
          // Line-level headings, blockquotes, dividers, and bullets
          const lines = s.split('\n').map((line) => {
            const t = line.trim();
            if (/^---+$/.test(t)) return '<hr />';
            if (t.startsWith('### ')) return `<h4>${t.slice(4)}</h4>`;
            if (t.startsWith('## ')) return `<h3>${t.slice(3)}</h3>`;
            if (t.startsWith('# ')) return `<h2>${t.slice(2)}</h2>`;
            if (t.startsWith('> ')) return `<blockquote>${t.slice(2)}</blockquote>`;
            return line;
          });
          const isBlockLine = (line: string) =>
            /^(?:<h[1-6]>.*<\/h[1-6]>|<blockquote>.*<\/blockquote>|<hr \/>)$/i.test(line.trim());
          // Convert single newlines outside generated block tags into <br />
          let joined = '';
          for (let li = 0; li < lines.length; li += 1) {
            if (li > 0 && !isBlockLine(lines[li - 1]) && !isBlockLine(lines[li])) {
              joined += '<br />';
            }
            joined += lines[li];
          }
          return joined;
        })
        .join('');
    })
    .join('');
}

function getAttr(el: DomLikeNode, name: string): string {
  if (typeof el.getAttribute === 'function') {
    return (el.getAttribute(name) ?? '').trim();
  }
  const attrs = el.attributes;
  if (!attrs) return '';
  for (let i = 0; i < attrs.length; i++) {
    if (attrs[i].name.toLowerCase() === name.toLowerCase()) {
      return (attrs[i].value ?? '').trim();
    }
  }
  return '';
}

function hasAttr(el: DomLikeNode, name: string): boolean {
  if (typeof el.hasAttribute === 'function') return el.hasAttribute(name);
  const attrs = el.attributes;
  if (!attrs) return false;
  for (let i = 0; i < attrs.length; i++) {
    if (attrs[i].name.toLowerCase() === name.toLowerCase()) return true;
  }
  return false;
}

/**
 * Walks an inert DOM node tree and emits a strictly sanitized AST of allowlisted
 * elements, safe attributes, and property-filtered inline styles.
 */
export function sanitizeDomNodeTree(
  root: DomLikeNode,
  options?: { forbidExternalMedia?: boolean; scopedCssRules?: ScopedHudCssRule[] }
): SafeHtmlAst[] {
  const forbidExternalMedia = Boolean(options?.forbidExternalMedia);
  const scopedCssRules = options?.scopedCssRules;
  let nodeCount = 0;

  const walkChildren = (parent: DomLikeNode, depth: number): SafeHtmlAst[] => {
    if (depth > MAX_DEPTH) return [];
    const out: SafeHtmlAst[] = [];
    const children = parent.childNodes;
    for (let i = 0; i < children.length; i++) {
      if (nodeCount >= MAX_NODES) break;
      const converted = walkNode(children[i], depth);
      if (!converted) continue;
      if (Array.isArray(converted)) {
        out.push(...converted);
      } else {
        out.push(converted);
      }
    }
    return out;
  };

  const walkNode = (node: DomLikeNode, depth: number): SafeHtmlAst | SafeHtmlAst[] | null => {
    if (nodeCount >= MAX_NODES || depth > MAX_DEPTH) return null;
    nodeCount += 1;

    if (node.nodeType === 3) {
      const text = node.textContent ?? '';
      return text ? { kind: 'text', text } : null;
    }
    if (node.nodeType !== 1) return null;

    const rawTag = node.nodeName.toLowerCase();
    if (DROPPED_HTML_TAGS.has(rawTag)) {
      return null;
    }
    if (!ALLOWED_HTML_TAGS.has(rawTag)) {
      // Unwrap unknown benign tags to keep readable text without showing raw HTML
      return walkChildren(node, depth + 1);
    }

    const baseStyle = sanitizeInlineStyle(getAttr(node, 'style'));
    const attrs: Record<string, string | number | boolean> = {};
    let tag = rawTag;

    // Normalize deprecated formatting tags cleanly for React
    if (rawTag === 'center') {
      tag = 'div';
      baseStyle.textAlign = 'center';
    } else if (rawTag === 'font') {
      tag = 'span';
      const color = getAttr(node, 'color');
      if (color && isSafeColorToken(color)) baseStyle.color = color;
      const size = getAttr(node, 'size');
      if (size && FONT_SIZE_LEGACY_MAP[size]) baseStyle.fontSize = FONT_SIZE_LEGACY_MAP[size];
    } else if (rawTag === 'big') {
      tag = 'span';
      baseStyle.fontSize = '1.15em';
    } else if (rawTag === 'a') {
      const safeHref = sanitizeLinkUrl(getAttr(node, 'href'));
      if (!safeHref) {
        return walkChildren(node, depth + 1);
      }
      attrs.href = safeHref;
      if (!safeHref.startsWith('#')) {
        attrs.target = '_blank';
        attrs.rel = 'noopener noreferrer';
      }
    } else if (rawTag === 'img') {
      const rawSrc = getAttr(node, 'src');
      const alt = getAttr(node, 'alt');
      const sanitized = sanitizeMediaUrl(rawSrc);
      if (!sanitized) return null;
      if (forbidExternalMedia && sanitized.isExternal) {
        return {
          kind: 'element',
          tag: 'span',
          attrs: { 'data-testid': 'blocked-external-media' },
          children: [
            {
              kind: 'text',
              text: `External media blocked${alt ? ` (${alt})` : ''}`,
            },
          ],
        };
      }
      attrs.src = sanitized.safeUrl;
      attrs.alt = alt || 'Embedded media';
      attrs.loading = 'lazy';
      attrs.referrerPolicy = 'no-referrer';
    } else if (rawTag === 'video') {
      let rawSrc = getAttr(node, 'src');
      if (!rawSrc) {
        for (let i = 0; i < node.childNodes.length; i++) {
          const child = node.childNodes[i];
          if (child.nodeType === 1 && child.nodeName.toLowerCase() === 'source') {
            const s = getAttr(child, 'src');
            if (s) {
              rawSrc = s;
              break;
            }
          }
        }
      }
      const sanitized = sanitizeMediaUrl(rawSrc);
      if (!sanitized) return null;
      if (forbidExternalMedia && sanitized.isExternal) {
        return {
          kind: 'element',
          tag: 'span',
          attrs: { 'data-testid': 'blocked-external-media' },
          children: [{ kind: 'text', text: 'External media blocked' }],
        };
      }
      attrs.src = sanitized.safeUrl;
      attrs.controls = true;
      attrs.muted = true;
      attrs.playsInline = true;
      attrs.loop = hasAttr(node, 'loop');
      attrs.referrerPolicy = 'no-referrer';
    } else if (rawTag === 'source') {
      // Handled by parent <video>
      return null;
    } else if (rawTag === 'details') {
      if (hasAttr(node, 'open')) attrs.open = true;
    } else if (rawTag === 'th' || rawTag === 'td') {
      const colspan = Number(getAttr(node, 'colspan'));
      const rowspan = Number(getAttr(node, 'rowspan'));
      if (Number.isInteger(colspan) && colspan >= 1 && colspan <= 12) {
        attrs.colSpan = colspan;
      }
      if (Number.isInteger(rowspan) && rowspan >= 1 && rowspan <= 12) {
        attrs.rowSpan = rowspan;
      }
    }

    const alignAttr = getAttr(node, 'align').toLowerCase();
    if (
      (alignAttr === 'left' || alignAttr === 'center' || alignAttr === 'right' || alignAttr === 'justify') &&
      !baseStyle.textAlign
    ) {
      baseStyle.textAlign = alignAttr;
    }

    let finalStyle = baseStyle;
    if (scopedCssRules && scopedCssRules.length > 0) {
      const computed: Record<string, string> = {};
      let hasComputed = false;
      for (const rule of scopedCssRules) {
        if (rule.selectors.some((sel) => matchesSimpleSelector(node, sel))) {
          Object.assign(computed, rule.style);
          hasComputed = true;
        }
      }
      if (hasComputed) {
        // Inline style attribute preserves precedence over stylesheet rules
        finalStyle = { ...computed, ...baseStyle };
      }
    }

    const children = VOID_TAGS.has(tag) ? [] : walkChildren(node, depth + 1);
    return {
      kind: 'element',
      tag,
      attrs,
      ...(Object.keys(finalStyle).length > 0 ? { style: finalStyle } : {}),
      children,
    };
  };

  return walkChildren(root, 0);
}

/**
 * Parses mixed Markdown + HTML content using the browser's inert `DOMParser`
 * and returns a sanitized AST ready for pure React rendering.
 */
export function parseCreatorNotesHtml(
  input: string,
  options?: { forbidExternalMedia?: boolean }
): SafeHtmlAst[] {
  if (!input.trim() || typeof DOMParser === 'undefined') return [];
  const bounded = input.length > 100_000 ? input.slice(0, 100_000) : input;
  const prepared = preprocessMarkdownForSafeHtml(bounded);
  const doc = new DOMParser().parseFromString(prepared, 'text/html');
  return sanitizeDomNodeTree(doc.body as unknown as DomLikeNode, options);
}

export interface CreatorNotesPreview {
  text: string;
  thumbnailUrl: string | null;
}

function collectPreviewFromAst(
  nodes: SafeHtmlAst[],
  textParts: string[],
  state: { thumbnailUrl: string | null }
): void {
  for (const node of nodes) {
    if (node.kind === 'text') {
      if (node.text.trim()) textParts.push(node.text.trim());
      continue;
    }
    if (node.attrs['data-testid'] === 'blocked-external-media') {
      continue;
    }
    if (node.tag === 'img' && !state.thumbnailUrl && typeof node.attrs.src === 'string') {
      state.thumbnailUrl = node.attrs.src;
      continue;
    }
    collectPreviewFromAst(node.children, textParts, state);
  }
}

/**
 * Extracts a compact, safe text snippet and the first permitted inline image URL
 * from Creator's Notes for gallery cards. Strictly honors `forbidExternalMedia`.
 */
export function extractCreatorNotesPreview(
  input: string,
  options?: { forbidExternalMedia?: boolean; maxLength?: number }
): CreatorNotesPreview {
  const raw = String(input || '').trim();
  if (!raw) return { text: '', thumbnailUrl: null };
  const maxLen = options?.maxLength ?? 180;

  if (typeof DOMParser !== 'undefined') {
    const ast = parseCreatorNotesHtml(raw, { forbidExternalMedia: options?.forbidExternalMedia });
    const parts: string[] = [];
    const state: { thumbnailUrl: string | null } = { thumbnailUrl: null };
    collectPreviewFromAst(ast, parts, state);
    const merged = parts.join(' ').replace(/\s+/g, ' ').trim();
    return {
      text: merged.length > maxLen ? `${merged.slice(0, maxLen).trimEnd()}…` : merged,
      thumbnailUrl: state.thumbnailUrl,
    };
  }

  // Non-DOM fallback (e.g. Node unit tests): extract first markdown/HTML img src safely
  let thumbnailUrl: string | null = null;
  const imgMatch =
    raw.match(/!\[[^\]]*\]\(\s*([^)\s]+)[^)]*\)/i) ||
    raw.match(/<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const candidate = imgMatch?.[1] || imgMatch?.[2] || imgMatch?.[3] || '';
  if (candidate) {
    const safe = sanitizeMediaUrl(candidate);
    if (safe && (!options?.forbidExternalMedia || !safe.isExternal)) {
      thumbnailUrl = safe.safeUrl;
    }
  }
  const plain = raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    text: plain.length > maxLen ? `${plain.slice(0, maxLen).trimEnd()}…` : plain,
    thumbnailUrl,
  };
}

// ---------------------------------------------------------------------------
// Scoped Variable-Bound RPG / Status HUD Block Renderer (Zero <style> Injection)
// ---------------------------------------------------------------------------

export interface ScopedHudCssRule {
  selectors: string[];
  style: Record<string, string>;
}

const MAX_HUD_CSS_RULES = 64;
const MAX_HUD_VARS = 200;

/**
 * Safely interpolates `{{getvar::key}}` and `{{var::key}}` inside a HUD block.
 * Substituted values are HTML-escaped so variable values can never inject markup.
 */
export function interpolateHudVariables(
  input: string,
  variables?: Record<string, string>
): string {
  if (!input || !variables) return input;
  const entries = Object.keys(variables);
  if (entries.length === 0) return input;
  return input.replace(/\{\{(?:getvar|var)::([a-zA-Z0-9_.-]{1,64})\}\}/g, (_m, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(variables, key)) return '';
    return escapeHtmlText(String(variables[key] ?? '')).slice(0, 400);
  });
}

/**
 * Parses simple CSS rules (`tag`, `.class`, `#id`, comma-separated) from `<style>` blocks
 * inside a HUD card through `sanitizeInlineStyle`. Blocks `@import`, `@media`, `url()`,
 * `expression()`, fixed/sticky positioning, z-index, negative margins, and escape sequences.
 */
export function parseScopedHudCss(cssText: string): ScopedHudCssRule[] {
  if (!cssText || cssText.length > 16_000) return [];
  // Strip CSS comments safely in a bounded loop to block nested comment obfuscation
  let stripped = cssText;
  for (let i = 0; i < 8; i++) {
    const next = stripped.replace(/\/\*[\s\S]*?\*\//g, '');
    if (next === stripped) break;
    stripped = next;
  }
  if (stripped.includes('/*') || stripped.includes('*/')) return [];
  const rules: ScopedHudCssRule[] = [];
  const ruleRe = /([^{}@;]+)\{([^{}]+)\}/g;
  let m: RegExpExecArray | null;
  while ((m = ruleRe.exec(stripped)) !== null && rules.length < MAX_HUD_CSS_RULES) {
    const rawSelectors = m[1].split(',');
    const selectors: string[] = [];
    for (const s of rawSelectors) {
      const clean = s.trim().toLowerCase();
      // Allow only simple single selectors: element, .class, or #id (plus optional tag.class)
      if (/^(?:[a-z][a-z0-9]{0,15})?(?:\.[a-z0-9_-]{1,48}|#[a-z0-9_-]{1,48})?$/.test(clean) && clean.length > 0) {
        selectors.push(clean);
      }
    }
    if (selectors.length === 0) continue;
    const style = sanitizeInlineStyle(m[2]);
    if (Object.keys(style).length === 0) continue;
    rules.push({ selectors, style });
  }
  return rules;
}

function matchesSimpleSelector(el: DomLikeNode, selector: string): boolean {
  const tag = el.nodeName.toLowerCase();
  const idAttr = getAttr(el, 'id').toLowerCase();
  const classAttr = getAttr(el, 'class').toLowerCase();
  const classes = classAttr ? classAttr.split(/\s+/).filter(Boolean) : [];

  const hashIdx = selector.indexOf('#');
  const dotIdx = selector.indexOf('.');
  let reqTag = selector;
  let reqId = '';
  let reqClass = '';
  if (hashIdx >= 0) {
    reqTag = selector.slice(0, hashIdx);
    reqId = selector.slice(hashIdx + 1);
  } else if (dotIdx >= 0) {
    reqTag = selector.slice(0, dotIdx);
    reqClass = selector.slice(dotIdx + 1);
  }
  if (reqTag && reqTag !== tag) return false;
  if (reqId && reqId !== idAttr) return false;
  if (reqClass && !classes.includes(reqClass)) return false;
  return true;
}

/**
 * Parses a fenced `hud` / `status` block containing optional `<style>` rules and HTML
 * with `{{getvar::key}}` placeholders into a strictly sanitized React AST.
 */
export function parseScopedHudBlock(
  rawBlock: string,
  options?: { variables?: Record<string, string>; forbidExternalMedia?: boolean }
): { ast: SafeHtmlAst[]; rulesCount: number } {
  if (!rawBlock.trim() || typeof DOMParser === 'undefined') {
    return { ast: [], rulesCount: 0 };
  }
  const bounded = rawBlock.length > 32_000 ? rawBlock.slice(0, 32_000) : rawBlock;
  const styleChunks: string[] = [];
  const withoutStyles = bounded.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_m, css: string) => {
    styleChunks.push(css);
    return '';
  });
  const rules = parseScopedHudCss(styleChunks.join('\n'));

  // Cap variable dictionary safely before interpolation
  let safeVars: Record<string, string> | undefined;
  if (options?.variables) {
    safeVars = {};
    const keys = Object.keys(options.variables).slice(0, MAX_HUD_VARS);
    for (const k of keys) safeVars[k] = options.variables[k];
  }
  const interpolated = interpolateHudVariables(withoutStyles, safeVars);
  const doc = new DOMParser().parseFromString(interpolated, 'text/html');
  const body = doc.body as unknown as DomLikeNode;
  const ast = sanitizeDomNodeTree(body, {
    forbidExternalMedia: options?.forbidExternalMedia,
    scopedCssRules: rules,
  });
  return { ast, rulesCount: rules.length };
}

