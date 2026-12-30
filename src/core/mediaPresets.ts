import type { MediaCompressionPreset, OptimizationTier } from '../types/sable';

export interface MediaPresetConfig {
  id: MediaCompressionPreset;
  label: string;
  shortLabel: string;
  maxDim: number;
  quality: number;
  preserve: boolean;
  forceReencode: boolean;
  summary: string;
  tradeoff: string;
}

export interface OptimizationTierConfig {
  id: OptimizationTier;
  label: string;
  tagline: string;
  defaultMediaPreset: MediaCompressionPreset;
  compressIdbStorage: boolean;
  lazyHydrateThreads: boolean;
  prefersBinaryExport: boolean;
  gains: string[];
  tradeoffs: string[];
  requiresWarning?: boolean;
}

export const MEDIA_COMPRESSION_PRESETS: Record<MediaCompressionPreset, MediaPresetConfig> = {
  preserve: {
    id: 'preserve',
    label: 'Preserve Original',
    shortLabel: 'Preserve',
    maxDim: 0,
    quality: 1,
    preserve: true,
    forceReencode: false,
    summary: 'Keep uploaded and imported portraits untouched at full original resolution.',
    tradeoff: 'Largest browser storage footprint and larger .stbl backups.',
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced WebP (512 px)',
    shortLabel: 'Balanced',
    maxDim: 512,
    quality: 0.82,
    preserve: false,
    forceReencode: false,
    summary: 'Crisp portraits up to 512 px in compact WebP (~40–90 KB typical).',
    tradeoff: 'Mildly downscales oversized cards; sharp across desktop and mobile.',
  },
  lightweight: {
    id: 'lightweight',
    label: 'Lightweight WebP (384 px)',
    shortLabel: 'Lightweight',
    maxDim: 384,
    quality: 0.72,
    preserve: false,
    forceReencode: true,
    summary: 'Compact 384 px WebP ideal for large character libraries and mobile quotas.',
    tradeoff: 'Noticeably softer when zoomed full-screen; re-encoding is irreversible.',
  },
  ultra_light: {
    id: 'ultra_light',
    label: 'Ultra Light WebP (256 px)',
    shortLabel: 'Ultra Light',
    maxDim: 256,
    quality: 0.62,
    preserve: false,
    forceReencode: true,
    summary: 'Tiny 256 px WebP portraits maximizing speed and capacity.',
    tradeoff: 'Visible compression on fine portrait details; cannot restore original pixels.',
  },
};

export const MEDIA_PRESET_ORDER: MediaCompressionPreset[] = [
  'preserve',
  'balanced',
  'lightweight',
  'ultra_light',
];

export const OPTIMIZATION_TIERS: Record<OptimizationTier, OptimizationTierConfig> = {
  portable: {
    id: 'portable',
    label: 'Portable',
    tagline: 'Max compatibility with external tools',
    defaultMediaPreset: 'preserve',
    compressIdbStorage: false,
    lazyHydrateThreads: true,
    prefersBinaryExport: false,
    gains: [
      'Originals stay untouched with lossless portrait fidelity.',
      'Plain JSON records and V2/V3 PNG/JSON character card exports stay effortless.',
      'Lazy thread loading keeps boot fast with zero format lock-in.',
    ],
    tradeoffs: [
      'Uses noticeably more browser storage quota for large libraries.',
      'Full exports and backups are larger and slower to transfer.',
    ],
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    tagline: 'Fast, light & safe for everyday use',
    defaultMediaPreset: 'preserve',
    compressIdbStorage: true,
    lazyHydrateThreads: true,
    prefersBinaryExport: true,
    gains: [
      'Portraits stay at original full resolution by default (zero quality loss).',
      'Deflate-compressed IndexedDB records cut text storage by ~60–75%.',
      'Binary .stbl bundles export cleanly alongside portable .stable.json and V2 cards.',
    ],
    tradeoffs: [
      'Original-resolution portraits use more storage until you pick Lightweight or Ultra Light.',
      'Other frontends cannot open .stbl directly — use .stable.json or PNG/JSON to share.',
    ],
  },
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    tagline: 'Maximum speed & minimal footprint',
    defaultMediaPreset: 'ultra_light',
    compressIdbStorage: true,
    lazyHydrateThreads: true,
    prefersBinaryExport: true,
    requiresWarning: true,
    gains: [
      'Aggressive 256 px WebP portraits dramatically shrink media storage.',
      'Full deflate-raw IndexedDB compression keeps massive histories featherweight.',
      'Fastest binary .stbl backup/restore and minimal memory footprint on mobile.',
    ],
    tradeoffs: [
      'Re-encoding existing portraits to 256 px WebP is irreversible.',
      'Fine portrait detail softens noticeably when viewed large.',
      'Primary .stbl backups are Stable-native (you can still export V2 cards anytime).',
    ],
  },
};

export const OPTIMIZATION_TIER_ORDER: OptimizationTier[] = [
  'portable',
  'balanced',
  'ultra',
];

export function getMediaPresetConfig(preset?: MediaCompressionPreset): MediaPresetConfig {
  if (preset && preset in MEDIA_COMPRESSION_PRESETS) {
    return MEDIA_COMPRESSION_PRESETS[preset];
  }
  return MEDIA_COMPRESSION_PRESETS.preserve;
}

export function getOptimizationTierConfig(tier?: OptimizationTier): OptimizationTierConfig {
  if (tier && tier in OPTIMIZATION_TIERS) {
    return OPTIMIZATION_TIERS[tier];
  }
  return OPTIMIZATION_TIERS.balanced;
}

export interface LibraryCompactionInput {
  inlineBase64Count: number;
  inlineBase64Bytes: number;
  avatarAssets: Array<{ id: string; bytes: number; mime: string }>;
  unusedAssetCount: number;
  unusedAssetBytes: number;
  metadataBytes: number;
  compressIdbStorage: boolean;
  mediaPreset: MediaCompressionPreset;
}

export interface LibraryCompactionReport {
  mediaPreset: MediaCompressionPreset;
  inlineItemsToMigrate: number;
  avatarCount: number;
  avatarsLikelyAffected: number;
  unusedAssetsToClean: number;
  currentTotalBytes: number;
  estimatedSavedBytes: number;
  estimatedAfterBytes: number;
  estimatedMetadataSavedBytes: number;
  estimatedMediaSavedBytes: number;
  estimatedGcSavedBytes: number;
}

/**
 * Pure dry-run estimator for "Compact Existing Library Now".
 * Estimates savings without modifying any stored blobs or records.
 */
export function scanLibraryForCompaction(input: LibraryCompactionInput): LibraryCompactionReport {
  const preset = getMediaPresetConfig(input.mediaPreset);
  const inlineMediaBytes = Math.max(0, input.inlineBase64Bytes);
  const unusedBytes = Math.max(0, input.unusedAssetBytes);
  const metadataBytes = Math.max(0, input.metadataBytes);

  // Estimate inline Base64 -> binary Blob savings (~25% base64 overhead removed)
  let estimatedMediaSavedBytes = Math.round(inlineMediaBytes * 0.25);

  let avatarBytesTotal = 0;
  let avatarsLikelyAffected = 0;

  if (!preset.preserve) {
    const thresholdBytes =
      preset.id === 'ultra_light' ? 20 * 1024
        : preset.id === 'lightweight' ? 40 * 1024
          : 90 * 1024;
    const savingsRatioByMime = (mime: string): number => {
      const m = mime.toLowerCase();
      if (m === 'image/png') {
        return preset.id === 'ultra_light' ? 0.78 : preset.id === 'lightweight' ? 0.7 : 0.58;
      }
      if (m === 'image/jpeg') {
        return preset.id === 'ultra_light' ? 0.62 : preset.id === 'lightweight' ? 0.45 : 0.28;
      }
      if (m === 'image/webp') {
        return preset.id === 'ultra_light' ? 0.5 : preset.id === 'lightweight' ? 0.32 : 0.15;
      }
      if (m === 'image/gif') return 0; // preserve animated GIFs
      return preset.id === 'ultra_light' ? 0.65 : preset.id === 'lightweight' ? 0.5 : 0.35;
    };

    for (const asset of input.avatarAssets) {
      avatarBytesTotal += Math.max(0, asset.bytes);
      const ratio = savingsRatioByMime(asset.mime);
      if (ratio > 0 && asset.bytes > thresholdBytes) {
        avatarsLikelyAffected += 1;
        estimatedMediaSavedBytes += Math.round(asset.bytes * ratio);
      }
    }
  } else {
    for (const asset of input.avatarAssets) {
      avatarBytesTotal += Math.max(0, asset.bytes);
    }
  }

  // Estimate deflate-raw metadata savings (~62% for chat JSON)
  const estimatedMetadataSavedBytes = input.compressIdbStorage && metadataBytes >= 1024
    ? Math.round(metadataBytes * 0.62)
    : 0;

  const estimatedGcSavedBytes = unusedBytes;
  const currentTotalBytes = metadataBytes + avatarBytesTotal + inlineMediaBytes + unusedBytes;
  const rawSaved = estimatedMediaSavedBytes + estimatedMetadataSavedBytes + estimatedGcSavedBytes;
  const estimatedSavedBytes = Math.min(currentTotalBytes, Math.max(0, rawSaved));

  return {
    mediaPreset: preset.id,
    inlineItemsToMigrate: input.inlineBase64Count,
    avatarCount: input.avatarAssets.length,
    avatarsLikelyAffected,
    unusedAssetsToClean: input.unusedAssetCount,
    currentTotalBytes,
    estimatedSavedBytes,
    estimatedAfterBytes: Math.max(0, currentTotalBytes - estimatedSavedBytes),
    estimatedMetadataSavedBytes,
    estimatedMediaSavedBytes,
    estimatedGcSavedBytes,
  };
}
