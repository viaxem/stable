import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  FlaskConical,
  Plus,
  Regex,
  Trash2,
  X,
} from 'lucide-react';
import type { RegexPlacement, RegexRule, UserSettings } from '../types/stable';
import { makeId } from '../core/chatTree';
import { applyRegexRules, isSafeRegexPattern } from '../core/prose';
import { SegmentedToggle } from './SegmentedToggle';
import { BetaLabel } from './BetaLabel';

const PLACEMENT_OPTIONS: Array<{ id: RegexPlacement; label: string }> = [
  { id: 'user_input', label: 'User Input' },
  { id: 'ai_output', label: 'AI Output' },
  { id: 'prompt', label: 'Prompt Only' },
  { id: 'display', label: 'Display Only' },
];

interface RegexModalProps {
  settings: UserSettings;
  onUpdateSettings: (next: UserSettings) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

export const RegexModal: React.FC<RegexModalProps> = ({
  settings,
  onUpdateSettings,
  onNotify,
  onClose,
}) => {
  const [rxName, setRxName] = useState('');
  const [rxPattern, setRxPattern] = useState('');
  const [rxFlags, setRxFlags] = useState('gi');
  const [rxReplacement, setRxReplacement] = useState('');
  const [rxPlacements, setRxPlacements] = useState<RegexPlacement[]>(['display']);
  const [rxTestInput, setRxTestInput] = useState(
    'OOC: quick test note\n*She pauses by the doorway.* "Wait—did you hear that?"'
  );
  const [rxTestPlacement, setRxTestPlacement] = useState<RegexPlacement>('display');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const regexRules = settings.regexRules ?? [];
  const rxSafe = !rxPattern.trim() || isSafeRegexPattern(rxPattern);

  const handleAddRegexRule = () => {
    const pattern = rxPattern.trim();
    if (!pattern) return;
    if (!isSafeRegexPattern(pattern)) {
      onNotify('Pattern rejected: unsafe or overly complex regex.');
      return;
    }
    const cleanFlags = rxFlags.replace(/[^gimsuy]/g, '') || 'gi';
    try {
      new RegExp(pattern, cleanFlags);
    } catch {
      onNotify('Invalid regular expression syntax.');
      return;
    }
    const rule: RegexRule = {
      id: makeId('rx'),
      name: rxName.trim() || pattern.slice(0, 24),
      pattern,
      flags: cleanFlags,
      replacement: rxReplacement,
      placements: rxPlacements.length > 0 ? rxPlacements : ['display'],
      enabled: true,
    };
    onUpdateSettings({
      ...settings,
      regexRules: [...regexRules, rule],
    });
    setRxName('');
    setRxPattern('');
    setRxReplacement('');
    onNotify(`Added regex rule "${rule.name}"`);
  };

  const toggleRxPlacement = (placement: RegexPlacement) => {
    setRxPlacements((prev) =>
      prev.includes(placement) ? prev.filter((p) => p !== placement) : [...prev, placement]
    );
  };

  const handleToggleRulePlacement = (ruleId: string, placement: RegexPlacement) => {
    onUpdateSettings({
      ...settings,
      regexRules: regexRules.map((r) => {
        if (r.id !== ruleId) return r;
        const has = r.placements.includes(placement);
        const next = has ? r.placements.filter((p) => p !== placement) : [...r.placements, placement];
        return { ...r, placements: next.length > 0 ? next : [placement] };
      }),
    });
  };

  const liveTestPreview = useMemo(() => {
    const activeRules = [...regexRules];
    const draftPattern = rxPattern.trim();
    let draftError: string | null = null;
    if (draftPattern) {
      if (!rxSafe) {
        draftError = 'Draft pattern blocked by ReDoS guard';
      } else {
        try {
          const cleanFlags = rxFlags.replace(/[^gimsuy]/g, '') || 'gi';
          new RegExp(draftPattern, cleanFlags);
          activeRules.push({
            id: '__draft__',
            name: 'Draft',
            pattern: draftPattern,
            flags: cleanFlags,
            replacement: rxReplacement,
            placements: rxPlacements.length > 0 ? rxPlacements : ['display'],
            enabled: true,
          });
        } catch {
          draftError = 'Draft regex syntax error';
        }
      }
    }
    return {
      output: applyRegexRules(rxTestInput, activeRules, rxTestPlacement),
      draftError,
    };
  }, [regexRules, rxPattern, rxFlags, rxReplacement, rxPlacements, rxSafe, rxTestInput, rxTestPlacement]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Regex rules and tester"
      data-stable-region="modal"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[90dvh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3.5 border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[var(--bg-active)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent)] shrink-0">
              <Regex className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                <span>Regex Rules &amp; Tester</span>
                <BetaLabel title="ReDoS-guarded find and replace rules with live simulation." />
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Transform user input, AI output, prompts, or displayed prose safely.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close regex rules"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Add Rule */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input
                type="text"
                value={rxName}
                onChange={(e) => setRxName(e.target.value)}
                placeholder="Rule name"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <input
                type="text"
                value={rxPattern}
                onChange={(e) => setRxPattern(e.target.value)}
                placeholder="Pattern (e.g. \\bOOC:\\s*)"
                className={`sm:col-span-2 rounded-lg border bg-[var(--bg-input)] px-3 py-2 text-xs font-mono text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none ${
                  rxSafe
                    ? 'border-[var(--border-subtle)] focus:border-[var(--accent)]'
                    : 'border-[var(--danger)]'
                }`}
              />
              <input
                type="text"
                value={rxFlags}
                onChange={(e) => setRxFlags(e.target.value)}
                placeholder="gi"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <input
              type="text"
              value={rxReplacement}
              onChange={(e) => setRxReplacement(e.target.value)}
              placeholder="Replacement text (leave blank to strip matches)"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs font-mono text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />

            {!rxSafe && (
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--danger)]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Nested quantifiers or long patterns are blocked to prevent UI freezes.</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3">
                {PLACEMENT_OPTIONS.map((opt) => (
                  <label
                    key={opt.id}
                    className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer"
                  >
                    <SegmentedToggle
                      ariaLabel={`Placement ${opt.label}`}
                      checked={rxPlacements.includes(opt.id)}
                      onChange={() => toggleRxPlacement(opt.id)}
                    />
                    {opt.label}
                  </label>
                ))}
              </div>
              <button
                type="button"
                onClick={handleAddRegexRule}
                disabled={!rxPattern.trim() || !rxSafe}
                className="min-h-[38px] inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Rule
              </button>
            </div>
          </div>

          {/* Saved Rules */}
          {regexRules.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] text-center py-3">
              No regex rules yet.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)]">
              {regexRules.map((rule) => (
                <div key={rule.id} className="p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <SegmentedToggle
                        checked={rule.enabled}
                        onChange={(checked) =>
                          onUpdateSettings({
                            ...settings,
                            regexRules: regexRules.map((r) =>
                              r.id === rule.id ? { ...r, enabled: checked } : r
                            ),
                          })
                        }
                        ariaLabel={`Enable regex rule ${rule.name}`}
                      />
                      <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                        {rule.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSettings({
                          ...settings,
                          regexRules: regexRules.filter((r) => r.id !== rule.id),
                        })
                      }
                      aria-label={`Delete regex rule ${rule.name}`}
                      className="p-1.5 text-[var(--text-muted)] hover:text-[var(--danger)]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                    /{rule.pattern}/{rule.flags} → &ldquo;{rule.replacement}&rdquo;
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {PLACEMENT_OPTIONS.map((opt) => (
                      <label
                        key={opt.id}
                        className="inline-flex items-center gap-1 text-[10px] text-[var(--text-secondary)] cursor-pointer"
                      >
                        <SegmentedToggle
                          ariaLabel={`Rule placement ${opt.label}`}
                          checked={rule.placements.includes(opt.id)}
                          onChange={() => handleToggleRulePlacement(rule.id, opt.id)}
                        />
                        {opt.label}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Live Regex Tester */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <FlaskConical className="w-4 h-4 text-[var(--accent)]" />
                <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  Live Test Sandbox
                </h3>
              </div>
              <select
                aria-label="Test placement"
                value={rxTestPlacement}
                onChange={(e) => setRxTestPlacement(e.target.value as RegexPlacement)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1 text-[11px] text-[var(--text-primary)]"
              >
                {PLACEMENT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    Simulate: {opt.label}
                  </option>
                ))}
              </select>
            </div>
            {liveTestPreview.draftError && (
              <div className="text-[11px] text-[var(--danger)]">{liveTestPreview.draftError}</div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                  Sample Input
                </label>
                <textarea
                  rows={4}
                  value={rxTestInput}
                  onChange={(e) => setRxTestInput(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 text-xs font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                  Transformed Output
                </label>
                <pre className="min-h-[96px] max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 text-xs font-mono text-[var(--text-secondary)]">
                  {liveTestPreview.output}
                </pre>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
