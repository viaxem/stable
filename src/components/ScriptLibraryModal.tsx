import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Play,
  Plus,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { QuickReplyItem } from '../types/sable';
import {
  STSCRIPT_COMMAND_LIST,
  STSCRIPT_TEMPLATES,
  executeStScript,
  type StScriptExecutionResult,
} from '../core/stScript';
import { BetaLabel } from './BetaLabel';

interface ScriptLibraryModalProps {
  open: boolean;
  items: QuickReplyItem[];
  showQuickRepliesBar: boolean;
  onClose: () => void;
  onUpdateItems: (items: QuickReplyItem[]) => void;
  onToggleBar: (show: boolean) => void;
  onRunScript: (command: string, autoSend?: boolean) => void;
  onNotify: (msg: string) => void;
}

export const ScriptLibraryModal: React.FC<ScriptLibraryModalProps> = ({
  open,
  items,
  showQuickRepliesBar,
  onClose,
  onUpdateItems,
  onToggleBar,
  onRunScript,
  onNotify,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(items[0]?.id ?? null);
  const [draftLabel, setDraftLabel] = useState(items[0]?.label ?? '');
  const [draftDesc, setDraftDesc] = useState(items[0]?.description ?? '');
  const [draftCmd, setDraftCmd] = useState(items[0]?.command ?? '');
  const [draftAutoSend, setDraftAutoSend] = useState(items[0]?.autoSend ?? false);
  const [draftShowInBar, setDraftShowInBar] = useState(items[0]?.showInBar !== false);
  const [showRef, setShowRef] = useState(false);
  const [testResult, setTestResult] = useState<StScriptExecutionResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(
    () => items.find((q) => q.id === selectedId) ?? null,
    [items, selectedId]
  );

  if (!open) return null;

  const loadIntoEditor = (item: QuickReplyItem | null) => {
    setSelectedId(item?.id ?? null);
    setDraftLabel(item?.label ?? '');
    setDraftDesc(item?.description ?? '');
    setDraftCmd(item?.command ?? '');
    setDraftAutoSend(item?.autoSend ?? false);
    setDraftShowInBar(item?.showInBar !== false);
    setTestResult(null);
  };

  const handleNew = () => {
    const id = `qr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const created: QuickReplyItem = {
      id,
      label: 'New Script',
      command: '/toast Hello from STscript!',
      autoSend: false,
      showInBar: true,
    };
    onUpdateItems([...items, created]);
    loadIntoEditor(created);
  };

  const handleSave = () => {
    const cleanLabel = draftLabel.trim().slice(0, 48);
    const cleanCmd = draftCmd.trim().slice(0, 8000);
    if (!cleanLabel || !cleanCmd) {
      onNotify('Label and script command are required.');
      return;
    }
    if (!selected) {
      const id = `qr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const created: QuickReplyItem = {
        id,
        label: cleanLabel,
        description: draftDesc.trim().slice(0, 200) || undefined,
        command: cleanCmd,
        autoSend: draftAutoSend,
        showInBar: draftShowInBar,
      };
      onUpdateItems([...items, created]);
      loadIntoEditor(created);
      onNotify('Script saved.');
      return;
    }
    const next = items.map((q) =>
      q.id === selected.id
        ? {
            ...q,
            label: cleanLabel,
            description: draftDesc.trim().slice(0, 200) || undefined,
            command: cleanCmd,
            autoSend: draftAutoSend,
            showInBar: draftShowInBar,
          }
        : q
    );
    onUpdateItems(next);
    onNotify('Script updated.');
  };

  const handleDelete = (id: string) => {
    const next = items.filter((q) => q.id !== id);
    onUpdateItems(next);
    if (selectedId === id) {
      loadIntoEditor(next[0] ?? null);
    }
  };

  const handleMove = (id: string, dir: -1 | 1) => {
    const idx = items.findIndex((q) => q.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= items.length) return;
    const copy = [...items];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    onUpdateItems(copy);
  };

  const handleSandboxTest = async () => {
    const memVars = new Map<string, string>();
    const globals = new Map<string, string>();
    const result = await executeStScript(draftCmd, {
      send: (t) => {
        onNotify(`[sandbox /send] ${t.slice(0, 120)}`);
      },
      continueReply: () => {},
      impersonate: () => {},
      setVar: (k, v) => {
        memVars.set(k, v);
      },
      getVar: (k) => memVars.get(k),
      deleteVar: (k) => {
        memVars.delete(k);
      },
      setGlobalVar: (k, v) => {
        globals.set(k, v);
      },
      getGlobalVar: (k) => globals.get(k),
      setNote: () => {},
      swipe: () => {},
      searchLore: () => ['sample-lore'],
      notify: () => {},
      askUser: async (_p, def) => def || 'sample',
      setMood: () => {},
      setBackdrop: () => {},
      speak: () => {},
      sleep: async () => {},
    });
    setTestResult(result);
  };

  const handleExport = () => {
    const blob = new Blob([JSON.stringify({ version: '0.1.2-alpha', scripts: items }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'stable-scripts.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as { scripts?: unknown } | unknown[];
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray(parsed.scripts)
          ? parsed.scripts
          : [];
      const clean: QuickReplyItem[] = [];
      for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue;
        const r = raw as Record<string, unknown>;
        if (typeof r.label !== 'string' || typeof r.command !== 'string') continue;
        clean.push({
          id: `qr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          label: r.label.slice(0, 48),
          description: typeof r.description === 'string' ? r.description.slice(0, 200) : undefined,
          command: r.command.slice(0, 8000),
          autoSend: Boolean(r.autoSend),
          showInBar: r.showInBar !== false,
        });
      }
      if (clean.length === 0) {
        onNotify('No valid scripts found in file.');
        return;
      }
      onUpdateItems([...items, ...clean]);
      loadIntoEditor(clean[0]);
      onNotify(`Imported ${clean.length} script(s).`);
    } catch {
      onNotify('Could not read scripts JSON file.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-6 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="STscript Library"
    >
      <div className="flex h-[min(86vh,720px)] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <Terminal className="h-4 w-4 text-[var(--accent)] shrink-0" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)] truncate">
              STscript Library & Quick Replies
            </h2>
            <BetaLabel title="Zero-eval turbocharged STscript runtime (beta)" />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showQuickRepliesBar}
                onChange={(e) => onToggleBar(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              Show bar
            </label>
            <button
              type="button"
              onClick={handleExport}
              title="Export scripts JSON"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Import scripts JSON"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Upload className="h-3.5 w-3.5" />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImport}
              className="hidden"
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Script list sidebar */}
          <div className="flex w-full shrink-0 flex-col border-b border-[var(--border-subtle)] md:w-64 md:border-b-0 md:border-r bg-[var(--bg-input)]/40 max-h-48 md:max-h-none">
            <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border-subtle)]/70">
              <span className="text-[11px] font-medium text-[var(--text-secondary)] font-mono-tabular">
                {items.length} scripts
              </span>
              <button
                type="button"
                onClick={handleNew}
                className="flex items-center gap-1 rounded-md bg-[var(--accent)]/15 px-2 py-1 text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--accent)]/25"
              >
                <Plus className="h-3 w-3" /> New
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {items.map((item, idx) => (
                <div
                  key={item.id}
                  className={`group flex items-center gap-1 rounded-lg px-2 py-1.5 text-left transition-colors ${
                    item.id === selectedId
                      ? 'bg-[var(--accent)]/15 text-[var(--text-primary)] border border-[var(--accent)]/35'
                      : 'hover:bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border border-transparent'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => loadIntoEditor(item)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-xs font-medium">{item.label}</div>
                    <div className="truncate text-[10px] opacity-70 font-mono">
                      {item.command}
                    </div>
                  </button>
                  <div className="flex shrink-0 flex-col">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleMove(item.id, -1)}
                      className="p-0.5 opacity-60 hover:opacity-100 disabled:opacity-20"
                      aria-label="Move up"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === items.length - 1}
                      onClick={() => handleMove(item.id, 1)}
                      className="p-0.5 opacity-60 hover:opacity-100 disabled:opacity-20"
                      aria-label="Move down"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}
              {items.length === 0 && (
                <div className="p-3 text-xs text-[var(--text-secondary)] space-y-2">
                  <p>No scripts yet. Start from a template:</p>
                  {STSCRIPT_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      onClick={() => {
                        const created: QuickReplyItem = {
                          id: `qr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                          label: tpl.label,
                          description: tpl.description,
                          command: tpl.command,
                          autoSend: false,
                          showInBar: true,
                        };
                        onUpdateItems([...items, created]);
                        loadIntoEditor(created);
                      }}
                      className="block w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-left text-[11px] hover:border-[var(--accent)]/50"
                    >
                      <div className="font-medium text-[var(--text-primary)]">{tpl.label}</div>
                      <div className="text-[10px] opacity-75">{tpl.description}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Editor pane */}
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs">
                <span className="text-[var(--text-secondary)]">Label</span>
                <input
                  type="text"
                  value={draftLabel}
                  onChange={(e) => setDraftLabel(e.target.value)}
                  maxLength={48}
                  placeholder="Roll initiative"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-[var(--text-secondary)]">Note (optional)</span>
                <input
                  type="text"
                  value={draftDesc}
                  onChange={(e) => setDraftDesc(e.target.value)}
                  maxLength={200}
                  placeholder="Prompts action & updates mood"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-secondary)]">STscript Pipeline</span>
                <button
                  type="button"
                  onClick={() => setShowRef((v) => !v)}
                  className="text-[11px] text-[var(--accent)] hover:underline"
                >
                  {showRef ? 'Hide command reference' : 'Command reference'}
                </button>
              </div>
              <textarea
                value={draftCmd}
                onChange={(e) => setDraftCmd(e.target.value)}
                rows={5}
                placeholder="/ask What happens? | /if {{pipe}} contains laugh {: /mood happy :} | /send {{pipe}}"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </label>

            {showRef && (
              <div className="max-h-40 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)]/70 p-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                {STSCRIPT_COMMAND_LIST.map((entry) => (
                  <button
                    key={entry.cmd}
                    type="button"
                    onClick={() => setDraftCmd((prev) => (prev ? `${prev} | ${entry.cmd} ` : `${entry.cmd} `))}
                    className="rounded px-2 py-1 text-left hover:bg-[var(--bg-surface-2)]"
                  >
                    <span className="font-mono text-[var(--accent)]">{entry.cmd}</span>{' '}
                    <span className="text-[var(--text-secondary)]">{entry.hint}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--text-secondary)]">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftShowInBar}
                  onChange={(e) => setDraftShowInBar(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Show in Quick Replies bar
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftAutoSend}
                  onChange={(e) => setDraftAutoSend(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Auto-send text
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleSave}
                className="rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-[var(--accent-fg)] hover:opacity-90"
              >
                Save Script
              </button>
              <button
                type="button"
                onClick={handleSandboxTest}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 py-2 text-xs text-[var(--text-primary)] hover:border-[var(--accent)]/50"
              >
                <Play className="h-3.5 w-3.5" /> Test Sandbox
              </button>
              <button
                type="button"
                onClick={() => {
                  onRunScript(draftCmd, draftAutoSend);
                  onClose();
                }}
                className="rounded-lg border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3 py-2 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent)]/20"
              >
                Run in Chat
              </button>
              {selected && (
                <button
                  type="button"
                  onClick={() => handleDelete(selected.id)}
                  className="ml-auto flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs text-red-400 hover:bg-red-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </button>
              )}
            </div>

            {testResult && (
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)]/80 p-3 text-[11px] space-y-1.5 font-mono">
                <div className="flex items-center justify-between text-[var(--text-secondary)]">
                  <span>
                    Steps: <strong className="text-[var(--text-primary)] font-mono-tabular">{testResult.stepsExecuted}</strong>
                  </span>
                  <span>
                    Output: <strong className="text-[var(--accent)]">{testResult.lastOutput || '(empty)'}</strong>
                  </span>
                </div>
                {testResult.abortedReason && (
                  <div className="text-amber-400">Aborted: {testResult.abortedReason}</div>
                )}
                {testResult.trace.slice(0, 8).map((t) => (
                  <div key={`${t.step}-${t.command}`} className="text-[var(--text-secondary)] truncate">
                    #{t.step} <span className="text-[var(--text-primary)]">{t.command}</span> → {t.output || '""'}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
