import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Code2, Copy, ShieldAlert } from 'lucide-react';
import {
  SHELL_CSS_HOOKS,
  SHELL_CSS_STARTERS,
  SHELL_CSS_VARS,
} from '../core/shells';

interface ShellBlueprintPanelProps {
  customCssDisabled: boolean;
  onToggleCustomCssDisabled: (disabled: boolean) => void;
  onInsertSnippet: (snippet: string) => void;
}

export const ShellBlueprintPanel: React.FC<ShellBlueprintPanelProps> = ({
  customCssDisabled,
  onToggleCustomCssDisabled,
  onInsertSnippet,
}) => {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const handleCopy = (text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopied(text);
        setTimeout(() => setCopied((prev) => (prev === text ? null : prev)), 1400);
      });
    }
  };

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)]/70 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-primary)] hover:text-[var(--accent)] transition-colors"
        >
          <Code2 className="w-3.5 h-3.5 text-[var(--accent)]" />
          <span>Shell Blueprint &amp; CSS Hooks</span>
          {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          data-testid="toggle-custom-css-safe-reset"
          aria-pressed={customCssDisabled}
          onClick={() => onToggleCustomCssDisabled(!customCssDisabled)}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
            customCssDisabled
              ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          {customCssDisabled ? 'Custom CSS Paused (Resume)' : 'Pause Custom CSS'}
        </button>
      </div>

      {open && (
        <div className="pt-2 border-t border-[var(--border-subtle)] space-y-4 text-[11px]">
          {/* Starter Snippets */}
          <div className="space-y-1.5">
            <div className="font-medium text-[var(--text-secondary)]">Starter Recipes (click to append)</div>
            <div className="flex flex-wrap gap-1.5">
              {SHELL_CSS_STARTERS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onInsertSnippet(s.snippet)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors whitespace-nowrap"
                >
                  + {s.label}
                </button>
              ))}
            </div>
          </div>

          {/* Semantic Region Selectors */}
          <div className="space-y-1">
            <div className="font-medium text-[var(--text-secondary)]">Region Selectors</div>
            <div className="divide-y divide-[var(--border-subtle)]/60 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)]/70">
              {SHELL_CSS_HOOKS.map((h) => (
                <div key={h.selector} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <code className="font-mono text-[10px] text-[var(--accent)] break-all">
                      {h.selector}
                    </code>
                    <p className="text-[10px] text-[var(--text-muted)] truncate">{h.role}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(h.selector)}
                    aria-label={`Copy ${h.selector}`}
                    className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
                  >
                    {copied === h.selector ? (
                      <span className="text-[10px] text-[var(--accent)]">Copied</span>
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Shell Variables */}
          <div className="space-y-1">
            <div className="font-medium text-[var(--text-secondary)]">Exposed CSS Variables</div>
            <div className="divide-y divide-[var(--border-subtle)]/60 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)]/70">
              {SHELL_CSS_VARS.map((v) => (
                <div key={v.name} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <code className="font-mono text-[10px] text-[var(--text-primary)]">{v.name}</code>
                    <p className="text-[10px] text-[var(--text-muted)] truncate">{v.description}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(`var(${v.name})`)}
                    aria-label={`Copy var(${v.name})`}
                    className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
                  >
                    {copied === `var(${v.name})` ? (
                      <span className="text-[10px] text-[var(--accent)]">Copied</span>
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
