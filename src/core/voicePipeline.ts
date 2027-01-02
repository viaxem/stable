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

import type { TtsComputeBackend, TtsEngineId, UserSettings } from '../types/sable';

export const NEURAL_TTS_CACHE_NAME = 'stable-neural-tts-v1';
export const KOKORO_VOICES_CACHE_NAME = 'kokoro-voices';
export const TRANSFORMERS_CACHE_NAME = 'transformers-cache';
export const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

export interface NeuralVoiceSpec {
  id: string;
  label: string;
  engine: 'kokoro' | 'piper';
  lang: string;
  approxMb: number;
  downloadUrl: string;
  jsonConfigUrl?: string;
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
    id: 'af_nova',
    label: 'Nova (US, bright)',
    engine: 'kokoro',
    lang: 'en-US',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/af_nova.bin',
  },
  {
    id: 'af_sarah',
    label: 'Sarah (US, calm)',
    engine: 'kokoro',
    lang: 'en-US',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/af_sarah.bin',
  },
  {
    id: 'af_nicole',
    label: 'Nicole (US, whisper)',
    engine: 'kokoro',
    lang: 'en-US',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/af_nicole.bin',
  },
  {
    id: 'af_kore',
    label: 'Kore (US, clear)',
    engine: 'kokoro',
    lang: 'en-US',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/af_kore.bin',
  },
  {
    id: 'af_alloy',
    label: 'Alloy (US, balanced)',
    engine: 'kokoro',
    lang: 'en-US',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/af_alloy.bin',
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
    id: 'am_fenrir',
    label: 'Fenrir (US, deep)',
    engine: 'kokoro',
    lang: 'en-US',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/am_fenrir.bin',
  },
  {
    id: 'am_onyx',
    label: 'Onyx (US, warm bass)',
    engine: 'kokoro',
    lang: 'en-US',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/am_onyx.bin',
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
    id: 'bf_isabella',
    label: 'Isabella (UK, gentle)',
    engine: 'kokoro',
    lang: 'en-GB',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/bf_isabella.bin',
  },
  {
    id: 'bm_george',
    label: 'George (UK, narrator)',
    engine: 'kokoro',
    lang: 'en-GB',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/bm_george.bin',
  },
  {
    id: 'bm_lewis',
    label: 'Lewis (UK, calm)',
    engine: 'kokoro',
    lang: 'en-GB',
    approxMb: 1,
    downloadUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/bm_lewis.bin',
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
    jsonConfigUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json',
  },
  {
    id: 'en_US-amy-medium',
    label: 'Amy (US, warm)',
    engine: 'piper',
    lang: 'en-US',
    approxMb: 60,
    downloadUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/amy/medium/en_US-amy-medium.onnx',
    jsonConfigUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/amy/medium/en_US-amy-medium.onnx.json',
  },
  {
    id: 'en_US-ryan-medium',
    label: 'Ryan (US, crisp)',
    engine: 'piper',
    lang: 'en-US',
    approxMb: 60,
    downloadUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/medium/en_US-ryan-medium.onnx',
    jsonConfigUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/medium/en_US-ryan-medium.onnx.json',
  },
  {
    id: 'en_GB-alba-medium',
    label: 'Alba (UK, clear)',
    engine: 'piper',
    lang: 'en-GB',
    approxMb: 60,
    downloadUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/alba/medium/en_GB-alba-medium.onnx',
    jsonConfigUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/alba/medium/en_GB-alba-medium.onnx.json',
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

/**
 * Encodes mono float PCM samples [-1, 1] into a standard 44-byte RIFF/WAVE PCM16 ArrayBuffer.
 */
export function encodePcmFloatToWav(samples: ArrayLike<number>, sampleRate = 22050): ArrayBuffer {
  const safeRate = Number.isFinite(sampleRate) && sampleRate > 0 ? Math.round(sampleRate) : 22050;
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, safeRate, true);
  view.setUint32(28, safeRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, Number(samples[i]) || 0));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }
  return buf;
}

/**
 * Converts eSpeak IPA phoneme lines into Piper VITS phoneme IDs (`^` + interspersed `_` + `$`).
 */
export function piperTextToPhonemeIds(
  phonemeLines: string[],
  phonemeIdMap: Record<string, number[]>
): number[] {
  const pad = Array.isArray(phonemeIdMap._) ? phonemeIdMap._ : [0];
  const bos = Array.isArray(phonemeIdMap['^']) ? phonemeIdMap['^'] : [1];
  const eos = Array.isArray(phonemeIdMap.$) ? phonemeIdMap.$ : [2];

  const joined = phonemeLines
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');
  const ids: number[] = [...bos, ...pad];

  for (const ch of Array.from(joined)) {
    const mapped = phonemeIdMap[ch];
    if (Array.isArray(mapped) && mapped.length > 0) {
      ids.push(...mapped, ...pad);
    }
  }
  ids.push(...eos);
  return ids;
}

export interface NeuralCacheSummary {
  cachedUrls: string[];
  totalBytes: number;
  hasKokoroModel: boolean;
  hasKokoroFp32Model: boolean;
  hasKokoroQ8Model: boolean;
  cachedVoices: string[];
}

export interface KokoroExecutionPlan {
  device: 'webgpu' | 'wasm';
  dtype: 'fp32' | 'q8';
}

export async function detectWebGpuCapability(): Promise<{
  supported: boolean;
  adapterLabel?: string;
}> {
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    const gpu = (
      nav as (Navigator & { gpu?: { requestAdapter?: () => Promise<unknown> } }) | undefined
    )?.gpu;
    if (!gpu || typeof gpu.requestAdapter !== 'function') {
      return { supported: false };
    }
    const adapter = (await gpu.requestAdapter()) as {
      info?: { description?: string; architecture?: string; vendor?: string };
    } | null;
    if (!adapter) {
      return { supported: false };
    }
    const rawLabel =
      adapter.info?.description || adapter.info?.architecture || adapter.info?.vendor || '';
    const adapterLabel = typeof rawLabel === 'string' && rawLabel.trim() ? rawLabel.trim() : undefined;
    return { supported: true, adapterLabel };
  } catch {
    return { supported: false };
  }
}

export function resolveKokoroDownloadPlan(
  preference: TtsComputeBackend | undefined,
  hasWebGpu: boolean
): KokoroExecutionPlan {
  const pref = preference ?? 'auto';
  if (hasWebGpu && (pref === 'webgpu' || pref === 'auto')) {
    return { device: 'webgpu', dtype: 'fp32' };
  }
  return { device: 'wasm', dtype: 'q8' };
}

export function resolveKokoroSynthPlan(
  preference: TtsComputeBackend | undefined,
  hasWebGpu: boolean,
  cached: { hasFp32: boolean; hasQ8: boolean }
): KokoroExecutionPlan | null {
  if (!cached.hasFp32 && !cached.hasQ8) return null;
  const pref = preference ?? 'auto';
  const wantsWebGpu = hasWebGpu && (pref === 'webgpu' || pref === 'auto');
  if (wantsWebGpu) {
    if (cached.hasFp32) return { device: 'webgpu', dtype: 'fp32' };
    if (cached.hasQ8) return { device: 'wasm', dtype: 'q8' };
  }
  if (cached.hasQ8) return { device: 'wasm', dtype: 'q8' };
  return { device: 'wasm', dtype: 'fp32' };
}

export async function getNeuralVoiceCacheSummary(): Promise<NeuralCacheSummary> {
  if (typeof caches === 'undefined') {
    return {
      cachedUrls: [],
      totalBytes: 0,
      hasKokoroModel: false,
      hasKokoroFp32Model: false,
      hasKokoroQ8Model: false,
      cachedVoices: [],
    };
  }
  try {
    const urlSet = new Set<string>();
    const voiceSet = new Set<string>();
    let totalBytes = 0;
    let hasKokoroFp32Model = false;
    let hasKokoroQ8Model = false;

    const inspectCache = async (name: string, filterKokoroOnly: boolean) => {
      const cache = await caches.open(name);
      const keys = await cache.keys();
      for (const req of keys) {
        if (filterKokoroOnly && !req.url.includes('Kokoro-82M')) continue;
        urlSet.add(req.url);
        if (req.url === KOKORO_BASE_MODEL_URL || (req.url.includes('Kokoro-82M') && /model_quantized\.onnx/i.test(req.url))) {
          hasKokoroQ8Model = true;
        } else if (req.url.includes('Kokoro-82M') && /\/model\.onnx(?:_data)?(?:[?#]|$)/i.test(req.url)) {
          hasKokoroFp32Model = true;
        }
        const kMatch = KOKORO_VOICES.find((v) => v.downloadUrl === req.url);
        if (kMatch) voiceSet.add(`kokoro:${kMatch.id}`);
        const pMatch = PIPER_VOICES.find((v) => v.downloadUrl === req.url);
        if (pMatch) voiceSet.add(`piper:${pMatch.id}`);

        const resp = await cache.match(req);
        if (!resp) continue;
        const len = Number.parseInt(resp.headers.get('content-length') || '0', 10);
        if (Number.isFinite(len) && len > 0) {
          totalBytes += len;
        } else {
          try {
            const b = await resp.clone().blob();
            totalBytes += b.size;
          } catch {
            // ignore opaque/unreadable response size
          }
        }
      }
    };

    await inspectCache(NEURAL_TTS_CACHE_NAME, false);
    await inspectCache(KOKORO_VOICES_CACHE_NAME, false);
    await inspectCache(TRANSFORMERS_CACHE_NAME, true);

    return {
      cachedUrls: Array.from(urlSet),
      totalBytes,
      hasKokoroModel: hasKokoroFp32Model || hasKokoroQ8Model,
      hasKokoroFp32Model,
      hasKokoroQ8Model,
      cachedVoices: Array.from(voiceSet),
    };
  } catch {
    return {
      cachedUrls: [],
      totalBytes: 0,
      hasKokoroModel: false,
      hasKokoroFp32Model: false,
      hasKokoroQ8Model: false,
      cachedVoices: [],
    };
  }
}

export interface KokoroCacheStatus {
  plan: KokoroExecutionPlan;
  baseCached: boolean;
  voiceCached: boolean;
  fullyCached: boolean;
}

export function getKokoroCacheStatus(
  summary: NeuralCacheSummary | null,
  voiceId: string,
  preference: TtsComputeBackend | undefined,
  hasWebGpu: boolean
): KokoroCacheStatus {
  const plan = resolveKokoroDownloadPlan(preference, hasWebGpu);
  if (!summary) {
    return { plan, baseCached: false, voiceCached: false, fullyCached: false };
  }
  const baseCached = plan.dtype === 'fp32' ? summary.hasKokoroFp32Model : summary.hasKokoroQ8Model;
  const voiceCached = summary.cachedVoices.includes(`kokoro:${voiceId}`);
  return {
    plan,
    baseCached,
    voiceCached,
    fullyCached: baseCached && voiceCached,
  };
}

export function isPiperVoiceCached(summary: NeuralCacheSummary | null, voiceId: string): boolean {
  if (!summary) return false;
  return summary.cachedVoices.includes(`piper:${voiceId}`);
}

export interface CachedNeuralItem {
  key: string;
  label: string;
  engine: 'kokoro' | 'piper';
  kind: 'model' | 'voice';
  approxLabel: string;
  removable: boolean;
}

export function listCachedNeuralVoiceItems(summary: NeuralCacheSummary | null): CachedNeuralItem[] {
  if (!summary) return [];
  const items: CachedNeuralItem[] = [];
  if (summary.hasKokoroFp32Model) {
    items.push({
      key: 'model:kokoro-fp32',
      label: 'Kokoro FP32 Base Model (WebGPU)',
      engine: 'kokoro',
      kind: 'model',
      approxLabel: '~326 MB',
      removable: false,
    });
  }
  if (summary.hasKokoroQ8Model) {
    items.push({
      key: 'model:kokoro-q8',
      label: 'Kokoro Q8 Base Model (WASM)',
      engine: 'kokoro',
      kind: 'model',
      approxLabel: '~86 MB',
      removable: false,
    });
  }
  for (const entry of summary.cachedVoices) {
    if (entry.startsWith('kokoro:')) {
      const id = entry.slice('kokoro:'.length);
      const spec = KOKORO_VOICES.find((v) => v.id === id);
      items.push({
        key: entry,
        label: spec?.label ?? id,
        engine: 'kokoro',
        kind: 'voice',
        approxLabel: spec ? `~${spec.approxMb} MB` : '~1 MB',
        removable: true,
      });
    } else if (entry.startsWith('piper:')) {
      const id = entry.slice('piper:'.length);
      const spec = PIPER_VOICES.find((v) => v.id === id);
      items.push({
        key: entry,
        label: spec?.label ?? id,
        engine: 'piper',
        kind: 'voice',
        approxLabel: spec ? `~${spec.approxMb} MB` : '~60 MB',
        removable: true,
      });
    }
  }
  return items;
}

export async function removeCachedNeuralVoice(voiceKey: string): Promise<void> {
  if (typeof caches === 'undefined') return;
  const targets: string[] = [];
  if (voiceKey.startsWith('kokoro:')) {
    const spec = KOKORO_VOICES.find((v) => v.id === voiceKey.slice('kokoro:'.length));
    if (spec) targets.push(spec.downloadUrl);
  } else if (voiceKey.startsWith('piper:')) {
    const spec = PIPER_VOICES.find((v) => v.id === voiceKey.slice('piper:'.length));
    if (spec) {
      targets.push(spec.downloadUrl);
      if (spec.jsonConfigUrl) targets.push(spec.jsonConfigUrl);
    }
  }
  if (targets.length === 0) return;
  const cacheNames = [NEURAL_TTS_CACHE_NAME, KOKORO_VOICES_CACHE_NAME, TRANSFORMERS_CACHE_NAME];
  for (const name of cacheNames) {
    try {
      const cache = await caches.open(name);
      await Promise.all(targets.map((url) => cache.delete(url)));
    } catch {
      // ignore missing/unreadable caches
    }
  }
}

export async function clearNeuralVoiceCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    await caches.delete(NEURAL_TTS_CACHE_NAME);
    await caches.delete(KOKORO_VOICES_CACHE_NAME);
    const tfCache = await caches.open(TRANSFORMERS_CACHE_NAME);
    const keys = await tfCache.keys();
    await Promise.all(
      keys
        .filter((req) => req.url.includes('Kokoro-82M'))
        .map((req) => tfCache.delete(req))
    );
    const remaining = await tfCache.keys();
    if (remaining.length === 0) {
      await caches.delete(TRANSFORMERS_CACHE_NAME);
    }
  } catch {
    // ignore
  }
}

