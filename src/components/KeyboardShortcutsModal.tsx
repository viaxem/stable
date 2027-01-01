import React, { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutEntry {
  keys: string[];
  label: string;
  note?: string;
}

interface ShortcutGroup {
  title: string;
  items: ShortcutEntry[];
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Global',
    items: [
      { keys: ['?'], label: 'Open Keyboard Shortcuts', note: 'Outside text inputs' },
      { keys: ['Esc'], label: 'Close active window, menu, or search' },
    ],
  },
  {
    title: 'In Chat',
    items: [
      { keys: ['Ctrl', 'F'], label: 'Find in messages', note: 'Cmd+F on macOS · scans unmounted turns too' },
      { keys: ['Enter'], label: 'Next search match', note: 'When Find bar is focused' },
      { keys: ['Shift', 'Enter'], label: 'Previous search match', note: 'When Find bar is focused' },
      { keys: ['Alt', 'Z'], label: 'Toggle Reader / Zen Mode' },
    ],
  },
  {
    title: 'Composer',
    items: [
      { keys: ['Enter'], label: 'Send message', note: 'When Send on Enter is enabled' },
      { keys: ['Shift', 'Enter'], label: 'Insert newline' },
      { keys: ['Alt', '↑'], label: 'Previous sent prompt' },
      { keys: ['Alt', '↓'], label: 'Next sent prompt' },
    ],
  },
  {
    title: 'Scratchpad & Tree',
    items: [
      { keys: ['Ctrl', 'Z'], label: 'Undo Scratchpad edit', note: 'Cmd+Z on macOS' },
      { keys: ['Ctrl', 'Scroll'], label: 'Zoom Chat Tree canvas' },
      { keys: ['Drag'], label: 'Pan Chat Tree or Scratchpad' },
    ],
  },
];

interface KeyboardShortcutsModalProps {
  onClose: () => void;
}

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({ onClose }) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      data-stable-region="modal"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[85dvh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3.5 border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--bg-active)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent)]">
              <Keyboard className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Keyboard Shortcuts
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Quick keys across chats, composer, and canvases.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} className="space-y-2">
              <h3 className="text-xs font-semibold text-[var(--text-secondary)]">
                {group.title}
              </h3>
              <div className="divide-y divide-[var(--border-subtle)] border-t border-b border-[var(--border-subtle)]">
                {group.items.map((item) => (
                  <div
                    key={`${group.title}-${item.label}`}
                    className="py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--text-primary)]">
                        {item.label}
                      </div>
                      {item.note && (
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {item.note}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.keys.map((k, idx) => (
                        <React.Fragment key={k}>
                          {idx > 0 && (
                            <span className="text-[10px] text-[var(--text-muted)]">+</span>
                          )}
                          <kbd className="inline-flex items-center justify-center min-w-[24px] px-1.5 py-0.5 rounded border border-[var(--border-strong)] bg-[var(--bg-input)] font-mono-tabular text-[10px] font-medium text-[var(--text-primary)]">
                            {k}
                          </kbd>
                        </React.Fragment>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};
