import type { BackendConfig, BackendKind, SamplerMode } from '../types/stable';

export const GEMINI_MODEL_ID_RE = /^gemini-[a-z0-9._-]{1,80}$/i;

export const DEPRECATED_GEMINI_MODEL_PATTERNS = [
  /^gemini-1\./i,
  /^gemini-2\.0/i,
  /^gemini-pro(?:-vision)?$/i,
  /^gemini-1\.5/i,
];

export type ThinkingDepth = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

export interface DiscoveredModelInfo {
  id: string;
  label?: string;
  group?: string;
  contextLength?: number;
  deprecated?: boolean;
  retired?: boolean;
  thinkingSupported?: boolean;
  supportedThinkingLevels?: ThinkingDepth[];
  recommendedReplacement?: string;
}

export interface ProviderPreset {
  id: string;
  label: string;
  subtitle: string;
  group: 'cloud' | 'local' | 'other';
  backend: BackendKind;
  baseUrl?: string;
  directBrowser?: boolean;
  placeholderModel?: string;
  publicModelCatalog?: boolean;
  recommendedModels?: ReadonlyArray<DiscoveredModelInfo>;
}

export const GEMINI_QUICK_MODELS = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', short: '3.5 Lite', contextLength: 1_048_576 },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', short: '3.6 Flash', contextLength: 1_048_576 },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', short: '3.8 Flash', contextLength: 1_048_576 },
  { id: 'gemini-helium', label: 'Gemini Helium', short: 'Helium', contextLength: 1_048_576 },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', short: '4 Hydrogen', contextLength: 1_048_576 },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', short: '4 Neon', contextLength: 1_048_576 },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', short: '4 Carbon', contextLength: 1_048_576 },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite', short: '3.1 Lite', contextLength: 1_048_576 },
] as const;

export const ANTHROPIC_QUICK_MODELS = [
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', contextLength: 1_000_000, thinkingSupported: true },
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', contextLength: 1_000_000, thinkingSupported: true },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', contextLength: 1_000_000, thinkingSupported: true },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', contextLength: 1_000_000, thinkingSupported: true },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', contextLength: 200_000, thinkingSupported: true },
  { id: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5', contextLength: 200_000, thinkingSupported: true },
] as const;

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    subtitle: 'One API key for hundreds of models with live public catalog sync.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    directBrowser: false,
    placeholderModel: 'anthropic/claude-sonnet-5-6',
    publicModelCatalog: true,
    recommendedModels: [
      { id: 'anthropic/claude-sonnet-5-6', label: 'Claude Sonnet 5.6 (OpenRouter)' },
      { id: 'openai/gpt-6.2-sol', label: 'GPT-6.2 Sol (OpenRouter)' },
      { id: 'google/gemini-3.8-flash', label: 'Gemini 3.8 Flash (OpenRouter)' },
      { id: 'deepseek/deepseek-flash', label: 'DeepSeek Flash (OpenRouter)' },
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    subtitle: 'Official OpenAI API (GPT-6 Astra / Sol / Terra / Luna & live /v1/models sync).',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    directBrowser: false,
    placeholderModel: 'gpt-6-luna',
    recommendedModels: [
      { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol (Workhorse)' },
      { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra (Flagship)' },
      { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra (Fast Multimodal)' },
      { id: 'gpt-6-luna', label: 'GPT-6 Luna (High Speed / Low Cost)' },
    ],
  },
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    subtitle: 'Native Anthropic Messages API with extended thinking, prompt caching & live /v1/models.',
    group: 'cloud',
    backend: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    directBrowser: false,
    placeholderModel: 'claude-sonnet-5-6',
    recommendedModels: ANTHROPIC_QUICK_MODELS.map((m) => ({
      id: m.id,
      label: m.label,
      contextLength: m.contextLength,
      thinkingSupported: m.thinkingSupported,
    })),
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    subtitle: 'DeepSeek V4 Pro & Flash reasoning models directly from DeepSeek.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    directBrowser: false,
    placeholderModel: 'deepseek-flash',
    recommendedModels: [
      { id: 'deepseek-flash', label: 'DeepSeek-V4.1-Flash', contextLength: 1_000_000 },
      { id: 'deepseek-v4-pro', label: 'DeepSeek-V4-Pro', contextLength: 1_000_000 },
      { id: 'deepseek-chat', label: 'DeepSeek Chat (alias)' },
      { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner (alias)' },
    ],
  },
  {
    id: 'groq',
    label: 'Groq',
    subtitle: 'Ultra-fast LPU inference for GPT-OSS, Qwen, and Llama models.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    directBrowser: false,
    placeholderModel: 'openai/gpt-oss-120b',
    recommendedModels: [
      { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B (Groq LPU)' },
      { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (Groq LPU)' },
      { id: 'qwen3.8-27b', label: 'Qwen 3.8 27B' },
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B Versatile' },
    ],
  },
  {
    id: 'xai',
    label: 'xAI (Grok)',
    subtitle: 'Grok 4.7, 4.3 & 4.20 reasoning/high-context models directly from xAI.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    directBrowser: false,
    placeholderModel: 'grok-4.7',
    recommendedModels: [
      { id: 'grok-4.7', label: 'Grok 4.7 (Flagship)', contextLength: 500_000 },
      { id: 'grok-4.3', label: 'Grok 4.3 (1M Reasoning)', contextLength: 1_000_000 },
      { id: 'grok-4.20-reasoning', label: 'Grok 4.20 Reasoning', contextLength: 2_000_000 },
      { id: 'grok-4.20-non-reasoning', label: 'Grok 4.20 Fast', contextLength: 2_000_000 },
      { id: 'grok-4.1-fast', label: 'Grok 4.1 Fast', contextLength: 2_000_000 },
    ],
  },
  {
    id: 'mistral',
    label: 'Mistral',
    subtitle: 'Mistral Large 4, Mistral 5 Flash/Nano, Small 4, and Ministral models.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    directBrowser: false,
    placeholderModel: 'mistral-large-latest',
    recommendedModels: [
      { id: 'mistral-large-latest', label: 'Mistral Large (Latest Alias)', contextLength: 1_000_000 },
      { id: 'mistral-small-latest', label: 'Mistral Small (Latest Alias)' },
      { id: 'ministral-8b-latest', label: 'Ministral 8B (Latest Alias)' },
    ],
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    subtitle: 'Wafer-scale high-speed inference for Qwen and open-weight models.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.cerebras.ai/v1',
    directBrowser: false,
    placeholderModel: 'qwen-3.8-27b',
    recommendedModels: [{ id: 'qwen-3.8-27b', label: 'Qwen 3.8 27B (Cerebras)' }],
  },
  {
    id: 'together',
    label: 'Together AI',
    subtitle: 'Hosted open-weight models and fine-tunes with live array discovery.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.together.xyz/v1',
    directBrowser: false,
    placeholderModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
  },
  {
    id: 'fireworks',
    label: 'Fireworks AI',
    subtitle: 'Low-latency serverless open-weight inference.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    directBrowser: false,
    placeholderModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
  },
  {
    id: 'featherless',
    label: 'Featherless AI',
    subtitle: 'Broad serverless catalog of community & creative open-weight models.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.featherless.ai/v1',
    directBrowser: false,
    placeholderModel: 'meta-llama/Llama-3.3-70B-Instruct',
  },
  {
    id: 'chutes',
    label: 'Chutes AI',
    subtitle: 'Decentralized serverless inference for frontier open-weight models.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://llm.chutes.ai/v1',
    directBrowser: false,
    placeholderModel: 'deepseek-ai/DeepSeek-V3',
  },
  {
    id: 'venice',
    label: 'Venice AI',
    subtitle: 'Privacy-preserving open-weight chat, reasoning, and uncensored models.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.venice.ai/api/v1',
    directBrowser: false,
    placeholderModel: 'venice-uncensored',
  },
  {
    id: 'nanogpt',
    label: 'NanoGPT',
    subtitle: 'Multi-provider gateway with OpenAI-compatible model sync.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://nano-gpt.com/api/v1',
    directBrowser: false,
    placeholderModel: 'chatgpt-4o-latest',
  },
  {
    id: 'huggingface',
    label: 'Hugging Face Router',
    subtitle: 'Unified Hugging Face Inference Providers router (/v1).',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://router.huggingface.co/v1',
    directBrowser: false,
    placeholderModel: 'Qwen/Qwen3-32B:fastest',
  },
  {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    subtitle: 'Hosted NVIDIA NIM inference catalog.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    directBrowser: false,
    placeholderModel: 'meta/llama-3.3-70b-instruct',
  },
  {
    id: 'cohere',
    label: 'Cohere',
    subtitle: 'Command A & Command R models via Cohere OpenAI Compatibility API.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    directBrowser: false,
    placeholderModel: 'command-a-03-2025',
    recommendedModels: [
      { id: 'command-a-03-2025', label: 'Command A' },
      { id: 'command-r-plus-08-2024', label: 'Command R+' },
    ],
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    subtitle: 'Web-grounded Sonar chat and reasoning models.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.perplexity.ai',
    directBrowser: false,
    placeholderModel: 'sonar-pro',
    recommendedModels: [
      { id: 'sonar-pro', label: 'Sonar Pro (Web Search)' },
      { id: 'sonar', label: 'Sonar (Fast Web Search)' },
      { id: 'sonar-reasoning-pro', label: 'Sonar Reasoning Pro' },
      { id: 'sonar-deep-research', label: 'Sonar Deep Research' },
    ],
  },
  {
    id: 'moonshot',
    label: 'Moonshot (Kimi)',
    subtitle: 'Kimi K2 series models via Moonshot Global OpenAI API.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.moonshot.ai/v1',
    directBrowser: false,
    placeholderModel: 'kimi-k2-0905-preview',
  },
  {
    id: 'zai',
    label: 'Z.ai / Zhipu (GLM)',
    subtitle: 'GLM series models via Z.ai OpenAI-compatible PaaS v4 endpoint.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    directBrowser: false,
    placeholderModel: 'glm-4.5',
  },
  {
    id: 'siliconflow',
    label: 'SiliconFlow',
    subtitle: 'Hosted Qwen, DeepSeek, and GLM open-weight inference.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.siliconflow.com/v1',
    directBrowser: false,
    placeholderModel: 'deepseek-ai/DeepSeek-V3',
  },
  {
    id: 'novita',
    label: 'Novita AI',
    subtitle: 'Serverless open-weight inference via Novita v3 OpenAI endpoint.',
    group: 'cloud',
    backend: 'openai',
    baseUrl: 'https://api.novita.ai/v3/openai',
    directBrowser: false,
    placeholderModel: 'deepseek/deepseek-v3-turbo',
  },
  {
    id: 'llamacpp',
    label: 'llama.cpp Server',
    subtitle: 'Local llama.cpp HTTP server (default 127.0.0.1:9931; older builds 8080).',
    group: 'local',
    backend: 'llamacpp',
    baseUrl: 'http://127.0.0.1:9931',
    directBrowser: true,
    placeholderModel: 'local-model',
  },
  {
    id: 'ollama',
    label: 'Ollama',
    subtitle: 'Local Ollama endpoint with automatic /v1/models and /api/tags detection.',
    group: 'local',
    backend: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    directBrowser: true,
    placeholderModel: 'llama3.2',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    subtitle: 'Local LM Studio server (default 127.0.0.1:1234).',
    group: 'local',
    backend: 'openai',
    baseUrl: 'http://127.0.0.1:1234/v1',
    directBrowser: true,
    placeholderModel: 'local-model',
  },
  {
    id: 'koboldcpp',
    label: 'KoboldCpp',
    subtitle: 'Local KoboldCpp server (127.0.0.1:5001) with native model probe.',
    group: 'local',
    backend: 'openai',
    baseUrl: 'http://127.0.0.1:5001/v1',
    directBrowser: true,
    placeholderModel: 'koboldcpp',
  },
  {
    id: 'vllm',
    label: 'vLLM',
    subtitle: 'Local or remote vLLM OpenAI-compatible server (127.0.0.1:8000).',
    group: 'local',
    backend: 'openai',
    baseUrl: 'http://127.0.0.1:8000/v1',
    directBrowser: true,
    placeholderModel: 'local-model',
  },
  {
    id: 'tabbyapi',
    label: 'TabbyAPI (ExLlama)',
    subtitle: 'Local TabbyAPI EXL2/EXL3 backend (127.0.0.1:5000).',
    group: 'local',
    backend: 'openai',
    baseUrl: 'http://127.0.0.1:5000/v1',
    directBrowser: true,
    placeholderModel: 'local-model',
  },
  {
    id: 'oobabooga',
    label: 'Text Gen WebUI',
    subtitle: 'Local Text Generation WebUI OpenAI extension (127.0.0.1:5000).',
    group: 'local',
    backend: 'openai',
    baseUrl: 'http://127.0.0.1:5000/v1',
    directBrowser: true,
    placeholderModel: 'local-model',
  },
  {
    id: 'gemini',
    label: 'Google AI Studio',
    subtitle: 'Managed Google AI Studio route with live /v1beta/models sync.',
    group: 'other',
    backend: 'gemini',
    recommendedModels: GEMINI_QUICK_MODELS.map((m) => ({
      id: m.id,
      label: m.label,
      contextLength: m.contextLength,
    })),
  },
  {
    id: 'openai-custom',
    label: 'Custom (OpenAI-compatible)',
    subtitle: 'Any OpenAI-compatible endpoint, router, or self-hosted proxy.',
    group: 'other',
    backend: 'openai',
    placeholderModel: 'model-id',
  },
];

export function normalizeProviderUrl(url?: string): string {
  return (url ?? '').trim().replace(/\/+$/, '').toLowerCase();
}

export function getMatchedProviderPreset(config: BackendConfig): ProviderPreset {
  if (config.activeBackend === 'gemini') {
    return PROVIDER_PRESETS.find((p) => p.id === 'gemini')!;
  }
  if (config.activeBackend === 'anthropic') {
    return PROVIDER_PRESETS.find((p) => p.id === 'anthropic')!;
  }
  if (config.activeBackend === 'llamacpp') {
    return PROVIDER_PRESETS.find((p) => p.id === 'llamacpp')!;
  }
  const normalized = normalizeProviderUrl(config.openaiCompat.baseUrl);
  const exact = PROVIDER_PRESETS.find(
    (p) => p.backend === 'openai' && p.baseUrl && normalizeProviderUrl(p.baseUrl) === normalized
  );
  return exact ?? PROVIDER_PRESETS.find((p) => p.id === 'openai-custom')!;
}

/**
 * Resolves OpenAI-compatible sub-paths (/models, /chat/completions, /completions, audio routes)
 * cleanly across standard `/v1`, root hosts (Perplexity `/chat/completions`), and alternate
 * versioned prefixes like `/api/paas/v4` (Z.ai) or `/v3/openai` (Novita).
 */
export function resolveOpenAiSubpath(
  cleanPath: string,
  suffix:
    | 'models'
    | 'chat/completions'
    | 'completions'
    | 'audio/speech'
    | 'audio/transcriptions'
    | 'embeddings',
  hostname = ''
): string {
  const host = hostname.toLowerCase();
  if (suffix === 'chat/completions' && host === 'api.perplexity.ai' && !cleanPath) {
    return '/chat/completions';
  }
  if (/\/(?:v\d+(?:\.\d+)?(?:\/openai)?|openai)$/i.test(cleanPath)) {
    return `${cleanPath}/${suffix}`;
  }
  return `${cleanPath}/v1/${suffix}`;
}

export function isDeprecatedGeminiModel(model: string): boolean {
  const clean = model.trim();
  return DEPRECATED_GEMINI_MODEL_PATTERNS.some((re) => re.test(clean));
}

export function isValidGeminiModelId(model: string): boolean {
  const clean = model.trim();
  if (!clean) return false;
  if (!GEMINI_MODEL_ID_RE.test(clean)) return false;
  return !isDeprecatedGeminiModel(clean);
}

export function isGeminiNoSamplingOverride(model: string): boolean {
  const clean = model.trim().toLowerCase();
  return (
    clean === 'gemini-helium' ||
    clean.startsWith('gemini-helium-') ||
    clean.startsWith('gemini-4-')
  );
}

export function supportsGeminiMinimalThinking(model: string): boolean {
  const clean = model.trim().toLowerCase();
  return (
    clean === 'gemini-helium' ||
    clean.startsWith('gemini-helium-') ||
    clean === 'gemini-3.5-flash-lite' ||
    clean.startsWith('gemini-3.5-flash-lite-')
  );
}

export function isGeminiXhighModel(model: string): boolean {
  const clean = model.trim().toLowerCase();
  return (
    clean === 'gemini-helium' ||
    clean.startsWith('gemini-helium-') ||
    clean === 'gemini-4-neon' ||
    clean.startsWith('gemini-4-neon-') ||
    clean === 'gemini-4-hydrogen' ||
    clean.startsWith('gemini-4-hydrogen-')
  );
}

const ALL_THINKING_DEPTHS: readonly ThinkingDepth[] = ['minimal', 'low', 'medium', 'high', 'xhigh'];

export function normalizeThinkingDepthList(raw: unknown): ThinkingDepth[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ThinkingDepth[] = [];
  for (const item of raw) {
    const val = typeof item === 'string' ? item.trim().toLowerCase() : '';
    if (
      (val === 'minimal' || val === 'low' || val === 'medium' || val === 'high' || val === 'xhigh') &&
      !out.includes(val)
    ) {
      out.push(val);
    }
  }
  return out.length > 0 ? out : undefined;
}

export function getSupportedGeminiThinkingLevels(model: string): ThinkingDepth[] {
  const levels: ThinkingDepth[] = [];
  if (supportsGeminiMinimalThinking(model)) levels.push('minimal');
  levels.push('low', 'medium', 'high');
  if (isGeminiXhighModel(model)) levels.push('xhigh');
  return levels;
}

export function getSupportedThinkingLevelsForModel(
  backend: BackendKind,
  modelId: string,
  discovered?: ReadonlyArray<DiscoveredModelInfo>
): ThinkingDepth[] {
  const clean = modelId.trim().toLowerCase();
  const match = discovered?.find((m) => m.id.toLowerCase() === clean);
  if (match?.supportedThinkingLevels && match.supportedThinkingLevels.length > 0) {
    return [...match.supportedThinkingLevels];
  }
  if (backend === 'gemini') {
    return getSupportedGeminiThinkingLevels(modelId);
  }
  return [...ALL_THINKING_DEPTHS];
}

export interface ModelLifecycleNotice {
  status: 'active' | 'deprecated' | 'retired';
  reason?: string;
  replacement?: string;
}

export function inspectModelLifecycle(
  backend: BackendKind,
  modelId: string,
  discovered?: ReadonlyArray<DiscoveredModelInfo>
): ModelLifecycleNotice {
  const clean = modelId.trim();
  if (!clean) return { status: 'active' };
  const lower = clean.toLowerCase();

  const match = discovered?.find((m) => m.id.toLowerCase() === lower);
  if (match?.retired) {
    return {
      status: 'retired',
      reason: 'Marked retired by the live provider catalog.',
      replacement: match.recommendedReplacement,
    };
  }
  if (match?.deprecated) {
    return {
      status: 'deprecated',
      reason: 'Marked deprecated by the live provider catalog.',
      replacement: match.recommendedReplacement,
    };
  }

  if (backend === 'gemini') {
    if (isDeprecatedGeminiModel(clean)) {
      return {
        status: 'retired',
        reason: 'Deprecated Gemini 1.x / 2.0 / legacy alias is shut down.',
        replacement: 'gemini-3.8-flash',
      };
    }
    if (lower === 'gemini-4-argon') {
      return {
        status: 'deprecated',
        reason: 'gemini-4-argon is deprecated and auto-rerouted by Google.',
        replacement: 'gemini-4-carbon',
      };
    }
    if (/^gemini-2\.5(?:-|$)/.test(lower)) {
      return {
        status: 'deprecated',
        reason: 'Gemini 2.5 models are phased out / auto-rerouted toward Gemini 3.8.',
        replacement: 'gemini-3.8-flash',
      };
    }
    return { status: 'active' };
  }

  if (backend === 'anthropic') {
    if (/^claude-3(?:[.-]|$)/.test(lower) || /^claude-(?:sonnet|opus)-4-20250514$/.test(lower)) {
      return {
        status: 'deprecated',
        reason: 'Legacy Claude snapshot is phased out or approaching retirement.',
        replacement: lower.includes('opus')
          ? 'claude-opus-5-6'
          : lower.includes('haiku')
            ? 'claude-haiku-5-5'
            : 'claude-sonnet-5-6',
      };
    }
    return { status: 'active' };
  }

  if (backend === 'openai') {
    if (/^(?:gpt-3\.5|gpt-4(?!\.1|o)|o1(?:-|$)|o3(?:-|$)|o4-mini(?:-|$)|gpt-5(?:-|$))/.test(lower)) {
      return {
        status: 'retired',
        reason: 'Shut down by OpenAI in late 2026.',
        replacement: lower.includes('mini') || lower.includes('nano') ? 'gpt-6-luna' : 'gpt-6.2-sol',
      };
    }
    if (/^(?:gpt-4\.1|gpt-4o)(?:-|$)/.test(lower)) {
      return {
        status: 'deprecated',
        reason: 'Scheduled for OpenAI legacy retirement in Jan 2027.',
        replacement: lower.includes('mini') || lower.includes('nano') ? 'gpt-6-luna' : 'gpt-6.2-sol',
      };
    }
  }

  return { status: 'active' };
}

/**
 * Normalizes upstream /models JSON payloads from OpenAI ({ data: [...] }),
 * Together AI (bare [...]), Gemini ({ models: [{ name: "models/..." }] }),
 * Ollama ({ models: [{ name }] }), or KoboldCpp ({ result: "..." }).
 */
export function normalizeDiscoveredModelsPayload(payload: unknown): {
  models: string[];
  entries: DiscoveredModelInfo[];
} {
  if (!payload || typeof payload !== 'object') {
    return { models: [], entries: [] };
  }

  const seen = new Set<string>();
  const entries: DiscoveredModelInfo[] = [];

  const pushEntry = (entry: DiscoveredModelInfo) => {
    const cleanId = entry.id.trim();
    if (!cleanId || seen.has(cleanId)) return;
    seen.add(cleanId);
    entries.push({ ...entry, id: cleanId });
  };

  const rec = payload as Record<string, unknown>;
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray(rec.data)
      ? rec.data
      : Array.isArray(rec.models)
        ? rec.models
        : [];

  for (const rawItem of list) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;

    // Gemini /v1beta/models format: { name: "models/gemini-...", supportedGenerationMethods: [...] }
    if (typeof item.name === 'string' && !item.id && Array.isArray(item.supportedGenerationMethods)) {
      const methods = item.supportedGenerationMethods.filter(
        (m): m is string => typeof m === 'string'
      );
      if (methods.length > 0 && !methods.includes('generateContent')) {
        continue;
      }
      const cleanGeminiId =
        typeof item.baseModelId === 'string' && item.baseModelId.trim()
          ? item.baseModelId.trim()
          : item.name.replace(/^models\//i, '').trim();
      if (!cleanGeminiId) continue;
      const desc = typeof item.description === 'string' ? item.description.toLowerCase() : '';
      const deprecated = Boolean(
        item.deprecationTime || item.deprecated || desc.includes('deprecated')
      );
      const liveGeminiDepths = normalizeThinkingDepthList(
        item.supportedThinkingLevels ??
          item.supported_thinking_levels ??
          item.thinkingLevels ??
          item.thinking_levels
      );
      pushEntry({
        id: cleanGeminiId,
        label:
          typeof item.displayName === 'string' && item.displayName.trim()
            ? item.displayName.trim()
            : undefined,
        contextLength:
          typeof item.inputTokenLimit === 'number' && Number.isFinite(item.inputTokenLimit)
            ? item.inputTokenLimit
            : undefined,
        ...(deprecated ? { deprecated: true } : {}),
        ...(item.thinking === true ? { thinkingSupported: true } : {}),
        ...(liveGeminiDepths ? { supportedThinkingLevels: liveGeminiDepths } : {}),
      });
      continue;
    }

    // Ollama /api/tags format: { name: "llama3.2:latest", details?: { ... } }
    if (typeof item.name === 'string' && !item.id) {
      const cleanName = item.name.trim();
      if (!cleanName) continue;
      const details =
        item.details && typeof item.details === 'object'
          ? (item.details as Record<string, unknown>)
          : null;
      const paramSize =
        details && typeof details.parameter_size === 'string' ? details.parameter_size : '';
      pushEntry({
        id: cleanName,
        label: paramSize ? `${cleanName} · ${paramSize}` : undefined,
      });
      continue;
    }

    // Standard OpenAI / OpenRouter / Anthropic / Together format
    const rawId = typeof item.id === 'string' ? item.id.trim() : '';
    if (!rawId) continue;

    const rawLabel =
      typeof item.display_name === 'string' && item.display_name.trim()
        ? item.display_name.trim()
        : typeof item.name === 'string' && item.name.trim() && item.name.trim() !== rawId
          ? item.name.trim()
          : undefined;

    const contextLength =
      typeof item.context_length === 'number' && Number.isFinite(item.context_length)
        ? item.context_length
        : typeof item.context_window === 'number' && Number.isFinite(item.context_window)
          ? item.context_window
          : typeof item.max_model_len === 'number' && Number.isFinite(item.max_model_len)
            ? item.max_model_len
            : undefined;

    const lifecycle = typeof item.lifecycle === 'string' ? item.lifecycle.toLowerCase() : '';
    const retired = lifecycle === 'retired' || item.active === false;
    const deprecated =
      lifecycle === 'deprecated' ||
      Boolean(item.deprecated) ||
      Boolean(item.deprecation_date) ||
      Boolean(item.expiration_date);

    const caps =
      item.capabilities && typeof item.capabilities === 'object'
        ? (item.capabilities as Record<string, unknown>)
        : null;
    const thinkingCap =
      caps?.thinking && typeof caps.thinking === 'object'
        ? (caps.thinking as Record<string, unknown>)
        : null;
    const supportedParams = Array.isArray(item.supported_parameters)
      ? item.supported_parameters
      : [];
    const thinkingSupported =
      thinkingCap?.supported === true ||
      supportedParams.includes('reasoning') ||
      supportedParams.includes('include_reasoning');

    pushEntry({
      id: rawId,
      ...(rawLabel ? { label: rawLabel } : {}),
      ...(contextLength ? { contextLength } : {}),
      ...(deprecated ? { deprecated: true } : {}),
      ...(retired ? { retired: true } : {}),
      ...(thinkingSupported ? { thinkingSupported: true } : {}),
    });
  }

  // KoboldCpp native /api/v1/model fallback: { result: "model-name" }
  if (entries.length === 0 && typeof rec.result === 'string' && rec.result.trim()) {
    pushEntry({ id: rec.result.trim() });
  }

  return {
    models: entries.map((e) => e.id),
    entries,
  };
}

const STRICT_OPENAI_HOSTS = new Set([
  'api.openai.com',
  'api.anthropic.com',
  'api.groq.com',
  'api.x.ai',
  'api.deepseek.com',
  'api.mistral.ai',
  'api.perplexity.ai',
  'api.cohere.ai',
  'api.cerebras.ai',
  'api.moonshot.ai',
  'api.moonshot.cn',
  'api.z.ai',
  'generativelanguage.googleapis.com',
]);

export function resolveSamplerMode(
  baseUrl: string,
  explicitMode?: SamplerMode
): 'extended' | 'strict-openai' {
  if (explicitMode === 'extended') return 'extended';
  if (explicitMode === 'strict-openai') return 'strict-openai';
  try {
    const host = new URL(baseUrl.trim()).hostname.toLowerCase();
    if (STRICT_OPENAI_HOSTS.has(host)) return 'strict-openai';
  } catch {
    return 'extended';
  }
  return 'extended';
}

export function isLocalHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:') return false;
    const h = parsed.hostname.toLowerCase();
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '::1' ||
      h === '[::1]' ||
      h.endsWith('.local') ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    );
  } catch {
    return false;
  }
}

export const MAX_ADDITIONAL_PARAMS_CHARS = 16_000;
export const MAX_ADDITIONAL_PARAMS_DEPTH = 6;

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const RESERVED_PROVIDER_PARAM_KEYS = new Set([
  'model',
  'messages',
  'input',
  'contents',
  'prompt',
  'system',
  'systeminstruction',
  'system_instruction',
  'apikey',
  'api_key',
  'overrideapikey',
  'baseurl',
  'base_url',
  'url',
  'endpoint',
  'headers',
  'authorization',
  'stream',
  'directbrowser',
  'additionalparams',
  'additionalparamsjson',
]);

function cloneSanitizedValue(value: unknown, depth: number, blockedKeys: string[]): unknown {
  if (depth > MAX_ADDITIONAL_PARAMS_DEPTH) {
    throw new Error(`JSON nesting exceeds maximum depth of ${MAX_ADDITIONAL_PARAMS_DEPTH}.`);
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('JSON numbers must be finite.');
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneSanitizedValue(item, depth + 1, blockedKeys));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = Object.create(null);
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (UNSAFE_OBJECT_KEYS.has(k)) {
        blockedKeys.push(k);
        continue;
      }
      out[k] = cloneSanitizedValue(v, depth + 1, blockedKeys);
    }
    return { ...out };
  }
  return undefined;
}

export interface SanitizedAdditionalParamsResult {
  ok: boolean;
  params: Record<string, unknown>;
  error?: string;
  strippedKeys?: string[];
}

/**
 * Validates and sanitizes provider-specific additional JSON parameters (e.g. thinkingConfig).
 * Rejects non-object roots, excessive size/depth, prototype keys, and reserved routing/auth keys.
 */
export function sanitizeAdditionalParamsJson(raw?: string): SanitizedAdditionalParamsResult {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return { ok: true, params: {} };
  if (trimmed.length > MAX_ADDITIONAL_PARAMS_CHARS) {
    return {
      ok: false,
      params: {},
      error: `Additional parameters must be ${MAX_ADDITIONAL_PARAMS_CHARS.toLocaleString()} characters or fewer.`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      ok: false,
      params: {},
      error: err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON syntax.',
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      params: {},
      error: 'Additional parameters must be a JSON object (e.g. { "thinkingConfig": { "thinkingBudget": 1024 } }).',
    };
  }

  const strippedKeys: string[] = [];
  try {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (UNSAFE_OBJECT_KEYS.has(key) || RESERVED_PROVIDER_PARAM_KEYS.has(key.toLowerCase())) {
        strippedKeys.push(key);
        continue;
      }
      const cloned = cloneSanitizedValue(val, 1, strippedKeys);
      if (cloned !== undefined) {
        clean[key] = cloned;
      }
    }
    return {
      ok: true,
      params: clean,
      ...(strippedKeys.length > 0 ? { strippedKeys } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      params: {},
      error: err instanceof Error ? err.message : 'Failed to validate additional parameters.',
    };
  }
}

export function sanitizeAdditionalParamsObject(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  try {
    const serialized = JSON.stringify(raw);
    const res = sanitizeAdditionalParamsJson(serialized);
    return res.ok ? res.params : {};
  } catch {
    return {};
  }
}
