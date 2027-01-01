import type {
  AssembledPrompt,
  BackendConfig,
  GenerationUsage,
  SamplingPreset,
  SecretEntry,
} from '../../types/sable';
import { DEFAULT_BACKEND_CONFIG } from '../../core/seedData';
import {
  normalizeDiscoveredModelsPayload,
  resolveOpenAiSubpath,
  resolveSamplerMode,
  sanitizeAdditionalParamsJson,
  supportsGeminiMinimalThinking,
  type DiscoveredModelInfo,
} from '../../core/providerUtils';
import { saveCachedModelCatalog } from '../modelCatalog';
import {
  buildProxyHeaders,
  handleProxyUnauthorized,
  isGeminiSamplingOverrideUnsupported,
  resolveSamplingParams,
} from './shared';
import { resolveSecretKey } from './normalization';

export type StreamCallbacks = {
  onDelta: (chunk: string) => void;
  onReasoningDelta?: (chunk: string) => void;
  onUsage?: (usage: GenerationUsage) => void;
  signal?: AbortSignal;
};

function extractGenerationUsage(raw: unknown, mode: 'proxy' | 'openai-direct'): GenerationUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  if (mode === 'proxy') {
    const p = typeof rec.promptTokens === 'number' && Number.isFinite(rec.promptTokens) ? rec.promptTokens : undefined;
    const c = typeof rec.completionTokens === 'number' && Number.isFinite(rec.completionTokens) ? rec.completionTokens : undefined;
    return p !== undefined || c !== undefined ? { promptTokens: p, completionTokens: c } : undefined;
  }
  const p = typeof rec.prompt_tokens === 'number' && Number.isFinite(rec.prompt_tokens) ? rec.prompt_tokens : undefined;
  const c = typeof rec.completion_tokens === 'number' && Number.isFinite(rec.completion_tokens) ? rec.completion_tokens : undefined;
  return p !== undefined || c !== undefined ? { promptTokens: p, completionTokens: c } : undefined;
}

async function readSseStream(
  response: Response,
  onDelta: (delta: string) => void,
  mode: 'proxy' | 'openai-direct',
  onReasoningDelta?: (delta: string) => void,
  onUsage?: (usage: GenerationUsage) => void
) {
  if (!response.body) {
    throw new Error('Streaming response body is empty.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  let sawDone = false;
  let failed = false;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const payloadStr = line.slice(5).trim();
    if (!payloadStr) return;
    if (payloadStr === '[DONE]') {
      sawDone = true;
      return;
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(payloadStr);
    } catch {
      return;
    }

    if (typeof parsed.error === 'string' && parsed.error) {
      throw new Error(parsed.error);
    }

    if (mode === 'proxy') {
      if (typeof parsed.reasoning === 'string' && parsed.reasoning.length > 0) {
        onReasoningDelta?.(parsed.reasoning);
      }
      if (typeof parsed.delta === 'string' && parsed.delta.length > 0) {
        onDelta(parsed.delta);
      }
      const usage = extractGenerationUsage(parsed.usage, 'proxy');
      if (usage) onUsage?.(usage);
    } else {
      const choices = parsed.choices as
        | Array<{
            delta?: { content?: string; reasoning_content?: string; reasoning?: string };
            text?: string;
          }>
        | undefined;
      const reasoningDelta =
        choices?.[0]?.delta?.reasoning_content ??
        choices?.[0]?.delta?.reasoning ??
        '';
      if (typeof reasoningDelta === 'string' && reasoningDelta.length > 0) {
        onReasoningDelta?.(reasoningDelta);
      }
      const delta =
        choices?.[0]?.delta?.content ??
        choices?.[0]?.text ??
        (typeof parsed.content === 'string' ? parsed.content : '');
      if (typeof delta === 'string' && delta.length > 0) {
        onDelta(delta);
      }
      const usage = extractGenerationUsage(parsed.usage, 'openai-direct');
      if (usage) onUsage?.(usage);
    }
  };

  try {
    while (!sawDone) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let lineStart = 0;
      let nlIdx = buffer.indexOf('\n', lineStart);
      while (nlIdx !== -1) {
        if (
          nlIdx > lineStart &&
          !(nlIdx === lineStart + 1 && buffer.charCodeAt(lineStart) === 13)
        ) {
          const rawLine = buffer.slice(lineStart, nlIdx);
          processLine(rawLine);
          if (sawDone) {
            lineStart = nlIdx + 1;
            break;
          }
        }
        lineStart = nlIdx + 1;
        nlIdx = buffer.indexOf('\n', lineStart);
      }

      if (lineStart > 0) {
        buffer = buffer.slice(lineStart);
      }
      if (buffer.length > 512_000) {
        throw new Error('Streaming response line exceeded safety limit.');
      }
    }

    if (!sawDone) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        processLine(buffer);
      }
    }
  } catch (err) {
    failed = true;
    throw err;
  } finally {
    if (sawDone || failed) {
      await reader.cancel().catch(() => {});
    }
    reader.releaseLock();
  }
}

export async function streamCompletion(params: {
  assembled: AssembledPrompt;
  preset: SamplingPreset;
  backend: BackendConfig;
  secrets?: SecretEntry[];
  callbacks: StreamCallbacks;
}): Promise<void> {
  const { assembled, preset, backend, secrets = [], callbacks } = params;
  const resolvedSampling = resolveSamplingParams(preset);
  const enableStreaming = backend.enableStreaming !== false;
  const requestReasoning = backend.reasoning?.requestReasoning !== false;
  const seed =
    typeof preset.seed === 'number' && Number.isFinite(preset.seed) && preset.seed > 0
      ? Math.floor(preset.seed)
      : undefined;

  if (backend.activeBackend === 'gemini') {
    const overrideApiKey = resolveSecretKey(secrets, backend.geminiSecretId);
    const stopStrings = Array.isArray(preset.stopStrings)
      ? preset.stopStrings.map((s) => s.trim()).filter(Boolean)
      : [];
    const allowSamplingOverrides = !isGeminiSamplingOverrideUnsupported(backend.geminiModel);
    const geminiExtra = sanitizeAdditionalParamsJson(backend.geminiAdditionalParamsJson);
    const resp = await fetch('/api/chat/gemini', {
      method: 'POST',
      headers: buildProxyHeaders(),
      signal: callbacks.signal,
      body: JSON.stringify({
        model: backend.geminiModel,
        overrideApiKey: overrideApiKey || undefined,
        systemInstruction: assembled.systemInstruction,
        ...(assembled.postHistoryInstructions
          ? { postHistoryInstructions: assembled.postHistoryInstructions }
          : {}),
        messages: assembled.messages,
        thinkingLevel: requestReasoning ? preset.thinkingLevel : 'minimal',
        requestReasoning,
        stream: enableStreaming,
        ...(allowSamplingOverrides
          ? {
              temperature: resolvedSampling.temperature,
              topP: resolvedSampling.topP,
            }
          : {}),
        maxTokens: preset.maxTokens > 0 ? Math.floor(preset.maxTokens) : undefined,
        stopStrings: stopStrings.length > 0 ? stopStrings : undefined,
        seed,
        ...(geminiExtra.ok && Object.keys(geminiExtra.params).length > 0
          ? { additionalParams: geminiExtra.params }
          : {}),
      }),
    });

    if (!resp.ok) {
      handleProxyUnauthorized(resp);
      const errBody = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
      throw new Error(errBody.error || `Gemini request failed (${resp.status}).`);
    }

    if (!enableStreaming) {
      const json = (await resp.json()) as { delta?: string; reasoning?: string; error?: string; usage?: unknown };
      if (json.reasoning) callbacks.onReasoningDelta?.(json.reasoning);
      if (json.delta) callbacks.onDelta(json.delta);
      const usage = extractGenerationUsage(json.usage, 'proxy');
      if (usage) callbacks.onUsage?.(usage);
      if (json.error) throw new Error(json.error);
      return;
    }

    await readSseStream(resp, callbacks.onDelta, 'proxy', callbacks.onReasoningDelta, callbacks.onUsage);
    return;
  }

  if (backend.activeBackend === 'anthropic') {
    const cfg = backend.anthropic ?? DEFAULT_BACKEND_CONFIG.anthropic!;
    const resolvedApiKey = resolveSecretKey(secrets, cfg.secretId, cfg.apiKey);
    if (!resolvedApiKey) {
      throw new Error('Add or select an Anthropic API key in Connections → Secrets Vault.');
    }
    const stopStrings = Array.isArray(preset.stopStrings)
      ? preset.stopStrings.map((s) => s.trim()).filter(Boolean)
      : [];
    const thinkingBudget =
      requestReasoning && typeof cfg.thinkingBudgetTokens === 'number' && cfg.thinkingBudgetTokens >= 1024
        ? Math.floor(cfg.thinkingBudgetTokens)
        : 0;
    const anthropicExtra = sanitizeAdditionalParamsJson(cfg.additionalParamsJson);
    const resp = await fetch('/api/chat/anthropic', {
      method: 'POST',
      headers: buildProxyHeaders(),
      signal: callbacks.signal,
      body: JSON.stringify({
        baseUrl: cfg.baseUrl || 'https://api.anthropic.com',
        model: cfg.model || 'claude-sonnet-5-6',
        apiKey: resolvedApiKey,
        systemInstruction: assembled.systemInstruction,
        ...(assembled.postHistoryInstructions
          ? { postHistoryInstructions: assembled.postHistoryInstructions }
          : {}),
        messages: assembled.messages,
        maxTokens: resolvedSampling.maxTokens ?? 2048,
        ...(thinkingBudget === 0
          ? {
              temperature: Math.min(1, resolvedSampling.temperature),
              topP: resolvedSampling.topP,
            }
          : { thinkingBudgetTokens: thinkingBudget }),
        enablePromptCaching: cfg.enablePromptCaching !== false,
        stopStrings: stopStrings.length > 0 ? stopStrings : undefined,
        stream: enableStreaming,
        ...(anthropicExtra.ok && Object.keys(anthropicExtra.params).length > 0
          ? { additionalParams: anthropicExtra.params }
          : {}),
      }),
    });

    if (!resp.ok) {
      handleProxyUnauthorized(resp);
      const errBody = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
      throw new Error(errBody.error || `Anthropic request failed (${resp.status}).`);
    }

    if (!enableStreaming) {
      const json = (await resp.json()) as { delta?: string; reasoning?: string; error?: string; usage?: unknown };
      if (json.reasoning && requestReasoning) callbacks.onReasoningDelta?.(json.reasoning);
      if (json.delta) callbacks.onDelta(json.delta);
      const usage = extractGenerationUsage(json.usage, 'proxy');
      if (usage) callbacks.onUsage?.(usage);
      if (json.error) throw new Error(json.error);
      return;
    }

    await readSseStream(
      resp,
      callbacks.onDelta,
      'proxy',
      requestReasoning ? callbacks.onReasoningDelta : undefined,
      callbacks.onUsage
    );
    return;
  }

  const endpointCfg =
    backend.activeBackend === 'llamacpp' ? backend.llamaCpp : backend.openaiCompat;

  if (!endpointCfg.baseUrl.trim()) {
    throw new Error('Please configure a Base URL for your selected endpoint.');
  }

  const resolvedApiKey = resolveSecretKey(secrets, endpointCfg.secretId, endpointCfg.apiKey);

  const useInstruct =
    Boolean(backend.contextTemplate?.useInstructFormatting) && Boolean(assembled.instructPrompt);
  const stopStrings = Array.isArray(preset.stopStrings)
    ? preset.stopStrings.map((s) => s.trim()).filter(Boolean)
    : [];
  const effectiveSamplerMode = resolveSamplerMode(endpointCfg.baseUrl, endpointCfg.samplerMode);
  const isStrictOpenAi = effectiveSamplerMode === 'strict-openai';

  if (endpointCfg.directBrowser) {
    const cleanBase = normalizeDirectBrowserBaseUrl(endpointCfg.baseUrl);
    const parsedDirect = new URL(cleanBase);
    const cleanPath = parsedDirect.pathname.replace(/\/+$/, '');
    const suffixName = useInstruct ? 'completions' : 'chat/completions';
    const nextPath =
      cleanPath.endsWith('/chat/completions') || cleanPath.endsWith('/completions')
        ? cleanPath
        : resolveOpenAiSubpath(cleanPath, suffixName, parsedDirect.hostname);
    parsedDirect.pathname = nextPath;
    const url = parsedDirect.toString();

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: enableStreaming ? 'text/event-stream' : 'application/json',
    };
    if (resolvedApiKey) {
      headers.Authorization = `Bearer ${resolvedApiKey}`;
    }

    const mappedTurns = assembled.messages.map((m) => {
      if (!m.attachments || m.attachments.length === 0) {
        return { role: m.role, content: m.content };
      }
      const parts: Array<Record<string, unknown>> = [];
      if (m.content) parts.push({ type: 'text', text: m.content });
      for (const att of m.attachments) {
        parts.push({
          type: 'image_url',
          image_url: { url: `data:${att.mimeType};base64,${att.dataBase64}` },
        });
      }
      return { role: m.role, content: parts };
    });

    const phiRaw = (assembled.postHistoryInstructions ?? '').trim();
    const messages: Array<{ role: string; content: string | Array<Record<string, unknown>> }> = [];
    if (assembled.systemInstruction) {
      let sysText = assembled.systemInstruction;
      if (phiRaw && sysText.endsWith(phiRaw)) {
        sysText = sysText.slice(0, sysText.length - phiRaw.length).trimEnd();
      }
      if (sysText.trim()) {
        messages.push({ role: 'system', content: sysText });
      }
    }
    messages.push(...mappedTurns);
    if (phiRaw) {
      messages.push({ role: 'system', content: phiRaw });
    }

    const payload: Record<string, unknown> = {
      model: endpointCfg.model || 'local-model',
      ...(useInstruct ? { prompt: assembled.instructPrompt } : { messages }),
      stream: enableStreaming,
      temperature: resolvedSampling.temperature,
      top_p: resolvedSampling.topP,
    };
    if (!isStrictOpenAi) {
      if (resolvedSampling.topK > 0) payload.top_k = resolvedSampling.topK;
      if (resolvedSampling.minP >= 0 && resolvedSampling.minP <= 1) payload.min_p = resolvedSampling.minP;
      if (resolvedSampling.repetitionPenalty !== 1) {
        payload.repeat_penalty = resolvedSampling.repetitionPenalty;
      }
      if (typeof preset.typicalP === 'number' && Number.isFinite(preset.typicalP) && preset.typicalP > 0 && preset.typicalP < 1) {
        payload.typical_p = preset.typicalP;
      }
      if (typeof preset.tfsZ === 'number' && Number.isFinite(preset.tfsZ) && preset.tfsZ > 0 && preset.tfsZ < 1) {
        payload.tfs_z = preset.tfsZ;
      }
      if (typeof preset.xtcThreshold === 'number' && Number.isFinite(preset.xtcThreshold) && preset.xtcThreshold > 0) {
        payload.xtc_threshold = preset.xtcThreshold;
      }
      if (typeof preset.xtcProbability === 'number' && Number.isFinite(preset.xtcProbability) && preset.xtcProbability > 0) {
        payload.xtc_probability = preset.xtcProbability;
      }
    }
    if (resolvedSampling.maxTokens !== undefined) {
      payload.max_tokens = resolvedSampling.maxTokens;
    }
    if (seed !== undefined) payload.seed = seed;
    if (typeof preset.frequencyPenalty === 'number' && Number.isFinite(preset.frequencyPenalty) && preset.frequencyPenalty !== 0) {
      payload.frequency_penalty = preset.frequencyPenalty;
    }
    if (typeof preset.presencePenalty === 'number' && Number.isFinite(preset.presencePenalty) && preset.presencePenalty !== 0) {
      payload.presence_penalty = preset.presencePenalty;
    }
    if (stopStrings.length > 0) payload.stop = stopStrings;
    const directExtra = sanitizeAdditionalParamsJson(endpointCfg.additionalParamsJson);
    if (directExtra.ok) {
      for (const [key, val] of Object.entries(directExtra.params)) {
        payload[key] = val;
      }
    }

    const resp = await fetch(url, {
      method: 'POST',
      headers,
      signal: callbacks.signal,
      body: JSON.stringify(payload),
    });

    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new Error(txt || `Endpoint returned HTTP ${resp.status}`);
    }

    if (!enableStreaming) {
      const json = (await resp.json()) as {
        choices?: Array<{
          message?: { content?: string; reasoning_content?: string; reasoning?: string };
          text?: string;
        }>;
        usage?: unknown;
      };
      const reasoning =
        json?.choices?.[0]?.message?.reasoning_content ??
        json?.choices?.[0]?.message?.reasoning ??
        '';
      const content = json?.choices?.[0]?.message?.content ?? json?.choices?.[0]?.text ?? '';
      if (reasoning && requestReasoning) callbacks.onReasoningDelta?.(reasoning);
      if (content) callbacks.onDelta(content);
      const usage = extractGenerationUsage(json.usage, 'openai-direct');
      if (usage) callbacks.onUsage?.(usage);
      return;
    }

    await readSseStream(
      resp,
      callbacks.onDelta,
      'openai-direct',
      requestReasoning ? callbacks.onReasoningDelta : undefined,
      callbacks.onUsage
    );
    return;
  }

  const openAiExtra = sanitizeAdditionalParamsJson(endpointCfg.additionalParamsJson);
  const resp = await fetch('/api/chat/openai', {
    method: 'POST',
    headers: buildProxyHeaders(),
    signal: callbacks.signal,
    body: JSON.stringify({
      baseUrl: endpointCfg.baseUrl,
      model: endpointCfg.model,
      apiKey: resolvedApiKey,
      systemInstruction: assembled.systemInstruction,
      ...(assembled.postHistoryInstructions
        ? { postHistoryInstructions: assembled.postHistoryInstructions }
        : {}),
      messages: assembled.messages,
      maxTokens: resolvedSampling.maxTokens ?? 0,
      temperature: resolvedSampling.temperature,
      topP: resolvedSampling.topP,
      topK: resolvedSampling.topK,
      minP: resolvedSampling.minP,
      repetitionPenalty: resolvedSampling.repetitionPenalty,
      stream: enableStreaming,
      samplerMode: effectiveSamplerMode,
      seed,
      requestReasoning,
      instructPrompt: useInstruct ? assembled.instructPrompt : undefined,
      typicalP: preset.typicalP,
      tfsZ: preset.tfsZ,
      frequencyPenalty: preset.frequencyPenalty,
      presencePenalty: preset.presencePenalty,
      xtcThreshold: preset.xtcThreshold,
      xtcProbability: preset.xtcProbability,
      stopStrings: stopStrings.length > 0 ? stopStrings : undefined,
      ...(openAiExtra.ok && Object.keys(openAiExtra.params).length > 0
        ? { additionalParams: openAiExtra.params }
        : {}),
    }),
  });

  if (!resp.ok) {
    handleProxyUnauthorized(resp);
    const errBody = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
    throw new Error(errBody.error || `Endpoint request failed (${resp.status}).`);
  }

  if (!enableStreaming) {
    const json = (await resp.json()) as { delta?: string; reasoning?: string; error?: string; usage?: unknown };
    if (json.reasoning && requestReasoning) callbacks.onReasoningDelta?.(json.reasoning);
    if (json.delta) callbacks.onDelta(json.delta);
    const usage = extractGenerationUsage(json.usage, 'proxy');
    if (usage) callbacks.onUsage?.(usage);
    if (json.error) throw new Error(json.error);
    return;
  }

  await readSseStream(
    resp,
    callbacks.onDelta,
    'proxy',
    requestReasoning ? callbacks.onReasoningDelta : undefined,
    callbacks.onUsage
  );
}

/**
 * Runs a single background completion (e.g., rolling memory summary or impersonation draft)
 * without polluting chat history. Always forces non-streaming reasoning-off for speed.
 */
export async function runQuietPrompt(params: {
  prompt: string;
  systemInstruction?: string;
  preset: SamplingPreset;
  backend: BackendConfig;
  secrets?: SecretEntry[];
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<string> {
  const { prompt, systemInstruction = '', preset, backend, secrets = [], maxTokens = 400, signal } = params;
  let result = '';
  // Non-Helium Gemini models clamp minimal thinking to 'low', which consumes part of max_output_tokens.
  const effectiveMaxTokens =
    backend.activeBackend === 'gemini' && !supportsGeminiMinimalThinking(backend.geminiModel) && maxTokens > 0
      ? Math.max(maxTokens, 1024)
      : maxTokens;
  const quietPreset: SamplingPreset = {
    ...preset,
    maxTokens: effectiveMaxTokens,
    thinkingLevel: 'minimal',
  };
  const quietBackend: BackendConfig = {
    ...backend,
    enableStreaming: false,
    reasoning: backend.reasoning
      ? { ...backend.reasoning, requestReasoning: false }
      : undefined,
    contextTemplate: backend.contextTemplate
      ? { ...backend.contextTemplate, useInstructFormatting: false }
      : undefined,
  };
  await streamCompletion({
    assembled: {
      systemInstruction,
      messages: [{ role: 'user', content: prompt }],
      sections: [],
      triggeredLore: [],
      totalTokens: Math.ceil((systemInstruction.length + prompt.length) / 4),
    },
    preset: quietPreset,
    backend: quietBackend,
    secrets,
    callbacks: {
      signal,
      onDelta: (chunk) => {
        result += chunk;
      },
    },
  });
  return result.trim();
}

export function normalizeDirectBrowserBaseUrl(rawBaseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawBaseUrl.trim());
  } catch {
    throw new Error('Invalid endpoint URL. Include http:// or https://.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Endpoint URL must use http:// or https://.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials in endpoint URL are not allowed.');
  }
  parsed.hash = '';
  parsed.search = '';
  const pathOnly = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${pathOnly}`;
}

export async function fetchAvailableModelsDetailed(params: {
  baseUrl: string;
  apiKey: string;
  directBrowser: boolean;
}): Promise<{ models: string[]; entries: DiscoveredModelInfo[] }> {
  const { baseUrl, apiKey, directBrowser } = params;
  if (!baseUrl.trim()) throw new Error('Enter a Base URL first.');

  if (directBrowser) {
    const cleanBase = normalizeDirectBrowserBaseUrl(baseUrl);
    const parsed = new URL(cleanBase);
    const p = parsed.pathname.replace(/\/+$/, '');
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;

    const tryDirectJson = async (pathname: string) => {
      const candidate = new URL(cleanBase);
      candidate.pathname = pathname;
      const url = candidate.toString();
      const resp = await fetch(url, { headers });
      if (!resp.ok) return { ok: false as const, status: resp.status, url, json: null as unknown };
      const json = await resp.json().catch(() => null);
      return { ok: true as const, status: resp.status, url, json };
    };

    const primaryPath = resolveOpenAiSubpath(p, 'models', parsed.hostname);
    const primary = await tryDirectJson(primaryPath);
    if (primary.ok && primary.json) {
      const normalized = normalizeDiscoveredModelsPayload(primary.json);
      if (normalized.models.length > 0) return normalized;
    }

    const rootBase = p.endsWith('/v1') ? p.slice(0, -3) : '';
    for (const fallbackPath of [`${rootBase}/api/tags`, `${rootBase}/api/v1/model`]) {
      const fb = await tryDirectJson(fallbackPath).catch(() => null);
      if (fb?.ok && fb.json) {
        const normalized = normalizeDiscoveredModelsPayload(fb.json);
        if (normalized.models.length > 0) return normalized;
      }
    }

    if (!primary.ok) {
      throw new Error(`HTTP ${primary.status} from ${primary.url}`);
    }
    return { models: [], entries: [] };
  }

  const resp = await fetch('/api/models/openai', {
    method: 'POST',
    headers: buildProxyHeaders(),
    body: JSON.stringify({ baseUrl, apiKey }),
  });
  if (!resp.ok) handleProxyUnauthorized(resp);
  const json = await resp.json();
  if (!resp.ok) throw new Error(json.error || `HTTP ${resp.status}`);
  const models: string[] = Array.isArray(json.models) ? json.models : [];
  const entries: DiscoveredModelInfo[] = Array.isArray(json.entries)
    ? json.entries
    : models.map((id) => ({ id }));
  return { models, entries };
}

export async function fetchAvailableModels(params: {
  baseUrl: string;
  apiKey: string;
  directBrowser: boolean;
}): Promise<string[]> {
  const res = await fetchAvailableModelsDetailed(params);
  return res.models;
}

export async function fetchProviderModelCatalog(params: {
  backend: BackendConfig;
  secrets: SecretEntry[];
}): Promise<{ models: string[]; entries: DiscoveredModelInfo[] }> {
  const { backend, secrets } = params;

  if (backend.activeBackend === 'gemini') {
    const overrideApiKey = resolveSecretKey(secrets, backend.geminiSecretId);
    const resp = await fetch('/api/models/gemini', {
      method: 'POST',
      headers: buildProxyHeaders(),
      body: JSON.stringify({
        overrideApiKey: overrideApiKey || undefined,
      }),
    });
    if (!resp.ok) handleProxyUnauthorized(resp);
    const json = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
    if (!resp.ok) throw new Error(json.error || `Failed to list Gemini models (${resp.status}).`);
    const models: string[] = Array.isArray(json.models) ? json.models : [];
    const entries: DiscoveredModelInfo[] = Array.isArray(json.entries)
      ? json.entries
      : models.map((id) => ({ id }));
    saveCachedModelCatalog('gemini', undefined, entries);
    return { models, entries };
  }

  if (backend.activeBackend === 'anthropic') {
    const cfg = backend.anthropic ?? DEFAULT_BACKEND_CONFIG.anthropic!;
    const resolvedApiKey = resolveSecretKey(secrets, cfg.secretId, cfg.apiKey);
    if (!resolvedApiKey) {
      throw new Error('Add or select an Anthropic API key in Secrets Vault first.');
    }
    const baseUrl = cfg.baseUrl || 'https://api.anthropic.com';
    const resp = await fetch('/api/models/anthropic', {
      method: 'POST',
      headers: buildProxyHeaders(),
      body: JSON.stringify({ baseUrl, apiKey: resolvedApiKey }),
    });
    if (!resp.ok) handleProxyUnauthorized(resp);
    const json = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
    if (!resp.ok) throw new Error(json.error || `Failed to list Anthropic models (${resp.status}).`);
    const models: string[] = Array.isArray(json.models) ? json.models : [];
    const entries: DiscoveredModelInfo[] = Array.isArray(json.entries)
      ? json.entries
      : models.map((id) => ({ id }));
    saveCachedModelCatalog('anthropic', baseUrl, entries);
    return { models, entries };
  }

  const isLlama = backend.activeBackend === 'llamacpp';
  const cfg = isLlama ? backend.llamaCpp : backend.openaiCompat;
  const resolvedApiKey = resolveSecretKey(secrets, cfg.secretId, cfg.apiKey);
  const res = await fetchAvailableModelsDetailed({
    baseUrl: cfg.baseUrl,
    apiKey: resolvedApiKey,
    directBrowser: cfg.directBrowser,
  });
  saveCachedModelCatalog(isLlama ? 'llamacpp' : 'openai', cfg.baseUrl, res.entries);
  return res;
}

export async function testBackendConnection(params: {
  backend: BackendConfig;
  secrets: SecretEntry[];
}): Promise<{ ok: boolean; message: string; models?: string[]; entries?: DiscoveredModelInfo[] }> {
  const { backend, secrets } = params;

  if (backend.activeBackend === 'gemini') {
    const overrideApiKey = resolveSecretKey(secrets, backend.geminiSecretId);
    const [probeResp, catalogRes] = await Promise.all([
      fetch('/api/test/gemini', {
        method: 'POST',
        headers: buildProxyHeaders(),
        body: JSON.stringify({
          model: backend.geminiModel,
          overrideApiKey: overrideApiKey || undefined,
        }),
      }),
      fetchProviderModelCatalog({ backend, secrets }).catch(() => null),
    ]);
    if (!probeResp.ok) handleProxyUnauthorized(probeResp);
    const json = await probeResp.json().catch(() => ({ error: `HTTP ${probeResp.status}` }));
    if (!probeResp.ok || !json.ok) {
      throw new Error(json.error || `Gemini check failed (${probeResp.status}).`);
    }
    const modelCount = catalogRes?.models.length ?? 0;
    return {
      ok: true,
      ...(catalogRes ? { models: catalogRes.models, entries: catalogRes.entries } : {}),
      message:
        modelCount > 0
          ? `Connected to Google AI Studio (${json.model ?? backend.geminiModel}) · ${modelCount} live models.`
          : `Connected to Google AI Studio (${json.model ?? backend.geminiModel}).`,
    };
  }

  if (backend.activeBackend === 'anthropic') {
    const cfg = backend.anthropic ?? DEFAULT_BACKEND_CONFIG.anthropic!;
    const resolvedApiKey = resolveSecretKey(secrets, cfg.secretId, cfg.apiKey);
    if (!resolvedApiKey) {
      throw new Error('Add or select an Anthropic API key in Secrets Vault first.');
    }
    const [probeResp, catalogRes] = await Promise.all([
      fetch('/api/test/anthropic', {
        method: 'POST',
        headers: buildProxyHeaders(),
        body: JSON.stringify({
          baseUrl: cfg.baseUrl || 'https://api.anthropic.com',
          model: cfg.model || 'claude-sonnet-5-6',
          apiKey: resolvedApiKey,
        }),
      }),
      fetchProviderModelCatalog({ backend, secrets }).catch(() => null),
    ]);
    if (!probeResp.ok) handleProxyUnauthorized(probeResp);
    const json = await probeResp.json().catch(() => ({ error: `HTTP ${probeResp.status}` }));
    if (!probeResp.ok || !json.ok) {
      throw new Error(json.error || `Anthropic check failed (${probeResp.status}).`);
    }
    const modelCount = catalogRes?.models.length ?? 0;
    return {
      ok: true,
      ...(catalogRes ? { models: catalogRes.models, entries: catalogRes.entries } : {}),
      message:
        modelCount > 0
          ? `Connected to Anthropic (${json.model ?? cfg.model}) · ${modelCount} live models.`
          : `Connected to Anthropic (${json.model ?? cfg.model}).`,
    };
  }

  const res = await fetchProviderModelCatalog({ backend, secrets });

  return {
    ok: true,
    models: res.models,
    entries: res.entries,
    message:
      res.models.length > 0
        ? `Connected · ${res.models.length} model${res.models.length === 1 ? '' : 's'} reachable.`
        : 'Connected cleanly (endpoint returned 0 listed models).',
  };
}

