import React, { useMemo, useRef } from 'react';
import type { UserSettings } from '../types/sable';
import { tokenizeRawFormatting } from '../core/prose';
import { resolveFontFamily } from '../core/fonts';

interface ColorfulEditorProps {
  value: string;
  onChange: (next: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  settings: UserSettings;
  placeholder?: string;
  ariaLabel?: string;
  rows?: number;
  autoFocus?: boolean;
  className?: string;
}

/**
 * Zero-dependency raw markdown/RP editor that colors *actions*, **bold**,
 * `code`, and "dialogue" while keeping every delimiter (*, **, `, ") visible.
 * Uses a transparent `<textarea>` aligned pixel-for-pixel over an aria-hidden
 * mirror layer; falls back to a plain `<textarea>` when disabled in settings.
 */
export const ColorfulEditor: React.FC<ColorfulEditorProps> = ({
  value,
  onChange,
  onKeyDown,
  settings,
  placeholder,
  ariaLabel = 'Message editor',
  rows = 5,
  autoFocus,
  className = '',
}) => {
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const enabled = settings.colorfulEditing !== false;
  const fontFamily = resolveFontFamily(settings.fontFamily, settings.customFonts);
  const fontSize = `${settings.proseFontSize}px`;
  const lineHeight = String(settings.proseLineHeight);

  const formatInMonospace = Boolean(settings.formatInMonospace);

  const segments = useMemo(
    () => (enabled ? tokenizeRawFormatting(value, { formatInMonospace }) : []),
    [enabled, value, formatInMonospace]
  );

  const sharedTypography: React.CSSProperties = {
    fontFamily,
    fontSize,
    lineHeight,
    letterSpacing: '0px',
    wordSpacing: '0px',
    tabSize: 2,
  };

  if (!enabled) {
    return (
      <textarea
        rows={rows}
        autoFocus={autoFocus}
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        style={sharedTypography}
        className={`w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 py-2 text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none resize-y ${className}`}
      />
    );
  }

  return (
    <div
      className={`relative w-full min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] focus-within:border-[var(--accent)] transition-colors overflow-hidden ${className}`}
    >
      <div
        ref={mirrorRef}
        aria-hidden="true"
        style={{
          ...sharedTypography,
          color: settings.proseColor,
        }}
        className="pointer-events-none absolute inset-0 overflow-hidden [scrollbar-gutter:stable] px-3 py-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere] select-none"
      >
        {segments.map((seg, idx) => {
          const boldShadow = seg.bold ? '0 0 0.01px currentColor' : undefined;
          if (seg.kind === 'delimiter') {
            return (
              <span key={idx} className="opacity-55">
                {seg.text}
              </span>
            );
          }
          if (seg.kind === 'italic') {
            return (
              <span
                key={idx}
                style={{
                  color: settings.actionColor,
                  ...(boldShadow ? { textShadow: boldShadow } : {}),
                }}
              >
                {seg.text}
              </span>
            );
          }
          if (seg.kind === 'bold') {
            return (
              <span
                key={idx}
                style={{
                  color: settings.boldColor,
                  textShadow: '0 0 0.01px currentColor',
                }}
              >
                {seg.text}
              </span>
            );
          }
          if (seg.kind === 'code') {
            return (
              <span
                key={idx}
                style={{
                  color: settings.codeColor,
                  ...(boldShadow ? { textShadow: boldShadow } : {}),
                }}
              >
                {seg.text}
              </span>
            );
          }
          if (seg.kind === 'quote') {
            return (
              <span
                key={idx}
                style={{
                  color: settings.quoteColor,
                  ...(boldShadow ? { textShadow: boldShadow } : {}),
                }}
              >
                {seg.text}
              </span>
            );
          }
          return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
        })}
        {/* Preserve trailing blank line height identically to textarea */}
        {value.endsWith('\n') ? '\n ' : ' '}
      </div>

      <textarea
        rows={rows}
        autoFocus={autoFocus}
        spellCheck
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onScroll={(e) => {
          if (mirrorRef.current) {
            mirrorRef.current.scrollTop = e.currentTarget.scrollTop;
            mirrorRef.current.scrollLeft = e.currentTarget.scrollLeft;
          }
        }}
        style={{
          ...sharedTypography,
          color: 'transparent',
          caretColor: 'var(--accent)',
          WebkitTextFillColor: 'transparent',
        }}
        className="relative z-10 block w-full bg-transparent [scrollbar-gutter:stable] px-3 py-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere] focus:outline-none resize-y placeholder:text-[var(--text-muted)] placeholder:opacity-100"
      />
    </div>
  );
};
