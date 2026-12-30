import React from 'react';

interface BetaLabelProps {
  /** Optional tooltip explaining why the feature is marked beta */
  title?: string;
  className?: string;
}

/**
 * Quiet unboxed inline `(beta)` marker for experimental in-house Stable features.
 */
export const BetaLabel: React.FC<BetaLabelProps> = ({
  title = 'Experimental in-house Stable feature — format or behavior may evolve.',
  className = '',
}) => (
  <span
    title={title}
    className={`font-mono-tabular text-[10px] font-normal lowercase tracking-normal text-[var(--accent)]/85 opacity-90 whitespace-nowrap shrink-0 select-none ${className}`}
  >
    (beta)
  </span>
);
