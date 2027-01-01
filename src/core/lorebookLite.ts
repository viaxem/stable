import type { CharacterBook, CharacterCard, ChatLorebookMode } from '../types/sable';

export const CHAT_LOREBOOK_MODE_ORDER: readonly ChatLorebookMode[] = [
  'off',
  'card',
  'custom',
  'all',
];

export const GLOBAL_DEFAULT_BOOK_ID = 'global:default';

export function normalizeChatLorebookMode(mode: unknown): ChatLorebookMode {
  if (mode === 'off' || mode === 'card' || mode === 'custom' || mode === 'all') {
    return mode;
  }
  return 'card';
}

export function getNextChatLorebookMode(mode: ChatLorebookMode): ChatLorebookMode {
  const idx = CHAT_LOREBOOK_MODE_ORDER.indexOf(mode);
  return CHAT_LOREBOOK_MODE_ORDER[(idx + 1) % CHAT_LOREBOOK_MODE_ORDER.length];
}

export interface ResolvedThreadLorebooks {
  mode: ChatLorebookMode;
  includeCharacterBook: boolean;
  globalBook?: CharacterBook;
  extraBooks: CharacterBook[];
}

/**
 * Single source of truth for per-chat lorebook & script gating across
 * normal generation, Prompt Inspector, and OOC side-chat prompts.
 */
export function resolveThreadLorebooks(params: {
  mode: ChatLorebookMode | undefined;
  character?: CharacterCard;
  persona?: { linkedLorebookId?: string };
  characters?: CharacterCard[];
  standaloneBooks: CharacterBook[];
  activeGlobalBookIds: string[];
  globalBook?: CharacterBook;
  chatLorebookIds?: string[];
}): ResolvedThreadLorebooks {
  const mode = normalizeChatLorebookMode(params.mode);
  if (mode === 'off') {
    return {
      mode,
      includeCharacterBook: false,
      globalBook: undefined,
      extraBooks: [],
    };
  }

  const {
    character,
    persona,
    characters = [],
    standaloneBooks,
    activeGlobalBookIds,
    globalBook,
    chatLorebookIds = [],
  } = params;

  const findEnabledBook = (id: string | undefined): CharacterBook | undefined => {
    if (!id) return undefined;
    const hit = standaloneBooks.find((b) => b.id === id);
    return hit && hit.enabled !== false ? hit : undefined;
  };

  if (mode === 'card') {
    const linked = findEnabledBook(character?.linkedLorebookId);
    return {
      mode,
      includeCharacterBook: true,
      globalBook: undefined,
      extraBooks: linked ? [linked] : [],
    };
  }

  const out: CharacterBook[] = [];
  const seenIds = new Set<string>();
  const pushBook = (book: CharacterBook | undefined, keyOverride?: string) => {
    if (!book || book.enabled === false) return;
    const key = keyOverride ?? book.id;
    if (key) {
      if (seenIds.has(key)) return;
      seenIds.add(key);
    }
    out.push(book);
  };

  if (mode === 'custom') {
    const selected = new Set(chatLorebookIds);
    const includeCharacterBook = Boolean(character?.id && selected.has(`char:${character.id}`));
    const includeGlobalDefault = Boolean(
      globalBook && globalBook.entries.length > 0 && selected.has(GLOBAL_DEFAULT_BOOK_ID)
    );
    for (const book of standaloneBooks) {
      if (book.id && selected.has(book.id)) {
        pushBook(book);
      }
    }
    for (const c of characters) {
      if (
        c.id !== character?.id &&
        c.character_book.revealed === true &&
        c.character_book.entries.length > 0 &&
        selected.has(`char:${c.id}`)
      ) {
        pushBook(c.character_book, `char:${c.id}`);
      }
    }
    return {
      mode,
      includeCharacterBook,
      globalBook: includeGlobalDefault ? globalBook : undefined,
      extraBooks: out,
    };
  }

  // mode === 'all'
  const globalSet = new Set(activeGlobalBookIds);
  const personaLinkedId = persona?.linkedLorebookId;
  const charLinkedId = character?.linkedLorebookId;
  const chatSet = new Set(chatLorebookIds);

  for (const book of standaloneBooks) {
    if (!book.id) continue;
    if (
      globalSet.has(book.id) ||
      (personaLinkedId && book.id === personaLinkedId) ||
      (charLinkedId && book.id === charLinkedId) ||
      chatSet.has(book.id)
    ) {
      pushBook(book);
    }
  }
  for (const c of characters) {
    const charKey = `char:${c.id}`;
    if (
      c.id !== character?.id &&
      c.character_book.revealed === true &&
      c.character_book.entries.length > 0 &&
      (globalSet.has(charKey) || chatSet.has(charKey))
    ) {
      pushBook(c.character_book, charKey);
    }
  }

  return {
    mode,
    includeCharacterBook: true,
    globalBook,
    extraBooks: out,
  };
}
