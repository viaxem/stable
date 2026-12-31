import React from 'react';
import {
  Bookmark,
  Check,
  ChevronDown,
  Columns2,
  Download,
  FileText,
  Package,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  CharacterCard,
  ChatMessage,
  ChatThread,
  MacroContext,
  UserPersona,
  UserSettings,
} from '../../types/sable';
import { getThreadDisplayName } from '../../core/chatTree';
import { getActiveMessageText } from '../../core/coreUtils';
import { resolveMacros } from '../../core/macros';
import { stripHiddenTags } from '../../core/prose';
import { AvatarPortrait } from '../AvatarPortrait';
import { ProseText } from '../ProseText';

export interface ChangePersonaModalProps {
  characterName: string;
  persona: UserPersona;
  personas: UserPersona[];
  personaFilter: string;
  onPersonaFilterChange: (next: string) => void;
  settings: UserSettings;
  onSelectPersona: (personaId: string) => void;
  onClose: () => void;
}

export const ChangePersonaModal: React.FC<ChangePersonaModalProps> = ({
  characterName,
  persona,
  personas,
  personaFilter,
  onPersonaFilterChange,
  settings,
  onSelectPersona,
  onClose,
}) => {
  const q = personaFilter.trim().toLowerCase();
  const filtered = personas.filter(
    (p) =>
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.pronouns.sub.toLowerCase().includes(q) ||
      p.pronouns.obj.toLowerCase().includes(q) ||
      p.description.toLowerCase().includes(q)
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Change persona"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="stable-modal-panel w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 sm:p-5 shadow-2xl flex flex-col max-h-[80dvh] gap-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
            Change Persona
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close change persona modal"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            autoFocus
            value={personaFilter}
            onChange={(e) => onPersonaFilterChange(e.target.value)}
            placeholder="Filter personas..."
            aria-label="Filter personas"
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-8 pr-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-0.5">
          {filtered.length === 0 ? (
            <div className="py-6 text-center text-xs text-[var(--text-muted)]">
              No personas match &ldquo;{personaFilter}&rdquo;.
            </div>
          ) : (
            filtered.map((p) => {
              const active = p.id === persona.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelectPersona(p.id);
                    onClose();
                  }}
                  className={`w-full flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <AvatarPortrait
                    src={p.avatar || ''}
                    name={p.name}
                    shape={settings.avatarShape}
                    fitMode={settings.avatarFitMode}
                    borderStyle={settings.avatarBorderStyle}
                    size="sm"
                    forbidExternalMedia={settings.forbidExternalMedia}
                    className="shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                        {p.name}
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {p.pronouns.sub}/{p.pronouns.obj}
                      </span>
                    </div>
                    {p.description && (
                      <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                        {resolveMacros(p.description, {
                          user: p.name,
                          char: characterName,
                          pronouns: p.pronouns,
                        })}
                      </div>
                    )}
                  </div>
                  {active && <Check className="w-4 h-4 text-[var(--accent)] shrink-0" />}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

export interface ManageChatsModalProps {
  character: CharacterCard;
  allCharacters: CharacterCard[];
  thread: ChatThread;
  characterThreads: ChatThread[];
  macroCtx: MacroContext;
  chatsFilter: string;
  onChatsFilterChange: (next: string) => void;
  newChatName: string;
  onNewChatNameChange: (next: string) => void;
  exportChatMenuOpen: boolean;
  onToggleExportChatMenu: () => void;
  onCloseExportChatMenu: () => void;
  confirmDeleteChatId: string | null;
  onConfirmDeleteChatIdChange: (id: string | null) => void;
  jsonlInputRef: React.RefObject<HTMLInputElement | null>;
  hasImportJsonl: boolean;
  onImportJsonlFiles: (files: File[]) => void | Promise<void>;
  onCreateNewChat: (customName?: string) => void;
  onSelectThread: (threadId: string) => void;
  onDeleteThread: (threadId: string) => void;
  onExportJsonl: () => void;
  onExportMarkdown: () => void;
  onExportHtml: () => void;
  onExportAllChatsBundle: () => void;
  onEnsureMessageVisible: (messageId: string) => void;
  onRespawnCheckpoint?: (threadId?: string, checkpointId?: string) => void;
  onClose: () => void;
}

export const ManageChatsModal: React.FC<ManageChatsModalProps> = ({
  character,
  allCharacters,
  thread,
  characterThreads,
  macroCtx,
  chatsFilter,
  onChatsFilterChange,
  newChatName,
  onNewChatNameChange,
  exportChatMenuOpen,
  onToggleExportChatMenu,
  onCloseExportChatMenu,
  confirmDeleteChatId,
  onConfirmDeleteChatIdChange,
  jsonlInputRef,
  hasImportJsonl,
  onImportJsonlFiles,
  onCreateNewChat,
  onSelectThread,
  onDeleteThread,
  onExportJsonl,
  onExportMarkdown,
  onExportHtml,
  onExportAllChatsBundle,
  onEnsureMessageVisible,
  onRespawnCheckpoint,
  onClose,
}) => {
  const q = chatsFilter.trim().toLowerCase();
  const sorted = [...characterThreads].sort((a, b) => b.updatedAt - a.updatedAt);
  const filtered = sorted.filter((t) => {
    if (!q) return true;
    const lastMsg = t.messages[t.messages.length - 1];
    const snippet = lastMsg
      ? getActiveMessageText(lastMsg)
      : (t._summaryOnly ? (t.lastMessagePreview ?? '') : '');
    const display = getThreadDisplayName(t, allCharacters);
    return display.toLowerCase().includes(q) || snippet.toLowerCase().includes(q);
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Manage chats for ${character.name}`}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="stable-modal-panel w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 sm:p-5 shadow-2xl flex flex-col max-h-[82dvh] gap-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)] truncate">
              Manage Chats
            </h2>
            <p className="text-[11px] text-[var(--text-muted)] truncate">
              {thread.isGroup ? getThreadDisplayName(thread, allCharacters) : character.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close manage chats modal"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            autoFocus
            value={chatsFilter}
            onChange={(e) => onChatsFilterChange(e.target.value)}
            placeholder="Filter chats..."
            aria-label="Filter chats"
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-8 pr-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onCreateNewChat(newChatName.trim() || undefined);
            onNewChatNameChange('');
            onClose();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={newChatName}
            onChange={(e) => onNewChatNameChange(e.target.value)}
            placeholder="New chat name (optional)..."
            aria-label="New chat name"
            className="flex-1 min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Chat
          </button>
        </form>

        <div className="relative flex flex-wrap items-center gap-2 text-[11px]">
          <div className="relative">
            <button
              type="button"
              data-testid="manage-chats-export-as-btn"
              onClick={onToggleExportChatMenu}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 py-1 font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
            >
              <Download className="w-3 h-3 text-[var(--accent)]" />
              Export as...
              <ChevronDown className="w-3 h-3 opacity-75" />
            </button>
            {exportChatMenuOpen && (
              <div
                role="menu"
                className="absolute left-0 top-full mt-1 z-30 w-48 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1 shadow-xl space-y-0.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCloseExportChatMenu();
                    onExportJsonl();
                  }}
                  className="w-full inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <Download className="w-3 h-3 text-[var(--accent)]" />
                  Current Chat (.jsonl)
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCloseExportChatMenu();
                    onExportMarkdown();
                  }}
                  className="w-full inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <FileText className="w-3 h-3 text-[var(--accent)]" />
                  Markdown (.md)
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCloseExportChatMenu();
                    onExportHtml();
                  }}
                  className="w-full inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <Download className="w-3 h-3 text-[var(--accent)]" />
                  HTML Story (.html)
                </button>
                <div className="my-1 h-px bg-[var(--border-subtle)]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCloseExportChatMenu();
                    onExportAllChatsBundle();
                  }}
                  className="w-full inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)]"
                >
                  <Package className="w-3 h-3" />
                  All Chats Bundle ({characterThreads.length})
                </button>
              </div>
            )}
          </div>
          {hasImportJsonl && (
            <>
              <button
                type="button"
                onClick={() => jsonlInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] transition-colors"
              >
                <Upload className="w-3 h-3 text-[var(--accent)]" />
                Import JSONL
              </button>
              <input
                ref={jsonlInputRef}
                type="file"
                multiple
                accept=".jsonl,.ndjson,.txt"
                className="hidden"
                onChange={(e) => {
                  const files = e.target.files ? Array.from(e.target.files) : [];
                  if (files.length > 0) void onImportJsonlFiles(files);
                  e.target.value = '';
                }}
              />
            </>
          )}
        </div>

        {thread.checkpoints && thread.checkpoints.length > 0 && (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-2.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
              <Bookmark className="w-3 h-3 text-[var(--accent)]" />
              <span>Checkpoints ({thread.checkpoints.length})</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {thread.checkpoints.map((cp) => (
                <div
                  key={cp.id}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onEnsureMessageVisible(cp.messageId);
                    }}
                    className="text-[var(--text-primary)] hover:text-[var(--accent)] transition-colors"
                  >
                    {cp.name}
                  </button>
                  {onRespawnCheckpoint && (
                    <button
                      type="button"
                      onClick={() => {
                        onRespawnCheckpoint(thread.id, cp.id);
                        onClose();
                      }}
                      title="Auto-fork & rewind to checkpoint"
                      className="text-[10px] text-[var(--accent)] hover:underline ml-1"
                    >
                      Respawn
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-0.5">
          {filtered.length === 0 ? (
            <div className="py-6 text-center text-xs text-[var(--text-muted)]">
              No chats match &ldquo;{chatsFilter}&rdquo;.
            </div>
          ) : (
            filtered.map((t) => {
              const active = t.id === thread.id;
              const displayName = getThreadDisplayName(t, allCharacters);
              const lastMsg = t.messages[t.messages.length - 1];
              const rawSnippet = lastMsg
                ? getActiveMessageText(lastMsg)
                : (t._summaryOnly ? (t.lastMessagePreview ?? '') : '');
              const snippet = stripHiddenTags(resolveMacros(rawSnippet, macroCtx)).trim();
              const msgCount = t._summaryOnly ? (t.messageCount ?? 0) : t.messages.length;
              const confirming = confirmDeleteChatId === t.id;

              return (
                <div
                  key={t.id}
                  className={`rounded-xl border transition-colors flex items-center gap-2 px-3 py-2 ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectThread(t.id);
                      onClose();
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                        {displayName}
                      </span>
                      {t.isGroup && (
                        <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[9px] font-medium text-[var(--accent)] shrink-0">
                          Room
                        </span>
                      )}
                      <span className="text-[11px] font-mono-tabular text-[var(--text-muted)] shrink-0">
                        · {msgCount}
                      </span>
                      {active && (
                        <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                      )}
                    </div>
                    {snippet && (
                      <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                        {snippet}
                      </div>
                    )}
                  </button>

                  {confirming ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onConfirmDeleteChatIdChange(null);
                          onDeleteThread(t.id);
                          if (characterThreads.length <= 1) {
                            onClose();
                          }
                        }}
                        className="rounded px-2 py-1 text-[11px] font-semibold bg-[var(--danger)] text-white"
                      >
                        Remove
                      </button>
                      <button
                        type="button"
                        onClick={() => onConfirmDeleteChatIdChange(null)}
                        className="rounded px-1.5 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        No
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onConfirmDeleteChatIdChange(t.id)}
                      aria-label={`Remove chat ${t.branchName}`}
                      className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-bg)] shrink-0 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

export interface CompareSwipesModalProps {
  message: ChatMessage;
  compareOtherIdx: number;
  onCompareOtherIdxChange: (idx: number) => void;
  macroCtx: MacroContext;
  settings: UserSettings;
  onImageClick: (url: string, alt: string) => void;
  onClose: () => void;
}

export const CompareSwipesModal: React.FC<CompareSwipesModalProps> = ({
  message,
  compareOtherIdx,
  onCompareOtherIdxChange,
  macroCtx,
  settings,
  onImageClick,
  onClose,
}) => (
  <div
    role="dialog"
    aria-modal="true"
    aria-label="Compare swipes"
    onClick={onClose}
    className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
  >
    <div
      onClick={(e) => e.stopPropagation()}
      className="stable-modal-panel w-full max-w-4xl max-h-[85dvh] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] flex flex-col overflow-hidden shadow-2xl"
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-header)]">
        <div className="flex items-center gap-2 text-sm font-display font-semibold text-[var(--text-primary)]">
          <Columns2 className="w-4 h-4 text-[var(--accent)]" />
          Compare Swipes
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="text-[var(--text-muted)]">Against:</span>
          <select
            value={compareOtherIdx}
            onChange={(e) => onCompareOtherIdxChange(Number(e.target.value))}
            className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs text-[var(--text-primary)]"
          >
            {message.swipes.map((_, i) => (
              <option key={i} value={i}>
                Swipe {i + 1}
                {i === message.activeSwipeIndex ? ' (active)' : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[var(--border-subtle)]">
        <div className="p-4 space-y-2">
          <div className="text-[11px] font-medium text-[var(--accent)]">
            Active · Swipe {message.activeSwipeIndex + 1}
          </div>
          <ProseText
            text={resolveMacros(
              message.swipes[message.activeSwipeIndex] ?? '',
              macroCtx
            )}
            settings={settings}
            onImageClick={onImageClick}
          />
        </div>
        <div className="p-4 space-y-2">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">
            Compare · Swipe {compareOtherIdx + 1}
          </div>
          <ProseText
            text={resolveMacros(message.swipes[compareOtherIdx] ?? '', macroCtx)}
            settings={settings}
            onImageClick={onImageClick}
          />
        </div>
      </div>
    </div>
  </div>
);
