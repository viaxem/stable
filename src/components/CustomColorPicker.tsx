import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus, RotateCcw, X } from 'lucide-react';
import { BetaLabel } from './BetaLabel';

interface HsvColor {
  h: number; // 0..360
  s: number; // 0..100
  v: number; // 0..100
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function normalizePickerHex(raw: string): string | null {
  const s = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[0]}${s[0]}${s[1]}${s[1]}${s[2]}${s[2]}`.toLowerCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(s)) {
    return `#${s}`.toLowerCase();
  }
  return null;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = normalizePickerHex(hex) ?? '#808080';
  return {
    r: parseInt(clean.slice(1, 3), 16),
    g: parseInt(clean.slice(3, 5), 16),
    b: parseInt(clean.slice(5, 7), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (c: number) => clamp(Math.round(c), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbToHsv(r: number, g: number, b: number): HsvColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : (d / max) * 100;
  const v = max * 100;
  return { h, s, v };
}

function hsvToRgb(h: number, s: number, v: number): { r: number; g: number; b: number } {
  const sn = clamp(s, 0, 100) / 100;
  const vn = clamp(v, 0, 100) / 100;
  const c = vn * sn;
  const hh = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  const m = vn - c;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hh < 1) [r1, g1, b1] = [c, x, 0];
  else if (hh < 2) [r1, g1, b1] = [x, c, 0];
  else if (hh < 3) [r1, g1, b1] = [0, c, x];
  else if (hh < 4) [r1, g1, b1] = [0, x, c];
  else if (hh < 5) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const conv = (ch: number) => {
    const s = ch / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * conv(r) + 0.7152 * conv(g) + 0.0722 * conv(b);
}

export function getContrastRatio(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexA);
  const lb = relativeLuminance(hexB);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

const QUICK_PALETTE = [
  '#d97a5c',
  '#f59e0b',
  '#eab308',
  '#22c55e',
  '#14b8a6',
  '#06b6d4',
  '#3b82f6',
  '#6366f1',
  '#a855f7',
  '#ec4899',
  '#f43f5e',
  '#e5e7eb',
];

export interface CustomColorPickerProps {
  value: string;
  label?: string;
  compareBgHex?: string;
  defaultColor?: string;
  savedSwatches?: string[];
  onChange: (hex: string) => void;
  onSaveSwatch?: (hex: string) => void;
  onRemoveSwatch?: (hex: string) => void;
  onReset?: () => void;
  onClose?: () => void;
  compact?: boolean;
}

/**
 * Cross-browser touch-safe HSV color picker (zero native <input type="color"> quirks).
 * Supports pointer capture dragging on phones & desktop, hex entry, RGB readout,
 * contrast check, saved swatches, and 1-tap reset.
 */
export const CustomColorPicker: React.FC<CustomColorPickerProps> = ({
  value,
  label,
  compareBgHex,
  defaultColor,
  savedSwatches = [],
  onChange,
  onSaveSwatch,
  onRemoveSwatch,
  onReset,
  onClose,
  compact = false,
}) => {
  const normalizedValue = normalizePickerHex(value) ?? '#d97a5c';
  const [hsv, setHsv] = useState<HsvColor>(() => {
    const { r, g, b } = hexToRgb(normalizedValue);
    return rgbToHsv(r, g, b);
  });
  const [hexDraft, setHexDraft] = useState(normalizedValue);
  const [hexError, setHexError] = useState<string | null>(null);
  const lastEmittedRef = useRef<string>(normalizedValue);
  const svRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);
  const draggingSvRef = useRef(false);
  const draggingHueRef = useRef(false);

  // Sync external changes without losing hue while dragging near greyscale
  useEffect(() => {
    if (normalizedValue === lastEmittedRef.current) return;
    lastEmittedRef.current = normalizedValue;
    const { r, g, b } = hexToRgb(normalizedValue);
    setHsv((prev) => {
      const next = rgbToHsv(r, g, b);
      return next.s < 1 ? { ...next, h: prev.h } : next;
    });
    setHexDraft(normalizedValue);
    setHexError(null);
  }, [normalizedValue]);

  const emitHsv = useCallback(
    (next: HsvColor) => {
      const clamped: HsvColor = {
        h: clamp(next.h, 0, 360),
        s: clamp(next.s, 0, 100),
        v: clamp(next.v, 0, 100),
      };
      setHsv(clamped);
      const { r, g, b } = hsvToRgb(clamped.h, clamped.s, clamped.v);
      const hex = rgbToHex(r, g, b);
      lastEmittedRef.current = hex;
      setHexDraft(hex);
      setHexError(null);
      onChange(hex);
    },
    [onChange]
  );

  const updateSvFromClient = useCallback(
    (clientX: number, clientY: number) => {
      const el = svRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const s = clamp(((clientX - rect.left) / rect.width) * 100, 0, 100);
      const v = clamp(100 - ((clientY - rect.top) / rect.height) * 100, 0, 100);
      emitHsv({ h: hsv.h, s, v });
    },
    [emitHsv, hsv.h]
  );

  const updateHueFromClient = useCallback(
    (clientX: number) => {
      const el = hueRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const h = clamp(((clientX - rect.left) / rect.width) * 360, 0, 360);
      emitHsv({ h, s: hsv.s, v: hsv.v });
    },
    [emitHsv, hsv.s, hsv.v]
  );

  const handleHexInput = (raw: string) => {
    setHexDraft(raw);
    const parsed = normalizePickerHex(raw);
    if (parsed) {
      setHexError(null);
      lastEmittedRef.current = parsed;
      const { r, g, b } = hexToRgb(parsed);
      const next = rgbToHsv(r, g, b);
      setHsv((prev) => (next.s < 1 ? { ...next, h: prev.h } : next));
      onChange(parsed);
    } else if (raw.trim().length >= 4) {
      setHexError('Use #RGB or #RRGGBB');
    } else {
      setHexError(null);
    }
  };

  const rgb = useMemo(() => hsvToRgb(hsv.h, hsv.s, hsv.v), [hsv]);
  const pureHueHex = useMemo(() => {
    const c = hsvToRgb(hsv.h, 100, 100);
    return rgbToHex(c.r, c.g, c.b);
  }, [hsv.h]);
  const contrast = useMemo(() => {
    const cleanBg = compareBgHex ? normalizePickerHex(compareBgHex) : null;
    if (!cleanBg) return null;
    return getContrastRatio(normalizedValue, cleanBg);
  }, [normalizedValue, compareBgHex]);

  const canSaveSwatch =
    Boolean(onSaveSwatch) &&
    !savedSwatches.some((s) => normalizePickerHex(s) === normalizedValue);

  return (
    <div
      className={`rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] ${
        compact ? 'p-3 space-y-2.5' : 'p-3.5 space-y-3'
      } shadow-lg`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      {(label || onClose || onReset) && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-4 h-4 rounded border border-black/25 shrink-0"
              style={{ backgroundColor: normalizedValue }}
            />
            <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
              {label ?? 'Color Picker'}
            </span>
            <BetaLabel title="Custom cross-browser HSV color picker." />
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {onReset && (
              <button
                type="button"
                onClick={onReset}
                title={defaultColor ? `Reset to ${defaultColor}` : 'Reset color'}
                aria-label="Reset color"
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close color picker"
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Touch-safe HSV Saturation / Value Field */}
      <div
        ref={svRef}
        role="slider"
        tabIndex={0}
        aria-label="Color saturation and brightness"
        aria-valuetext={`${Math.round(hsv.s)}% saturation, ${Math.round(hsv.v)}% brightness`}
        style={{
          backgroundColor: pureHueHex,
          backgroundImage:
            'linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, rgba(255,255,255,0))',
          touchAction: 'none',
        }}
        onPointerDown={(e) => {
          e.preventDefault();
          draggingSvRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateSvFromClient(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!draggingSvRef.current) return;
          updateSvFromClient(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          draggingSvRef.current = false;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
        onPointerCancel={() => {
          draggingSvRef.current = false;
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 10 : 2;
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            emitHsv({ ...hsv, s: hsv.s + step });
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            emitHsv({ ...hsv, s: hsv.s - step });
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            emitHsv({ ...hsv, v: hsv.v + step });
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            emitHsv({ ...hsv, v: hsv.v - step });
          }
        }}
        className={`relative w-full ${
          compact ? 'h-32' : 'h-40'
        } rounded-lg cursor-crosshair select-none border border-[var(--border-subtle)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]`}
      >
        <span
          aria-hidden="true"
          style={{
            left: `${hsv.s}%`,
            top: `${100 - hsv.v}%`,
            backgroundColor: normalizedValue,
          }}
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-4.5 h-4.5 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.6),0_2px_6px_rgba(0,0,0,0.45)]"
        />
      </div>

      {/* Touch-safe Hue Bar */}
      <div
        ref={hueRef}
        role="slider"
        tabIndex={0}
        aria-label="Color hue"
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        style={{
          background:
            'linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)',
          touchAction: 'none',
        }}
        onPointerDown={(e) => {
          e.preventDefault();
          draggingHueRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateHueFromClient(e.clientX);
        }}
        onPointerMove={(e) => {
          if (!draggingHueRef.current) return;
          updateHueFromClient(e.clientX);
        }}
        onPointerUp={(e) => {
          draggingHueRef.current = false;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
        onPointerCancel={() => {
          draggingHueRef.current = false;
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 15 : 3;
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            emitHsv({ ...hsv, h: (hsv.h + step) % 360 });
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            emitHsv({ ...hsv, h: (hsv.h - step + 360) % 360 });
          }
        }}
        className="relative w-full h-5 rounded-full cursor-pointer select-none border border-[var(--border-subtle)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        <span
          aria-hidden="true"
          style={{
            left: `${(hsv.h / 360) * 100}%`,
            backgroundColor: pureHueHex,
          }}
          className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-6 rounded-md border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.55)]"
        />
      </div>

      {/* Hex Input + RGB / Contrast Readout + Save Swatch */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <input
            type="text"
            aria-label="Hex color value"
            value={hexDraft}
            maxLength={7}
            spellCheck={false}
            onChange={(e) => handleHexInput(e.target.value)}
            onBlur={() => {
              if (!normalizePickerHex(hexDraft)) {
                setHexDraft(normalizedValue);
                setHexError(null);
              }
            }}
            className={`w-24 min-h-[36px] rounded-lg border px-2.5 py-1 text-xs font-mono-tabular bg-[var(--bg-input)] text-[var(--text-primary)] focus:outline-none ${
              hexError
                ? 'border-[var(--danger)]'
                : 'border-[var(--border-strong)] focus:border-[var(--accent)]'
            }`}
          />
          <div className="text-[10px] font-mono-tabular text-[var(--text-muted)] leading-tight">
            <div>
              {rgb.r}, {rgb.g}, {rgb.b}
            </div>
            {contrast !== null && (
              <div
                className={
                  contrast >= 4.5
                    ? 'text-[var(--success)]'
                    : contrast >= 3
                      ? 'text-[var(--warning)]'
                      : 'text-[var(--danger)]'
                }
              >
                {contrast.toFixed(1)}:1 {contrast >= 4.5 ? 'AA' : contrast >= 3 ? 'Lg' : 'Low'}
              </div>
            )}
          </div>
        </div>

        {onSaveSwatch && (
          <button
            type="button"
            disabled={!canSaveSwatch}
            onClick={() => onSaveSwatch(normalizedValue)}
            className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-45 transition-colors whitespace-nowrap"
          >
            {canSaveSwatch ? <Plus className="w-3.5 h-3.5 text-[var(--accent)]" /> : <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
            {canSaveSwatch ? 'Save Color' : 'Saved'}
          </button>
        )}
      </div>
      {hexError && <p className="text-[10px] text-[var(--danger)]">{hexError}</p>}

      {/* Quick Spectrum Swatches */}
      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)]">
        {QUICK_PALETTE.map((hex) => {
          const active = hex === normalizedValue;
          return (
            <button
              key={hex}
              type="button"
              aria-label={`Select ${hex}`}
              onClick={() => handleHexInput(hex)}
              className={`w-6 h-6 rounded-md border transition-transform hover:scale-105 ${
                active
                  ? 'border-[var(--text-primary)] ring-2 ring-[var(--accent)]'
                  : 'border-black/25'
              }`}
              style={{ backgroundColor: hex }}
            />
          );
        })}
      </div>

      {/* Saved Custom Swatches */}
      {savedSwatches.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] text-[var(--text-muted)]">Saved swatches</div>
          <div className="flex flex-wrap items-center gap-1.5">
            {savedSwatches.map((hex) => {
              const active = normalizePickerHex(hex) === normalizedValue;
              return (
                <div key={hex} className="relative group">
                  <button
                    type="button"
                    aria-label={`Apply saved color ${hex}`}
                    onClick={() => handleHexInput(hex)}
                    className={`w-6 h-6 rounded-md border ${
                      active
                        ? 'border-[var(--text-primary)] ring-2 ring-[var(--accent)]'
                        : 'border-black/25'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                  {onRemoveSwatch && (
                    <button
                      type="button"
                      aria-label={`Remove saved color ${hex}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveSwatch(hex);
                      }}
                      className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--danger)] flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
