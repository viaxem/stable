import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import type express from 'express';
import {
  MAX_MESSAGE_CONTENT_CHARS,
  MAX_MESSAGES_COUNT,
  MAX_TOTAL_ATTACHMENTS,
  MAX_UPSTREAM_ERROR_BYTES,
  MAX_UPSTREAM_JSON_BYTES,
  UPSTREAM_CHAT_HEADER_TIMEOUT_MS,
  UPSTREAM_GET_TIMEOUT_MS,
  UPSTREAM_STREAM_IDLE_TIMEOUT_MS,
  UPSTREAM_STREAM_MAX_DURATION_MS,
  isDeprecatedGeminiModel,
  isGeminiNoSamplingOverride,
  isGeminiXhighModel,
  isValidGeminiModelId,
  supportsGeminiMinimalThinking,
} from './config';
import {
  classifyProxyErrorStatus,
  openSseStream,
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
} from '../src/core/providerUtils';

export function resolveGeminiApiKey(overrideApiKey?: string): string {
  const apiKey = (overrideApiKey && overrideApiKey.trim()) || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'No Gemini API key configured. Select a secret in Connections > Secrets or set GEMINI_API_KEY.'
    );
  }
  return apiKey;
}

const MAX_CACHED_GEMINI_CLIENTS = 16;
const geminiClientCache = new Map<string, GoogleGenAI>();

export function createGeminiClient(overrideApiKey?: string): GoogleGenAI {
  const apiKey = resolveGeminiApiKey(overrideApiKey);
  const keyHash = crypto.createHash('sha256').update(apiKey).digest('hex');
  const cached = geminiClientCache.get(keyHash);
  if (cached) {
    geminiClientCache.delete(keyHash);
    geminiClientCache.set(keyHash, cached);
    return cached;
  }
  if (geminiClientCache.size >= MAX_CACHED_GEMINI_CLIENTS) {
    const oldest = geminiClientCache.keys().next().value;
    if (oldest !== undefined) geminiClientCache.delete(oldest);
  }
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  geminiClientCache.set(keyHash, client);
  return client;
}

function extractNodeText(node: unknown): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(extractNodeText).join('');
  if (typeof node === 'object' && 'text' in node && typeof (node as { text?: unknown }).text === 'string') {
    return (node as { text: string }).text;
  }
  return '';
}

function describeGeminiIncompleteStatus(status: unknown, errors: unknown): string | null {
  if (typeof status !== 'string' || !status || status === 'completed') return null;
  if (status === 'incomplete') {
    return 'Gemini stopped early before finishing (max output limit reached or output truncated). Increase Response Length in System or set it to 0 for model max.';
  }
  if (status === 'budget_exceeded') {
    return 'Gemini stopped generation because the request budget was exceeded.';
  }
  if (status === 'cancelled') {
    return 'Gemini cancelled the generation before completing.';
  }
  if (status === 'requires_action') {
    return 'Gemini stopped waiting for an unsupported tool action.';
  }
  if (status === 'requires_continuation') {
    return 'Gemini reached its continuation limit before finishing the response.';
  }
  if (status === 'failed') {
    if (Array.isArray(errors)) {
      const firstMsg = errors
        .filter((e): e is { message?: unknown; code?: unknown } => Boolean(e && typeof e === 'object'))
        .map((e) =>
          typeof e.message === 'string' && e.message.trim()
            ? e.message.trim()
            : typeof e.code === 'string'
              ? e.code.trim()
              : ''
        )
        .find(Boolean);
      if (firstMsg) return `Gemini failed before completing: ${firstMsg}`;
    }
    return 'Gemini reported that the generation failed before completing.';
  }
  if (status === 'in_progress' || status === 'queued') {
    return 'Upstream Gemini stream disconnected before completing.';
  }
  return `Gemini stopped early with status "${status}".`;
}

export function buildInteractionSteps(messages: IncomingTurn[]) {
  const budget = { count: MAX_TOTAL_ATTACHMENTS };
  const cleaned: Array<{
    role: 'user' | 'assistant';
    content: string;
    attachments: SanitizedImageAttachment[];
  }> = [];
  for (const m of messages) {
    const raw = String(m.content || '').trim();
    const attachments = sanitizeTurnAttachments(m.attachments, budget);
    if (!raw && attachments.length === 0) continue;
    const role: 'user' | 'assistant' = m.role === 'assistant' ? 'assistant' : 'user';
    const content = m.role === 'system' && raw ? `[System Note]\n${raw}` : raw;
    cleaned.push({ role, content, attachments });
  }

  if (cleaned.length === 0) {
    return [
      {
        type: 'user_input' as const,
        content: [{ type: 'text' as const, text: '[Begin the scene]' }],
      },
    ];
  }

  const merged: typeof cleaned = [];
  for (const item of cleaned) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === item.role) {
      if (item.content) {
        prev.content = prev.content ? `${prev.content}\n\n${item.content}` : item.content;
      }
      if (item.attachments.length > 0) {
        prev.attachments = [...prev.attachments, ...item.attachments];
      }
    } else {
      merged.push({ role: item.role, content: item.content, attachments: [...item.attachments] });
    }
  }

  if (merged[0].role === 'assistant') {
    merged.unshift({ role: 'user', content: '[Scene opens]', attachments: [] });
  }
  // Gemini Interactions API rejects requests ending with a model_output turn (400).
  if (merged[merged.length - 1].role === 'assistant') {
    merged.push({
      role: 'user',
      content: '[Continue the scene seamlessly from where the previous message stopped.]',
      attachments: [],
    });
  }

  return merged.map((turn) => {
    const parts: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; mime_type: string; data: string }
    > = [];
    if (turn.content) {
      parts.push({ type: 'text', text: turn.content });
    }
    if (turn.role === 'user' && turn.attachments.length > 0) {
      for (const att of turn.attachments) {
        parts.push({ type: 'image', mime_type: att.mimeType, data: att.dataBase64 });
      }
    }
    if (parts.length === 0) {
      parts.push({ type: 'text', text: ' ' });
    }
    return turn.role === 'user'
      ? { type: 'user_input' as const, content: parts }
      : { type: 'model_output' as const, content: parts };
  });
}

function readOverrideKey(body: Record<string, unknown>): string | undefined {
  return validateApiKeyString(
    typeof body.overrideApiKey === 'string'
      ? body.overrideApiKey
      : typeof body.apiKey === 'string'
        ? body.apiKey
        : undefined
  );
}

function validateGeminiModelOrReject(
  res: express.Response,
  rawModel: unknown
): string | null {
  const requestedModel = String(rawModel || 'gemini-3.5-flash-lite').trim();
  if (!isValidGeminiModelId(requestedModel)) {
    res.status(400).json({
      error: isDeprecatedGeminiModel(requestedModel)
        ? `Deprecated Gemini model "${requestedModel}" is not supported.`
        : 'Invalid Gemini model ID. Use a valid model name starting with "gemini-".',
    });
    return null;
  }
  return requestedModel;
}

export function registerGeminiRoutes(app: express.Express): void {
  app.post('/api/test/gemini', async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: 'Server busy handling active requests. Please try again shortly.' });
      return;
    }
    const abortController = new AbortController();
    const timeoutTimer = setTimeout(() => abortController.abort(), UPSTREAM_CHAT_HEADER_TIMEOUT_MS);
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on('close', onClose);
    res.on('error', onClose);
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const model = validateGeminiModelOrReject(res, body.model);
      if (!model) return;
      const ai = createGeminiClient(readOverrideKey(body));
      await ai.interactions.create(
        {
          model,
          input: [{ type: 'user_input', content: [{ type: 'text', text: 'Ping. Reply with ok.' }] }],
          generation_config: { thinking_level: supportsGeminiMinimalThinking(model) ? 'minimal' : 'low' },
          stream: false,
          store: false,
        },
        { fetch_options: { signal: abortController.signal } }
      );
      res.json({ ok: true, model });
    } catch (err) {
      if (abortController.signal.aborted || (err as Error)?.name === 'AbortError') {
        if (!res.destroyed && !res.writableEnded) {
          res.status(504).json({ error: 'Gemini connection test timed out or was cancelled.' });
        }
        return;
      }
      const statusCandidate = Number(
        (err as { status?: unknown; statusCode?: unknown })?.status ??
          (err as { statusCode?: unknown })?.statusCode
      );
      const status =
        Number.isInteger(statusCandidate) && statusCandidate >= 400 && statusCandidate <= 599
          ? statusCandidate
          : 400;
      const message = err instanceof Error ? err.message : 'Gemini connection test failed.';
      res.status(status).json({ error: sanitizeUpstreamError(message, status) });
    } finally {
      clearTimeout(timeoutTimer);
      res.off('close', onClose);
      res.off('error', onClose);
      releaseProxySlot();
    }
  });

  app.post('/api/models/gemini', async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: 'Server busy handling active requests. Please try again shortly.' });
      return;
    }
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const apiKey = resolveGeminiApiKey(readOverrideKey(body));
      const pinned = await validateExternalOpenAiUrl('https://generativelanguage.googleapis.com', {
        hasApiKey: true,
      });

      const allEntries: DiscoveredModelInfo[] = [];
      const seen = new Set<string>();
      let pageToken = '';
      for (let page = 0; page < 5; page += 1) {
        const targetUrl = new URL('https://generativelanguage.googleapis.com/v1beta/models');
        targetUrl.searchParams.set('pageSize', '1000');
        if (pageToken) targetUrl.searchParams.set('pageToken', pageToken);

        const upstream = await requestPinnedUpstream({
          target: targetUrl.toString(),
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'x-goog-api-key': apiKey,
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
        const parsedJson = JSON.parse(rawText) as { nextPageToken?: unknown };
        const normalized = normalizeDiscoveredModelsPayload(parsedJson);
        for (const entry of normalized.entries) {
          if (seen.has(entry.id)) continue;
          seen.add(entry.id);
          allEntries.push(entry);
        }
        if (typeof parsedJson?.nextPageToken === 'string' && parsedJson.nextPageToken.trim()) {
          pageToken = parsedJson.nextPageToken.trim();
        } else {
          break;
        }
      }

      res.json({
        models: allEntries.map((e) => e.id),
        entries: allEntries,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to list Gemini models.';
      const status = classifyProxyErrorStatus(err);
      res.status(status).json({ error: sanitizeUpstreamError(msg, status) });
    } finally {
      releaseProxySlot();
    }
  });

  app.post('/api/chat/gemini', async (req, res) => {
    req.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15_000);
    res.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15_000);
    if (!acquireProxySlot()) {
      res.status(503).json({ error: 'Server busy handling active requests. Please try again shortly.' });
      return;
    }
    const abortController = new AbortController();
    let closed = false;
    const markClosed = () => {
      if (!res.writableEnded) {
        closed = true;
        abortController.abort();
      }
    };
    const markError = () => {
      closed = true;
      abortController.abort();
    };
    res.on('close', markClosed);
    res.on('error', markError);
    let requestTimer: ReturnType<typeof setTimeout> | null = null;
    let idleTimedOut = false;
    let maxDurationTimedOut = false;

    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const model = validateGeminiModelOrReject(res, body.model);
      if (!model) return;
      const ai = createGeminiClient(readOverrideKey(body));
      const phiRaw =
        typeof body.postHistoryInstructions === 'string'
          ? body.postHistoryInstructions.trim()
          : '';
      if (phiRaw.length > MAX_MESSAGE_CONTENT_CHARS) {
        res.status(413).json({ error: 'Post-history instructions exceed maximum allowed length.' });
        return;
      }
      let systemInstruction = String(body.systemInstruction || '').trim();
      if (systemInstruction.length > MAX_MESSAGE_CONTENT_CHARS) {
        res.status(413).json({ error: 'System instruction exceeds maximum allowed length.' });
        return;
      }
      if (phiRaw && systemInstruction.endsWith(phiRaw)) {
        systemInstruction = systemInstruction.slice(0, systemInstruction.length - phiRaw.length).trimEnd();
      }
      if (Array.isArray(body.messages) && body.messages.length > MAX_MESSAGES_COUNT) {
        res.status(413).json({ error: 'Message history exceeds maximum turn limit.' });
        return;
      }
      const messages = Array.isArray(body.messages)
        ? (body.messages as unknown[]).filter(
            (m): m is IncomingTurn => Boolean(m && typeof m === 'object')
          )
        : [];
      for (const m of messages) {
        if (String(m.content || '').length > MAX_MESSAGE_CONTENT_CHARS) {
          res.status(413).json({ error: 'A message exceeds maximum allowed length.' });
          return;
        }
      }
      const geminiTurns: IncomingTurn[] = phiRaw
        ? [...messages, { role: 'system', content: phiRaw }]
        : messages;
      const rawThinking = String(body.thinkingLevel || 'low');
      const requestReasoning = body.requestReasoning !== false;
      const shouldStream = body.stream !== false;
      const seed =
        typeof body.seed === 'number' &&
        Number.isFinite(body.seed) &&
        body.seed > 0 &&
        body.seed <= Number.MAX_SAFE_INTEGER
          ? Math.floor(body.seed)
          : undefined;

      let thinkingLevel: 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | undefined;
      if (!requestReasoning || rawThinking === 'minimal') {
        thinkingLevel = supportsGeminiMinimalThinking(model) ? 'minimal' : 'low';
      } else if (rawThinking === 'xhigh') {
        thinkingLevel = isGeminiXhighModel(model) ? 'xhigh' : 'high';
      } else if (rawThinking === 'low' || rawThinking === 'medium' || rawThinking === 'high') {
        thinkingLevel = rawThinking;
      } else {
        thinkingLevel = 'low';
      }

      const genConfig: Record<string, unknown> = {};
      if (thinkingLevel) genConfig.thinking_level = thinkingLevel;
      if (requestReasoning) genConfig.thinking_summaries = 'auto';
      if (seed !== undefined) genConfig.seed = seed;
      if (!isGeminiNoSamplingOverride(model)) {
        if (typeof body.temperature === 'number' && Number.isFinite(body.temperature) && body.temperature >= 0) {
          genConfig.temperature = Math.min(2, body.temperature);
        }
        if (typeof body.topP === 'number' && Number.isFinite(body.topP) && body.topP >= 0) {
          genConfig.top_p = Math.min(1, body.topP);
        }
      }
      if (typeof body.maxTokens === 'number' && Number.isFinite(body.maxTokens) && body.maxTokens > 0) {
        genConfig.max_output_tokens = Math.min(65536, Math.floor(body.maxTokens));
      }
      if (Array.isArray(body.stopStrings)) {
        const cleanedStops = body.stopStrings
          .filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
          .map((s: string) => s.slice(0, 256))
          .slice(0, 16);
        if (cleanedStops.length > 0) genConfig.stop_sequences = cleanedStops;
      }
      Object.assign(genConfig, sanitizeAdditionalParams(body.additionalParams));

      if (!shouldStream) {
        requestTimer = setTimeout(() => abortController.abort(), UPSTREAM_CHAT_HEADER_TIMEOUT_MS);
        const steps = buildInteractionSteps(geminiTurns);
        const result = await ai.interactions.create(
          {
            model,
            input: steps,
            system_instruction: systemInstruction || undefined,
            generation_config: Object.keys(genConfig).length > 0 ? genConfig : undefined,
            stream: false,
            store: false,
          },
          { fetch_options: { signal: abortController.signal } }
        );
        const rawOutputs = (result as { outputs?: Array<Record<string, unknown>> }).outputs;
        let outputText = result.output_text ?? '';
        if (!outputText && Array.isArray(rawOutputs)) {
          outputText = rawOutputs
            .filter((o) => o && (o.type === 'text' || o.type === undefined))
            .map((o) => extractNodeText(o.text) || extractNodeText(o.content))
            .filter(Boolean)
            .join('');
        }
        const fromSteps = requestReasoning
          ? (result.steps ?? [])
              .filter((s) => (s as { type?: string }).type === 'thought')
              .map((s) => extractNodeText((s as { summary?: unknown }).summary))
              .filter(Boolean)
              .join('\n\n')
          : '';
        const reasoningText = requestReasoning
          ? fromSteps ||
            (Array.isArray(rawOutputs)
              ? rawOutputs
                  .filter((o) => o && (o.type === 'thought' || o.type === 'thought_summary'))
                  .map((o) => extractNodeText(o.summary) || extractNodeText(o.text) || extractNodeText(o.content))
                  .filter(Boolean)
                  .join('\n\n')
              : '')
          : '';
        const statusErr = describeGeminiIncompleteStatus(
          (result as { status?: unknown }).status,
          (result as { errors?: unknown }).errors
        );
        const rawUsage = result as {
          usage?: { total_input_tokens?: unknown; total_output_tokens?: unknown };
          usageMetadata?: { promptTokenCount?: unknown; responseTokenCount?: unknown };
        };
        const promptTokens =
          typeof rawUsage.usage?.total_input_tokens === 'number'
            ? rawUsage.usage.total_input_tokens
            : typeof rawUsage.usageMetadata?.promptTokenCount === 'number'
              ? rawUsage.usageMetadata.promptTokenCount
              : undefined;
        const completionTokens =
          typeof rawUsage.usage?.total_output_tokens === 'number'
            ? rawUsage.usage.total_output_tokens
            : typeof rawUsage.usageMetadata?.responseTokenCount === 'number'
              ? rawUsage.usageMetadata.responseTokenCount
              : undefined;
        const usagePayload =
          promptTokens !== undefined || completionTokens !== undefined
            ? {
                ...(promptTokens !== undefined ? { promptTokens } : {}),
                ...(completionTokens !== undefined ? { completionTokens } : {}),
              }
            : undefined;
        res.json({
          delta: outputText,
          reasoning: reasoningText,
          done: true,
          ...(usagePayload ? { usage: usagePayload } : {}),
          ...(statusErr ? { error: sanitizeUpstreamError(statusErr, 502) } : {}),
        });
        return;
      }

      const sse = openSseStream(res);
      const streamStartedAt = Date.now();
      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      const resetIdleTimer = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          idleTimedOut = true;
          abortController.abort();
        }, UPSTREAM_STREAM_IDLE_TIMEOUT_MS);
      };

      try {
        requestTimer = setTimeout(() => {
          maxDurationTimedOut = true;
          abortController.abort();
        }, UPSTREAM_STREAM_MAX_DURATION_MS);
        resetIdleTimer();
        const steps = buildInteractionSteps(geminiTurns);
        const stream = await ai.interactions.create(
          {
            model,
            input: steps,
            system_instruction: systemInstruction || undefined,
            generation_config: Object.keys(genConfig).length > 0 ? genConfig : undefined,
            stream: true,
            store: false,
          },
          { fetch_options: { signal: abortController.signal } }
        );

        let streamErrorMsg: string | null = null;
        let streamedThoughtDeltaInCurrentStep = false;
        let sawInteractionLifecycle = false;
        let latestInteractionStatus: string | undefined;
        let latestInteractionErrors: unknown;
        let latestUsage: { promptTokens?: number; completionTokens?: number } | undefined;
        const recordEventUsage = (u: unknown) => {
          if (!u || typeof u !== 'object') return;
          const rec = u as Record<string, unknown>;
          const p =
            typeof rec.total_input_tokens === 'number'
              ? rec.total_input_tokens
              : typeof rec.promptTokenCount === 'number'
                ? rec.promptTokenCount
                : undefined;
          const c =
            typeof rec.total_output_tokens === 'number'
              ? rec.total_output_tokens
              : typeof rec.responseTokenCount === 'number'
                ? rec.responseTokenCount
                : undefined;
          if (p !== undefined || c !== undefined) {
            latestUsage = {
              ...(p !== undefined ? { promptTokens: p } : {}),
              ...(c !== undefined ? { completionTokens: c } : {}),
            };
          }
        };

        for await (const event of stream) {
          resetIdleTimer();
          if (closed || sse.isClosed()) break;
          if (Date.now() - streamStartedAt > UPSTREAM_STREAM_MAX_DURATION_MS) {
            streamErrorMsg = 'Upstream stream exceeded maximum duration.';
            break;
          }
          if (event.event_type === 'interaction.created') {
            sawInteractionLifecycle = true;
            latestInteractionStatus = event.interaction?.status;
            latestInteractionErrors = (event.interaction as { errors?: unknown } | undefined)?.errors;
            recordEventUsage((event.interaction as { usage?: unknown } | undefined)?.usage);
          } else if (event.event_type === 'interaction.status_update') {
            sawInteractionLifecycle = true;
            latestInteractionStatus = event.status;
          } else if (event.event_type === 'interaction.completed') {
            sawInteractionLifecycle = true;
            latestInteractionStatus = event.interaction?.status;
            latestInteractionErrors = (event.interaction as { errors?: unknown } | undefined)?.errors;
            recordEventUsage((event.interaction as { usage?: unknown } | undefined)?.usage);
          } else if (event.event_type === 'step.start') {
            streamedThoughtDeltaInCurrentStep = false;
          } else if (event.event_type === 'step.delta') {
            const deltaObj = event.delta as {
              type?: string;
              text?: unknown;
              summary?: unknown;
              content?: unknown;
            };
            if (deltaObj.type === 'text') {
              const outChunk = extractNodeText(deltaObj.text) || extractNodeText(deltaObj.content);
              if (outChunk) sse.sendKv('delta', outChunk);
            } else if (
              requestReasoning &&
              (deltaObj.type === 'thought' || deltaObj.type === 'thought_summary')
            ) {
              const thoughtText =
                extractNodeText(deltaObj.text) ||
                extractNodeText(deltaObj.content) ||
                extractNodeText(deltaObj.summary);
              if (thoughtText) {
                streamedThoughtDeltaInCurrentStep = true;
                sse.sendKv('reasoning', thoughtText);
              } else {
                sse.write(': thinking\n\n');
              }
            } else {
              sse.write(': thinking\n\n');
            }
          } else if (event.event_type === 'step.stop' && requestReasoning) {
            if (!streamedThoughtDeltaInCurrentStep) {
              const stepObj = (event as { step?: { type?: string; summary?: unknown } }).step;
              if (stepObj?.type === 'thought' && Array.isArray(stepObj.summary)) {
                const sumText = extractNodeText(stepObj.summary);
                if (sumText) sse.sendKv('reasoning', sumText);
              }
            }
            streamedThoughtDeltaInCurrentStep = false;
          } else if (event.event_type === 'error') {
            const errObj = (event as { error?: { message?: string; code?: string } }).error;
            streamErrorMsg =
              errObj?.message ||
              (errObj?.code ? `Gemini error (${errObj.code}).` : 'Gemini stream returned an error.');
            break;
          }
        }

        if (!streamErrorMsg && sawInteractionLifecycle) {
          streamErrorMsg = describeGeminiIncompleteStatus(
            latestInteractionStatus,
            latestInteractionErrors
          );
        }

        if (!closed && !sse.isClosed()) {
          if (streamErrorMsg) {
            sse.sendKv('error', sanitizeUpstreamError(streamErrorMsg, 502));
          } else {
            if (latestUsage) sse.sendJson({ usage: latestUsage });
            sse.sendJson({ done: true });
          }
          res.end();
        }
      } finally {
        sse.closeKeepAlive();
        if (idleTimer) clearTimeout(idleTimer);
      }
    } catch (err) {
      if (closed) {
        if (!res.destroyed && !res.writableEnded) res.end();
        return;
      }
      const message = err instanceof Error ? err.message : 'Gemini streaming request failed.';
      const abortMessage = idleTimedOut
        ? 'Upstream Gemini stream timed out due to inactivity.'
        : maxDurationTimedOut
          ? 'Upstream stream exceeded maximum duration.'
          : null;
      if (
        !abortMessage &&
        (abortController.signal.aborted || (err as Error)?.name === 'AbortError')
      ) {
        if (!res.destroyed && !res.writableEnded) res.end();
        return;
      }
      const finalMessage = abortMessage || message;
      if (!res.headersSent) {
        const classified = classifyProxyErrorStatus(err);
        const status = abortMessage
          ? 504
          : /maximum allowed length|invalid HTTP header|Unsupported Gemini/i.test(finalMessage)
            ? 400
            : classified !== 400
              ? classified
              : 500;
        res.status(status).json({ error: sanitizeUpstreamError(finalMessage, status) });
      } else if (!closed && !res.destroyed && !res.writableEnded) {
        try {
          res.write(`data: ${JSON.stringify({ error: sanitizeUpstreamError(finalMessage, 500) })}\n\n`);
          res.end();
        } catch {
          // ignore closed socket
        }
      }
    } finally {
      if (requestTimer) clearTimeout(requestTimer);
      res.off('close', markClosed);
      res.off('error', markError);
      releaseProxySlot();
    }
  });
}
