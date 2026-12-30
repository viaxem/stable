import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, X } from 'lucide-react';
import { estimateTokensCalibrated as estimateTokens } from '../core/tokenEstimator';
import { SimpleMarkdownPreview } from './RichTextEditorModal';
import { useResolvedAssetUrl } from '../services/assetStore';
import { sanitizeMediaUrl } from '../core/safeHtml';

interface TagChipEditorProps {
  tags: string[];
  suggestions: string[];
  placeholder?: string;
  inputId?: string;
  onChange: (next: string[]) => void;
}

export const TagChipEditor: React.FC<TagChipEditorProps> = ({
  tags,
  suggestions,
  placeholder = 'Type tag and press Enter...',
  inputId,
  onChange,
}) => {
  const [input, setInput] = useState('');

  const addTags = (raw: string) => {
    const incoming = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (incoming.length === 0) return;
    const seen = new Set(tags.map((t) => t.toLowerCase()));
    const next = [...tags];
    for (const tag of incoming) {
      const k = tag.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        next.push(tag);
      }
    }
    onChange(next);
  };

  const removeTag = (index: number) => {
    onChange(tags.filter((_, i) => i !== index));
  };

  const filteredSuggestions = suggestions
    .filter((s) => !tags.some((t) => t.toLowerCase() === s.toLowerCase()))
    .filter((s) => !input.trim() || s.toLowerCase().includes(input.trim().toLowerCase()))
    .slice(0, 8);

  return (
    <div className="space-y-2">
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2 focus-within:border-[var(--accent)] transition-colors">
        <div className="flex flex-wrap items-center gap-1.5">
          {tags.map((tag, idx) => (
            <span
              key={`${tag}-${idx}`}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[11px] text-[var(--text-primary)]"
            >
              <span>{tag}</span>
              <button
                type="button"
                aria-label={`Remove tag ${tag}`}
                onClick={() => removeTag(idx)}
                className="text-[var(--text-muted)] hover:text-[var(--danger)]"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          <input
            id={inputId}
            type="text"
            value={input}
            placeholder={tags.length === 0 ? placeholder : 'Add tag...'}
            onChange={(e) => {
              const val = e.target.value;
              if (val.includes(',')) {
                addTags(val);
                setInput('');
              } else {
                setInput(val);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addTags(input);
                setInput('');
              } else if (e.key === 'Backspace' && !input && tags.length > 0) {
                removeTag(tags.length - 1);
              }
            }}
            onBlur={() => {
              if (input.trim()) {
                addTags(input);
                setInput('');
              }
            }}
            className="flex-1 min-w-[120px] bg-transparent py-0.5 px-1 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
          />
        </div>
      </div>

      {filteredSuggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] text-[var(--text-muted)] mr-1">Suggestions:</span>
          {filteredSuggestions.map((sug) => (
            <button
              key={sug}
              type="button"
              onClick={() => {
                addTags(sug);
                setInput('');
              }}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)] hover:border-[var(--accent)]/60 hover:text-[var(--text-primary)] transition-colors"
            >
              + {sug}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

interface ScrollableFieldCardProps {
  label: string;
  value: string;
  placeholder: string;
  testId?: string;
  minHeightClass?: string;
  maxHeightClass?: string;
  monospace?: boolean;
  forbidExternalMedia?: boolean;
  onImageClick?: (src: string, alt: string) => void;
  onOpen: () => void;
  actionSlot?: React.ReactNode;
}

/**
 * Displays rich markdown/monospace content in a scrollable box so users can
 * read/scroll long fields without opening the modal; clicking the box (without
 * selecting/dragging text) or pressing the expand button opens the full editor.
 */
export const ScrollableFieldCard: React.FC<ScrollableFieldCardProps> = ({
  label,
  value,
  placeholder,
  testId,
  minHeightClass = 'min-h-[110px]',
  maxHeightClass = 'max-h-[180px]',
  monospace = false,
  forbidExternalMedia = false,
  onImageClick,
  onOpen,
  actionSlot,
}) => {
  const tok = estimateTokens(value);
  const pointerDownPos = useRef<{ x: number; y: number } | null>(null);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    pointerDownPos.current = { x: e.clientX, y: e.clientY };
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    // Ignore clicks originating from the expand button itself (it calls onOpen directly)
    if ((e.target as HTMLElement).closest('button[data-expand-trigger="true"]')) {
      return;
    }
    const sel = window.getSelection();
    if (sel && sel.toString().length > 0) {
      return;
    }
    if (pointerDownPos.current) {
      const dx = Math.abs(e.clientX - pointerDownPos.current.x);
      const dy = Math.abs(e.clientY - pointerDownPos.current.y);
      if (dx > 6 || dy > 6) {
        return;
      }
    }
    onOpen();
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-[var(--text-secondary)]">{label}</span>
        <div className="flex items-center gap-2">
          <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
            {tok} tok
          </span>
          {actionSlot}
        </div>
      </div>

      <div
        data-testid={testId}
        role="group"
        aria-label={label}
        onPointerDown={handlePointerDown}
        onClick={handleClick}
        className={`relative rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--accent)]/60 transition-colors group cursor-text ${minHeightClass}`}
      >
        <div
          className={`w-full overflow-y-auto p-3 pr-9 ${minHeightClass} ${maxHeightClass} ${
            monospace ? 'font-mono text-xs whitespace-pre-wrap break-words text-[var(--text-secondary)]' : ''
          }`}
        >
          {monospace ? (
            value.trim() ? (
              value
            ) : (
              <p className="text-xs italic font-sans text-[var(--text-muted)]">{placeholder}</p>
            )
          ) : (
            <SimpleMarkdownPreview
              content={value}
              emptyText={placeholder}
              forbidExternalMedia={forbidExternalMedia}
              onImageClick={onImageClick}
            />
          )}
        </div>

        <button
          type="button"
          data-expand-trigger="true"
          onClick={onOpen}
          aria-label={`Edit ${label}`}
          title="Open full editor"
          className="absolute top-2 right-2 p-1.5 rounded-md border border-transparent text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-surface-2)] hover:border-[var(--border-subtle)] transition-colors"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

export const ImageLightboxModal: React.FC<{
  src: string;
  alt: string;
  forbidExternalMedia?: boolean;
  onClose: () => void;
}> = ({ src, alt, forbidExternalMedia = false, onClose }) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const resolvedSrc = useResolvedAssetUrl(src);
  const sanitized = resolvedSrc ? sanitizeMediaUrl(resolvedSrc) : null;
  const blocked = Boolean(sanitized && forbidExternalMedia && sanitized.isExternal);
  const unsafe = Boolean(resolvedSrc && !sanitized);
  const safeUrl = sanitized && !blocked ? sanitized.safeUrl : '';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={alt || 'Expanded image preview'}
      data-testid="image-lightbox-modal"
      onClick={onClose}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 sm:p-8"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close image preview"
        className="absolute top-4 right-4 p-2 rounded-full border border-white/20 bg-black/60 text-white hover:bg-black/80 transition-colors"
      >
        <X className="w-5 h-5" />
      </button>
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-w-4xl max-h-[88dvh] flex flex-col items-center gap-2"
      >
        {blocked || unsafe ? (
          <div className="rounded-2xl border border-white/15 bg-[var(--bg-surface)] px-6 py-5 text-center space-y-1.5 shadow-2xl max-w-md">
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              {unsafe ? 'Unsupported image URL' : 'External image blocked'}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              {unsafe
                ? 'This image link uses an unsupported or unsafe format.'
                : 'Forbid external media is enabled in Settings, so remote images cannot load.'}
            </p>
          </div>
        ) : safeUrl ? (
          <img
            src={safeUrl}
            alt={alt}
            referrerPolicy="no-referrer"
            className="max-w-full max-h-[80dvh] rounded-2xl border border-white/15 shadow-2xl object-contain"
          />
        ) : null}
        {alt && !blocked && !unsafe && safeUrl && (
          <span className="text-xs text-white/80 font-medium truncate max-w-full px-2">
            {alt}
          </span>
        )}
      </div>
    </div>
  );
};
