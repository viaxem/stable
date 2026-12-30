import React, { useEffect, useRef, useState } from 'react';

export interface UltraZenNavTab {
  id: string;
  label: string;
  icon: React.ReactNode;
}

interface UltraZenBlobNavProps {
  tabs: UltraZenNavTab[];
  activeTab: string;
  onSelectTab: (tabId: string) => void;
  onStepTab: (delta: -1 | 1) => void;
}

const SWIPE_THRESHOLD_PX = 26;
const Y_STORAGE_KEY = 'stable_ultra_zen_blob_y_v1';
const DEFAULT_TOP_RATIO = 0.72;
const MIN_TOP_PX = 84;
const BOTTOM_MARGIN_PX = 96;

function clampTopPx(rawPx: number, vh: number): number {
  const maxPx = Math.max(MIN_TOP_PX, vh - BOTTOM_MARGIN_PX);
  return Math.round(Math.min(maxPx, Math.max(MIN_TOP_PX, rawPx)));
}

function loadInitialTopRatio(): number {
  try {
    const raw = localStorage.getItem(Y_STORAGE_KEY);
    if (!raw) return DEFAULT_TOP_RATIO;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0.08 && n <= 0.92) return n;
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_TOP_RATIO;
}

export const UltraZenBlobNav: React.FC<UltraZenBlobNavProps> = ({
  tabs,
  activeTab,
  onSelectTab,
  onStepTab,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [nudgeX, setNudgeX] = useState(0);
  const [draggingY, setDraggingY] = useState(false);
  const [topPx, setTopPx] = useState<number>(() => {
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    return clampTopPx(vh * loadInitialTopRatio(), vh);
  });

  const rootRef = useRef<HTMLDivElement | null>(null);
  const dropletPointerRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    swiped: boolean;
  } | null>(null);
  const bodyDragRef = useRef<{
    id: number;
    startY: number;
    originTop: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const onResize = () => {
      setTopPx((prev) => clampTopPx(prev, window.innerHeight));
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  // Larger detached left droplet: tap toggles satellite icon blobs; swipe left -> +1 (next right screen), swipe right -> -1 (prev left screen)
  const handleDropletPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dropletPointerRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      swiped: false,
    };
  };

  const handleDropletPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const state = dropletPointerRef.current;
    if (!state || state.id !== e.pointerId) return;
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;
    setNudgeX(Math.max(-14, Math.min(12, dx * 0.28)));
    if (
      !state.swiped &&
      Math.abs(dx) >= SWIPE_THRESHOLD_PX &&
      Math.abs(dx) > Math.abs(dy) * 1.15
    ) {
      state.swiped = true;
      setMenuOpen(false);
      // Fixed direction: swiping left advances forward to the right screen (+1); swiping right steps back to the left screen (-1)
      onStepTab(dx < 0 ? 1 : -1);
    }
  };

  const handleDropletPointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    const state = dropletPointerRef.current;
    dropletPointerRef.current = null;
    setNudgeX(0);
    if (!state || state.id !== e.pointerId) return;
    if (!state.swiped) {
      const dx = Math.abs(e.clientX - state.startX);
      const dy = Math.abs(e.clientY - state.startY);
      if (dx < 12 && dy < 12) {
        setMenuOpen((open) => !open);
      }
    }
  };

  // Right-anchored gloopy body: vertical drag handle along the right screen edge
  const handleBodyPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDraggingY(true);
    bodyDragRef.current = {
      id: e.pointerId,
      startY: e.clientY,
      originTop: topPx,
      moved: false,
    };
  };

  const handleBodyPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = bodyDragRef.current;
    if (!state || state.id !== e.pointerId) return;
    const dy = e.clientY - state.startY;
    if (Math.abs(dy) > 3) state.moved = true;
    const next = clampTopPx(state.originTop + dy, window.innerHeight);
    setTopPx(next);
  };

  const handleBodyPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = bodyDragRef.current;
    bodyDragRef.current = null;
    setDraggingY(false);
    if (!state || state.id !== e.pointerId) return;
    const finalTop = clampTopPx(state.originTop + (e.clientY - state.startY), window.innerHeight);
    setTopPx(finalTop);
    try {
      const ratio = Math.min(0.92, Math.max(0.08, finalTop / Math.max(1, window.innerHeight)));
      localStorage.setItem(Y_STORAGE_KEY, ratio.toFixed(4));
    } catch {
      // Ignore storage errors
    }
  };

  const activeLabel = tabs.find((t) => t.id === activeTab)?.label ?? 'Navigate';
  // Fan satellite icon blobs in a clean semicircle surrounding the left droplet
  const count = Math.max(1, tabs.length);
  const spreadDeg = count <= 4 ? 150 : 185;
  const radiusPx = count <= 4 ? 74 : count <= 5 ? 82 : 88;
  // Center angle faces slightly left-up/straight-left depending on vertical position
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const nearTop = topPx < vh * 0.28;
  const nearBottom = topPx > vh * 0.72;
  const centerAngleDeg = nearTop ? 155 : nearBottom ? 205 : 180;

  return (
    <div
      ref={rootRef}
      data-no-tab-swipe="true"
      style={{ top: `${topPx}px` }}
      className="fixed right-0 z-40 -translate-y-1/2 select-none"
    >
      {/* Individual orbiting satellite icon blobs surrounding the detached droplet */}
      {menuOpen && (
        <nav
          aria-label="Ultra Zen Navigation"
          className="pointer-events-none absolute right-[58px] top-1/2 h-0 w-0"
        >
          {tabs.map((tab, idx) => {
            const active = tab.id === activeTab;
            const t = count === 1 ? 0.5 : idx / (count - 1);
            const deg = centerAngleDeg - spreadDeg / 2 + t * spreadDeg;
            const rad = (deg * Math.PI) / 180;
            const ox = Math.round(Math.cos(rad) * radiusPx);
            const oy = Math.round(Math.sin(rad) * radiusPx);
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                aria-label={tab.label}
                title={tab.label}
                onClick={() => {
                  onSelectTab(tab.id);
                  setMenuOpen(false);
                }}
                style={{
                  transform: `translate(calc(-50% + ${ox}px), calc(-50% + ${oy}px))`,
                  transitionDelay: `${idx * 24}ms`,
                }}
                className={`stable-zen-satellite pointer-events-auto absolute left-0 top-0 flex h-11 w-11 items-center justify-center rounded-full shadow-[0_8px_22px_rgba(0,0,0,0.38)] backdrop-blur-md border transition-transform duration-150 ease-out hover:scale-110 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer ${
                  active
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)] border-white/40 ring-2 ring-[var(--accent)]/45'
                    : 'bg-[var(--bg-surface)]/92 text-[var(--text-primary)] border-[var(--border-strong)] hover:border-[var(--accent)]'
                }`}
              >
                <span className="shrink-0">{tab.icon}</span>
                <span className="sr-only">{tab.label}</span>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-4 left-1/2 -translate-x-1/2 whitespace-nowrap text-[9px] font-semibold tracking-tight text-[var(--text-primary)] drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]"
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Right-to-left dripping gloopy silhouette: 90° CCW relative to original */}
      <div className="relative flex h-[96px] w-[96px] items-center justify-end overflow-visible">
        <svg
          viewBox="0 0 96 96"
          className="pointer-events-none absolute right-0 top-0 h-[96px] w-[96px] drop-shadow-[0_8px_20px_rgba(0,0,0,0.42)] overflow-visible"
          aria-hidden="true"
        >
          {/* Right-edge anchored body tapering leftward into a pinch neck */}
          <path
            d="M96 10 C86 12 79 26 70 35 C63 42 56 43 52 48 C56 53 63 54 70 61 C79 70 86 84 96 86 Z"
            fill="var(--accent)"
            opacity="0.96"
          />
          <path
            d="M91 22 C85 26 81 33 76 38"
            stroke="#ffffff"
            strokeWidth="2.4"
            strokeLinecap="round"
            opacity="0.24"
            fill="none"
          />
          {/* Subtle vertical grip ticks on the right body */}
          <circle cx="86" cy="40" r="1.7" fill="var(--accent-fg)" opacity="0.62" />
          <circle cx="86" cy="48" r="1.7" fill="var(--accent-fg)" opacity="0.82" />
          <circle cx="86" cy="56" r="1.7" fill="var(--accent-fg)" opacity="0.62" />

          {/* Tiny pinched satellite tether dot between body and big droplet */}
          <circle
            cx={47 + nudgeX * 0.35}
            cy="48"
            r="2.4"
            fill="var(--accent)"
            opacity="0.82"
          />

          {/* Larger detached left circular droplet (tap/swipe target) */}
          <g
            style={{
              transform: nudgeX ? `translate3d(${nudgeX}px, 0, 0)` : undefined,
            }}
            className="transition-transform duration-150 ease-out"
          >
            <circle
              cx="26"
              cy="48"
              r="18"
              fill="var(--accent)"
              className="transition-transform duration-150 ease-out"
            />
            <ellipse
              cx="20.5"
              cy="40.5"
              rx="4.6"
              ry="2.6"
              transform="rotate(-28 20.5 40.5)"
              fill="#ffffff"
              opacity="0.34"
            />
            {/* Three clean minimal menu dots / close X indicator */}
            {menuOpen ? (
              <path
                d="M21.5 43.5 L30.5 52.5 M30.5 43.5 L21.5 52.5"
                stroke="var(--accent-fg)"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            ) : (
              <>
                <circle cx="20.5" cy="48" r="2" fill="var(--accent-fg)" opacity="0.88" />
                <circle cx="26" cy="48" r="2" fill="var(--accent-fg)" opacity="0.88" />
                <circle cx="31.5" cy="48" r="2" fill="var(--accent-fg)" opacity="0.88" />
              </>
            )}
          </g>
        </svg>

        {/* Hitbox 1: Right-edge body vertical drag handle */}
        <div
          role="slider"
          aria-label="Drag vertically to reposition navigation blob"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round((topPx / Math.max(1, vh)) * 100)}
          tabIndex={0}
          title="Drag up or down to move"
          onPointerDown={handleBodyPointerDown}
          onPointerMove={handleBodyPointerMove}
          onPointerUp={handleBodyPointerEnd}
          onPointerCancel={handleBodyPointerEnd}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const delta = e.key === 'ArrowUp' ? -24 : 24;
              setTopPx((prev) => {
                const next = clampTopPx(prev + delta, window.innerHeight);
                try {
                  localStorage.setItem(
                    Y_STORAGE_KEY,
                    (next / Math.max(1, window.innerHeight)).toFixed(4)
                  );
                } catch {
                  // Ignore storage errors
                }
                return next;
              });
            }
          }}
          style={{ touchAction: 'none' }}
          className={`absolute right-0 top-[10px] h-[76px] w-[44px] rounded-l-full focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
            draggingY ? 'cursor-grabbing' : 'cursor-ns-resize'
          }`}
        />

        {/* Hitbox 2: Larger detached left droplet tap/swipe button */}
        <button
          type="button"
          data-testid="ultra-zen-droplet"
          aria-label={`Navigation menu (${activeLabel}). Tap for screen icons, swipe left for next screen or right for previous screen.`}
          aria-expanded={menuOpen}
          title="Tap for screens · swipe left/right to switch"
          onPointerDown={handleDropletPointerDown}
          onPointerMove={handleDropletPointerMove}
          onPointerUp={handleDropletPointerEnd}
          onPointerCancel={handleDropletPointerEnd}
          style={{ touchAction: 'none' }}
          className="absolute left-[2px] top-[24px] h-[48px] w-[48px] rounded-full bg-transparent border-0 p-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        />
      </div>
    </div>
  );
};
