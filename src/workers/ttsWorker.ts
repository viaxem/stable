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
import {
  KOKORO_BASE_MODEL_URL,
  KOKORO_MODEL_ID,
  KOKORO_VOICES_CACHE_NAME,
  NEURAL_TTS_CACHE_NAME,
  TRANSFORMERS_CACHE_NAME,
  encodePcmFloatToWav,
  piperTextToPhonemeIds,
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
  modelUrl?: string;
  voiceUrl?: string;
  voiceConfigUrl?: string;
}

interface CancelMsg {
  type: 'cancel';
  id?: string;
}

type WorkerInMsg =
  | DownloadMsg
  | DownloadKokoroMsg
  | DownloadPiperMsg
  | SynthesizeMsg
  | CancelMsg;

interface PiperVoiceConfig {
  audio?: { sample_rate?: number };
  espeak?: { voice?: string };
  inference?: { noise_scale?: number; length_scale?: number; noise_w?: number };
  num_speakers?: number;
  phoneme_id_map?: Record<string, number[]>;
}

const activeControllers = new Map<string, AbortController>();
const cancelledSynthIds = new Set<string>();
let globalSynthEpoch = 0;

let wasmConfigured = false;
let kokoroInstance: KokoroTTS | null = null;
let kokoroLoadPromise: Promise<KokoroTTS> | null = null;
const piperSessions = new Map<
  string,
  Promise<{ session: OrtTypes.InferenceSession; config: PiperVoiceConfig }>
>();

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

async function configureWasmBackend(): Promise<void> {
  if (wasmConfigured) return;
  const [{ env: tfEnv }, ort] = await Promise.all([
    import('@huggingface/transformers'),
    import('onnxruntime-web'),
  ]);
  const onnxBackend = (
    tfEnv as unknown as {
      backends?: {
        onnx?: { wasm?: { numThreads?: number; proxy?: boolean; wasmPaths?: string } };
      };
    }
  ).backends?.onnx;
  if (onnxBackend?.wasm) {
    onnxBackend.wasm.numThreads = 1;
    onnxBackend.wasm.proxy = false;
  }
  if (ort.env?.wasm) {
    ort.env.wasm.numThreads = 1;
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
  const res = await fetch(url, { signal: controller.signal, mode: 'cors' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${label}`);
  }
  const contentLength = Number.parseInt(res.headers.get('content-length') || '0', 10) || 0;
  const contentType = res.headers.get('content-type') || 'application/octet-stream';

  let blob: Blob;
  if (res.body) {
    const reader = res.body.getReader();
    const chunks: BlobPart[] = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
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

async function getOrLoadKokoroModel(progressId?: string, label = 'Kokoro-82M'): Promise<KokoroTTS> {
  if (kokoroInstance) return kokoroInstance;
  if (!kokoroLoadPromise) {
    kokoroLoadPromise = (async () => {
      await configureWasmBackend();
      const { KokoroTTS: KokoroCls } = await import('kokoro-js');
      let lastPct = -1;
      const instance = await KokoroCls.from_pretrained(KOKORO_MODEL_ID, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: (info) => {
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
        },
      });
      kokoroInstance = instance;
      return instance;
    })().catch((err) => {
      kokoroLoadPromise = null;
      throw err;
    });
  }
  return kokoroLoadPromise;
}

async function hasCachedKokoroModel(): Promise<boolean> {
  if (kokoroInstance) return true;
  if (typeof caches === 'undefined') return false;
  try {
    const tfCache = await caches.open(TRANSFORMERS_CACHE_NAME);
    const tfKeys = await tfCache.keys();
    if (tfKeys.some((r) => r.url.includes('Kokoro-82M') && /\.onnx/i.test(r.url))) {
      return true;
    }
    const localCache = await caches.open(NEURAL_TTS_CACHE_NAME);
    if (await localCache.match(KOKORO_BASE_MODEL_URL)) {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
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

    await getOrLoadKokoroModel(msg.id, 'Kokoro-82M');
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
    // Clear cached session for this voice in case it was refreshed
    piperSessions.delete(msg.onnxUrl);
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
  jsonUrl: string
): Promise<{ session: OrtTypes.InferenceSession; config: PiperVoiceConfig }> {
  const existing = piperSessions.get(onnxUrl);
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
      const fetched = await fetch(jsonUrl, { mode: 'cors' });
      if (!fetched.ok) {
        throw new Error(`Could not fetch Piper voice config (${fetched.status}).`);
      }
      await cache.put(jsonUrl, fetched.clone());
      jsonResp = fetched;
    }

    const [modelBuf, config] = await Promise.all([
      onnxResp.arrayBuffer(),
      jsonResp.json() as Promise<PiperVoiceConfig>,
    ]);
    if (!config?.phoneme_id_map) {
      throw new Error('Invalid Piper voice configuration file.');
    }

    const session = await ort.InferenceSession.create(new Uint8Array(modelBuf), {
      executionProviders: ['wasm'],
    });
    return { session, config };
  })().catch((err) => {
    piperSessions.delete(onnxUrl);
    throw err;
  });

  piperSessions.set(onnxUrl, loader);
  return loader;
}

async function handleSynthesize(msg: SynthesizeMsg): Promise<void> {
  const synthEpoch = globalSynthEpoch;
  if (cancelledSynthIds.has(msg.id)) {
    cancelledSynthIds.delete(msg.id);
    post({ type: 'cancelled', id: msg.id });
    return;
  }

  try {
    if (msg.engine === 'kokoro') {
      const cached = await hasCachedKokoroModel();
      if (!cached) {
        post({
          type: 'synth_fallback',
          id: msg.id,
          engine: 'kokoro',
          reason:
            'Kokoro pack is not downloaded yet — click Download Kokoro Pack in Voice & Audio settings.',
        });
        return;
      }

      const tts = await getOrLoadKokoroModel(msg.id, 'Kokoro-82M');
      if (cancelledSynthIds.has(msg.id) || synthEpoch !== globalSynthEpoch) {
        cancelledSynthIds.delete(msg.id);
        post({ type: 'cancelled', id: msg.id });
        return;
      }

      const availableVoices = tts.voices as Record<string, unknown>;
      const chosenVoice = (
        msg.voiceId && Object.prototype.hasOwnProperty.call(availableVoices, msg.voiceId)
          ? msg.voiceId
          : 'af_heart'
      ) as keyof KokoroTTS['voices'];

      const rawAudio = await tts.generate(msg.text, {
        voice: chosenVoice,
        speed: clampSpeed(msg.speed),
      });

      if (cancelledSynthIds.has(msg.id) || synthEpoch !== globalSynthEpoch) {
        cancelledSynthIds.delete(msg.id);
        post({ type: 'cancelled', id: msg.id });
        return;
      }

      const wavBuffer = rawAudio.toWav();
      post({ type: 'audio', id: msg.id, engine: 'kokoro', wavBuffer }, [wavBuffer]);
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

    const [{ session, config }, ort, { phonemize }] = await Promise.all([
      getOrCreatePiperSession(onnxUrl, jsonUrl),
      import('onnxruntime-web'),
      import('phonemizer'),
    ]);

    if (cancelledSynthIds.has(msg.id) || synthEpoch !== globalSynthEpoch) {
      cancelledSynthIds.delete(msg.id);
      post({ type: 'cancelled', id: msg.id });
      return;
    }

    const espeakVoice = config.espeak?.voice || 'en-us';
    const phonemeLines = await phonemize(msg.text, espeakVoice);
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
    post({ type: 'audio', id: msg.id, engine: 'piper', wavBuffer }, [wavBuffer]);
  } catch (err) {
    post({
      type: 'synth_fallback',
      id: msg.id,
      engine: msg.engine,
      reason: err instanceof Error ? err.message : `Local ${msg.engine} inference failed.`,
    });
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
  } else if (msg.type === 'cancel') {
    if (msg.id) {
      cancelledSynthIds.add(msg.id);
      activeControllers.get(msg.id)?.abort();
      activeControllers.delete(msg.id);
    } else {
      globalSynthEpoch += 1;
      for (const c of activeControllers.values()) c.abort();
      activeControllers.clear();
    }
  }
};
