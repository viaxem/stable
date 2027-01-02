/**
 * Visual Novel Expressions & Stage catalog + fast deterministic mood detector.
 */
import { sanitizeMediaUrl } from './safeHtml';

export type VnMoodId =
  | 'neutral'
  | 'happy'
  | 'sad'
  | 'angry'
  | 'surprised'
  | 'embarrassed'
  | 'thinking'
  | 'flirty';

export interface VnMoodMeta {
  id: VnMoodId;
  label: string;
  accent: string;
  cues: RegExp;
}

export const VN_MOODS: VnMoodMeta[] = [
  {
    id: 'neutral',
    label: 'Neutral',
    accent: '#9ca3af',
    cues: /\b(calm|steady|neutral|quietly|nods|watches)\b/i,
  },
  {
    id: 'happy',
    label: 'Happy',
    accent: '#34d399',
    cues: /\b(smil(?:e|es|ed|ing)|laugh(?:s|ed|ing)?|grin(?:s|ned|ning)?|cheer(?:ful|y)|delight(?:ed)?|chuckle(?:s|d)?|beam(?:s|ed|ing)|happy|joy(?:ful)?)\b/i,
  },
  {
    id: 'sad',
    label: 'Sad',
    accent: '#60a5fa',
    cues: /\b(sigh(?:s|ed|ing)?|tear(?:s|ful)?|cry(?:ing)?|sob(?:s|bed|bing)?|sad(?:ly|ness)?|grief|downcast|frown(?:s|ed)?|whisper(?:s|ed)? softly)\b/i,
  },
  {
    id: 'angry',
    label: 'Angry',
    accent: '#f87171',
    cues: /\b(angr(?:y|ily)|glar(?:e|es|ed|ing)|scowl(?:s|ed)?|snarl(?:s|ed)?|furious|shout(?:s|ed)?|snap(?:s|ped)?|clench(?:es|ed)?|annoyed|irritated)\b/i,
  },
  {
    id: 'surprised',
    label: 'Surprised',
    accent: '#fbbf24',
    cues: /\b(gasp(?:s|ed|ing)?|blink(?:s|ed)? in surprise|startl(?:e|ed)|shock(?:ed)?|wide eyes|widens|stunned|whoa|wait what)\b/i,
  },
  {
    id: 'embarrassed',
    label: 'Embarrassed',
    accent: '#fb7185',
    cues: /\b(blush(?:es|ed|ing)?|fluster(?:ed)?|stammer(?:s|ed|ing)?|looks away|shy(?:ly)?|embarrass(?:ed|ing)|redden(?:s|ed)?|awkward(?:ly)?)\b/i,
  },
  {
    id: 'thinking',
    label: 'Thinking',
    accent: '#a78bfa',
    cues: /\b(ponder(?:s|ed|ing)?|think(?:s|ing)?|chin|tilt(?:s|ed)? (?:her|his|their) head|wonder(?:s|ed|ing)?|analyz(?:e|es|ing)|muse(?:s|d)?|hmm+|curious)\b/i,
  },
  {
    id: 'flirty',
    label: 'Flirty',
    accent: '#f472b6',
    cues: /\b(wink(?:s|ed|ing)?|teas(?:e|es|ed|ing)|smirk(?:s|ed|ing)?|playful(?:ly)?|purr(?:s|ed)?|lean(?:s|ed)? closer|darling|charming)\b/i,
  },
];

const COMPILED_MOOD_CUES: Array<{ id: VnMoodId; regex: RegExp }> = VN_MOODS.filter(
  (m) => m.id !== 'neutral'
).map((m) => ({ id: m.id, regex: new RegExp(m.cues.source, 'gi') }));

const IDB_ASSET_URI_RE = /^idb-asset:\/\/[a-zA-Z0-9._-]{1,128}$/;

export interface VnBackdropPreset {
  id: string;
  label: string;
  cssBackground: string;
}

export const VN_BACKDROPS: VnBackdropPreset[] = [
  {
    id: 'dusk',
    label: 'Dusk',
    cssBackground:
      'radial-gradient(120% 90% at 20% 15%, rgba(168, 85, 247, 0.28), transparent 60%), radial-gradient(100% 80% at 85% 25%, rgba(244, 114, 182, 0.22), transparent 65%), linear-gradient(180deg, #1b1628 0%, #0e0c16 100%)',
  },
  {
    id: 'parlor',
    label: 'Parlor',
    cssBackground:
      'radial-gradient(120% 80% at 50% 10%, rgba(217, 119, 6, 0.24), transparent 60%), linear-gradient(180deg, #241914 0%, #110c0a 100%)',
  },
  {
    id: 'forest',
    label: 'Forest',
    cssBackground:
      'radial-gradient(100% 80% at 30% 15%, rgba(16, 185, 129, 0.22), transparent 62%), radial-gradient(90% 80% at 80% 80%, rgba(20, 83, 45, 0.35), transparent 65%), linear-gradient(180deg, #0d1d17 0%, #070e0b 100%)',
  },
  {
    id: 'rain',
    label: 'Rainy Glass',
    cssBackground:
      'radial-gradient(110% 80% at 25% 15%, rgba(56, 189, 248, 0.22), transparent 60%), linear-gradient(180deg, #111b27 0%, #080d14 100%)',
  },
  {
    id: 'hearth',
    label: 'Hearth',
    cssBackground:
      'radial-gradient(95% 75% at 70% 85%, rgba(251, 146, 60, 0.28), transparent 62%), linear-gradient(180deg, #23140f 0%, #0e0807 100%)',
  },
  {
    id: 'starlight',
    label: 'Starlight',
    cssBackground:
      'radial-gradient(100% 70% at 65% 20%, rgba(99, 102, 241, 0.28), transparent 60%), radial-gradient(80% 60% at 15% 70%, rgba(56, 189, 248, 0.16), transparent 60%), linear-gradient(180deg, #0f1224 0%, #060710 100%)',
  },
  {
    id: 'midnight',
    label: 'Midnight',
    cssBackground:
      'linear-gradient(180deg, #121216 0%, #070709 100%)',
  },
  {
    id: 'minimal',
    label: 'Minimal',
    cssBackground: 'var(--bg-surface)',
  },
];

export function resolveBackdropStyle(
  backdrop?: string,
  options?: { forbidExternalMedia?: boolean }
): {
  background?: string;
  imageUrl?: string;
} {
  const clean = (backdrop ?? '').trim();
  if (!clean) {
    return { background: VN_BACKDROPS[0].cssBackground };
  }
  const preset = VN_BACKDROPS.find((b) => b.id === clean.toLowerCase());
  if (preset) {
    return { background: preset.cssBackground };
  }
  if (IDB_ASSET_URI_RE.test(clean)) {
    return { imageUrl: clean };
  }
  const sanitized = sanitizeMediaUrl(clean);
  if (sanitized && (!options?.forbidExternalMedia || !sanitized.isExternal)) {
    return { imageUrl: sanitized.safeUrl };
  }
  return { background: VN_BACKDROPS[0].cssBackground };
}

/**
 * Detects mood from explicit `<mood=happy>` / `[happy]` tags first, then light
 * lexical cues across the active message prose. Falls back to `neutral`.
 */
export function detectMoodFromText(text: string, customKeys?: string[]): string {
  const clean = (text ?? '').trim();
  if (!clean) return 'neutral';

  // Explicit tag: <mood=happy> or [mood: happy]
  const tagMatch = clean.match(/(?:<mood\s*=\s*|\[mood\s*:\s*)([a-z0-9_-]{2,24})[>\]]/i);
  if (tagMatch) {
    const tag = tagMatch[1].toLowerCase();
    if (customKeys?.some((k) => k.toLowerCase() === tag)) return tag;
    if (VN_MOODS.some((m) => m.id === tag)) return tag;
  }

  // Check trailing/recent bracketed mood cue like [happy]
  const bracketMatch = clean.match(/^\[([a-z0-9_-]{2,24})\]/i);
  if (bracketMatch) {
    const tag = bracketMatch[1].toLowerCase();
    if (customKeys?.some((k) => k.toLowerCase() === tag)) return tag;
    if (VN_MOODS.some((m) => m.id === tag)) return tag;
  }

  // Score action/prose cues (preferring *asterisks* actions if present)
  const actionsOnly = clean.match(/\*[^*]{2,180}\*/g)?.join(' ') ?? '';
  const sample = `${actionsOnly} ${clean.slice(-420)}`;

  let bestMood = 'neutral';
  let bestHits = 0;

  for (const mood of COMPILED_MOOD_CUES) {
    mood.regex.lastIndex = 0;
    const matches = sample.match(mood.regex);
    const hits = matches ? matches.length : 0;
    if (hits > bestHits) {
      bestHits = hits;
      bestMood = mood.id;
    }
  }

  return bestMood;
}

export function resolveMoodSprite(
  expressions: Record<string, string> | undefined,
  mood: string,
  fallbackAvatar?: string
): string | undefined {
  if (expressions) {
    const exact = expressions[mood] ?? expressions[mood.toLowerCase()];
    if (exact) return exact;
    if (expressions.neutral) return expressions.neutral;
  }
  return fallbackAvatar;
}
