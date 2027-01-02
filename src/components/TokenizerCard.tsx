import React, { useEffect, useMemo, useState } from 'react';
import { Download, Hash, Trash2 } from 'lucide-react';
import type { TokenizerFamilyPreference } from '../types/sable';
import {
  TOKENIZER_CATALOG,
  clearTokenizerFamily,
  downloadTokenizerFamily,
  getCachedTokenizerStatus,
  preloadCachedTokenizer,
  type TokenizerCacheStatus,
  type TokenizerFamily,
} from '../core/bpeTokenizer';
import { BetaLabel } from './BetaLabel';
import { ModelIdCombobox, type ModelIdOption } from './ModelIdCombobox';

interface TokenizerCardProps {
  preference: TokenizerFamilyPreference;
  onChangePreference: (pref: TokenizerFamilyPreference) => void;
  onNotify?: (msg: string) => void;
}

const FAMILIES: TokenizerFamily[] = ['o200k', 'cl100k', 'llama3', 'claude', 'gemma'];

export const TokenizerCard: React.FC<TokenizerCardProps> = ({
  preference,
  onChangePreference,
  onNotify,
}) => {
  const [statuses, setStatuses] = useState<Partial<Record<TokenizerFamily, TokenizerCacheStatus>>>({});
  const [downloading, setDownloading] = useState<TokenizerFamily | null>(null);
  const [progress, setProgress] = useState(0);

  const refresh = async () => {
    const entries = await Promise.all(FAMILIES.map(async (f) => [f, await getCachedTokenizerStatus(f)] as const));
    setStatuses(Object.fromEntries(entries));
  };

  useEffect(() => {
    void refresh();
  }, []);

  const tokenizerOptions: ModelIdOption[] = useMemo(
    () => [
      {
        id: 'auto',
        group: 'Detection',
        label: 'Auto-detect from active model & provider',
        badge: 'Recommended',
      },
      ...FAMILIES.map((f): ModelIdOption => {
        const entry = TOKENIZER_CATALOG[f];
        const st = statuses[f];
        const ready = Boolean(st?.cached || st?.loadedInMemory);
        return {
          id: f,
          group: entry.url ? 'Downloadable BPE Tables' : 'Built-in + EWMA',
          label: `${entry.label} · ${entry.modelsHint}`,
          badge: entry.url ? (ready ? 'Cached' : entry.sizeLabel) : 'Built-in',
        };
      }),
    ],
    [statuses]
  );

  const handleDownload = async (family: TokenizerFamily) => {
    setDownloading(family);
    setProgress(0);
    try {
      await downloadTokenizerFamily(family, (pct) => setProgress(pct));
      await refresh();
      onNotify?.(`Downloaded ${TOKENIZER_CATALOG[family].label} table for exact counting.`);
    } catch (err) {
      onNotify?.(
        err instanceof Error
          ? err.message
          : `Could not download ${TOKENIZER_CATALOG[family].label} (offline or blocked). Using starter BPE + EWMA.`
      );
    } finally {
      setDownloading(null);
      setProgress(0);
    }
  };

  const handleClear = async (family: TokenizerFamily) => {
    await clearTokenizerFamily(family);
    await refresh();
    onNotify?.(`Cleared cached ${TOKENIZER_CATALOG[family].label} table.`);
  };

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <Hash className="h-4 w-4 text-[var(--accent)] shrink-0" />
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Exact Model Tokenizers
          </h3>
          <BetaLabel title="Pure-TS CSP-safe BPE tables with automatic EWMA fallback" />
        </div>
        <div className="w-full sm:w-64">
          <ModelIdCombobox
            value={preference}
            options={tokenizerOptions}
            placeholder="auto"
            ariaLabel="Tokenizer family"
            allowCustom={false}
            testId="tokenizer-family-select"
            onChange={(val) => {
              const next = val as TokenizerFamilyPreference;
              onChangePreference(next);
              if (next !== 'auto') void preloadCachedTokenizer(next);
            }}
          />
        </div>
      </div>
      <p className="text-xs text-[var(--text-secondary)]">
        Pure-JS BPE counting (zero WASM). Starter merges work offline instantly; download full OpenAI rank tables on demand for exact token counts with automatic EWMA fallback.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {FAMILIES.filter((f) => TOKENIZER_CATALOG[f].url).map((f) => {
          const entry = TOKENIZER_CATALOG[f];
          const st = statuses[f];
          const isBusy = downloading === f;
          const ready = Boolean(st?.cached || st?.loadedInMemory);
          return (
            <div
              key={f}
              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2"
            >
              <div className="min-w-0">
                <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                  {entry.label}
                </div>
                <div className="text-[10px] text-[var(--text-muted)] truncate font-mono-tabular">
                  {ready
                    ? `Cached (${(st?.vocabSize ?? 0).toLocaleString()} tokens)`
                    : `${entry.sizeLabel} · ${entry.modelsHint}`}
                </div>
              </div>
              {ready ? (
                <button
                  type="button"
                  onClick={() => void handleClear(f)}
                  title="Clear cached table"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-red-500/10 hover:text-red-400 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={downloading !== null}
                  onClick={() => void handleDownload(f)}
                  className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 text-[11px] text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--bg-active)] disabled:opacity-50 font-mono-tabular transition-colors"
                >
                  <Download className="h-3 w-3 text-[var(--accent)]" />
                  {isBusy ? `${progress}%` : 'Download'}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
