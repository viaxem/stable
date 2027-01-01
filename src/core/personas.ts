import type { CharacterBook, UserPersona } from '../types/sable';

const PERSONA_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base' });

export const FALLBACK_PERSONA: UserPersona = {
  id: 'persona-default-empty',
  name: 'User',
  description: '',
  pronouns: {
    sub: 'they',
    obj: 'them',
    poss: 'their',
    poss_p: 'theirs',
    ref: 'themself',
  },
  updatedAt: 0,
};

export interface PersonaGroupBucket {
  group: string;
  items: UserPersona[];
}

export interface GroupedPersonasResult {
  ungrouped: UserPersona[];
  grouped: PersonaGroupBucket[];
  groupNames: string[];
  totalMatches: number;
}

/**
 * Filter personas and split them into ungrouped vs named group buckets.
 * Includes explicitly created groups even while empty (unless filtered out by a search query).
 * Preserves first-seen casing for group names and sorts buckets alphabetically.
 */
export function groupPersonas(
  personas: UserPersona[],
  query = '',
  lorebookNameById?: Map<string, string>,
  definedGroups: string[] = []
): GroupedPersonasResult {
  const seenGroups = new Map<string, string>();
  for (const rawName of definedGroups) {
    const raw = rawName.trim();
    if (!raw) continue;
    const key = raw.toLowerCase();
    if (!seenGroups.has(key)) seenGroups.set(key, raw);
  }
  for (const p of personas) {
    const raw = (p.group ?? '').trim();
    if (!raw) continue;
    const key = raw.toLowerCase();
    if (!seenGroups.has(key)) seenGroups.set(key, raw);
  }
  const groupNames = Array.from(seenGroups.values()).sort((a, b) =>
    PERSONA_COLLATOR.compare(a, b)
  );

  const q = query.trim().toLowerCase();
  const matches = q
    ? personas.filter((p) => {
        const linkedName = p.linkedLorebookId
          ? (lorebookNameById?.get(p.linkedLorebookId) ?? '')
          : '';
        return (
          p.name.toLowerCase().includes(q) ||
          (p.description ?? '').toLowerCase().includes(q) ||
          (p.group ?? '').toLowerCase().includes(q) ||
          `${p.pronouns.sub}/${p.pronouns.obj}/${p.pronouns.poss}`.toLowerCase().includes(q) ||
          linkedName.toLowerCase().includes(q)
        );
      })
    : personas;

  const ungrouped: UserPersona[] = [];
  const buckets = new Map<string, PersonaGroupBucket>();

  // Pre-seed explicitly defined groups when not actively searching (or if the group name matches query)
  for (const name of groupNames) {
    if (!q || name.toLowerCase().includes(q)) {
      buckets.set(name.toLowerCase(), { group: name, items: [] });
    }
  }

  for (const p of matches) {
    const rawGroup = (p.group ?? '').trim();
    if (!rawGroup) {
      ungrouped.push(p);
      continue;
    }
    const key = rawGroup.toLowerCase();
    const existing = buckets.get(key);
    if (existing) {
      existing.items.push(p);
    } else {
      buckets.set(key, {
        group: seenGroups.get(key) ?? rawGroup,
        items: [p],
      });
    }
  }

  const grouped = Array.from(buckets.values()).sort((a, b) =>
    PERSONA_COLLATOR.compare(a.group, b.group)
  );

  return {
    ungrouped,
    grouped,
    groupNames,
    totalMatches: matches.length,
  };
}

/**
 * Collect unique standalone lorebooks/scripts active for the current prompt:
 * all globally enabled books, the active persona's linked lorebook, and the active character's linked lorebook.
 */
export function collectActiveExtraBooks(
  standaloneBooks: CharacterBook[],
  activeGlobalBookIds: string[],
  activePersona?: UserPersona,
  activeCharacter?: { linkedLorebookId?: string }
): CharacterBook[] {
  const globalSet = new Set(activeGlobalBookIds);
  const personaLinkedId = activePersona?.linkedLorebookId;
  const charLinkedId = activeCharacter?.linkedLorebookId;
  const seen = new Set<string>();
  const out: CharacterBook[] = [];

  for (const book of standaloneBooks) {
    const id = book.id;
    if (!id || seen.has(id)) continue;
    if (
      globalSet.has(id) ||
      (personaLinkedId && id === personaLinkedId) ||
      (charLinkedId && id === charLinkedId)
    ) {
      seen.add(id);
      out.push(book);
    }
  }

  return out;
}
