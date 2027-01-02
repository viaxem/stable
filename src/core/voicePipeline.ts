/**
 * Smart Voice Pipeline catalog, sentence chunker, cascade resolver,
 * and opt-in browser storage cache helpers (`stable-neural-tts-v1`).
 *
 * Asset philosophy:
 * - Zero multi-megabyte bundles shipped in the initial app build
 * - Kokoro (primary) & Piper (fallback) neural voice bundles are opt-in CDN
 *   downloads cached locally in CacheStorage only when the user clicks Download
 * - Automatic cascade fallback: kokoro -> piper -> chatterbox -> openai -> browser
 */

import type { TtsEngineId, UserSettings } from '../types/sable';

export const NEURAL_TTS_CACHE_NAME = 'stable-neural-tts-v1';

export interface NeuralVoiceSpec {
  id: string;
  label: string;
  engine: 'kokoro' | 'piper';
  lang: string;
  approxMb: number;
  downloadUrl: string;
}

export const KOKORO_VOICES: NeuralVoiceSpec[] = [
  {
    id: 'af_heart',
    label: 'Heart (US, warm)',
    engine: 'kokoro',
    lang: 'en-US',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/af_heart.bin',
  },
  {
    id: 'af_bella',
    label: 'Bella (US, soft)',
    engine: 'kokoro',
    lang: 'en-US',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/af_bella.bin',
  },
  {
    id: 'af_sky',
    label: 'Sky (US, crisp)',
    engine: 'kokoro',
    lang: 'en-US',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/af_sky.bin',
  },
  {
    id: 'am_adam',
    label: 'Adam (US, baritone)',
    engine: 'kokoro',
    lang: 'en-US',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/am_adam.bin',
  },
  {
    id: 'am_michael',
    label: 'Michael (US, steady)',
    engine: 'kokoro',
    lang: 'en-US',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/am_michael.bin',
  },
  {
    id: 'bf_emma',
    label: 'Emma (UK, clear)',
    engine: 'kokoro',
    lang: 'en-GB',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/bf_emma.bin',
  },
  {
    id: 'bm_george',
    label: 'George (UK, narrator)',
    engine: 'kokoro',
    lang: 'en-GB',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/bm_george.bin',
  },
];

export const PIPER_VOICES: NeuralVoiceSpec[] = [
  {
    id: 'en_US-lessac-medium',
    label: 'Lessac (US, medium)',
    engine: 'piper',
    lang: 'en-US',
    approxMb: 60,
    downloadUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx',
  },
  {
    id: 'en_US-amy-medium',
    label: 'Amy (US, warm)',
    engine: 'piper',
    lang: 'en-US',
    approxMb: 60,
    downloadUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/amy/medium/en_US-amy-medium.onnx',
  },
  {
    id: 'en_US-ryan-medium',
    label: 'Ryan (US, crisp)',
    engine: 'piper',
    lang: 'en-US',
    approxMb: 60,
    downloadUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/medium/en_US-ryan-medium.onnx',
  },
  {
    id: 'en_GB-alba-medium',
    label: 'Alba (UK, clear)',
    engine: 'piper',
    lang: 'en-GB',
    approxMb: 60,
    downloadUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/alba/medium/en_GB-alba-medium.onnx',
  },
];

export const KOKORO_BASE_MODEL_URL =
  'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/onnx/model_quantized.onnx';

export interface TtsEngineMeta {
  id: TtsEngineId;
  label: string;
  shortDesc: string;
}

export const TTS_ENGINE_META: Record<TtsEngineId, TtsEngineMeta> = {
  kokoro: {
    id: 'kokoro',
    label: 'Kokoro Worker',
    shortDesc: 'Expressive local browser neural voice (opt-in cached download).',
  },
  piper: {
    id: 'piper',
    label: 'Piper Fallback',
    shortDesc: 'Lightweight local fallback voice pack.',
  },
  chatterbox: {
    id: 'chatterbox',
    label: 'Chatterbox Remote',
    shortDesc: 'Self-hosted expressive TTS with exaggeration slider via proxy.',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI-Compat Audio',
    shortDesc: 'Cloud or local /v1/audio/speech endpoint.',
  },
  browser: {
    id: 'browser',
    label: 'Browser Web Speech',
    shortDesc: 'Zero-download built-in OS speech synthesis.',
  },
};

export const DEFAULT_TTS_CASCADE: TtsEngineId[] = [
  'kokoro',
  'piper',
  'chatterbox',
  'openai',
  'browser',
];

/**
 * Splits prose into clean spoken sentences for low-latency streaming playback
 * and sentence N+1 lookahead pre-synthesis without leaving gaps or clipping abbreviations.
 */
export function splitIntoSentences(text: string, maxChunkLen = 280): string[] {
  const clean = (text ?? '')
    .replace(/<mood\s*=\s*[^>]+>/gi, '')
    .replace(/\[mood\s*:[^\]]+\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];

  const abbrev = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e)$/i;
  const out: string[] = [];
  let buf = '';

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    buf += ch;
    const isEndPunct = ch === '.' || ch === '!' || ch === '?';
    if (!isEndPunct) continue;
    const next = clean[i + 1];
    // Include trailing closing quote or bracket with the sentence
    if (next === '"' || next === "'" || next === ')' || next === ']') {
      buf += next;
      i += 1;
    }
    const nextAfter = clean[i + 1];
    if (nextAfter && nextAfter !== ' ' && nextAfter !== '\n') continue;
    if (ch === '.' && abbrev.test(buf.slice(0, -1).trim())) continue;

    const trimmed = buf.trim();
    if (trimmed) {
      pushChunked(out, trimmed, maxChunkLen);
    }
    buf = '';
  }

  const tail = buf.trim();
  if (tail) pushChunked(out, tail, maxChunkLen);
  return out;
}

function pushChunked(out: string[], segment: string, maxLen: number): void {
  if (segment.length <= maxLen) {
    out.push(segment);
    return;
  }
  let remaining = segment;
  while (remaining.length > maxLen) {
    let cut = remaining.lastIndexOf(', ', maxLen);
    if (cut < maxLen * 0.45) cut = remaining.lastIndexOf(' ', maxLen);
    if (cut < 1) cut = maxLen;
    out.push(remaining.slice(0, cut + 1).trim());
    remaining = remaining.slice(cut + 1).trim();
  }
  if (remaining) out.push(remaining);
}

/**
 * Resolves the ordered fallback chain starting with the user's selected primary engine
 * (or following the saved cascade when auto-fallback is enabled).
 */
export function resolveVoiceCascade(
  settings: Pick<UserSettings, 'ttsProvider' | 'ttsCascade' | 'ttsAutoFallback'>
): TtsEngineId[] {
  const primary = settings.ttsProvider ?? 'browser';
  if (!settings.ttsAutoFallback) return [primary];
  const base = Array.isArray(settings.ttsCascade) && settings.ttsCascade.length > 0
    ? settings.ttsCascade
    : DEFAULT_TTS_CASCADE;
  const ordered: TtsEngineId[] = [primary];
  for (const eng of base) {
    if (!ordered.includes(eng)) ordered.push(eng);
  }
  for (const def of DEFAULT_TTS_CASCADE) {
    if (!ordered.includes(def)) ordered.push(def);
  }
  return ordered;
}

export function clampChatterboxExaggeration(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0.5;
  return Math.max(0.25, Math.min(2, Number(n.toFixed(2))));
}

/**
 * Returns true only when an OpenAI-compatible TTS endpoint is worth calling:
 * - Always requires a non-empty baseUrl
 * - Requires an API key for non-loopback hosts so fallback cascades never emit
 *   confusing "You didn't provide an API key" errors when users only meant to use
 *   local neural voices or Browser Speech.
 */
export function canAttemptOpenAiTts(baseUrl?: string, apiKey?: string): boolean {
  const urlStr = (baseUrl ?? '').trim();
  if (!urlStr) return false;
  if ((apiKey ?? '').trim()) return true;
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.localhost') ||
      /^127\./.test(host)
    );
  } catch {
    return false;
  }
}

/**
 * Converts raw upstream/proxy TTS errors (including nested OpenAI JSON envelopes)
 * into clean, concise plain-English messages suitable for toast notifications.
 */
export function formatFriendlyTtsError(raw: unknown): string {
  const fallback = 'Speech synthesis failed.';
  const text = (raw instanceof Error ? raw.message : String(raw ?? '')).trim();
  if (!text) return fallback;

  // Unwrap JSON envelopes like {"error":{"message":"..."}} or prefixed "Failed: {...}"
  const jsonStart = text.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(text.slice(jsonStart)) as {
        error?: { message?: unknown } | string;
        message?: unknown;
      };
      const inner =
        typeof parsed?.error === 'string'
          ? parsed.error
          : typeof parsed?.error?.message === 'string'
            ? parsed.error.message
            : typeof parsed?.message === 'string'
              ? parsed.message
              : '';
      if (inner.trim()) {
        const clean = inner.trim().replace(/\s+/g, ' ');
        return clean.length > 180 ? `${clean.slice(0, 177)}...` : clean;
      }
    } catch {
      // Fall through to plain-text sanitization
    }
  }

  const single = text.replace(/\s+/g, ' ');
  return single.length > 180 ? `${single.slice(0, 177)}...` : single;
}

export interface NeuralCacheSummary {
  cachedUrls: string[];
  totalBytes: number;
  hasKokoroModel: boolean;
  cachedVoices: string[];
}

export async function getNeuralVoiceCacheSummary(): Promise<NeuralCacheSummary> {
  if (typeof caches === 'undefined') {
    return { cachedUrls: [], totalBytes: 0, hasKokoroModel: false, cachedVoices: [] };
  }
  try {
    const cache = await caches.open(NEURAL_TTS_CACHE_NAME);
    const keys = await cache.keys();
    let totalBytes = 0;
    const cachedUrls: string[] = [];
    const cachedVoices: string[] = [];
    let hasKokoroModel = false;

    for (const req of keys) {
      cachedUrls.push(req.url);
      if (req.url === KOKORO_BASE_MODEL_URL) hasKokoroModel = true;
      const kMatch = KOKORO_VOICES.find((v) => v.downloadUrl === req.url);
      if (kMatch) cachedVoices.push(`kokoro:${kMatch.id}`);
      const pMatch = PIPER_VOICES.find((v) => v.downloadUrl === req.url);
      if (pMatch) cachedVoices.push(`piper:${pMatch.id}`);
      const resp = await cache.match(req);
      const len = Number.parseInt(resp?.headers.get('content-length') || '0', 10);
      if (Number.isFinite(len) && len > 0) totalBytes += len;
    }

    return { cachedUrls, totalBytes, hasKokoroModel, cachedVoices };
  } catch {
    return { cachedUrls: [], totalBytes: 0, hasKokoroModel: false, cachedVoices: [] };
  }
}

export async function clearNeuralVoiceCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    await caches.delete(NEURAL_TTS_CACHE_NAME);
  } catch {
    // ignore
  }
}
