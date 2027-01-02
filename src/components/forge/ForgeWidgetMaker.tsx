import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Code2,
  Copy,
  Download,
  Layers,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  compileForgeWidgetToHudMarkup,
  forgeWidgetToTackRoomManifest,
  type ForgeWidgetBlock,
  type ForgeWidgetBlockKind,
  type ForgeWidgetDef,
  type ForgeWidgetMountSlot,
} from '../../core/forge';
import { deferredDownload } from '../../core/media';
import type { TackRoomHudTone } from '../../core/tackRoom';

interface ForgeWidgetMakerProps {
  widgets: ForgeWidgetDef[];
  activeWidgetId: string | null;
  onSelectWidget: (id: string) => void;
  onChangeWidgets: (next: ForgeWidgetDef[]) => void;
  mockVars: Record<string, string>;
  onUpdateMockVar: (key: string, value: string) => void;
  onExportToTackRoom?: (manifestJson: ReturnType<typeof forgeWidgetToTackRoomManifest>) => void;
  onNotify: (msg: string) => void;
}

const BLOCK_KINDS: Array<{ kind: ForgeWidgetBlockKind; label: string }> = [
  { kind: 'bar', label: 'Meter Bar' },
  { kind: 'counter', label: 'Counter' },
  { kind: 'toggle', label: 'Toggle' },
  { kind: 'badge', label: 'Badge' },
  { kind: 'button', label: 'Action' },
  { kind: 'text', label: 'Text' },
  { kind: 'divider', label: 'Divider' },
];

const TONES: TackRoomHudTone[] = ['accent', 'emerald', 'amber', 'danger', 'indigo'];

export const ForgeWidgetMaker: React.FC<ForgeWidgetMakerProps> = ({
  widgets,
  activeWidgetId,
  onSelectWidget,
  onChangeWidgets,
  mockVars,
  onUpdateMockVar,
  onExportToTackRoom,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'builder' | 'vars'>('builder');
  const active = widgets.find((w) => w.id === activeWidgetId) ?? widgets[0] ?? null;

  const updateActive = (patch: Partial<ForgeWidgetDef>) => {
    if (!active) return;
    onChangeWidgets(
      widgets.map((w) => (w.id === active.id ? { ...w, ...patch, updatedAt: Date.now() } : w))
    );
  };

  const handleCreateWidget = () => {
    const stamp = Date.now().toString(36).slice(-4);
    const created: ForgeWidgetDef = {
      id: `widget-${stamp}`,
      name: `Custom Widget ${widgets.length + 1}`,
      description: 'Interactive Forge widget.',
      mountSlot: 'message-card',
      mode: 'visual',
      blocks: [
        { id: `b-${stamp}-1`, kind: 'bar', label: 'Affinity', varKey: 'trust', min: 0, max: 100, tone: 'accent' },
        { id: `b-${stamp}-2`, kind: 'text', label: 'Note', textContent: 'Location: {{var::location}}' },
      ],
      templateHtml: '',
      scopedCss: '',
      defaultVars: { trust: '68', location: 'Rainy Pier' },
      updatedAt: Date.now(),
    };
    onChangeWidgets([...widgets, created]);
    onSelectWidget(created.id);
    onNotify('Created widget in draft');
  };

  const handleDuplicate = () => {
    if (!active) return;
    const stamp = Date.now().toString(36).slice(-4);
    const copy: ForgeWidgetDef = {
      ...active,
      id: `${active.id}-${stamp}`.slice(0, 48),
      name: `${active.name} Copy`,
      blocks: active.blocks.map((b) => ({ ...b, id: `${b.id}-${stamp}` })),
      updatedAt: Date.now(),
    };
    onChangeWidgets([...widgets, copy]);
    onSelectWidget(copy.id);
  };

  const handleDelete = () => {
    if (!active) return;
    const next = widgets.filter((w) => w.id !== active.id);
    onChangeWidgets(next);
    if (next[0]) onSelectWidget(next[0].id);
  };

  const addBlock = (kind: ForgeWidgetBlockKind) => {
    if (!active) return;
    const id = `blk-${Date.now().toString(36).slice(-5)}`;
    const defaults: ForgeWidgetBlock = {
      id,
      kind,
      label:
        kind === 'bar'
          ? 'Energy'
          : kind === 'counter'
            ? 'Credits'
            : kind === 'toggle'
              ? 'Alert'
              : kind === 'badge'
                ? 'Status'
                : kind === 'button'
                  ? 'Roll Check'
                  : kind === 'divider'
                    ? 'Divider'
                    : 'Note',
      varKey: kind === 'divider' || kind === 'text' || kind === 'button' ? undefined : 'hp',
      min: kind === 'bar' ? 0 : undefined,
      max: kind === 'bar' ? 100 : undefined,
      step: kind === 'counter' ? 5 : undefined,
      tone: 'accent',
      actionCommand: kind === 'button' ? '/roll 1d20' : undefined,
      textContent: kind === 'text' ? 'Mood: {{var::mood}}' : undefined,
    };
    updateActive({ blocks: [...active.blocks, defaults] });
  };

  const updateBlock = (blockId: string, patch: Partial<ForgeWidgetBlock>) => {
    if (!active) return;
    updateActive({
      blocks: active.blocks.map((b) => (b.id === blockId ? { ...b, ...patch } : b)),
    });
  };

  const moveBlock = (idx: number, dir: -1 | 1) => {
    if (!active) return;
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= active.blocks.length) return;
    const copy = [...active.blocks];
    const [moved] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, moved);
    updateActive({ blocks: copy });
  };

  const removeBlock = (blockId: string) => {
    if (!active) return;
    updateActive({ blocks: active.blocks.filter((b) => b.id !== blockId) });
  };

  const switchMode = (mode: 'visual' | 'code') => {
    if (!active || active.mode === mode) return;
    if (mode === 'code' && !active.templateHtml.trim()) {
      const compiled = compileForgeWidgetToHudMarkup(active, mockVars);
      const styleMatch = /<style>([\s\S]*?)<\/style>/i.exec(compiled);
      const css = styleMatch ? styleMatch[1].trim() : '';
      const html = compiled.replace(/<style>[\s\S]*?<\/style>/i, '').trim();
      updateActive({ mode: 'code', scopedCss: css, templateHtml: html });
      return;
    }
    updateActive({ mode });
  };

  const handleDownloadManifest = () => {
    if (!active) return;
    const manifest = forgeWidgetToTackRoomManifest(active);
    deferredDownload(`${manifest.id}.json`, JSON.stringify(manifest, null, 2), 'application/json');
    onNotify(`Exported ${manifest.id}.json`);
  };

  const varKeys = Array.from(new Set([...Object.keys(mockVars), ...Object.keys(active?.defaultVars ?? {})]));

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-surface)]">
      {/* Top Toolbar */}
      <div className="shrink-0 px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-header)] flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 p-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)]">
          <button
            type="button"
            onClick={() => setSubTab('builder')}
            className={`h-6 px-2.5 rounded text-[11px] font-medium whitespace-nowrap ${
              subTab === 'builder'
                ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            Builder
          </button>
          <button
            type="button"
            onClick={() => setSubTab('vars')}
            className={`h-6 px-2.5 rounded text-[11px] font-medium whitespace-nowrap ${
              subTab === 'vars'
                ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            Mock Vars
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCreateWidget}
            className="h-6 px-2 rounded border border-[var(--border-strong)] bg-[var(--bg-input)] text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] inline-flex items-center gap-1 whitespace-nowrap"
          >
            <Plus className="w-3 h-3 text-[var(--accent)]" />
            New
          </button>
          {active && (
            <>
              <button
                type="button"
                title="Duplicate widget"
                aria-label="Duplicate widget"
                onClick={handleDuplicate}
                className="h-6 w-6 inline-flex items-center justify-center rounded border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <Copy className="w-3 h-3" />
              </button>
              <button
                type="button"
                title="Export widget as Tack Room JSON"
                aria-label="Export widget JSON"
                onClick={handleDownloadManifest}
                className="h-6 w-6 inline-flex items-center justify-center rounded border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <Download className="w-3 h-3" />
              </button>
              <button
                type="button"
                title="Delete widget"
                aria-label="Delete widget"
                onClick={handleDelete}
                className="h-6 w-6 inline-flex items-center justify-center rounded border border-[var(--danger)]/35 text-[var(--danger)] hover:bg-[var(--danger-bg)]"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Widget Selector Strip */}
      <div className="shrink-0 px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-input)]/60 flex items-center gap-1.5 overflow-x-auto">
        {widgets.length === 0 ? (
          <span className="text-[11px] text-[var(--text-muted)]">No widgets yet — click New to start.</span>
        ) : (
          widgets.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => onSelectWidget(w.id)}
              className={`h-7 px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors border ${
                active?.id === w.id
                  ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {w.name}
            </button>
          ))
        )}
      </div>

      {/* Content */}
      {!active ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
          <p className="text-xs text-[var(--text-muted)] max-w-xs">
            Build interactive HUD bars, message cards, or composer action strips and preview them live inside Virtual Stable.
          </p>
          <button
            type="button"
            onClick={handleCreateWidget}
            className="h-8 px-3 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold"
          >
            Create First Widget
          </button>
        </div>
      ) : subTab === 'vars' ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-2.5">
          <p className="text-[11px] text-[var(--text-muted)]">
            Adjust sandbox variables to test how widgets react inside Virtual Stable without touching any real chat thread.
          </p>
          <div className="divide-y divide-[var(--border-subtle)] border-t border-b border-[var(--border-subtle)]">
            {varKeys.map((key) => (
              <div key={key} className="py-2 flex items-center justify-between gap-3">
                <code className="text-[11px] font-mono text-[var(--accent)] shrink-0">
                  {key}
                </code>
                <input
                  type="text"
                  value={mockVars[key] ?? ''}
                  onChange={(e) => onUpdateMockVar(key, e.target.value)}
                  className="w-40 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px] font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => onUpdateMockVar(`var_${varKeys.length + 1}`, '100')}
            className="h-7 px-2.5 rounded border border-[var(--border-strong)] bg-[var(--bg-input)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            + Add Mock Variable
          </button>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-4">
          {/* Identity & Mount Slot */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="block text-[10px] font-medium text-[var(--text-muted)]">Name</label>
              <input
                type="text"
                value={active.name}
                onChange={(e) => updateActive({ name: e.target.value })}
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] font-medium text-[var(--text-muted)]">Mount Slot</label>
              <select
                value={active.mountSlot}
                onChange={(e) => updateActive({ mountSlot: e.target.value as ForgeWidgetMountSlot })}
                className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              >
                <option value="hud-bar">HUD Bar (Top)</option>
                <option value="message-card">Message Card (Inline)</option>
                <option value="composer-strip">Composer Strip (Actions)</option>
              </select>
            </div>
          </div>

          {/* Mode Toggle + Tack Room Save */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 p-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)]">
              <button
                type="button"
                onClick={() => switchMode('visual')}
                className={`h-6 px-2 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap ${
                  active.mode === 'visual'
                    ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Layers className="w-3 h-3" />
                Visual Blocks
              </button>
              <button
                type="button"
                onClick={() => switchMode('code')}
                className={`h-6 px-2 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap ${
                  active.mode === 'code'
                    ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Code2 className="w-3 h-3" />
                Template Code
              </button>
            </div>

            {onExportToTackRoom && (
              <button
                type="button"
                onClick={() => onExportToTackRoom(forgeWidgetToTackRoomManifest(active))}
                className="h-6 px-2.5 rounded border border-[var(--border-strong)] bg-[var(--bg-surface-2)] text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] whitespace-nowrap"
              >
                Save to Tack Room
              </button>
            )}
          </div>

          {active.mode === 'visual' ? (
            <div className="space-y-3">
              {/* Block List */}
              <div className="divide-y divide-[var(--border-subtle)] border-t border-b border-[var(--border-subtle)]">
                {active.blocks.map((blk, idx) => (
                  <div key={blk.id} className="py-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-[var(--accent)] capitalize">
                        {blk.kind}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveBlock(idx, -1)}
                          disabled={idx === 0}
                          aria-label="Move block up"
                          className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveBlock(idx, 1)}
                          disabled={idx === active.blocks.length - 1}
                          aria-label="Move block down"
                          className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-30"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeBlock(blk.id)}
                          aria-label="Remove block"
                          className="p-0.5 text-[var(--danger)] hover:opacity-80"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {blk.kind !== 'divider' && (
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={blk.label}
                          placeholder="Label"
                          onChange={(e) => updateBlock(blk.id, { label: e.target.value })}
                          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                        {blk.kind === 'button' ? (
                          <input
                            type="text"
                            value={blk.actionCommand ?? ''}
                            placeholder="/roll 1d20"
                            onChange={(e) => updateBlock(blk.id, { actionCommand: e.target.value })}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px] font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                          />
                        ) : blk.kind === 'text' ? (
                          <input
                            type="text"
                            value={blk.textContent ?? ''}
                            placeholder="{{var::mood}}"
                            onChange={(e) => updateBlock(blk.id, { textContent: e.target.value })}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                          />
                        ) : (
                          <input
                            type="text"
                            value={blk.varKey ?? ''}
                            placeholder="var key (e.g. hp)"
                            onChange={(e) => updateBlock(blk.id, { varKey: e.target.value })}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px] font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                          />
                        )}
                      </div>
                    )}

                    {(blk.kind === 'bar' || blk.kind === 'counter' || blk.kind === 'toggle' || blk.kind === 'badge' || blk.kind === 'button') && (
                      <div className="flex flex-wrap items-center gap-2">
                        {blk.kind === 'bar' && (
                          <input
                            type="text"
                            value={blk.maxVarKey ?? ''}
                            placeholder="maxVar (opt)"
                            onChange={(e) => updateBlock(blk.id, { maxVarKey: e.target.value })}
                            className="w-28 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-0.5 text-[10px] font-mono text-[var(--text-primary)] focus:outline-none"
                          />
                        )}
                        <select
                          value={blk.tone ?? 'accent'}
                          onChange={(e) => updateBlock(blk.id, { tone: e.target.value as TackRoomHudTone })}
                          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-0.5 text-[10px] text-[var(--text-primary)] focus:outline-none"
                        >
                          {TONES.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Add Block Buttons */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-medium text-[var(--text-muted)]">Add block</div>
                <div className="flex flex-wrap gap-1.5">
                  {BLOCK_KINDS.map((bk) => (
                    <button
                      key={bk.kind}
                      type="button"
                      onClick={() => addBlock(bk.kind)}
                      className="h-6 px-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] whitespace-nowrap"
                    >
                      + {bk.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="block text-[10px] font-medium text-[var(--text-muted)]">
                  Widget HTML Template (uses {'{{var::key}}'}, sanitized safely)
                </label>
                <textarea
                  rows={8}
                  spellCheck={false}
                  value={active.templateHtml}
                  onChange={(e) => updateActive({ templateHtml: e.target.value })}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] font-medium text-[var(--text-muted)]">
                  Scoped Widget CSS
                </label>
                <textarea
                  rows={6}
                  spellCheck={false}
                  value={active.scopedCss}
                  onChange={(e) => updateActive({ scopedCss: e.target.value })}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 font-mono text-[11px] leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
