import crypto from 'crypto';
import type express from 'express';
import {
  ALLOWED_AUDIO_MIMES,
  MAX_STT_AUDIO_BYTES,
  MAX_TTS_RESPONSE_BYTES,
  MAX_UPSTREAM_ERROR_BYTES,
  MAX_UPSTREAM_JSON_BYTES,
  UPSTREAM_GET_TIMEOUT_MS,
} from './config';
import {
  buildEndpointTarget,
  classifyProxyErrorStatus,
  readNodeBodyCapped,
  requestPinnedUpstream,
  streamNodeResponseCapped,
} from './http';
import {
  acquireProxySlot,
  releaseProxySlot,
  sanitizeUpstreamError,
  validateApiKeyString,
  validateExternalOpenAiUrl,
} from './security';
import { resolveOpenAiSubpath } from '../src/core/providerUtils';

const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export function decodeBase64Capped(rawInput: string, maxBytes: number): Buffer | null {
  let payload = rawInput.trim();
  const dataUriIdx = payload.toLowerCase().indexOf(';base64,');
  if (payload.toLowerCase().startsWith('data:') && dataUriIdx !== -1) {
    payload = payload.slice(dataUriIdx + 8);
  }
  const compact = payload.replace(/\s+/g, '');
  if (!compact || compact.length % 4 !== 0) return null;
  if (!STRICT_BASE64_RE.test(compact)) return null;
  const padding = compact.endsWith('==') ? 2 : compact.endsWith('=') ? 1 : 0;
  const decodedLen = (compact.length / 4) * 3 - padding;
  if (decodedLen <= 0 || decodedLen > maxBytes) return null;
  const decoded = Buffer.from(compact, 'base64');
  if (decoded.byteLength !== decodedLen) return null;
  return decoded;
}

export function registerAudioRoutes(app: express.Express): void {
  app.post('/api/audio/speech', async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: 'Server busy handling active requests. Please try again shortly.' });
      return;
    }
    try {
      const { baseUrl, apiKey, model, input, voice, responseFormat, speed, dialect, exaggeration } =
        req.body ?? {};
      const cleanInput = typeof input === 'string' ? input.trim().slice(0, 4096) : '';
      if (!cleanInput) {
        res.status(400).json({ error: 'Speech input text is required.' });
        return;
      }
      const cleanKey = validateApiKeyString(typeof apiKey === 'string' ? apiKey : undefined);
      const pinned = await validateExternalOpenAiUrl(String(baseUrl || ''), {
        hasApiKey: Boolean(cleanKey),
      });
      const target = buildEndpointTarget(pinned.url, (p) =>
        resolveOpenAiSubpath(p, 'audio/speech', pinned.url.hostname)
      );
      const cleanFormat =
        typeof responseFormat === 'string' && /^(mp3|opus|aac|flac|wav|pcm)$/i.test(responseFormat)
          ? responseFormat.toLowerCase()
          : 'mp3';
      const numSpeed =
        typeof speed === 'number' && Number.isFinite(speed)
          ? Math.min(4.0, Math.max(0.25, speed))
          : 1.0;
      const bodyObj: Record<string, unknown> = {
        model: typeof model === 'string' && model.trim() ? model.trim().slice(0, 128) : 'tts-1',
        input: cleanInput,
        voice: typeof voice === 'string' && voice.trim() ? voice.trim().slice(0, 64) : 'alloy',
        response_format: cleanFormat,
        speed: numSpeed,
      };
      if (dialect === 'chatterbox') {
        const ex =
          typeof exaggeration === 'number' && Number.isFinite(exaggeration)
            ? Math.min(2.0, Math.max(0.25, Number(exaggeration.toFixed(2))))
            : 0.5;
        bodyObj.exaggeration = ex;
      }
      const payload = JSON.stringify(bodyObj);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'audio/*, application/json',
        'Content-Length': String(Buffer.byteLength(payload)),
      };
      if (cleanKey) headers.Authorization = `Bearer ${cleanKey}`;

      const upstream = await requestPinnedUpstream({
        target,
        method: 'POST',
        headers,
        body: payload,
        signal: AbortSignal.timeout(UPSTREAM_GET_TIMEOUT_MS * 2),
        pinned,
        headerTimeoutMs: UPSTREAM_GET_TIMEOUT_MS,
        idleTimeoutMs: UPSTREAM_GET_TIMEOUT_MS,
      });
      const status = upstream.statusCode ?? 502;
      if (status < 200 || status >= 300) {
        const errText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_ERROR_BYTES).catch(() => '');
        res.status(status).json({ error: sanitizeUpstreamError(errText, status) });
        return;
      }
      const rawCt = String(upstream.headers['content-type'] || 'audio/mpeg')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const safeCt = ALLOWED_AUDIO_MIMES.has(rawCt)
        ? rawCt
        : cleanFormat === 'pcm'
          ? 'audio/pcm'
          : 'audio/mpeg';
      await streamNodeResponseCapped(upstream, res, MAX_TTS_RESPONSE_BYTES, safeCt);
    } catch (err) {
      if (!res.headersSent) {
        const msg = err instanceof Error ? err.message : 'TTS audio request failed.';
        const errStatus = classifyProxyErrorStatus(err);
        res.status(errStatus).json({ error: sanitizeUpstreamError(msg, errStatus) });
      }
    } finally {
      releaseProxySlot();
    }
  });

  app.post('/api/audio/transcriptions', async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: 'Server busy handling active requests. Please try again shortly.' });
      return;
    }
    try {
      const { baseUrl, apiKey, model, audioBase64, mimeType, language } = req.body ?? {};
      if (typeof audioBase64 !== 'string' || !audioBase64.trim()) {
        res.status(400).json({ error: 'Audio recording data is required.' });
        return;
      }
      const cleanKey = validateApiKeyString(typeof apiKey === 'string' ? apiKey : undefined);
      const pinned = await validateExternalOpenAiUrl(String(baseUrl || ''), {
        hasApiKey: Boolean(cleanKey),
      });
      const target = buildEndpointTarget(pinned.url, (p) =>
        resolveOpenAiSubpath(p, 'audio/transcriptions', pinned.url.hostname)
      );
      const audioBytes = decodeBase64Capped(audioBase64, MAX_STT_AUDIO_BYTES);
      if (!audioBytes) {
        res.status(400).json({
          error: 'Audio recording must be valid base64 data between 1 byte and 10 MiB.',
        });
        return;
      }
      const rawMime = typeof mimeType === 'string' ? mimeType.split(';')[0].trim().toLowerCase() : '';
      const safeMime = ALLOWED_AUDIO_MIMES.has(rawMime) ? rawMime : 'audio/webm';
      const ext = safeMime.includes('wav')
        ? 'wav'
        : safeMime.includes('ogg')
          ? 'ogg'
          : safeMime.includes('mpeg')
            ? 'mp3'
            : safeMime.includes('mp4')
              ? 'm4a'
              : 'webm';
      // Cryptographically random multipart boundary prevents payload boundary spoofing.
      const boundary = `----StableAudioBoundary${crypto.randomBytes(12).toString('hex')}`;
      const modelName =
        typeof model === 'string' && model.trim()
          ? model.replace(/[\r\n"\\]+/g, '').trim().slice(0, 128) || 'whisper-1'
          : 'whisper-1';
      const parts: Buffer[] = [
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n${modelName}\r\n`,
          'utf8'
        ),
      ];
      if (typeof language === 'string' && /^[a-zA-Z-]{2,12}$/.test(language.trim())) {
        parts.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="language"\r\n\r\n${language.trim()}\r\n`,
            'utf8'
          )
        );
      }
      parts.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="recording.${ext}"\r\nContent-Type: ${safeMime}\r\n\r\n`,
          'utf8'
        ),
        audioBytes,
        Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8')
      );
      const multipartBody = Buffer.concat(parts);
      const headers: Record<string, string> = {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': String(multipartBody.byteLength),
        Accept: 'application/json',
      };
      if (cleanKey) headers.Authorization = `Bearer ${cleanKey}`;

      const upstream = await requestPinnedUpstream({
        target,
        method: 'POST',
        headers,
        body: multipartBody,
        signal: AbortSignal.timeout(UPSTREAM_GET_TIMEOUT_MS * 2),
        pinned,
        headerTimeoutMs: UPSTREAM_GET_TIMEOUT_MS,
        idleTimeoutMs: UPSTREAM_GET_TIMEOUT_MS,
      });
      const status = upstream.statusCode ?? 502;
      if (status < 200 || status >= 300) {
        const errText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_ERROR_BYTES).catch(() => '');
        res.status(status).json({ error: sanitizeUpstreamError(errText, status) });
        return;
      }
      const rawText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_JSON_BYTES);
      const parsed = JSON.parse(rawText);
      res.json({ text: typeof parsed?.text === 'string' ? parsed.text : '' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Audio transcription request failed.';
      const errStatus = classifyProxyErrorStatus(err);
      res.status(errStatus).json({ error: sanitizeUpstreamError(msg, errStatus) });
    } finally {
      releaseProxySlot();
    }
  });
}
