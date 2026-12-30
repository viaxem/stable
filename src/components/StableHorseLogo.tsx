import React from 'react';
import type { CustomCssPreset } from '../core/cssPresets';

interface StableHorseLogoProps {
  layoutId?: CustomCssPreset['id'] | string;
  className?: string;
}

const HORSE_SILHOUETTE =
  'M13.6 2.2 L15.5 5.1 C18.1 7.8 19.0 12.2 18.4 17.6 L17.7 21.5 L7.7 21.5 C8.6 18.5 9.8 16.0 10.7 13.3 C9.1 13.9 7.2 14.3 5.4 13.8 C4.0 13.4 3.5 11.9 4.5 10.6 L9.1 5.9 C10.0 5.1 10.8 4.8 11.5 4.7 Z';

const BAUHAUS_HEAD =
  'M13.5 2.4 L14.4 5.4 L11.4 12.8 L9.1 13.7 L4.6 13.3 L3.9 11.2 L9.4 5.8 Z';

const BAUHAUS_MANE =
  'M14.5 5.3 C17.6 7.8 18.8 12.4 18.2 17.8 L17.5 21.5 L8.3 21.5 C9.4 18.3 10.6 15.8 11.6 12.9 Z';

/**
 * Minimalist horse-head emblem whose linework/facets adapt to the active CSS Layout.
 */
export const StableHorseLogo: React.FC<StableHorseLogoProps> = ({
  layoutId = 'studio-classic',
  className = 'w-5 h-5',
}) => {
  if (layoutId === 'wireframe' || layoutId === 'ribbon-ledger') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={className}
      >
        <path
          d={HORSE_SILHOUETTE}
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinejoin="miter"
        />
        <path
          d="M11.6 5.2 L13.8 12.5 L8.2 21.2"
          stroke="var(--accent)"
          strokeWidth="1.1"
          strokeDasharray="2 1.5"
        />
        <circle cx="9.8" cy="8.2" r="0.9" fill="var(--accent)" />
      </svg>
    );
  }

  if (layoutId === 'prism-grid') {
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
        <path d={BAUHAUS_MANE} fill="var(--accent)" />
        <path d={BAUHAUS_HEAD} fill="currentColor" />
        <rect x="8.8" y="7.5" width="1.6" height="1.6" fill="var(--bg-header)" />
      </svg>
    );
  }

  if (layoutId === 'liquid-glass') {
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
        <path
          d={HORSE_SILHOUETTE}
          fill="currentColor"
          fillOpacity="0.22"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinejoin="round"
        />
        <path
          d="M13.5 3.6 L11.5 5.6 L14.5 11.8 L16.9 10.6 C16.6 7.8 15.3 5.5 13.5 3.6 Z"
          fill="var(--accent)"
          fillOpacity="0.55"
        />
        <circle cx="9.8" cy="8.2" r="0.95" fill="var(--accent)" />
      </svg>
    );
  }

  if (layoutId === 'phosphor') {
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
        <path
          d="M13.5 2.5 L15.5 5.5 L18 11 L17.5 21.5 L8 21.5 L10.5 13.5 L5.5 14 L4 11.5 L9.5 6 Z"
          fill="var(--accent)"
          fillOpacity="0.16"
          stroke="var(--accent)"
          strokeWidth="1.5"
          strokeLinejoin="miter"
        />
        <rect x="9" y="7.6" width="2.2" height="1.2" fill="var(--accent)" />
      </svg>
    );
  }

  if (layoutId === 'vellum' || layoutId === 'velvet-stage') {
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
        <path
          d={HORSE_SILHOUETTE}
          fill="currentColor"
          stroke="var(--accent)"
          strokeWidth="0.9"
          strokeLinejoin="round"
        />
        <path
          d="M14.2 7.5 C15.8 10.8 16.0 14.8 14.9 18.8"
          stroke="var(--bg-header)"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
        <circle cx="9.8" cy="8.2" r="0.9" fill="var(--bg-header)" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <path d={HORSE_SILHOUETTE} fill="currentColor" />
      <path
        d="M14.4 8.0 C15.9 11.1 16.0 14.7 14.8 18.6"
        stroke="var(--accent)"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
      <circle cx="9.8" cy="8.2" r="0.95" fill="var(--bg-header)" />
    </svg>
  );
};
