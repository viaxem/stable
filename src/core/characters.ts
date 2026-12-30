import type { CharacterCard, CharacterOverrideKey, ChatThread } from '../types/sable';
import { estimateTokensCalibrated as estimateTokens } from './tokenEstimator';

export const CHARACTER_OVERRIDE_KEYS: CharacterOverrideKey[] = [
  'name',
  'title',
  'description',
  'personality',
  'scenario',
  'system_prompt',
  'post_history_instructions',
  'mes_example',
];

/**
 * Merges sparse per-chat character overrides onto a base CharacterCard without mutating the card.
 */
export function resolveEffectiveCharacter(
  baseCard: CharacterCard,
  thread?: Pick<ChatThread, 'characterOverrides' | 'characterId' | 'isGroup'>
): CharacterCard {
  if (!thread || thread.isGroup || thread.characterId !== baseCard.id) return baseCard;
  const ov = thread.characterOverrides;
  if (!ov) return baseCard;
  let changed = false;
  const merged = { ...baseCard };
  for (const key of CHARACTER_OVERRIDE_KEYS) {
    const val = ov[key];
    if (typeof val === 'string' && val !== baseCard[key]) {
      (merged as Record<string, unknown>)[key] = val;
      changed = true;
    }
  }
  return changed ? merged : baseCard;
}

export function getOverriddenCharacterKeys(
  baseCard: CharacterCard,
  thread?: Pick<ChatThread, 'characterOverrides' | 'characterId' | 'isGroup'>
): CharacterOverrideKey[] {
  if (!thread || thread.isGroup || thread.characterId !== baseCard.id || !thread.characterOverrides) {
    return [];
  }
  return CHARACTER_OVERRIDE_KEYS.filter((key) => {
    const val = thread.characterOverrides?.[key];
    return typeof val === 'string' && val !== baseCard[key];
  });
}

/**
 * Display title for a character card (e.g. subtitle or card display title).
 * Falls back to character name when title is empty.
 */
export function getCharacterDisplayTitle(card: Pick<CharacterCard, 'name' | 'title'>): string {
  const title = card.title?.trim();
  if (title) return title;
  return card.name?.trim() || 'Untitled Character';
}

/**
 * Format a timestamp into a compact relative age string (e.g. "just now", "5 mins ago", "10 hrs ago", "1 day ago").
 */
export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return 'just now';
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 45) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return diffMin === 1 ? '1 min ago' : `${diffMin} mins ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) {
    return diffHr === 1 ? '1 hr ago' : `${diffHr} hrs ago`;
  }
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) {
    return diffDay === 1 ? '1 day ago' : `${diffDay} days ago`;
  }
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) {
    return diffMonth === 1 ? '1 mo ago' : `${diffMonth} mos ago`;
  }
  const diffYear = Math.floor(diffDay / 365);
  return diffYear === 1 ? '1 yr ago' : `${diffYear} yrs ago`;
}

export interface CardTokenBreakdown {
  description: number;
  personality: number;
  scenario: number;
  mesExample: number;
  firstMes: number;
  alternateGreetings: number;
  systemPrompt: number;
  postHistoryInstructions: number;
  permanent: number;
  total: number;
}

/**
 * Estimate token breakdown for a character card using Stable's shared estimator.
 * Permanent = description + personality + scenario + mesExample + systemPrompt + postHistoryInstructions.
 * Total = permanent + firstMes.
 */
export function estimateCardTokens(card: CharacterCard): CardTokenBreakdown {
  const description = estimateTokens(card.description || '');
  const personality = estimateTokens(card.personality || '');
  const scenario = estimateTokens(card.scenario || '');
  const mesExample = estimateTokens(card.mes_example || '');
  const firstMes = estimateTokens(card.first_mes || '');
  const alternateGreetings = (card.alternate_greetings ?? []).reduce(
    (sum, g) => sum + estimateTokens(g || ''),
    0
  );
  const systemPrompt = estimateTokens(card.system_prompt || '');
  const postHistoryInstructions = estimateTokens(card.post_history_instructions || '');

  const permanent =
    description +
    personality +
    scenario +
    mesExample +
    systemPrompt +
    postHistoryInstructions;
  const total = permanent + firstMes;

  return {
    description,
    personality,
    scenario,
    mesExample,
    firstMes,
    alternateGreetings,
    systemPrompt,
    postHistoryInstructions,
    permanent,
    total,
  };
}
