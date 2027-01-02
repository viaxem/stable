/**
 * Core data models, visual CSS token syncing, diffing, and safe widget block
 * compilation for The Forge customization studio.
 *
 * Security invariants:
 * - Zero `eval` / `new Function` / raw HTML string injection.
 * - Prototype-key stripping on all imported/persisted widget data.
 * - All widget markup/CSS passes through Stable's existing `safeHtml` AST
 *   pipeline when rendered in Virtual Stable or live chat/HUD surfaces.
 */

import { isUnsafeObjectKey } from './coreUtils';
import { stripStyleBreakout } from '../services/storage/cssPrivacy';
import type { TackRoomHudTone, TackRoomModuleManifest } from './tackRoom';

export type ForgeWindowId = 'preview' | 'style' | 'widgets' | 'blueprints';
export type ForgeLayoutMode = 'split' | 'preview-focus' | 'widget-forge' | 'custom';
export type ForgeWidgetMountSlot = 'hud-bar' | 'message-card' | 'composer-strip';
export type ForgeWidgetBlockKind =
  | 'bar'
  | 'counter'
  | 'toggle'
  | 'button'
  | 'stat-grid'
  | 'badge'
  | 'divider'
  | 'text';

export interface ForgeWidgetBlock {
  id: string;
  kind: ForgeWidgetBlockKind;
  label: string;
  varKey?: string;
  maxVarKey?: string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  tone?: TackRoomHudTone;
  actionCommand?: string;
  textContent?: string;
}

export interface ForgeWidgetDef {
  id: string;
  name: string;
  description: string;
  mountSlot: ForgeWidgetMountSlot;
  mode: 'visual' | 'code';
  blocks: ForgeWidgetBlock[];
  templateHtml: string;
  scopedCss: string;
  defaultVars: Record<string, string>;
  updatedAt: number;
}

export interface ForgeCssTinkerState {
  accent: string;
  bgApp: string;
  bgSurface: string;
  textPrimary: string;
  bubbleRadiusPx: number;
  bubbleMaxWidthPct: number;
  glassBlurPx: number;
  borderAlpha: number;
  shadowDepth: number;
  proseScale: number;
  proseLineHeight: number;
  messageGapPx: number;
}

export interface ForgeSnapshot {
  id: string;
  label: string;
  createdAt: number;
  css: string;
  widgetCount: number;
}

export interface ForgeDiffLine {
  kind: 'same' | 'add' | 'remove';
  text: string;
  lineNo: number;
}

export interface ForgeInspectorTarget {
  selector: string;
  role: string;
  tag: string;
  classes: string[];
  vars: string[];
  starterRule: string;
}

export const FORGE_TOKEN_BLOCK_START = '/* @forge:visual-tokens:start */';
export const FORGE_TOKEN_BLOCK_END = '/* @forge:visual-tokens:end */';

export const DEFAULT_FORGE_TINKER: ForgeCssTinkerState = {
  accent: '#d97a5c',
  bgApp: '#0b0a0c',
  bgSurface: '#141216',
  textPrimary: '#f5efea',
  bubbleRadiusPx: 18,
  bubbleMaxWidthPct: 86,
  glassBlurPx: 12,
  borderAlpha: 0.1,
  shadowDepth: 16,
  proseScale: 15.5,
  proseLineHeight: 1.68,
  messageGapPx: 14,
};

const VALID_SLOTS = new Set<ForgeWidgetMountSlot>(['hud-bar', 'message-card', 'composer-strip']);
const VALID_KINDS = new Set<ForgeWidgetBlockKind>([
  'bar',
  'counter',
  'toggle',
  'button',
  'stat-grid',
  'badge',
  'divider',
  'text',
]);
const VALID_TONES = new Set<TackRoomHudTone>(['accent', 'emerald', 'amber', 'danger', 'indigo']);

const TONE_HEX: Record<TackRoomHudTone, { fg: string; bg: string; border: string }> = {
  accent: { fg: 'var(--accent)', bg: 'rgba(217,122,92,0.14)', border: 'rgba(217,122,92,0.38)' },
  emerald: { fg: '#34d399', bg: 'rgba(52,211,153,0.13)', border: 'rgba(52,211,153,0.35)' },
  amber: { fg: '#fbbf24', bg: 'rgba(251,191,36,0.13)', border: 'rgba(251,191,36,0.35)' },
  danger: { fg: '#f87171', bg: 'rgba(248,113,113,0.13)', border: 'rgba(248,113,113,0.35)' },
  indigo: { fg: '#818cf8', bg: 'rgba(129,140,248,0.13)', border: 'rgba(129,140,248,0.35)' },
};

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function safeId(raw: unknown, fallback: string): string {
  const clean = typeof raw === 'string' ? raw.trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64) : '';
  return clean || fallback;
}

function safeVarKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 48);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function sanitizeForgeWidgetBlock(raw: unknown, idx = 0): ForgeWidgetBlock | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const kind = VALID_KINDS.has(r.kind as ForgeWidgetBlockKind)
    ? (r.kind as ForgeWidgetBlockKind)
    : 'text';
  const tone = VALID_TONES.has(r.tone as TackRoomHudTone) ? (r.tone as TackRoomHudTone) : 'accent';
  return {
    id: safeId(r.id, `blk-${idx}`),
    kind,
    label: typeof r.label === 'string' ? r.label.slice(0, 80) : 'Field',
    varKey: safeVarKey(r.varKey) || undefined,
    maxVarKey: safeVarKey(r.maxVarKey) || undefined,
    min: r.min !== undefined ? clampNum(r.min, -100000, 100000, 0) : undefined,
    max: r.max !== undefined ? clampNum(r.max, -100000, 100000, 100) : undefined,
    step: r.step !== undefined ? clampNum(r.step, 1, 1000, 1) : undefined,
    unit: typeof r.unit === 'string' ? r.unit.slice(0, 16) : undefined,
    tone,
    actionCommand: typeof r.actionCommand === 'string' ? r.actionCommand.slice(0, 200) : undefined,
    textContent: typeof r.textContent === 'string' ? r.textContent.slice(0, 600) : undefined,
  };
}

export function sanitizeForgeWidgetDef(raw: unknown, idx = 0): ForgeWidgetDef | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const mountSlot = VALID_SLOTS.has(r.mountSlot as ForgeWidgetMountSlot)
    ? (r.mountSlot as ForgeWidgetMountSlot)
    : 'message-card';
  const blocks: ForgeWidgetBlock[] = [];
  if (Array.isArray(r.blocks)) {
    for (let i = 0; i < Math.min(r.blocks.length, 24); i++) {
      const b = sanitizeForgeWidgetBlock(r.blocks[i], i);
      if (b) blocks.push(b);
    }
  }
  const defaultVars: Record<string, string> = {};
  if (r.defaultVars && typeof r.defaultVars === 'object' && !Array.isArray(r.defaultVars)) {
    const entries = Object.entries(r.defaultVars as Record<string, unknown>);
    for (let i = 0; i < Math.min(entries.length, 32); i++) {
      const [k, v] = entries[i];
      if (!isUnsafeObjectKey(k) && /^[a-zA-Z0-9_.-]{1,48}$/.test(k)) {
        defaultVars[k] = String(v ?? '').slice(0, 200);
      }
    }
  }
  return {
    id: safeId(r.id, `forge-widget-${idx}`),
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 64) : 'Untitled Widget',
    description: typeof r.description === 'string' ? r.description.slice(0, 180) : '',
    mountSlot,
    mode: r.mode === 'code' ? 'code' : 'visual',
    blocks,
    templateHtml:
      typeof r.templateHtml === 'string' ? r.templateHtml.slice(0, 16_000) : '',
    scopedCss:
      typeof r.scopedCss === 'string' ? stripStyleBreakout(r.scopedCss.slice(0, 8_000)) : '',
    defaultVars,
    updatedAt:
      typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : Date.now(),
  };
}

export function sanitizeForgeWidgets(raw: unknown): ForgeWidgetDef[] {
  if (!Array.isArray(raw)) return [];
  const out: ForgeWidgetDef[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < Math.min(raw.length, 24); i++) {
    const w = sanitizeForgeWidgetDef(raw[i], i);
    if (!w || seen.has(w.id)) continue;
    seen.add(w.id);
    out.push(w);
  }
  return out;
}

export const STARTER_FORGE_WIDGETS: ForgeWidgetDef[] = [
  {
    id: 'forge-field-vitals',
    name: 'Field Vitals Strip',
    description: 'Compact RPG health, energy, and currency card bound to branch variables.',
    mountSlot: 'hud-bar',
    mode: 'visual',
    blocks: [
      { id: 'v-hp', kind: 'bar', label: 'Vitality', varKey: 'hp', maxVarKey: 'hp_max', min: 0, max: 100, tone: 'emerald' },
      { id: 'v-mp', kind: 'bar', label: 'Focus', varKey: 'focus', maxVarKey: 'focus_max', min: 0, max: 60, tone: 'indigo' },
      { id: 'v-gold', kind: 'counter', label: 'Marks', varKey: 'marks', step: 10, unit: 'cr', tone: 'amber' },
      { id: 'v-alert', kind: 'toggle', label: 'Stealth', varKey: 'stealth', tone: 'accent' },
    ],
    templateHtml: '',
    scopedCss: '',
    defaultVars: {
      hp: '78',
      hp_max: '100',
      focus: '42',
      focus_max: '60',
      marks: '240',
      stealth: 'on',
      location: 'Rainy Pier',
      trust: '68',
      mood: 'Guarded',
    },
    updatedAt: 1,
  },
  {
    id: 'forge-dossier-card',
    name: 'Scene Dossier Card',
    description: 'Inline message status card displaying location, trust meter, and mood.',
    mountSlot: 'message-card',
    mode: 'visual',
    blocks: [
      { id: 'd-title', kind: 'badge', label: 'Location', varKey: 'location', tone: 'accent' },
      { id: 'd-trust', kind: 'bar', label: 'Trust', varKey: 'trust', min: 0, max: 100, tone: 'indigo' },
      { id: 'd-mood', kind: 'text', label: 'Disposition', textContent: 'Current mood: {{var::mood}} · Keep voices low near the docks.' },
      { id: 'd-btn', kind: 'button', label: 'Roll Perception', actionCommand: '/roll 1d20+3', tone: 'emerald' },
    ],
    templateHtml: '',
    scopedCss: '',
    defaultVars: {
      location: 'Rainy Pier',
      trust: '68',
      mood: 'Guarded',
    },
    updatedAt: 2,
  },
  {
    id: 'forge-quick-actions',
    name: 'Quick Action Bar',
    description: 'Composer strip offering instant one-tap roleplay actions.',
    mountSlot: 'composer-strip',
    mode: 'visual',
    blocks: [
      { id: 'q-1', kind: 'button', label: 'Observe Room', actionCommand: '/send *glances carefully around the dimly lit room*', tone: 'accent' },
      { id: 'q-2', kind: 'button', label: 'Spend 1 Focus', actionCommand: '/dec focus 1', tone: 'indigo' },
      { id: 'q-3', kind: 'button', label: 'Check Time', actionCommand: '/echo {{var::location}}', tone: 'amber' },
    ],
    templateHtml: '',
    scopedCss: '',
    defaultVars: {
      location: 'Rainy Pier',
      focus: '42',
    },
    updatedAt: 3,
  },
];

/**
 * Compiles visual blocks of a widget into a clean, sanitized HUD block string
 * (`<style>...</style>` + HTML using `{{var::key}}` bindings) compatible with
 * Stable's existing `parseScopedHudBlock` AST renderer.
 */
export function compileForgeWidgetToHudMarkup(
  widget: ForgeWidgetDef,
  runtimeVars: Record<string, string>
): string {
  if (widget.mode === 'code') {
    const css = widget.scopedCss.trim() ? `<style>\n${widget.scopedCss.trim()}\n</style>\n` : '';
    return `${css}${widget.templateHtml}`;
  }

  const parts: string[] = [
    '<style>',
    '.fw-wrap { display: flex; flex-direction: column; gap: 6px; padding: 8px; }',
    '.fw-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; }',
    '.fw-label { font-size: 11px; color: var(--text-muted); }',
    '.fw-val { font-size: 12px; font-weight: 600; color: var(--text-primary); }',
    '.fw-track { height: 6px; width: 100%; border-radius: 999px; background: rgba(128,128,128,0.22); overflow: hidden; }',
    '.fw-fill { height: 100%; border-radius: 999px; }',
    '.fw-note { font-size: 11px; color: var(--text-secondary); line-height: 1.45; }',
    '.fw-hr { border-top: 1px solid rgba(128,128,128,0.2); margin: 2px 0; }',
    '.fw-badge { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 600; }',
    '</style>',
    '<div class="fw-wrap">',
  ];

  for (const blk of widget.blocks) {
    const palette = TONE_HEX[blk.tone ?? 'accent'] ?? TONE_HEX.accent;
    const rawVal = blk.varKey ? runtimeVars[blk.varKey] ?? '' : '';
    if (blk.kind === 'bar') {
      const cur = Number(rawVal) || 0;
      const maxVal = blk.maxVarKey ? Number(runtimeVars[blk.maxVarKey]) || (blk.max ?? 100) : (blk.max ?? 100);
      const minVal = blk.min ?? 0;
      const span = Math.max(1, maxVal - minVal);
      const pct = Math.max(0, Math.min(100, Math.round(((cur - minVal) / span) * 100)));
      parts.push(
        `<div class="fw-row"><span class="fw-label">${escapeHtml(blk.label)}</span><span class="fw-val">${escapeHtml(
          String(cur)
        )} / ${escapeHtml(String(maxVal))}${blk.unit ? ` ${escapeHtml(blk.unit)}` : ''}</span></div>`,
        `<div class="fw-track"><div class="fw-fill" style="width:${pct}%;background:${palette.fg};"></div></div>`
      );
    } else if (blk.kind === 'counter') {
      parts.push(
        `<div class="fw-row"><span class="fw-label">${escapeHtml(blk.label)}</span><span class="fw-val" style="color:${palette.fg};">${escapeHtml(
          rawVal || '0'
        )}${blk.unit ? ` ${escapeHtml(blk.unit)}` : ''}</span></div>`
      );
    } else if (blk.kind === 'toggle') {
      const active = /^(on|true|1|yes|active)$/i.test(rawVal.trim());
      parts.push(
        `<div class="fw-row"><span class="fw-label">${escapeHtml(blk.label)}</span><span class="fw-badge" style="color:${
          active ? palette.fg : 'var(--text-muted)'
        };background:${active ? palette.bg : 'transparent'};border:1px solid ${
          active ? palette.border : 'rgba(128,128,128,0.28)'
        };">${active ? 'Active' : 'Off'}</span></div>`
      );
    } else if (blk.kind === 'badge') {
      parts.push(
        `<div class="fw-row"><span class="fw-label">${escapeHtml(blk.label)}</span><span class="fw-badge" style="color:${palette.fg};background:${palette.bg};border:1px solid ${palette.border};">${escapeHtml(
          rawVal || '—'
        )}</span></div>`
      );
    } else if (blk.kind === 'stat-grid') {
      parts.push(
        `<div class="fw-row"><span class="fw-label">${escapeHtml(blk.label)}</span><span class="fw-val">${escapeHtml(
          rawVal || '—'
        )}</span></div>`
      );
    } else if (blk.kind === 'button') {
      parts.push(
        `<div class="fw-row"><span class="fw-badge" style="color:${palette.fg};background:${palette.bg};border:1px solid ${palette.border};">${escapeHtml(
          blk.label
        )}</span><span class="fw-label">${escapeHtml(blk.actionCommand || '')}</span></div>`
      );
    } else if (blk.kind === 'divider') {
      parts.push('<hr class="fw-hr" />');
    } else {
      parts.push(
        `<div class="fw-note">${escapeHtml(blk.textContent || blk.label)}</div>`
      );
    }
  }

  parts.push('</div>');
  return parts.join('\n');
}

/**
 * Generates clean, human-readable CSS variables/rules from visual tinkerer sliders
 * inside a bounded marker block so user-written rules outside the markers are preserved.
 */
export function buildForgeTokenCssBlock(t: ForgeCssTinkerState): string {
  const borderColor = `rgba(255, 255, 255, ${t.borderAlpha.toFixed(2)})`;
  const lightBorderColor = `rgba(24, 24, 27, ${Math.min(0.32, t.borderAlpha + 0.04).toFixed(2)})`;
  return [
    FORGE_TOKEN_BLOCK_START,
    `:root {`,
    `  --forge-bubble-radius: ${Math.round(t.bubbleRadiusPx)}px;`,
    `  --forge-msg-max-w: ${Math.round(t.bubbleMaxWidthPct)}%;`,
    `  --forge-blur: ${Math.round(t.glassBlurPx)}px;`,
    `  --forge-shadow-alpha: ${(t.shadowDepth / 100).toFixed(2)};`,
    `  --forge-msg-gap: ${Math.round(t.messageGapPx)}px;`,
    `  --accent: ${t.accent};`,
    `  --bg-app: ${t.bgApp};`,
    `  --bg-surface: ${t.bgSurface};`,
    `  --text-primary: ${t.textPrimary};`,
    `  --border-subtle: ${borderColor};`,
    `  --exp-radius: ${Math.round(t.bubbleRadiusPx)}px;`,
    `  --exp-msg-gap: ${Math.round(t.messageGapPx)}px;`,
    `}`,
    `:root[data-theme$="-light"] {`,
    `  --border-subtle: ${lightBorderColor};`,
    `}`,
    `.stable-msg-assistant, .stable-msg-user {`,
    `  border-radius: var(--forge-bubble-radius);`,
    `  max-width: var(--forge-msg-max-w);`,
    `  box-shadow: 0 8px ${Math.round(t.shadowDepth)}px rgba(0, 0, 0, var(--forge-shadow-alpha));`,
    `}`,
    `.stable-header, .stable-composer-dock {`,
    `  backdrop-filter: blur(var(--forge-blur));`,
    `  -webkit-backdrop-filter: blur(var(--forge-blur));`,
    `}`,
    `.stable-prose {`,
    `  font-size: ${t.proseScale.toFixed(1)}px;`,
    `  line-height: ${t.proseLineHeight.toFixed(2)};`,
    `}`,
    FORGE_TOKEN_BLOCK_END,
  ].join('\n');
}

export function upsertForgeTokenBlock(currentCss: string, tinker: ForgeCssTinkerState): string {
  const block = buildForgeTokenCssBlock(tinker);
  const startIdx = currentCss.indexOf(FORGE_TOKEN_BLOCK_START);
  const endIdx = currentCss.indexOf(FORGE_TOKEN_BLOCK_END);
  if (startIdx >= 0 && endIdx > startIdx) {
    const afterEnd = endIdx + FORGE_TOKEN_BLOCK_END.length;
    return `${currentCss.slice(0, startIdx).trimEnd()}${startIdx > 0 ? '\n\n' : ''}${block}${currentCss.slice(afterEnd)}`;
  }
  const trimmed = currentCss.trim();
  return trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}

export function parseForgeTinkerFromCss(css: string, fallback: ForgeCssTinkerState): ForgeCssTinkerState {
  const startIdx = css.indexOf(FORGE_TOKEN_BLOCK_START);
  const endIdx = css.indexOf(FORGE_TOKEN_BLOCK_END);
  const slice = startIdx >= 0 && endIdx > startIdx ? css.slice(startIdx, endIdx) : css;

  const readHex = (varName: string, def: string) => {
    const m = new RegExp(`${varName}\\s*:\\s*(#[0-9a-fA-F]{3,8})`).exec(slice);
    return m ? m[1] : def;
  };
  const readNum = (re: RegExp, min: number, max: number, def: number) => {
    const m = re.exec(slice);
    return m ? clampNum(Number(m[1]), min, max, def) : def;
  };

  return {
    accent: readHex('--accent', fallback.accent),
    bgApp: readHex('--bg-app', fallback.bgApp),
    bgSurface: readHex('--bg-surface', fallback.bgSurface),
    textPrimary: readHex('--text-primary', fallback.textPrimary),
    bubbleRadiusPx: readNum(/--forge-bubble-radius\s*:\s*(\d+(?:\.\d+)?)px/, 0, 36, fallback.bubbleRadiusPx),
    bubbleMaxWidthPct: readNum(/--forge-msg-max-w\s*:\s*(\d+(?:\.\d+)?)%/, 55, 100, fallback.bubbleMaxWidthPct),
    glassBlurPx: readNum(/--forge-blur\s*:\s*(\d+(?:\.\d+)?)px/, 0, 32, fallback.glassBlurPx),
    borderAlpha: readNum(/--border-subtle\s*:\s*rgba\(\s*255\s*,\s*255\s*,\s*255\s*,\s*([0-9.]+)\s*\)/, 0, 0.45, fallback.borderAlpha),
    shadowDepth: readNum(/--forge-shadow-alpha\s*:\s*([0-9.]+)/, 0, 0.65, fallback.shadowDepth / 100) * 100,
    proseScale: readNum(/font-size\s*:\s*(\d+(?:\.\d+)?)px/, 12, 22, fallback.proseScale),
    proseLineHeight: readNum(/line-height\s*:\s*(\d+(?:\.\d+)?)/, 1.2, 2.2, fallback.proseLineHeight),
    messageGapPx: readNum(/--forge-msg-gap\s*:\s*(\d+(?:\.\d+)?)px/, 4, 36, fallback.messageGapPx),
  };
}

/**
 * Lightweight line diff comparing applied CSS vs current Forge draft CSS.
 */
export function computeSimpleCssDiff(baseCss: string, draftCss: string): ForgeDiffLine[] {
  const a = baseCss.replace(/\r\n/g, '\n').split('\n');
  const b = draftCss.replace(/\r\n/g, '\n').split('\n');
  const maxLen = Math.max(a.length, b.length);
  const out: ForgeDiffLine[] = [];
  for (let i = 0; i < maxLen && out.length < 400; i++) {
    const lineA = a[i];
    const lineB = b[i];
    if (lineA === lineB) {
      out.push({ kind: 'same', text: lineB ?? '', lineNo: i + 1 });
    } else {
      if (lineA !== undefined) out.push({ kind: 'remove', text: lineA, lineNo: i + 1 });
      if (lineB !== undefined) out.push({ kind: 'add', text: lineB, lineNo: i + 1 });
    }
  }
  return out;
}

/**
 * Checks raw CSS for constructs that Stable's privacy sanitizer will strip
 * when `forbidExternalMedia` is enabled.
 */
export function inspectCssDiagnostics(css: string, forbidExternalMedia: boolean): string[] {
  const warnings: string[] = [];
  if (/<\/?\s*style/i.test(css)) {
    warnings.push('Contains a <style> tag fragment — it will be stripped safely.');
  }
  if (forbidExternalMedia) {
    if (/@import\b/i.test(css)) {
      warnings.push('External @import rules are blocked while Forbid External Media is active.');
    }
    if (/url\(\s*['"]?https?:\/\//i.test(css)) {
      warnings.push('External http(s) url() references are blocked while Forbid External Media is active.');
    }
  }
  let braceBalance = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') braceBalance++;
    else if (css[i] === '}') braceBalance--;
  }
  if (braceBalance !== 0) {
    warnings.push(
      braceBalance > 0
        ? `Unclosed brace detected (${braceBalance} missing "}").`
        : `Extra closing brace detected (${Math.abs(braceBalance)} extra "}").`
    );
  }
  return warnings;
}

/**
 * Exports a Forge widget definition as a valid Tack Room declarative module manifest.
 */
export function forgeWidgetToTackRoomManifest(widget: ForgeWidgetDef): TackRoomModuleManifest {
  const hudWidgets = widget.blocks
    .filter((b) => b.kind === 'bar' || b.kind === 'counter' || b.kind === 'toggle' || b.kind === 'button' || b.kind === 'text')
    .map((b, i) => ({
      id: b.id || `fw-${i}`,
      label: b.label || `Field ${i + 1}`,
      slot: widget.mountSlot === 'hud-bar' ? ('top-meter' as const) : ('side-drawer' as const),
      format:
        b.kind === 'bar'
          ? ('bar' as const)
          : b.kind === 'counter'
            ? ('counter' as const)
            : b.kind === 'toggle'
              ? ('toggle' as const)
              : b.kind === 'button'
                ? ('button' as const)
                : ('text' as const),
      varKey: b.varKey || `fw_${i}`,
      ...(b.maxVarKey ? { maxVarKey: b.maxVarKey } : {}),
      ...(b.min !== undefined ? { min: b.min } : {}),
      ...(b.max !== undefined ? { max: b.max } : {}),
      ...(b.unit ? { unit: b.unit } : {}),
      ...(b.tone ? { tone: b.tone } : {}),
      ...(b.kind === 'button' && b.actionCommand
        ? { action: 'send' as const, actionValue: b.actionCommand }
        : {}),
    }));

  return {
    id: `forge-${widget.id.toLowerCase().replace(/[^a-z0-9._-]/g, '-')}`.slice(0, 64),
    name: widget.name,
    version: '1.0.0',
    description: widget.description || 'Created in The Forge.',
    author: 'You',
    source: 'custom',
    kind: 'declarative',
    engine: {
      category: 'utility',
      tagline: `Forge ${widget.mountSlot} widget`,
      defaultVars: { ...widget.defaultVars },
      hudWidgets,
    },
  };
}

/**
 * Human-readable inspector metadata lookup for clicked `.stable-*` elements.
 */
export function describeForgeElement(el: Element): ForgeInspectorTarget {
  const classes = Array.from(el.classList).filter((c) => c.startsWith('stable-') || c.startsWith('forge-'));
  const region = el.getAttribute('data-stable-region');
  const pane = el.getAttribute('data-outrider-pane');

  const selector =
    classes.length > 0
      ? `.${classes[0]}`
      : region
        ? `[data-stable-region="${region}"]`
        : pane
          ? `[data-outrider-pane="${pane}"]`
          : el.tagName.toLowerCase();

  let role = 'UI element';
  let vars = ['--bg-surface', '--text-primary', '--border-subtle'];
  let starterRule = `${selector} {\n  \n}`;

  if (selector.includes('stable-msg-assistant')) {
    role = 'Assistant message bubble';
    vars = ['--bg-surface-2', '--text-primary', '--border-subtle', '--forge-bubble-radius'];
    starterRule = `.stable-msg-assistant {\n  border-radius: 18px;\n  background: var(--bg-surface-2);\n  border: 1px solid var(--border-subtle);\n}`;
  } else if (selector.includes('stable-msg-user')) {
    role = 'User message bubble';
    vars = ['--bg-active', '--accent', '--text-primary', '--forge-bubble-radius'];
    starterRule = `.stable-msg-user {\n  border-radius: 18px;\n  background: var(--bg-active);\n  border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent);\n}`;
  } else if (selector.includes('stable-prose')) {
    role = 'Roleplay prose text layer';
    vars = ['--text-primary', '--text-secondary', '--accent'];
    starterRule = `.stable-prose {\n  font-size: 15.5px;\n  line-height: 1.72;\n  letter-spacing: 0.01em;\n}`;
  } else if (selector.includes('stable-composer-box')) {
    role = 'Chat composer input shell';
    vars = ['--bg-input', '--border-strong', '--accent'];
    starterRule = `.stable-composer-box {\n  border-radius: 16px;\n  border: 1px solid var(--border-strong);\n}`;
  } else if (selector.includes('stable-composer-dock')) {
    role = 'Composer dock footer area';
    vars = ['--bg-app', '--border-subtle'];
    starterRule = `.stable-composer-dock {\n  backdrop-filter: blur(14px);\n  border-top: 1px solid var(--border-subtle);\n}`;
  } else if (selector.includes('stable-header')) {
    role = 'Top workspace header bar';
    vars = ['--bg-header', '--border-subtle', '--text-primary'];
    starterRule = `.stable-header {\n  background: var(--bg-header);\n  border-bottom: 1px solid var(--border-subtle);\n}`;
  } else if (selector.includes('stable-nav-tab')) {
    role = 'Navigation tab button';
    vars = ['--accent', '--text-muted', '--bg-active'];
    starterRule = `.stable-nav-tab-active {\n  color: var(--accent);\n  border-bottom: 2px solid var(--accent);\n}`;
  } else if (selector.includes('stable-char-card')) {
    role = 'Character gallery card';
    vars = ['--bg-surface', '--border-subtle', '--accent'];
    starterRule = `.stable-char-card {\n  border-radius: 14px;\n  border: 1px solid var(--border-subtle);\n}`;
  } else if (selector.includes('stable-switch')) {
    role = 'Toggle switch control';
    vars = ['--accent', '--bg-input', '--border-strong'];
    starterRule = `.stable-switch-on {\n  background: var(--accent);\n}`;
  } else if (selector.includes('stable-modal-panel')) {
    role = 'Modal dialog container';
    vars = ['--bg-surface', '--border-strong'];
    starterRule = `.stable-modal-panel {\n  border-radius: 16px;\n  border: 1px solid var(--border-strong);\n}`;
  } else if (selector.includes('stable-hud')) {
    role = 'Status HUD & widget panel';
    vars = ['--bg-surface', '--border-subtle', '--accent'];
    starterRule = `.stable-hud {\n  border-radius: 12px;\n  border: 1px solid var(--border-subtle);\n}`;
  }

  return {
    selector,
    role,
    tag: el.tagName.toLowerCase(),
    classes,
    vars,
    starterRule,
  };
}

export const FORGE_QUICK_SNIPPETS: Array<{ id: string; label: string; category: string; snippet: string }> = [
  {
    id: 'floating-composer',
    label: 'Floating Composer Pill',
    category: 'Layout',
    snippet: `.stable-composer-dock {\n  background: transparent;\n  border-top: 0;\n  padding: 0.5rem 1rem 1rem;\n}\n.stable-composer-box {\n  border-radius: 9999px;\n  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);\n}`,
  },
  {
    id: 'editorial-serif',
    label: 'Editorial Reading Column',
    category: 'Typography',
    snippet: `.stable-chat-column {\n  max-width: 42rem;\n}\n.stable-prose {\n  font-family: "Fraunces", Georgia, serif;\n  font-size: 16px;\n  line-height: 1.78;\n}`,
  },
  {
    id: 'glass-bubbles',
    label: 'Translucent Glass Bubbles',
    category: 'Surface',
    snippet: `.stable-msg-assistant, .stable-msg-user {\n  background: color-mix(in srgb, var(--bg-surface-2) 72%, transparent);\n  backdrop-filter: blur(14px);\n  border: 1px solid var(--border-subtle);\n}`,
  },
  {
    id: 'crisp-hairline',
    label: 'Sharp Architect Corners',
    category: 'Surface',
    snippet: `.stable-msg-assistant,\n.stable-msg-user,\n.stable-char-card,\n.stable-modal-panel,\n.stable-hud {\n  border-radius: 4px;\n}`,
  },
  {
    id: 'slim-scrollbars',
    label: 'Slim Hairline Scrollbar',
    category: 'Polish',
    snippet: `.stable-chat-scroll::-webkit-scrollbar {\n  width: 6px;\n}\n.stable-chat-scroll::-webkit-scrollbar-thumb {\n  background: var(--scroll-thumb);\n  border-radius: 9999px;\n}`,
  },
];
