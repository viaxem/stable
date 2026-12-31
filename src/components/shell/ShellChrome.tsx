import React, { useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Command,
  Dices,
  MessageSquareText,
  PanelLeft,
  PanelLeftClose,
  PanelRight,
  PanelRightClose,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  User,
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

interface WorkbenchRailProps {
  tabs: ShellNavTab[];
  activeTab: string;
  layoutId: string;
  collapsed: boolean;
  rosterOpen: boolean;
  inspectorOpen: boolean;
  onSelectTab: (id: string) => void;
  onToggleCollapsed: () => void;
  onToggleRoster: () => void;
  onToggleInspector: () => void;
  onOpenCustomize: () => void;
  onOpenChatbox: () => void;
  onHorseClick: () => void;
}

export const WorkbenchRail: React.FC<WorkbenchRailProps> = React.memo(({
  tabs,
  activeTab,
  layoutId,
  collapsed,
  rosterOpen,
  inspectorOpen,
  onSelectTab,
  onToggleCollapsed,
  onToggleRoster,
  onToggleInspector,
  onOpenCustomize,
  onOpenChatbox,
  onHorseClick,
}) => {
  return (
    <aside
      data-stable-region="nav"
      aria-label="Workbench navigation"
      style={{ width: 'var(--shell-rail-w, 176px)' }}
      className="hidden lg:flex flex-col shrink-0 h-full border-r border-[var(--shell-border,var(--border-subtle))] bg-[var(--shell-bg-rail,var(--bg-header))] select-none"
    >
      <div className={`h-11 shrink-0 flex items-center border-b border-[var(--border-subtle)] ${collapsed ? 'justify-center px-1' : 'justify-between px-3'}`}>
        <button
          type="button"
          onClick={onHorseClick}
          title="Stable"
          aria-label="Stable home"
          className="inline-flex items-center gap-2 text-[var(--text-primary)] hover:text-[var(--accent)] transition-colors min-w-0"
        >
          <StableHorseLogo layoutId={layoutId} className="w-5 h-5 shrink-0" />
          {!collapsed && (
            <span className="font-display text-sm font-semibold tracking-tight truncate">
              Stable
            </span>
          )}
        </button>
        {!collapsed && (
          <button
            type="button"
            onClick={onToggleCollapsed}
            title="Collapse rail"
            aria-label="Collapse navigation rail"
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto py-2 px-1.5 space-y-0.5">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`rail-tab-${tab.id}`}
              aria-current={active ? 'page' : undefined}
              title={collapsed ? tab.label : undefined}
              onClick={() => onSelectTab(tab.id)}
              className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 h-9 text-xs font-medium transition-colors whitespace-nowrap ${
                collapsed ? 'justify-center px-0' : ''
              } ${
                active
                  ? 'bg-[var(--bg-active)] text-[var(--text-primary)] border border-[var(--border-subtle)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-transparent'
              }`}
            >
              <span className={active ? 'text-[var(--accent)] shrink-0' : 'shrink-0'}>
                {tab.icon}
              </span>
              {!collapsed && <span className="truncate">{tab.label}</span>}
            </button>
          );
        })}
      </nav>

      <div className="shrink-0 border-t border-[var(--border-subtle)] p-1.5 space-y-0.5">
        {collapsed && (
          <button
            type="button"
            onClick={onToggleCollapsed}
            title="Expand rail"
            aria-label="Expand navigation rail"
            className="w-full h-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={onToggleRoster}
          aria-pressed={rosterOpen}
          title="Toggle live roster"
          className={`w-full flex items-center gap-2 rounded-lg h-8 px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
            collapsed ? 'justify-center px-0' : ''
          } ${
            rosterOpen
              ? 'text-[var(--text-primary)] bg-[var(--bg-hover)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          <User className="w-3.5 h-3.5 shrink-0" />
          {!collapsed && <span>Roster</span>}
        </button>
        <button
          type="button"
          onClick={onToggleInspector}
          aria-pressed={inspectorOpen}
          title="Toggle context inspector"
          className={`w-full flex items-center gap-2 rounded-lg h-8 px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
            collapsed ? 'justify-center px-0' : ''
          } ${
            inspectorOpen
              ? 'text-[var(--text-primary)] bg-[var(--bg-hover)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          {inspectorOpen ? (
            <PanelRightClose className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <PanelRight className="w-3.5 h-3.5 shrink-0" />
          )}
          {!collapsed && <span>Inspector</span>}
        </button>
        <button
          type="button"
          onClick={onOpenChatbox}
          title="Customize chatbox"
          className={`w-full flex items-center gap-2 rounded-lg h-8 px-2.5 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors whitespace-nowrap ${
            collapsed ? 'justify-center px-0' : ''
          }`}
        >
          <MessageSquareText className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
          {!collapsed && <span>Chatbox</span>}
        </button>
        <button
          type="button"
          onClick={onOpenCustomize}
          title="Customize saddles, themes & layouts"
          className={`w-full flex items-center gap-2 rounded-lg h-8 px-2.5 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors whitespace-nowrap ${
            collapsed ? 'justify-center px-0' : ''
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
          {!collapsed && <span>Customize</span>}
        </button>
      </div>
    </aside>
  );
});
WorkbenchRail.displayName = 'WorkbenchRail';

interface WorkbenchRosterProps {
  characters: CharacterCard[];
  threads: ChatThread[];
  activeCharacterId: string | null;
  activeThreadId: string | null;
  settings: UserSettings;
  open: boolean;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  onSelectCharacter: (charId: string) => void;
  onSelectThread: (threadId: string) => void;
  onCreateCharacter: () => void;
}

export const WorkbenchRoster: React.FC<WorkbenchRosterProps> = React.memo(({
  characters,
  threads,
  activeCharacterId,
  activeThreadId,
  settings,
  open,
  mobileOpen = false,
  onCloseMobile,
  onSelectCharacter,
  onSelectThread,
  onCreateCharacter,
}) => {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'characters' | 'threads'>('characters');

  const q = query.trim().toLowerCase();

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

  const charNameById = useMemo(
    () => new Map(characters.map((c) => [c.id, c.name])),
    [characters]
  );

  const recentThreads = useMemo(() => {
    const sorted = [...threads].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const list = q
      ? sorted.filter((t) => {
          const charName = charNameById.get(t.characterId) ?? '';
          return (
            t.branchName.toLowerCase().includes(q) ||
            charName.toLowerCase().includes(q)
          );
        })
      : sorted;
    return list.slice(0, 60);
  }, [threads, charNameById, q]);

  if (!open && !mobileOpen) return null;

  const content = (
    <div className="flex flex-col h-full min-h-0">
      <div className="h-11 shrink-0 px-3 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)]">
        <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
          Live Roster
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onCreateCharacter}
            title="New character"
            aria-label="New character"
            className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          {mobileOpen && onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close roster"
              className="lg:hidden p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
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
            placeholder="Filter roster..."
            aria-label="Filter characters or threads"
            className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
          />
        </div>
        <div className="grid grid-cols-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5 text-[11px]">
          <button
            type="button"
            aria-pressed={mode === 'characters'}
            onClick={() => setMode('characters')}
            className={`rounded-md py-1 font-medium transition-colors ${
              mode === 'characters'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            Cast ({characters.length})
          </button>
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
            Chats ({threads.length})
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
        {mode === 'characters' ? (
          filteredChars.length > 0 ? (
            filteredChars.map((char) => {
              const active = activeCharacterId === char.id;
              return (
                <button
                  key={char.id}
                  type="button"
                  onClick={() => {
                    onSelectCharacter(char.id);
                    onCloseMobile?.();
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
          )
        ) : recentThreads.length > 0 ? (
          recentThreads.map((t) => {
            const active = activeThreadId === t.id;
            const charName = charNameById.get(t.characterId) ?? 'Group';
            const msgCount = t.messageCount ?? t.messages?.length ?? 0;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  onSelectThread(t.id);
                  onCloseMobile?.();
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
        )}
      </div>
    </div>
  );

  return (
    <>
      {open && (
        <aside
          data-stable-region="roster"
          aria-label="Live character and chat roster"
          style={{ width: 'var(--shell-roster-w, 252px)' }}
          className="hidden lg:flex flex-col shrink-0 h-full border-r border-[var(--shell-border,var(--border-subtle))] bg-[var(--bg-surface)]"
        >
          {content}
        </aside>
      )}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden flex bg-black/60 backdrop-blur-[2px]"
          onClick={onCloseMobile}
        >
          <aside
            data-stable-region="roster"
            aria-label="Live character and chat roster"
            onClick={(e) => e.stopPropagation()}
            className="w-[min(300px,85vw)] h-full bg-[var(--bg-surface)] border-r border-[var(--border-strong)] shadow-2xl"
          >
            {content}
          </aside>
        </div>
      )}
    </>
  );
});
WorkbenchRoster.displayName = 'WorkbenchRoster';

interface ContextInspectorProps {
  character: CharacterCard | null;
  thread: ChatThread | null;
  personas: UserPersona[];
  activePersonaId: string;
  presets: SamplingPreset[];
  activePresetId: string;
  assembledPrompt: AssembledPrompt | null;
  settings: UserSettings;
  open: boolean;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  onSelectPersona: (personaId: string) => void;
  onSelectPreset: (presetId: string) => void;
  onOpenChatbox: () => void;
  onOpenCustomize: () => void;
  onOpenCommandPalette: () => void;
  onOpenDice: () => void;
  onOpenTackRoom: () => void;
  onEditCharacter?: (card: CharacterCard) => void;
}

export const ContextInspector: React.FC<ContextInspectorProps> = React.memo(({
  character,
  thread,
  personas,
  activePersonaId,
  presets,
  activePresetId,
  assembledPrompt,
  settings,
  open,
  mobileOpen = false,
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
      <div className="h-11 shrink-0 px-3 flex items-center justify-between border-b border-[var(--border-subtle)]">
        <span className="text-xs font-semibold text-[var(--text-primary)]">
          Inspector
        </span>
        {mobileOpen && onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close inspector"
            className="lg:hidden p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* Active Character Snapshot */}
        {character ? (
          <div className="space-y-2 pb-3 border-b border-[var(--border-subtle)]">
            <div className="flex items-start gap-2.5">
              <AvatarPortrait
                name={character.name}
                src={character.avatar}
                shape={settings.avatarShape}
                fitMode={settings.avatarFitMode}
                borderStyle={settings.avatarBorderStyle}
                forbidExternalMedia={settings.forbidExternalMedia}
                className="w-11 h-11 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                  {character.name}
                </div>
                <div className="text-[11px] text-[var(--text-muted)] truncate">
                  {thread?.branchName || 'No active thread'} · <span className="tabular-nums">{msgCount}</span> msgs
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
        ) : (
          <div className="pb-3 border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
            Select a character from the roster to inspect active scene context.
          </div>
        )}

        {/* Quick Persona & Preset Switchers */}
        <div className="space-y-2.5 pb-3 border-b border-[var(--border-subtle)]">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">Persona</span>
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
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">Sampling Preset</span>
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

        {/* Context Tokens */}
        <div className="space-y-2 pb-3 border-b border-[var(--border-subtle)]">
          <div className="text-[11px] font-medium text-[var(--text-secondary)]">Context Budget</div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <div className="text-xs font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                {totalTokens}
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">Total</div>
            </div>
            <div>
              <div className="text-xs font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                {staticTokens}
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">Prefix</div>
            </div>
            <div>
              <div className="text-xs font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                {historyTokens}
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">History</div>
            </div>
          </div>
        </div>

        {/* Triggered Lore */}
        <div className="space-y-1.5 pb-3 border-b border-[var(--border-subtle)]">
          <div className="flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              <BookOpen className="w-3 h-3 text-[var(--accent)]" />
              Active Lore
            </span>
            <span className="font-mono tabular-nums text-[var(--text-muted)]">
              {triggeredLore.length}
            </span>
          </div>
          {triggeredLore.length > 0 ? (
            <div className="space-y-1 max-h-40 overflow-y-auto">
              {triggeredLore.slice(0, 8).map((entry, idx) => (
                <div
                  key={`${entry.entryId}-${idx}`}
                  className="py-1 border-b border-[var(--border-subtle)]/50 last:border-b-0 flex items-baseline justify-between gap-2 text-[11px]"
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

        {/* Working Quick Actions */}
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
          data-stable-region="inspector"
          aria-label="Context inspector"
          style={{ width: 'var(--shell-inspector-w, 284px)' }}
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
            data-stable-region="inspector"
            aria-label="Context inspector"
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
ContextInspector.displayName = 'ContextInspector';

interface ArenaPortraitRailProps {
  character: CharacterCard | null;
  thread: ChatThread | null;
  settings: UserSettings;
  visible: boolean;
  onOpenChatbox: () => void;
  onOpenCustomize: () => void;
  onToggleVisible: () => void;
}

export const ArenaPortraitRail: React.FC<ArenaPortraitRailProps> = React.memo(({
  character,
  thread,
  settings,
  visible,
  onOpenChatbox,
  onOpenCustomize,
  onToggleVisible,
}) => {
  if (!visible || !character) return null;
  return (
    <aside
      data-stable-region="portrait-rail"
      aria-label="Speaker portrait stage"
      className="hidden lg:flex flex-col justify-between w-[280px] xl:w-[320px] shrink-0 h-full border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] relative overflow-hidden"
    >
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-5 gap-4 relative">
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse 80% 60% at 50% 35%, color-mix(in srgb, var(--accent) 16%, transparent), transparent 72%)',
          }}
        />
        <div className="relative z-10 flex flex-col items-center text-center gap-3 w-full">
          <AvatarPortrait
            name={character.name}
            src={character.avatar}
            shape={settings.avatarShape}
            fitMode={settings.avatarFitMode}
            borderStyle={settings.avatarBorderStyle}
            forbidExternalMedia={settings.forbidExternalMedia}
            className="w-40 h-40 xl:w-48 xl:h-48 shrink-0"
          />
          <div className="space-y-1 max-w-full px-2">
            <h2 className="font-display text-lg font-semibold text-[var(--text-primary)] truncate">
              {character.name}
            </h2>
            <p className="text-[11px] text-[var(--text-muted)] truncate">
              {character.title || thread?.branchName || 'Active scene'}
            </p>
            {(character.scenario || character.description) && (
              <p className="pt-1 text-xs leading-relaxed text-[var(--text-secondary)] line-clamp-4">
                {character.scenario || character.description}
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="shrink-0 p-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 bg-[var(--bg-header)]/80 backdrop-blur-sm">
        <button
          type="button"
          onClick={onOpenChatbox}
          className="flex-1 inline-flex items-center justify-center gap-1.5 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] whitespace-nowrap"
        >
          <MessageSquareText className="w-3.5 h-3.5 text-[var(--accent)]" />
          Chatbox
        </button>
        <button
          type="button"
          onClick={onOpenCustomize}
          title="Customize"
          aria-label="Open customize"
          className="h-8 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onToggleVisible}
          title="Hide portrait stage"
          aria-label="Hide portrait stage"
          className="h-8 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
        >
          <PanelLeftClose className="w-3.5 h-3.5" />
        </button>
      </div>
    </aside>
  );
});
ArenaPortraitRail.displayName = 'ArenaPortraitRail';

interface ArenaFloatingDockProps {
  tabs: ShellNavTab[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  onOpenCustomize: () => void;
  onOpenChatbox: () => void;
}

export const ArenaFloatingDock: React.FC<ArenaFloatingDockProps> = React.memo(({
  tabs,
  activeTab,
  onSelectTab,
  onOpenCustomize,
  onOpenChatbox,
}) => (
  <div className="shrink-0 px-3 pb-2.5 pt-1 flex justify-center pointer-events-none z-20">
    <nav
      data-stable-region="nav"
      aria-label="Arena floating dock"
      className="pointer-events-auto inline-flex items-center gap-0.5 max-w-full overflow-x-auto rounded-full border border-[var(--border-strong)] bg-[var(--bg-header)]/90 backdrop-blur-md px-2 py-1 shadow-xl"
    >
      {tabs.map((tab) => {
        const active = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            title={tab.label}
            aria-label={tab.label}
            onClick={() => onSelectTab(tab.id)}
            className={`inline-flex items-center gap-1.5 rounded-full h-9 px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              active
                ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            {tab.icon}
            {!tab.iconOnly && <span className="hidden sm:inline">{tab.label}</span>}
          </button>
        );
      })}
      <span aria-hidden="true" className="w-px h-5 bg-[var(--border-subtle)] mx-1 shrink-0" />
      <button
        type="button"
        onClick={onOpenChatbox}
        title="Customize chatbox"
        aria-label="Customize chatbox"
        className="inline-flex items-center justify-center rounded-full h-9 w-9 text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] shrink-0"
      >
        <MessageSquareText className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={onOpenCustomize}
        title="Customize saddles, themes & layouts"
        aria-label="Customize"
        className="inline-flex items-center justify-center rounded-full h-9 w-9 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0"
      >
        <SlidersHorizontal className="w-4 h-4" />
      </button>
    </nav>
  </div>
));
ArenaFloatingDock.displayName = 'ArenaFloatingDock';

interface AlmanacMarginNotesProps {
  character: CharacterCard | null;
  thread: ChatThread | null;
  personaName: string;
  assembledPrompt: AssembledPrompt | null;
  open: boolean;
  onToggleOpen: () => void;
  onOpenChatbox: () => void;
}

export const AlmanacMarginNotes: React.FC<AlmanacMarginNotesProps> = React.memo(({
  character,
  thread,
  personaName,
  assembledPrompt,
  open,
  onToggleOpen,
  onOpenChatbox,
}) => {
  if (!open) return null;
  const triggeredLore = assembledPrompt?.triggeredLore ?? [];
  const checkpoints = thread?.checkpoints ?? [];
  const msgCount = thread ? (thread.messageCount ?? thread.messages?.length ?? 0) : 0;

  return (
    <aside
      data-stable-region="margin-notes"
      aria-label="Editorial margin notes"
      className="hidden xl:flex flex-col w-[270px] shrink-0 h-full border-l border-[var(--border-subtle)] bg-[var(--bg-app)] px-5 py-6 overflow-y-auto space-y-6"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-strong)] pb-2">
        <span className="text-[11px] font-medium tracking-wide text-[var(--text-muted)]">
          Margin Notes
        </span>
        <button
          type="button"
          onClick={onToggleOpen}
          aria-label="Hide margin notes"
          className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {character ? (
        <div className="space-y-2 border-b border-[var(--border-subtle)] pb-4">
          <div className="font-display text-sm font-semibold text-[var(--text-primary)]">
            {character.name}
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            Chapter: {thread?.branchName || 'Main'} · <span className="tabular-nums">{msgCount}</span> entries
          </p>
          <p className="text-[11px] text-[var(--text-muted)]">
            Reader persona: {personaName}
          </p>
        </div>
      ) : (
        <p className="text-xs italic text-[var(--text-muted)]">
          Open a conversation to read annotations alongside the page.
        </p>
      )}

      {triggeredLore.length > 0 && (
        <div className="space-y-2 border-b border-[var(--border-subtle)] pb-4">
          <div className="text-[11px] font-medium text-[var(--text-secondary)]">
            Referenced Lore
          </div>
          {triggeredLore.slice(0, 6).map((l, idx) => (
            <div key={`${l.entryId}-${idx}`} className="text-[11px] leading-relaxed text-[var(--text-muted)]">
              <span className="font-medium text-[var(--text-secondary)]">
                {idx + 1}. {l.name || l.matchedKeys[0] || 'Note'}
              </span>
              {l.content && (
                <p className="mt-0.5 line-clamp-2">{l.content}</p>
              )}
            </div>
          ))}
        </div>
      )}

      {checkpoints.length > 0 && (
        <div className="space-y-1.5 border-b border-[var(--border-subtle)] pb-4">
          <div className="text-[11px] font-medium text-[var(--text-secondary)]">
            Bookmarks
          </div>
          {checkpoints.slice(0, 5).map((cp) => (
            <div key={cp.id} className="text-[11px] text-[var(--text-muted)] truncate">
              {cp.name}
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={onOpenChatbox}
        className="w-full py-2 border border-[var(--border-subtle)] rounded-lg text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors inline-flex items-center justify-center gap-1.5"
      >
        <Sparkles className="w-3 h-3 text-[var(--accent)]" />
        Reading Typography
      </button>
    </aside>
  );
});
AlmanacMarginNotes.displayName = 'AlmanacMarginNotes';

interface CommandDeckStripProps {
  tabs: ShellNavTab[];
  activeTab: string;
  activeLabel: string;
  layoutId: string;
  onSelectTab: (id: string) => void;
  onOpenCommandPalette: () => void;
  onOpenCustomize: () => void;
  onOpenChatbox: () => void;
  onHorseClick: () => void;
}

export const CommandDeckStrip: React.FC<CommandDeckStripProps> = React.memo(({
  tabs,
  activeTab,
  activeLabel,
  layoutId,
  onSelectTab,
  onOpenCommandPalette,
  onOpenCustomize,
  onOpenChatbox,
  onHorseClick,
}) => (
  <header
    data-stable-region="header"
    className="h-9 shrink-0 flex items-center justify-between gap-2 px-2.5 sm:px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-header)]"
  >
    <div className="flex items-center gap-2 min-w-0">
      <button
        type="button"
        onClick={onHorseClick}
        aria-label="Stable"
        className="text-[var(--text-primary)] hover:text-[var(--accent)] shrink-0"
      >
        <StableHorseLogo layoutId={layoutId} className="w-4 h-4" />
      </button>
      <span className="text-[11px] text-[var(--text-muted)] hidden sm:inline">/</span>
      <span className="text-[11px] font-medium text-[var(--text-primary)] truncate">
        {activeLabel}
      </span>
    </div>

    <nav
      data-stable-region="nav"
      aria-label="Command strip tabs"
      className="flex items-center gap-0.5 overflow-x-auto"
    >
      {tabs.map((tab) => {
        const active = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            title={tab.label}
            aria-label={tab.label}
            onClick={() => onSelectTab(tab.id)}
            className={`h-7 px-2 rounded-md inline-flex items-center gap-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              active
                ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            {tab.icon}
          </button>
        );
      })}
    </nav>

    <div className="flex items-center gap-1 shrink-0">
      <button
        type="button"
        onClick={onOpenCommandPalette}
        className="h-6 px-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] inline-flex items-center gap-1 text-[10px] font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] whitespace-nowrap"
      >
        <Command className="w-3 h-3" />
        <span className="hidden sm:inline">Palette</span>
      </button>
      <button
        type="button"
        onClick={onOpenChatbox}
        title="Customize chatbox"
        aria-label="Customize chatbox"
        className="h-6 w-6 rounded inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)]"
      >
        <MessageSquareText className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={onOpenCustomize}
        title="Customize"
        aria-label="Customize"
        className="h-6 w-6 rounded inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
      >
        <SlidersHorizontal className="w-3.5 h-3.5" />
      </button>
    </div>
  </header>
));
CommandDeckStrip.displayName = 'CommandDeckStrip';

interface SplitDividerProps {
  ratio: number;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onChangeRatio: (next: number) => void;
}

export const SplitDivider: React.FC<SplitDividerProps> = ({
  ratio,
  containerRef,
  onChangeRatio,
}) => {
  const draggingRef = useRef(false);

  const updateFromClientX = (clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = Math.round(((clientX - rect.left) / rect.width) * 100);
    onChangeRatio(Math.max(25, Math.min(75, pct)));
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize split panes"
      aria-valuemin={25}
      aria-valuemax={75}
      aria-valuenow={ratio}
      tabIndex={0}
      onDoubleClick={() => onChangeRatio(50)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') onChangeRatio(Math.max(25, ratio - 3));
        if (e.key === 'ArrowRight') onChangeRatio(Math.min(75, ratio + 3));
      }}
      onPointerDown={(e) => {
        draggingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return;
        updateFromClientX(e.clientX);
      }}
      onPointerUp={(e) => {
        draggingRef.current = false;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
      className="hidden lg:flex w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-transparent hover:bg-[var(--accent)]/25 transition-colors group touch-none"
      title="Drag to resize · double-click for 50/50"
    >
      <span className="w-px h-full bg-[var(--border-subtle)] group-hover:bg-[var(--accent)]" />
    </div>
  );
};
