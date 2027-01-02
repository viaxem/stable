import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface ThemedSelectOption {
  value: string;
  label: string;
  hint?: string;
  badge?: string;
}

interface ThemedSelectProps {
  value: string;
  options: ThemedSelectOption[];
  onChange: (nextValue: string) => void;
  ariaLabel: string;
  placeholder?: string;
  testId?: string;
  className?: string;
}

/**
 * Custom accessible themed dropdown (`role="listbox"`) so voice and option menus
 * render consistently across Brave, Firefox, Chrome, Safari, and mobile browsers.
 */
export const ThemedSelect: React.FC<ThemedSelectProps> = ({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = 'Select…',
  testId,
  className = '',
}) => {
  const listboxId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);

  const selectedIndex = useMemo(
    () => Math.max(0, options.findIndex((opt) => opt.value === value)),
    [options, value]
  );
  const selectedOpt = options.find((opt) => opt.value === value);

  useEffect(() => {
    if (!open) return;
    setActiveIdx(selectedIndex);
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect && typeof window !== 'undefined') {
      const spaceBelow = window.innerHeight - rect.bottom;
      setOpenUp(spaceBelow < 240 && rect.top > spaceBelow);
    }
    const handlePointer = (ev: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('touchstart', handlePointer, { passive: true });
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('touchstart', handlePointer);
    };
  }, [open, selectedIndex]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const item = listRef.current.querySelector<HTMLElement>(`[data-opt-idx="${activeIdx}"]`);
    item?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIdx]);

  const commit = (idx: number) => {
    const picked = options[idx];
    if (!picked) return;
    onChange(picked.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (ev: React.KeyboardEvent) => {
    if (!open) {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (ev.key === 'Escape') {
      ev.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      setActiveIdx((prev) => (prev + 1) % Math.max(1, options.length));
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      setActiveIdx((prev) => (prev - 1 + options.length) % Math.max(1, options.length));
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      setActiveIdx(0);
    } else if (ev.key === 'End') {
      ev.preventDefault();
      setActiveIdx(Math.max(0, options.length - 1));
    } else if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      commit(activeIdx);
    }
  };

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        data-testid={testId}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={`w-full min-h-[34px] inline-flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors focus:outline-none ${
          open
            ? 'border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
        }`}
      >
        <span className="min-w-0 flex-1 truncate flex items-center gap-1.5">
          <span className="truncate">{selectedOpt?.label ?? placeholder}</span>
          {selectedOpt?.badge && (
            <span className="shrink-0 font-mono text-[10px] text-[var(--accent)]">
              {selectedOpt.badge}
            </span>
          )}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 transition-transform ${
            open ? 'rotate-180 text-[var(--accent)]' : ''
          }`}
        />
      </button>

      {open && (
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          tabIndex={-1}
          onKeyDown={handleKeyDown}
          className={`absolute left-0 right-0 z-50 max-h-60 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1 shadow-2xl ${
            openUp ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          }`}
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isActive = idx === activeIdx;
            return (
              <div
                key={opt.value}
                data-opt-idx={idx}
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => commit(idx)}
                className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs cursor-pointer transition-colors min-h-[36px] ${
                  isSelected
                    ? 'bg-[var(--bg-active)] text-[var(--accent)] font-medium'
                    : isActive
                      ? 'bg-[var(--bg-hover)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate">{opt.label}</span>
                    {opt.badge && (
                      <span className="shrink-0 font-mono text-[10px] text-[var(--accent)] opacity-90">
                        {opt.badge}
                      </span>
                    )}
                  </div>
                  {opt.hint && (
                    <div className="truncate text-[10px] text-[var(--text-muted)]">
                      {opt.hint}
                    </div>
                  )}
                </div>
                {isSelected && <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
