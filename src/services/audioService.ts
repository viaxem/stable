/**
 * Smart Audio Service for Stable:
 * - Browser-native Web Speech synthesis (per-character voice, pitch, rate)
 * - OpenAI-compatible & Chatterbox Remote TTS via SSRF-pinned `/api/audio/speech`
 * - Dedicated lazy Neural TTS Worker (`ttsWorker.ts`) for opt-in Kokoro/Piper asset caching
 * - Cascading smart voice pipeline (`kokoro` -> `piper` -> `chatterbox` -> `openai` -> `browser`)
 *   with sentence-boundary chunking and immediate cancellation
 * - Optional mic VAD silence auto-stop helper for dictation
 * - OpenAI-compatible STT dictation via `/api/audio/transcriptions`
 */

import type { CharacterCard, TtsComputeBackend, TtsEngineId, UserSettings } from '../types/sable';
import {
  KOKORO_BASE_MODEL_URL,
  KOKORO_VOICES,
  PIPER_VOICES,
  canAttemptOpenAiTts,
  clampChatterboxExaggeration,
  formatFriendlyTtsError,
  resolveVoiceCascade,
  splitIntoSentences,
} from '../core/voicePipeline';

let activeAudioEl: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let activePipelineRunId = 0;
let ttsWorkerInstance: Worker | null = null;
const workerWaiters = new Map<string, (msg: Record<string, unknown>) => void>();

function getTtsWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!ttsWorkerInstance) {
    try {
      ttsWorkerInstance = new Worker(new URL('../workers/ttsWorker.ts', import.meta.url), {
        type: 'module',
      });
      ttsWorkerInstance.onmessage = (ev: MessageEvent<Record<string, unknown>>) => {
        const data = ev.data;
        if (!data || typeof data.id !== 'string') return;
        const waiter = workerWaiters.get(data.id);
        if (waiter) waiter(data);
      };
      ttsWorkerInstance.onerror = () => {
        for (const [id, fn] of workerWaiters.entries()) {
          fn({ type: 'error', id, error: 'Neural TTS worker failed to start.' });
        }
        workerWaiters.clear();
        try {
          ttsWorkerInstance?.terminate();
        } catch {
          // ignore
        }
        ttsWorkerInstance = null;
      };
    } catch {
      return null;
    }
  }
  return ttsWorkerInstance;
}

const MAX_FALLBACK_TTS_ASSET_BYTES = 250 * 1024 * 1024;

function isSafeFallbackTtsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:') {
      const h = u.hostname.toLowerCase();
      return (
        h === '127.0.0.1' ||
        h === 'localhost' ||
        (typeof window !== 'undefined' && window.location?.origin === u.origin)
      );
    }
    return false;
  } catch {
    return false;
  }
}

export function downloadNeuralTtsAsset(options: {
  url: string;
  label: string;
  onProgress?: (pct: number, received: number, total: number) => void;
}): { promise: Promise<{ bytes: number; url: string }>; cancel: () => void } {
  const id = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const worker = getTtsWorker();

  if (!worker) {
    // Fallback main-thread fetch into CacheStorage if Workers are unavailable
    const controller = new AbortController();
    const promise = (async () => {
      if (!isSafeFallbackTtsUrl(options.url)) {
        throw new Error(`Blocked unsafe URL for ${options.label}.`);
      }
      const res = await fetch(options.url, { signal: controller.signal, mode: 'cors' });
      if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${options.label}`);
      const contentLen = Number.parseInt(res.headers.get('content-length') || '0', 10) || 0;
      if (contentLen > MAX_FALLBACK_TTS_ASSET_BYTES) {
        throw new Error(`${options.label} exceeds maximum allowed size.`);
      }
      const blob = await res.blob();
      if (blob.size > MAX_FALLBACK_TTS_ASSET_BYTES) {
        throw new Error(`${options.label} exceeded maximum allowed size.`);
      }
      if (typeof caches !== 'undefined') {
        const cache = await caches.open('stable-neural-tts-v1');
        await cache.put(
          options.url,
          new Response(blob, {
            headers: {
              'Content-Type': blob.type || 'application/octet-stream',
              'Content-Length': String(blob.size),
            },
          })
        );
      }
      options.onProgress?.(100, blob.size, blob.size);
      return { bytes: blob.size, url: options.url };
    })();
    return { promise, cancel: () => controller.abort() };
  }

  const promise = new Promise<{ bytes: number; url: string }>((resolve, reject) => {
    workerWaiters.set(id, (msg) => {
      if (msg.type === 'progress') {
        options.onProgress?.(
          Number(msg.pct || 0),
          Number(msg.received || 0),
          Number(msg.total || 0)
        );
      } else if (msg.type === 'download_done') {
        workerWaiters.delete(id);
        resolve({ bytes: Number(msg.bytes || 0), url: String(msg.url || options.url) });
      } else if (msg.type === 'cancelled') {
        workerWaiters.delete(id);
        reject(new Error('Download cancelled.'));
      } else if (msg.type === 'error') {
        workerWaiters.delete(id);
        reject(new Error(String(msg.error || 'Download failed.')));
      }
    });
    worker.postMessage({ type: 'download', id, url: options.url, label: options.label });
  });

  return {
    promise,
    cancel: () => {
      worker.postMessage({ type: 'cancel', id });
      workerWaiters.delete(id);
    },
  };
}

export function downloadKokoroPack(
  voiceId: string,
  onProgress?: (pct: number, label?: string) => void,
  computeBackend: TtsComputeBackend = 'auto'
): { promise: Promise<{ bytes: number; device?: string; dtype?: string }>; cancel: () => void } {
  const id = `dlk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const worker = getTtsWorker();
  const voiceSpec = KOKORO_VOICES.find((v) => v.id === voiceId) ?? KOKORO_VOICES[0];
  if (!worker) {
    return {
      promise: Promise.reject(new Error('Web Workers are unavailable in this browser.')),
      cancel: () => {},
    };
  }
  const promise = new Promise<{ bytes: number; device?: string; dtype?: string }>((resolve, reject) => {
    workerWaiters.set(id, (msg) => {
      if (msg.type === 'progress') {
        onProgress?.(Number(msg.pct || 0), typeof msg.label === 'string' ? msg.label : undefined);
      } else if (msg.type === 'download_done') {
        workerWaiters.delete(id);
        resolve({
          bytes: Number(msg.bytes || 0),
          device: typeof msg.device === 'string' ? msg.device : undefined,
          dtype: typeof msg.dtype === 'string' ? msg.dtype : undefined,
        });
      } else if (msg.type === 'cancelled') {
        workerWaiters.delete(id);
        reject(new Error('Download cancelled.'));
      } else if (msg.type === 'error') {
        workerWaiters.delete(id);
        reject(new Error(String(msg.error || 'Kokoro download failed.')));
      }
    });
    worker.postMessage({
      type: 'download_kokoro',
      id,
      voiceId: voiceSpec.id,
      voiceUrl: voiceSpec.downloadUrl,
      label: voiceSpec.label,
      computeBackend,
    });
  });
  return {
    promise,
    cancel: () => {
      worker.postMessage({ type: 'cancel', id });
      workerWaiters.delete(id);
    },
  };
}

export function downloadPiperPack(
  voiceId: string,
  onProgress?: (pct: number, label?: string) => void
): { promise: Promise<{ bytes: number }>; cancel: () => void } {
  const id = `dlp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const worker = getTtsWorker();
  const voiceSpec = PIPER_VOICES.find((v) => v.id === voiceId) ?? PIPER_VOICES[0];
  if (!worker) {
    return {
      promise: Promise.reject(new Error('Web Workers are unavailable in this browser.')),
      cancel: () => {},
    };
  }
  const promise = new Promise<{ bytes: number }>((resolve, reject) => {
    workerWaiters.set(id, (msg) => {
      if (msg.type === 'progress') {
        onProgress?.(Number(msg.pct || 0), typeof msg.label === 'string' ? msg.label : undefined);
      } else if (msg.type === 'download_done') {
        workerWaiters.delete(id);
        resolve({ bytes: Number(msg.bytes || 0) });
      } else if (msg.type === 'cancelled') {
        workerWaiters.delete(id);
        reject(new Error('Download cancelled.'));
      } else if (msg.type === 'error') {
        workerWaiters.delete(id);
        reject(new Error(String(msg.error || 'Piper download failed.')));
      }
    });
    worker.postMessage({
      type: 'download_piper',
      id,
      voiceId: voiceSpec.id,
      onnxUrl: voiceSpec.downloadUrl,
      jsonUrl: voiceSpec.jsonConfigUrl || `${voiceSpec.downloadUrl}.json`,
      label: voiceSpec.label,
    });
  });
  return {
    promise,
    cancel: () => {
      worker.postMessage({ type: 'cancel', id });
      workerWaiters.delete(id);
    },
  };
}

export function unloadNeuralTtsModels(): void {
  if (ttsWorkerInstance) {
    try {
      ttsWorkerInstance.postMessage({ type: 'unload' });
    } catch {
      // ignore
    }
  }
}

export function stopAllSpeech(): void {
  activePipelineRunId += 1;
  for (const [id, fn] of workerWaiters.entries()) {
    if (id.startsWith('syn_')) {
      fn({ type: 'cancelled', id });
    }
  }
  if (ttsWorkerInstance) {
    try {
      // Send cancel_synth so stopping speech never aborts active voice-pack downloads.
      ttsWorkerInstance.postMessage({ type: 'cancel_synth' });
    } catch {
      // ignore
    }
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.src = '';
    } catch {
      // ignore
    }
    activeAudioEl = null;
  }
  if (activeAudioUrl) {
    try {
      URL.revokeObjectURL(activeAudioUrl);
    } catch {
      // ignore
    }
    activeAudioUrl = null;
  }
}

export function listBrowserVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  try {
    return window.speechSynthesis.getVoices();
  } catch {
    return [];
  }
}

export function speakWithBrowserTts(
  text: string,
  options?: {
    voiceUri?: string;
    pitch?: number;
    rate?: number;
    onEnd?: () => void;
    onError?: () => void;
  }
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  const clean = text.trim();
  if (!clean) return false;
  stopAllSpeech();
  const utt = new SpeechSynthesisUtterance(clean);
  if (options?.voiceUri) {
    const match = listBrowserVoices().find((v) => v.voiceURI === options.voiceUri);
    if (match) utt.voice = match;
  }
  if (typeof options?.pitch === 'number' && Number.isFinite(options.pitch)) {
    utt.pitch = Math.min(2, Math.max(0.5, options.pitch));
  }
  if (typeof options?.rate === 'number' && Number.isFinite(options.rate)) {
    utt.rate = Math.min(2, Math.max(0.5, options.rate));
  }
  utt.onend = () => options?.onEnd?.();
  utt.onerror = () => options?.onError?.();
  window.speechSynthesis.speak(utt);
  return true;
}

async function fetchProxySpeechBlob(options: {
  baseUrl: string;
  apiKey?: string;
  model?: string;
  voice?: string;
  speed?: number;
  text: string;
  accessToken?: string;
  dialect?: 'chatterbox';
  exaggeration?: number;
}): Promise<Blob> {
  const clean = options.text.trim().slice(0, 4096);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.accessToken) headers['X-Stable-Token'] = options.accessToken;
  const payload: Record<string, unknown> = {
    baseUrl: options.baseUrl,
    apiKey: options.apiKey || undefined,
    model: options.model || 'tts-1',
    voice: options.voice || 'alloy',
    speed: options.speed ?? 1.0,
    input: clean,
    responseFormat: 'mp3',
  };
  if (options.dialect === 'chatterbox') {
    payload.dialect = 'chatterbox';
    payload.exaggeration = clampChatterboxExaggeration(options.exaggeration);
  }
  const res = await fetch('/api/audio/speech', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(formatFriendlyTtsError(err?.error || `Speech synthesis failed (${res.status}).`));
  }
  return res.blob();
}

async function playAudioBlob(blob: Blob, runId: number): Promise<void> {
  if (runId !== activePipelineRunId) return;
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  if (activeAudioUrl) {
    try {
      URL.revokeObjectURL(activeAudioUrl);
    } catch {
      // ignore
    }
  }
  activeAudioUrl = url;
  activeAudioEl = audio;

  await new Promise<void>((resolve, reject) => {
    audio.onended = () => {
      if (activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        activeAudioUrl = null;
      }
      if (activeAudioEl === audio) activeAudioEl = null;
      resolve();
    };
    audio.onerror = () => {
      if (activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        activeAudioUrl = null;
      }
      if (activeAudioEl === audio) activeAudioEl = null;
      reject(new Error('Could not play generated audio.'));
    };
    audio.play().catch((err) => {
      if (activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        activeAudioUrl = null;
      }
      if (activeAudioEl === audio) activeAudioEl = null;
      reject(err);
    });
  });
}

export async function speakWithOpenAiTts(options: {
  baseUrl: string;
  apiKey?: string;
  model?: string;
  voice?: string;
  speed?: number;
  text: string;
  accessToken?: string;
  onEnd?: () => void;
  onError?: (err: string) => void;
}): Promise<void> {
  const clean = options.text.trim().slice(0, 4096);
  if (!clean) return;
  stopAllSpeech();
  const runId = activePipelineRunId;
  try {
    const blob = await fetchProxySpeechBlob(options);
    if (runId !== activePipelineRunId) return;
    await playAudioBlob(blob, runId);
    if (runId === activePipelineRunId) options.onEnd?.();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Speech synthesis failed.';
    options.onError?.(msg);
    throw err;
  }
}

async function tryWorkerNeuralTts(
  engine: 'kokoro' | 'piper',
  text: string,
  voiceId: string,
  speed = 1.0,
  computeBackend: TtsComputeBackend = 'auto',
  onProgress?: (label: string, pct: number) => void
): Promise<{ ok: true; blob: Blob; backend?: 'webgpu' | 'wasm' } | { ok: false; reason: string }> {
  const worker = getTtsWorker();
  if (!worker) return { ok: false, reason: 'Web Workers are unavailable in this browser.' };
  const id = `syn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const voiceSpec =
    engine === 'kokoro'
      ? KOKORO_VOICES.find((v) => v.id === voiceId)
      : PIPER_VOICES.find((v) => v.id === voiceId);

  return new Promise((resolve) => {
    let timer = 0;
    const armTimer = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        workerWaiters.delete(id);
        worker.postMessage({ type: 'cancel', id });
        resolve({ ok: false, reason: `${engine} worker timed out.` });
      }, ms);
    };

    armTimer(45_000);
    workerWaiters.set(id, (msg) => {
      if (msg.type === 'progress') {
        armTimer(45_000);
        onProgress?.(String(msg.label || engine), Number(msg.pct || 0));
        return;
      }
      window.clearTimeout(timer);
      workerWaiters.delete(id);
      if (msg.type === 'audio' && msg.wavBuffer instanceof ArrayBuffer) {
        const backend =
          msg.backend === 'webgpu' || msg.backend === 'wasm' ? msg.backend : undefined;
        resolve({ ok: true, blob: new Blob([msg.wavBuffer], { type: 'audio/wav' }), backend });
        return;
      }
      if (msg.type === 'cancelled') {
        resolve({ ok: false, reason: 'Speech cancelled.' });
        return;
      }
      resolve({ ok: false, reason: String(msg.reason || msg.error || `${engine} unavailable.`) });
    });

    worker.postMessage({
      type: 'synthesize',
      id,
      engine,
      text,
      voiceId,
      speed,
      computeBackend,
      modelUrl: engine === 'kokoro' ? KOKORO_BASE_MODEL_URL : undefined,
      voiceUrl: voiceSpec?.downloadUrl,
      voiceConfigUrl: voiceSpec?.jsonConfigUrl,
    });
  });
}

function speakSentenceBrowser(
  sentence: string,
  character?: CharacterCard,
  runId?: number
): Promise<void> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return Promise.reject(new Error('Browser speech synthesis is not supported.'));
  }
  return new Promise((resolve, reject) => {
    if (runId !== undefined && runId !== activePipelineRunId) {
      resolve();
      return;
    }
    const utt = new SpeechSynthesisUtterance(sentence);
    if (character?.ttsVoice) {
      const match = listBrowserVoices().find((v) => v.voiceURI === character.ttsVoice);
      if (match) utt.voice = match;
    }
    if (typeof character?.ttsPitch === 'number' && Number.isFinite(character.ttsPitch)) {
      utt.pitch = Math.min(2, Math.max(0.5, character.ttsPitch));
    }
    if (typeof character?.ttsRate === 'number' && Number.isFinite(character.ttsRate)) {
      utt.rate = Math.min(2, Math.max(0.5, character.ttsRate));
    }
    utt.onend = () => resolve();
    utt.onerror = () => reject(new Error('Browser speech synthesis error.'));
    window.speechSynthesis.speak(utt);
  });
}

export interface SmartVoicePipelineOptions {
  text: string;
  settings: UserSettings;
  character?: CharacterCard;
  openAiBaseUrl?: string;
  openAiApiKey?: string;
  accessToken?: string;
  onProgress?: (label: string, pct: number) => void;
  onEngineUsed?: (engine: TtsEngineId, note?: string, backend?: 'webgpu' | 'wasm') => void;
  onEnd?: () => void;
  onError?: (err: string) => void;
}

/**
 * Runs the cascading Smart Voice Pipeline across:
 * Kokoro worker -> Piper fallback -> Chatterbox Remote -> OpenAI-Compat -> Browser Speech.
 * Uses sentence-boundary chunking and lookahead pre-synthesis for neural & remote engines.
 */
export async function speakWithSmartPipeline(options: SmartVoicePipelineOptions): Promise<void> {
  const sentences = options.settings.ttsSentenceChunking !== false
    ? splitIntoSentences(options.text)
    : [options.text.trim()].filter(Boolean);
  if (sentences.length === 0) return;

  stopAllSpeech();
  const runId = activePipelineRunId;
  const cascade = resolveVoiceCascade(options.settings);

  const chatterboxUrl = (options.settings.chatterboxUrl ?? '').trim();
  const chatterboxVoice = options.character?.chatterboxVoice || options.settings.chatterboxVoice || 'default';
  const openAiUrl = (options.openAiBaseUrl ?? '').trim();
  const computeBackend = options.settings.ttsComputeBackend ?? 'auto';
  const primaryEngine = cascade[0];
  let primaryReason: string | null = null;
  let lastError = 'No voice engine succeeded.';

  const recordReason = (engine: TtsEngineId, reason: string) => {
    const clean = formatFriendlyTtsError(reason);
    lastError = clean;
    if (engine === primaryEngine && !primaryReason) {
      primaryReason = clean;
    }
  };

  for (const engine of cascade) {
    if (runId !== activePipelineRunId) return;
    try {
      if (engine === 'kokoro' || engine === 'piper') {
        const voiceId =
          engine === 'kokoro'
            ? (options.character?.kokoroVoice || options.settings.kokoroVoice || 'af_heart')
            : (options.character?.piperVoice || options.settings.piperVoice || 'en_US-lessac-medium');
        const speed = options.character?.ttsRate ?? 1.0;
        let currentRes = await tryWorkerNeuralTts(
          engine,
          sentences[0],
          voiceId,
          speed,
          computeBackend,
          options.onProgress
        );
        if (!currentRes.ok) {
          recordReason(engine, currentRes.reason);
          continue;
        }
        options.onEngineUsed?.(engine, undefined, currentRes.backend);
        for (let i = 0; i < sentences.length; i++) {
          if (runId !== activePipelineRunId) return;
          if (!currentRes.ok) {
            throw new Error(currentRes.reason);
          }
          const nextPromise =
            i + 1 < sentences.length
              ? tryWorkerNeuralTts(engine, sentences[i + 1], voiceId, speed, computeBackend)
              : null;
          await playAudioBlob(currentRes.blob, runId);
          if (nextPromise) {
            currentRes = await nextPromise;
          }
        }
        if (runId === activePipelineRunId) options.onEnd?.();
        return;
      }

      if (engine === 'chatterbox') {
        if (!chatterboxUrl) {
          recordReason(engine, 'Chatterbox Remote URL is not configured.');
          continue;
        }
        options.onEngineUsed?.('chatterbox');
        let nextBlobPromise: Promise<Blob> | null = fetchProxySpeechBlob({
          baseUrl: chatterboxUrl,
          apiKey: options.openAiApiKey,
          model: 'chatterbox',
          voice: chatterboxVoice,
          speed: options.character?.ttsRate ?? 1.0,
          text: sentences[0],
          accessToken: options.accessToken,
          dialect: 'chatterbox',
          exaggeration: options.settings.chatterboxExaggeration ?? 0.5,
        });
        for (let i = 0; i < sentences.length; i++) {
          if (runId !== activePipelineRunId) return;
          const currentBlob = await nextBlobPromise!;
          nextBlobPromise =
            i + 1 < sentences.length
              ? fetchProxySpeechBlob({
                  baseUrl: chatterboxUrl,
                  apiKey: options.openAiApiKey,
                  model: 'chatterbox',
                  voice: chatterboxVoice,
                  speed: options.character?.ttsRate ?? 1.0,
                  text: sentences[i + 1],
                  accessToken: options.accessToken,
                  dialect: 'chatterbox',
                  exaggeration: options.settings.chatterboxExaggeration ?? 0.5,
                })
              : null;
          await playAudioBlob(currentBlob, runId);
        }
        if (runId === activePipelineRunId) options.onEnd?.();
        return;
      }

      if (engine === 'openai') {
        if (!canAttemptOpenAiTts(openAiUrl, options.openAiApiKey)) {
          recordReason(
            engine,
            openAiUrl
              ? 'OpenAI-compatible TTS skipped (no API key configured for remote endpoint).'
              : 'OpenAI-compatible audio endpoint is not configured.'
          );
          continue;
        }
        options.onEngineUsed?.('openai');
        let nextBlobPromise: Promise<Blob> | null = fetchProxySpeechBlob({
          baseUrl: openAiUrl,
          apiKey: options.openAiApiKey,
          model: options.settings.ttsModel || 'tts-1',
          voice: options.settings.ttsVoice || 'alloy',
          speed: options.character?.ttsRate ?? 1.0,
          text: sentences[0],
          accessToken: options.accessToken,
        });
        for (let i = 0; i < sentences.length; i++) {
          if (runId !== activePipelineRunId) return;
          const currentBlob = await nextBlobPromise!;
          nextBlobPromise =
            i + 1 < sentences.length
              ? fetchProxySpeechBlob({
                  baseUrl: openAiUrl,
                  apiKey: options.openAiApiKey,
                  model: options.settings.ttsModel || 'tts-1',
                  voice: options.settings.ttsVoice || 'alloy',
                  speed: options.character?.ttsRate ?? 1.0,
                  text: sentences[i + 1],
                  accessToken: options.accessToken,
                })
              : null;
          await playAudioBlob(currentBlob, runId);
        }
        if (runId === activePipelineRunId) options.onEnd?.();
        return;
      }

      if (engine === 'browser') {
        const note = primaryEngine !== 'browser' ? (primaryReason ?? lastError) : undefined;
        options.onEngineUsed?.('browser', note);
        for (let i = 0; i < sentences.length; i++) {
          if (runId !== activePipelineRunId) return;
          await speakSentenceBrowser(sentences[i], options.character, runId);
        }
        if (runId === activePipelineRunId) options.onEnd?.();
        return;
      }
    } catch (err) {
      recordReason(engine, err instanceof Error ? err.message : `${engine} failed.`);
    }
  }

  if (runId === activePipelineRunId) {
    const finalMsg = primaryReason ?? lastError;
    options.onError?.(finalMsg);
    throw new Error(finalMsg);
  }
}

/**
 * Lightweight Web Audio API silence detector for optional mic dictation auto-stop.
 * Returns a cleanup function.
 */
export function createMicSilenceDetector(
  stream: MediaStream,
  options: { onSilence: () => void; silenceMs?: number; threshold?: number }
): () => void {
  if (typeof AudioContext === 'undefined') return () => {};
  const silenceMs = options.silenceMs ?? 1800;
  const threshold = options.threshold ?? 0.018;
  let ctx: AudioContext | null = null;
  let rafId = 0;
  let stopped = false;
  let sawSpeech = false;
  let lastLoudAt = Date.now();

  try {
    ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    const buf = new Uint8Array(analyser.frequencyBinCount);

    const tick = () => {
      if (stopped) return;
      analyser.getByteTimeDomainData(buf);
      let sumSq = 0;
      for (let i = 0; i < buf.length; i++) {
        const norm = (buf[i] - 128) / 128;
        sumSq += norm * norm;
      }
      const rms = Math.sqrt(sumSq / buf.length);
      if (rms >= threshold) {
        sawSpeech = true;
        lastLoudAt = Date.now();
      } else if (sawSpeech && Date.now() - lastLoudAt >= silenceMs) {
        stopped = true;
        options.onSilence();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  } catch {
    return () => {};
  }

  return () => {
    stopped = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
    }
  };
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    binary += String.fromCharCode(...buf.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function transcribeAudioBlob(options: {
  blob: Blob;
  baseUrl: string;
  apiKey?: string;
  model?: string;
  language?: string;
  accessToken?: string;
}): Promise<string> {
  const audioBase64 = await blobToBase64(options.blob);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.accessToken) headers['X-Stable-Token'] = options.accessToken;
  const res = await fetch('/api/audio/transcriptions', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      baseUrl: options.baseUrl,
      apiKey: options.apiKey || undefined,
      model: options.model || 'whisper-1',
      audioBase64,
      mimeType: options.blob.type || 'audio/webm',
      language: options.language || undefined,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Audio transcription failed (${res.status}).`);
  }
  return typeof data?.text === 'string' ? data.text.trim() : '';
}
