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

type DiceSoundKind = 'clatter' | 'thud' | 'slam' | 'crit' | 'success' | 'fail' | 'fumble' | 'settle';

function playDiceSound(kind: DiceSoundKind) {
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

    const ping = (
      freq: number,
      start: number,
      dur: number,
      gainVal: number,
      type: OscillatorType,
      endFreq?: number
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      if (endFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + dur);
      }
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(gainVal, start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.015);
    };

    if (kind === 'clatter') {
      const jitter = 0.9 + Math.random() * 0.25;
      ping(260 * jitter, now, 0.032, 0.045, 'triangle', 140 * jitter);
      ping(410 * jitter, now + 0.012, 0.024, 0.025, 'sine', 240);
    } else if (kind === 'thud') {
      ping(135, now, 0.09, 0.09, 'triangle', 58);
      ping(320, now, 0.035, 0.04, 'sine', 190);
    } else if (kind === 'slam') {
      ping(180, now, 0.08, 0.085, 'triangle', 72);
      ping(587.33, now + 0.01, 0.14, 0.06, 'sine', 659.25);
    } else if (kind === 'crit') {
      ping(523.25, now, 0.16, 0.065, 'sine');
      ping(659.25, now + 0.06, 0.2, 0.07, 'sine');
      ping(783.99, now + 0.12, 0.24, 0.075, 'sine');
      ping(1046.5, now + 0.2, 0.36, 0.085, 'sine');
    } else if (kind === 'success') {
      ping(440, now, 0.14, 0.055, 'sine');
      ping(659.25, now + 0.08, 0.24, 0.065, 'sine');
    } else if (kind === 'fail') {
      ping(261.63, now, 0.15, 0.05, 'triangle');
      ping(220, now + 0.09, 0.22, 0.045, 'triangle');
    } else if (kind === 'fumble') {
      ping(146.83, now, 0.2, 0.075, 'sawtooth', 98);
      ping(110, now + 0.1, 0.3, 0.07, 'triangle', 62);
    } else {
      ping(440, now, 0.11, 0.045, 'sine');
    }
  } catch {
    // WebAudio blocked or unsupported — fail silently
  }
}

type RollPhase = 'idle' | 'tumble' | 'natural' | 'slam' | 'settled';

function getOutcomePresentation(outcome: DiceOutcomeBand): {
  label: string;
  badgeClass: string;
  textClass: string;
  ringColor: string;
} {
  switch (outcome) {
    case 'crit':
      return {
        label: 'Critical!',
        badgeClass: 'border-emerald-500/60 bg-emerald-500/15 text-[var(--text-primary)]',
        textClass: 'text-emerald-500',
        ringColor: '#10b981',
      };
    case 'success':
      return {
        label: 'Success',
        badgeClass: 'border-emerald-500/45 bg-emerald-500/10 text-[var(--text-primary)]',
        textClass: 'text-emerald-500',
        ringColor: '#22c55e',
      };
    case 'fumble':
      return {
        label: 'Fumble!',
        badgeClass: 'border-[var(--danger)]/60 bg-[var(--danger-bg)] text-[var(--danger)]',
        textClass: 'text-[var(--danger)]',
        ringColor: 'var(--danger)',
      };
    case 'fail':
      return {
        label: 'Failed',
        badgeClass: 'border-amber-500/55 bg-amber-500/12 text-[var(--text-primary)]',
        textClass: 'text-amber-500',
        ringColor: '#f59e0b',
      };
    default:
      return {
        label: 'Rolled',
        badgeClass: 'border-[var(--border-strong)] bg-[var(--bg-surface-2)] text-[var(--accent)]',
        textClass: 'text-[var(--accent)]',
        ringColor: 'var(--accent)',
      };
  }
}

function getPolyhedronPaths(sides: number): { outer: string; inner: string; spokes: Array<[number, number, number, number]> } {
  if (sides === 4) {
    return {
      outer: '32,5 58,53 6,53',
      inner: '32,5 32,37 58,53',
      spokes: [[6, 53, 32, 37]],
    };
  }
  if (sides === 6) {
    return {
      outer: '11,11 53,11 53,53 11,53',
      inner: '18,18 46,18 46,46 18,46',
      spokes: [
        [11, 11, 18, 18],
        [53, 11, 46, 18],
        [53, 53, 46, 46],
        [11, 53, 18, 46],
      ],
    };
  }
  if (sides === 8) {
    return {
      outer: '32,4 58,32 32,60 6,32',
      inner: '32,4 44,32 32,60 20,32',
      spokes: [[6, 32, 58, 32]],
    };
  }
  if (sides === 10 || sides === 100) {
    return {
      outer: '32,4 57,26 51,46 32,60 13,46 7,26',
      inner: '32,4 45,28 32,43 19,28',
      spokes: [
        [7, 26, 19, 28],
        [57, 26, 45, 28],
        [32, 43, 32, 60],
      ],
    };
  }
  if (sides === 12) {
    return {
      outer: '32,4 56,16 58,41 39,59 25,59 6,41 8,16',
      inner: '32,16 46,27 41,44 23,44 18,27',
      spokes: [
        [32, 4, 32, 16],
        [56, 16, 46, 27],
        [58, 41, 41, 44],
        [6, 41, 23, 44],
        [8, 16, 18, 27],
      ],
    };
  }
  // Classic icosahedral d20 projection
  return {
    outer: '32,3 57,17.5 57,46.5 32,61 7,46.5 7,17.5',
    inner: '32,13 49,40 15,40',
    spokes: [
      [32, 3, 32, 13],
      [32, 3, 15, 40],
      [32, 3, 49, 40],
      [7, 17.5, 32, 13],
      [57, 17.5, 32, 13],
      [7, 17.5, 15, 40],
      [57, 17.5, 49, 40],
      [7, 46.5, 15, 40],
      [57, 46.5, 49, 40],
      [32, 61, 15, 40],
      [32, 61, 49, 40],
    ],
  };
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
  const [rollPhase, setRollPhase] = useState<RollPhase>('idle');
  const [scrambleValue, setScrambleValue] = useState<number | null>(null);
  const [stagedRecord, setStagedRecord] = useState<DiceRollRecord | null>(null);
  const [tumbleKey, setTumbleKey] = useState(0);
  const timersRef = useRef<number[]>([]);
  const scrambleIntervalRef = useRef<number | null>(null);
  const clatterIntervalRef = useRef<number | null>(null);

  const clearAllTimers = () => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
    if (scrambleIntervalRef.current !== null) {
      window.clearInterval(scrambleIntervalRef.current);
      scrambleIntervalRef.current = null;
    }
    if (clatterIntervalRef.current !== null) {
      window.clearInterval(clatterIntervalRef.current);
      clatterIntervalRef.current = null;
    }
  };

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
    return () => clearAllTimers();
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
  const isAnimating = rollPhase === 'tumble' || rollPhase === 'natural' || rollPhase === 'slam';
  const displayedRecord =
    isAnimating && stagedRecord
      ? stagedRecord
      : pendingRoll
        ? pendingDraft
        : lastManualRoll;
  const outcomeUi = displayedRecord ? getOutcomePresentation(displayedRecord.outcome) : null;
  const dieGeometry = useMemo(
    () => getPolyhedronPaths(parsedExpr?.sides ?? 20),
    [parsedExpr?.sides]
  );

  if (!open) return null;

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const isDramatic = config.animationSpeed === 'dramatic';
  const tumbleMs =
    prefersReducedMotion || config.animationSpeed === 'instant'
      ? 0
      : isDramatic
        ? 1320
        : 700;
  const naturalBeatMs = tumbleMs === 0 ? 0 : isDramatic ? 500 : 280;
  const slamBeatMs = tumbleMs === 0 ? 0 : isDramatic ? 440 : 320;

  const playOutcomeAudio = (outcome: DiceOutcomeBand) => {
    if (!config.soundFx) return;
    if (outcome === 'crit') playDiceSound('crit');
    else if (outcome === 'success') playDiceSound('success');
    else if (outcome === 'fumble') playDiceSound('fumble');
    else if (outcome === 'fail') playDiceSound('fail');
    else playDiceSound('settle');
  };

  const triggerAnimatedRoll = (sendToStory = false) => {
    if (isAnimating || !parsedExpr) return;
    clearAllTimers();

    const numericDc =
      dcDraft.trim() !== '' && /^\d+$/.test(dcDraft.trim())
        ? Number.parseInt(dcDraft.trim(), 10)
        : undefined;

    const performRealRoll = (sendNow: boolean) =>
      onRoll({
        expression: parsedExpr.normalized,
        advantage: config.allowAdvantage ? advantage : 'normal',
        extraModifier: extraMod,
        dc: pendingRoll ? pendingRoll.dc : numericDc,
        label: pendingRoll ? pendingRoll.label : labelDraft.trim() || undefined,
        source: pendingRoll ? 'model' : 'manual',
        sendToStory: sendNow,
      });

    if (tumbleMs <= 0) {
      const rolled = performRealRoll(sendToStory);
      setStagedRecord(rolled);
      setRollPhase('settled');
      if (rolled) playOutcomeAudio(rolled.outcome);
      return;
    }

    setStagedRecord(null);
    setRollPhase('tumble');
    setTumbleKey((k) => k + 1);
    const maxFace = Math.max(2, parsedExpr.sides);
    setScrambleValue(Math.floor(Math.random() * maxFace) + 1);

    if (config.soundFx) {
      playDiceSound('clatter');
      const clatterMs = isDramatic ? 145 : 105;
      clatterIntervalRef.current = window.setInterval(() => {
        playDiceSound('clatter');
      }, clatterMs);
    }

    scrambleIntervalRef.current = window.setInterval(() => {
      setScrambleValue(Math.floor(Math.random() * maxFace) + 1);
    }, 62);

    const endTumbleId = window.setTimeout(() => {
      if (scrambleIntervalRef.current !== null) {
        window.clearInterval(scrambleIntervalRef.current);
        scrambleIntervalRef.current = null;
      }
      if (clatterIntervalRef.current !== null) {
        window.clearInterval(clatterIntervalRef.current);
        clatterIntervalRef.current = null;
      }
      setScrambleValue(null);

      // Commit the real unbiased WebCrypto roll at the exact moment the die lands
      const rolled = performRealRoll(false);
      if (!rolled) {
        setRollPhase('idle');
        return;
      }
      setStagedRecord(rolled);
      setRollPhase('natural');
      if (config.soundFx) playDiceSound('thud');

      const hasMod = rolled.modifier !== 0;

      const afterNaturalId = window.setTimeout(() => {
        if (hasMod) {
          setRollPhase('slam');
          if (config.soundFx) playDiceSound('slam');

          const afterSlamId = window.setTimeout(() => {
            setRollPhase('settled');
            playOutcomeAudio(rolled.outcome);
            if (sendToStory) onSendRecordToStory(rolled);
          }, slamBeatMs);
          timersRef.current.push(afterSlamId);
        } else {
          setRollPhase('settled');
          playOutcomeAudio(rolled.outcome);
          if (sendToStory) onSendRecordToStory(rolled);
        }
      }, naturalBeatMs);

      timersRef.current.push(afterNaturalId);
    }, tumbleMs);

    timersRef.current.push(endTumbleId);
  };

  const isLeft = config.traySide === 'left';
  const naturalTotal = displayedRecord ? displayedRecord.total - displayedRecord.modifier : null;
  const activeDc =
    displayedRecord?.dc !== undefined
      ? displayedRecord.dc
      : pendingRoll?.dc !== undefined
        ? pendingRoll.dc
        : dcDraft.trim() !== '' && /^\d+$/.test(dcDraft.trim())
          ? Number.parseInt(dcDraft.trim(), 10)
          : undefined;
  const dieAnimClass =
    rollPhase === 'tumble' && !prefersReducedMotion
      ? isDramatic
        ? 'stable-dice-tumble-dramatic'
        : 'stable-dice-tumble-snappy'
      : rollPhase === 'natural' && !prefersReducedMotion
        ? 'stable-dice-land'
        : rollPhase === 'slam' && !prefersReducedMotion
          ? 'stable-dice-slam'
          : '';
  const showFlareRing =
    !prefersReducedMotion &&
    (rollPhase === 'slam' ||
      (rollPhase === 'settled' &&
        (displayedRecord?.outcome === 'crit' || displayedRecord?.outcome === 'fumble')));
  const stageNumberText =
    rollPhase === 'tumble'
      ? scrambleValue ?? '…'
      : rollPhase === 'natural' && naturalTotal !== null
        ? naturalTotal
        : displayedRecord
          ? displayedRecord.total
          : parsedExpr
            ? `d${parsedExpr.sides}`
            : '—';
  const stageNumberTone =
    rollPhase === 'tumble'
      ? 'text-[var(--text-primary)]'
      : rollPhase === 'natural' && displayedRecord
        ? displayedRecord.outcome === 'crit'
          ? 'text-emerald-400'
          : displayedRecord.outcome === 'fumble'
            ? 'text-[var(--danger)]'
            : 'text-[var(--text-primary)]'
        : outcomeUi
          ? outcomeUi.textClass
          : 'text-[var(--text-primary)]';
  const ringStrokeColor =
    rollPhase === 'settled' || rollPhase === 'slam'
      ? outcomeUi?.ringColor ?? 'var(--accent)'
      : 'var(--accent)';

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
          {/* BG3-Style 3D Polyhedron Die Stage */}
          <div
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-5 flex flex-col items-center text-center space-y-3 overflow-hidden relative"
            aria-live="polite"
            data-phase={rollPhase}
          >
            {/* Subtle DC Target Label */}
            {activeDc !== undefined && (
              <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                <span>Difficulty Class</span>
                <span className="font-mono-tabular font-bold text-[var(--text-primary)]">
                  DC {activeDc}
                </span>
              </div>
            )}

            <div className="stable-dice-stage-3d relative flex items-center justify-center w-32 h-32">
              {/* Outer DC Target Ring */}
              <svg
                viewBox="0 0 128 128"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 w-32 h-32"
              >
                <circle
                  cx="64"
                  cy="64"
                  r="58"
                  fill="none"
                  stroke="var(--border-subtle)"
                  strokeWidth="1.5"
                  strokeDasharray={activeDc !== undefined ? '5 4' : '2 6'}
                />
                <circle
                  cx="64"
                  cy="64"
                  r="51"
                  fill="none"
                  stroke={ringStrokeColor}
                  strokeWidth="2"
                  strokeOpacity={rollPhase === 'tumble' ? 0.55 : rollPhase === 'settled' ? 0.72 : 0.25}
                />
              </svg>

              {/* Radial Impact Flare Ring */}
              {showFlareRing && (
                <span
                  key={`flare-${tumbleKey}-${rollPhase}`}
                  aria-hidden="true"
                  className="stable-dc-ring-flare pointer-events-none absolute w-24 h-24 rounded-full border-2"
                  style={{ borderColor: ringStrokeColor }}
                />
              )}

              {/* 3D Layered Faceted Polyhedron */}
              <div
                key={`die-${tumbleKey}-${rollPhase === 'tumble' ? 'spin' : rollPhase === 'natural' ? 'land' : rollPhase === 'slam' ? 'slam' : 'rest'}`}
                className={`stable-dice-cube-3d relative flex items-center justify-center w-24 h-24 ${dieAnimClass}`}
              >
                {/* Back shadow facet layer for genuine 3D depth */}
                <svg
                  viewBox="0 0 64 64"
                  aria-hidden="true"
                  className="absolute inset-0 w-24 h-24 text-[var(--accent)]/12 stroke-[var(--border-strong)]"
                  fill="currentColor"
                  strokeWidth="1.2"
                  style={{ transform: 'translate3d(0, 2px, -10px) rotateZ(18deg)' }}
                >
                  <polygon points={dieGeometry.outer} />
                </svg>

                {/* Main sculptural die face */}
                <svg
                  viewBox="0 0 64 64"
                  aria-hidden="true"
                  className="relative w-24 h-24 drop-shadow-[0_8px_16px_rgba(0,0,0,0.42)]"
                  fill="color-mix(in srgb, var(--bg-surface-2) 86%, var(--accent) 14%)"
                  stroke={ringStrokeColor}
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                  style={{ transform: 'translateZ(8px)' }}
                >
                  <polygon points={dieGeometry.outer} />
                  <polygon
                    points={dieGeometry.inner}
                    fill="color-mix(in srgb, var(--accent) 10%, transparent)"
                    strokeOpacity="0.45"
                    strokeWidth="1.1"
                  />
                  {dieGeometry.spokes.map(([x1, y1, x2, y2], idx) => (
                    <line
                      key={idx}
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      strokeOpacity="0.4"
                      strokeWidth="1"
                    />
                  ))}
                </svg>

                {/* Die Number Readout */}
                <span
                  key={`num-${rollPhase}-${stageNumberText}`}
                  data-testid="dice-stage-total"
                  className={`absolute font-mono-tabular text-[1.75rem] leading-none font-bold tracking-tight drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)] ${
                    rollPhase === 'natural' || rollPhase === 'slam' ? 'stable-dice-num-pop' : ''
                  } ${stageNumberTone}`}
                  style={{ transform: 'translateZ(14px)' }}
                >
                  {stageNumberText}
                </span>
              </div>

              {/* Modifier Slam Chip */}
              {rollPhase === 'slam' && displayedRecord && displayedRecord.modifier !== 0 && !prefersReducedMotion && (
                <span
                  aria-hidden="true"
                  className="stable-mod-chip-slam pointer-events-none absolute bottom-1 z-10 rounded-md border border-[var(--accent)] bg-[var(--bg-active)] px-2 py-0.5 font-mono-tabular text-xs font-bold text-[var(--accent)] shadow-lg"
                >
                  {displayedRecord.modifier > 0
                    ? `+${displayedRecord.modifier}`
                    : displayedRecord.modifier}
                </span>
              )}
            </div>

            {/* Phase / Result Readout */}
            {rollPhase === 'tumble' ? (
              <p className="text-[11px] font-medium text-[var(--text-secondary)]">
                Casting {parsedExpr?.normalized || expression}…
              </p>
            ) : rollPhase === 'natural' && displayedRecord ? (
              <div className="space-y-0.5">
                <p className="font-mono-tabular text-xs font-semibold text-[var(--text-primary)]">
                  Natural {naturalTotal}
                </p>
                {displayedRecord.modifier !== 0 && (
                  <p className="text-[10px] font-mono text-[var(--accent)]">
                    Adding modifier {displayedRecord.modifier > 0 ? `+${displayedRecord.modifier}` : displayedRecord.modifier}…
                  </p>
                )}
              </div>
            ) : rollPhase === 'slam' && displayedRecord ? (
              <p className="font-mono-tabular text-xs font-semibold text-[var(--accent)]">
                {naturalTotal} {displayedRecord.modifier > 0 ? `+ ${displayedRecord.modifier}` : `- ${Math.abs(displayedRecord.modifier)}`} = {displayedRecord.total}
              </p>
            ) : displayedRecord ? (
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
