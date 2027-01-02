import type { CharacterAsset, CharacterBook, CharacterCard, LoreEntry, LorePosition, LoreSelectiveLogic, OptimizationTier, PromptRole } from '../types/sable';
import { safeJsonParse, stripPrototypeKeys } from './coreUtils';
import { crc32, decodeStblBundle, encodeStblBundle, sha256Bytes, type StblBinaryAsset } from './stbl';

export { stripPrototypeKeys };

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_PNG_BYTES = 20 * 1024 * 1024;
const MAX_CHUNK_BYTES = 8 * 1024 * 1024;
const MAX_TAGS = 500;
const MAX_TAG_LENGTH = 100;
const MAX_ALT_GREETINGS = 200;
const MAX_LOREBOOK_ENTRIES = 2000;

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, '');
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(cleaned, 'base64'));
  }
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function parseLorePosition(raw: unknown): LorePosition {
  if (raw === 0 || raw === 'before_char') return 'before_char';
  if (raw === 1 || raw === 'after_char') return 'after_char';
  if (raw === 2 || raw === 'before_example') return 'before_example';
  if (raw === 3 || raw === 'after_example') return 'after_example';
  if (raw === 4 || raw === 'at_depth') return 'at_depth';
  return 'before_char';
}

function parsePromptRole(raw: unknown): PromptRole {
  if (raw === 'user' || raw === 1) return 'user';
  if (raw === 'assistant' || raw === 2) return 'assistant';
  return 'system';
}

function parseSafeOrder(raw: unknown, fallback: number): number {
  const num = Number(raw);
  return raw !== undefined && raw !== null && raw !== '' && Number.isFinite(num) ? num : fallback;
}

function normalizeLoreEntry(raw: Record<string, unknown>, index: number): LoreEntry {
  const keys =
    Array.isArray(raw.keys) && raw.keys.length > 0
      ? raw.keys.map((k) => String(k))
      : Array.isArray(raw.key) && raw.key.length > 0
        ? raw.key.map((k) => String(k))
        : typeof raw.key === 'string'
          ? raw.key.split(',').map((s) => s.trim()).filter(Boolean)
          : [];
  const secondaryKeys = Array.isArray(raw.secondary_keys)
    ? raw.secondary_keys.map((k) => String(k))
    : Array.isArray(raw.keysecondary)
      ? raw.keysecondary.map((k) => String(k))
      : [];

  const ext =
    raw.extensions && typeof raw.extensions === 'object'
      ? (raw.extensions as Record<string, unknown>)
      : {};

  const enabled =
    typeof raw.enabled === 'boolean'
      ? raw.enabled
      : typeof raw.disable === 'boolean'
        ? !raw.disable
        : true;

  const logicRaw = raw.selective_logic ?? raw.selectiveLogic ?? ext.selectiveLogic;
  const selectiveLogic: LoreSelectiveLogic =
    logicRaw === 1 || logicRaw === 2 || logicRaw === 3 ? logicRaw : 0;

  const probRaw = raw.probability ?? ext.probability;
  const probability =
    typeof probRaw === 'number' && Number.isFinite(probRaw)
      ? Math.max(0, Math.min(100, Math.round(probRaw)))
      : 100;

  const depthRaw = raw.depth ?? ext.depth;
  const depth =
    typeof depthRaw === 'number' && Number.isFinite(depthRaw)
      ? Math.max(0, Math.min(1000, Math.floor(depthRaw)))
      : 4;

  const roleRaw = raw.role ?? ext.role;
  const stickyRaw = raw.sticky ?? ext.sticky;
  const cooldownRaw = raw.cooldown ?? ext.cooldown;
  const delayRaw = raw.delay ?? ext.delay;

  const rawName = typeof raw.name === 'string' ? raw.name.trim() : '';
  const rawComment = typeof raw.comment === 'string' ? raw.comment : '';

  const rawPersonaIds = ext.stable_persona_ids;
  const personaIds = Array.isArray(rawPersonaIds)
    ? rawPersonaIds.map((p) => String(p).trim()).filter(Boolean)
    : undefined;

  return {
    id: String(raw.id ?? raw.uid ?? `lore-${index}`),
    ...(rawName ? { name: rawName } : {}),
    ...(rawComment ? { comment: rawComment } : {}),
    keys,
    secondary_keys: secondaryKeys,
    content: String(raw.content ?? ''),
    enabled,
    is_constant: Boolean(raw.is_constant ?? raw.constant ?? ext.constant ?? false),
    insertion_order: parseSafeOrder(raw.insertion_order ?? raw.order, (index + 1) * 10),
    case_sensitive: Boolean(raw.case_sensitive ?? raw.caseSensitive ?? ext.case_sensitive ?? false),
    position: parseLorePosition(raw.position ?? ext.position),
    depth,
    role: parsePromptRole(roleRaw),
    selective_logic: selectiveLogic,
    use_regex: Boolean(raw.use_regex ?? raw.useRegex ?? ext.useRegex ?? false),
    match_whole_words: Boolean(raw.match_whole_words ?? raw.matchWholeWords ?? ext.match_whole_words ?? false),
    probability,
    sticky:
      typeof stickyRaw === 'number' && Number.isFinite(stickyRaw) && stickyRaw > 0
        ? Math.min(10_000, Math.floor(stickyRaw))
        : 0,
    cooldown:
      typeof cooldownRaw === 'number' && Number.isFinite(cooldownRaw) && cooldownRaw > 0
        ? Math.min(10_000, Math.floor(cooldownRaw))
        : 0,
    delay:
      typeof delayRaw === 'number' && Number.isFinite(delayRaw) && delayRaw > 0
        ? Math.min(10_000, Math.floor(delayRaw))
        : 0,
    exclude_recursion: Boolean(raw.exclude_recursion ?? raw.excludeRecursion ?? ext.exclude_recursion ?? false),
    prevent_recursion: Boolean(raw.prevent_recursion ?? raw.preventRecursion ?? ext.prevent_recursion ?? false),
    ...(personaIds && personaIds.length > 0 ? { personaIds } : {}),
    extensions: ext,
  };
}

function normalizeCharacterBook(raw: unknown): CharacterBook {
  if (!raw || typeof raw !== 'object') {
    return {
      name: 'Character Lorebook',
      description: '',
      scan_depth: 12,
      token_budget: 900,
      recursive_scanning: false,
      entries: [],
      extensions: {},
    };
  }
  const obj = raw as Record<string, unknown>;
  const rawEntries = Array.isArray(obj.entries)
    ? obj.entries
    : obj.entries && typeof obj.entries === 'object'
      ? Object.values(obj.entries as Record<string, unknown>)
      : [];
  return {
    ...(typeof obj.id === 'string' && obj.id ? { id: obj.id } : {}),
    name: typeof obj.name === 'string' ? obj.name : 'Character Lorebook',
    description: typeof obj.description === 'string' ? obj.description : '',
    scan_depth:
      typeof obj.scan_depth === 'number' && Number.isFinite(obj.scan_depth) && obj.scan_depth > 0
        ? Math.max(1, Math.min(200, Math.floor(obj.scan_depth)))
        : 12,
    token_budget:
      typeof obj.token_budget === 'number' && Number.isFinite(obj.token_budget) && obj.token_budget > 0
        ? Math.max(50, Math.min(64_000, Math.floor(obj.token_budget)))
        : 900,
    recursive_scanning: Boolean(obj.recursive_scanning ?? false),
    entries: rawEntries
      .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
      .slice(0, MAX_LOREBOOK_ENTRIES)
      .map((e, i) => normalizeLoreEntry(e, i)),
    extensions:
      obj.extensions && typeof obj.extensions === 'object'
        ? (obj.extensions as Record<string, unknown>)
        : {},
  };
}

function looksLikeCreatorBio(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 80) return false;
  const hasRichMarkup = /https?:\/\/|<\/?[a-z][^>]*>|^#{1,4}\s|\[[^\]]+\]\([^)]+\)/im.test(trimmed);
  const hasBioMarkers =
    /\b(tw|cw|trigger warning|content warning|discord|ko-?fi|patreon|art by|credit|bot by|more bots|welcome to my bot|anypov|fempov|malepov|author'?s? note|creator'?s? note|enjoy playing)\b/i.test(
      trimmed
    );
  // Only classify as creator bio when explicit bio/markup signals exist — never wipe ordinary character personalities.
  return hasRichMarkup && hasBioMarkers;
}

function hasExternalBioSignals(
  personality: string,
  creatorNotes: string,
  root: Record<string, unknown>,
  data: Record<string, unknown>,
  extensions: Record<string, unknown>
): boolean {
  if (!personality.trim()) return false;
  if (!creatorNotes.trim() && looksLikeCreatorBio(personality)) return true;
  const hasExternalSource = Boolean(
    String(extensions.creator_url ?? data.creator_url ?? extensions.source ?? data.source ?? root.source ?? '').trim()
  );
  if (hasExternalSource && looksLikeCreatorBio(personality)) {
    return true;
  }
  return false;
}

export function normalizeCardJson(
  parsed: unknown,
  options?: { id?: string; avatar?: string }
): CharacterCard {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid character card JSON payload.');
  }
  const sanitized = stripPrototypeKeys(parsed);
  const root = sanitized as Record<string, unknown>;
  const isV2orV3 =
    (root.spec === 'chara_card_v2' || root.spec === 'chara_card_v3') &&
    root.data &&
    typeof root.data === 'object';
  const data = isV2orV3 ? (root.data as Record<string, unknown>) : root;

  const name = String(data.name ?? '').trim();
  if (!name) {
    throw new Error('Character card is missing a required "name" field.');
  }

  const extensions =
    data.extensions && typeof data.extensions === 'object'
      ? (data.extensions as Record<string, unknown>)
      : {};

  let personality = String(data.personality ?? '');
  let creatorNotes = String(data.creator_notes ?? '');

  if (hasExternalBioSignals(personality, creatorNotes, root, data, extensions)) {
    creatorNotes = creatorNotes.trim()
      ? `${creatorNotes.trim()}\n\n${personality.trim()}`
      : personality.trim();
    personality = '';
  }

  const rawTitle = String(
    data.title ?? extensions.stable_title ?? extensions.sable_title ?? extensions.card_title ?? ''
  ).trim();
  const creator = String(data.creator ?? root.creator ?? '').trim();
  const characterVersion = String(
    data.character_version ?? root.character_version ?? ''
  ).trim();

  const rawTalk = Number(extensions.talkativeness ?? data.talkativeness);
  const talkativeness = Number.isFinite(rawTalk)
    ? Math.max(0, Math.min(1, rawTalk))
    : undefined;

  const isV3 = root.spec === 'chara_card_v3' || root.spec_version === '3.0';
  const rawNickname = String(data.nickname ?? '').trim();
  const groupOnlyGreetings = Array.isArray(data.group_only_greetings)
    ? data.group_only_greetings
        .map((g) => String(g))
        .filter((g) => g.trim().length > 0)
        .slice(0, MAX_ALT_GREETINGS)
    : undefined;
  const rawAssets = Array.isArray(data.assets) ? data.assets : [];
  const assets: CharacterAsset[] = [];
  for (const item of rawAssets.slice(0, 200)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const uri = typeof rec.uri === 'string' ? rec.uri.trim() : '';
    const type = typeof rec.type === 'string' ? rec.type.trim().slice(0, 64) : 'icon';
    const assetName = typeof rec.name === 'string' ? rec.name.trim().slice(0, 128) : 'main';
    const ext = typeof rec.ext === 'string' ? rec.ext.trim().slice(0, 16) : 'png';
    if (!uri) continue;
    // Allow only safe URIs (embedded://, idb-asset://, ccdefault:, https://, data:image/*)
    if (
      /^(javascript|vbscript|file):/i.test(uri) ||
      (uri.toLowerCase().startsWith('data:') && !/^data:image\/(png|jpeg|webp|gif|avif);base64,/i.test(uri))
    ) {
      continue;
    }
    assets.push({ type, uri, name: assetName, ext });
  }
  const source = Array.isArray(data.source)
    ? data.source.map((s) => String(s).trim()).filter(Boolean).slice(0, 50)
    : undefined;
  let creatorNotesMultilingual: Record<string, string> | undefined;
  if (data.creator_notes_multilingual && typeof data.creator_notes_multilingual === 'object' && !Array.isArray(data.creator_notes_multilingual)) {
    const out: Record<string, string> = {};
    for (const [lang, note] of Object.entries(data.creator_notes_multilingual as Record<string, unknown>)) {
      const k = lang.trim().slice(0, 20);
      if (k && typeof note === 'string') out[k] = note;
    }
    if (Object.keys(out).length > 0) creatorNotesMultilingual = out;
  }
  const creationDate =
    typeof data.creation_date === 'number' && Number.isFinite(data.creation_date) && data.creation_date > 0
      ? Math.floor(data.creation_date)
      : undefined;
  const modificationDate =
    typeof data.modification_date === 'number' && Number.isFinite(data.modification_date) && data.modification_date > 0
      ? Math.floor(data.modification_date)
      : undefined;

  return {
    id: options?.id ?? `char-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    spec: isV3 ? 'chara_card_v3' : 'chara_card_v2',
    spec_version: isV3 ? '3.0' : '2.0',
    name,
    ...(rawTitle ? { title: rawTitle } : {}),
    ...(rawNickname ? { nickname: rawNickname } : {}),
    description: String(data.description ?? ''),
    personality,
    scenario: String(data.scenario ?? ''),
    first_mes: String(data.first_mes ?? `Hello, {user}.`),
    alternate_greetings: Array.isArray(data.alternate_greetings)
      ? data.alternate_greetings
          .map((g) => String(g))
          .filter((g) => g.trim().length > 0)
          .slice(0, MAX_ALT_GREETINGS)
      : [],
    ...(groupOnlyGreetings && groupOnlyGreetings.length > 0 ? { group_only_greetings: groupOnlyGreetings } : {}),
    ...(assets.length > 0 ? { assets } : {}),
    ...(source && source.length > 0 ? { source } : {}),
    ...(creatorNotesMultilingual ? { creator_notes_multilingual: creatorNotesMultilingual } : {}),
    ...(creationDate !== undefined ? { creation_date: creationDate } : {}),
    ...(modificationDate !== undefined ? { modification_date: modificationDate } : {}),
    mes_example: String(data.mes_example ?? ''),
    system_prompt: String(data.system_prompt ?? ''),
    post_history_instructions: String(data.post_history_instructions ?? ''),
    ...(creator ? { creator } : {}),
    ...(characterVersion ? { character_version: characterVersion } : {}),
    ...(talkativeness !== undefined ? { talkativeness } : {}),
    creator_notes: creatorNotes,
    tags: Array.isArray(data.tags)
      ? data.tags
          .map((t) => String(t).trim().slice(0, MAX_TAG_LENGTH))
          .filter(Boolean)
          .slice(0, MAX_TAGS)
      : [],
    avatar: options?.avatar ?? '',
    character_book: normalizeCharacterBook(data.character_book),
    extensions,
    updatedAt: Date.now(),
  };
}

/**
 * Merges standalone/linked lorebooks into a copy of a base CharacterBook for export,
 * deduplicating entries by id or normalized (keys + content) signature.
 */
export function mergeBooksForExport(
  baseBook: CharacterBook,
  extraBooks: CharacterBook[]
): CharacterBook {
  const seenIds = new Set<string>();
  const seenSigs = new Set<string>();
  const entries: CharacterBook['entries'] = [];

  const addEntry = (e: CharacterBook['entries'][number]) => {
    const keySig = `${(e.keys ?? []).map((k) => k.trim().toLowerCase()).sort().join('|')}::${(e.content ?? '').trim().toLowerCase()}`;
    if (e.id && seenIds.has(e.id)) return;
    if (keySig !== '::' && seenSigs.has(keySig)) return;
    if (e.id) seenIds.add(e.id);
    if (keySig !== '::') seenSigs.add(keySig);
    entries.push({ ...e });
  };

  for (const e of baseBook.entries ?? []) addEntry(e);
  for (const book of extraBooks) {
    if (!book || book.format === 'script') continue;
    for (const e of book.entries ?? []) addEntry(e);
  }

  return {
    ...baseBook,
    entries,
  };
}

export function toCharaCardV2Object(card: CharacterCard) {
  const extensions: Record<string, unknown> = { ...(card.extensions ?? {}) };
  if (card.title?.trim()) {
    extensions.stable_title = card.title.trim();
    delete extensions.sable_title;
  } else {
    delete extensions.stable_title;
    delete extensions.sable_title;
  }
  if (typeof card.talkativeness === 'number' && Number.isFinite(card.talkativeness)) {
    extensions.talkativeness = card.talkativeness;
  }

  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: card.name,
      description: card.description,
      personality: card.personality,
      scenario: card.scenario,
      first_mes: card.first_mes,
      alternate_greetings: card.alternate_greetings,
      mes_example: card.mes_example,
      system_prompt: card.system_prompt,
      post_history_instructions: card.post_history_instructions,
      creator: card.creator ?? '',
      character_version: card.character_version ?? '',
      creator_notes: card.creator_notes,
      tags: card.tags,
      character_book: {
        name: card.character_book.name ?? `${card.name} Lore`,
        description: card.character_book.description ?? '',
        scan_depth: card.character_book.scan_depth,
        token_budget: card.character_book.token_budget,
        recursive_scanning: card.character_book.recursive_scanning,
        extensions: card.character_book.extensions ?? {},
        entries: card.character_book.entries.map((e) => ({
          id: e.id,
          name: e.name ?? '',
          comment: e.comment ?? '',
          keys: e.keys,
          secondary_keys: e.secondary_keys,
          content: e.content,
          enabled: e.enabled,
          is_constant: e.is_constant,
          constant: e.is_constant,
          insertion_order: e.insertion_order,
          case_sensitive: e.case_sensitive,
          position: e.position,
          depth: e.depth ?? 4,
          role: e.role ?? 'system',
          selective_logic: e.selective_logic ?? 0,
          use_regex: Boolean(e.use_regex),
          match_whole_words: Boolean(e.match_whole_words),
          probability: e.probability ?? 100,
          sticky: e.sticky ?? 0,
          cooldown: e.cooldown ?? 0,
          delay: e.delay ?? 0,
          exclude_recursion: Boolean(e.exclude_recursion),
          prevent_recursion: Boolean(e.prevent_recursion),
          extensions: {
            ...(e.extensions ?? {}),
            ...(e.personaIds && e.personaIds.length > 0
              ? { stable_persona_ids: e.personaIds }
              : {}),
          },
        })),
      },
      extensions,
    },
  };
}

/**
 * Serializes a CharacterCard to a spec-compliant Character Card V3 object
 * preserving nickname, group_only_greetings, assets, source, multilingual notes, and timestamps.
 */
export function toCharaCardV3Object(card: CharacterCard) {
  const v2 = toCharaCardV2Object(card);
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    spec: 'chara_card_v3' as const,
    spec_version: '3.0' as const,
    data: {
      ...v2.data,
      ...(card.nickname?.trim() ? { nickname: card.nickname.trim() } : {}),
      group_only_greetings: Array.isArray(card.group_only_greetings)
        ? card.group_only_greetings.filter((g) => g.trim().length > 0)
        : [],
      ...(Array.isArray(card.assets) && card.assets.length > 0 ? { assets: card.assets } : {}),
      ...(Array.isArray(card.source) && card.source.length > 0 ? { source: card.source } : {}),
      ...(card.creator_notes_multilingual && Object.keys(card.creator_notes_multilingual).length > 0
        ? { creator_notes_multilingual: card.creator_notes_multilingual }
        : {}),
      creation_date: card.creation_date ?? nowSec,
      modification_date: nowSec,
    },
  };
}

export function cardHasV3Fields(card: CharacterCard): boolean {
  return (
    card.spec === 'chara_card_v3' ||
    card.spec_version === '3.0' ||
    Boolean(card.nickname?.trim()) ||
    Boolean(card.group_only_greetings && card.group_only_greetings.length > 0) ||
    Boolean(card.assets && card.assets.length > 0) ||
    Boolean(card.source && card.source.length > 0) ||
    Boolean(card.creator_notes_multilingual && Object.keys(card.creator_notes_multilingual).length > 0)
  );
}

function decodeItxtChunk(chunkData: Uint8Array, latin1: TextDecoder, utf8: TextDecoder): { keyword: string; text: string } | null {
  const kwEnd = chunkData.indexOf(0);
  if (kwEnd <= 0 || kwEnd + 2 >= chunkData.length) return null;
  const keyword = latin1.decode(chunkData.subarray(0, kwEnd)).toLowerCase();
  const compFlag = chunkData[kwEnd + 1];
  if (compFlag !== 0) return null; // Compressed iTXt handled by async extractor if needed
  let p = kwEnd + 3; // skip compFlag + compMethod
  const langEnd = chunkData.indexOf(0, p);
  if (langEnd < 0) return null;
  p = langEnd + 1;
  const transEnd = chunkData.indexOf(0, p);
  if (transEnd < 0) return null;
  p = transEnd + 1;
  return { keyword, text: utf8.decode(chunkData.subarray(p)).trim() };
}

export function extractCardFromPng(pngBytes: Uint8Array, avatarDataUrl = ''): CharacterCard {
  if (pngBytes.byteLength > MAX_PNG_BYTES) {
    throw new Error('PNG file exceeds the 20 MB safety limit.');
  }
  if (!isPng(pngBytes)) {
    throw new Error('Selected file is not a valid PNG image.');
  }

  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  const latin1 = new TextDecoder('latin1');
  let offset = 8;
  let v2JsonStr: string | null = null;
  let v3JsonStr: string | null = null;

  while (offset + 12 <= pngBytes.length) {
    const length = view.getUint32(offset, false);
    if (length > MAX_CHUNK_BYTES) {
      throw new Error('PNG metadata chunk exceeds safety limit.');
    }
    const type = latin1.decode(pngBytes.subarray(offset + 4, offset + 8));
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > pngBytes.length) break;

    if (type === 'tEXt' || type === 'iTXt') {
      const storedCrc = view.getUint32(dataEnd, false);
      const computedCrc = crc32(pngBytes.subarray(offset + 4, dataEnd));
      if (storedCrc !== computedCrc) {
        throw new Error(`PNG "${type}" metadata chunk failed CRC integrity verification.`);
      }
    }

    if (type === 'tEXt') {
      const chunkData = pngBytes.subarray(dataStart, dataEnd);
      const nulIdx = chunkData.indexOf(0);
      if (nulIdx > 0) {
        const keyword = latin1.decode(chunkData.subarray(0, nulIdx)).toLowerCase();
        if (keyword === 'chara' || keyword === 'ccv3') {
          const base64Text = latin1.decode(chunkData.subarray(nulIdx + 1)).trim();
          let decodedBytes: Uint8Array;
          try {
            decodedBytes = base64ToBytes(base64Text);
          } catch {
            throw new Error(`PNG "${keyword}" metadata chunk contains invalid base64 data.`);
          }
          const jsonStr = decoder.decode(decodedBytes);
          if (keyword === 'ccv3') v3JsonStr = jsonStr;
          else v2JsonStr = jsonStr;
        }
      }
    } else if (type === 'iTXt') {
      const parsedItxt = decodeItxtChunk(pngBytes.subarray(dataStart, dataEnd), latin1, decoder);
      if (parsedItxt && (parsedItxt.keyword === 'chara' || parsedItxt.keyword === 'ccv3')) {
        let decodedBytes: Uint8Array;
        try {
          decodedBytes = base64ToBytes(parsedItxt.text);
        } catch {
          throw new Error(`PNG "${parsedItxt.keyword}" metadata chunk contains invalid base64 data.`);
        }
        const jsonStr = decoder.decode(decodedBytes);
        if (parsedItxt.keyword === 'ccv3') v3JsonStr = jsonStr;
        else v2JsonStr = jsonStr;
      }
    }

    if (type === 'IEND') break;
    offset = dataEnd + 4;
  }

  const chosen = v3JsonStr ?? v2JsonStr;
  if (!chosen) {
    throw new Error('No Character Card ("ccv3" or "chara") metadata chunk was found inside this PNG.');
  }
  if (chosen.length > MAX_CHUNK_BYTES) {
    throw new Error('Decoded PNG character metadata exceeds safety limit.');
  }
  return normalizeCardJson(safeJsonParse(chosen), { avatar: avatarDataUrl });
}

async function decodeItxtChunkAsync(
  chunkData: Uint8Array,
  latin1: TextDecoder,
  utf8: TextDecoder
): Promise<{ keyword: string; text: string } | null> {
  const syncParsed = decodeItxtChunk(chunkData, latin1, utf8);
  if (syncParsed) return syncParsed;
  const kwEnd = chunkData.indexOf(0);
  if (kwEnd <= 0 || kwEnd + 2 >= chunkData.length) return null;
  const keyword = latin1.decode(chunkData.subarray(0, kwEnd)).toLowerCase();
  const compFlag = chunkData[kwEnd + 1];
  const compMethod = chunkData[kwEnd + 2];
  if (compFlag !== 1 || compMethod !== 0) return null;
  let p = kwEnd + 3;
  const langEnd = chunkData.indexOf(0, p);
  if (langEnd < 0) return null;
  p = langEnd + 1;
  const transEnd = chunkData.indexOf(0, p);
  if (transEnd < 0) return null;
  p = transEnd + 1;
  const compressed = chunkData.subarray(p);
  if (typeof DecompressionStream === 'undefined') return null;
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  void writer.write(copy).then(() => writer.close()).catch(() => {});
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_CHUNK_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error('Decompressed PNG iTXt chunk exceeds safety limit.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return { keyword, text: utf8.decode(out).trim() };
}

/**
 * Async Character Card extractor supporting zlib-compressed PNG `iTXt` chunks
 * used by modern CCv3 cards alongside standard `tEXt` and uncompressed `iTXt`.
 */
export async function extractCardFromPngAsync(
  pngBytes: Uint8Array,
  avatarDataUrl = ''
): Promise<CharacterCard> {
  if (pngBytes.byteLength > MAX_PNG_BYTES) {
    throw new Error('PNG file exceeds the 20 MB safety limit.');
  }
  if (!isPng(pngBytes)) {
    throw new Error('Selected file is not a valid PNG image.');
  }
  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  const latin1 = new TextDecoder('latin1');
  let offset = 8;
  let v2JsonStr: string | null = null;
  let v3JsonStr: string | null = null;

  while (offset + 12 <= pngBytes.length) {
    const length = view.getUint32(offset, false);
    if (length > MAX_CHUNK_BYTES) {
      throw new Error('PNG metadata chunk exceeds safety limit.');
    }
    const type = latin1.decode(pngBytes.subarray(offset + 4, offset + 8));
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > pngBytes.length) break;

    if (type === 'tEXt' || type === 'iTXt') {
      const storedCrc = view.getUint32(dataEnd, false);
      const computedCrc = crc32(pngBytes.subarray(offset + 4, dataEnd));
      if (storedCrc !== computedCrc) {
        throw new Error(`PNG "${type}" metadata chunk failed CRC integrity verification.`);
      }
    }

    if (type === 'tEXt') {
      const chunkData = pngBytes.subarray(dataStart, dataEnd);
      const nulIdx = chunkData.indexOf(0);
      if (nulIdx > 0) {
        const keyword = latin1.decode(chunkData.subarray(0, nulIdx)).toLowerCase();
        if (keyword === 'chara' || keyword === 'ccv3') {
          const base64Text = latin1.decode(chunkData.subarray(nulIdx + 1)).trim();
          const jsonStr = decoder.decode(base64ToBytes(base64Text));
          if (keyword === 'ccv3') v3JsonStr = jsonStr;
          else v2JsonStr = jsonStr;
        }
      }
    } else if (type === 'iTXt') {
      const parsedItxt = await decodeItxtChunkAsync(
        pngBytes.subarray(dataStart, dataEnd),
        latin1,
        decoder
      );
      if (parsedItxt && (parsedItxt.keyword === 'chara' || parsedItxt.keyword === 'ccv3')) {
        const rawText = parsedItxt.text.trim();
        const jsonStr = rawText.startsWith('{')
          ? rawText
          : decoder.decode(base64ToBytes(rawText));
        if (parsedItxt.keyword === 'ccv3') v3JsonStr = jsonStr;
        else v2JsonStr = jsonStr;
      }
    }

    if (type === 'IEND') break;
    offset = dataEnd + 4;
  }

  const chosen = v3JsonStr ?? v2JsonStr;
  if (!chosen) {
    throw new Error('No Character Card ("ccv3" or "chara") metadata chunk was found inside this PNG.');
  }
  if (chosen.length > MAX_CHUNK_BYTES) {
    throw new Error('Decoded PNG character metadata exceeds safety limit.');
  }
  return normalizeCardJson(safeJsonParse(chosen), { avatar: avatarDataUrl });
}

export function embedCardInPng(pngBytes: Uint8Array, card: CharacterCard): Uint8Array {
  if (!isPng(pngBytes)) {
    throw new Error('Base image must be a valid PNG.');
  }

  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  const encoder = new TextEncoder();
  const latin1 = new TextDecoder('latin1');

  const chunks: Uint8Array[] = [PNG_SIGNATURE];
  let offset = 8;
  let inserted = false;

  while (offset + 12 <= pngBytes.length) {
    const length = view.getUint32(offset, false);
    if (length > pngBytes.length - offset - 12) {
      throw new Error('Corrupt PNG chunk length exceeds remaining file size.');
    }
    const type = latin1.decode(pngBytes.subarray(offset + 4, offset + 8));
    const totalChunkLen = 12 + length;

    if (type === 'tEXt' || type === 'iTXt') {
      const chunkData = pngBytes.subarray(offset + 8, offset + 8 + length);
      const nulIdx = chunkData.indexOf(0);
      const keyword =
        nulIdx > 0 ? latin1.decode(chunkData.subarray(0, nulIdx)).toLowerCase() : '';
      if (keyword === 'chara' || keyword === 'ccv3') {
        offset += totalChunkLen;
        continue;
      }
    }

    if (type === 'IEND') {
      const typeBytes = encoder.encode('tEXt');
      const appendTextChunk = (keyword: string, jsonObj: unknown) => {
        const jsonStr = JSON.stringify(jsonObj);
        const base64Str = bytesToBase64(encoder.encode(jsonStr));
        const payload = encoder.encode(`${keyword}\0${base64Str}`);
        if (payload.length > MAX_CHUNK_BYTES) {
          throw new Error(`Serialized "${keyword}" metadata exceeds the 8 MB PNG chunk limit.`);
        }
        const outChunk = new Uint8Array(12 + payload.length);
        const outView = new DataView(outChunk.buffer);
        outView.setUint32(0, payload.length, false);
        outChunk.set(typeBytes, 4);
        outChunk.set(payload, 8);
        const crcInput = new Uint8Array(4 + payload.length);
        crcInput.set(typeBytes, 0);
        crcInput.set(payload, 4);
        outView.setUint32(8 + payload.length, crc32(crcInput), false);
        chunks.push(outChunk);
      };
      // Always emit backward-compatible V2 `chara` chunk
      appendTextChunk('chara', toCharaCardV2Object(card));
      // Emit lossless V3 `ccv3` chunk whenever card uses V3 metadata
      if (cardHasV3Fields(card)) {
        appendTextChunk('ccv3', toCharaCardV3Object(card));
      }
      inserted = true;
    }

    chunks.push(pngBytes.subarray(offset, offset + totalChunkLen));
    offset += totalChunkLen;
    if (type === 'IEND') break;
  }

  if (!inserted) {
    throw new Error('Base PNG is missing an IEND terminator chunk.');
  }

  const totalSize = chunks.reduce((acc, c) => acc + c.length, 0);
  const result = new Uint8Array(totalSize);
  let pos = 0;
  for (const chunk of chunks) {
    result.set(chunk, pos);
    pos += chunk.length;
  }
  return result;
}

export function filterImportedTags(
  incomingTags: string[],
  existingLibraryTags: string[],
  mode: 'none' | 'ask' | 'all' | 'existing'
): string[] {
  const cleaned = Array.from(
    new Set(incomingTags.map((t) => t.trim()).filter(Boolean))
  );
  if (mode === 'none') return [];
  if (mode === 'existing') {
    const existingSet = new Set(
      existingLibraryTags.map((t) => t.trim().toLowerCase()).filter(Boolean)
    );
    return cleaned.filter((tag) => existingSet.has(tag.toLowerCase()));
  }
  return cleaned;
}

export interface CharacterStblMeta {
  format: 'stable-character-v1';
  card: ReturnType<typeof toCharaCardV2Object>;
  avatarAssetId?: string;
}

/**
 * Encodes a CharacterCard (with optional merged CharacterBook and raw binary avatar bytes)
 * into a compact `.stbl` binary container with zero Base64 avatar overhead.
 */
export async function encodeCharacterStbl(params: {
  card: CharacterCard;
  avatarBytes?: Uint8Array;
  avatarMime?: string;
  tier?: OptimizationTier;
}): Promise<Uint8Array> {
  const { card, avatarBytes, avatarMime, tier = 'balanced' } = params;
  const assets: StblBinaryAsset[] = [];
  let avatarAssetId: string | undefined;

  if (avatarBytes && avatarBytes.byteLength > 0) {
    const hash = await sha256Bytes(avatarBytes);
    avatarAssetId = 'avatar_primary';
    assets.push({
      id: avatarAssetId,
      mime: avatarMime || 'image/webp',
      sha256: hash,
      bytes: avatarBytes,
    });
  }

  const meta: CharacterStblMeta = {
    format: 'stable-character-v1',
    card: toCharaCardV2Object(card),
    ...(avatarAssetId ? { avatarAssetId } : {}),
  };

  return encodeStblBundle({
    kind: 'character',
    tier,
    meta,
    assets,
    compress: tier !== 'portable',
  });
}

/**
 * Decodes a character `.stbl` binary bundle into a normalized CharacterCard
 * plus optional raw binary avatar bytes.
 */
export async function decodeCharacterStbl(
  input: Uint8Array | ArrayBuffer
): Promise<{ card: CharacterCard; avatarBytes?: Uint8Array; avatarMime?: string; tier: OptimizationTier }> {
  const decoded = await decodeStblBundle<CharacterStblMeta>(input, 'character');
  const rawCard = decoded.meta?.card ?? decoded.meta;
  const card = normalizeCardJson(rawCard);
  const avatarAsset =
    (decoded.meta?.avatarAssetId
      ? decoded.assets.find((a) => a.id === decoded.meta.avatarAssetId)
      : decoded.assets[0]) ?? undefined;
  return {
    card,
    avatarBytes: avatarAsset?.bytes,
    avatarMime: avatarAsset?.mime,
    tier: decoded.tier,
  };
}
