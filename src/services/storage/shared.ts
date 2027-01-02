import type { SamplingPreset } from '../../types/sable';
import {
  isGeminiNoSamplingOverride,
  resolveSamplerMode,
  sanitizeAdditionalParamsJson,
  getSupportedGeminiThinkingLevels,
  supportsGeminiMinimalThinking,
} from '../../core/providerUtils';
import { sanitizeHeaderValue } from '../../core/coreUtils';

export function getSupportedGeminiDepths(
  model: string
): Array<'minimal' | 'low' | 'medium' | 'high' | 'xhigh'> {
  return getSupportedGeminiThinkingLevels(model);
}

// Mirrors backend capability classification: Interactions API deprecates
// temperature/top_p overrides on Helium and Gemini 4 models.
export const GEMINI_NO_SAMPLING_OVERRIDE_MODELS = new Set([
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-carbon',
]);

export function isGeminiSamplingOverrideUnsupported(model: string): boolean {
  return isGeminiNoSamplingOverride(model);
}

export const DEFAULT_SAMPLING_VALUES = {
  temperature: 0.7,
  topP: 0.9,
  topK: 40,
  minP: 0.05,
  repetitionPenalty: 1.08,
} as const;

export function resolveSamplingParams(preset: SamplingPreset): {
  contextTokenBudget: number | undefined;
  maxTokens: number | undefined;
  temperature: number;
  topP: number;
  topK: number;
  minP: number;
  repetitionPenalty: number;
} {
  return {
    contextTokenBudget:
      preset.contextTokenBudget > 0 ? preset.contextTokenBudget : undefined,
    maxTokens: preset.maxTokens > 0 ? preset.maxTokens : undefined,
    temperature:
      typeof preset.temperature === 'number' && Number.isFinite(preset.temperature) && preset.temperature >= 0
        ? preset.temperature
        : DEFAULT_SAMPLING_VALUES.temperature,
    topP:
      typeof preset.topP === 'number' && Number.isFinite(preset.topP) && preset.topP >= 0
        ? preset.topP
        : DEFAULT_SAMPLING_VALUES.topP,
    topK:
      typeof preset.topK === 'number' && Number.isFinite(preset.topK) && preset.topK > 0
        ? preset.topK
        : DEFAULT_SAMPLING_VALUES.topK,
    minP:
      typeof preset.minP === 'number' && Number.isFinite(preset.minP) && preset.minP >= 0
        ? preset.minP
        : DEFAULT_SAMPLING_VALUES.minP,
    repetitionPenalty:
      typeof preset.repetitionPenalty === 'number' &&
      Number.isFinite(preset.repetitionPenalty) &&
      preset.repetitionPenalty > 0
        ? preset.repetitionPenalty
        : DEFAULT_SAMPLING_VALUES.repetitionPenalty,
  };
}

let inMemoryAccessToken = '';
let storageErrorHandler: ((message: string) => void) | null = null;

export function setAccessToken(token: string): void {
  inMemoryAccessToken = sanitizeHeaderValue(token);
}

export function getAccessToken(): string {
  return inMemoryAccessToken;
}

export function setStorageErrorHandler(handler: ((message: string) => void) | null): void {
  storageErrorHandler = handler;
}

export function notifyStorageError(message: string): void {
  storageErrorHandler?.(message);
}

export function buildProxyHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const safeToken = sanitizeHeaderValue(inMemoryAccessToken);
  if (safeToken) {
    headers['x-stable-token'] = safeToken;
  }
  return headers;
}

export function handleProxyUnauthorized(resp: Response): void {
  if (
    resp.status === 401 &&
    resp.headers.get('x-stable-auth-required') === '1' &&
    typeof window !== 'undefined'
  ) {
    window.dispatchEvent(new CustomEvent('stable:auth-required'));
  }
}

export function maskSecretValue(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '••••';
  if (trimmed.length <= 6) {
    return `••${trimmed.slice(-2)}`;
  }
  if (trimmed.length < 12) {
    return `••••${trimmed.slice(-3)}`;
  }
  const prefix = trimmed.startsWith('sk-') || trimmed.startsWith('AIza') ? trimmed.slice(0, 4) : '';
  const suffix = trimmed.slice(-4);
  return `${prefix}••••${suffix}`;
}

