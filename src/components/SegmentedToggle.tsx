import React from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

interface SegmentedControlProps<T extends string> {
  value: T;
  options: ReadonlyArray<SegmentedOption<T>>;
  onChange: (value: T) => void;
  ariaLabel?: string;
  disabled?: boolean;
  size?: 'xs' | 'sm';
  className?: string;
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
  size = 'xs',
  className = '',
}: SegmentedControlProps<T>) {
  const padClass =
    size === 'sm'
      ? 'px-2.5 py-1 text-[11px] min-h-[28px]'
      : 'px-2 py-0.5 text-[10px] min-h-[24px]';
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`stable-segmented inline-flex shrink-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5 ${
        disabled ? 'opacity-50 pointer-events-none' : ''
      } ${className}`}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        const optDisabled = disabled || Boolean(opt.disabled);
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={optDisabled}
            onClick={(e) => {
              e.stopPropagation();
              if (!optDisabled && opt.value !== value) onChange(opt.value);
            }}
            className={`whitespace-nowrap shrink-0 rounded-[4px] font-medium transition-colors cursor-pointer ${padClass} ${
              active
                ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export interface SegmentedToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
  disabled?: boolean;
  size?: 'xs' | 'sm';
  offLabel?: string;
  onLabel?: string;
  testId?: string;
  className?: string;
}

/**
 * Classic sliding switch toggle: `(O  )` off / `(  O)` on — zero checkmarks.
 * Styled via `.stable-switch` CSS custom properties so every layout renders its own native switch.
 */
export function SegmentedToggle({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
  size = 'xs',
  testId,
  className = '',
}: SegmentedToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-testid={testId}
      data-state={checked ? 'on' : 'off'}
      data-size={size}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onChange(!checked);
      }}
      className={`stable-switch shrink-0 ${checked ? 'stable-switch-on' : ''} ${
        size === 'sm' ? 'stable-switch-sm' : ''
      } ${disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'} ${className}`}
    >
      <span aria-hidden="true" className="stable-switch-thumb" />
    </button>
  );
}
