import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Blocks,
  BookMarked,
  Check,
  Columns2,
  Eye,
  Maximize2,
  Minimize2,
  Move,
  Palette,
  RotateCcw,
  X,
} from 'lucide-react';
import type { ThemeId, UserSettings } from '../../types/sable';
import {
  DEFAULT_FORGE_TINKER,
  STARTER_FORGE_WIDGETS,
  parseForgeTinkerFromCss,
  type ForgeCssTinkerState,
  type ForgeInspectorTarget,
  type ForgeLayoutMode,
  type ForgeSnapshot,
  type ForgeWidgetDef,
  type ForgeWindowId,
  type forgeWidgetToTackRoomManifest,
} from '../../core/forge';
import { VirtualStablePreview } from './VirtualStablePreview';
import { ForgeStyleWindow } from './ForgeStyleWindow';
import { ForgeWidgetMaker } from './ForgeWidgetMaker';
import { ForgeBlueprintsWindow } from './ForgeBlueprintsWindow';

interface FloatingPos {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface TheForgeModalProps {
  settings: UserSettings;
  onApply: (patch: {
    customCss: string;
    customCssDisabled: boolean;
    forgeWidgets: ForgeWidgetDef[];
  }) => void;
  onSaveWidgetToTackRoom?: (manifest: ReturnType<typeof forgeWidgetToTackRoomManifest>) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

const WINDOW_META: Record<
  ForgeWindowId,
  { label: string; icon: React.FC<{ className?: string }> }
> = {
  preview: { label: 'Preview', icon: Eye },
  style: { label: 'Style', icon: Palette },
  widgets: { label: 'Widgets', icon: Blocks },
  blueprints: { label: 'Blueprints', icon: BookMarked },
};

const INITIAL_FLOAT_POS: Record<Exclude<ForgeWindowId, 'preview'>, FloatingPos> = {
  style: { x: 28, y: 76, w: 380, h: 540 },
  widgets: { x: 76, y: 112, w: 420, h: 520 },
  blueprints: { x: 124, y: 92, w: 400, h: 500 },
};

export const TheForgeModal: React.FC<TheForgeModalProps> = ({
  settings,
  onApply,
  onSaveWidgetToTackRoom,
  onNotify,
  onClose,
}) => {
  const baseCss = settings.customCss || '';
  const baseWidgets = useMemo(
    () =>
      settings.forgeWidgets && settings.forgeWidgets.length > 0
        ? settings.forgeWidgets
        : STARTER_FORGE_WIDGETS,
    [settings.forgeWidgets]
  );

  // Safe Draft state — never mutates live app until user clicks Apply
  const [draftCss, setDraftCss] = useState(baseCss);
  const [draftCssDisabled, setDraftCssDisabled] = useState(Boolean(settings.customCssDisabled));
  const [draftWidgets, setDraftWidgets] = useState<ForgeWidgetDef[]>(baseWidgets);
  const [activeWidgetId, setActiveWidgetId] = useState<string | null>(baseWidgets[0]?.id ?? null);
  const [previewTheme, setPreviewTheme] = useState<ThemeId>(settings.theme);
  const [tinker, setTinker] = useState<ForgeCssTinkerState>(() =>
    parseForgeTinkerFromCss(baseCss, DEFAULT_FORGE_TINKER)
  );
  const [mockVars, setMockVars] = useState<Record<string, string>>({
    hp: '78',
    hp_max: '100',
    focus: '42',
    focus_max: '60',
    marks: '240',
    stealth: 'on',
    location: 'Rainy Pier',
    trust: '68',
    mood: 'Guarded',
  });
  const [inspectedTarget, setInspectedTarget] = useState<ForgeInspectorTarget | null>(null);
  const [snapshots, setSnapshots] = useState<ForgeSnapshot[]>([]);

  // Multi-window dock/float manager
  const [layoutMode, setLayoutMode] = useState<ForgeLayoutMode>('split');
  const [openWindows, setOpenWindows] = useState<Record<ForgeWindowId, boolean>>({
    preview: true,
    style: true,
    widgets: false,
    blueprints: false,
  });
  const [floatingWindows, setFloatingWindows] = useState<Record<string, FloatingPos>>({});
  const [activeDockedTab, setActiveDockedTab] = useState<Exclude<ForgeWindowId, 'preview'>>('style');
  const [mobileTab, setMobileTab] = useState<ForgeWindowId>('preview');
  const [splitPct, setSplitPct] = useState(36);
  const dragRef = useRef<{
    kind: 'split' | 'float';
    winId?: Exclude<ForgeWindowId, 'preview'>;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origPct: number;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const hasChanges = useMemo(() => {
    if (draftCss !== baseCss) return true;
    if (draftCssDisabled !== Boolean(settings.customCssDisabled)) return true;
    if (JSON.stringify(draftWidgets) !== JSON.stringify(baseWidgets)) return true;
    return false;
  }, [draftCss, baseCss, draftCssDisabled, settings.customCssDisabled, draftWidgets, baseWidgets]);

  // Global Escape handler
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Window drag & split resize pointer tracking
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (drag.kind === 'split' && containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        const deltaPct = ((e.clientX - drag.startX) / Math.max(1, rect.width)) * 100;
        setSplitPct(Math.max(24, Math.min(58, drag.origPct + deltaPct)));
      } else if (drag.kind === 'float' && drag.winId) {
        const nextX = Math.max(8, drag.origX + (e.clientX - drag.startX));
        const nextY = Math.max(56, drag.origY + (e.clientY - drag.startY));
        setFloatingWindows((prev) => {
          const cur = prev[drag.winId!] ?? INITIAL_FLOAT_POS[drag.winId!];
          return { ...prev, [drag.winId!]: { ...cur, x: nextX, y: nextY } };
        });
      }
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  const applyLayoutPreset = (mode: ForgeLayoutMode) => {
    setLayoutMode(mode);
    setFloatingWindows({});
    if (mode === 'split') {
      setOpenWindows({ preview: true, style: true, widgets: false, blueprints: false });
      setActiveDockedTab('style');
      setSplitPct(36);
    } else if (mode === 'preview-focus') {
      setOpenWindows({ preview: true, style: false, widgets: false, blueprints: false });
    } else if (mode === 'widget-forge') {
      setOpenWindows({ preview: true, style: false, widgets: true, blueprints: false });
      setActiveDockedTab('widgets');
      setSplitPct(40);
    }
  };

  const toggleWindow = (id: ForgeWindowId) => {
    setOpenWindows((prev) => {
      const nextVal = !prev[id];
      const next = { ...prev, [id]: nextVal };
      if (id !== 'preview' && nextVal && !floatingWindows[id]) {
        setActiveDockedTab(id);
      }
      if (!next.preview && !next.style && !next.widgets && !next.blueprints) {
        next.preview = true;
      }
      return next;
    });
    if (id !== 'preview') setMobileTab(id);
    else setMobileTab('preview');
  };

  const toggleFloat = (id: Exclude<ForgeWindowId, 'preview'>) => {
    setFloatingWindows((prev) => {
      if (prev[id]) {
        const copy = { ...prev };
        delete copy[id];
        setActiveDockedTab(id);
        return copy;
      }
      return { ...prev, [id]: INITIAL_FLOAT_POS[id] };
    });
  };

  const handleInspectTarget = useCallback((target: ForgeInspectorTarget) => {
    setInspectedTarget(target);
    setOpenWindows((prev) => ({ ...prev, style: true }));
    setActiveDockedTab('style');
    setMobileTab('style');
  }, []);

  const handleRevert = () => {
    setDraftCss(baseCss);
    setDraftCssDisabled(Boolean(settings.customCssDisabled));
    setDraftWidgets(baseWidgets);
    setTinker(parseForgeTinkerFromCss(baseCss, DEFAULT_FORGE_TINKER));
    setInspectedTarget(null);
    onNotify('Reverted Forge draft to live stylesheet');
  };

  const handleApply = () => {
    onApply({
      customCss: draftCss,
      customCssDisabled: draftCssDisabled,
      forgeWidgets: draftWidgets,
    });
    onNotify('Applied Forge changes to Stable');
  };

  const handleSaveSnapshot = (label: string) => {
    setSnapshots((prev) => [
      {
        id: `snap-${Date.now()}`,
        label,
        createdAt: Date.now(),
        css: draftCss,
        widgetCount: draftWidgets.length,
      },
      ...prev.slice(0, 19),
    ]);
    onNotify(`Saved snapshot "${label}"`);
  };

  const dockedToolIds = (['style', 'widgets', 'blueprints'] as const).filter(
    (id) => openWindows[id] && !floatingWindows[id]
  );
  const effectiveDockedTab = dockedToolIds.includes(activeDockedTab)
    ? activeDockedTab
    : dockedToolIds[0] ?? null;

  const renderToolContent = (id: Exclude<ForgeWindowId, 'preview'>) => {
    if (id === 'style') {
      return (
        <ForgeStyleWindow
          draftCss={draftCss}
          onChangeCss={setDraftCss}
          tinker={tinker}
          onChangeTinker={setTinker}
          forbidExternalMedia={settings.forbidExternalMedia}
          inspectedTarget={inspectedTarget}
          onClearInspectedTarget={() => setInspectedTarget(null)}
        />
      );
    }
    if (id === 'widgets') {
      return (
        <ForgeWidgetMaker
          widgets={draftWidgets}
          activeWidgetId={activeWidgetId}
          onSelectWidget={setActiveWidgetId}
          onChangeWidgets={setDraftWidgets}
          mockVars={mockVars}
          onUpdateMockVar={(k, v) => setMockVars((prev) => ({ ...prev, [k]: v }))}
          onExportToTackRoom={onSaveWidgetToTackRoom}
          onNotify={onNotify}
        />
      );
    }
    return (
      <ForgeBlueprintsWindow
        baseCss={baseCss}
        draftCss={draftCss}
        customCssDisabled={draftCssDisabled}
        onToggleCustomCssDisabled={setDraftCssDisabled}
        onReplaceDraftCss={(nextCss, label) => {
          setDraftCss(nextCss);
          setTinker(parseForgeTinkerFromCss(nextCss, tinker));
          onNotify(`Loaded ${label} into Forge draft`);
        }}
        onInsertSnippet={(snippet, label) => {
          setDraftCss((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${snippet}\n` : `${snippet}\n`));
          onNotify(`Appended ${label} to draft`);
        }}
        snapshots={snapshots}
        onSaveSnapshot={handleSaveSnapshot}
        onRestoreSnapshot={(snap) => {
          setDraftCss(snap.css);
          setTinker(parseForgeTinkerFromCss(snap.css, tinker));
          onNotify(`Restored "${snap.label}"`);
        }}
        onNotify={onNotify}
      />
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="The Forge customization studio"
      data-testid="the-forge-modal"
      className="fixed inset-0 z-[120] flex flex-col bg-[var(--bg-app)] text-[var(--text-primary)] overflow-hidden"
    >
      {/* Top 3-Zone Studio Bar */}
      <header className="shrink-0 h-12 px-3 sm:px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-header)] flex items-center justify-between gap-3">
        {/* Zone 1: Wordmark + quiet draft state */}
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="font-display text-base font-semibold tracking-tight whitespace-nowrap shrink-0">
            The Forge
          </h1>
          <span className="hidden sm:inline text-[11px] text-[var(--text-muted)] whitespace-nowrap">
            · {hasChanges ? 'Unsaved draft' : 'Synced'}
          </span>
        </div>

        {/* Zone 2: Desktop Window Toggles & Quick Layouts */}
        <div className="hidden lg:flex items-center gap-3">
          <div className="inline-flex items-center gap-1 p-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)]">
            {(['preview', 'style', 'widgets', 'blueprints'] as ForgeWindowId[]).map((id) => {
              const Meta = WINDOW_META[id];
              const Icon = Meta.icon;
              const active = openWindows[id];
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleWindow(id)}
                  className={`h-7 px-2.5 rounded-md text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {Meta.label}
                </button>
              );
            })}
          </div>

          <div className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
            <button
              type="button"
              onClick={() => applyLayoutPreset('split')}
              className={`h-7 px-2 rounded hover:text-[var(--text-primary)] whitespace-nowrap ${
                layoutMode === 'split' ? 'text-[var(--text-primary)] underline underline-offset-4' : ''
              }`}
            >
              Split
            </button>
            <button
              type="button"
              onClick={() => applyLayoutPreset('widget-forge')}
              className={`h-7 px-2 rounded hover:text-[var(--text-primary)] whitespace-nowrap ${
                layoutMode === 'widget-forge' ? 'text-[var(--text-primary)] underline underline-offset-4' : ''
              }`}
            >
              Widget Forge
            </button>
            <button
              type="button"
              onClick={() => applyLayoutPreset('preview-focus')}
              className={`h-7 px-2 rounded hover:text-[var(--text-primary)] whitespace-nowrap ${
                layoutMode === 'preview-focus' ? 'text-[var(--text-primary)] underline underline-offset-4' : ''
              }`}
            >
              Focus
            </button>
          </div>
        </div>

        {/* Zone 3: Primary Draft Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={!hasChanges}
            onClick={handleRevert}
            className="h-8 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
            <span className="hidden sm:inline">Revert</span>
          </button>
          <button
            type="button"
            data-testid="forge-apply-btn"
            onClick={handleApply}
            className="h-8 px-3 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:opacity-90 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Check className="w-3.5 h-3.5" />
            Apply
          </button>
          <button
            type="button"
            aria-label="Close The Forge"
            onClick={onClose}
            className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Mobile Tab Switcher */}
      <nav className="lg:hidden shrink-0 px-2 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-header)] flex items-center gap-1 overflow-x-auto">
        {(['preview', 'style', 'widgets', 'blueprints'] as ForgeWindowId[]).map((id) => {
          const Meta = WINDOW_META[id];
          const Icon = Meta.icon;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setMobileTab(id)}
              className={`h-8 flex-1 min-w-[76px] px-2 rounded-md text-[11px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
                mobileTab === id
                  ? 'bg-[var(--bg-active)] text-[var(--accent)] border border-[var(--border-strong)]'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {Meta.label}
            </button>
          );
        })}
      </nav>

      {/* Desktop Dockable Multi-Window Workspace */}
      <div ref={containerRef} className="hidden lg:flex flex-1 min-h-0 relative overflow-hidden">
        {dockedToolIds.length > 0 && (
          <>
            <aside
              style={{ width: openWindows.preview ? `${splitPct}%` : '100%' }}
              className="flex flex-col min-w-[280px] min-h-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]"
            >
              {/* Docked Tool Header */}
              <div className="shrink-0 h-9 px-2 border-b border-[var(--border-subtle)] bg-[var(--bg-header)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 min-w-0">
                  {dockedToolIds.map((id) => {
                    const Meta = WINDOW_META[id];
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setActiveDockedTab(id)}
                        className={`h-6 px-2 rounded text-[11px] font-medium whitespace-nowrap ${
                          effectiveDockedTab === id
                            ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {Meta.label}
                      </button>
                    );
                  })}
                </div>
                {effectiveDockedTab && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      title="Undock into floating window"
                      aria-label="Float window"
                      onClick={() => toggleFloat(effectiveDockedTab)}
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <Maximize2 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title="Hide window"
                      aria-label="Hide window"
                      onClick={() => toggleWindow(effectiveDockedTab)}
                      className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>

              <div className="flex-1 min-h-0">
                {effectiveDockedTab && renderToolContent(effectiveDockedTab)}
              </div>
            </aside>

            {openWindows.preview && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize studio split"
                onPointerDown={(e) => {
                  dragRef.current = {
                    kind: 'split',
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: 0,
                    origY: 0,
                    origPct: splitPct,
                  };
                }}
                className="w-1.5 cursor-col-resize bg-transparent hover:bg-[var(--accent)]/40 transition-colors shrink-0 -mx-[3px] z-10"
              />
            )}
          </>
        )}

        {openWindows.preview && (
          <main className="flex-1 min-w-0 min-h-0 flex flex-col">
            <VirtualStablePreview
              draftCss={draftCss}
              previewTheme={previewTheme}
              onChangePreviewTheme={setPreviewTheme}
              baseSettings={settings}
              widgets={draftWidgets}
              activeWidgetId={activeWidgetId}
              mockVars={mockVars}
              onUpdateMockVar={(k, v) => setMockVars((prev) => ({ ...prev, [k]: v }))}
              onInspectTarget={handleInspectTarget}
            />
          </main>
        )}

        {/* Floating Undocked Tool Windows */}
        {(['style', 'widgets', 'blueprints'] as const).map((id) => {
          const pos = floatingWindows[id];
          if (!openWindows[id] || !pos) return null;
          const Meta = WINDOW_META[id];
          return (
            <div
              key={id}
              style={{
                left: `${pos.x}px`,
                top: `${pos.y}px`,
                width: `${pos.w}px`,
                height: `${pos.h}px`,
              }}
              className="fixed z-[130] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl flex flex-col overflow-hidden"
            >
              <div
                onPointerDown={(e) => {
                  dragRef.current = {
                    kind: 'float',
                    winId: id,
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: pos.x,
                    origY: pos.y,
                    origPct: splitPct,
                  };
                }}
                className="shrink-0 h-9 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-header)] flex items-center justify-between gap-2 cursor-move select-none"
              >
                <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                  <Move className="w-3 h-3 text-[var(--text-muted)]" />
                  {Meta.label}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="Dock window"
                    aria-label="Dock window"
                    onClick={() => toggleFloat(id)}
                    className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <Minimize2 className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title="Close window"
                    aria-label="Close window"
                    onClick={() => toggleWindow(id)}
                    className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <div className="flex-1 min-h-0">{renderToolContent(id)}</div>
            </div>
          );
        })}
      </div>

      {/* Mobile Single-Window Workspace */}
      <div className="lg:hidden flex-1 min-h-0 flex flex-col">
        {mobileTab === 'preview' ? (
          <VirtualStablePreview
            draftCss={draftCss}
            previewTheme={previewTheme}
            onChangePreviewTheme={setPreviewTheme}
            baseSettings={settings}
            widgets={draftWidgets}
            activeWidgetId={activeWidgetId}
            mockVars={mockVars}
            onUpdateMockVar={(k, v) => setMockVars((prev) => ({ ...prev, [k]: v }))}
            onInspectTarget={handleInspectTarget}
          />
        ) : (
          renderToolContent(mobileTab)
        )}
      </div>

      {/* Quick status hint when all windows are somehow hidden */}
      {!openWindows.preview && dockedToolIds.length === 0 && (
        <div className="hidden lg:flex flex-1 items-center justify-center">
          <button
            type="button"
            onClick={() => applyLayoutPreset('split')}
            className="h-9 px-4 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Columns2 className="w-3.5 h-3.5" />
            Restore Split View
          </button>
        </div>
      )}
    </div>
  );
};
