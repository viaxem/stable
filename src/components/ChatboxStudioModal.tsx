import React, { useEffect } from 'react';
import { MessageSquareText, X } from 'lucide-react';
import type { UserSettings } from '../types/stable';
import { getEffectiveExperienceConfig } from '../core/experiences';
import { ExperiencesSection } from './ExperiencesSection';

interface ChatboxStudioModalProps {
  settings: UserSettings;
  onPatchSettings: (patch: Partial<UserSettings>, notice?: string) => void;
  onClose: () => void;
}

export const ChatboxStudioModal: React.FC<ChatboxStudioModalProps> = ({
  settings,
  onPatchSettings,
  onClose,
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const cfg = getEffectiveExperienceConfig(settings);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Customize chatbox"
      data-stable-region="modal"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="stable-modal-panel w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3.5 border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--bg-active)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent)]">
              <MessageSquareText className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
                Customize Chatbox
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Reading column, message rhythm, surface textures, motion, avatar frames, and saved presets.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close chatbox studio"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Compact live chatbox preview */}
          <div
            aria-hidden="true"
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3 overflow-hidden"
          >
            <div className="mx-auto w-full flex flex-col" style={{ maxWidth: 'var(--exp-measure, 52rem)', gap: 'var(--exp-msg-gap, 0.75rem)' }}>
              <div
                className="stable-msg-surface border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[var(--text-secondary)]"
                style={{
                  borderRadius: 'var(--exp-radius, 12px)',
                  fontSize: `${Math.min(18, Math.max(12, settings.proseFontSize))}px`,
                  lineHeight: settings.proseLineHeight,
                }}
              >
                <span className="text-[10px] font-medium text-[var(--text-muted)] block mb-0.5">
                  Preview · {cfg.measure} · {cfg.density} · {cfg.surface}
                </span>
                “Rain tapped softly against the timber beams while the lantern swung overhead.”
              </div>
            </div>
          </div>

          <ExperiencesSection settings={settings} onPatchSettings={onPatchSettings} />
        </div>
      </div>
    </div>
  );
};
