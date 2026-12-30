import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Command,
  MessageSquare,
  Search,
  Sliders,
  Sparkles,
  User,
  Users,
} from 'lucide-react';

export interface PaletteAction {
  id: string;
  group: 'Characters' | 'Chats' | 'Messages' | 'Personas' | 'Presets' | 'Lorebooks' | 'Actions';
  label: string;
  hint?: string;
  onSelect: () => void;
}

export interface PaletteSearchThread {
  threadId: string;
  title: string;
  messages: Array<{ id: string; text: string; speaker: string }>;
}

interface CommandPaletteProps {
  open: boolean;
  actions: PaletteAction[];
  searchThreads?: PaletteSearchThread[];
  onJumpToMessage?: (threadId: string, msgId: string) => void;
  onClose: () => void;
}

const GROUP_ICON: Record<PaletteAction['group'], React.FC<{ className?: string }>> = {
  Characters: Users,
  Chats: MessageSquare,
  Messages: MessageSquare,
  Personas: User,
  Presets: Sliders,
  Lorebooks: BookOpen,
  Actions: Sparkles,
};

function fuzzyMatch(query: string, text: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const target = text.toLowerCase();
  if (target.includes(q)) return 100 - target.indexOf(q);
  let qi = 0;
  let score = 0;
  for (let i = 0; i < target.length && qi < q.length; i++) {
    if (target[i] === q[qi]) {
      score += 1;
      qi += 1;
    }
  }
  return qi === q.length ? score : 0;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  actions,
  searchThreads,
  onJumpToMessage,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIdx(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(t);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim();
    const scored = actions
      .map((a) => ({
        action: a,
        score: fuzzyMatch(q, `${a.group} ${a.label} ${a.hint ?? ''}`),
      }))
      .filter((item) => item.score > 0);
    if (q) {
      scored.sort((a, b) => b.score - a.score);
    }
    const base = scored.slice(0, 32).map((item) => item.action);
    if (q.length >= 2 && searchThreads && searchThreads.length > 0 && onJumpToMessage) {
      const needle = q.toLowerCase();
      const hits: PaletteAction[] = [];
      for (const th of searchThreads) {
        if (hits.length >= 12) break;
        for (let i = th.messages.length - 1; i >= 0; i--) {
          if (hits.length >= 12) break;
          const m = th.messages[i];
          const idx = m.text.toLowerCase().indexOf(needle);
          if (idx === -1) continue;
          const start = Math.max(0, idx - 26);
          const end = Math.min(m.text.length, idx + needle.length + 52);
          const snippet = `${start > 0 ? '…' : ''}${m.text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < m.text.length ? '…' : ''}`;
          hits.push({
            id: `msg-${th.threadId}-${m.id}`,
            group: 'Messages',
            label: `${m.speaker}: ${snippet}`,
            hint: th.title,
            onSelect: () => onJumpToMessage(th.threadId, m.id),
          });
        }
      }
      return [...base, ...hits];
    }
    return base;
  }, [actions, query, searchThreads, onJumpToMessage]);

  useEffect(() => {
    if (activeIdx >= filtered.length) setActiveIdx(0);
  }, [filtered.length, activeIdx]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault();
      const target = filtered[activeIdx];
      onClose();
      target.onSelect();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 pt-[12vh] px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        className="stable-modal-panel w-full max-w-lg rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            placeholder="Jump to character, chat, preset, lorebook, or action..."
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--text-muted)]">
            <Command className="w-2.5 h-2.5" />K
          </kbd>
        </div>
        <div className="max-h-[55vh] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
              No matches for “{query}”.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = GROUP_ICON[item.group];
              const active = idx === activeIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    onClose();
                    item.onSelect();
                  }}
                  className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                    active
                      ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />
                  <span className="flex-1 min-w-0 truncate font-medium">{item.label}</span>
                  <span className="shrink-0 text-[10px] text-[var(--text-muted)]">
                    {item.hint || item.group}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
