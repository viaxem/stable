import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Image as ImageIcon, Sparkles, X } from 'lucide-react';
import type { CharacterCard } from '../types/sable';
import {
  VN_BACKDROPS,
  VN_MOODS,
  resolveBackdropStyle,
  resolveMoodSprite,
} from '../core/vnExpressions';
import { useResolvedAssetUrl } from '../services/assetStore';
import { BetaLabel } from './BetaLabel';

interface VnStageBarProps {
  character: CharacterCard | null | undefined;
  activeMood: string;
  expanded: boolean;
  backdropOverride?: string;
  dimPercent: number;
  spriteScalePercent: number;
  autoMood: boolean;
  forbidExternalMedia?: boolean;
  onToggleExpanded: () => void;
  onCloseStage: () => void;
  onSelectMood: (mood: string) => void;
  onSelectBackdrop: (backdrop: string) => void;
  onToggleAutoMood: () => void;
}

const StageSpriteImg: React.FC<{
  src: string;
  alt: string;
  scalePercent: number;
  moodKey: string;
}> = ({ src, alt, scalePercent, moodKey }) => {
  const resolved = useResolvedAssetUrl(src);
  const [failed, setFailed] = useState(false);

  if (!resolved || failed) {
    return (
      <div
        className="flex h-28 w-28 items-center justify-center rounded-2xl border border-white/15 bg-black/35 text-3xl font-semibold text-white/85 shadow-lg backdrop-blur-sm transition-transform duration-300"
        style={{ transform: `scale(${Math.max(0.6, Math.min(1.4, scalePercent / 100))})` }}
      >
        {alt.trim().slice(0, 1).toUpperCase() || '?'}
      </div>
    );
  }

  return (
    <img
      key={`${moodKey}:${resolved}`}
      src={resolved}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="max-h-full max-w-[78%] object-contain object-bottom drop-shadow-[0_12px_24px_rgba(0,0,0,0.55)] transition-all duration-300 ease-out"
      style={{ transform: `scale(${Math.max(0.6, Math.min(1.4, scalePercent / 100))})` }}
    />
  );
};

const StageBackdropLayer: React.FC<{
  backdrop?: string;
  dimPercent: number;
  forbidExternalMedia?: boolean;
}> = ({ backdrop, dimPercent, forbidExternalMedia = false }) => {
  const resolvedSpec = useMemo(
    () => resolveBackdropStyle(backdrop, { forbidExternalMedia }),
    [backdrop, forbidExternalMedia]
  );
  const resolvedImg = useResolvedAssetUrl(resolvedSpec.imageUrl);
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: resolvedSpec.background ?? VN_BACKDROPS[0].cssBackground }}
      />
      {resolvedImg && !imgFailed && (
        <img
          src={resolvedImg}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-500"
        />
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: `linear-gradient(180deg, rgba(0,0,0,${Math.max(0.15, dimPercent / 100)}) 0%, rgba(0,0,0,${Math.min(0.85, dimPercent / 100 + 0.3)}) 100%)`,
        }}
      />
    </>
  );
};

export const VnStageBar: React.FC<VnStageBarProps> = ({
  character,
  activeMood,
  expanded,
  backdropOverride,
  dimPercent,
  spriteScalePercent,
  autoMood,
  forbidExternalMedia = false,
  onToggleExpanded,
  onCloseStage,
  onSelectMood,
  onSelectBackdrop,
  onToggleAutoMood,
}) => {
  const [showControls, setShowControls] = useState(false);

  const moodList = useMemo(() => {
    const customKeys = Object.keys(character?.expressions ?? {}).filter(Boolean);
    const seen = new Set(VN_MOODS.map((m) => m.id));
    const extras = customKeys
      .filter((k) => !seen.has(k.toLowerCase() as typeof VN_MOODS[number]['id']))
      .map((k) => ({ id: k, label: k.charAt(0).toUpperCase() + k.slice(1), accent: 'var(--accent)' }));
    return [...VN_MOODS, ...extras];
  }, [character?.expressions]);

  const activeMoodMeta = moodList.find((m) => m.id.toLowerCase() === activeMood.toLowerCase()) ?? VN_MOODS[0];
  const spriteSrc = resolveMoodSprite(character?.expressions, activeMood, character?.avatar);
  const effectiveBackdrop = backdropOverride || character?.stageBackdrop || 'dusk';

  if (!character) return null;

  return (
    <section
      aria-label="Visual Novel Stage"
      className="relative shrink-0 overflow-hidden border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]"
    >
      {/* Compact control strip (always accessible, respects mobile sticky cap) */}
      <div className="relative z-10 flex min-h-[38px] items-center justify-between gap-2 px-3 py-1">
        <button
          type="button"
          onClick={onToggleExpanded}
          className="flex min-w-0 items-center gap-2 text-left text-xs font-medium text-[var(--text-primary)] hover:text-[var(--accent)] transition-colors"
        >
          {expanded ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0" />}
          <span className="truncate">{character.name}</span>
          <span className="text-[11px] font-normal text-[var(--text-secondary)]">
            · {activeMoodMeta.label}
          </span>
          <BetaLabel title="Visual Novel Stage & Expressions (beta)" />
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setShowControls((v) => !v)}
            title="Switch mood or backdrop"
            className="flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)] transition-colors"
          >
            <ImageIcon className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Stage</span>
          </button>
          <button
            type="button"
            onClick={onToggleAutoMood}
            title={autoMood ? 'Auto mood detection is on' : 'Auto mood detection is off'}
            className={`flex h-7 items-center gap-1 rounded-md px-2 text-[11px] transition-colors ${
              autoMood
                ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{autoMood ? 'Auto' : 'Manual'}</span>
          </button>
          <button
            type="button"
            onClick={onCloseStage}
            title="Hide Visual Novel Stage"
            aria-label="Hide Visual Novel Stage"
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)] transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Collapsible sprite & atmospheric backdrop viewport */}
      {expanded && (
        <div className="relative h-36 sm:h-48 w-full overflow-hidden border-t border-[var(--border-subtle)]/60">
          <StageBackdropLayer
            backdrop={effectiveBackdrop}
            dimPercent={dimPercent}
            forbidExternalMedia={forbidExternalMedia}
          />

          <div className="relative z-10 flex h-full items-end justify-center px-4 pt-2">
            {spriteSrc ? (
              <StageSpriteImg
                src={spriteSrc}
                alt={character.name}
                scalePercent={spriteScalePercent}
                moodKey={activeMood}
              />
            ) : (
              <div className="mb-3 flex h-24 w-24 items-center justify-center rounded-2xl border border-white/15 bg-black/40 text-3xl font-semibold text-white/85">
                {character.name.slice(0, 1).toUpperCase()}
              </div>
            )}
          </div>

          <div className="pointer-events-none absolute bottom-2 left-3 z-20 flex items-baseline gap-2">
            <span className="text-xs font-medium text-white drop-shadow">{character.name}</span>
            <span
              className="text-[11px] font-medium drop-shadow"
              style={{ color: activeMoodMeta.accent }}
            >
              {activeMoodMeta.label}
            </span>
          </div>
        </div>
      )}

      {/* Quick manual mood & backdrop picker drawer */}
      {showControls && (
        <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 py-2.5 space-y-2">
          <div>
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Expression
            </div>
            <div className="flex flex-wrap gap-1">
              {moodList.map((m) => {
                const active = m.id.toLowerCase() === activeMood.toLowerCase();
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onSelectMood(m.id)}
                    className={`rounded-md px-2.5 py-1 text-[11px] transition-colors ${
                      active
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)] font-medium'
                        : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Backdrop
            </div>
            <div className="flex flex-wrap gap-1">
              {VN_BACKDROPS.map((b) => {
                const active = effectiveBackdrop.toLowerCase() === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => onSelectBackdrop(b.id)}
                    className={`rounded-md px-2.5 py-1 text-[11px] transition-colors ${
                      active
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)] font-medium'
                        : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {b.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
