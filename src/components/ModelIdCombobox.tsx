import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';

export interface ModelIdOption {
  id: string;
  label?: string;
  group?: string;
  badge?: string;
  contextLength?: number;
  deprecated?: boolean;
  retired?: boolean;
  thinkingSupported?: boolean;
}

function formatContextCompact(tokens?: number): string | null {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return null;
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}K`;
  }
  return String(tokens);
}

interface ModelIdComboboxProps {
  id?: string;
  value: string;
  options: ReadonlyArray<ModelIdOption>;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  allowCustom?: boolean;
  testId?: string;
  onChange: (value: string) => void;
  className?: string;
}

const MAX_VISIBLE_OPTIONS = 80;

export const ModelIdCombobox: React.FC<ModelIdComboboxProps> = ({
  id,
  value,
  options,
  placeholder = 'model-id',
  ariaLabel,
  disabled = false,
  allowCustom = true,
  testId,
  onChange,
  className = '',
}) => {
  const generatedId = useId();
  const inputId = id ?? `model-combobox-${generatedId}`;
  const listboxId = `${inputId}-listbox`;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');
  const [isFiltering, setIsFiltering] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  // Deduplicate options preserving richer metadata while sorting active models ahead of deprecated/retired entries within the same group
  const uniqueOptions = useMemo(() => {
    const seen = new Map<string, ModelIdOption>();
    for (const opt of options) {
      const cleanId = opt.id.trim();
      if (!cleanId) continue;
      const prev = seen.get(cleanId);
      if (!prev) {
        seen.set(cleanId, { ...opt, id: cleanId });
      } else {
        seen.set(cleanId, {
          ...opt,
          ...prev,
          id: cleanId,
          label: prev.label ?? opt.label,
          badge: prev.badge ?? opt.badge,
          contextLength: prev.contextLength ?? opt.contextLength,
          deprecated: prev.deprecated || opt.deprecated,
          retired: prev.retired || opt.retired,
          thinkingSupported: prev.thinkingSupported || opt.thinkingSupported,
        });
      }
    }
    return Array.from(seen.values());
  }, [options]);

  const { visibleOptions, totalMatches, hasMore } = useMemo(() => {
    const q = isFiltering ? filterQuery.trim().toLowerCase() : '';
    const matched = q
      ? uniqueOptions.filter(
          (opt) =>
            opt.id.toLowerCase().includes(q) ||
            (opt.label && opt.label.toLowerCase().includes(q)) ||
            (opt.group && opt.group.toLowerCase().includes(q)) ||
            (opt.badge && opt.badge.toLowerCase().includes(q))
        )
      : uniqueOptions;
    return {
      visibleOptions: matched.slice(0, MAX_VISIBLE_OPTIONS),
      totalMatches: matched.length,
      hasMore: matched.length > MAX_VISIBLE_OPTIONS,
    };
  }, [uniqueOptions, filterQuery, isFiltering]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setIsFiltering(false);
        setFilterQuery('');
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex((idx) => {
      if (visibleOptions.length === 0) return -1;
      return Math.min(Math.max(0, idx), visibleOptions.length - 1);
    });
  }, [open, visibleOptions.length]);

  useEffect(() => {
    if (!open || activeIndex < 0 || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-opt-idx="${activeIndex}"]`);
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeIndex]);

  const selectOption = (optId: string) => {
    onChange(optId);
    setOpen(false);
    setIsFiltering(false);
    setFilterQuery('');
  };

  const handleOpenToggle = () => {
    if (disabled) return;
    if (open) {
      setOpen(false);
      setIsFiltering(false);
      setFilterQuery('');
    } else {
      setOpen(true);
      setIsFiltering(false);
      const exactIdx = uniqueOptions.findIndex((o) => o.id === value.trim());
      setActiveIndex(exactIdx >= 0 && exactIdx < MAX_VISIBLE_OPTIONS ? exactIdx : 0);
      inputRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setIsFiltering(false);
        setActiveIndex(0);
        return;
      }
      if (visibleOptions.length > 0) {
        setActiveIndex((prev) => (prev + 1) % visibleOptions.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setIsFiltering(false);
        setActiveIndex(Math.max(0, visibleOptions.length - 1));
        return;
      }
      if (visibleOptions.length > 0) {
        setActiveIndex((prev) => (prev - 1 + visibleOptions.length) % visibleOptions.length);
      }
    } else if (e.key === 'Enter') {
      if (open && activeIndex >= 0 && activeIndex < visibleOptions.length) {
        e.preventDefault();
        selectOption(visibleOptions[activeIndex].id);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        setIsFiltering(false);
        setFilterQuery('');
      }
    }
  };

  const activeDescendant =
    open && activeIndex >= 0 && activeIndex < visibleOptions.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  const displayValue = !allowCustom && isFiltering ? filterQuery : value;
  const showClearButton = !disabled && (allowCustom ? Boolean(value) : isFiltering && Boolean(filterQuery));

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          data-testid={testId}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={displayValue}
          placeholder={placeholder}
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeDescendant}
          onFocus={() => {
            if (!disabled && uniqueOptions.length > 0) {
              setOpen(true);
              setIsFiltering(false);
            }
          }}
          onChange={(e) => {
            const next = e.target.value;
            if (allowCustom) {
              onChange(next);
            }
            setFilterQuery(next);
            setIsFiltering(true);
            setActiveIndex(0);
            if (!open && uniqueOptions.length > 0) {
              setOpen(true);
            }
          }}
          onKeyDown={handleKeyDown}
          onBlur={(e) => {
            if (
              !allowCustom &&
              containerRef.current &&
              !containerRef.current.contains(e.relatedTarget as Node)
            ) {
              setOpen(false);
              setIsFiltering(false);
              setFilterQuery('');
            }
          }}
          className={`w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-2.5 ${
            showClearButton ? 'pr-14' : 'pr-8'
          } py-1.5 text-xs font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)] disabled:opacity-50`}
        />
        <div className="absolute right-1 flex items-center gap-0.5">
          {showClearButton && (
            <button
              type="button"
              tabIndex={-1}
              aria-label={allowCustom ? 'Clear model ID' : 'Clear filter'}
              onClick={() => {
                if (allowCustom) {
                  onChange('');
                }
                setFilterQuery('');
                setIsFiltering(false);
                inputRef.current?.focus();
              }}
              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            aria-label={open ? 'Hide model list' : 'Show model list'}
            onClick={handleOpenToggle}
            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
            />
          </button>
        </div>
      </div>

      {open && (
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel ? `${ariaLabel} suggestions` : 'Model ID suggestions'}
          className="absolute left-0 right-0 top-full z-40 mt-1 max-h-60 overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1 shadow-xl"
        >
          {visibleOptions.length === 0 ? (
            <div className="px-3 py-2 text-[11px] text-[var(--text-muted)]">
              {uniqueOptions.length === 0
                ? 'Type any model ID, or press Sync / Test Connection to fetch models.'
                : allowCustom
                  ? `No matches for "${filterQuery}". Press Enter to use as custom ID.`
                  : `No matches for "${filterQuery}".`}
            </div>
          ) : (
            visibleOptions.map((opt, idx) => {
              const selected = opt.id === value.trim();
              const active = idx === activeIndex;
              const prevGroup = idx > 0 ? visibleOptions[idx - 1].group : undefined;
              const showGroup = opt.group && opt.group !== prevGroup;
              const ctxText = formatContextCompact(opt.contextLength);
              return (
                <React.Fragment key={opt.id}>
                  {showGroup && (
                    <div className="px-2.5 pt-1.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] select-none">
                      {opt.group}
                    </div>
                  )}
                  <button
                    id={`${listboxId}-opt-${idx}`}
                    data-opt-idx={idx}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectOption(opt.id);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left transition-colors ${
                      active
                        ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-input)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`text-xs font-mono truncate ${
                            opt.retired
                              ? 'text-[var(--text-muted)] line-through'
                              : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {opt.id}
                        </span>
                        {ctxText && (
                          <span className="shrink-0 font-mono-tabular text-[10px] text-[var(--text-muted)]">
                            {ctxText}
                          </span>
                        )}
                        {opt.badge && (
                          <span className="shrink-0 font-mono-tabular text-[10px] text-[var(--accent)]">
                            {opt.badge}
                          </span>
                        )}
                        {opt.retired ? (
                          <span className="shrink-0 text-[10px] font-medium text-[var(--danger)]">
                            retired
                          </span>
                        ) : opt.deprecated ? (
                          <span className="shrink-0 text-[10px] font-medium text-[var(--danger)]">
                            deprecated
                          </span>
                        ) : null}
                      </div>
                      {opt.label && opt.label !== opt.id && (
                        <div className="text-[10px] truncate text-[var(--text-muted)]">
                          {opt.label}
                        </div>
                      )}
                    </div>
                    {selected && <Check className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />}
                  </button>
                </React.Fragment>
              );
            })
          )}
          {hasMore && (
            <div className="border-t border-[var(--border-subtle)] px-2.5 py-1 text-[10px] text-[var(--text-muted)]">
              Showing {MAX_VISIBLE_OPTIONS} of {totalMatches} models — type to filter faster.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
