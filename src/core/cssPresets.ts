import {
  CUSTOM_CSS_PRESET_META,
  type CustomCssPreset,
  type CustomCssPresetId,
  type LayoutProseColors,
} from './cssPresetMeta';
import { css as bubblesCss } from './cssPresets/bubbles';
import { css as relayCss } from './cssPresets/relay';
import { css as strifeCss } from './cssPresets/strife';
import { css as telegraphCss } from './cssPresets/telegraph';
import { css as manuscriptCss } from './cssPresets/manuscript';
import { css as wireframeCss } from './cssPresets/wireframe';
import { css as liquidGlassCss } from './cssPresets/liquid-glass';
import { css as atelierRailCss } from './cssPresets/atelier-rail';
import { css as floatingDockCss } from './cssPresets/floating-dock';
import { css as vellumCss } from './cssPresets/vellum';
import { css as phosphorCss } from './cssPresets/phosphor';
import { css as prismGridCss } from './cssPresets/prism-grid';
import { css as softTactileCss } from './cssPresets/soft-tactile';
import { css as velvetStageCss } from './cssPresets/velvet-stage';
import { css as obsidianInkCss } from './cssPresets/obsidian-ink';
import { css as ribbonLedgerCss } from './cssPresets/ribbon-ledger';
import { css as broadsheetCss } from './cssPresets/broadsheet';
import { css as cyberdeckCss } from './cssPresets/cyberdeck';
import { css as splitDeckCss } from './cssPresets/split-deck';
import { css as galleryZineCss } from './cssPresets/gallery-zine';

export type { CustomCssPreset, CustomCssPresetId, LayoutProseColors };

const CSS_BY_PRESET_ID: Record<CustomCssPresetId, string> = {
  'studio-classic': '',
  bubbles: bubblesCss,
  relay: relayCss,
  strife: strifeCss,
  telegraph: telegraphCss,
  manuscript: manuscriptCss,
  wireframe: wireframeCss,
  'liquid-glass': liquidGlassCss,
  'atelier-rail': atelierRailCss,
  'floating-dock': floatingDockCss,
  vellum: vellumCss,
  phosphor: phosphorCss,
  'prism-grid': prismGridCss,
  'soft-tactile': softTactileCss,
  'velvet-stage': velvetStageCss,
  'obsidian-ink': obsidianInkCss,
  'ribbon-ledger': ribbonLedgerCss,
  broadsheet: broadsheetCss,
  cyberdeck: cyberdeckCss,
  'split-deck': splitDeckCss,
  'gallery-zine': galleryZineCss,
};

/**
 * Single-source-of-truth full preset list hydrated from `cssPresetMeta` and
 * the individual per-preset CSS modules under `./cssPresets/*`.
 */
export const CUSTOM_CSS_PRESETS: readonly CustomCssPreset[] = CUSTOM_CSS_PRESET_META.map(
  (meta) => ({
    id: meta.id,
    label: meta.label,
    tagline: meta.tagline,
    description: meta.description,
    ...(meta.isAppClone !== undefined ? { isAppClone: meta.isAppClone } : {}),
    ...(meta.defaultBubbleToolsMode !== undefined
      ? { defaultBubbleToolsMode: meta.defaultBubbleToolsMode }
      : {}),
    defaultFontId: meta.defaultFontId,
    defaultProseColors: meta.defaultProseColors,
    previewKind: meta.previewKind,
    defaultPalette: meta.defaultPalette,
    ...(meta.lightPalette !== undefined ? { lightPalette: meta.lightPalette } : {}),
    css: CSS_BY_PRESET_ID[meta.id] ?? '',
  })
);

export function findMatchingCssPreset(css: string): CustomCssPreset | undefined {
  const normalized = css.trim();
  if (!normalized) {
    return CUSTOM_CSS_PRESETS[0];
  }
  return CUSTOM_CSS_PRESETS.find((p) => p.css.trim() === normalized);
}
