import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Dices,
  Package,
  RefreshCw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import {
  QUICK_DIE_PRESETS,
  parseDiceExpression,
  type DiceAdvantageMode,
  type DiceOutcomeBand,
  type DiceRollConfig,
  type DiceRollRecord,
  type PendingDiceRoll,
} from '../core/diceEngine';

interface DiceSideTrayProps {
  open: boolean;
  config: DiceRollConfig;
  pendingRoll: PendingDiceRoll | null;
  pendingDraft: DiceRollRecord | null;
  lastManualRoll: DiceRollRecord | null;
  recentRolls: DiceRollRecord[];
  canSendToStory: boolean;
  onClose: () => void;
  onRoll: (params: {
    expression: string;
    advantage: DiceAdvantageMode;
    extraModifier: number;
    dc?: number;
    label?: string;
    source?: 'model' | 'manual' | 'command';
    autoContinue?: boolean;
    sendToStory?: boolean;
  }) => DiceRollRecord | null;
  onContinueWithDraft: () => void;
  onSendRecordToStory: (record: DiceRollRecord) => void;
  onDismissPending: () => void;
  onOpenTackRoom: () => void;
}

let sharedAudioCtx: AudioContext | null = null;

function playDiceSound(kind: 'roll' | 'crit' | 'fumble' | 'settle') {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) sharedAudioCtx = new AudioCtx();
    const ctx = sharedAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;

    const ping = (freq: number, start: number, dur: number, gainVal: number, type: OscillatorType) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(gainVal, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.01);
    };

    if (kind === 'roll') {
      ping(220, now, 0.045, 0.06, 'triangle');
      ping(310, now + 0.055, 0.045, 0.05, 'triangle');
      ping(260, now + 0.11, 0.05, 0.04, 'triangle');
    } else if (kind === 'crit') {
      ping(523.25, now, 0.14, 0.07, 'sine');
      ping(783.99, now + 0.08, 0.22, 0.08, 'sine');
    } else if (kind === 'fumble') {
      ping(146.83, now, 0.18, 0.07, 'sawtooth');
      ping(110, now + 0.09, 0.24, 0.06, 'triangle');
    } else {
      ping(440, now, 0.11, 0.045, 'sine');
    }
  } catch {
    // WebAudio blocked or unsupported — fail silently
  }
}

function getOutcomePresentation(outcome: DiceOutcomeBand): {
  label: string;
  badgeClass: string;
  textClass: string;
} {
  switch (outcome) {
    case 'crit':
      return {
        label: 'Critical!',
        badgeClass: 'border-emerald-500/60 bg-emerald-500/15 text-[var(--text-primary)]',
        textClass: 'text-emerald-500',
      };
    case 'success':
      return {
        label: 'Success',
        badgeClass: 'border-emerald-500/45 bg-emerald-500/10 text-[var(--text-primary)]',
        textClass: 'text-emerald-500',
      };
    case 'fumble':
      return {
        label: 'Fumble!',
        badgeClass: 'border-[var(--danger)]/60 bg-[var(--danger-bg)] text-[var(--danger)]',
        textClass: 'text-[var(--danger)]',
      };
    case 'fail':
      return {
        label: 'Failed',
        badgeClass: 'border-amber-500/55 bg-amber-500/12 text-[var(--text-primary)]',
        textClass: 'text-amber-500',
      };
    default:
      return {
        label: 'Rolled',
        badgeClass: 'border-[var(--border-strong)] bg-[var(--bg-surface-2)] text-[var(--accent)]',
        textClass: 'text-[var(--accent)]',
      };
  }
}

export const DiceSideTray: React.FC<DiceSideTrayProps> = ({
  open,
  config,
  pendingRoll,
  pendingDraft,
  lastManualRoll,
  recentRolls,
  canSendToStory,
  onClose,
  onRoll,
  onContinueWithDraft,
  onSendRecordToStory,
  onDismissPending,
  onOpenTackRoom,
}) => {
  const [expression, setExpression] = useState(
    pendingRoll?.expression || config.defaultExpression || '1d20'
  );
  const [advantage, setAdvantage] = useState<DiceAdvantageMode>(
    pendingRoll?.advantage ?? 'normal'
  );
  const [extraMod, setExtraMod] = useState<number>(
    pendingRoll?.extraModifier ?? config.defaultModifier ?? 0
  );
  const [dcDraft, setDcDraft] = useState<string>(
    pendingRoll?.dc !== undefined ? String(pendingRoll.dc) : ''
  );
  const [labelDraft, setLabelDraft] = useState<string>(pendingRoll?.label ?? '');
  const [isAnimating, setIsAnimating] = useState(false);
  const [scrambleValue, setScrambleValue] = useState<number | null>(null);
  const animTimerRef = useRef<number | null>(null);
  const scrambleIntervalRef = useRef<number | null>(null);

  useEffect(() => {
    if (pendingRoll) {
      setExpression(pendingRoll.expression || config.defaultExpression || '1d20');
      setAdvantage(config.allowAdvantage ? pendingRoll.advantage : 'normal');
      setExtraMod(pendingRoll.extraModifier);
      setDcDraft(pendingRoll.dc !== undefined ? String(pendingRoll.dc) : '');
      setLabelDraft(pendingRoll.label ?? '');
    } else {
      setExpression((prev) => prev || config.defaultExpression || '1d20');
      setExtraMod(config.defaultModifier ?? 0);
      setDcDraft('');
      setLabelDraft('');
    }
  }, [pendingRoll, config.defaultExpression, config.defaultModifier, config.allowAdvantage]);

  useEffect(() => {
    return () => {
      if (animTimerRef.current !== null) window.clearTimeout(animTimerRef.current);
      if (scrambleIntervalRef.current !== null) window.clearInterval(scrambleIntervalRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const parsedExpr = useMemo(() => parseDiceExpression(expression), [expression]);
  const displayedRecord = pendingRoll ? pendingDraft : lastManualRoll;
  const outcomeUi = displayedRecord ? getOutcomePresentation(displayedRecord.outcome) : null;

  if (!open) return null;

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const animDurationMs =
    prefersReducedMotion || config.animationSpeed === 'instant'
      ? 0
      : config.animationSpeed === 'dramatic'
        ? 620
        : 240;

  const triggerAnimatedRoll = (sendToStory = false) => {
    if (isAnimating || !parsedExpr) return;
    if (config.soundFx) playDiceSound('roll');

    const numericDc =
      dcDraft.trim() !== '' && /^\d+$/.test(dcDraft.trim())
        ? Number.parseInt(dcDraft.trim(), 10)
        : undefined;

    const executeNow = () => {
      if (scrambleIntervalRef.current !== null) {
        window.clearInterval(scrambleIntervalRef.current);
        scrambleIntervalRef.current = null;
      }
      setIsAnimating(false);
      setScrambleValue(null);
      const rolled = onRoll({
        expression: parsedExpr.normalized,
        advantage: config.allowAdvantage ? advantage : 'normal',
        extraModifier: extraMod,
        dc: pendingRoll ? pendingRoll.dc : numericDc,
        label: pendingRoll ? pendingRoll.label : labelDraft.trim() || undefined,
        source: pendingRoll ? 'model' : 'manual',
        sendToStory,
      });
      if (rolled && config.soundFx) {
        if (rolled.outcome === 'crit') playDiceSound('crit');
        else if (rolled.outcome === 'fumble') playDiceSound('fumble');
        else playDiceSound('settle');
      }
    };

    if (animDurationMs <= 0) {
      executeNow();
      return;
    }

    setIsAnimating(true);
    const maxFace = Math.max(2, parsedExpr.sides);
    setScrambleValue(Math.floor(Math.random() * maxFace) + 1);
    scrambleIntervalRef.current = window.setInterval(() => {
      setScrambleValue(Math.floor(Math.random() * maxFace) + 1);
    }, 55);
    animTimerRef.current = window.setTimeout(executeNow, animDurationMs);
  };

  const isLeft = config.traySide === 'left';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Dice Roll Side Tray"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        data-testid="dice-side-tray"
        className={`fixed top-0 bottom-0 ${
          isLeft ? 'left-0 border-r' : 'right-0 border-l'
        } w-[min(22rem,calc(100vw-1rem))] bg-[var(--bg-app)] border-[var(--border-strong)] shadow-2xl flex flex-col overflow-hidden`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <div className="flex items-center gap-2 min-w-0">
            <Dices className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] truncate">
                {pendingRoll
                  ? pendingRoll.label || 'Skill Check'
                  : 'Dice Tray'}
              </h2>
              <div className="text-[11px] text-[var(--text-muted)] truncate">
                {pendingRoll
                  ? pendingRoll.dc !== undefined
                    ? `Target DC ${pendingRoll.dc} · Roll to continue story`
                    : 'Roll check to continue story'
                  : 'Unbiased Web Crypto RPG roller'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onOpenTackRoom}
              aria-label="Configure Dice Roll in Tack Room"
              title="Dice Roll settings in Tack Room"
              className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <Package className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Dice Tray"
              className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 space-y-4">
          {/* Animated Die Stage */}
          <div
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 flex flex-col items-center text-center space-y-2.5"
            aria-live="polite"
          >
            <div className="relative flex items-center justify-center w-20 h-20">
              <svg
                viewBox="0 0 64 64"
                aria-hidden="true"
                className={`w-20 h-20 text-[var(--accent)]/25 stroke-[var(--accent)] transition-transform ${
                  isAnimating && !prefersReducedMotion ? 'animate-spin' : ''
                }`}
                fill="currentColor"
                strokeWidth="2"
              >
                <polygon points="32,4 58,19 58,45 32,60 6,45 6,19" />
                <polyline points="32,4 50,24 32,42 14,24 32,4" fill="none" strokeOpacity="0.45" />
                <line x1="6" y1="19" x2="14" y2="24" strokeOpacity="0.45" />
                <line x1="58" y1="19" x2="50" y2="24" strokeOpacity="0.45" />
                <line x1="6" y1="45" x2="32" y2="42" strokeOpacity="0.45" />
                <line x1="58" y1="45" x2="32" y2="42" strokeOpacity="0.45" />
                <line x1="32" y1="42" x2="32" y2="60" strokeOpacity="0.45" />
              </svg>
              <span
                data-testid="dice-stage-total"
                className={`absolute font-mono-tabular text-2xl font-bold tracking-tight ${
                  isAnimating
                    ? 'text-[var(--text-primary)]'
                    : outcomeUi
                      ? outcomeUi.textClass
                      : 'text-[var(--text-primary)]'
                }`}
              >
                {isAnimating
                  ? scrambleValue ?? '…'
                  : displayedRecord
                    ? displayedRecord.total
                    : parsedExpr
                      ? `d${parsedExpr.sides}`
                      : '—'}
              </span>
            </div>

            {displayedRecord && !isAnimating ? (
              <div className="space-y-1.5 w-full">
                <div className="flex items-center justify-center gap-2 flex-wrap">
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${outcomeUi?.badgeClass ?? ''}`}
                  >
                    {outcomeUi?.label}
                  </span>
                  {displayedRecord.dc !== undefined && (
                    <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                      vs DC {displayedRecord.dc}
                    </span>
                  )}
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    {displayedRecord.expression}
                  </span>
                </div>
                {config.showBreakdown && (
                  <div className="flex items-center justify-center gap-1 flex-wrap text-[11px] font-mono-tabular text-[var(--text-muted)]">
                    {displayedRecord.rolls.map((val, idx) => {
                      const kept = displayedRecord.keptIndices.includes(idx);
                      return (
                        <span
                          key={`${idx}-${val}`}
                          className={`rounded border px-1.5 py-0.5 ${
                            kept
                              ? 'border-[var(--border-strong)] bg-[var(--bg-input)] text-[var(--text-primary)] font-semibold'
                              : 'border-[var(--border-subtle)] bg-transparent text-[var(--text-muted)] line-through opacity-55'
                          }`}
                        >
                          {val}
                        </span>
                      );
                    })}
                    {displayedRecord.explodedRolls?.map((val, idx) => (
                      <span
                        key={`exp-${idx}`}
                        className="rounded border border-amber-400/50 bg-amber-500/10 px-1.5 py-0.5 text-amber-300 font-semibold"
                        title="Exploded bonus die"
                      >
                        +{val}
                      </span>
                    ))}
                    {displayedRecord.modifier !== 0 && (
                      <span className="px-1 text-[var(--text-secondary)]">
                        {displayedRecord.modifier > 0
                          ? `+${displayedRecord.modifier}`
                          : displayedRecord.modifier}
                      </span>
                    )}
                    <span className="px-1 font-semibold text-[var(--text-primary)]">
                      = {displayedRecord.total}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-[var(--text-muted)]">
                {pendingRoll
                  ? `Ready to roll ${parsedExpr?.normalized || pendingRoll.expression}${extraMod !== 0 ? (extraMod > 0 ? ` +${extraMod}` : ` ${extraMod}`) : ''}`
                  : 'Pick a die or type any formula below.'}
              </p>
            )}
          </div>

          {/* Quick Die Buttons */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-[var(--text-secondary)]">Quick Dice</div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_DIE_PRESETS.map((presetExpr) => {
                const active = parsedExpr?.normalized === presetExpr;
                return (
                  <button
                    key={presetExpr}
                    type="button"
                    disabled={isAnimating}
                    onClick={() => setExpression(presetExpr)}
                    className={`rounded-md border px-2 py-1 font-mono text-[11px] font-medium transition-colors ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {presetExpr.replace(/^1(?=d)/, '')}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Formula + Modifier */}
          <div className="grid grid-cols-5 gap-2">
            <div className="col-span-3 space-y-1">
              <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                Formula
              </label>
              <input
                type="text"
                value={expression}
                disabled={isAnimating}
                onChange={(e) => setExpression(e.target.value)}
                placeholder="1d20 or 2d20kh1+4"
                className={`w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs bg-[var(--bg-surface)] text-[var(--text-primary)] focus:outline-none ${
                  parsedExpr
                    ? 'border-[var(--border-subtle)] focus:border-[var(--accent)]'
                    : 'border-[var(--danger)]'
                }`}
              />
            </div>

            <div className="col-span-2 space-y-1">
              <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                Bonus Mod
              </label>
              <div className="flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                <button
                  type="button"
                  disabled={isAnimating}
                  onClick={() => setExtraMod((m) => Math.max(-50, m - 1))}
                  className="px-2 py-1.5 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  -
                </button>
                <span className="flex-1 text-center font-mono-tabular text-xs font-semibold text-[var(--text-primary)]">
                  {extraMod >= 0 ? `+${extraMod}` : extraMod}
                </span>
                <button
                  type="button"
                  disabled={isAnimating}
                  onClick={() => setExtraMod((m) => Math.min(50, m + 1))}
                  className="px-2 py-1.5 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          {/* Advantage / Disadvantage */}
          {config.allowAdvantage && (
            <div className="space-y-1">
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">Roll Edge</div>
              <div className="grid grid-cols-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
                {(
                  [
                    { id: 'dis', label: 'Disadvantage' },
                    { id: 'normal', label: 'Normal' },
                    { id: 'adv', label: 'Advantage' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isAnimating}
                    onClick={() => setAdvantage(opt.id)}
                    className={`rounded-md px-2 py-1 font-medium transition-colors ${
                      advantage === opt.id
                        ? opt.id === 'adv'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : opt.id === 'dis'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Optional Check Label & DC in Free-Roll Mode */}
          {!pendingRoll && (
            <div className="grid grid-cols-5 gap-2">
              <div className="col-span-3 space-y-1">
                <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                  Check Label (optional)
                </label>
                <input
                  type="text"
                  value={labelDraft}
                  onChange={(e) => setLabelDraft(e.target.value)}
                  placeholder="Stealth, Persuasion..."
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <div className="col-span-2 space-y-1">
                <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                  DC Target
                </label>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={dcDraft}
                  onChange={(e) => setDcDraft(e.target.value)}
                  placeholder="—"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono-tabular text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>
          )}

          {/* Recent Rolls History */}
          {recentRolls.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-[var(--border-subtle)]">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>Recent Thread Rolls</span>
                <span className="font-mono-tabular">{recentRolls.length}</span>
              </div>
              <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
                {recentRolls.map((rec) => {
                  const ui = getOutcomePresentation(rec.outcome);
                  return (
                    <button
                      key={rec.id}
                      type="button"
                      onClick={() => {
                        setExpression(rec.baseExpression || rec.expression);
                        if (rec.label && !pendingRoll) setLabelDraft(rec.label);
                        if (rec.dc !== undefined && !pendingRoll) setDcDraft(String(rec.dc));
                      }}
                      className="w-full flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-left hover:border-[var(--border-strong)] transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-[var(--text-primary)] truncate">
                          {rec.label || rec.expression}
                        </div>
                        <div className="font-mono text-[10px] text-[var(--text-muted)] truncate">
                          {rec.expression}
                          {rec.dc !== undefined ? ` vs DC ${rec.dc}` : ''}
                        </div>
                      </div>
                      <span
                        className={`font-mono-tabular text-xs font-bold shrink-0 ${ui.textClass}`}
                      >
                        {rec.total}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Sticky Action Footer */}
        <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 space-y-2">
          {pendingRoll ? (
            pendingDraft ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isAnimating || !parsedExpr}
                  onClick={() => triggerAnimatedRoll(false)}
                  className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-45 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Reroll
                </button>
                <button
                  type="button"
                  disabled={isAnimating}
                  data-testid="dice-continue-story-btn"
                  onClick={onContinueWithDraft}
                  className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-45 transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Continue Story
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isAnimating}
                  onClick={onDismissPending}
                  className="min-h-[40px] inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                >
                  Skip
                </button>
                <button
                  type="button"
                  disabled={isAnimating || !parsedExpr}
                  data-testid="dice-roll-check-btn"
                  onClick={() => triggerAnimatedRoll(false)}
                  className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-45 transition-colors"
                >
                  <Dices className="w-4 h-4" />
                  {isAnimating ? 'Rolling...' : 'Roll Check'}
                </button>
              </div>
            )
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isAnimating || !parsedExpr}
                data-testid="dice-free-roll-btn"
                onClick={() => triggerAnimatedRoll(false)}
                className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-45 transition-colors"
              >
                <Dices className="w-4 h-4" />
                {isAnimating ? 'Rolling...' : 'Roll'}
              </button>
              {canSendToStory && (() => {
                const numericDc =
                  dcDraft.trim() !== '' && /^\d+$/.test(dcDraft.trim())
                    ? Number.parseInt(dcDraft.trim(), 10)
                    : undefined;
                const canReuseLast = Boolean(
                  lastManualRoll &&
                    parsedExpr &&
                    lastManualRoll.baseExpression === parsedExpr.normalized &&
                    lastManualRoll.modifier === parsedExpr.modifier + extraMod &&
                    lastManualRoll.advantage === (config.allowAdvantage ? advantage : 'normal') &&
                    lastManualRoll.dc === numericDc &&
                    (lastManualRoll.label ?? '') === labelDraft.trim()
                );
                return (
                  <button
                    type="button"
                    disabled={isAnimating || !parsedExpr}
                    onClick={() => {
                      if (canReuseLast && lastManualRoll) {
                        onSendRecordToStory(lastManualRoll);
                      } else {
                        triggerAnimatedRoll(true);
                      }
                    }}
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-45 transition-colors"
                  >
                    <Send className="w-3.5 h-3.5 text-[var(--accent)]" />
                    {canReuseLast && lastManualRoll ? `Send ${lastManualRoll.total}` : 'Roll & Send'}
                  </button>
                );
              })()}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
