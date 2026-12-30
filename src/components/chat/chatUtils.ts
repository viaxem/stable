import type { BackendConfig } from '../../types/stable';
import {
  ANTHROPIC_QUICK_MODELS,
  GEMINI_QUICK_MODELS,
  getMatchedProviderPreset,
} from '../../core/providerUtils';
import { getCachedModelCatalog } from '../../services/modelCatalog';

export const GUIDED_BEATS: ReadonlyArray<{ id: string; label: string; hint: string }> = [
  { id: 'action', label: 'Action', hint: 'Focus the next beat on physical action, movement, and environmental detail.' },
  { id: 'dialogue', label: 'Dialogue', hint: 'Center the next beat on spoken exchange, subtext, and vocal reactions.' },
  { id: 'internal', label: 'Internal', hint: 'Slow down briefly to reveal private thoughts, tension, or hesitation.' },
  { id: 'shift', label: 'Scene Shift', hint: 'Advance the moment slightly or introduce a fresh beat in the room.' },
];

export const GEMINI_QUICK_MODEL_OPTIONS: Array<{ id: string; label: string }> = GEMINI_QUICK_MODELS.map(
  (m) => ({ id: m.id, label: m.short })
);

export interface ProviderModelOption {
  id: string;
  label: string;
  override: Partial<BackendConfig>;
  active: boolean;
}

export const EMPTY_PROVIDER_MODEL_OPTIONS: ProviderModelOption[] = [];

export function getProviderModelOptions(backendConfig: BackendConfig): ProviderModelOption[] {
  if (backendConfig.activeBackend === 'gemini') {
    const cached = getCachedModelCatalog('gemini');
    const seen = new Set<string>();
    const list: ProviderModelOption[] = [];
    const pushGemini = (id: string, label: string) => {
      const m = id.trim();
      if (!m || seen.has(m)) return;
      seen.add(m);
      list.push({
        id: m,
        label,
        override: { activeBackend: 'gemini', geminiModel: m },
        active: backendConfig.geminiModel === m,
      });
    };
    const cur = backendConfig.geminiModel?.trim();
    if (cur) pushGemini(cur, GEMINI_QUICK_MODEL_OPTIONS.find((x) => x.id === cur)?.label ?? cur);
    for (const m of GEMINI_QUICK_MODEL_OPTIONS) pushGemini(m.id, m.label);
    for (const entry of cached?.entries ?? []) {
      if (!entry.retired && !entry.deprecated) {
        pushGemini(entry.id, entry.label ?? entry.id);
      }
    }
    return list.slice(0, 40);
  }

  if (backendConfig.activeBackend === 'anthropic') {
    const seen = new Set<string>();
    const out: ProviderModelOption[] = [];
    const curCfg = backendConfig.anthropic;
    const cached = getCachedModelCatalog('anthropic', curCfg?.baseUrl);
    const pushModel = (id: string, label: string) => {
      const m = id.trim();
      if (!m || seen.has(m)) return;
      seen.add(m);
      out.push({
        id: m,
        label,
        override: {
          activeBackend: 'anthropic',
          anthropic: {
            baseUrl: curCfg?.baseUrl || 'https://api.anthropic.com',
            model: m,
            apiKey: curCfg?.apiKey ?? '',
            secretId: curCfg?.secretId ?? '',
            thinkingBudgetTokens: curCfg?.thinkingBudgetTokens ?? 0,
            enablePromptCaching: curCfg?.enablePromptCaching ?? true,
          },
        },
        active: (curCfg?.model ?? '').trim() === m,
      });
    };
    if (curCfg?.model) pushModel(curCfg.model, curCfg.model);
    for (const entry of cached?.entries ?? []) {
      if (!entry.retired && !entry.deprecated) pushModel(entry.id, entry.label ?? entry.id);
    }
    for (const m of ANTHROPIC_QUICK_MODELS) pushModel(m.id, m.label);
    for (const p of backendConfig.connectionProfiles ?? []) {
      if (p.activeBackend === 'anthropic' && p.anthropic?.model) {
        pushModel(p.anthropic.model, p.anthropic.model);
      }
    }
    return out.slice(0, 40);
  }

  if (backendConfig.activeBackend === 'openai') {
    const seen = new Set<string>();
    const out: ProviderModelOption[] = [];
    const cached = getCachedModelCatalog('openai', backendConfig.openaiCompat.baseUrl);
    const presetMeta = getMatchedProviderPreset(backendConfig);
    const pushModel = (rawModel: string | undefined, label?: string) => {
      const m = rawModel?.trim();
      if (!m || seen.has(m)) return;
      seen.add(m);
      out.push({
        id: m,
        label: label || m,
        override: {
          activeBackend: 'openai',
          openaiCompat: { ...backendConfig.openaiCompat, model: m },
        },
        active: backendConfig.openaiCompat.model.trim() === m,
      });
    };
    pushModel(backendConfig.openaiCompat.model);
    for (const entry of cached?.entries ?? []) {
      if (!entry.retired && !entry.deprecated) pushModel(entry.id, entry.label ?? entry.id);
    }
    for (const m of presetMeta.recommendedModels ?? []) {
      pushModel(m.id, m.label);
    }
    for (const p of backendConfig.connectionProfiles ?? []) {
      if (p.activeBackend === 'openai') pushModel(p.openaiCompat?.model);
    }
    return out.slice(0, 40);
  }

  const seen = new Set<string>();
  const out: ProviderModelOption[] = [];
  const cached = getCachedModelCatalog('llamacpp', backendConfig.llamaCpp.baseUrl);
  const pushModel = (rawModel: string | undefined, label?: string) => {
    const m = rawModel?.trim();
    if (!m || seen.has(m)) return;
    seen.add(m);
    out.push({
      id: m,
      label: label || m,
      override: {
        activeBackend: 'llamacpp',
        llamaCpp: { ...backendConfig.llamaCpp, model: m },
      },
      active: backendConfig.llamaCpp.model.trim() === m,
    });
  };
  pushModel(backendConfig.llamaCpp.model);
  for (const entry of cached?.entries ?? []) {
    if (!entry.retired && !entry.deprecated) pushModel(entry.id, entry.label ?? entry.id);
  }
  for (const p of backendConfig.connectionProfiles ?? []) {
    if (p.activeBackend === 'llamacpp') pushModel(p.llamaCpp?.model);
  }
  return out.slice(0, 40);
}

export async function renderPortraitToPngBytes(
  avatarUrl: string,
  name: string,
  forbidExternalMedia = false
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const fallbackW = 480;
  const fallbackH = 640;
  const drawFallback = () => {
    canvas.width = fallbackW;
    canvas.height = fallbackH;
    const grad = ctx.createLinearGradient(0, 0, fallbackW, fallbackH);
    grad.addColorStop(0, '#1e161b');
    grad.addColorStop(1, '#0b0a0c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, fallbackW, fallbackH);
    ctx.fillStyle = '#d97a5c';
    ctx.font = '600 96px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name.slice(0, 2).toUpperCase(), fallbackW / 2, fallbackH / 2);
  };

  const isExternal = /^(?:https?:)?\/\//i.test(avatarUrl.trim());
  const allowImage = Boolean(avatarUrl) && !(forbidExternalMedia && isExternal);

  if (allowImage) {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image load failed'));
        el.src = avatarUrl;
      });
      const maxDim = 1024;
      const nw = Math.max(1, img.naturalWidth || img.width || fallbackW);
      const nh = Math.max(1, img.naturalHeight || img.height || fallbackH);
      const scale = Math.min(1, maxDim / Math.max(nw, nh));
      const targetW = Math.max(1, Math.round(nw * scale));
      const targetH = Math.max(1, Math.round(nh * scale));
      canvas.width = targetW;
      canvas.height = targetH;
      ctx.drawImage(img, 0, 0, targetW, targetH);
    } catch {
      drawFallback();
    }
  } else {
    drawFallback();
  }

  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png')
  );
  return new Uint8Array(await blob.arrayBuffer());
}
