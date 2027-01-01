import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Brush,
  Check,
  ChevronDown,
  ChevronRight,
  Plus,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type { CharacterBook, CharacterCard, UserSettings } from '../types/sable';
import { cardHasV3Fields } from '../core/cardV2';
import { estimateCardTokens } from '../core/characters';
import { makeId } from '../core/chatTree';
import { compressAvatarFileToBlob } from '../core/media';
import { storeBlobAsAsset } from '../services/assetStore';
import {
  listBrowserVoices,
  speakWithBrowserTts,
  stopAllSpeech,
} from '../services/audioService';
import { AvatarPortrait } from './AvatarPortrait';
import { BUILTIN_STABLE_MODULES } from '../core/tackRoom';
import { sanitizeCharacterTackRoomPin } from '../core/tackRoomVars';
import { SegmentedToggle } from './SegmentedToggle';
import {
  ImageLightboxModal,
  ScrollableFieldCard,
  TagChipEditor,
} from './CharacterFieldsShared';
import { RichTextEditorModal } from './RichTextEditorModal';

const AvatarDoodleModal = lazy(() =>
  import('./AvatarDoodleModal').then((m) => ({ default: m.AvatarDoodleModal }))
);

interface CharacterEditorModalProps {
  mode: 'create' | 'edit';
  initialCard?: CharacterCard;
  existingTags?: string[];
  standaloneBooks?: CharacterBook[];
  settings: UserSettings;
  onSave: (card: CharacterCard) => void;
  onDelete?: (charId: string) => void;
  onOpenLorebooks?: () => void;
  onCancel: () => void;
  onNotify?: (msg: string) => void;
}

type ExpandedFieldState =
  | null
  | {
      key:
        | 'description'
        | 'first_mes'
        | 'scenario'
        | 'personality'
        | 'mes_example'
        | 'creator_notes'
        | 'system_prompt'
        | 'post_history_instructions';
      title: string;
      placeholder: string;
      monospace?: boolean;
    }
  | {
      key: 'alt_greeting';
      index: number;
      title: string;
      placeholder: string;
    };

function buildEmptyCard(): CharacterCard {
  return {
    id: makeId('char'),
    spec: 'chara_card_v2',
    spec_version: '2.0',
    name: '',
    title: '',
    description: '',
    personality: '',
    scenario: '',
    first_mes: '',
    alternate_greetings: [],
    mes_example: '',
    system_prompt: '',
    post_history_instructions: '',
    creator: '',
    character_version: '',
    creator_notes: '',
    tags: [],
    avatar: '',
    character_book: {
      name: 'Character Lore',
      description: '',
      scan_depth: 12,
      token_budget: 700,
      recursive_scanning: false,
      revealed: false,
      entries: [],
      extensions: {},
    },
    extensions: {},
    updatedAt: Date.now(),
  };
}

export const CharacterEditorModal: React.FC<CharacterEditorModalProps> = ({
  mode,
  initialCard,
  existingTags = [],
  standaloneBooks = [],
  settings,
  onSave,
  onDelete,
  onOpenLorebooks,
  onCancel,
  onNotify,
}) => {
  const [doodleOpen, setDoodleOpen] = useState(false);
  const [draft, setDraft] = useState<CharacterCard>(() =>
    initialCard
      ? {
          ...initialCard,
          title: initialCard.title ?? '',
          nickname: initialCard.nickname ?? '',
          creator: initialCard.creator ?? '',
          character_version: initialCard.character_version ?? '',
          linkedLorebookId: initialCard.linkedLorebookId,
          tags: [...initialCard.tags],
          alternate_greetings: [...initialCard.alternate_greetings],
          group_only_greetings: [...(initialCard.group_only_greetings ?? [])],
          source: [...(initialCard.source ?? [])],
          assets: initialCard.assets ? initialCard.assets.map((a) => ({ ...a })) : undefined,
        }
      : buildEmptyCard()
  );
  const [tab, setTab] = useState<'overview' | 'advanced' | 'other'>('overview');
  const [nameError, setNameError] = useState<string | null>(null);
  const [showTokenPopover, setShowTokenPopover] = useState(false);
  const [showMisc, setShowMisc] = useState(false);
  const [showCreatorMeta, setShowCreatorMeta] = useState(true);
  const [showV3Meta, setShowV3Meta] = useState(() =>
    Boolean(
      initialCard?.nickname ||
        initialCard?.group_only_greetings?.length ||
        initialCard?.source?.length ||
        initialCard?.assets?.length
    )
  );
  const [showPromptOverrides, setShowPromptOverrides] = useState(false);
  const [showVoiceSettings, setShowVoiceSettings] = useState(false);
  const [sourceInput, setSourceInput] = useState('');
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>(() => listBrowserVoices());
  const [expandedField, setExpandedField] = useState<ExpandedFieldState>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [loreModalOpen, setLoreModalOpen] = useState(false);
  const [zoomedImage, setZoomedImage] = useState<{ src: string; alt: string } | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const syncVoices = () => setBrowserVoices(listBrowserVoices());
    syncVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', syncVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', syncVoices);
      stopAllSpeech();
    };
  }, []);

  useEffect(() => {
    if (!showTokenPopover) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setShowTokenPopover(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showTokenPopover]);

  const tokenStats = useMemo(() => estimateCardTokens(draft), [draft]);
  const integratedEntryCount = draft.character_book.entries.length;
  const linkedBook = draft.linkedLorebookId
    ? standaloneBooks.find((b) => b.id === draft.linkedLorebookId) ?? null
    : null;
  const hasAnyLorebook = integratedEntryCount > 0 || Boolean(draft.linkedLorebookId);

  const handleAvatarUpload = async (file: File) => {
    try {
      const compressedBlob = await compressAvatarFileToBlob(
        file,
        settings.mediaCompressionPreset ?? 'preserve'
      );
      const ref = await storeBlobAsAsset(compressedBlob, 'avatar', compressedBlob.type);
      setDraft((prev) => ({ ...prev, avatar: ref }));
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Failed to update character portrait.'
      );
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = draft.name.trim();
    if (!trimmedName) {
      setTab('overview');
      setNameError('Enter a character name before saving.');
      return;
    }

    const trimmedTitle = (draft.title ?? '').trim();
    const loreName =
      draft.character_book.name?.trim() && draft.character_book.name !== 'Character Lore'
        ? draft.character_book.name
        : `${trimmedName} Lore`;

    const cleanGroupGreetings = (draft.group_only_greetings ?? [])
      .map((g) => g.trim())
      .filter(Boolean);
    const cleanSources = (draft.source ?? []).map((s) => s.trim()).filter(Boolean);
    const cleanNickname = (draft.nickname ?? '').trim() || undefined;
    const nowUnix = Math.floor(Date.now() / 1000);
    const nextCard: CharacterCard = {
      ...draft,
      name: trimmedName,
      title: trimmedTitle || undefined,
      nickname: cleanNickname,
      creator: (draft.creator ?? '').trim() || undefined,
      character_version: (draft.character_version ?? '').trim() || undefined,
      linkedLorebookId: draft.linkedLorebookId || undefined,
      tags: draft.tags.map((t) => t.trim()).filter(Boolean),
      group_only_greetings: cleanGroupGreetings.length > 0 ? cleanGroupGreetings : undefined,
      source: cleanSources.length > 0 ? cleanSources : undefined,
      creation_date: draft.creation_date ?? nowUnix,
      modification_date: nowUnix,
      character_book: {
        ...draft.character_book,
        name: loreName,
      },
      updatedAt: Date.now(),
    };
    if (cardHasV3Fields(nextCard)) {
      nextCard.spec = 'chara_card_v3';
      nextCard.spec_version = '3.0';
    }
    onSave(nextCard);
  };

  const getExpandedValue = (field: ExpandedFieldState): string => {
    if (!field) return '';
    if (field.key === 'alt_greeting') {
      return draft.alternate_greetings[field.index] ?? '';
    }
    return draft[field.key] ?? '';
  };

  const saveExpandedValue = (field: ExpandedFieldState, nextValue: string) => {
    if (!field) return;
    if (field.key === 'alt_greeting') {
      setDraft((prev) => {
        const next = [...prev.alternate_greetings];
        next[field.index] = nextValue;
        return { ...prev, alternate_greetings: next };
      });
    } else {
      setDraft((prev) => ({ ...prev, [field.key]: nextValue }));
    }
    setExpandedField(null);
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={
          mode === 'create'
            ? 'Create character card'
            : `Edit ${draft.title || draft.name || 'character'}`
        }
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-2 sm:p-5"
      >
        <form
          onSubmit={handleSubmit}
          className="stable-modal-panel w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
        >
          {/* Header with Editable Card Title */}
          <div className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-header)]">
            <div className="flex-1 min-w-0 flex items-center gap-2">
              <span className="font-display text-base font-semibold text-[var(--text-muted)] shrink-0">
                {mode === 'create' ? 'Create' : 'Edit'}
              </span>
              <input
                type="text"
                data-testid="char-editor-title-input"
                aria-label="Character card title"
                value={draft.title ?? ''}
                placeholder={draft.name.trim() || 'Character Title'}
                onChange={(e) => setDraft((prev) => ({ ...prev, title: e.target.value }))}
                className="flex-1 min-w-0 rounded-lg border border-transparent hover:border-[var(--border-subtle)] focus:border-[var(--accent)] bg-transparent focus:bg-[var(--bg-input)] px-2 py-0.5 font-display text-base font-semibold text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/70 focus:outline-none transition-colors"
              />
            </div>
            <button
              type="button"
              onClick={onCancel}
              aria-label="Close character editor"
              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Sub-tabs + Token Counter */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-2)]">
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'overview', label: 'Overview' },
                  { id: 'advanced', label: 'Advanced' },
                  { id: 'other', label: 'Other' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                    tab === item.id
                      ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="relative" ref={popoverRef}>
              <button
                type="button"
                data-testid="char-token-counter-btn"
                aria-expanded={showTokenPopover}
                onClick={() => setShowTokenPopover((v) => !v)}
                className="font-mono-tabular text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors px-2 py-1 rounded-md hover:bg-[var(--bg-hover)] whitespace-nowrap"
              >
                {tokenStats.total} Tokens | {tokenStats.permanent} Permanent
              </button>

              {showTokenPopover && (
                <div
                  role="dialog"
                  aria-label="Token breakdown"
                  data-testid="char-token-breakdown-popover"
                  className="absolute right-0 mt-1.5 z-30 w-64 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 shadow-2xl space-y-2 text-[11px]"
                >
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-1.5">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Token Breakdown
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowTokenPopover(false)}
                      aria-label="Close token breakdown"
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="space-y-1 font-mono-tabular">
                    <div className="flex justify-between text-[var(--text-secondary)]">
                      <span>Description</span>
                      <span>{tokenStats.description}</span>
                    </div>
                    <div className="flex justify-between text-[var(--text-secondary)]">
                      <span>Scenario</span>
                      <span>{tokenStats.scenario}</span>
                    </div>
                    <div className="flex justify-between text-[var(--text-secondary)]">
                      <span>Personality</span>
                      <span>{tokenStats.personality}</span>
                    </div>
                    <div className="flex justify-between text-[var(--text-secondary)]">
                      <span>Example Dialogues</span>
                      <span>{tokenStats.mesExample}</span>
                    </div>
                    {tokenStats.systemPrompt > 0 && (
                      <div className="flex justify-between text-[var(--text-secondary)]">
                        <span>Main Prompt</span>
                        <span>{tokenStats.systemPrompt}</span>
                      </div>
                    )}
                    {tokenStats.postHistoryInstructions > 0 && (
                      <div className="flex justify-between text-[var(--text-secondary)]">
                        <span>Post-History</span>
                        <span>{tokenStats.postHistoryInstructions}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-[var(--text-primary)] font-semibold border-t border-[var(--border-subtle)] pt-1">
                      <span>Permanent</span>
                      <span>{tokenStats.permanent}</span>
                    </div>
                    <div className="flex justify-between text-[var(--text-secondary)]">
                      <span>First Greeting</span>
                      <span>{tokenStats.firstMes}</span>
                    </div>
                    <div className="flex justify-between text-[var(--accent)] font-semibold border-t border-[var(--border-subtle)] pt-1">
                      <span>Total</span>
                      <span>{tokenStats.total}</span>
                    </div>
                    {tokenStats.alternateGreetings > 0 && (
                      <div className="flex justify-between text-[var(--text-muted)] pt-0.5 text-[10px]">
                        <span>Alt. Greetings (not active)</span>
                        <span>{tokenStats.alternateGreetings}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4 text-xs">
            {tab === 'overview' && (
              <>
                <div className="flex flex-wrap items-start gap-3.5">
                  <div className="flex flex-col items-center gap-1.5 shrink-0">
                    {draft.avatar && !(settings.forbidExternalMedia && /^(?:https?:)?\/\//i.test(draft.avatar.trim())) ? (
                      <button
                        type="button"
                        data-testid="char-editor-avatar-zoom"
                        aria-label="Expand character portrait"
                        onClick={() =>
                          setZoomedImage({
                            src: draft.avatar,
                            alt: draft.title?.trim() || draft.name || 'Character portrait',
                          })
                        }
                        className="rounded-xl cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                      >
                        <AvatarPortrait
                          src={draft.avatar}
                          name={draft.title?.trim() || draft.name || 'New'}
                          shape={settings.avatarShape}
                          fitMode={settings.avatarFitMode}
                          borderStyle={settings.avatarBorderStyle}
                          size="lg"
                          forbidExternalMedia={settings.forbidExternalMedia}
                        />
                      </button>
                    ) : (
                      <AvatarPortrait
                        src={draft.avatar}
                        name={draft.title?.trim() || draft.name || 'New'}
                        shape={settings.avatarShape}
                        fitMode={settings.avatarFitMode}
                        borderStyle={settings.avatarBorderStyle}
                        size="lg"
                        forbidExternalMedia={settings.forbidExternalMedia}
                      />
                    )}
                    <div className="flex items-center gap-1">
                      <label className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                        <Upload className="w-3 h-3" />
                        Portrait
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleAvatarUpload(f);
                            e.currentTarget.value = '';
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        data-testid="char-editor-doodle-btn"
                        onClick={() => setDoodleOpen(true)}
                        title="Draw or erase on avatar"
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                      >
                        <Brush className="w-3 h-3 text-[var(--accent)]" />
                        Doodle
                      </button>
                      {draft.avatar && (
                        <button
                          type="button"
                          onClick={() => setDraft((prev) => ({ ...prev, avatar: '' }))}
                          aria-label="Clear portrait"
                          className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--danger)]"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex-1 min-w-[200px] space-y-2.5">
                    <div>
                      <label
                        htmlFor="char-editor-name"
                        className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                      >
                        Name *
                      </label>
                      <input
                        id="char-editor-name"
                        type="text"
                        value={draft.name}
                        placeholder="e.g. Seraphina Thorne"
                        onChange={(e) => {
                          setNameError(null);
                          setDraft((prev) => ({ ...prev, name: e.target.value }));
                        }}
                        className={`w-full rounded-lg border px-2.5 py-1.5 text-sm font-display font-semibold text-[var(--text-primary)] placeholder-[var(--text-muted)] bg-[var(--bg-input)] focus:outline-none ${
                          nameError
                            ? 'border-[var(--danger)]'
                            : 'border-[var(--border-subtle)] focus:border-[var(--accent)]'
                        }`}
                      />
                      {nameError && (
                        <p role="alert" className="mt-1 text-[11px] text-[var(--danger)]">
                          {nameError}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="char-editor-tags"
                        className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                      >
                        Tags
                      </label>
                      <TagChipEditor
                        inputId="char-editor-tags"
                        tags={draft.tags}
                        suggestions={existingTags}
                        onChange={(next) => setDraft((prev) => ({ ...prev, tags: next }))}
                      />
                    </div>
                  </div>
                </div>

                <ScrollableFieldCard
                  label="Description"
                  testId="char-editor-description-card"
                  value={draft.description}
                  placeholder="Tap to write appearance, background, voice rules, and how {{char}} relates to {{user}}..."
                  minHeightClass="min-h-[150px]"
                  maxHeightClass="max-h-[210px]"
                  forbidExternalMedia={settings.forbidExternalMedia}
                  onImageClick={(src, alt) => setZoomedImage({ src, alt })}
                  onOpen={() =>
                    setExpandedField({
                      key: 'description',
                      title: 'Description',
                      placeholder:
                        'Appearance, background, voice rules, and how {{char}} relates to {{user}}...',
                    })
                  }
                />
              </>
            )}

            {tab === 'advanced' && (
              <>
                <ScrollableFieldCard
                  label="First Greeting"
                  testId="char-editor-first-mes-card"
                  value={draft.first_mes}
                  placeholder="Tap to write opening greeting (supports {{user}}, {{char}}, {sub}, {obj}, {poss})..."
                  minHeightClass="min-h-[130px]"
                  maxHeightClass="max-h-[190px]"
                  forbidExternalMedia={settings.forbidExternalMedia}
                  onImageClick={(src, alt) => setZoomedImage({ src, alt })}
                  onOpen={() =>
                    setExpandedField({
                      key: 'first_mes',
                      title: 'First Greeting',
                      placeholder:
                        'Opening greeting shown when starting a chat (supports {{user}}, {{char}}, pronouns)...',
                    })
                  }
                />

                <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                      Additional Greetings ({draft.alternate_greetings.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          alternate_greetings: [...prev.alternate_greetings, ''],
                        }))
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] hover:border-[var(--accent)]/60"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Greeting
                    </button>
                  </div>

                  {draft.alternate_greetings.length === 0 ? (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      No additional greetings yet. Click + Add Greeting for alternate opening scenes.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {draft.alternate_greetings.map((greeting, idx) => (
                        <React.Fragment key={idx}>
                          <ScrollableFieldCard
                            label={`Greeting #${idx + 2}`}
                            value={greeting}
                            placeholder="Tap to write alternate opening greeting..."
                            minHeightClass="min-h-[82px]"
                            maxHeightClass="max-h-[150px]"
                            forbidExternalMedia={settings.forbidExternalMedia}
                            onImageClick={(src, alt) => setZoomedImage({ src, alt })}
                            onOpen={() =>
                              setExpandedField({
                                key: 'alt_greeting',
                                index: idx,
                                title: `Greeting #${idx + 2}`,
                                placeholder: 'Alternate opening greeting...',
                              })
                            }
                            actionSlot={
                              <button
                                type="button"
                                aria-label={`Remove Greeting #${idx + 2}`}
                                onClick={() =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    alternate_greetings: prev.alternate_greetings.filter(
                                      (_, i) => i !== idx
                                    ),
                                  }))
                                }
                                className="text-[10px] text-[var(--text-muted)] hover:text-[var(--danger)]"
                              >
                                Remove
                              </button>
                            }
                          />
                        </React.Fragment>
                      ))}
                    </div>
                  )}
                </div>

                <section className="pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
                  <button
                    type="button"
                    data-testid="toggle-char-misc"
                    aria-expanded={showMisc}
                    onClick={() => setShowMisc((v) => !v)}
                    className="w-full flex items-center justify-between gap-2 py-1 text-left"
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      {showMisc ? (
                        <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                      )}
                      Misc
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)]">
                      Scenario, Personality &amp; Examples
                    </span>
                  </button>

                  {showMisc && (
                    <div className="space-y-3 pl-2 border-l border-[var(--border-subtle)]">
                      <ScrollableFieldCard
                        label="Scenario"
                        value={draft.scenario}
                        placeholder="Tap to describe opening setting and atmosphere..."
                        minHeightClass="min-h-[84px]"
                        maxHeightClass="max-h-[150px]"
                        forbidExternalMedia={settings.forbidExternalMedia}
                        onImageClick={(src, alt) => setZoomedImage({ src, alt })}
                        onOpen={() =>
                          setExpandedField({
                            key: 'scenario',
                            title: 'Scenario',
                            placeholder: 'Opening setting and atmosphere...',
                          })
                        }
                      />

                      <ScrollableFieldCard
                        label="Personality"
                        value={draft.personality}
                        placeholder="Tap to summarize core traits and temperament..."
                        minHeightClass="min-h-[84px]"
                        maxHeightClass="max-h-[150px]"
                        forbidExternalMedia={settings.forbidExternalMedia}
                        onImageClick={(src, alt) => setZoomedImage({ src, alt })}
                        onOpen={() =>
                          setExpandedField({
                            key: 'personality',
                            title: 'Personality',
                            placeholder: 'Core traits and temperament...',
                          })
                        }
                      />

                      <ScrollableFieldCard
                        label="Example Dialogues"
                        value={draft.mes_example}
                        placeholder={'<START>\n{{user}}: ...\n{{char}}: ...'}
                        minHeightClass="min-h-[84px]"
                        maxHeightClass="max-h-[150px]"
                        monospace
                        forbidExternalMedia={settings.forbidExternalMedia}
                        onOpen={() =>
                          setExpandedField({
                            key: 'mes_example',
                            title: 'Example Dialogues',
                            placeholder: '<START>\n{{user}}: ...\n{{char}}: ...',
                            monospace: true,
                          })
                        }
                      />
                    </div>
                  )}
                </section>
              </>
            )}

            {tab === 'other' && (
              <div className="space-y-3">
                <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={showCreatorMeta}
                    onClick={() => setShowCreatorMeta((v) => !v)}
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left"
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      {showCreatorMeta ? (
                        <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                      )}
                      Creator&apos;s Metadata
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)]">Not sent to AI</span>
                  </button>

                  {showCreatorMeta && (
                    <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t border-[var(--border-subtle)]">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                            Created by
                          </label>
                          <input
                            type="text"
                            value={draft.creator ?? ''}
                            placeholder="Creator name or handle"
                            onChange={(e) =>
                              setDraft((prev) => ({ ...prev, creator: e.target.value }))
                            }
                            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                            Character version
                          </label>
                          <input
                            type="text"
                            value={draft.character_version ?? ''}
                            placeholder="e.g. 1.0"
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                character_version: e.target.value,
                              }))
                            }
                            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <label className="font-medium text-[var(--text-secondary)]">
                            Group Chat Talkativeness
                          </label>
                          <span className="font-mono-tabular text-[var(--text-muted)]">
                            {Math.round((draft.talkativeness ?? 0.5) * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={draft.talkativeness ?? 0.5}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              talkativeness: Number(e.target.value),
                            }))
                          }
                          className="w-full accent-[var(--accent)]"
                        />
                      </div>

                      <ScrollableFieldCard
                        label="Creator Notes"
                        value={draft.creator_notes}
                        placeholder="Tap to write bio, trigger warnings, credits, or card notes (not sent to AI)..."
                        minHeightClass="min-h-[92px]"
                        maxHeightClass="max-h-[160px]"
                        forbidExternalMedia={settings.forbidExternalMedia}
                        onImageClick={(src, alt) => setZoomedImage({ src, alt })}
                        onOpen={() =>
                          setExpandedField({
                            key: 'creator_notes',
                            title: 'Creator Notes',
                            placeholder: 'Card bio, author notes, credits, or usage tips...',
                          })
                        }
                      />

                      <div>
                        <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                          Tags to embed
                        </label>
                        <TagChipEditor
                          tags={draft.tags}
                          suggestions={existingTags}
                          placeholder="Tags saved into exported V2 PNG/JSON..."
                          onChange={(next) => setDraft((prev) => ({ ...prev, tags: next }))}
                        />
                      </div>
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] overflow-hidden">
                  <button
                    type="button"
                    data-testid="toggle-ccv3-meta"
                    aria-expanded={showV3Meta}
                    onClick={() => setShowV3Meta((v) => !v)}
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left"
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      {showV3Meta ? (
                        <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                      )}
                      Character Card V3 Metadata
                    </span>
                    <span className="text-[10px] font-mono-tabular text-[var(--text-muted)]">
                      {cardHasV3Fields(draft) ? 'CCv3' : 'Optional'}
                    </span>
                  </button>

                  {showV3Meta && (
                    <div className="px-3.5 pb-3.5 pt-2 space-y-3 border-t border-[var(--border-subtle)]">
                      <div>
                        <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                          Nickname (replaces {'{{char}}'} in prompts when set)
                        </label>
                        <input
                          type="text"
                          value={draft.nickname ?? ''}
                          placeholder="Optional short display / prompt name"
                          onChange={(e) =>
                            setDraft((prev) => ({ ...prev, nickname: e.target.value }))
                          }
                          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                        />
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                            Group-Only Greetings ({draft.group_only_greetings?.length ?? 0})
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setDraft((prev) => ({
                                ...prev,
                                group_only_greetings: [...(prev.group_only_greetings ?? []), ''],
                              }))
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[10px] font-medium text-[var(--accent)] hover:border-[var(--accent)]/60"
                          >
                            <Plus className="w-3 h-3" />
                            Add
                          </button>
                        </div>
                        {(draft.group_only_greetings ?? []).length === 0 ? (
                          <p className="text-[10px] text-[var(--text-muted)]">
                            Used automatically when starting a group room with this character.
                          </p>
                        ) : (
                          <div className="space-y-2">
                            {(draft.group_only_greetings ?? []).map((greeting, idx) => (
                              <div key={idx} className="space-y-1">
                                <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                                  <span>Group Greeting #{idx + 1}</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDraft((prev) => ({
                                        ...prev,
                                        group_only_greetings: (
                                          prev.group_only_greetings ?? []
                                        ).filter((_, i) => i !== idx),
                                      }))
                                    }
                                    className="hover:text-[var(--danger)]"
                                  >
                                    Remove
                                  </button>
                                </div>
                                <textarea
                                  rows={2}
                                  value={greeting}
                                  placeholder="Opening line used only in group chats..."
                                  onChange={(e) =>
                                    setDraft((prev) => {
                                      const next = [...(prev.group_only_greetings ?? [])];
                                      next[idx] = e.target.value;
                                      return { ...prev, group_only_greetings: next };
                                    })
                                  }
                                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                          Source URLs
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            type="url"
                            value={sourceInput}
                            placeholder="https://..."
                            onChange={(e) => setSourceInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                const trimmed = sourceInput.trim();
                                if (!trimmed) return;
                                setDraft((prev) => ({
                                  ...prev,
                                  source: [...(prev.source ?? []), trimmed],
                                }));
                                setSourceInput('');
                              }
                            }}
                            className="flex-1 min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const trimmed = sourceInput.trim();
                              if (!trimmed) return;
                              setDraft((prev) => ({
                                ...prev,
                                source: [...(prev.source ?? []), trimmed],
                              }));
                              setSourceInput('');
                            }}
                            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            Add
                          </button>
                        </div>
                        {(draft.source ?? []).length > 0 && (
                          <div className="space-y-1 pt-0.5">
                            {(draft.source ?? []).map((url, idx) => (
                              <div
                                key={`${url}-${idx}`}
                                className="flex items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[10px] font-mono text-[var(--text-secondary)]"
                              >
                                <span className="truncate">{url}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDraft((prev) => ({
                                      ...prev,
                                      source: (prev.source ?? []).filter((_, i) => i !== idx),
                                    }))
                                  }
                                  className="text-[var(--text-muted)] hover:text-[var(--danger)] shrink-0"
                                >
                                  Remove
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {(draft.assets ?? []).length > 0 && (
                        <div className="space-y-1.5 pt-1 border-t border-[var(--border-subtle)]">
                          <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                            Embedded Assets ({draft.assets!.length})
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                            {draft.assets!.map((asset, idx) => (
                              <div
                                key={`${asset.name}-${idx}`}
                                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1.5 text-[10px]"
                              >
                                <div className="font-medium text-[var(--text-primary)] truncate">
                                  {asset.name}
                                </div>
                                <div className="text-[var(--text-muted)] font-mono-tabular truncate">
                                  {asset.type} · {asset.ext}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] overflow-hidden">
                  <button
                    type="button"
                    data-testid="toggle-prompt-overrides"
                    aria-expanded={showPromptOverrides}
                    onClick={() => setShowPromptOverrides((v) => !v)}
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left"
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      {showPromptOverrides ? (
                        <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                      )}
                      Prompt Override
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)]">Optional</span>
                  </button>

                  {showPromptOverrides && (
                    <div className="px-3.5 pb-3.5 pt-2 space-y-3 border-t border-[var(--border-subtle)]">
                      <ScrollableFieldCard
                        label="Main Prompt"
                        value={draft.system_prompt}
                        placeholder="Optional system prompt override (supports {{original}})..."
                        minHeightClass="min-h-[84px]"
                        maxHeightClass="max-h-[150px]"
                        forbidExternalMedia={settings.forbidExternalMedia}
                        onOpen={() =>
                          setExpandedField({
                            key: 'system_prompt',
                            title: 'Main Prompt Override',
                            placeholder: 'Optional system prompt override (supports {{original}})...',
                          })
                        }
                      />

                      <ScrollableFieldCard
                        label="Post History Instruction"
                        value={draft.post_history_instructions}
                        placeholder="Optional reminder placed after chat history..."
                        minHeightClass="min-h-[84px]"
                        maxHeightClass="max-h-[150px]"
                        forbidExternalMedia={settings.forbidExternalMedia}
                        onOpen={() =>
                          setExpandedField({
                            key: 'post_history_instructions',
                            title: 'Post History Instruction',
                            placeholder: 'Optional reminder placed after chat history...',
                          })
                        }
                      />
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] overflow-hidden">
                  <button
                    type="button"
                    data-testid="toggle-char-voice"
                    aria-expanded={showVoiceSettings}
                    onClick={() => setShowVoiceSettings((v) => !v)}
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left"
                  >
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      {showVoiceSettings ? (
                        <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                      )}
                      Voice &amp; Read-Aloud
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)]">TTS Profile</span>
                  </button>

                  {showVoiceSettings && (
                    <div className="px-3.5 pb-3.5 pt-2 space-y-3 border-t border-[var(--border-subtle)]">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                            Browser Web Speech Voice
                          </label>
                          <select
                            value={draft.voiceUri ?? ''}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                voiceUri: e.target.value || undefined,
                              }))
                            }
                            className="w-full min-h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                          >
                            <option value="">System Default</option>
                            {browserVoices.map((v) => (
                              <option key={v.voiceURI} value={v.voiceURI}>
                                {v.name} ({v.lang})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                            OpenAI TTS Voice Override
                          </label>
                          <input
                            type="text"
                            value={draft.ttsVoice ?? ''}
                            placeholder="alloy, nova, shimmer..."
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                ttsVoice: e.target.value.trim() || undefined,
                              }))
                            }
                            className="w-full min-h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <div className="flex items-center justify-between text-[11px] mb-1">
                            <label className="font-medium text-[var(--text-secondary)]">
                              Pitch
                            </label>
                            <span className="font-mono-tabular text-[var(--text-muted)]">
                              {(draft.ttsPitch ?? 1).toFixed(2)}x
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.5}
                            max={2}
                            step={0.05}
                            value={draft.ttsPitch ?? 1}
                            onChange={(e) =>
                              setDraft((prev) => ({ ...prev, ttsPitch: Number(e.target.value) }))
                            }
                            className="w-full accent-[var(--accent)]"
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-[11px] mb-1">
                            <label className="font-medium text-[var(--text-secondary)]">
                              Speed / Rate
                            </label>
                            <span className="font-mono-tabular text-[var(--text-muted)]">
                              {(draft.ttsRate ?? 1).toFixed(2)}x
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.5}
                            max={2}
                            step={0.05}
                            value={draft.ttsRate ?? 1}
                            onChange={(e) =>
                              setDraft((prev) => ({ ...prev, ttsRate: Number(e.target.value) }))
                            }
                            className="w-full accent-[var(--accent)]"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                          <SegmentedToggle
                            ariaLabel="Auto-speak replies"
                            checked={Boolean(draft.autoSpeak)}
                            onChange={(checked) =>
                              setDraft((prev) => ({ ...prev, autoSpeak: checked }))
                            }
                          />
                          <span>Auto-speak completed replies (requires Read-Aloud in Settings)</span>
                        </label>

                        <button
                          type="button"
                          onClick={() => {
                            const ok = speakWithBrowserTts(
                              `Hello, I am ${draft.name || 'your character'}.`,
                              {
                                voiceUri: draft.voiceUri,
                                pitch: draft.ttsPitch,
                                rate: draft.ttsRate,
                              }
                            );
                            if (!ok) {
                              onNotify?.('Browser speech synthesis is unavailable here.');
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
                        >
                          <Volume2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                          Test Voice
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Per-character neural voice overrides */}
                  {settings?.enableVoiceAndAudio && (
                    <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-[var(--border-subtle)]/70">
                      <div>
                        <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                          Kokoro Voice
                        </label>
                        <input
                          type="text"
                          value={draft.kokoroVoice ?? ''}
                          placeholder="e.g. af_heart, bm_george"
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              kokoroVoice: e.target.value.trim() || undefined,
                            }))
                          }
                          className="w-full min-h-[34px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-xs font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                          Piper Voice
                        </label>
                        <input
                          type="text"
                          value={draft.piperVoice ?? ''}
                          placeholder="e.g. en_US-amy-medium"
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              piperVoice: e.target.value.trim() || undefined,
                            }))
                          }
                          className="w-full min-h-[34px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-xs font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                          Chatterbox Voice
                        </label>
                        <input
                          type="text"
                          value={draft.chatterboxVoice ?? ''}
                          placeholder="default"
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              chatterboxVoice: e.target.value.trim() || undefined,
                            }))
                          }
                          className="w-full min-h-[34px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                        />
                      </div>
                    </div>
                  )}

                  {/* Expressions & Stage (VN beta) */}
                  <div className="mt-4 pt-4 border-t border-[var(--border-subtle)] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                          <span>Expressions &amp; Stage</span>
                          <span className="font-mono-tabular text-[10px] font-normal text-[var(--accent)]/85">(beta)</span>
                        </h4>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Optional mood sprite URLs (`https://`, `idb-asset://`, or blank to reuse avatar) and default VN stage backdrop.
                        </p>
                      </div>
                      <select
                        value={draft.stageBackdrop ?? ''}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            stageBackdrop: e.target.value || undefined,
                          }))
                        }
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="">Default backdrop</option>
                        <option value="dusk">Dusk</option>
                        <option value="parlor">Parlor</option>
                        <option value="forest">Forest</option>
                        <option value="rain">Rainy Glass</option>
                        <option value="hearth">Hearth</option>
                        <option value="starlight">Starlight</option>
                        <option value="midnight">Midnight</option>
                        <option value="minimal">Minimal</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(['neutral', 'happy', 'sad', 'angry', 'surprised', 'embarrassed', 'thinking', 'flirty'] as const).map(
                        (mood) => (
                          <label key={mood} className="flex items-center gap-2 text-xs">
                            <span className="w-24 shrink-0 capitalize text-[11px] text-[var(--text-secondary)]">
                              {mood}
                            </span>
                            <input
                              type="text"
                              value={draft.expressions?.[mood] ?? ''}
                              placeholder="Sprite URL or idb-asset://..."
                              onChange={(e) => {
                                const val = e.target.value.trim();
                                setDraft((prev) => {
                                  const nextExpr = { ...(prev.expressions ?? {}) };
                                  if (val) nextExpr[mood] = val;
                                  else delete nextExpr[mood];
                                  return {
                                    ...prev,
                                    expressions: Object.keys(nextExpr).length > 0 ? nextExpr : undefined,
                                  };
                                });
                              }}
                              className="min-w-0 flex-1 min-h-[32px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 text-[11px] font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                            />
                          </label>
                        )
                      )}
                    </div>
                  </div>

                    <div className="mt-4 pt-4 border-t border-[var(--border-subtle)] space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                            Pinned Tack Room Modules
                          </h4>
                          <p className="text-[11px] text-[var(--text-muted)]">
                            Auto-mount modules and optional theme tokens whenever you chat with this character.
                          </p>
                        </div>
                        {draft.tackRoomPin && (
                          <button
                            type="button"
                            onClick={() =>
                              setDraft((prev) => ({ ...prev, tackRoomPin: undefined }))
                            }
                            className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                          >
                            Clear
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {BUILTIN_STABLE_MODULES.map((mod) => {
                          const pinned = Boolean(draft.tackRoomPin?.moduleIds?.includes(mod.id));
                          const themeOn = Boolean(
                            draft.tackRoomPin?.themeOptInIds?.includes(mod.id)
                          );
                          const updatePin = (
                            nextModIds: string[],
                            nextThemeIds: string[]
                          ) => {
                            const cleaned = sanitizeCharacterTackRoomPin({
                              ...draft.tackRoomPin,
                              moduleIds: nextModIds,
                              themeOptInIds: nextThemeIds,
                            });
                            setDraft((prev) => ({ ...prev, tackRoomPin: cleaned }));
                          };
                          return (
                            <div
                              key={mod.id}
                              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-2"
                            >
                              <button
                                type="button"
                                aria-pressed={pinned}
                                onClick={() => {
                                  const curr = new Set(draft.tackRoomPin?.moduleIds ?? []);
                                  const currTheme = new Set(
                                    draft.tackRoomPin?.themeOptInIds ?? []
                                  );
                                  if (curr.has(mod.id)) {
                                    curr.delete(mod.id);
                                    currTheme.delete(mod.id);
                                  } else {
                                    curr.add(mod.id);
                                  }
                                  updatePin(Array.from(curr), Array.from(currTheme));
                                }}
                                className="min-w-0 flex-1 text-left cursor-pointer"
                              >
                                <div
                                  className={`text-xs font-medium truncate ${
                                    pinned ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'
                                  }`}
                                >
                                  {pinned ? 'Pinned · ' : ''}
                                  {mod.name}
                                </div>
                                {mod.engine?.category && (
                                  <div className="text-[10px] text-[var(--text-muted)] capitalize truncate">
                                    {mod.engine.category}
                                  </div>
                                )}
                              </button>
                              {pinned && mod.engine?.themeTokens && (
                                <button
                                  type="button"
                                  aria-pressed={themeOn}
                                  onClick={() => {
                                    const currTheme = new Set(
                                      draft.tackRoomPin?.themeOptInIds ?? []
                                    );
                                    if (currTheme.has(mod.id)) currTheme.delete(mod.id);
                                    else currTheme.add(mod.id);
                                    updatePin(
                                      draft.tackRoomPin?.moduleIds ?? [mod.id],
                                      Array.from(currTheme)
                                    );
                                  }}
                                  className={`px-2 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap cursor-pointer ${
                                    themeOn
                                      ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                                      : 'border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                  }`}
                                >
                                  {themeOn ? 'Theme On' : 'Theme'}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                </section>
              </div>
            )}
          </div>

          {/* Footer Actions: Delete & Link Lorebook bottom-left | Cancel & Save bottom-right */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-header)]">
            <div className="flex flex-wrap items-center gap-1.5">
              {mode === 'edit' && onDelete && (
                confirmDelete ? (
                  <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--danger)]/50 bg-[var(--danger-bg)] px-2 py-1">
                    <span className="text-[11px] font-medium text-[var(--danger)]">Delete?</span>
                    <button
                      type="button"
                      data-testid="char-editor-confirm-delete-btn"
                      onClick={() => {
                        setConfirmDelete(false);
                        onDelete(draft.id);
                      }}
                      className="rounded px-2 py-0.5 text-[11px] font-semibold bg-[var(--danger)] text-white"
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="char-editor-delete-btn"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--danger)]/40 bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger-bg)] transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                )
              )}

              <button
                type="button"
                data-testid="char-editor-lorebook-btn"
                onClick={() => setLoreModalOpen(true)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  hasAnyLorebook
                    ? 'border-[var(--accent)]/60 bg-[var(--bg-active)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                {hasAnyLorebook ? 'Integrated Lorebook' : 'Link Lorebook'}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onCancel}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                {mode === 'create' ? 'Save & Open Chat' : 'Save Changes'}
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Link / Integrated Lorebook Sub-Modal */}
      {loreModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Link or integrated lorebook"
          data-testid="char-lorebook-modal"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setLoreModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="stable-modal-panel w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[var(--accent)]" />
                <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                  Link / Integrated Lorebook
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close lorebook dialog"
                onClick={() => setLoreModalOpen(false)}
                className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--text-primary)]">
                  Built-in Integrated Lorebook
                </span>
                <span className="font-mono-tabular text-[11px] text-[var(--accent)]">
                  {integratedEntryCount} {integratedEntryCount === 1 ? 'entry' : 'entries'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                {integratedEntryCount > 0
                  ? `"${draft.character_book.name || `${draft.name} Lore`}" is embedded with this character card and hidden from global scope unless revealed.`
                  : 'No embedded entries inside this card yet. Add entries in the Lorebooks tab under Integrated Lorebooks.'}
              </p>
              {onOpenLorebooks && (
                <button
                  type="button"
                  onClick={() => {
                    setLoreModalOpen(false);
                    onCancel();
                    onOpenLorebooks();
                  }}
                  className="text-[11px] font-medium text-[var(--accent)] hover:underline pt-0.5"
                >
                  Open Lorebooks tab →
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="char-linked-lorebook-select"
                className="block text-[11px] font-medium text-[var(--text-secondary)]"
              >
                Linked Standalone Lorebook / Script
              </label>
              <select
                id="char-linked-lorebook-select"
                data-testid="char-linked-lorebook-select"
                value={draft.linkedLorebookId ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    linkedLorebookId: e.target.value || undefined,
                  }))
                }
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              >
                <option value="">None (no linked standalone lorebook)</option>
                {standaloneBooks.map((b) => {
                  if (!b.id) return null;
                  const label =
                    b.name?.trim() ||
                    (b.format === 'script' ? 'Untitled Script' : 'Untitled Lorebook');
                  return (
                    <option key={b.id} value={b.id}>
                      {label}
                      {b.format === 'script' ? ' (Script)' : ''}
                    </option>
                  );
                })}
              </select>
              <p className="text-[10px] text-[var(--text-muted)]">
                {linkedBook
                  ? `Linked to "${linkedBook.name}". Activates automatically in chats with this character and shows the Lorebook indicator on the card.`
                  : 'Linking a standalone lorebook activates it in every chat with this character and shows the Lorebook indicator.'}
              </p>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setLoreModalOpen(false)}
                className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)]"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Expanded Rich Text / Markdown Field Editor */}
      {expandedField && (
        <RichTextEditorModal
          title={expandedField.title}
          initialValue={getExpandedValue(expandedField)}
          placeholder={expandedField.placeholder}
          monospace={'monospace' in expandedField ? expandedField.monospace : false}
          forbidExternalMedia={settings.forbidExternalMedia}
          onSave={(val) => saveExpandedValue(expandedField, val)}
          onClose={() => setExpandedField(null)}
        />
      )}
      {doodleOpen && (
        <Suspense fallback={null}>
          <AvatarDoodleModal
            name={draft.name || 'Character'}
            initialSrc={draft.avatar}
            onSave={async (dataUrl) => {
              try {
                const res = await fetch(dataUrl);
                const blob = await res.blob();
                const ref = await storeBlobAsAsset(blob, 'avatar', 'image/png');
                setDraft((prev) => ({ ...prev, avatar: ref }));
                onNotify?.('Saved doodled avatar');
              } catch {
                setDraft((prev) => ({ ...prev, avatar: dataUrl }));
                onNotify?.('Saved doodled avatar');
              }
              setDoodleOpen(false);
            }}
            onClose={() => setDoodleOpen(false)}
          />
        </Suspense>
      )}

      {zoomedImage && (
        <ImageLightboxModal
          src={zoomedImage.src}
          alt={zoomedImage.alt}
          forbidExternalMedia={settings.forbidExternalMedia}
          onClose={() => setZoomedImage(null)}
        />
      )}
    </>
  );
};
