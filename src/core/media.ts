import type { CharacterCard, MediaCompressionPreset } from '../types/sable';
import { isValidFontAssetRef } from './fonts';
import { getMediaPresetConfig } from './mediaPresets';
import { sanitizeMediaUrl } from './safeHtml';

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

const MAX_RAW_AVATAR_BYTES = 12 * 1024 * 1024; // 12 MB raw upload cap
const MAX_FALLBACK_DATA_URL_CHARS = 3 * 1024 * 1024; // 3 MB cap when canvas re-encode fails
const COMPACT_AVATAR_BYTES = 160 * 1024;

function matchesImageMagicBytes(bytes: Uint8Array, mime: string): boolean {
  if (bytes.length < 12) return false;
  if (mime === 'image/png') {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mime === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === 'image/gif') {
    return (
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38 &&
      (bytes[4] === 0x37 || bytes[4] === 0x39) &&
      bytes[5] === 0x61
    );
  }
  if (mime === 'image/webp') {
    return (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  if (mime === 'image/avif') {
    const isFtyp = bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
    return isFtyp && (brand === 'avif' || brand === 'avis');
  }
  return false;
}

async function assertValidImageFileHeader(file: File, mime: string): Promise<void> {
  const headerBuf = await file.slice(0, 16).arrayBuffer();
  if (!matchesImageMagicBytes(new Uint8Array(headerBuf), mime)) {
    throw new Error('File contents do not match a supported raster image header.');
  }
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read file.'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image.'));
    img.src = src;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((b) => resolve(b), mime, quality);
    } else {
      resolve(null);
    }
  });
}

/**
 * Compresses a raster image Blob directly into a compact WebP/JPEG Blob
 * without an intermediate Base64 round-trip. Keeps small animated GIFs intact.
 */
export async function compressImageBlob(
  input: Blob,
  maxDim = 512,
  quality = 0.82,
  alwaysReencodeIfLarge = true,
  forceReencode = false
): Promise<{ blob: Blob; changed: boolean }> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return { blob: input, changed: false };
  }

  const mime = (input.type || '').toLowerCase();
  if (mime === 'image/gif' && input.size <= 2 * 1024 * 1024) {
    return { blob: input, changed: false };
  }
  if (maxDim <= 0) {
    return { blob: input, changed: false };
  }

  const objectUrl = URL.createObjectURL(input);
  try {
    let img: HTMLImageElement;
    try {
      img = await loadImage(objectUrl);
    } catch {
      return { blob: input, changed: false };
    }

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (natW <= 0 || natH <= 0) {
      return { blob: input, changed: false };
    }

    const needsResize = natW > maxDim || natH > maxDim;
    const alreadyCompact =
      !forceReencode &&
      input.size <= COMPACT_AVATAR_BYTES &&
      (mime === 'image/webp' || mime === 'image/jpeg');
    if (!needsResize && (!forceReencode && (!alwaysReencodeIfLarge || alreadyCompact))) {
      return { blob: input, changed: false };
    }

    const scale = needsResize ? maxDim / Math.max(natW, natH) : 1;
    const targetW = Math.max(1, Math.round(natW * scale));
    const targetH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { blob: input, changed: false };
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    let out = await canvasToBlob(canvas, 'image/webp', quality);
    if (!out || out.type !== 'image/webp') {
      // Avoid flattening PNG transparency to opaque black JPEG when WebP is unavailable
      out = mime === 'image/png' ? null : await canvasToBlob(canvas, 'image/jpeg', quality);
    }
    if (out && out.size > 0 && out.size < input.size) {
      return { blob: out, changed: true };
    }
    return { blob: input, changed: false };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Compresses any raster Blob according to the user's selected MediaCompressionPreset.
 * Preserves originals when preset === 'preserve' and never enlarges smaller files.
 */
export async function compressImageBlobWithPreset(
  input: Blob,
  preset: MediaCompressionPreset = 'preserve'
): Promise<{ blob: Blob; changed: boolean }> {
  const cfg = getMediaPresetConfig(preset);
  if (cfg.preserve) {
    return { blob: input, changed: false };
  }
  return compressImageBlob(
    input,
    cfg.maxDim,
    cfg.quality,
    true,
    cfg.forceReencode
  );
}

/**
 * Decodes and compresses an imported PNG/image card File directly as a Blob
 * without reading it into a huge Base64 string first.
 */
export async function compressPngFileToBlob(
  file: Blob,
  preset: MediaCompressionPreset = 'preserve'
): Promise<Blob> {
  const { blob } = await compressImageBlobWithPreset(file, preset);
  return blob;
}

/**
 * Validates and compresses an uploaded image File straight to a compact binary Blob
 * for direct storage in the IndexedDB binary asset store.
 */
export async function compressAvatarFileToBlob(
  file: File,
  maxDimOrPreset: number | MediaCompressionPreset = 'preserve',
  quality = 0.82
): Promise<Blob> {
  const mime = (file.type || '').toLowerCase();
  if (!ALLOWED_IMAGE_MIMES.has(mime)) {
    throw new Error('Unsupported image format. Choose PNG, JPEG, WebP, GIF, or AVIF.');
  }
  if (file.size > MAX_RAW_AVATAR_BYTES) {
    throw new Error('Image is too large (max 12 MB).');
  }
  await assertValidImageFileHeader(file, mime);
  if (mime === 'image/gif' && file.size <= 2 * 1024 * 1024) {
    return file;
  }
  if (typeof maxDimOrPreset === 'string') {
    const { blob } = await compressImageBlobWithPreset(file, maxDimOrPreset);
    return blob;
  }
  const alreadyCompact =
    file.size <= COMPACT_AVATAR_BYTES && (mime === 'image/webp' || mime === 'image/jpeg');
  const { blob } = await compressImageBlob(file, maxDimOrPreset, quality, !alreadyCompact);
  return blob;
}

async function compressDataUrlViaCanvas(
  rawDataUrl: string,
  maxDim: number,
  quality: number,
  alwaysReencodeIfLarge: boolean
): Promise<string> {
  if (typeof document === 'undefined') {
    return rawDataUrl.length <= MAX_FALLBACK_DATA_URL_CHARS ? rawDataUrl : '';
  }

  let img: HTMLImageElement;
  try {
    img = await loadImage(rawDataUrl);
  } catch {
    throw new Error('Image could not be decoded safely.');
  }

  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  if (natW <= 0 || natH <= 0) {
    return rawDataUrl.length <= MAX_FALLBACK_DATA_URL_CHARS ? rawDataUrl : '';
  }

  const needsResize = natW > maxDim || natH > maxDim;
  if (!needsResize && !alwaysReencodeIfLarge) {
    return rawDataUrl;
  }

  const scale = needsResize ? maxDim / Math.max(natW, natH) : 1;
  const targetW = Math.max(1, Math.round(natW * scale));
  const targetH = Math.max(1, Math.round(natH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return rawDataUrl.length <= MAX_FALLBACK_DATA_URL_CHARS ? rawDataUrl : '';
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, targetW, targetH);

  let out = canvas.toDataURL('image/webp', quality);
  if (!out.startsWith('data:image/webp')) {
    out = rawDataUrl.startsWith('data:image/png')
      ? rawDataUrl
      : canvas.toDataURL('image/jpeg', quality);
  }
  return out.length < rawDataUrl.length ? out : rawDataUrl;
}

/**
 * Compresses an already-loaded image data URL (e.g. from a PNG character card import)
 * into a compact WebP/JPEG data URL to keep IndexedDB fast.
 */
export async function compressImageDataUrl(
  rawDataUrl: string,
  maxDim = 512,
  quality = 0.85
): Promise<string> {
  if (!rawDataUrl || !rawDataUrl.startsWith('data:image/')) return rawDataUrl;
  if (/^data:image\/svg\+xml/i.test(rawDataUrl)) return '';
  if (rawDataUrl.startsWith('data:image/gif') && rawDataUrl.length <= 2 * 1024 * 1024) {
    return rawDataUrl;
  }
  if (rawDataUrl.length <= 200 * 1024 && /^data:image\/(webp|jpeg);/i.test(rawDataUrl)) {
    return rawDataUrl;
  }
  try {
    return await compressDataUrlViaCanvas(rawDataUrl, maxDim, quality, rawDataUrl.length > 200 * 1024);
  } catch {
    return '';
  }
}

/**
 * Validates and compresses an uploaded avatar image into a compact WebP/JPEG data URL.
 * Keeps animated GIFs intact up to 2 MB.
 */
export async function compressAvatarFile(
  file: File,
  maxDim = 512,
  quality = 0.85
): Promise<string> {
  const mime = (file.type || '').toLowerCase();
  if (!ALLOWED_IMAGE_MIMES.has(mime)) {
    throw new Error('Unsupported image format. Choose PNG, JPEG, WebP, GIF, or AVIF.');
  }
  if (file.size > MAX_RAW_AVATAR_BYTES) {
    throw new Error('Image is too large (max 12 MB).');
  }
  await assertValidImageFileHeader(file, mime);

  // Preserve small GIFs (likely animated) as-is
  if (mime === 'image/gif' && file.size <= 2 * 1024 * 1024) {
    return readFileAsDataUrl(file);
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const alreadyCompact =
    file.size <= COMPACT_AVATAR_BYTES && (mime === 'image/webp' || mime === 'image/jpeg');
  return compressDataUrlViaCanvas(rawDataUrl, maxDim, quality, !alreadyCompact);
}

export interface CardGalleryEntry {
  id: string;
  src: string;
  label: string;
  source: string;
}

const CARD_GALLERY_IMAGE_REGEX =
  /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;

export function collectCardImages(
  char: CharacterCard,
  forbidExternalMedia = false
): CardGalleryEntry[] {
  const seen = new Set<string>();
  const out: CardGalleryEntry[] = [];

  const push = (rawSrc: string | undefined, label: string, source: string) => {
    const clean = rawSrc?.trim();
    if (!clean) return;
    const dedupeKey = clean.toLowerCase();
    if (seen.has(dedupeKey)) return;
    const validAssetRef = isValidFontAssetRef(clean);
    const sanitized = validAssetRef ? null : sanitizeMediaUrl(clean);
    if (!validAssetRef && !sanitized) return;
    if (forbidExternalMedia && sanitized?.isExternal) return;
    seen.add(dedupeKey);
    out.push({
      id: `${source}-${out.length}`,
      src: validAssetRef ? clean : sanitized!.safeUrl,
      label,
      source,
    });
  };

  push(char.avatar, 'Primary Avatar', 'Avatar');

  if (Array.isArray(char.assets)) {
    for (const asset of char.assets) {
      if (
        asset?.uri &&
        (asset.type === 'icon' ||
          asset.type === 'emotion' ||
          asset.type === 'background' ||
          asset.type === 'user_icon' ||
          !asset.type)
      ) {
        push(asset.uri, asset.name || asset.type || 'Asset', asset.type ? asset.type : 'Asset');
      }
    }
  }

  const scanText = (text: string | undefined, source: string) => {
    if (!text) return;
    CARD_GALLERY_IMAGE_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = CARD_GALLERY_IMAGE_REGEX.exec(text)) !== null) {
      const alt = (m[1] || '').trim();
      const url = (m[2] || m[3] || '').trim();
      push(url, alt || `${source} image`, source);
    }
  };

  scanText(char.first_mes, 'Greeting');
  (char.alternate_greetings ?? []).forEach((g, idx) => scanText(g, `Alt Greeting ${idx + 1}`));
  scanText(char.creator_notes, 'Creator Notes');
  scanText(char.description, 'Description');

  return out;
}

/**
 * Triggers a browser file download and defers revoking the object URL so
 * Safari and mobile browsers never cancel the download prematurely.
 */
export function deferredDownload(
  filename: string,
  content: BlobPart,
  mime = 'application/json;charset=utf-8'
): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 3000);
}
