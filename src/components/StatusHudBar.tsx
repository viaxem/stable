import React, { useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Minus, Plus, X } from 'lucide-react';
import type { TackRoomHudTone } from '../core/tackRoom';
import {
  resolveHudWidgetMax,
  resolveHudWidgetValue,
  type CompiledTackRoomHudWidget,
} from '../core/tackRoomRuntime';

interface StatusHudBarProps {
  topMeters: CompiledTackRoomHudWidget[];
  sideWidgets: CompiledTackRoomHudWidget[];
  chatVariables: Record<string, string> | undefined;
  topOpen: boolean;
  sideOpen: boolean;
  onToggleTop: () => void;
  onToggleSide: () => void;
  onUpdateVar: (varKey: string, value: string) => void;
}

function getToneClasses(tone: TackRoomHudTone | undefined): {
  bar: string;
  text: string;
} {
  switch (tone) {
    case 'emerald':
      return { bar: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400' };
    case 'amber':
      return { bar: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400' };
    case 'danger':
      return { bar: 'bg-[var(--danger)]', text: 'text-[var(--danger)]' };
    case 'indigo':
      return { bar: 'bg-indigo-500', text: 'text-indigo-600 dark:text-indigo-400' };
    default:
      return { bar: 'bg-[var(--accent)]', text: 'text-[var(--accent)]' };
  }
}

/**
 * Lightweight declarative Status HUD driven by active Tack Room modules.
 * - Top meters peek neatly beneath the chat header with an expand toggle.
 * - Side drawer widgets (e.g. inventory) tuck cleanly to the right edge.
 */
export const StatusHudBar: React.FC<StatusHudBarProps> = ({
  topMeters,
  sideWidgets,
  chatVariables,
  topOpen,
  sideOpen,
  onToggleTop,
  onToggleSide,
  onUpdateVar,
}) => {
  const [listDrafts, setListDrafts] = useState<Record<string, string>>({});

  if (topMeters.length === 0 && sideWidgets.length === 0) return null;

  const adjustNumeric = (w: CompiledTackRoomHudWidget, delta: number) => {
    const raw = resolveHudWidgetValue(w, chatVariables);
    const curr = Number.parseFloat(raw);
    const base = Number.isFinite(curr) ? curr : 0;
    const max = w.format === 'bar' ? resolveHudWidgetMax(w, chatVariables) : Number.POSITIVE_INFINITY;
    const next = Math.max(0, Math.min(max, Math.round(base + delta)));
    onUpdateVar(w.varKey, String(next));
  };

  return (
    <>
      {topMeters.length > 0 && (
        <div
          data-testid="tack-room-status-hud-top"
          className="relative z-10 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-sm"
        >
          {topOpen && (
            <div className="max-w-3xl mx-auto px-3 sm:px-6 py-2 flex flex-wrap items-center gap-x-5 gap-y-2">
              {topMeters.map((w) => {
                const rawVal = resolveHudWidgetValue(w, chatVariables);
                const tone = getToneClasses(w.tone);
                if (w.format === 'bar') {
                  const num = Number.parseFloat(rawVal);
                  const max = resolveHudWidgetMax(w, chatVariables);
                  const safeVal = Number.isFinite(num) ? Math.max(0, num) : 0;
                  const pct = Math.max(0, Math.min(100, (safeVal / max) * 100));
                  return (
                    <div key={`${w.moduleId}:${w.id}`} className="flex items-center gap-2 min-w-[140px]">
                      <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                        {w.label}
                      </span>
                      <div className="flex-1 min-w-[68px] h-1.5 rounded-full bg-[var(--bg-input)] overflow-hidden border border-[var(--border-subtle)]">
                        <div
                          className={`h-full transition-all duration-150 ${tone.bar}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className={`font-mono tabular-nums text-[11px] font-semibold ${tone.text}`}>
                        {safeVal}/{max}
                      </span>
                      <div className="inline-flex items-center">
                        <button
                          type="button"
                          onClick={() => adjustNumeric(w, -1)}
                          aria-label={`Decrease ${w.label}`}
                          className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => adjustNumeric(w, 1)}
                          aria-label={`Increase ${w.label}`}
                          className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                }

                if (w.format === 'counter') {
                  return (
                    <div key={`${w.moduleId}:${w.id}`} className="inline-flex items-center gap-1.5 text-[11px]">
                      <span className="text-[var(--text-muted)]">{w.label}</span>
                      <span className={`font-mono tabular-nums font-semibold ${tone.text}`}>
                        {rawVal || '0'}
                        {w.unit ? w.unit : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => adjustNumeric(w, -1)}
                        aria-label={`Decrease ${w.label}`}
                        className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustNumeric(w, 1)}
                        aria-label={`Increase ${w.label}`}
                        className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  );
                }

                return (
                  <div key={`${w.moduleId}:${w.id}`} className="inline-flex items-center gap-1.5 text-[11px]">
                    <span className="text-[var(--text-muted)]">{w.label}</span>
                    <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                    <span className="font-medium text-[var(--text-primary)] truncate max-w-[180px]">
                      {rawVal || '—'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Slim peek handle */}
          <div className="flex justify-center">
            <button
              type="button"
              onClick={onToggleTop}
              aria-expanded={topOpen}
              aria-label={topOpen ? 'Collapse Status HUD' : 'Expand Status HUD'}
              className="inline-flex items-center gap-1 px-3 py-0.5 text-[10px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
            >
              <span>Status</span>
              {topOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          </div>
        </div>
      )}

      {sideWidgets.length > 0 && (
        <div
          data-testid="tack-room-status-hud-side"
          className="pointer-events-none fixed right-0 top-1/2 -translate-y-1/2 z-30 flex items-center"
        >
          <button
            type="button"
            onClick={onToggleSide}
            aria-expanded={sideOpen}
            aria-label={sideOpen ? 'Hide side HUD drawer' : 'Show side HUD drawer'}
            className="pointer-events-auto inline-flex flex-col items-center justify-center rounded-l-lg border border-r-0 border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 px-1 py-3 text-[var(--text-muted)] hover:text-[var(--text-primary)] shadow-sm transition-colors"
          >
            {sideOpen ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
          </button>

          {sideOpen && (
            <aside className="pointer-events-auto w-64 max-h-[65vh] overflow-y-auto border border-r-0 border-[var(--border-subtle)] bg-[var(--bg-app)]/98 backdrop-blur-md p-3.5 shadow-xl space-y-4">
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Tracker
                </span>
                <button
                  type="button"
                  onClick={onToggleSide}
                  aria-label="Close tracker drawer"
                  className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {sideWidgets.map((w) => {
                const rawVal = resolveHudWidgetValue(w, chatVariables);
                const draftKey = `${w.moduleId}:${w.id}`;
                if (w.format === 'list') {
                  const items = rawVal
                    .split(/[,\n]/)
                    .map((s) => s.trim())
                    .filter(Boolean);
                  const draft = listDrafts[draftKey] ?? '';
                  return (
                    <div key={draftKey} className="space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-[var(--text-primary)]">{w.label}</span>
                        <span className="font-mono tabular-nums text-[var(--text-muted)]">
                          {items.length}
                        </span>
                      </div>
                      {items.length === 0 ? (
                        <p className="text-[11px] text-[var(--text-muted)]">Empty</p>
                      ) : (
                        <ul className="space-y-1">
                          {items.map((entry, idx) => (
                            <li
                              key={`${entry}-${idx}`}
                              className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)] border-b border-[var(--border-subtle)] pb-1"
                            >
                              <span className="truncate">{entry}</span>
                              <button
                                type="button"
                                aria-label={`Remove ${entry}`}
                                onClick={() => {
                                  const next = items.filter((_, i) => i !== idx).join(', ');
                                  onUpdateVar(w.varKey, next);
                                }}
                                className="p-0.5 text-[var(--text-muted)] hover:text-[var(--danger)]"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const clean = draft.trim();
                          if (!clean) return;
                          const next = [...items, clean].join(', ');
                          onUpdateVar(w.varKey, next);
                          setListDrafts((prev) => ({ ...prev, [draftKey]: '' }));
                        }}
                        className="flex items-center gap-1"
                      >
                        <input
                          type="text"
                          value={draft}
                          onChange={(e) =>
                            setListDrafts((prev) => ({ ...prev, [draftKey]: e.target.value }))
                          }
                          placeholder={`Add ${w.label.toLowerCase()}...`}
                          className="flex-1 min-w-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                        <button
                          type="submit"
                          aria-label={`Add to ${w.label}`}
                          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 text-[var(--text-secondary)] hover:text-[var(--accent)]"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    </div>
                  );
                }

                return (
                  <div key={draftKey} className="space-y-1">
                    <label className="block text-[11px] font-semibold text-[var(--text-primary)]">
                      {w.label}
                    </label>
                    <input
                      type="text"
                      value={rawVal}
                      onChange={(e) => onUpdateVar(w.varKey, e.target.value)}
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-mono tabular-nums text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                );
              })}
            </aside>
          )}
        </div>
      )}
    </>
  );
};
