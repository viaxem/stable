import type {
  AvatarBorderStyle,
  AvatarFitMode,
  AvatarShape,
  BubbleAlignment,
  ExperienceConfig,
  ExperienceCorners,
  ExperienceDensity,
  ExperienceMeasure,
  ExperienceMotion,
  ExperiencePresetId,
  ExperienceSurface,
  ExperienceTexture,
  SavedExperiencePreset,
  ThemeId,
  UserSettings,
} from '../types/stable';
import { safeJsonParse } from './coreUtils';

export interface ExperiencePresetDefinition {
  id: Exclude<ExperiencePresetId, 'custom'>;
  label: string;
  summary: string;
  meta: string;
  config: ExperienceConfig;
  recommendedUltraZen?: boolean;
  preview: {
    measurePct: number;
    densityRows: number;
    cornerClass: string;
    surfaceKind: ExperienceSurface;
    texture: ExperienceTexture;
  };
}

export const DEFAULT_EXPERIENCE_CONFIG: ExperienceConfig = {
  measure: 'standard',
  density: 'balanced',
  corners: 'theme',
  surface: 'hairline',
  texture: 'none',
  motion: 'expressive',
  compactComposer: false,
  accentOverride: '',
};

export const EXPERIENCE_PRESETS: ExperiencePresetDefinition[] = [
  {
    id: 'balanced',
    label: 'Studio Balanced',
    summary: 'Calm reading width, crisp hairlines, and theme-native rhythm.',
    meta: 'Standard · Balanced · Expressive',
    config: { ...DEFAULT_EXPERIENCE_CONFIG },
    preview: {
      measurePct: 76,
      densityRows: 3,
      cornerClass: 'rounded-md',
      surfaceKind: 'hairline',
      texture: 'none',
    },
  },
  {
    id: 'deep-reader',
    label: 'Deep Reader',
    summary: 'Focused novel column with extra breathing room and softer motion.',
    meta: 'Narrow · Airy · Subtle',
    config: {
      measure: 'narrow',
      density: 'airy',
      corners: 'soft',
      surface: 'flat',
      texture: 'paper',
      motion: 'subtle',
      compactComposer: false,
      accentOverride: '',
    },
    preview: {
      measurePct: 58,
      densityRows: 2,
      cornerClass: 'rounded-lg',
      surfaceKind: 'flat',
      texture: 'paper',
    },
  },
  {
    id: 'compact-relay',
    label: 'Compact Relay',
    summary: 'Wide conversation feed, tight spacing, and a slim quick composer.',
    meta: 'Wide · Compact · Expressive',
    config: {
      measure: 'wide',
      density: 'compact',
      corners: 'theme',
      surface: 'hairline',
      texture: 'none',
      motion: 'expressive',
      compactComposer: true,
      accentOverride: '',
    },
    preview: {
      measurePct: 92,
      densityRows: 4,
      cornerClass: 'rounded-sm',
      surfaceKind: 'hairline',
      texture: 'none',
    },
  },
  {
    id: 'nocturne-stage',
    label: 'Nocturne Stage',
    summary: 'Layered glass surfaces with subtle ambient depth for theatrical scenes.',
    meta: 'Standard · Balanced · Glass',
    config: {
      measure: 'standard',
      density: 'balanced',
      corners: 'soft',
      surface: 'glass',
      texture: 'dots',
      motion: 'expressive',
      compactComposer: false,
      accentOverride: '',
    },
    preview: {
      measurePct: 76,
      densityRows: 3,
      cornerClass: 'rounded-xl',
      surfaceKind: 'glass',
      texture: 'dots',
    },
  },
  {
    id: 'ink-paper',
    label: 'Ink & Paper',
    summary: 'Sharp architectural edges, flat monograph surface, and zero motion.',
    meta: 'Narrow · Airy · Still',
    config: {
      measure: 'narrow',
      density: 'airy',
      corners: 'sharp',
      surface: 'flat',
      texture: 'grid',
      motion: 'off',
      compactComposer: false,
      accentOverride: '',
    },
    preview: {
      measurePct: 60,
      densityRows: 2,
      cornerClass: 'rounded-none',
      surfaceKind: 'flat',
      texture: 'grid',
    },
  },
  {
    id: 'zen-sanctuary',
    label: 'Zen Sanctuary',
    summary: 'Minimal chrome with pill accents, gentle motion, and floating nav.',
    meta: 'Narrow · Balanced · Zen',
    config: {
      measure: 'narrow',
      density: 'balanced',
      corners: 'pill',
      surface: 'layered',
      texture: 'none',
      motion: 'subtle',
      compactComposer: true,
      accentOverride: '',
    },
    recommendedUltraZen: true,
    preview: {
      measurePct: 62,
      densityRows: 3,
      cornerClass: 'rounded-2xl',
      surfaceKind: 'layered',
      texture: 'none',
    },
  },
];

export const EXPERIENCE_ACCENT_SWATCHES: Array<{ label: string; value: string }> = [
  { label: 'Theme', value: '' },
  { label: 'Terracotta', value: '#d97a5c' },
  { label: 'Cobalt', value: '#3b82f6' },
  { label: 'Emerald', value: '#10b981' },
  { label: 'Amber', value: '#f59e0b' },
  { label: 'Rose', value: '#f43f5e' },
  { label: 'Violet', value: '#8b5cf6' },
  { label: 'Cyan', value: '#06b6d4' },
];

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function sanitizeHexColor(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toLowerCase() : '';
}

export function normalizeExperienceMeasure(v: unknown): ExperienceMeasure {
  return v === 'narrow' || v === 'standard' || v === 'wide' || v === 'full' ? v : 'standard';
}

export function normalizeExperienceDensity(v: unknown): ExperienceDensity {
  return v === 'compact' || v === 'balanced' || v === 'airy' ? v : 'balanced';
}

export function normalizeExperienceCorners(v: unknown): ExperienceCorners {
  return v === 'theme' || v === 'sharp' || v === 'soft' || v === 'pill' ? v : 'theme';
}

export function normalizeExperienceSurface(v: unknown): ExperienceSurface {
  return v === 'flat' || v === 'hairline' || v === 'layered' || v === 'glass' ? v : 'hairline';
}

export function normalizeExperienceTexture(v: unknown): ExperienceTexture {
  return v === 'none' || v === 'dots' || v === 'grid' || v === 'paper' ? v : 'none';
}

export function normalizeExperienceMotion(v: unknown): ExperienceMotion {
  return v === 'expressive' || v === 'subtle' || v === 'off' ? v : 'expressive';
}

export function normalizeAvatarFitMode(v: unknown): AvatarFitMode {
  return v === 'fit' ? 'fit' : 'fill';
}

export function normalizeAvatarBorderStyle(v: unknown): AvatarBorderStyle {
  return v === 'subtle' || v === 'accent' || v === 'bold' || v === 'none' ? v : 'subtle';
}

export function normalizeExperienceConfig(raw: unknown): ExperienceConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_EXPERIENCE_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  return {
    measure: normalizeExperienceMeasure(obj.measure),
    density: normalizeExperienceDensity(obj.density),
    corners: normalizeExperienceCorners(obj.corners),
    surface: normalizeExperienceSurface(obj.surface),
    texture: normalizeExperienceTexture(obj.texture),
    motion: normalizeExperienceMotion(obj.motion),
    compactComposer: Boolean(obj.compactComposer),
    accentOverride: sanitizeHexColor(obj.accentOverride),
  };
}

export function normalizeExperiencePresetId(v: unknown): ExperiencePresetId {
  if (
    v === 'balanced' ||
    v === 'deep-reader' ||
    v === 'compact-relay' ||
    v === 'nocturne-stage' ||
    v === 'ink-paper' ||
    v === 'zen-sanctuary' ||
    v === 'custom'
  ) {
    return v;
  }
  return 'balanced';
}

export const MAX_SAVED_EXPERIENCES = 128;
export const MAX_EXPERIENCE_LABEL_CHARS = 96;
export const MAX_EXPERIENCE_DESC_CHARS = 500;
export const MAX_EXPERIENCE_IMPORT_BYTES = 262_144;

export function normalizeSavedExperiences(raw: unknown): SavedExperiencePreset[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedExperiencePreset[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_SAVED_EXPERIENCES) break;
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 64) : '';
    const label =
      typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.trim().slice(0, MAX_EXPERIENCE_LABEL_CHARS)
        : '';
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);
    const entry: SavedExperiencePreset = {
      id,
      label,
      config: normalizeExperienceConfig(obj.config),
      createdAt:
        typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : Date.now(),
    };
    if (typeof obj.description === 'string' && obj.description.trim()) {
      entry.description = obj.description.trim().slice(0, MAX_EXPERIENCE_DESC_CHARS);
    }
    if (obj.avatarFitMode === 'fill' || obj.avatarFitMode === 'fit') {
      entry.avatarFitMode = obj.avatarFitMode;
    }
    if (
      obj.avatarBorderStyle === 'subtle' ||
      obj.avatarBorderStyle === 'accent' ||
      obj.avatarBorderStyle === 'bold' ||
      obj.avatarBorderStyle === 'none'
    ) {
      entry.avatarBorderStyle = obj.avatarBorderStyle;
    }
    if (
      obj.avatarShape === 'square' ||
      obj.avatarShape === 'circle' ||
      obj.avatarShape === 'rounded' ||
      obj.avatarShape === 'squircle' ||
      obj.avatarShape === 'rectangle' ||
      obj.avatarShape === 'diamond' ||
      obj.avatarShape === 'hexagon' ||
      obj.avatarShape === 'octagon' ||
      obj.avatarShape === 'arch' ||
      obj.avatarShape === 'none'
    ) {
      entry.avatarShape = obj.avatarShape as AvatarShape;
    }
    if (
      obj.bubbleAlignment === 'default' ||
      obj.bubbleAlignment === 'left' ||
      obj.bubbleAlignment === 'split' ||
      obj.bubbleAlignment === 'compact'
    ) {
      entry.bubbleAlignment = obj.bubbleAlignment as BubbleAlignment;
    }
    if (typeof obj.ultraZenMode === 'boolean') {
      entry.ultraZenMode = obj.ultraZenMode;
    }
    if (typeof obj.proseFontSize === 'number' && Number.isFinite(obj.proseFontSize)) {
      entry.proseFontSize = Math.max(11, Math.min(28, obj.proseFontSize));
    }
    if (typeof obj.proseLineHeight === 'number' && Number.isFinite(obj.proseLineHeight)) {
      entry.proseLineHeight = Math.max(1.2, Math.min(2.4, obj.proseLineHeight));
    }
    if (typeof obj.theme === 'string' && obj.theme.trim()) {
      entry.theme = obj.theme.trim().slice(0, 48) as ThemeId;
    }
    if (typeof obj.layoutId === 'string' && obj.layoutId.trim()) {
      entry.layoutId = obj.layoutId.trim().slice(0, 48);
    }
    out.push(entry);
  }
  return out;
}

export function getEffectiveExperienceConfig(settings: Pick<UserSettings, 'experiencePresetId' | 'experienceConfig'>): ExperienceConfig {
  if (settings.experienceConfig) {
    return normalizeExperienceConfig(settings.experienceConfig);
  }
  const preset = EXPERIENCE_PRESETS.find((p) => p.id === settings.experiencePresetId);
  return preset ? { ...preset.config } : { ...DEFAULT_EXPERIENCE_CONFIG };
}

export function matchingExperiencePresetId(config: ExperienceConfig): ExperiencePresetId {
  for (const preset of EXPERIENCE_PRESETS) {
    const c = preset.config;
    if (
      c.measure === config.measure &&
      c.density === config.density &&
      c.corners === config.corners &&
      c.surface === config.surface &&
      c.texture === config.texture &&
      c.motion === config.motion &&
      c.compactComposer === config.compactComposer &&
      c.accentOverride === config.accentOverride
    ) {
      return preset.id;
    }
  }
  return 'custom';
}

export function applyExperiencePresetToSettings(
  settings: UserSettings,
  preset: ExperiencePresetDefinition
): UserSettings {
  return {
    ...settings,
    experiencePresetId: preset.id,
    experienceConfig: { ...preset.config },
    compactChatMode: preset.config.density === 'compact',
    ...(preset.recommendedUltraZen !== undefined ? { ultraZenMode: preset.recommendedUltraZen } : {}),
  };
}

export function applySavedExperienceToSettings(
  settings: UserSettings,
  saved: SavedExperiencePreset
): UserSettings {
  const nextConfig = normalizeExperienceConfig(saved.config);
  return {
    ...settings,
    experiencePresetId: matchingExperiencePresetId(nextConfig),
    experienceConfig: nextConfig,
    compactChatMode: nextConfig.density === 'compact',
    ...(saved.avatarFitMode ? { avatarFitMode: saved.avatarFitMode } : {}),
    ...(saved.avatarBorderStyle ? { avatarBorderStyle: saved.avatarBorderStyle } : {}),
    ...(saved.avatarShape ? { avatarShape: saved.avatarShape } : {}),
    ...(saved.bubbleAlignment ? { bubbleAlignment: saved.bubbleAlignment } : {}),
    ...(typeof saved.ultraZenMode === 'boolean' ? { ultraZenMode: saved.ultraZenMode } : {}),
    ...(typeof saved.proseFontSize === 'number' ? { proseFontSize: saved.proseFontSize } : {}),
    ...(typeof saved.proseLineHeight === 'number' ? { proseLineHeight: saved.proseLineHeight } : {}),
  };
}

export function computeExperienceCssVars(config: ExperienceConfig): Record<string, string> {
  const measureMap: Record<ExperienceMeasure, string> = {
    narrow: '42rem',
    standard: '52rem',
    wide: '68rem',
    full: '100%',
  };
  const densityMap: Record<ExperienceDensity, { gap: string; padY: string; padX: string }> = {
    compact: { gap: '0.5rem', padY: '0.625rem', padX: '0.875rem' },
    balanced: { gap: '0.9rem', padY: '0.875rem', padX: '1.125rem' },
    airy: { gap: '1.4rem', padY: '1.15rem', padX: '1.4rem' },
  };
  const cornerMap: Record<ExperienceCorners, string> = {
    theme: '',
    sharp: '2px',
    soft: '16px',
    pill: '24px',
  };

  const d = densityMap[config.density];
  const vars: Record<string, string> = {
    '--exp-measure': measureMap[config.measure],
    '--exp-msg-gap': d.gap,
    '--exp-msg-pad-y': d.padY,
    '--exp-msg-pad-x': d.padX,
  };
  if (cornerMap[config.corners]) {
    vars['--exp-radius'] = cornerMap[config.corners];
  }
  const cleanAccent = sanitizeHexColor(config.accentOverride);
  if (cleanAccent) {
    vars['--accent'] = cleanAccent;
    vars['--accent-hover'] = `color-mix(in srgb, ${cleanAccent} 84%, white)`;
    vars['--accent-soft'] = `color-mix(in srgb, ${cleanAccent} 70%, white)`;
  }
  return vars;
}

export function resolveLegacyAvatarCornerRadius(
  shape: AvatarShape | undefined,
  explicitRadius: number | undefined
): number {
  if (typeof explicitRadius === 'number' && Number.isFinite(explicitRadius)) {
    return Math.max(0, Math.min(50, Math.round(explicitRadius)));
  }
  switch (shape) {
    case 'circle':
      return 50;
    case 'square':
      return 0;
    case 'squircle':
      return 30;
    case 'rectangle':
      return 12;
    case 'arch':
      return 28;
    case 'diamond':
    case 'hexagon':
    case 'octagon':
      return 18;
    case 'rounded':
    default:
      return 20;
  }
}

export function applyExperienceToDocument(
  root: HTMLElement,
  settings: Pick<
    UserSettings,
    | 'experiencePresetId'
    | 'experienceConfig'
    | 'theme'
    | 'themeColorOverrides'
    | 'avatarShape'
    | 'avatarCornerRadius'
  >
): void {
  const cfg = getEffectiveExperienceConfig(settings);
  const presetId = matchingExperiencePresetId(cfg);
  root.dataset.experience = presetId;
  root.dataset.expMeasure = cfg.measure;
  root.dataset.expDensity = cfg.density;
  root.dataset.expCorners = cfg.corners;
  root.dataset.expSurface = cfg.surface;
  root.dataset.expTexture = cfg.texture;
  root.dataset.expMotion = cfg.motion;
  root.dataset.expComposer = cfg.compactComposer ? 'compact' : 'standard';

  const vars = computeExperienceCssVars(cfg);
  const themeOverride = settings.theme
    ? settings.themeColorOverrides?.[settings.theme]
    : undefined;
  if (themeOverride) {
    const primary = sanitizeHexColor(themeOverride.primary);
    const secondary = sanitizeHexColor(themeOverride.secondary);
    const tertiary = sanitizeHexColor(themeOverride.tertiary);
    const surface = sanitizeHexColor(themeOverride.surface);
    const text = sanitizeHexColor(themeOverride.text);
    if (primary) {
      vars['--accent'] = primary;
      vars['--accent-hover'] = `color-mix(in srgb, ${primary} 84%, white)`;
      vars['--accent-soft'] = `color-mix(in srgb, ${primary} 70%, white)`;
    }
    if (secondary) {
      vars['--bg-app'] = secondary;
      vars['--bg-header'] = `color-mix(in srgb, ${secondary} 88%, ${tertiary || '#18181b'})`;
      vars['--bg-input'] = secondary;
    }
    if (tertiary) {
      vars['--bg-surface'] = tertiary;
    }
    if (surface) {
      vars['--bg-surface-2'] = surface;
    }
    if (text) {
      vars['--text-primary'] = text;
    }
  }

  const avatarRadius = resolveLegacyAvatarCornerRadius(
    settings.avatarShape,
    settings.avatarCornerRadius
  );
  vars['--avatar-corner-radius'] = `${avatarRadius}%`;

  const managedProps = [
    '--exp-measure',
    '--exp-msg-gap',
    '--exp-msg-pad-y',
    '--exp-msg-pad-x',
    '--exp-radius',
    '--accent',
    '--accent-hover',
    '--accent-soft',
    '--bg-app',
    '--bg-header',
    '--bg-input',
    '--bg-surface',
    '--bg-surface-2',
    '--text-primary',
    '--avatar-corner-radius',
  ];
  for (const prop of managedProps) {
    const val = vars[prop];
    if (val) {
      root.style.setProperty(prop, val);
    } else {
      root.style.removeProperty(prop);
    }
  }
}

export interface ExperienceSharePayload {
  format: 'stable-experience-v1';
  label: string;
  config: ExperienceConfig;
  avatarFitMode?: AvatarFitMode;
  avatarBorderStyle?: AvatarBorderStyle;
  avatarShape?: AvatarShape;
  bubbleAlignment?: BubbleAlignment;
  ultraZenMode?: boolean;
  proseFontSize?: number;
  proseLineHeight?: number;
}

export function serializeExperiencePreset(preset: SavedExperiencePreset): string {
  const payload: ExperienceSharePayload = {
    format: 'stable-experience-v1',
    label: preset.label,
    config: normalizeExperienceConfig(preset.config),
    ...(preset.avatarFitMode ? { avatarFitMode: preset.avatarFitMode } : {}),
    ...(preset.avatarBorderStyle ? { avatarBorderStyle: preset.avatarBorderStyle } : {}),
    ...(preset.avatarShape ? { avatarShape: preset.avatarShape } : {}),
    ...(preset.bubbleAlignment ? { bubbleAlignment: preset.bubbleAlignment } : {}),
    ...(typeof preset.ultraZenMode === 'boolean' ? { ultraZenMode: preset.ultraZenMode } : {}),
    ...(typeof preset.proseFontSize === 'number' ? { proseFontSize: preset.proseFontSize } : {}),
    ...(typeof preset.proseLineHeight === 'number' ? { proseLineHeight: preset.proseLineHeight } : {}),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseImportedExperience(rawJson: string): SavedExperiencePreset | null {
  if (typeof rawJson !== 'string' || rawJson.length > MAX_EXPERIENCE_IMPORT_BYTES) return null;
  let parsed: unknown;
  try {
    parsed = safeJsonParse(rawJson);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== 'stable-experience-v1') return null;
  const label =
    typeof obj.label === 'string' && obj.label.trim()
      ? obj.label.trim().slice(0, MAX_EXPERIENCE_LABEL_CHARS)
      : 'Imported Experience';
  const normalized = normalizeSavedExperiences([
    {
      ...obj,
      id: `exp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      label,
      createdAt: Date.now(),
    },
  ]);
  return normalized[0] ?? null;
}
