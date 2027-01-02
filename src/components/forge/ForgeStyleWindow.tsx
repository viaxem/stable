import React, { useMemo, useState } from 'react';
import { AlertTriangle, Code2, Plus, SlidersHorizontal, X } from 'lucide-react';
import {
  inspectCssDiagnostics,
  upsertForgeTokenBlock,
  type ForgeCssTinkerState,
  type ForgeInspectorTarget,
} from '../../core/forge';

interface ForgeStyleWindowProps {
  draftCss: string;
  onChangeCss: (nextCss: string) => void;
  tinker: ForgeCssTinkerState;
  onChangeTinker: (next: ForgeCssTinkerState) => void;
  forbidExternalMedia: boolean;
  inspectedTarget: ForgeInspectorTarget | null;
  onClearInspectedTarget: () => void;
}

type StyleTab = 'visual' | 'code';

export const ForgeStyleWindow: React.FC<ForgeStyleWindowProps> = ({
  draftCss,
  onChangeCss,
  tinker,
  onChangeTinker,
  forbidExternalMedia,
  inspectedTarget,
  onClearInspectedTarget,
}) => {
  const [tab, setTab] = useState<StyleTab>('visual');

  const diagnostics = useMemo(
    () => inspectCssDiagnostics(draftCss, forbidExternalMedia),
    [draftCss, forbidExternalMedia]
  );

  const lineCount = useMemo(() => (draftCss ? draftCss.split('\n').length : 1), [draftCss]);

  const updateTinker = (patch: Partial<ForgeCssTinkerState>) => {
    const next = { ...tinker, ...patch };
    onChangeTinker(next);
    onChangeCss(upsertForgeTokenBlock(draftCss, next));
  };

  const insertRule = (rule: string) => {
    const nextCss = draftCss.trim() ? `${draftCss.trimEnd()}\n\n${rule}\n` : `${rule}\n`;
    onChangeCss(nextCss);
    setTab('code');
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--bg-surface)]">
      {/* Sub-navigation */}
      <div className="shrink-0 px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-header)] flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 p-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)]">
          <button
            type="button"
            onClick={() => setTab('visual')}
            className={`h-6 px-2.5 rounded text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              tab === 'visual'
                ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <SlidersHorizontal className="w-3 h-3" />
            Visual
          </button>
          <button
            type="button"
            onClick={() => setTab('code')}
            className={`h-6 px-2.5 rounded text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              tab === 'code'
                ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Code2 className="w-3 h-3" />
            CSS Code
          </button>
        </div>
        <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)] whitespace-nowrap">
          {lineCount} lines · {draftCss.length} B
        </span>
      </div>

      {/* Inspected Element Bar */}
      {inspectedTarget && (
        <div className="shrink-0 px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-active)]/70 flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <code className="text-[11px] font-mono font-semibold text-[var(--accent)]">
                {inspectedTarget.selector}
              </code>
              <span className="text-[11px] text-[var(--text-secondary)]">
                {' '}· {inspectedTarget.role}
              </span>
            </div>
            <button
              type="button"
              onClick={onClearInspectedTarget}
              aria-label="Clear inspected target"
              className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-mono text-[var(--text-muted)] truncate">
              {inspectedTarget.vars.join(' · ')}
            </span>
            <button
              type="button"
              onClick={() => insertRule(inspectedTarget.starterRule)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[10px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] whitespace-nowrap shrink-0"
            >
              <Plus className="w-2.5 h-2.5 text-[var(--accent)]" />
              Add Rule
            </button>
          </div>
        </div>
      )}

      {/* Diagnostics Banner */}
      {diagnostics.length > 0 && (
        <div className="shrink-0 px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--danger-bg)] text-[var(--danger)] space-y-1">
          {diagnostics.map((msg, i) => (
            <div key={i} className="flex items-start gap-1.5 text-[11px]">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{msg}</span>
            </div>
          ))}
        </div>
      )}

      {/* Body */}
      {tab === 'visual' ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-5">
          {/* Palette Tokens */}
          <div className="space-y-2.5">
            <h3 className="text-[11px] font-semibold text-[var(--text-secondary)]">
              Core Palette
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              {(
                [
                  { key: 'accent', label: 'Accent' },
                  { key: 'bgApp', label: 'Canvas' },
                  { key: 'bgSurface', label: 'Surface' },
                  { key: 'textPrimary', label: 'Text' },
                ] as const
              ).map((item) => (
                <label
                  key={item.key}
                  className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] cursor-pointer hover:border-[var(--border-strong)]"
                >
                  <span className="text-[11px] text-[var(--text-secondary)]">{item.label}</span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-mono tabular-nums text-[var(--text-muted)]">
                      {tinker[item.key]}
                    </span>
                    <input
                      type="color"
                      value={/^#[0-9a-fA-F]{6}$/.test(tinker[item.key]) ? tinker[item.key] : '#d97a5c'}
                      onChange={(e) => updateTinker({ [item.key]: e.target.value })}
                      className="w-5 h-5 rounded border border-[var(--border-strong)] bg-transparent cursor-pointer p-0"
                    />
                  </div>
                </label>
              ))}
            </div>
          </div>

          <hr className="border-[var(--border-subtle)]" />

          {/* Geometry & Depth */}
          <div className="space-y-3">
            <h3 className="text-[11px] font-semibold text-[var(--text-secondary)]">
              Geometry &amp; Surfaces
            </h3>
            {(
              [
                { key: 'bubbleRadiusPx', label: 'Bubble Radius', min: 0, max: 32, step: 1, unit: 'px' },
                { key: 'bubbleMaxWidthPct', label: 'Message Width', min: 60, max: 100, step: 1, unit: '%' },
                { key: 'messageGapPx', label: 'Message Gap', min: 4, max: 32, step: 1, unit: 'px' },
                { key: 'glassBlurPx', label: 'Header Blur', min: 0, max: 28, step: 1, unit: 'px' },
                { key: 'borderAlpha', label: 'Border Strength', min: 0, max: 0.4, step: 0.02, unit: '' },
                { key: 'shadowDepth', label: 'Bubble Shadow', min: 0, max: 50, step: 1, unit: '' },
              ] as const
            ).map((s) => (
              <div key={s.key} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[var(--text-secondary)]">{s.label}</span>
                  <span className="font-mono tabular-nums text-[var(--text-muted)]">
                    {s.key === 'borderAlpha' ? tinker[s.key].toFixed(2) : Math.round(tinker[s.key])}
                    {s.unit}
                  </span>
                </div>
                <input
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step}
                  value={tinker[s.key]}
                  onChange={(e) => updateTinker({ [s.key]: Number(e.target.value) })}
                  className="w-full accent-[var(--accent)] cursor-pointer h-1.5"
                />
              </div>
            ))}
          </div>

          <hr className="border-[var(--border-subtle)]" />

          {/* Reading Rhythm */}
          <div className="space-y-3">
            <h3 className="text-[11px] font-semibold text-[var(--text-secondary)]">
              Prose Rhythm
            </h3>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-secondary)]">Font Size</span>
                <span className="font-mono tabular-nums text-[var(--text-muted)]">
                  {tinker.proseScale.toFixed(1)}px
                </span>
              </div>
              <input
                type="range"
                min={12}
                max={22}
                step={0.5}
                value={tinker.proseScale}
                onChange={(e) => updateTinker({ proseScale: Number(e.target.value) })}
                className="w-full accent-[var(--accent)] cursor-pointer h-1.5"
              />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-secondary)]">Line Height</span>
                <span className="font-mono tabular-nums text-[var(--text-muted)]">
                  {tinker.proseLineHeight.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={1.25}
                max={2.15}
                step={0.05}
                value={tinker.proseLineHeight}
                onChange={(e) => updateTinker({ proseLineHeight: Number(e.target.value) })}
                className="w-full accent-[var(--accent)] cursor-pointer h-1.5"
              />
            </div>
          </div>

          <p className="text-[11px] text-[var(--text-muted)] leading-relaxed pt-1">
            Sliders update a marked token block in the CSS editor so hand-written rules stay untouched.
          </p>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col p-3 gap-2">
          <textarea
            aria-label="Forge CSS draft editor"
            spellCheck={false}
            value={draftCss}
            onChange={(e) => onChangeCss(e.target.value)}
            placeholder="/* Write CSS targeting .stable-* classes or --bg-app, --accent, --text-primary */"
            className="flex-1 min-h-0 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none resize-none"
          />
        </div>
      )}
    </div>
  );
};
