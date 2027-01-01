import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Download,
  ListOrdered,
  Lock,
  Plus,
  Regex,
  RotateCcw,
  SlidersHorizontal,
  Terminal,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import type {
  BackendConfig,
  PromptBlock,
  PromptProfile,
  PromptRole,
  SamplingPreset,
  UserSettings,
} from '../types/sable';
import { DEFAULT_PROMPT_MANAGER } from '../core/seedData';
import { SegmentedToggle } from './SegmentedToggle';
import { BetaLabel } from './BetaLabel';
import { stripPrototypeKeys } from '../core/coreUtils';
import { deferredDownload } from '../core/media';
import {
  DEFAULT_SAMPLING_VALUES,
  isGeminiSamplingOverrideUnsupported,
} from '../services/storage';
import { getSupportedThinkingLevelsForModel } from '../core/providerUtils';
import { getCachedModelCatalog } from '../services/modelCatalog';

import { TokenizerCard } from './TokenizerCard';

const RegexModal = lazy(() =>
  import('./RegexModal').then((m) => ({ default: m.RegexModal }))
);
const ScriptLibraryModal = lazy(() =>
  import('./ScriptLibraryModal').then((m) => ({ default: m.ScriptLibraryModal }))
);

interface SystemViewProps {
  config: BackendConfig;
  settings: UserSettings;
  presets: SamplingPreset[];
  activePreset: SamplingPreset;
  onUpdateConfig: (next: BackendConfig) => void;
  onUpdateSettings: (next: UserSettings) => void;
  onSelectPreset: (presetId: string) => void;
  onUpdatePreset: (updated: SamplingPreset) => void;
  onCreatePreset: () => void;
  onDeletePreset: (presetId: string) => void;
  onResetSystem: () => void;
  onNotify: (msg: string) => void;
  isOutrider?: boolean;
  outriderTab?: import('../types/stable').OutriderSystemTab;
  onChangeOutriderTab?: (tab: import('../types/stable').OutriderSystemTab) => void;
}

const DEPTH_LABELS: Record<'minimal' | 'low' | 'medium' | 'high' | 'xhigh', string> = {
  minimal: 'Minimal (Fastest)',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High',
};

function normalizeImportedPromptProfile(raw: unknown): PromptProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = stripPrototypeKeys(raw) as Record<string, unknown>;

  if (Array.isArray(obj.blocks)) {
    const blocks: PromptBlock[] = obj.blocks
      .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
      .slice(0, 200)
      .map((b, idx) => ({
        id: typeof b.id === 'string' && b.id ? b.id : `blk-imp-${Date.now()}-${idx}`,
        identifier:
          typeof b.identifier === 'string' && b.identifier ? b.identifier : `custom_${idx + 1}`,
        name: typeof b.name === 'string' && b.name ? b.name : `Prompt ${idx + 1}`,
        role:
          b.role === 'user' || b.role === 'assistant' || b.role === 'system' ? b.role : 'system',
        content: typeof b.content === 'string' ? b.content : '',
        enabled: b.enabled !== false,
        marker:
          typeof b.marker === 'string' &&
          [
            'custom',
            'world_info_before',
            'char_description',
            'char_personality',
            'scenario',
            'persona',
            'world_info_after',
            'mes_example',
            'chat_history',
          ].includes(b.marker)
            ? (b.marker as PromptBlock['marker'])
            : 'custom',
        ...(typeof b.injection_position === 'number' && Number.isFinite(b.injection_position)
          ? { injection_position: Math.floor(b.injection_position) }
          : {}),
        ...(typeof b.injection_depth === 'number' && Number.isFinite(b.injection_depth)
          ? { injection_depth: Math.max(0, Math.floor(b.injection_depth)) }
          : {}),
        ...(typeof b.injection_order === 'number' && Number.isFinite(b.injection_order)
          ? { injection_order: Math.floor(b.injection_order) }
          : {}),
        ...(typeof b.forbid_overrides === 'boolean' ? { forbid_overrides: b.forbid_overrides } : {}),
      }));
    return {
      id: `pm-${Date.now()}`,
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'Imported Profile',
      blocks,
    };
  }

  // Standard chat completion preset format ({ prompts: [...], prompt_order?: [...] })
  if (Array.isArray(obj.prompts)) {
    const byId = new Map<string, Record<string, unknown>>();
    for (const entry of obj.prompts.slice(0, 200)) {
      if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>;
        const id = typeof rec.identifier === 'string' ? rec.identifier : '';
        if (id) byId.set(id, rec);
      }
    }

    const orderList: Array<{ identifier: string; enabled: boolean }> = [];
    if (Array.isArray(obj.prompt_order)) {
      const globalOrder =
        obj.prompt_order.find(
          (
            po
          ): po is {
            character_id?: number;
            order?: Array<{ identifier?: string; enabled?: boolean }>;
          } => Boolean(po && typeof po === 'object' && Array.isArray((po as { order?: unknown }).order))
        ) ?? null;
      if (globalOrder?.order) {
        for (const item of globalOrder.order) {
          if (typeof item.identifier === 'string') {
            orderList.push({ identifier: item.identifier, enabled: item.enabled !== false });
          }
        }
      }
    }

    const markerMap: Record<string, PromptBlock['marker']> = {
      worldInfoBefore: 'world_info_before',
      charDescription: 'char_description',
      charPersonality: 'char_personality',
      scenario: 'scenario',
      personaDescription: 'persona',
      worldInfoAfter: 'world_info_after',
      dialogueExamples: 'mes_example',
      chatHistory: 'chat_history',
    };

    const used = new Set<string>();
    const blocks: PromptBlock[] = [];

    const pushFromRecord = (rec: Record<string, unknown>, enabledOverride?: boolean) => {
      const identifier =
        typeof rec.identifier === 'string' && rec.identifier
          ? rec.identifier
          : `custom_${blocks.length + 1}`;
      used.add(identifier);
      blocks.push({
        id: `blk-st-${Date.now()}-${blocks.length}`,
        identifier,
        name: typeof rec.name === 'string' && rec.name ? rec.name : identifier,
        role:
          rec.role === 'user' || rec.role === 'assistant' || rec.role === 'system'
            ? rec.role
            : 'system',
        content: typeof rec.content === 'string' ? rec.content : '',
        enabled: enabledOverride !== undefined ? enabledOverride : rec.enabled !== false,
        marker: markerMap[identifier] ?? 'custom',
        ...(typeof rec.injection_position === 'number' && Number.isFinite(rec.injection_position)
          ? { injection_position: Math.floor(rec.injection_position) }
          : {}),
        ...(typeof rec.injection_depth === 'number' && Number.isFinite(rec.injection_depth)
          ? { injection_depth: Math.max(0, Math.floor(rec.injection_depth)) }
          : {}),
        ...(typeof rec.injection_order === 'number' && Number.isFinite(rec.injection_order)
          ? { injection_order: Math.floor(rec.injection_order) }
          : {}),
        ...(typeof rec.forbid_overrides === 'boolean'
          ? { forbid_overrides: rec.forbid_overrides }
          : {}),
      });
    };

    for (const ord of orderList) {
      const rec = byId.get(ord.identifier);
      if (rec) pushFromRecord(rec, ord.enabled);
    }
    for (const entry of obj.prompts) {
      if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>;
        const id = typeof rec.identifier === 'string' ? rec.identifier : '';
        if (!id || !used.has(id)) pushFromRecord(rec);
      }
    }

    return {
      id: `pm-${Date.now()}`,
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'Imported Prompt Profile',
      blocks,
    };
  }

  return null;
}

export const SystemView: React.FC<SystemViewProps> = ({
  config,
  settings,
  presets,
  activePreset,
  onUpdateConfig,
  onUpdateSettings,
  onSelectPreset,
  onUpdatePreset,
  onCreatePreset,
  onDeletePreset,
  onResetSystem,
  onNotify,
  isOutrider = false,
  outriderTab = 'sampling',
  onChangeOutriderTab,
}) => {
  const [localOutriderTab, setLocalOutriderTab] =
    useState<import('../types/stable').OutriderSystemTab>(outriderTab);
  const activeOutriderTab = onChangeOutriderTab ? outriderTab : localOutriderTab;
  const setOutriderTab = (tab: import('../types/stable').OutriderSystemTab) => {
    setLocalOutriderTab(tab);
    onChangeOutriderTab?.(tab);
  };
  const showSampling = !isOutrider || activeOutriderTab === 'sampling' || activeOutriderTab === 'all';
  const showPrompts = !isOutrider || activeOutriderTab === 'prompts' || activeOutriderTab === 'all';
  const showHandling = !isOutrider || activeOutriderTab === 'handling' || activeOutriderTab === 'all';
  const showOrder = !isOutrider || activeOutriderTab === 'order' || activeOutriderTab === 'all';
  const [addingPrompt, setAddingPrompt] = useState(false);
  const [newBlockName, setNewBlockName] = useState('');
  const [newBlockRole, setNewBlockRole] = useState<PromptRole>('system');
  const [newBlockContent, setNewBlockContent] = useState('');
  const [creatingPmProfile, setCreatingPmProfile] = useState(false);
  const [newPmProfileName, setNewPmProfileName] = useState('');
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [regexModalOpen, setRegexModalOpen] = useState(false);
  const [scriptLibraryOpen, setScriptLibraryOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [preHistoryOpen, setPreHistoryOpen] = useState(false);
  const [impersonateOpen, setImpersonateOpen] = useState(false);
  const [authorNoteOpen, setAuthorNoteOpen] = useState(false);
  const promptImportRef = useRef<HTMLInputElement | null>(null);

  const isGemini = config.activeBackend === 'gemini';
  const activeModelId = isGemini
    ? config.geminiModel
    : config.activeBackend === 'anthropic'
      ? (config.anthropic?.model ?? '')
      : config.activeBackend === 'llamacpp'
        ? config.llamaCpp.model
        : config.openaiCompat.model;
  const activeBaseUrl =
    config.activeBackend === 'anthropic'
      ? config.anthropic?.baseUrl
      : config.activeBackend === 'llamacpp'
        ? config.llamaCpp.baseUrl
        : config.activeBackend === 'openai'
          ? config.openaiCompat.baseUrl
          : undefined;
  const isGeminiSamplingLocked = isGemini && isGeminiSamplingOverrideUnsupported(config.geminiModel);
  const supportedDepths = useMemo(() => {
    const cached = getCachedModelCatalog(config.activeBackend, activeBaseUrl);
    return getSupportedThinkingLevelsForModel(
      config.activeBackend,
      activeModelId,
      cached?.entries
    );
  }, [config.activeBackend, activeBaseUrl, activeModelId]);
  useEffect(() => {
    if (!supportedDepths.includes(activePreset.thinkingLevel)) {
      const nextDepth = supportedDepths.includes('low') ? 'low' : supportedDepths[0];
      if (nextDepth && nextDepth !== activePreset.thinkingLevel) {
        onUpdatePreset({ ...activePreset, thinkingLevel: nextDepth });
      }
    }
  }, [supportedDepths, activePreset, onUpdatePreset]);
  const enableStreaming = config.enableStreaming !== false;

  const promptManager = config.promptManager ?? DEFAULT_PROMPT_MANAGER;
  const activePmProfile =
    promptManager.profiles.find((p) => p.id === promptManager.activeProfileId) ??
    promptManager.profiles[0] ??
    DEFAULT_PROMPT_MANAGER.profiles[0];

  const parseNonNegFloat = (raw: string): number => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n;
  };

  const parseNonNegInt = (raw: string): number => {
    const n = Math.floor(Number(raw));
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n;
  };

  const patchPromptManager = (patch: Partial<typeof promptManager>) => {
    onUpdateConfig({
      ...config,
      promptManager: { ...promptManager, ...patch },
    });
  };

  const updateActivePmProfile = (updater: (p: PromptProfile) => PromptProfile) => {
    patchPromptManager({
      profiles: promptManager.profiles.map((p) =>
        p.id === activePmProfile.id ? updater(p) : p
      ),
    });
  };

  const handleMoveBlock = (idx: number, direction: -1 | 1) => {
    const nextIdx = idx + direction;
    if (nextIdx < 0 || nextIdx >= activePmProfile.blocks.length) return;
    updateActivePmProfile((p) => {
      const copy = [...p.blocks];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return { ...p, blocks: copy };
    });
  };

  const handlePatchBlock = (blockId: string, patch: Partial<PromptBlock>) => {
    updateActivePmProfile((p) => ({
      ...p,
      blocks: p.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b)),
    }));
  };

  const handleDeleteBlock = (blockId: string) => {
    updateActivePmProfile((p) => ({
      ...p,
      blocks: p.blocks.filter((b) => b.id !== blockId),
    }));
  };

  const handleAddPromptBlock = () => {
    const name = newBlockName.trim() || 'Custom Prompt';
    const created: PromptBlock = {
      id: `blk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      identifier: `custom_${Date.now()}`,
      name,
      role: newBlockRole,
      content: newBlockContent,
      enabled: true,
      marker: 'custom',
    };
    updateActivePmProfile((p) => ({
      ...p,
      blocks: [...p.blocks, created],
    }));
    setNewBlockName('');
    setNewBlockRole('system');
    setNewBlockContent('');
    setAddingPrompt(false);
    onNotify(`Added prompt "${created.name}"`);
  };

  const handleCreatePmProfile = () => {
    const name = newPmProfileName.trim() || `Profile ${promptManager.profiles.length + 1}`;
    const created: PromptProfile = {
      id: `pm-${Date.now()}`,
      name,
      blocks: activePmProfile.blocks.map((b, i) => ({
        ...b,
        id: `blk-${Date.now()}-${i}`,
      })),
    };
    patchPromptManager({
      profiles: [...promptManager.profiles, created],
      activeProfileId: created.id,
    });
    setNewPmProfileName('');
    setCreatingPmProfile(false);
    onNotify(`Created prompt profile "${created.name}"`);
  };

  const handleDeletePmProfile = () => {
    if (promptManager.profiles.length <= 1) return;
    const remaining = promptManager.profiles.filter((p) => p.id !== activePmProfile.id);
    patchPromptManager({
      profiles: remaining,
      activeProfileId: remaining[0].id,
    });
    onNotify(`Deleted prompt profile "${activePmProfile.name}"`);
  };

  const handleExportPmProfile = () => {
    const slug =
      activePmProfile.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ||
      'prompts';
    deferredDownload(
      `stable-prompts-${slug}.json`,
      JSON.stringify(activePmProfile, null, 2),
      'application/json;charset=utf-8'
    );
    onNotify(`Exported stable-prompts-${slug}.json`);
  };

  const handleImportPmProfile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      onNotify('Prompt profile file exceeds the 2 MB safety limit.');
      return;
    }
    try {
      const parsed = stripPrototypeKeys(JSON.parse(await file.text()));
      const imported = normalizeImportedPromptProfile(parsed);
      if (!imported || imported.blocks.length === 0) {
        onNotify('No valid prompts found in JSON file.');
        return;
      }
      patchPromptManager({
        enabled: true,
        profiles: [...promptManager.profiles, imported],
        activeProfileId: imported.id,
      });
      onNotify(`Imported prompt profile "${imported.name}"`);
    } catch {
      onNotify('Failed to parse prompts JSON.');
    }
  };

  const outriderSections: Array<{
    id: import('../types/stable').OutriderSystemTab;
    label: string;
    detail: string;
  }> = [
    { id: 'sampling', label: 'Sampling', detail: `Temp ${activePreset.temperature.toFixed(2)} · ${activePreset.contextTokenBudget} ctx` },
    { id: 'prompts', label: 'System Prompts', detail: 'Pre / Post / Author Note' },
    { id: 'handling', label: 'Character Handling', detail: 'Tags & overrides' },
    { id: 'order', label: 'Prompt Order', detail: `${activePmProfile?.blocks?.length ?? 0} blocks` },
    { id: 'all', label: 'All Sections', detail: 'Full scroll view' },
  ];

  return (
    <div
      className={
        isOutrider
          ? 'stable-view stable-view-system flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden bg-[var(--bg-app)]'
          : 'stable-view stable-view-system flex-1 overflow-y-auto px-4 sm:px-6 py-4 bg-[var(--bg-app)]'
      }
    >
      {isOutrider && (
        <aside
          data-outrider-pane="system-nav"
          aria-label="System sections"
          className="lg:w-[232px] shrink-0 border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 flex flex-col"
        >
          <div className="hidden lg:block px-4 py-3.5 border-b border-[var(--border-subtle)]">
            <h1 className="font-display text-base font-semibold text-[var(--text-primary)] tracking-tight">
              System Workbench
            </h1>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
              Preset: {activePreset.name}
            </p>
          </div>
          <nav className="flex lg:flex-col gap-1 p-2 overflow-x-auto lg:overflow-x-visible lg:flex-1">
            {outriderSections.map((sec) => {
              const active = activeOutriderTab === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  data-testid={`outrider-system-tab-${sec.id}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setOutriderTab(sec.id)}
                  className={`text-left rounded-lg px-3 py-2 transition-colors whitespace-nowrap lg:whitespace-normal shrink-0 border ${
                    active
                      ? 'bg-[var(--bg-active)] border-[var(--accent)]/50 text-[var(--text-primary)]'
                      : 'border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <div className={`text-xs font-medium ${active ? 'text-[var(--text-primary)]' : ''}`}>
                    {sec.label}
                  </div>
                  <div className="hidden lg:block text-[10px] font-mono tabular-nums text-[var(--text-muted)] mt-0.5 truncate">
                    {sec.detail}
                  </div>
                </button>
              );
            })}
          </nav>
          <div className="hidden lg:block p-3 border-t border-[var(--border-subtle)]">
            <button
              type="button"
              data-testid="reset-system-btn"
              onClick={() => setResetModalOpen(true)}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--danger)]/45 bg-[var(--danger-bg)] px-3 py-2 text-xs font-medium text-[var(--danger)] hover:opacity-90 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset System
            </button>
          </div>
        </aside>
      )}

      <div
        className={
          isOutrider
            ? 'flex-1 min-w-0 overflow-y-auto px-4 sm:px-6 lg:px-8 py-5'
            : 'contents'
        }
      >
      <div className={isOutrider ? 'max-w-5xl mx-auto space-y-6 pb-10' : 'max-w-4xl mx-auto space-y-5 pb-10'}>
        {/* Header */}
        {!isOutrider && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[var(--accent)]" />
              <div>
                <h1 className="font-display text-xl font-semibold text-[var(--text-primary)]">
                  System
                </h1>
                <p className="text-xs text-[var(--text-muted)]">
                  Sampling presets, system prompt management, character handling, and prompt order.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* # Sampling */}
        <section
          aria-label="Sampling parameters"
          data-outrider-pane={isOutrider ? 'system-bento' : undefined}
          className={showSampling ? 'space-y-3' : 'hidden'}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Sampling
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {isGemini
                  ? isGeminiSamplingLocked
                    ? 'Set Response Length to 0 for model max (Gemini limits include thinking tokens). Selected Gemini model ignores Temperature, Top P, and local samplers.'
                    : 'Set Response Length to 0 for model max (Gemini limits include thinking tokens). Temperature, Top P, Seed, Depth, and Stop Strings are active; local samplers are ignored.'
                  : 'Set limits, Top K, or Repeat Penalty to 0 for defaults. Temperature, Top P, and Min P send literal 0.00.'}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <select
                aria-label="Select sampling preset"
                value={activePreset.id}
                onChange={(e) => onSelectPreset(e.target.value)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)]"
              >
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={onCreatePreset}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                <Plus className="w-3.5 h-3.5" />
                New Preset
              </button>

              {presets.length > 1 && (
                <button
                  type="button"
                  onClick={() => onDeletePreset(activePreset.id)}
                  aria-label="Delete preset"
                  className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--danger)]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Left Column */}
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Preset Name
                </label>
                <input
                  type="text"
                  value={activePreset.name}
                  onChange={(e) => onUpdatePreset({ ...activePreset, name: e.target.value })}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <label
                      htmlFor="sampling-context-size"
                      className="text-[var(--text-secondary)]"
                    >
                      Context Size
                    </label>
                    {activePreset.contextTokenBudget === 0 && (
                      <span className="text-[var(--text-muted)] font-mono-tabular">
                        (model max)
                      </span>
                    )}
                  </div>
                  <input
                    id="sampling-context-size"
                    type="number"
                    min={0}
                    max={2000000}
                    step={512}
                    value={activePreset.contextTokenBudget}
                    onChange={(e) =>
                      onUpdatePreset({
                        ...activePreset,
                        contextTokenBudget: parseNonNegInt(e.target.value),
                      })
                    }
                    className={`w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular ${
                      activePreset.contextTokenBudget === 0
                        ? 'text-[var(--text-muted)]'
                        : 'text-[var(--text-primary)]'
                    }`}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <label
                      htmlFor="sampling-max-response"
                      className="text-[var(--text-secondary)]"
                    >
                      Response Length
                    </label>
                    {activePreset.maxTokens === 0 ? (
                      <span className="text-[var(--text-muted)] font-mono-tabular">
                        (model max)
                      </span>
                    ) : (
                      isGemini && (
                        <span className="text-[10px] text-[var(--text-muted)]">
                          incl. thinking
                        </span>
                      )
                    )}
                  </div>
                  <input
                    id="sampling-max-response"
                    type="number"
                    min={0}
                    max={65536}
                    step={32}
                    value={activePreset.maxTokens}
                    onChange={(e) =>
                      onUpdatePreset({
                        ...activePreset,
                        maxTokens: parseNonNegInt(e.target.value),
                      })
                    }
                    className={`w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular ${
                      activePreset.maxTokens === 0
                        ? 'text-[var(--text-muted)]'
                        : 'text-[var(--text-primary)]'
                    }`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <label htmlFor="sampling-seed" className="text-[var(--text-secondary)]">
                      Seed
                    </label>
                    {(activePreset.seed ?? 0) === 0 && (
                      <span className="text-[var(--text-muted)] font-mono-tabular">(random)</span>
                    )}
                  </div>
                  <input
                    id="sampling-seed"
                    type="number"
                    min={0}
                    max={2147483647}
                    value={activePreset.seed ?? 0}
                    onChange={(e) =>
                      onUpdatePreset({
                        ...activePreset,
                        seed: parseNonNegInt(e.target.value),
                      })
                    }
                    className={`w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular ${
                      (activePreset.seed ?? 0) === 0
                        ? 'text-[var(--text-muted)]'
                        : 'text-[var(--text-primary)]'
                    }`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="sampling-depth"
                    className="block text-[11px] text-[var(--text-secondary)] mb-1"
                  >
                    Reasoning Depth
                  </label>
                  <select
                    id="sampling-depth"
                    value={
                      supportedDepths.includes(activePreset.thinkingLevel)
                        ? activePreset.thinkingLevel
                        : supportedDepths[0]
                    }
                    onChange={(e) =>
                      onUpdatePreset({
                        ...activePreset,
                        thinkingLevel: e.target.value as SamplingPreset['thinkingLevel'],
                      })
                    }
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    {supportedDepths.map((depth) => (
                      <option key={depth} value={depth}>
                        {DEPTH_LABELS[depth]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 cursor-pointer hover:border-[var(--border-strong)]">
                <div>
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    Enable Streaming
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    Stream tokens live instead of waiting for full reply.
                  </div>
                </div>
                <SegmentedToggle
                  testId="toggle-streaming"
                  ariaLabel="Streaming responses"
                  checked={enableStreaming}
                  onChange={(checked) =>
                    onUpdateConfig({ ...config, enableStreaming: checked })
                  }
                />
              </label>
            </div>

            {/* Right Column: Samplers */}
            <div className="space-y-3">
              {isGeminiSamplingLocked && (
                <div className="text-[10px] text-[var(--text-muted)] rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5">
                  Temperature &amp; Top P are locked on {config.geminiModel}; local samplers are ignored by Google AI Studio.
                </div>
              )}

              <div className={isGeminiSamplingLocked ? 'opacity-45' : ''}>
                <div className="flex items-center justify-between text-xs mb-1">
                  <label htmlFor="sampling-temperature" className="text-[var(--text-secondary)]">
                    Temperature
                  </label>
                  <span
                    data-testid="temperature-readout"
                    className="font-mono-tabular text-[11px] text-[var(--text-primary)]"
                  >
                    {activePreset.temperature.toFixed(2)}
                  </span>
                </div>
                <input
                  id="sampling-temperature"
                  type="range"
                  disabled={isGeminiSamplingLocked}
                  aria-label="Temperature"
                  min={0}
                  max={2}
                  step={0.05}
                  value={activePreset.temperature}
                  onChange={(e) =>
                    onUpdatePreset({
                      ...activePreset,
                      temperature: parseNonNegFloat(e.target.value),
                    })
                  }
                  className="w-full accent-[var(--accent)] disabled:cursor-not-allowed"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className={isGeminiSamplingLocked ? 'opacity-45' : ''}>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <label htmlFor="sampling-top-p" className="text-[var(--text-secondary)]">
                      Top P
                    </label>
                    <span className="font-mono-tabular text-[11px] text-[var(--text-primary)]">
                      {activePreset.topP.toFixed(2)}
                    </span>
                  </div>
                  <input
                    id="sampling-top-p"
                    type="range"
                    disabled={isGeminiSamplingLocked}
                    aria-label="Top P"
                    min={0}
                    max={1}
                    step={0.02}
                    value={activePreset.topP}
                    onChange={(e) =>
                      onUpdatePreset({
                        ...activePreset,
                        topP: parseNonNegFloat(e.target.value),
                      })
                    }
                    className="w-full accent-[var(--accent)] disabled:cursor-not-allowed"
                  />
                </div>

                <div className={isGemini ? 'opacity-45' : ''}>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <label htmlFor="sampling-min-p" className="text-[var(--text-secondary)]">
                      Min P
                    </label>
                    {isGemini ? (
                      <span className="text-[10px] text-[var(--text-muted)]">Ignored</span>
                    ) : (
                      <span className="font-mono-tabular text-[11px] text-[var(--text-primary)]">
                        {activePreset.minP.toFixed(2)}
                      </span>
                    )}
                  </div>
                  <input
                    id="sampling-min-p"
                    type="range"
                    disabled={isGemini}
                    aria-label="Min P"
                    min={0}
                    max={0.5}
                    step={0.01}
                    value={activePreset.minP}
                    onChange={(e) =>
                      onUpdatePreset({
                        ...activePreset,
                        minP: parseNonNegFloat(e.target.value),
                      })
                    }
                    className="w-full accent-[var(--accent)] disabled:cursor-not-allowed"
                  />
                </div>
              </div>

              <div className={`grid grid-cols-2 gap-2.5 ${isGemini ? 'opacity-45' : ''}`}>
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <label htmlFor="sampling-top-k" className="text-[var(--text-secondary)]">
                      Top K
                    </label>
                    {isGemini ? (
                      <span className="text-[10px] text-[var(--text-muted)]">Ignored</span>
                    ) : (
                      activePreset.topK === 0 && (
                        <span className="text-[var(--text-muted)] font-mono-tabular">
                          (default: {DEFAULT_SAMPLING_VALUES.topK})
                        </span>
                      )
                    )}
                  </div>
                  <input
                    id="sampling-top-k"
                    type="number"
                    disabled={isGemini}
                    min={0}
                    max={200}
                    value={activePreset.topK}
                    onChange={(e) =>
                      onUpdatePreset({
                        ...activePreset,
                        topK: parseNonNegInt(e.target.value),
                      })
                    }
                    className={`w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular disabled:cursor-not-allowed ${
                      activePreset.topK === 0
                        ? 'text-[var(--text-muted)]'
                        : 'text-[var(--text-primary)]'
                    }`}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <label
                      htmlFor="sampling-repeat-penalty"
                      className="text-[var(--text-secondary)]"
                    >
                      Repeat Penalty
                    </label>
                    {isGemini ? (
                      <span className="text-[10px] text-[var(--text-muted)]">Ignored</span>
                    ) : (
                      activePreset.repetitionPenalty === 0 && (
                        <span className="text-[var(--text-muted)] font-mono-tabular">
                          (default: {DEFAULT_SAMPLING_VALUES.repetitionPenalty})
                        </span>
                      )
                    )}
                  </div>
                  <input
                    id="sampling-repeat-penalty"
                    type="number"
                    disabled={isGemini}
                    min={0}
                    max={2}
                    step={0.02}
                    value={activePreset.repetitionPenalty}
                    onChange={(e) =>
                      onUpdatePreset({
                        ...activePreset,
                        repetitionPenalty: parseNonNegFloat(e.target.value),
                      })
                    }
                    className={`w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular disabled:cursor-not-allowed ${
                      activePreset.repetitionPenalty === 0
                        ? 'text-[var(--text-muted)]'
                        : 'text-[var(--text-primary)]'
                    }`}
                  />
                </div>
              </div>

              <div className="pt-1 border-t border-[var(--border-subtle)]">
                <button
                  type="button"
                  aria-expanded={advancedOpen}
                  onClick={() => setAdvancedOpen((v) => !v)}
                  className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent)]"
                >
                  {advancedOpen ? 'Hide' : 'Show'}{' '}
                  {isGemini
                    ? 'stop strings & advanced samplers'
                    : 'advanced samplers (Typical P, TFS, XTC, penalties, stop strings)'}
                </button>
                {advancedOpen && (
                  <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                    {isGemini && (
                      <div className="col-span-2 text-[10px] text-[var(--text-muted)] rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1">
                        Stop Strings are sent to Google AI Studio; the advanced samplers below apply to OpenAI-compatible / llama.cpp backends.
                      </div>
                    )}
                    <div className={isGemini ? 'opacity-45' : ''}>
                      <label className="block text-[10px] text-[var(--text-muted)] mb-1">
                        Typical P (0 = off)
                      </label>
                      <input
                        type="number"
                        disabled={isGemini}
                        min={0}
                        max={1}
                        step={0.02}
                        value={activePreset.typicalP ?? 0}
                        onChange={(e) =>
                          onUpdatePreset({ ...activePreset, typicalP: parseNonNegFloat(e.target.value) })
                        }
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono-tabular text-[var(--text-primary)] disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className={isGemini ? 'opacity-45' : ''}>
                      <label className="block text-[10px] text-[var(--text-muted)] mb-1">
                        TFS Z (0 = off)
                      </label>
                      <input
                        type="number"
                        disabled={isGemini}
                        min={0}
                        max={1}
                        step={0.02}
                        value={activePreset.tfsZ ?? 0}
                        onChange={(e) =>
                          onUpdatePreset({ ...activePreset, tfsZ: parseNonNegFloat(e.target.value) })
                        }
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono-tabular text-[var(--text-primary)] disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className={isGemini ? 'opacity-45' : ''}>
                      <label className="block text-[10px] text-[var(--text-muted)] mb-1">
                        Frequency Penalty
                      </label>
                      <input
                        type="number"
                        disabled={isGemini}
                        min={-2}
                        max={2}
                        step={0.05}
                        value={activePreset.frequencyPenalty ?? 0}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          onUpdatePreset({
                            ...activePreset,
                            frequencyPenalty: Number.isFinite(n) ? n : 0,
                          });
                        }}
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono-tabular text-[var(--text-primary)] disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className={isGemini ? 'opacity-45' : ''}>
                      <label className="block text-[10px] text-[var(--text-muted)] mb-1">
                        Presence Penalty
                      </label>
                      <input
                        type="number"
                        disabled={isGemini}
                        min={-2}
                        max={2}
                        step={0.05}
                        value={activePreset.presencePenalty ?? 0}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          onUpdatePreset({
                            ...activePreset,
                            presencePenalty: Number.isFinite(n) ? n : 0,
                          });
                        }}
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono-tabular text-[var(--text-primary)] disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className={isGemini ? 'opacity-45' : ''}>
                      <label className="block text-[10px] text-[var(--text-muted)] mb-1">
                        XTC Threshold
                      </label>
                      <input
                        type="number"
                        disabled={isGemini}
                        min={0}
                        max={1}
                        step={0.05}
                        value={activePreset.xtcThreshold ?? 0}
                        onChange={(e) =>
                          onUpdatePreset({
                            ...activePreset,
                            xtcThreshold: parseNonNegFloat(e.target.value),
                          })
                        }
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono-tabular text-[var(--text-primary)] disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className={isGemini ? 'opacity-45' : ''}>
                      <label className="block text-[10px] text-[var(--text-muted)] mb-1">
                        XTC Probability
                      </label>
                      <input
                        type="number"
                        disabled={isGemini}
                        min={0}
                        max={1}
                        step={0.05}
                        value={activePreset.xtcProbability ?? 0}
                        onChange={(e) =>
                          onUpdatePreset({
                            ...activePreset,
                            xtcProbability: parseNonNegFloat(e.target.value),
                          })
                        }
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono-tabular text-[var(--text-primary)] disabled:cursor-not-allowed"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[10px] text-[var(--text-muted)] mb-1">
                        Stop Strings (comma-separated)
                      </label>
                      <input
                        type="text"
                        value={(activePreset.stopStrings ?? []).join(', ')}
                        placeholder="e.g. \nUser:, ###"
                        onChange={(e) =>
                          onUpdatePreset({
                            ...activePreset,
                            stopStrings: e.target.value
                              .split(',')
                              .map((s) => s.trim())
                              .filter(Boolean),
                          })
                        }
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono text-[var(--text-primary)]"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* # System Prompt Management */}
        <section
          aria-label="System Prompt Management"
          className={
            !showPrompts
              ? 'hidden'
              : isOutrider && activeOutriderTab !== 'all'
                ? 'space-y-4'
                : 'space-y-3 border-t border-[var(--border-subtle)] pt-4'
          }
        >
          <div>
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              System Prompt Management
            </h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              Edit the active preset&apos;s main system prompt, post-history instructions, and
              author&apos;s note. Supports {'{{char}}'}, {'{{user}}'}, and pronoun macros.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3.5">
            {/* Collapsed Pre-History Instructions */}
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] overflow-hidden">
              <button
                type="button"
                aria-expanded={preHistoryOpen}
                onClick={() => setPreHistoryOpen((v) => !v)}
                className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[var(--bg-hover)] transition-colors"
              >
                <div className="min-w-0 flex items-center gap-2">
                  {preHistoryOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                  )}
                  <span className="text-xs font-medium text-[var(--text-primary)]">
                    Pre-History Instructions
                  </span>
                  {(activePreset.preHistoryInstructions ?? '').trim() && (
                    <span className="text-[11px] text-[var(--text-muted)] truncate">
                      · Active
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                  {preHistoryOpen ? 'Hide' : 'Edit'}
                </span>
              </button>
              {preHistoryOpen && (
                <div className="px-3 pb-3 pt-1 border-t border-[var(--border-subtle)]">
                  <textarea
                    id="system-pre-history"
                    rows={4}
                    value={activePreset.preHistoryInstructions ?? ''}
                    onChange={(e) =>
                      onUpdatePreset({
                        ...activePreset,
                        preHistoryInstructions: e.target.value,
                      })
                    }
                    placeholder="Optional instructions prepended above Main System Prompt and chat history (supports {{char}}, {{user}}, and pronoun macros)..."
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs leading-relaxed text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="system-main-prompt"
                className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
              >
                Main System Prompt
              </label>
              <textarea
                id="system-main-prompt"
                rows={4}
                value={activePreset.systemPrompt}
                onChange={(e) =>
                  onUpdatePreset({ ...activePreset, systemPrompt: e.target.value })
                }
                placeholder="Write core roleplay instructions..."
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 text-xs leading-relaxed text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="system-post-history"
                className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
              >
                Post-History Instructions
              </label>
              <textarea
                id="system-post-history"
                rows={3}
                value={activePreset.postHistoryInstructions}
                onChange={(e) =>
                  onUpdatePreset({
                    ...activePreset,
                    postHistoryInstructions: e.target.value,
                  })
                }
                placeholder="Optional reminder inserted after chat history..."
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 text-xs leading-relaxed text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="system-ooc-prompt"
                className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
              >
                OOC System Prompt
              </label>
              <textarea
                id="system-ooc-prompt"
                rows={3}
                value={activePreset.oocSystemPrompt ?? ''}
                onChange={(e) =>
                  onUpdatePreset({
                    ...activePreset,
                    oocSystemPrompt: e.target.value,
                  })
                }
                placeholder="Leave blank for the built-in OOC assistant prompt. Replaces the RP system prompt when chatting in OOC mode (supports {{char}}, {{user}}, and pronoun macros)."
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 text-xs leading-relaxed text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            {/* Collapsed Impersonate Instructions */}
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] overflow-hidden">
              <button
                type="button"
                aria-expanded={impersonateOpen}
                onClick={() => setImpersonateOpen((v) => !v)}
                className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[var(--bg-hover)] transition-colors"
              >
                <div className="min-w-0 flex items-center gap-2">
                  {impersonateOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                  )}
                  <span className="text-xs font-medium text-[var(--text-primary)]">
                    Impersonate Instructions
                  </span>
                  {(activePreset.impersonateInstructions ?? '').trim() && (
                    <span className="text-[11px] text-[var(--text-muted)] truncate">
                      · Custom
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                  {impersonateOpen ? 'Hide' : 'Edit'}
                </span>
              </button>
              {impersonateOpen && (
                <div className="px-3 pb-3 pt-1 border-t border-[var(--border-subtle)]">
                  <textarea
                    id="system-impersonate-prompt"
                    rows={4}
                    value={activePreset.impersonateInstructions ?? ''}
                    onChange={(e) =>
                      onUpdatePreset({
                        ...activePreset,
                        impersonateInstructions: e.target.value,
                      })
                    }
                    placeholder="Leave blank for the built-in impersonation prompt. Used when drafting a reply as {{user}} (supports {{char}}, {{user}}, and pronoun macros)."
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs leading-relaxed text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
              )}
            </div>

            {/* Collapsible Author's Note with unrestricted textarea */}
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] overflow-hidden">
              <button
                type="button"
                aria-expanded={authorNoteOpen}
                onClick={() => setAuthorNoteOpen((v) => !v)}
                className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[var(--bg-hover)] transition-colors"
              >
                <div className="min-w-0 flex items-center gap-2">
                  {authorNoteOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                  )}
                  <span className="text-xs font-medium text-[var(--text-primary)] shrink-0">
                    Author&apos;s Note
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)] truncate">
                    · {(activePreset.authorNotePosition ?? 'in_chat').replace('_', ' ')} · Depth {activePreset.authorNoteDepth} · Every {activePreset.authorNoteFrequency ?? 1}
                    {activePreset.authorNote.trim() ? ' · Set' : ''}
                  </span>
                </div>
                <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                  {authorNoteOpen ? 'Hide' : 'Edit'}
                </span>
              </button>
              {authorNoteOpen && (
                <div className="px-3 pb-3 pt-2.5 border-t border-[var(--border-subtle)] space-y-3">
                  <div>
                    <label
                      htmlFor="system-authors-note"
                      className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                    >
                      Note Text
                    </label>
                    <textarea
                      id="system-authors-note"
                      rows={4}
                      value={activePreset.authorNote}
                      placeholder="Optional scene steering note (supports {{char}}, {{user}}, and pronoun macros)..."
                      onChange={(e) =>
                        onUpdatePreset({ ...activePreset, authorNote: e.target.value })
                      }
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs leading-relaxed text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label
                        htmlFor="system-authors-note-pos"
                        className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                      >
                        Position
                      </label>
                      <select
                        id="system-authors-note-pos"
                        value={activePreset.authorNotePosition ?? 'in_chat'}
                        onChange={(e) =>
                          onUpdatePreset({
                            ...activePreset,
                            authorNotePosition: e.target.value as SamplingPreset['authorNotePosition'],
                          })
                        }
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
                      >
                        <option value="in_chat">In Chat</option>
                        <option value="before_char">Before Char</option>
                        <option value="after_char">After Char</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="system-authors-note-depth"
                        className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                      >
                        Depth
                      </label>
                      <input
                        id="system-authors-note-depth"
                        type="number"
                        min={0}
                        max={20}
                        value={activePreset.authorNoteDepth}
                        onChange={(e) =>
                          onUpdatePreset({
                            ...activePreset,
                            authorNoteDepth: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-mono-tabular text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="system-authors-note-freq"
                        className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                      >
                        Every N Turns
                      </label>
                      <input
                        id="system-authors-note-freq"
                        type="number"
                        min={1}
                        max={20}
                        value={activePreset.authorNoteFrequency ?? 1}
                        onChange={(e) =>
                          onUpdatePreset({
                            ...activePreset,
                            authorNoteFrequency: Math.max(1, Math.min(20, Number(e.target.value) || 1)),
                          })
                        }
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-mono-tabular text-[var(--text-primary)]"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* # Character Handling */}
        <section
          aria-label="Character handling"
          className={
            !showHandling
              ? 'hidden'
              : isOutrider && activeOutriderTab !== 'all'
                ? 'space-y-4'
                : 'border-t border-[var(--border-subtle)] pt-4 space-y-3'
          }
        >
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
            Character Handling
          </h2>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <Regex className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                    <span>Regex Rules &amp; Tester</span>
                    <BetaLabel title="ReDoS-guarded find and replace rules with live test sandbox." />
                    <span className="font-mono-tabular text-[11px] font-normal text-[var(--text-muted)]">
                      · {(settings.regexRules ?? []).length}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] leading-snug">
                    Find &amp; replace rules for input, output, prompt, or display prose.
                  </div>
                </div>
              </div>
              <button
                type="button"
                data-testid="open-regex-modal-btn"
                onClick={() => setRegexModalOpen(true)}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors whitespace-nowrap shrink-0"
              >
                <Regex className="w-3.5 h-3.5 text-[var(--accent)]" />
                Open Regex...
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--border-subtle)]">
              <div className="flex items-start gap-2.5 min-w-0">
                <Terminal className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                    <span>STscript Library &amp; Quick Replies</span>
                    <BetaLabel title="Zero-eval turbocharged STscript runtime with closures, loops, vars, and stage controls." />
                    <span className="font-mono-tabular text-[11px] font-normal text-[var(--text-muted)]">
                      · {(settings.quickReplies ?? []).length}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] leading-snug">
                    Manage slash pipelines, Quick Reply buttons, templates, and test sandbox.
                  </div>
                </div>
              </div>
              <button
                type="button"
                data-testid="open-script-library-btn"
                onClick={() => setScriptLibraryOpen(true)}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors whitespace-nowrap shrink-0"
              >
                <Terminal className="w-3.5 h-3.5 text-[var(--accent)]" />
                Open Scripts...
              </button>
            </div>

            <div className="pt-3 border-t border-[var(--border-subtle)]">
              <TokenizerCard
                preference={settings.tokenizerFamily ?? 'auto'}
                onChangePreference={(pref) =>
                  onUpdateSettings({ ...settings, tokenizerFamily: pref })
                }
                onNotify={onNotify}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-3 border-t border-[var(--border-subtle)]">
              <label className="flex items-start justify-between gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 cursor-pointer hover:border-[var(--border-strong)] transition-colors">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    Prefer Char. Prompt
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] mt-0.5 leading-snug">
                    Use the card&apos;s system prompt over your preset when present.
                  </div>
                </div>
                <SegmentedToggle
                  ariaLabel="Prefer character system prompt"
                  checked={settings.preferCharPrompt}
                  onChange={(checked) =>
                    onUpdateSettings({ ...settings, preferCharPrompt: checked })
                  }
                />
              </label>

              <label className="flex items-start justify-between gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 cursor-pointer hover:border-[var(--border-strong)] transition-colors">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    Prefer Char. Instructions
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] mt-0.5 leading-snug">
                    Use the card&apos;s post-history instructions over your preset.
                  </div>
                </div>
                <SegmentedToggle
                  ariaLabel="Prefer character post-history instructions"
                  checked={settings.preferCharInstructions}
                  onChange={(checked) =>
                    onUpdateSettings({ ...settings, preferCharInstructions: checked })
                  }
                />
              </label>

              <label className="flex items-start justify-between gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 cursor-pointer hover:border-[var(--border-strong)] transition-colors">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    Spoiler Free Mode
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] mt-0.5 leading-snug">
                    Hide Description and Scenario inside the chat sidebar.
                  </div>
                </div>
                <SegmentedToggle
                  ariaLabel="Spoiler-free mode"
                  checked={settings.spoilerFreeMode}
                  onChange={(checked) =>
                    onUpdateSettings({ ...settings, spoilerFreeMode: checked })
                  }
                />
              </label>
            </div>
          </div>
        </section>

        {/* # Prompts Order (Custom Prompt Manager) */}
        <section
          aria-label="Prompt Manager"
          className={
            !showOrder
              ? 'hidden'
              : isOutrider && activeOutriderTab !== 'all'
                ? 'space-y-4'
                : 'space-y-3 border-t border-[var(--border-subtle)] pt-4'
          }
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <ListOrdered className="w-4 h-4 text-[var(--accent)] shrink-0" />
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Prompts Order
              </h2>
              <button
                type="button"
                data-testid="toggle-prompt-manager"
                aria-pressed={promptManager.enabled}
                aria-label={promptManager.enabled ? 'Lock prompts order' : 'Unlock prompts order'}
                title={
                  promptManager.enabled
                    ? 'Unlocked (custom prompt order active) — click to lock and collapse'
                    : 'Locked (default prompt order) — click to unlock and expand'
                }
                onClick={() => patchPromptManager({ enabled: !promptManager.enabled })}
                className={`inline-flex items-center justify-center rounded-lg border min-w-[36px] min-h-[36px] p-1.5 transition-colors ${
                  promptManager.enabled
                    ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                {promptManager.enabled ? (
                  <Unlock className="w-4 h-4" />
                ) : (
                  <Lock className="w-4 h-4" />
                )}
              </button>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              {promptManager.enabled
                ? 'Unlocked — reorder, import, and customize prompt assembly blocks.'
                : 'Locked — collapsed using Stable default prompt assembly. Unlock to expand.'}
            </p>
          </div>

          {promptManager.enabled && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3.5">
            <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-[var(--border-subtle)]">
              <select
                aria-label="Select prompt profile"
                disabled={!promptManager.enabled}
                value={activePmProfile.id}
                onChange={(e) => patchPromptManager({ activeProfileId: e.target.value })}
                className="flex-1 min-w-[140px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] disabled:cursor-not-allowed"
              >
                {promptManager.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={!promptManager.enabled}
                onClick={() => setCreatingPmProfile((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] disabled:cursor-not-allowed"
              >
                <Plus className="w-3.5 h-3.5" />
                New Profile
              </button>

              <input
                ref={promptImportRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportPmProfile}
                className="hidden"
              />
              <button
                type="button"
                disabled={!promptManager.enabled}
                onClick={() => promptImportRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed"
              >
                <Upload className="w-3.5 h-3.5" />
                Import
              </button>
              <button
                type="button"
                disabled={!promptManager.enabled}
                onClick={handleExportPmProfile}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed"
              >
                <Download className="w-3.5 h-3.5" />
                Export
              </button>

              {promptManager.profiles.length > 1 && (
                <button
                  type="button"
                  disabled={!promptManager.enabled}
                  onClick={handleDeletePmProfile}
                  aria-label="Delete prompt profile"
                  className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--danger)] disabled:cursor-not-allowed"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {creatingPmProfile && promptManager.enabled && (
              <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5">
                <input
                  type="text"
                  value={newPmProfileName}
                  placeholder="New prompt profile name"
                  onChange={(e) => setNewPmProfileName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCreatePmProfile();
                  }}
                  className="flex-1 min-w-0 bg-transparent text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleCreatePmProfile}
                  className="rounded-md bg-[var(--accent)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-fg)]"
                >
                  Create
                </button>
                <button
                  type="button"
                  onClick={() => setCreatingPmProfile(false)}
                  className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] px-1"
                >
                  Cancel
                </button>
              </div>
            )}

            <div className="space-y-2">
              {activePmProfile.blocks.map((blk, idx) => (
                <div
                  key={blk.id}
                  data-testid={`prompt-block-${blk.identifier}`}
                  className={`rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 space-y-2 ${
                    !blk.enabled ? 'opacity-60' : ''
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <SegmentedToggle
                      disabled={!promptManager.enabled}
                      checked={blk.enabled}
                      onChange={(checked) => handlePatchBlock(blk.id, { enabled: checked })}
                      ariaLabel={`Enable ${blk.name}`}
                    />
                    <span className="flex-1 min-w-[120px] text-xs font-medium text-[var(--text-primary)] truncate">
                      {blk.name}
                    </span>
                    <select
                      aria-label={`Role for ${blk.name}`}
                      disabled={!promptManager.enabled}
                      value={blk.role}
                      onChange={(e) =>
                        handlePatchBlock(blk.id, { role: e.target.value as PromptRole })
                      }
                      className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] disabled:cursor-not-allowed"
                    >
                      <option value="system">system</option>
                      <option value="user">user</option>
                      <option value="assistant">assistant</option>
                    </select>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={!promptManager.enabled || idx === 0}
                        onClick={() => handleMoveBlock(idx, -1)}
                        aria-label={`Move ${blk.name} up`}
                        className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:cursor-not-allowed"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={!promptManager.enabled || idx === activePmProfile.blocks.length - 1}
                        onClick={() => handleMoveBlock(idx, 1)}
                        aria-label={`Move ${blk.name} down`}
                        className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:cursor-not-allowed"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      {blk.marker === 'custom' && blk.identifier !== 'main' && (
                        <button
                          type="button"
                          disabled={!promptManager.enabled}
                          onClick={() => handleDeleteBlock(blk.id)}
                          aria-label={`Delete ${blk.name}`}
                          className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--danger)] disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {blk.marker === 'custom' ? (
                    <textarea
                      rows={2}
                      disabled={!promptManager.enabled}
                      value={blk.content}
                      placeholder={
                        blk.identifier === 'main'
                          ? 'Leave empty to use active preset / character system prompt.'
                          : 'Enter prompt text (macros like {{char}} and {{user}} supported)...'
                      }
                      onChange={(e) => handlePatchBlock(blk.id, { content: e.target.value })}
                      className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] disabled:cursor-not-allowed"
                    />
                  ) : (
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Dynamic marker: <code className="font-mono">{blk.marker}</code>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {addingPrompt && promptManager.enabled ? (
              <div className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] p-3 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newBlockName}
                    placeholder="Prompt name"
                    onChange={(e) => setNewBlockName(e.target.value)}
                    className="sm:col-span-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  />
                  <select
                    aria-label="New prompt role"
                    value={newBlockRole}
                    onChange={(e) => setNewBlockRole(e.target.value as PromptRole)}
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="system">system</option>
                    <option value="user">user</option>
                    <option value="assistant">assistant</option>
                  </select>
                </div>
                <textarea
                  rows={3}
                  value={newBlockContent}
                  placeholder="Prompt content..."
                  onChange={(e) => setNewBlockContent(e.target.value)}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setAddingPrompt(false)}
                    className="rounded-md border border-[var(--border-subtle)] px-2.5 py-1 text-xs text-[var(--text-secondary)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleAddPromptBlock}
                    className="rounded-md bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-[var(--accent-fg)]"
                  >
                    Add Prompt
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={!promptManager.enabled}
                onClick={() => setAddingPrompt(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-[var(--border-strong)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] disabled:cursor-not-allowed"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Prompt
              </button>
            )}
          </div>
          )}
        </section>

        {/* Bottom-right Reset to Default */}
        {!isOutrider && (
          <div className="flex justify-end pt-3 border-t border-[var(--border-subtle)]">
            <button
              type="button"
              data-testid="reset-system-btn"
              onClick={() => setResetModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--danger)]/45 bg-[var(--danger-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--danger)] hover:opacity-90 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset to Default
            </button>
          </div>
        )}
      </div>
      </div>

      {resetModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reset System tab confirmation"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4">
            <div>
              <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Reset System to Default?
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                This resets sampling presets, system prompt settings, character handling, and prompt
                order back to defaults. Characters, chats, and providers stay untouched.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetModalOpen(false)}
                className="rounded-lg border border-[var(--border-subtle)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-reset-system-btn"
                onClick={() => {
                  setResetModalOpen(false);
                  onResetSystem();
                }}
                className="rounded-lg bg-[var(--danger)] px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90"
              >
                Reset
              </button>
            </div>
          </div>
        </div>
      )}
      {regexModalOpen && (
        <Suspense fallback={null}>
          <RegexModal
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onNotify={onNotify}
            onClose={() => setRegexModalOpen(false)}
          />
        </Suspense>
      )}
      {scriptLibraryOpen && (
        <Suspense fallback={null}>
          <ScriptLibraryModal
            open={scriptLibraryOpen}
            items={settings.quickReplies ?? []}
            showQuickRepliesBar={Boolean(settings.showQuickRepliesBar)}
            onClose={() => setScriptLibraryOpen(false)}
            onUpdateItems={(nextItems) =>
              onUpdateSettings({ ...settings, quickReplies: nextItems })
            }
            onToggleBar={(show) =>
              onUpdateSettings({ ...settings, showQuickRepliesBar: show })
            }
            onRunScript={() =>
              onNotify('Switch to Chat to run scripts against an active thread.')
            }
            onNotify={onNotify}
          />
        </Suspense>
      )}
    </div>
  );
};
