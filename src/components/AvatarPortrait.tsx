import React, { useEffect, useState } from 'react';
import type { AvatarShape } from '../types/sable';
import { useResolvedAssetUrl } from '../services/assetStore';

export function getAvatarShapeClass(shape: AvatarShape = 'rounded'): string {
  switch (shape) {
    case 'circle':
      return 'rounded-full';
    case 'squircle':
      return 'rounded-[28%]';
    case 'rectangle':
      return 'rounded-lg';
    case 'arch':
      return 'rounded-t-full rounded-b-lg';
    case 'square':
      return 'rounded-none';
    case 'diamond':
      return '[clip-path:polygon(50%_2%,98%_50%,50%_98%,2%_50%)]';
    case 'hexagon':
      return '[clip-path:polygon(25%_4%,75%_4%,99%_50%,75%_96%,25%_96%,1%_50%)]';
    case 'octagon':
      return '[clip-path:polygon(30%_2%,70%_2%,98%_30%,98%_70%,70%_98%,30%_98%,2%_70%,2%_30%)]';
    case 'none':
      return 'hidden';
    case 'rounded':
    default:
      return 'rounded-xl';
  }
}

export function getAvatarBoxClass(
  shape: AvatarShape = 'rounded',
  size: 'xs' | 'sm' | 'md' | 'lg' = 'md'
): string {
  if (shape === 'rectangle' || shape === 'arch') {
    switch (size) {
      case 'xs':
        return 'w-6 h-8';
      case 'sm':
        return 'w-7 h-9';
      case 'lg':
        return 'w-14 h-[74px]';
      case 'md':
      default:
        return 'w-9 h-12';
    }
  }
  switch (size) {
    case 'xs':
      return 'w-6 h-6';
    case 'sm':
      return 'w-8 h-8';
    case 'lg':
      return 'w-16 h-16';
    case 'md':
    default:
      return 'w-10 h-10';
  }
}

export function getAvatarBaseDimensions(
  shape: AvatarShape = 'rounded',
  size: 'xs' | 'sm' | 'md' | 'lg' = 'md'
): { width: number; height: number } {
  if (shape === 'rectangle' || shape === 'arch') {
    switch (size) {
      case 'xs':
        return { width: 22, height: 29 };
      case 'sm':
        return { width: 28, height: 36 };
      case 'lg':
        return { width: 56, height: 74 };
      case 'md':
      default:
        return { width: 36, height: 48 };
    }
  }
  switch (size) {
    case 'xs':
      return { width: 24, height: 24 };
    case 'sm':
      return { width: 32, height: 32 };
    case 'lg':
      return { width: 64, height: 64 };
    case 'md':
    default:
      return { width: 40, height: 40 };
  }
}

export function normalizeAvatarScaleValue(scale: number | undefined): number {
  const n = Number(scale);
  if (!Number.isFinite(n)) return 100;
  if (n <= 0) return 0;
  return Math.max(10, Math.min(500, Math.round(n / 5) * 5));
}

interface AvatarPortraitProps {
  src?: string;
  name: string;
  shape?: AvatarShape;
  className?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  scale?: number;
  fallbackIcon?: React.ReactNode;
  forbidExternalMedia?: boolean;
}

export const AvatarPortrait: React.FC<AvatarPortraitProps> = ({
  src,
  name,
  shape = 'rounded',
  className = '',
  size = 'md',
  scale = 100,
  fallbackIcon,
  forbidExternalMedia = false,
}) => {
  const resolvedSrc = useResolvedAssetUrl(src);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [resolvedSrc]);

  const clampedScale = normalizeAvatarScaleValue(scale);
  if (shape === 'none' || clampedScale === 0) {
    return null;
  }

  const isExternal = Boolean(resolvedSrc && /^(?:https?:)?\/\//i.test(resolvedSrc.trim()));
  const blocked = forbidExternalMedia && isExternal;

  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'S';

  const textSize =
    clampedScale < 60
      ? 'text-[8px]'
      : size === 'xs'
        ? 'text-[10px]'
        : size === 'sm'
          ? 'text-xs'
          : size === 'lg'
            ? 'text-lg'
            : 'text-sm';

  const shapeClass = getAvatarShapeClass(shape);
  const useInlineScale = clampedScale !== 100;
  const baseDims = getAvatarBaseDimensions(shape, size);
  const scaledStyle: React.CSSProperties | undefined = useInlineScale
    ? {
        width: `${Math.round((baseDims.width * clampedScale) / 100)}px`,
        height: `${Math.round((baseDims.height * clampedScale) / 100)}px`,
        maxWidth: 'min(100%, 240px)',
      }
    : undefined;
  const boxClass = useInlineScale ? '' : getAvatarBoxClass(shape, size);

  if (!resolvedSrc || failed || blocked) {
    return (
      <div
        style={scaledStyle}
        className={`flex items-center justify-center bg-[var(--bg-surface-2)] text-[var(--accent)] border border-[var(--border-subtle)] font-display font-medium select-none shrink-0 ${boxClass} ${textSize} ${shapeClass} ${className}`}
        aria-hidden="true"
      >
        {fallbackIcon ?? initials}
      </div>
    );
  }

  const isPolygonShape =
    shape === 'diamond' || shape === 'hexagon' || shape === 'octagon';

  return (
    <div
      style={scaledStyle}
      className={`overflow-hidden bg-[var(--bg-surface-2)] flex items-center justify-center shrink-0 ${boxClass} ${shapeClass} ${isPolygonShape ? 'p-[6%]' : ''} ${className}`}
    >
      <img
        src={resolvedSrc}
        alt={name}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="stable-avatar-img w-full h-full object-contain object-center"
      />
    </div>
  );
};

interface StackedRoomAvatarsProps {
  members: Array<{ id: string; name: string; avatar?: string }>;
  shape?: AvatarShape;
  size?: 'xs' | 'sm';
  forbidExternalMedia?: boolean;
}

export const StackedRoomAvatars: React.FC<StackedRoomAvatarsProps> = ({
  members,
  shape = 'rounded',
  size = 'sm',
  forbidExternalMedia = false,
}) => {
  if (shape === 'none' || members.length === 0) return null;
  const visible = members.slice(0, 3);
  const extraCount = members.length - visible.length;

  return (
    <div className="inline-flex items-center shrink-0 pr-0.5" aria-hidden="true">
      {visible.map((m, idx) => (
        <div
          key={m.id}
          className={`${idx > 0 ? '-ml-2.5' : ''} relative`}
          style={{ zIndex: visible.length - idx }}
        >
          <AvatarPortrait
            src={m.avatar}
            name={m.name}
            shape={shape}
            size={size}
            forbidExternalMedia={forbidExternalMedia}
            className="ring-2 ring-[var(--bg-surface)] shadow-sm"
          />
        </div>
      ))}
      {extraCount > 0 && (
        <span className="-ml-1.5 relative z-0 inline-flex items-center justify-center rounded-full bg-[var(--bg-surface-2)] border border-[var(--border-strong)] px-1 h-5 text-[9px] font-mono-tabular font-semibold text-[var(--text-secondary)]">
          +{extraCount}
        </span>
      )}
    </div>
  );
};
