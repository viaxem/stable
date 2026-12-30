import React, { useEffect } from 'react';
import { AlertTriangle, Check, Sparkles, X } from 'lucide-react';
import {
  getMediaPresetConfig,
  getOptimizationTierConfig,
  type LibraryCompactionReport,
} from '../core/mediaPresets';
import { formatByteSize } from '../services/assetStore';
import type { OptimizationTier } from '../types/sable';

interface UltraConfirmModalProps {
  mode: 'tier';
  tier: OptimizationTier;
  onConfirm: () => void;
  onCancel: () => void;
}

interface CompactionConfirmModalProps {
  mode: 'compact';
  report: LibraryCompactionReport;
  onConfirm: () => void;
  onCancel: () => void;
}

export type OptimizationConfirmModalProps = UltraConfirmModalProps | CompactionConfirmModalProps;

export const OptimizationConfirmModal: React.FC<OptimizationConfirmModalProps> = (props) => {
  const { onConfirm, onCancel } = props;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onCancel]);

  if (props.mode === 'tier') {
    const cfg = getOptimizationTierConfig(props.tier);
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="opt-confirm-title"
        onClick={onCancel}
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="stable-modal-panel w-full max-w-md rounded-2xl border border-amber-500/40 bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
        >
          <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400 shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2
                  id="opt-confirm-title"
                  className="font-display text-base font-semibold text-[var(--text-primary)]"
                >
                  Enable {cfg.label} Optimization?
                </h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Review gains and portability trade-offs before switching.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onCancel}
              aria-label="Cancel"
              className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 space-y-3.5 text-xs bg-[var(--bg-app)]">
            <div className="rounded-xl border border-emerald-500/25 bg-[var(--bg-surface)] p-3 space-y-1.5">
              <div className="text-[11px] font-semibold text-emerald-400 uppercase tracking-wider">
                What You Gain
              </div>
              <ul className="space-y-1 text-[var(--text-secondary)]">
                {cfg.gains.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-amber-500/30 bg-[var(--bg-surface)] p-3 space-y-1.5">
              <div className="text-[11px] font-semibold text-amber-400 uppercase tracking-wider">
                Trade-Offs &amp; Portability
              </div>
              <ul className="space-y-1 text-[var(--text-secondary)]">
                {cfg.tradeoffs.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              Keep Current
            </button>
            <button
              type="button"
              data-testid="confirm-ultra-tier-btn"
              onClick={onConfirm}
              className="rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-amber-400 transition-colors"
            >
              Enable {cfg.label} Mode
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { report } = props;
  const preset = getMediaPresetConfig(report.mediaPreset);
  const isLossy = !preset.preserve;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="compact-confirm-title"
      onClick={onCancel}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="stable-modal-panel w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[var(--bg-active)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent)] shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="compact-confirm-title"
                className="font-display text-base font-semibold text-[var(--text-primary)]"
              >
                Compact Existing Library?
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Dry-run preview using {preset.label}.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs bg-[var(--bg-app)]">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
              <div className="text-[10px] text-[var(--text-muted)]">Estimated Savings</div>
              <div className="font-mono-tabular text-sm font-semibold text-emerald-400 mt-0.5">
                ~{formatByteSize(report.estimatedSavedBytes)}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
              <div className="text-[10px] text-[var(--text-muted)]">Estimated After</div>
              <div className="font-mono-tabular text-sm font-semibold text-[var(--text-primary)] mt-0.5">
                ~{formatByteSize(report.estimatedAfterBytes)}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-1.5 text-[var(--text-secondary)]">
            <div className="flex justify-between">
              <span>Inline Base64 items to convert</span>
              <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                {report.inlineItemsToMigrate}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Portraits likely to re-encode</span>
              <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                {report.avatarsLikelyAffected} / {report.avatarCount}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Unused media blobs to remove</span>
              <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                {report.unusedAssetsToClean}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Metadata deflate savings (est.)</span>
              <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                ~{formatByteSize(report.estimatedMetadataSavedBytes)}
              </span>
            </div>
          </div>

          {isLossy && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>
                Re-encoding portraits to <strong>{preset.shortLabel}</strong> ({preset.maxDim} px WebP)
                cannot be undone. Export a backup first if you want to keep originals.
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="confirm-compact-library-btn"
            onClick={onConfirm}
            className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
          >
            Compact Now
          </button>
        </div>
      </div>
    </div>
  );
};
