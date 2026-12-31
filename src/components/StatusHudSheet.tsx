import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ChevronRight,
  Minus,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { ChatMessage, StatusHudData, StatusHudField } from '../types/stable';
import {
  STATUS_HUD_MAX_FIELDS,
  createStarterHudFields,
  findLatestHudInMessages,
  formatInventoryList,
  isInventoryHudKey,
  parseHudMeter,
  parseInventoryList,
  stepHudMeter,
} from '../core/statusHud';

interface StatusHudPinnedBarProps {
  hudState?: StatusHudData;
  messages: readonly ChatMessage[];
  onOpenSheet: () => void;
}

export const StatusHudPinnedBar: React.FC<StatusHudPinnedBarProps> = ({
  hudState,
  messages,
  onOpenSheet,
}) => {
  const fields = useMemo(() => {
    if (hudState && hudState.fields.length > 0) return hudState.fields;
    return findLatestHudInMessages(messages)?.fields ?? [];
  }, [hudState, messages]);

  if (hudState?.pinnedBar === false) return null;
  if (fields.length === 0) return null;

  const previewFields = fields.slice(0, 3);
  const overflowCount = Math.max(0, fields.length - previewFields.length);

  return (
    <div
      data-testid="status-hud-pinned-bar"
      className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-2)]/75 px-3 sm:px-5"
    >
      <button
        type="button"
        onClick={onOpenSheet}
        aria-label="Open interactive Status HUD"
        className="w-full min-h-[36px] py-1.5 flex items-center justify-between gap-2 text-left hover:opacity-90 transition-opacity"
      >
        <div className="min-w-0 flex items-center gap-2 overflow-hidden">
          <Activity className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          <span className="truncate text-[11px] text-[var(--text-secondary)]">
            {previewFields.map((f, idx) => (
              <React.Fragment key={`${f.key}-${idx}`}>
                {idx > 0 && <span className="mx-1.5 text-[var(--text-muted)]">·</span>}
                <span className="font-medium text-[var(--text-muted)]">{f.key}:</span>{' '}
                <span className="text-[var(--text-primary)]">{f.value}</span>
              </React.Fragment>
            ))}
            {overflowCount > 0 && (
              <span className="ml-1.5 text-[var(--text-muted)]">+{overflowCount} more</span>
            )}
          </span>
        </div>
        <span className="shrink-0 inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--accent)]">
          <span>HUD</span>
          <ChevronRight className="w-3 h-3" />
        </span>
      </button>
    </div>
  );
};

interface StatusHudSheetProps {
  open: boolean;
  characterName: string;
  hudState?: StatusHudData;
  messages: readonly ChatMessage[];
  isStreaming: boolean;
  onClose: () => void;
  onUpdateHudState: (next: StatusHudData) => void;
  onRequestRefreshHud?: () => void;
  onNotify: (msg: string) => void;
}

const QUICK_ADD_SUGGESTIONS: Array<{ key: string; value: string }> = [
  { key: 'HP', value: '100/100' },
  { key: 'Energy', value: '100%' },
  { key: 'Time', value: 'Afternoon' },
  { key: 'Gold', value: '50' },
];

export const StatusHudSheet: React.FC<StatusHudSheetProps> = ({
  open,
  characterName,
  hudState,
  messages,
  isStreaming,
  onClose,
  onUpdateHudState,
  onRequestRefreshHud,
  onNotify,
}) => {
  const [newKey, setNewKey] = useState('');
  const [newVal, setNewVal] = useState('');
  const [itemDrafts, setItemDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const latestFromMessages = useMemo(() => findLatestHudInMessages(messages), [messages]);

  if (!open) return null;

  const currentFields: StatusHudField[] =
    hudState && hudState.fields.length > 0
      ? hudState.fields
      : latestFromMessages?.fields ?? createStarterHudFields();
  const isPinned = hudState?.pinnedBar !== false;

  const commitFields = (nextFields: StatusHudField[], sourceMessageId = hudState?.sourceMessageId) => {
    onUpdateHudState({
      fields: nextFields.slice(0, STATUS_HUD_MAX_FIELDS),
      pinnedBar: isPinned,
      updatedAt: Date.now(),
      ...(sourceMessageId ? { sourceMessageId } : {}),
    });
  };

  const handleFieldChange = (index: number, patch: Partial<StatusHudField>) => {
    const next = currentFields.map((f, i) => (i === index ? { ...f, ...patch } : f));
    commitFields(next);
  };

  const handleRemoveField = (index: number) => {
    const next = currentFields.filter((_, i) => i !== index);
    commitFields(next);
  };

  const handleAddField = (kRaw = newKey, vRaw = newVal) => {
    const key = kRaw.trim().slice(0, 48);
    const value = vRaw.trim().slice(0, 400);
    if (!key || !value) return;
    if (currentFields.length >= STATUS_HUD_MAX_FIELDS) {
      onNotify(`Status HUD supports up to ${STATUS_HUD_MAX_FIELDS} fields.`);
      return;
    }
    const existingIdx = currentFields.findIndex((f) => f.key.toLowerCase() === key.toLowerCase());
    if (existingIdx >= 0) {
      const next = currentFields.map((f, i) => (i === existingIdx ? { key, value } : f));
      commitFields(next);
    } else {
      commitFields([...currentFields, { key, value }]);
    }
    if (kRaw === newKey) {
      setNewKey('');
      setNewVal('');
    }
  };

  const handlePullFromLatest = () => {
    const found = findLatestHudInMessages(messages);
    if (!found) {
      onNotify('No ```hud block found in this chat yet. Tap Refresh HUD to ask the model for one.');
      return;
    }
    commitFields(found.fields, found.messageId);
    onNotify(`Synced ${found.fields.length} HUD fields from the latest reply.`);
  };

  const handleTogglePinned = () => {
    onUpdateHudState({
      fields: currentFields,
      pinnedBar: !isPinned,
      updatedAt: Date.now(),
      ...(hudState?.sourceMessageId ? { sourceMessageId: hudState.sourceMessageId } : {}),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Interactive Status HUD"
      onClick={onClose}
    >
      <div
        data-testid="status-hud-sheet"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[88dvh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
      >
        {/* Header */}
        <div className="shrink-0 flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[var(--accent)] shrink-0" />
              <h2 className="font-display text-lg font-semibold text-[var(--text-primary)] truncate">
                Status HUD
              </h2>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              {characterName} · {currentFields.length} active field{currentFields.length === 1 ? '' : 's'} · Edits feed directly into the next turn
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Status HUD"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Action toolbar */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-2.5 bg-[var(--bg-surface-2)]/50">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="status-hud-pull-btn"
              onClick={handlePullFromLatest}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Pull Last Reply</span>
            </button>

            {onRequestRefreshHud && (
              <button
                type="button"
                data-testid="status-hud-refresh-btn"
                disabled={isStreaming}
                onClick={() => {
                  onClose();
                  onRequestRefreshHud();
                }}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--accent)] hover:border-[var(--accent)] disabled:opacity-45 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Ask AI to Update</span>
              </button>
            )}
          </div>

          <button
            type="button"
            data-testid="status-hud-pin-btn"
            onClick={handleTogglePinned}
            aria-pressed={isPinned}
            className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
              isPinned
                ? 'border-[var(--accent)]/60 bg-[var(--bg-active)]/40 text-[var(--text-primary)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
            }`}
          >
            {isPinned ? <Pin className="w-3.5 h-3.5 text-[var(--accent)]" /> : <PinOff className="w-3.5 h-3.5" />}
            <span>{isPinned ? 'Top Strip Pinned' : 'Pin Top Strip'}</span>
          </button>
        </div>

        {/* Fields */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {currentFields.map((field, idx) => {
            const meter = parseHudMeter(field.value);
            const isInv = isInventoryHudKey(field.key);
            const items = isInv ? parseInventoryList(field.value) : [];
            const draftKey = `${field.key}-${idx}`;
            const itemDraft = itemDrafts[draftKey] ?? '';

            return (
              <div
                key={draftKey}
                data-testid={`status-hud-field-${idx}`}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)]/45 p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={field.key}
                    aria-label={`Field ${idx + 1} label`}
                    onChange={(e) => handleFieldChange(idx, { key: e.target.value })}
                    className="min-w-0 flex-1 bg-transparent text-xs font-semibold text-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleRemoveField(idx)}
                    aria-label={`Remove ${field.key}`}
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-bg)] transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {meter && (
                  <div className="space-y-2">
                    <div className="h-2 w-full rounded-full bg-[var(--bg-surface-2)] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-200"
                        style={{
                          width: `${meter.pct}%`,
                          backgroundColor: meter.pct <= 25 ? 'var(--danger)' : 'var(--accent)',
                        }}
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleFieldChange(idx, { value: stepHudMeter(field.value, -10) })}
                        className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] font-mono text-[var(--text-secondary)] hover:border-[var(--accent)]"
                      >
                        -10
                      </button>
                      <button
                        type="button"
                        onClick={() => handleFieldChange(idx, { value: stepHudMeter(field.value, -5) })}
                        aria-label={`Decrease ${field.key}`}
                        className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)]"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="text"
                        value={field.value}
                        aria-label={`${field.key} value`}
                        onChange={(e) => handleFieldChange(idx, { value: e.target.value })}
                        className="min-w-0 flex-1 min-h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-center font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                      />
                      <button
                        type="button"
                        onClick={() => handleFieldChange(idx, { value: stepHudMeter(field.value, 5) })}
                        aria-label={`Increase ${field.key}`}
                        className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)]"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleFieldChange(idx, { value: stepHudMeter(field.value, 10) })}
                        className="min-h-[36px] px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] font-mono text-[var(--text-secondary)] hover:border-[var(--accent)]"
                      >
                        +10
                      </button>
                    </div>
                  </div>
                )}

                {!meter && isInv && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {items.length === 0 ? (
                        <span className="text-[11px] italic text-[var(--text-muted)]">Empty</span>
                      ) : (
                        items.map((item, itemIdx) => (
                          <span
                            key={`${item}-${itemIdx}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-primary)]"
                          >
                            <span>{item}</span>
                            <button
                              type="button"
                              aria-label={`Drop ${item}`}
                              onClick={() => {
                                const nextItems = items.filter((_, k) => k !== itemIdx);
                                handleFieldChange(idx, { value: formatInventoryList(nextItems) });
                              }}
                              className="text-[var(--text-muted)] hover:text-[var(--danger)] transition-colors"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))
                      )}
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const clean = itemDraft.trim();
                        if (!clean) return;
                        handleFieldChange(idx, { value: formatInventoryList([...items, clean]) });
                        setItemDrafts((prev) => ({ ...prev, [draftKey]: '' }));
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={itemDraft}
                        onChange={(e) => setItemDrafts((prev) => ({ ...prev, [draftKey]: e.target.value }))}
                        placeholder="Add item…"
                        className="min-w-0 flex-1 min-h-[38px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                      />
                      <button
                        type="submit"
                        disabled={!itemDraft.trim()}
                        className="min-h-[38px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-40"
                      >
                        Add
                      </button>
                    </form>
                  </div>
                )}

                {!meter && !isInv && (
                  <input
                    type="text"
                    value={field.value}
                    aria-label={`${field.key} value`}
                    onChange={(e) => handleFieldChange(idx, { value: e.target.value })}
                    className="w-full min-h-[38px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                )}
              </div>
            );
          })}

          {/* Add new stat or field */}
          {currentFields.length < STATUS_HUD_MAX_FIELDS && (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-2)]/40 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[var(--text-muted)]">
                  Add Field or Stat Bar
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {QUICK_ADD_SUGGESTIONS.filter(
                    (s) => !currentFields.some((f) => f.key.toLowerCase() === s.key.toLowerCase())
                  ).map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => handleAddField(s.key, s.value)}
                      className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] transition-colors"
                    >
                      + {s.key}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder="Stat or field (e.g. HP)"
                  className="sm:w-36 min-h-[40px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                />
                <input
                  type="text"
                  value={newVal}
                  onChange={(e) => setNewVal(e.target.value)}
                  placeholder="Value (e.g. 100/100 or Calm)"
                  className="flex-1 min-w-0 min-h-[40px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="button"
                  data-testid="status-hud-add-field-btn"
                  disabled={!newKey.trim() || !newVal.trim()}
                  onClick={() => handleAddField()}
                  className="min-h-[40px] rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-40"
                >
                  Add
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
