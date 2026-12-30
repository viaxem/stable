import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Image as ImageIcon, X } from 'lucide-react';
import type { CharacterCard } from '../types/sable';
import { getCharacterDisplayTitle } from '../core/characters';
import { collectCardImages, type CardGalleryEntry as GalleryEntry } from '../core/media';
import { useResolvedAssetUrl } from '../services/assetStore';

const GalleryTile: React.FC<{
  entry: GalleryEntry;
  onOpen: (resolvedUrl: string) => void;
}> = ({ entry, onOpen }) => {
  const resolved = useResolvedAssetUrl(entry.src);
  const [failed, setFailed] = useState(false);

  if (!resolved || failed) {
    return (
      <div className="aspect-square rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] flex flex-col items-center justify-center p-2 text-center text-[10px] text-[var(--text-muted)]">
        <ImageIcon className="w-5 h-5 mb-1 opacity-40" />
        <span className="truncate w-full">{entry.label}</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpen(resolved)}
      className="stable-gallery-card group relative aspect-square rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] overflow-hidden text-left hover:border-[var(--accent)]/70 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
    >
      <img
        src={resolved}
        alt={entry.label}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="stable-avatar-img w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
      />
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent p-2">
        <div className="text-[11px] font-medium text-white truncate">{entry.label}</div>
        <div className="text-[9px] text-white/70 truncate">{entry.source}</div>
      </div>
    </button>
  );
};

interface CardGalleryModalProps {
  character: CharacterCard;
  forbidExternalMedia?: boolean;
  onClose: () => void;
}

export const CardGalleryModal: React.FC<CardGalleryModalProps> = ({
  character,
  forbidExternalMedia = false,
  onClose,
}) => {
  const displayTitle = getCharacterDisplayTitle(character);
  const entries = useMemo(
    () => collectCardImages(character, forbidExternalMedia),
    [character, forbidExternalMedia]
  );
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [activeUrl, setActiveUrl] = useState<string>('');

  const activeEntry = activeIndex !== null ? entries[activeIndex] : null;
  const resolvedActive = useResolvedAssetUrl(activeEntry?.src);
  const lightboxSrc = resolvedActive || activeUrl;

  const step = (delta: number) => {
    if (activeIndex === null || entries.length === 0) return;
    setActiveUrl('');
    setActiveIndex((activeIndex + delta + entries.length) % entries.length);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${displayTitle} image gallery`}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="stable-modal-panel w-full max-w-4xl max-h-[88dvh] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <ImageIcon className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)] truncate">
              {displayTitle} — Gallery
            </h2>
            <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--accent)] border border-[var(--accent)]/40 rounded px-1.5 py-0.5 shrink-0">
              beta
            </span>
            <span className="font-mono-tabular text-xs text-[var(--text-muted)] shrink-0">
              {entries.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close gallery"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {entries.length === 0 ? (
            <div className="py-12 text-center space-y-1">
              <ImageIcon className="w-8 h-8 mx-auto text-[var(--text-muted)] opacity-45" />
              <p className="text-sm text-[var(--text-secondary)]">No images found in this card yet.</p>
              <p className="text-xs text-[var(--text-muted)]">
                Add an avatar, card assets, or inline markdown/HTML images in greetings or notes.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {entries.map((entry, idx) => (
                <GalleryTile
                  key={entry.id}
                  entry={entry}
                  onOpen={(resolved) => {
                    setActiveUrl(resolved);
                    setActiveIndex(idx);
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {activeEntry && lightboxSrc && (
        <div
          className="fixed inset-0 z-[60] bg-black/92 flex flex-col items-center justify-center p-4"
          onClick={(e) => {
            e.stopPropagation();
            setActiveIndex(null);
          }}
        >
          <div className="w-full max-w-4xl flex items-center justify-between gap-2 pb-3 text-white">
            <div className="min-w-0">
              <div className="text-sm font-medium truncate">{activeEntry.label}</div>
              <div className="text-[11px] text-white/60">
                {activeEntry.source} · {(activeIndex ?? 0) + 1} / {entries.length}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={lightboxSrc}
                download={`${displayTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${(activeIndex ?? 0) + 1}.png`}
                target={/^(?:https?:)?\/\//i.test(lightboxSrc) ? '_blank' : undefined}
                rel={/^(?:https?:)?\/\//i.test(lightboxSrc) ? 'noopener noreferrer' : undefined}
                referrerPolicy="no-referrer"
                onClick={(e) => e.stopPropagation()}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white"
                aria-label="Download image"
              >
                <Download className="w-4 h-4" />
              </a>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveIndex(null);
                }}
                aria-label="Close lightbox"
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            className="relative flex items-center justify-center w-full max-w-4xl flex-1 min-h-0"
            onClick={(e) => e.stopPropagation()}
          >
            {entries.length > 1 && (
              <button
                type="button"
                onClick={() => step(-1)}
                aria-label="Previous image"
                className="absolute left-2 p-2 rounded-full bg-black/60 hover:bg-black/85 text-white border border-white/15"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            <img
              src={lightboxSrc}
              alt={activeEntry.label}
              referrerPolicy="no-referrer"
              className="stable-avatar-img max-h-[75dvh] max-w-full object-contain rounded-xl"
            />
            {entries.length > 1 && (
              <button
                type="button"
                onClick={() => step(1)}
                aria-label="Next image"
                className="absolute right-2 p-2 rounded-full bg-black/60 hover:bg-black/85 text-white border border-white/15"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
