import net from 'net';

export const APP_VERSION = '0.1.2-alpha';
export const DEFAULT_HOST = '0.0.0.0';
export const HOST = (process.env.HOST || DEFAULT_HOST).trim() || DEFAULT_HOST;

export function parseCliPort(argv: string[]): number | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port' && i + 1 < argv.length) {
      const n = Number(argv[i + 1]);
      if (Number.isInteger(n) && n >= 1 && n <= 65535) return n;
    } else if (arg.startsWith('--port=')) {
      const n = Number(arg.slice('--port='.length));
      if (Number.isInteger(n) && n >= 1 && n <= 65535) return n;
    }
  }
  return undefined;
}

const ENV_PORT = Number(process.env.PORT);
export const CLI_ARGS = process.argv.slice(2);
export const PORT =
  parseCliPort(CLI_ARGS) ??
  (Number.isInteger(ENV_PORT) && ENV_PORT >= 1 && ENV_PORT <= 65535 ? ENV_PORT : 3000);

export const IS_PROD =
  !CLI_ARGS.includes('--dev') &&
  (CLI_ARGS.includes('--prod') || process.env.NODE_ENV === 'production');

export function isCloudRunEnv(): boolean {
  return Boolean((process.env.K_SERVICE || '').trim() || (process.env.APP_URL || '').trim());
}

export const OPTIONAL_ACCESS_TOKEN = (process.env.STABLE_ACCESS_TOKEN || '').trim();
export const RAW_ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS || '')
  .split(',')
  .map((s) => s.trim().toLowerCase().replace(/\.+$/, ''))
  .filter(Boolean);

export const ALLOW_INSECURE_HTTP_UPSTREAM =
  (process.env.ALLOW_INSECURE_HTTP_UPSTREAM || '').trim().toLowerCase() === 'true';

export const MAX_MESSAGES_COUNT = 2048;
export const MAX_MESSAGE_CONTENT_CHARS = 256_000;
export const MAX_API_KEY_CHARS = 512;
export const MAX_MODEL_NAME_CHARS = 160;
export const MAX_ADDITIONAL_PARAMS_CHARS = 16_000;
export const MAX_ADDITIONAL_PARAMS_DEPTH = 6;
export const MAX_ATTACHMENTS_PER_TURN = 6;
export const MAX_TOTAL_ATTACHMENTS = 16;
export const MAX_SINGLE_ATTACHMENT_B64_CHARS = 8 * 1024 * 1024;
export const MAX_UPSTREAM_ERROR_BYTES = 64 * 1024;
export const MAX_UPSTREAM_JSON_BYTES = 2 * 1024 * 1024;
export const MAX_SSE_BUFFER_BYTES = 256 * 1024;
export const MAX_VAULT_BYTES = 32 * 1024 * 1024;
export const MAX_TTS_RESPONSE_BYTES = 8 * 1024 * 1024;
export const MAX_STT_AUDIO_BYTES = 10 * 1024 * 1024;
export const MAX_EMBEDDING_BATCH = 64;
export const MAX_EMBEDDING_TEXT_CHARS = 8_000;

export const DNS_CACHE_TTL_MS = 30_000;
export const MAX_DNS_CACHE_ENTRIES = 256;
export const MAX_PINNED_AGENTS = 32;
export const PINNED_AGENT_TTL_MS = 5 * 60_000;

export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX_REQUESTS = Math.max(1, Number(process.env.RATE_LIMIT_PER_MIN || 90) || 90);
export const VAULT_RATE_LIMIT_MAX_REQUESTS = Math.max(
  1,
  Number(process.env.VAULT_RATE_LIMIT_PER_MIN || 30) || 30
);
export const MAX_RATE_BUCKETS = 4096;
export const MAX_INFLIGHT_BODY_BYTES = 64 * 1024 * 1024;
export const MAX_CONCURRENT_PROXY_REQUESTS = 64;

export const UPSTREAM_GET_TIMEOUT_MS = 15_000;
export const UPSTREAM_CHAT_HEADER_TIMEOUT_MS = 120_000;
export const UPSTREAM_STREAM_IDLE_TIMEOUT_MS = 120_000;
export const UPSTREAM_STREAM_MAX_DURATION_MS = 10 * 60_000;

export const UNSAFE_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export const RESERVED_PROXY_PARAM_KEYS = new Set([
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

export const STRICT_OPENAI_HOSTS = new Set([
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

export const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

export const ANTHROPIC_SUPPORTED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

export const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/opus',
  'audio/aac',
  'audio/flac',
  'audio/webm',
  'audio/mp4',
  'audio/pcm',
  'audio/l16',
]);

export const PRECOMPRESSED_MIME: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

export const GEMINI_MODEL_ID_RE = /^gemini-[a-z0-9._-]{1,80}$/i;
export const DEPRECATED_GEMINI_MODEL_PATTERNS = [
  /^gemini-1\./i,
  /^gemini-2\.0/i,
  /^gemini-pro(?:-vision)?$/i,
];

export const isDeprecatedGeminiModel = (model: string): boolean =>
  DEPRECATED_GEMINI_MODEL_PATTERNS.some((re) => re.test(model.trim()));

export const isValidGeminiModelId = (model: string): boolean => {
  const clean = model.trim();
  return clean.length > 0 && GEMINI_MODEL_ID_RE.test(clean) && !isDeprecatedGeminiModel(clean);
};

export const supportsGeminiMinimalThinking = (model: string): boolean => {
  const clean = model.trim().toLowerCase();
  return (
    clean === 'gemini-helium' ||
    clean.startsWith('gemini-helium-') ||
    clean === 'gemini-3.5-flash-lite' ||
    clean.startsWith('gemini-3.5-flash-lite-')
  );
};

export const isGeminiXhighModel = (model: string): boolean => {
  const clean = model.trim().toLowerCase();
  return (
    clean === 'gemini-helium' ||
    clean.startsWith('gemini-helium-') ||
    clean === 'gemini-4-neon' ||
    clean.startsWith('gemini-4-neon-') ||
    clean === 'gemini-4-hydrogen' ||
    clean.startsWith('gemini-4-hydrogen-')
  );
};

// Interactions API deprecates temperature/top_p on Helium and Gemini 4 models.
export const isGeminiNoSamplingOverride = (model: string): boolean => {
  const clean = model.trim().toLowerCase();
  return (
    clean === 'gemini-helium' ||
    clean.startsWith('gemini-helium-') ||
    clean.startsWith('gemini-4-')
  );
};

export function resolveServerSamplerMode(
  targetUrl: string,
  explicitMode: unknown
): 'extended' | 'strict-openai' {
  if (explicitMode === 'extended') return 'extended';
  if (explicitMode === 'strict-openai') return 'strict-openai';
  try {
    const host = new URL(targetUrl).hostname.toLowerCase();
    if (STRICT_OPENAI_HOSTS.has(host)) return 'strict-openai';
  } catch {
    return 'extended';
  }
  return 'extended';
}

export function isLoopbackHost(rawHost: string): boolean {
  const clean = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  return (
    clean === '127.0.0.1' ||
    clean === 'localhost' ||
    clean === '::1' ||
    clean.endsWith('.localhost') ||
    (net.isIPv4(clean) && clean.startsWith('127.'))
  );
}
