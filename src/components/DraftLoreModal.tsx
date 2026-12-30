import React, { useState } from 'react';
import { BookOpen, Sparkles, X } from 'lucide-react';
import type { CharacterBook, LoreEntry } from '../types/sable';

interface DraftLoreModalProps {
  sourceText: string;
  characterName: string;
  standaloneBooks: CharacterBook[];
  onAiDraft?: (text: string) => Promise<{ name: string; keys: string[]; content: string }>;
  onSave: (target: { kind: 'character' | 'book'; bookId?: string }, entry: LoreEntry) => void;
  onClose: () => void;
}

export const DraftLoreModal: React.FC<DraftLoreModalProps> = ({
  sourceText,
  characterName,
  standaloneBooks,
  onAiDraft,
  onSave,
  onClose,
}) => {
  const loreBooks = standaloneBooks.filter((b) => b.format !== 'script');
  const [targetValue, setTargetValue] = useState<string>('character');
  const [name, setName] = useState('');
  const [keysInput, setKeysInput] = useState('');
  const [content, setContent] = useState(sourceText.trim().slice(0, 800));
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState('');

  const handleAiExtract = async () => {
    if (!onAiDraft) return;
    setDrafting(true);
    setError('');
    try {
      const res = await onAiDraft(content || sourceText);
      if (res.name) setName(res.name);
      if (res.keys.length > 0) setKeysInput(res.keys.join(', '));
      if (res.content) setContent(res.content);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auto-draft failed.');
    } finally {
      setDrafting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanKeys = keysInput
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    if (!content.trim()) {
      setError('Lore entry content cannot be empty.');
      return;
    }
    if (cleanKeys.length === 0) {
      setError('Add at least one trigger keyword.');
      return;
    }
    const entry: LoreEntry = {
      id: `lore-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim() || cleanKeys[0],
      comment: 'Drafted from chat message',
      keys: cleanKeys,
      secondary_keys: [],
      content: content.trim(),
      enabled: true,
      is_constant: false,
      insertion_order: 100,
      case_sensitive: false,
      match_whole_words: false,
      use_regex: false,
      selective_logic: 0,
      probability: 100,
      depth: 4,
      sticky: 0,
      cooldown: 0,
      delay: 0,
      position: 'after_char',
      extensions: {},
    };
    if (targetValue === 'character') {
      onSave({ kind: 'character' }, entry);
    } else {
      onSave({ kind: 'book', bookId: targetValue }, entry);
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Draft lorebook entry"
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="stable-modal-panel w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 shadow-2xl space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <BookOpen className="w-4 h-4 text-[var(--accent)]" />
            Add to Lorebook
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5">
          <div>
            <label className="block text-[11px] text-[var(--text-muted)] mb-1">Target Book</label>
            <select
              value={targetValue}
              onChange={(e) => setTargetValue(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="character">{characterName}&apos;s Character Book</option>
              {loreBooks.map((b) => (
                <option key={b.id} value={b.id || ''}>
                  {b.name || 'Lorebook'}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="block text-[11px] text-[var(--text-muted)] mb-1">Entry Title</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Tavern Keeper"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </div>
            {onAiDraft && (
              <button
                type="button"
                onClick={handleAiExtract}
                disabled={drafting}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                {drafting ? 'Drafting...' : 'Auto-fill'}
              </button>
            )}
          </div>

          <div>
            <label className="block text-[11px] text-[var(--text-muted)] mb-1">
              Trigger Keywords (comma-separated)
            </label>
            <input
              value={keysInput}
              onChange={(e) => setKeysInput(e.target.value)}
              placeholder="key one, key two"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            />
          </div>

          <div>
            <label className="block text-[11px] text-[var(--text-muted)] mb-1">Content</label>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={4}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] resize-y"
            />
          </div>
        </div>

        {error && <p className="text-[11px] text-rose-400">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-white hover:opacity-90"
          >
            Save Entry
          </button>
        </div>
      </form>
    </div>
  );
};
