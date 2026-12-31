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
  switch (id) {
    case 'farrier':
      // 3-pane Studio Workbench: slim rail + live roster + stage + right inspector
      return (
        <div
          aria-hidden="true"
          className="h-14 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden flex"
        >
          <div className="w-3 bg-[var(--bg-header)] border-r border-[var(--border-subtle)] flex flex-col items-center py-1.5 gap-1">
            <span className="w-1.5 h-1.5 rounded-sm bg-[var(--accent)]" />
            <span className="w-1.5 h-1.5 rounded-sm bg-[var(--text-muted)]/40" />
            <span className="w-1.5 h-1.5 rounded-sm bg-[var(--text-muted)]/35" />
          </div>
          <div className="w-[24%] bg-[var(--bg-surface)]/80 border-r border-[var(--border-subtle)] p-1 flex flex-col gap-1">
            <span className="h-1.5 w-full rounded-sm bg-[var(--bg-active)]" />
            <span className="h-1 w-4/5 rounded-sm bg-[var(--text-muted)]/35" />
            <span className="h-1 w-3/4 rounded-sm bg-[var(--text-muted)]/30" />
            <span className="h-1 w-5/6 rounded-sm bg-[var(--text-muted)]/25" />
          </div>
          <div className="flex-1 p-1.5 flex flex-col justify-between gap-1">
            <div className="flex items-center gap-1">
              <span className="h-1.5 w-10 rounded-sm bg-[var(--text-muted)]/40" />
            </div>
            <div className="space-y-1">
              <span className="block h-1.5 w-4/5 rounded-sm bg-[var(--text-muted)]/25" />
              <span className="block h-1.5 w-3/5 rounded-sm bg-[var(--accent)]/40 ml-auto" />
            </div>
            <div className="h-2.5 w-full rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)]" />
          </div>
          <div className="w-[22%] bg-[var(--bg-surface)]/65 border-l border-[var(--border-subtle)] p-1 flex flex-col gap-1">
            <span className="h-3 w-full rounded-sm bg-[var(--accent)]/20 border border-[var(--border-subtle)]" />
            <span className="h-1 w-4/5 rounded-sm bg-[var(--text-muted)]/35" />
            <span className="h-1 w-2/3 rounded-sm bg-[var(--text-muted)]/25" />
          </div>
        </div>
      );
    case 'arena':
      // Cinema Stage: left portrait rail + spotlight prose + floating bottom dock
      return (
        <div
          aria-hidden="true"
          className="h-14 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden flex relative"
        >
          <div
            className="w-[28%] h-full border-r border-[var(--border-subtle)] flex items-end p-1.5"
            style={{
              backgroundImage:
                'linear-gradient(160deg, color-mix(in srgb, var(--accent) 28%, var(--bg-surface)), var(--bg-app))',
            }}
          >
            <span className="h-1 w-3/4 rounded-full bg-[var(--text-primary)]/50" />
          </div>
          <div className="flex-1 p-2 flex flex-col justify-between items-center">
            <div className="w-4/5 space-y-1 pt-0.5">
              <span className="block h-1.5 w-3/4 rounded-sm bg-[var(--text-muted)]/45" />
              <span className="block h-1.5 w-full rounded-sm bg-[var(--text-muted)]/25" />
              <span className="block h-1.5 w-2/3 rounded-sm bg-[var(--accent)]/40 ml-auto" />
            </div>
            <div className="h-3 w-4/5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-header)]/90 flex items-center justify-center gap-1.5 px-2">
              <span className="w-2 h-1 rounded-full bg-[var(--accent)]" />
              <span className="w-1.5 h-1 rounded-full bg-[var(--text-muted)]/45" />
              <span className="w-1.5 h-1 rounded-full bg-[var(--text-muted)]/45" />
              <span className="w-1.5 h-1 rounded-full bg-[var(--text-muted)]/45" />
            </div>
          </div>
        </div>
      );
    case 'almanac':
      // Editorial Salon: quiet masthead + book reading column + margin notes
      return (
        <div
          aria-hidden="true"
          className="h-14 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden flex flex-col"
        >
          <div className="h-3.5 px-2 border-b border-[var(--border-strong)] flex items-center justify-between">
            <span className="h-1.5 w-8 bg-[var(--text-primary)]/75" />
            <div className="flex gap-1.5">
              <span className="h-1 w-3 bg-[var(--text-muted)]/45" />
              <span className="h-1 w-3 bg-[var(--text-muted)]/45" />
              <span className="h-1 w-3 bg-[var(--accent)]/80" />
            </div>
          </div>
          <div className="flex-1 flex px-2 py-1.5 gap-2">
            <div className="flex-1 flex flex-col justify-center gap-1">
              <span className="h-1 w-full bg-[var(--text-muted)]/45" />
              <span className="h-1 w-11/12 bg-[var(--text-muted)]/35" />
              <span className="h-1 w-3/4 bg-[var(--text-muted)]/30" />
              <span className="h-1 w-10/12 bg-[var(--text-muted)]/25" />
            </div>
            <div className="w-[28%] border-l border-[var(--border-subtle)] pl-1.5 flex flex-col justify-center gap-1">
              <span className="h-1 w-full bg-[var(--accent)]/55" />
              <span className="h-1 w-4/5 bg-[var(--text-muted)]/25" />
              <span className="h-1 w-2/3 bg-[var(--text-muted)]/20" />
            </div>
          </div>
        </div>
      );
    case 'bridle':
      // Command Deck: ultra-thin command strip + maximum vertical viewport
      return (
        <div
          aria-hidden="true"
          className="h-14 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden flex flex-col"
        >
          <div className="h-2.5 px-1.5 bg-[var(--bg-header)] border-b border-[var(--border-subtle)] flex items-center justify-between">
            <span className="h-1 w-10 bg-[var(--text-muted)]/55" />
            <span className="h-1.5 w-6 rounded-sm border border-[var(--accent)]/60 bg-[var(--accent)]/15" />
          </div>
          <div className="flex-1 p-1.5 flex flex-col justify-between">
            <div className="space-y-1">
              <span className="block h-1 w-3/5 bg-[var(--text-muted)]/35" />
              <span className="block h-1 w-4/5 bg-[var(--text-muted)]/25" />
              <span className="block h-1 w-2/5 bg-[var(--accent)]/45 ml-auto" />
            </div>
            <span className="h-2 w-full rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)]" />
          </div>
        </div>
      );
    case 'double-stall':
      // Split Theater: dual side-by-side panes with drag handle
      return (
        <div
          aria-hidden="true"
          className="h-14 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden flex flex-col"
        >
          <div className="h-3 px-1.5 bg-[var(--bg-header)] border-b border-[var(--border-subtle)] flex items-center justify-center gap-1.5">
            <span className="h-1 w-4 bg-[var(--text-muted)]/45" />
            <span className="h-1 w-4 bg-[var(--accent)]/80" />
            <span className="h-1 w-4 bg-[var(--text-muted)]/45" />
          </div>
          <div className="flex-1 flex">
            <div className="w-[44%] p-1.5 grid grid-cols-2 gap-1 bg-[var(--bg-surface)]/55">
              <span className="rounded-sm bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
              <span className="rounded-sm bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
              <span className="rounded-sm bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
              <span className="rounded-sm bg-[var(--bg-active)] border border-[var(--accent)]/50" />
            </div>
            <div className="w-px bg-[var(--accent)]/70 relative flex items-center justify-center">
              <span className="w-1 h-4 rounded-full bg-[var(--accent)]" />
            </div>
            <div className="flex-1 p-1.5 flex flex-col justify-between">
              <div className="space-y-1">
                <span className="block h-1.5 w-4/5 rounded-sm bg-[var(--text-muted)]/30" />
                <span className="block h-1.5 w-3/5 rounded-sm bg-[var(--accent)]/45 ml-auto" />
              </div>
              <span className="h-2 w-full rounded-sm bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
            </div>
          </div>
        </div>
      );
    case 'stable':
    default:
      // Default top bar single view
      return (
        <div
          aria-hidden="true"
          className="h-14 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden flex flex-col"
        >
          <div className="h-3.5 px-2 bg-[var(--bg-header)] border-b border-[var(--border-subtle)] flex items-center justify-center gap-1.5">
            <span className="h-1 w-4 rounded-sm bg-[var(--accent)]" />
            <span className="h-1 w-4 rounded-sm bg-[var(--text-muted)]/40" />
            <span className="h-1 w-4 rounded-sm bg-[var(--text-muted)]/40" />
            <span className="h-1 w-4 rounded-sm bg-[var(--text-muted)]/40" />
          </div>
          <div className="flex-1 p-2 flex flex-col justify-center gap-1.5 max-w-[78%] mx-auto w-full">
            <span className="h-2 w-full rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
            <span className="h-2 w-4/5 rounded-md bg-[var(--bg-active)] border border-[var(--border-subtle)] ml-auto" />
          </div>
        </div>
      );
  }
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
    <section aria-label="Saddles" className="space-y-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
          <LayoutTemplate className="w-3.5 h-3.5 text-[var(--accent)]" />
          Saddles
        </h3>
        <span className="text-[11px] text-[var(--text-muted)]">
          {SHELL_DEFINITIONS.length} full-app shells · switches live without reload
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {SHELL_DEFINITIONS.map((shell) => {
          const selected = activeShellId === shell.id;
          return (
            <button
              key={shell.id}
              type="button"
              data-testid={`saddle-option-${shell.id}`}
              aria-pressed={selected}
              onClick={() => handleSelectShell(shell)}
              className={`stable-picker-card rounded-xl border p-2.5 text-left transition-colors flex flex-col gap-2 ${
                selected
                  ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)]'
              }`}
            >
              <ShellWireframePreview id={shell.id} />
              <div className="min-w-0 flex-1 flex flex-col justify-between gap-1">
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      {shell.label}
                    </span>
                    <span className="inline-flex items-center gap-1 shrink-0">
                      {shell.flagship && !selected && (
                        <span className="text-[10px] font-medium text-[var(--accent)]">
                          Featured
                        </span>
                      )}
                      {shell.isDefault && !selected && (
                        <span className="text-[10px] text-[var(--text-muted)]">
                          Default
                        </span>
                      )}
                      {selected && <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
                    </span>
                  </div>
                  <p className="text-[10px] font-medium text-[var(--accent)]/90 truncate">
                    {shell.tagline}
                  </p>
                  <p className="mt-0.5 text-[10px] leading-snug text-[var(--text-muted)] line-clamp-2">
                    {shell.summary}
                  </p>
                </div>
                <span className="pt-1 border-t border-[var(--border-subtle)]/60 text-[10px] text-[var(--text-muted)]/85 truncate">
                  {shell.meta}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};
