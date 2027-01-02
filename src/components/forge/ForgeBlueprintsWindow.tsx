import React, { useMemo, useState } from 'react';
import { Bookmark, Copy, GitCompare, Plus, RotateCcw, ShieldAlert } from 'lucide-react';
import {
  CUSTOM_CSS_PRESET_META,
  loadCssPresetBody,
  type CustomCssPresetId,
} from '../../core/cssPresetMeta';
import { SHELL_CSS_HOOKS, SHELL_CSS_VARS } from '../../core/shells';
import {
  FORGE_QUICK_SNIPPETS,
  computeSimpleCssDiff,
  type ForgeSnapshot,
} from '../../core/forge';

interface ForgeBlueprintsWindowProps {
  baseCss: string;
  draftCss: string;
  customCssDisabled: boolean;
  onToggleCustomCssDisabled: (disabled: boolean) => void;
  onReplaceDraftCss: (nextCss: string, label: string) => void;
  onInsertSnippet: (snippet: string, label: string) => void;
  snapshots: ForgeSnapshot[];
  onSaveSnapshot: (label: string) => void;
  onRestoreSnapshot: (snap: ForgeSnapshot) => void;
  onNotify: (msg: string) => void;
}

type BlueprintTab = 'presets' | 'hooks' | 'diff' | 'snapshots';

export const ForgeBlueprintsWindow: React.FC<ForgeBlueprintsWindowProps> = ({
  baseCss,
  draftCss,
  customCssDisabled,
  onToggleCustomCssDisabled,
  onReplaceDraftCss,
  onInsertSnippet,
  snapshots,
  onSaveSnapshot,
  onRestoreSnapshot,
  onNotify,
}) => {
  const [tab, setTab] = useState<BlueprintTab>('presets');
  const [loadingPreset, setLoadingPreset] = useState<CustomCssPresetId | null>(null);
  const [snapLabel, setSnapLabel] = useState('');

  const diffLines = useMemo(
    () => (tab === 'diff' ? computeSimpleCssDiff(baseCss, draftCss) : []),
    [tab, baseCss, draftCss]
  );

  const handleForkPreset = async (id: CustomCssPresetId, label: string) => {
    setLoadingPreset(id);
    try {
      const css = await loadCssPresetBody(id);
      onReplaceDraftCss(css, label);
    } finally {
      setLoadingPreset(null);
    }
  };

  const handleCopy = (text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => onNotify(`Copied ${text}`));
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-surface)]">
      {/* Header Tabs */}
      <div className="shrink-0 px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-header)] flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] overflow-x-auto">
          {(
            [
              { id: 'presets', label: 'Presets' },
              { id: 'hooks', label: 'Hooks' },
              { id: 'diff', label: 'Diff' },
              { id: 'snapshots', label: 'Saves' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`h-6 px-2 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                tab === item.id
                  ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => onToggleCustomCssDisabled(!customCssDisabled)}
          className={`h-6 px-2 rounded border text-[10px] font-medium inline-flex items-center gap-1 whitespace-nowrap ${
            customCssDisabled
              ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
              : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
          }`}
        >
          <ShieldAlert className="w-3 h-3" />
          {customCssDisabled ? 'Paused' : 'Active'}
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
        {tab === 'presets' && (
          <>
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                Quick Snippets
              </div>
              <div className="flex flex-wrap gap-1.5">
                {FORGE_QUICK_SNIPPETS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onInsertSnippet(s.snippet, s.label)}
                    className="h-7 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] whitespace-nowrap"
                  >
                    + {s.label}
                  </button>
                ))}
              </div>
            </div>

            <hr className="border-[var(--border-subtle)]" />

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                Fork Built-In Layout ({CUSTOM_CSS_PRESET_META.length})
              </div>
              <div className="divide-y divide-[var(--border-subtle)] border-t border-b border-[var(--border-subtle)]">
                {CUSTOM_CSS_PRESET_META.map((preset) => (
                  <div key={preset.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                          {preset.label}
                        </span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          {preset.defaultPalette.swatches.map((hex, i) => (
                            <span
                              key={i}
                              className="w-2.5 h-2.5 rounded-sm border border-black/20"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                      </div>
                      <p className="text-[10px] text-[var(--text-muted)] truncate">
                        {preset.tagline}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={loadingPreset === preset.id}
                      onClick={() => void handleForkPreset(preset.id, preset.label)}
                      className="h-6 px-2 rounded border border-[var(--border-strong)] bg-[var(--bg-input)] text-[10px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      {loadingPreset === preset.id ? 'Loading…' : 'Load Draft'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {tab === 'hooks' && (
          <div className="space-y-4">
            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                Semantic Selectors
              </div>
              <div className="divide-y divide-[var(--border-subtle)] border-t border-b border-[var(--border-subtle)]">
                {SHELL_CSS_HOOKS.map((h) => (
                  <div key={h.selector} className="py-1.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <code className="text-[10px] font-mono text-[var(--accent)] break-all">
                        {h.selector}
                      </code>
                      <p className="text-[10px] text-[var(--text-muted)] truncate">{h.role}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(h.selector)}
                      aria-label={`Copy ${h.selector}`}
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                Theme Variables
              </div>
              <div className="divide-y divide-[var(--border-subtle)] border-t border-b border-[var(--border-subtle)]">
                {SHELL_CSS_VARS.map((v) => (
                  <div key={v.name} className="py-1.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <code className="text-[10px] font-mono text-[var(--text-primary)]">
                        {v.name}
                      </code>
                      <p className="text-[10px] text-[var(--text-muted)] truncate">{v.description}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(`var(${v.name})`)}
                      aria-label={`Copy var(${v.name})`}
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'diff' && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <GitCompare className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>Comparing live stylesheet against current Forge draft</span>
            </div>
            {baseCss === draftCss ? (
              <p className="text-xs text-[var(--text-muted)] py-6 text-center">
                Draft matches your applied stylesheet.
              </p>
            ) : (
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] overflow-x-auto font-mono text-[10px] leading-relaxed">
                {diffLines.map((line, i) => (
                  <div
                    key={i}
                    className={`px-2.5 py-0.5 whitespace-pre ${
                      line.kind === 'add'
                        ? 'bg-emerald-500/12 text-emerald-300'
                        : line.kind === 'remove'
                          ? 'bg-red-500/12 text-red-300'
                          : 'text-[var(--text-muted)]'
                    }`}
                  >
                    <span className="inline-block w-7 opacity-60 select-none tabular-nums">
                      {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
                      {line.lineNo}
                    </span>
                    {line.text}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'snapshots' && (
          <div className="space-y-3">
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                onSaveSnapshot(snapLabel.trim() || `Snapshot ${snapshots.length + 1}`);
                setSnapLabel('');
              }}
            >
              <input
                type="text"
                value={snapLabel}
                onChange={(e) => setSnapLabel(e.target.value)}
                placeholder="Name this draft checkpoint…"
                className="flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none min-w-0"
              />
              <button
                type="submit"
                className="h-8 px-2.5 rounded-md bg-[var(--accent)] text-[var(--accent-fg)] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3 h-3" />
                Save
              </button>
            </form>

            {snapshots.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-6 text-center">
                No checkpoints yet. Save one before trying bold changes.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)] border-t border-b border-[var(--border-subtle)]">
                {snapshots.map((snap) => (
                  <div key={snap.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-2">
                      <Bookmark className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                          {snap.label}
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-[var(--text-muted)]">
                          {snap.css.split('\n').length} lines · {snap.widgetCount} widgets
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRestoreSnapshot(snap)}
                      className="h-6 px-2 rounded border border-[var(--border-strong)] bg-[var(--bg-input)] text-[10px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
