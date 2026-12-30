import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Plus,
  Search,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import type { AvatarShape, CharacterBook, MediaCompressionPreset, PronounSet, UserPersona } from '../types/sable';
import { SUPPORTED_MACRO_REFERENCE, resolveMacros } from '../core/macros';
import { groupPersonas } from '../core/personas';
import { compressAvatarFileToBlob } from '../core/media';
import { storeBlobAsAsset } from '../services/assetStore';
import { AvatarPortrait } from './AvatarPortrait';

interface PersonasViewProps {
  personas: UserPersona[];
  personaGroups: string[];
  activePersonaId: string;
  defaultPersonaId: string;
  activeCharName: string;
  avatarShape: AvatarShape;
  forbidExternalMedia?: boolean;
  mediaCompressionPreset?: MediaCompressionPreset;
  standaloneBooks: CharacterBook[];
  onSelectPersona: (id: string) => void;
  onSetDefaultPersona: (id: string) => void;
  onUpdatePersona: (updated: UserPersona) => void;
  onCreatePersonaGroup: (name: string) => void;
  onDeletePersonaGroup: (name: string) => void;
  onCreatePersona: () => void;
  onDeletePersona: (id: string) => void;
  onDeleteAllPersonas: () => void;
  onNotify?: (msg: string) => void;
}

const PRONOUN_PRESETS: Array<{ id: string; label: string; set: PronounSet }> = [
  {
    id: 'he',
    label: 'he / him',
    set: { sub: 'he', obj: 'him', poss: 'his', poss_p: 'his', ref: 'himself' },
  },
  {
    id: 'she',
    label: 'she / her',
    set: { sub: 'she', obj: 'her', poss: 'her', poss_p: 'hers', ref: 'herself' },
  },
  {
    id: 'they',
    label: 'they / them',
    set: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themself' },
  },
];

function findMatchingPresetId(pronouns: PronounSet): string | null {
  for (const preset of PRONOUN_PRESETS) {
    if (
      pronouns.sub === preset.set.sub &&
      pronouns.obj === preset.set.obj &&
      pronouns.poss === preset.set.poss &&
      pronouns.poss_p === preset.set.poss_p &&
      pronouns.ref === preset.set.ref
    ) {
      return preset.id;
    }
  }
  return null;
}

export const PersonasView: React.FC<PersonasViewProps> = ({
  personas,
  personaGroups,
  activePersonaId,
  defaultPersonaId,
  activeCharName,
  avatarShape,
  forbidExternalMedia = false,
  mediaCompressionPreset = 'preserve',
  standaloneBooks,
  onSelectPersona,
  onSetDefaultPersona,
  onUpdatePersona,
  onCreatePersonaGroup,
  onDeletePersonaGroup,
  onCreatePersona,
  onDeletePersona,
  onDeleteAllPersonas,
  onNotify,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [showNoGroups, setShowNoGroups] = useState(true);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [customPronounModeById, setCustomPronounModeById] = useState<Record<string, boolean>>({});
  const [sandboxById, setSandboxById] = useState<Record<string, string>>({});
  const [showDeleteAllModal, setShowDeleteAllModal] = useState(false);
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupError, setNewGroupError] = useState('');
  const prevLenRef = useRef(personas.length);

  useEffect(() => {
    if (personas.length > prevLenRef.current) {
      setExpandedId(activePersonaId);
    }
    prevLenRef.current = personas.length;
  }, [personas.length, activePersonaId]);

  const lorebookNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const book of standaloneBooks) {
      if (book.id) {
        map.set(book.id, book.name || (book.format === 'script' ? 'Untitled Script' : 'Untitled Lorebook'));
      }
    }
    return map;
  }, [standaloneBooks]);

  const { ungrouped, grouped, groupNames, totalMatches } = useMemo(
    () => groupPersonas(personas, filterQuery, lorebookNameById, personaGroups),
    [personas, filterQuery, lorebookNameById, personaGroups]
  );

  const handleSubmitCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newGroupName.trim();
    if (!trimmed) {
      setNewGroupError('Enter a group name.');
      return;
    }
    if (groupNames.some((g) => g.toLowerCase() === trimmed.toLowerCase())) {
      setNewGroupError(`"${trimmed}" already exists.`);
      return;
    }
    onCreatePersonaGroup(trimmed);
    setNewGroupName('');
    setNewGroupError('');
    setShowCreateGroupModal(false);
  };

  const handleToggleExpand = (id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  };

  const handleToggleGroupBucket = (groupKey: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  };

  const handleAvatarUpload = async (persona: UserPersona, file: File) => {
    try {
      const compressedBlob = await compressAvatarFileToBlob(file, mediaCompressionPreset);
      const ref = await storeBlobAsAsset(compressedBlob, 'avatar', compressedBlob.type);
      onUpdatePersona({ ...persona, avatar: ref, updatedAt: Date.now() });
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Failed to update persona portrait.'
      );
    }
  };

  const renderPersonaRow = (persona: UserPersona) => {
    const isActive = persona.id === activePersonaId;
    const isDefault = persona.id === defaultPersonaId;
    const isExpanded = expandedId === persona.id;
    const linkedBookName = persona.linkedLorebookId
      ? lorebookNameById.get(persona.linkedLorebookId)
      : undefined;

    const matchedPresetId = findMatchingPresetId(persona.pronouns);
    const isCustomMode =
      Boolean(customPronounModeById[persona.id]) || matchedPresetId === null;

    const defaultSample =
      '{Sub} adjusted {poss} coat before handing {char} the sealed envelope. "The ledger is {poss_p}," {sub} told {obj}, trusting {ref}.';
    const sampleTemplate = sandboxById[persona.id] ?? defaultSample;

    const resolvedPreview = isExpanded
      ? resolveMacros(sampleTemplate, {
          user: persona.name,
          char: activeCharName,
          pronouns: persona.pronouns,
        })
      : '';

    const updatePronoun = (key: keyof PronounSet, value: string) => {
      onUpdatePersona({
        ...persona,
        pronouns: { ...persona.pronouns, [key]: value },
        updatedAt: Date.now(),
      });
    };

    return (
      <div
        key={persona.id}
        data-testid={`persona-card-${persona.id}`}
        className={`rounded-xl border transition-colors ${
          isExpanded || isActive || isDefault
            ? 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
        }`}
      >
        {/* Row Header */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 px-3 py-2.5">
          <button
            type="button"
            onClick={() => handleToggleExpand(persona.id)}
            aria-expanded={isExpanded}
            className="flex-1 min-w-[160px] flex items-center gap-2.5 text-left"
          >
            {isExpanded ? (
              <ChevronDown className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            )}
            <AvatarPortrait
              src={persona.avatar || ''}
              name={persona.name}
              shape={avatarShape}
              size="xs"
              forbidExternalMedia={forbidExternalMedia}
              className="shrink-0 ring-1 ring-[var(--ring-avatar)]"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="text-sm font-medium text-[var(--text-primary)] truncate">
                  {persona.name}
                </span>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  {persona.pronouns.sub}/{persona.pronouns.obj}/{persona.pronouns.poss}
                </span>
                {linkedBookName && (
                  <span className="inline-flex items-center gap-1 text-[10px] text-[var(--accent)] truncate">
                    <BookOpen className="w-3 h-3 shrink-0" />
                    {linkedBookName}
                  </span>
                )}
              </div>
              {!isExpanded && persona.description && (
                <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                  {persona.description}
                </p>
              )}
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            <button
              type="button"
              data-testid={`set-default-persona-${persona.id}`}
              onClick={() => onSetDefaultPersona(persona.id)}
              aria-label={isDefault ? `${persona.name} is default persona` : `Set ${persona.name} as default persona`}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                isDefault
                  ? 'border border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                  : 'border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {isDefault && <Check className="w-3 h-3" />}
              {isDefault ? 'Default' : 'Set Default'}
            </button>

            <button
              type="button"
              onClick={() => onSelectPersona(persona.id)}
              aria-label={`Set ${persona.name} active`}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                isActive
                  ? 'bg-[var(--text-primary)] text-[var(--bg-app)]'
                  : 'border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {isActive && <Check className="w-3 h-3" />}
              {isActive ? 'Active' : 'Use'}
            </button>

            <button
              type="button"
              onClick={() => onDeletePersona(persona.id)}
              aria-label={`Delete persona ${persona.name}`}
              className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)]"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Inline Accordion Editor */}
        {isExpanded && (
          <div className="border-t border-[var(--border-subtle)] p-3.5 sm:p-4 space-y-3.5 bg-[var(--bg-input)] rounded-b-xl">
            <div className="flex flex-wrap items-center gap-3.5">
              <div className="flex items-center gap-2.5 shrink-0">
                <AvatarPortrait
                  src={persona.avatar || ''}
                  name={persona.name}
                  shape={avatarShape}
                  size="md"
                  forbidExternalMedia={forbidExternalMedia}
                  className="ring-1 ring-[var(--ring-avatar)]"
                />
                <div className="flex flex-col gap-1">
                  <label className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                    <Upload className="w-3 h-3" />
                    Upload Avatar
                    <input
                      type="file"
                      accept="image/*"
                      aria-label={`Upload avatar for ${persona.name}`}
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleAvatarUpload(persona, f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {persona.avatar && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdatePersona({
                          ...persona,
                          avatar: '',
                          updatedAt: Date.now(),
                        })
                      }
                      className="text-left text-[10px] text-[var(--text-muted)] hover:text-[var(--danger)]"
                    >
                      Remove avatar
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 min-w-[180px]">
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Persona Name ({'{user}'} / {'{{user}}'})
                </label>
                <input
                  type="text"
                  value={persona.name}
                  onChange={(e) =>
                    onUpdatePersona({
                      ...persona,
                      name: e.target.value,
                      updatedAt: Date.now(),
                    })
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                />
              </div>
            </div>

            {/* Category / Group + Linked Lorebook */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Group / Category
                </label>
                <select
                  data-testid={`persona-group-select-${persona.id}`}
                  value={
                    groupNames.find(
                      (g) => g.toLowerCase() === (persona.group ?? '').trim().toLowerCase()
                    ) ?? ''
                  }
                  onChange={(e) =>
                    onUpdatePersona({
                      ...persona,
                      group: e.target.value || undefined,
                      updatedAt: Date.now(),
                    })
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                >
                  <option value="">No group</option>
                  {groupNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                {groupNames.length === 0 && (
                  <p className="text-[10px] text-[var(--text-muted)] mt-1">
                    Use + Create Group above to add a category.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Linked Lorebook
                </label>
                <select
                  data-testid={`persona-lorebook-select-${persona.id}`}
                  value={persona.linkedLorebookId ?? ''}
                  onChange={(e) =>
                    onUpdatePersona({
                      ...persona,
                      linkedLorebookId: e.target.value || undefined,
                      updatedAt: Date.now(),
                    })
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                >
                  <option value="">None (no linked lorebook)</option>
                  {standaloneBooks.map((book) => {
                    if (!book.id) return null;
                    const label =
                      book.name ||
                      (book.format === 'script' ? 'Untitled Script' : 'Untitled Lorebook');
                    const suffix = book.format === 'script' ? ' (Script)' : '';
                    return (
                      <option key={book.id} value={book.id}>
                        {label}
                        {suffix}
                      </option>
                    );
                  })}
                </select>
                <p className="text-[10px] text-[var(--text-muted)] mt-1">
                  {standaloneBooks.length === 0
                    ? 'Create or import a lorebook/script in the Lorebooks tab to link it here.'
                    : 'Activates automatically whenever this persona is active.'}
                </p>
              </div>
            </div>

            {/* Persona Bio */}
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Persona Bio (prompt context)
              </label>
              <textarea
                rows={3}
                value={persona.description}
                onChange={(e) =>
                  onUpdatePersona({
                    ...persona,
                    description: e.target.value,
                    updatedAt: Date.now(),
                  })
                }
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />
            </div>

            {/* Inline Macro Engine */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                    Macro Engine
                  </span>
                  <p className="text-[10px] text-[var(--text-muted)]">
                    Pick a preset or choose Custom to edit pronouns manually.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {PRONOUN_PRESETS.map((preset) => {
                    const active = !isCustomMode && matchedPresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`pronoun-preset-${preset.id}-${persona.id}`}
                        onClick={() => {
                          setCustomPronounModeById((prev) => ({ ...prev, [persona.id]: false }));
                          onUpdatePersona({
                            ...persona,
                            pronouns: { ...preset.set },
                            updatedAt: Date.now(),
                          });
                        }}
                        className={`rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)] font-medium'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    data-testid={`pronoun-preset-custom-${persona.id}`}
                    onClick={() =>
                      setCustomPronounModeById((prev) => ({ ...prev, [persona.id]: true }))
                    }
                    className={`rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                      isCustomMode
                        ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)] font-medium'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Custom
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {(
                  [
                    ['sub', '{sub}'],
                    ['obj', '{obj}'],
                    ['poss', '{poss}'],
                    ['poss_p', '{poss_p}'],
                    ['ref', '{ref}'],
                  ] as Array<[keyof PronounSet, string]>
                ).map(([field, token]) => (
                  <div key={field}>
                    <label className="block font-mono text-[10px] text-[var(--text-muted)] mb-1">
                      {token}
                    </label>
                    <input
                      type="text"
                      data-testid={`pronoun-input-${field}-${persona.id}`}
                      disabled={!isCustomMode}
                      value={persona.pronouns[field]}
                      onChange={(e) => updatePronoun(field, e.target.value)}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none disabled:opacity-45 disabled:cursor-not-allowed disabled:bg-[var(--bg-surface-2)]"
                    />
                  </div>
                ))}
              </div>

              <div className="space-y-1.5 pt-1 border-t border-[var(--border-subtle)]">
                <label className="block text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  Live Macro Sandbox
                </label>
                <textarea
                  rows={2}
                  value={sampleTemplate}
                  onChange={(e) =>
                    setSandboxById((prev) => ({ ...prev, [persona.id]: e.target.value }))
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2 text-[11px] font-mono text-[var(--text-secondary)] focus:border-[var(--border-strong)] focus:outline-none"
                />
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                  <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] mr-2">
                    Preview:
                  </span>
                  {resolvedPreview}
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {SUPPORTED_MACRO_REFERENCE.map((item) => (
                  <span
                    key={item.singleBrace}
                    title={`${item.meaning} (${item.example})`}
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]"
                  >
                    {item.singleBrace}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="stable-view stable-view-personas flex-1 overflow-y-auto px-4 sm:px-6 py-4 bg-[var(--bg-app)]">
      <div className="max-w-3xl mx-auto space-y-4">
        {/* Header */}
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
          <div className="flex items-center gap-2 min-w-0">
            <User className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
            <div className="min-w-0">
              <h1 className="font-display text-xl font-semibold text-[var(--text-primary)]">
                Personas
              </h1>
              <p className="text-[11px] text-[var(--text-muted)]">
                Tap any persona to expand and edit avatar, name, bio, and pronoun macros.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="create-persona-group-btn"
              onClick={() => {
                setNewGroupName('');
                setNewGroupError('');
                setShowCreateGroupModal(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Create Group
            </button>

            <button
              type="button"
              onClick={onCreatePersona}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Persona
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            data-testid="filter-personas-input"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Filter personas by name, group, bio, or linked lorebook..."
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-9 pr-8 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
          />
          {filterQuery && (
            <button
              type="button"
              aria-label="Clear persona filter"
              onClick={() => setFilterQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Empty Library */}
        {personas.length === 0 && groupNames.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[var(--text-muted)]">
              No personas yet. Create one to set your name, bio, pronouns, and optional linked lorebook.
            </p>
            <button
              type="button"
              onClick={onCreatePersona}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
            >
              <Plus className="w-3.5 h-3.5" />
              New Persona
            </button>
          </div>
        ) : totalMatches === 0 && grouped.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 text-center text-xs text-[var(--text-muted)]">
            No personas match &ldquo;{filterQuery}&rdquo;.
          </div>
        ) : (
          <div className="space-y-4">
            {/* # Ungrouped (drop down) */}
            <section aria-label="Ungrouped">
              <button
                type="button"
                data-testid="toggle-no-groups-section"
                aria-expanded={showNoGroups}
                onClick={() => setShowNoGroups((v) => !v)}
                className="w-full flex items-center justify-between gap-2 py-1 text-left group"
              >
                <span className="inline-flex items-center gap-1.5 font-display text-base font-semibold text-[var(--text-primary)]">
                  {showNoGroups ? (
                    <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                  )}
                  Ungrouped
                </span>
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  {ungrouped.length}
                </span>
              </button>

              {showNoGroups && (
                <div className="mt-2 space-y-2 pl-2 border-l border-[var(--border-subtle)]">
                  {ungrouped.length === 0 ? (
                    <p className="text-[11px] text-[var(--text-muted)] py-1.5 pl-2">
                      No ungrouped personas.
                    </p>
                  ) : (
                    ungrouped.map(renderPersonaRow)
                  )}
                </div>
              )}
            </section>

            {/* Each Group as its own top-level dropdown (no "Grouped" wrapper) */}
            {grouped.map((bucket) => {
              const key = bucket.group.toLowerCase();
              const isCollapsed = Boolean(collapsedGroups[key]);
              return (
                <section key={key} aria-label={`Group ${bucket.group}`}>
                  <div className="w-full flex items-center justify-between gap-2 py-1">
                    <button
                      type="button"
                      data-testid={`toggle-group-${key}`}
                      aria-expanded={!isCollapsed}
                      onClick={() => handleToggleGroupBucket(key)}
                      className="flex-1 min-w-0 flex items-center gap-1.5 text-left"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                      )}
                      <FolderOpen className="w-4 h-4 text-[var(--accent)] shrink-0" />
                      <span className="font-display text-base font-semibold text-[var(--text-primary)] truncate">
                        {bucket.group}
                      </span>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        {bucket.items.length}
                      </span>
                      <button
                        type="button"
                        aria-label={`Delete group ${bucket.group}`}
                        title="Delete group (moves personas back to Ungrouped)"
                        onClick={() => onDeletePersonaGroup(bucket.group)}
                        className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {!isCollapsed && (
                    <div className="mt-2 space-y-2 pl-2 border-l border-[var(--border-subtle)]">
                      {bucket.items.length === 0 ? (
                        <p className="text-[11px] text-[var(--text-muted)] py-1.5 pl-2">
                          Empty group. Edit a persona to assign it here.
                        </p>
                      ) : (
                        bucket.items.map(renderPersonaRow)
                      )}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}

        {/* Bottom-left Delete All */}
        {personas.length > 0 && (
          <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-start">
            <button
              type="button"
              data-testid="delete-all-personas-btn"
              onClick={() => setShowDeleteAllModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--danger)]/40 bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger)]/10 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete All
            </button>
          </div>
        )}
      </div>

      {/* Create Group Modal */}
      {showCreateGroupModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-persona-group-title"
          onClick={() => setShowCreateGroupModal(false)}
        >
          <form
            onSubmit={handleSubmitCreateGroup}
            className="stable-modal-panel w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <h2
                id="create-persona-group-title"
                className="font-display text-base font-semibold text-[var(--text-primary)]"
              >
                Create Group
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Name a category first, then assign personas to it from the dropdown inside each persona.
              </p>
            </div>
            <div>
              <input
                type="text"
                autoFocus
                data-testid="new-group-name-input"
                value={newGroupName}
                onChange={(e) => {
                  setNewGroupName(e.target.value);
                  if (newGroupError) setNewGroupError('');
                }}
                placeholder="e.g. Example Group"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
              />
              {newGroupError && (
                <p className="text-[11px] text-[var(--danger)] mt-1">{newGroupError}</p>
              )}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateGroupModal(false)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="confirm-create-group-btn"
                className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                Create Group
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete All Confirmation Modal */}
      {showDeleteAllModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-all-personas-title"
          onClick={() => setShowDeleteAllModal(false)}
        >
          <div
            className="stable-modal-panel w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <h2
                id="delete-all-personas-title"
                className="font-display text-base font-semibold text-[var(--text-primary)]"
              >
                Delete all personas?
              </h2>
              <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                This permanently removes all {personas.length} persona
                {personas.length === 1 ? '' : 's'} from your library. You can create a new one anytime.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDeleteAllModal(false)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                No
              </button>
              <button
                type="button"
                data-testid="confirm-delete-all-personas-btn"
                onClick={() => {
                  onDeleteAllPersonas();
                  setShowDeleteAllModal(false);
                  setExpandedId(null);
                }}
                className="rounded-lg bg-[var(--danger)] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
