import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  ChevronsUpDown,
  Command,
  Dices,
  Menu,
  MessageSquareText,
  PanelLeft,
  PanelLeftClose,
  PanelRight,
  PanelRightClose,
  Plus,
  Search,
  SlidersHorizontal,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AssembledPrompt,
  CharacterCard,
  ChatThread,
  SamplingPreset,
  UserPersona,
  UserSettings,
} from '../../types/stable';
import { AvatarPortrait } from '../AvatarPortrait';
import { StableHorseLogo } from '../StableHorseLogo';

export interface ShellNavTab {
  id: string;
  label: string;
  icon: React.ReactNode;
  iconOnly?: boolean;
  monochrome?: boolean;
}

interface OutriderRailProps {
  tabs: ShellNavTab[];
  activeTab: string;
  layoutId: string;
  collapsed: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectTab: (id: string) => void;
  onToggleCollapsed: () => void;
  onOpenCustomize: () => void;
  onOpenChatbox: () => void;
  onOpenCommandPalette: () => void;
  onHorseClick: () => void;
}

export const OutriderRail: React.FC<OutriderRailProps> = React.memo(({
  tabs,
  activeTab,
  layoutId,
  collapsed,
  mobileOpen,
  onCloseMobile,
  onSelectTab,
  onToggleCollapsed,
  onOpenCustomize,
  onOpenChatbox,
  onOpenCommandPalette,
  onHorseClick,
}) => {
  const renderContent = (isMobile: boolean) => {
    const isSlim = !isMobile && collapsed;
    return (
      <div className="flex flex-col h-full min-h-0 select-none">
        {/* Brand Spine Header */}
        <div
          className={`h-11 shrink-0 flex items-center border-b border-[var(--border-subtle)] ${
            isSlim ? 'justify-center px-1' : 'justify-between px-3'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              onHorseClick();
              if (isMobile) onCloseMobile();
            }}
            title="Outrider Studio"
            aria-label="Stable Outrider home"
            className="inline-flex items-center gap-2 text-[var(--text-primary)] hover:text-[var(--accent)] transition-colors min-w-0"
          >
            <StableHorseLogo layoutId={layoutId} className="w-5 h-5 shrink-0" />
            {!isSlim && (
              <span className="font-display text-sm font-semibold tracking-tight truncate">
                Outrider
              </span>
            )}
          </button>
          {isMobile ? (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation"
              className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            !isSlim && (
              <button
                type="button"
                onClick={onToggleCollapsed}
                title="Collapse sidebar"
                aria-label="Collapse navigation rail"
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <PanelLeftClose className="w-3.5 h-3.5" />
              </button>
            )
          )}
        </div>

        {/* Workspace Sections */}
        <nav
          data-tour-target="nav-bar"
          aria-label="Primary workspace navigation"
          className="flex-1 overflow-y-auto py-3 px-2 space-y-1"
        >
          {!isSlim && (
            <div className="px-2 pb-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]/80">
              Workspace
            </div>
          )}
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={tab.iconOnly ? 'tab-extras-icon' : `tab-${tab.id}`}
                aria-current={active ? 'page' : undefined}
                title={isSlim ? tab.label : undefined}
                onClick={() => {
                  onSelectTab(tab.id);
                  if (isMobile) onCloseMobile();
                }}
                className={`w-full flex items-center gap-2.5 rounded-lg h-9 text-xs font-medium transition-colors whitespace-nowrap ${
                  isSlim ? 'justify-center px-0' : 'px-2.5'
                } ${
                  active
                    ? 'bg-[var(--bg-active)] text-[var(--text-primary)] border border-[var(--border-subtle)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-transparent'
                }`}
              >
                <span className={active ? 'text-[var(--accent)] shrink-0' : 'shrink-0'}>
                  {tab.icon}
                </span>
                {!isSlim && <span className="truncate">{tab.label}</span>}
              </button>
            );
          })}
        </nav>

        {/* Pinned Studio Controls */}
        <div className="shrink-0 border-t border-[var(--border-subtle)] p-2 space-y-1">
          {!isSlim && (
            <div className="px-2 pb-0.5 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]/80">
              Studio
            </div>
          )}
          {!isMobile && isSlim && (
            <button
              type="button"
              onClick={onToggleCollapsed}
              title="Expand sidebar"
              aria-label="Expand navigation rail"
              className="w-full h-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <PanelLeft className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onOpenCommandPalette();
              if (isMobile) onCloseMobile();
            }}
            title="Command palette"
            className={`w-full flex items-center gap-2.5 rounded-lg h-8 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors whitespace-nowrap ${
              isSlim ? 'justify-center px-0' : 'px-2.5'
            }`}
          >
            <Command className="w-3.5 h-3.5 shrink-0" />
            {!isSlim && <span>Palette</span>}
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenChatbox();
              if (isMobile) onCloseMobile();
            }}
            title="Customize chatbox"
            className={`w-full flex items-center gap-2.5 rounded-lg h-8 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors whitespace-nowrap ${
              isSlim ? 'justify-center px-0' : 'px-2.5'
            }`}
          >
            <MessageSquareText className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
            {!isSlim && <span>Chatbox</span>}
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenCustomize();
              if (isMobile) onCloseMobile();
            }}
            title="Customize architecture, themes & layouts"
            className={`w-full flex items-center gap-2.5 rounded-lg h-8 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors whitespace-nowrap ${
              isSlim ? 'justify-center px-0' : 'px-2.5'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            {!isSlim && <span>Customize</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop Spine Rail */}
      <aside
        data-stable-region="nav"
        aria-label="Outrider navigation rail"
        style={{ width: 'var(--shell-rail-w, 192px)' }}
        className="hidden lg:flex flex-col shrink-0 h-full border-r border-[var(--shell-border,var(--border-subtle))] bg-[var(--shell-bg-rail,var(--bg-header))]"
      >
        {renderContent(false)}
      </aside>

      {/* Mobile Slide-Over Navigation */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex bg-black/60 backdrop-blur-[2px]"
          onClick={onCloseMobile}
        >
          <aside
            data-stable-region="nav"
            aria-label="Outrider navigation menu"
            onClick={(e) => e.stopPropagation()}
            className="w-[min(264px,82vw)] h-full bg-[var(--bg-header)] border-r border-[var(--border-strong)] shadow-2xl"
          >
            {renderContent(true)}
          </aside>
        </div>
      )}
    </>
  );
});
OutriderRail.displayName = 'OutriderRail';

interface OutriderSessionBarProps {
  activeSectionLabel: string;
  activeCharacter: CharacterCard | null;
  activeModelLabel: string;
  activePersonaName: string;
  inChat: boolean;
  characters: CharacterCard[];
  threads: ChatThread[];
  settings: UserSettings;
  castOpen: boolean;
  inspectorOpen: boolean;
  onOpenMobileNav: () => void;
  onToggleCast: () => void;
  onToggleInspector: () => void;
  onOpenMobileCast: () => void;
  onOpenMobileInspector: () => void;
  onSelectCharacter: (charId: string) => void;
  onSelectThread: (threadId: string) => void;
  onOpenChatbox: () => void;
  onOpenCustomize: () => void;
  onOpenCommandPalette: () => void;
  rightSlot?: React.ReactNode;
}

export const OutriderSessionBar: React.FC<OutriderSessionBarProps> = React.memo(({
  activeSectionLabel,
  activeCharacter,
  activeModelLabel,
  activePersonaName,
  inChat,
  characters,
  threads,
  settings,
  castOpen,
  inspectorOpen,
  onOpenMobileNav,
  onToggleCast,
  onToggleInspector,
  onOpenMobileCast,
  onOpenMobileInspector,
  onSelectCharacter,
  onSelectThread,
  onOpenChatbox,
  onOpenCustomize,
  onOpenCommandPalette,
  rightSlot,
}) => {
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpQuery, setJumpQuery] = useState('');
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!jumpOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setJumpOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setJumpOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [jumpOpen]);

  const q = jumpQuery.trim().toLowerCase();
  const filteredChars = useMemo(() => {
    const list = q
      ? characters.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.tags.some((t) => t.toLowerCase().includes(q))
        )
      : characters;
    return list.slice(0, 12);
  }, [characters, q]);

  const recentThreads = useMemo(() => {
    const sorted = [...threads].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!q) return sorted.slice(0, 6);
    const nameMap = new Map(characters.map((c) => [c.id, c.name.toLowerCase()]));
    return sorted
      .filter(
        (t) =>
          (t.branchName || '').toLowerCase().includes(q) ||
          (nameMap.get(t.characterId) || '').includes(q)
      )
      .slice(0, 6);
  }, [threads, characters, q]);

  const charNameById = useMemo(
    () => new Map(characters.map((c) => [c.id, c.name])),
    [characters]
  );

  return (
    <header
      data-stable-region="header"
      className="h-11 shrink-0 flex items-center justify-between gap-2 px-3 sm:px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-header)] relative z-30"
    >
      {/* Left: Mobile Nav + Breadcrumb */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileNav}
          aria-label="Open navigation menu"
          className="lg:hidden p-1.5 -ml-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          <Menu className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-1.5 min-w-0 text-xs">
          <span className="hidden sm:inline text-[var(--text-muted)]">Outrider</span>
          <span className="hidden sm:inline text-[var(--text-muted)]/60">/</span>
          <span className="font-semibold text-[var(--text-primary)] truncate">
            {activeSectionLabel}
          </span>
          {inChat && activeCharacter && (
            <>
              <span className="text-[var(--text-muted)]/60">/</span>
              <span className="text-[var(--accent)] font-medium truncate max-w-[140px] sm:max-w-[220px]">
                {activeCharacter.name}
              </span>
            </>
          )}
        </div>

        {/* Active Context Metadata (unboxed text separator) */}
        <div className="hidden xl:flex items-center gap-1.5 pl-3 ml-1 border-l border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] truncate max-w-[320px]">
          <span className="truncate">{activeModelLabel}</span>
          <span>·</span>
          <span className="truncate">{activePersonaName}</span>
        </div>
      </div>

      {/* Right: Quick Cast Jump + Chat Pane Toggles + Studio Shortcuts */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div ref={popRef} className="relative">
          <button
            type="button"
            data-testid="outrider-quick-jump-btn"
            aria-expanded={jumpOpen}
            onClick={() => setJumpOpen((v) => !v)}
            className="h-7 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors whitespace-nowrap"
          >
            <Users className="w-3 h-3 text-[var(--accent)]" />
            <span className="hidden sm:inline">Quick Cast</span>
            <ChevronsUpDown className="w-3 h-3 text-[var(--text-muted)]" />
          </button>

          {jumpOpen && (
            <div
              role="dialog"
              aria-label="Quick cast and thread jump"
              className="fixed sm:absolute right-3 sm:right-0 top-12 sm:top-9 w-[min(320px,calc(100vw-24px))] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden z-50"
            >
              <div className="p-2 border-b border-[var(--border-subtle)]">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    autoFocus
                    value={jumpQuery}
                    onChange={(e) => setJumpQuery(e.target.value)}
                    placeholder="Jump to character or chat..."
                    className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>
              <div className="max-h-72 overflow-y-auto p-1.5 space-y-2">
                {filteredChars.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      Characters
                    </div>
                    {filteredChars.map((char) => (
                      <button
                        key={char.id}
                        type="button"
                        onClick={() => {
                          onSelectCharacter(char.id);
                          setJumpOpen(false);
                          setJumpQuery('');
                        }}
                        className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left hover:bg-[var(--bg-hover)] transition-colors"
                      >
                        <AvatarPortrait
                          name={char.name}
                          src={char.avatar}
                          shape={settings.avatarShape}
                          fitMode={settings.avatarFitMode}
                          borderStyle={settings.avatarBorderStyle}
                          forbidExternalMedia={settings.forbidExternalMedia}
                          className="w-6 h-6 shrink-0"
                        />
                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                          {char.name}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {recentThreads.length > 0 && (
                  <div className="space-y-0.5 border-t border-[var(--border-subtle)] pt-1.5">
                    <div className="px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      Recent Chats
                    </div>
                    {recentThreads.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          onSelectThread(t.id);
                          setJumpOpen(false);
                          setJumpQuery('');
                        }}
                        className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left hover:bg-[var(--bg-hover)] transition-colors"
                      >
                        <span className="text-xs text-[var(--text-secondary)] truncate">
                          {charNameById.get(t.characterId) ?? 'Group'} · {t.branchName || 'Main'}
                        </span>
                        <span className="text-[10px] font-mono tabular-nums text-[var(--text-muted)] shrink-0">
                          {t.messageCount ?? t.messages?.length ?? 0}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {filteredChars.length === 0 && recentThreads.length === 0 && (
                  <p className="px-2 py-4 text-center text-xs text-[var(--text-muted)]">
                    No matching characters or chats.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {inChat && (
          <>
            <button
              type="button"
              onClick={onToggleCast}
              aria-pressed={castOpen}
              title={castOpen ? 'Hide cast drawer' : 'Show cast drawer'}
              aria-label={castOpen ? 'Hide cast drawer' : 'Show cast drawer'}
              className={`hidden lg:inline-flex items-center justify-center h-7 w-7 rounded-lg border transition-colors ${
                castOpen
                  ? 'border-[var(--accent)]/60 bg-[var(--bg-active)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {castOpen ? <PanelLeftClose className="w-3.5 h-3.5" /> : <PanelLeft className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={onToggleInspector}
              aria-pressed={inspectorOpen}
              title={inspectorOpen ? 'Hide context inspector' : 'Show context inspector'}
              aria-label={inspectorOpen ? 'Hide context inspector' : 'Show context inspector'}
              className={`hidden lg:inline-flex items-center justify-center h-7 w-7 rounded-lg border transition-colors ${
                inspectorOpen
                  ? 'border-[var(--accent)]/60 bg-[var(--bg-active)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {inspectorOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRight className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={onOpenMobileCast}
              aria-label="Open cast drawer"
              className="lg:hidden inline-flex items-center justify-center h-7 w-7 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <PanelLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onOpenMobileInspector}
              aria-label="Open context inspector"
              className="lg:hidden inline-flex items-center justify-center h-7 w-7 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <PanelRight className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        <button
          type="button"
          onClick={onOpenCommandPalette}
          title="Command palette"
          aria-label="Open command palette"
          className="hidden sm:inline-flex items-center justify-center h-7 w-7 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
        >
          <Command className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onOpenChatbox}
          title="Customize chatbox"
          className="hidden md:inline-flex h-7 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] whitespace-nowrap"
        >
          <MessageSquareText className="w-3.5 h-3.5 text-[var(--accent)]" />
          <span>Chatbox</span>
        </button>

        <button
          type="button"
          onClick={onOpenCustomize}
          title="Customize"
          className="hidden md:inline-flex h-7 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] whitespace-nowrap"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>Customize</span>
        </button>

        {rightSlot}
      </div>
    </header>
  );
});
OutriderSessionBar.displayName = 'OutriderSessionBar';

interface OutriderChatCastDrawerProps {
  characters: CharacterCard[];
  threads: ChatThread[];
  activeCharacterId: string | null;
  activeThread: ChatThread | null;
  settings: UserSettings;
  open: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectCharacter: (charId: string) => void;
  onSelectThread: (threadId: string) => void;
  onCreateCharacter: () => void;
}

export const OutriderChatCastDrawer: React.FC<OutriderChatCastDrawerProps> = React.memo(({
  characters,
  threads,
  activeCharacterId,
  activeThread,
  settings,
  open,
  mobileOpen,
  onCloseMobile,
  onSelectCharacter,
  onSelectThread,
  onCreateCharacter,
}) => {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'threads' | 'cast'>('threads');

  const q = query.trim().toLowerCase();
  const charNameById = useMemo(
    () => new Map(characters.map((c) => [c.id, c.name])),
    [characters]
  );

  const filteredChars = useMemo(() => {
    const list = q
      ? characters.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            (c.title && c.title.toLowerCase().includes(q)) ||
            c.tags.some((t) => t.toLowerCase().includes(q))
        )
      : characters;
    return list.slice(0, 80);
  }, [characters, q]);

  const sortedThreads = useMemo(() => {
    const sorted = [...threads].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!q) return sorted.slice(0, 60);
    return sorted
      .filter((t) => {
        const cn = charNameById.get(t.characterId) ?? '';
        return (
          (t.branchName || '').toLowerCase().includes(q) ||
          cn.toLowerCase().includes(q)
        );
      })
      .slice(0, 60);
  }, [threads, charNameById, q]);

  if (!open && !mobileOpen) return null;

  const checkpoints = activeThread?.checkpoints ?? [];

  const body = (
    <div className="flex flex-col h-full min-h-0">
      <div className="h-10 shrink-0 px-3 flex items-center justify-between border-b border-[var(--border-subtle)]">
        <span className="text-[11px] font-semibold text-[var(--text-primary)] tracking-tight">
          Cast &amp; Branches
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onCreateCharacter}
            title="New character"
            aria-label="New character"
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          {mobileOpen && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close cast drawer"
              className="lg:hidden p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="p-2.5 space-y-2 border-b border-[var(--border-subtle)] shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter threads or cast..."
            aria-label="Filter threads or cast"
            className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
          />
        </div>
        <div className="grid grid-cols-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5 text-[11px]">
          <button
            type="button"
            aria-pressed={mode === 'threads'}
            onClick={() => setMode('threads')}
            className={`rounded-md py-1 font-medium transition-colors ${
              mode === 'threads'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            Threads ({threads.length})
          </button>
          <button
            type="button"
            aria-pressed={mode === 'cast'}
            onClick={() => setMode('cast')}
            className={`rounded-md py-1 font-medium transition-colors ${
              mode === 'cast'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            Cast ({characters.length})
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
        {mode === 'threads' ? (
          sortedThreads.length > 0 ? (
            sortedThreads.map((t) => {
              const active = activeThread?.id === t.id;
              const charName = charNameById.get(t.characterId) ?? 'Group';
              const msgCount = t.messageCount ?? t.messages?.length ?? 0;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    onSelectThread(t.id);
                    onCloseMobile();
                  }}
                  className={`w-full flex flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                    active
                      ? 'bg-[var(--bg-active)] text-[var(--text-primary)] border border-[var(--border-subtle)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] border border-transparent'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium truncate">{charName}</span>
                    <span className="text-[10px] font-mono tabular-nums text-[var(--text-muted)] shrink-0">
                      {msgCount}
                    </span>
                  </div>
                  <span className="text-[10px] text-[var(--text-muted)] truncate">
                    {t.branchName || 'Main thread'}
                  </span>
                </button>
              );
            })
          ) : (
            <p className="px-3 py-6 text-center text-[11px] text-[var(--text-muted)]">
              No matching threads.
            </p>
          )
        ) : filteredChars.length > 0 ? (
          filteredChars.map((char) => {
            const active = activeCharacterId === char.id;
            return (
              <button
                key={char.id}
                type="button"
                onClick={() => {
                  onSelectCharacter(char.id);
                  onCloseMobile();
                }}
                className={`w-full flex items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors ${
                  active
                    ? 'bg-[var(--bg-active)] text-[var(--text-primary)] border border-[var(--border-subtle)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] border border-transparent'
                }`}
              >
                <AvatarPortrait
                  name={char.name}
                  src={char.avatar}
                  shape={settings.avatarShape}
                  fitMode={settings.avatarFitMode}
                  borderStyle={settings.avatarBorderStyle}
                  forbidExternalMedia={settings.forbidExternalMedia}
                  className="w-8 h-8 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium truncate">{char.name}</div>
                  <div className="text-[10px] text-[var(--text-muted)] truncate">
                    {char.title || (char.tags.length > 0 ? char.tags.slice(0, 2).join(' · ') : 'Character')}
                  </div>
                </div>
              </button>
            );
          })
        ) : (
          <p className="px-3 py-6 text-center text-[11px] text-[var(--text-muted)]">
            No matching characters.
          </p>
        )}
      </div>

      {checkpoints.length > 0 && (
        <div className="shrink-0 border-t border-[var(--border-subtle)] p-2.5 space-y-1 max-h-36 overflow-y-auto">
          <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            <Bookmark className="w-3 h-3 text-[var(--accent)]" />
            Checkpoints ({checkpoints.length})
          </div>
          {checkpoints.slice(0, 5).map((cp) => (
            <div key={cp.id} className="text-[11px] text-[var(--text-secondary)] truncate py-0.5">
              {cp.name}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <>
      {open && (
        <aside
          data-outrider-pane="chat-cast"
          aria-label="Cast and branches drawer"
          style={{ width: 'var(--shell-roster-w, 252px)' }}
          className="hidden lg:flex flex-col shrink-0 h-full border-r border-[var(--shell-border,var(--border-subtle))] bg-[var(--bg-surface)]"
        >
          {body}
        </aside>
      )}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden flex bg-black/60 backdrop-blur-[2px]"
          onClick={onCloseMobile}
        >
          <aside
            data-outrider-pane="chat-cast"
            aria-label="Cast and branches drawer"
            onClick={(e) => e.stopPropagation()}
            className="w-[min(300px,85vw)] h-full bg-[var(--bg-surface)] border-r border-[var(--border-strong)] shadow-2xl"
          >
            {body}
          </aside>
        </div>
      )}
    </>
  );
});
OutriderChatCastDrawer.displayName = 'OutriderChatCastDrawer';

interface OutriderChatInspectorProps {
  character: CharacterCard | null;
  thread: ChatThread | null;
  personas: UserPersona[];
  activePersonaId: string;
  presets: SamplingPreset[];
  activePresetId: string;
  assembledPrompt: AssembledPrompt | null;
  settings: UserSettings;
  open: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectPersona: (personaId: string) => void;
  onSelectPreset: (presetId: string) => void;
  onOpenChatbox: () => void;
  onOpenCustomize: () => void;
  onOpenCommandPalette: () => void;
  onOpenDice: () => void;
  onOpenTackRoom: () => void;
  onEditCharacter?: (card: CharacterCard) => void;
}

export const OutriderChatInspector: React.FC<OutriderChatInspectorProps> = React.memo(({
  character,
  thread,
  personas,
  activePersonaId,
  presets,
  activePresetId,
  assembledPrompt,
  settings,
  open,
  mobileOpen,
  onCloseMobile,
  onSelectPersona,
  onSelectPreset,
  onOpenChatbox,
  onOpenCustomize,
  onOpenCommandPalette,
  onOpenDice,
  onOpenTackRoom,
  onEditCharacter,
}) => {
  if (!open && !mobileOpen) return null;

  const totalTokens = assembledPrompt?.totalTokens ?? 0;
  const staticTokens = assembledPrompt?.cacheMetrics?.staticPrefixTokens ?? 0;
  const historyTokens = assembledPrompt?.cacheMetrics?.historyTokens ?? 0;
  const triggeredLore = assembledPrompt?.triggeredLore ?? [];
  const msgCount = thread ? (thread.messageCount ?? thread.messages?.length ?? 0) : 0;

  const body = (
    <div className="flex flex-col h-full min-h-0">
      <div className="h-10 shrink-0 px-3 flex items-center justify-between border-b border-[var(--border-subtle)]">
        <span className="text-[11px] font-semibold text-[var(--text-primary)] tracking-tight">
          Live Context Inspector
        </span>
        {mobileOpen && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close inspector"
            className="lg:hidden p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {character && (
          <div className="space-y-2 pb-3 border-b border-[var(--border-subtle)]">
            <div className="flex items-start gap-2.5">
              <AvatarPortrait
                name={character.name}
                src={character.avatar}
                shape={settings.avatarShape}
                fitMode={settings.avatarFitMode}
                borderStyle={settings.avatarBorderStyle}
                forbidExternalMedia={settings.forbidExternalMedia}
                className="w-12 h-12 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                  {character.name}
                </div>
                <div className="text-[11px] text-[var(--text-muted)] truncate">
                  {thread?.branchName || 'Main'} · <span className="tabular-nums">{msgCount}</span> msgs
                </div>
                {onEditCharacter && (
                  <button
                    type="button"
                    onClick={() => onEditCharacter(character)}
                    className="mt-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
                  >
                    Edit card
                  </button>
                )}
              </div>
            </div>
            {(character.scenario || character.description) && (
              <p className="text-[11px] leading-relaxed text-[var(--text-muted)] line-clamp-3">
                {character.scenario || character.description}
              </p>
            )}
          </div>
        )}

        {/* Token Budget */}
        <div className="space-y-2 pb-3 border-b border-[var(--border-subtle)]">
          <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Token Budget
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <div className="text-sm font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                {totalTokens}
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">Total</div>
            </div>
            <div>
              <div className="text-sm font-semibold font-mono tabular-nums text-[var(--accent)]">
                {staticTokens}
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">Prefix</div>
            </div>
            <div>
              <div className="text-sm font-semibold font-mono tabular-nums text-[var(--text-secondary)]">
                {historyTokens}
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">History</div>
            </div>
          </div>
        </div>

        {/* Instant Context Switches */}
        <div className="space-y-2.5 pb-3 border-b border-[var(--border-subtle)]">
          <label className="block space-y-1">
            <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Persona
            </span>
            <select
              value={activePersonaId}
              onChange={(e) => onSelectPersona(e.target.value)}
              className="w-full h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            >
              {personas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Sampling Preset
            </span>
            <select
              value={activePresetId}
              onChange={(e) => onSelectPreset(e.target.value)}
              className="w-full h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Triggered Lore */}
        <div className="space-y-1.5 pb-3 border-b border-[var(--border-subtle)]">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
              <BookOpen className="w-3 h-3 text-[var(--accent)]" />
              Active Lore
            </span>
            <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)]">
              {triggeredLore.length}
            </span>
          </div>
          {triggeredLore.length > 0 ? (
            <div className="divide-y divide-[var(--border-subtle)]/60 max-h-44 overflow-y-auto">
              {triggeredLore.slice(0, 10).map((entry, idx) => (
                <div
                  key={`${entry.entryId}-${idx}`}
                  className="py-1.5 flex items-baseline justify-between gap-2 text-[11px]"
                >
                  <span className="truncate text-[var(--text-secondary)]">
                    {entry.name || entry.matchedKeys[0] || 'Entry'}
                  </span>
                  <span className="font-mono tabular-nums text-[10px] text-[var(--text-muted)] shrink-0">
                    {entry.tokens}t
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-[var(--text-muted)]">
              No lore entries triggered on this turn.
            </p>
          )}
        </div>

        {/* Quick Tools */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onOpenChatbox}
            className="flex items-center justify-center gap-1.5 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors whitespace-nowrap"
          >
            <MessageSquareText className="w-3.5 h-3.5 text-[var(--accent)]" />
            Chatbox
          </button>
          <button
            type="button"
            onClick={onOpenCustomize}
            className="flex items-center justify-center gap-1.5 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Customize
          </button>
          <button
            type="button"
            onClick={onOpenDice}
            className="flex items-center justify-center gap-1.5 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors whitespace-nowrap"
          >
            <Dices className="w-3.5 h-3.5" />
            Dice
          </button>
          <button
            type="button"
            onClick={onOpenTackRoom}
            className="flex items-center justify-center gap-1.5 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors whitespace-nowrap"
          >
            <Wrench className="w-3.5 h-3.5" />
            Tack Room
          </button>
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="col-span-2 flex items-center justify-center gap-1.5 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors whitespace-nowrap"
          >
            <Command className="w-3.5 h-3.5" />
            Command Palette
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {open && (
        <aside
          data-outrider-pane="chat-inspector"
          aria-label="Live context inspector"
          style={{ width: 'var(--shell-inspector-w, 292px)' }}
          className="hidden lg:flex flex-col shrink-0 h-full border-l border-[var(--shell-border,var(--border-subtle))] bg-[var(--shell-bg-inspector,var(--bg-surface))]"
        >
          {body}
        </aside>
      )}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden flex justify-end bg-black/60 backdrop-blur-[2px]"
          onClick={onCloseMobile}
        >
          <aside
            data-outrider-pane="chat-inspector"
            aria-label="Live context inspector"
            onClick={(e) => e.stopPropagation()}
            className="w-[min(310px,86vw)] h-full bg-[var(--bg-surface)] border-l border-[var(--border-strong)] shadow-2xl"
          >
            {body}
          </aside>
        </div>
      )}
    </>
  );
});
OutriderChatInspector.displayName = 'OutriderChatInspector';
