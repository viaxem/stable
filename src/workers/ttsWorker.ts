/**
 * Dedicated lazy ES module worker for opt-in Neural TTS assets (Kokoro / Piper).
 *
 * Security & lightness guarantees:
 * - Zero auto-download on app load: assets only download on explicit `download` messages.
 * - Zero eval / zero wasm-unsafe-eval.
 * - Caches fetched model/voice blobs in CacheStorage (`stable-neural-tts-v1`).
 * - Cleanly reports `unsupported` / `missing_model` so the main-thread voice pipeline
 *   falls back smoothly to Chatterbox remote, OpenAI-compat audio, or Browser Web Speech.
 */

const CACHE_NAME = 'stable-neural-tts-v1';

interface DownloadMsg {
  type: 'download';
  id: string;
  url: string;
  label: string;
}

interface SynthesizeMsg {
  type: 'synthesize';
  id: string;
  engine: 'kokoro' | 'piper';
  text: string;
  voiceId: string;
  modelUrl?: string;
  voiceUrl?: string;
}

interface CancelMsg {
  type: 'cancel';
  id?: string;
}

type WorkerInMsg = DownloadMsg | SynthesizeMsg | CancelMsg;

const activeControllers = new Map<string, AbortController>();

function post(payload: Record<string, unknown>): void {
  self.postMessage(payload);
}

async function handleDownload(msg: DownloadMsg): Promise<void> {
  const controller = new AbortController();
  activeControllers.set(msg.id, controller);

  try {
    post({ type: 'progress', id: msg.id, label: msg.label, pct: 0, received: 0, total: 0 });
    const res = await fetch(msg.url, { signal: controller.signal, mode: 'cors' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} downloading ${msg.label}`);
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
        const pct = contentLength > 0 ? Math.min(99, Math.round((received / contentLength) * 100)) : 50;
        post({ type: 'progress', id: msg.id, label: msg.label, pct, received, total: contentLength });
      }
      blob = new Blob(chunks, { type: contentType });
    } else {
      blob = await res.blob();
    }

    if (typeof caches !== 'undefined') {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(
        msg.url,
        new Response(blob, {
          headers: {
            'Content-Type': contentType,
            'Content-Length': String(blob.size),
          },
        })
      );
    }

    post({ type: 'download_done', id: msg.id, label: msg.label, url: msg.url, bytes: blob.size });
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

async function handleSynthesize(msg: SynthesizeMsg): Promise<void> {
  // Check whether required cached assets exist in CacheStorage before attempting inference.
  if (typeof caches === 'undefined') {
    post({
      type: 'synth_fallback',
      id: msg.id,
      engine: msg.engine,
      reason: 'Browser CacheStorage is unavailable for local neural voices.',
    });
    return;
  }

  try {
    const cache = await caches.open(CACHE_NAME);
    const hasVoice = msg.voiceUrl ? Boolean(await cache.match(msg.voiceUrl)) : false;
    const hasModel = msg.modelUrl ? Boolean(await cache.match(msg.modelUrl)) : true;

    if (!hasVoice || !hasModel) {
      post({
        type: 'synth_fallback',
        id: msg.id,
        engine: msg.engine,
        reason: `${msg.engine === 'kokoro' ? 'Kokoro' : 'Piper'} voice assets are not downloaded yet.`,
      });
      return;
    }

    // Pure-CSP worker does not bundle heavy ONNX/WASM runtime by default; notify cascade
    // cleanly so playback continues seamlessly via Chatterbox / OpenAI / Web Speech.
    post({
      type: 'synth_fallback',
      id: msg.id,
      engine: msg.engine,
      reason: `${msg.engine === 'kokoro' ? 'Kokoro' : 'Piper'} assets are cached locally; configure Chatterbox Remote or Browser Speech for playback in strict-CSP builds.`,
    });
  } catch (err) {
    post({
      type: 'synth_fallback',
      id: msg.id,
      engine: msg.engine,
      reason: err instanceof Error ? err.message : 'Local neural TTS worker unavailable.',
    });
  }
}

self.onmessage = (ev: MessageEvent<WorkerInMsg>) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'download') {
    void handleDownload(msg);
  } else if (msg.type === 'synthesize') {
    void handleSynthesize(msg);
  } else if (msg.type === 'cancel') {
    if (msg.id) {
      activeControllers.get(msg.id)?.abort();
      activeControllers.delete(msg.id);
    } else {
      for (const c of activeControllers.values()) c.abort();
      activeControllers.clear();
    }
  }
};
