/**
 * Lightweight runtime schema validation at untrusted import/archive boundaries
 * using Valibot (~1.4 KB gzipped, tree-shakable, zero eval/new Function).
 */
import * as v from 'valibot';

export const SAFE_ASSET_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function isValidAssetId(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  if (!SAFE_ASSET_ID_RE.test(id)) return false;
  if (id.includes('..')) return false;
  return true;
}

const SafeAssetIdSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(128),
  v.regex(SAFE_ASSET_ID_RE, 'Asset ID contains unsupported characters.'),
  v.check((val) => !val.includes('..'), 'Asset ID cannot contain parent traversal.')
);

const StblAssetDescriptorSchema = v.object({
  id: SafeAssetIdSchema,
  mime: v.pipe(v.string(), v.maxLength(128)),
  bytes: v.custom<Uint8Array>(
    (input) => input instanceof Uint8Array && input.byteLength > 0,
    'Asset payload must be non-empty binary bytes.'
  ),
  sha256: v.optional(
    v.custom<Uint8Array>(
      (input) => input instanceof Uint8Array && (input.byteLength === 0 || input.byteLength === 32),
      'Asset SHA-256 digest must be 32 bytes.'
    )
  ),
});

const CharacterRecordSchema = v.looseObject({
  id: v.pipe(v.string(), v.minLength(1)),
  name: v.optional(v.string()),
  tags: v.optional(v.array(v.string())),
});

const MessageRecordSchema = v.looseObject({
  role: v.optional(v.picklist(['user', 'assistant', 'system'])),
  swipes: v.optional(v.array(v.string())),
  activeSwipeIndex: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
});

const ThreadRecordSchema = v.looseObject({
  id: v.pipe(v.string(), v.minLength(1)),
  characterId: v.optional(v.string()),
  personaId: v.optional(v.string()),
  messages: v.array(MessageRecordSchema),
});

const PersonaRecordSchema = v.looseObject({
  id: v.pipe(v.string(), v.minLength(1)),
  name: v.optional(v.string()),
  description: v.optional(v.string()),
});

const PresetRecordSchema = v.looseObject({
  id: v.pipe(v.string(), v.minLength(1)),
  name: v.optional(v.string()),
  temperature: v.optional(v.number()),
  topP: v.optional(v.number()),
  maxTokens: v.optional(v.number()),
});

const LoreBookRecordSchema = v.looseObject({
  entries: v.array(v.looseObject({})),
});

const EndpointConfigSchema = v.looseObject({
  baseUrl: v.optional(v.string()),
  model: v.optional(v.string()),
  apiKey: v.optional(v.string()),
  secretId: v.optional(v.string()),
  directBrowser: v.optional(v.boolean()),
  samplerMode: v.optional(v.picklist(['auto', 'extended', 'strict-openai'])),
});

const BackendConfigSchema = v.looseObject({
  activeBackend: v.optional(v.picklist(['gemini', 'anthropic', 'llamacpp', 'openai'])),
  geminiModel: v.optional(v.string()),
  anthropic: v.optional(EndpointConfigSchema),
  llamaCpp: v.optional(EndpointConfigSchema),
  openaiCompat: v.optional(EndpointConfigSchema),
  connectionProfiles: v.optional(
    v.array(
      v.looseObject({
        id: v.pipe(v.string(), v.minLength(1)),
        name: v.string(),
      })
    )
  ),
});

const SettingsSchema = v.looseObject({
  theme: v.optional(v.string()),
  customCss: v.optional(v.pipe(v.string(), v.maxLength(200_000))),
  proseFontSize: v.optional(v.number()),
  proseLineHeight: v.optional(v.number()),
  forbidExternalMedia: v.optional(v.boolean()),
  quickReplies: v.optional(
    v.array(
      v.looseObject({
        id: v.string(),
        label: v.string(),
        command: v.string(),
      })
    )
  ),
  regexRules: v.optional(
    v.array(
      v.looseObject({
        id: v.string(),
        pattern: v.string(),
        placements: v.array(v.string()),
      })
    )
  ),
  customFonts: v.optional(
    v.array(
      v.looseObject({
        id: v.pipe(v.string(), v.minLength(1)),
        familyName: v.string(),
        dataUrl: v.string(),
        format: v.picklist(['woff2', 'woff', 'ttf', 'otf']),
      })
    )
  ),
});

const BackupEnvelopeSchema = v.looseObject({
  characters: v.optional(v.array(CharacterRecordSchema)),
  threads: v.optional(v.array(ThreadRecordSchema)),
  personas: v.optional(v.array(PersonaRecordSchema)),
  personaGroups: v.optional(v.array(v.string())),
  presets: v.optional(v.array(PresetRecordSchema)),
  standaloneBooks: v.optional(v.array(LoreBookRecordSchema)),
  activeGlobalBookIds: v.optional(v.array(v.string())),
  managedTags: v.optional(v.array(v.string())),
  globalBook: v.optional(LoreBookRecordSchema),
  globalLoreSettings: v.optional(v.looseObject({})),
  backendConfig: v.optional(BackendConfigSchema),
  settings: v.optional(SettingsSchema),
  activeCharacterId: v.optional(v.string()),
  activeThreadId: v.optional(v.string()),
  activePresetId: v.optional(v.string()),
  defaultPersonaId: v.optional(v.string()),
});

export type BackupValidationResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: string };

/**
 * Validates the top-level structure of an imported `.stbl` or `.json` workspace backup
 * before any normalization or IndexedDB writes occur.
 */
export function validateBackupPayload(input: unknown): BackupValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Backup file must contain a JSON workspace object.' };
  }
  const parsed = v.safeParse(BackupEnvelopeSchema, input);
  if (!parsed.success) {
    const first = parsed.issues[0];
    const path = first.path?.map((p) => String(p.key)).join('.') || 'backup';
    return {
      ok: false,
      error: `Invalid backup structure at "${path}": ${first.message}`,
    };
  }
  const data = parsed.output as Record<string, unknown>;
  const hasAnySection =
    Array.isArray(data.characters) ||
    Array.isArray(data.threads) ||
    Array.isArray(data.personas) ||
    Array.isArray(data.personaGroups) ||
    Array.isArray(data.presets) ||
    Array.isArray(data.standaloneBooks) ||
    Array.isArray(data.activeGlobalBookIds) ||
    Array.isArray(data.managedTags) ||
    Boolean(data.globalBook && typeof data.globalBook === 'object') ||
    Boolean(data.globalLoreSettings && typeof data.globalLoreSettings === 'object') ||
    Boolean(data.backendConfig && typeof data.backendConfig === 'object') ||
    Boolean(data.settings && typeof data.settings === 'object');
  if (!hasAnySection) {
    return {
      ok: false,
      error: 'Backup file does not contain any recognizable workspace sections.',
    };
  }
  return { ok: true, data };
}

export const SAFE_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

export const SAFE_FONT_MIME_TYPES = new Set([
  'font/woff2',
  'font/woff',
  'font/ttf',
  'font/otf',
  'application/font-woff',
  'application/font-woff2',
  'application/x-font-ttf',
  'application/x-font-truetype',
  'application/x-font-opentype',
  'application/vnd.ms-fontobject',
]);

function normalizeMimeType(raw: string): string {
  return raw.split(';')[0].trim().toLowerCase();
}

/**
 * Sniffs known raster image and font magic bytes so disguised HTML/SVG/script payloads
 * cannot be restored under an allowed MIME type.
 */
export function sniffBinaryMime(bytes: Uint8Array): string | null {
  if (bytes.byteLength >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return 'image/png';
    }
  }
  if (bytes.byteLength >= 3) {
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
  }
  if (bytes.byteLength >= 6) {
    // GIF87a / GIF89a
    if (
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38 &&
      (bytes[4] === 0x37 || bytes[4] === 0x39) &&
      bytes[5] === 0x61
    ) {
      return 'image/gif';
    }
  }
  if (bytes.byteLength >= 12) {
    // WebP: RIFF....WEBP
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
    // AVIF: ....ftyp(avif|avis) — exclude generic HEIF/ISO-BMFF brands (mif1/msf1)
    if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
      const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
      if (brand === 'avif' || brand === 'avis') {
        return 'image/avif';
      }
    }
  }
  if (bytes.byteLength >= 4) {
    // WOFF2: wOF2
    if (bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x32) {
      return 'font/woff2';
    }
    // WOFF: wOFF
    if (bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x46) {
      return 'font/woff';
    }
    // OTF: OTTO
    if (bytes[0] === 0x4f && bytes[1] === 0x54 && bytes[2] === 0x54 && bytes[3] === 0x4f) {
      return 'font/otf';
    }
    // TTF: 00 01 00 00 or 'true'
    if (
      (bytes[0] === 0x00 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00) ||
      (bytes[0] === 0x74 && bytes[1] === 0x72 && bytes[2] === 0x75 && bytes[3] === 0x65)
    ) {
      return 'font/ttf';
    }
  }
  // EOT: embedded OpenType magic 'LP' (0x4C 0x50) at bytes 34-35 with matching size header
  if (bytes.byteLength >= 36 && bytes[34] === 0x4c && bytes[35] === 0x50) {
    return 'application/vnd.ms-fontobject';
  }
  return null;
}

export function validateSafeAssetMimeAndBytes(
  declaredMime: string,
  bytes: Uint8Array
): { ok: true; mime: string } | { ok: false; error: string } {
  const mime = normalizeMimeType(declaredMime || '');
  const isAllowedImage = SAFE_IMAGE_MIME_TYPES.has(mime);
  const isAllowedFont = SAFE_FONT_MIME_TYPES.has(mime);
  if (!isAllowedImage && !isAllowedFont) {
    return {
      ok: false,
      error: `Blocked unsupported or unsafe asset MIME type "${mime || 'unknown'}". Only raster images and web fonts are allowed.`,
    };
  }
  const sniffed = sniffBinaryMime(bytes);
  if (!sniffed) {
    return {
      ok: false,
      error: `Asset bytes do not match a valid raster image or font signature for "${mime}".`,
    };
  }
  const sniffedIsImage = SAFE_IMAGE_MIME_TYPES.has(sniffed);
  const sniffedIsFont = SAFE_FONT_MIME_TYPES.has(sniffed);
  if ((isAllowedImage && !sniffedIsImage) || (isAllowedFont && !sniffedIsFont)) {
    return {
      ok: false,
      error: `Asset MIME type "${mime}" does not match binary signature "${sniffed}".`,
    };
  }
  // Prefer canonical sniffed MIME so e.g. image/png cannot masquerade as image/webp
  return { ok: true, mime: sniffed };
}

/**
 * Validates binary asset descriptors extracted from a `.stbl` archive before
 * persisting any blob into IndexedDB.
 */
export function validateStblAssetDescriptors(
  assets: unknown
): { ok: true } | { ok: false; error: string } {
  if (!Array.isArray(assets)) {
    return { ok: false, error: 'Archive asset list is malformed.' };
  }
  const seenIds = new Set<string>();
  for (let i = 0; i < assets.length; i++) {
    const item = assets[i];
    const parsed = v.safeParse(StblAssetDescriptorSchema, item);
    if (!parsed.success) {
      const first = parsed.issues[0];
      return {
        ok: false,
        error: `Invalid media asset entry #${i + 1}: ${first.message}`,
      };
    }
    if (seenIds.has(parsed.output.id)) {
      return {
        ok: false,
        error: `Duplicate media asset ID "${parsed.output.id}" in archive.`,
      };
    }
    const mimeCheck = validateSafeAssetMimeAndBytes(parsed.output.mime, parsed.output.bytes);
    if (!mimeCheck.ok) {
      return {
        ok: false,
        error: `Rejected media asset "${parsed.output.id}": ${mimeCheck.error}`,
      };
    }
    seenIds.add(parsed.output.id);
  }
  return { ok: true };
}
