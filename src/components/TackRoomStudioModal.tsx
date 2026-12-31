import React, { useMemo, useState } from 'react';
import {
  Code2,
  Download,
  Play,
  Plus,
  Save,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  exportTackRoomModuleJson,
  TACK_ROOM_STARTER_TEMPLATES,
  validateTackRoomModuleJson,
  type TackRoomCommandAction,
  type TackRoomHeaderActionKind,
  type TackRoomHudFormat,
  type TackRoomHudSlot,
  type TackRoomHudTone,
  type TackRoomIconName,
  type TackRoomModuleKind,
  type TackRoomModuleManifest,
  type TackRoomPromptPosition,
  type TackRoomRegexPlacement,
} from '../core/tackRoom';
import { compileTackRoomRuntime, evaluateTackRoomHooks } from '../core/tackRoomRuntime';

interface TackRoomStudioModalProps {
  open: boolean;
  initialModule: TackRoomModuleManifest | null;
  reservedIds: Set<string>;
  onSave: (manifest: TackRoomModuleManifest) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

type StudioTab = 'visual' | 'json' | 'test';
type VisualSection = 'identity' | 'prompts' | 'hud' | 'rules' | 'actions' | 'script';

function createBlankModule(): TackRoomModuleManifest {
  const stamp = Date.now().toString(36).slice(-4);
  return {
    id: `custom-mod-${stamp}`,
    name: 'New Module',
    version: '1.0.0',
    description: 'Custom Tack Room module.',
    author: 'You',
    source: 'custom',
    kind: 'declarative',
    engine: {
      promptHint: '',
      commands: [],
      hudWidgets: [],
      promptRules: [],
      regexRules: [],
      tagRules: [],
      headerActions: [],
    },
  };
}

export const TackRoomStudioModal: React.FC<TackRoomStudioModalProps> = ({
  open,
  initialModule,
  reservedIds,
  onSave,
  onClose,
  onNotify,
}) => {
  const [draft, setDraft] = useState<TackRoomModuleManifest>(() =>
    initialModule ? structuredClone(initialModule) : createBlankModule()
  );
  const [jsonText, setJsonText] = useState<string>(() =>
    exportTackRoomModuleJson(initialModule ?? createBlankModule())
  );
  const [tab, setTab] = useState<StudioTab>('visual');
  const [section, setSection] = useState<VisualSection>('identity');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [testMessage, setTestMessage] = useState('You find a glowing potion and take 12 damage.');
  const [testVarsJson, setTestVarsJson] = useState('{"hp":"80","hp_max":"100","gold":"40"}');
  const [testOutput, setTestOutput] = useState<string>('');

  const effectiveValidation = useMemo(() => {
    const res = validateTackRoomModuleJson(draft, { forceSource: 'custom' });
    if (!res.ok) return res;
    if (reservedIds.has(res.module.id)) {
      return {
        ok: false as const,
        error: `ID "${res.module.id}" is reserved by a built-in Stable module.`,
      };
    }
    return res;
  }, [draft, reservedIds]);

  if (!open) return null;

  const syncDraft = (next: TackRoomModuleManifest) => {
    setDraft(next);
    setJsonText(exportTackRoomModuleJson(next));
    setJsonError(null);
  };

  const updateEngine = (patch: Partial<NonNullable<TackRoomModuleManifest['engine']>>) => {
    syncDraft({
      ...draft,
      engine: {
        ...(draft.engine ?? {}),
        ...patch,
      },
    });
  };

  const handleJsonChange = (val: string) => {
    setJsonText(val);
    try {
      const parsed = JSON.parse(val) as unknown;
      const checked = validateTackRoomModuleJson(parsed, { forceSource: 'custom' });
      if (!checked.ok) {
        setJsonError(checked.error);
        return;
      }
      if (reservedIds.has(checked.module.id)) {
        setJsonError(`ID "${checked.module.id}" is reserved by a built-in Stable module.`);
        return;
      }
      setDraft(checked.module);
      setJsonError(null);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'Invalid JSON syntax.');
    }
  };

  const handleSave = () => {
    if (tab === 'json' && jsonError) {
      onNotify(jsonError);
      return;
    }
    if (!effectiveValidation.ok) {
      onNotify(effectiveValidation.error);
      return;
    }
    onSave(effectiveValidation.module);
  };

  const handleRunDryTest = () => {
    let vars: Record<string, string> = {};
    try {
      const parsed = JSON.parse(testVarsJson) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          vars[k] = String(v);
        }
      }
    } catch {
      setTestOutput('Test variables must be valid JSON.');
      return;
    }
    const checked = validateTackRoomModuleJson(draft, { forceSource: 'custom' });
    if (!checked.ok) {
      setTestOutput(`Manifest error: ${checked.error}`);
      return;
    }
    const fakeRuntime = compileTackRoomRuntime({
      enabled: true,
      viewLayout: 'default',
      installedIds: [checked.module.id],
      enabledIds: [checked.module.id],
      customModules: [checked.module],
    });
    const res = evaluateTackRoomHooks({
      runtime: fakeRuntime,
      messages: [{ role: 'user', content: testMessage }],
      characterName: 'Companion',
      chatVariables: vars,
    });
    const lines = [
      res.systemAppend ? `System append:\n${res.systemAppend}` : '',
      res.scenarioAppend ? `Scenario append:\n${res.scenarioAppend}` : '',
      res.personalityAppend ? `Personality append:\n${res.personalityAppend}` : '',
      Object.keys(res.variablePatch).length > 0
        ? `Variable changes:\n${JSON.stringify(res.variablePatch, null, 2)}`
        : 'Variable changes: (none)',
      res.logs.length > 0 ? `Logs:\n${res.logs.join('\n')}` : '',
      res.errors.length > 0
        ? `Errors:\n${res.errors.map((e) => `${e.moduleName}: ${e.error}`).join('\n')}`
        : '',
    ].filter(Boolean);
    setTestOutput(lines.join('\n\n') || 'Ran cleanly with no prompt or variable output.');
  };

  const eng = draft.engine ?? {};

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 backdrop-blur-sm p-2 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Tack Room Module Studio"
      data-testid="tack-room-studio-modal"
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-app)] text-[var(--text-primary)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[var(--text-primary)] truncate">
              Module Studio — {draft.name || 'Untitled'}
            </h2>
            <p className="text-[11px] text-[var(--text-muted)] font-mono truncate">
              {draft.id || 'invalid-id'} · Declarative + Sandboxed LoreScript
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5 text-[11px]">
              {(
                [
                  { id: 'visual', label: 'Visual', icon: SlidersHorizontal },
                  { id: 'json', label: 'JSON', icon: Code2 },
                  { id: 'test', label: 'Dry Run', icon: Play },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                    tab === id
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                const blob = new Blob([exportTackRoomModuleJson(draft)], {
                  type: 'application/json',
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${draft.id || 'module'}.json`;
                a.click();
                URL.revokeObjectURL(url);
                onNotify(`Exported ${draft.id}.json`);
              }}
              aria-label="Export module JSON"
              className="p-1.5 rounded-lg border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={Boolean(jsonError) || !effectiveValidation.ok}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-45 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              Save
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Module Studio"
              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
          {tab === 'visual' && (
            <>
              {/* Sidebar sections */}
              <nav className="sm:w-44 shrink-0 border-b sm:border-b-0 sm:border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-2 flex sm:flex-col gap-1 overflow-x-auto">
                {(
                  [
                    { id: 'identity', label: 'Identity' },
                    { id: 'prompts', label: `Prompts (${(eng.promptRules?.length ?? 0)})` },
                    { id: 'hud', label: `Status HUD (${(eng.hudWidgets?.length ?? 0)})` },
                    { id: 'rules', label: `Regex & Tags (${(eng.regexRules?.length ?? 0) + (eng.tagRules?.length ?? 0)})` },
                    { id: 'actions', label: `Commands & Buttons` },
                    { id: 'script', label: 'LoreScript' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`rounded-lg px-2.5 py-1.5 text-left text-xs font-medium whitespace-nowrap transition-colors ${
                      section === item.id
                        ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </nav>

              {/* Section Content */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
                {!effectiveValidation.ok && (
                  <div className="rounded-lg border border-[var(--danger)]/50 bg-[var(--danger)]/10 px-3 py-2 text-xs text-[var(--danger)]">
                    {effectiveValidation.error}
                  </div>
                )}

                {section === 'identity' && (
                  <div className="space-y-4">
                    {!initialModule && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                          Start from a Template
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          {TACK_ROOM_STARTER_TEMPLATES.map((tpl) => (
                            <button
                              key={tpl.id}
                              type="button"
                              onClick={() => syncDraft(structuredClone(tpl))}
                              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-left hover:border-[var(--accent)] transition-colors"
                            >
                              <div className="text-xs font-semibold text-[var(--text-primary)]">
                                {tpl.name}
                              </div>
                              <div className="text-[11px] text-[var(--text-muted)] line-clamp-2 mt-0.5">
                                {tpl.description}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="space-y-1 block">
                        <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                          Module Name
                        </span>
                        <input
                          type="text"
                          value={draft.name}
                          onChange={(e) => syncDraft({ ...draft, name: e.target.value })}
                          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                      </label>
                      <label className="space-y-1 block">
                        <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                          Module ID
                        </span>
                        <input
                          type="text"
                          value={draft.id}
                          onChange={(e) =>
                            syncDraft({ ...draft, id: e.target.value.toLowerCase().trim() })
                          }
                          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                      </label>
                      <label className="space-y-1 block">
                        <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                          Author
                        </span>
                        <input
                          type="text"
                          value={draft.author}
                          onChange={(e) => syncDraft({ ...draft, author: e.target.value })}
                          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1 block">
                          <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                            Version
                          </span>
                          <input
                            type="text"
                            value={draft.version}
                            onChange={(e) => syncDraft({ ...draft, version: e.target.value })}
                            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                          />
                        </label>
                        <label className="space-y-1 block">
                          <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                            Kind
                          </span>
                          <select
                            value={draft.kind ?? 'declarative'}
                            onChange={(e) =>
                              syncDraft({
                                ...draft,
                                kind: e.target.value as TackRoomModuleKind,
                              })
                            }
                            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                          >
                            <option value="declarative">Declarative</option>
                            <option value="status-hud">Status HUD</option>
                          </select>
                        </label>
                      </div>
                    </div>

                    <label className="space-y-1 block">
                      <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                        Description
                      </span>
                      <textarea
                        rows={2}
                        value={draft.description}
                        onChange={(e) => syncDraft({ ...draft, description: e.target.value })}
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </label>

                    <label className="space-y-1 block">
                      <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                        Quick Prompt Hint (optional)
                      </span>
                      <textarea
                        rows={2}
                        value={eng.promptHint ?? ''}
                        onChange={(e) => updateEngine({ promptHint: e.target.value })}
                        placeholder="Short instruction always appended while this module is enabled..."
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      />
                    </label>
                  </div>
                )}

                {section === 'prompts' && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        Prompt Injection Rules
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          updateEngine({
                            promptRules: [
                              ...(eng.promptRules ?? []),
                              {
                                id: `pr-${Date.now().toString(36).slice(-4)}`,
                                label: 'New Rule',
                                position: 'post_history',
                                content: '',
                                enabled: true,
                              },
                            ],
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--accent)]"
                      >
                        <Plus className="w-3 h-3" />
                        Add Rule
                      </button>
                    </div>
                    {(eng.promptRules ?? []).length === 0 ? (
                      <p className="text-xs text-[var(--text-muted)]">No prompt rules yet.</p>
                    ) : (
                      (eng.promptRules ?? []).map((rule, idx) => (
                        <div
                          key={rule.id}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-2"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={rule.label ?? ''}
                              placeholder="Rule label"
                              onChange={(e) => {
                                const next = [...(eng.promptRules ?? [])];
                                next[idx] = { ...rule, label: e.target.value };
                                updateEngine({ promptRules: next });
                              }}
                              className="flex-1 min-w-[120px] rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs"
                            />
                            <select
                              value={rule.position}
                              onChange={(e) => {
                                const next = [...(eng.promptRules ?? [])];
                                next[idx] = {
                                  ...rule,
                                  position: e.target.value as TackRoomPromptPosition,
                                };
                                updateEngine({ promptRules: next });
                              }}
                              className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px]"
                            >
                              <option value="post_history">Post-History</option>
                              <option value="after_char">After Char</option>
                              <option value="before_char">Before Char</option>
                              <option value="system">System</option>
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                updateEngine({
                                  promptRules: (eng.promptRules ?? []).filter((_, i) => i !== idx),
                                })
                              }
                              className="p-1 text-[var(--text-muted)] hover:text-[var(--danger)]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <input
                            type="text"
                            value={(rule.keys ?? []).join(', ')}
                            placeholder="Optional trigger keywords (comma-separated, leave blank for always)"
                            onChange={(e) => {
                              const keys = e.target.value
                                .split(',')
                                .map((s) => s.trim())
                                .filter(Boolean);
                              const next = [...(eng.promptRules ?? [])];
                              next[idx] = { ...rule, keys };
                              updateEngine({ promptRules: next });
                            }}
                            className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px]"
                          />
                          <textarea
                            rows={2}
                            value={rule.content}
                            placeholder="Prompt text injected when active..."
                            onChange={(e) => {
                              const next = [...(eng.promptRules ?? [])];
                              next[idx] = { ...rule, content: e.target.value };
                              updateEngine({ promptRules: next });
                            }}
                            className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs"
                          />
                        </div>
                      ))
                    )}
                  </div>
                )}

                {section === 'hud' && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        Status HUD Widgets
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          updateEngine({
                            hudWidgets: [
                              ...(eng.hudWidgets ?? []),
                              {
                                id: `hud-${Date.now().toString(36).slice(-4)}`,
                                label: 'HP',
                                slot: 'top-meter',
                                format: 'bar',
                                varKey: 'hp',
                                max: 100,
                                tone: 'emerald',
                                defaultValue: '100',
                              },
                            ],
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--accent)]"
                      >
                        <Plus className="w-3 h-3" />
                        Add Widget
                      </button>
                    </div>
                    {(eng.hudWidgets ?? []).length === 0 ? (
                      <p className="text-xs text-[var(--text-muted)]">
                        Add top meters (HP, MP, Gold) or side-drawer widgets (Inventory, Quests).
                      </p>
                    ) : (
                      (eng.hudWidgets ?? []).map((w, idx) => (
                        <div
                          key={w.id}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 grid grid-cols-2 sm:grid-cols-4 gap-2"
                        >
                          <input
                            type="text"
                            value={w.label}
                            placeholder="Label"
                            onChange={(e) => {
                              const next = [...(eng.hudWidgets ?? [])];
                              next[idx] = { ...w, label: e.target.value };
                              updateEngine({ hudWidgets: next });
                            }}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs"
                          />
                          <input
                            type="text"
                            value={w.varKey}
                            placeholder="varKey (e.g. hp)"
                            onChange={(e) => {
                              const next = [...(eng.hudWidgets ?? [])];
                              next[idx] = { ...w, varKey: e.target.value };
                              updateEngine({ hudWidgets: next });
                            }}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 font-mono text-xs"
                          />
                          <select
                            value={w.slot}
                            onChange={(e) => {
                              const next = [...(eng.hudWidgets ?? [])];
                              next[idx] = { ...w, slot: e.target.value as TackRoomHudSlot };
                              updateEngine({ hudWidgets: next });
                            }}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px]"
                          >
                            <option value="top-meter">Top Peek Bar</option>
                            <option value="side-drawer">Right Drawer</option>
                          </select>
                          <div className="flex items-center gap-1">
                            <select
                              value={w.format}
                              onChange={(e) => {
                                const next = [...(eng.hudWidgets ?? [])];
                                next[idx] = { ...w, format: e.target.value as TackRoomHudFormat };
                                updateEngine({ hudWidgets: next });
                              }}
                              className="flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1.5 py-1 text-[11px]"
                            >
                              <option value="bar">Bar</option>
                              <option value="counter">Counter</option>
                              <option value="list">List</option>
                              <option value="text">Text</option>
                            </select>
                            <select
                              value={w.tone ?? 'accent'}
                              onChange={(e) => {
                                const next = [...(eng.hudWidgets ?? [])];
                                next[idx] = { ...w, tone: e.target.value as TackRoomHudTone };
                                updateEngine({ hudWidgets: next });
                              }}
                              className="w-20 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1 py-1 text-[11px]"
                            >
                              <option value="accent">Accent</option>
                              <option value="emerald">Green</option>
                              <option value="amber">Amber</option>
                              <option value="indigo">Indigo</option>
                              <option value="danger">Red</option>
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                updateEngine({
                                  hudWidgets: (eng.hudWidgets ?? []).filter((_, i) => i !== idx),
                                })
                              }
                              className="p-1 text-[var(--text-muted)] hover:text-[var(--danger)]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <input
                            type="text"
                            value={w.defaultValue ?? ''}
                            placeholder="Default value"
                            onChange={(e) => {
                              const next = [...(eng.hudWidgets ?? [])];
                              next[idx] = { ...w, defaultValue: e.target.value };
                              updateEngine({ hudWidgets: next });
                            }}
                            className="col-span-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px]"
                          />
                          <input
                            type="number"
                            value={w.max ?? ''}
                            placeholder="Max (bar)"
                            onChange={(e) => {
                              const next = [...(eng.hudWidgets ?? [])];
                              const parsed = Number.parseInt(e.target.value, 10);
                              next[idx] = {
                                ...w,
                                max: Number.isFinite(parsed) && parsed > 0 ? parsed : undefined,
                              };
                              updateEngine({ hudWidgets: next });
                            }}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 font-mono text-[11px]"
                          />
                          <input
                            type="text"
                            value={w.unit ?? ''}
                            placeholder="Unit (e.g. g)"
                            onChange={(e) => {
                              const next = [...(eng.hudWidgets ?? [])];
                              next[idx] = { ...w, unit: e.target.value };
                              updateEngine({ hudWidgets: next });
                            }}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px]"
                          />
                        </div>
                      ))
                    )}
                  </div>
                )}

                {section === 'rules' && (
                  <div className="space-y-5">
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          Custom Tag Hooks
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateEngine({
                              tagRules: [
                                ...(eng.tagRules ?? []),
                                {
                                  id: `tag-${Date.now().toString(36).slice(-4)}`,
                                  tag: 'stat',
                                  mode: 'capture_var',
                                  varKey: 'stat',
                                  enabled: true,
                                },
                              ],
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--accent)]"
                        >
                          <Plus className="w-3 h-3" />
                          Add Tag
                        </button>
                      </div>
                      {(eng.tagRules ?? []).map((tr, idx) => (
                        <div
                          key={tr.id}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 flex flex-wrap items-center gap-2"
                        >
                          <input
                            type="text"
                            value={tr.tag}
                            placeholder="tag name"
                            onChange={(e) => {
                              const next = [...(eng.tagRules ?? [])];
                              next[idx] = { ...tr, tag: e.target.value };
                              updateEngine({ tagRules: next });
                            }}
                            className="w-28 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 font-mono text-xs"
                          />
                          <select
                            value={tr.mode}
                            onChange={(e) => {
                              const next = [...(eng.tagRules ?? [])];
                              next[idx] = {
                                ...tr,
                                mode: e.target.value as 'strip' | 'capture_var' | 'callout',
                              };
                              updateEngine({ tagRules: next });
                            }}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px]"
                          >
                            <option value="capture_var">Capture Var + Strip</option>
                            <option value="callout">Capture + Inline Callout</option>
                            <option value="strip">Strip Only</option>
                          </select>
                          <input
                            type="text"
                            value={tr.varKey ?? ''}
                            placeholder="varKey"
                            onChange={(e) => {
                              const next = [...(eng.tagRules ?? [])];
                              next[idx] = { ...tr, varKey: e.target.value };
                              updateEngine({ tagRules: next });
                            }}
                            className="w-28 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 font-mono text-xs"
                          />
                          {tr.mode === 'callout' && (
                            <input
                              type="text"
                              value={tr.template ?? ''}
                              placeholder="{{tag}}: {{value}}"
                              onChange={(e) => {
                                const next = [...(eng.tagRules ?? [])];
                                next[idx] = { ...tr, template: e.target.value };
                                updateEngine({ tagRules: next });
                              }}
                              className="flex-1 min-w-[140px] rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs"
                            />
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              updateEngine({
                                tagRules: (eng.tagRules ?? []).filter((_, i) => i !== idx),
                              })
                            }
                            className="p-1 text-[var(--text-muted)] hover:text-[var(--danger)] ml-auto"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          Regex Transform Rules
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateEngine({
                              regexRules: [
                                ...(eng.regexRules ?? []),
                                {
                                  id: `rx-${Date.now().toString(36).slice(-4)}`,
                                  label: 'Transform',
                                  pattern: '',
                                  flags: 'g',
                                  replacement: '',
                                  placements: ['display'],
                                  enabled: true,
                                },
                              ],
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--accent)]"
                        >
                          <Plus className="w-3 h-3" />
                          Add Regex
                        </button>
                      </div>
                      {(eng.regexRules ?? []).map((rx, idx) => (
                        <div
                          key={rx.id}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 space-y-2"
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={rx.pattern}
                              placeholder="Pattern (regex)"
                              onChange={(e) => {
                                const next = [...(eng.regexRules ?? [])];
                                next[idx] = { ...rx, pattern: e.target.value };
                                updateEngine({ regexRules: next });
                              }}
                              className="flex-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 font-mono text-xs"
                            />
                            <input
                              type="text"
                              value={rx.flags ?? 'g'}
                              placeholder="g"
                              onChange={(e) => {
                                const next = [...(eng.regexRules ?? [])];
                                next[idx] = { ...rx, flags: e.target.value };
                                updateEngine({ regexRules: next });
                              }}
                              className="w-12 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 font-mono text-xs"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateEngine({
                                  regexRules: (eng.regexRules ?? []).filter((_, i) => i !== idx),
                                })
                              }
                              className="p-1 text-[var(--text-muted)] hover:text-[var(--danger)]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={rx.replacement}
                              placeholder="Replacement"
                              onChange={(e) => {
                                const next = [...(eng.regexRules ?? [])];
                                next[idx] = { ...rx, replacement: e.target.value };
                                updateEngine({ regexRules: next });
                              }}
                              className="flex-1 min-w-[140px] rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 font-mono text-xs"
                            />
                            {(['display', 'ai_output', 'user_input', 'prompt'] as TackRoomRegexPlacement[]).map(
                              (pl) => {
                                const on = rx.placements.includes(pl);
                                return (
                                  <button
                                    key={pl}
                                    type="button"
                                    onClick={() => {
                                      const nextPl = on
                                        ? rx.placements.filter((x) => x !== pl)
                                        : [...rx.placements, pl];
                                      if (nextPl.length === 0) return;
                                      const next = [...(eng.regexRules ?? [])];
                                      next[idx] = { ...rx, placements: nextPl };
                                      updateEngine({ regexRules: next });
                                    }}
                                    className={`rounded px-1.5 py-0.5 text-[10px] border ${
                                      on
                                        ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                                        : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                                    }`}
                                  >
                                    {pl}
                                  </button>
                                );
                              }
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {section === 'actions' && (
                  <div className="space-y-5">
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          Star Commands (*\cmd)
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateEngine({
                              commands: [
                                ...(eng.commands ?? []),
                                {
                                  trigger: '*\\act',
                                  description: 'Run action',
                                  action: 'inc_var',
                                  varKey: 'hp',
                                  value: '5',
                                },
                              ],
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--accent)]"
                        >
                          <Plus className="w-3 h-3" />
                          Add Command
                        </button>
                      </div>
                      {(eng.commands ?? []).map((cmd, idx) => (
                        <div
                          key={`${cmd.trigger}-${idx}`}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 grid grid-cols-1 sm:grid-cols-4 gap-2"
                        >
                          <input
                            type="text"
                            value={cmd.trigger}
                            placeholder="*\heal"
                            onChange={(e) => {
                              const next = [...(eng.commands ?? [])];
                              next[idx] = { ...cmd, trigger: e.target.value };
                              updateEngine({ commands: next });
                            }}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 font-mono text-xs"
                          />
                          <select
                            value={cmd.action ?? 'insert'}
                            onChange={(e) => {
                              const next = [...(eng.commands ?? [])];
                              next[idx] = {
                                ...cmd,
                                action: e.target.value as TackRoomCommandAction,
                              };
                              updateEngine({ commands: next });
                            }}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px]"
                          >
                            <option value="insert">Insert Text</option>
                            <option value="send">Send Prompt</option>
                            <option value="set_var">Set Variable</option>
                            <option value="inc_var">Increment Variable</option>
                            <option value="run_script">Run Script</option>
                            <option value="open_hud">Toggle HUD</option>
                          </select>
                          <input
                            type="text"
                            value={cmd.varKey ?? ''}
                            placeholder="varKey (if var action)"
                            onChange={(e) => {
                              const next = [...(eng.commands ?? [])];
                              next[idx] = { ...cmd, varKey: e.target.value };
                              updateEngine({ commands: next });
                            }}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 font-mono text-xs"
                          />
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={cmd.value ?? cmd.template ?? ''}
                              placeholder="value / text"
                              onChange={(e) => {
                                const next = [...(eng.commands ?? [])];
                                next[idx] =
                                  cmd.action === 'insert' || cmd.action === 'send'
                                    ? { ...cmd, template: e.target.value, value: '' }
                                    : { ...cmd, value: e.target.value };
                                updateEngine({ commands: next });
                              }}
                              className="flex-1 min-w-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateEngine({
                                  commands: (eng.commands ?? []).filter((_, i) => i !== idx),
                                })
                              }
                              className="p-1 text-[var(--text-muted)] hover:text-[var(--danger)]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          Chat Header Buttons
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateEngine({
                              headerActions: [
                                ...(eng.headerActions ?? []),
                                {
                                  id: `ha-${Date.now().toString(36).slice(-4)}`,
                                  label: 'HUD',
                                  icon: 'shield',
                                  action: 'toggle_hud',
                                },
                              ],
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium hover:border-[var(--accent)]"
                        >
                          <Plus className="w-3 h-3" />
                          Add Button
                        </button>
                      </div>
                      {(eng.headerActions ?? []).map((ha, idx) => (
                        <div
                          key={ha.id}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 flex flex-wrap items-center gap-2"
                        >
                          <input
                            type="text"
                            value={ha.label}
                            placeholder="Label"
                            onChange={(e) => {
                              const next = [...(eng.headerActions ?? [])];
                              next[idx] = { ...ha, label: e.target.value };
                              updateEngine({ headerActions: next });
                            }}
                            className="w-24 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs"
                          />
                          <select
                            value={ha.icon ?? 'sparkles'}
                            onChange={(e) => {
                              const next = [...(eng.headerActions ?? [])];
                              next[idx] = { ...ha, icon: e.target.value as TackRoomIconName };
                              updateEngine({ headerActions: next });
                            }}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px]"
                          >
                            {(['sparkles', 'shield', 'heart', 'coins', 'backpack', 'flame', 'compass', 'scroll', 'bolt', 'sliders', 'wand', 'eye'] as TackRoomIconName[]).map(
                              (ic) => (
                                <option key={ic} value={ic}>
                                  {ic}
                                </option>
                              )
                            )}
                          </select>
                          <select
                            value={ha.action}
                            onChange={(e) => {
                              const next = [...(eng.headerActions ?? [])];
                              next[idx] = {
                                ...ha,
                                action: e.target.value as TackRoomHeaderActionKind,
                              };
                              updateEngine({ headerActions: next });
                            }}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px]"
                          >
                            <option value="toggle_hud">Toggle Status HUD</option>
                            <option value="run_script">Run LoreScript</option>
                            <option value="inc_var">Increment Variable</option>
                            <option value="set_var">Set Variable</option>
                            <option value="command">Run Command</option>
                          </select>
                          {(ha.action === 'inc_var' || ha.action === 'set_var') && (
                            <>
                              <input
                                type="text"
                                value={ha.varKey ?? ''}
                                placeholder="varKey"
                                onChange={(e) => {
                                  const next = [...(eng.headerActions ?? [])];
                                  next[idx] = { ...ha, varKey: e.target.value };
                                  updateEngine({ headerActions: next });
                                }}
                                className="w-24 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 font-mono text-xs"
                              />
                              <input
                                type="text"
                                value={ha.value ?? ''}
                                placeholder="value"
                                onChange={(e) => {
                                  const next = [...(eng.headerActions ?? [])];
                                  next[idx] = { ...ha, value: e.target.value };
                                  updateEngine({ headerActions: next });
                                }}
                                className="w-20 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 font-mono text-xs"
                              />
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              updateEngine({
                                headerActions: (eng.headerActions ?? []).filter((_, i) => i !== idx),
                              })
                            }
                            className="p-1 text-[var(--text-muted)] hover:text-[var(--danger)] ml-auto"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {section === 'script' && (
                  <div className="space-y-2.5">
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Sandboxed zero-eval LoreScript. Available objects: <span className="font-mono">context.vars</span>,{' '}
                      <span className="font-mono">context.chat.last_message</span>,{' '}
                      <span className="font-mono">context.character.scenario</span>,{' '}
                      <span className="font-mono">context.character.personality</span>,{' '}
                      <span className="font-mono">console.log</span>.
                    </div>
                    <textarea
                      rows={14}
                      value={eng.script ?? ''}
                      onChange={(e) => updateEngine({ script: e.target.value })}
                      spellCheck={false}
                      placeholder={`// Example:\nvar hp = parseInt(context.vars.hp || "100", 10);\nif (hp < 25) {\n  context.character.scenario += "\\n[Low HP warning]";\n}`}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'json' && (
            <div className="flex-1 min-h-0 flex flex-col p-4 space-y-2.5">
              {jsonError && (
                <div className="rounded-lg border border-[var(--danger)]/50 bg-[var(--danger)]/10 px-3 py-2 text-xs text-[var(--danger)]">
                  {jsonError}
                </div>
              )}
              <textarea
                value={jsonText}
                onChange={(e) => handleJsonChange(e.target.value)}
                spellCheck={false}
                className="flex-1 min-h-[320px] w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          )}

          {tab === 'test' && (
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Sample Latest Message
                  </span>
                  <textarea
                    rows={3}
                    value={testMessage}
                    onChange={(e) => setTestMessage(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs"
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Sample Chat Variables (JSON)
                  </span>
                  <textarea
                    rows={3}
                    value={testVarsJson}
                    onChange={(e) => setTestVarsJson(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 font-mono text-xs"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={handleRunDryTest}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                <Play className="w-3.5 h-3.5" />
                Run Dry Test
              </button>
              <pre className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono text-xs whitespace-pre-wrap text-[var(--text-secondary)] min-h-[140px]">
                {testOutput || 'Click "Run Dry Test" to preview prompt injections, variable patches, and LoreScript logs.'}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
