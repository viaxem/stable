import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Minus,
  Plus,
  X,
} from 'lucide-react';
import type { TackRoomCommandAction, TackRoomHudTone } from '../core/tackRoom';
import {
  resolveHudWidgetMax,
  resolveHudWidgetValue,
  type CompiledTackRoomHudWidget,
} from '../core/tackRoomRuntime';
import {
  parseChecklist,
  parseListItems,
  serializeChecklist,
  serializeListItems,
} from '../core/tackRoomVars';

interface StatusHudBarProps {
  topMeters: CompiledTackRoomHudWidget[];
  sideWidgets: CompiledTackRoomHudWidget[];
  chatVariables: Record<string, string> | undefined;
  topOpen: boolean;
  sideOpen: boolean;
  activeSideTab?: string;
  onSelectSideTab?: (tab: string) => void;
  onToggleTop: () => void;
  onToggleSide: () => void;
  onUpdateVar: (varKey: string, value: string) => void;
  onTriggerWidgetAction?: (
    widget: CompiledTackRoomHudWidget,
    action: TackRoomCommandAction,
    value?: string
  ) => void;
}

function getToneClasses(tone: TackRoomHudTone | undefined): {
  bar: string;
  text: string;
  btn: string;
} {
  switch (tone) {
    case 'emerald':
      return {
        bar: 'bg-emerald-500',
        text: 'text-emerald-700 dark:text-emerald-400',
        btn: 'border-emerald-500/35 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10',
      };
    case 'amber':
      return {
        bar: 'bg-amber-500',
        text: 'text-amber-700 dark:text-amber-400',
        btn: 'border-amber-500/35 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10',
      };
    case 'danger':
      return {
        bar: 'bg-[var(--danger)]',
        text: 'text-[var(--danger)]',
        btn: 'border-[var(--danger)]/35 text-[var(--danger)] hover:bg-[var(--danger)]/10',
      };
    case 'indigo':
      return {
        bar: 'bg-indigo-500',
        text: 'text-indigo-700 dark:text-indigo-400',
        btn: 'border-indigo-500/35 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10',
      };
    default:
      return {
        bar: 'bg-[var(--accent)]',
        text: 'text-[var(--accent)]',
        btn: 'border-[var(--border-strong)] text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]',
      };
  }
}

/**
 * Lightweight declarative Status HUD driven by active Tack Room modules.
 * - Top meters peek neatly beneath the chat header with an expand/collapse toggle.
 * - Right-side tucked drawer organizes interactive widgets (checklists, toggles,
 *   selectors, lists, notes, action buttons) cleanly across module-defined tabs.
 */
export const StatusHudBar: React.FC<StatusHudBarProps> = ({
  topMeters,
  sideWidgets,
  chatVariables,
  topOpen,
  sideOpen,
  activeSideTab,
  onSelectSideTab,
  onToggleTop,
  onToggleSide,
  onUpdateVar,
  onTriggerWidgetAction,
}) => {
  const [listDrafts, setListDrafts] = useState<Record<string, string>>({});
  const [localTab, setLocalTab] = useState<string>('');

  const drawerTabs = useMemo(() => {
    const names: string[] = [];
    const seen = new Set<string>();
    for (const w of sideWidgets) {
      const name = w.tab?.trim() || 'Tracker';
      if (!seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return names;
  }, [sideWidgets]);

  if (topMeters.length === 0 && sideWidgets.length === 0) return null;

  const currentTab =
    (activeSideTab && drawerTabs.includes(activeSideTab) ? activeSideTab : undefined) ??
    (localTab && drawerTabs.includes(localTab) ? localTab : undefined) ??
    drawerTabs[0] ??
    'Tracker';

  const visibleSideWidgets =
    drawerTabs.length <= 1
      ? sideWidgets
      : sideWidgets.filter((w) => (w.tab?.trim() || 'Tracker') === currentTab);

  const handleTabClick = (tab: string) => {
    setLocalTab(tab);
    onSelectSideTab?.(tab);
  };

  const adjustNumeric = (w: CompiledTackRoomHudWidget, delta: number) => {
    const raw = resolveHudWidgetValue(w, chatVariables);
    const curr = Number.parseFloat(raw);
    const base = Number.isFinite(curr) ? curr : 0;
    const min = w.min !== undefined ? w.min : 0;
    const max = w.format === 'bar' ? resolveHudWidgetMax(w, chatVariables) : Number.POSITIVE_INFINITY;
    const next = Math.max(min, Math.min(max, Math.round(base + delta)));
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
                    <div
                      key={`${w.moduleId}:${w.id}`}
                      className="flex items-center gap-2 min-w-[144px]"
                    >
                      <span className="text-[11px] font-semibold text-[var(--text-secondary)] whitespace-nowrap">
                        {w.label}
                      </span>
                      <div className="flex-1 min-w-[64px] h-1.5 rounded-full bg-[var(--bg-input)] overflow-hidden border border-[var(--border-subtle)]">
                        <div
                          className={`h-full transition-all duration-200 ${tone.bar}`}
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
                          className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => adjustNumeric(w, 1)}
                          aria-label={`Increase ${w.label}`}
                          className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                }

                if (w.format === 'counter') {
                  return (
                    <div
                      key={`${w.moduleId}:${w.id}`}
                      className="inline-flex items-center gap-1.5 text-[11px] whitespace-nowrap"
                    >
                      <span className="text-[var(--text-muted)]">{w.label}</span>
                      <span className={`font-mono tabular-nums font-semibold ${tone.text}`}>
                        {rawVal || '0'}
                        {w.unit ? w.unit : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => adjustNumeric(w, -1)}
                        aria-label={`Decrease ${w.label}`}
                        className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => adjustNumeric(w, 1)}
                        aria-label={`Increase ${w.label}`}
                        className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  );
                }

                if (w.format === 'toggle') {
                  const isOn = rawVal.trim().toLowerCase() === 'true';
                  return (
                    <button
                      key={`${w.moduleId}:${w.id}`}
                      type="button"
                      aria-pressed={isOn}
                      onClick={() => onUpdateVar(w.varKey, isOn ? 'false' : 'true')}
                      className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                        isOn ? tone.btn : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                      }`}
                    >
                      <span>{w.label}</span>
                      <span className="font-mono">{isOn ? 'On' : 'Off'}</span>
                    </button>
                  );
                }

                return (
                  <div
                    key={`${w.moduleId}:${w.id}`}
                    className="inline-flex items-center gap-1.5 text-[11px] whitespace-nowrap"
                  >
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

          <div className="flex justify-center">
            <button
              type="button"
              onClick={onToggleTop}
              aria-expanded={topOpen}
              aria-label={topOpen ? 'Collapse Status bar' : 'Expand Status bar'}
              className="inline-flex items-center gap-1 px-3 py-0.5 text-[10px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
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
            aria-label={sideOpen ? 'Hide tracker drawer' : 'Show tracker drawer'}
            className="pointer-events-auto min-h-[44px] min-w-[28px] inline-flex flex-col items-center justify-center rounded-l-lg border border-r-0 border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 px-1 py-3 text-[var(--text-muted)] hover:text-[var(--text-primary)] shadow-sm transition-colors cursor-pointer"
          >
            {sideOpen ? (
              <ChevronRight className="w-3.5 h-3.5" />
            ) : (
              <ChevronLeft className="w-3.5 h-3.5" />
            )}
          </button>

          {sideOpen && (
            <aside className="pointer-events-auto w-72 max-w-[82vw] max-h-[68vh] overflow-y-auto border border-r-0 border-[var(--border-subtle)] bg-[var(--bg-app)]/98 backdrop-blur-md p-4 shadow-xl space-y-4">
              <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Tracker
                </span>
                <button
                  type="button"
                  onClick={onToggleSide}
                  aria-label="Close tracker drawer"
                  className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {drawerTabs.length > 1 && (
                <div
                  role="tablist"
                  aria-label="Tracker sections"
                  className="flex items-center gap-1 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-x-auto"
                >
                  {drawerTabs.map((tab) => {
                    const active = tab === currentTab;
                    return (
                      <button
                        key={tab}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => handleTabClick(tab)}
                        className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--bg-app)] text-[var(--text-primary)] shadow-sm'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {tab}
                      </button>
                    );
                  })}
                </div>
              )}

              {visibleSideWidgets.map((w) => {
                const rawVal = resolveHudWidgetValue(w, chatVariables);
                const draftKey = `${w.moduleId}:${w.id}`;
                const tone = getToneClasses(w.tone);

                if (w.format === 'checklist') {
                  const items = parseChecklist(rawVal);
                  const doneCount = items.filter((it) => it.checked).length;
                  const draft = listDrafts[draftKey] ?? '';
                  return (
                    <div key={draftKey} className="space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-[var(--text-primary)]">{w.label}</span>
                        <span className="font-mono tabular-nums text-[var(--text-muted)]">
                          {doneCount}/{items.length}
                        </span>
                      </div>
                      {items.length === 0 ? (
                        <p className="text-[11px] text-[var(--text-muted)]">No entries yet.</p>
                      ) : (
                        <ul className="space-y-1">
                          {items.map((entry, idx) => (
                            <li
                              key={`${entry.text}-${idx}`}
                              className="flex items-start justify-between gap-2 text-xs border-b border-[var(--border-subtle)] pb-1.5"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  const next = items.map((it, i) =>
                                    i === idx ? { ...it, checked: !it.checked } : it
                                  );
                                  onUpdateVar(w.varKey, serializeChecklist(next));
                                }}
                                aria-pressed={entry.checked}
                                className="flex items-start gap-2 text-left min-w-0 flex-1 cursor-pointer"
                              >
                                <span
                                  className={`mt-0.5 w-4 h-4 rounded border shrink-0 flex items-center justify-center transition-colors ${
                                    entry.checked
                                      ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                                      : 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
                                  }`}
                                >
                                  {entry.checked && <Check className="w-3 h-3" aria-hidden="true" />}
                                </span>
                                <span
                                  className={`leading-snug break-words ${
                                    entry.checked
                                      ? 'line-through text-[var(--text-muted)]'
                                      : 'text-[var(--text-secondary)]'
                                  }`}
                                >
                                  {entry.text}
                                </span>
                              </button>
                              <button
                                type="button"
                                aria-label={`Remove ${entry.text}`}
                                onClick={() => {
                                  const next = items.filter((_, i) => i !== idx);
                                  onUpdateVar(w.varKey, serializeChecklist(next));
                                }}
                                className="p-0.5 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer shrink-0"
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
                          onUpdateVar(
                            w.varKey,
                            serializeChecklist([...items, { checked: false, text: clean }])
                          );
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
                          className="flex-1 min-w-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                        <button
                          type="submit"
                          aria-label={`Add to ${w.label}`}
                          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    </div>
                  );
                }

                if (w.format === 'toggle') {
                  const isOn = rawVal.trim().toLowerCase() === 'true';
                  return (
                    <div
                      key={draftKey}
                      className="flex items-center justify-between gap-2 py-1 border-b border-[var(--border-subtle)]"
                    >
                      <span className="text-xs font-medium text-[var(--text-primary)]">
                        {w.label}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isOn}
                        onClick={() => onUpdateVar(w.varKey, isOn ? 'false' : 'true')}
                        className={`relative inline-flex h-5 w-9 items-center rounded-full border transition-colors duration-150 cursor-pointer ${
                          isOn
                            ? 'bg-[var(--accent)] border-[var(--accent)]'
                            : 'bg-[var(--bg-input)] border-[var(--border-strong)]'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform duration-150 ${
                            isOn ? 'translate-x-4' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>
                  );
                }

                if (w.format === 'select') {
                  const options = w.options ?? [];
                  return (
                    <div key={draftKey} className="space-y-1">
                      <label className="block text-[11px] font-semibold text-[var(--text-primary)]">
                        {w.label}
                      </label>
                      <select
                        value={options.includes(rawVal) ? rawVal : (options[0] ?? rawVal)}
                        onChange={(e) => onUpdateVar(w.varKey, e.target.value)}
                        className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none cursor-pointer"
                      >
                        {options.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                }

                if (w.format === 'button') {
                  return (
                    <button
                      key={draftKey}
                      type="button"
                      onClick={() => {
                        const action = w.action ?? 'inc_var';
                        if (action === 'inc_var') {
                          const delta = Number.parseFloat(w.actionValue ?? '1');
                          if (Number.isFinite(delta)) adjustNumeric(w, delta);
                          return;
                        }
                        if (action === 'set_var' && w.actionValue !== undefined) {
                          onUpdateVar(w.varKey, w.actionValue);
                          return;
                        }
                        onTriggerWidgetAction?.(w, action, w.actionValue);
                      }}
                      className={`w-full min-h-[38px] rounded-lg border bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold transition-colors duration-150 cursor-pointer ${tone.btn}`}
                    >
                      {w.label}
                    </button>
                  );
                }

                if (w.format === 'list') {
                  const items = parseListItems(rawVal);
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
                                  const next = serializeListItems(items.filter((_, i) => i !== idx));
                                  onUpdateVar(w.varKey, next);
                                }}
                                className="p-0.5 text-[var(--text-muted)] hover:text-[var(--danger)] cursor-pointer"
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
                          onUpdateVar(w.varKey, serializeListItems([...items, clean]));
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
                          className="flex-1 min-w-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                        <button
                          type="submit"
                          aria-label={`Add to ${w.label}`}
                          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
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
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs font-mono tabular-nums text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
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
