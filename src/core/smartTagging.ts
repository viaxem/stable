import type { CharacterCard } from '../types/sable';

export interface SmartTagSuggestion {
  charId: string;
  tag: string;
  reason: string;
}

interface RuleDef {
  tag: string;
  keywords: RegExp;
  reason: string;
}

const ARCHETYPE_RULES: RuleDef[] = [
  {
    tag: 'fantasy',
    keywords: /\b(elf|elven|dwarf|dragon|mage|wizard|sorcer|spell|mana|kingdom|knight|sword|tavern|magic|fae|alchemy|dungeon|rpg|quest)\b/i,
    reason: 'Matches fantasy keywords',
  },
  {
    tag: 'sci-fi',
    keywords: /\b(cyberpunk|spaceship|starship|android|cyborg|ai\b|mech|orbit|galaxy|planet|alien|laser|plasma|neon|dystopian|quantum|hack)/i,
    reason: 'Matches sci-fi keywords',
  },
  {
    tag: 'romance',
    keywords: /\b(romance|flirt|lover|crush|devoted|affection|husband|wife|boyfriend|girlfriend|spouse|yandere|tsundere|slow.?burn|marriage|engaged)\b/i,
    reason: 'Matches romance keywords',
  },
  {
    tag: 'horror',
    keywords: /\b(horror|vampire|ghost|haunted|demon|eldritch|monster|zombie|cursed|macabre|serial killer|slasher|nightmare|gothic|occult)\b/i,
    reason: 'Matches horror/dark keywords',
  },
  {
    tag: 'mystery',
    keywords: /\b(detective|mystery|investigat|murder|noir|clue|sleuth|conspiracy|crime|spy|espionage|forensic|cold case)\b/i,
    reason: 'Matches mystery keywords',
  },
  {
    tag: 'slice-of-life',
    keywords: /\b(slice of life|roommate|neighbor|cafe|barista|coffee shop|college|university|high school|cozy|wholesome|coworker|bakery|bookstore)\b/i,
    reason: 'Matches slice-of-life keywords',
  },
  {
    tag: 'adventure',
    keywords: /\b(pirate|explorer|mercenary|bounty hunter|wasteland|expedition|treasure|outlaw|ranger|captain|voyage|frontier)\b/i,
    reason: 'Matches adventure keywords',
  },
  {
    tag: 'historical',
    keywords: /\b(victorian|medieval|feudal|samurai|ronin|empire|duke|duchess|lord|lady|monarch|regency|18th|19th|ancient|imperial)\b/i,
    reason: 'Matches historical keywords',
  },
  {
    tag: 'assistant',
    keywords: /\b(assistant|tutor|mentor|coach|guide|narrator|game master|\bgm\b|\bdm\b|simulator|scenario|world)\b/i,
    reason: 'Matches assistant/GM keywords',
  },
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildCharCorpus(char: CharacterCard): string {
  return [
    char.name,
    char.nickname ?? '',
    char.description,
    char.personality,
    char.scenario,
    char.creator_notes ?? '',
  ]
    .join('\n')
    .slice(0, 8000);
}

/**
 * Deterministic, offline, zero-bloat character tag suggester.
 * Checks managed user tags first (word-boundary match), then built-in
 * genre/role archetypes. Never mutates characters directly.
 */
export function suggestSmartTags(
  characters: CharacterCard[],
  managedTags: string[],
  options?: { maxPerChar?: number }
): SmartTagSuggestion[] {
  const maxPerChar = options?.maxPerChar ?? 4;
  const suggestions: SmartTagSuggestion[] = [];
  const managedLowerMap = new Map<string, string>();
  for (const t of managedTags) {
    const clean = t.trim();
    if (clean) managedLowerMap.set(clean.toLowerCase(), clean);
  }

  const managedMatchers = Array.from(managedLowerMap.values())
    .filter((tag) => tag.length >= 2 && tag.length <= 36)
    .map((tag) => ({
      tag,
      re: new RegExp(`(^|[^a-zA-Z0-9])${escapeRegExp(tag)}([^a-zA-Z0-9]|$)`, 'i'),
    }));

  for (const char of characters) {
    const existingLower = new Set(char.tags.map((t) => t.trim().toLowerCase()));
    const addedLower = new Set<string>();
    const corpus = buildCharCorpus(char);
    let charAdded = 0;

    const push = (rawTag: string, reason: string) => {
      if (charAdded >= maxPerChar) return;
      const canonical = managedLowerMap.get(rawTag.toLowerCase()) ?? rawTag;
      const lower = canonical.toLowerCase();
      if (existingLower.has(lower) || addedLower.has(lower)) return;
      addedLower.add(lower);
      charAdded += 1;
      suggestions.push({ charId: char.id, tag: canonical, reason });
    };

    // 1. Metadata cues
    if ((char.character_book?.entries?.length ?? 0) > 0 || char.linkedLorebookId) {
      if (managedLowerMap.has('lorebook') || managedLowerMap.has('lore')) {
        push(managedLowerMap.has('lorebook') ? 'lorebook' : 'lore', 'Has embedded/linked lorebook');
      }
    }
    if ((char.alternate_greetings?.length ?? 0) >= 2) {
      if (managedLowerMap.has('multi-greeting')) {
        push('multi-greeting', 'Has multiple opening greetings');
      }
    }

    // 2. Match user's existing managed tags in character card text
    for (const matcher of managedMatchers) {
      if (charAdded >= maxPerChar) break;
      if (matcher.re.test(corpus)) {
        push(matcher.tag, `Mentions "${matcher.tag}"`);
      }
    }

    // 3. Built-in deterministic genre archetypes
    for (const rule of ARCHETYPE_RULES) {
      if (charAdded >= maxPerChar) break;
      if (rule.keywords.test(corpus)) {
        push(rule.tag, rule.reason);
      }
    }
  }

  return suggestions;
}
