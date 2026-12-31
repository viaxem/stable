import React from 'react';
import { Dices } from 'lucide-react';
import {
  formatDiceRollBreakdown,
  formatDiceRollOutcomeText,
  type DiceRollConfig,
  type DiceRollRecord,
} from '../../core/diceEngine';

function getOutcomeTone(outcome: DiceRollRecord['outcome']) {
  if (outcome === 'crit') {
    return {
      text: 'text-emerald-600 dark:text-emerald-400',
      border: 'border-emerald-500/50',
      bg: 'bg-emerald-500/10',
    };
  }
  if (outcome === 'success') {
    return {
      text: 'text-emerald-600 dark:text-emerald-400',
      border: 'border-emerald-500/35',
      bg: 'bg-emerald-500/8',
    };
  }
  if (outcome === 'fumble') {
    return {
      text: 'text-[var(--danger)]',
      border: 'border-[var(--danger)]/55',
      bg: 'bg-[var(--danger-bg)]',
    };
  }
  if (outcome === 'fail') {
    return {
      text: 'text-amber-600 dark:text-amber-400',
      border: 'border-amber-500/45',
      bg: 'bg-amber-500/10',
    };
  }
  return {
    text: 'text-[var(--accent)]',
    border: 'border-[var(--border-strong)]',
    bg: 'bg-[var(--bg-surface-2)]',
  };
}

export interface DiceRollMarkerProps {
  record: DiceRollRecord;
  config: DiceRollConfig;
}

/**
 * Inline story checkpoint divider anchored exactly where generation paused
 * for a dice check and resumed afterward.
 */
export const DiceRollInlineDivider: React.FC<DiceRollMarkerProps> = React.memo(
  ({ record, config }) => {
    const tone = getOutcomeTone(record.outcome);
    const outcomeLabel = config.showOutcomeText ? formatDiceRollOutcomeText(record) : '';
    const breakdown =
      config.showBreakdown && record.rolls.length > 0 ? formatDiceRollBreakdown(record) : '';

    if (config.dividerStyle === 'callout') {
      return (
        <div
          data-testid="dice-inline-divider"
          data-style="callout"
          className={`my-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11px] ${tone.border} ${tone.bg} text-[var(--text-primary)]`}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <Dices className={`w-3.5 h-3.5 shrink-0 ${tone.text}`} />
            <span className="font-semibold truncate">
              {record.label || 'Check'}
            </span>
            <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
            <span className="font-mono text-[10px] text-[var(--text-muted)]">
              {record.expression}
            </span>
            {breakdown && (
              <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)]">
                {breakdown}
              </span>
            )}
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums shrink-0">
            <span className={`font-bold text-xs ${tone.text}`}>{record.total}</span>
            {record.dc !== undefined && (
              <span className="text-[10px] text-[var(--text-muted)]">/ DC {record.dc}</span>
            )}
            {outcomeLabel && (
              <>
                <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
                <span className={`font-sans font-semibold text-[10px] ${tone.text}`}>
                  {outcomeLabel}
                </span>
              </>
            )}
          </span>
        </div>
      );
    }

    if (config.dividerStyle === 'compact') {
      return (
        <div
          data-testid="dice-inline-divider"
          data-style="compact"
          className="my-2 flex flex-wrap items-center gap-1.5 py-1 border-y border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)]"
        >
          <Dices className={`w-3 h-3 shrink-0 ${tone.text}`} />
          <span className="font-semibold text-[var(--text-primary)]">
            {record.label || 'Dice Check'}
          </span>
          <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
          <span className="font-mono tabular-nums font-bold text-[var(--text-primary)]">
            {record.total}
          </span>
          {record.dc !== undefined && (
            <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)]">
              / DC {record.dc}
            </span>
          )}
          {outcomeLabel && (
            <span className={`text-[10px] font-semibold ${tone.text}`}>{outcomeLabel}</span>
          )}
          {breakdown && (
            <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)]">
              {breakdown}
            </span>
          )}
        </div>
      );
    }

    // Default: crisp editorial hairline divider
    return (
      <div
        data-testid="dice-inline-divider"
        data-style="hairline"
        className="my-3 flex items-center gap-2.5 select-none"
        role="separator"
        aria-label={`Dice check ${record.label || ''} total ${record.total} ${outcomeLabel}`}
      >
        <div className="h-px flex-1 bg-[var(--border-subtle)]" />
        <div className="inline-flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 text-[11px] leading-tight text-[var(--text-secondary)]">
          <Dices className={`w-3 h-3 shrink-0 ${tone.text}`} />
          {record.label && (
            <>
              <span className="font-semibold text-[var(--text-primary)]">{record.label}</span>
              <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
            </>
          )}
          <span className="font-mono text-[10px] text-[var(--text-muted)]">
            {record.expression}
          </span>
          <span className={`font-mono tabular-nums font-bold ${tone.text}`}>
            → {record.total}
          </span>
          {record.dc !== undefined && (
            <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)]">
              / DC {record.dc}
            </span>
          )}
          {outcomeLabel && (
            <>
              <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
              <span className={`font-semibold text-[10px] ${tone.text}`}>{outcomeLabel}</span>
            </>
          )}
          {breakdown && (
            <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)]">
              {breakdown}
            </span>
          )}
        </div>
        <div className="h-px flex-1 bg-[var(--border-subtle)]" />
      </div>
    );
  }
);

/**
 * Persistent top-of-message roll summary strip so roll results stay visible
 * immediately beneath the speaker header regardless of continuation length.
 */
export const DiceRollTopStrip: React.FC<{
  rolls: DiceRollRecord[];
  config: DiceRollConfig;
}> = React.memo(({ rolls, config }) => {
  if (rolls.length === 0) return null;
  return (
    <div
      data-testid="message-dice-top-strip"
      className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 pb-1.5 border-b border-[var(--border-subtle)] text-[11px]"
    >
      {rolls.map((rec) => {
        const tone = getOutcomeTone(rec.outcome);
        const outcomeLabel = config.showOutcomeText ? formatDiceRollOutcomeText(rec) : '';
        return (
          <span
            key={rec.id}
            className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]"
          >
            <Dices className={`w-3 h-3 shrink-0 ${tone.text}`} />
            {rec.label && (
              <span className="font-semibold text-[var(--text-primary)] truncate max-w-[140px]">
                {rec.label}
              </span>
            )}
            <span className="font-mono tabular-nums font-bold text-[var(--text-primary)]">
              {rec.total}
            </span>
            {rec.dc !== undefined && (
              <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)]">
                / DC {rec.dc}
              </span>
            )}
            {outcomeLabel && (
              <span className={`text-[10px] font-semibold ${tone.text}`}>{outcomeLabel}</span>
            )}
            {config.showBreakdown && rec.rolls.length > 0 && (
              <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)]">
                {formatDiceRollBreakdown(rec)}
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
});
