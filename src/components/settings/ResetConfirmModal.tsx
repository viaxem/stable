import React from 'react';

interface ResetConfirmModalProps {
  mode: 'settings' | 'factory';
  onCancel: () => void;
  onConfirm: () => void;
}

export const ResetConfirmModal: React.FC<ResetConfirmModalProps> = ({
  mode,
  onCancel,
  onConfirm,
}) => (
  <div
    role="dialog"
    aria-modal="true"
    aria-label="Confirm reset"
    onClick={onCancel}
    className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
  >
    <div
      onClick={(e) => e.stopPropagation()}
      className="stable-modal-panel w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4"
    >
      <div className="space-y-1.5">
        <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
          You sure?
        </h3>
        <p className="text-xs leading-relaxed text-[var(--text-muted)]">
          {mode === 'settings'
            ? 'This will reset only the Settings tab (theme, fonts, formatting colors, and custom CSS) back to defaults. Your characters, chats, lorebooks, and model profiles stay untouched.'
            : 'This will factory reset the entire app—wiping all characters, chats, lorebooks, personas, presets, saved keys, and settings back to starter defaults. This cannot be undone.'}
        </p>
      </div>
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          No
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold hover:opacity-90 ${
            mode === 'settings'
              ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
              : 'bg-[var(--danger)] text-white'
          }`}
        >
          {mode === 'settings' ? 'Yes, Reset Settings' : 'Yes, Factory Reset'}
        </button>
      </div>
    </div>
  </div>
);
