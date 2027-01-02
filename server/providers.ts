import type express from 'express';
import {
  ANTHROPIC_SUPPORTED_IMAGE_MIMES,
  MAX_MESSAGE_CONTENT_CHARS,
  MAX_MESSAGES_COUNT,
  MAX_MODEL_NAME_CHARS,
  MAX_TOTAL_ATTACHMENTS,
  MAX_UPSTREAM_ERROR_BYTES,
  MAX_UPSTREAM_JSON_BYTES,
  UPSTREAM_GET_TIMEOUT_MS,
  UPSTREAM_STREAM_MAX_DURATION_MS,
  resolveServerSamplerMode,
} from './config';
import {
  buildEndpointTarget,
  classifyProxyErrorStatus,
  openSseStream,
  pumpUpstreamSseLines,
  readNodeBodyCapped,
  requestPinnedUpstream,
} from './http';
import {
  type IncomingTurn,
  type SanitizedImageAttachment,
  acquireProxySlot,
  releaseProxySlot,
  sanitizeAdditionalParams,
  sanitizeTurnAttachments,
  sanitizeUpstreamError,
  validateApiKeyString,
  validateExternalOpenAiUrl,
} from './security';
import {
  type DiscoveredModelInfo,
  normalizeDiscoveredModelsPayload,
  resolveOpenAiSubpath,
} from '../src/core/providerUtils';

const ANTHROPIC_API_VERSION = '2023-06-01';

function buildAnthropicMessages(rawMessages: unknown[]) {
  const budget = { count: MAX_TOTAL_ATTACHMENTS };
  const cleaned: Array<{
    role: 'user' | 'assistant';
    content: string;
    attachments: SanitizedImageAttachment[];
  }> = [];
  for (const item of rawMessages) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as IncomingTurn;
    const rawText = String(rec.content || '').trim();
    const attachments = sanitizeTurnAttachments(rec.attachments, budget).filter((a) =>
      ANTHROPIC_SUPPORTED_IMAGE_MIMES.has(a.mimeType)
    );
    if (!rawText && attachments.length === 0) continue;
    const role: 'user' | 'assistant' = rec.role === 'assistant' ? 'assistant' : 'user';
    const content = rec.role === 'system' && rawText ? `[System Note]\n${rawText}` : rawText;
    cleaned.push({ role, content, attachments });
  }
  const merged: typeof cleaned = [];
  for (const turn of cleaned) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === turn.role) {
      if (turn.content) {
        prev.content = prev.content ? `${prev.content}\n\n${turn.content}` : turn.content;
      }
      if (turn.attachments.length > 0) {
        prev.attachments = [...prev.attachments, ...turn.attachments];
      }
    } else {
      merged.push({ ...turn, attachments: [...turn.attachments] });
    }
  }
  if (merged.length === 0) {
    merged.push({ role: 'user', content: '[Begin the scene]', attachments: [] });
  }
  if (merged[0].role === 'assistant') {
    merged.unshift({ role: 'user', content: '[Scene opens]', attachments: [] });
  }
  return merged.map((turn) => {
    if (turn.role !== 'user' || turn.attachments.length === 0) {
      return { role: turn.role, content: turn.content || ' ' };
    }
    const blocks: Array<Record<string, unknown>> = [];
    for (const att of turn.attachments) {
      blocks.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: att.mimeType,
          data: att.dataBase64,
        },
      });
    }
    if (turn.content) blocks.push({ type: 'text', text: turn.content });
    return { role: 'user', content: blocks };
  });
}

function sendProxyError(res: express.Response, err: unknown, fallbackMsg: string): void {
  if ((err as Error)?.name === 'AbortError') {
    if (!res.destroyed && !res.writableEnded) res.end();
    return;
  }
  const msg = err instanceof Error ? err.message : fallbackMsg;
  const status = classifyProxyErrorStatus(err);
  if (!res.headersSent) {
    res.status(status).json({ error: sanitizeUpstreamError(msg, status) });
  } else if (!res.destroyed && !res.writableEnded) {
    try {
      res.write(`data: ${JSON.stringify({ error: sanitizeUpstreamError(msg, status) })}\n\n`);
      res.end();
    } catch {
      // ignore closed socket
    }
  }
}

export function registerAnthropicRoutes(app: express.Express): void {
  app.post('/api/test/anthropic', async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: 'Server busy handling active requests. Please try again shortly.' });
      return;
    }
    try {
      const body = req.body ?? {};
      const cleanKey = validateApiKeyString(typeof body.apiKey === 'string' ? body.apiKey : undefined);
      if (!cleanKey) {
        res.status(400).json({ error: 'Anthropic API key is required.' });
        return;
      }
      const rawModel = String(body.model || 'claude-sonnet-5-6').trim();
      if (!rawModel || rawModel.length > MAX_MODEL_NAME_CHARS) {
        res.status(400).json({ error: 'Invalid Anthropic model name.' });
        return;
      }
      const pinned = await validateExternalOpenAiUrl(String(body.baseUrl || 'https://api.anthropic.com'), {
        hasApiKey: true,
      });
      const target = buildEndpointTarget(pinned.url, (cleanPath) => {
        if (cleanPath.endsWith('/v1/messages') || cleanPath.endsWith('/messages')) return cleanPath;
        return cleanPath.endsWith('/v1') ? `${cleanPath}/messages` : `${cleanPath}/v1/messages`;
      });

      const upstream = await requestPinnedUpstream({
        target,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-api-key': cleanKey,
          'anthropic-version': ANTHROPIC_API_VERSION,
        },
        body: JSON.stringify({
          model: rawModel,
          max_tokens: 16,
          messages: [{ role: 'user', content: 'Ping. Reply with ok.' }],
        }),
        signal: AbortSignal.timeout(UPSTREAM_GET_TIMEOUT_MS),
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
      upstream.resume();
      res.json({ ok: true, model: rawModel });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Anthropic connection test failed.';
      const errStatus = classifyProxyErrorStatus(err);
      res.status(errStatus).json({ error: sanitizeUpstreamError(msg, errStatus) });
    } finally {
      releaseProxySlot();
    }
  });

  app.post('/api/models/anthropic', async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: 'Server busy handling active requests. Please try again shortly.' });
      return;
    }
    try {
      const body = req.body ?? {};
      const cleanKey = validateApiKeyString(typeof body.apiKey === 'string' ? body.apiKey : undefined);
      if (!cleanKey) {
        res.status(400).json({ error: 'Anthropic API key is required.' });
        return;
      }
      const pinned = await validateExternalOpenAiUrl(String(body.baseUrl || 'https://api.anthropic.com'), {
        hasApiKey: true,
      });

      const allEntries: DiscoveredModelInfo[] = [];
      const seen = new Set<string>();
      let afterId = '';
      for (let page = 0; page < 5; page += 1) {
        const target = buildEndpointTarget(pinned.url, (cleanPath) =>
          cleanPath.endsWith('/v1') ? `${cleanPath}/models` : `${cleanPath}/v1/models`
        );
        const pageUrl = new URL(target);
        pageUrl.searchParams.set('limit', '1000');
        if (afterId) pageUrl.searchParams.set('after_id', afterId);

        const upstream = await requestPinnedUpstream({
          target: pageUrl.toString(),
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'x-api-key': cleanKey,
            'anthropic-version': ANTHROPIC_API_VERSION,
          },
          signal: AbortSignal.timeout(UPSTREAM_GET_TIMEOUT_MS),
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
        const parsedJson = JSON.parse(rawText) as { has_more?: unknown; last_id?: unknown };
        const normalized = normalizeDiscoveredModelsPayload(parsedJson);
        for (const entry of normalized.entries) {
          if (seen.has(entry.id)) continue;
          seen.add(entry.id);
          allEntries.push(entry);
        }
        const nextCursor =
          parsedJson?.has_more === true && typeof parsedJson?.last_id === 'string'
            ? parsedJson.last_id.trim()
            : '';
        if (nextCursor && nextCursor !== afterId) {
          afterId = nextCursor;
        } else {
          break;
        }
      }

      res.json({
        models: allEntries.map((e) => e.id),
        entries: allEntries,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to list Anthropic models.';
      const errStatus = classifyProxyErrorStatus(err);
      res.status(errStatus).json({ error: sanitizeUpstreamError(msg, errStatus) });
    } finally {
      releaseProxySlot();
    }
  });

  app.post('/api/chat/anthropic', async (req, res) => {
    req.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15_000);
    res.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15_000);
    if (!acquireProxySlot()) {
      res.status(503).json({ error: 'Server busy handling active requests. Please try again shortly.' });
      return;
    }
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);

    try {
      const body = req.body ?? {};
      const cleanKey = validateApiKeyString(typeof body.apiKey === 'string' ? body.apiKey : undefined);
      if (!cleanKey) {
        res.status(400).json({ error: 'Anthropic API key is required.' });
        return;
      }
      const rawModel = String(body.model || 'claude-sonnet-5-6').trim();
      if (!rawModel || rawModel.length > MAX_MODEL_NAME_CHARS) {
        res.status(400).json({ error: 'Invalid Anthropic model name.' });
        return;
      }
      const pinned = await validateExternalOpenAiUrl(String(body.baseUrl || 'https://api.anthropic.com'), {
        hasApiKey: true,
      });
      const target = buildEndpointTarget(pinned.url, (cleanPath) => {
        if (cleanPath.endsWith('/v1/messages') || cleanPath.endsWith('/messages')) return cleanPath;
        return cleanPath.endsWith('/v1') ? `${cleanPath}/messages` : `${cleanPath}/v1/messages`;
      });

      const sysRaw = typeof body.systemInstruction === 'string' ? body.systemInstruction.trim() : '';
      const phiRaw = typeof body.postHistoryInstructions === 'string' ? body.postHistoryInstructions.trim() : '';
      if (sysRaw.length > MAX_MESSAGE_CONTENT_CHARS || phiRaw.length > MAX_MESSAGE_CONTENT_CHARS) {
        res.status(413).json({ error: 'System instruction exceeds maximum allowed length.' });
        return;
      }
      if (Array.isArray(body.messages) && body.messages.length > MAX_MESSAGES_COUNT) {
        res.status(413).json({ error: 'Message history exceeds maximum turn limit.' });
        return;
      }
      const rawMessages = Array.isArray(body.messages) ? (body.messages as unknown[]) : [];
      for (const m of rawMessages) {
        if (m && typeof m === 'object' && String((m as IncomingTurn).content || '').length > MAX_MESSAGE_CONTENT_CHARS) {
          res.status(413).json({ error: 'A message exceeds maximum allowed length.' });
          return;
        }
      }

      const enablePromptCaching = body.enablePromptCaching !== false;
      const shouldStream = body.stream !== false;
      const maxTokensRaw =
        typeof body.maxTokens === 'number' && Number.isFinite(body.maxTokens) && body.maxTokens > 0
          ? Math.min(64000, Math.floor(body.maxTokens))
          : 2048;
      const thinkingBudget =
        typeof body.thinkingBudgetTokens === 'number' &&
        Number.isFinite(body.thinkingBudgetTokens) &&
        body.thinkingBudgetTokens >= 1024
          ? Math.min(32000, Math.floor(body.thinkingBudgetTokens))
          : 0;
      const effectiveMaxTokens =
        thinkingBudget > 0 ? Math.max(maxTokensRaw, thinkingBudget + 1024) : maxTokensRaw;

      const systemBlocks: Array<Record<string, unknown>> = [];
      let baseSys = sysRaw;
      if (phiRaw && baseSys.endsWith(phiRaw)) {
        baseSys = baseSys.slice(0, baseSys.length - phiRaw.length).trimEnd();
      }
      if (baseSys) {
        systemBlocks.push({
          type: 'text',
          text: baseSys,
          ...(enablePromptCaching ? { cache_control: { type: 'ephemeral' } } : {}),
        });
      }
      if (phiRaw) systemBlocks.push({ type: 'text', text: phiRaw });

      const payload: Record<string, unknown> = {
        model: rawModel,
        max_tokens: effectiveMaxTokens,
        stream: shouldStream,
        messages: buildAnthropicMessages(rawMessages),
      };
      if (systemBlocks.length > 0) payload.system = systemBlocks;
      if (thinkingBudget > 0) {
        payload.thinking = { type: 'enabled', budget_tokens: thinkingBudget };
      } else {
        if (typeof body.temperature === 'number' && Number.isFinite(body.temperature) && body.temperature >= 0) {
          payload.temperature = Math.min(1, body.temperature);
        }
        if (typeof body.topP === 'number' && Number.isFinite(body.topP) && body.topP >= 0) {
          payload.top_p = Math.min(1, body.topP);
        }
      }
      const rawStops = Array.isArray(body.stopStrings) ? body.stopStrings : [];
      if (rawStops.length > 0) {
        const cleanedStops = rawStops
          .filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
          .map((s: string) => s.slice(0, 256))
          .slice(0, 16);
        if (cleanedStops.length > 0) payload.stop_sequences = cleanedStops;
      }
      Object.assign(payload, sanitizeAdditionalParams(body.additionalParams));

      const upstream = await requestPinnedUpstream({
        target,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: shouldStream ? 'text/event-stream' : 'application/json',
          'x-api-key': cleanKey,
          'anthropic-version': ANTHROPIC_API_VERSION,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
        pinned,
      });

      const upstreamStatus = upstream.statusCode ?? 502;
      if (upstreamStatus < 200 || upstreamStatus >= 300) {
        const errText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_ERROR_BYTES).catch(() => '');
        res.status(upstreamStatus).json({ error: sanitizeUpstreamError(errText, upstreamStatus) });
        return;
      }

      if (!shouldStream) {
        const rawJson = await readNodeBodyCapped(upstream, MAX_UPSTREAM_JSON_BYTES);
        const json = JSON.parse(rawJson) as {
          content?: Array<{ type?: string; text?: string; thinking?: string }>;
          usage?: { input_tokens?: number; output_tokens?: number };
        };
        const contentBlocks = Array.isArray(json.content) ? json.content : [];
        const delta = contentBlocks
          .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
          .map((b) => b.text!)
          .join('');
        const reasoning = contentBlocks
          .filter((b) => b && b.type === 'thinking' && typeof b.thinking === 'string')
          .map((b) => b.thinking!)
          .join('\n\n');
        const p = typeof json.usage?.input_tokens === 'number' ? json.usage.input_tokens : undefined;
        const c = typeof json.usage?.output_tokens === 'number' ? json.usage.output_tokens : undefined;
        res.json({
          delta,
          reasoning,
          done: true,
          ...(p !== undefined || c !== undefined
            ? {
                usage: {
                  ...(p !== undefined ? { promptTokens: p } : {}),
                  ...(c !== undefined ? { completionTokens: c } : {}),
                },
              }
            : {}),
        });
        return;
      }

      const sse = openSseStream(res);
      let streamError: string | null = null;
      let sawStop = false;
      let promptTokens: number | undefined;
      let completionTokens: number | undefined;

      try {
        const pump = await pumpUpstreamSseLines({
          upstream,
          res,
          signal: controller.signal,
          shouldStop: () => Boolean(streamError || sawStop),
          onLine: (rawLine) => {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) return;
            const dataStr = line.slice(5).trim();
            if (!dataStr) return;
            try {
              const ev = JSON.parse(dataStr) as {
                type?: string;
                error?: { message?: string };
                message?: { usage?: { input_tokens?: number; output_tokens?: number } };
                delta?: { type?: string; text?: string; thinking?: string };
                usage?: { input_tokens?: number; output_tokens?: number };
              };
              if (ev.type === 'error') {
                streamError = sanitizeUpstreamError(ev.error?.message || 'Anthropic stream error.', 502);
                return;
              }
              if (ev.type === 'message_start' && ev.message?.usage) {
                if (typeof ev.message.usage.input_tokens === 'number') {
                  promptTokens = ev.message.usage.input_tokens;
                }
                if (typeof ev.message.usage.output_tokens === 'number') {
                  completionTokens = ev.message.usage.output_tokens;
                }
              } else if (ev.type === 'content_block_delta' && ev.delta) {
                if (ev.delta.type === 'thinking_delta' && typeof ev.delta.thinking === 'string' && ev.delta.thinking) {
                  sse.sendKv('reasoning', ev.delta.thinking);
                } else if (ev.delta.type === 'text_delta' && typeof ev.delta.text === 'string' && ev.delta.text) {
                  sse.sendKv('delta', ev.delta.text);
                }
              } else if (ev.type === 'message_delta' && ev.usage) {
                if (typeof ev.usage.input_tokens === 'number') promptTokens = ev.usage.input_tokens;
                if (typeof ev.usage.output_tokens === 'number') completionTokens = ev.usage.output_tokens;
              } else if (ev.type === 'message_stop') {
                sawStop = true;
              }
            } catch {
              // ignore malformed keepalive lines
            }
          },
        });
        if (pump.timedOut) streamError = 'Upstream stream exceeded maximum duration.';
        if (pump.overflow) streamError = 'Upstream stream chunk exceeded safety limit.';
      } finally {
        sse.closeKeepAlive();
      }

      if (!sse.isClosed()) {
        if (streamError) {
          sse.sendKv('error', streamError);
        } else {
          if (promptTokens !== undefined || completionTokens !== undefined) {
            sse.sendJson({
              usage: {
                ...(promptTokens !== undefined ? { promptTokens } : {}),
                ...(completionTokens !== undefined ? { completionTokens } : {}),
              },
            });
          }
          sse.sendJson({ done: true });
        }
        res.end();
      }
    } catch (err) {
      sendProxyError(res, err, 'Anthropic proxy request failed.');
    } finally {
      res.off('close', onClose);
      releaseProxySlot();
    }
  });
}

export function registerOpenAiRoutes(app: express.Express): void {
  app.post('/api/models/openai', async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: 'Server busy handling active requests. Please try again shortly.' });
      return;
    }
    try {
      const { baseUrl, apiKey } = req.body ?? {};
      const cleanKey = validateApiKeyString(typeof apiKey === 'string' ? apiKey : undefined);
      const pinned = await validateExternalOpenAiUrl(String(baseUrl || ''), {
        hasApiKey: Boolean(cleanKey),
      });
      const target = buildEndpointTarget(pinned.url, (p) =>
        resolveOpenAiSubpath(p, 'models', pinned.url.hostname)
      );
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (cleanKey) headers.Authorization = `Bearer ${cleanKey}`;

      const upstream = await requestPinnedUpstream({
        target,
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(UPSTREAM_GET_TIMEOUT_MS),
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
      const text = await readNodeBodyCapped(upstream, MAX_UPSTREAM_JSON_BYTES);
      const normalized = normalizeDiscoveredModelsPayload(JSON.parse(text));
      res.json({ models: normalized.models, entries: normalized.entries });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to list models.';
      const errStatus = classifyProxyErrorStatus(err);
      res.status(errStatus).json({ error: sanitizeUpstreamError(msg, errStatus) });
    } finally {
      releaseProxySlot();
    }
  });

  app.post('/api/chat/openai', async (req, res) => {
    req.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15_000);
    res.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15_000);
    if (!acquireProxySlot()) {
      res.status(503).json({ error: 'Server busy handling active requests. Please try again shortly.' });
      return;
    }
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);

    try {
      const body = req.body ?? {};
      const cleanKey = validateApiKeyString(typeof body.apiKey === 'string' ? body.apiKey : undefined);
      const pinned = await validateExternalOpenAiUrl(String(body.baseUrl || ''), {
        hasApiKey: Boolean(cleanKey),
      });
      const instructPrompt =
        typeof body.instructPrompt === 'string' && body.instructPrompt.trim()
          ? body.instructPrompt
          : typeof body.prompt === 'string' && body.prompt.trim()
            ? body.prompt
            : '';
      if (instructPrompt.length > MAX_MESSAGE_CONTENT_CHARS) {
        res.status(413).json({ error: 'Prompt exceeds maximum allowed length.' });
        return;
      }
      const target = buildEndpointTarget(pinned.url, (cleanPath) => {
        const baseIsCompletions =
          cleanPath.endsWith('/completions') && !cleanPath.endsWith('/chat/completions');
        if (baseIsCompletions || Boolean(instructPrompt)) {
          if (baseIsCompletions) return cleanPath;
          if (cleanPath.endsWith('/chat/completions')) {
            return cleanPath.replace(/\/chat\/completions$/, '/completions');
          }
          return resolveOpenAiSubpath(cleanPath, 'completions', pinned.url.hostname);
        }
        if (cleanPath.endsWith('/chat/completions')) return cleanPath;
        return resolveOpenAiSubpath(cleanPath, 'chat/completions', pinned.url.hostname);
      });
      const basePathOnly = pinned.url.pathname.replace(/\/+$/, '');
      const isTextCompletions =
        (basePathOnly.endsWith('/completions') && !basePathOnly.endsWith('/chat/completions')) ||
        Boolean(instructPrompt);

      const phiRaw =
        typeof body.postHistoryInstructions === 'string'
          ? body.postHistoryInstructions.trim()
          : '';
      if (phiRaw.length > MAX_MESSAGE_CONTENT_CHARS) {
        res.status(413).json({ error: 'Post-history instructions exceed maximum allowed length.' });
        return;
      }

      const messages: Array<{ role: string; content: string | Array<Record<string, unknown>> }> = [];
      if (typeof body.systemInstruction === 'string' && body.systemInstruction.trim()) {
        if (body.systemInstruction.length > MAX_MESSAGE_CONTENT_CHARS) {
          res.status(413).json({ error: 'System instruction exceeds maximum allowed length.' });
          return;
        }
        let sysText = body.systemInstruction;
        if (phiRaw && sysText.endsWith(phiRaw)) {
          sysText = sysText.slice(0, sysText.length - phiRaw.length).trimEnd();
        }
        if (sysText.trim()) messages.push({ role: 'system', content: sysText });
      }
      if (Array.isArray(body.messages) && body.messages.length > MAX_MESSAGES_COUNT) {
        res.status(413).json({ error: 'Message history exceeds maximum turn limit.' });
        return;
      }
      if (Array.isArray(body.messages)) {
        const attachmentBudget = { count: MAX_TOTAL_ATTACHMENTS };
        for (const m of body.messages) {
          if (!m || typeof m !== 'object') continue;
          const rec = m as { role?: unknown; content?: unknown; attachments?: unknown };
          const content = String(rec.content || '');
          if (content.length > MAX_MESSAGE_CONTENT_CHARS) {
            res.status(413).json({ error: 'A message exceeds maximum allowed length.' });
            return;
          }
          const role =
            rec.role === 'assistant' ? 'assistant' : rec.role === 'system' ? 'system' : 'user';
          const attachments =
            role === 'user' ? sanitizeTurnAttachments(rec.attachments, attachmentBudget) : [];
          if (attachments.length > 0 && !isTextCompletions) {
            const parts: Array<Record<string, unknown>> = [];
            if (content) parts.push({ type: 'text', text: content });
            for (const att of attachments) {
              parts.push({
                type: 'image_url',
                image_url: { url: `data:${att.mimeType};base64,${att.dataBase64}` },
              });
            }
            messages.push({ role, content: parts });
          } else {
            messages.push({ role, content });
          }
        }
      }
      if (phiRaw) messages.push({ role: 'system', content: phiRaw });

      const shouldStream = body.stream !== false;
      const requestReasoning = body.requestReasoning !== false;
      const rawModel = String(body.model || 'local-model').trim() || 'local-model';
      if (rawModel.length > MAX_MODEL_NAME_CHARS) {
        res.status(400).json({ error: 'Model name exceeds maximum allowed length.' });
        return;
      }

      const payload: Record<string, unknown> = {
        model: rawModel,
        stream: shouldStream,
        temperature:
          typeof body.temperature === 'number' && Number.isFinite(body.temperature) && body.temperature >= 0
            ? Math.min(2, body.temperature)
            : 0.7,
        top_p:
          typeof body.topP === 'number' && Number.isFinite(body.topP) && body.topP >= 0
            ? Math.min(1, body.topP)
            : 0.9,
      };
      if (isTextCompletions) {
        payload.prompt = instructPrompt;
      } else {
        payload.messages = messages;
      }
      if (typeof body.maxTokens === 'number' && Number.isFinite(body.maxTokens) && body.maxTokens > 0) {
        payload.max_tokens = Math.min(131072, Math.floor(body.maxTokens));
      }
      const isStrictCloudOpenAi = resolveServerSamplerMode(target, body.samplerMode) === 'strict-openai';
      if (!isStrictCloudOpenAi) {
        if (typeof body.topK === 'number' && Number.isFinite(body.topK) && body.topK > 0) {
          payload.top_k = Math.min(1000, Math.floor(body.topK));
        }
        if (typeof body.minP === 'number' && Number.isFinite(body.minP) && body.minP >= 0 && body.minP <= 1) {
          payload.min_p = body.minP;
        }
        if (typeof body.typicalP === 'number' && Number.isFinite(body.typicalP) && body.typicalP > 0 && body.typicalP < 1) {
          payload.typical_p = body.typicalP;
        }
        if (typeof body.tfsZ === 'number' && Number.isFinite(body.tfsZ) && body.tfsZ > 0 && body.tfsZ < 1) {
          payload.tfs_z = body.tfsZ;
        }
        if (
          typeof body.repetitionPenalty === 'number' &&
          Number.isFinite(body.repetitionPenalty) &&
          body.repetitionPenalty > 0 &&
          body.repetitionPenalty !== 1
        ) {
          payload.repeat_penalty = body.repetitionPenalty;
        }
        if (typeof body.xtcThreshold === 'number' && Number.isFinite(body.xtcThreshold) && body.xtcThreshold > 0) {
          payload.xtc_threshold = body.xtcThreshold;
        }
        if (typeof body.xtcProbability === 'number' && Number.isFinite(body.xtcProbability) && body.xtcProbability > 0) {
          payload.xtc_probability = body.xtcProbability;
        }
      }
      if (typeof body.frequencyPenalty === 'number' && Number.isFinite(body.frequencyPenalty) && body.frequencyPenalty !== 0) {
        payload.frequency_penalty = body.frequencyPenalty;
      }
      if (typeof body.presencePenalty === 'number' && Number.isFinite(body.presencePenalty) && body.presencePenalty !== 0) {
        payload.presence_penalty = body.presencePenalty;
      }
      const rawStops = Array.isArray(body.stopStrings)
        ? body.stopStrings
        : Array.isArray(body.stop)
          ? body.stop
          : [];
      if (rawStops.length > 0) {
        const cleanedStops = rawStops
          .filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
          .map((s: string) => s.slice(0, 256))
          .slice(0, 16);
        if (cleanedStops.length > 0) payload.stop = cleanedStops;
      }
      if (
        typeof body.seed === 'number' &&
        Number.isFinite(body.seed) &&
        body.seed > 0 &&
        body.seed <= Number.MAX_SAFE_INTEGER
      ) {
        payload.seed = Math.floor(body.seed);
      }
      Object.assign(payload, sanitizeAdditionalParams(body.additionalParams));

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: shouldStream ? 'text/event-stream' : 'application/json',
      };
      if (cleanKey) headers.Authorization = `Bearer ${cleanKey}`;

      const upstream = await requestPinnedUpstream({
        target,
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
        pinned,
      });

      const upstreamStatus = upstream.statusCode ?? 502;
      if (upstreamStatus < 200 || upstreamStatus >= 300) {
        const errText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_ERROR_BYTES).catch(() => '');
        res.status(upstreamStatus).json({ error: sanitizeUpstreamError(errText, upstreamStatus) });
        return;
      }

      if (!shouldStream) {
        const rawJson = await readNodeBodyCapped(upstream, MAX_UPSTREAM_JSON_BYTES);
        const json = JSON.parse(rawJson) as {
          choices?: Array<{
            message?: { content?: string; reasoning_content?: string; reasoning?: string };
            text?: string;
          }>;
          usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
        };
        const reasoningDelta = requestReasoning
          ? json?.choices?.[0]?.message?.reasoning_content ??
            json?.choices?.[0]?.message?.reasoning ??
            ''
          : '';
        const content = json?.choices?.[0]?.message?.content ?? json?.choices?.[0]?.text ?? '';
        const promptTokens =
          typeof json?.usage?.prompt_tokens === 'number' ? json.usage.prompt_tokens : undefined;
        const completionTokens =
          typeof json?.usage?.completion_tokens === 'number' ? json.usage.completion_tokens : undefined;
        res.json({
          delta: content,
          reasoning: reasoningDelta,
          done: true,
          ...(promptTokens !== undefined || completionTokens !== undefined
            ? {
                usage: {
                  ...(promptTokens !== undefined ? { promptTokens } : {}),
                  ...(completionTokens !== undefined ? { completionTokens } : {}),
                },
              }
            : {}),
        });
        return;
      }

      const sse = openSseStream(res);
      let streamError: string | null = null;
      let sawDone = false;
      let sawFinishReason = false;

      try {
        const pump = await pumpUpstreamSseLines({
          upstream,
          res,
          signal: controller.signal,
          shouldStop: () => Boolean(streamError || sawDone),
          onLine: (rawLine) => {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) return;
            const data = line.slice(5).trim();
            if (!data) return;
            if (data === '[DONE]') {
              sawDone = true;
              return;
            }
            try {
              const parsedChunk = JSON.parse(data);
              if (parsedChunk?.error) {
                const errMsg =
                  typeof parsedChunk.error === 'string'
                    ? parsedChunk.error
                    : String(parsedChunk.error?.message || 'Upstream stream error.');
                streamError = sanitizeUpstreamError(errMsg, 502);
                return;
              }
              const finishReason = parsedChunk?.choices?.[0]?.finish_reason;
              if (typeof finishReason === 'string' && finishReason.length > 0) {
                sawFinishReason = true;
              }
              if (requestReasoning) {
                const reasoningDelta =
                  parsedChunk?.choices?.[0]?.delta?.reasoning_content ??
                  parsedChunk?.choices?.[0]?.delta?.reasoning ??
                  '';
                if (typeof reasoningDelta === 'string' && reasoningDelta.length > 0) {
                  sse.sendKv('reasoning', reasoningDelta);
                }
              }
              const delta =
                parsedChunk?.choices?.[0]?.delta?.content ??
                parsedChunk?.choices?.[0]?.text ??
                parsedChunk?.content ??
                '';
              if (typeof delta === 'string' && delta.length > 0) {
                sse.sendKv('delta', delta);
              }
              if (parsedChunk?.usage && typeof parsedChunk.usage === 'object') {
                const u = parsedChunk.usage as { prompt_tokens?: unknown; completion_tokens?: unknown };
                const p = typeof u.prompt_tokens === 'number' ? u.prompt_tokens : undefined;
                const c = typeof u.completion_tokens === 'number' ? u.completion_tokens : undefined;
                if (p !== undefined || c !== undefined) {
                  sse.sendJson({
                    usage: {
                      ...(p !== undefined ? { promptTokens: p } : {}),
                      ...(c !== undefined ? { completionTokens: c } : {}),
                    },
                  });
                }
              }
            } catch {
              // Ignore malformed keepalive chunks
            }
          },
        });
        if (pump.timedOut) streamError = 'Upstream stream exceeded maximum duration.';
        if (pump.overflow) streamError = 'Upstream stream chunk exceeded safety limit.';
        if (!controller.signal.aborted && !streamError && !sawDone && !sawFinishReason) {
          streamError = 'Upstream stream ended prematurely before completion.';
        }
      } finally {
        sse.closeKeepAlive();
      }

      if (!sse.isClosed()) {
        if (streamError) {
          sse.sendKv('error', streamError);
        } else {
          sse.sendJson({ done: true });
        }
        res.end();
      }
    } catch (err) {
      sendProxyError(res, err, 'OpenAI proxy request failed.');
    } finally {
      res.off('close', onClose);
      releaseProxySlot();
    }
  });
}
