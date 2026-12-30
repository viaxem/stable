import React, { useEffect, useState } from 'react';
import { ExternalLink, ImageOff, RefreshCw, ShieldOff } from 'lucide-react';
import { isVideoMediaUrl, sanitizeLinkUrl, sanitizeMediaUrl } from '../core/safeHtml';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export interface SafeMediaProps {
  rawUrl: string;
  alt?: string;
  href?: string;
  forceVideo?: boolean;
  forbidExternalMedia?: boolean;
  onImageClick?: (src: string, alt: string) => void;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Renders sanitized image/video media for both chat messages and Creator's Notes.
 * Respects `forbidExternalMedia`, hides referrer headers, and displays a clean
 * offline/error fallback card with Retry when a remote host cannot be reached.
 */
export const SafeMedia: React.FC<SafeMediaProps> = ({
  rawUrl,
  alt = '',
  href,
  forceVideo = false,
  forbidExternalMedia = false,
  onImageClick,
  className = '',
  style,
}) => {
  const isOnline = useOnlineStatus();
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    setLoadFailed(false);
    setRetryNonce(0);
  }, [rawUrl, forbidExternalMedia]);

  const sanitized = sanitizeMediaUrl(rawUrl);
  if (!sanitized) return null;

  const safeHref = href ? sanitizeLinkUrl(href) : null;

  if (forbidExternalMedia && sanitized.isExternal) {
    return (
      <span
        data-testid="blocked-external-media"
        className="my-1.5 flex w-fit max-w-full items-center gap-1.5 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 py-1.5 text-[11px] italic text-[var(--text-muted)]"
      >
        <ShieldOff className="w-3.5 h-3.5 shrink-0 opacity-75" />
        <span>External media blocked{alt ? ` (${alt})` : ''}</span>
      </span>
    );
  }

  const isVideo = forceVideo || isVideoMediaUrl(sanitized.safeUrl);

  if (loadFailed) {
    return (
      <span
        data-testid="offline-media-fallback"
        className="my-1.5 flex w-fit flex-wrap items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-3 py-2 text-xs text-[var(--text-secondary)] max-w-full"
      >
        <ImageOff className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        <span className="min-w-0 truncate">
          {isVideo
            ? isOnline
              ? 'Video could not be loaded'
              : 'Video unavailable offline'
            : isOnline
              ? 'Image could not be loaded'
              : 'Image unavailable offline'}
          {alt ? ` — ${alt}` : ''}
        </span>
        <button
          type="button"
          onClick={() => {
            setLoadFailed(false);
            setRetryNonce((n) => n + 1);
          }}
          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
        >
          <RefreshCw className="w-3 h-3" />
          Retry
        </button>
        {safeHref && (
          <a
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] text-[var(--accent)] hover:underline"
          >
            <ExternalLink className="w-3 h-3" />
            Open
          </a>
        )}
      </span>
    );
  }

  if (isVideo) {
    return (
      <video
        key={`vid-${retryNonce}`}
        src={sanitized.safeUrl}
        controls
        loop
        muted
        playsInline
        onError={() => setLoadFailed(true)}
        style={style}
        className={`my-1.5 block max-w-full max-h-72 rounded-lg border border-[var(--border-subtle)] bg-black/30 ${className}`}
      />
    );
  }

  const imgEl = (
    <img
      key={`img-${retryNonce}`}
      src={sanitized.safeUrl}
      alt={alt || 'Embedded media'}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setLoadFailed(true)}
      onClick={(e) => {
        if (!onImageClick) return;
        e.preventDefault();
        e.stopPropagation();
        onImageClick(sanitized.safeUrl, alt || 'Embedded media');
      }}
      style={style}
      className={`my-1.5 block max-w-full max-h-72 rounded-lg border border-[var(--border-subtle)] object-contain ${
        onImageClick ? 'cursor-zoom-in hover:border-[var(--accent)] transition-colors' : ''
      } ${className}`}
    />
  );

  if (safeHref) {
    return (
      <span className="my-1 inline-flex flex-col items-start gap-1 max-w-full">
        {imgEl}
        <a
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-[11px] text-[var(--accent)] hover:underline"
        >
          <ExternalLink className="w-3 h-3" />
          <span>{alt || 'Open linked image'}</span>
        </a>
      </span>
    );
  }

  return imgEl;
};
