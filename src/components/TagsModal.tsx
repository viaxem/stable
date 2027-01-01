import React, { useRef, useState } from 'react';
import {
  Check,
  Download,
  Pencil,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { CharacterCard, ImportTagMode } from '../types/sable';
import { stripPrototypeKeys } from '../core/coreUtils';
import { getCharacterDisplayTitle } from '../core/characters';
import { deferredDownload } from '../core/media';
import { suggestSmartTags, type SmartTagSuggestion } from '../core/smartTagging';
import { SegmentedToggle } from './SegmentedToggle';
import { BetaLabel } from './BetaLabel';

interface TagsExportPayload {
  format: 'stable-tags-v1';
  tags: string[];
  /** Optional characterId / characterName -> tags mapping so assignments travel too */
  assignments: Record<string, string[]>;
}

interface TagsModalProps {
  characters: CharacterCard[];
  managedTags: string[];
  onCreateTag: (tag: string) => void;
  onRenameTag: (oldTag: string, newTag: string) => void;
  onDeleteTag: (tag: string) => void;
  onToggleTagOnCharacter: (charId: string, tag: string) => void;
  onImportTagsPayload: (tags: string[], assignmentsByName: Record<string, string[]>) => void;
  importCardTags?: ImportTagMode;
  onChangeImportCardTags?: (mode: ImportTagMode) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

const MAX_TAG_LENGTH = 48;
const MAX_IMPORTED_TAGS = 500;

const IMPORT_TAG_MODES: Array<{ id: ImportTagMode; label: string; hint: string }> = [
  { id: 'none', label: 'Ignore', hint: 'Do not import' },
  { id: 'ask', label: 'Ask', hint: 'Prompt per card' },
  { id: 'all', label: 'All', hint: 'Auto-add all' },
  { id: 'existing', label: 'Existing', hint: 'Only matched' },
];

export const TagsModal: React.FC<TagsModalProps> = ({
  characters,
  managedTags,
  onCreateTag,
  onRenameTag,
  onDeleteTag,
  onToggleTagOnCharacter,
  onImportTagsPayload,
  importCardTags,
  onChangeImportCardTags,
  onNotify,
  onClose,
}) => {
  const [newTagInput, setNewTagInput] = useState('');
  const [selectedTag, setSelectedTag] = useState<string>(() => managedTags[0] ?? '');
  const [renamingTag, setRenamingTag] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [smartPreview, setSmartPreview] = useState<SmartTagSuggestion[] | null>(null);
  const [selectedSuggestions, setSelectedSuggestions] = useState<Record<string, boolean>>({});
  const importInputRef = useRef<HTMLInputElement>(null);

  const handleRunSmartTag = () => {
    const found = suggestSmartTags(characters, managedTags, { maxPerChar: 3 });
    const nextSelected: Record<string, boolean> = {};
    found.forEach((s) => {
      nextSelected[`${s.charId}::${s.tag.toLowerCase()}`] = true;
    });
    setSelectedSuggestions(nextSelected);
    setSmartPreview(found);
    if (found.length === 0) {
      onNotify('No new smart tag suggestions found');
    }
  };

  const handleApplySmartTags = () => {
    if (!smartPreview) return;
    const chosen = smartPreview.filter((s) => selectedSuggestions[`${s.charId}::${s.tag.toLowerCase()}`]);
    if (chosen.length === 0) {
      setSmartPreview(null);
      return;
    }
    const createdLower = new Set(managedTags.map((t) => t.toLowerCase()));
    for (const s of chosen) {
      const lower = s.tag.toLowerCase();
      if (!createdLower.has(lower)) {
        createdLower.add(lower);
        onCreateTag(s.tag);
      }
      const target = characters.find((c) => c.id === s.charId);
      if (target && !target.tags.some((ct) => ct.toLowerCase() === lower)) {
        onToggleTagOnCharacter(s.charId, s.tag);
      }
    }
    onNotify(`Applied ${chosen.length} smart tag${chosen.length === 1 ? '' : 's'}`);
    setSmartPreview(null);
  };

  const handleSelectAllForTag = () => {
    if (!effectiveSelected) return;
    const lower = effectiveSelected.toLowerCase();
    for (const c of characters) {
      if (!c.tags.some((ct) => ct.toLowerCase() === lower)) {
        onToggleTagOnCharacter(c.id, effectiveSelected);
      }
    }
  };

  const handleUnselectAllForTag = () => {
    if (!effectiveSelected) return;
    const lower = effectiveSelected.toLowerCase();
    for (const c of characters) {
      if (c.tags.some((ct) => ct.toLowerCase() === lower)) {
        onToggleTagOnCharacter(c.id, effectiveSelected);
      }
    }
  };

  const effectiveSelected = managedTags.some((t) => t.toLowerCase() === selectedTag.toLowerCase())
    ? managedTags.find((t) => t.toLowerCase() === selectedTag.toLowerCase()) ?? ''
    : (managedTags[0] ?? '');

  const handleAdd = () => {
    const clean = newTagInput.trim().slice(0, MAX_TAG_LENGTH);
    if (!clean) return;
    if (managedTags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setSelectedTag(
        managedTags.find((t) => t.toLowerCase() === clean.toLowerCase()) ?? clean
      );
      setNewTagInput('');
      return;
    }
    onCreateTag(clean);
    setSelectedTag(clean);
    setNewTagInput('');
  };

  const commitRename = (oldTag: string) => {
    const clean = renameDraft.trim().slice(0, MAX_TAG_LENGTH);
    if (!clean || clean === oldTag) {
      setRenamingTag(null);
      return;
    }
    onRenameTag(oldTag, clean);
    if (effectiveSelected.toLowerCase() === oldTag.toLowerCase()) {
      setSelectedTag(clean);
    }
    setRenamingTag(null);
  };

  const handleExport = () => {
    const assignments: Record<string, string[]> = {};
    for (const c of characters) {
      if (c.tags.length > 0) {
        assignments[c.name] = [...c.tags];
      }
    }
    const payload: TagsExportPayload = {
      format: 'stable-tags-v1',
      tags: [...managedTags],
      assignments,
    };
    deferredDownload(
      'stable-tags.json',
      JSON.stringify(payload, null, 2),
      'application/json'
    );
    onNotify(`Exported ${managedTags.length} tag${managedTags.length === 1 ? '' : 's'}`);
  };

  const handleImportFile = async (file: File) => {
    setImportError(null);
    if (file.size > 1_000_000) {
      setImportError('Tag file is too large (max 1 MB).');
      return;
    }
    try {
      const text = await file.text();
      const parsed: unknown = stripPrototypeKeys(JSON.parse(text));
      let rawTags: unknown[] = [];
      const assignments: Record<string, string[]> = Object.create(null);

      if (Array.isArray(parsed)) {
        rawTags = parsed;
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.tags)) rawTags = obj.tags;
        if (obj.assignments && typeof obj.assignments === 'object' && !Array.isArray(obj.assignments)) {
          for (const [charName, val] of Object.entries(obj.assignments as Record<string, unknown>)) {
            const cleanName = charName.trim();
            if (
              !cleanName ||
              cleanName === '__proto__' ||
              cleanName === 'constructor' ||
              cleanName === 'prototype' ||
              !Array.isArray(val)
            ) {
              continue;
            }
            const cleanList = val
              .filter((item): item is string => typeof item === 'string')
              .map((s) => s.trim().slice(0, MAX_TAG_LENGTH))
              .filter(Boolean)
              .slice(0, 100);
            if (cleanList.length > 0) {
              assignments[cleanName] = cleanList;
            }
          }
        }
      } else {
        throw new Error('Expected a JSON array of tags or a stable-tags-v1 object.');
      }

      const cleanTags = Array.from(
        new Set(
          rawTags
            .filter((item): item is string => typeof item === 'string')
            .map((s) => s.trim().slice(0, MAX_TAG_LENGTH))
            .filter(Boolean)
        )
      ).slice(0, MAX_IMPORTED_TAGS);

      if (cleanTags.length === 0 && Object.keys(assignments).length === 0) {
        throw new Error('No valid tags found in this file.');
      }

      onImportTagsPayload(cleanTags, assignments);
      if (cleanTags[0]) setSelectedTag(cleanTags[0]);
      onNotify(`Imported ${cleanTags.length} tag${cleanTags.length === 1 ? '' : 's'}`);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Invalid JSON tag file.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Manage tags"
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="stable-modal-panel w-full max-w-2xl max-h-[86dvh] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Tag className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              Tags Manager
            </h2>
            <span className="font-mono-tabular text-xs text-[var(--text-muted)]">
              {managedTags.length}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="smart-tag-btn"
              onClick={handleRunSmartTag}
              title="Offline keyword & metadata tag suggestions"
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--accent)]/50 bg-[var(--bg-active)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>Smart Tag</span>
              <BetaLabel title="Experimental offline keyword and metadata tag suggestions." />
            </button>
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)]/60"
            >
              <Download className="w-3.5 h-3.5" />
              Export
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)]/60"
            >
              <Upload className="w-3.5 h-3.5" />
              Import
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              aria-label="Import tags JSON file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImportFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close tags manager"
              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Merged Import Card Tags Mode */}
        {onChangeImportCardTags && (
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="text-[11px] font-medium text-[var(--text-secondary)]">
              Import Card Tags
            </div>
            <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5">
              {IMPORT_TAG_MODES.map((opt) => {
                const active = (importCardTags ?? 'ask') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    title={opt.hint}
                    onClick={() => onChangeImportCardTags(opt.id)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Create new tag bar */}
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-input)]/50 space-y-2 shrink-0">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newTagInput}
              maxLength={MAX_TAG_LENGTH}
              onChange={(e) => setNewTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAdd();
                }
              }}
              placeholder="Create a new tag (e.g. fantasy, sci-fi, favorite)..."
              aria-label="New tag name"
              className="flex-1 min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleAdd}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Tag
            </button>
          </div>
          {importError && (
            <p role="alert" className="text-[11px] text-[var(--danger)]">
              {importError}
            </p>
          )}
          {smartPreview && (
            <div
              data-testid="smart-tag-preview"
              className="rounded-xl border border-[var(--accent)]/40 bg-[var(--bg-surface)] p-2.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                  Smart Tag Suggestions ({smartPreview.length})
                </div>
                <div className="flex items-center gap-1.5">
                  {smartPreview.length > 0 && (
                    <button
                      type="button"
                      onClick={handleApplySmartTags}
                      className="rounded-md bg-[var(--accent)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                    >
                      Apply Selected
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSmartPreview(null)}
                    className="rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
              {smartPreview.length === 0 ? (
                <p className="text-[11px] text-[var(--text-muted)]">
                  Every character already has matching tags for its keywords and metadata.
                </p>
              ) : (
                <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
                  {smartPreview.map((s) => {
                    const key = `${s.charId}::${s.tag.toLowerCase()}`;
                    const char = characters.find((c) => c.id === s.charId);
                    const charName = char ? getCharacterDisplayTitle(char) : 'Unknown';
                    return (
                      <label
                        key={key}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1.5 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] font-medium text-[var(--text-primary)] truncate">
                            {charName} <span className="text-[var(--accent)]">+{s.tag}</span>
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)] truncate">{s.reason}</div>
                        </div>
                        <SegmentedToggle
                          ariaLabel={`Select suggestion ${s.tag} for ${charName}`}
                          checked={Boolean(selectedSuggestions[key])}
                          onChange={() =>
                            setSelectedSuggestions((prev) => ({ ...prev, [key]: !prev[key] }))
                          }
                        />
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Split body: tag list + assign characters */}
        <div className="flex-1 min-h-0 grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-subtle)] overflow-hidden">
          {/* Left: Tags list */}
          <div className="flex flex-col min-h-0 max-h-[34vh] sm:max-h-none overflow-y-auto p-3 space-y-1.5">
            <div className="text-[11px] font-medium text-[var(--text-muted)] px-1">
              All Tags ({managedTags.length})
            </div>
            {managedTags.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] px-1 py-4">
                No tags yet. Create one above or import a tag file.
              </p>
            ) : (
              managedTags.map((tag) => {
                const count = characters.filter((c) =>
                  c.tags.some((ct) => ct.toLowerCase() === tag.toLowerCase())
                ).length;
                const isSelected = effectiveSelected.toLowerCase() === tag.toLowerCase();
                const isRenaming = renamingTag === tag;

                return (
                  <div
                    key={tag}
                    className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 transition-colors ${
                      isSelected
                        ? 'border-[var(--accent)] bg-[var(--bg-active)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    {isRenaming ? (
                      <div className="flex-1 flex items-center gap-1 min-w-0">
                        <input
                          type="text"
                          autoFocus
                          maxLength={MAX_TAG_LENGTH}
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename(tag);
                            if (e.key === 'Escape') setRenamingTag(null);
                          }}
                          className="flex-1 min-w-0 rounded border border-[var(--accent)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-xs text-[var(--text-primary)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => commitRename(tag)}
                          aria-label={`Save rename for ${tag}`}
                          className="p-1 text-[var(--accent)] hover:opacity-80"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSelectedTag(tag)}
                        className="flex-1 min-w-0 text-left flex items-center justify-between gap-2"
                      >
                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                          {tag}
                        </span>
                        <span className="text-[10px] font-mono-tabular text-[var(--text-muted)] shrink-0">
                          {count}
                        </span>
                      </button>
                    )}

                    {!isRenaming && (
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingTag(tag);
                            setRenameDraft(tag);
                          }}
                          aria-label={`Rename tag ${tag}`}
                          className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteTag(tag)}
                          aria-label={`Delete tag ${tag}`}
                          className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)]"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Right: Assign selected tag to characters */}
          <div className="flex flex-col min-h-0 overflow-y-auto p-3 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5 px-1">
              <div className="text-[11px] font-medium text-[var(--text-muted)] truncate">
                {effectiveSelected
                  ? `Assign "${effectiveSelected}"`
                  : 'Select or create a tag'}
              </div>
              {effectiveSelected && characters.length > 0 && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    data-testid="tags-select-all"
                    onClick={handleSelectAllForTag}
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)]/60 hover:text-[var(--text-primary)]"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    data-testid="tags-unselect-all"
                    onClick={handleUnselectAllForTag}
                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)]/60 hover:text-[var(--text-primary)]"
                  >
                    Unselect All
                  </button>
                </div>
              )}
            </div>

            {!effectiveSelected ? (
              <p className="text-xs text-[var(--text-muted)] px-1 py-4">
                Pick a tag on the left to toggle it across your character library.
              </p>
            ) : characters.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] px-1 py-4">
                No characters created yet.
              </p>
            ) : (
              characters.map((char) => {
                const hasTag = char.tags.some(
                  (ct) => ct.toLowerCase() === effectiveSelected.toLowerCase()
                );
                const title = getCharacterDisplayTitle(char);
                return (
                  <label
                    key={char.id}
                    className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      hasTag
                        ? 'border-[var(--accent)]/60 bg-[var(--bg-active)]/70'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                        {title}
                      </div>
                      {char.tags.length > 0 && (
                        <div className="text-[10px] text-[var(--text-muted)] truncate">
                          {char.tags.join(', ')}
                        </div>
                      )}
                    </div>
                    <SegmentedToggle
                      ariaLabel={`Toggle tag ${effectiveSelected} on ${char.name}`}
                      checked={hasTag}
                      onChange={() => onToggleTagOnCharacter(char.id, effectiveSelected)}
                    />
                  </label>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
