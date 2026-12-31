import React, { useEffect, useRef, useState } from 'react';
import { Check, Layers, Palette, SlidersHorizontal, X } from 'lucide-react';
import type { ThemeId, UserSettings } from '../types/sable';
import { THEME_FAMILIES, isLightTheme } from '../services/storage';
import {
  CUSTOM_CSS_PRESET_META,
  findMatchingCssPresetMeta,
  loadCssPresetBody,
  type CustomCssPreset,
  type CustomCssPresetId,
  type CustomCssPresetMeta,
} from '../core/cssPresetMeta';
import { BUILTIN_FONTS } from '../core/fonts';
import { BetaLabel } from './BetaLabel';
import { SaddlesSection } from './SaddlesSection';

interface ThemePickerModalProps {
  currentTheme: ThemeId;
  currentCustomCss: string;
  settings?: UserSettings;
  onPatchSettings?: (patch: Partial<UserSettings>, notice?: string) => void;
  onSelectTheme: (theme: ThemeId) => void;
  onSelectLayout: (preset: CustomCssPreset) => void;
  onClose: () => void;
}

const LayoutMiniPreview: React.FC<{ kind: CustomCssPresetMeta['previewKind'] }> = ({ kind }) => {
  switch (kind) {
    case 'bubbles':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-xl border border-[var(--border-subtle)] bg-[#000000] p-1.5 flex flex-col justify-between"
        >
          <div className="flex flex-col items-center">
            <span className="w-2.5 h-2.5 rounded-full bg-zinc-500" />
          </div>
          <div className="flex flex-col gap-1">
            <div className="h-2 w-1/2 rounded-full rounded-bl-[2px] bg-[#262629] self-start" />
            <div className="h-2 w-2/5 rounded-full rounded-br-[2px] bg-[#0a84ff] self-end" />
          </div>
        </div>
      );
    case 'relay':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-lg border border-[var(--border-subtle)] bg-[#0b141a] p-1.5 flex flex-col justify-between"
          style={{
            backgroundImage: 'radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px)',
            backgroundSize: '8px 8px',
          }}
        >
          <div className="h-2.5 w-3/5 rounded-md rounded-tl-none bg-[#202c33] self-start" />
          <div className="h-2.5 w-1/2 rounded-md rounded-tr-none bg-[#005c4b] self-end flex items-center justify-end pr-1">
            <span className="text-[6px] text-[#53bdeb] leading-none">✓✓</span>
          </div>
        </div>
      );
    case 'strife':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-md border border-[var(--border-subtle)] bg-[#313338] overflow-hidden flex"
        >
          <div className="w-1/4 bg-[#2b2d31] p-1 flex flex-col gap-1 border-r border-black/20">
            <span className="h-1.5 w-full rounded-sm bg-[#5865f2]" />
            <span className="h-1 w-3/4 rounded-sm bg-zinc-500/50" />
          </div>
          <div className="flex-1 p-1.5 flex flex-col justify-between">
            <div className="flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-[#5865f2]" />
              <span className="h-1.5 w-1/2 rounded-sm bg-zinc-300/70" />
            </div>
            <div className="h-2.5 w-full rounded-sm bg-[#383a40]" />
          </div>
        </div>
      );
    case 'telegraph':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-lg border border-[var(--border-subtle)] p-1.5 flex flex-col justify-between"
          style={{
            backgroundImage: 'linear-gradient(135deg, #162638 0%, #0e1621 60%, #1b3145 100%)',
          }}
        >
          <div className="h-2.5 w-3/5 rounded-lg rounded-bl-[2px] bg-[#182533] self-start" />
          <div className="h-2.5 w-1/2 rounded-lg rounded-br-[2px] bg-[#2b5278] self-end" />
        </div>
      );
    case 'manuscript':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-sm border border-[var(--border-strong)] bg-[var(--bg-app)] p-2 flex flex-col justify-center gap-1"
        >
          <div className="h-1 w-1/4 bg-[var(--accent)]/80" />
          <div className="h-1 w-full bg-[var(--text-muted)]/55" />
          <div className="h-px w-full bg-[var(--border-strong)] my-0.5" />
          <div className="h-1 w-4/5 bg-[var(--text-muted)]/40" />
        </div>
      );
    case 'wireframe':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-none border border-dashed border-[var(--accent)]/60 bg-[var(--bg-app)] p-1.5 flex flex-col justify-between gap-1 relative overflow-hidden"
          style={{
            backgroundImage:
              'linear-gradient(to right, color-mix(in srgb, var(--accent) 16%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in srgb, var(--accent) 16%, transparent) 1px, transparent 1px)',
            backgroundSize: '8px 8px',
          }}
        >
          <div className="h-2 w-full border border-[var(--border-strong)] bg-transparent flex items-center justify-between px-1">
            <span className="h-1 w-4 bg-[var(--accent)]" />
            <span className="h-1 w-3 border border-[var(--text-muted)]/60" />
          </div>
          <div className="flex gap-1 items-center">
            <div className="h-4 flex-1 border border-dashed border-[var(--border-strong)] bg-transparent" />
            <div className="h-4 w-1/3 border border-[var(--accent)] bg-transparent" />
          </div>
        </div>
      );
    case 'liquid':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-xl border border-[var(--text-primary)]/20 bg-[var(--bg-app)] p-1.5 flex flex-col justify-between gap-1 overflow-hidden relative"
          style={{
            backgroundImage:
              'radial-gradient(ellipse 75% 65% at 18% 15%, color-mix(in srgb, var(--accent) 42%, transparent), transparent 65%), radial-gradient(ellipse 65% 65% at 85% 85%, color-mix(in srgb, var(--accent-soft) 32%, transparent), transparent 65%)',
          }}
        >
          <div
            className="h-2.5 w-full rounded-full border border-[var(--text-primary)]/25"
            style={{
              background: 'color-mix(in srgb, var(--text-primary) 16%, transparent)',
            }}
          />
          <div className="flex gap-1 items-end">
            <div
              className="h-4 flex-1 rounded-lg border border-[var(--text-primary)]/20"
              style={{ background: 'color-mix(in srgb, var(--bg-surface) 78%, transparent)' }}
            />
            <div className="h-3 w-1/3 rounded-full bg-[var(--accent)]/45 border border-[var(--text-primary)]/25" />
          </div>
        </div>
      );
    case 'rail':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-app)] overflow-hidden flex"
        >
          <div className="w-1/4 h-full bg-[var(--bg-header)] border-r border-[var(--border-strong)] p-1 flex flex-col gap-1">
            <div className="h-1.5 w-full rounded-sm bg-[var(--accent)]/85" />
            <div className="h-1 w-4/5 rounded-sm bg-[var(--text-muted)]/40" />
            <div className="h-1 w-3/4 rounded-sm bg-[var(--text-muted)]/35" />
          </div>
          <div className="flex-1 p-1.5 flex flex-col justify-between gap-1">
            <div className="h-1.5 w-3/5 rounded-sm bg-[var(--text-muted)]/40" />
            <div className="h-3.5 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)]" />
          </div>
        </div>
      );
    case 'dock':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-1.5 flex flex-col justify-between gap-1"
        >
          <div className="flex flex-col gap-1">
            <div className="h-2 w-3/5 rounded-full rounded-bl-sm bg-[var(--bg-surface)] border border-[var(--border-subtle)] self-start" />
            <div className="h-2 w-1/2 rounded-full rounded-br-sm bg-[var(--accent)]/55 self-end" />
          </div>
          <div className="h-2.5 w-3/4 mx-auto rounded-full border border-[var(--border-strong)] bg-[var(--bg-header)] flex items-center justify-center gap-1 px-1.5">
            <span className="h-1.5 w-3 rounded-full bg-[var(--accent)]" />
            <span className="h-1 w-2 rounded-full bg-[var(--text-muted)]/45" />
            <span className="h-1 w-2 rounded-full bg-[var(--text-muted)]/45" />
          </div>
        </div>
      );
    case 'vellum':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg-app)] p-1.5 flex flex-col justify-between gap-1"
        >
          <div className="h-1 w-2/5 rounded-full bg-[var(--accent)]/75 mx-auto" />
          <div className="space-y-1 w-3/4 mx-auto">
            <div className="h-1 w-full bg-[var(--text-muted)]/45" />
            <div className="h-1 w-4/5 bg-[var(--text-muted)]/35" />
          </div>
          <div className="h-px w-full bg-[var(--border-strong)]" />
        </div>
      );
    case 'terminal':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-[2px] border border-[var(--accent)]/55 bg-[var(--bg-app)] px-2 py-1.5 flex flex-col justify-center gap-0.5 font-mono text-[8px] leading-tight text-[var(--accent)]"
        >
          <span>[STABLE]</span>
          <span className="text-[var(--text-secondary)]">&gt; ready_</span>
        </div>
      );
    case 'prism':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-[3px] border border-[var(--border-strong)] bg-[var(--bg-app)] p-1.5 flex items-center gap-1.5"
        >
          <div
            className="h-full w-1/2 rounded-[2px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
            style={{ boxShadow: '2px 2px 0 var(--accent)' }}
          />
          <div
            className="h-5 flex-1 rounded-[2px] border border-[var(--border-strong)] bg-[var(--accent)]/35"
            style={{ boxShadow: '2px 2px 0 var(--border-strong)' }}
          />
        </div>
      );
    case 'tactile':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-2xl bg-[var(--bg-app)] p-1.5 flex items-center gap-1.5"
        >
          <div className="h-full w-1/2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
          <div className="h-6 flex-1 rounded-full bg-[var(--bg-surface-2)] border border-[var(--border-subtle)]" />
        </div>
      );
    case 'stage':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-lg border border-[var(--accent)]/40 bg-[var(--bg-app)] p-1.5 flex flex-col justify-between"
          style={{
            backgroundImage:
              'radial-gradient(ellipse 70% 80% at 50% 10%, color-mix(in srgb, var(--accent) 26%, transparent), transparent 72%)',
          }}
        >
          <div className="h-2 w-1/3 rounded-full bg-[var(--accent)]/60" />
          <div className="h-3.5 w-full rounded-md bg-[var(--bg-surface)] border border-[var(--accent)]/35" />
        </div>
      );
    case 'ink':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-lg bg-[var(--bg-app)] p-2 flex flex-col justify-center gap-1.5"
        >
          <div className="h-1 w-2/5 rounded-full bg-[var(--accent)]/55" />
          <div className="h-1 w-full rounded-full bg-[var(--text-muted)]/30" />
          <div className="h-1 w-3/4 rounded-full bg-[var(--text-muted)]/22" />
        </div>
      );
    case 'ledger':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-sm border border-[var(--border-strong)] border-l-[3px] border-l-[var(--accent)] bg-[var(--bg-surface)] p-1.5 flex flex-col justify-between"
        >
          <div className="flex gap-1 border-b border-[var(--border-subtle)] pb-1">
            <span className="h-1.5 w-5 rounded-[1px] bg-[var(--accent)]/85" />
            <span className="h-1.5 w-4 rounded-[1px] bg-[var(--text-muted)]/35" />
          </div>
          <div className="h-1.5 w-4/5 bg-[var(--text-muted)]/40" />
        </div>
      );
    case 'broadsheet':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-none border border-[var(--border-strong)] bg-[var(--bg-app)] p-1.5 flex flex-col gap-1"
        >
          <div className="border-b-2 border-[var(--text-primary)] pb-0.5 flex items-center justify-between">
            <span className="h-1.5 w-1/2 bg-[var(--text-primary)]" />
            <span className="h-1 w-4 bg-[var(--accent)]" />
          </div>
          <div className="flex gap-1.5 flex-1">
            <div className="flex-1 border-r border-[var(--border-subtle)] pr-1 flex flex-col gap-0.5">
              <span className="h-1 w-full bg-[var(--text-muted)]/55" />
              <span className="h-1 w-4/5 bg-[var(--text-muted)]/40" />
            </div>
            <div className="flex-1 flex flex-col gap-0.5">
              <span className="h-1 w-full bg-[var(--text-muted)]/50" />
              <span className="h-1 w-3/5 bg-[var(--text-muted)]/35" />
            </div>
          </div>
        </div>
      );
    case 'cyberdeck':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-none border border-[var(--accent)]/70 bg-[#070b10] p-1.5 flex flex-col justify-between"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(34,211,238,0.12) 1px, transparent 1px), linear-gradient(to bottom, rgba(34,211,238,0.12) 1px, transparent 1px)',
            backgroundSize: '8px 8px',
          }}
        >
          <div className="flex items-center justify-between">
            <span className="h-1 w-7 bg-[#22d3ee]" />
            <span className="h-1 w-3 bg-[#f43f5e]" />
          </div>
          <div className="h-3 w-full border border-[#22d3ee]/50 bg-[#0d1520]/90" />
        </div>
      );
    case 'splitdeck':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden flex"
        >
          <div className="w-4 h-full bg-[var(--bg-header)] border-r border-[var(--border-subtle)] flex flex-col items-center justify-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)]/40" />
          </div>
          <div className="flex-1 p-1.5 flex flex-col justify-between">
            <div className="h-3.5 w-full rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
            <div className="h-2.5 w-4/5 mx-auto rounded-full bg-[var(--accent)]/30" />
          </div>
        </div>
      );
    case 'zine':
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-app)] p-1.5 flex flex-col justify-between"
        >
          <div className="h-2.5 w-3/4 rounded-sm bg-[var(--accent)]/85" />
          <div className="flex gap-1">
            <span className="h-3 flex-1 rounded-md bg-[var(--bg-surface-2)]" />
            <span className="h-3 w-1/3 rounded-full bg-[var(--text-primary)]/20" />
          </div>
        </div>
      );
    case 'classic':
    default:
      return (
        <div
          aria-hidden="true"
          className="h-11 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-1.5 flex flex-col justify-between"
        >
          <div className="h-2 w-1/2 rounded-sm bg-[var(--bg-header)] border border-[var(--border-subtle)]" />
          <div className="flex gap-1">
            <div className="h-3.5 w-1/2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
            <div className="h-3.5 w-1/2 rounded-md bg-[var(--bg-active)] border border-[var(--border-subtle)]" />
          </div>
        </div>
      );
  }
};

export const ThemePickerModal: React.FC<ThemePickerModalProps> = ({
  currentTheme,
  currentCustomCss,
  settings,
  onPatchSettings,
  onSelectTheme,
  onSelectLayout,
  onClose,
}) => {
  const activeLayout = findMatchingCssPresetMeta(currentCustomCss);
  const isCustomModified = Boolean(currentCustomCss.trim()) && !activeLayout;
  const selectSeqRef = useRef(0);
  const [loadingLayoutId, setLoadingLayoutId] = useState<CustomCssPresetId | null>(null);
  const showSaddlesTab = Boolean(settings && onPatchSettings);
  const [activeTab, setActiveTab] = useState<'themes' | 'layouts' | 'saddles'>('themes');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      selectSeqRef.current += 1;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const handleSelectLayout = (meta: CustomCssPresetMeta) => {
    const reqId = ++selectSeqRef.current;
    const { length: _len, hashA: _a, hashB: _b, ...base } = meta;
    if (meta.id === 'studio-classic') {
      setLoadingLayoutId(null);
      onSelectLayout({ ...base, css: '' });
      return;
    }
    setLoadingLayoutId(meta.id);
    void loadCssPresetBody(meta.id)
      .then((css) => {
        if (selectSeqRef.current !== reqId) return;
        setLoadingLayoutId(null);
        onSelectLayout({ ...base, css });
      })
      .catch(() => {
        if (selectSeqRef.current !== reqId) return;
        setLoadingLayoutId(null);
      });
  };

  const messengerPresets = CUSTOM_CSS_PRESET_META.filter((p) => p.isAppClone);
  const classicPresets = CUSTOM_CSS_PRESET_META.filter((p) => !p.isAppClone);

  const fontLabelById = new Map(BUILTIN_FONTS.map((f) => [f.id, f.label]));

  const renderLayoutCardMeta = (preset: CustomCssPresetMeta) => {
    const useLight =
      currentTheme === 'layout-default'
        ? Boolean(preset.defaultPalette.isLight)
        : isLightTheme(currentTheme);
    const prose = preset.defaultProseColors[useLight ? 'light' : 'dark'];
    const fontLabel = fontLabelById.get(preset.defaultFontId) ?? preset.defaultFontId;
    return (
      <div className="mt-1.5 pt-1.5 border-t border-[var(--border-subtle)]/70 flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
        <span className="truncate">{fontLabel}</span>
        <span className="inline-flex items-center gap-1 shrink-0" aria-hidden="true">
          <span
            className="w-2 h-2 rounded-full border border-black/25"
            style={{ backgroundColor: prose.quoteColor }}
            title={`Quotes ${prose.quoteColor}`}
          />
          <span
            className="w-2 h-2 rounded-full border border-black/25"
            style={{ backgroundColor: prose.actionColor }}
            title={`Actions ${prose.actionColor}`}
          />
          <span
            className="w-2 h-2 rounded-full border border-black/25"
            style={{ backgroundColor: prose.codeColor }}
            title={`Code ${prose.codeColor}`}
          />
        </span>
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Customize saddles, themes, and layouts"
      data-stable-region="modal"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="stable-modal-panel w-full max-w-3xl max-h-[90dvh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3.5 border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--bg-active)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent)]">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
                Customize
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Pick a full-app Saddle shell, pair any Dark/Light theme, and layer any messenger, reader, or studio layout.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close customize modal"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs: Themes | Layouts | Saddles */}
        <div
          role="tablist"
          aria-label="Customize categories"
          className="flex items-center gap-1 px-5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/60 shrink-0"
        >
          {(
            [
              { id: 'themes', label: 'Themes', icon: <Palette className="w-3.5 h-3.5" /> },
              { id: 'layouts', label: 'Layouts', icon: <Layers className="w-3.5 h-3.5" /> },
              ...(showSaddlesTab
                ? [{ id: 'saddles', label: 'Saddles', icon: <SlidersHorizontal className="w-3.5 h-3.5" /> }]
                : []),
            ] as Array<{ id: 'themes' | 'layouts' | 'saddles'; label: string; icon: React.ReactNode }>
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`customize-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
          {/* Saddles tab */}
          {activeTab === 'saddles' && settings && onPatchSettings && (
            <SaddlesSection settings={settings} onPatchSettings={onPatchSettings} />
          )}

          {/* Themes tab — Clean paired family cards with inline Dark|Light toggle */}
          {activeTab === 'themes' && (
          <section aria-label="Themes" className="space-y-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                <Palette className="w-3.5 h-3.5 text-[var(--accent)]" />
                Themes
              </h3>
              <span className="text-[11px] text-[var(--text-muted)]">
                {THEME_FAMILIES.length} families · Dark / Light paired
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {THEME_FAMILIES.map((fam) => {
                const isDarkSelected = currentTheme === fam.darkId;
                const isLightSelected = currentTheme === fam.lightId;
                const familyActive = isDarkSelected || isLightSelected;
                const showingLight = isLightSelected;
                const swatches =
                  fam.id === 'layout-default' && activeLayout
                    ? showingLight
                      ? activeLayout.lightPalette?.swatches ?? fam.lightSwatches
                      : activeLayout.defaultPalette.swatches
                    : showingLight
                      ? fam.lightSwatches
                      : fam.darkSwatches;
                const description =
                  fam.id === 'layout-default' && activeLayout && activeLayout.id !== 'studio-classic'
                    ? `${activeLayout.label} signature palette — adapts automatically when switching layouts.`
                    : fam.description;

                return (
                  <div
                    key={fam.id}
                    data-testid={`theme-family-${fam.id}`}
                    className={`stable-picker-card rounded-xl border p-3 transition-colors ${
                      familyActive
                        ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectTheme(familyActive ? currentTheme : fam.darkId)}
                        className="flex items-center gap-2 min-w-0 text-left"
                      >
                        <div className="flex items-center gap-1 shrink-0">
                          {swatches.map((hex, sIdx) => (
                            <span
                              key={sIdx}
                              className="w-3 h-3 rounded-full border border-black/25"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                        <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                          {fam.label}
                        </span>
                        {fam.badge && (
                          <span className="text-[10px] font-medium text-[var(--accent)] shrink-0">
                            {fam.badge}
                          </span>
                        )}
                      </button>

                      <div
                        role="group"
                        aria-label={`${fam.label} mode`}
                        className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5 shrink-0"
                      >
                        <button
                          type="button"
                          data-testid={`theme-option-${fam.darkId}`}
                          aria-pressed={isDarkSelected}
                          onClick={() => onSelectTheme(fam.darkId)}
                          className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors whitespace-nowrap ${
                            isDarkSelected
                              ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {fam.modeLabels[0]}
                        </button>
                        <button
                          type="button"
                          data-testid={`theme-option-${fam.lightId}`}
                          aria-pressed={isLightSelected}
                          onClick={() => onSelectTheme(fam.lightId)}
                          className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors whitespace-nowrap ${
                            isLightSelected
                              ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {fam.modeLabels[1]}
                        </button>
                      </div>
                    </div>
                    <p className="mt-1.5 text-[11px] text-[var(--text-muted)] leading-snug">
                      {description}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>
          )}

          {/* Layouts tab */}
          {activeTab === 'layouts' && (
          <>
          {/* Messenger & Reader Layouts Section */}
          <section
            aria-label="Messenger and reader layouts"
            className="space-y-2.5"
          >
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                <Layers className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>Messenger &amp; Reader Layouts</span>
                <BetaLabel title="Full-immersion messenger and reader layouts with dual Dark/Light palettes, curated fonts, and formatting colors." />
              </h3>
              <span className="text-[11px] text-[var(--text-muted)]">
                Centered header, bubble tails &amp; channel chrome
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {messengerPresets.map((preset) => {
                const selected = activeLayout?.id === preset.id;
                const loading = loadingLayoutId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`layout-option-${preset.id}`}
                    aria-pressed={selected}
                    aria-busy={loading}
                    onClick={() => handleSelectLayout(preset)}
                    className={`stable-picker-card rounded-xl border p-2.5 text-left transition-colors flex flex-col gap-2 ${
                      selected
                        ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <LayoutMiniPreview kind={preset.previewKind} />
                    <div className="min-w-0 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                            {preset.label}
                          </span>
                          {selected && <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />}
                        </div>
                        <p className="text-[10px] text-[var(--accent)]/90 truncate">{preset.tagline}</p>
                        <p className="mt-0.5 text-[10px] leading-snug text-[var(--text-muted)] line-clamp-2">
                          {preset.description}
                        </p>
                      </div>
                      {renderLayoutCardMeta(preset)}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Studio Layouts Section */}
          <section
            aria-label="Studio layouts"
            className="space-y-2.5 pt-5 border-t border-[var(--border-subtle)]"
          >
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                <Layers className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>Studio Layouts</span>
              </h3>
              <span className="text-[11px] text-[var(--text-muted)]">
                {isCustomModified
                  ? 'Custom stylesheet active · pick one to replace'
                  : 'Optimized GPU scroll performance'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {classicPresets.map((preset) => {
                const selected = activeLayout?.id === preset.id;
                const loading = loadingLayoutId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`layout-option-${preset.id}`}
                    aria-pressed={selected}
                    aria-busy={loading}
                    onClick={() => handleSelectLayout(preset)}
                    className={`stable-picker-card rounded-xl border p-2.5 text-left transition-colors flex flex-col gap-2 ${
                      selected
                        ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <LayoutMiniPreview kind={preset.previewKind} />
                    <div className="min-w-0 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                            {preset.label}
                          </span>
                          {selected && <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />}
                        </div>
                        <p className="text-[10px] text-[var(--accent)]/90 truncate">{preset.tagline}</p>
                        <p className="mt-0.5 text-[10px] leading-snug text-[var(--text-muted)] line-clamp-2">
                          {preset.description}
                        </p>
                      </div>
                      {renderLayoutCardMeta(preset)}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
          </>
          )}
        </div>
      </div>
    </div>
  );
};
