import React, { Suspense, lazy, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Image as ImageIcon,
  LayoutGrid,
  List,
  MessageSquare,
  MessageSquareText,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Tag,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  CharacterCard,
  CharacterViewMode,
  ChatThread,
  GroupReplyStrategy,
  UserPersona,
  UserSettings,
} from '../types/sable';
import { formatRelativeTime, getCharacterDisplayTitle } from '../core/characters';
import { getThreadDisplayName } from '../core/chatTree';
import { resolveMacros } from '../core/macros';
import { stripHiddenTags } from '../core/prose';
import { getActiveMessageText } from '../core/coreUtils';
import { deferredDownload } from '../core/media';
import { useResolvedAssetUrl } from '../services/assetStore';
import { AvatarPortrait, StackedRoomAvatars } from './AvatarPortrait';

const TITLE_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const TAG_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base' });

const GalleryPortraitCover: React.FC<{
  src?: string;
  name: string;
  forbidExternalMedia?: boolean;
}> = ({ src, name, forbidExternalMedia = false }) => {
  const resolvedSrc = useResolvedAssetUrl(src);
  const [failed, setFailed] = useState(false);

  React.useEffect(() => {
    setFailed(false);
  }, [resolvedSrc]);

  const isExternal = Boolean(resolvedSrc && /^(?:https?:)?\/\//i.test(resolvedSrc.trim()));
  const blocked = forbidExternalMedia && isExternal;

  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'S';

  if (!resolvedSrc || failed || blocked) {
    return (
      <div
        className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[var(--bg-active)] via-[var(--bg-surface-2)] to-[var(--bg-app)] text-[var(--accent)]/60 font-display text-5xl font-semibold select-none"
        aria-hidden="true"
      >
        {initials}
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={name}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="stable-avatar-img absolute inset-0 w-full h-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.03]"
    />
  );
};

const RoomEditorModal = lazy(() =>
  import('./RoomEditorModal').then((m) => ({ default: m.RoomEditorModal }))
);
const TagsModal = lazy(() =>
  import('./TagsModal').then((m) => ({ default: m.TagsModal }))
);

interface CharactersViewProps {
  characters: CharacterCard[];
  threads: ChatThread[];
  activePersona: UserPersona;
  personas?: UserPersona[];
  settings: UserSettings;
  onOpenThread: (threadId: string) => void;
  onOpenOrCreateForChar: (charId: string) => void;
  onCreateNewChat: (charId: string) => void;
  onCreateRoom: (params: {
    name: string;
    memberIds: string[];
    strategy: GroupReplyStrategy;
    mutedIds?: string[];
    weights?: Record<string, number>;
    forcedNextSpeakerId?: string;
  }) => void;
  onDeleteThread: (threadId: string) => void;
  onCreateCharacter: () => void;
  onEditCharacter: (char: CharacterCard) => void;
  onDuplicateCharacter: (char: CharacterCard) => void;
  onDeleteCharacter: (charId: string) => void;
  onImportCardFile: (file: File) => void;
  onImportCardFiles?: (files: File[]) => void;
  managedTags?: string[];
  onCreateTag?: (tag: string) => void;
  onRenameTag?: (oldTag: string, newTag: string) => void;
  onDeleteTag?: (tag: string) => void;
  onToggleTagOnCharacter?: (charId: string, tag: string) => void;
  onImportTagsPayload?: (tags: string[], assignmentsByName: Record<string, string[]>) => void;
  onChangeImportCardTags?: (mode: import('../types/stable').ImportTagMode) => void;
  onChangeViewMode?: (mode: CharacterViewMode) => void;
  onNotify?: (msg: string) => void;
  onOpenChatboxStudio?: () => void;
  isOutrider?: boolean;
  outriderDossierOpen?: boolean;
  onToggleOutriderDossier?: () => void;
}

export const CharactersView: React.FC<CharactersViewProps> = ({
  characters,
  threads,
  activePersona,
  personas = [],
  settings,
  onOpenThread,
  onOpenOrCreateForChar,
  onCreateNewChat,
  onCreateRoom,
  onDeleteThread,
  onCreateCharacter,
  onEditCharacter,
  onDuplicateCharacter,
  onDeleteCharacter,
  onImportCardFile,
  onImportCardFiles,
  managedTags = [],
  onCreateTag,
  onRenameTag,
  onDeleteTag,
  onToggleTagOnCharacter,
  onImportTagsPayload,
  onChangeImportCardTags,
  onChangeViewMode,
  onNotify,
  onOpenChatboxStudio,
  isOutrider = false,
  outriderDossierOpen = true,
  onToggleOutriderDossier,
}) => {
  const [query, setQuery] = useState('');
  const [activeTagFilter, setActiveTagFilter] = useState<string>('');
  const [tagsExpanded, setTagsExpanded] = useState(false);
  const [tagsModalOpen, setTagsModalOpen] = useState(false);
  const [confirmDeleteCharId, setConfirmDeleteCharId] = useState<string | null>(null);
  const [newRoomOpen, setNewRoomOpen] = useState(false);
  const [createTab, setCreateTab] = useState<'card' | 'room'>('card');
  const [selectedDossierId, setSelectedDossierId] = useState<string | null>(null);
  const [mobileDossierOpen, setMobileDossierOpen] = useState(false);
  const [dossierSection, setDossierSection] = useState<'overview' | 'greeting' | 'prompt'>('overview');
  const [localViewMode, setLocalViewMode] = useState<CharacterViewMode>(
    settings.characterViewMode ?? 'default'
  );
  const viewMode: CharacterViewMode = onChangeViewMode
    ? (settings.characterViewMode ?? 'default')
    : localViewMode;
  const handleSelectViewMode = (mode: CharacterViewMode) => {
    setLocalViewMode(mode);
    onChangeViewMode?.(mode);
  };
  const fileInputRef = useRef<HTMLInputElement>(null);

  const sortedThreads = useMemo(
    () => [...threads].sort((a, b) => b.updatedAt - a.updatedAt),
    [threads]
  );

  const threadCountByCharId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of threads) {
      if (t.characterId) {
        counts.set(t.characterId, (counts.get(t.characterId) ?? 0) + 1);
      }
      if (t.isGroup && t.groupMemberIds) {
        for (const mid of t.groupMemberIds) {
          if (mid !== t.characterId) {
            counts.set(mid, (counts.get(mid) ?? 0) + 1);
          }
        }
      }
    }
    return counts;
  }, [threads]);

  const activeThreadCards = useMemo(() => {
    const charById = new Map<string, CharacterCard>();
    for (const c of characters) charById.set(c.id, c);
    const personaById = new Map<string, UserPersona>();
    for (const p of personas) personaById.set(p.id, p);

    return sortedThreads
      .map((thread) => {
        const isRoom = Boolean(thread.isGroup);
        const memberCards = isRoom
          ? (thread.groupMemberIds ?? [])
              .map((id) => charById.get(id))
              .filter((c): c is CharacterCard => Boolean(c))
          : [];
        const leadChar = charById.get(thread.characterId) ?? memberCards[0];
        if (!leadChar && !isRoom) return null;

        const threadPersona = personaById.get(thread.personaId) ?? activePersona;
        const displayTitle = isRoom
          ? getThreadDisplayName(thread, memberCards.length > 0 ? memberCards : leadChar ? [leadChar] : [])
          : getCharacterDisplayTitle(leadChar!);
        const lastMsg = thread.messages[thread.messages.length - 1];
        const speakerCharName = lastMsg?.speakerName || thread.lastSpeakerName || leadChar?.name || 'AI';
        const lastPreview = lastMsg
          ? (() => {
              const resolved = resolveMacros(getActiveMessageText(lastMsg), {
                user: threadPersona.name,
                char: speakerCharName,
                pronouns: threadPersona.pronouns,
                seed: lastMsg.id,
              });
              return settings.stripOocTags ? stripHiddenTags(resolved) : resolved;
            })()
          : thread._summaryOnly && thread.lastMessagePreview
            ? (() => {
                const resolved = resolveMacros(thread.lastMessagePreview, {
                  user: threadPersona.name,
                  char: speakerCharName,
                  pronouns: threadPersona.pronouns,
                  seed: thread.id,
                });
                return settings.stripOocTags ? stripHiddenTags(resolved) : resolved;
              })()
            : 'Empty thread';
        const displayMsgCount = thread._summaryOnly
          ? (thread.messageCount ?? 0)
          : thread.messages.length;
        return {
          thread,
          isRoom,
          memberCards,
          leadChar,
          displayTitle,
          lastPreview,
          displayMsgCount,
          ageLabel: formatRelativeTime(thread.updatedAt),
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [sortedThreads, characters, personas, activePersona, settings.stripOocTags]);

  const allTags = useMemo(() => {
    const byLower = new Map<string, string>();
    for (const c of characters) {
      for (const raw of c.tags) {
        const clean = raw.trim();
        if (!clean) continue;
        const lower = clean.toLowerCase();
        if (!byLower.has(lower)) byLower.set(lower, clean);
      }
    }
    return Array.from(byLower.values()).sort((a, b) => TAG_COLLATOR.compare(a, b));
  }, [characters]);

  const combinedTags = useMemo(() => {
    const byLower = new Map<string, string>();
    for (const raw of managedTags) {
      const clean = raw.trim();
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (!byLower.has(lower)) byLower.set(lower, clean);
    }
    for (const raw of allTags) {
      const clean = raw.trim();
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (!byLower.has(lower)) byLower.set(lower, clean);
    }
    return Array.from(byLower.values()).sort((a, b) => TAG_COLLATOR.compare(a, b));
  }, [managedTags, allTags]);

  const handleExportAllCharacters = () => {
    if (characters.length === 0) {
      onNotify?.('No characters to export');
      return;
    }
    const payload = {
      format: 'stable-characters-bundle-v1',
      version: 1,
      exportedAt: new Date().toISOString(),
      count: characters.length,
      characters,
    };
    const stamp = new Date().toISOString().slice(0, 10);
    deferredDownload(
      `stable-characters-${stamp}.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
    onNotify?.(`Exported ${characters.length} character${characters.length === 1 ? '' : 's'} bundle`);
  };

  const filteredCharacters = useMemo(() => {
    const tagLower = activeTagFilter.toLowerCase();
    const q = query.trim().toLowerCase();
    return characters
      .filter((c) => {
        if (tagLower && !c.tags.some((t) => t.toLowerCase() === tagLower)) {
          return false;
        }
        if (!q) return true;
        const displayTitle = getCharacterDisplayTitle(c).toLowerCase();
        const nickname = (c.nickname ?? '').toLowerCase();
        return (
          displayTitle.includes(q) ||
          c.name.toLowerCase().includes(q) ||
          nickname.includes(q)
        );
      })
      .sort((a, b) =>
        TITLE_COLLATOR.compare(getCharacterDisplayTitle(a), getCharacterDisplayTitle(b))
      );
  }, [characters, activeTagFilter, query]);

  const selectedDossierChar = useMemo(() => {
    if (!isOutrider) return null;
    if (selectedDossierId) {
      const found = characters.find((c) => c.id === selectedDossierId);
      if (found) return found;
    }
    return filteredCharacters[0] ?? characters[0] ?? null;
  }, [isOutrider, selectedDossierId, characters, filteredCharacters]);

  const selectedDossierThreads = useMemo(() => {
    if (!selectedDossierChar) return [];
    return sortedThreads.filter(
      (t) =>
        t.characterId === selectedDossierChar.id ||
        Boolean(t.isGroup && t.groupMemberIds?.includes(selectedDossierChar.id))
    );
  }, [selectedDossierChar, sortedThreads]);

  if (isOutrider) {
    const dossierTitle = selectedDossierChar ? getCharacterDisplayTitle(selectedDossierChar) : '';
    const dossierLoreCount = selectedDossierChar?.character_book.entries.length ?? 0;
    const hasDossierLore = dossierLoreCount > 0 || Boolean(selectedDossierChar?.linkedLorebookId);
    const dossierConfirmDelete = Boolean(
      selectedDossierChar && confirmDeleteCharId === selectedDossierChar.id
    );

    const renderDossierBody = (isMobile: boolean) => {
      if (!selectedDossierChar) {
        return (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-xs text-[var(--text-muted)]">
            Select a character from the roster to inspect their dossier and jump straight into a scene.
          </div>
        );
      }

      return (
        <div className="flex flex-col h-full min-h-0">
          <div className="h-11 shrink-0 px-4 flex items-center justify-between border-b border-[var(--border-subtle)]">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Live Dossier
            </span>
            <div className="flex items-center gap-1">
              {isMobile ? (
                <button
                  type="button"
                  onClick={() => setMobileDossierOpen(false)}
                  className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] px-2 py-1 rounded-md hover:bg-[var(--bg-hover)]"
                >
                  Close
                </button>
              ) : (
                onToggleOutriderDossier && (
                  <button
                    type="button"
                    onClick={onToggleOutriderDossier}
                    aria-label="Hide dossier"
                    className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                )
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {/* Hero Portrait + Identity */}
            <div className="flex items-start gap-3.5">
              <AvatarPortrait
                src={selectedDossierChar.avatar}
                name={dossierTitle}
                shape={settings.avatarShape}
                fitMode={settings.avatarFitMode}
                borderStyle={settings.avatarBorderStyle}
                forbidExternalMedia={settings.forbidExternalMedia}
                className="w-20 h-20 shrink-0"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <h2 className="font-display text-base font-semibold text-[var(--text-primary)] leading-tight break-words">
                  {dossierTitle}
                </h2>
                <div className="text-[11px] text-[var(--text-muted)] leading-snug">
                  <span>{selectedDossierThreads.length} chats</span>
                  {hasDossierLore && (
                    <>
                      {' · '}
                      <span className="text-[var(--accent)]">
                        {dossierLoreCount > 0 ? `${dossierLoreCount} lore` : 'Linked lore'}
                      </span>
                    </>
                  )}
                  {selectedDossierChar.character_version && (
                    <>
                      {' · '}
                      <span>v{selectedDossierChar.character_version}</span>
                    </>
                  )}
                </div>
                {selectedDossierChar.creator && (
                  <div className="text-[11px] text-[var(--text-muted)] truncate">
                    By {selectedDossierChar.creator}
                  </div>
                )}
              </div>
            </div>

            {/* Primary Actions */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onOpenOrCreateForChar(selectedDossierChar.id)}
                className="col-span-2 inline-flex items-center justify-center gap-1.5 h-9 rounded-lg bg-[var(--accent)] text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                {selectedDossierThreads.length > 0 ? 'Continue Chat' : 'Start First Chat'}
              </button>
              <button
                type="button"
                onClick={() => onCreateNewChat(selectedDossierChar.id)}
                className="inline-flex items-center justify-center gap-1.5 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
              >
                <Plus className="w-3.5 h-3.5 text-[var(--accent)]" />
                New Branch
              </button>
              <button
                type="button"
                onClick={() => onEditCharacter(selectedDossierChar)}
                className="inline-flex items-center justify-center gap-1.5 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" />
                Edit Card
              </button>
              <button
                type="button"
                onClick={() => onDuplicateCharacter(selectedDossierChar)}
                className="inline-flex items-center justify-center gap-1.5 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              >
                <Copy className="w-3.5 h-3.5" />
                Duplicate
              </button>
              {dossierConfirmDelete ? (
                <div className="flex items-center gap-1 h-8">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDeleteCharId(null);
                      setSelectedDossierId(null);
                      setMobileDossierOpen(false);
                      onDeleteCharacter(selectedDossierChar.id);
                    }}
                    className="flex-1 h-full rounded-lg bg-[var(--danger)] text-white text-[11px] font-semibold"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteCharId(null)}
                    className="px-2 h-full rounded-lg border border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]"
                  >
                    No
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteCharId(selectedDossierChar.id)}
                  className="inline-flex items-center justify-center gap-1.5 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--danger)] hover:border-[var(--danger)]/60 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              )}
            </div>

            {/* Active Branches for Selected Character */}
            <div className="space-y-1.5 pt-3 border-t border-[var(--border-subtle)]">
              <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                <span>Threads</span>
                <span className="font-mono tabular-nums">{selectedDossierThreads.length}</span>
              </div>
              {selectedDossierThreads.length > 0 ? (
                <div className="divide-y divide-[var(--border-subtle)]/60 max-h-40 overflow-y-auto">
                  {selectedDossierThreads.slice(0, 8).map((t) => {
                    const count = t._summaryOnly ? (t.messageCount ?? 0) : t.messages.length;
                    return (
                      <div key={t.id} className="flex items-center gap-2 py-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenThread(t.id)}
                          className="flex-1 min-w-0 text-left group"
                        >
                          <div className="text-xs font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)] truncate">
                            {t.isGroup ? getThreadDisplayName(t, characters) : (t.branchName || 'Main')}
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)] font-mono tabular-nums">
                            {count} msgs · {formatRelativeTime(t.updatedAt)}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteThread(t.id)}
                          aria-label={`Delete thread ${t.branchName}`}
                          className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--danger)]"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[11px] text-[var(--text-muted)]">No conversations started yet.</p>
              )}
            </div>

            {/* Dossier Content Tabs */}
            <div className="space-y-2.5 pt-3 border-t border-[var(--border-subtle)]">
              <div className="flex items-center gap-4 border-b border-[var(--border-subtle)] text-[11px]">
                {(
                  [
                    ['overview', 'Overview'],
                    ['greeting', 'Greeting'],
                    ['prompt', 'System'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={dossierSection === key}
                    onClick={() => setDossierSection(key)}
                    className={`pb-2 font-medium border-b-2 -mb-px transition-colors ${
                      dossierSection === key
                        ? 'border-[var(--accent)] text-[var(--text-primary)]'
                        : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {dossierSection === 'overview' && (
                <div className="space-y-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {selectedDossierChar.tags.length > 0 && (
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {selectedDossierChar.tags.join(' · ')}
                    </div>
                  )}
                  {selectedDossierChar.scenario && (
                    <div>
                      <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)] mb-1">
                        Scenario
                      </div>
                      <p className="whitespace-pre-wrap line-clamp-6">{selectedDossierChar.scenario}</p>
                    </div>
                  )}
                  {selectedDossierChar.description && (
                    <div>
                      <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)] mb-1">
                        Description
                      </div>
                      <p className="whitespace-pre-wrap line-clamp-8">{selectedDossierChar.description}</p>
                    </div>
                  )}
                  {!selectedDossierChar.scenario && !selectedDossierChar.description && (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      No scenario or description saved yet.
                    </p>
                  )}
                </div>
              )}

              {dossierSection === 'greeting' && (
                <div className="space-y-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {selectedDossierChar.first_mes ? (
                    <p className="whitespace-pre-wrap line-clamp-12">{selectedDossierChar.first_mes}</p>
                  ) : (
                    <p className="text-[11px] text-[var(--text-muted)]">No opening greeting defined.</p>
                  )}
                  {selectedDossierChar.alternate_greetings.length > 0 && (
                    <div className="text-[11px] text-[var(--text-muted)] pt-1">
                      + {selectedDossierChar.alternate_greetings.length} alternate greeting
                      {selectedDossierChar.alternate_greetings.length === 1 ? '' : 's'}
                    </div>
                  )}
                </div>
              )}

              {dossierSection === 'prompt' && (
                <div className="space-y-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {selectedDossierChar.system_prompt ? (
                    <div>
                      <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)] mb-1">
                        System Prompt
                      </div>
                      <p className="whitespace-pre-wrap line-clamp-8 font-mono text-[11px]">
                        {selectedDossierChar.system_prompt}
                      </p>
                    </div>
                  ) : (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Uses global System instructions.
                    </p>
                  )}
                  {selectedDossierChar.creator_notes && (
                    <div>
                      <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)] mb-1">
                        Creator Notes
                      </div>
                      <p className="whitespace-pre-wrap line-clamp-6 text-[11px] text-[var(--text-muted)]">
                        {selectedDossierChar.creator_notes}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      );
    };

    return (
      <div className="stable-view stable-view-characters flex-1 min-h-0 flex flex-row overflow-hidden bg-[var(--bg-app)]">
        {/* Left/Main Roster Canvas */}
        <div
          data-outrider-pane="roster"
          className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden"
        >
          {/* Sticky Studio Command Bar */}
          <div className="shrink-0 px-4 sm:px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-app)] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-baseline gap-2 min-w-0">
                <h1 className="font-display text-lg font-semibold text-[var(--text-primary)] tracking-tight">
                  Cast Roster
                </h1>
                <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                  {filteredCharacters.length} cards · {sortedThreads.length} active
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="new-room-btn"
                  onClick={() => setNewRoomOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 h-8 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors whitespace-nowrap"
                >
                  <Users className="w-3.5 h-3.5 text-[var(--accent)]" />
                  Room
                </button>
                <button
                  type="button"
                  data-testid="export-all-chars-btn"
                  onClick={handleExportAllCharacters}
                  disabled={characters.length === 0}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 h-8 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45 transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Export</span>
                </button>
                <button
                  type="button"
                  data-testid="import-card-btn"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 h-8 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Import</span>
                </button>
                <button
                  type="button"
                  onClick={onCreateCharacter}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 h-8 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Card
                </button>
                {!outriderDossierOpen && onToggleOutriderDossier && (
                  <button
                    type="button"
                    onClick={onToggleOutriderDossier}
                    className="hidden lg:inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 h-8 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Dossier
                  </button>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".png,.json,.stbl,application/json,image/png"
                  className="hidden"
                  aria-label="Import character card PNG, JSON, or .stbl"
                  onChange={(e) => {
                    const files = e.target.files ? Array.from(e.target.files) : [];
                    if (files.length > 0) {
                      if (onImportCardFiles) onImportCardFiles(files);
                      else files.forEach((file) => onImportCardFile(file));
                      e.target.value = '';
                    }
                  }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter roster by name..."
                    aria-label="Search characters by name"
                    className="w-full h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-8 pr-2.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  data-testid="manage-tags-btn"
                  onClick={() => setTagsModalOpen(true)}
                  className="inline-flex items-center gap-1 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap"
                >
                  <Tag className="w-3.5 h-3.5 text-[var(--accent)]" />
                  Tags
                </button>
              </div>

              <div
                role="group"
                aria-label="Character view mode"
                className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5 shrink-0"
              >
                {(
                  [
                    ['gallery', 'Gallery', ImageIcon],
                    ['default', 'Cards', LayoutGrid],
                    ['compact', 'List', List],
                  ] as const
                ).map(([mode, label, Icon]) => {
                  const active = viewMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      data-testid={`char-view-mode-${mode}`}
                      aria-pressed={active}
                      onClick={() => handleSelectViewMode(mode)}
                      className={`inline-flex items-center gap-1 rounded-md px-2 h-7 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[var(--accent)]' : ''}`} />
                      <span className="hidden sm:inline">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {allTags.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setActiveTagFilter('')}
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                    !activeTagFilter
                      ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  All
                </button>
                {allTags.slice(0, tagsExpanded ? allTags.length : 10).map((tag) => {
                  const active = activeTagFilter.toLowerCase() === tag.toLowerCase();
                  return (
                    <button
                      key={tag}
                      type="button"
                      data-testid={`tag-filter-${tag}`}
                      onClick={() => setActiveTagFilter(active ? '' : tag)}
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
                {allTags.length > 10 && (
                  <button
                    type="button"
                    onClick={() => setTagsExpanded((v) => !v)}
                    className="text-[11px] font-medium text-[var(--accent)] px-1.5 whitespace-nowrap shrink-0"
                  >
                    {tagsExpanded ? 'Less' : `+${allTags.length - 10} more`}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Scrollable Main Area: Compact Recent Strip + Interactive Grid */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
            {activeThreadCards.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)] shrink-0 pr-1">
                  Resume
                </span>
                {activeThreadCards.slice(0, 8).map(({ thread, isRoom, memberCards, leadChar, displayTitle, displayMsgCount }) => (
                  <button
                    key={thread.id}
                    type="button"
                    onClick={() => onOpenThread(thread.id)}
                    className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 hover:border-[var(--accent)] transition-colors shrink-0 max-w-[210px]"
                  >
                    {isRoom && memberCards.length > 0 ? (
                      <StackedRoomAvatars
                        members={memberCards}
                        shape={settings.avatarShape}
                        fitMode={settings.avatarFitMode}
                        borderStyle={settings.avatarBorderStyle}
                        size="sm"
                        forbidExternalMedia={settings.forbidExternalMedia}
                      />
                    ) : (
                      <AvatarPortrait
                        src={leadChar?.avatar}
                        name={displayTitle}
                        shape={settings.avatarShape}
                        fitMode={settings.avatarFitMode}
                        borderStyle={settings.avatarBorderStyle}
                        forbidExternalMedia={settings.forbidExternalMedia}
                        className="w-6 h-6 shrink-0"
                      />
                    )}
                    <div className="min-w-0 text-left">
                      <div className="text-[11px] font-medium text-[var(--text-primary)] truncate">
                        {displayTitle}
                      </div>
                      <div className="text-[10px] font-mono tabular-nums text-[var(--text-muted)]">
                        {displayMsgCount} msgs
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {characters.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-10 text-center space-y-3">
                <p className="text-xs text-[var(--text-secondary)]">
                  No characters yet. Create a character card or import a PNG, JSON, or .stbl file.
                </p>
                <button
                  type="button"
                  onClick={onCreateCharacter}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-fg)]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create Character
                </button>
              </div>
            ) : filteredCharacters.length === 0 ? (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center space-y-2">
                <p className="text-xs text-[var(--text-secondary)]">No characters match the current filters.</p>
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setActiveTagFilter('');
                  }}
                  className="text-xs font-medium text-[var(--accent)] hover:underline"
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <div
                data-testid={`characters-grid-${viewMode}`}
                className={
                  viewMode === 'gallery'
                    ? 'grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3'
                    : viewMode === 'compact'
                      ? 'divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden'
                      : 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5'
                }
              >
                {filteredCharacters.map((char) => {
                  const displayTitle = getCharacterDisplayTitle(char);
                  const selected = selectedDossierChar?.id === char.id;
                  const count = threadCountByCharId.get(char.id) ?? 0;
                  const hasLore = char.character_book.entries.length > 0 || Boolean(char.linkedLorebookId);

                  if (viewMode === 'gallery') {
                    return (
                      <button
                        key={char.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          setSelectedDossierId(char.id);
                          if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                            setMobileDossierOpen(true);
                          }
                        }}
                        onDoubleClick={() => onOpenOrCreateForChar(char.id)}
                        className={`group relative aspect-[3/4] rounded-xl border overflow-hidden text-left transition-colors ${
                          selected
                            ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]/60'
                            : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <GalleryPortraitCover
                          src={char.avatar}
                          name={displayTitle}
                          forbidExternalMedia={settings.forbidExternalMedia}
                        />
                        <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/85 via-black/45 to-transparent pointer-events-none" />
                        <div className="absolute inset-x-0 bottom-0 p-2.5">
                          <div className="font-display text-sm font-semibold text-white truncate drop-shadow-sm">
                            {displayTitle}
                          </div>
                          <div className="text-[10px] text-white/75 truncate">
                            {count} chats{hasLore ? ' · Lore' : ''}
                          </div>
                        </div>
                      </button>
                    );
                  }

                  if (viewMode === 'compact') {
                    return (
                      <button
                        key={char.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          setSelectedDossierId(char.id);
                          if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                            setMobileDossierOpen(true);
                          }
                        }}
                        onDoubleClick={() => onOpenOrCreateForChar(char.id)}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors ${
                          selected
                            ? 'bg-[var(--bg-active)]'
                            : 'hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <AvatarPortrait
                          src={char.avatar}
                          name={displayTitle}
                          shape={settings.avatarShape}
                          fitMode={settings.avatarFitMode}
                          borderStyle={settings.avatarBorderStyle}
                          forbidExternalMedia={settings.forbidExternalMedia}
                          className="w-9 h-9 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                            {displayTitle}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] truncate">
                            {char.tags.slice(0, 3).join(' · ') || char.title || 'Character'}
                          </div>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)] shrink-0">
                          {count}
                        </span>
                      </button>
                    );
                  }

                  return (
                    <button
                      key={char.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setSelectedDossierId(char.id);
                        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                          setMobileDossierOpen(true);
                        }
                      }}
                      onDoubleClick={() => onOpenOrCreateForChar(char.id)}
                      className={`w-full flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                        selected
                          ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <AvatarPortrait
                        src={char.avatar}
                        name={displayTitle}
                        shape={settings.avatarShape}
                        fitMode={settings.avatarFitMode}
                        borderStyle={settings.avatarBorderStyle}
                        forbidExternalMedia={settings.forbidExternalMedia}
                        className="w-12 h-12 shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="font-display text-sm font-semibold text-[var(--text-primary)] truncate">
                          {displayTitle}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
                          {count} chats{hasLore ? ' · Lore' : ''}
                        </div>
                        {char.tags.length > 0 && (
                          <div className="text-[11px] text-[var(--text-secondary)]/85 truncate pt-0.5">
                            {char.tags.slice(0, 3).join(' · ')}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Desktop Live Dossier Pane */}
        {outriderDossierOpen && (
          <aside
            data-outrider-pane="dossier"
            aria-label="Character live dossier"
            style={{ width: 'var(--shell-dossier-w, 348px)' }}
            className="hidden lg:flex flex-col shrink-0 h-full border-l border-[var(--shell-border,var(--border-subtle))] bg-[var(--shell-bg-inspector,var(--bg-surface))]"
          >
            {renderDossierBody(false)}
          </aside>
        )}

        {/* Mobile Slide-Over Dossier */}
        {mobileDossierOpen && (
          <div
            className="fixed inset-0 z-40 lg:hidden flex justify-end bg-black/60 backdrop-blur-[2px]"
            onClick={() => setMobileDossierOpen(false)}
          >
            <aside
              data-outrider-pane="dossier"
              aria-label="Character live dossier"
              onClick={(e) => e.stopPropagation()}
              className="w-[min(360px,92vw)] h-full bg-[var(--bg-surface)] border-l border-[var(--border-strong)] shadow-2xl"
            >
              {renderDossierBody(true)}
            </aside>
          </div>
        )}

        {newRoomOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Create new character card or room"
            data-stable-region="modal"
            onClick={() => setNewRoomOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="stable-modal-panel w-full max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 sm:p-5 shadow-2xl flex flex-col max-h-[85dvh] gap-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div
                  role="tablist"
                  aria-label="Creation type"
                  className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5"
                >
                  <button
                    type="button"
                    role="tab"
                    data-testid="create-modal-tab-card"
                    aria-selected={createTab === 'card'}
                    onClick={() => setCreateTab('card')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      createTab === 'card'
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Card
                  </button>
                  <button
                    type="button"
                    role="tab"
                    data-testid="create-modal-tab-room"
                    aria-selected={createTab === 'room'}
                    onClick={() => setCreateTab('room')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      createTab === 'room'
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    Room
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setNewRoomOpen(false)}
                  aria-label="Close create window"
                  className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {createTab === 'card' ? (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-5 space-y-4">
                  <div className="space-y-1">
                    <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                      New Character Card
                    </h2>
                    <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                      Start from a blank V2/V3 character card with name, portrait, description, personality, greetings, and embedded lorebook.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="create-modal-launch-card-btn"
                      onClick={() => {
                        setNewRoomOpen(false);
                        onCreateCharacter();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Create Character Card
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNewRoomOpen(false);
                        fileInputRef.current?.click();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5 text-[var(--accent)]" />
                      Import PNG / JSON / .stbl
                    </button>
                  </div>
                </div>
              ) : (
                <Suspense fallback={null}>
                  <RoomEditorModal
                    embedded
                    mode="create"
                    characters={characters}
                    avatarShape={settings.avatarShape}
                    forbidExternalMedia={settings.forbidExternalMedia}
                    onSave={onCreateRoom}
                    onClose={() => setNewRoomOpen(false)}
                  />
                </Suspense>
              )}
            </div>
          </div>
        )}

        {tagsModalOpen && (
          <Suspense fallback={null}>
            <TagsModal
              characters={characters}
              managedTags={combinedTags}
              onCreateTag={(tag) => onCreateTag?.(tag)}
              onRenameTag={(oldTag, newTag) => onRenameTag?.(oldTag, newTag)}
              onDeleteTag={(tag) => {
                if (activeTagFilter.toLowerCase() === tag.toLowerCase()) setActiveTagFilter('');
                onDeleteTag?.(tag);
              }}
              onToggleTagOnCharacter={(charId, tag) => onToggleTagOnCharacter?.(charId, tag)}
              onImportTagsPayload={(tags, assignments) => onImportTagsPayload?.(tags, assignments)}
              importCardTags={settings.importCardTags}
              onChangeImportCardTags={onChangeImportCardTags}
              onNotify={(msg) => onNotify?.(msg)}
              onClose={() => setTagsModalOpen(false)}
            />
          </Suspense>
        )}
      </div>
    );
  }

  return (
    <div className="stable-view stable-view-characters flex-1 overflow-y-auto px-4 sm:px-6 py-4 bg-[var(--bg-app)]">
      <div className="max-w-7xl mx-auto space-y-5">
        {/* # Active Chats */}
        <section aria-label="Active chats">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)] flex items-baseline gap-1.5">
              <span>Active Chats:</span>
              <span className="font-mono-tabular text-sm font-medium text-[var(--text-muted)]">
                {sortedThreads.length}
              </span>
            </h2>

            {onOpenChatboxStudio && (
              <button
                type="button"
                data-testid="open-chatbox-studio-btn"
                onClick={onOpenChatboxStudio}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] transition-colors whitespace-nowrap min-h-[32px]"
              >
                <MessageSquareText className="w-3.5 h-3.5 text-[var(--accent)]" />
                Customize Chatbox
              </button>
            )}
          </div>

          {sortedThreads.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-4 text-center text-xs text-[var(--text-muted)]">
              No active chats yet. Choose a character below to begin a story, or create a Room.
            </div>
          ) : (
            <div
              data-testid="active-chats-scroll"
              className="active-chats-scroll flex items-stretch gap-2.5 overflow-x-auto pb-3.5 snap-x"
            >
              {activeThreadCards.map(({
                thread,
                isRoom,
                memberCards,
                leadChar,
                displayTitle,
                lastPreview,
                displayMsgCount,
                ageLabel,
              }) => {

                return (
                  <div
                    key={thread.id}
                    className="group relative min-w-[260px] max-w-[300px] shrink-0 snap-start rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/60 transition-colors flex flex-col justify-between"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenThread(thread.id)}
                      className="w-full p-3 text-left flex-1 flex flex-col gap-2"
                    >
                      <div className="flex items-start gap-2.5 pr-6">
                        {isRoom && memberCards.length > 0 ? (
                          <StackedRoomAvatars
                            members={memberCards}
                            shape={settings.avatarShape}
                            fitMode={settings.avatarFitMode}
                            borderStyle={settings.avatarBorderStyle}
                            size="sm"
                            forbidExternalMedia={settings.forbidExternalMedia}
                          />
                        ) : (
                          <AvatarPortrait
                            src={leadChar?.avatar}
                            name={displayTitle}
                            shape={settings.avatarShape}
                            fitMode={settings.avatarFitMode}
                            borderStyle={settings.avatarBorderStyle}
                            size="sm"
                            forbidExternalMedia={settings.forbidExternalMedia}
                            className="shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-display text-sm font-semibold text-[var(--text-primary)] truncate max-w-[140px]">
                              {displayTitle}
                            </span>
                            <span
                              className="inline-flex items-center gap-1 text-[10px] text-[var(--text-muted)] font-mono-tabular whitespace-nowrap"
                              title={`Last updated ${ageLabel}`}
                            >
                              <Clock className="w-3 h-3 shrink-0" />
                              {ageLabel}
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5 flex items-center gap-1">
                            {isRoom ? (
                              <span className="text-[var(--accent)] font-medium">
                                Room ({memberCards.length})
                              </span>
                            ) : (
                              <span className="truncate">{thread.branchName}</span>
                            )}
                            <span>·</span>
                            <span className="font-mono-tabular shrink-0">
                              {displayMsgCount} msgs
                            </span>
                          </div>
                        </div>
                      </div>
                      <p className="text-xs leading-snug text-[var(--text-secondary)] line-clamp-2">
                        {lastPreview}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteThread(thread.id);
                      }}
                      aria-label={`Close chat ${displayTitle}`}
                      className="absolute top-2 right-2 p-1 rounded-md text-[var(--text-muted)] opacity-75 group-hover:opacity-100 hover:text-[var(--danger)] hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Subtle divider line only when no overflow scrollbar track renders */}
          {sortedThreads.length === 0 && (
            <div className="w-full h-px mt-4 bg-gradient-to-r from-transparent via-[var(--border-strong)] to-transparent" />
          )}
        </section>

        {/* # Characters */}
        <section aria-label="Character list" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="font-display text-lg font-semibold text-[var(--text-primary)] flex items-baseline gap-1.5">
              <span>Characters:</span>
              <span className="font-mono-tabular text-sm font-medium text-[var(--text-muted)]">
                {filteredCharacters.length}
              </span>
            </h1>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="export-all-chars-btn"
                onClick={handleExportAllCharacters}
                disabled={characters.length === 0}
                title="Export all characters as a single JSON bundle"
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)]/60 hover:text-[var(--text-primary)] disabled:opacity-45 transition-colors whitespace-nowrap min-h-[32px]"
              >
                <Download className="w-3.5 h-3.5" />
                Export
              </button>

              <button
                type="button"
                data-testid="import-card-btn"
                onClick={() => fileInputRef.current?.click()}
                title="Import character card PNG, JSON, or .stbl"
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)]/60 hover:text-[var(--text-primary)] transition-colors whitespace-nowrap min-h-[32px]"
              >
                <Upload className="w-3.5 h-3.5" />
                Import
              </button>

              <button
                type="button"
                data-testid="new-card-or-room-btn"
                onClick={() => {
                  setCreateTab('card');
                  setNewRoomOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors whitespace-nowrap min-h-[32px]"
              >
                <Plus className="w-3.5 h-3.5" />
                New
              </button>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".png,.json,.stbl,application/json,image/png"
                className="hidden"
                aria-label="Import character card PNG, JSON, or .stbl"
                onChange={(e) => {
                  const files = e.target.files ? Array.from(e.target.files) : [];
                  if (files.length > 0) {
                    if (onImportCardFiles) {
                      onImportCardFiles(files);
                    } else {
                      files.forEach((file) => onImportCardFile(file));
                    }
                    e.target.value = '';
                  }
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
              <div className="relative flex-1 min-w-[160px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by name..."
                  aria-label="Search characters by name"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-8 pr-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none min-h-[32px]"
                />
              </div>

              <button
                type="button"
                data-testid="manage-tags-btn"
                onClick={() => setTagsModalOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)]/60 hover:text-[var(--text-primary)] transition-colors whitespace-nowrap min-h-[32px]"
              >
                <Tag className="w-3.5 h-3.5 text-[var(--accent)]" />
                Tags
              </button>
            </div>

            <div
              role="group"
              aria-label="Character view mode"
              className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 shrink-0"
            >
              {(
                [
                  ['default', 'Default', LayoutGrid],
                  ['gallery', 'Gallery', ImageIcon],
                  ['compact', 'Compact', List],
                ] as const
              ).map(([mode, label, Icon]) => {
                const active = viewMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    data-testid={`char-view-mode-${mode}`}
                    aria-pressed={active}
                    title={`${label} view`}
                    onClick={() => handleSelectViewMode(mode)}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap min-h-[28px] ${
                      active
                        ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[var(--accent)]' : ''}`} />
                    <span className="hidden sm:inline">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {allTags.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setActiveTagFilter('')}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  !activeTagFilter
                    ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                All
              </button>
              <button
                type="button"
                data-testid="toggle-tags-drawer-btn"
                aria-expanded={tagsExpanded}
                aria-label={tagsExpanded ? 'Collapse tag filters' : 'Expand tag filters'}
                title={tagsExpanded ? 'Hide tags' : 'Filter by tag (A–Z)'}
                onClick={() => setTagsExpanded((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  tagsExpanded || activeTagFilter
                    ? 'border-[var(--accent)]/70 bg-[var(--bg-active)] text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3 text-[var(--accent)] shrink-0" />
                {!tagsExpanded && activeTagFilter && (
                  <span className="max-w-[120px] truncate">{activeTagFilter}</span>
                )}
                {tagsExpanded ? (
                  <ChevronLeft className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                ) : (
                  <ChevronRight className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                )}
              </button>
              {tagsExpanded &&
                allTags.map((tag) => {
                  const active = activeTagFilter.toLowerCase() === tag.toLowerCase();
                  return (
                    <button
                      key={tag}
                      type="button"
                      data-testid={`tag-filter-${tag}`}
                      onClick={() => setActiveTagFilter(active ? '' : tag)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
            </div>
          )}

          {characters.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-8 text-center space-y-3">
              <p className="text-xs text-[var(--text-secondary)]">
                No characters yet. Create a new character card or import a PNG, JSON, or .stbl card.
              </p>
              <button
                type="button"
                onClick={onCreateCharacter}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)]"
              >
                <Plus className="w-3.5 h-3.5" />
                Create Character
              </button>
            </div>
          ) : filteredCharacters.length === 0 ? (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center space-y-2.5">
              <p className="text-xs text-[var(--text-secondary)]">
                {query.trim() && activeTagFilter
                  ? `No characters match "${query.trim()}" in tag "${activeTagFilter}".`
                  : query.trim()
                    ? `No characters match "${query.trim()}".`
                    : `No characters found with tag "${activeTagFilter}".`}
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setActiveTagFilter('');
                }}
                className="text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Clear filters
              </button>
            </div>
          ) : viewMode === 'gallery' ? (
            <div
              data-testid="characters-grid-gallery"
              className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5"
            >
              {filteredCharacters.map((char) => {
                const displayTitle = getCharacterDisplayTitle(char);
                const confirmingDelete = confirmDeleteCharId === char.id;

                return (
                  <article
                    key={char.id}
                    className="stable-char-card stable-gallery-card group relative aspect-[3/4] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden hover:border-[var(--accent)]/70 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenOrCreateForChar(char.id)}
                      aria-label={`Open chat with ${displayTitle}`}
                      className="absolute inset-0 w-full h-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    >
                      <GalleryPortraitCover
                        src={char.avatar}
                        name={displayTitle}
                        forbidExternalMedia={settings.forbidExternalMedia}
                      />
                      <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/85 via-black/40 to-transparent pointer-events-none" />
                    </button>

                    {/* Top-right Edit & Delete overlay */}
                    <div className="absolute top-2 right-2 z-10 flex items-center gap-1 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
                      {confirmingDelete ? (
                        <div className="flex items-center gap-1 rounded-lg border border-[var(--danger)]/60 bg-black/85 px-1.5 py-1 shadow-md">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteCharId(null);
                              onDeleteCharacter(char.id);
                            }}
                            aria-label={`Confirm delete ${displayTitle}`}
                            className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[var(--danger)] text-white"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteCharId(null);
                            }}
                            className="rounded px-1.5 py-0.5 text-[10px] text-white/75 hover:text-white"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onEditCharacter(char);
                            }}
                            aria-label={`Edit ${displayTitle}`}
                            title={`Edit ${displayTitle}`}
                            className="p-1.5 rounded-md bg-black/65 border border-white/15 text-white/90 hover:text-white hover:border-white/40 transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteCharId(char.id);
                            }}
                            aria-label={`Delete ${displayTitle}`}
                            title={`Delete ${displayTitle}`}
                            className="p-1.5 rounded-md bg-black/65 border border-white/15 text-white/90 hover:text-red-300 hover:border-red-400/50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>

                    {/* Clean bottom portrait caption: name only */}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 p-3 flex items-end justify-between gap-2">
                      <h3 className="font-display text-sm font-semibold text-white leading-tight truncate drop-shadow-sm">
                        {displayTitle}
                      </h3>
                      <div className="pointer-events-auto flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCreateNewChat(char.id);
                          }}
                          aria-label={`Start new chat with ${displayTitle}`}
                          title={`New chat with ${displayTitle}`}
                          className="p-1.5 rounded-md bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDuplicateCharacter(char);
                          }}
                          aria-label={`Duplicate ${displayTitle}`}
                          title={`Duplicate ${displayTitle}`}
                          className="p-1.5 rounded-md bg-black/65 border border-white/20 text-white/90 hover:bg-black/85 transition-colors"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : viewMode === 'compact' ? (
            <div
              data-testid="characters-grid-compact"
              className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5"
            >
              {filteredCharacters.map((char) => {
                const displayTitle = getCharacterDisplayTitle(char);
                const charThreadCount = threadCountByCharId.get(char.id) ?? 0;
                const loreCount = char.character_book.entries.length;
                const hasLoreIndicator = loreCount > 0 || Boolean(char.linkedLorebookId);
                const confirmingDelete = confirmDeleteCharId === char.id;

                return (
                  <article
                    key={char.id}
                    className="stable-char-card flex items-stretch justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 hover:border-[var(--border-strong)] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenOrCreateForChar(char.id)}
                      className="flex-1 min-w-0 flex items-center gap-2.5 text-left group focus:outline-none"
                    >
                      <AvatarPortrait
                        src={char.avatar}
                        name={displayTitle}
                        shape={settings.avatarShape}
                        fitMode={settings.avatarFitMode}
                        borderStyle={settings.avatarBorderStyle}
                        size="sm"
                        forbidExternalMedia={settings.forbidExternalMedia}
                        className="shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <h3 className="font-display text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors truncate">
                          {displayTitle}
                        </h3>
                        <div className="flex items-center gap-1.5 text-[10px] text-[var(--text-muted)] font-mono-tabular truncate">
                          <span className="shrink-0">Chats: {charThreadCount}</span>
                          {hasLoreIndicator && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                data-testid="char-card-lorebook-indicator"
                                className="inline-flex items-center gap-0.5 text-[var(--accent)] shrink-0"
                              >
                                <BookOpen className="w-2.5 h-2.5 shrink-0" />
                                Lorebook
                              </span>
                            </>
                          )}
                          {char.tags.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-sans truncate">
                                {char.tags.slice(0, 3).join(' · ')}
                                {char.tags.length > 3 ? ` +${char.tags.length - 3}` : ''}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </button>

                    {/* Right action column: Edit/Delete on top, small New Chat/Duplicate right below */}
                    <div className="shrink-0 flex flex-col items-end justify-between gap-1">
                      {confirmingDelete ? (
                        <div className="flex items-center gap-1 rounded-md border border-[var(--danger)]/50 bg-[var(--bg-surface-2)] px-1 py-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteCharId(null);
                              onDeleteCharacter(char.id);
                            }}
                            aria-label={`Confirm delete ${displayTitle}`}
                            className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[var(--danger)] text-white"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteCharId(null);
                            }}
                            className="rounded px-1 py-0.5 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onEditCharacter(char);
                            }}
                            aria-label={`Edit ${displayTitle}`}
                            title={`Edit ${displayTitle}`}
                            className="p-1 rounded-md bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)]/60 transition-colors"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteCharId(char.id);
                            }}
                            aria-label={`Delete ${displayTitle}`}
                            title={`Delete ${displayTitle}`}
                            className="p-1 rounded-md bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--danger)] hover:border-[var(--danger)]/60 transition-colors"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCreateNewChat(char.id);
                          }}
                          aria-label={`Start new chat with ${displayTitle}`}
                          title={`New Chat with ${displayTitle}`}
                          className="p-1 rounded-md bg-[var(--bg-active)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] transition-colors"
                        >
                          <MessageSquare className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDuplicateCharacter(char);
                          }}
                          aria-label={`Duplicate ${displayTitle}`}
                          title={`Duplicate ${displayTitle}`}
                          className="p-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:border-[var(--accent)]/60 hover:text-[var(--text-primary)] transition-colors"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div
              data-testid="characters-grid-default"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3"
            >
              {filteredCharacters.map((char) => {
                const displayTitle = getCharacterDisplayTitle(char);
                const charThreadCount = threadCountByCharId.get(char.id) ?? 0;
                const loreCount = char.character_book.entries.length;
                const hasLoreIndicator = loreCount > 0 || Boolean(char.linkedLorebookId);
                const confirmingDelete = confirmDeleteCharId === char.id;

                return (
                  <article
                    key={char.id}
                    className="stable-char-card relative rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden flex flex-col hover:border-[var(--border-strong)] transition-colors"
                  >
                    {/* Top-right Edit (Pen) & Delete (Trash) buttons */}
                    <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
                      {confirmingDelete ? (
                        <div className="flex items-center gap-1 rounded-lg border border-[var(--danger)]/50 bg-[var(--bg-surface)] px-1.5 py-1 shadow-md">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteCharId(null);
                              onDeleteCharacter(char.id);
                            }}
                            aria-label={`Confirm delete ${displayTitle}`}
                            className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[var(--danger)] text-white"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteCharId(null);
                            }}
                            className="rounded px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onEditCharacter(char);
                            }}
                            aria-label={`Edit ${displayTitle}`}
                            title={`Edit ${displayTitle}`}
                            className="p-1.5 rounded-md bg-[var(--bg-surface-2)]/90 border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)]/60 transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteCharId(char.id);
                            }}
                            aria-label={`Delete ${displayTitle}`}
                            title={`Delete ${displayTitle}`}
                            className="p-1.5 rounded-md bg-[var(--bg-surface-2)]/90 border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--danger)] hover:border-[var(--danger)]/60 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenOrCreateForChar(char.id)}
                      className="text-left flex-1 flex flex-col focus:outline-none group p-3 pr-20"
                    >
                      <div className="flex items-start gap-3">
                        <AvatarPortrait
                          src={char.avatar}
                          name={displayTitle}
                          shape={settings.avatarShape}
                          fitMode={settings.avatarFitMode}
                          borderStyle={settings.avatarBorderStyle}
                          size="lg"
                          forbidExternalMedia={settings.forbidExternalMedia}
                          className="shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <h3 className="font-display text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors truncate">
                            {displayTitle}
                          </h3>
                          {char.tags.length > 0 && (
                            <div className="text-[11px] text-[var(--text-muted)] line-clamp-2 leading-snug">
                              {char.tags.slice(0, 4).join(' · ')}
                              {char.tags.length > 4 ? ` +${char.tags.length - 4}` : ''}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--text-muted)] font-mono-tabular pt-0.5">
                            <span>Chats: {charThreadCount}</span>
                            {hasLoreIndicator && (
                              <>
                                <span aria-hidden="true">|</span>
                                <span
                                  data-testid="char-card-lorebook-indicator"
                                  className="inline-flex items-center gap-1 text-[var(--accent)]"
                                  title={
                                    loreCount > 0 && char.linkedLorebookId
                                      ? `${loreCount} embedded entries + linked lorebook`
                                      : loreCount > 0
                                        ? `${loreCount} embedded lorebook ${loreCount === 1 ? 'entry' : 'entries'}`
                                        : 'Linked standalone lorebook'
                                  }
                                >
                                  <BookOpen className="w-3 h-3 shrink-0" />
                                  Lorebook
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </button>

                    <div className="mt-auto px-2.5 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-2)] flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onCreateNewChat(char.id)}
                        aria-label={`Start new chat with ${displayTitle}`}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--bg-active)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] transition-colors min-h-[32px]"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        New Chat
                      </button>
                      <button
                        type="button"
                        onClick={() => onDuplicateCharacter(char)}
                        aria-label={`Duplicate ${displayTitle}`}
                        title={`Duplicate ${displayTitle}`}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)]/60 hover:text-[var(--text-primary)] transition-colors min-h-[32px]"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Duplicate
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {newRoomOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create new character card or room"
          data-stable-region="modal"
          onClick={() => setNewRoomOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="stable-modal-panel w-full max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 sm:p-5 shadow-2xl flex flex-col max-h-[85dvh] gap-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label="Creation type"
                className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  data-testid="create-modal-tab-card"
                  aria-selected={createTab === 'card'}
                  onClick={() => setCreateTab('card')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    createTab === 'card'
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  Card
                </button>
                <button
                  type="button"
                  role="tab"
                  data-testid="create-modal-tab-room"
                  aria-selected={createTab === 'room'}
                  onClick={() => setCreateTab('room')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    createTab === 'room'
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  Room
                </button>
              </div>
              <button
                type="button"
                onClick={() => setNewRoomOpen(false)}
                aria-label="Close create window"
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {createTab === 'card' ? (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-5 space-y-4">
                <div className="space-y-1">
                  <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                    New Character Card
                  </h2>
                  <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                    Start from a blank V2/V3 character card with name, portrait, description, personality, greetings, and embedded lorebook.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="create-modal-launch-card-btn"
                    onClick={() => {
                      setNewRoomOpen(false);
                      onCreateCharacter();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Create Character Card
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewRoomOpen(false);
                      fileInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5 text-[var(--accent)]" />
                    Import PNG / JSON / .stbl
                  </button>
                </div>
              </div>
            ) : (
              <Suspense fallback={null}>
                <RoomEditorModal
                  embedded
                  mode="create"
                  characters={characters}
                  avatarShape={settings.avatarShape}
                  forbidExternalMedia={settings.forbidExternalMedia}
                  onSave={onCreateRoom}
                  onClose={() => setNewRoomOpen(false)}
                />
              </Suspense>
            )}
          </div>
        </div>
      )}

      {tagsModalOpen && (
        <Suspense fallback={null}>
          <TagsModal
            characters={characters}
            managedTags={combinedTags}
            onCreateTag={(tag) => onCreateTag?.(tag)}
            onRenameTag={(oldTag, newTag) => onRenameTag?.(oldTag, newTag)}
            onDeleteTag={(tag) => {
              if (activeTagFilter.toLowerCase() === tag.toLowerCase()) setActiveTagFilter('');
              onDeleteTag?.(tag);
            }}
            onToggleTagOnCharacter={(charId, tag) => onToggleTagOnCharacter?.(charId, tag)}
            onImportTagsPayload={(tags, assignments) => onImportTagsPayload?.(tags, assignments)}
            importCardTags={settings.importCardTags}
            onChangeImportCardTags={onChangeImportCardTags}
            onNotify={(msg) => onNotify?.(msg)}
            onClose={() => setTagsModalOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
};
