import React from 'react';
import { SegmentedToggle } from '../SegmentedToggle';

export interface ExportCharacterModalProps {
  format: 'png' | 'json' | 'stbl';
  linkedBooksCount: number;
  overriddenKeysCount: number;
  includeOverrides: boolean;
  jsonVersion: 'v2' | 'v3';
  onIncludeOverridesChange: (next: boolean) => void;
  onJsonVersionChange: (next: 'v2' | 'v3') => void;
  onExport: (includeLorebooks: boolean) => void;
  onClose: () => void;
}

export const ExportCharacterModal: React.FC<ExportCharacterModalProps> = ({
  format,
  linkedBooksCount,
  overriddenKeysCount,
  includeOverrides,
  jsonVersion,
  onIncludeOverridesChange,
  onJsonVersionChange,
  onExport,
  onClose,
}) => (
  <div
    role="dialog"
    aria-modal="true"
    aria-label="Export character options"
    onClick={onClose}
    className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
  >
    <div
      onClick={(e) => e.stopPropagation()}
      className="stable-modal-panel w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4"
    >
      <div className="space-y-1.5">
        <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
          Export {format.toUpperCase()} Card
        </h3>
        <p className="text-xs leading-relaxed text-[var(--text-muted)]">
          {linkedBooksCount > 0
            ? `Bundle ${linkedBooksCount} linked/chat lorebook${linkedBooksCount === 1 ? '' : 's'} into the exported card, or export the character card only?`
            : 'Choose whether to include your chat-only edits in this export.'}
        </p>
      </div>
      {overriddenKeysCount > 0 && (
        <label className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-secondary)] cursor-pointer">
          <SegmentedToggle
            ariaLabel="Include chat edits"
            checked={includeOverrides}
            onChange={onIncludeOverridesChange}
          />
          <span>Include chat edits ({overriddenKeysCount})</span>
        </label>
      )}
      {format === 'json' && (
        <div className="flex items-center gap-2 text-xs">
          <span className="text-[var(--text-muted)] shrink-0">Spec:</span>
          <button
            type="button"
            onClick={() => onJsonVersionChange('v3')}
            className={`flex-1 rounded-lg border px-2.5 py-1.5 font-medium transition-colors ${
              jsonVersion === 'v3'
                ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
            }`}
          >
            CCv3 (Modern)
          </button>
          <button
            type="button"
            onClick={() => onJsonVersionChange('v2')}
            className={`flex-1 rounded-lg border px-2.5 py-1.5 font-medium transition-colors ${
              jsonVersion === 'v2'
                ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
            }`}
          >
            CCv2 (Legacy)
          </button>
        </div>
      )}
      <div className="flex flex-col gap-2">
        {linkedBooksCount > 0 && (
          <button
            type="button"
            onClick={() => onExport(true)}
            className="w-full rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            Include Lorebooks
          </button>
        )}
        <button
          type="button"
          onClick={() => onExport(false)}
          className={`w-full rounded-lg px-3.5 py-2 text-xs font-semibold ${
            linkedBooksCount > 0
              ? 'border border-[var(--border-strong)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:border-[var(--accent)] font-medium'
              : 'bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]'
          }`}
        >
          {linkedBooksCount > 0 ? 'Character Only' : `Export ${format.toUpperCase()}`}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="w-full rounded-lg px-3.5 py-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        >
          Cancel
        </button>
      </div>
    </div>
  </div>
);

export interface AskPromptModalProps {
  prompt: string;
  value: string;
  onChange: (next: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
}

export const AskPromptModal: React.FC<AskPromptModalProps> = ({
  prompt,
  value,
  onChange,
  onCancel,
  onSubmit,
}) => (
  <div
    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
    role="dialog"
    aria-modal="true"
  >
    <div className="w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 shadow-2xl space-y-3">
      <div className="text-xs font-semibold text-[var(--text-primary)]">{prompt}</div>
      <input
        type="text"
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onSubmit();
          else if (e.key === 'Escape') onCancel();
        }}
        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
      />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onSubmit}
          className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-fg)]"
        >
          Submit
        </button>
      </div>
    </div>
  </div>
);
