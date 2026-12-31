import React, { useState } from 'react';
import { ArrowUpRight, Dices } from 'lucide-react';
import {
  formatDiceRollOutcomeText,
  rollDiceExpression,
  type DiceRollRecord,
} from '../core/diceEngine';
import type { TackRoomHudTone } from '../core/tackRoom';
import type { TackRoomMessageBlock } from '../core/tackRoomBlocks';
import { playTackRoomAudioCue } from '../core/audioCues';

export interface TackRoomBlocksCallbacks {
  onInsertChoice?: (text: string) => void;
  onSendChoice?: (text: string) => void;
  onDiceCheckResult?: (record: DiceRollRecord, label: string, dc?: number) => void;
}

function toneTextClass(tone: TackRoomHudTone): string {
  switch (tone) {
    case 'emerald':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'amber':
      return 'text-amber-700 dark:text-amber-400';
    case 'danger':
      return 'text-[var(--danger)]';
    case 'indigo':
      return 'text-indigo-700 dark:text-indigo-400';
    default:
      return 'text-[var(--accent)]';
  }
}

function toneBorderClass(tone: TackRoomHudTone): string {
  switch (tone) {
    case 'emerald':
      return 'border-emerald-500/30 bg-emerald-500/[0.05]';
    case 'amber':
      return 'border-amber-500/30 bg-amber-500/[0.05]';
    case 'danger':
      return 'border-[var(--danger)]/35 bg-[var(--danger)]/[0.05]';
    case 'indigo':
      return 'border-indigo-500/30 bg-indigo-500/[0.05]';
    default:
      return 'border-[var(--tr-card-border,var(--border-subtle))] bg-[var(--tr-card-bg,var(--bg-surface-2))]';
  }
}

interface TackRoomBlockViewProps extends TackRoomBlocksCallbacks {
  block: TackRoomMessageBlock;
  interactive?: boolean;
}

/**
 * Pure-React interactive renderer for declarative Tack Room message blocks
 * (`choice`, `check`, `card`, `delta`). Zero raw HTML injection, single-elevation
 * hairline borders, tabular numerals, and explicit text states.
 */
export const TackRoomBlockView: React.FC<TackRoomBlockViewProps> = ({
  block,
  interactive = true,
  onInsertChoice,
  onSendChoice,
  onDiceCheckResult,
}) => {
  const [rollResult, setRollResult] = useState<DiceRollRecord | null>(null);

  if (block.kind === 'delta') {
    return (
      <div
        data-testid="tack-room-delta-strip"
        className="my-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium"
      >
        {block.items.map((item, idx) => (
          <span key={`${item.label}-${idx}`} className="inline-flex items-center gap-1">
            {idx > 0 && (
              <span aria-hidden="true" className="text-[var(--text-muted)] mr-1">
                ·
              </span>
            )}
            <span className="text-[var(--text-muted)]">{item.label}</span>
            <span className={`font-mono tabular-nums font-semibold ${toneTextClass(item.tone)}`}>
              {item.value}
            </span>
          </span>
        ))}
      </div>
    );
  }

  if (block.kind === 'card') {
    return (
      <div
        data-testid="tack-room-card-block"
        className={`my-2.5 rounded-lg border px-3.5 py-2.5 ${toneBorderClass(block.tone)}`}
      >
        {block.title && (
          <div className={`text-[11px] font-semibold tracking-wide mb-0.5 ${toneTextClass(block.tone)}`}>
            {block.title}
          </div>
        )}
        {block.body && (
          <p className="text-[13px] leading-relaxed text-[var(--text-primary)]">{block.body}</p>
        )}
      </div>
    );
  }

  if (block.kind === 'check') {
    const handleRoll = () => {
      if (!interactive || rollResult) return;
      const rec = rollDiceExpression({
        expression: block.expr,
        dc: block.dc,
        label: block.label,
        source: 'model',
      });
      setRollResult(rec);
      playTackRoomAudioCue('dice');
      onDiceCheckResult?.(rec, block.label, block.dc);
    };

    const passed =
      rollResult && block.dc !== undefined ? rollResult.total >= block.dc : undefined;

    return (
      <div
        data-testid="tack-room-check-block"
        className={`my-2.5 rounded-lg border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 ${toneBorderClass(block.tone)}`}
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 text-xs font-semibold text-[var(--text-primary)]">
            <span className={toneTextClass(block.tone)}>{block.skill}</span>
            {block.dc !== undefined && (
              <>
                <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                <span className="font-mono tabular-nums text-[var(--text-secondary)]">
                  DC {block.dc}
                </span>
              </>
            )}
            <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
            <span className="font-mono tabular-nums text-[var(--text-muted)]">{block.expr}</span>
          </div>
          {block.label && block.label !== block.skill && (
            <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate max-w-[360px]">
              {block.label}
            </p>
          )}
        </div>

        {rollResult ? (
          <div className="inline-flex items-center gap-2 text-xs">
            <span className="font-mono tabular-nums font-semibold text-[var(--text-primary)]">
              {rollResult.total}
            </span>
            {passed !== undefined && (
              <span
                className={`font-semibold ${
                  passed ? 'text-emerald-700 dark:text-emerald-400' : 'text-[var(--danger)]'
                }`}
              >
                {passed ? 'Pass' : 'Fail'}
              </span>
            )}
            <span className="sr-only">{formatDiceRollOutcomeText(rollResult)}</span>
          </div>
        ) : (
          <button
            type="button"
            disabled={!interactive}
            onClick={handleRoll}
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-default"
          >
            <Dices className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Roll {block.expr}</span>
          </button>
        )}
      </div>
    );
  }

  // Choice chips strip
  return (
    <div
      data-testid="tack-room-choice-strip"
      className="my-2.5 flex flex-col gap-1.5"
      role="group"
      aria-label="Suggested story choices"
    >
      {block.items.map((choice, idx) => (
        <button
          key={`${choice.label}-${idx}`}
          type="button"
          disabled={!interactive}
          onClick={() => {
            if (!interactive) return;
            playTackRoomAudioCue('click');
            if (choice.mode === 'send' && onSendChoice) {
              onSendChoice(choice.sendText);
            } else {
              onInsertChoice?.(choice.sendText);
            }
          }}
          className="group w-full text-left flex items-center justify-between gap-2 min-h-[40px] px-3.5 py-2 rounded-lg border border-[var(--tr-choice-border,var(--border-subtle))] bg-[var(--tr-choice-bg,var(--bg-surface-2))] hover:bg-[var(--tr-choice-hover,var(--bg-hover))] hover:border-[var(--accent)] text-[13px] font-medium text-[var(--text-primary)] transition-colors duration-150 cursor-pointer disabled:opacity-55 disabled:cursor-default"
        >
          <span className="truncate">{choice.label}</span>
          <ArrowUpRight
            className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)] group-hover:text-[var(--accent)] transition-colors"
            aria-hidden="true"
          />
        </button>
      ))}
    </div>
  );
};
