import type { CharacterBook, OptimizationTier } from '../types/sable';
import {
  normalizeImportedBook,
  type ImportedBookResult,
} from './lorebook';
import { decodeStblBundle, encodeStblBundle } from './stbl';

export interface LorebookStblMeta {
  format: 'stable-lorebook-v1';
  book: CharacterBook;
}

export interface LoreBundleStblMeta {
  format: 'stable-lore-bundle-v1';
  scope: 'all' | 'lorebooks' | 'scripts';
  books: CharacterBook[];
}

export async function encodeLorebookStbl(
  book: CharacterBook,
  tier: OptimizationTier = 'balanced'
): Promise<Uint8Array> {
  const meta: LorebookStblMeta = {
    format: 'stable-lorebook-v1',
    book,
  };
  return encodeStblBundle({
    kind: 'lorebook',
    tier,
    meta,
    compress: tier !== 'portable',
  });
}

export async function encodeLoreBundleStbl(
  books: CharacterBook[],
  scope: 'all' | 'lorebooks' | 'scripts' = 'all',
  tier: OptimizationTier = 'balanced'
): Promise<Uint8Array> {
  const filtered = books.filter((b) => {
    const isScript = b.format === 'script';
    if (scope === 'lorebooks') return !isScript;
    if (scope === 'scripts') return isScript;
    return true;
  });
  const meta: LoreBundleStblMeta = {
    format: 'stable-lore-bundle-v1',
    scope,
    books: filtered.map((b) => ({ ...b, enabled: false })),
  };
  return encodeStblBundle({
    kind: 'lorebook',
    tier,
    meta,
    compress: tier !== 'portable',
  });
}

export async function decodeLorebookStbl(
  input: Uint8Array | ArrayBuffer,
  fallbackName = 'Imported Bundle'
): Promise<ImportedBookResult> {
  const decoded = await decodeStblBundle<LorebookStblMeta>(input, 'lorebook');
  const rawBook = decoded.meta?.book;
  if (!rawBook || typeof rawBook !== 'object') {
    throw new Error('Corrupt lorebook .stbl bundle: missing book payload.');
  }
  const normalizedBook = normalizeImportedBook(rawBook, fallbackName, 0);
  return {
    book: normalizedBook,
    detectedFormat: normalizedBook.format === 'script' ? 'lore_script' : 'stable',
  };
}

export async function decodeLoreStblAny(
  input: Uint8Array | ArrayBuffer,
  fallbackName = 'Imported Bundle'
): Promise<
  | { kind: 'bundle'; books: CharacterBook[] }
  | { kind: 'single'; result: ImportedBookResult }
> {
  const decoded = await decodeStblBundle<LorebookStblMeta | LoreBundleStblMeta>(input, 'lorebook');
  const meta = decoded.meta;
  if (meta && meta.format === 'stable-lore-bundle-v1' && Array.isArray(meta.books)) {
    const books = meta.books
      .filter((b): b is CharacterBook => Boolean(b && typeof b === 'object'))
      .map((b, idx) => normalizeImportedBook(b, `${fallbackName} ${idx + 1}`, idx));
    return { kind: 'bundle', books };
  }
  const rawBook = meta && meta.format === 'stable-lorebook-v1' ? meta.book : undefined;
  if (!rawBook || typeof rawBook !== 'object') {
    throw new Error('Corrupt lorebook .stbl bundle: missing book payload.');
  }
  const normalizedBook = normalizeImportedBook(rawBook, fallbackName, 0);
  return {
    kind: 'single',
    result: {
      book: normalizedBook,
      detectedFormat: normalizedBook.format === 'script' ? 'lore_script' : 'stable',
    },
  };
}
