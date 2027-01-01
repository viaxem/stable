function stripCssComments(css: string): string {
  if (!css.includes('/*')) return css;
  let out = css;
  let prev: string;
  do {
    prev = out;
    out = out.replace(/\/\*[\s\S]*?\*\//g, '');
  } while (out !== prev);
  return out;
}

function isCssNewline(ch: string): boolean {
  return ch === '\n' || ch === '\r' || ch === '\f';
}

function advanceCssStringEscape(src: string, idx: number): number {
  if (idx + 1 >= src.length) return 1;
  if (src[idx + 1] === '\r' && idx + 2 < src.length && src[idx + 2] === '\n') {
    return 3;
  }
  return 2;
}

function decodeCssEscapes(css: string): string {
  const withoutComments = stripCssComments(css);
  if (!withoutComments.includes('\\')) return withoutComments;
  const escRe = /\\(?:([0-9a-fA-F]{1,6})[\t \r\n\f]?|(?:\r\n|[\n\r\f])|([^\n\r\f]))/y;
  let out = '';
  let lastFlushed = 0;
  let quote: string | null = null;
  let i = 0;
  let decodedAny = false;

  while (i < withoutComments.length) {
    const ch = withoutComments[i];
    if (ch === '\\') {
      escRe.lastIndex = i;
      const m = escRe.exec(withoutComments);
      if (m) {
        decodedAny = true;
        if (i > lastFlushed) out += withoutComments.slice(lastFlushed, i);
        const hex = m[1];
        const escapedChar = m[2];
        let decoded = '';
        if (hex) {
          const code = parseInt(hex, 16);
          decoded =
            Number.isFinite(code) && code > 0 && code <= 0x10ffff
              ? String.fromCodePoint(code)
              : '\uFFFD';
        } else {
          decoded = escapedChar ?? '';
        }
        // Keep quote parity intact inside string tokens so escapes like \22 cannot desync scanners.
        if (quote && (decoded === '"' || decoded === "'" || decoded === '\\')) {
          out += `\\${decoded}`;
        } else if (quote && isCssNewline(decoded)) {
          out += ' ';
        } else {
          out += decoded;
        }
        i = escRe.lastIndex;
        lastFlushed = i;
        continue;
      }
    }
    if (quote) {
      if (isCssNewline(ch) || ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    }
    i += 1;
  }

  if (!decodedAny) return withoutComments;
  if (lastFlushed < withoutComments.length) out += withoutComments.slice(lastFlushed);
  return out.includes('/*') ? stripCssComments(out) : out;
}

export function stripStyleBreakout(css: string): string {
  const input = String(css || '');
  if (!/<\/?\s*style/i.test(input)) return input;
  let out = input;
  let prev: string;
  do {
    prev = out;
    out = out.replace(/<\/?\s*style\b[^>]*>?/gi, '').replace(/<\/style/gi, '');
  } while (out !== prev);
  return out;
}

function findBalancedCloseParen(src: string, openParenIdx: number): number {
  let depth = 1;
  let quote: string | null = null;
  for (let i = openParenIdx + 1; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\' && i + 1 < src.length) {
        i += advanceCssStringEscape(src, i) - 1;
        continue;
      }
      if (isCssNewline(ch) || ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findBalancedCloseBrace(src: string, openBraceIdx: number): number {
  let depth = 1;
  let quote: string | null = null;
  for (let i = openBraceIdx + 1; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\' && i + 1 < src.length) {
        i += advanceCssStringEscape(src, i) - 1;
        continue;
      }
      if (isCssNewline(ch) || ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function isAllowedCssUrlValue(rawInner: string): boolean {
  let cleaned = rawInner.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned) return false;
  if (/^#[a-zA-Z0-9_:-]+$/.test(cleaned)) return true;
  if (/^\/(?![/\\])[^\s"'<>()\\]*$/.test(cleaned)) {
    return !/^\/api(?:\/|$|\?|#)/i.test(cleaned);
  }

  const compact = cleaned.replace(/\s+/g, '');
  if (
    /^data:image\/(?:png|jpe?g|webp|gif|avif)[;,]/i.test(compact) ||
    /^data:(?:font\/(?:woff2?|ttf|otf|sfnt)|application\/(?:font-woff2?|font-ttf|font-sfnt|x-font-woff|x-font-ttf|vnd\.ms-fontobject))[;,]/i.test(
      compact
    )
  ) {
    return true;
  }
  return false;
}

const CSS_URL_FAST_RE = /(?:url|src)\s*\(/i;
const CSS_IMAGE_SET_FAST_RE = /(?:image-set|cross-fade|image)\s*\(/i;
const CSS_IMPORT_FAST_RE = /@import\b/i;
const CSS_FONT_FACE_FAST_RE = /@font-face\s*\{/i;

function sanitizeCssUrlCalls(css: string): { text: string; blockedCount: number } {
  if (!CSS_URL_FAST_RE.test(css)) return { text: css, blockedCount: 0 };
  let out = '';
  let lastFlushed = 0;
  let i = 0;
  let quote: string | null = null;
  let blockedCount = 0;
  const re = /(?:url|src)\s*\(/iy;

  while (i < css.length) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\' && i + 1 < css.length) {
        i += advanceCssStringEscape(css, i);
        continue;
      }
      if (isCssNewline(ch) || ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i += 1;
      continue;
    }

    if ((ch === 'u' || ch === 'U' || ch === 's' || ch === 'S') && (i === 0 || !/[a-zA-Z0-9_-]/.test(css[i - 1]))) {
      re.lastIndex = i;
      const m = re.exec(css);
      if (m) {
        const openIdx = i + m[0].length - 1;
        const closeIdx = findBalancedCloseParen(css, openIdx);
        if (closeIdx === -1) {
          blockedCount += 1;
          out += css.slice(lastFlushed, i) + 'none';
          lastFlushed = css.length;
          break;
        }
        const inner = css.slice(openIdx + 1, closeIdx);
        if (!isAllowedCssUrlValue(inner)) {
          blockedCount += 1;
          out += css.slice(lastFlushed, i) + 'none';
          lastFlushed = closeIdx + 1;
        }
        i = closeIdx + 1;
        continue;
      }
    }

    i += 1;
  }

  if (lastFlushed === 0) return { text: css, blockedCount };
  if (lastFlushed < css.length) out += css.slice(lastFlushed);
  return { text: out, blockedCount };
}

function hasUnsafeBareStringInImageSet(inner: string): boolean {
  if (/\bvar\s*\(/i.test(inner)) return true;
  const re = /(["'])((?:\\.|(?!\1)[^\\])*)\1/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(inner)) !== null) {
    const before = inner.slice(0, m.index).trimEnd();
    if (/type\s*\($/i.test(before)) {
      continue;
    }
    if (!isAllowedCssUrlValue(m[0])) {
      return true;
    }
  }
  return false;
}

function sanitizeCssImageSetCalls(css: string): string {
  if (!CSS_IMAGE_SET_FAST_RE.test(css)) return css;
  let out = '';
  let lastFlushed = 0;
  let i = 0;
  let quote: string | null = null;
  const re = /(?:(?:(?:-webkit-|-moz-)?(?:image-set|cross-fade)|image)\s*\()/iy;

  while (i < css.length) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\' && i + 1 < css.length) {
        i += advanceCssStringEscape(css, i);
        continue;
      }
      if (isCssNewline(ch) || ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i += 1;
      continue;
    }

    if (
      (i === 0 || !/[a-zA-Z0-9_-]/.test(css[i - 1])) &&
      (ch === '-' || ch === 'i' || ch === 'I' || ch === 'c' || ch === 'C')
    ) {
      re.lastIndex = i;
      const m = re.exec(css);
      if (m) {
        const openIdx = i + m[0].length - 1;
        const closeIdx = findBalancedCloseParen(css, openIdx);
        if (closeIdx === -1) {
          out += css.slice(lastFlushed, i) + 'none';
          lastFlushed = css.length;
          break;
        }
        const inner = css.slice(openIdx + 1, closeIdx);
        const urlSan = sanitizeCssUrlCalls(inner);
        if (urlSan.blockedCount > 0 || hasUnsafeBareStringInImageSet(urlSan.text)) {
          out += css.slice(lastFlushed, i) + 'none';
          lastFlushed = closeIdx + 1;
        } else if (urlSan.text !== inner) {
          out += `${css.slice(lastFlushed, openIdx + 1)}${urlSan.text})`;
          lastFlushed = closeIdx + 1;
        }
        i = closeIdx + 1;
        continue;
      }
    }

    i += 1;
  }

  if (lastFlushed === 0) return css;
  if (lastFlushed < css.length) out += css.slice(lastFlushed);
  return out;
}

function stripCssAtImports(css: string): string {
  if (!css.includes('@') || !CSS_IMPORT_FAST_RE.test(css)) return css;
  let out = '';
  let lastFlushed = 0;
  let i = 0;
  let quote: string | null = null;
  while (i < css.length) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\' && i + 1 < css.length) {
        i += advanceCssStringEscape(css, i);
        continue;
      }
      if (isCssNewline(ch) || ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === '@' && /^@import\b/i.test(css.slice(i, i + 16))) {
      let j = i + 7;
      let innerQuote: string | null = null;
      let parenDepth = 0;
      let sawTarget = false;
      while (j < css.length) {
        const c = css[j];
        if (innerQuote) {
          sawTarget = true;
          if (c === '\\' && j + 1 < css.length) {
            j += advanceCssStringEscape(css, j);
            continue;
          }
          if (isCssNewline(c) || c === innerQuote) {
            innerQuote = null;
            if (isCssNewline(c) && parenDepth === 0) break;
          }
          j += 1;
          continue;
        }
        if (c === '"' || c === "'") {
          sawTarget = true;
          innerQuote = c;
        } else if (c === '(') {
          sawTarget = true;
          parenDepth += 1;
        } else if (c === ')') {
          if (parenDepth > 0) parenDepth -= 1;
        } else if (parenDepth === 0 && c === ';') {
          j += 1;
          break;
        } else if (parenDepth === 0 && (c === '\n' || c === '\r')) {
          if (sawTarget) {
            // Stop at newline only once we've seen the @import target (unless semicolon follows on next non-ws char)
            let k = j + 1;
            while (k < css.length && (css[k] === ' ' || css[k] === '\t' || css[k] === '\r' || css[k] === '\n')) {
              k += 1;
            }
            if (css[k] === ';') {
              j = k + 1;
            }
            break;
          }
        } else if (!/\s/.test(c)) {
          sawTarget = true;
        }
        j += 1;
      }
      out += css.slice(lastFlushed, i) + '/* external @import blocked */';
      i = j;
      lastFlushed = i;
      continue;
    }
    i += 1;
  }
  if (lastFlushed === 0) return css;
  if (lastFlushed < css.length) out += css.slice(lastFlushed);
  return out;
}

function stripUnsafeFontFaceBlocks(css: string): string {
  if (!css.includes('@') || !CSS_FONT_FACE_FAST_RE.test(css)) return css;
  let out = '';
  let lastFlushed = 0;
  let i = 0;
  let quote: string | null = null;
  while (i < css.length) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\' && i + 1 < css.length) {
        i += advanceCssStringEscape(css, i);
        continue;
      }
      if (isCssNewline(ch) || ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === '@') {
      const m = /^@font-face\s*\{/i.exec(css.slice(i, i + 32));
      if (m) {
        const openBrace = i + m[0].length - 1;
        const closeBrace = findBalancedCloseBrace(css, openBrace);
        if (closeBrace === -1) {
          out += css.slice(lastFlushed, i) + '/* external @font-face blocked */';
          lastFlushed = css.length;
          break;
        }
        const body = css.slice(openBrace + 1, closeBrace);
        const sanitized = sanitizeCssUrlCalls(body);
        if (sanitized.blockedCount > 0) {
          out += css.slice(lastFlushed, i) + '/* external @font-face blocked */';
          lastFlushed = closeBrace + 1;
        }
        i = closeBrace + 1;
        continue;
      }
    }
    i += 1;
  }
  if (lastFlushed === 0) return css;
  if (lastFlushed < css.length) out += css.slice(lastFlushed);
  return out;
}

const MAX_CSS_PRIVACY_CACHE = 64;
const MAX_CSS_PRIVACY_CACHE_LEN = 512_000;
const cssPrivacyCache = new Map<string, string>();

export function sanitizeCustomCssForPrivacy(css: string, forbidExternalMedia: boolean): string {
  const input = String(css || '');
  const canCache = input.length <= MAX_CSS_PRIVACY_CACHE_LEN;
  const cacheKey = canCache ? `${forbidExternalMedia ? '1' : '0'}:${input}` : '';
  if (canCache) {
    const cached = cssPrivacyCache.get(cacheKey);
    if (cached !== undefined) {
      cssPrivacyCache.delete(cacheKey);
      cssPrivacyCache.set(cacheKey, cached);
      return cached;
    }
  }

  const safeStyleTag = stripStyleBreakout(input);
  let result: string;
  if (!forbidExternalMedia) {
    result = safeStyleTag;
  } else {
    const decoded = decodeCssEscapes(safeStyleTag);
    const withoutImports = stripCssAtImports(decoded);
    const withoutUnsafeFontFaces = stripUnsafeFontFaceBlocks(withoutImports);
    const withoutUnsafeImageSets = sanitizeCssImageSetCalls(withoutUnsafeFontFaces);
    const withoutUnsafeUrls = sanitizeCssUrlCalls(withoutUnsafeImageSets).text;
    result = stripStyleBreakout(withoutUnsafeUrls);
  }

  if (canCache) {
    if (cssPrivacyCache.size >= MAX_CSS_PRIVACY_CACHE) {
      const oldest = cssPrivacyCache.keys().next().value;
      if (oldest !== undefined) cssPrivacyCache.delete(oldest);
    }
    cssPrivacyCache.set(cacheKey, result);
  }
  return result;
}

