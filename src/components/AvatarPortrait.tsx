import React, { useEffect, useState } from 'react';
import type { AvatarBorderStyle, AvatarFitMode, AvatarShape } from '../types/sable';
import { useResolvedAssetUrl } from '../services/assetStore';

const POLYGON_POINTS: Record<'diamond' | 'hexagon' | 'octagon', string> = {
  diamond: '50,2 98,50 50,98 2,50',
  hexagon: '25,4 75,4 99,50 75,96 25,96 1,50',
  octagon: '30,2 70,2 98,30 98,70 70,98 30,98 2,70 2,30',
};

export function isPolygonAvatarShape(
  shape: AvatarShape = 'rounded'
): shape is 'diamond' | 'hexagon' | 'octagon' {
  return shape === 'diamond' || shape === 'hexagon' || shape === 'octagon';
}

export function getAvatarShapeClass(shape: AvatarShape = 'square'): string {
  switch (shape) {
    case 'circle':
      return 'rounded-full';
    case 'diamond':
      return '[clip-path:polygon(50%_2%,98%_50%,50%_98%,2%_50%)]';
    case 'hexagon':
      return '[clip-path:polygon(25%_4%,75%_4%,99%_50%,75%_96%,25%_96%,1%_50%)]';
    case 'octagon':
      return '[clip-path:polygon(30%_2%,70%_2%,98%_30%,98%_70%,70%_98%,30%_98%,2%_70%,2%_30%)]';
    case 'none':
      return 'hidden';
    case 'rectangle':
    case 'arch':
    case 'squircle':
    case 'square':
    case 'rounded':
    default:
      return '';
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

export function getAvatarBorderStroke(borderStyle: AvatarBorderStyle = 'subtle'): {
  cssBorderClass: string;
  strokeColor: string;
  strokeWidth: number;
} {
  switch (borderStyle) {
    case 'none':
      return { cssBorderClass: '', strokeColor: 'transparent', strokeWidth: 0 };
    case 'accent':
      return {
        cssBorderClass: 'border-[1.5px] border-[var(--accent)]/80',
        strokeColor: 'var(--accent)',
        strokeWidth: 3.5,
      };
    case 'bold':
      return {
        cssBorderClass: 'border-2 border-[var(--border-strong)]',
        strokeColor: 'var(--border-strong)',
        strokeWidth: 5,
      };
    case 'subtle':
    default:
      return {
        cssBorderClass: 'border border-[var(--ring-avatar)]',
        strokeColor: 'var(--ring-avatar)',
        strokeWidth: 2.5,
      };
  }
}

/**
 * Strips legacy ring utilities from clipped polygon wrappers so clip-path
 * never slices half a box-shadow off polygonal avatars; SVG handles the frame instead.
 */
function stripClippedRingClasses(cls: string): string {
  if (!cls) return '';
  return cls
    .replace(/\b(?:hover:|focus:|focus-visible:)?ring(?:-[^\s]+)?/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

interface AvatarPortraitProps {
  src?: string;
  name: string;
  shape?: AvatarShape;
  cornerRadius?: number;
  fitMode?: AvatarFitMode;
  borderStyle?: AvatarBorderStyle;
  className?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  scale?: number;
  fallbackIcon?: React.ReactNode;
  forbidExternalMedia?: boolean;
}

export const AvatarPortrait: React.FC<AvatarPortraitProps> = ({
  src,
  name,
  shape = 'square',
  cornerRadius,
  fitMode = 'fill',
  borderStyle = 'subtle',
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
  const isPolygon = isPolygonAvatarShape(shape);
  const useInlineScale = clampedScale !== 100;
  const baseDims = getAvatarBaseDimensions(shape, size);
  const scaledWidth = Math.round((baseDims.width * clampedScale) / 100);
  const scaledHeight = Math.round((baseDims.height * clampedScale) / 100);
  const borderSpec = getAvatarBorderStroke(borderStyle);
  const cleanClassName = isPolygon ? stripClippedRingClasses(className) : className;

  const radiusValue =
    !isPolygon && shape !== 'circle'
      ? typeof cornerRadius === 'number' && Number.isFinite(cornerRadius)
        ? `${Math.max(0, Math.min(50, Math.round(cornerRadius)))}%`
        : 'var(--avatar-corner-radius, 20%)'
      : undefined;

  const fixedScaledStyle: React.CSSProperties | undefined =
    useInlineScale || radiusValue !== undefined
      ? {
          ...(useInlineScale
            ? {
                width: `${scaledWidth}px`,
                height: `${scaledHeight}px`,
                maxWidth: 'min(100%, 240px)',
              }
            : {}),
          ...(radiusValue !== undefined ? { borderRadius: radiusValue } : {}),
        }
      : undefined;
  const boxClass = useInlineScale ? '' : getAvatarBoxClass(shape, size);

  // Fallback initials / icon container keeps subtle surface so text remains legible
  if (!resolvedSrc || failed || blocked) {
    if (isPolygon) {
      return (
        <div
          style={fixedScaledStyle}
          className={`relative shrink-0 inline-flex items-center justify-center ${boxClass} ${cleanClassName}`}
          aria-hidden="true"
        >
          <div
            className={`w-full h-full flex items-center justify-center bg-[var(--bg-surface-2)] text-[var(--accent)] font-display font-medium select-none ${textSize} ${shapeClass}`}
          >
            {fallbackIcon ?? initials}
          </div>
          {borderSpec.strokeWidth > 0 && (
            <svg
              aria-hidden="true"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 w-full h-full overflow-visible"
            >
              <polygon
                points={POLYGON_POINTS[shape]}
                fill="none"
                stroke={borderSpec.strokeColor}
                strokeWidth={borderSpec.strokeWidth}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </div>
      );
    }

    return (
      <div
        style={fixedScaledStyle}
        className={`flex items-center justify-center bg-[var(--bg-surface-2)] text-[var(--accent)] font-display font-medium select-none shrink-0 ${borderSpec.cssBorderClass} ${boxClass} ${textSize} ${shapeClass} ${cleanClassName}`}
        aria-hidden="true"
      >
        {fallbackIcon ?? initials}
      </div>
    );
  }

  // Polygon shapes (diamond / hexagon / octagon): transparent backdrop + unclipped SVG facet border
  if (isPolygon) {
    return (
      <div
        style={fixedScaledStyle}
        className={`relative shrink-0 inline-flex items-center justify-center bg-transparent ${boxClass} ${cleanClassName}`}
      >
        <div className={`w-full h-full overflow-hidden bg-transparent ${shapeClass}`}>
          <img
            src={resolvedSrc}
            alt={name}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className={`stable-avatar-img w-full h-full ${
              fitMode === 'fit' ? 'object-contain object-center' : 'object-cover object-top'
            }`}
          />
        </div>
        {borderSpec.strokeWidth > 0 && (
          <svg
            aria-hidden="true"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 w-full h-full overflow-visible"
          >
            <polygon
              points={POLYGON_POINTS[shape]}
              fill="none"
              stroke={borderSpec.strokeColor}
              strokeWidth={borderSpec.strokeWidth}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </div>
    );
  }

  // Frameable non-circular shapes in 'fit' mode hug the natural image ratio with zero grey bars
  const isNaturalFitFrame =
    fitMode === 'fit' &&
    (shape === 'square' ||
      shape === 'rounded' ||
      shape === 'squircle' ||
      shape === 'rectangle' ||
      shape === 'arch');

  if (isNaturalFitFrame) {
    const maxW = Math.min(240, Math.round(scaledWidth * 1.35));
    const maxH = Math.min(280, Math.round(scaledHeight * 1.15));
    const fitStyle: React.CSSProperties = {
      maxWidth: `min(100%, ${maxW}px)`,
      maxHeight: `${maxH}px`,
      ...(radiusValue !== undefined ? { borderRadius: radiusValue } : {}),
    };
    return (
      <div
        style={fitStyle}
        className={`inline-flex overflow-hidden bg-transparent shrink-0 ${borderSpec.cssBorderClass} ${shapeClass} ${cleanClassName}`}
      >
        <img
          src={resolvedSrc}
          alt={name}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          style={fitStyle}
          className="stable-avatar-img block w-auto h-auto max-w-full object-contain"
        />
      </div>
    );
  }

  // Circle in 'fit' mode or any non-polygon shape in 'fill' mode: transparent frame + crisp CSS border
  return (
    <div
      style={fixedScaledStyle}
      className={`overflow-hidden bg-transparent flex items-center justify-center shrink-0 ${borderSpec.cssBorderClass} ${boxClass} ${shapeClass} ${cleanClassName}`}
    >
      <img
        src={resolvedSrc}
        alt={name}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`stable-avatar-img w-full h-full ${
          fitMode === 'fit' ? 'object-contain object-center' : 'object-cover object-top'
        }`}
      />
    </div>
  );
};

interface StackedRoomAvatarsProps {
  members: Array<{ id: string; name: string; avatar?: string }>;
  shape?: AvatarShape;
  cornerRadius?: number;
  fitMode?: AvatarFitMode;
  borderStyle?: AvatarBorderStyle;
  size?: 'xs' | 'sm';
  forbidExternalMedia?: boolean;
}

export const StackedRoomAvatars: React.FC<StackedRoomAvatarsProps> = ({
  members,
  shape = 'square',
  cornerRadius,
  fitMode = 'fill',
  borderStyle = 'subtle',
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
            cornerRadius={cornerRadius}
            fitMode={fitMode}
            borderStyle={borderStyle}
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
