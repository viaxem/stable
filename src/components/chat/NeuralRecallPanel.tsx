import React, { useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { BackendConfig, NeuralEmbeddingSettings, SceneDigest, SecretEntry } from '../../types/sable';
import { getAccessToken, resolveSecretKey } from '../../services/storage';
import { indexDigestsWithNeuralEmbeddings } from '../../services/embeddingsService';

interface NeuralRecallPanelProps {
  digests: SceneDigest[];
  neuralSettings?: NeuralEmbeddingSettings;
  backendConfig: BackendConfig;
  secrets: SecretEntry[];
  onUpdateNeuralSettings: (next: NeuralEmbeddingSettings) => void;
  onReplaceDigests: (next: SceneDigest[]) => void;
  onNotify?: (msg: string) => void;
}

const DEFAULT_MODEL_BY_PROVIDER: Record<'gemini' | 'openai', string> = {
  gemini: 'gemini-embedding-2',
  openai: 'text-embedding-3-small',
};

/**
 * Optional API-backed dense neural embeddings control row inside the Memory panel.
 * Offline BM25+ / SimHash / PPR / Int8 recall always remains active as the baseline.
 */
export const NeuralRecallPanel: React.FC<NeuralRecallPanelProps> = ({
  digests,
  neuralSettings,
  backendConfig,
  secrets,
  onUpdateNeuralSettings,
  onReplaceDigests,
  onNotify,
}) => {
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);

  const cfg: NeuralEmbeddingSettings = neuralSettings ?? {
    enabled: false,
    provider: 'gemini',
    model: 'gemini-embedding-2',
    dimensions: 256,
  };

  const indexedCount = digests.filter(
    (d) => typeof d.neuralVec === 'string' && d.neuralVec.length > 0 && d.neuralModel === cfg.model
  ).length;
  const unindexedCount = Math.max(0, digests.length - indexedCount);

  const handleIndex = async () => {
    if (digests.length === 0) return;
    setBusy(true);
    setStatusText(`Indexing 0 / ${unindexedCount || digests.length}...`);
    try {
      const apiKey =
        cfg.provider === 'openai'
          ? resolveSecretKey(secrets, backendConfig.openaiCompat?.secretId)
          : resolveSecretKey(secrets, backendConfig.geminiSecretId);
      const baseUrl =
        cfg.provider === 'openai' ? backendConfig.openaiCompat?.baseUrl : undefined;
      const accessToken = getAccessToken() || undefined;
      const result = await indexDigestsWithNeuralEmbeddings(digests, cfg, {
        ...(baseUrl ? { baseUrl } : {}),
        ...(apiKey ? { apiKey } : {}),
        ...(accessToken ? { accessToken } : {}),
        onProgress: (done, total) => setStatusText(`Indexing ${done} / ${total}...`),
      });
      if (result.indexed > 0) {
        onReplaceDigests(result.digests);
      }
      const msg =
        result.failed > 0
          ? `Indexed ${result.indexed} digest(s), ${result.failed} skipped (offline baseline kept).`
          : result.indexed > 0
            ? `Indexed ${result.indexed} digest(s) with ${cfg.model}.`
            : 'All digests already indexed.';
      setStatusText(msg);
      onNotify?.(msg);
    } catch {
      const fallback = 'Embeddings unavailable; offline hybrid recall remains active.';
      setStatusText(fallback);
      onNotify?.(fallback);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)]/70 p-2.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex items-center gap-2 text-[11px] font-medium text-[var(--text-primary)] cursor-pointer">
          <input
            type="checkbox"
            checked={cfg.enabled}
            onChange={(e) => onUpdateNeuralSettings({ ...cfg, enabled: e.target.checked })}
            className="rounded border-[var(--border-strong)] accent-[var(--accent)]"
          />
          <span>Neural Hybrid+ (optional API embeddings)</span>
        </label>
        <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
          {indexedCount} / {digests.length} indexed
        </span>
      </div>

      {cfg.enabled && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Embedding provider"
            value={cfg.provider}
            onChange={(e) => {
              const provider = e.target.value === 'openai' ? 'openai' : 'gemini';
              onUpdateNeuralSettings({
                ...cfg,
                provider,
                model: DEFAULT_MODEL_BY_PROVIDER[provider],
              });
            }}
            className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
          >
            <option value="gemini">Gemini (server proxy)</option>
            <option value="openai">OpenAI-compatible</option>
          </select>

          <input
            type="text"
            aria-label="Embedding model"
            value={cfg.model}
            onChange={(e) =>
              onUpdateNeuralSettings({ ...cfg, model: e.target.value.slice(0, 120) })
            }
            placeholder={DEFAULT_MODEL_BY_PROVIDER[cfg.provider]}
            className="flex-1 min-w-[140px] rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-mono text-[var(--text-primary)]"
          />

          <button
            type="button"
            data-testid="index-neural-digests-btn"
            disabled={busy || digests.length === 0 || unindexedCount === 0}
            onClick={() => void handleIndex()}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] hover:border-[var(--accent)] disabled:opacity-40 transition-colors"
          >
            <Sparkles className="w-3 h-3" />
            {busy
              ? 'Indexing...'
              : unindexedCount === 0 && digests.length > 0
                ? 'Up to date'
                : 'Index Thread Memories'}
          </button>
        </div>
      )}

      {statusText && (
        <p className="text-[10px] text-[var(--text-muted)]">{statusText}</p>
      )}
    </div>
  );
};
