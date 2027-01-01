import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Braces,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  KeyRound,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import type {
  BackendConfig,
  BackendKind,
  ConnectionProfile,
  ContextTemplateConfig,
  ReasoningConfig,
  SamplerMode,
  SamplingPreset,
  SecretEntry,
} from '../types/stable';
import { makeId } from '../core/chatTree';
import {
  ANTHROPIC_QUICK_MODELS,
  GEMINI_QUICK_MODELS,
  PROVIDER_PRESETS,
  getMatchedProviderPreset,
  inspectModelLifecycle,
  isLocalHttpUrl,
  isValidGeminiModelId,
  normalizeProviderUrl,
  sanitizeAdditionalParamsJson,
  type DiscoveredModelInfo,
  type ProviderPreset,
} from '../core/providerUtils';
import {
  DEFAULT_ANTHROPIC_CONFIG,
  DEFAULT_CONTEXT_TEMPLATE,
  DEFAULT_REASONING_CONFIG,
} from '../core/seedData';
import { deferredDownload } from '../core/media';
import {
  getCachedModelCatalog,
  getProviderCatalogKeyForConfig,
  hasFreshModelCatalog,
} from '../services/modelCatalog';
import { fetchProviderModelCatalog, testBackendConnection } from '../services/storage';
import { ModelIdCombobox, type ModelIdOption } from './ModelIdCombobox';
import { SegmentedToggle } from './SegmentedToggle';
const SecretsModal = lazy(() =>
  import('./SecretsModal').then((m) => ({ default: m.SecretsModal }))
);

interface ConnectionsViewProps {
  config: BackendConfig;
  secrets: SecretEntry[];
  presets: SamplingPreset[];
  activePreset: SamplingPreset;
  onUpdateConfig: (next: BackendConfig) => void;
  onAddSecret: (label: string, rawValue: string) => string;
  onDeleteSecret: (secretId: string) => void;
  onReplaceSecrets?: (entries: SecretEntry[]) => void;
  onSelectPreset: (presetId: string) => void;
  onResetModelOnly: () => void;
  onNotify: (msg: string) => void;
  isOutrider?: boolean;
  outriderTab?: import('../types/stable').OutriderProviderTab;
  onChangeOutriderTab?: (tab: import('../types/stable').OutriderProviderTab) => void;
}

const PROVIDER_LABELS: Record<BackendKind, string> = {
  openai: 'Custom (OpenAI-compatible)',
  anthropic: 'Anthropic (Claude)',
  llamacpp: 'llama.cpp Server',
  gemini: 'Google AI Studio',
};

function mapExternalApiToBackend(api?: string): BackendKind {
  const low = (api ?? '').toLowerCase();
  if (low.includes('gemini') || low.includes('google') || low.includes('makersuite')) {
    return 'gemini';
  }
  if (low.includes('anthropic') || low.includes('claude')) {
    return 'anthropic';
  }
  if (low.includes('llama') || low.includes('kobold') || low.includes('textgeneration')) {
    return 'llamacpp';
  }
  return 'openai';
}

export const ConnectionsView: React.FC<ConnectionsViewProps> = ({
  config,
  secrets,
  presets,
  activePreset,
  onUpdateConfig,
  onAddSecret,
  onDeleteSecret,
  onReplaceSecrets,
  onSelectPreset,
  onResetModelOnly,
  onNotify,
  isOutrider = false,
  outriderTab = 'profile',
  onChangeOutriderTab,
}) => {
  const [localOutriderTab, setLocalOutriderTab] =
    useState<import('../types/stable').OutriderProviderTab>(outriderTab);
  const activeOutriderTab = onChangeOutriderTab ? outriderTab : localOutriderTab;
  const setOutriderTab = (tab: import('../types/stable').OutriderProviderTab) => {
    setLocalOutriderTab(tab);
    onChangeOutriderTab?.(tab);
    if (tab === 'template') setContextOpen(true);
  };
  const showProfile = !isOutrider || activeOutriderTab === 'profile';
  const showReasoning = !isOutrider || activeOutriderTab === 'reasoning';
  const showTemplate = !isOutrider || activeOutriderTab === 'template';
  const showReset = !isOutrider || activeOutriderTab === 'reset';
  const [testing, setTesting] = useState(false);
  const [syncingModels, setSyncingModels] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<DiscoveredModelInfo[]>([]);
  const [catalogSyncedAt, setCatalogSyncedAt] = useState<number | null>(null);
  const [probeResult, setProbeResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [secretsModalOpen, setSecretsModalOpen] = useState(false);
  const [providersModalOpen, setProvidersModalOpen] = useState(false);
  const [providerSearch, setProviderSearch] = useState('');
  const [contextOpen, setContextOpen] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [additionalParamsOpen, setAdditionalParamsOpen] = useState(false);
  const [additionalParamsDraft, setAdditionalParamsDraft] = useState('');

  const [savingProfile, setSavingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');

  const profileImportRef = useRef<HTMLInputElement | null>(null);
  const autoSyncedKeysRef = useRef<Set<string>>(new Set());

  const connectionProfiles = config.connectionProfiles ?? [];
  const activeProfileId = config.activeConnectionProfileId ?? '';
  const activeConnectionProfile =
    connectionProfiles.find((p) => p.id === activeProfileId) ?? null;

  const isGemini = config.activeBackend === 'gemini';
  const isAnthropic = config.activeBackend === 'anthropic';
  const anthropicCfg = {
    ...DEFAULT_ANTHROPIC_CONFIG,
    ...(config.anthropic ?? {}),
  };

  const contextTemplate: ContextTemplateConfig = {
    ...DEFAULT_CONTEXT_TEMPLATE,
    ...(config.contextTemplate ?? {}),
  };

  const reasoning: ReasoningConfig = {
    ...DEFAULT_REASONING_CONFIG,
    ...(config.reasoning ?? {}),
  };

  const isChatCompletionIgnored = isGemini || isAnthropic;
  const geminiModelValid = isValidGeminiModelId(config.geminiModel);
  const isHttpsPage =
    typeof window !== 'undefined' && window.location.protocol === 'https:';

  useEffect(() => {
    if (!providersModalOpen && !resetModalOpen && !additionalParamsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setProvidersModalOpen(false);
        setResetModalOpen(false);
        setAdditionalParamsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [providersModalOpen, resetModalOpen, additionalParamsOpen]);

  const activePresetMeta = useMemo(() => getMatchedProviderPreset(config), [config]);

  const activeEndpointBaseUrl = isGemini
    ? undefined
    : isAnthropic
      ? anthropicCfg.baseUrl
      : config.activeBackend === 'llamacpp'
        ? config.llamaCpp.baseUrl
        : config.openaiCompat.baseUrl;

  const activeSecretId = isGemini
    ? (config.geminiSecretId ?? '')
    : isAnthropic
      ? (anthropicCfg.secretId ?? '')
      : config.activeBackend === 'llamacpp'
        ? (config.llamaCpp.secretId ?? '')
        : (config.openaiCompat.secretId ?? '');

  useEffect(() => {
    const cached = getCachedModelCatalog(config.activeBackend, activeEndpointBaseUrl);
    setDiscoveredModels(cached?.entries ?? []);
    setCatalogSyncedAt(cached?.syncedAt ?? null);
  }, [config.activeBackend, activeEndpointBaseUrl]);

  useEffect(() => {
    if (hasFreshModelCatalog(config.activeBackend, activeEndpointBaseUrl)) return;
    const catalogKey = getProviderCatalogKeyForConfig(config);
    const hasCustomKey = isGemini
      ? true
      : isAnthropic
        ? Boolean(activeSecretId || anthropicCfg.apiKey)
        : config.activeBackend === 'llamacpp'
          ? false
          : Boolean(activePresetMeta.publicModelCatalog) ||
            (!config.openaiCompat.directBrowser &&
              Boolean(activeEndpointBaseUrl?.trim()) &&
              Boolean(activeSecretId || config.openaiCompat.apiKey));
    if (!hasCustomKey) return;

    const attemptKey = `${catalogKey}:${activeSecretId}`;
    if (autoSyncedKeysRef.current.has(attemptKey)) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      autoSyncedKeysRef.current.add(attemptKey);
      fetchProviderModelCatalog({ backend: config, secrets })
        .then((res) => {
          if (cancelled || res.entries.length === 0) return;
          setDiscoveredModels(res.entries);
          setCatalogSyncedAt(Date.now());
        })
        .catch(() => {
          // Silent background sync ignores transient / unconfigured endpoint errors
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    config,
    secrets,
    isGemini,
    isAnthropic,
    activeEndpointBaseUrl,
    activeSecretId,
    activePresetMeta.publicModelCatalog,
    anthropicCfg.apiKey,
  ]);

  const activeAdditionalParamsJson = isGemini
    ? (config.geminiAdditionalParamsJson ?? '')
    : isAnthropic
      ? (anthropicCfg.additionalParamsJson ?? '')
      : config.activeBackend === 'llamacpp'
        ? (config.llamaCpp.additionalParamsJson ?? '')
        : (config.openaiCompat.additionalParamsJson ?? '');

  const activeAdditionalParamsCheck = useMemo(
    () => sanitizeAdditionalParamsJson(activeAdditionalParamsJson),
    [activeAdditionalParamsJson]
  );
  const hasAdditionalParams =
    activeAdditionalParamsJson.trim().length > 0 &&
    activeAdditionalParamsCheck.ok &&
    Object.keys(activeAdditionalParamsCheck.params).length > 0;

  const draftAdditionalParamsCheck = useMemo(
    () => sanitizeAdditionalParamsJson(additionalParamsDraft),
    [additionalParamsDraft]
  );

  const setActiveAdditionalParamsJson = (next: string) => {
    const cleaned = next.trim();
    if (isGemini) {
      onUpdateConfig({ ...config, geminiAdditionalParamsJson: cleaned || undefined });
    } else if (isAnthropic) {
      onUpdateConfig({
        ...config,
        anthropic: { ...anthropicCfg, additionalParamsJson: cleaned || undefined },
      });
    } else if (config.activeBackend === 'llamacpp') {
      onUpdateConfig({
        ...config,
        llamaCpp: { ...config.llamaCpp, additionalParamsJson: cleaned || undefined },
      });
    } else {
      onUpdateConfig({
        ...config,
        openaiCompat: { ...config.openaiCompat, additionalParamsJson: cleaned || undefined },
      });
    }
  };

  const openAdditionalParamsModal = () => {
    setAdditionalParamsDraft(activeAdditionalParamsJson);
    setAdditionalParamsOpen(true);
  };

  const handleSaveAdditionalParams = () => {
    if (!draftAdditionalParamsCheck.ok) return;
    setActiveAdditionalParamsJson(additionalParamsDraft);
    setAdditionalParamsOpen(false);
    const keyCount = Object.keys(draftAdditionalParamsCheck.params).length;
    onNotify(
      keyCount > 0
        ? `Saved ${keyCount} additional parameter${keyCount === 1 ? '' : 's'}`
        : 'Cleared additional parameters'
    );
  };

  const additionalParamsPlaceholder = isGemini
    ? '{\n  "thinkingConfig": {\n    "thinkingBudget": 1024\n  }\n}'
    : isAnthropic
      ? '{\n  "metadata": {\n    "user_id": "reader-1"\n  }\n}'
      : '{\n  "reasoning_effort": "medium"\n}';

  const buildLiveModelOptions = (
    liveEntries: ReadonlyArray<DiscoveredModelInfo>,
    presetItems: ReadonlyArray<ModelIdOption>,
    liveFirst: boolean
  ): ModelIdOption[] => {
    const liveOptions: ModelIdOption[] = liveEntries.map((m) => ({
      id: m.id,
      label: m.label,
      group: m.retired
        ? 'Retired (Live)'
        : m.deprecated
          ? 'Deprecated (Live)'
          : 'Live Catalog',
      contextLength: m.contextLength,
      deprecated: m.deprecated,
      retired: m.retired,
      thinkingSupported: m.thinkingSupported,
    }));
    liveOptions.sort((a, b) => {
      const score = (o: ModelIdOption) => (o.retired ? 2 : o.deprecated ? 1 : 0);
      return score(a) - score(b);
    });
    return liveFirst ? [...liveOptions, ...presetItems] : [...presetItems, ...liveOptions];
  };

  const geminiModelOptions = useMemo<ModelIdOption[]>(() => {
    const presetItems: ModelIdOption[] = GEMINI_QUICK_MODELS.map((m) => ({
      id: m.id,
      label: m.label,
      contextLength: m.contextLength,
      group: 'Presets',
    }));
    return buildLiveModelOptions(discoveredModels, presetItems, false);
  }, [discoveredModels]);

  const anthropicModelOptions = useMemo<ModelIdOption[]>(() => {
    const presetItems: ModelIdOption[] = ANTHROPIC_QUICK_MODELS.map((m) => ({
      id: m.id,
      label: m.label,
      contextLength: m.contextLength,
      thinkingSupported: m.thinkingSupported,
      group: 'Presets',
    }));
    return buildLiveModelOptions(discoveredModels, presetItems, true);
  }, [discoveredModels]);

  const openAiModelOptions = useMemo<ModelIdOption[]>(() => {
    const recommended: ModelIdOption[] = (activePresetMeta.recommendedModels ?? []).map((m) => ({
      id: m.id,
      label: m.label,
      contextLength: m.contextLength,
      thinkingSupported: m.thinkingSupported,
      group: 'Recommended',
    }));
    if (
      activePresetMeta.placeholderModel &&
      !recommended.some((r) => r.id === activePresetMeta.placeholderModel)
    ) {
      recommended.push({
        id: activePresetMeta.placeholderModel,
        label: `${activePresetMeta.label} default`,
        group: 'Suggested',
      });
    }
    return buildLiveModelOptions(discoveredModels, recommended, true);
  }, [discoveredModels, activePresetMeta]);

  const activeModelId = isGemini
    ? config.geminiModel
    : isAnthropic
      ? anthropicCfg.model
      : config.activeBackend === 'llamacpp'
        ? config.llamaCpp.model
        : config.openaiCompat.model;

  const activeLifecycle = useMemo(
    () => inspectModelLifecycle(config.activeBackend, activeModelId, discoveredModels),
    [config.activeBackend, activeModelId, discoveredModels]
  );

  const applyActiveModelId = (nextModel: string) => {
    if (isGemini) {
      onUpdateConfig({ ...config, geminiModel: nextModel });
    } else if (isAnthropic) {
      onUpdateConfig({
        ...config,
        anthropic: { ...anthropicCfg, model: nextModel },
      });
    } else if (config.activeBackend === 'llamacpp') {
      onUpdateConfig({
        ...config,
        llamaCpp: { ...config.llamaCpp, model: nextModel },
      });
    } else {
      onUpdateConfig({
        ...config,
        openaiCompat: { ...config.openaiCompat, model: nextModel },
      });
    }
  };

  const selectProviderPreset = (preset: ProviderPreset) => {
    setProbeResult(null);
    if (preset.backend === 'gemini') {
      onUpdateConfig({ ...config, activeBackend: 'gemini' });
    } else if (preset.backend === 'anthropic') {
      onUpdateConfig({
        ...config,
        activeBackend: 'anthropic',
        anthropic: {
          ...anthropicCfg,
          baseUrl: preset.baseUrl || anthropicCfg.baseUrl || 'https://api.anthropic.com',
          model: anthropicCfg.model || preset.placeholderModel || 'claude-sonnet-5-6',
        },
      });
    } else if (preset.backend === 'llamacpp') {
      onUpdateConfig({
        ...config,
        activeBackend: 'llamacpp',
        llamaCpp: {
          ...config.llamaCpp,
          ...(preset.baseUrl && !config.llamaCpp.baseUrl ? { baseUrl: preset.baseUrl } : {}),
          ...(preset.directBrowser !== undefined ? { directBrowser: preset.directBrowser } : {}),
        },
      });
    } else if (preset.baseUrl) {
      const sameUrl =
        normalizeProviderUrl(config.openaiCompat.baseUrl) === normalizeProviderUrl(preset.baseUrl);
      onUpdateConfig({
        ...config,
        activeBackend: 'openai',
        openaiCompat: {
          ...config.openaiCompat,
          baseUrl: preset.baseUrl,
          directBrowser: preset.directBrowser ?? false,
          model: sameUrl ? config.openaiCompat.model : (preset.placeholderModel ?? ''),
        },
      });
    } else {
      onUpdateConfig({ ...config, activeBackend: 'openai' });
    }
    setProviderSearch('');
    setProvidersModalOpen(false);
  };

  const selectedSecret = secrets.find((s) => s.id === activeSecretId) ?? null;

  const setSelectedSecretId = (secretId: string) => {
    if (isGemini) {
      onUpdateConfig({ ...config, geminiSecretId: secretId });
    } else if (isAnthropic) {
      onUpdateConfig({
        ...config,
        anthropic: { ...anthropicCfg, secretId },
      });
    } else if (config.activeBackend === 'llamacpp') {
      onUpdateConfig({
        ...config,
        llamaCpp: { ...config.llamaCpp, secretId },
      });
    } else {
      onUpdateConfig({
        ...config,
        openaiCompat: { ...config.openaiCompat, secretId },
      });
    }
  };

  const handleSyncModels = async () => {
    setSyncingModels(true);
    try {
      const res = await fetchProviderModelCatalog({ backend: config, secrets });
      setDiscoveredModels(res.entries);
      setCatalogSyncedAt(Date.now());
      onNotify(
        res.entries.length > 0
          ? `Synced ${res.entries.length} live model${res.entries.length === 1 ? '' : 's'} for ${activePresetMeta.label}`
          : `${activePresetMeta.label} listed 0 models.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to sync models.');
    } finally {
      setSyncingModels(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setProbeResult(null);
    try {
      const res = await testBackendConnection({ backend: config, secrets });
      setProbeResult({ ok: true, message: res.message });
      const liveEntries =
        res.entries && res.entries.length > 0
          ? res.entries
          : (res.models ?? []).map((id) => ({ id }));
      if (liveEntries.length > 0) {
        setDiscoveredModels(liveEntries);
        setCatalogSyncedAt(Date.now());
        if (config.activeBackend === 'llamacpp' && !config.llamaCpp.model) {
          onUpdateConfig({
            ...config,
            llamaCpp: { ...config.llamaCpp, model: liveEntries[0].id },
          });
        } else if (config.activeBackend === 'openai' && !config.openaiCompat.model) {
          onUpdateConfig({
            ...config,
            openaiCompat: { ...config.openaiCompat, model: liveEntries[0].id },
          });
        } else if (config.activeBackend === 'anthropic' && !anthropicCfg.model) {
          onUpdateConfig({
            ...config,
            anthropic: { ...anthropicCfg, model: liveEntries[0].id },
          });
        }
      }
    } catch (err) {
      setProbeResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Connection check failed.',
      });
    } finally {
      setTesting(false);
    }
  };

  const applyConnectionProfile = (profileId: string) => {
    if (!profileId) {
      onUpdateConfig({ ...config, activeConnectionProfileId: '' });
      return;
    }
    const profile = connectionProfiles.find((p) => p.id === profileId);
    if (!profile) return;
    setProbeResult(null);
    onUpdateConfig({
      ...config,
      activeBackend: profile.activeBackend,
      geminiModel: profile.geminiModel || config.geminiModel,
      geminiSecretId: profile.geminiSecretId ?? config.geminiSecretId,
      geminiAdditionalParamsJson: profile.geminiAdditionalParamsJson ?? '',
      anthropic: profile.anthropic
        ? {
            ...anthropicCfg,
            ...profile.anthropic,
            additionalParamsJson: profile.anthropic.additionalParamsJson ?? '',
          }
        : anthropicCfg,
      llamaCpp: {
        ...config.llamaCpp,
        ...profile.llamaCpp,
        additionalParamsJson: profile.llamaCpp.additionalParamsJson ?? '',
      },
      openaiCompat: {
        ...config.openaiCompat,
        ...profile.openaiCompat,
        additionalParamsJson: profile.openaiCompat.additionalParamsJson ?? '',
      },
      activeConnectionProfileId: profile.id,
    });
    if (profile.presetId && presets.some((p) => p.id === profile.presetId)) {
      onSelectPreset(profile.presetId);
    }
    onNotify(`Loaded profile "${profile.name}"`);
  };

  const handleSaveNewConnectionProfile = () => {
    const name = newProfileName.trim();
    if (!name) return;
    const created: ConnectionProfile = {
      id: makeId('conn'),
      name,
      activeBackend: config.activeBackend,
      geminiModel: config.geminiModel,
      geminiSecretId: config.geminiSecretId,
      geminiAdditionalParamsJson: config.geminiAdditionalParamsJson,
      anthropic: { ...anthropicCfg },
      llamaCpp: { ...config.llamaCpp },
      openaiCompat: { ...config.openaiCompat },
      presetId: activePreset.id,
    };
    onUpdateConfig({
      ...config,
      connectionProfiles: [...connectionProfiles, created],
      activeConnectionProfileId: created.id,
    });
    setNewProfileName('');
    setSavingProfile(false);
    onNotify(`Saved profile "${created.name}"`);
  };

  const handleOverwriteActiveProfile = () => {
    if (!activeConnectionProfile) return;
    const updated: ConnectionProfile = {
      ...activeConnectionProfile,
      activeBackend: config.activeBackend,
      geminiModel: config.geminiModel,
      geminiSecretId: config.geminiSecretId,
      geminiAdditionalParamsJson: config.geminiAdditionalParamsJson,
      anthropic: { ...anthropicCfg },
      llamaCpp: { ...config.llamaCpp },
      openaiCompat: { ...config.openaiCompat },
      presetId: activePreset.id,
    };
    onUpdateConfig({
      ...config,
      connectionProfiles: connectionProfiles.map((p) => (p.id === updated.id ? updated : p)),
    });
    onNotify(`Updated profile "${updated.name}"`);
  };

  const handleDeleteConnectionProfile = (profileId: string) => {
    const remaining = connectionProfiles.filter((p) => p.id !== profileId);
    onUpdateConfig({
      ...config,
      connectionProfiles: remaining,
      activeConnectionProfileId:
        activeProfileId === profileId ? (remaining[0]?.id ?? '') : activeProfileId,
    });
    onNotify('Deleted connection profile');
  };

  const downloadJson = (filename: string, data: unknown) => {
    deferredDownload(filename, JSON.stringify(data, null, 2), 'application/json;charset=utf-8');
    onNotify(`Exported ${filename}`);
  };

  const handleExportConnectionProfile = () => {
    const base = activeConnectionProfile ?? {
      id: `conn-${Date.now()}`,
      name: PROVIDER_LABELS[config.activeBackend],
      activeBackend: config.activeBackend,
      geminiModel: config.geminiModel,
      anthropic: { ...anthropicCfg, apiKey: '', secretId: '' },
      llamaCpp: { ...config.llamaCpp, apiKey: '', secretId: '' },
      openaiCompat: { ...config.openaiCompat, apiKey: '', secretId: '' },
      presetId: activePreset.id,
    };
    const exportPayload = {
      format: 'stable_connection_profile_v1',
      name: base.name,
      api:
        base.activeBackend === 'gemini'
          ? 'google'
          : base.activeBackend === 'anthropic'
            ? 'anthropic'
            : base.activeBackend === 'llamacpp'
              ? 'llamacpp'
              : 'openai',
      'api-url':
        base.activeBackend === 'llamacpp'
          ? base.llamaCpp.baseUrl
          : base.activeBackend === 'anthropic'
            ? base.anthropic?.baseUrl ?? anthropicCfg.baseUrl
            : base.activeBackend === 'openai'
              ? base.openaiCompat.baseUrl
              : '',
      model:
        base.activeBackend === 'gemini'
          ? base.geminiModel
          : base.activeBackend === 'anthropic'
            ? base.anthropic?.model ?? anthropicCfg.model
            : base.activeBackend === 'llamacpp'
              ? base.llamaCpp.model
              : base.openaiCompat.model,
      stableProfile: {
        ...base,
        geminiSecretId: '',
        anthropic: {
          ...anthropicCfg,
          ...(base.anthropic ?? {}),
          apiKey: '',
          secretId: '',
        },
        llamaCpp: { ...base.llamaCpp, apiKey: '', secretId: '' },
        openaiCompat: { ...base.openaiCompat, apiKey: '', secretId: '' },
      },
    };
    const slug =
      base.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'profile';
    downloadJson(`stable-connection-${slug}.json`, exportPayload);
  };

  const handleImportConnectionProfile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      onNotify('Connection profile file exceeds the 2 MB safety limit.');
      return;
    }
    try {
      const { stripPrototypeKeys } = await import('../core/cardV2');
      const text = await file.text();
      const parsed = stripPrototypeKeys(JSON.parse(text)) as Record<string, unknown>;
      const list = (
        Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.profiles)
            ? parsed.profiles
            : [parsed]
      ).slice(0, 100);

      const safeSamplerMode = (v: unknown, fallback?: SamplerMode): SamplerMode =>
        v === 'auto' || v === 'extended' || v === 'strict-openai' ? v : (fallback ?? 'auto');

      const imported: ConnectionProfile[] = [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const embedded =
          rec.stableProfile && typeof rec.stableProfile === 'object'
            ? (rec.stableProfile as Partial<ConnectionProfile>)
            : rec.sableProfile && typeof rec.sableProfile === 'object'
              ? (rec.sableProfile as Partial<ConnectionProfile>)
              : null;
        if (embedded) {
          const safeUrl = (u: unknown, fallback: string) => {
            if (typeof u !== 'string' || !u.trim()) return fallback;
            try {
              const parsedUrl = new URL(u.trim());
              return parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:'
                ? u.trim()
                : fallback;
            } catch {
              return fallback;
            }
          };
          imported.push({
            id: `conn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name:
              (typeof embedded.name === 'string' && embedded.name.trim()) ||
              (typeof rec.name === 'string' && rec.name.trim()) ||
              'Imported Profile',
            activeBackend:
              embedded.activeBackend === 'gemini' ||
              embedded.activeBackend === 'anthropic' ||
              embedded.activeBackend === 'llamacpp' ||
              embedded.activeBackend === 'openai'
                ? embedded.activeBackend
                : 'openai',
            geminiModel:
              typeof embedded.geminiModel === 'string'
                ? embedded.geminiModel
                : config.geminiModel,
            geminiSecretId: '',
            geminiAdditionalParamsJson:
              typeof embedded.geminiAdditionalParamsJson === 'string' &&
              sanitizeAdditionalParamsJson(embedded.geminiAdditionalParamsJson).ok
                ? embedded.geminiAdditionalParamsJson.trim()
                : undefined,
            anthropic: {
              ...anthropicCfg,
              baseUrl: safeUrl(embedded.anthropic?.baseUrl, anthropicCfg.baseUrl),
              model:
                typeof embedded.anthropic?.model === 'string'
                  ? embedded.anthropic.model
                  : anthropicCfg.model,
              thinkingBudgetTokens:
                typeof embedded.anthropic?.thinkingBudgetTokens === 'number'
                  ? Math.max(0, Math.min(64000, Math.round(embedded.anthropic.thinkingBudgetTokens)))
                  : anthropicCfg.thinkingBudgetTokens,
              enablePromptCaching:
                typeof embedded.anthropic?.enablePromptCaching === 'boolean'
                  ? embedded.anthropic.enablePromptCaching
                  : anthropicCfg.enablePromptCaching,
              additionalParamsJson:
                typeof embedded.anthropic?.additionalParamsJson === 'string' &&
                sanitizeAdditionalParamsJson(embedded.anthropic.additionalParamsJson).ok
                  ? embedded.anthropic.additionalParamsJson.trim()
                  : undefined,
              apiKey: '',
              secretId: '',
            },
            llamaCpp: {
              ...config.llamaCpp,
              baseUrl: safeUrl(embedded.llamaCpp?.baseUrl, config.llamaCpp.baseUrl),
              model:
                typeof embedded.llamaCpp?.model === 'string'
                  ? embedded.llamaCpp.model
                  : config.llamaCpp.model,
              directBrowser:
                typeof embedded.llamaCpp?.directBrowser === 'boolean'
                  ? embedded.llamaCpp.directBrowser
                  : config.llamaCpp.directBrowser,
              samplerMode: safeSamplerMode(
                embedded.llamaCpp?.samplerMode,
                config.llamaCpp.samplerMode
              ),
              additionalParamsJson:
                typeof embedded.llamaCpp?.additionalParamsJson === 'string' &&
                sanitizeAdditionalParamsJson(embedded.llamaCpp.additionalParamsJson).ok
                  ? embedded.llamaCpp.additionalParamsJson.trim()
                  : undefined,
              apiKey: '',
              secretId: '',
            },
            openaiCompat: {
              ...config.openaiCompat,
              baseUrl: safeUrl(embedded.openaiCompat?.baseUrl, config.openaiCompat.baseUrl),
              model:
                typeof embedded.openaiCompat?.model === 'string'
                  ? embedded.openaiCompat.model
                  : config.openaiCompat.model,
              directBrowser:
                typeof embedded.openaiCompat?.directBrowser === 'boolean'
                  ? embedded.openaiCompat.directBrowser
                  : config.openaiCompat.directBrowser,
              samplerMode: safeSamplerMode(
                embedded.openaiCompat?.samplerMode,
                config.openaiCompat.samplerMode
              ),
              additionalParamsJson:
                typeof embedded.openaiCompat?.additionalParamsJson === 'string' &&
                sanitizeAdditionalParamsJson(embedded.openaiCompat.additionalParamsJson).ok
                  ? embedded.openaiCompat.additionalParamsJson.trim()
                  : undefined,
              apiKey: '',
              secretId: '',
            },
          });
        } else {
          const backend = mapExternalApiToBackend(typeof rec.api === 'string' ? rec.api : undefined);
          const rawApiUrl =
            typeof rec['api-url'] === 'string'
              ? rec['api-url'].trim()
              : typeof rec.api_url === 'string'
                ? rec.api_url.trim()
                : '';
          let apiUrl = '';
          if (rawApiUrl) {
            try {
              const u = new URL(rawApiUrl);
              if (u.protocol === 'http:' || u.protocol === 'https:') apiUrl = rawApiUrl;
            } catch {
              apiUrl = '';
            }
          }
          const model = typeof rec.model === 'string' ? rec.model : '';
          imported.push({
            id: `conn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name:
              typeof rec.name === 'string' && rec.name.trim()
                ? rec.name.trim()
                : `Imported ${PROVIDER_LABELS[backend]}`,
            activeBackend: backend,
            geminiModel: backend === 'gemini' && model ? model : config.geminiModel,
            geminiSecretId: '',
            anthropic: {
              ...anthropicCfg,
              baseUrl: backend === 'anthropic' && apiUrl ? apiUrl : anthropicCfg.baseUrl,
              model: backend === 'anthropic' && model ? model : anthropicCfg.model,
              apiKey: '',
              secretId: '',
            },
            llamaCpp: {
              ...config.llamaCpp,
              baseUrl: backend === 'llamacpp' && apiUrl ? apiUrl : config.llamaCpp.baseUrl,
              model: backend === 'llamacpp' && model ? model : config.llamaCpp.model,
              apiKey: '',
              secretId: '',
            },
            openaiCompat: {
              ...config.openaiCompat,
              baseUrl: backend === 'openai' && apiUrl ? apiUrl : config.openaiCompat.baseUrl,
              model: backend === 'openai' && model ? model : config.openaiCompat.model,
              apiKey: '',
              secretId: '',
            },
          });
        }
      }

      if (imported.length === 0) {
        onNotify('No valid connection profile found in JSON.');
        return;
      }

      const first = imported[0];
      onUpdateConfig({
        ...config,
        connectionProfiles: [...connectionProfiles, ...imported],
        activeConnectionProfileId: first.id,
        activeBackend: first.activeBackend,
        geminiModel: first.geminiModel,
        anthropic: first.anthropic ? { ...anthropicCfg, ...first.anthropic } : anthropicCfg,
        llamaCpp: { ...config.llamaCpp, ...first.llamaCpp },
        openaiCompat: { ...config.openaiCompat, ...first.openaiCompat },
      });
      onNotify(
        imported.length === 1
          ? `Imported profile "${first.name}"`
          : `Imported ${imported.length} profiles`
      );
    } catch {
      onNotify('Failed to parse connection profile JSON.');
    }
  };

  const patchContextTemplate = (patch: Partial<ContextTemplateConfig>) => {
    onUpdateConfig({
      ...config,
      contextTemplate: { ...contextTemplate, ...patch },
    });
  };

  const patchReasoning = (patch: Partial<ReasoningConfig>) => {
    onUpdateConfig({
      ...config,
      reasoning: { ...reasoning, ...patch },
    });
  };

  const parseNonNegInt = (raw: string): number => {
    const n = Math.floor(Number(raw));
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n;
  };

  const selectedSecretSummary = selectedSecret
    ? `${selectedSecret.label} (${selectedSecret.maskedPreview})`
    : isGemini
      ? 'Built-in Server Secret (Default)'
      : 'No secret selected (click key icon)';

  const outriderTabs: Array<{
    id: import('../types/stable').OutriderProviderTab;
    label: string;
    detail: string;
  }> = [
    { id: 'profile', label: 'Connection Profile', detail: PROVIDER_LABELS[config.activeBackend] },
    { id: 'reasoning', label: 'Reasoning', detail: config.reasoning?.requestReasoning ? 'Enabled' : 'Standard' },
    { id: 'template', label: 'Context Template', detail: config.contextTemplate?.useInstructFormatting ? 'Instruct on' : 'Chat messages' },
    { id: 'reset', label: 'Reset', detail: 'Restore defaults' },
  ];

  const activeModelDisplay =
    config.activeBackend === 'gemini'
      ? config.geminiModel || 'Default Gemini'
      : config.activeBackend === 'anthropic'
        ? config.anthropic?.model || 'Claude'
        : config.activeBackend === 'llamacpp'
          ? config.llamaCpp.model || 'Local model'
          : config.openaiCompat.model || 'Custom model';

  return (
    <div
      className={
        isOutrider
          ? 'stable-view stable-view-connections flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden bg-[var(--bg-app)]'
          : 'stable-view stable-view-connections flex-1 overflow-y-auto px-4 sm:px-6 py-4 bg-[var(--bg-app)]'
      }
    >
      {isOutrider && (
        <aside
          data-outrider-pane="provider-deck"
          aria-label="Provider switchboard"
          style={{ width: undefined }}
          className="lg:w-[252px] shrink-0 border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 flex flex-col"
        >
          <div className="hidden lg:block px-4 py-3.5 border-b border-[var(--border-subtle)] space-y-1">
            <h1 className="font-display text-base font-semibold text-[var(--text-primary)] tracking-tight">
              Switchboard
            </h1>
            <div className="text-[11px] font-medium text-[var(--accent)] truncate">
              {PROVIDER_LABELS[config.activeBackend]}
            </div>
            <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
              {activeModelDisplay}
            </div>
          </div>
          <nav className="flex lg:flex-col gap-1 p-2 overflow-x-auto lg:overflow-x-visible lg:flex-1">
            {outriderTabs.map((tab) => {
              const active = activeOutriderTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`outrider-provider-tab-${tab.id}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setOutriderTab(tab.id)}
                  className={`text-left rounded-lg px-3 py-2 transition-colors whitespace-nowrap lg:whitespace-normal shrink-0 border ${
                    active
                      ? 'bg-[var(--bg-active)] border-[var(--accent)]/50 text-[var(--text-primary)]'
                      : 'border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <div className="text-xs font-medium">{tab.label}</div>
                  <div className="hidden lg:block text-[10px] text-[var(--text-muted)] mt-0.5 truncate">
                    {tab.detail}
                  </div>
                </button>
              );
            })}
          </nav>
        </aside>
      )}

      <div
        className={
          isOutrider
            ? 'flex-1 min-w-0 overflow-y-auto px-4 sm:px-6 lg:px-8 py-5'
            : 'contents'
        }
      >
      <div className={isOutrider ? 'max-w-5xl mx-auto space-y-6 pb-8' : 'max-w-4xl mx-auto space-y-5 pb-8'}>
        {/* Header */}
        {!isOutrider && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
            <div>
              <h1 className="font-display text-xl font-semibold text-[var(--text-primary)]">
                Provider
              </h1>
              <p className="text-xs text-[var(--text-muted)]">
                Manage connection profiles, reasoning options, and context template formatting.
              </p>
            </div>
          </div>
        )}

        {/* # Connection Profile */}
        <section
          aria-label="Connection Profile"
          className={showProfile ? 'space-y-3' : 'hidden'}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              Connection Profile
            </h2>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                ref={profileImportRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportConnectionProfile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => profileImportRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Upload className="w-3.5 h-3.5" />
                Import
              </button>
              <button
                type="button"
                onClick={handleExportConnectionProfile}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Download className="w-3.5 h-3.5" />
                Export
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3.5">
            {/* Saved Profiles Bar */}
            <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-[var(--border-subtle)]">
              <select
                aria-label="Select connection profile"
                value={activeProfileId}
                onChange={(e) => applyConnectionProfile(e.target.value)}
                className="flex-1 min-w-[160px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="">No saved profile selected</option>
                {connectionProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              {activeConnectionProfile && (
                <button
                  type="button"
                  onClick={handleOverwriteActiveProfile}
                  title="Update selected profile with current settings"
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                >
                  <Save className="w-3.5 h-3.5" />
                  Update
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setNewProfileName(
                    activeConnectionProfile ? `${activeConnectionProfile.name} Copy` : ''
                  );
                  setSavingProfile((v) => !v);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                <Plus className="w-3.5 h-3.5" />
                Save Profile
              </button>

              {activeConnectionProfile && (
                <button
                  type="button"
                  onClick={() => handleDeleteConnectionProfile(activeConnectionProfile.id)}
                  aria-label="Delete connection profile"
                  title="Delete selected profile"
                  className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--danger)]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {savingProfile && (
              <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5">
                <input
                  type="text"
                  value={newProfileName}
                  placeholder="Profile name (e.g. Local Qwen 27B)"
                  onChange={(e) => setNewProfileName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveNewConnectionProfile();
                  }}
                  className="flex-1 min-w-0 bg-transparent text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSaveNewConnectionProfile}
                  disabled={!newProfileName.trim()}
                  className="rounded-md bg-[var(--accent)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-fg)] disabled:opacity-40"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setSavingProfile(false)}
                  className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] px-1"
                >
                  Cancel
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Provider Modal Trigger Button */}
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Provider
                </label>
                <button
                  type="button"
                  data-testid="open-providers-btn"
                  onClick={() => setProvidersModalOpen(true)}
                  className="w-full flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors text-left"
                >
                  <span className="truncate">{activePresetMeta.label}</span>
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />
                </button>
              </div>

              {/* API Key / Secret Picker */}
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  API Key / Secret
                </label>
                <div className="flex items-center gap-1.5">
                  <div
                    data-testid="selected-secret-display"
                    className={`flex-1 min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-2 text-xs truncate ${
                      selectedSecret
                        ? 'font-mono text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {selectedSecretSummary}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSecretsModalOpen(true)}
                    aria-label="Open API secrets vault"
                    title="Manage & select API secrets"
                    className="shrink-0 inline-flex items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] p-2 text-[var(--accent)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors"
                  >
                    <KeyRound className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {isGemini && (
              <div className="space-y-2.5 pt-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label
                        htmlFor="gemini-model-input"
                        className="block text-[11px] font-medium text-[var(--text-secondary)]"
                      >
                        Gemini Model ID
                      </label>
                      <button
                        type="button"
                        onClick={handleSyncModels}
                        disabled={syncingModels}
                        title="Sync live Gemini models from Google AI Studio"
                        className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--accent)] hover:underline disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${syncingModels ? 'animate-spin' : ''}`} />
                        {syncingModels
                          ? 'Syncing...'
                          : discoveredModels.length > 0
                            ? `Sync (${discoveredModels.length})`
                            : 'Sync Live'}
                      </button>
                    </div>
                    <ModelIdCombobox
                      id="gemini-model-input"
                      ariaLabel="Gemini Model ID"
                      value={config.geminiModel}
                      placeholder="gemini-3.5-flash-lite"
                      options={geminiModelOptions}
                      onChange={(next) => onUpdateConfig({ ...config, geminiModel: next })}
                    />
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--text-muted)] sm:pt-5">
                    Auto-syncs available <code className="font-mono">gemini-*</code> models, or
                    type any newly launched alias directly. Uses Stable&apos;s server route with the
                    built-in server key by default.
                  </p>
                </div>
                {config.geminiModel.trim() && !geminiModelValid && activeLifecycle.status === 'active' && (
                  <div className="flex items-start gap-2 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3 py-2 text-[11px] text-[var(--danger)]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      &quot;{config.geminiModel}&quot; does not look like a valid Gemini model ID
                      (expected gemini-*).
                    </span>
                  </div>
                )}
              </div>
            )}

            {isAnthropic && (
              <div className="space-y-3 pt-1">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="anthropic-base-url"
                      className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                    >
                      Anthropic Base URL
                    </label>
                    <input
                      id="anthropic-base-url"
                      type="url"
                      value={anthropicCfg.baseUrl}
                      placeholder="https://api.anthropic.com"
                      onChange={(e) =>
                        onUpdateConfig({
                          ...config,
                          anthropic: { ...anthropicCfg, baseUrl: e.target.value },
                        })
                      }
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label
                        htmlFor="anthropic-model-input"
                        className="block text-[11px] font-medium text-[var(--text-secondary)]"
                      >
                        Claude Model ID
                      </label>
                      <button
                        type="button"
                        onClick={handleSyncModels}
                        disabled={syncingModels}
                        title="Sync live Claude models and lifecycle metadata"
                        className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--accent)] hover:underline disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${syncingModels ? 'animate-spin' : ''}`} />
                        {syncingModels
                          ? 'Syncing...'
                          : discoveredModels.length > 0
                            ? `Sync (${discoveredModels.length})`
                            : 'Sync Live'}
                      </button>
                    </div>
                    <ModelIdCombobox
                      id="anthropic-model-input"
                      ariaLabel="Claude Model ID"
                      value={anthropicCfg.model}
                      placeholder="claude-sonnet-5-6"
                      options={anthropicModelOptions}
                      onChange={(next) =>
                        onUpdateConfig({
                          ...config,
                          anthropic: { ...anthropicCfg, model: next },
                        })
                      }
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label
                      htmlFor="anthropic-thinking-budget"
                      className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                    >
                      Extended Thinking Budget (tokens)
                    </label>
                    <input
                      id="anthropic-thinking-budget"
                      type="number"
                      min={0}
                      max={32000}
                      step={512}
                      value={anthropicCfg.thinkingBudgetTokens ?? 0}
                      onChange={(e) => {
                        const raw = Math.floor(Number(e.target.value));
                        const next = !Number.isFinite(raw) || raw <= 0 ? 0 : Math.min(32000, raw);
                        onUpdateConfig({
                          ...config,
                          anthropic: { ...anthropicCfg, thinkingBudgetTokens: next },
                        });
                      }}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular text-[var(--text-primary)]"
                    />
                    <p className="text-[10px] text-[var(--text-muted)] mt-0.5">
                      0 disables thinking. Anthropic requires 1024+ when enabled.
                    </p>
                  </div>

                  <div className="flex items-start justify-between gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2.5 self-start">
                    <span className="text-xs text-[var(--text-secondary)]">
                      Enable prompt caching (<code className="font-mono">cache_control</code>) for
                      system &amp; stable context prefixes.
                    </span>
                    <SegmentedToggle
                      ariaLabel="Enable prompt caching"
                      checked={anthropicCfg.enablePromptCaching ?? true}
                      onChange={(checked) =>
                        onUpdateConfig({
                          ...config,
                          anthropic: { ...anthropicCfg, enablePromptCaching: checked },
                        })
                      }
                    />
                  </div>
                </div>

                <p className="text-[11px] text-[var(--text-muted)]">
                  Routed through Stable&apos;s server with native <code className="font-mono">/v1/messages</code>,
                  image attachments, and live <code className="font-mono">/v1/models</code> lifecycle sync.
                </p>
              </div>
            )}

            {(config.activeBackend === 'llamacpp' || config.activeBackend === 'openai') &&
              (() => {
                const isLlama = config.activeBackend === 'llamacpp';
                const sub = isLlama ? config.llamaCpp : config.openaiCompat;
                const patchSub = (patch: Partial<typeof sub>) => {
                  if (isLlama) {
                    onUpdateConfig({ ...config, llamaCpp: { ...sub, ...patch } });
                  } else {
                    onUpdateConfig({ ...config, openaiCompat: { ...sub, ...patch } });
                  }
                };
                const showMixedContentHint =
                  isHttpsPage && sub.directBrowser && isLocalHttpUrl(sub.baseUrl);

                return (
                  <div className="space-y-3 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                          Endpoint / Proxy Base URL
                        </label>
                        <input
                          type="url"
                          value={sub.baseUrl}
                          placeholder={
                            isLlama ? 'http://127.0.0.1:9931' : 'https://api.example.com/v1'
                          }
                          onChange={(e) => patchSub({ baseUrl: e.target.value })}
                          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono text-[var(--text-primary)]"
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <label
                            htmlFor="openai-model-input"
                            className="block text-[11px] font-medium text-[var(--text-secondary)]"
                          >
                            Model ID
                          </label>
                          <button
                            type="button"
                            onClick={handleSyncModels}
                            disabled={syncingModels}
                            title="Fetch live model catalog from endpoint"
                            className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--accent)] hover:underline disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${syncingModels ? 'animate-spin' : ''}`}
                            />
                            {syncingModels
                              ? 'Syncing...'
                              : discoveredModels.length > 0
                                ? `Sync (${discoveredModels.length})`
                                : 'Sync Live'}
                          </button>
                        </div>
                        <ModelIdCombobox
                          id="openai-model-input"
                          ariaLabel="Model ID"
                          value={sub.model}
                          placeholder={activePresetMeta.placeholderModel ?? 'model-id'}
                          options={openAiModelOptions}
                          onChange={(next) => patchSub({ model: next })}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                      <div className="flex items-start justify-between gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2">
                        <span className="text-xs text-[var(--text-secondary)]">
                          Direct browser request (for local{' '}
                          <code className="font-mono">127.0.0.1</code> servers with CORS; sends the
                          selected key directly from the browser. Leave off to route remote HTTPS
                          endpoints through the SSRF-pinned server proxy).
                        </span>
                        <SegmentedToggle
                          ariaLabel="Direct browser request"
                          checked={sub.directBrowser}
                          onChange={(checked) => patchSub({ directBrowser: checked })}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="sampler-mode-select"
                          className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                        >
                          Sampler Compatibility
                        </label>
                        <select
                          id="sampler-mode-select"
                          value={sub.samplerMode ?? 'auto'}
                          onChange={(e) =>
                            patchSub({ samplerMode: e.target.value as SamplerMode })
                          }
                          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                        >
                          <option value="auto">Auto (detect from backend/URL)</option>
                          <option value="extended">Extended (llama.cpp / Kobold / vLLM)</option>
                          <option value="strict-openai">Strict OpenAI (standard params only)</option>
                        </select>
                      </div>
                    </div>

                    {showMixedContentHint && (
                      <div className="flex items-start gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--accent)]" />
                        <span>
                          This page is served over HTTPS while your endpoint uses local HTTP.
                          Chromium allows <code className="font-mono">127.0.0.1</code> if the local
                          server sends CORS headers (e.g. <code className="font-mono">--cors-origin</code>
                          ), whereas Safari/Firefox may block mixed content.
                        </span>
                      </div>
                    )}
                  </div>
                );
              })()}

            {activeLifecycle.status !== 'active' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3 py-2 text-[11px] text-[var(--danger)]">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    <strong className="font-semibold uppercase">
                      {activeLifecycle.status === 'retired' ? 'Retired' : 'Deprecated'}:
                    </strong>{' '}
                    <code className="font-mono">{activeModelId}</code> — {activeLifecycle.reason}
                  </span>
                </div>
                {activeLifecycle.replacement && (
                  <button
                    type="button"
                    onClick={() => applyActiveModelId(activeLifecycle.replacement!)}
                    className="shrink-0 rounded-md border border-[var(--danger)]/50 bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    Switch to {activeLifecycle.replacement}
                  </button>
                )}
              </div>
            )}

            {/* Test Connection & Additional Parameters */}
            <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
                Test Connection
              </button>

              <button
                type="button"
                data-testid="open-additional-params-btn"
                onClick={openAdditionalParamsModal}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  hasAdditionalParams
                    ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Braces className="w-3.5 h-3.5 text-[var(--accent)]" />
                Additional Parameters
                {hasAdditionalParams && (
                  <span className="font-mono-tabular text-[10px] text-[var(--accent)]">
                    ({Object.keys(activeAdditionalParamsCheck.params).length})
                  </span>
                )}
              </button>

              {catalogSyncedAt && !probeResult && discoveredModels.length > 0 && (
                <span className="text-[11px] text-[var(--text-muted)]">
                  Live catalog · {discoveredModels.length} model
                  {discoveredModels.length === 1 ? '' : 's'}
                </span>
              )}

              {probeResult && (
                <span
                  role="status"
                  className={`inline-flex items-center gap-1 text-xs ${
                    probeResult.ok ? 'text-[var(--accent)]' : 'text-[var(--danger)]'
                  }`}
                >
                  {probeResult.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  {probeResult.message}
                  {probeResult.ok && discoveredModels.length > 0 && (
                    <span className="text-[var(--text-muted)]">
                      {' '}
                      · {discoveredModels.length} in Model ID menu
                    </span>
                  )}
                </span>
              )}
            </div>
          </div>
        </section>

        {/* # Reasoning */}
        <section
          aria-label="Reasoning and thinking settings"
          className={
            !showReasoning
              ? 'hidden'
              : isOutrider
                ? 'space-y-4'
                : 'space-y-3 border-t border-[var(--border-subtle)] pt-4'
          }
        >
          <div className="flex items-center gap-2">
            <Brain className="w-4 h-4 text-[var(--accent)]" />
            <div>
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Reasoning
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Control model reasoning requests, parsing, display, and prompt history inclusion.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-3.5 py-2.5">
              <div>
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Request Model Reasoning
                </div>
                <div className="text-[10px] text-[var(--text-muted)] mt-0.5">
                  When disabled, reasoning controls below are turned off.
                </div>
              </div>
              <SegmentedToggle
                ariaLabel="Request Model Reasoning"
                checked={reasoning.requestReasoning}
                onChange={(checked) => patchReasoning({ requestReasoning: checked })}
              />
            </div>

            <div
              className={`space-y-3.5 transition-opacity ${
                !reasoning.requestReasoning ? 'opacity-45' : ''
              }`}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {(
                  [
                    {
                      key: 'autoParse',
                      label: 'Auto-Parse',
                      hint: 'Split prefix/suffix tags out of replies.',
                    },
                    {
                      key: 'autoExpand',
                      label: 'Auto-Expand',
                      hint: 'Open reasoning blocks by default.',
                    },
                    {
                      key: 'showThinking',
                      label: 'Show Hidden',
                      hint: 'Show collapsed thinking blocks in chat.',
                    },
                    {
                      key: 'addToPrompts',
                      label: 'Add to Prompts',
                      hint: 'Include recent thoughts in prompts.',
                    },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.key}
                    className="flex flex-col justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--text-primary)]">
                        {item.label}
                      </div>
                      <div className="text-[10px] leading-snug text-[var(--text-muted)] mt-0.5">
                        {item.hint}
                      </div>
                    </div>
                    <SegmentedToggle
                      ariaLabel={item.label}
                      disabled={!reasoning.requestReasoning}
                      checked={reasoning[item.key]}
                      onChange={(checked) => patchReasoning({ [item.key]: checked })}
                    />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
                <div>
                  <label
                    htmlFor="reasoning-max-prompts"
                    className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                  >
                    Max in Prompts{' '}
                    {reasoning.maxInPrompts === 0 && (
                      <span className="text-[var(--text-muted)]">(all)</span>
                    )}
                  </label>
                  <input
                    id="reasoning-max-prompts"
                    type="number"
                    min={0}
                    max={50}
                    disabled={!reasoning.requestReasoning || !reasoning.addToPrompts}
                    value={reasoning.maxInPrompts}
                    onChange={(e) =>
                      patchReasoning({ maxInPrompts: parseNonNegInt(e.target.value) })
                    }
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                  />
                </div>
                <div>
                  <label
                    htmlFor="reasoning-prefix"
                    className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                  >
                    Prefix Tag
                  </label>
                  <input
                    id="reasoning-prefix"
                    type="text"
                    disabled={!reasoning.requestReasoning}
                    value={reasoning.prefix}
                    placeholder="<think>"
                    onChange={(e) => patchReasoning({ prefix: e.target.value })}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono text-[var(--text-primary)] disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label
                    htmlFor="reasoning-suffix"
                    className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                  >
                    Suffix Tag
                  </label>
                  <input
                    id="reasoning-suffix"
                    type="text"
                    disabled={!reasoning.requestReasoning}
                    value={reasoning.suffix}
                    placeholder="</think>"
                    onChange={(e) => patchReasoning({ suffix: e.target.value })}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono text-[var(--text-primary)] disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label
                    htmlFor="reasoning-separator"
                    className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                  >
                    Separator
                  </label>
                  <input
                    id="reasoning-separator"
                    type="text"
                    disabled={!reasoning.requestReasoning}
                    value={reasoning.separator.replace(/\n/g, '\\n')}
                    placeholder="\n\n"
                    onChange={(e) =>
                      patchReasoning({ separator: e.target.value.replace(/\\n/g, '\n') })
                    }
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono text-[var(--text-primary)] disabled:cursor-not-allowed"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* # Context Template & Formatting (Positioned under Reasoning) */}
        <section
          aria-label="Context Template and Formatting"
          className={
            !showTemplate
              ? 'hidden'
              : isOutrider
                ? 'space-y-3'
                : 'border-t border-[var(--border-subtle)] pt-4'
          }
        >
          <button
            type="button"
            aria-expanded={contextOpen}
            onClick={() => setContextOpen((v) => !v)}
            className="w-full flex items-center justify-between gap-2 text-left rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 hover:border-[var(--border-strong)] transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Layers className="w-4 h-4 text-[var(--accent)] shrink-0" />
              <div className="min-w-0">
                <div className="font-display text-base font-semibold text-[var(--text-primary)]">
                  Context Template &amp; Formatting
                </div>
                <p className="text-[11px] text-[var(--text-muted)] truncate">
                  {isChatCompletionIgnored
                    ? 'Ignored by Chat Completion API (options greyed out for active provider).'
                    : 'Configure story string and instruct prefixes/suffixes.'}
                </p>
              </div>
            </div>
            {contextOpen ? (
              <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            )}
          </button>

          {contextOpen && (
            <div
              className={`mt-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3.5 ${
                isChatCompletionIgnored ? 'opacity-50' : ''
              }`}
            >
              {isChatCompletionIgnored && (
                <p className="text-[11px] text-[var(--text-muted)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2">
                  {isAnthropic ? 'Anthropic Messages' : 'Google AI Studio'} uses structured chat
                  turns and ignores raw instruct text templates. Switch to Custom OpenAI-compatible
                  or llama.cpp to enable Instruct Mode.
                </p>
              )}

              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Story String
                </label>
                <textarea
                  rows={3}
                  disabled={isChatCompletionIgnored}
                  value={contextTemplate.storyString}
                  onChange={(e) => patchContextTemplate({ storyString: e.target.value })}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono text-[var(--text-primary)] disabled:cursor-not-allowed"
                />
                <p className="mt-1 text-[10px] text-[var(--text-muted)]">
                  Used when Instruct Formatting is enabled. Slots:{' '}
                  <code className="font-mono">{'{{system}}'}</code>,{' '}
                  <code className="font-mono">{'{{description}}'}</code>,{' '}
                  <code className="font-mono">{'{{personality}}'}</code>,{' '}
                  <code className="font-mono">{'{{scenario}}'}</code>,{' '}
                  <code className="font-mono">{'{{persona}}'}</code>,{' '}
                  <code className="font-mono">{'{{lore}}'}</code>,{' '}
                  <code className="font-mono">{'{{mesExamples}}'}</code>,{' '}
                  <code className="font-mono">{'{{postHistory}}'}</code>.
                </p>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2">
                <span className="text-xs text-[var(--text-primary)]">Use Instruct Formatting</span>
                <SegmentedToggle
                  ariaLabel="Use Instruct Formatting"
                  disabled={isChatCompletionIgnored}
                  checked={contextTemplate.useInstructFormatting}
                  onChange={(checked) =>
                    patchContextTemplate({ useInstructFormatting: checked })
                  }
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(
                  [
                    ['systemPrefix', 'System Prefix'],
                    ['systemSuffix', 'System Suffix'],
                    ['userPrefix', 'User Prefix'],
                    ['userSuffix', 'User Suffix'],
                    ['assistantPrefix', 'Assistant Prefix'],
                    ['assistantSuffix', 'Assistant Suffix'],
                  ] as Array<[keyof ContextTemplateConfig, string]>
                ).map(([key, label]) => (
                  <div key={key}>
                    <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                      {label}
                    </label>
                    <input
                      type="text"
                      disabled={isChatCompletionIgnored}
                      value={String(contextTemplate[key] ?? '')}
                      onChange={(e) => patchContextTemplate({ [key]: e.target.value })}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono text-[var(--text-primary)] disabled:cursor-not-allowed"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Chat Separator
                </label>
                <input
                  type="text"
                  disabled={isChatCompletionIgnored}
                  value={contextTemplate.chatSeparator}
                  onChange={(e) => patchContextTemplate({ chatSeparator: e.target.value })}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono text-[var(--text-primary)] disabled:cursor-not-allowed"
                />
              </div>
            </div>
          )}
        </section>

        {/* # Reset Connections */}
        <section
          aria-label="Reset Connections"
          className={
            !showReset
              ? 'hidden'
              : isOutrider
                ? 'space-y-3'
                : 'border-t border-[var(--border-subtle)] pt-4'
          }
        >
          <div className="rounded-xl border border-[var(--danger)]/35 bg-[var(--bg-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Reset Connections
              </h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Resets only this Provider tab (profiles, provider config, reasoning, and context
                template). Characters, chats, lorebooks, secrets, and settings stay intact.
              </p>
            </div>
            <button
              type="button"
              data-testid="reset-connections-btn"
              onClick={() => setResetModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--danger)]/50 bg-[var(--danger)]/10 px-3.5 py-2 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger)]/20 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Connections
            </button>
          </div>
        </section>
      </div>
      </div>

      {/* Providers Modal */}
      {providersModalOpen &&
        (() => {
          const query = providerSearch.trim().toLowerCase();
          const filteredPresets = query
            ? PROVIDER_PRESETS.filter(
                (p) =>
                  p.label.toLowerCase().includes(query) ||
                  p.subtitle.toLowerCase().includes(query) ||
                  (p.baseUrl && p.baseUrl.toLowerCase().includes(query)) ||
                  (p.placeholderModel && p.placeholderModel.toLowerCase().includes(query))
              )
            : PROVIDER_PRESETS;
          const groups = [
            { key: 'other', title: 'Managed & Custom' },
            { key: 'cloud', title: 'Cloud APIs' },
            { key: 'local', title: 'Local & Self-Hosted' },
          ] as const;

          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Providers"
              onClick={() => {
                setProviderSearch('');
                setProvidersModalOpen(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setProviderSearch('');
                  setProvidersModalOpen(false);
                }
              }}
              tabIndex={-1}
              className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
              >
                <div className="px-5 pt-5 pb-3 border-b border-[var(--border-subtle)] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                      Providers{' '}
                      <span className="text-xs font-normal text-[var(--text-muted)]">
                        ({PROVIDER_PRESETS.length})
                      </span>
                    </h3>
                    <button
                      type="button"
                      aria-label="Close providers window"
                      onClick={() => {
                        setProviderSearch('');
                        setProvidersModalOpen(false);
                      }}
                      className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="relative flex items-center">
                    <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 pointer-events-none" />
                    <input
                      type="text"
                      autoFocus
                      value={providerSearch}
                      onChange={(e) => setProviderSearch(e.target.value)}
                      placeholder="Search 31 providers (OpenAI, Anthropic, xAI, Ollama, Venice...)"
                      aria-label="Search providers"
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-8 pr-8 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                    />
                    {providerSearch && (
                      <button
                        type="button"
                        aria-label="Clear provider search"
                        onClick={() => setProviderSearch('')}
                        className="absolute right-2 p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-5 space-y-4">
                  {filteredPresets.length === 0 ? (
                    <div className="text-center py-8 text-xs text-[var(--text-muted)]">
                      No providers match &quot;{providerSearch}&quot;. Try Custom
                      (OpenAI-compatible) for arbitrary endpoints.
                    </div>
                  ) : (
                    groups.map(({ key, title }) => {
                      const items = filteredPresets.filter((p) => p.group === key);
                      if (items.length === 0) return null;
                      return (
                        <div key={key} className="space-y-2">
                          <div className="text-[11px] font-semibold text-[var(--text-muted)] px-0.5">
                            {title} ({items.length})
                          </div>
                          {items.map((preset) => (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => selectProviderPreset(preset)}
                              className={`w-full text-left rounded-xl border p-3 transition-colors ${
                                activePresetMeta.id === preset.id
                                  ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                                  : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-semibold text-[var(--text-primary)]">
                                  {preset.label}
                                </span>
                                {preset.baseUrl && (
                                  <span className="text-[10px] font-mono text-[var(--text-muted)] truncate max-w-[200px]">
                                    {preset.baseUrl.replace(/^https?:\/\//, '')}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                                {preset.subtitle}
                              </div>
                            </button>
                          ))}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          );
        })()}

      {/* Reset Connections Confirmation Modal */}
      {resetModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reset Connections confirmation"
          onClick={() => setResetModalOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setResetModalOpen(false);
          }}
          tabIndex={-1}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4"
          >
            <div>
              <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                You sure?
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                This resets all Provider tab settings and saved connection profiles back to defaults.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetModalOpen(false)}
                className="rounded-lg border border-[var(--border-subtle)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                No
              </button>
              <button
                type="button"
                onClick={() => {
                  setResetModalOpen(false);
                  onResetModelOnly();
                }}
                className="rounded-lg bg-[var(--danger)] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90"
              >
                You sure? Reset
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Additional Parameters JSON Modal */}
      {additionalParamsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Additional Parameters JSON"
          onClick={() => setAdditionalParamsOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setAdditionalParamsOpen(false);
          }}
          tabIndex={-1}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                  Additional Parameters
                </h3>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  Extra JSON merged into requests for {activePresetMeta.label} (saved per provider
                  and connection profile).
                </p>
              </div>
              <button
                type="button"
                aria-label="Close additional parameters"
                onClick={() => setAdditionalParamsOpen(false)}
                className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <textarea
                rows={9}
                spellCheck={false}
                value={additionalParamsDraft}
                placeholder={additionalParamsPlaceholder}
                aria-label="Additional parameters JSON object"
                onChange={(e) => setAdditionalParamsDraft(e.target.value)}
                className={`w-full rounded-xl border bg-[var(--bg-input)] p-3 text-xs font-mono leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70 focus:outline-none ${
                  draftAdditionalParamsCheck.ok
                    ? 'border-[var(--border-subtle)] focus:border-[var(--accent)]'
                    : 'border-[var(--danger)] focus:border-[var(--danger)]'
                }`}
              />

              {!draftAdditionalParamsCheck.ok && draftAdditionalParamsCheck.error && (
                <div className="flex items-start gap-2 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3 py-2 text-[11px] text-[var(--danger)]">
                  <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{draftAdditionalParamsCheck.error}</span>
                </div>
              )}

              {draftAdditionalParamsCheck.ok &&
                draftAdditionalParamsCheck.strippedKeys &&
                draftAdditionalParamsCheck.strippedKeys.length > 0 && (
                  <div className="flex items-start gap-2 rounded-lg border border-[var(--accent)]/40 bg-[var(--bg-input)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--accent)]" />
                    <span>
                      Reserved or unsafe keys will be ignored:{' '}
                      <code className="font-mono text-[var(--text-primary)]">
                        {draftAdditionalParamsCheck.strippedKeys.join(', ')}
                      </code>
                    </span>
                  </div>
                )}

              {draftAdditionalParamsCheck.ok &&
                (!draftAdditionalParamsCheck.strippedKeys ||
                  draftAdditionalParamsCheck.strippedKeys.length === 0) && (
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {additionalParamsDraft.trim()
                      ? `Valid JSON object (${Object.keys(draftAdditionalParamsCheck.params).length} top-level key${
                          Object.keys(draftAdditionalParamsCheck.params).length === 1 ? '' : 's'
                        }). Routing and auth keys like model, messages, and apiKey are always ignored.`
                      : 'Leave blank to send no extra parameters. Examples: thinkingConfig, responseMimeType, reasoning_effort.'}
                  </p>
                )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => setAdditionalParamsDraft('')}
                disabled={!additionalParamsDraft.trim()}
                className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                Clear
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAdditionalParamsOpen(false)}
                  className="rounded-lg border border-[var(--border-subtle)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!draftAdditionalParamsCheck.ok}
                  onClick={handleSaveAdditionalParams}
                  className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-40"
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {secretsModalOpen && (
        <Suspense fallback={null}>
          <SecretsModal
            secrets={secrets}
            selectedSecretId={activeSecretId}
            allowBuiltInServerDefault={isGemini}
            providerLabel={activePresetMeta.label}
            onSelectSecret={setSelectedSecretId}
            onAddSecret={onAddSecret}
            onDeleteSecret={onDeleteSecret}
            onReplaceSecrets={onReplaceSecrets}
            onClose={() => setSecretsModalOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
};
