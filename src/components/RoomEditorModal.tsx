import React, { useMemo, useState } from 'react';
import { Check, Search, Users, Volume2, VolumeX, X } from 'lucide-react';
import type {
  AvatarShape,
  CharacterCard,
  GroupReplyStrategy,
} from '../types/sable';
import { getCharacterDisplayTitle } from '../core/characters';
import { AvatarPortrait } from './AvatarPortrait';

export const GROUP_STRATEGY_OPTIONS: Array<{
  id: GroupReplyStrategy;
  label: string;
  hint: string;
}> = [
  { id: 'natural', label: 'Natural', hint: 'Mentions & talkativeness weights' },
  { id: 'list', label: 'List Order', hint: 'Cycles through members sequentially' },
  { id: 'pooled', label: 'Pooled', hint: 'Everyone speaks once per round' },
  { id: 'manual', label: 'Manual', hint: 'You pick who replies next' },
];

interface RoomEditorModalProps {
  mode: 'create' | 'edit';
  characters: CharacterCard[];
  avatarShape: AvatarShape;
  forbidExternalMedia?: boolean;
  initialName?: string;
  initialMemberIds?: string[];
  initialStrategy?: GroupReplyStrategy;
  initialMutedIds?: string[];
  initialWeights?: Record<string, number>;
  initialForcedNextSpeakerId?: string;
  onSave: (params: {
    name: string;
    memberIds: string[];
    strategy: GroupReplyStrategy;
    mutedIds?: string[];
    weights?: Record<string, number>;
    forcedNextSpeakerId?: string;
  }) => void;
  onClose: () => void;
  embedded?: boolean;
}

export const RoomEditorModal: React.FC<RoomEditorModalProps> = ({
  mode,
  characters,
  avatarShape,
  forbidExternalMedia = false,
  initialName = '',
  initialMemberIds = [],
  initialStrategy = 'natural',
  initialMutedIds = [],
  initialWeights = {},
  initialForcedNextSpeakerId = '',
  onSave,
  onClose,
  embedded = false,
}) => {
  const [name, setName] = useState(initialName);
  const [memberIds, setMemberIds] = useState<string[]>(() =>
    initialMemberIds.length > 0
      ? initialMemberIds
      : characters.slice(0, 2).map((c) => c.id)
  );
  const [strategy, setStrategy] = useState<GroupReplyStrategy>(initialStrategy);
  const [mutedIds, setMutedIds] = useState<string[]>(initialMutedIds);
  const [weights, setWeights] = useState<Record<string, number>>(initialWeights);
  const [forcedSpeakerId, setForcedSpeakerId] = useState<string>(initialForcedNextSpeakerId);
  const [query, setQuery] = useState('');

  const placeholderName = useMemo(() => {
    const names = memberIds
      .map((id) => characters.find((c) => c.id === id)?.name?.trim())
      .filter((n): n is string => Boolean(n));
    return names.length > 0 ? `Room with ${names.join(', ')}` : 'Room with characters...';
  }, [memberIds, characters]);

  const filteredCharacters = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return characters;
    return characters.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.title ?? '').toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [characters, query]);

  const toggleMember = (id: string) => {
    setMemberIds((prev) =>
      prev.includes(id) ? prev.filter((m) => m !== id) : [...prev, id]
    );
  };

  const formContent = (
    <div className="flex flex-col flex-1 min-h-0 gap-3.5">
      {!embedded && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Users className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)] truncate">
                {mode === 'create' ? 'New Room' : 'Edit Room'}
              </h2>
              <p className="text-[11px] text-[var(--text-muted)] truncate">
                Pick 2 or more characters and choose how replies rotate.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close room window"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Room Name (optional)
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={placeholderName}
              aria-label="Room name"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Reply Strategy
            </label>
            <select
              value={strategy}
              onChange={(e) => setStrategy(e.target.value as GroupReplyStrategy)}
              aria-label="Reply strategy"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              {GROUP_STRATEGY_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label} — {opt.hint}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-2 flex-1 min-h-0 flex flex-col">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              Characters ({memberIds.length} selected)
            </span>
            <div className="relative w-44">
              <Search className="w-3 h-3 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter..."
                aria-label="Filter characters for room"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-7 pr-2 py-1 text-[11px] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          {characters.length < 2 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-input)] p-5 text-center text-xs text-[var(--text-muted)]">
              Create or import at least 2 character cards to open a Room.
            </div>
          ) : (
            <div className="flex-1 min-h-[160px] overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2 pr-0.5">
              {filteredCharacters.map((char) => {
                const picked = memberIds.includes(char.id);
                const title = getCharacterDisplayTitle(char);
                return (
                  <button
                    key={char.id}
                    type="button"
                    onClick={() => toggleMember(char.id)}
                    aria-pressed={picked}
                    className={`flex items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors ${
                      picked
                        ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <AvatarPortrait
                      src={char.avatar}
                      name={title}
                      shape={avatarShape}
                      size="xs"
                      forbidExternalMedia={forbidExternalMedia}
                      className="shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium truncate">{title}</div>
                      <div className="text-[10px] text-[var(--text-muted)] font-mono-tabular">
                        Talk {Math.round((char.talkativeness ?? 0.5) * 100)}%
                      </div>
                    </div>
                    {picked && <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}
          {memberIds.length > 0 && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Speaker Controls
                </span>
                <select
                  value={forcedSpeakerId}
                  onChange={(e) => setForcedSpeakerId(e.target.value)}
                  aria-label="Force next speaker"
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-primary)]"
                >
                  <option value="">Auto next speaker</option>
                  {memberIds.map((id) => {
                    const ch = characters.find((c) => c.id === id);
                    if (!ch) return null;
                    return (
                      <option key={id} value={id}>
                        Force: {ch.name}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="flex flex-wrap gap-2 max-h-24 overflow-y-auto">
                {memberIds.map((id) => {
                  const ch = characters.find((c) => c.id === id);
                  if (!ch) return null;
                  const isMuted = mutedIds.includes(id);
                  const mult = weights[id] ?? 1;
                  return (
                    <div
                      key={id}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] ${
                        isMuted
                          ? 'border-[var(--border-subtle)] opacity-55 bg-[var(--bg-surface)]'
                          : 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setMutedIds((prev) =>
                            prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
                          )
                        }
                        title={isMuted ? `Unmute ${ch.name}` : `Mute ${ch.name}`}
                        aria-label={isMuted ? `Unmute ${ch.name}` : `Mute ${ch.name}`}
                        className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        {isMuted ? (
                          <VolumeX className="w-3.5 h-3.5 text-[var(--danger)]" />
                        ) : (
                          <Volume2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                        )}
                      </button>
                      <span className="max-w-[90px] truncate text-[var(--text-primary)]">{ch.name}</span>
                      <input
                        type="range"
                        min={0.1}
                        max={2}
                        step={0.1}
                        value={mult}
                        disabled={isMuted}
                        aria-label={`${ch.name} reply weight`}
                        onChange={(e) =>
                          setWeights((prev) => ({ ...prev, [id]: Number(e.target.value) }))
                        }
                        className="w-12 accent-[var(--accent)]"
                      />
                      <span className="font-mono-tabular text-[10px] text-[var(--text-muted)] w-6">
                        {mult.toFixed(1)}x
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={memberIds.length < 2}
            onClick={() => {
              const validMuted = mutedIds.filter((id) => memberIds.includes(id));
              const validWeights: Record<string, number> = {};
              for (const id of memberIds) {
                if (typeof weights[id] === 'number' && weights[id] !== 1) {
                  validWeights[id] = weights[id];
                }
              }
              onSave({
                name: name.trim(),
                memberIds,
                strategy,
                mutedIds: validMuted,
                weights: validWeights,
                forcedNextSpeakerId:
                  forcedSpeakerId && memberIds.includes(forcedSpeakerId) ? forcedSpeakerId : undefined,
              });
              onClose();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-40 transition-colors"
          >
            <Check className="w-3.5 h-3.5" />
            {mode === 'create' ? 'Create Room' : 'Save Room'}
          </button>
        </div>
      </div>
  );

  if (embedded) {
    return formContent;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'create' ? 'Create new Room' : 'Edit Room'}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="stable-modal-panel w-full max-w-lg rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 sm:p-5 shadow-2xl flex flex-col max-h-[85dvh]"
      >
        {formContent}
      </div>
    </div>
  );
};
