import type express from 'express';
import {
  MAX_EMBEDDING_BATCH,
  MAX_EMBEDDING_TEXT_CHARS,
  MAX_MODEL_NAME_CHARS,
  MAX_UPSTREAM_ERROR_BYTES,
  MAX_UPSTREAM_JSON_BYTES,
  UPSTREAM_GET_TIMEOUT_MS,
} from './config';
import { createGeminiClient } from './gemini';
import {
  buildEndpointTarget,
  classifyProxyErrorStatus,
  readNodeBodyCapped,
  requestPinnedUpstream,
} from './http';
import {
  acquireProxySlot,
  releaseProxySlot,
  sanitizeUpstreamError,
  validateApiKeyString,
  validateExternalOpenAiUrl,
} from './security';
import { resolveOpenAiSubpath } from '../src/core/providerUtils';

const DEFAULT_GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2';
const DEFAULT_OPENAI_EMBEDDING_MODEL = 'text-embedding-3-small';
const MIN_EMBEDDING_DIM = 64;
const MAX_EMBEDDING_DIM = 3072;

function parseEmbeddingInputs(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_EMBEDDING_BATCH) {
    return null;
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') return null;
    const trimmed = item.trim();
    if (!trimmed) return null;
    out.push(trimmed.slice(0, MAX_EMBEDDING_TEXT_CHARS));
  }
  return out;
}

function clampDimensions(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  const n = Math.floor(raw);
  if (n < MIN_EMBEDDING_DIM || n > MAX_EMBEDDING_DIM) return undefined;
  return n;
}

export function registerEmbeddingRoutes(app: express.Express): void {
  app.post('/api/embeddings', async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: 'Server busy handling active requests. Please try again shortly.' });
      return;
    }
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const provider = body.provider === 'openai' ? 'openai' : body.provider === 'gemini' ? 'gemini' : '';
      if (!provider) {
        res.status(400).json({ error: 'Provider must be "gemini" or "openai".' });
        return;
      }

      const texts = parseEmbeddingInputs(body.texts);
      if (!texts) {
        res.status(400).json({
          error: `texts must be a non-empty array of strings (max ${MAX_EMBEDDING_BATCH} items).`,
        });
        return;
      }

      const requestedDim = clampDimensions(body.outputDimensionality);

      if (provider === 'gemini') {
        const rawModel =
          typeof body.model === 'string' && body.model.trim()
            ? body.model.trim()
            : DEFAULT_GEMINI_EMBEDDING_MODEL;
        if (!/^gemini-[a-z0-9._-]{1,80}$/i.test(rawModel)) {
          res.status(400).json({ error: 'Invalid Gemini embedding model ID.' });
          return;
        }
        const overrideKey = validateApiKeyString(
          typeof body.overrideApiKey === 'string'
            ? body.overrideApiKey
            : typeof body.apiKey === 'string'
              ? body.apiKey
              : undefined
        );
        const ai = createGeminiClient(overrideKey);
        const embedAbort = new AbortController();
        const embedTimer = setTimeout(() => embedAbort.abort(new DOMException('Embedding request timed out.', 'TimeoutError')), UPSTREAM_GET_TIMEOUT_MS);
        let result;
        try {
          result = await ai.models.embedContent({
            model: rawModel,
            contents: texts,
            config: {
              ...(requestedDim !== undefined ? { outputDimensionality: requestedDim } : {}),
              abortSignal: embedAbort.signal,
            },
          });
        } finally {
          clearTimeout(embedTimer);
        }
        const embeddings = (result.embeddings ?? [])
          .map((e) => (Array.isArray(e.values) ? e.values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)) : []))
          .filter((vec) => vec.length > 0);
        if (embeddings.length !== texts.length) {
          res.status(502).json({ error: 'Gemini returned an incomplete embedding batch.' });
          return;
        }
        res.json({
          provider: 'gemini',
          model: rawModel,
          dimensions: embeddings[0]?.length ?? 0,
          embeddings,
        });
        return;
      }

      // OpenAI-compatible /embeddings proxy (SSRF-pinned)
      const cleanKey = validateApiKeyString(typeof body.apiKey === 'string' ? body.apiKey : undefined);
      const pinned = await validateExternalOpenAiUrl(String(body.baseUrl || ''), {
        hasApiKey: Boolean(cleanKey),
      });
      const rawModel =
        typeof body.model === 'string' && body.model.trim()
          ? body.model.trim()
          : DEFAULT_OPENAI_EMBEDDING_MODEL;
      if (rawModel.length > MAX_MODEL_NAME_CHARS) {
        res.status(400).json({ error: 'Embedding model name exceeds maximum allowed length.' });
        return;
      }
      const target = buildEndpointTarget(pinned.url, (p) =>
        resolveOpenAiSubpath(p, 'embeddings', pinned.url.hostname)
      );
      const payloadObj: Record<string, unknown> = {
        model: rawModel,
        input: texts,
      };
      if (requestedDim !== undefined) payloadObj.dimensions = requestedDim;
      const bodyStr = JSON.stringify(payloadObj);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Content-Length': String(Buffer.byteLength(bodyStr)),
      };
      if (cleanKey) headers.Authorization = `Bearer ${cleanKey}`;

      const upstream = await requestPinnedUpstream({
        target,
        method: 'POST',
        headers,
        body: bodyStr,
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
      const rawText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_JSON_BYTES * 4);
      const parsed = JSON.parse(rawText) as {
        data?: Array<{ index?: number; embedding?: unknown }>;
      };
      const items = Array.isArray(parsed?.data) ? [...parsed.data] : [];
      items.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      const embeddings = items
        .map((item) =>
          Array.isArray(item.embedding)
            ? item.embedding.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
            : []
        )
        .filter((vec) => vec.length > 0);
      if (embeddings.length !== texts.length) {
        res.status(502).json({ error: 'Upstream returned an incomplete embedding batch.' });
        return;
      }
      res.json({
        provider: 'openai',
        model: rawModel,
        dimensions: embeddings[0]?.length ?? 0,
        embeddings,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Embedding request failed.';
      const errStatus = classifyProxyErrorStatus(err);
      res.status(errStatus).json({ error: sanitizeUpstreamError(msg, errStatus) });
    } finally {
      releaseProxySlot();
    }
  });
}
