/**
 * Dedicated lazy ES module worker for 100% local in-browser Neural TTS (Kokoro & Piper).
 *
 * Security & lightness guarantees:
 * - Zero auto-download on app load: model/voice assets only download on explicit
 *   `download_kokoro` / `download_piper` / `download` actions in Settings.
 * - Heavy runtimes (`kokoro-js`, `@huggingface/transformers`, `onnxruntime-web`,
 *   `phonemizer`) are imported dynamically inside worker handlers so the initial
 *   main app bundle stays tiny.
 * - Zero JS `eval()`: uses ONNX Runtime Web WASM (`'wasm-unsafe-eval'`) with
 *   `numThreads = 1` so it works everywhere without COOP/COEP headers.
 */

import type { KokoroTTS } from 'kokoro-js';
import type * as OrtTypes from 'onnxruntime-web';
import type { TtsComputeBackend } from '../types/sable';
import {
  KOKORO_BASE_MODEL_URL,
  KOKORO_MODEL_ID,
  KOKORO_VOICES_CACHE_NAME,
  NEURAL_TTS_CACHE_NAME,
  TRANSFORMERS_CACHE_NAME,
  type KokoroExecutionPlan,
  detectWebGpuCapability,
  encodePcmFloatToWav,
  piperTextToPhonemeIds,
  resolveKokoroDownloadPlan,
  resolveKokoroSynthPlan,
} from '../core/voicePipeline';

interface DownloadMsg {
  type: 'download';
  id: string;
  url: string;
  label: string;
}

interface DownloadKokoroMsg {
  type: 'download_kokoro';
  id: string;
  voiceId: string;
  voiceUrl?: string;
  label: string;
  computeBackend?: TtsComputeBackend;
}

interface DownloadPiperMsg {
  type: 'download_piper';
  id: string;
  voiceId: string;
  onnxUrl: string;
  jsonUrl: string;
  label: string;
}

interface SynthesizeMsg {
  type: 'synthesize';
  id: string;
  engine: 'kokoro' | 'piper';
  text: string;
  voiceId: string;
  speed?: number;
  computeBackend?: TtsComputeBackend;
  modelUrl?: string;
  voiceUrl?: string;
  voiceConfigUrl?: string;
}

interface CancelMsg {
  type: 'cancel';
  id?: string;
}

interface CancelSynthMsg {
  type: 'cancel_synth';
}

interface UnloadMsg {
  type: 'unload';
}

type WorkerInMsg =
  | DownloadMsg
  | DownloadKokoroMsg
  | DownloadPiperMsg
  | SynthesizeMsg
  | CancelMsg
  | CancelSynthMsg
  | UnloadMsg;

interface PiperVoiceConfig {
  audio?: { sample_rate?: number };
  espeak?: { voice?: string };
  inference?: { noise_scale?: number; length_scale?: number; noise_w?: number };
  num_speakers?: number;
  phoneme_id_map?: Record<string, number[]>;
}

interface LoadedKokoroState {
  instance: KokoroTTS;
  device: 'webgpu' | 'wasm';
  dtype: 'fp32' | 'q8';
}

const IDLE_UNLOAD_MS = 90_000;
const MAX_TTS_ASSET_BYTES = 250 * 1024 * 1024;
const MAX_PIPER_CONFIG_BYTES = 2 * 1024 * 1024;
const MAX_SYNTH_TEXT_CHARS = 4_096;
const MAX_CANCELLED_SYNTH_IDS = 256;

const activeControllers = new Map<string, AbortController>();
const cancelledSynthIds = new Set<string>();
let globalSynthEpoch = 0;
let activeSynthCount = 0;
let idleUnloadTimer: ReturnType<typeof setTimeout> | null = null;

let wasmConfigured = false;
let webGpuCheckPromise: Promise<boolean> | null = null;
let kokoroLoadedKey: string | null = null;
let kokoroLoadPromise: Promise<LoadedKokoroState> | null = null;
const piperSessions = new Map<
  string,
  Promise<{ session: OrtTypes.InferenceSession; config: PiperVoiceConfig; backend: 'webgpu' | 'wasm' }>
>();

function addCancelledSynthId(id: string): void {
  if (cancelledSynthIds.has(id)) return;
  if (cancelledSynthIds.size >= MAX_CANCELLED_SYNTH_IDS) {
    const oldest = cancelledSynthIds.values().next().value;
    if (oldest !== undefined) cancelledSynthIds.delete(oldest);
  }
  cancelledSynthIds.add(id);
}

function isSafeTtsAssetUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:') {
      const h = u.hostname.toLowerCase();
      return (
        h === '127.0.0.1' ||
        h === 'localhost' ||
        (typeof self !== 'undefined' && self.location?.origin === u.origin)
      );
    }
    return false;
  } catch {
    return false;
  }
}

function releasePiperSessionEntry(
  entry: Promise<{ session: OrtTypes.InferenceSession; config: PiperVoiceConfig; backend: 'webgpu' | 'wasm' }>
): void {
  void entry
    .then(({ session }) => {
      const releasable = session as unknown as { release?: () => Promise<void> | void };
      return releasable.release?.();
    })
    .catch(() => {
      // ignore release errors during teardown
    });
}

function clearIdleUnloadTimer(): void {
  if (idleUnloadTimer !== null) {
    clearTimeout(idleUnloadTimer);
    idleUnloadTimer = null;
  }
}

function unloadIdleModels(): void {
  clearIdleUnloadTimer();
  if (activeSynthCount > 0 || activeControllers.size > 0) return;

  const prevKokoro = kokoroLoadPromise;
  kokoroLoadPromise = null;
  kokoroLoadedKey = null;
  if (prevKokoro) {
    void prevKokoro
      .then((loaded) => {
        const inst = loaded.instance as unknown as {
          dispose?: () => Promise<void> | void;
          model?: { dispose?: () => Promise<void> | void };
        };
        if (typeof inst.dispose === 'function') return inst.dispose();
        if (typeof inst.model?.dispose === 'function') return inst.model.dispose();
        return undefined;
      })
      .catch(() => {
        // ignore dispose errors
      });
  }

  for (const entry of piperSessions.values()) {
    releasePiperSessionEntry(entry);
  }
  piperSessions.clear();
}

function scheduleIdleUnload(): void {
  clearIdleUnloadTimer();
  if (activeSynthCount > 0 || activeControllers.size > 0) return;
  if (!kokoroLoadPromise && piperSessions.size === 0) return;
  idleUnloadTimer = setTimeout(() => {
    idleUnloadTimer = null;
    unloadIdleModels();
  }, IDLE_UNLOAD_MS);
}

function post(payload: Record<string, unknown>, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    (self as unknown as { postMessage: (msg: unknown, tr: Transferable[]) => void }).postMessage(
      payload,
      transfer
    );
  } else {
    self.postMessage(payload);
  }
}

function clampSpeed(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 1.0;
  return Math.max(0.5, Math.min(2.0, n));
}

async function hasUsableWebGpu(): Promise<boolean> {
  if (!webGpuCheckPromise) {
    webGpuCheckPromise = detectWebGpuCapability().then((r) => r.supported);
  }
  return webGpuCheckPromise;
}

async function configureWasmBackend(): Promise<void> {
  if (wasmConfigured) return;
  const [{ env: tfEnv }, ort] = await Promise.all([
    import('@huggingface/transformers'),
    import('onnxruntime-web'),
  ]);
  const isIsolated =
    typeof self !== 'undefined' &&
    Boolean((self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated);
  const wasmThreads = isIsolated
    ? Math.min(4, Math.max(1, ((typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 2) || 2) - 1))
    : 1;

  const onnxBackend = (
    tfEnv as unknown as {
      backends?: {
        onnx?: { wasm?: { numThreads?: number; proxy?: boolean; wasmPaths?: string } };
      };
    }
  ).backends?.onnx;
  if (onnxBackend?.wasm) {
    onnxBackend.wasm.numThreads = wasmThreads;
    onnxBackend.wasm.proxy = false;
  }
  if (ort.env?.wasm) {
    ort.env.wasm.numThreads = wasmThreads;
    ort.env.wasm.proxy = false;
    if (!ort.env.wasm.wasmPaths) {
      ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/';
    }
  }
  wasmConfigured = true;
}

async function fetchAndCacheFile(
  url: string,
  label: string,
  cacheName: string,
  id: string,
  controller: AbortController,
  onChunk?: (received: number, total: number) => void
): Promise<number> {
  if (!isSafeTtsAssetUrl(url)) {
    throw new Error(`Blocked unsafe URL for ${label}.`);
  }
  const res = await fetch(url, { signal: controller.signal, mode: 'cors' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${label}`);
  }
  const contentLength = Number.parseInt(res.headers.get('content-length') || '0', 10) || 0;
  if (contentLength > MAX_TTS_ASSET_BYTES) {
    throw new Error(`${label} exceeds maximum allowed size (${MAX_TTS_ASSET_BYTES} bytes).`);
  }
  const contentType = res.headers.get('content-type') || 'application/octet-stream';

  let blob: Blob;
  if (res.body) {
    const reader = res.body.getReader();
    const chunks: BlobPart[] = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_TTS_ASSET_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error(`${label} exceeded maximum allowed download size.`);
      }
      chunks.push(value);
      if (onChunk) {
        onChunk(received, contentLength);
      } else {
        const pct = contentLength > 0 ? Math.min(99, Math.round((received / contentLength) * 100)) : 50;
        post({ type: 'progress', id, label, pct, received, total: contentLength });
      }
    }
    blob = new Blob(chunks, { type: contentType });
  } else {
    blob = await res.blob();
    if (blob.size > MAX_TTS_ASSET_BYTES) {
      throw new Error(`${label} exceeded maximum allowed download size.`);
    }
  }

  if (typeof caches !== 'undefined') {
    const cache = await caches.open(cacheName);
    await cache.put(
      url,
      new Response(blob, {
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(blob.size),
        },
      })
    );
  }
  return blob.size;
}

async function handleDownload(msg: DownloadMsg): Promise<void> {
  const controller = new AbortController();
  activeControllers.set(msg.id, controller);
  try {
    post({ type: 'progress', id: msg.id, label: msg.label, pct: 0, received: 0, total: 0 });
    const bytes = await fetchAndCacheFile(
      msg.url,
      msg.label,
      NEURAL_TTS_CACHE_NAME,
      msg.id,
      controller
    );
    post({ type: 'download_done', id: msg.id, label: msg.label, url: msg.url, bytes });
  } catch (err) {
    if (controller.signal.aborted) {
      post({ type: 'cancelled', id: msg.id });
    } else {
      post({
        type: 'error',
        id: msg.id,
        error: err instanceof Error ? err.message : `Failed to download ${msg.label}`,
      });
    }
  } finally {
    activeControllers.delete(msg.id);
  }
}

async function loadKokoroWithPlan(
  plan: KokoroExecutionPlan,
  progressId?: string,
  label = 'Kokoro-82M',
  allowWasmFallback = true
): Promise<LoadedKokoroState> {
  const key = `${plan.device}:${plan.dtype}`;
  if (kokoroLoadPromise && kokoroLoadedKey === key) {
    return kokoroLoadPromise;
  }
  if (kokoroLoadPromise && kokoroLoadedKey !== key) {
    const prev = await kokoroLoadPromise.catch(() => null);
    const disposable = prev?.instance?.model as unknown as { dispose?: () => Promise<void> } | undefined;
    await disposable?.dispose?.().catch(() => {});
    kokoroLoadPromise = null;
    kokoroLoadedKey = null;
  }

  kokoroLoadedKey = key;
  const nextPromise: Promise<LoadedKokoroState> = (async (): Promise<LoadedKokoroState> => {
    await configureWasmBackend();
    const { KokoroTTS: KokoroCls } = await import('kokoro-js');
    let lastPct = -1;
    const progress_callback = (info: unknown) => {
      if (!progressId) return;
      const ev = info as {
        status?: string;
        progress?: number;
        loaded?: number;
        total?: number;
        file?: string;
      };
      if (ev.status === 'progress') {
        const rawPct =
          typeof ev.progress === 'number' && Number.isFinite(ev.progress)
            ? ev.progress
            : ev.total && ev.loaded
              ? (ev.loaded / ev.total) * 100
              : 0;
        const isMainOnnx = typeof ev.file === 'string' && ev.file.includes('.onnx');
        const pct = Math.min(99, Math.max(0, Math.round(rawPct)));
        if (isMainOnnx || pct !== lastPct) {
          lastPct = pct;
          post({
            type: 'progress',
            id: progressId,
            label: ev.file ? `${label} (${ev.file.split('/').pop()})` : label,
            pct,
            received: Number(ev.loaded || 0),
            total: Number(ev.total || 0),
          });
        }
      }
    };

    try {
      const instance = await KokoroCls.from_pretrained(KOKORO_MODEL_ID, {
        dtype: plan.dtype,
        device: plan.device,
        progress_callback,
      });
      return { instance, device: plan.device, dtype: plan.dtype };
    } catch (err) {
      if (plan.device === 'webgpu' && allowWasmFallback) {
        const fallbackDtype = (await hasCachedKokoroVariants()).hasQ8 ? 'q8' : plan.dtype;
        const fallbackKey = `wasm:${fallbackDtype}`;
        kokoroLoadedKey = fallbackKey;
        const fallbackInstance = await KokoroCls.from_pretrained(KOKORO_MODEL_ID, {
          dtype: fallbackDtype,
          device: 'wasm',
          progress_callback,
        });
        return { instance: fallbackInstance, device: 'wasm', dtype: fallbackDtype };
      }
      throw err;
    }
  })().catch((err) => {
    kokoroLoadPromise = null;
    kokoroLoadedKey = null;
    throw err;
  });

  kokoroLoadPromise = nextPromise;
  return nextPromise;
}

async function hasCachedKokoroVariants(): Promise<{ hasFp32: boolean; hasQ8: boolean }> {
  let hasFp32 = false;
  let hasQ8 = false;
  if (typeof caches === 'undefined') return { hasFp32, hasQ8 };
  try {
    const tfCache = await caches.open(TRANSFORMERS_CACHE_NAME);
    const tfKeys = await tfCache.keys();
    for (const req of tfKeys) {
      if (!req.url.includes('Kokoro-82M')) continue;
      if (/model_quantized\.onnx/i.test(req.url)) hasQ8 = true;
      else if (/\/model\.onnx(?:_data)?(?:[?#]|$)/i.test(req.url)) hasFp32 = true;
    }
    const localCache = await caches.open(NEURAL_TTS_CACHE_NAME);
    if (await localCache.match(KOKORO_BASE_MODEL_URL)) {
      hasQ8 = true;
    }
  } catch {
    // ignore
  }
  return { hasFp32, hasQ8 };
}

async function handleDownloadKokoro(msg: DownloadKokoroMsg): Promise<void> {
  const controller = new AbortController();
  activeControllers.set(msg.id, controller);

  try {
    post({ type: 'progress', id: msg.id, label: msg.label, pct: 1, received: 0, total: 0 });
    let totalBytes = 0;

    if (msg.voiceUrl) {
      totalBytes += await fetchAndCacheFile(
        msg.voiceUrl,
        msg.label,
        KOKORO_VOICES_CACHE_NAME,
        msg.id,
        controller
      );
    }

    if (controller.signal.aborted) {
      post({ type: 'cancelled', id: msg.id });
      return;
    }

    // Remove legacy duplicate entry in `stable-neural-tts-v1` if present to save storage quota
    if (typeof caches !== 'undefined') {
      const legacy = await caches.open(NEURAL_TTS_CACHE_NAME).catch(() => null);
      await legacy?.delete(KOKORO_BASE_MODEL_URL).catch(() => {});
    }

    const gpuReady = await hasUsableWebGpu();
    const plan = resolveKokoroDownloadPlan(msg.computeBackend, gpuReady);
    const loaded = await loadKokoroWithPlan(
      plan,
      msg.id,
      plan.device === 'webgpu' ? 'Kokoro WebGPU' : 'Kokoro WASM'
    );
    if (controller.signal.aborted) {
      post({ type: 'cancelled', id: msg.id });
      return;
    }

    post({
      type: 'download_done',
      id: msg.id,
      label: msg.label,
      url: msg.voiceUrl || KOKORO_BASE_MODEL_URL,
      bytes: totalBytes,
      device: loaded.device,
      dtype: loaded.dtype,
    });
  } catch (err) {
    if (controller.signal.aborted) {
      post({ type: 'cancelled', id: msg.id });
    } else {
      post({
        type: 'error',
        id: msg.id,
        error: err instanceof Error ? err.message : `Failed to download ${msg.label}`,
      });
    }
  } finally {
    activeControllers.delete(msg.id);
  }
}

async function handleDownloadPiper(msg: DownloadPiperMsg): Promise<void> {
  const controller = new AbortController();
  activeControllers.set(msg.id, controller);

  try {
    post({ type: 'progress', id: msg.id, label: `${msg.label} config`, pct: 1, received: 0, total: 0 });
    const jsonBytes = await fetchAndCacheFile(
      msg.jsonUrl,
      `${msg.label} config`,
      NEURAL_TTS_CACHE_NAME,
      msg.id,
      controller
    );
    const onnxBytes = await fetchAndCacheFile(
      msg.onnxUrl,
      msg.label,
      NEURAL_TTS_CACHE_NAME,
      msg.id,
      controller
    );
    // Release and clear cached sessions for this voice in case it was refreshed
    for (const [key, entry] of piperSessions.entries()) {
      if (key.startsWith(`${msg.onnxUrl}::`)) {
        releasePiperSessionEntry(entry);
        piperSessions.delete(key);
      }
    }
    post({
      type: 'download_done',
      id: msg.id,
      label: msg.label,
      url: msg.onnxUrl,
      bytes: jsonBytes + onnxBytes,
    });
  } catch (err) {
    if (controller.signal.aborted) {
      post({ type: 'cancelled', id: msg.id });
    } else {
      post({
        type: 'error',
        id: msg.id,
        error: err instanceof Error ? err.message : `Failed to download ${msg.label}`,
      });
    }
  } finally {
    activeControllers.delete(msg.id);
  }
}

async function getOrCreatePiperSession(
  onnxUrl: string,
  jsonUrl: string,
  computeBackend?: TtsComputeBackend
): Promise<{
  session: OrtTypes.InferenceSession;
  config: PiperVoiceConfig;
  backend: 'webgpu' | 'wasm';
}> {
  const tryGpu = (computeBackend ?? 'auto') !== 'wasm' && (await hasUsableWebGpu());
  const sessionKey = `${onnxUrl}::${tryGpu ? 'webgpu' : 'wasm'}`;
  const existing = piperSessions.get(sessionKey);
  if (existing) return existing;

  const loader = (async () => {
    await configureWasmBackend();
    const ort = await import('onnxruntime-web');
    const cache = await caches.open(NEURAL_TTS_CACHE_NAME);

    const onnxResp = await cache.match(onnxUrl);
    if (!onnxResp) {
      throw new Error('Piper voice is not downloaded yet — click Download Piper in Voice & Audio settings.');
    }

    let jsonResp = await cache.match(jsonUrl);
    if (!jsonResp) {
      if (!isSafeTtsAssetUrl(jsonUrl)) {
        throw new Error('Blocked unsafe Piper config URL.');
      }
      const fetched = await fetch(jsonUrl, { mode: 'cors' });
      if (!fetched.ok) {
        throw new Error(`Could not fetch Piper voice config (${fetched.status}).`);
      }
      const jsonText = await fetched.text();
      if (jsonText.length > MAX_PIPER_CONFIG_BYTES) {
        throw new Error('Piper voice config exceeds maximum allowed size.');
      }
      const safeResp = new Response(jsonText, {
        headers: { 'Content-Type': 'application/json' },
      });
      await cache.put(jsonUrl, safeResp.clone());
      jsonResp = safeResp;
    }

    const [modelBuf, config] = await Promise.all([
      onnxResp.arrayBuffer(),
      jsonResp.json() as Promise<PiperVoiceConfig>,
    ]);
    if (!config?.phoneme_id_map) {
      throw new Error('Invalid Piper voice configuration file.');
    }

    const bytes = new Uint8Array(modelBuf);
    if (tryGpu) {
      try {
        const session = await ort.InferenceSession.create(bytes, {
          executionProviders: ['webgpu', 'wasm'],
        });
        return { session, config, backend: 'webgpu' as const };
      } catch {
        // Fallback cleanly to WASM if driver rejects WebGPU EP
      }
    }

    const session = await ort.InferenceSession.create(bytes, {
      executionProviders: ['wasm'],
    });
    return { session, config, backend: 'wasm' as const };
  })().catch((err) => {
    piperSessions.delete(sessionKey);
    throw err;
  });

  piperSessions.set(sessionKey, loader);
  return loader;
}

async function handleSynthesize(msg: SynthesizeMsg): Promise<void> {
  const synthEpoch = globalSynthEpoch;
  if (cancelledSynthIds.has(msg.id)) {
    cancelledSynthIds.delete(msg.id);
    post({ type: 'cancelled', id: msg.id });
    return;
  }

  const safeText = String(msg.text || '').slice(0, MAX_SYNTH_TEXT_CHARS).trim();
  if (!safeText) {
    post({ type: 'synth_fallback', id: msg.id, engine: msg.engine, reason: 'Empty speech text.' });
    return;
  }

  clearIdleUnloadTimer();
  activeSynthCount += 1;

  try {
    if (msg.engine === 'kokoro') {
      const [gpuReady, cachedVariants] = await Promise.all([
        hasUsableWebGpu(),
        hasCachedKokoroVariants(),
      ]);
      const plan = resolveKokoroSynthPlan(msg.computeBackend, gpuReady, cachedVariants);
      if (!plan) {
        post({
          type: 'synth_fallback',
          id: msg.id,
          engine: 'kokoro',
          reason:
            'Kokoro pack is not downloaded yet — click Download Kokoro Pack in Voice & Audio settings.',
        });
        return;
      }

      const loaded = await loadKokoroWithPlan(
        plan,
        msg.id,
        plan.device === 'webgpu' ? 'Kokoro WebGPU' : 'Kokoro WASM'
      );
      if (cancelledSynthIds.has(msg.id) || synthEpoch !== globalSynthEpoch) {
        cancelledSynthIds.delete(msg.id);
        post({ type: 'cancelled', id: msg.id });
        return;
      }

      const availableVoices = loaded.instance.voices as Record<string, unknown>;
      const chosenVoice = (
        msg.voiceId && Object.prototype.hasOwnProperty.call(availableVoices, msg.voiceId)
          ? msg.voiceId
          : 'af_heart'
      ) as keyof KokoroTTS['voices'];

      const rawAudio = await loaded.instance.generate(safeText, {
        voice: chosenVoice,
        speed: clampSpeed(msg.speed),
      });

      if (cancelledSynthIds.has(msg.id) || synthEpoch !== globalSynthEpoch) {
        cancelledSynthIds.delete(msg.id);
        post({ type: 'cancelled', id: msg.id });
        return;
      }

      const wavBuffer = rawAudio.toWav();
      post(
        { type: 'audio', id: msg.id, engine: 'kokoro', backend: loaded.device, wavBuffer },
        [wavBuffer]
      );
      return;
    }

    // Piper ONNX local inference
    if (typeof caches === 'undefined') {
      post({
        type: 'synth_fallback',
        id: msg.id,
        engine: 'piper',
        reason: 'Browser CacheStorage is unavailable for local Piper voices.',
      });
      return;
    }
    const onnxUrl = msg.voiceUrl || '';
    const jsonUrl = msg.voiceConfigUrl || (onnxUrl ? `${onnxUrl}.json` : '');
    if (!onnxUrl || !jsonUrl) {
      post({
        type: 'synth_fallback',
        id: msg.id,
        engine: 'piper',
        reason: 'Selected Piper voice URL is missing.',
      });
      return;
    }

    const cache = await caches.open(NEURAL_TTS_CACHE_NAME);
    const hasOnnx = Boolean(await cache.match(onnxUrl));
    if (!hasOnnx) {
      post({
        type: 'synth_fallback',
        id: msg.id,
        engine: 'piper',
        reason:
          'Piper voice is not downloaded yet — click Download Piper in Voice & Audio settings.',
      });
      return;
    }

    const [{ session, config, backend }, ort, { phonemize }] = await Promise.all([
      getOrCreatePiperSession(onnxUrl, jsonUrl, msg.computeBackend),
      import('onnxruntime-web'),
      import('phonemizer'),
    ]);

    if (cancelledSynthIds.has(msg.id) || synthEpoch !== globalSynthEpoch) {
      cancelledSynthIds.delete(msg.id);
      post({ type: 'cancelled', id: msg.id });
      return;
    }

    const espeakVoice = config.espeak?.voice || 'en-us';
    const phonemeLines = await phonemize(safeText, espeakVoice);
    const ids = piperTextToPhonemeIds(phonemeLines, config.phoneme_id_map ?? {});
    if (ids.length === 0) {
      throw new Error('Could not phonemize text for Piper synthesis.');
    }

    const lengthScale = (config.inference?.length_scale ?? 1.0) / clampSpeed(msg.speed);
    const noiseScale = config.inference?.noise_scale ?? 0.667;
    const noiseW = config.inference?.noise_w ?? 0.8;

    const feeds: Record<string, OrtTypes.Tensor> = {
      input: new ort.Tensor('int64', BigInt64Array.from(ids.map((n) => BigInt(n))), [1, ids.length]),
      input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
      scales: new ort.Tensor('float32', Float32Array.from([noiseScale, lengthScale, noiseW]), [3]),
    };
    if ((config.num_speakers ?? 1) > 1) {
      feeds.sid = new ort.Tensor('int64', BigInt64Array.from([0n]), [1]);
    }

    const outputs = await session.run(feeds);
    if (cancelledSynthIds.has(msg.id) || synthEpoch !== globalSynthEpoch) {
      cancelledSynthIds.delete(msg.id);
      post({ type: 'cancelled', id: msg.id });
      return;
    }

    const outTensor = outputs.output ?? outputs[Object.keys(outputs)[0]];
    const samples = outTensor?.data as Float32Array | undefined;
    if (!samples || samples.length === 0) {
      throw new Error('Piper returned empty audio.');
    }

    const sampleRate = config.audio?.sample_rate ?? 22050;
    const wavBuffer = encodePcmFloatToWav(samples, sampleRate);
    post({ type: 'audio', id: msg.id, engine: 'piper', backend, wavBuffer }, [wavBuffer]);
  } catch (err) {
    post({
      type: 'synth_fallback',
      id: msg.id,
      engine: msg.engine,
      reason: err instanceof Error ? err.message : `Local ${msg.engine} inference failed.`,
    });
  } finally {
    activeSynthCount = Math.max(0, activeSynthCount - 1);
    scheduleIdleUnload();
  }
}

self.onmessage = (ev: MessageEvent<WorkerInMsg>) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'download') {
    void handleDownload(msg);
  } else if (msg.type === 'download_kokoro') {
    void handleDownloadKokoro(msg);
  } else if (msg.type === 'download_piper') {
    void handleDownloadPiper(msg);
  } else if (msg.type === 'synthesize') {
    void handleSynthesize(msg);
  } else if (msg.type === 'cancel_synth') {
    // Only cancel speech synthesis without aborting active model/voice-pack downloads.
    globalSynthEpoch += 1;
    scheduleIdleUnload();
  } else if (msg.type === 'unload') {
    unloadIdleModels();
  } else if (msg.type === 'cancel') {
    if (msg.id) {
      addCancelledSynthId(msg.id);
      activeControllers.get(msg.id)?.abort();
      activeControllers.delete(msg.id);
    } else {
      globalSynthEpoch += 1;
      for (const c of activeControllers.values()) c.abort();
      activeControllers.clear();
    }
    scheduleIdleUnload();
  }
};
