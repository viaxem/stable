// server.ts
import "dotenv/config";
import express from "express";
import dns from "dns/promises";
import fs from "fs";
import http from "http";
import https from "https";
import net from "net";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

// src/core/providerUtils.ts
var GEMINI_QUICK_MODELS = [
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", short: "3.5 Lite", contextLength: 1048576 },
  { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash", short: "3.6 Flash", contextLength: 1048576 },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", short: "3.8 Flash", contextLength: 1048576 },
  { id: "gemini-helium", label: "Gemini Helium", short: "Helium", contextLength: 1048576 },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", short: "4 Hydrogen", contextLength: 1048576 },
  { id: "gemini-4-neon", label: "Gemini 4 Neon", short: "4 Neon", contextLength: 1048576 },
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon", short: "4 Carbon", contextLength: 1048576 },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite", short: "3.1 Lite", contextLength: 1048576 }
];
var ANTHROPIC_QUICK_MODELS = [
  { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", contextLength: 1e6, thinkingSupported: true },
  { id: "claude-opus-5-6", label: "Claude Opus 5.6", contextLength: 1e6, thinkingSupported: true },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", contextLength: 1e6, thinkingSupported: true },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", contextLength: 1e6, thinkingSupported: true },
  { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", contextLength: 2e5, thinkingSupported: true },
  { id: "claude-haiku-4-5-20251001", label: "Claude Haiku 4.5", contextLength: 2e5, thinkingSupported: true }
];
var PROVIDER_PRESETS = [
  {
    id: "openrouter",
    label: "OpenRouter",
    subtitle: "One API key for hundreds of models with live public catalog sync.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    directBrowser: false,
    placeholderModel: "anthropic/claude-sonnet-5-6",
    publicModelCatalog: true,
    recommendedModels: [
      { id: "anthropic/claude-sonnet-5-6", label: "Claude Sonnet 5.6 (OpenRouter)" },
      { id: "openai/gpt-6.2-sol", label: "GPT-6.2 Sol (OpenRouter)" },
      { id: "google/gemini-3.8-flash", label: "Gemini 3.8 Flash (OpenRouter)" },
      { id: "deepseek/deepseek-flash", label: "DeepSeek Flash (OpenRouter)" }
    ]
  },
  {
    id: "openai",
    label: "OpenAI",
    subtitle: "Official OpenAI API (GPT-6 Astra / Sol / Terra / Luna & live /v1/models sync).",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.openai.com/v1",
    directBrowser: false,
    placeholderModel: "gpt-6-luna",
    recommendedModels: [
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol (Workhorse)" },
      { id: "gpt-6.3-astra", label: "GPT-6.3 Astra (Flagship)" },
      { id: "gpt-6.1-terra", label: "GPT-6.1 Terra (Fast Multimodal)" },
      { id: "gpt-6-luna", label: "GPT-6 Luna (High Speed / Low Cost)" }
    ]
  },
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    subtitle: "Native Anthropic Messages API with extended thinking, prompt caching & live /v1/models.",
    group: "cloud",
    backend: "anthropic",
    baseUrl: "https://api.anthropic.com",
    directBrowser: false,
    placeholderModel: "claude-sonnet-5-6",
    recommendedModels: ANTHROPIC_QUICK_MODELS.map((m) => ({
      id: m.id,
      label: m.label,
      contextLength: m.contextLength,
      thinkingSupported: m.thinkingSupported
    }))
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    subtitle: "DeepSeek V4 Pro & Flash reasoning models directly from DeepSeek.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    directBrowser: false,
    placeholderModel: "deepseek-flash",
    recommendedModels: [
      { id: "deepseek-flash", label: "DeepSeek-V4.1-Flash", contextLength: 1e6 },
      { id: "deepseek-v4-pro", label: "DeepSeek-V4-Pro", contextLength: 1e6 },
      { id: "deepseek-chat", label: "DeepSeek Chat (alias)" },
      { id: "deepseek-reasoner", label: "DeepSeek Reasoner (alias)" }
    ]
  },
  {
    id: "groq",
    label: "Groq",
    subtitle: "Ultra-fast LPU inference for GPT-OSS, Qwen, and Llama models.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    directBrowser: false,
    placeholderModel: "openai/gpt-oss-120b",
    recommendedModels: [
      { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B (Groq LPU)" },
      { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B (Groq LPU)" },
      { id: "qwen3.8-27b", label: "Qwen 3.8 27B" },
      { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B Versatile" }
    ]
  },
  {
    id: "xai",
    label: "xAI (Grok)",
    subtitle: "Grok 4.7, 4.3 & 4.20 reasoning/high-context models directly from xAI.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.x.ai/v1",
    directBrowser: false,
    placeholderModel: "grok-4.7",
    recommendedModels: [
      { id: "grok-4.7", label: "Grok 4.7 (Flagship)", contextLength: 5e5 },
      { id: "grok-4.3", label: "Grok 4.3 (1M Reasoning)", contextLength: 1e6 },
      { id: "grok-4.20-reasoning", label: "Grok 4.20 Reasoning", contextLength: 2e6 },
      { id: "grok-4.20-non-reasoning", label: "Grok 4.20 Fast", contextLength: 2e6 },
      { id: "grok-4.1-fast", label: "Grok 4.1 Fast", contextLength: 2e6 }
    ]
  },
  {
    id: "mistral",
    label: "Mistral",
    subtitle: "Mistral Large 4, Mistral 5 Flash/Nano, Small 4, and Ministral models.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.mistral.ai/v1",
    directBrowser: false,
    placeholderModel: "mistral-large-latest",
    recommendedModels: [
      { id: "mistral-large-latest", label: "Mistral Large (Latest Alias)", contextLength: 1e6 },
      { id: "mistral-small-latest", label: "Mistral Small (Latest Alias)" },
      { id: "ministral-8b-latest", label: "Ministral 8B (Latest Alias)" }
    ]
  },
  {
    id: "cerebras",
    label: "Cerebras",
    subtitle: "Wafer-scale high-speed inference for Qwen and open-weight models.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.cerebras.ai/v1",
    directBrowser: false,
    placeholderModel: "qwen-3.8-27b",
    recommendedModels: [{ id: "qwen-3.8-27b", label: "Qwen 3.8 27B (Cerebras)" }]
  },
  {
    id: "together",
    label: "Together AI",
    subtitle: "Hosted open-weight models and fine-tunes with live array discovery.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.together.xyz/v1",
    directBrowser: false,
    placeholderModel: "meta-llama/Llama-3.3-70B-Instruct-Turbo"
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    subtitle: "Low-latency serverless open-weight inference.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    directBrowser: false,
    placeholderModel: "accounts/fireworks/models/llama-v3p3-70b-instruct"
  },
  {
    id: "featherless",
    label: "Featherless AI",
    subtitle: "Broad serverless catalog of community & creative open-weight models.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.featherless.ai/v1",
    directBrowser: false,
    placeholderModel: "meta-llama/Llama-3.3-70B-Instruct"
  },
  {
    id: "chutes",
    label: "Chutes AI",
    subtitle: "Decentralized serverless inference for frontier open-weight models.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://llm.chutes.ai/v1",
    directBrowser: false,
    placeholderModel: "deepseek-ai/DeepSeek-V3"
  },
  {
    id: "venice",
    label: "Venice AI",
    subtitle: "Privacy-preserving open-weight chat, reasoning, and uncensored models.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.venice.ai/api/v1",
    directBrowser: false,
    placeholderModel: "venice-uncensored"
  },
  {
    id: "nanogpt",
    label: "NanoGPT",
    subtitle: "Multi-provider gateway with OpenAI-compatible model sync.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://nano-gpt.com/api/v1",
    directBrowser: false,
    placeholderModel: "chatgpt-4o-latest"
  },
  {
    id: "huggingface",
    label: "Hugging Face Router",
    subtitle: "Unified Hugging Face Inference Providers router (/v1).",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://router.huggingface.co/v1",
    directBrowser: false,
    placeholderModel: "Qwen/Qwen3-32B:fastest"
  },
  {
    id: "nvidia",
    label: "NVIDIA NIM",
    subtitle: "Hosted NVIDIA NIM inference catalog.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    directBrowser: false,
    placeholderModel: "meta/llama-3.3-70b-instruct"
  },
  {
    id: "cohere",
    label: "Cohere",
    subtitle: "Command A & Command R models via Cohere OpenAI Compatibility API.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.cohere.ai/compatibility/v1",
    directBrowser: false,
    placeholderModel: "command-a-03-2025",
    recommendedModels: [
      { id: "command-a-03-2025", label: "Command A" },
      { id: "command-r-plus-08-2024", label: "Command R+" }
    ]
  },
  {
    id: "perplexity",
    label: "Perplexity",
    subtitle: "Web-grounded Sonar chat and reasoning models.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.perplexity.ai",
    directBrowser: false,
    placeholderModel: "sonar-pro",
    recommendedModels: [
      { id: "sonar-pro", label: "Sonar Pro (Web Search)" },
      { id: "sonar", label: "Sonar (Fast Web Search)" },
      { id: "sonar-reasoning-pro", label: "Sonar Reasoning Pro" },
      { id: "sonar-deep-research", label: "Sonar Deep Research" }
    ]
  },
  {
    id: "moonshot",
    label: "Moonshot (Kimi)",
    subtitle: "Kimi K2 series models via Moonshot Global OpenAI API.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.moonshot.ai/v1",
    directBrowser: false,
    placeholderModel: "kimi-k2-0905-preview"
  },
  {
    id: "zai",
    label: "Z.ai / Zhipu (GLM)",
    subtitle: "GLM series models via Z.ai OpenAI-compatible PaaS v4 endpoint.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.z.ai/api/paas/v4",
    directBrowser: false,
    placeholderModel: "glm-4.5"
  },
  {
    id: "siliconflow",
    label: "SiliconFlow",
    subtitle: "Hosted Qwen, DeepSeek, and GLM open-weight inference.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.siliconflow.com/v1",
    directBrowser: false,
    placeholderModel: "deepseek-ai/DeepSeek-V3"
  },
  {
    id: "novita",
    label: "Novita AI",
    subtitle: "Serverless open-weight inference via Novita v3 OpenAI endpoint.",
    group: "cloud",
    backend: "openai",
    baseUrl: "https://api.novita.ai/v3/openai",
    directBrowser: false,
    placeholderModel: "deepseek/deepseek-v3-turbo"
  },
  {
    id: "llamacpp",
    label: "llama.cpp Server",
    subtitle: "Local llama.cpp HTTP server (default 127.0.0.1:9931; older builds 8080).",
    group: "local",
    backend: "llamacpp",
    baseUrl: "http://127.0.0.1:9931",
    directBrowser: true,
    placeholderModel: "local-model"
  },
  {
    id: "ollama",
    label: "Ollama",
    subtitle: "Local Ollama endpoint with automatic /v1/models and /api/tags detection.",
    group: "local",
    backend: "openai",
    baseUrl: "http://127.0.0.1:11434/v1",
    directBrowser: true,
    placeholderModel: "llama3.2"
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    subtitle: "Local LM Studio server (default 127.0.0.1:1234).",
    group: "local",
    backend: "openai",
    baseUrl: "http://127.0.0.1:1234/v1",
    directBrowser: true,
    placeholderModel: "local-model"
  },
  {
    id: "koboldcpp",
    label: "KoboldCpp",
    subtitle: "Local KoboldCpp server (127.0.0.1:5001) with native model probe.",
    group: "local",
    backend: "openai",
    baseUrl: "http://127.0.0.1:5001/v1",
    directBrowser: true,
    placeholderModel: "koboldcpp"
  },
  {
    id: "vllm",
    label: "vLLM",
    subtitle: "Local or remote vLLM OpenAI-compatible server (127.0.0.1:8000).",
    group: "local",
    backend: "openai",
    baseUrl: "http://127.0.0.1:8000/v1",
    directBrowser: true,
    placeholderModel: "local-model"
  },
  {
    id: "tabbyapi",
    label: "TabbyAPI (ExLlama)",
    subtitle: "Local TabbyAPI EXL2/EXL3 backend (127.0.0.1:5000).",
    group: "local",
    backend: "openai",
    baseUrl: "http://127.0.0.1:5000/v1",
    directBrowser: true,
    placeholderModel: "local-model"
  },
  {
    id: "oobabooga",
    label: "Text Gen WebUI",
    subtitle: "Local Text Generation WebUI OpenAI extension (127.0.0.1:5000).",
    group: "local",
    backend: "openai",
    baseUrl: "http://127.0.0.1:5000/v1",
    directBrowser: true,
    placeholderModel: "local-model"
  },
  {
    id: "gemini",
    label: "Google AI Studio",
    subtitle: "Managed Google AI Studio route with live /v1beta/models sync.",
    group: "other",
    backend: "gemini",
    recommendedModels: GEMINI_QUICK_MODELS.map((m) => ({
      id: m.id,
      label: m.label,
      contextLength: m.contextLength
    }))
  },
  {
    id: "openai-custom",
    label: "Custom (OpenAI-compatible)",
    subtitle: "Any OpenAI-compatible endpoint, router, or self-hosted proxy.",
    group: "other",
    backend: "openai",
    placeholderModel: "model-id"
  }
];
function resolveOpenAiSubpath(cleanPath, suffix, hostname = "") {
  const host = hostname.toLowerCase();
  if (suffix === "chat/completions" && host === "api.perplexity.ai" && !cleanPath) {
    return "/chat/completions";
  }
  if (/\/(?:v\d+(?:\.\d+)?(?:\/openai)?|openai)$/i.test(cleanPath)) {
    return `${cleanPath}/${suffix}`;
  }
  return `${cleanPath}/v1/${suffix}`;
}
function normalizeThinkingDepthList(raw) {
  if (!Array.isArray(raw)) return void 0;
  const out = [];
  for (const item of raw) {
    const val = typeof item === "string" ? item.trim().toLowerCase() : "";
    if ((val === "minimal" || val === "low" || val === "medium" || val === "high" || val === "xhigh") && !out.includes(val)) {
      out.push(val);
    }
  }
  return out.length > 0 ? out : void 0;
}
function normalizeDiscoveredModelsPayload(payload) {
  if (!payload || typeof payload !== "object") {
    return { models: [], entries: [] };
  }
  const seen = /* @__PURE__ */ new Set();
  const entries = [];
  const pushEntry = (entry) => {
    const cleanId = entry.id.trim();
    if (!cleanId || seen.has(cleanId)) return;
    seen.add(cleanId);
    entries.push({ ...entry, id: cleanId });
  };
  const rec = payload;
  const list = Array.isArray(payload) ? payload : Array.isArray(rec.data) ? rec.data : Array.isArray(rec.models) ? rec.models : [];
  for (const rawItem of list) {
    if (!rawItem || typeof rawItem !== "object") continue;
    const item = rawItem;
    if (typeof item.name === "string" && !item.id && Array.isArray(item.supportedGenerationMethods)) {
      const methods = item.supportedGenerationMethods.filter(
        (m) => typeof m === "string"
      );
      if (methods.length > 0 && !methods.includes("generateContent")) {
        continue;
      }
      const cleanGeminiId = typeof item.baseModelId === "string" && item.baseModelId.trim() ? item.baseModelId.trim() : item.name.replace(/^models\//i, "").trim();
      if (!cleanGeminiId) continue;
      const desc = typeof item.description === "string" ? item.description.toLowerCase() : "";
      const deprecated2 = Boolean(
        item.deprecationTime || item.deprecated || desc.includes("deprecated")
      );
      const liveGeminiDepths = normalizeThinkingDepthList(
        item.supportedThinkingLevels ?? item.supported_thinking_levels ?? item.thinkingLevels ?? item.thinking_levels
      );
      pushEntry({
        id: cleanGeminiId,
        label: typeof item.displayName === "string" && item.displayName.trim() ? item.displayName.trim() : void 0,
        contextLength: typeof item.inputTokenLimit === "number" && Number.isFinite(item.inputTokenLimit) ? item.inputTokenLimit : void 0,
        ...deprecated2 ? { deprecated: true } : {},
        ...item.thinking === true ? { thinkingSupported: true } : {},
        ...liveGeminiDepths ? { supportedThinkingLevels: liveGeminiDepths } : {}
      });
      continue;
    }
    if (typeof item.name === "string" && !item.id) {
      const cleanName = item.name.trim();
      if (!cleanName) continue;
      const details = item.details && typeof item.details === "object" ? item.details : null;
      const paramSize = details && typeof details.parameter_size === "string" ? details.parameter_size : "";
      pushEntry({
        id: cleanName,
        label: paramSize ? `${cleanName} \xB7 ${paramSize}` : void 0
      });
      continue;
    }
    const rawId = typeof item.id === "string" ? item.id.trim() : "";
    if (!rawId) continue;
    const rawLabel = typeof item.display_name === "string" && item.display_name.trim() ? item.display_name.trim() : typeof item.name === "string" && item.name.trim() && item.name.trim() !== rawId ? item.name.trim() : void 0;
    const contextLength = typeof item.context_length === "number" && Number.isFinite(item.context_length) ? item.context_length : typeof item.context_window === "number" && Number.isFinite(item.context_window) ? item.context_window : typeof item.max_model_len === "number" && Number.isFinite(item.max_model_len) ? item.max_model_len : void 0;
    const lifecycle = typeof item.lifecycle === "string" ? item.lifecycle.toLowerCase() : "";
    const retired = lifecycle === "retired" || item.active === false;
    const deprecated = lifecycle === "deprecated" || Boolean(item.deprecated) || Boolean(item.deprecation_date) || Boolean(item.expiration_date);
    const caps = item.capabilities && typeof item.capabilities === "object" ? item.capabilities : null;
    const thinkingCap = caps?.thinking && typeof caps.thinking === "object" ? caps.thinking : null;
    const supportedParams = Array.isArray(item.supported_parameters) ? item.supported_parameters : [];
    const thinkingSupported = thinkingCap?.supported === true || supportedParams.includes("reasoning") || supportedParams.includes("include_reasoning");
    pushEntry({
      id: rawId,
      ...rawLabel ? { label: rawLabel } : {},
      ...contextLength ? { contextLength } : {},
      ...deprecated ? { deprecated: true } : {},
      ...retired ? { retired: true } : {},
      ...thinkingSupported ? { thinkingSupported: true } : {}
    });
  }
  if (entries.length === 0 && typeof rec.result === "string" && rec.result.trim()) {
    pushEntry({ id: rec.result.trim() });
  }
  return {
    models: entries.map((e) => e.id),
    entries
  };
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
function parseCliPort(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port" && i + 1 < argv.length) {
      const n = Number(argv[i + 1]);
      if (Number.isInteger(n) && n >= 1 && n <= 65535) return n;
    } else if (arg.startsWith("--port=")) {
      const n = Number(arg.slice("--port=".length));
      if (Number.isInteger(n) && n >= 1 && n <= 65535) return n;
    }
  }
  return void 0;
}
var ENV_PORT = Number(process.env.PORT);
var PORT = parseCliPort(process.argv.slice(2)) ?? (Number.isInteger(ENV_PORT) && ENV_PORT >= 1 && ENV_PORT <= 65535 ? ENV_PORT : 3e3);
function isCloudRunEnv() {
  return Boolean((process.env.K_SERVICE || "").trim() || (process.env.APP_URL || "").trim());
}
var DEFAULT_HOST = "0.0.0.0";
var HOST = (process.env.HOST || DEFAULT_HOST).trim() || DEFAULT_HOST;
var CLI_ARGS = process.argv.slice(2);
var IS_PROD = !CLI_ARGS.includes("--dev") && (CLI_ARGS.includes("--prod") || process.env.NODE_ENV === "production");
var APP_VERSION = "0.1.1-alpha";
var MAX_MESSAGES_COUNT = 2048;
var MAX_ADDITIONAL_PARAMS_CHARS = 16e3;
var MAX_ADDITIONAL_PARAMS_DEPTH = 6;
var UNSAFE_JSON_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
var RESERVED_PROXY_PARAM_KEYS = /* @__PURE__ */ new Set([
  "model",
  "messages",
  "input",
  "contents",
  "prompt",
  "system",
  "systeminstruction",
  "system_instruction",
  "apikey",
  "api_key",
  "overrideapikey",
  "baseurl",
  "base_url",
  "url",
  "endpoint",
  "headers",
  "authorization",
  "stream",
  "directbrowser",
  "additionalparams",
  "additionalparamsjson"
]);
function cloneSafeJson(value, depth) {
  if (depth > MAX_ADDITIONAL_PARAMS_DEPTH) {
    throw new Error("Additional parameters nesting limit exceeded.");
  }
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Non-finite number rejected.");
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneSafeJson(item, depth + 1));
  }
  if (typeof value === "object") {
    const out = /* @__PURE__ */ Object.create(null);
    for (const [k, v] of Object.entries(value)) {
      if (UNSAFE_JSON_KEYS.has(k)) continue;
      out[k] = cloneSafeJson(v, depth + 1);
    }
    return { ...out };
  }
  return void 0;
}
function sanitizeAdditionalParams(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  try {
    const text = JSON.stringify(raw);
    if (text.length > MAX_ADDITIONAL_PARAMS_CHARS) return {};
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const clean = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (UNSAFE_JSON_KEYS.has(key) || RESERVED_PROXY_PARAM_KEYS.has(key.toLowerCase())) continue;
      const cloned = cloneSafeJson(val, 1);
      if (cloned !== void 0) clean[key] = cloned;
    }
    return clean;
  } catch {
    return {};
  }
}
var OPTIONAL_ACCESS_TOKEN = (process.env.STABLE_ACCESS_TOKEN || "").trim();
var RAW_ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS || "").split(",").map((s) => s.trim().toLowerCase().replace(/\.+$/, "")).filter(Boolean);
function getCloudRunAllowedHostnames() {
  const allowed = /* @__PURE__ */ new Set();
  const raw = (process.env.APP_URL || "").trim();
  if (!raw) return allowed;
  try {
    const appHost = new URL(raw).hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
    if (appHost) {
      allowed.add(appHost);
      if (appHost.startsWith("ais-dev-")) {
        allowed.add(`ais-pre-${appHost.slice("ais-dev-".length)}`);
      } else if (appHost.startsWith("ais-pre-")) {
        allowed.add(`ais-dev-${appHost.slice("ais-pre-".length)}`);
      }
    }
  } catch {
  }
  return allowed;
}
function isLoopbackHost(rawHost) {
  const clean = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  return clean === "127.0.0.1" || clean === "localhost" || clean === "::1" || clean.endsWith(".localhost") || net.isIPv4(clean) && clean.startsWith("127.");
}
function parseHostHeaderHostname(rawHostHeader) {
  const trimmed = rawHostHeader.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    if (end < 0) return null;
    const rest = trimmed.slice(end + 1);
    if (rest && !/^:\d+$/.test(rest)) return null;
    return trimmed.slice(1, end).toLowerCase().replace(/\.+$/, "");
  }
  const colonIdx = trimmed.lastIndexOf(":");
  if (colonIdx > -1 && !trimmed.slice(0, colonIdx).includes(":")) {
    const portPart = trimmed.slice(colonIdx + 1);
    if (!/^\d+$/.test(portPart)) return null;
    return trimmed.slice(0, colonIdx).toLowerCase().replace(/\.+$/, "");
  }
  if (trimmed.includes(":")) return null;
  return trimmed.toLowerCase().replace(/\.+$/, "");
}
function isAllowedRequestHost(rawHostHeader) {
  if (!rawHostHeader) return false;
  const hostname = parseHostHeaderHostname(rawHostHeader);
  if (!hostname) return false;
  if (isLoopbackHost(hostname)) return true;
  const configuredHost = HOST.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (configuredHost && configuredHost !== "0.0.0.0" && configuredHost !== "::" && hostname === configuredHost) {
    return true;
  }
  if (RAW_ALLOWED_HOSTS.some(
    (entry) => entry.startsWith(".") ? hostname === entry.slice(1) || hostname.endsWith(entry) : hostname === entry
  )) {
    return true;
  }
  if (isCloudRunEnv()) {
    const cloudRunAllowed = getCloudRunAllowedHostnames();
    if (cloudRunAllowed.size > 0) {
      return cloudRunAllowed.has(hostname);
    }
    return hostname.endsWith(".run.app");
  }
  return false;
}
var GEMINI_MODEL_ID_RE = /^gemini-[a-z0-9._-]{1,80}$/i;
var DEPRECATED_GEMINI_MODEL_PATTERNS = [
  /^gemini-1\./i,
  /^gemini-2\.0/i,
  /^gemini-pro(?:-vision)?$/i
];
var isDeprecatedGeminiModel = (model) => DEPRECATED_GEMINI_MODEL_PATTERNS.some((re) => re.test(model.trim()));
var isValidGeminiModelId = (model) => {
  const clean = model.trim();
  return clean.length > 0 && GEMINI_MODEL_ID_RE.test(clean) && !isDeprecatedGeminiModel(clean);
};
var supportsGeminiMinimalThinking = (model) => {
  const clean = model.trim().toLowerCase();
  return clean === "gemini-helium" || clean.startsWith("gemini-helium-") || clean === "gemini-3.5-flash-lite" || clean.startsWith("gemini-3.5-flash-lite-");
};
var isGeminiXhighModel = (model) => {
  const clean = model.trim().toLowerCase();
  return clean === "gemini-helium" || clean.startsWith("gemini-helium-") || clean === "gemini-4-neon" || clean.startsWith("gemini-4-neon-") || clean === "gemini-4-hydrogen" || clean.startsWith("gemini-4-hydrogen-");
};
var isGeminiNoSamplingOverride = (model) => {
  const clean = model.trim().toLowerCase();
  return clean === "gemini-helium" || clean.startsWith("gemini-helium-") || clean.startsWith("gemini-4-");
};
var STRICT_OPENAI_HOSTS = /* @__PURE__ */ new Set([
  "api.openai.com",
  "api.anthropic.com",
  "api.groq.com",
  "api.x.ai",
  "api.deepseek.com",
  "api.mistral.ai",
  "api.perplexity.ai",
  "api.cohere.ai",
  "api.cerebras.ai",
  "api.moonshot.ai",
  "api.moonshot.cn",
  "api.z.ai",
  "generativelanguage.googleapis.com"
]);
function resolveServerSamplerMode(targetUrl, explicitMode) {
  if (explicitMode === "extended") return "extended";
  if (explicitMode === "strict-openai") return "strict-openai";
  try {
    const host = new URL(targetUrl).hostname.toLowerCase();
    if (STRICT_OPENAI_HOSTS.has(host)) return "strict-openai";
  } catch {
    return "extended";
  }
  return "extended";
}
var ALLOWED_ATTACHMENT_MIMES = /* @__PURE__ */ new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif"
]);
var MAX_ATTACHMENTS_PER_TURN = 6;
var MAX_TOTAL_ATTACHMENTS = 16;
var MAX_SINGLE_ATTACHMENT_B64_CHARS = 8 * 1024 * 1024;
var BASE64_CLEAN_RE = /^[A-Za-z0-9+/]+={0,2}$/;
function sanitizeTurnAttachments(raw, remainingBudget) {
  if (!Array.isArray(raw) || raw.length === 0 || remainingBudget.count <= 0) return [];
  const out = [];
  for (const item of raw) {
    if (out.length >= MAX_ATTACHMENTS_PER_TURN || remainingBudget.count <= 0) break;
    if (!item || typeof item !== "object") continue;
    const rec = item;
    const rawMime = typeof rec.mimeType === "string" ? rec.mimeType.trim().toLowerCase() : "";
    const mimeType = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
    if (!ALLOWED_ATTACHMENT_MIMES.has(mimeType)) continue;
    const rawData = typeof rec.dataBase64 === "string" ? rec.dataBase64.replace(/\s+/g, "") : "";
    if (!rawData || rawData.length > MAX_SINGLE_ATTACHMENT_B64_CHARS) continue;
    if (!BASE64_CLEAN_RE.test(rawData)) continue;
    const name = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim().slice(0, 120) : void 0;
    out.push({ mimeType, dataBase64: rawData, ...name ? { name } : {} });
    remainingBudget.count -= 1;
  }
  return out;
}
var DNS_CACHE_TTL_MS = 3e4;
var MAX_DNS_CACHE_ENTRIES = 256;
var MAX_PINNED_AGENTS = 32;
var PINNED_AGENT_TTL_MS = 5 * 6e4;
var rateBuckets = /* @__PURE__ */ new Map();
var vaultRateBuckets = /* @__PURE__ */ new Map();
var RATE_LIMIT_WINDOW_MS = 6e4;
var RATE_LIMIT_MAX_REQUESTS = Math.max(1, Number(process.env.RATE_LIMIT_PER_MIN || 90) || 90);
var VAULT_RATE_LIMIT_MAX_REQUESTS = Math.max(
  1,
  Number(process.env.VAULT_RATE_LIMIT_PER_MIN || 30) || 30
);
var MAX_RATE_BUCKETS = 4096;
var MAX_INFLIGHT_BODY_BYTES = 64 * 1024 * 1024;
var ALLOW_INSECURE_HTTP_UPSTREAM = (process.env.ALLOW_INSECURE_HTTP_UPSTREAM || "").trim().toLowerCase() === "true";
var UPSTREAM_GET_TIMEOUT_MS = 15e3;
var UPSTREAM_CHAT_HEADER_TIMEOUT_MS = 12e4;
var UPSTREAM_STREAM_IDLE_TIMEOUT_MS = 12e4;
var UPSTREAM_STREAM_MAX_DURATION_MS = 10 * 6e4;
var MAX_CONCURRENT_PROXY_REQUESTS = 64;
var MAX_MESSAGE_CONTENT_CHARS = 256e3;
var MAX_API_KEY_CHARS = 512;
var MAX_MODEL_NAME_CHARS = 160;
var activeProxyRequests = 0;
var activeInflightBodyBytes = 0;
var lastRatePruneAt = 0;
function acquireProxySlot() {
  if (activeProxyRequests >= MAX_CONCURRENT_PROXY_REQUESTS) return false;
  activeProxyRequests += 1;
  return true;
}
function releaseProxySlot() {
  activeProxyRequests = Math.max(0, activeProxyRequests - 1);
}
function tryReserveInflightBodyBytes(bytes) {
  const safeBytes = Math.max(0, Math.floor(bytes));
  if (activeInflightBodyBytes + safeBytes > MAX_INFLIGHT_BODY_BYTES) return false;
  activeInflightBodyBytes += safeBytes;
  return true;
}
function releaseInflightBodyBytes(bytes) {
  const safeBytes = Math.max(0, Math.floor(bytes));
  activeInflightBodyBytes = Math.max(0, activeInflightBodyBytes - safeBytes);
}
function validateApiKeyString(raw) {
  if (raw === void 0) return void 0;
  const trimmed = raw.trim();
  if (!trimmed) return void 0;
  if (trimmed.length > MAX_API_KEY_CHARS) {
    throw new Error("API key exceeds maximum allowed length.");
  }
  if (/[\r\n\0]/.test(trimmed)) {
    throw new Error("API key contains invalid HTTP header characters.");
  }
  return trimmed;
}
function pruneRateBucketsInMap(map, now) {
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  for (const [k, bucket] of map) {
    if (bucket.head >= bucket.timestamps.length || bucket.timestamps[bucket.timestamps.length - 1] <= cutoff) {
      map.delete(k);
    }
  }
}
function checkRateLimitInMap(map, ip, maxRequests) {
  const now = Date.now();
  if (map.size > 500 && now - lastRatePruneAt >= 3e4) {
    pruneRateBucketsInMap(rateBuckets, now);
    pruneRateBucketsInMap(vaultRateBuckets, now);
    lastRatePruneAt = now;
  }
  let bucket = map.get(ip);
  if (!bucket) {
    if (map.size >= MAX_RATE_BUCKETS) {
      pruneRateBucketsInMap(map, now);
      while (map.size >= MAX_RATE_BUCKETS) {
        const oldestKey = map.keys().next().value;
        if (oldestKey === void 0) break;
        map.delete(oldestKey);
      }
    }
    bucket = { timestamps: [now], head: 0 };
    map.set(ip, bucket);
    return true;
  }
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const ts = bucket.timestamps;
  while (bucket.head < ts.length && ts[bucket.head] <= cutoff) {
    bucket.head += 1;
  }
  if (bucket.head >= 64 && bucket.head * 2 >= ts.length) {
    const remaining = ts.length - bucket.head;
    if (remaining > 0) {
      ts.copyWithin(0, bucket.head);
    }
    ts.length = remaining;
    bucket.head = 0;
  }
  if (ts.length - bucket.head >= maxRequests) {
    return false;
  }
  ts.push(now);
  return true;
}
function checkRateLimit(ip) {
  return checkRateLimitInMap(rateBuckets, ip, RATE_LIMIT_MAX_REQUESTS);
}
function checkVaultRateLimit(ip) {
  return checkRateLimitInMap(vaultRateBuckets, ip, VAULT_RATE_LIMIT_MAX_REQUESTS);
}
function isBlockedIpv4(ip) {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}
function parseIpv6Hextets(ip) {
  const cleaned = ip.split("%")[0];
  const halves = cleaned.split("::");
  if (halves.length > 2) return null;
  const parsePart = (part) => {
    if (!part) return [];
    const tokens = part.split(":");
    const out = [];
    for (const tok of tokens) {
      if (tok.includes(".")) {
        const octets = tok.split(".").map((o) => Number(o));
        if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
          return null;
        }
        out.push(octets[0] << 8 | octets[1], octets[2] << 8 | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };
  const left = parsePart(halves[0]);
  if (!left) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parsePart(halves[1]);
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}
function isBlockedIpv6(rawIp) {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (ip === "::" || ip === "::1") return true;
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice(7);
    if (net.isIPv4(mapped)) return isBlockedIpv4(mapped);
    const hexParts = mapped.split(":");
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        const ipv4 = `${hi >> 8 & 255}.${hi & 255}.${lo >> 8 & 255}.${lo & 255}`;
        return isBlockedIpv4(ipv4);
      }
    }
    return true;
  }
  const hextets = parseIpv6Hextets(ip);
  if (!hextets) return true;
  const [h0, h1, h2, h3, h4, h5] = hextets;
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) return true;
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 65535) return true;
  if (h0 === 256 && h1 === 0 && h2 === 0 && h3 === 0) return true;
  if (h0 === 100 && h1 === 65435 && (h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0 || h2 === 1)) return true;
  if (h0 === 8193 && h1 === 0) return true;
  if (h0 === 8193 && (h1 & 65520) === 32) return true;
  if (h0 === 8193 && h1 === 3512) return true;
  if (h0 === 8194) return true;
  if ((h0 & 65024) === 64512) return true;
  if ((h0 & 65472) === 65152) return true;
  if ((h0 & 65472) === 65216) return true;
  if ((h0 & 65280) === 65280) return true;
  return false;
}
function isBlockedHostnameOrIp(rawHost) {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  const ipVer = net.isIP(host);
  if (ipVer === 4) return isBlockedIpv4(host);
  if (ipVer === 6) return isBlockedIpv6(host);
  return false;
}
async function validateExternalOpenAiUrl(rawBaseUrl, options) {
  let parsed;
  try {
    parsed = new URL(rawBaseUrl.trim());
  } catch {
    throw new Error("Invalid endpoint URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Endpoint URL must use http:// or https://.");
  }
  const rawAuthority = rawBaseUrl.trim().replace(/^https?:\/\//i, "").split(/[/?#]/, 1)[0];
  if (parsed.port === "0" || /:0+$/.test(rawAuthority)) {
    throw new Error("Invalid endpoint port 0.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Credentials in endpoint URL are not allowed.");
  }
  if (parsed.protocol === "http:" && options?.hasApiKey && !ALLOW_INSECURE_HTTP_UPSTREAM) {
    throw new Error(
      "External endpoints with an API key must use https:// to protect your credentials. Use Direct Browser mode for local HTTP servers."
    );
  }
  const cleanHost = parsed.hostname.split("%")[0].replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (parsed.hostname.endsWith(".")) {
    parsed.hostname = cleanHost;
  }
  if (isBlockedHostnameOrIp(cleanHost)) {
    throw new Error(
      "Localhost and private network URLs must use Direct Browser mode so your browser connects directly to your local server."
    );
  }
  let pinnedRecords;
  const ipVer = net.isIP(cleanHost);
  if (ipVer === 4 || ipVer === 6) {
    pinnedRecords = [{ address: cleanHost, family: ipVer }];
  } else {
    const now = Date.now();
    const cached = dnsCache.get(cleanHost);
    let records;
    if (cached && now < cached.expiresAt) {
      records = cached.records;
    } else {
      let resolved;
      try {
        resolved = await dns.lookup(cleanHost, { all: true, verbatim: true });
      } catch {
        throw new Error("Could not resolve endpoint hostname.");
      }
      if (resolved.length === 0) {
        throw new Error("Endpoint hostname resolved to no addresses.");
      }
      records = [...resolved].sort((a, b) => (a.family === 4 ? -1 : 1) - (b.family === 4 ? -1 : 1)).map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 }));
    }
    for (const rec of records) {
      const blocked = rec.family === 6 ? isBlockedIpv6(rec.address) : isBlockedIpv4(rec.address);
      if (blocked) {
        dnsCache.delete(cleanHost);
        throw new Error(
          "Endpoint hostname resolves to a private or loopback address. Use Direct Browser mode for local servers."
        );
      }
    }
    if (!cached || now >= cached.expiresAt) {
      if (!dnsCache.has(cleanHost) && dnsCache.size >= MAX_DNS_CACHE_ENTRIES) {
        const oldest = dnsCache.keys().next().value;
        if (oldest !== void 0) dnsCache.delete(oldest);
      }
      dnsCache.set(cleanHost, { records, expiresAt: now + DNS_CACHE_TTL_MS });
    }
    pinnedRecords = records;
  }
  parsed.hash = "";
  return { url: parsed, pinnedRecords };
}
function buildEndpointTarget(baseUrl, resolvePath) {
  const pathOnly = baseUrl.pathname.replace(/\/+$/, "");
  const nextPath = resolvePath(pathOnly);
  const out = new URL(baseUrl.origin);
  out.pathname = nextPath.startsWith("/") ? nextPath : `/${nextPath}`;
  out.search = baseUrl.search;
  return out.toString();
}
var MAX_UPSTREAM_ERROR_BYTES = 64 * 1024;
var MAX_UPSTREAM_JSON_BYTES = 2 * 1024 * 1024;
var MAX_SSE_BUFFER_BYTES = 256 * 1024;
function createPinnedLookup(record) {
  return ((_hostname, options, callback) => {
    if (typeof options === "function") {
      options(
        null,
        record.address,
        record.family
      );
      return;
    }
    const optsObj = options;
    if (optsObj?.all) {
      callback?.(null, [{ address: record.address, family: record.family }]);
      return;
    }
    callback?.(null, record.address, record.family);
  });
}
var dnsCache = /* @__PURE__ */ new Map();
var pinnedAgents = /* @__PURE__ */ new Map();
function getPinnedAgent(params) {
  const { isHttps, hostname, port, record } = params;
  const now = Date.now();
  const key = `${isHttps ? "https" : "http"}|${hostname.toLowerCase()}|${record.address}|${record.family}|${port}`;
  const existing = pinnedAgents.get(key);
  if (existing) {
    existing.lastUsed = now;
    return existing.agent;
  }
  for (const [k, entry] of pinnedAgents) {
    if (now - entry.lastUsed > PINNED_AGENT_TTL_MS) {
      entry.agent.destroy();
      pinnedAgents.delete(k);
    }
  }
  while (pinnedAgents.size >= MAX_PINNED_AGENTS) {
    const oldestKey = pinnedAgents.keys().next().value;
    if (oldestKey === void 0) break;
    pinnedAgents.get(oldestKey)?.agent.destroy();
    pinnedAgents.delete(oldestKey);
  }
  const agentOpts = {
    keepAlive: true,
    keepAliveMsecs: 15e3,
    maxSockets: 8,
    maxFreeSockets: 4,
    lookup: createPinnedLookup(record)
  };
  const agent = isHttps ? new https.Agent({ ...agentOpts, servername: hostname }) : new http.Agent(agentOpts);
  pinnedAgents.set(key, { agent, lastUsed: now });
  return agent;
}
var RETRYABLE_CONNECT_CODES = /* @__PURE__ */ new Set([
  "ECONNREFUSED",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "ETIMEDOUT"
]);
function requestPinnedUpstreamOnce(params) {
  const { target, method, headers, body, signal, record, headerTimeoutMs, idleTimeoutMs } = params;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const abortErr = new Error("The operation was aborted.");
      abortErr.name = "AbortError";
      reject(abortErr);
      return;
    }
    const targetUrl = new URL(target);
    const isHttps = targetUrl.protocol === "https:";
    const transport = isHttps ? https : http;
    const reqHeaders = { ...headers };
    if (body !== void 0) {
      reqHeaders["Content-Length"] = String(Buffer.byteLength(body));
    }
    const cleanHostname = targetUrl.hostname.replace(/^\[|\]$/g, "");
    const effectivePort = targetUrl.port ? Number(targetUrl.port) : isHttps ? 443 : 80;
    const agent = getPinnedAgent({ isHttps, hostname: cleanHostname, port: effectivePort, record });
    const reqOptions = {
      protocol: targetUrl.protocol,
      hostname: cleanHostname,
      port: targetUrl.port ? Number(targetUrl.port) : void 0,
      path: `${targetUrl.pathname}${targetUrl.search}`,
      method,
      headers: reqHeaders,
      agent,
      lookup: createPinnedLookup(record),
      ...isHttps ? { servername: cleanHostname } : {}
    };
    let settled = false;
    let headerTimer = setTimeout(() => {
      if (!settled) {
        const timeoutErr = new Error("Upstream server timed out waiting for response headers.");
        timeoutErr.name = "TimeoutError";
        settled = true;
        cleanup();
        req.destroy(timeoutErr);
        reject(timeoutErr);
      }
    }, headerTimeoutMs);
    let upstreamRef = null;
    const clearHeaderTimer = () => {
      if (headerTimer) {
        clearTimeout(headerTimer);
        headerTimer = null;
      }
    };
    const removeAbortListener = () => {
      if (signal) signal.removeEventListener("abort", onAbort);
    };
    const cleanup = () => {
      clearHeaderTimer();
      removeAbortListener();
    };
    const onAbort = () => {
      const abortErr = new Error("The operation was aborted.");
      abortErr.name = "AbortError";
      req.destroy(abortErr);
      upstreamRef?.destroy(abortErr);
      if (!settled) {
        settled = true;
        cleanup();
        reject(abortErr);
      }
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    const req = transport.request(reqOptions, (upstreamRes) => {
      upstreamRef = upstreamRes;
      clearHeaderTimer();
      const status = upstreamRes.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        upstreamRes.destroy();
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error("Upstream redirects are blocked for security."));
        }
        return;
      }
      upstreamRes.once("close", removeAbortListener);
      upstreamRes.once("end", removeAbortListener);
      upstreamRes.once("error", removeAbortListener);
      if (signal?.aborted) {
        const abortErr = new Error("The operation was aborted.");
        abortErr.name = "AbortError";
        upstreamRes.destroy(abortErr);
        if (!settled) {
          settled = true;
          cleanup();
          reject(abortErr);
        }
        return;
      }
      upstreamRes.setTimeout(idleTimeoutMs, () => {
        upstreamRes.destroy(new Error("Upstream stream timed out due to inactivity."));
      });
      if (!settled) {
        settled = true;
        resolve(upstreamRes);
      }
    });
    req.setTimeout(headerTimeoutMs, () => {
      const timeoutErr = new Error("Upstream connection timed out.");
      timeoutErr.name = "TimeoutError";
      req.destroy(timeoutErr);
    });
    req.on("error", (err) => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err);
      }
    });
    if (body !== void 0) {
      req.write(body);
    }
    req.end();
  });
}
async function requestPinnedUpstream(params) {
  const { pinned, headerTimeoutMs = UPSTREAM_CHAT_HEADER_TIMEOUT_MS, idleTimeoutMs = UPSTREAM_STREAM_IDLE_TIMEOUT_MS, ...rest } = params;
  const records = pinned.pinnedRecords;
  let lastErr;
  for (let i = 0; i < records.length; i += 1) {
    try {
      return await requestPinnedUpstreamOnce({
        ...rest,
        record: records[i],
        headerTimeoutMs,
        idleTimeoutMs
      });
    } catch (err) {
      lastErr = err;
      const code = err?.code;
      const isAbort = err?.name === "AbortError";
      if (isAbort || i === records.length - 1 || !code || !RETRYABLE_CONNECT_CODES.has(code)) {
        throw err;
      }
    }
  }
  throw lastErr ?? new Error("Upstream connection failed.");
}
async function readNodeBodyCapped(stream, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) {
      stream.destroy();
      throw new Error("Upstream response exceeded safety size limit.");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total).toString("utf8");
}
function sanitizeUpstreamError(rawText, status) {
  const redacted = rawText.replace(/AIza[A-Za-z0-9_-]{20,}/g, "[redacted]").replace(/\bsk-[A-Za-z0-9_-]{16,}/g, "[redacted]").replace(/\bsk_ant_[A-Za-z0-9_-]{16,}/gi, "[redacted]").replace(/\bghp_[A-Za-z0-9]{20,}/g, "[redacted]").replace(
    /\b(x-goog-api-key|authorization)\s*[:=]\s*(?:(?:Bearer|Basic|Token|Api-?Key|Digest|OAuth|HMAC)[ \t]+)?[^\s,;]+/gi,
    "$1: [redacted]"
  ).replace(/\bBearer\s+(?!\[redacted\])\S+/gi, "Bearer [redacted]").replace(/"(api_key|apiKey|x-goog-api-key|authorization)"\s*:\s*"[^"]*"/gi, '"$1":"[redacted]"');
  const cleaned = redacted.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return `Upstream returned HTTP ${status}.`;
  return cleaned.length > 360 ? `${cleaned.slice(0, 360)}\u2026` : cleaned;
}
function timingSafeTokenMatch(expected, actual) {
  const a = crypto.createHash("sha256").update(expected).digest();
  const b = crypto.createHash("sha256").update(actual).digest();
  return crypto.timingSafeEqual(a, b);
}
function resolveGeminiApiKey(overrideApiKey) {
  const apiKey = overrideApiKey && overrideApiKey.trim() || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "No Gemini API key configured. Select a secret in Connections > Secrets or set GEMINI_API_KEY."
    );
  }
  return apiKey;
}
function createGeminiClient(overrideApiKey) {
  const apiKey = resolveGeminiApiKey(overrideApiKey);
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
}
function buildInteractionSteps(messages) {
  const budget = { count: MAX_TOTAL_ATTACHMENTS };
  const cleaned = [];
  for (const m of messages) {
    const raw = String(m.content || "").trim();
    const attachments = sanitizeTurnAttachments(m.attachments, budget);
    if (!raw && attachments.length === 0) continue;
    const role = m.role === "assistant" ? "assistant" : "user";
    const content = m.role === "system" && raw ? `[System Note]
${raw}` : raw;
    cleaned.push({ role, content, attachments });
  }
  if (cleaned.length === 0) {
    return [
      {
        type: "user_input",
        content: [{ type: "text", text: "[Begin the scene]" }]
      }
    ];
  }
  const merged = [];
  for (const item of cleaned) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === item.role) {
      if (item.content) {
        prev.content = prev.content ? `${prev.content}

${item.content}` : item.content;
      }
      if (item.attachments.length > 0) {
        prev.attachments = [...prev.attachments, ...item.attachments];
      }
    } else {
      merged.push({ role: item.role, content: item.content, attachments: [...item.attachments] });
    }
  }
  if (merged[0].role === "assistant") {
    merged.unshift({ role: "user", content: "[Scene opens]", attachments: [] });
  }
  if (merged[merged.length - 1].role === "assistant") {
    merged.push({
      role: "user",
      content: "[Continue the scene seamlessly from where the previous message stopped.]",
      attachments: []
    });
  }
  return merged.map((turn) => {
    const parts = [];
    if (turn.content) {
      parts.push({ type: "text", text: turn.content });
    }
    if (turn.role === "user" && turn.attachments.length > 0) {
      for (const att of turn.attachments) {
        parts.push({
          type: "image",
          mime_type: att.mimeType,
          data: att.dataBase64
        });
      }
    }
    if (parts.length === 0) {
      parts.push({ type: "text", text: " " });
    }
    return turn.role === "user" ? {
      type: "user_input",
      content: parts
    } : {
      type: "model_output",
      content: parts
    };
  });
}
var PRECOMPRESSED_MIME = {
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8"
};
var MAX_RUST_BLUEPRINT_BYTES = 2 * 1024 * 1024;
function acceptsEncoding(header, target) {
  const parts = header.toLowerCase().split(",");
  for (const raw of parts) {
    const [tokenRaw, ...params] = raw.trim().split(";");
    if (tokenRaw.trim() !== target) continue;
    let q = 1;
    for (const p of params) {
      const m = /^q\s*=\s*([0-9.]+)$/.exec(p.trim());
      if (m) {
        const parsed = Number(m[1]);
        q = Number.isFinite(parsed) ? parsed : 0;
      }
    }
    return q > 0;
  }
  return false;
}
var rustBlueprintCache = null;
var MAX_MODULE_FILE_BYTES = 256 * 1024;
var MAX_DISCOVERED_MODULES = 64;
var SAFE_MODULE_FILENAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\.json$/;
function readTackRoomModules() {
  const modulesDir = path.resolve(__dirname, "modules");
  if (!fs.existsSync(modulesDir)) return [];
  let realBase;
  try {
    realBase = fs.realpathSync(modulesDir);
  } catch {
    return [];
  }
  let dirEntries;
  try {
    dirEntries = fs.readdirSync(realBase, { withFileTypes: true });
  } catch {
    return [];
  }
  const results = [];
  for (const entry of dirEntries) {
    if (results.length >= MAX_DISCOVERED_MODULES) break;
    if (!entry.isFile() || !SAFE_MODULE_FILENAME_RE.test(entry.name)) continue;
    const candidate = path.resolve(realBase, entry.name);
    if (!candidate.startsWith(realBase + path.sep)) continue;
    try {
      const lstat = fs.lstatSync(candidate);
      if (!lstat.isFile() || lstat.isSymbolicLink() || lstat.size > MAX_MODULE_FILE_BYTES) {
        continue;
      }
      const rawText = fs.readFileSync(candidate, "utf8");
      const parsed = JSON.parse(rawText);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const obj = parsed;
      if (typeof obj.id !== "string" || typeof obj.name !== "string") continue;
      results.push({ filename: entry.name, manifest: obj });
    } catch {
    }
  }
  results.sort((a, b) => a.filename.localeCompare(b.filename));
  return results;
}
function readRustBlueprintFiles() {
  const baseDir = path.resolve(__dirname, "rust-server");
  const cargoPath = path.resolve(baseDir, "Cargo.toml");
  const mainPath = path.resolve(baseDir, "src", "main.rs");
  if (!cargoPath.startsWith(baseDir + path.sep) || !mainPath.startsWith(baseDir + path.sep)) {
    return null;
  }
  if (!fs.existsSync(cargoPath) || !fs.existsSync(mainPath)) return null;
  const realBase = fs.realpathSync(baseDir);
  const realCargo = fs.realpathSync(cargoPath);
  const realMain = fs.realpathSync(mainPath);
  if (!realCargo.startsWith(realBase + path.sep) || !realMain.startsWith(realBase + path.sep)) {
    return null;
  }
  const cargoStat = fs.statSync(realCargo);
  const mainStat = fs.statSync(realMain);
  if (!cargoStat.isFile() || !mainStat.isFile()) return null;
  if (cargoStat.size > MAX_RUST_BLUEPRINT_BYTES || mainStat.size > MAX_RUST_BLUEPRINT_BYTES) {
    return null;
  }
  if (rustBlueprintCache && rustBlueprintCache.cargoMtimeMs === cargoStat.mtimeMs && rustBlueprintCache.cargoSize === cargoStat.size && rustBlueprintCache.mainMtimeMs === mainStat.mtimeMs && rustBlueprintCache.mainSize === mainStat.size) {
    return {
      cargoToml: rustBlueprintCache.cargoToml,
      mainRs: rustBlueprintCache.mainRs
    };
  }
  const cargoToml = fs.readFileSync(realCargo, "utf8");
  const mainRs = fs.readFileSync(realMain, "utf8");
  rustBlueprintCache = {
    cargoMtimeMs: cargoStat.mtimeMs,
    cargoSize: cargoStat.size,
    mainMtimeMs: mainStat.mtimeMs,
    mainSize: mainStat.size,
    cargoToml,
    mainRs
  };
  return { cargoToml, mainRs };
}
async function createStableApp(options) {
  const prodMode = options?.prod ?? IS_PROD;
  const app = express();
  const httpServer = http.createServer(app);
  httpServer.headersTimeout = 1e4;
  httpServer.requestTimeout = 12e4;
  httpServer.keepAliveTimeout = 5e3;
  app.disable("x-powered-by");
  const isCloudRun = isCloudRunEnv();
  const rawTrustProxy = (process.env.TRUST_PROXY || "").trim().toLowerCase();
  const hasTrustProxy = rawTrustProxy === "true" || /^\d+$/.test(rawTrustProxy) && Number(rawTrustProxy) > 0 || Boolean(isCloudRun && rawTrustProxy !== "false" && rawTrustProxy !== "0");
  if (rawTrustProxy === "false" || rawTrustProxy === "0") {
    app.set("trust proxy", false);
  } else if (/^\d+$/.test(rawTrustProxy)) {
    app.set("trust proxy", Number(rawTrustProxy));
  } else if (rawTrustProxy === "true" || isCloudRun) {
    app.set("trust proxy", 1);
  }
  const isSameOriginRequest = (req) => {
    const originHeader = req.headers.origin;
    if (typeof originHeader === "string") {
      const originTrimmed = originHeader.trim();
      if (!originTrimmed || originTrimmed.toLowerCase() === "null") return false;
      let parsedOrigin;
      try {
        parsedOrigin = new URL(originTrimmed);
      } catch {
        return false;
      }
      if (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") return false;
      const hostRaw = String(req.headers.host || "").trim();
      if (!hostRaw) return false;
      const originHost = parsedOrigin.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
      const splitHostPort = (raw) => {
        if (raw.startsWith("[")) {
          const end = raw.indexOf("]");
          if (end < 0) return null;
          const rest = raw.slice(end + 1);
          return {
            host: raw.slice(1, end).replace(/\.+$/, "").toLowerCase(),
            port: rest.startsWith(":") ? rest.slice(1) : null
          };
        }
        const colonIdx = raw.lastIndexOf(":");
        if (colonIdx > -1 && !raw.slice(0, colonIdx).includes(":")) {
          return {
            host: raw.slice(0, colonIdx).replace(/\.+$/, "").toLowerCase(),
            port: raw.slice(colonIdx + 1)
          };
        }
        return { host: raw.replace(/\.+$/, "").toLowerCase(), port: null };
      };
      const parsedReqHost = splitHostPort(hostRaw);
      if (!parsedReqHost) return false;
      let effectiveReqHost = parsedReqHost.host;
      let effectiveReqPort = parsedReqHost.port;
      if (originHost !== effectiveReqHost && hasTrustProxy) {
        const fwdHostRaw = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
        const parsedFwd = fwdHostRaw ? splitHostPort(fwdHostRaw) : null;
        if (parsedFwd && parsedFwd.host === originHost && isAllowedRequestHost(fwdHostRaw)) {
          effectiveReqHost = parsedFwd.host;
          effectiveReqPort = parsedFwd.port;
        } else if (isCloudRun && isLoopbackHost(effectiveReqHost) && (() => {
          const cloudRunAllowed = getCloudRunAllowedHostnames();
          return cloudRunAllowed.size > 0 ? cloudRunAllowed.has(originHost) : originHost.endsWith(".run.app");
        })()) {
          effectiveReqHost = originHost;
          effectiveReqPort = null;
        }
      }
      if (originHost !== effectiveReqHost) return false;
      const originPort = parsedOrigin.port || (parsedOrigin.protocol === "https:" ? "443" : "80");
      let expectedPort;
      if (effectiveReqPort) {
        expectedPort = effectiveReqPort;
      } else if (hasTrustProxy) {
        const fwdProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
        if (fwdProto === "https") {
          expectedPort = "443";
        } else if (fwdProto === "http") {
          expectedPort = "80";
        } else if (req.secure || isCloudRun && parsedOrigin.protocol === "https:") {
          expectedPort = "443";
        } else {
          expectedPort = "80";
        }
      } else {
        expectedPort = "80";
      }
      if (!hasTrustProxy && parsedOrigin.protocol === "https:" && !effectiveReqPort) return false;
      return originPort === expectedPort;
    }
    const fetchSite = String(req.headers["sec-fetch-site"] || "").trim().toLowerCase();
    if (fetchSite === "cross-site") return false;
    return true;
  };
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(self), geolocation=(), payment=()");
    res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
    if (req.path === "/api" || req.path.startsWith("/api/")) {
      res.setHeader("Cache-Control", "no-store");
    }
    if (prodMode) {
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; connect-src 'self' https: http://127.0.0.1:* http://localhost:*; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'"
      );
    }
    next();
  });
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, version: APP_VERSION });
  });
  app.use("/api", (req, res, next) => {
    if (req.path === "/health") return next();
    const isMutating = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
    if (OPTIONAL_ACCESS_TOKEN) {
      const provided = String(req.headers["x-stable-token"] || "").trim();
      if (!provided || !timingSafeTokenMatch(OPTIONAL_ACCESS_TOKEN, provided)) {
        res.setHeader("X-Stable-Auth-Required", "1");
        res.status(401).json({ error: "Unauthorized: invalid access token.", authRequired: true });
        return;
      }
    } else {
      if (!isAllowedRequestHost(req.headers.host)) {
        res.status(403).json({
          error: "Untrusted Host header rejected when STABLE_ACCESS_TOKEN is unset."
        });
        return;
      }
      if (isMutating && !isSameOriginRequest(req)) {
        res.status(403).json({
          error: "Cross-origin API requests are blocked when STABLE_ACCESS_TOKEN is unset."
        });
        return;
      }
    }
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    if (!checkRateLimit(ip)) {
      res.status(429).json({ error: "Too many requests. Please wait a moment and try again." });
      return;
    }
    if (req.path === "/vault" || req.path.startsWith("/vault/")) {
      if (!checkVaultRateLimit(ip)) {
        res.status(429).json({ error: "Too many vault sync requests. Please wait a moment and try again." });
        return;
      }
    }
    const isVaultPush = req.method === "POST" && req.path === "/vault/push";
    if (isMutating) {
      if (isVaultPush) {
        if (!req.is("application/octet-stream")) {
          res.status(415).json({ error: "Content-Type must be application/octet-stream." });
          return;
        }
      } else if (!req.is("application/json")) {
        res.status(415).json({ error: "Content-Type must be application/json." });
        return;
      }
    }
    next();
  }, (req, res, next) => {
    const isMutating = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
    const isVaultPush = req.method === "POST" && req.path === "/vault/push";
    const isAudioTranscribe = req.method === "POST" && req.path === "/audio/transcriptions";
    const isChatRoute = req.method === "POST" && (req.path === "/chat/gemini" || req.path === "/chat/anthropic" || req.path === "/chat/openai");
    const routeLimitBytes = isVaultPush ? 32 * 1024 * 1024 : isChatRoute ? 24 * 1024 * 1024 : isAudioTranscribe ? 16 * 1024 * 1024 : 4 * 1024 * 1024;
    if (isMutating) {
      const rawContentLenHeader = req.headers["content-length"];
      const rawContentLen = typeof rawContentLenHeader === "string" && rawContentLenHeader.trim() !== "" ? Number(rawContentLenHeader.trim()) : NaN;
      const reserveBytes = Number.isFinite(rawContentLen) && rawContentLen >= 0 ? Math.min(Math.ceil(rawContentLen), routeLimitBytes) : routeLimitBytes;
      if (Number.isFinite(rawContentLen) && rawContentLen > routeLimitBytes) {
        res.status(413).json({ error: "Request payload exceeds route size limit." });
        return;
      }
      if (!tryReserveInflightBodyBytes(reserveBytes)) {
        res.status(503).json({ error: "Server memory budget busy. Please retry shortly." });
        return;
      }
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        releaseInflightBodyBytes(reserveBytes);
      };
      res.once("finish", release);
      res.once("close", release);
      const wrapNext = (err) => {
        if (err) release();
        next(err);
      };
      if (isVaultPush) {
        req.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15e3);
        res.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15e3);
        express.raw({ type: "application/octet-stream", limit: "32mb" })(req, res, wrapNext);
        return;
      }
      if (isAudioTranscribe) {
        req.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15e3);
        res.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15e3);
        express.json({ limit: "16mb" })(req, res, wrapNext);
        return;
      }
      if (isChatRoute) {
        express.json({ limit: "24mb" })(req, res, wrapNext);
        return;
      }
      express.json({ limit: "4mb" })(req, res, wrapNext);
      return;
    }
    next();
  });
  app.get("/api/rust-blueprint", (_req, res) => {
    try {
      const files = readRustBlueprintFiles();
      if (!files) {
        res.status(404).json({ error: "Rust server blueprint files not found." });
        return;
      }
      res.json(files);
    } catch {
      res.status(500).json({ error: "Failed to read Rust server blueprint files." });
    }
  });
  app.get("/api/modules", (_req, res) => {
    try {
      const modules = readTackRoomModules();
      res.json({ modules });
    } catch {
      res.status(500).json({ error: "Failed to scan /modules directory." });
    }
  });
  app.post("/api/test/gemini", async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: "Server busy handling active requests. Please try again shortly." });
      return;
    }
    const abortController = new AbortController();
    const timeoutTimer = setTimeout(() => abortController.abort(), UPSTREAM_CHAT_HEADER_TIMEOUT_MS);
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on("close", onClose);
    res.on("error", onClose);
    try {
      const body = req.body ?? {};
      const requestedModel = String(body.model || "gemini-3.5-flash-lite").trim();
      if (!isValidGeminiModelId(requestedModel)) {
        res.status(400).json({
          error: isDeprecatedGeminiModel(requestedModel) ? `Deprecated Gemini model "${requestedModel}" is not supported.` : 'Invalid Gemini model ID. Use a valid model name starting with "gemini-".'
        });
        return;
      }
      const model = requestedModel;
      const overrideKey = validateApiKeyString(
        typeof body.overrideApiKey === "string" ? body.overrideApiKey : typeof body.apiKey === "string" ? body.apiKey : void 0
      );
      const ai = createGeminiClient(overrideKey);
      await ai.interactions.create(
        {
          model,
          input: [{ type: "user_input", content: [{ type: "text", text: "Ping. Reply with ok." }] }],
          generation_config: { thinking_level: supportsGeminiMinimalThinking(model) ? "minimal" : "low" },
          stream: false,
          store: false
        },
        { fetch_options: { signal: abortController.signal } }
      );
      res.json({ ok: true, model });
    } catch (err) {
      if (abortController.signal.aborted || err?.name === "AbortError") {
        if (!res.destroyed && !res.writableEnded) {
          res.status(504).json({ error: "Gemini connection test timed out or was cancelled." });
        }
        return;
      }
      const statusCandidate = Number(err?.status ?? err?.statusCode);
      const status = Number.isInteger(statusCandidate) && statusCandidate >= 400 && statusCandidate <= 599 ? statusCandidate : 400;
      const message = err instanceof Error ? err.message : "Gemini connection test failed.";
      res.status(status).json({ error: sanitizeUpstreamError(message, status) });
    } finally {
      clearTimeout(timeoutTimer);
      res.off("close", onClose);
      res.off("error", onClose);
      releaseProxySlot();
    }
  });
  app.post("/api/models/gemini", async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: "Server busy handling active requests. Please try again shortly." });
      return;
    }
    try {
      const body = req.body ?? {};
      const overrideKey = validateApiKeyString(
        typeof body.overrideApiKey === "string" ? body.overrideApiKey : typeof body.apiKey === "string" ? body.apiKey : void 0
      );
      const apiKey = resolveGeminiApiKey(overrideKey);
      const pinned = await validateExternalOpenAiUrl("https://generativelanguage.googleapis.com", {
        hasApiKey: true
      });
      const allEntries = [];
      const seen = /* @__PURE__ */ new Set();
      let pageToken = "";
      for (let page = 0; page < 5; page += 1) {
        const targetUrl = new URL("https://generativelanguage.googleapis.com/v1beta/models");
        targetUrl.searchParams.set("pageSize", "1000");
        if (pageToken) targetUrl.searchParams.set("pageToken", pageToken);
        const upstream = await requestPinnedUpstream({
          target: targetUrl.toString(),
          method: "GET",
          headers: {
            Accept: "application/json",
            "x-goog-api-key": apiKey
          },
          signal: AbortSignal.timeout(UPSTREAM_GET_TIMEOUT_MS),
          pinned,
          headerTimeoutMs: UPSTREAM_GET_TIMEOUT_MS,
          idleTimeoutMs: UPSTREAM_GET_TIMEOUT_MS
        });
        const status = upstream.statusCode ?? 502;
        if (status < 200 || status >= 300) {
          const errText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_ERROR_BYTES).catch(() => "");
          res.status(status).json({ error: sanitizeUpstreamError(errText, status) });
          return;
        }
        const rawText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_JSON_BYTES);
        const parsedJson = JSON.parse(rawText);
        const normalized = normalizeDiscoveredModelsPayload(parsedJson);
        for (const entry of normalized.entries) {
          if (seen.has(entry.id)) continue;
          seen.add(entry.id);
          allEntries.push(entry);
        }
        if (typeof parsedJson?.nextPageToken === "string" && parsedJson.nextPageToken.trim()) {
          pageToken = parsedJson.nextPageToken.trim();
        } else {
          break;
        }
      }
      res.json({
        models: allEntries.map((e) => e.id),
        entries: allEntries
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to list Gemini models.";
      res.status(400).json({ error: sanitizeUpstreamError(msg, 400) });
    } finally {
      releaseProxySlot();
    }
  });
  app.post("/api/chat/gemini", async (req, res) => {
    req.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15e3);
    res.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15e3);
    if (!acquireProxySlot()) {
      res.status(503).json({ error: "Server busy handling active requests. Please try again shortly." });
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
    res.on("close", markClosed);
    res.on("error", markError);
    let requestTimer = null;
    let idleTimedOut = false;
    let maxDurationTimedOut = false;
    try {
      const body = req.body ?? {};
      const requestedModel = String(body.model || "gemini-3.5-flash-lite").trim();
      if (!isValidGeminiModelId(requestedModel)) {
        res.status(400).json({
          error: isDeprecatedGeminiModel(requestedModel) ? `Deprecated Gemini model "${requestedModel}" is not supported.` : 'Invalid Gemini model ID. Use a valid model name starting with "gemini-".'
        });
        return;
      }
      const overrideKey = validateApiKeyString(
        typeof body.overrideApiKey === "string" ? body.overrideApiKey : typeof body.apiKey === "string" ? body.apiKey : void 0
      );
      const ai = createGeminiClient(overrideKey);
      const model = requestedModel;
      const phiRaw = typeof body.postHistoryInstructions === "string" ? body.postHistoryInstructions.trim() : "";
      if (phiRaw.length > MAX_MESSAGE_CONTENT_CHARS) {
        res.status(413).json({ error: "Post-history instructions exceed maximum allowed length." });
        return;
      }
      let systemInstruction = String(body.systemInstruction || "").trim();
      if (systemInstruction.length > MAX_MESSAGE_CONTENT_CHARS) {
        res.status(413).json({ error: "System instruction exceeds maximum allowed length." });
        return;
      }
      if (phiRaw && systemInstruction.endsWith(phiRaw)) {
        systemInstruction = systemInstruction.slice(0, systemInstruction.length - phiRaw.length).trimEnd();
      }
      if (Array.isArray(body.messages) && body.messages.length > MAX_MESSAGES_COUNT) {
        res.status(413).json({ error: "Message history exceeds maximum turn limit." });
        return;
      }
      const messages = Array.isArray(body.messages) ? body.messages.filter(
        (m) => Boolean(m && typeof m === "object")
      ) : [];
      for (const m of messages) {
        if (String(m.content || "").length > MAX_MESSAGE_CONTENT_CHARS) {
          res.status(413).json({ error: "A message exceeds maximum allowed length." });
          return;
        }
      }
      const geminiTurns = phiRaw ? [...messages, { role: "system", content: phiRaw }] : messages;
      const rawThinking = String(body.thinkingLevel || "low");
      const requestReasoning = body.requestReasoning !== false;
      const shouldStream = body.stream !== false;
      const seed = typeof body.seed === "number" && Number.isFinite(body.seed) && body.seed > 0 && body.seed <= Number.MAX_SAFE_INTEGER ? Math.floor(body.seed) : void 0;
      let thinkingLevel;
      if (!requestReasoning) {
        thinkingLevel = supportsGeminiMinimalThinking(model) ? "minimal" : "low";
      } else if (rawThinking === "minimal") {
        thinkingLevel = supportsGeminiMinimalThinking(model) ? "minimal" : "low";
      } else if (rawThinking === "xhigh") {
        thinkingLevel = isGeminiXhighModel(model) ? "xhigh" : "high";
      } else if (rawThinking === "low" || rawThinking === "medium" || rawThinking === "high") {
        thinkingLevel = rawThinking;
      } else {
        thinkingLevel = "low";
      }
      const genConfig = {};
      if (thinkingLevel) genConfig.thinking_level = thinkingLevel;
      if (requestReasoning) genConfig.thinking_summaries = "auto";
      if (seed !== void 0) genConfig.seed = seed;
      if (!isGeminiNoSamplingOverride(model)) {
        if (typeof body.temperature === "number" && Number.isFinite(body.temperature) && body.temperature >= 0) {
          genConfig.temperature = Math.min(2, body.temperature);
        }
        if (typeof body.topP === "number" && Number.isFinite(body.topP) && body.topP >= 0) {
          genConfig.top_p = Math.min(1, body.topP);
        }
      }
      if (typeof body.maxTokens === "number" && Number.isFinite(body.maxTokens) && body.maxTokens > 0) {
        genConfig.max_output_tokens = Math.min(65536, Math.floor(body.maxTokens));
      }
      if (Array.isArray(body.stopStrings)) {
        const cleanedStops = body.stopStrings.filter((s) => typeof s === "string" && s.trim().length > 0).map((s) => s.slice(0, 256)).slice(0, 16);
        if (cleanedStops.length > 0) genConfig.stop_sequences = cleanedStops;
      }
      const extraGemini = sanitizeAdditionalParams(body.additionalParams);
      for (const [k, v] of Object.entries(extraGemini)) {
        genConfig[k] = v;
      }
      const describeGeminiIncompleteStatus = (status, errors) => {
        if (typeof status !== "string" || !status || status === "completed") return null;
        if (status === "incomplete") {
          return "Gemini stopped early before finishing (max output limit reached or output truncated). Increase Response Length in System or set it to 0 for model max.";
        }
        if (status === "budget_exceeded") {
          return "Gemini stopped generation because the request budget was exceeded.";
        }
        if (status === "cancelled") {
          return "Gemini cancelled the generation before completing.";
        }
        if (status === "requires_action") {
          return "Gemini stopped waiting for an unsupported tool action.";
        }
        if (status === "requires_continuation") {
          return "Gemini reached its continuation limit before finishing the response.";
        }
        if (status === "failed") {
          if (Array.isArray(errors)) {
            const firstMsg = errors.filter((e) => Boolean(e && typeof e === "object")).map((e) => typeof e.message === "string" && e.message.trim() ? e.message.trim() : typeof e.code === "string" ? e.code.trim() : "").find(Boolean);
            if (firstMsg) return `Gemini failed before completing: ${firstMsg}`;
          }
          return "Gemini reported that the generation failed before completing.";
        }
        if (status === "in_progress" || status === "queued") {
          return "Upstream Gemini stream disconnected before completing.";
        }
        return `Gemini stopped early with status "${status}".`;
      };
      if (!shouldStream) {
        requestTimer = setTimeout(() => abortController.abort(), UPSTREAM_CHAT_HEADER_TIMEOUT_MS);
        const steps = buildInteractionSteps(geminiTurns);
        const result = await ai.interactions.create(
          {
            model,
            input: steps,
            system_instruction: systemInstruction || void 0,
            generation_config: Object.keys(genConfig).length > 0 ? genConfig : void 0,
            stream: false,
            store: false
          },
          { fetch_options: { signal: abortController.signal } }
        );
        const extractNodeText = (node) => {
          if (!node) return "";
          if (typeof node === "string") return node;
          if (Array.isArray(node)) return node.map(extractNodeText).join("");
          if (typeof node === "object" && "text" in node && typeof node.text === "string") {
            return node.text;
          }
          return "";
        };
        const rawOutputs = result.outputs;
        let outputText = result.output_text ?? "";
        if (!outputText && Array.isArray(rawOutputs)) {
          outputText = rawOutputs.filter((o) => o && (o.type === "text" || o.type === void 0)).map((o) => extractNodeText(o.text) || extractNodeText(o.content)).filter(Boolean).join("");
        }
        const fromSteps = requestReasoning ? (result.steps ?? []).filter((s) => s.type === "thought").map((s) => extractNodeText(s.summary)).filter(Boolean).join("\n\n") : "";
        const reasoningText = requestReasoning ? fromSteps || (Array.isArray(rawOutputs) ? rawOutputs.filter((o) => o && (o.type === "thought" || o.type === "thought_summary")).map((o) => extractNodeText(o.summary) || extractNodeText(o.text) || extractNodeText(o.content)).filter(Boolean).join("\n\n") : "") : "";
        const statusErr = describeGeminiIncompleteStatus(
          result.status,
          result.errors
        );
        const rawUsage = result;
        const promptTokens = typeof rawUsage.usage?.total_input_tokens === "number" ? rawUsage.usage.total_input_tokens : typeof rawUsage.usageMetadata?.promptTokenCount === "number" ? rawUsage.usageMetadata.promptTokenCount : void 0;
        const completionTokens = typeof rawUsage.usage?.total_output_tokens === "number" ? rawUsage.usage.total_output_tokens : typeof rawUsage.usageMetadata?.responseTokenCount === "number" ? rawUsage.usageMetadata.responseTokenCount : void 0;
        const usagePayload = promptTokens !== void 0 || completionTokens !== void 0 ? {
          ...promptTokens !== void 0 ? { promptTokens } : {},
          ...completionTokens !== void 0 ? { completionTokens } : {}
        } : void 0;
        res.json({
          delta: outputText,
          reasoning: reasoningText,
          done: true,
          ...usagePayload ? { usage: usagePayload } : {},
          ...statusErr ? { error: sanitizeUpstreamError(statusErr, 502) } : {}
        });
        return;
      }
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();
      const safeWrite = (chunk) => {
        if (closed || res.destroyed || res.writableEnded) return;
        try {
          res.write(chunk);
        } catch {
          closed = true;
        }
      };
      safeWrite(": connected\n\n");
      const keepAliveTimer = setInterval(() => {
        safeWrite(": keepalive\n\n");
      }, 1e4);
      const streamStartedAt = Date.now();
      let idleTimer = null;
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
            system_instruction: systemInstruction || void 0,
            generation_config: Object.keys(genConfig).length > 0 ? genConfig : void 0,
            stream: true,
            store: false
          },
          { fetch_options: { signal: abortController.signal } }
        );
        let streamErrorMsg = null;
        let streamedThoughtDeltaInCurrentStep = false;
        let sawInteractionLifecycle = false;
        let latestInteractionStatus;
        let latestInteractionErrors;
        let latestUsage;
        const recordEventUsage = (u) => {
          if (!u || typeof u !== "object") return;
          const rec = u;
          const p = typeof rec.total_input_tokens === "number" ? rec.total_input_tokens : typeof rec.promptTokenCount === "number" ? rec.promptTokenCount : void 0;
          const c = typeof rec.total_output_tokens === "number" ? rec.total_output_tokens : typeof rec.responseTokenCount === "number" ? rec.responseTokenCount : void 0;
          if (p !== void 0 || c !== void 0) {
            latestUsage = {
              ...p !== void 0 ? { promptTokens: p } : {},
              ...c !== void 0 ? { completionTokens: c } : {}
            };
          }
        };
        for await (const event of stream) {
          resetIdleTimer();
          if (closed || res.destroyed) break;
          if (Date.now() - streamStartedAt > UPSTREAM_STREAM_MAX_DURATION_MS) {
            streamErrorMsg = "Upstream stream exceeded maximum duration.";
            break;
          }
          if (event.event_type === "interaction.created") {
            sawInteractionLifecycle = true;
            latestInteractionStatus = event.interaction?.status;
            latestInteractionErrors = event.interaction?.errors;
            recordEventUsage(event.interaction?.usage);
          } else if (event.event_type === "interaction.status_update") {
            sawInteractionLifecycle = true;
            latestInteractionStatus = event.status;
          } else if (event.event_type === "interaction.completed") {
            sawInteractionLifecycle = true;
            latestInteractionStatus = event.interaction?.status;
            latestInteractionErrors = event.interaction?.errors;
            recordEventUsage(event.interaction?.usage);
          } else if (event.event_type === "step.start") {
            streamedThoughtDeltaInCurrentStep = false;
          } else if (event.event_type === "step.delta") {
            const deltaObj = event.delta;
            const extractText = (node) => {
              if (!node) return "";
              if (typeof node === "string") return node;
              if (Array.isArray(node)) {
                return node.map((c) => {
                  if (typeof c === "string") return c;
                  if (c && typeof c === "object" && "text" in c && typeof c.text === "string") {
                    return c.text;
                  }
                  return "";
                }).join("");
              }
              if (typeof node === "object" && "text" in node && typeof node.text === "string") {
                return node.text;
              }
              return "";
            };
            if (deltaObj.type === "text") {
              const outChunk = extractText(deltaObj.text) || extractText(deltaObj.content);
              if (outChunk) {
                safeWrite(`data: ${JSON.stringify({ delta: outChunk })}

`);
              }
            } else if (requestReasoning && (deltaObj.type === "thought" || deltaObj.type === "thought_summary")) {
              const thoughtText = extractText(deltaObj.text) || extractText(deltaObj.content) || extractText(deltaObj.summary);
              if (thoughtText) {
                streamedThoughtDeltaInCurrentStep = true;
                safeWrite(`data: ${JSON.stringify({ reasoning: thoughtText })}

`);
              } else {
                safeWrite(": thinking\n\n");
              }
            } else {
              safeWrite(": thinking\n\n");
            }
          } else if (event.event_type === "step.stop" && requestReasoning) {
            if (!streamedThoughtDeltaInCurrentStep) {
              const stepObj = event.step;
              if (stepObj?.type === "thought" && Array.isArray(stepObj.summary)) {
                const sumText = stepObj.summary.filter((c) => Boolean(c && typeof c === "object")).map((c) => typeof c.text === "string" ? c.text : "").join("");
                if (sumText) {
                  safeWrite(`data: ${JSON.stringify({ reasoning: sumText })}

`);
                }
              }
            }
            streamedThoughtDeltaInCurrentStep = false;
          } else if (event.event_type === "error") {
            const errObj = event.error;
            streamErrorMsg = errObj?.message || (errObj?.code ? `Gemini error (${errObj.code}).` : "Gemini stream returned an error.");
            break;
          }
        }
        if (!streamErrorMsg && sawInteractionLifecycle) {
          streamErrorMsg = describeGeminiIncompleteStatus(
            latestInteractionStatus,
            latestInteractionErrors
          );
        }
        if (!closed && !res.destroyed && !res.writableEnded) {
          if (streamErrorMsg) {
            safeWrite(`data: ${JSON.stringify({ error: sanitizeUpstreamError(streamErrorMsg, 502) })}

`);
          } else {
            if (latestUsage) {
              safeWrite(`data: ${JSON.stringify({ usage: latestUsage })}

`);
            }
            safeWrite(`data: ${JSON.stringify({ done: true })}

`);
          }
          res.end();
        }
      } finally {
        clearInterval(keepAliveTimer);
        if (idleTimer) clearTimeout(idleTimer);
      }
    } catch (err) {
      if (closed) {
        if (!res.destroyed && !res.writableEnded) res.end();
        return;
      }
      const message = err instanceof Error ? err.message : "Gemini streaming request failed.";
      const abortMessage = idleTimedOut ? "Upstream Gemini stream timed out due to inactivity." : maxDurationTimedOut ? "Upstream stream exceeded maximum duration." : null;
      if (!abortMessage && (abortController.signal.aborted || err?.name === "AbortError")) {
        if (!res.destroyed && !res.writableEnded) res.end();
        return;
      }
      const finalMessage = abortMessage || message;
      if (!res.headersSent) {
        const status = /maximum allowed length|invalid HTTP header|Unsupported Gemini/i.test(finalMessage) ? 400 : 500;
        res.status(status).json({ error: sanitizeUpstreamError(finalMessage, status) });
      } else if (!closed && !res.destroyed && !res.writableEnded) {
        try {
          res.write(`data: ${JSON.stringify({ error: sanitizeUpstreamError(finalMessage, 500) })}

`);
          res.end();
        } catch {
        }
      }
    } finally {
      if (requestTimer) clearTimeout(requestTimer);
      res.off("close", markClosed);
      res.off("error", markError);
      releaseProxySlot();
    }
  });
  const ANTHROPIC_API_VERSION = "2023-06-01";
  const ANTHROPIC_SUPPORTED_IMAGE_MIMES = /* @__PURE__ */ new Set([
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif"
  ]);
  const buildAnthropicMessages = (rawMessages) => {
    const budget = { count: MAX_TOTAL_ATTACHMENTS };
    const cleaned = [];
    for (const item of rawMessages) {
      if (!item || typeof item !== "object") continue;
      const rec = item;
      const rawText = String(rec.content || "").trim();
      const attachments = sanitizeTurnAttachments(rec.attachments, budget).filter(
        (a) => ANTHROPIC_SUPPORTED_IMAGE_MIMES.has(a.mimeType)
      );
      if (!rawText && attachments.length === 0) continue;
      const role = rec.role === "assistant" ? "assistant" : "user";
      const content = rec.role === "system" && rawText ? `[System Note]
${rawText}` : rawText;
      cleaned.push({ role, content, attachments });
    }
    const merged = [];
    for (const turn of cleaned) {
      const prev = merged[merged.length - 1];
      if (prev && prev.role === turn.role) {
        if (turn.content) {
          prev.content = prev.content ? `${prev.content}

${turn.content}` : turn.content;
        }
        if (turn.attachments.length > 0) {
          prev.attachments = [...prev.attachments, ...turn.attachments];
        }
      } else {
        merged.push({ ...turn, attachments: [...turn.attachments] });
      }
    }
    if (merged.length === 0) {
      merged.push({ role: "user", content: "[Begin the scene]", attachments: [] });
    }
    if (merged[0].role === "assistant") {
      merged.unshift({ role: "user", content: "[Scene opens]", attachments: [] });
    }
    return merged.map((turn) => {
      if (turn.role !== "user" || turn.attachments.length === 0) {
        return { role: turn.role, content: turn.content || " " };
      }
      const blocks = [];
      for (const att of turn.attachments) {
        blocks.push({
          type: "image",
          source: {
            type: "base64",
            media_type: att.mimeType,
            data: att.dataBase64
          }
        });
      }
      if (turn.content) {
        blocks.push({ type: "text", text: turn.content });
      }
      return { role: "user", content: blocks };
    });
  };
  app.post("/api/test/anthropic", async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: "Server busy handling active requests. Please try again shortly." });
      return;
    }
    try {
      const body = req.body ?? {};
      const cleanKey = validateApiKeyString(typeof body.apiKey === "string" ? body.apiKey : void 0);
      if (!cleanKey) {
        res.status(400).json({ error: "Anthropic API key is required." });
        return;
      }
      const rawModel = String(body.model || "claude-sonnet-5-6").trim();
      if (!rawModel || rawModel.length > MAX_MODEL_NAME_CHARS) {
        res.status(400).json({ error: "Invalid Anthropic model name." });
        return;
      }
      const pinned = await validateExternalOpenAiUrl(String(body.baseUrl || "https://api.anthropic.com"), {
        hasApiKey: true
      });
      const target = buildEndpointTarget(pinned.url, (cleanPath) => {
        if (cleanPath.endsWith("/v1/messages") || cleanPath.endsWith("/messages")) return cleanPath;
        return cleanPath.endsWith("/v1") ? `${cleanPath}/messages` : `${cleanPath}/v1/messages`;
      });
      const upstream = await requestPinnedUpstream({
        target,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "x-api-key": cleanKey,
          "anthropic-version": ANTHROPIC_API_VERSION
        },
        body: JSON.stringify({
          model: rawModel,
          max_tokens: 16,
          messages: [{ role: "user", content: "Ping. Reply with ok." }]
        }),
        signal: AbortSignal.timeout(UPSTREAM_GET_TIMEOUT_MS),
        pinned,
        headerTimeoutMs: UPSTREAM_GET_TIMEOUT_MS,
        idleTimeoutMs: UPSTREAM_GET_TIMEOUT_MS
      });
      const status = upstream.statusCode ?? 502;
      if (status < 200 || status >= 300) {
        const errText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_ERROR_BYTES).catch(() => "");
        res.status(status).json({ error: sanitizeUpstreamError(errText, status) });
        return;
      }
      res.json({ ok: true, model: rawModel });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Anthropic connection test failed.";
      res.status(400).json({ error: sanitizeUpstreamError(msg, 400) });
    } finally {
      releaseProxySlot();
    }
  });
  app.post("/api/models/anthropic", async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: "Server busy handling active requests. Please try again shortly." });
      return;
    }
    try {
      const body = req.body ?? {};
      const cleanKey = validateApiKeyString(typeof body.apiKey === "string" ? body.apiKey : void 0);
      if (!cleanKey) {
        res.status(400).json({ error: "Anthropic API key is required." });
        return;
      }
      const pinned = await validateExternalOpenAiUrl(String(body.baseUrl || "https://api.anthropic.com"), {
        hasApiKey: true
      });
      const allEntries = [];
      const seen = /* @__PURE__ */ new Set();
      let afterId = "";
      for (let page = 0; page < 5; page += 1) {
        const target = buildEndpointTarget(pinned.url, (cleanPath) => {
          const base = cleanPath.endsWith("/v1") ? `${cleanPath}/models` : `${cleanPath}/v1/models`;
          return base;
        });
        const pageUrl = new URL(target);
        pageUrl.searchParams.set("limit", "1000");
        if (afterId) pageUrl.searchParams.set("after_id", afterId);
        const upstream = await requestPinnedUpstream({
          target: pageUrl.toString(),
          method: "GET",
          headers: {
            Accept: "application/json",
            "x-api-key": cleanKey,
            "anthropic-version": ANTHROPIC_API_VERSION
          },
          signal: AbortSignal.timeout(UPSTREAM_GET_TIMEOUT_MS),
          pinned,
          headerTimeoutMs: UPSTREAM_GET_TIMEOUT_MS,
          idleTimeoutMs: UPSTREAM_GET_TIMEOUT_MS
        });
        const status = upstream.statusCode ?? 502;
        if (status < 200 || status >= 300) {
          const errText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_ERROR_BYTES).catch(() => "");
          res.status(status).json({ error: sanitizeUpstreamError(errText, status) });
          return;
        }
        const rawText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_JSON_BYTES);
        const parsedJson = JSON.parse(rawText);
        const normalized = normalizeDiscoveredModelsPayload(parsedJson);
        for (const entry of normalized.entries) {
          if (seen.has(entry.id)) continue;
          seen.add(entry.id);
          allEntries.push(entry);
        }
        if (parsedJson?.has_more === true && typeof parsedJson?.last_id === "string" && parsedJson.last_id.trim()) {
          afterId = parsedJson.last_id.trim();
        } else {
          break;
        }
      }
      res.json({
        models: allEntries.map((e) => e.id),
        entries: allEntries
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to list Anthropic models.";
      res.status(400).json({ error: sanitizeUpstreamError(msg, 400) });
    } finally {
      releaseProxySlot();
    }
  });
  app.post("/api/chat/anthropic", async (req, res) => {
    req.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15e3);
    res.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15e3);
    if (!acquireProxySlot()) {
      res.status(503).json({ error: "Server busy handling active requests. Please try again shortly." });
      return;
    }
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on("close", onClose);
    try {
      const body = req.body ?? {};
      const cleanKey = validateApiKeyString(typeof body.apiKey === "string" ? body.apiKey : void 0);
      if (!cleanKey) {
        res.status(400).json({ error: "Anthropic API key is required." });
        return;
      }
      const rawModel = String(body.model || "claude-sonnet-5-6").trim();
      if (!rawModel || rawModel.length > MAX_MODEL_NAME_CHARS) {
        res.status(400).json({ error: "Invalid Anthropic model name." });
        return;
      }
      const pinned = await validateExternalOpenAiUrl(String(body.baseUrl || "https://api.anthropic.com"), {
        hasApiKey: true
      });
      const target = buildEndpointTarget(pinned.url, (cleanPath) => {
        if (cleanPath.endsWith("/v1/messages") || cleanPath.endsWith("/messages")) return cleanPath;
        return cleanPath.endsWith("/v1") ? `${cleanPath}/messages` : `${cleanPath}/v1/messages`;
      });
      const sysRaw = typeof body.systemInstruction === "string" ? body.systemInstruction.trim() : "";
      const phiRaw = typeof body.postHistoryInstructions === "string" ? body.postHistoryInstructions.trim() : "";
      if (sysRaw.length > MAX_MESSAGE_CONTENT_CHARS || phiRaw.length > MAX_MESSAGE_CONTENT_CHARS) {
        res.status(413).json({ error: "System instruction exceeds maximum allowed length." });
        return;
      }
      if (Array.isArray(body.messages) && body.messages.length > MAX_MESSAGES_COUNT) {
        res.status(413).json({ error: "Message history exceeds maximum turn limit." });
        return;
      }
      const rawMessages = Array.isArray(body.messages) ? body.messages : [];
      for (const m of rawMessages) {
        if (m && typeof m === "object" && String(m.content || "").length > MAX_MESSAGE_CONTENT_CHARS) {
          res.status(413).json({ error: "A message exceeds maximum allowed length." });
          return;
        }
      }
      const enablePromptCaching = body.enablePromptCaching !== false;
      const shouldStream = body.stream !== false;
      const maxTokensRaw = typeof body.maxTokens === "number" && Number.isFinite(body.maxTokens) && body.maxTokens > 0 ? Math.min(64e3, Math.floor(body.maxTokens)) : 2048;
      const thinkingBudget = typeof body.thinkingBudgetTokens === "number" && Number.isFinite(body.thinkingBudgetTokens) && body.thinkingBudgetTokens >= 1024 ? Math.min(32e3, Math.floor(body.thinkingBudgetTokens)) : 0;
      const effectiveMaxTokens = thinkingBudget > 0 ? Math.max(maxTokensRaw, thinkingBudget + 1024) : maxTokensRaw;
      const systemBlocks = [];
      let baseSys = sysRaw;
      if (phiRaw && baseSys.endsWith(phiRaw)) {
        baseSys = baseSys.slice(0, baseSys.length - phiRaw.length).trimEnd();
      }
      if (baseSys) {
        systemBlocks.push({
          type: "text",
          text: baseSys,
          ...enablePromptCaching ? { cache_control: { type: "ephemeral" } } : {}
        });
      }
      if (phiRaw) {
        systemBlocks.push({ type: "text", text: phiRaw });
      }
      const payload = {
        model: rawModel,
        max_tokens: effectiveMaxTokens,
        stream: shouldStream,
        messages: buildAnthropicMessages(rawMessages)
      };
      if (systemBlocks.length > 0) {
        payload.system = systemBlocks;
      }
      if (thinkingBudget > 0) {
        payload.thinking = { type: "enabled", budget_tokens: thinkingBudget };
      } else {
        if (typeof body.temperature === "number" && Number.isFinite(body.temperature) && body.temperature >= 0) {
          payload.temperature = Math.min(1, body.temperature);
        }
        if (typeof body.topP === "number" && Number.isFinite(body.topP) && body.topP >= 0) {
          payload.top_p = Math.min(1, body.topP);
        }
      }
      const rawStops = Array.isArray(body.stopStrings) ? body.stopStrings : [];
      if (rawStops.length > 0) {
        const cleanedStops = rawStops.filter((s) => typeof s === "string" && s.trim().length > 0).map((s) => s.slice(0, 256)).slice(0, 16);
        if (cleanedStops.length > 0) payload.stop_sequences = cleanedStops;
      }
      const extraAnthropic = sanitizeAdditionalParams(body.additionalParams);
      for (const [k, v] of Object.entries(extraAnthropic)) {
        payload[k] = v;
      }
      const upstream = await requestPinnedUpstream({
        target,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: shouldStream ? "text/event-stream" : "application/json",
          "x-api-key": cleanKey,
          "anthropic-version": ANTHROPIC_API_VERSION
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
        pinned
      });
      const upstreamStatus = upstream.statusCode ?? 502;
      if (upstreamStatus < 200 || upstreamStatus >= 300) {
        const errText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_ERROR_BYTES).catch(() => "");
        res.status(upstreamStatus).json({ error: sanitizeUpstreamError(errText, upstreamStatus) });
        return;
      }
      if (!shouldStream) {
        const rawJson = await readNodeBodyCapped(upstream, MAX_UPSTREAM_JSON_BYTES);
        const json = JSON.parse(rawJson);
        const contentBlocks = Array.isArray(json.content) ? json.content : [];
        const delta = contentBlocks.filter((b) => b && b.type === "text" && typeof b.text === "string").map((b) => b.text).join("");
        const reasoning = contentBlocks.filter((b) => b && b.type === "thinking" && typeof b.thinking === "string").map((b) => b.thinking).join("\n\n");
        const p = typeof json.usage?.input_tokens === "number" ? json.usage.input_tokens : void 0;
        const c = typeof json.usage?.output_tokens === "number" ? json.usage.output_tokens : void 0;
        res.json({
          delta,
          reasoning,
          done: true,
          ...p !== void 0 || c !== void 0 ? {
            usage: {
              ...p !== void 0 ? { promptTokens: p } : {},
              ...c !== void 0 ? { completionTokens: c } : {}
            }
          } : {}
        });
        return;
      }
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();
      let closed = false;
      const safeSseWrite = (chunk) => {
        if (closed || res.destroyed || res.writableEnded) return;
        try {
          res.write(chunk);
        } catch {
          closed = true;
        }
      };
      safeSseWrite(": connected\n\n");
      const keepAliveTimer = setInterval(() => safeSseWrite(": keepalive\n\n"), 1e4);
      const decoder = new TextDecoder();
      let buffer = "";
      let streamError = null;
      let sawStop = false;
      let promptTokens;
      let completionTokens;
      const streamStartedAt = Date.now();
      const processLine = (rawLine) => {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) return;
        const dataStr = line.slice(5).trim();
        if (!dataStr) return;
        try {
          const ev = JSON.parse(dataStr);
          if (ev.type === "error") {
            streamError = sanitizeUpstreamError(ev.error?.message || "Anthropic stream error.", 502);
            return;
          }
          if (ev.type === "message_start" && ev.message?.usage) {
            if (typeof ev.message.usage.input_tokens === "number") {
              promptTokens = ev.message.usage.input_tokens;
            }
            if (typeof ev.message.usage.output_tokens === "number") {
              completionTokens = ev.message.usage.output_tokens;
            }
          } else if (ev.type === "content_block_delta" && ev.delta) {
            if (ev.delta.type === "thinking_delta" && typeof ev.delta.thinking === "string" && ev.delta.thinking) {
              safeSseWrite(`data: ${JSON.stringify({ reasoning: ev.delta.thinking })}

`);
            } else if (ev.delta.type === "text_delta" && typeof ev.delta.text === "string" && ev.delta.text) {
              safeSseWrite(`data: ${JSON.stringify({ delta: ev.delta.text })}

`);
            }
          } else if (ev.type === "message_delta" && ev.usage) {
            if (typeof ev.usage.input_tokens === "number") promptTokens = ev.usage.input_tokens;
            if (typeof ev.usage.output_tokens === "number") completionTokens = ev.usage.output_tokens;
          } else if (ev.type === "message_stop") {
            sawStop = true;
          }
        } catch {
        }
      };
      const abortHandler = () => upstream.destroy();
      controller.signal.addEventListener("abort", abortHandler, { once: true });
      try {
        for await (const rawChunk of upstream) {
          if (controller.signal.aborted || res.destroyed) break;
          if (Date.now() - streamStartedAt > UPSTREAM_STREAM_MAX_DURATION_MS) {
            upstream.destroy();
            streamError = "Upstream stream exceeded maximum duration.";
            break;
          }
          const bufChunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
          buffer += decoder.decode(bufChunk, { stream: true });
          if (Buffer.byteLength(buffer, "utf8") > MAX_SSE_BUFFER_BYTES) {
            upstream.destroy();
            streamError = "Upstream stream chunk exceeded safety limit.";
            break;
          }
          let lineStart = 0;
          while (true) {
            const nl = buffer.indexOf("\n", lineStart);
            if (nl === -1) break;
            processLine(buffer.slice(lineStart, nl));
            lineStart = nl + 1;
            if (streamError || sawStop) break;
          }
          if (lineStart > 0) buffer = buffer.slice(lineStart);
          if (streamError || sawStop) {
            upstream.destroy();
            break;
          }
        }
        if (!controller.signal.aborted && !sawStop && !streamError) {
          buffer += decoder.decode();
          if (buffer.trim()) processLine(buffer);
        }
      } finally {
        clearInterval(keepAliveTimer);
        controller.signal.removeEventListener("abort", abortHandler);
        upstream.destroy();
      }
      if (!res.destroyed && !res.writableEnded) {
        if (streamError) {
          safeSseWrite(`data: ${JSON.stringify({ error: streamError })}

`);
        } else {
          if (promptTokens !== void 0 || completionTokens !== void 0) {
            safeSseWrite(
              `data: ${JSON.stringify({
                usage: {
                  ...promptTokens !== void 0 ? { promptTokens } : {},
                  ...completionTokens !== void 0 ? { completionTokens } : {}
                }
              })}

`
            );
          }
          safeSseWrite(`data: ${JSON.stringify({ done: true })}

`);
        }
        res.end();
      }
    } catch (err) {
      if (err.name === "AbortError") {
        if (!res.destroyed && !res.writableEnded) res.end();
        return;
      }
      const msg = err instanceof Error ? err.message : "Anthropic proxy request failed.";
      if (!res.headersSent) {
        res.status(400).json({ error: sanitizeUpstreamError(msg, 400) });
      } else if (!res.destroyed && !res.writableEnded) {
        try {
          res.write(`data: ${JSON.stringify({ error: sanitizeUpstreamError(msg, 400) })}

`);
          res.end();
        } catch {
        }
      }
    } finally {
      res.off("close", onClose);
      releaseProxySlot();
    }
  });
  app.post("/api/models/openai", async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: "Server busy handling active requests. Please try again shortly." });
      return;
    }
    try {
      const { baseUrl, apiKey } = req.body ?? {};
      const cleanKey = validateApiKeyString(typeof apiKey === "string" ? apiKey : void 0);
      const hasApiKey = Boolean(cleanKey);
      const pinned = await validateExternalOpenAiUrl(String(baseUrl || ""), { hasApiKey });
      const target = buildEndpointTarget(
        pinned.url,
        (p) => resolveOpenAiSubpath(p, "models", pinned.url.hostname)
      );
      const headers = { Accept: "application/json" };
      if (cleanKey) {
        headers.Authorization = `Bearer ${cleanKey}`;
      }
      const upstream = await requestPinnedUpstream({
        target,
        method: "GET",
        headers,
        signal: AbortSignal.timeout(UPSTREAM_GET_TIMEOUT_MS),
        pinned,
        headerTimeoutMs: UPSTREAM_GET_TIMEOUT_MS,
        idleTimeoutMs: UPSTREAM_GET_TIMEOUT_MS
      });
      const status = upstream.statusCode ?? 502;
      if (status < 200 || status >= 300) {
        const errText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_ERROR_BYTES).catch(() => "");
        res.status(status).json({ error: sanitizeUpstreamError(errText, status) });
        return;
      }
      const text = await readNodeBodyCapped(upstream, MAX_UPSTREAM_JSON_BYTES);
      const parsedJson = JSON.parse(text);
      const normalized = normalizeDiscoveredModelsPayload(parsedJson);
      res.json({ models: normalized.models, entries: normalized.entries });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to list models.";
      res.status(400).json({ error: sanitizeUpstreamError(msg, 400) });
    } finally {
      releaseProxySlot();
    }
  });
  app.post("/api/chat/openai", async (req, res) => {
    req.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15e3);
    res.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15e3);
    if (!acquireProxySlot()) {
      res.status(503).json({ error: "Server busy handling active requests. Please try again shortly." });
      return;
    }
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on("close", onClose);
    try {
      const body = req.body ?? {};
      const cleanKey = validateApiKeyString(typeof body.apiKey === "string" ? body.apiKey : void 0);
      const hasApiKey = Boolean(cleanKey);
      const pinned = await validateExternalOpenAiUrl(String(body.baseUrl || ""), { hasApiKey });
      const instructPrompt = typeof body.instructPrompt === "string" && body.instructPrompt.trim() ? body.instructPrompt : typeof body.prompt === "string" && body.prompt.trim() ? body.prompt : "";
      if (instructPrompt.length > MAX_MESSAGE_CONTENT_CHARS) {
        res.status(413).json({ error: "Prompt exceeds maximum allowed length." });
        return;
      }
      const target = buildEndpointTarget(pinned.url, (cleanPath) => {
        const baseIsCompletions = cleanPath.endsWith("/completions") && !cleanPath.endsWith("/chat/completions");
        const isTextCompletions2 = baseIsCompletions || Boolean(instructPrompt);
        if (isTextCompletions2) {
          if (baseIsCompletions) return cleanPath;
          if (cleanPath.endsWith("/chat/completions")) {
            return cleanPath.replace(/\/chat\/completions$/, "/completions");
          }
          return resolveOpenAiSubpath(cleanPath, "completions", pinned.url.hostname);
        }
        if (cleanPath.endsWith("/chat/completions")) return cleanPath;
        return resolveOpenAiSubpath(cleanPath, "chat/completions", pinned.url.hostname);
      });
      const basePathOnly = pinned.url.pathname.replace(/\/+$/, "");
      const isTextCompletions = basePathOnly.endsWith("/completions") && !basePathOnly.endsWith("/chat/completions") || Boolean(instructPrompt);
      const phiRaw = typeof body.postHistoryInstructions === "string" ? body.postHistoryInstructions.trim() : "";
      if (phiRaw.length > MAX_MESSAGE_CONTENT_CHARS) {
        res.status(413).json({ error: "Post-history instructions exceed maximum allowed length." });
        return;
      }
      const messages = [];
      if (typeof body.systemInstruction === "string" && body.systemInstruction.trim()) {
        if (body.systemInstruction.length > MAX_MESSAGE_CONTENT_CHARS) {
          res.status(413).json({ error: "System instruction exceeds maximum allowed length." });
          return;
        }
        let sysText = body.systemInstruction;
        if (phiRaw && sysText.endsWith(phiRaw)) {
          sysText = sysText.slice(0, sysText.length - phiRaw.length).trimEnd();
        }
        if (sysText.trim()) {
          messages.push({ role: "system", content: sysText });
        }
      }
      if (Array.isArray(body.messages) && body.messages.length > MAX_MESSAGES_COUNT) {
        res.status(413).json({ error: "Message history exceeds maximum turn limit." });
        return;
      }
      if (Array.isArray(body.messages)) {
        const attachmentBudget = { count: MAX_TOTAL_ATTACHMENTS };
        for (const m of body.messages) {
          if (!m || typeof m !== "object") continue;
          const rec = m;
          const content = String(rec.content || "");
          if (content.length > MAX_MESSAGE_CONTENT_CHARS) {
            res.status(413).json({ error: "A message exceeds maximum allowed length." });
            return;
          }
          const role = rec.role === "assistant" ? "assistant" : rec.role === "system" ? "system" : "user";
          const attachments = role === "user" ? sanitizeTurnAttachments(rec.attachments, attachmentBudget) : [];
          if (attachments.length > 0 && !isTextCompletions) {
            const parts = [];
            if (content) parts.push({ type: "text", text: content });
            for (const att of attachments) {
              parts.push({
                type: "image_url",
                image_url: { url: `data:${att.mimeType};base64,${att.dataBase64}` }
              });
            }
            messages.push({ role, content: parts });
          } else {
            messages.push({ role, content });
          }
        }
      }
      if (phiRaw) {
        messages.push({ role: "system", content: phiRaw });
      }
      const headers = {
        "Content-Type": "application/json",
        Accept: "text/event-stream"
      };
      if (cleanKey) {
        headers.Authorization = `Bearer ${cleanKey}`;
      }
      const shouldStream = body.stream !== false;
      const requestReasoning = body.requestReasoning !== false;
      const rawModel = String(body.model || "local-model").trim() || "local-model";
      if (rawModel.length > MAX_MODEL_NAME_CHARS) {
        res.status(400).json({ error: "Model name exceeds maximum allowed length." });
        return;
      }
      const payload = {
        model: rawModel,
        stream: shouldStream,
        temperature: typeof body.temperature === "number" && Number.isFinite(body.temperature) && body.temperature >= 0 ? Math.min(2, body.temperature) : 0.7,
        top_p: typeof body.topP === "number" && Number.isFinite(body.topP) && body.topP >= 0 ? Math.min(1, body.topP) : 0.9
      };
      if (isTextCompletions) {
        payload.prompt = instructPrompt;
      } else {
        payload.messages = messages;
      }
      if (typeof body.maxTokens === "number" && Number.isFinite(body.maxTokens) && body.maxTokens > 0) {
        payload.max_tokens = Math.min(131072, Math.floor(body.maxTokens));
      }
      const samplerMode = resolveServerSamplerMode(target, body.samplerMode);
      const isStrictCloudOpenAi = samplerMode === "strict-openai";
      if (!isStrictCloudOpenAi) {
        if (typeof body.topK === "number" && Number.isFinite(body.topK) && body.topK > 0) {
          payload.top_k = Math.min(1e3, Math.floor(body.topK));
        }
        if (typeof body.minP === "number" && Number.isFinite(body.minP) && body.minP >= 0 && body.minP <= 1) {
          payload.min_p = body.minP;
        }
        if (typeof body.typicalP === "number" && Number.isFinite(body.typicalP) && body.typicalP > 0 && body.typicalP < 1) {
          payload.typical_p = body.typicalP;
        }
        if (typeof body.tfsZ === "number" && Number.isFinite(body.tfsZ) && body.tfsZ > 0 && body.tfsZ < 1) {
          payload.tfs_z = body.tfsZ;
        }
        if (typeof body.repetitionPenalty === "number" && Number.isFinite(body.repetitionPenalty) && body.repetitionPenalty > 0 && body.repetitionPenalty !== 1) {
          payload.repeat_penalty = body.repetitionPenalty;
        }
        if (typeof body.xtcThreshold === "number" && Number.isFinite(body.xtcThreshold) && body.xtcThreshold > 0) {
          payload.xtc_threshold = body.xtcThreshold;
        }
        if (typeof body.xtcProbability === "number" && Number.isFinite(body.xtcProbability) && body.xtcProbability > 0) {
          payload.xtc_probability = body.xtcProbability;
        }
      }
      if (typeof body.frequencyPenalty === "number" && Number.isFinite(body.frequencyPenalty) && body.frequencyPenalty !== 0) {
        payload.frequency_penalty = body.frequencyPenalty;
      }
      if (typeof body.presencePenalty === "number" && Number.isFinite(body.presencePenalty) && body.presencePenalty !== 0) {
        payload.presence_penalty = body.presencePenalty;
      }
      const rawStops = Array.isArray(body.stopStrings) ? body.stopStrings : Array.isArray(body.stop) ? body.stop : [];
      if (rawStops.length > 0) {
        const cleanedStops = rawStops.filter((s) => typeof s === "string" && s.trim().length > 0).map((s) => s.slice(0, 256)).slice(0, 16);
        if (cleanedStops.length > 0) {
          payload.stop = cleanedStops;
        }
      }
      if (typeof body.seed === "number" && Number.isFinite(body.seed) && body.seed > 0) {
        payload.seed = Math.floor(body.seed);
      }
      const extraOpenAi = sanitizeAdditionalParams(body.additionalParams);
      for (const [k, v] of Object.entries(extraOpenAi)) {
        payload[k] = v;
      }
      const upstream = await requestPinnedUpstream({
        target,
        method: "POST",
        headers: shouldStream ? headers : { ...headers, Accept: "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
        pinned
      });
      const upstreamStatus = upstream.statusCode ?? 502;
      if (upstreamStatus < 200 || upstreamStatus >= 300) {
        const errText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_ERROR_BYTES).catch(() => "");
        res.status(upstreamStatus).json({ error: sanitizeUpstreamError(errText, upstreamStatus) });
        return;
      }
      if (!shouldStream) {
        const rawJson = await readNodeBodyCapped(upstream, MAX_UPSTREAM_JSON_BYTES);
        const json = JSON.parse(rawJson);
        const reasoningDelta = requestReasoning ? json?.choices?.[0]?.message?.reasoning_content ?? json?.choices?.[0]?.message?.reasoning ?? "" : "";
        const content = json?.choices?.[0]?.message?.content ?? json?.choices?.[0]?.text ?? "";
        const promptTokens = typeof json?.usage?.prompt_tokens === "number" ? json.usage.prompt_tokens : void 0;
        const completionTokens = typeof json?.usage?.completion_tokens === "number" ? json.usage.completion_tokens : void 0;
        const usagePayload = promptTokens !== void 0 || completionTokens !== void 0 ? {
          ...promptTokens !== void 0 ? { promptTokens } : {},
          ...completionTokens !== void 0 ? { completionTokens } : {}
        } : void 0;
        res.json({
          delta: content,
          reasoning: reasoningDelta,
          done: true,
          ...usagePayload ? { usage: usagePayload } : {}
        });
        return;
      }
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();
      let closed = false;
      const safeSseWrite = (chunk) => {
        if (closed || res.destroyed || res.writableEnded) return;
        try {
          res.write(chunk);
        } catch {
          closed = true;
        }
      };
      safeSseWrite(": connected\n\n");
      const keepAliveTimer = setInterval(() => {
        safeSseWrite(": keepalive\n\n");
      }, 1e4);
      const decoder = new TextDecoder();
      let buffer = "";
      let streamError = null;
      let sawDone = false;
      let sawFinishReason = false;
      const streamStartedAt = Date.now();
      const processSseLine = (rawLine) => {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) return;
        const data = line.slice(5).trim();
        if (!data) return;
        if (data === "[DONE]") {
          sawDone = true;
          return;
        }
        try {
          const parsedChunk = JSON.parse(data);
          if (parsedChunk?.error) {
            const errMsg = typeof parsedChunk.error === "string" ? parsedChunk.error : String(parsedChunk.error?.message || "Upstream stream error.");
            streamError = sanitizeUpstreamError(errMsg, 502);
            return;
          }
          const finishReason = parsedChunk?.choices?.[0]?.finish_reason;
          if (typeof finishReason === "string" && finishReason.length > 0) {
            sawFinishReason = true;
          }
          if (requestReasoning) {
            const reasoningDelta = parsedChunk?.choices?.[0]?.delta?.reasoning_content ?? parsedChunk?.choices?.[0]?.delta?.reasoning ?? "";
            if (typeof reasoningDelta === "string" && reasoningDelta.length > 0) {
              safeSseWrite(`data: ${JSON.stringify({ reasoning: reasoningDelta })}

`);
            }
          }
          const delta = parsedChunk?.choices?.[0]?.delta?.content ?? parsedChunk?.choices?.[0]?.text ?? parsedChunk?.content ?? "";
          if (typeof delta === "string" && delta.length > 0) {
            safeSseWrite(`data: ${JSON.stringify({ delta })}

`);
          }
          if (parsedChunk?.usage && typeof parsedChunk.usage === "object") {
            const u = parsedChunk.usage;
            const p = typeof u.prompt_tokens === "number" ? u.prompt_tokens : void 0;
            const c = typeof u.completion_tokens === "number" ? u.completion_tokens : void 0;
            if (p !== void 0 || c !== void 0) {
              safeSseWrite(
                `data: ${JSON.stringify({
                  usage: {
                    ...p !== void 0 ? { promptTokens: p } : {},
                    ...c !== void 0 ? { completionTokens: c } : {}
                  }
                })}

`
              );
            }
          }
        } catch {
        }
      };
      const abortHandler = () => {
        upstream.destroy();
      };
      controller.signal.addEventListener("abort", abortHandler, { once: true });
      try {
        for await (const rawChunk of upstream) {
          if (controller.signal.aborted || res.destroyed) break;
          if (Date.now() - streamStartedAt > UPSTREAM_STREAM_MAX_DURATION_MS) {
            upstream.destroy();
            streamError = "Upstream stream exceeded maximum duration.";
            break;
          }
          const bufChunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
          buffer += decoder.decode(bufChunk, { stream: true });
          if (Buffer.byteLength(buffer, "utf8") > MAX_SSE_BUFFER_BYTES) {
            upstream.destroy();
            streamError = "Upstream stream chunk exceeded safety limit.";
            break;
          }
          let lineStart = 0;
          while (true) {
            const nl = buffer.indexOf("\n", lineStart);
            if (nl === -1) break;
            const rawLine = buffer.slice(lineStart, nl);
            lineStart = nl + 1;
            processSseLine(rawLine);
            if (streamError || sawDone) break;
          }
          if (lineStart > 0) {
            buffer = buffer.slice(lineStart);
          }
          if (streamError || sawDone) {
            upstream.destroy();
            break;
          }
        }
        if (!controller.signal.aborted && !sawDone && !streamError) {
          buffer += decoder.decode();
          if (buffer.trim()) {
            processSseLine(buffer);
          }
        }
        if (!controller.signal.aborted && !streamError && !sawDone && !sawFinishReason) {
          streamError = "Upstream stream ended prematurely before completion.";
        }
      } finally {
        clearInterval(keepAliveTimer);
        controller.signal.removeEventListener("abort", abortHandler);
        upstream.destroy();
      }
      if (!res.destroyed && !res.writableEnded) {
        if (streamError) {
          safeSseWrite(`data: ${JSON.stringify({ error: streamError })}

`);
        } else {
          safeSseWrite(`data: ${JSON.stringify({ done: true })}

`);
        }
        res.end();
      }
    } catch (err) {
      if (err.name === "AbortError") {
        if (!res.destroyed && !res.writableEnded) res.end();
        return;
      }
      const msg = err instanceof Error ? err.message : "OpenAI proxy request failed.";
      if (!res.headersSent) {
        res.status(400).json({ error: sanitizeUpstreamError(msg, 400) });
      } else if (!res.destroyed && !res.writableEnded) {
        try {
          res.write(`data: ${JSON.stringify({ error: sanitizeUpstreamError(msg, 400) })}

`);
          res.end();
        } catch {
        }
      }
    } finally {
      res.off("close", onClose);
      releaseProxySlot();
    }
  });
  const MAX_VAULT_BYTES = 32 * 1024 * 1024;
  const VAULT_BASE_DIR = path.resolve(
    (process.env.STABLE_VAULT_DIR || "").trim() || path.join(__dirname, ".stable-vault")
  );
  const VAULT_SNAPSHOT_FILE = path.resolve(VAULT_BASE_DIR, "vault.stblsync");
  const VAULT_META_FILE = path.resolve(VAULT_BASE_DIR, "vault.meta.json");
  const LEGACY_VAULT_SNAPSHOT_FILE = path.resolve(VAULT_BASE_DIR, "sync-snapshot.stblsync");
  const LEGACY_VAULT_META_FILE = path.resolve(VAULT_BASE_DIR, "sync-meta.json");
  const assertVaultPath = (target) => {
    if (!target.startsWith(VAULT_BASE_DIR + path.sep)) {
      throw new Error("Vault path escaped base directory.");
    }
  };
  const statVaultFileIfExists = async (target) => {
    assertVaultPath(target);
    try {
      return await fs.promises.stat(target);
    } catch (err) {
      if (err?.code === "ENOENT") return null;
      throw err;
    }
  };
  const resolveEffectiveVaultPaths = async () => {
    const primaryStat = await statVaultFileIfExists(VAULT_SNAPSHOT_FILE);
    if (primaryStat) {
      return {
        snapPath: VAULT_SNAPSHOT_FILE,
        metaPath: VAULT_META_FILE,
        isLegacy: false,
        stat: primaryStat
      };
    }
    const legacyStat = await statVaultFileIfExists(LEGACY_VAULT_SNAPSHOT_FILE);
    if (legacyStat) {
      return {
        snapPath: LEGACY_VAULT_SNAPSHOT_FILE,
        metaPath: LEGACY_VAULT_META_FILE,
        isLegacy: true,
        stat: legacyStat
      };
    }
    return null;
  };
  const readVaultMeta = async (metaPath) => {
    try {
      assertVaultPath(metaPath);
      const rawText = await fs.promises.readFile(metaPath, "utf8");
      const raw = JSON.parse(rawText);
      const revision = Number(raw?.revision);
      const sizeBytes = Number(raw?.sizeBytes);
      const updatedAt = Number(raw?.updatedAt);
      if (!Number.isSafeInteger(revision) || revision < 0) return null;
      return {
        revision,
        sizeBytes: Number.isFinite(sizeBytes) && sizeBytes >= 0 ? sizeBytes : 0,
        updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 0,
        deviceId: typeof raw?.deviceId === "string" ? raw.deviceId.slice(0, 64) : null
      };
    } catch {
      return null;
    }
  };
  const isValidSsynEnvelope = (buf) => {
    if (buf.byteLength <= 48 || buf.byteLength > MAX_VAULT_BYTES) return false;
    return buf[0] === 83 && buf[1] === 83 && buf[2] === 89 && buf[3] === 78 && buf[4] === 1;
  };
  let vaultQueueTail = Promise.resolve();
  let vaultTempSeq = 0;
  const withVaultLock = async (fn) => {
    let release;
    const prev = vaultQueueTail;
    vaultQueueTail = new Promise((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  };
  const unlinkQuietly = async (target) => {
    try {
      assertVaultPath(target);
      await fs.promises.unlink(target);
    } catch {
    }
  };
  app.get("/api/vault/status", async (_req, res) => {
    try {
      const payload = await withVaultLock(async () => {
        const effective = await resolveEffectiveVaultPaths();
        if (!effective) {
          return { exists: false, sizeBytes: 0, updatedAt: null, revision: 0, deviceId: null };
        }
        if (!effective.stat.isFile()) {
          throw new Error("Stored vault snapshot path is not a regular file.");
        }
        const meta = await readVaultMeta(effective.metaPath);
        return {
          exists: true,
          sizeBytes: effective.stat.size,
          updatedAt: meta?.updatedAt || effective.stat.mtimeMs,
          revision: meta && meta.revision >= 1 ? meta.revision : 1,
          deviceId: meta?.deviceId || null
        };
      });
      res.json(payload);
    } catch {
      res.status(500).json({ error: "Failed to read vault status." });
    }
  });
  app.post("/api/vault/push", async (req, res) => {
    const body = req.body;
    if (!Buffer.isBuffer(body) || !isValidSsynEnvelope(body)) {
      res.status(400).json({
        error: "Vault payload must be a valid client-encrypted SSYN v1 envelope (max 32 MiB)."
      });
      return;
    }
    try {
      const result = await withVaultLock(async () => {
        assertVaultPath(VAULT_SNAPSHOT_FILE);
        assertVaultPath(VAULT_META_FILE);
        const effective = await resolveEffectiveVaultPaths();
        const current = effective ? await readVaultMeta(effective.metaPath) : null;
        const currentRev = effective ? current && current.revision >= 1 ? current.revision : 1 : 0;
        const expectedHeader = String(req.headers["x-stable-vault-revision"] || "").trim();
        if (expectedHeader !== "") {
          const expectedRev = Number(expectedHeader);
          if (!Number.isSafeInteger(expectedRev) || expectedRev !== currentRev) {
            return {
              kind: "conflict",
              currentRevision: currentRev
            };
          }
        }
        const rawDevice = String(req.headers["x-stable-vault-device"] || "").trim();
        const deviceId = /^[a-zA-Z0-9_-]{4,64}$/.test(rawDevice) ? rawDevice : null;
        const nextMeta = {
          revision: currentRev + 1,
          sizeBytes: body.byteLength,
          updatedAt: Date.now(),
          deviceId
        };
        await fs.promises.mkdir(VAULT_BASE_DIR, { recursive: true });
        vaultTempSeq += 1;
        const nonce = `${process.pid}.${nextMeta.updatedAt}.${vaultTempSeq}.${crypto.randomBytes(4).toString("hex")}`;
        const tmpSnap = `${VAULT_SNAPSHOT_FILE}.${nonce}.tmp`;
        const tmpMeta = `${VAULT_META_FILE}.${nonce}.tmp`;
        const bakSnap = `${VAULT_SNAPSHOT_FILE}.${nonce}.bak`;
        assertVaultPath(tmpSnap);
        assertVaultPath(tmpMeta);
        assertVaultPath(bakSnap);
        try {
          await fs.promises.writeFile(tmpSnap, body);
          await fs.promises.writeFile(tmpMeta, JSON.stringify(nextMeta), "utf8");
        } catch (writeErr) {
          await unlinkQuietly(tmpSnap);
          await unlinkQuietly(tmpMeta);
          throw writeErr;
        }
        const hadPrevPrimary = await statVaultFileIfExists(VAULT_SNAPSHOT_FILE) !== null;
        if (hadPrevPrimary) {
          try {
            await fs.promises.copyFile(VAULT_SNAPSHOT_FILE, bakSnap);
          } catch (bakErr) {
            await unlinkQuietly(tmpSnap);
            await unlinkQuietly(tmpMeta);
            await unlinkQuietly(bakSnap);
            throw bakErr;
          }
        }
        try {
          await fs.promises.rename(tmpSnap, VAULT_SNAPSHOT_FILE);
          await fs.promises.rename(tmpMeta, VAULT_META_FILE);
        } catch (renameErr) {
          if (hadPrevPrimary && await statVaultFileIfExists(bakSnap) !== null) {
            try {
              await fs.promises.rename(bakSnap, VAULT_SNAPSHOT_FILE);
            } catch {
            }
          }
          await unlinkQuietly(tmpSnap);
          await unlinkQuietly(tmpMeta);
          throw renameErr;
        } finally {
          if (hadPrevPrimary) {
            await unlinkQuietly(bakSnap);
          }
        }
        return { kind: "ok", meta: nextMeta };
      });
      if (result.kind === "conflict") {
        res.status(409).json({
          error: "Vault revision conflict \u2014 pull the latest snapshot before pushing.",
          currentRevision: result.currentRevision
        });
        return;
      }
      res.json({ ok: true, ...result.meta });
    } catch {
      res.status(500).json({ error: "Failed to store encrypted vault snapshot." });
    }
  });
  app.get("/api/vault/pull", async (_req, res) => {
    try {
      const result = await withVaultLock(async () => {
        const effective = await resolveEffectiveVaultPaths();
        if (!effective) {
          return { kind: "not_found" };
        }
        if (!effective.stat.isFile() || effective.stat.size > MAX_VAULT_BYTES) {
          return { kind: "invalid" };
        }
        const meta = await readVaultMeta(effective.metaPath);
        const data = await fs.promises.readFile(effective.snapPath);
        return {
          kind: "ok",
          data,
          revision: meta && meta.revision >= 1 ? meta.revision : 1,
          updatedAt: meta?.updatedAt || effective.stat.mtimeMs,
          deviceId: meta?.deviceId || null
        };
      });
      if (result.kind === "not_found") {
        res.status(404).json({ error: "No encrypted vault snapshot found." });
        return;
      }
      if (result.kind === "invalid") {
        res.status(500).json({ error: "Stored vault snapshot is invalid." });
        return;
      }
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("X-Stable-Vault-Revision", String(result.revision));
      res.setHeader("X-Stable-Vault-Updated-At", String(result.updatedAt));
      if (result.deviceId) res.setHeader("X-Stable-Vault-Device", result.deviceId);
      res.status(200).send(result.data);
    } catch {
      res.status(500).json({ error: "Failed to read encrypted vault snapshot." });
    }
  });
  const MAX_TTS_RESPONSE_BYTES = 8 * 1024 * 1024;
  const MAX_STT_AUDIO_BYTES = 10 * 1024 * 1024;
  const ALLOWED_AUDIO_MIMES = /* @__PURE__ */ new Set([
    "audio/mpeg",
    "audio/mp3",
    "audio/wav",
    "audio/x-wav",
    "audio/ogg",
    "audio/opus",
    "audio/aac",
    "audio/flac",
    "audio/webm",
    "audio/mp4",
    "audio/pcm",
    "audio/l16"
  ]);
  const readNodeBufferCapped = (stream, maxBytes) => new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    stream.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        stream.destroy(new Error("Upstream audio response exceeded safety size cap."));
        return;
      }
      chunks.push(buf);
    });
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
  app.post("/api/audio/speech", async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: "Server busy handling active requests. Please try again shortly." });
      return;
    }
    try {
      const { baseUrl, apiKey, model, input, voice, responseFormat, speed } = req.body ?? {};
      const cleanInput = typeof input === "string" ? input.trim().slice(0, 4096) : "";
      if (!cleanInput) {
        res.status(400).json({ error: "Speech input text is required." });
        return;
      }
      const cleanKey = validateApiKeyString(typeof apiKey === "string" ? apiKey : void 0);
      const pinned = await validateExternalOpenAiUrl(String(baseUrl || ""), { hasApiKey: Boolean(cleanKey) });
      const target = buildEndpointTarget(
        pinned.url,
        (p) => resolveOpenAiSubpath(p, "audio/speech", pinned.url.hostname)
      );
      const cleanFormat = typeof responseFormat === "string" && /^(mp3|opus|aac|flac|wav|pcm)$/i.test(responseFormat) ? responseFormat.toLowerCase() : "mp3";
      const numSpeed = typeof speed === "number" && Number.isFinite(speed) ? Math.min(4, Math.max(0.25, speed)) : 1;
      const payload = JSON.stringify({
        model: typeof model === "string" && model.trim() ? model.trim().slice(0, 128) : "tts-1",
        input: cleanInput,
        voice: typeof voice === "string" && voice.trim() ? voice.trim().slice(0, 64) : "alloy",
        response_format: cleanFormat,
        speed: numSpeed
      });
      const headers = {
        "Content-Type": "application/json",
        Accept: "audio/*, application/json",
        "Content-Length": String(Buffer.byteLength(payload))
      };
      if (cleanKey) headers.Authorization = `Bearer ${cleanKey}`;
      const upstream = await requestPinnedUpstream({
        target,
        method: "POST",
        headers,
        body: payload,
        signal: AbortSignal.timeout(UPSTREAM_GET_TIMEOUT_MS * 2),
        pinned,
        headerTimeoutMs: UPSTREAM_GET_TIMEOUT_MS,
        idleTimeoutMs: UPSTREAM_GET_TIMEOUT_MS
      });
      const status = upstream.statusCode ?? 502;
      if (status < 200 || status >= 300) {
        const errText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_ERROR_BYTES).catch(() => "");
        res.status(status).json({ error: sanitizeUpstreamError(errText, status) });
        return;
      }
      const rawCt = String(upstream.headers["content-type"] || "audio/mpeg").split(";")[0].trim().toLowerCase();
      const safeCt = ALLOWED_AUDIO_MIMES.has(rawCt) ? rawCt : cleanFormat === "pcm" && rawCt === "application/octet-stream" ? "audio/pcm" : cleanFormat === "pcm" ? "audio/pcm" : "audio/mpeg";
      const audioBuf = await readNodeBufferCapped(upstream, MAX_TTS_RESPONSE_BYTES);
      res.setHeader("Content-Type", safeCt);
      res.status(200).send(audioBuf);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "TTS audio request failed.";
      res.status(400).json({ error: sanitizeUpstreamError(msg, 400) });
    } finally {
      releaseProxySlot();
    }
  });
  app.post("/api/audio/transcriptions", async (req, res) => {
    if (!acquireProxySlot()) {
      res.status(503).json({ error: "Server busy handling active requests. Please try again shortly." });
      return;
    }
    try {
      const { baseUrl, apiKey, model, audioBase64, mimeType, language } = req.body ?? {};
      if (typeof audioBase64 !== "string" || !audioBase64.trim()) {
        res.status(400).json({ error: "Audio recording data is required." });
        return;
      }
      const cleanKey = validateApiKeyString(typeof apiKey === "string" ? apiKey : void 0);
      const pinned = await validateExternalOpenAiUrl(String(baseUrl || ""), { hasApiKey: Boolean(cleanKey) });
      const target = buildEndpointTarget(
        pinned.url,
        (p) => resolveOpenAiSubpath(p, "audio/transcriptions", pinned.url.hostname)
      );
      const audioBytes = Buffer.from(audioBase64, "base64");
      if (audioBytes.byteLength === 0 || audioBytes.byteLength > MAX_STT_AUDIO_BYTES) {
        res.status(400).json({ error: "Audio recording must be between 1 byte and 10 MiB." });
        return;
      }
      const safeMime = typeof mimeType === "string" && ALLOWED_AUDIO_MIMES.has(mimeType.split(";")[0].trim().toLowerCase()) ? mimeType.split(";")[0].trim().toLowerCase() : "audio/webm";
      const ext = safeMime.includes("wav") ? "wav" : safeMime.includes("ogg") ? "ogg" : safeMime.includes("mpeg") ? "mp3" : safeMime.includes("mp4") ? "m4a" : "webm";
      const boundary = `----StableAudioBoundary${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
      const modelName = typeof model === "string" && model.trim() ? model.replace(/[\r\n"\\]+/g, "").trim().slice(0, 128) || "whisper-1" : "whisper-1";
      const parts = [];
      parts.push(
        Buffer.from(
          `--${boundary}\r
Content-Disposition: form-data; name="model"\r
\r
${modelName}\r
`,
          "utf8"
        )
      );
      if (typeof language === "string" && /^[a-zA-Z-]{2,12}$/.test(language.trim())) {
        parts.push(
          Buffer.from(
            `--${boundary}\r
Content-Disposition: form-data; name="language"\r
\r
${language.trim()}\r
`,
            "utf8"
          )
        );
      }
      parts.push(
        Buffer.from(
          `--${boundary}\r
Content-Disposition: form-data; name="file"; filename="recording.${ext}"\r
Content-Type: ${safeMime}\r
\r
`,
          "utf8"
        )
      );
      parts.push(audioBytes);
      parts.push(Buffer.from(`\r
--${boundary}--\r
`, "utf8"));
      const multipartBody = Buffer.concat(parts);
      const headers = {
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        "Content-Length": String(multipartBody.byteLength),
        Accept: "application/json"
      };
      if (cleanKey) headers.Authorization = `Bearer ${cleanKey}`;
      const upstream = await requestPinnedUpstream({
        target,
        method: "POST",
        headers,
        body: multipartBody,
        signal: AbortSignal.timeout(UPSTREAM_GET_TIMEOUT_MS * 2),
        pinned,
        headerTimeoutMs: UPSTREAM_GET_TIMEOUT_MS,
        idleTimeoutMs: UPSTREAM_GET_TIMEOUT_MS
      });
      const status = upstream.statusCode ?? 502;
      if (status < 200 || status >= 300) {
        const errText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_ERROR_BYTES).catch(() => "");
        res.status(status).json({ error: sanitizeUpstreamError(errText, status) });
        return;
      }
      const rawText = await readNodeBodyCapped(upstream, MAX_UPSTREAM_JSON_BYTES);
      const parsed = JSON.parse(rawText);
      res.json({ text: typeof parsed?.text === "string" ? parsed.text : "" });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Audio transcription request failed.";
      res.status(400).json({ error: sanitizeUpstreamError(msg, 400) });
    } finally {
      releaseProxySlot();
    }
  });
  app.all("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });
  app.all("/api/*", (_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });
  if (!prodMode) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        allowedHosts: true
      },
      appType: "spa"
    });
    app.get("/@vite/client", async (_req, res, next) => {
      try {
        const result = await vite.transformRequest("/@vite/client");
        if (!result) return next();
        const patched = result.code.replace(
          /let wsTransport = createWebSocketModuleRunnerTransport\([\s\S]*?wsTransport\.send\(data\);\s*\}\s*\};/,
          `return {
            async connect(handlers) { handlers?.onMessage?.({ type: 'connected' }); },
            async disconnect() {},
            async send() {},
          };`
        );
        res.setHeader("Content-Type", "application/javascript");
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const rawDistDir = process.env.DIST_DIR?.trim();
    const distDir = rawDistDir ? path.resolve(rawDistDir) : path.resolve(__dirname, "dist");
    app.use((req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") return next();
      const rawPath = req.path;
      if (rawPath === "/sw.js" || rawPath.endsWith(".br") || rawPath.endsWith(".gz")) {
        return next();
      }
      const ext = path.extname(rawPath).toLowerCase();
      const mime = PRECOMPRESSED_MIME[ext];
      if (!mime) return next();
      let decodedRel;
      try {
        decodedRel = decodeURIComponent(rawPath).replace(/^\/+/, "");
      } catch {
        return next();
      }
      if (!decodedRel) return next();
      const targetPath = path.resolve(distDir, decodedRel);
      if (!targetPath.startsWith(distDir + path.sep)) return next();
      const acceptEnc = String(req.headers["accept-encoding"] || "");
      let sidecarPath = null;
      let encoding = null;
      if (acceptsEncoding(acceptEnc, "br") && fs.existsSync(`${targetPath}.br`)) {
        sidecarPath = `${targetPath}.br`;
        encoding = "br";
      } else if (acceptsEncoding(acceptEnc, "gzip") && fs.existsSync(`${targetPath}.gz`)) {
        sidecarPath = `${targetPath}.gz`;
        encoding = "gzip";
      }
      if (!sidecarPath || !encoding) return next();
      const base = path.basename(targetPath);
      const rel = path.relative(distDir, targetPath).replace(/\\/g, "/");
      if (base === "index.html" || base === "manifest.webmanifest") {
        res.setHeader("Cache-Control", "no-cache");
      } else if (rel.startsWith("assets/") && !targetPath.endsWith(".html")) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else {
        res.setHeader("Cache-Control", "public, max-age=86400");
      }
      res.setHeader("Content-Type", mime);
      res.setHeader("Content-Encoding", encoding);
      res.setHeader("Vary", "Accept-Encoding");
      if (req.method === "HEAD") {
        try {
          res.setHeader("Content-Length", String(fs.statSync(sidecarPath).size));
        } catch {
          return next();
        }
        res.status(200).end();
        return;
      }
      res.sendFile(sidecarPath);
    });
    app.use(
      express.static(distDir, {
        maxAge: "1d",
        index: false,
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          const rel = path.relative(distDir, filePath).replace(/\\/g, "/");
          if (base === "sw.js" || base === "index.html" || base === "manifest.webmanifest") {
            res.setHeader("Cache-Control", "no-cache");
          } else if (rel.startsWith("assets/") && !filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
        }
      })
    );
    app.all("/assets/*", (_req, res) => {
      res.status(404).send("Asset not found.");
    });
    app.get("*", (req, res) => {
      const indexHtml = path.join(distDir, "index.html");
      if (fs.existsSync(indexHtml)) {
        const acceptEnc = String(req.headers["accept-encoding"] || "");
        res.setHeader("Cache-Control", "no-cache");
        if (acceptsEncoding(acceptEnc, "br") && fs.existsSync(`${indexHtml}.br`)) {
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.setHeader("Content-Encoding", "br");
          res.setHeader("Vary", "Accept-Encoding");
          res.sendFile(`${indexHtml}.br`);
          return;
        }
        if (acceptsEncoding(acceptEnc, "gzip") && fs.existsSync(`${indexHtml}.gz`)) {
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.setHeader("Content-Encoding", "gzip");
          res.setHeader("Vary", "Accept-Encoding");
          res.sendFile(`${indexHtml}.gz`);
          return;
        }
        res.sendFile(indexHtml);
      } else {
        res.status(404).send("Build output not found. Run npm run build first.");
      }
    });
  }
  return { app, httpServer };
}
async function startServer() {
  const { httpServer } = await createStableApp({ prod: IS_PROD });
  httpServer.listen(PORT, HOST, () => {
    console.log(
      `Stable v${APP_VERSION} server listening on http://${HOST}:${PORT} (${IS_PROD ? "production" : "development"})`
    );
  });
}
var isMainModule = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMainModule) {
  startServer().catch((err) => {
    console.error("Failed to start Stable server:", err);
    process.exit(1);
  });
}
export {
  createStableApp,
  startServer
};
