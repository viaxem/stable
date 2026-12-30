import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface PortalMenuProps {
  open: boolean;
  anchorEl?: HTMLElement | null;
  anchorPoint?: { x: number; y: number } | null;
  align?: 'start' | 'end';
  gap?: number;
  widthHint?: number;
  ariaLabel: string;
  role?: 'menu' | 'dialog';
  className?: string;
  onClose: () => void;
  children: React.ReactNode;
}

const VIEWPORT_MARGIN = 10;

/**
 * Portals dropdown / skewer / gesture menus to `document.body` so ancestor
 * `contain`, `transform`, `content-visibility`, `backdrop-filter`, or `overflow`
 * rules inside any CSS layout preset never clip or misalign floating menus.
 */
export const PortalMenu: React.FC<PortalMenuProps> = ({
  open,
  anchorEl,
  anchorPoint,
  align = 'end',
  gap = 6,
  widthHint = 224,
  ariaLabel,
  role = 'menu',
  className = '',
  onClose,
  children,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number; ready: boolean }>({
    left: -9999,
    top: -9999,
    ready: false,
  });

  useLayoutEffect(() => {
    if (!open || typeof window === 'undefined') {
      setCoords({ left: -9999, top: -9999, ready: false });
      return;
    }

    const compute = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const menuRect = menuRef.current?.getBoundingClientRect();
      const mw = menuRect?.width || widthHint;
      const mh = menuRect?.height || 180;

      let left = VIEWPORT_MARGIN;
      let top = VIEWPORT_MARGIN;

      if (anchorPoint) {
        left = anchorPoint.x;
        top = anchorPoint.y + gap;
        if (left + mw > vw - VIEWPORT_MARGIN) {
          left = Math.max(VIEWPORT_MARGIN, vw - mw - VIEWPORT_MARGIN);
        }
        if (top + mh > vh - VIEWPORT_MARGIN) {
          const flippedTop = anchorPoint.y - mh - gap;
          top = flippedTop >= VIEWPORT_MARGIN ? flippedTop : Math.max(VIEWPORT_MARGIN, vh - mh - VIEWPORT_MARGIN);
        }
      } else if (anchorEl) {
        const r = anchorEl.getBoundingClientRect();
        left = align === 'end' ? r.right - mw : r.left;
        left = Math.min(Math.max(VIEWPORT_MARGIN, left), Math.max(VIEWPORT_MARGIN, vw - mw - VIEWPORT_MARGIN));

        const belowTop = r.bottom + gap;
        if (belowTop + mh <= vh - VIEWPORT_MARGIN) {
          top = belowTop;
        } else {
          const aboveTop = r.top - mh - gap;
          top = aboveTop >= VIEWPORT_MARGIN ? aboveTop : Math.max(VIEWPORT_MARGIN, vh - mh - VIEWPORT_MARGIN);
        }
      }

      setCoords({ left: Math.round(left), top: Math.round(top), ready: true });
    };

    compute();
    const raf = requestAnimationFrame(compute);
    window.addEventListener('resize', compute, { passive: true });
    window.addEventListener('scroll', compute, { passive: true, capture: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', compute);
      window.removeEventListener('scroll', compute, { capture: true });
    };
  }, [open, anchorEl, anchorPoint, align, gap, widthHint]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (anchorEl?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, anchorEl, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={menuRef}
      role={role}
      aria-label={ariaLabel}
      style={{
        left: `${coords.left}px`,
        top: `${coords.top}px`,
        visibility: coords.ready ? 'visible' : 'hidden',
      }}
      onClick={(e) => e.stopPropagation()}
      className={`stable-portal-menu fixed z-[90] max-h-[min(78dvh,560px)] overflow-y-auto overscroll-contain rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl ${className}`}
    >
      {children}
    </div>,
    document.body
  );
};
