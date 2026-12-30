import type { CustomFontEntry } from '../types/sable';

export interface BuiltInFontOption {
  id: string;
  label: string;
  family: string;
  note: string;
  group?: 'core' | 'more';
}

export const BUILTIN_FONTS: BuiltInFontOption[] = [
  // Core (shown upfront)
  { id: 'system-ui', label: 'System UI', family: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', note: 'Native OS speed', group: 'core' },
  { id: 'open-sans', label: 'Open Sans', family: '"Open Sans", system-ui, sans-serif', note: 'Neutral prose', group: 'core' },
  { id: 'dm-sans', label: 'DM Sans', family: '"DM Sans", system-ui, sans-serif', note: 'Modern Studio', group: 'core' },
  { id: 'lexend', label: 'Lexend', family: '"Lexend", system-ui, sans-serif', note: 'Easy reading', group: 'core' },
  { id: 'fraunces', label: 'Fraunces', family: '"Fraunces", Georgia, serif', note: 'Editorial serif', group: 'core' },
  { id: 'jetbrains-mono', label: 'JetBrains Mono', family: '"JetBrains Mono", ui-monospace, monospace', note: 'Crisp mono', group: 'core' },
  // More (expandable drawer — zero extra network fetches when offline/blocked)
  { id: 'helvetica', label: 'Helvetica Neue', family: '"Helvetica Neue", Helvetica, Arial, sans-serif', note: 'Crisp neutral sans', group: 'more' },
  { id: 'arial', label: 'Arial', family: 'Arial, Helvetica, sans-serif', note: 'Classic sans', group: 'more' },
  { id: 'calibri', label: 'Calibri', family: 'Calibri, Candara, "Segoe UI", sans-serif', note: 'Soft humanist', group: 'more' },
  { id: 'segoe-ui', label: 'Segoe UI', family: '"Segoe UI", Tahoma, Geneva, sans-serif', note: 'Desktop crisp', group: 'more' },
  { id: 'verdana', label: 'Verdana', family: 'Verdana, Geneva, sans-serif', note: 'Wide legible', group: 'more' },
  { id: 'georgia', label: 'Georgia', family: 'Georgia, "Times New Roman", serif', note: 'Warm novel', group: 'more' },
  { id: 'palatino', label: 'Palatino', family: '"Palatino Linotype", "Book Antiqua", Palatino, serif', note: 'Classic book', group: 'more' },
  { id: 'garamond', label: 'Garamond', family: '"EB Garamond", Garamond, Georgia, serif', note: 'Literary serif', group: 'more' },
  { id: 'baskerville', label: 'Baskerville', family: 'Baskerville, "Baskerville Old Face", Georgia, serif', note: 'High contrast', group: 'more' },
  { id: 'charter', label: 'Charter', family: 'Charter, "Bitstream Charter", Georgia, serif', note: 'Reader classic', group: 'more' },
  { id: 'bookerly', label: 'Bookerly', family: 'Bookerly, Georgia, serif', note: 'E-reader comfort', group: 'more' },
  { id: 'trebuchet', label: 'Trebuchet MS', family: '"Trebuchet MS", "Segoe UI", sans-serif', note: 'Friendly sans', group: 'more' },
  { id: 'ui-monospace', label: 'SF / System Mono', family: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', note: 'Terminal mono', group: 'more' },
  { id: 'courier', label: 'Courier New', family: '"Courier New", Courier, monospace', note: 'Typewriter', group: 'more' },
];

export const ASSET_REF_PREFIX = 'idb-asset://';

const SAFE_FONT_DATA_URL_RE =
  /^data:(?:font\/(?:ttf|otf|woff|woff2)|application\/(?:font-woff2?|x-font-ttf|x-font-opentype|vnd\.ms-fontobject));base64,[A-Za-z0-9+/=]+$/i;

const SAFE_ASSET_REF_RE = /^idb-asset:\/\/[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function sanitizeFontFamilyName(raw: string): string {
  return String(raw || '')
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .trim()
    .slice(0, 64);
}

export function isValidFontDataUrl(url: string): boolean {
  return SAFE_FONT_DATA_URL_RE.test(String(url || '').trim());
}

export function isValidFontAssetRef(url: string): boolean {
  const cleaned = String(url || '').trim();
  return SAFE_ASSET_REF_RE.test(cleaned) && !cleaned.includes('..');
}

export function isValidFontRef(url: string): boolean {
  return isValidFontDataUrl(url) || isValidFontAssetRef(url);
}

export function resolveFontFamily(fontId: string, customFonts: CustomFontEntry[] = []): string {
  const builtIn = BUILTIN_FONTS.find((f) => f.id === fontId);
  if (builtIn) return builtIn.family;
  const custom = customFonts.find((f) => f.id === fontId);
  if (custom) {
    const safeName = sanitizeFontFamilyName(custom.familyName);
    if (safeName) return `"${safeName}", system-ui, sans-serif`;
  }
  return BUILTIN_FONTS[0].family;
}

export function buildCustomFontsCss(
  customFonts: CustomFontEntry[] = [],
  resolveAssetUrl?: (assetRef: string) => string | undefined
): string {
  const blocks: string[] = [];
  for (const font of customFonts) {
    const family = sanitizeFontFamilyName(font.familyName);
    const rawRef = String(font.dataUrl || '').trim();
    if (!family || !isValidFontRef(rawRef)) continue;
    let url = rawRef;
    if (isValidFontAssetRef(rawRef)) {
      const resolved = resolveAssetUrl?.(rawRef);
      if (!resolved || !/^(?:blob:|data:)/i.test(resolved)) continue;
      url = resolved;
    }
    const formatHint =
      font.format === 'woff2'
        ? 'woff2'
        : font.format === 'woff'
          ? 'woff'
          : font.format === 'otf'
            ? 'opentype'
            : 'truetype';
    blocks.push(
      `@font-face { font-family: "${family}"; src: url("${url}") format("${formatHint}"); font-display: swap; }`
    );
  }
  return blocks.join('\n');
}

export function detectFontFormat(filename: string): CustomFontEntry['format'] {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.woff2')) return 'woff2';
  if (lower.endsWith('.woff')) return 'woff';
  if (lower.endsWith('.otf')) return 'otf';
  return 'ttf';
}
