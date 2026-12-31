import React, { Suspense, lazy, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  Eye,
  EyeOff,
  Globe,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AssembledPrompt,
  CharacterBook,
  CharacterCard,
  GlobalLoreSettings,
  LoreEntry,
  LoreInsertionStrategy,
  LorePosition,
  LoreSelectiveLogic,
  UserPersona,
} from '../types/sable';
import {
  exportAsCompactJson,
  exportAsLoreScript,
  exportAsIndexedWorldbookJson,
  exportLoreBundleJson,
  importLorebookFromText,
  scanLorebooks,
  tryImportLoreBundleFromText,
} from '../core/lorebook';
import { isStblFilename } from '../core/coreUtils';
import { estimateTokensCalibrated as estimateTokens } from '../core/tokenEstimator';
import {
  LORE_SCRIPT_TEMPLATES,
  runLoreScript,
  type LoreScriptResult,
} from '../core/loreScript';
import { deferredDownload } from '../core/media';
import { BetaLabel } from './BetaLabel';
import { SegmentedControl, SegmentedToggle } from './SegmentedToggle';

const ScriptsHelperModal = lazy(() =>
  import('./ScriptsHelperModal').then((m) => ({ default: m.ScriptsHelperModal }))
);

interface LorebookViewProps {
  characters: CharacterCard[];
  standaloneBooks: CharacterBook[];
  activeGlobalBookIds: string[];
  globalLoreSettings: GlobalLoreSettings;
  assembledPrompt: AssembledPrompt;
  personas?: UserPersona[];
  onUpdateCharacter: (updated: CharacterCard) => void;
  onUpdateGlobalLoreSettings: (next: GlobalLoreSettings) => void;
  onToggleGlobalBookId: (bookId: string) => void;
  onCreateStandaloneBook: (
    name?: string,
    options?: {
      format?: 'lorebook' | 'script';
      scriptCode?: string;
      description?: string;
    }
  ) => string;
  onImportStandaloneBook: (book: CharacterBook) => string;
  onImportStandaloneBooks?: (books: CharacterBook[]) => number;
  onUpdateStandaloneBook: (bookId: string, updated: CharacterBook) => void;
  onDeleteStandaloneBook: (bookId: string) => void;
  onDeleteAllLorebooks: () => void;
  onNotify?: (msg: string) => void;
  isOutrider?: boolean;
}

type BookOption = {
  key: string;
  id: string;
  label: string;
  subtitle: string;
  kind: 'character' | 'standalone';
  isScript: boolean;
  book: CharacterBook;
  character?: CharacterCard;
};

const SELECTIVE_LOGIC_LABELS: Record<LoreSelectiveLogic, string> = {
  0: 'AND ANY',
  1: 'NOT ALL',
  2: 'NOT ANY',
  3: 'AND ALL',
};

const POSITION_LABELS: Record<LorePosition, string> = {
  before_char: 'Before Char',
  after_char: 'After Char',
  before_example: 'Before Examples',
  after_example: 'After Examples',
  at_depth: '@ Depth',
};

const bookTokenCache = new WeakMap<CharacterBook, number>();

function bookTokenTotal(book: CharacterBook): number {
  const cached = bookTokenCache.get(book);
  if (cached !== undefined) return cached;
  const total =
    book.format === 'script'
      ? estimateTokens(book.scriptCode ?? '')
      : book.entries
          .filter((e) => e.enabled)
          .reduce((sum, e) => sum + estimateTokens(e.content), 0);
  bookTokenCache.set(book, total);
  return total;
}

export const LorebookView: React.FC<LorebookViewProps> = ({
  characters,
  standaloneBooks,
  activeGlobalBookIds,
  globalLoreSettings,
  assembledPrompt,
  personas = [],
  onUpdateCharacter,
  onUpdateGlobalLoreSettings,
  onToggleGlobalBookId,
  onCreateStandaloneBook,
  onImportStandaloneBook,
  onImportStandaloneBooks,
  onUpdateStandaloneBook,
  onDeleteStandaloneBook,
  onDeleteAllLorebooks,
  onNotify,
  isOutrider = false,
}) => {
  const [selectedBookKey, setSelectedBookKey] = useState<string | null>(null);
  const [libraryTab, setLibraryTab] = useState<'lorebooks' | 'scripts'>('lorebooks');
  const [librarySearch, setLibrarySearch] = useState('');
  const [expandedEntryId, setExpandedEntryId] = useState<string | null>(null);
  const [mobileAtlasStep, setMobileAtlasStep] = useState<'library' | 'index' | 'editor'>('library');
  const [advancedOpenId, setAdvancedOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [showGlobalSettings, setShowGlobalSettings] = useState(false);
  const [showBookSettings, setShowBookSettings] = useState(false);
  const [exportModalBook, setExportModalBook] = useState<CharacterBook | null>(null);
  const [exportAllModalOpen, setExportAllModalOpen] = useState(false);
  const [exportAllScope, setExportAllScope] = useState<'all' | 'lorebooks' | 'scripts'>('all');
  const [deleteConfirm, setDeleteConfirm] = useState<
    null | { mode: 'one'; id: string; name: string } | { mode: 'char'; char: CharacterCard; name: string } | { mode: 'all' }
  >(null);

  // Live Lorebook Trigger Simulator
  const [showTester, setShowTester] = useState(false);
  const [testInput, setTestInput] = useState(
    'The spires shake as someone draws a cinder-steel blade.'
  );

  // Live Script Runner
  const [scriptTestMsg, setScriptTestMsg] = useState(
    'A bronze bell rings faintly from the lower stairs.'
  );
  const [scriptTestCount, setScriptTestCount] = useState(4);
  const [scriptTestResult, setScriptTestResult] = useState<LoreScriptResult | null>(null);
  const [scriptsHelperOpen, setScriptsHelperOpen] = useState(false);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const notify = (msg: string) => onNotify?.(msg);

  const allBooks: BookOption[] = useMemo(
    () => [
      ...standaloneBooks.map((b, idx) => {
        const id = b.id ?? `book-${idx}`;
        const isScript = b.format === 'script';
        return {
          key: `book:${id}`,
          id,
          label: b.name?.trim() || (isScript ? `Script ${idx + 1}` : `Lorebook ${idx + 1}`),
          subtitle: isScript ? 'Script' : 'Lorebook',
          kind: 'standalone' as const,
          isScript,
          book: b,
        };
      }),
      ...characters
        .filter((c) => c.character_book.entries.length > 0)
        .map((c) => ({
          key: `char:${c.id}`,
          id: `char:${c.id}`,
          label: c.character_book.name?.trim() || `${c.name} Lore`,
          subtitle: `Integrated with ${c.name}`,
          kind: 'character' as const,
          isScript: false,
          book: c.character_book,
          character: c,
        })),
    ],
    [standaloneBooks, characters]
  );

  // Standalone books default revealed (revealed !== false); integrated character books default hidden (revealed === true).
  const isRevealed = (opt: BookOption): boolean =>
    opt.kind === 'standalone' ? opt.book.revealed !== false : opt.book.revealed === true;

  const { globalToggleableBooks, lorebookLibrary, scriptLibrary, integratedLibrary } = useMemo(() => {
    return {
      globalToggleableBooks: allBooks.filter(isRevealed),
      lorebookLibrary: allBooks.filter(
        (b) => b.kind === 'standalone' && !b.isScript && b.book.revealed !== false
      ),
      scriptLibrary: allBooks.filter(
        (b) => b.kind === 'standalone' && b.isScript && b.book.revealed !== false
      ),
      integratedLibrary: allBooks.filter(
        (b) => b.kind === 'character' || (b.kind === 'standalone' && b.book.revealed === false)
      ),
    };
  }, [allBooks]);

  const activeGlobalCount = useMemo(
    () => globalToggleableBooks.filter((b) => activeGlobalBookIds.includes(b.id)).length,
    [globalToggleableBooks, activeGlobalBookIds]
  );

  const selectedOption = selectedBookKey
    ? allBooks.find((opt) => opt.key === selectedBookKey) ?? null
    : null;
  const activeBook = selectedOption?.book ?? null;

  const updateActiveBook = (nextBook: CharacterBook) => {
    if (!selectedOption) return;
    if (selectedOption.kind === 'character' && selectedOption.character) {
      onUpdateCharacter({
        ...selectedOption.character,
        character_book: nextBook,
        updatedAt: Date.now(),
      });
    } else if (selectedOption.kind === 'standalone' && selectedOption.book.id) {
      onUpdateStandaloneBook(selectedOption.book.id, nextBook);
    }
  };

  const downloadFile = (
    filename: string,
    contents: string,
    mime = 'application/json;charset=utf-8'
  ) => {
    deferredDownload(filename, contents, mime);
    notify(`Exported ${filename}`);
  };

  const handleExport = (targetBook: CharacterBook, mode: 'worldbook' | 'compact' | 'js' | 'stbl') => {
    const slug =
      (targetBook.name ?? 'lorebook')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'lorebook';
    setExportModalBook(null);
    if (mode === 'stbl') {
      void import('../core/lorebookStbl')
        .then(({ encodeLorebookStbl }) => encodeLorebookStbl(targetBook, 'balanced'))
        .then((bytes) => {
          deferredDownload(`${slug}.stbl`, new Uint8Array(bytes), 'application/octet-stream');
          notify(`Exported ${slug}.stbl`);
        })
        .catch(() => {
          notify('Failed to export .stbl bundle.');
        });
      return;
    }
    if (mode === 'worldbook') {
      downloadFile(
        `${slug}-worldbook.json`,
        JSON.stringify(exportAsIndexedWorldbookJson(targetBook), null, 2)
      );
    } else if (mode === 'compact') {
      downloadFile(
        `${slug}-compact-lorebook.json`,
        JSON.stringify(exportAsCompactJson(targetBook), null, 2)
      );
    } else {
      downloadFile(
        `${slug}.js`,
        exportAsLoreScript(targetBook),
        'text/javascript;charset=utf-8'
      );
    }
  };

  const handleExportAll = (format: 'json' | 'stbl', scope: 'all' | 'lorebooks' | 'scripts') => {
    const scopeBooks = standaloneBooks.filter((b) => {
      const isScript = b.format === 'script';
      if (scope === 'lorebooks') return !isScript;
      if (scope === 'scripts') return isScript;
      return true;
    });
    if (scopeBooks.length === 0) {
      notify('No items match that export selection.');
      return;
    }
    const suffix =
      scope === 'all' ? 'all-lorebooks-and-scripts' : scope === 'scripts' ? 'scripts' : 'lorebooks';
    setExportAllModalOpen(false);
    if (format === 'stbl') {
      void import('../core/lorebookStbl')
        .then(({ encodeLoreBundleStbl }) => encodeLoreBundleStbl(scopeBooks, scope, 'balanced'))
        .then((bytes) => {
          deferredDownload(`stable-${suffix}.stbl`, new Uint8Array(bytes), 'application/octet-stream');
          notify(`Exported ${scopeBooks.length} item${scopeBooks.length === 1 ? '' : 's'} to stable-${suffix}.stbl`);
        })
        .catch(() => notify('Failed to export .stbl pack.'));
      return;
    }
    const bundle = exportLoreBundleJson(scopeBooks, scope);
    downloadFile(`stable-${suffix}.json`, JSON.stringify(bundle, null, 2));
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (isStblFilename(file.name)) {
        const { decodeLoreStblAny } = await import('../core/lorebookStbl');
        const decoded = await decodeLoreStblAny(
          new Uint8Array(await file.arrayBuffer()),
          file.name.replace(/\.stbl$/i, '')
        );
        if (decoded.kind === 'bundle') {
          const count = onImportStandaloneBooks
            ? onImportStandaloneBooks(decoded.books)
            : decoded.books.reduce((n, b) => {
                onImportStandaloneBook({ ...b, enabled: false, useGlobalSettings: true, revealed: true });
                return n + 1;
              }, 0);
          notify(`Imported ${count} item${count === 1 ? '' : 's'} from .stbl pack (globally off)`);
          return;
        }
        const newId = onImportStandaloneBook({
          ...decoded.result.book,
          enabled: false,
          useGlobalSettings: true,
          revealed: true,
        });
        setSelectedBookKey(`book:${newId}`);
        setExpandedEntryId(null);
        setScriptTestResult(null);
        notify(`Imported ${decoded.result.book.name} (globally off)`);
        return;
      }

      const rawText = await file.text();
      const bundleBooks = tryImportLoreBundleFromText(rawText);
      if (bundleBooks) {
        const count = onImportStandaloneBooks
          ? onImportStandaloneBooks(bundleBooks)
          : bundleBooks.reduce((n, b) => {
              onImportStandaloneBook({ ...b, enabled: false, useGlobalSettings: true, revealed: true });
              return n + 1;
            }, 0);
        notify(`Imported ${count} item${count === 1 ? '' : 's'} from bundle (globally off)`);
        return;
      }

      const { book, detectedFormat } = importLorebookFromText(rawText, file.name);
      const newId = onImportStandaloneBook({
        ...book,
        enabled: false,
        useGlobalSettings: true,
        revealed: true,
      });
      setSelectedBookKey(`book:${newId}`);
      setExpandedEntryId(null);
      setScriptTestResult(null);
      const labelMap = {
        indexed_worldbook: 'Classic Worldbook JSON',
        compact_lorebook: 'Compact Lorebook',
        lore_script: 'Script',
        stable: 'Lorebook',
      };
      notify(`Imported ${book.name} (${labelMap[detectedFormat]}, globally off)`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to import lorebook or script.');
    }
  };

  const handleNewBook = () => {
    const id = onCreateStandaloneBook(undefined, { format: 'lorebook' });
    setSelectedBookKey(`book:${id}`);
    setExpandedEntryId(null);
    setShowBookSettings(false);
  };

  const handleNewScript = () => {
    const starter = LORE_SCRIPT_TEMPLATES[0];
    const id = onCreateStandaloneBook(`Script ${scriptLibrary.length + 1}`, {
      format: 'script',
      scriptCode: starter.code,
      description: starter.description,
    });
    setSelectedBookKey(`book:${id}`);
    setScriptTestResult(null);
  };

  const handleAddEntry = () => {
    if (!activeBook) return;
    const newEntry: LoreEntry = {
      id: `lore-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: 'New Entry',
      comment: '',
      keys: ['keyword'],
      secondary_keys: [],
      content: '',
      enabled: true,
      is_constant: false,
      insertion_order: (activeBook.entries.length + 1) * 10,
      case_sensitive: false,
      position: 'before_char',
      depth: 4,
      selective_logic: 0,
      use_regex: false,
      match_whole_words: false,
      probability: 100,
      sticky: 0,
      cooldown: 0,
      delay: 0,
      exclude_recursion: false,
      prevent_recursion: false,
      extensions: {},
    };
    updateActiveBook({ ...activeBook, entries: [newEntry, ...activeBook.entries] });
    setExpandedEntryId(newEntry.id);
  };

  const patchEntry = (entryId: string, patch: Partial<LoreEntry>) => {
    if (!activeBook) return;
    updateActiveBook({
      ...activeBook,
      entries: activeBook.entries.map((item) =>
        item.id === entryId ? { ...item, ...patch } : item
      ),
    });
  };

  const effectiveBudget =
    activeBook?.useGlobalSettings === false
      ? activeBook.token_budget
      : globalLoreSettings.tokenBudget;

  const simulatorResult = useMemo(() => {
    if (!activeBook || activeBook.format === 'script' || !showTester) return null;
    return scanLorebooks({
      characterBook: activeBook,
      globalSettings: globalLoreSettings,
      recentMessages: [testInput],
      macroContext: {
        user: 'User',
        char: 'Character',
        pronouns: { sub: 'they', obj: 'them', poss: 'their', poss_p: 'theirs', ref: 'themself' },
      },
      evaluateProbability: true,
    });
  }, [activeBook, globalLoreSettings, showTester, testInput]);

  const filteredEntries = useMemo(() => {
    if (!activeBook) return [];
    const q = query.trim().toLowerCase();
    if (!q) return activeBook.entries;
    return activeBook.entries.filter(
      (entry) =>
        (entry.name ?? '').toLowerCase().includes(q) ||
        (entry.comment ?? '').toLowerCase().includes(q) ||
        entry.keys.some((k) => k.toLowerCase().includes(q)) ||
        entry.secondary_keys.some((k) => k.toLowerCase().includes(q)) ||
        entry.content.toLowerCase().includes(q)
    );
  }, [activeBook, query]);

  const renderActivationOverrideCard = (book: CharacterBook) => {
    const usesGlobal = book.useGlobalSettings !== false;
    return (
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              Use Global Activation Settings
            </div>
            <div className="text-[10px] text-[var(--text-muted)]">
              {usesGlobal
                ? `Inheriting global (${globalLoreSettings.insertionStrategy.replace('_', ' ')}, depth ${globalLoreSettings.scanDepth}, ${globalLoreSettings.tokenBudget} tok).`
                : 'Overriding global settings for this item.'}
            </div>
          </div>
          <SegmentedToggle
            checked={usesGlobal}
            onChange={(nextUseGlobal) => {
              updateActiveBook({
                ...book,
                useGlobalSettings: nextUseGlobal,
                insertionStrategy: book.insertionStrategy ?? globalLoreSettings.insertionStrategy,
                maxRecursionSteps: book.maxRecursionSteps ?? globalLoreSettings.maxRecursionSteps,
                scan_depth: book.scan_depth || globalLoreSettings.scanDepth,
                token_budget: book.token_budget || globalLoreSettings.tokenBudget,
                recursive_scanning:
                  typeof book.recursive_scanning === 'boolean'
                    ? book.recursive_scanning
                    : globalLoreSettings.recursiveScanning,
              });
            }}
            ariaLabel="Use Global Activation Settings"
          />
        </div>

        <div
          className={`grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-2 border-t border-[var(--border-subtle)] transition-opacity ${
            usesGlobal ? 'opacity-45' : ''
          }`}
        >
          <div className="sm:col-span-2">
            <label className="block text-[10px] text-[var(--text-muted)] mb-1">
              Insertion Strategy
            </label>
            <select
              disabled={usesGlobal}
              value={
                usesGlobal
                  ? globalLoreSettings.insertionStrategy
                  : (book.insertionStrategy ?? globalLoreSettings.insertionStrategy)
              }
              onChange={(e) =>
                updateActiveBook({
                  ...book,
                  insertionStrategy: e.target.value as LoreInsertionStrategy,
                })
              }
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] disabled:cursor-not-allowed"
            >
              <option value="sorted_evenly">Sorted Evenly (by order)</option>
              <option value="char_first">Character Lore First</option>
              <option value="global_first">Global Lore First</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-[var(--text-muted)] mb-1">
              Scan Depth
            </label>
            <input
              type="number"
              disabled={usesGlobal}
              min={1}
              max={100}
              value={usesGlobal ? globalLoreSettings.scanDepth : book.scan_depth}
              onChange={(e) =>
                updateActiveBook({
                  ...book,
                  scan_depth: Math.max(1, Number(e.target.value) || 1),
                })
              }
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular text-[var(--text-primary)] disabled:cursor-not-allowed"
            />
          </div>
          <div>
            <label className="block text-[10px] text-[var(--text-muted)] mb-1">
              Token Budget
            </label>
            <input
              type="number"
              disabled={usesGlobal}
              min={50}
              max={16000}
              step={50}
              value={usesGlobal ? globalLoreSettings.tokenBudget : book.token_budget}
              onChange={(e) =>
                updateActiveBook({
                  ...book,
                  token_budget: Math.max(50, Number(e.target.value) || 50),
                })
              }
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular text-[var(--text-primary)] disabled:cursor-not-allowed"
            />
          </div>
        </div>

        <div
          className={`flex flex-wrap items-center justify-between gap-2 ${
            usesGlobal ? 'opacity-45' : ''
          }`}
        >
          <label
            className={`inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] ${
              usesGlobal ? 'cursor-not-allowed' : 'cursor-pointer'
            }`}
          >
            <SegmentedToggle
              disabled={usesGlobal}
              checked={
                usesGlobal ? globalLoreSettings.recursiveScanning : book.recursive_scanning
              }
              onChange={(checked) =>
                updateActiveBook({ ...book, recursive_scanning: checked })
              }
              ariaLabel="Recursive scanning"
            />
            Recursive scanning
          </label>
          <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
            <label>Max steps:</label>
            <input
              type="number"
              disabled={usesGlobal}
              min={1}
              max={10}
              value={
                usesGlobal
                  ? globalLoreSettings.maxRecursionSteps
                  : (book.maxRecursionSteps ?? globalLoreSettings.maxRecursionSteps)
              }
              onChange={(e) =>
                updateActiveBook({
                  ...book,
                  maxRecursionSteps: Math.max(1, Math.min(10, Number(e.target.value) || 1)),
                })
              }
              className="w-14 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-0.5 text-xs font-mono-tabular text-[var(--text-primary)] disabled:cursor-not-allowed"
            />
          </div>
        </div>
      </div>
    );
  };

  if (isOutrider) {
    const activeOpt = selectedOption ?? allBooks[0] ?? null;
    const effectiveBook = activeOpt?.book ?? null;
    const isScriptActive = Boolean(activeOpt?.isScript);
    const activeKey = activeOpt?.key ?? null;

    const updateAtlasBook = (nextBook: CharacterBook) => {
      if (!activeOpt) return;
      if (activeOpt.kind === 'character' && activeOpt.character) {
        onUpdateCharacter({
          ...activeOpt.character,
          character_book: nextBook,
          updatedAt: Date.now(),
        });
      } else if (activeOpt.kind === 'standalone' && activeOpt.book.id) {
        onUpdateStandaloneBook(activeOpt.book.id, nextBook);
      }
    };

    const atlasFilteredEntries = (() => {
      if (!effectiveBook || isScriptActive) return [];
      const q = query.trim().toLowerCase();
      if (!q) return effectiveBook.entries;
      return effectiveBook.entries.filter(
        (entry) =>
          (entry.name ?? '').toLowerCase().includes(q) ||
          (entry.comment ?? '').toLowerCase().includes(q) ||
          entry.keys.some((k) => k.toLowerCase().includes(q)) ||
          entry.secondary_keys.some((k) => k.toLowerCase().includes(q)) ||
          entry.content.toLowerCase().includes(q)
      );
    })();

    const selectedEntry =
      !isScriptActive && effectiveBook
        ? effectiveBook.entries.find((e) => e.id === expandedEntryId) ??
          atlasFilteredEntries[0] ??
          effectiveBook.entries[0] ??
          null
        : null;

    const patchAtlasEntry = (entryId: string, patch: Partial<LoreEntry>) => {
      if (!effectiveBook) return;
      updateAtlasBook({
        ...effectiveBook,
        entries: effectiveBook.entries.map((item) =>
          item.id === entryId ? { ...item, ...patch } : item
        ),
      });
    };

    const handleAtlasAddEntry = () => {
      if (!effectiveBook) return;
      const newEntry: LoreEntry = {
        id: `lore-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: 'New Entry',
        comment: '',
        keys: ['keyword'],
        secondary_keys: [],
        content: '',
        enabled: true,
        is_constant: false,
        insertion_order: (effectiveBook.entries.length + 1) * 10,
        case_sensitive: false,
        position: 'before_char',
        depth: 4,
        selective_logic: 0,
        use_regex: false,
        match_whole_words: false,
        probability: 100,
        sticky: 0,
        cooldown: 0,
        delay: 0,
        exclude_recursion: false,
        prevent_recursion: false,
        extensions: {},
      };
      updateAtlasBook({ ...effectiveBook, entries: [newEntry, ...effectiveBook.entries] });
      setExpandedEntryId(newEntry.id);
      setMobileAtlasStep('editor');
    };

    const libQ = librarySearch.trim().toLowerCase();
    const filterLib = (list: BookOption[]) =>
      libQ ? list.filter((b) => b.label.toLowerCase().includes(libQ)) : list;

    const renderBookRow = (opt: BookOption) => {
      const isSelected = activeKey === opt.key;
      const isGloballyActive = opt.kind === 'standalone' && activeGlobalBookIds.includes(opt.id);
      const countLabel = opt.isScript ? 'JS' : `${opt.book.entries.length}`;
      return (
        <div
          key={opt.key}
          className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 border transition-colors ${
            isSelected
              ? 'bg-[var(--bg-active)] border-[var(--accent)]/60 text-[var(--text-primary)]'
              : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setSelectedBookKey(opt.key);
              setExpandedEntryId(null);
              setScriptTestResult(null);
              setMobileAtlasStep(opt.isScript ? 'editor' : 'index');
            }}
            className="flex-1 min-w-0 text-left flex items-center gap-2"
          >
            {opt.isScript ? (
              <Code2 className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            ) : (
              <BookOpen className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            )}
            <span className="text-xs font-medium truncate">{opt.label}</span>
          </button>
          <span className="text-[10px] font-mono tabular-nums text-[var(--text-muted)] shrink-0">
            {countLabel}
          </span>
          {opt.kind === 'standalone' && (
            <button
              type="button"
              aria-pressed={isGloballyActive}
              aria-label={`Toggle ${opt.label} globally`}
              title={isGloballyActive ? 'Global ON' : 'Global OFF'}
              onClick={() => onToggleGlobalBookId(opt.id)}
              className={`h-4 w-7 rounded-full transition-colors relative shrink-0 ${
                isGloballyActive ? 'bg-[var(--accent)]' : 'bg-[var(--bg-input)] border border-[var(--border-strong)]'
              }`}
            >
              <span
                className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-transform ${
                  isGloballyActive ? 'left-3.5' : 'left-0.5'
                }`}
              />
            </button>
          )}
        </div>
      );
    };

    return (
      <div className="stable-view stable-view-lorebooks flex-1 min-h-0 flex flex-row overflow-hidden bg-[var(--bg-app)]">
        <input
          ref={importInputRef}
          type="file"
          accept=".stbl,.json,.js,.txt,application/json,text/javascript"
          onChange={handleImportFile}
          className="hidden"
        />

        {/* Column 1: Library Tree */}
        <aside
          data-outrider-pane="lore-library"
          aria-label="Lorebook library tree"
          className={`${
            mobileAtlasStep === 'library' ? 'flex' : 'hidden'
          } lg:flex flex-col w-full lg:w-[256px] shrink-0 h-full border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 min-h-0`}
        >
          <div className="p-3 border-b border-[var(--border-subtle)] space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <h1 className="font-display text-base font-semibold text-[var(--text-primary)] tracking-tight">
                World Atlas
              </h1>
              <span className="text-[10px] font-mono tabular-nums text-[var(--text-muted)]">
                {activeGlobalCount} on
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  handleNewBook();
                  setMobileAtlasStep('index');
                }}
                className="h-7 rounded-md bg-[var(--accent)] text-[11px] font-semibold text-[var(--accent-fg)] inline-flex items-center justify-center gap-1"
              >
                <Plus className="w-3 h-3" />
                Book
              </button>
              <button
                type="button"
                data-testid="new-script-btn"
                onClick={() => {
                  handleNewScript();
                  setMobileAtlasStep('editor');
                }}
                className="h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] font-medium text-[var(--text-primary)] inline-flex items-center justify-center gap-1"
              >
                <Code2 className="w-3 h-3 text-[var(--accent)]" />
                Script
              </button>
              <button
                type="button"
                data-testid="lore-import-btn"
                onClick={() => importInputRef.current?.click()}
                className="h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center gap-1"
              >
                <Upload className="w-3 h-3" />
                Import
              </button>
              <button
                type="button"
                onClick={() => setExportAllModalOpen(true)}
                disabled={standaloneBooks.length === 0}
                className="h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 inline-flex items-center justify-center gap-1"
              >
                <Download className="w-3 h-3" />
                Export
              </button>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={librarySearch}
                onChange={(e) => setLibrarySearch(e.target.value)}
                placeholder="Filter library..."
                className="w-full h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-8 pr-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-3">
            {/* Compact Global Budgets */}
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 space-y-2 text-[11px]">
              <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Global Activation
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-0.5">
                  <span className="text-[10px] text-[var(--text-muted)]">Scan depth</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={globalLoreSettings.scanDepth}
                    onChange={(e) =>
                      onUpdateGlobalLoreSettings({
                        ...globalLoreSettings,
                        scanDepth: Math.max(1, Math.min(50, Number(e.target.value) || 1)),
                      })
                    }
                    className="w-full h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs font-mono tabular-nums text-[var(--text-primary)]"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px] text-[var(--text-muted)]">Token budget</span>
                  <input
                    type="number"
                    min={64}
                    max={16000}
                    value={globalLoreSettings.tokenBudget}
                    onChange={(e) =>
                      onUpdateGlobalLoreSettings({
                        ...globalLoreSettings,
                        tokenBudget: Math.max(64, Math.min(16000, Number(e.target.value) || 512)),
                      })
                    }
                    className="w-full h-7 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs font-mono tabular-nums text-[var(--text-primary)]"
                  />
                </label>
              </div>
            </div>

            {filterLib(lorebookLibrary).length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                  Lorebooks ({lorebookLibrary.length})
                </div>
                {filterLib(lorebookLibrary).map(renderBookRow)}
              </div>
            )}

            {filterLib(scriptLibrary).length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                  Scripts ({scriptLibrary.length})
                </div>
                {filterLib(scriptLibrary).map(renderBookRow)}
              </div>
            )}

            {filterLib(integratedLibrary).length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                  Character Books ({integratedLibrary.length})
                </div>
                {filterLib(integratedLibrary).map(renderBookRow)}
              </div>
            )}

            {allBooks.length === 0 && (
              <p className="px-2 py-6 text-center text-xs text-[var(--text-muted)]">
                No lorebooks yet. Create a book or import JSON/.stbl.
              </p>
            )}
          </div>
        </aside>

        {/* Column 2: Entry Index */}
        <section
          data-outrider-pane="lore-index"
          aria-label="Lorebook entry index"
          className={`${
            mobileAtlasStep === 'index' ? 'flex' : 'hidden'
          } lg:flex flex-col w-full lg:w-[272px] shrink-0 h-full border-r border-[var(--border-subtle)] bg-[var(--bg-app)] min-h-0`}
        >
          <div className="p-3 border-b border-[var(--border-subtle)] space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setMobileAtlasStep('library')}
                className="lg:hidden px-2 py-1 rounded border border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]"
              >
                Books
              </button>
              <span className="text-xs font-semibold text-[var(--text-primary)] truncate flex-1">
                {activeOpt ? activeOpt.label : 'Entries'}
              </span>
              {activeOpt && !isScriptActive && (
                <button
                  type="button"
                  onClick={handleAtlasAddEntry}
                  className="h-7 px-2 rounded-md bg-[var(--bg-active)] border border-[var(--accent)]/50 text-[11px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1 shrink-0"
                >
                  <Plus className="w-3 h-3 text-[var(--accent)]" />
                  Entry
                </button>
              )}
            </div>
            {activeOpt && !isScriptActive && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  aria-label="Filter entries by keyword"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter entries or keys..."
                  className="w-full h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-8 pr-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]/60">
            {!activeOpt ? (
              <p className="p-4 text-xs text-[var(--text-muted)]">Select a lorebook from the left tree.</p>
            ) : isScriptActive ? (
              <div className="p-4 space-y-2 text-xs text-[var(--text-muted)]">
                <p>Editing dynamic LoreScript.</p>
                <button
                  type="button"
                  onClick={() => setMobileAtlasStep('editor')}
                  className="lg:hidden px-3 py-1.5 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] font-semibold"
                >
                  Open Script Editor
                </button>
              </div>
            ) : atlasFilteredEntries.length > 0 ? (
              atlasFilteredEntries.map((entry) => {
                const isSelected = selectedEntry?.id === entry.id;
                const displayTitle = entry.name?.trim() || entry.keys[0] || 'Untitled entry';
                return (
                  <button
                    key={entry.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setExpandedEntryId(entry.id);
                      setMobileAtlasStep('editor');
                    }}
                    className={`w-full text-left px-3 py-2.5 transition-colors space-y-0.5 ${
                      isSelected ? 'bg-[var(--bg-active)]' : 'hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-medium truncate ${
                          entry.enabled ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)] line-through'
                        }`}
                      >
                        {displayTitle}
                      </span>
                      <span className="text-[10px] font-mono tabular-nums text-[var(--text-muted)] shrink-0">
                        {entry.is_constant ? 'const' : `#${entry.insertion_order}`}
                      </span>
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] truncate">
                      {entry.keys.join(', ') || 'No trigger keys'}
                    </div>
                  </button>
                );
              })
            ) : (
              <p className="p-4 text-xs text-[var(--text-muted)]">No matching entries.</p>
            )}
          </div>
        </section>

        {/* Column 3: Live Entry / Script Editor */}
        <section
          data-outrider-pane="lore-editor"
          aria-label="Lorebook entry editor"
          className={`${
            mobileAtlasStep === 'editor' ? 'flex' : 'hidden'
          } lg:flex flex-1 min-w-0 flex-col h-full bg-[var(--bg-app)] min-h-0`}
        >
          {!activeOpt || !effectiveBook ? (
            <div className="flex-1 flex items-center justify-center p-6 text-xs text-[var(--text-muted)]">
              Create or select a Lorebook or Script to start editing in the World Atlas IDE.
            </div>
          ) : isScriptActive ? (
            <div className="flex flex-col h-full min-h-0">
              <div className="shrink-0 px-4 py-2.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setMobileAtlasStep('library')}
                    className="lg:hidden px-2 py-1 rounded border border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]"
                  >
                    Back
                  </button>
                  <input
                    type="text"
                    aria-label="Script name"
                    value={effectiveBook.name ?? ''}
                    onChange={(e) => updateAtlasBook({ ...effectiveBook, name: e.target.value })}
                    className="flex-1 max-w-sm h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-sm font-semibold text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setScriptTestResult(
                        runLoreScript({
                          scriptCode: effectiveBook.scriptCode ?? '',
                          messages: Array.from({ length: Math.max(1, scriptTestCount) }, (_, idx) => ({
                            role: idx % 2 === 0 ? ('user' as const) : ('assistant' as const),
                            content: idx === Math.max(1, scriptTestCount) - 1 ? scriptTestMsg : '...',
                          })),
                          characterName: 'Character',
                        })
                      )
                    }
                    className="h-8 px-3 rounded-lg bg-[var(--accent)] text-xs font-semibold text-[var(--accent-fg)]"
                  >
                    Run Test
                  </button>
                  {activeOpt.kind === 'standalone' && (
                    <button
                      type="button"
                      onClick={() => setExportModalBook(effectiveBook)}
                      className="h-8 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)]"
                    >
                      Export
                    </button>
                  )}
                </div>
              </div>
              <div className="flex-1 min-h-0 flex flex-col p-4 gap-3 overflow-y-auto">
                <textarea
                  value={effectiveBook.scriptCode ?? ''}
                  onChange={(e) => updateAtlasBook({ ...effectiveBook, scriptCode: e.target.value })}
                  spellCheck={false}
                  className="flex-1 min-h-[280px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3.5 font-mono text-xs leading-relaxed text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                />
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 space-y-2">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    Test Input &amp; Output
                  </div>
                  <input
                    type="text"
                    value={scriptTestMsg}
                    onChange={(e) => setScriptTestMsg(e.target.value)}
                    className="w-full h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-xs text-[var(--text-primary)]"
                  />
                  {scriptTestResult && (
                    <pre className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 text-[11px] font-mono text-[var(--text-secondary)] overflow-x-auto whitespace-pre-wrap">
                      {scriptTestResult.error
                        ? `Error: ${scriptTestResult.error}`
                        : [
                            scriptTestResult.personalityAppend
                              ? `[personality] ${scriptTestResult.personalityAppend}`
                              : '',
                            scriptTestResult.scenarioAppend
                              ? `[scenario] ${scriptTestResult.scenarioAppend}`
                              : '',
                            Object.keys(scriptTestResult.variablePatch).length > 0
                              ? `[vars] ${JSON.stringify(scriptTestResult.variablePatch)}`
                              : '',
                            scriptTestResult.logs.length > 0
                              ? `[logs]\n${scriptTestResult.logs.join('\n')}`
                              : '',
                          ]
                            .filter(Boolean)
                            .join('\n\n') || 'No output emitted.'}
                    </pre>
                  )}
                </div>
              </div>
            </div>
          ) : !selectedEntry ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
              <p className="text-xs text-[var(--text-muted)]">
                This lorebook has no entries yet.
              </p>
              <button
                type="button"
                onClick={handleAtlasAddEntry}
                className="h-8 px-3 rounded-lg bg-[var(--accent)] text-xs font-semibold text-[var(--accent-fg)] inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                Add First Entry
              </button>
            </div>
          ) : (
            <div className="flex flex-col h-full min-h-0">
              <div className="shrink-0 px-4 py-2.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setMobileAtlasStep('index')}
                    className="lg:hidden px-2 py-1 rounded border border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]"
                  >
                    Index
                  </button>
                  <input
                    type="text"
                    value={selectedEntry.name ?? ''}
                    placeholder="Entry title"
                    onChange={(e) => patchAtlasEntry(selectedEntry.id, { name: e.target.value })}
                    className="flex-1 max-w-md h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-sm font-semibold text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div className="flex items-center gap-2 shrink-0 text-[11px]">
                  <span className="font-mono tabular-nums text-[var(--text-muted)]">
                    {estimateTokens(selectedEntry.content)} tok
                  </span>
                  <button
                    type="button"
                    onClick={() => setExportModalBook(effectiveBook)}
                    className="h-8 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)]"
                  >
                    Export
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      updateAtlasBook({
                        ...effectiveBook,
                        entries: effectiveBook.entries.filter((e) => e.id !== selectedEntry.id),
                      });
                      setExpandedEntryId(null);
                    }}
                    aria-label="Delete selected entry"
                    className="h-8 w-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--danger)]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
                {/* Inline Book Name & Toggle Bar */}
                <div className="flex flex-wrap items-center gap-4 pb-3 border-b border-[var(--border-subtle)] text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <SegmentedToggle
                      checked={selectedEntry.enabled}
                      onChange={(enabled) => patchAtlasEntry(selectedEntry.id, { enabled })}
                      ariaLabel="Entry enabled"
                    />
                    <span>Enabled</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <SegmentedToggle
                      checked={selectedEntry.is_constant}
                      onChange={(is_constant) => patchAtlasEntry(selectedEntry.id, { is_constant })}
                      ariaLabel="Always active"
                    />
                    <span>Constant</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <SegmentedToggle
                      checked={Boolean(selectedEntry.use_regex)}
                      onChange={(use_regex) => patchAtlasEntry(selectedEntry.id, { use_regex })}
                      ariaLabel="Use regex keys"
                    />
                    <span>Regex</span>
                  </label>
                </div>

                {/* Keys & Placement Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                      Trigger Keys (comma-separated)
                    </span>
                    <input
                      type="text"
                      value={selectedEntry.keys.join(', ')}
                      onChange={(e) =>
                        patchAtlasEntry(selectedEntry.id, {
                          keys: e.target.value
                            .split(',')
                            .map((k) => k.trim())
                            .filter(Boolean),
                        })
                      }
                      className="w-full h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                      Secondary Keys
                    </span>
                    <input
                      type="text"
                      value={selectedEntry.secondary_keys.join(', ')}
                      onChange={(e) =>
                        patchAtlasEntry(selectedEntry.id, {
                          secondary_keys: e.target.value
                            .split(',')
                            .map((k) => k.trim())
                            .filter(Boolean),
                        })
                      }
                      className="w-full h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                      Insertion Position
                    </span>
                    <select
                      value={selectedEntry.position}
                      onChange={(e) =>
                        patchAtlasEntry(selectedEntry.id, {
                          position: e.target.value as LorePosition,
                        })
                      }
                      className="w-full h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-xs text-[var(--text-primary)]"
                    >
                      {(Object.keys(POSITION_LABELS) as LorePosition[]).map((pos) => (
                        <option key={pos} value={pos}>
                          {POSITION_LABELS[pos]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-[var(--text-secondary)]">Order</span>
                      <input
                        type="number"
                        value={selectedEntry.insertion_order}
                        onChange={(e) =>
                          patchAtlasEntry(selectedEntry.id, {
                            insertion_order: Number(e.target.value) || 0,
                          })
                        }
                        className="w-full h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-xs font-mono tabular-nums text-[var(--text-primary)]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                        Chance %
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={selectedEntry.probability ?? 100}
                        onChange={(e) =>
                          patchAtlasEntry(selectedEntry.id, {
                            probability: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                          })
                        }
                        className="w-full h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 text-xs font-mono tabular-nums text-[var(--text-primary)]"
                      />
                    </label>
                  </div>
                </div>

                {/* Content Editor */}
                <label className="block space-y-1.5">
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Injected Lore Content
                  </span>
                  <textarea
                    rows={12}
                    value={selectedEntry.content}
                    onChange={(e) => patchAtlasEntry(selectedEntry.id, { content: e.target.value })}
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3.5 text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Author Notes (not sent to AI)
                  </span>
                  <input
                    type="text"
                    value={selectedEntry.comment ?? ''}
                    onChange={(e) => patchAtlasEntry(selectedEntry.id, { comment: e.target.value })}
                    className="w-full h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-secondary)]"
                  />
                </label>
              </div>
            </div>
          )}
        </section>

        {/* Export All Modal */}
        {exportAllModalOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
            role="dialog"
            aria-modal="true"
            onClick={() => setExportAllModalOpen(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Export World Atlas
              </h2>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleExportAll('json', 'all')}
                  className="flex-1 h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] text-xs font-medium text-[var(--text-primary)]"
                >
                  JSON Bundle
                </button>
                <button
                  type="button"
                  onClick={() => handleExportAll('stbl', 'all')}
                  className="flex-1 h-9 rounded-lg bg-[var(--accent)] text-xs font-semibold text-[var(--accent-fg)]"
                >
                  .stbl Pack
                </button>
              </div>
              <button
                type="button"
                onClick={() => setExportAllModalOpen(false)}
                className="w-full h-8 text-xs text-[var(--text-muted)]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Export Single Modal */}
        {exportModalBook && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
            role="dialog"
            aria-modal="true"
            onClick={() => setExportModalBook(null)}
          >
            <div
              className="w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Export {exportModalBook.name || 'Lorebook'}
              </h2>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleExport(exportModalBook, 'worldbook')}
                  className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-xs font-medium text-[var(--text-primary)]"
                >
                  Worldbook JSON
                </button>
                <button
                  type="button"
                  onClick={() => handleExport(exportModalBook, 'stbl')}
                  className="h-9 rounded-lg bg-[var(--accent)] text-xs font-semibold text-[var(--accent-fg)]"
                >
                  .stbl Bundle
                </button>
              </div>
              <button
                type="button"
                onClick={() => setExportModalBook(null)}
                className="w-full h-8 text-xs text-[var(--text-muted)]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="stable-view stable-view-lorebooks flex-1 overflow-y-auto px-4 sm:px-6 py-4 bg-[var(--bg-app)]">
      <div className="max-w-4xl mx-auto space-y-5 pb-10">
        <input
          ref={importInputRef}
          type="file"
          accept=".stbl,.json,.js,.txt,application/json,text/javascript"
          onChange={handleImportFile}
          className="hidden"
        />

        {/* Header */}
        <div className="space-y-3 border-b border-[var(--border-subtle)] pb-3">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[var(--accent)]" />
            <div>
              <h1 className="font-display text-xl font-semibold text-[var(--text-primary)]">
                Lorebooks
              </h1>
              <p className="text-[11px] text-[var(--text-muted)]">
                Classic Worldbooks, Compact Lorebooks, and sandboxed Scripts.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="lore-import-btn"
                onClick={() => importInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
              >
                <Upload className="w-3.5 h-3.5" />
                Import
              </button>
              <button
                type="button"
                onClick={() => setExportAllModalOpen(true)}
                disabled={standaloneBooks.length === 0}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                Export All
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="new-script-btn"
                onClick={handleNewScript}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
              >
                <Code2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                New Script
              </button>
              <button
                type="button"
                data-testid="new-book-btn"
                onClick={handleNewBook}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                <Plus className="w-3.5 h-3.5" />
                New Book
              </button>
            </div>
          </div>
        </div>

        {/* OVERVIEW / LIBRARY MODE */}
        {!selectedOption || !activeBook ? (
          <div className="space-y-5">
            {/* # Global Activation Settings (above Global Lorebooks) */}
            <section aria-label="Global Activation Settings">
              <button
                type="button"
                aria-expanded={showGlobalSettings}
                data-testid="toggle-global-activation-settings"
                onClick={() => setShowGlobalSettings((v) => !v)}
                className="w-full flex items-center justify-between gap-2 text-left rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 hover:border-[var(--border-strong)] transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <SlidersHorizontal className="w-4 h-4 text-[var(--accent)] shrink-0" />
                  <div className="min-w-0">
                    <div className="font-display text-sm font-semibold text-[var(--text-primary)]">
                      Global Activation Settings
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] truncate">
                      {globalLoreSettings.insertionStrategy === 'sorted_evenly'
                        ? 'Sorted Evenly'
                        : globalLoreSettings.insertionStrategy === 'char_first'
                          ? 'Character Lore First'
                          : 'Global Lore First'}{' '}
                      · Depth {globalLoreSettings.scanDepth} · {globalLoreSettings.tokenBudget} tok
                      {globalLoreSettings.recursiveScanning ? ' · Recursive' : ''}
                      {globalLoreSettings.semanticFallback ? ' · Semantic fallback' : ''}
                    </p>
                  </div>
                </div>
                {showGlobalSettings ? (
                  <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                )}
              </button>

              {showGlobalSettings && (
                <div className="mt-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="global-insertion-strategy"
                        className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1"
                      >
                        Insertion Strategy
                      </label>
                      <select
                        id="global-insertion-strategy"
                        value={globalLoreSettings.insertionStrategy}
                        onChange={(e) =>
                          onUpdateGlobalLoreSettings({
                            ...globalLoreSettings,
                            insertionStrategy: e.target.value as LoreInsertionStrategy,
                          })
                        }
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="sorted_evenly">Sorted Evenly (by entry order)</option>
                        <option value="char_first">Character Lore First</option>
                        <option value="global_first">Global Lore First</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                        Scan Depth (turns)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={globalLoreSettings.scanDepth}
                        onChange={(e) =>
                          onUpdateGlobalLoreSettings({
                            ...globalLoreSettings,
                            scanDepth: Math.max(1, Number(e.target.value) || 1),
                          })
                        }
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular text-[var(--text-primary)]"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                        Token Budget
                      </label>
                      <input
                        type="number"
                        min={50}
                        max={16000}
                        step={50}
                        value={globalLoreSettings.tokenBudget}
                        onChange={(e) =>
                          onUpdateGlobalLoreSettings({
                            ...globalLoreSettings,
                            tokenBudget: Math.max(50, Number(e.target.value) || 50),
                          })
                        }
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular text-[var(--text-primary)]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                    <div className="inline-flex items-center gap-2">
                      <span>Recursive scanning</span>
                      <SegmentedToggle
                        checked={globalLoreSettings.recursiveScanning}
                        onChange={(checked) =>
                          onUpdateGlobalLoreSettings({
                            ...globalLoreSettings,
                            recursiveScanning: checked,
                          })
                        }
                        ariaLabel="Recursive scanning"
                      />
                    </div>
                    <label className="inline-flex items-center gap-1.5">
                      <span>Max steps:</span>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={globalLoreSettings.maxRecursionSteps}
                        onChange={(e) =>
                          onUpdateGlobalLoreSettings({
                            ...globalLoreSettings,
                            maxRecursionSteps: Math.max(1, Math.min(10, Number(e.target.value) || 1)),
                          })
                        }
                        className="w-14 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-0.5 text-xs font-mono-tabular text-[var(--text-primary)]"
                      />
                    </label>
                    <div className="inline-flex items-center gap-2">
                      <span>Case sensitive</span>
                      <SegmentedToggle
                        checked={globalLoreSettings.caseSensitive}
                        onChange={(checked) =>
                          onUpdateGlobalLoreSettings({
                            ...globalLoreSettings,
                            caseSensitive: checked,
                          })
                        }
                        ariaLabel="Case sensitive default"
                      />
                    </div>
                    <div className="inline-flex items-center gap-2">
                      <span>Whole words</span>
                      <SegmentedToggle
                        checked={globalLoreSettings.matchWholeWords}
                        onChange={(checked) =>
                          onUpdateGlobalLoreSettings({
                            ...globalLoreSettings,
                            matchWholeWords: checked,
                          })
                        }
                        ariaLabel="Whole words default"
                      />
                    </div>
                  </div>
                  <div className="pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-4 text-[11px] text-[var(--text-secondary)]">
                    <div className="inline-flex items-center gap-2">
                      <span>Semantic fallback</span>
                      <SegmentedToggle
                        checked={Boolean(globalLoreSettings.semanticFallback)}
                        onChange={(checked) =>
                          onUpdateGlobalLoreSettings({
                            ...globalLoreSettings,
                            semanticFallback: checked,
                          })
                        }
                        ariaLabel="Semantic fallback"
                      />
                    </div>
                    {globalLoreSettings.semanticFallback && (
                      <>
                        <label className="inline-flex items-center gap-2">
                          <span>Threshold</span>
                          <input
                            type="range"
                            min={0.25}
                            max={0.85}
                            step={0.01}
                            data-testid="lore-semantic-threshold"
                            value={globalLoreSettings.semanticThreshold ?? 0.42}
                            onChange={(e) =>
                              onUpdateGlobalLoreSettings({
                                ...globalLoreSettings,
                                semanticThreshold: Number(e.target.value),
                              })
                            }
                            className="w-24 accent-[var(--accent)]"
                          />
                          <span className="font-mono-tabular text-[var(--text-primary)] w-9 text-right">
                            {(globalLoreSettings.semanticThreshold ?? 0.42).toFixed(2)}
                          </span>
                        </label>
                        <label className="inline-flex items-center gap-1.5">
                          <span>Max entries</span>
                          <input
                            type="number"
                            min={1}
                            max={6}
                            data-testid="lore-semantic-max-entries"
                            value={globalLoreSettings.semanticMaxEntries ?? 2}
                            onChange={(e) =>
                              onUpdateGlobalLoreSettings({
                                ...globalLoreSettings,
                                semanticMaxEntries: Math.max(
                                  1,
                                  Math.min(6, Number(e.target.value) || 2)
                                ),
                              })
                            }
                            className="w-14 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-0.5 text-xs font-mono-tabular text-[var(--text-primary)]"
                          />
                        </label>
                      </>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* # Focused Screen Switcher: Lorebooks | Scripts */}
            <section aria-label="Library screen switcher" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 gap-1">
                  <button
                    type="button"
                    data-testid="lorebooks-screen-btn"
                    onClick={() => setLibraryTab('lorebooks')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                      libraryTab === 'lorebooks'
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    Lorebooks
                    <span className="font-mono-tabular text-[11px] opacity-80">
                      ({lorebookLibrary.length})
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="scripts-screen-btn"
                    onClick={() => setLibraryTab('scripts')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                      libraryTab === 'scripts'
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    <span>Scripts</span>
                    <BetaLabel
                      className={libraryTab === 'scripts' ? 'text-[var(--accent-fg)]/80' : ''}
                      title="Experimental in-house LoreScript sandbox engine."
                    />
                    <span className="font-mono-tabular text-[11px] opacity-80">
                      ({scriptLibrary.length})
                    </span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-none justify-end">
                  <div className="relative flex-1 sm:w-52 sm:flex-none">
                    <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={librarySearch}
                      onChange={(e) => setLibrarySearch(e.target.value)}
                      placeholder={
                        libraryTab === 'lorebooks' ? 'Search lorebooks...' : 'Search scripts...'
                      }
                      aria-label={
                        libraryTab === 'lorebooks' ? 'Search lorebooks' : 'Search scripts'
                      }
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-8 pr-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none min-h-[34px]"
                    />
                  </div>
                  {libraryTab === 'lorebooks' ? (
                    <button
                      type="button"
                      data-testid="screen-new-lorebook-btn"
                      onClick={handleNewBook}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] whitespace-nowrap min-h-[34px]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      New Lorebook
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="screen-new-script-btn"
                      onClick={handleNewScript}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] whitespace-nowrap min-h-[34px]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      New Script
                    </button>
                  )}
                </div>
              </div>

              {libraryTab === 'lorebooks' && (() => {
                const q = librarySearch.trim().toLowerCase();
                const visibleBooks = q
                  ? lorebookLibrary.filter(
                      (opt) =>
                        opt.label.toLowerCase().includes(q) ||
                        (opt.book.description ?? '').toLowerCase().includes(q)
                    )
                  : lorebookLibrary;
                const activeCount = lorebookLibrary.filter((b) =>
                  activeGlobalBookIds.includes(b.id)
                ).length;

                return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] px-0.5">
                      <span>Toggle &ldquo;Global&rdquo; to activate in every chat automatically.</span>
                      <span className="font-mono-tabular shrink-0">
                        {activeCount} global · {activeGlobalCount} total active
                      </span>
                    </div>

                    {visibleBooks.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-6 text-center space-y-2.5">
                        <p className="text-xs text-[var(--text-muted)]">
                          {q
                            ? `No lorebooks match "${librarySearch}".`
                            : 'No standalone lorebooks yet. Create one or import a Worldbook / Lorebook JSON file.'}
                        </p>
                        {!q && (
                          <button
                            type="button"
                            onClick={handleNewBook}
                            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)]"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            New Lorebook
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {visibleBooks.map((opt) => {
                          const isGlobal = activeGlobalBookIds.includes(opt.id);
                          const tokens = bookTokenTotal(opt.book);
                          return (
                            <div
                              key={opt.key}
                              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] p-3.5 flex flex-col justify-between gap-3 transition-colors"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedBookKey(opt.key);
                                  setExpandedEntryId(null);
                                  setQuery('');
                                }}
                                className="text-left space-y-1 min-w-0"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                                    {opt.label}
                                  </span>
                                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                                </div>
                                <div className="text-[11px] text-[var(--text-muted)]">
                                  {opt.book.entries.length}{' '}
                                  {opt.book.entries.length === 1 ? 'entry' : 'entries'} · ~{tokens}{' '}
                                  tok
                                  {opt.book.useGlobalSettings === false ? ' · Custom rules' : ''}
                                </div>
                              </button>

                              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                                <div className="inline-flex items-center gap-2 text-[11px] font-medium text-[var(--text-secondary)] select-none">
                                  <Globe className="w-3 h-3 text-[var(--accent)]" />
                                  <span>Global</span>
                                  <SegmentedToggle
                                    checked={isGlobal}
                                    onChange={() => onToggleGlobalBookId(opt.id)}
                                    ariaLabel={`Global toggle for ${opt.label}`}
                                  />
                                </div>

                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    data-testid={`export-as-${opt.id}`}
                                    onClick={() => setExportModalBook(opt.book)}
                                    className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                  >
                                    <Download className="w-3 h-3" />
                                    Export
                                  </button>
                                  {opt.book.id && (
                                    <button
                                      type="button"
                                      aria-label={`Delete ${opt.label}`}
                                      onClick={() =>
                                        setDeleteConfirm({
                                          mode: 'one',
                                          id: opt.book.id as string,
                                          name: opt.label,
                                        })
                                      }
                                      className="p-1 text-[var(--text-muted)] hover:text-[var(--danger)]"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}

              {libraryTab === 'scripts' && (() => {
                const q = librarySearch.trim().toLowerCase();
                const visibleScripts = q
                  ? scriptLibrary.filter(
                      (opt) =>
                        opt.label.toLowerCase().includes(q) ||
                        (opt.book.description ?? '').toLowerCase().includes(q)
                    )
                  : scriptLibrary;

                return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] px-0.5">
                      <span>Sandboxed dynamic JavaScript scripts for conditional lore injection.</span>
                      <span className="font-mono-tabular shrink-0">
                        {scriptLibrary.filter((s) => activeGlobalBookIds.includes(s.id)).length}{' '}
                        global
                      </span>
                    </div>

                    {visibleScripts.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-6 text-center space-y-2.5">
                        <p className="text-xs text-[var(--text-muted)]">
                          {q
                            ? `No scripts match "${librarySearch}".`
                            : 'No scripts yet. Import a .js script or create one from a template.'}
                        </p>
                        {!q && (
                          <button
                            type="button"
                            onClick={handleNewScript}
                            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)]"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            New Script
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {visibleScripts.map((opt) => {
                          const isGlobal = activeGlobalBookIds.includes(opt.id);
                          return (
                            <div
                              key={opt.key}
                              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] p-3.5 flex flex-col justify-between gap-3"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedBookKey(opt.key);
                                  setScriptTestResult(null);
                                }}
                                className="text-left space-y-1 min-w-0"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                                    {opt.label}
                                  </span>
                                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                                </div>
                                <div className="text-[11px] text-[var(--text-muted)] truncate">
                                  {opt.book.description || 'Dynamic script'}
                                </div>
                              </button>

                              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                                <div className="inline-flex items-center gap-2 text-[11px] font-medium text-[var(--text-secondary)] select-none">
                                  <Globe className="w-3 h-3 text-[var(--accent)]" />
                                  <span>Global</span>
                                  <SegmentedToggle
                                    checked={isGlobal}
                                    onChange={() => onToggleGlobalBookId(opt.id)}
                                    ariaLabel={`Global toggle for ${opt.label}`}
                                  />
                                </div>

                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    data-testid={`export-as-${opt.id}`}
                                    onClick={() => setExportModalBook(opt.book)}
                                    className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                  >
                                    <Download className="w-3 h-3" />
                                    Export
                                  </button>
                                  {opt.book.id && (
                                    <button
                                      type="button"
                                      aria-label={`Delete ${opt.label}`}
                                      onClick={() =>
                                        setDeleteConfirm({
                                          mode: 'one',
                                          id: opt.book.id as string,
                                          name: opt.label,
                                        })
                                      }
                                      className="p-1 text-[var(--text-muted)] hover:text-[var(--danger)]"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}
            </section>

            {/* ## Integrated Lorebooks (character built-ins & hidden books) */}
            {integratedLibrary.length > 0 && (
              <section aria-label="Integrated Lorebooks" className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                    Integrated Lorebooks
                  </h2>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Hidden from global lists unless revealed
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {integratedLibrary.map((opt) => {
                    const revealed = isRevealed(opt);
                    return (
                      <div
                        key={opt.key}
                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/60 px-3.5 py-3 flex items-center justify-between gap-3 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedBookKey(opt.key);
                            setExpandedEntryId(null);
                            setQuery('');
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                            {opt.label}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] truncate">
                            {opt.subtitle} · {opt.book.entries.length} entries
                            {revealed ? ' · Revealed' : ' · Hidden'}
                          </div>
                        </button>
                        {opt.character ? (
                          <button
                            type="button"
                            aria-label={`Delete ${opt.label}`}
                            onClick={() =>
                              setDeleteConfirm({
                                mode: 'char',
                                char: opt.character as CharacterCard,
                                name: opt.label,
                              })
                            }
                            className="p-1.5 text-[var(--text-muted)] hover:text-[var(--danger)] shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : opt.book.id ? (
                          <button
                            type="button"
                            aria-label={`Delete ${opt.label}`}
                            onClick={() =>
                              setDeleteConfirm({
                                mode: 'one',
                                id: opt.book.id as string,
                                name: opt.label,
                              })
                            }
                            className="p-1.5 text-[var(--text-muted)] hover:text-[var(--danger)] shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Bottom-left Delete All */}
            {allBooks.length > 0 && (
              <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-start">
                <button
                  type="button"
                  data-testid="delete-all-lore-btn"
                  onClick={() => setDeleteConfirm({ mode: 'all' })}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3 py-1.5 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger)]/20"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete All
                </button>
              </div>
            )}
          </div>
        ) : selectedOption.isScript ? (
          /* SCRIPT EDITOR */
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBookKey(null);
                    setScriptTestResult(null);
                  }}
                  aria-label="Back to lorebooks"
                  className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
                <input
                  type="text"
                  aria-label="Script name"
                  value={activeBook.name ?? ''}
                  onChange={(e) => updateActiveBook({ ...activeBook, name: e.target.value })}
                  className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)]"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isRevealed(selectedOption) && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-primary)] cursor-pointer">
                    <SegmentedToggle
                      checked={activeGlobalBookIds.includes(selectedOption.id)}
                      onChange={() => onToggleGlobalBookId(selectedOption.id)}
                      ariaLabel="Enable globally"
                    />
                    Global
                  </label>
                )}
                <button
                  type="button"
                  data-testid="toggle-reveal-script-btn"
                  onClick={() => {
                    const nextRevealed = !isRevealed(selectedOption);
                    updateActiveBook({ ...activeBook, revealed: nextRevealed });
                    notify(nextRevealed ? 'Revealed in global lists' : 'Hidden from global lists');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  {isRevealed(selectedOption) ? (
                    <>
                      <EyeOff className="w-3.5 h-3.5" />
                      Hide from Global
                    </>
                  ) : (
                    <>
                      <Eye className="w-3.5 h-3.5 text-[var(--accent)]" />
                      Reveal
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setExportModalBook(activeBook)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export as...
                </button>
                {activeBook.id && (
                  <button
                    type="button"
                    onClick={() =>
                      setDeleteConfirm({
                        mode: 'one',
                        id: activeBook.id as string,
                        name: selectedOption.label,
                      })
                    }
                    className="p-1.5 rounded-lg border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--danger)]"
                    aria-label="Delete script"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {renderActivationOverrideCard(activeBook)}

            {/* Templates Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-medium text-[var(--text-muted)]">Templates:</span>
                {LORE_SCRIPT_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() =>
                      updateActiveBook({
                        ...activeBook,
                        description: tpl.description,
                        scriptCode: tpl.code,
                      })
                    }
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    {tpl.name}
                  </button>
                ))}
              </div>
              <button
                type="button"
                data-testid="open-scripts-helper-btn"
                onClick={() => setScriptsHelperOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent)]/60 bg-[var(--bg-active)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                Scripts Helper
                <BetaLabel />
              </button>
            </div>

            {scriptsHelperOpen && (
              <Suspense fallback={null}>
                <ScriptsHelperModal
                  characterName={characters[0]?.name ?? 'Character'}
                  onApplyCode={(code, mode) => {
                    const nextCode =
                      mode === 'append'
                        ? `${(activeBook.scriptCode ?? '').trimEnd()}\n\n${code}`.trim()
                        : code;
                    updateActiveBook({ ...activeBook, scriptCode: nextCode });
                    notify(mode === 'append' ? 'Appended generated rules to script' : 'Replaced script with helper rules');
                  }}
                  onClose={() => setScriptsHelperOpen(false)}
                />
              </Suspense>
            )}

            {/* Code Editor */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-2">
              <p className="text-[11px] text-[var(--text-muted)]">
                Sandboxed scope with <code className="font-mono">context.chat</code> (
                <code className="font-mono">last_message</code>,{' '}
                <code className="font-mono">last_messages</code>,{' '}
                <code className="font-mono">message_count</code>) and{' '}
                <code className="font-mono">context.character</code> (
                <code className="font-mono">personality</code>,{' '}
                <code className="font-mono">scenario</code>). Network, DOM, and storage are blocked.
              </p>
              <textarea
                rows={13}
                spellCheck={false}
                value={activeBook.scriptCode ?? ''}
                onChange={(e) => updateActiveBook({ ...activeBook, scriptCode: e.target.value })}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 text-xs font-mono leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            {/* Live Script Test Runner */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  Test Script
                </span>
                <button
                  type="button"
                  data-testid="run-script-test-btn"
                  onClick={() => {
                    const count = Math.max(1, scriptTestCount);
                    const fakeMessages = Array.from({ length: count }, (_, i) => ({
                      role:
                        i === count - 1
                          ? ('user' as const)
                          : i % 2 === 0
                            ? ('user' as const)
                            : ('assistant' as const),
                      content: i === count - 1 ? scriptTestMsg : `Previous turn ${i + 1}`,
                    }));
                    setScriptTestResult(
                      runLoreScript({
                        scriptCode: activeBook.scriptCode ?? '',
                        messages: fakeMessages,
                        characterName: 'Character',
                        characterPersonality: '',
                        characterScenario: '',
                      })
                    );
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)]"
                >
                  <Play className="w-3.5 h-3.5" />
                  Run Test
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                <input
                  type="text"
                  value={scriptTestMsg}
                  onChange={(e) => setScriptTestMsg(e.target.value)}
                  placeholder="Sample user message..."
                  className="sm:col-span-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                />
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={scriptTestCount}
                  onChange={(e) => setScriptTestCount(Math.max(1, Number(e.target.value) || 1))}
                  aria-label="Simulated message count"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-mono-tabular text-[var(--text-primary)]"
                />
              </div>

              {scriptTestResult && (
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 space-y-2 text-xs font-mono">
                  {scriptTestResult.error ? (
                    <div className="text-[var(--danger)]">Error: {scriptTestResult.error}</div>
                  ) : (
                    <>
                      <div>
                        <span className="text-[var(--text-muted)]">personality += </span>
                        <span className="text-[var(--accent)]">
                          {scriptTestResult.personalityAppend || '(nothing)'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[var(--text-muted)]">scenario += </span>
                        <span className="text-[var(--accent)]">
                          {scriptTestResult.scenarioAppend || '(nothing)'}
                        </span>
                      </div>
                      {scriptTestResult.logs.length > 0 && (
                        <div className="pt-1.5 border-t border-[var(--border-subtle)] text-[var(--text-muted)] whitespace-pre-wrap">
                          {scriptTestResult.logs.join('\n')}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* LOREBOOK EDITOR */
          <div className="space-y-3">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 flex flex-wrap items-center justify-between gap-2 relative">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBookKey(null);
                    setExpandedEntryId(null);
                    setQuery('');
                  }}
                  aria-label="Back to lorebook list"
                  className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>

                <select
                  aria-label="Selected lorebook"
                  value={selectedOption.key}
                  onChange={(e) => {
                    setSelectedBookKey(e.target.value);
                    setExpandedEntryId(null);
                  }}
                  className="min-w-0 flex-1 sm:flex-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)]"
                >
                  {allBooks.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                {isRevealed(selectedOption) && (
                  <label className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)] cursor-pointer pl-1">
                    <SegmentedToggle
                      checked={activeGlobalBookIds.includes(selectedOption.id)}
                      onChange={() => onToggleGlobalBookId(selectedOption.id)}
                      ariaLabel="Enable globally"
                    />
                    Global
                  </label>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowTester((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    showTester
                      ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Test
                </button>

                <button
                  type="button"
                  data-testid="editor-export-as-btn"
                  onClick={() => setExportModalBook(activeBook)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export as...
                </button>

                <button
                  type="button"
                  onClick={() => setShowBookSettings((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    showBookSettings
                      ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Settings
                </button>

                <button
                  type="button"
                  onClick={handleAddEntry}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Entry
                </button>
              </div>
            </div>

            {showBookSettings && (
              <div className="space-y-3">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-3">
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                      Book Name
                    </label>
                    <input
                      type="text"
                      value={activeBook.name ?? ''}
                      onChange={(e) => updateActiveBook({ ...activeBook, name: e.target.value })}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                    />
                  </div>

                  <div className="flex flex-col items-start gap-2 pt-2 border-t border-[var(--border-subtle)]">
                    <button
                      type="button"
                      data-testid="toggle-reveal-book-btn"
                      onClick={() => {
                        const nextRevealed = !isRevealed(selectedOption);
                        updateActiveBook({ ...activeBook, revealed: nextRevealed });
                        notify(
                          nextRevealed
                            ? `Revealed "${selectedOption.label}" in global lorebooks`
                            : `Hidden "${selectedOption.label}" from global lorebooks`
                        );
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors"
                    >
                      {isRevealed(selectedOption) ? (
                        <>
                          <EyeOff className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                          Hide from Global
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5 text-[var(--accent)]" />
                          Reveal
                        </>
                      )}
                    </button>

                    {selectedOption.kind === 'standalone' && activeBook.id && (
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteConfirm({
                            mode: 'one',
                            id: activeBook.id as string,
                            name: selectedOption.label,
                          })
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--danger)] hover:underline"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete Book
                      </button>
                    )}
                    {selectedOption.kind === 'character' && selectedOption.character && (
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteConfirm({
                            mode: 'char',
                            char: selectedOption.character as CharacterCard,
                            name: selectedOption.label,
                          })
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--danger)] hover:underline"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete Character Lorebook
                      </button>
                    )}
                  </div>
                </div>

                {renderActivationOverrideCard(activeBook)}
              </div>
            )}

            {/* Live Trigger Simulator */}
            {showTester && simulatorResult && (
              <div className="rounded-xl border border-[var(--accent)]/40 bg-[var(--bg-surface)] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--text-primary)]">
                    Trigger Simulator
                  </span>
                  <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                    {simulatorResult.triggered.length} fired · {simulatorResult.totalTokens} /{' '}
                    {effectiveBudget} tok
                  </span>
                </div>
                <input
                  type="text"
                  value={testInput}
                  onChange={(e) => setTestInput(e.target.value)}
                  placeholder="Type a sample message to see which entries trigger..."
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)]"
                />
                {simulatorResult.triggered.length === 0 ? (
                  <p className="text-[11px] text-[var(--text-muted)]">
                    No entries matched this sample text.
                  </p>
                ) : (
                  <div className="space-y-1">
                    {simulatorResult.triggered.map((hit) => {
                      const entryObj = activeBook.entries.find((e) => e.id === hit.entryId);
                      return (
                        <div
                          key={hit.bookKey ?? `${hit.source}:${hit.entryId}`}
                          className="flex flex-wrap items-center justify-between gap-2 text-[11px] rounded-md bg-[var(--bg-input)] px-2.5 py-1.5"
                        >
                          <span className="font-medium text-[var(--text-primary)]">
                            {entryObj?.name || hit.entryId}{' '}
                            <span className="text-[var(--accent)] font-mono">
                              [{hit.matchedKeys.join(', ')}]
                            </span>
                          </span>
                          <span className="text-[var(--text-muted)] font-mono-tabular">
                            {POSITION_LABELS[hit.position]}
                            {hit.position === 'at_depth' ? ` ${hit.depth}` : ''} · {hit.reason} ·{' '}
                            {hit.tokens}t
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Search Filter */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter entries by title, keyword, or content..."
                aria-label="Filter entries by keyword"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-8 pr-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)]"
              />
            </div>

            {/* Entry List */}
            {filteredEntries.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-8 text-center space-y-2.5">
                <p className="text-xs text-[var(--text-muted)]">
                  {activeBook.entries.length === 0
                    ? 'No lore entries yet.'
                    : 'No entries match your filter.'}
                </p>
                {activeBook.entries.length === 0 && (
                  <button
                    type="button"
                    onClick={handleAddEntry}
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Entry
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {filteredEntries.map((entry) => {
                  const isExpanded = expandedEntryId === entry.id;
                  const isAdvOpen = advancedOpenId === entry.id;
                  const isTriggered = (
                    simulatorResult ? simulatorResult.triggered : assembledPrompt.triggeredLore
                  ).some((t) => t.entryId === entry.id);
                  const displayTitle =
                    entry.name?.trim() || entry.keys.join(', ') || 'Untitled entry';
                  const metaParts = [
                    POSITION_LABELS[entry.position] +
                      (entry.position === 'at_depth' ? ` ${entry.depth ?? 4}` : ''),
                    `#${entry.insertion_order}`,
                  ];
                  if (entry.is_constant) metaParts.push('Constant');
                  if (entry.secondary_keys.length > 0) {
                    metaParts.push(SELECTIVE_LOGIC_LABELS[entry.selective_logic ?? 0]);
                  }
                  if ((entry.probability ?? 100) < 100) metaParts.push(`${entry.probability}%`);
                  if (entry.sticky) metaParts.push(`sticky:${entry.sticky}`);
                  if (entry.cooldown) metaParts.push(`cd:${entry.cooldown}`);

                  return (
                    <div
                      key={entry.id}
                      className={`rounded-xl border transition-colors ${
                        isExpanded
                          ? 'border-[var(--accent)]/60 bg-[var(--bg-surface)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 px-3 py-2.5">
                        <SegmentedToggle
                          checked={entry.enabled}
                          onChange={(checked) => patchEntry(entry.id, { enabled: checked })}
                          ariaLabel={`Enable lore entry ${displayTitle}`}
                        />

                        <button
                          type="button"
                          onClick={() =>
                            setExpandedEntryId((prev) => (prev === entry.id ? null : entry.id))
                          }
                          aria-expanded={isExpanded}
                          className="flex-1 min-w-0 flex items-center gap-2 text-left"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4 text-[var(--accent)] shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`text-xs font-semibold truncate ${
                                  entry.enabled
                                    ? 'text-[var(--text-primary)]'
                                    : 'text-[var(--text-muted)] line-through'
                                }`}
                              >
                                {displayTitle}
                              </span>
                              <span className="text-[10px] text-[var(--text-muted)] font-mono-tabular">
                                {metaParts.join(' · ')}
                              </span>
                              {isTriggered && (
                                <span className="text-[10px] font-mono text-[var(--accent)]">
                                  · triggered
                                </span>
                              )}
                            </div>
                            {!isExpanded && (
                              <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                                {entry.keys.length > 0 ? `keys: ${entry.keys.join(', ')}` : ''}
                                {entry.keys.length > 0 && entry.content ? ' — ' : ''}
                                {entry.content}
                              </p>
                            )}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            updateActiveBook({
                              ...activeBook,
                              entries: activeBook.entries.filter((item) => item.id !== entry.id),
                            })
                          }
                          aria-label={`Delete lore entry ${displayTitle}`}
                          className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)] shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="border-t border-[var(--border-subtle)] p-3.5 sm:p-4 space-y-3 bg-[var(--bg-input)] rounded-b-xl">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                                Title (UI only)
                              </label>
                              <input
                                type="text"
                                value={entry.name ?? ''}
                                onChange={(e) => patchEntry(entry.id, { name: e.target.value })}
                                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                                Author Comment (ignored by AI)
                              </label>
                              <input
                                type="text"
                                value={entry.comment ?? ''}
                                onChange={(e) => patchEntry(entry.id, { comment: e.target.value })}
                                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                                Primary Keys (comma separated)
                              </label>
                              <input
                                type="text"
                                value={entry.keys.join(', ')}
                                onChange={(e) =>
                                  patchEntry(entry.id, {
                                    keys: e.target.value
                                      .split(',')
                                      .map((s) => s.trim())
                                      .filter(Boolean),
                                  })
                                }
                                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                                Secondary Keys
                              </label>
                              <input
                                type="text"
                                value={entry.secondary_keys.join(', ')}
                                placeholder="Optional filter..."
                                onChange={(e) =>
                                  patchEntry(entry.id, {
                                    secondary_keys: e.target.value
                                      .split(',')
                                      .map((s) => s.trim())
                                      .filter(Boolean),
                                  })
                                }
                                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                                Secondary Logic
                              </label>
                              <select
                                value={entry.selective_logic ?? 0}
                                onChange={(e) =>
                                  patchEntry(entry.id, {
                                    selective_logic: Number(e.target.value) as LoreSelectiveLogic,
                                  })
                                }
                                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                              >
                                <option value={0}>AND ANY (match 1+)</option>
                                <option value={3}>AND ALL (match all)</option>
                                <option value={1}>NOT ALL (block if all)</option>
                                <option value={2}>NOT ANY (block if any)</option>
                              </select>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
                            <div className="col-span-2">
                              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                                Injection Position
                              </label>
                              <select
                                value={entry.position}
                                onChange={(e) =>
                                  patchEntry(entry.id, {
                                    position: e.target.value as LorePosition,
                                  })
                                }
                                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                              >
                                <option value="before_char">Before Character</option>
                                <option value="after_char">After Character</option>
                                <option value="before_example">Before Examples</option>
                                <option value="after_example">After Examples</option>
                                <option value="at_depth">@ Depth (in chat history)</option>
                              </select>
                            </div>

                            {entry.position === 'at_depth' ? (
                              <div className="flex gap-2">
                                <div className="flex-1 min-w-0">
                                  <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                                    Depth
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    value={entry.depth ?? 4}
                                    onChange={(e) =>
                                      patchEntry(entry.id, {
                                        depth: Math.max(0, Number(e.target.value) || 0),
                                      })
                                    }
                                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs font-mono-tabular text-[var(--text-primary)]"
                                  />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                                    Role
                                  </label>
                                  <select
                                    value={entry.role ?? 'system'}
                                    onChange={(e) =>
                                      patchEntry(entry.id, {
                                        role: e.target.value as 'system' | 'user' | 'assistant',
                                      })
                                    }
                                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1.5 text-xs text-[var(--text-primary)]"
                                  >
                                    <option value="system">Sys</option>
                                    <option value="user">User</option>
                                    <option value="assistant">AI</option>
                                  </select>
                                </div>
                              </div>
                            ) : (
                              <div>
                                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                                  Order
                                </label>
                                <input
                                  type="number"
                                  value={entry.insertion_order}
                                  onChange={(e) =>
                                    patchEntry(entry.id, {
                                      insertion_order: Number(e.target.value) || 0,
                                    })
                                  }
                                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-mono-tabular text-[var(--text-primary)]"
                                />
                              </div>
                            )}

                            <label className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer pb-1.5">
                              <SegmentedToggle
                                checked={entry.is_constant}
                                onChange={(checked) =>
                                  patchEntry(entry.id, { is_constant: checked })
                                }
                                ariaLabel="Constant entry"
                              />
                              Constant
                            </label>
                          </div>

                          <div>
                            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                              Lore Content (supports {'{user}'}, {'{char}'}, {'{sub}/{obj}/{poss}'})
                            </label>
                            <textarea
                              rows={4}
                              value={entry.content}
                              onChange={(e) => patchEntry(entry.id, { content: e.target.value })}
                              placeholder="Write background lore injected when keywords match..."
                              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs leading-relaxed text-[var(--text-primary)]"
                            />
                          </div>

                          <div className="pt-1 border-t border-[var(--border-subtle)]">
                            <button
                              type="button"
                              onClick={() =>
                                setAdvancedOpenId((prev) => (prev === entry.id ? null : entry.id))
                              }
                              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            >
                              {isAdvOpen ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                              Advanced Rules (Regex, Probability, Sticky, Cooldown, Delay, Recursion)
                            </button>

                            {isAdvOpen && (
                              <div className="mt-2.5 space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                  <div>
                                    <label className="block text-[10px] text-[var(--text-muted)] mb-1">
                                      Probability (%)
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      max={100}
                                      value={entry.probability ?? 100}
                                      onChange={(e) =>
                                        patchEntry(entry.id, {
                                          probability: Math.max(
                                            0,
                                            Math.min(100, Number(e.target.value) || 0)
                                          ),
                                        })
                                      }
                                      className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono-tabular text-[var(--text-primary)]"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[10px] text-[var(--text-muted)] mb-1">
                                      Sticky (turns)
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      max={50}
                                      value={entry.sticky ?? 0}
                                      onChange={(e) =>
                                        patchEntry(entry.id, {
                                          sticky: Math.max(0, Number(e.target.value) || 0),
                                        })
                                      }
                                      className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono-tabular text-[var(--text-primary)]"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[10px] text-[var(--text-muted)] mb-1">
                                      Cooldown (turns)
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      max={50}
                                      value={entry.cooldown ?? 0}
                                      onChange={(e) =>
                                        patchEntry(entry.id, {
                                          cooldown: Math.max(0, Number(e.target.value) || 0),
                                        })
                                      }
                                      className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono-tabular text-[var(--text-primary)]"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[10px] text-[var(--text-muted)] mb-1">
                                      Delay (turns)
                                    </label>
                                    <input
                                      type="number"
                                      min={0}
                                      max={100}
                                      value={entry.delay ?? 0}
                                      onChange={(e) =>
                                        patchEntry(entry.id, {
                                          delay: Math.max(0, Number(e.target.value) || 0),
                                        })
                                      }
                                      className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs font-mono-tabular text-[var(--text-primary)]"
                                    />
                                  </div>
                                </div>

                                <div className="flex flex-wrap gap-4 text-[11px] text-[var(--text-secondary)]">
                                  {(
                                    [
                                      ['case_sensitive', 'Case sensitive'],
                                      ['match_whole_words', 'Whole words'],
                                      ['use_regex', 'Regex keys'],
                                      ['exclude_recursion', 'Exclude recursion'],
                                      ['prevent_recursion', 'Prevent recursion'],
                                    ] as const
                                  ).map(([flag, label]) => (
                                    <label
                                      key={flag}
                                      className="inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                      <SegmentedToggle
                                        checked={Boolean(entry[flag])}
                                        onChange={(checked) =>
                                          patchEntry(entry.id, { [flag]: checked })
                                        }
                                        ariaLabel={label}
                                      />
                                      {label}
                                    </label>
                                  ))}
                                </div>

                                {personas.length > 0 && (
                                  <div className="space-y-1.5 pt-2 border-t border-[var(--border-subtle)]">
                                    <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                                      <span>Limit to Personas (none checked = all personas)</span>
                                      {(entry.personaIds?.length ?? 0) > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => patchEntry(entry.id, { personaIds: undefined })}
                                          className="text-[var(--accent)] hover:underline"
                                        >
                                          Clear
                                        </button>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap gap-3 text-[11px] text-[var(--text-secondary)]">
                                      {personas.map((p) => {
                                        const selected = Boolean(entry.personaIds?.includes(p.id));
                                        return (
                                          <label
                                            key={p.id}
                                            className="inline-flex items-center gap-1.5 cursor-pointer"
                                          >
                                            <SegmentedToggle
                                              checked={selected}
                                              onChange={(checked) => {
                                                const cur = entry.personaIds ?? [];
                                                const next = checked
                                                  ? Array.from(new Set([...cur, p.id]))
                                                  : cur.filter((id) => id !== p.id);
                                                patchEntry(entry.id, {
                                                  personaIds: next.length > 0 ? next : undefined,
                                                });
                                              }}
                                              ariaLabel={`Limit to persona ${p.name}`}
                                            />
                                            {p.name}
                                          </label>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      {deleteConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Delete lorebook confirmation"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="stable-modal-panel w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4">
            <div>
              <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                {deleteConfirm.mode === 'all'
                  ? 'Delete all lorebooks & scripts?'
                  : `Delete "${deleteConfirm.name}"?`}
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                {deleteConfirm.mode === 'all'
                  ? 'This removes all standalone lorebooks, scripts, and clears character-linked lorebook entries.'
                  : 'This permanently removes this item.'}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirm(null)}
                className="rounded-lg border border-[var(--border-subtle)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)]"
              >
                No
              </button>
              <button
                type="button"
                onClick={() => {
                  if (deleteConfirm.mode === 'all') {
                    onDeleteAllLorebooks();
                    setSelectedBookKey(null);
                  } else if (deleteConfirm.mode === 'char') {
                    onUpdateCharacter({
                      ...deleteConfirm.char,
                      character_book: {
                        ...deleteConfirm.char.character_book,
                        entries: [],
                      },
                      updatedAt: Date.now(),
                    });
                    if (selectedBookKey === `char:${deleteConfirm.char.id}`) {
                      setSelectedBookKey(null);
                    }
                    notify(`Cleared ${deleteConfirm.name}`);
                  } else {
                    onDeleteStandaloneBook(deleteConfirm.id);
                    if (selectedBookKey === `book:${deleteConfirm.id}`) {
                      setSelectedBookKey(null);
                    }
                  }
                  setDeleteConfirm(null);
                }}
                className="rounded-lg bg-[var(--danger)] px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Export As... Format Chooser Modal */}
      {exportModalBook && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Export lorebook format"
          onClick={() => setExportModalBook(null)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="stable-modal-panel w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                  Export as...
                </h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Choose a format for &ldquo;{exportModalBook.name || 'Untitled'}&rdquo;.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close export modal"
                onClick={() => setExportModalBook(null)}
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                data-testid="export-format-stbl"
                onClick={() => handleExport(exportModalBook, 'stbl')}
                className="w-full flex items-center justify-between rounded-xl border border-[var(--accent)]/50 bg-[var(--bg-active)]/40 px-3.5 py-2.5 text-left hover:border-[var(--accent)] transition-colors"
              >
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                    <span>Stable Bundle (.stbl)</span>
                    <BetaLabel title="Stable's custom binary container format." />
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Compact binary bundle with CRC-32 integrity check
                  </div>
                </div>
                <Download className="w-4 h-4 text-[var(--accent)] shrink-0" />
              </button>

              <button
                type="button"
                data-testid="export-format-worldbook"
                onClick={() => handleExport(exportModalBook, 'worldbook')}
                className="w-full flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3.5 py-2.5 text-left hover:border-[var(--accent)] transition-colors"
              >
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    Classic Worldbook JSON
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Indexed JSON format with recursion &amp; rules
                  </div>
                </div>
                <Download className="w-4 h-4 text-[var(--accent)] shrink-0" />
              </button>

              <button
                type="button"
                data-testid="export-format-compact"
                onClick={() => handleExport(exportModalBook, 'compact')}
                className="w-full flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3.5 py-2.5 text-left hover:border-[var(--accent)] transition-colors"
              >
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    Compact Lorebook JSON
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Simplified lorebook array schema (key, keysecondary, content)
                  </div>
                </div>
                <Download className="w-4 h-4 text-[var(--accent)] shrink-0" />
              </button>

              {exportModalBook.format === 'script' && (
                <button
                  type="button"
                  data-testid="export-format-js"
                  onClick={() => handleExport(exportModalBook, 'js')}
                  className="w-full flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3.5 py-2.5 text-left hover:border-[var(--accent)] transition-colors"
                >
                  <div>
                    <div className="text-xs font-semibold text-[var(--text-primary)]">
                      Script (.js)
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Raw sandboxed JavaScript file
                    </div>
                  </div>
                  <Download className="w-4 h-4 text-[var(--accent)] shrink-0" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Export All Modal */}
      {exportAllModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Export all lorebooks and scripts"
          onClick={() => setExportAllModalOpen(false)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="stable-modal-panel w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                  Export All
                </h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Choose what to include and pick a bundle format.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close export all modal"
                onClick={() => setExportAllModalOpen(false)}
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">Include</div>
              <SegmentedControl<'all' | 'lorebooks' | 'scripts'>
                value={exportAllScope}
                options={[
                  { value: 'all', label: 'All + Scripts' },
                  { value: 'lorebooks', label: 'Lorebooks' },
                  { value: 'scripts', label: 'Scripts' },
                ]}
                onChange={setExportAllScope}
                ariaLabel="Export scope"
                size="sm"
                className="w-full justify-between"
              />
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => handleExportAll('json', exportAllScope)}
                className="w-full flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3.5 py-2.5 text-left hover:border-[var(--accent)] transition-colors"
              >
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    Portable JSON Bundle
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Single readable .json file with all selected items
                  </div>
                </div>
                <Download className="w-4 h-4 text-[var(--accent)] shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => handleExportAll('stbl', exportAllScope)}
                className="w-full flex items-center justify-between rounded-xl border border-[var(--accent)]/50 bg-[var(--bg-active)]/40 px-3.5 py-2.5 text-left hover:border-[var(--accent)] transition-colors"
              >
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                    <span>Binary .stbl Pack</span>
                    <BetaLabel title="Stable's compact binary bundle format." />
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Compressed pack with CRC-32 integrity check
                  </div>
                </div>
                <Download className="w-4 h-4 text-[var(--accent)] shrink-0" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
