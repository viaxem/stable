import React from 'react';
import { Check, LayoutTemplate } from 'lucide-react';
import type { ShellId, UserSettings } from '../types/stable';
import {
  SHELL_DEFINITIONS,
  normalizeShellId,
  type ShellDefinition,
} from '../core/shells';

interface SaddlesSectionProps {
  settings: UserSettings;
  onPatchSettings: (patch: Partial<UserSettings>, notice?: string) => void;
}

const ShellWireframePreview: React.FC<{ id: ShellId }> = ({ id }) => {
  if (id === 'outrider') {
    return (
      <div
        aria-hidden="true"
        className="h-24 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden flex"
      >
        {/* Spine rail */}
        <div className="w-7 bg-[var(--bg-header)] border-r border-[var(--border-subtle)] flex flex-col items-center py-2 gap-1.5 shrink-0">
          <span className="w-3 h-3 rounded-md bg-[var(--accent)]" />
          <span className="w-3 h-1.5 rounded-sm bg-[var(--text-muted)]/45" />
          <span className="w-3 h-1.5 rounded-sm bg-[var(--text-muted)]/35" />
          <span className="w-3 h-1.5 rounded-sm bg-[var(--text-muted)]/30" />
          <span className="mt-auto w-3 h-1.5 rounded-sm bg-[var(--text-muted)]/25" />
        </div>
        {/* Main multi-pane studio */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Breadcrumb bar */}
          <div className="h-4 px-2 border-b border-[var(--border-subtle)] bg-[var(--bg-header)]/70 flex items-center justify-between">
            <span className="h-1.5 w-16 rounded-sm bg-[var(--text-muted)]/50" />
            <span className="h-1.5 w-8 rounded-sm bg-[var(--accent)]/60" />
          </div>
          {/* 3-pane internal split */}
          <div className="flex-1 flex min-h-0">
            <div className="w-[26%] border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 p-1.5 flex flex-col gap-1">
              <span className="h-2 w-full rounded-sm bg-[var(--bg-active)]" />
              <span className="h-1.5 w-4/5 rounded-sm bg-[var(--text-muted)]/35" />
              <span className="h-1.5 w-3/4 rounded-sm bg-[var(--text-muted)]/25" />
              <span className="h-1.5 w-5/6 rounded-sm bg-[var(--text-muted)]/20" />
            </div>
            <div className="flex-1 p-1.5 flex flex-col justify-between gap-1">
              <div className="grid grid-cols-2 gap-1 flex-1">
                <span className="rounded-sm bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
                <span className="rounded-sm bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
              </div>
              <div className="h-3 w-full rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-input)]" />
            </div>
            <div className="w-[28%] border-l border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-1.5 flex flex-col gap-1.5">
              <span className="h-7 w-full rounded-sm bg-[var(--accent)]/18 border border-[var(--accent)]/35" />
              <span className="h-1 w-4/5 rounded-sm bg-[var(--text-muted)]/40" />
              <span className="h-1 w-2/3 rounded-sm bg-[var(--text-muted)]/25" />
              <span className="mt-auto h-2.5 w-full rounded-sm bg-[var(--accent)]/70" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="h-24 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden flex flex-col"
    >
      <div className="h-5 px-3 bg-[var(--bg-header)] border-b border-[var(--border-subtle)] flex items-center justify-center gap-2.5">
        <span className="h-1.5 w-7 rounded-sm bg-[var(--accent)]" />
        <span className="h-1.5 w-6 rounded-sm bg-[var(--text-muted)]/40" />
        <span className="h-1.5 w-6 rounded-sm bg-[var(--text-muted)]/40" />
        <span className="h-1.5 w-6 rounded-sm bg-[var(--text-muted)]/40" />
      </div>
      <div className="flex-1 p-3 flex flex-col justify-center gap-2 max-w-[74%] mx-auto w-full">
        <span className="h-3 w-full rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
        <span className="h-3 w-5/6 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
        <span className="h-3 w-3/4 rounded-md bg-[var(--bg-active)] border border-[var(--border-subtle)] ml-auto" />
      </div>
    </div>
  );
};

export const SaddlesSection: React.FC<SaddlesSectionProps> = ({
  settings,
  onPatchSettings,
}) => {
  const activeShellId = normalizeShellId(settings.shellId);

  const handleSelectShell = (shell: ShellDefinition) => {
    onPatchSettings(
      { shellId: shell.id },
      `Switched to ${shell.label} (${shell.tagline})`
    );
  };

  return (
    <section aria-label="Workspace Architecture" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
          <LayoutTemplate className="w-3.5 h-3.5 text-[var(--accent)]" />
          Workspace Architecture
        </h3>
        <span className="text-[11px] text-[var(--text-muted)]">
          Switches every screen live without reloading
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {SHELL_DEFINITIONS.map((shell) => {
          const selected = activeShellId === shell.id;
          return (
            <button
              key={shell.id}
              type="button"
              data-testid={`saddle-option-${shell.id}`}
              aria-pressed={selected}
              onClick={() => handleSelectShell(shell)}
              className={`stable-picker-card rounded-xl border p-3 text-left transition-colors flex flex-col gap-2.5 ${
                selected
                  ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)]'
              }`}
            >
              <ShellWireframePreview id={shell.id} />
              <div className="min-w-0 flex-1 flex flex-col gap-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                      {shell.label}
                    </div>
                    <div className="text-[11px] font-medium text-[var(--accent)]">
                      {shell.tagline}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 shrink-0 pt-0.5 text-[11px]">
                    {selected ? (
                      <Check className="w-4 h-4 text-[var(--accent)]" />
                    ) : shell.flagship ? (
                      <span className="font-medium text-[var(--accent)]">Studio</span>
                    ) : (
                      <span className="text-[var(--text-muted)]">Default</span>
                    )}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                  {shell.summary}
                </p>
                <div className="pt-1.5 border-t border-[var(--border-subtle)]/70 flex flex-col gap-0.5 text-[10px] text-[var(--text-secondary)]">
                  {shell.highlights.map((item) => (
                    <span key={item} className="truncate">
                      · {item}
                    </span>
                  ))}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};
