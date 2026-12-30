import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSearch,
  Layers,
  Search,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import { deferredDownload } from '../core/media';
import { validateSafeAssetMimeAndBytes } from '../core/importValidation';
import { BetaLabel } from './BetaLabel';
import {
  STBL_CHUNK_FLAG_CRITICAL,
  STBL_CHUNK_FLAG_DEFLATE,
  STBL_CHUNK_FLAG_SAFE_TO_COPY,
  inspectStblBlob,
  isStblFilename,
  readStblChunkFromBlob,
  type StblExtractedChunk,
  type StblInspectResult,
  type StblTocEntry,
} from '../core/stbl';
import { formatByteSize } from '../services/assetStore';

interface StblInspectorModalProps {
  onClose: () => void;
  onPackLiveWorkspace: () => Promise<{ name: string; bytes: Uint8Array }>;
  onRecoverWorkspaceBlob?: (blob: Blob) => Promise<void>;
  onNotify: (msg: string) => void;
}

const TAG_FILTERS = ['ALL', 'META', 'ASST', 'MEM1', 'VEC8', 'DLT1', 'ALNK', 'TOCD'] as const;
type TagFilter = (typeof TAG_FILTERS)[number];

const SEGMENT_COLORS: Record<string, string> = {
  META: 'bg-sky-500/80',
  ASST: 'bg-emerald-500/80',
  MEM1: 'bg-amber-500/80',
  VEC8: 'bg-violet-500/80',
  DLT1: 'bg-rose-500/80',
  ALNK: 'bg-cyan-500/80',
  TOCD: 'bg-slate-400/70',
};

function formatHexOffset(offset: number): string {
  return `0x${(offset >>> 0).toString(16).padStart(6, '0')}`;
}

function formatHexCrc(crc: number): string {
  return `0x${(crc >>> 0).toString(16).padStart(8, '0').toUpperCase()}`;
}

function describeFlags(flags: number): string {
  const parts: string[] = [];
  parts.push((flags & STBL_CHUNK_FLAG_DEFLATE) !== 0 ? 'deflate-raw' : 'stored');
  if ((flags & STBL_CHUNK_FLAG_CRITICAL) !== 0) parts.push('critical');
  if ((flags & STBL_CHUNK_FLAG_SAFE_TO_COPY) !== 0) parts.push('safe-copy');
  return parts.join(' · ');
}

function formatHexPreview(bytes: Uint8Array, limit = 192): string {
  const slice = bytes.subarray(0, limit);
  const lines: string[] = [];
  for (let i = 0; i < slice.byteLength; i += 16) {
    const row = slice.subarray(i, i + 16);
    const hex = Array.from(row)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(' ')
      .padEnd(47, ' ');
    const ascii = Array.from(row)
      .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
      .join('');
    lines.push(`${i.toString(16).padStart(4, '0')}  ${hex}  ${ascii}`);
  }
  if (bytes.byteLength > limit) {
    lines.push(`... (${bytes.byteLength - limit} more bytes)`);
  }
  return lines.join('\n');
}

export const StblInspectorModal: React.FC<StblInspectorModalProps> = ({
  onClose,
  onPackLiveWorkspace,
  onRecoverWorkspaceBlob,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [sourceName, setSourceName] = useState<string>('');
  const [blobHandle, setBlobHandle] = useState<Blob | null>(null);
  const [inspectResult, setInspectResult] = useState<StblInspectResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [tagFilter, setTagFilter] = useState<TagFilter>('ALL');
  const [query, setQuery] = useState('');
  const [selectedEntry, setSelectedEntry] = useState<StblTocEntry | null>(null);
  const [chunkLoading, setChunkLoading] = useState(false);
  const [chunkData, setChunkData] = useState<StblExtractedChunk | null>(null);
  const [chunkError, setChunkError] = useState<string | null>(null);
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  useEffect(() => {
    return () => {
      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    };
  }, [previewObjectUrl]);

  const inspectBlob = useCallback(async (blob: Blob, name: string) => {
    setLoading(true);
    setSourceName(name);
    setBlobHandle(blob);
    setSelectedEntry(null);
    setChunkData(null);
    setChunkError(null);
    setPreviewObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    try {
      const result = await inspectStblBlob(blob);
      setInspectResult(result);
    } catch (err) {
      setInspectResult({
        valid: false,
        formatVersion: 0,
        kind: 'workspace',
        tier: 'balanced',
        metaCodec: 'stored',
        chunkCount: 0,
        assetCount: 0,
        totalBytes: blob.size,
        payloadBytes: 0,
        metaCompressedBytes: 0,
        assetBytes: 0,
        chunkTags: [],
        error: err instanceof Error ? err.message : 'Failed to inspect .stbl bundle.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const handleFilePick = async (file: File) => {
    if (!isStblFilename(file.name) && file.size < 24) {
      onNotify('Please select a valid .stbl binary bundle.');
      return;
    }
    await inspectBlob(file, file.name);
  };

  const handleInspectWorkspace = async () => {
    setLoading(true);
    try {
      const { name, bytes } = await onPackLiveWorkspace();
      const blob = new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' });
      await inspectBlob(blob, name);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not pack workspace snapshot.');
      setLoading(false);
    }
  };

  const chunkReqNonceRef = useRef(0);

  const handleSelectChunk = async (entry: StblTocEntry) => {
    if (!blobHandle || !inspectResult) return;
    const reqId = ++chunkReqNonceRef.current;
    setSelectedEntry(entry);
    setChunkLoading(true);
    setChunkError(null);
    setChunkData(null);
    setPreviewObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    try {
      const extracted = await readStblChunkFromBlob(
        blobHandle,
        entry,
        inspectResult.formatVersion || 2
      );
      if (reqId !== chunkReqNonceRef.current) return;
      setChunkData(extracted);
      if (
        extracted.tag === 'ASST' &&
        extracted.parsed &&
        typeof extracted.parsed === 'object'
      ) {
        const asset = extracted.parsed as { mime?: string; bytes?: Uint8Array };
        if (asset.mime && asset.bytes) {
          const check = validateSafeAssetMimeAndBytes(asset.mime, asset.bytes);
          if (check.ok && check.mime.startsWith('image/')) {
            const url = URL.createObjectURL(
              new Blob([new Uint8Array(asset.bytes)], { type: check.mime })
            );
            if (reqId !== chunkReqNonceRef.current) {
              URL.revokeObjectURL(url);
              return;
            }
            setPreviewObjectUrl(url);
          }
        }
      }
    } catch (err) {
      if (reqId !== chunkReqNonceRef.current) return;
      setChunkError(err instanceof Error ? err.message : 'Failed to extract chunk payload.');
    } finally {
      if (reqId === chunkReqNonceRef.current) {
        setChunkLoading(false);
      }
    }
  };

  const corruptSet = useMemo(() => {
    const map = new Map<number, string>();
    for (const c of inspectResult?.corruptChunks ?? []) {
      map.set(c.index, c.reason);
    }
    return map;
  }, [inspectResult]);

  const entries = useMemo(() => inspectResult?.tocEntries ?? [], [inspectResult]);

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (tagFilter !== 'ALL' && e.tag.trim() !== tagFilter) return false;
      if (!q) return true;
      return (
        e.tag.toLowerCase().includes(q) ||
        (e.label?.toLowerCase().includes(q) ?? false) ||
        formatHexCrc(e.crc32c).toLowerCase().includes(q) ||
        String(e.index).includes(q)
      );
    });
  }, [entries, tagFilter, query]);

  const compositionSegments = useMemo(() => {
    if (!inspectResult || entries.length === 0) return [];
    const totals = new Map<string, number>();
    let grand = 0;
    for (const e of entries) {
      const k = e.tag.trim() || 'OTHR';
      totals.set(k, (totals.get(k) ?? 0) + e.storedLen);
      grand += e.storedLen;
    }
    if (grand <= 0) return [];
    return Array.from(totals.entries())
      .map(([tag, bytes]) => ({
        tag,
        bytes,
        pct: (bytes / grand) * 100,
      }))
      .sort((a, b) => b.bytes - a.bytes);
  }, [entries, inspectResult]);

  const totalRawBytes = useMemo(() => {
    let raw = 0;
    for (const e of entries) raw += e.rawLen || e.storedLen;
    return raw;
  }, [entries]);

  const canRecover =
    Boolean(onRecoverWorkspaceBlob) &&
    Boolean(blobHandle) &&
    Boolean(inspectResult) &&
    !inspectResult?.valid &&
    inspectResult?.formatVersion === 2 &&
    inspectResult?.kind === 'workspace' &&
    (inspectResult?.corruptChunks?.length ?? 0) > 0;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label=".stbl Chunk Inspector"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="stable-modal-panel flex flex-col w-full max-w-5xl max-h-[90vh] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-app)] text-[var(--text-primary)] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
              <span>.stbl Container Inspector</span>
              <BetaLabel title="Stable's custom binary container format." />
            </h2>
            <p className="text-[11px] text-[var(--text-muted)] truncate">
              {sourceName
                ? `${sourceName} · O(1) trailing directory seek`
                : 'Inspect chunk layout, CRC-32C integrity, and savings without loading full archives'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="stbl-inspect-live-btn"
              disabled={loading}
              onClick={() => void handleInspectWorkspace()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              <Layers className="w-3.5 h-3.5 text-[var(--accent)]" />
              Inspect Current Workspace
            </button>
            <button
              type="button"
              data-testid="stbl-inspect-file-btn"
              disabled={loading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              Open .stbl File
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".stbl"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFilePick(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close .stbl inspector"
              className="rounded-lg p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-2)] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {!inspectResult && !loading && (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-6 py-14 text-center">
              <FileSearch className="w-8 h-8 text-[var(--text-muted)] mb-3" />
              <div className="text-sm font-medium text-[var(--text-primary)]">
                Select a .stbl bundle or inspect your live workspace snapshot
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-1 max-w-md">
                Reads only the header and trailing directory via Blob slicing, then fetches individual
                chunks on demand.
              </p>
            </div>
          )}

          {loading && (
            <div className="space-y-3" aria-busy="true">
              <div className="h-14 rounded-lg bg-[var(--bg-surface)] animate-pulse" />
              <div className="h-44 rounded-lg bg-[var(--bg-surface)] animate-pulse" />
            </div>
          )}

          {inspectResult && !loading && (
            <>
              {/* Telemetry Strip (4-column KPI bar, tabular numerals, zero pills) */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
                  <div className="text-[11px] text-[var(--text-muted)]">Container Format</div>
                  <div className="font-mono tabular-nums text-sm font-semibold mt-0.5">
                    v{inspectResult.formatVersion || '?'} · {inspectResult.kind} · {inspectResult.tier}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
                  <div className="text-[11px] text-[var(--text-muted)]">Archive Size / Raw</div>
                  <div className="font-mono tabular-nums text-sm font-semibold mt-0.5">
                    {formatByteSize(inspectResult.totalBytes)}
                    {totalRawBytes > 0 && (
                      <span className="text-xs font-normal text-[var(--text-muted)]">
                        {' '}
                        / {formatByteSize(totalRawBytes)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
                  <div className="text-[11px] text-[var(--text-muted)]">Chunks & Features</div>
                  <div className="font-mono tabular-nums text-sm font-semibold mt-0.5">
                    {inspectResult.chunkCount} chunks · {inspectResult.assetCount} assets
                    {inspectResult.hasDedup ? ' · dedup' : ''}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5">
                  <div className="text-[11px] text-[var(--text-muted)]">Integrity Status</div>
                  <div className="flex items-center gap-1.5 text-sm font-semibold mt-0.5">
                    {inspectResult.valid ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span className="text-emerald-400">Verified</span>
                      </>
                    ) : (
                      <>
                        <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
                        <span className="text-rose-400">Corrupt</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {!inspectResult.valid && inspectResult.error && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs">
                  <div className="flex items-center gap-2 text-rose-200">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>{inspectResult.error}</span>
                  </div>
                  {canRecover && blobHandle && onRecoverWorkspaceBlob && (
                    <button
                      type="button"
                      data-testid="stbl-recover-partial-btn"
                      disabled={recovering}
                      onClick={async () => {
                        setRecovering(true);
                        try {
                          await onRecoverWorkspaceBlob(blobHandle);
                        } finally {
                          setRecovering(false);
                        }
                      }}
                      className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                    >
                      {recovering ? 'Recovering...' : 'Recover Healthy Data'}
                    </button>
                  )}
                </div>
              )}

              {/* Chunk Composition Bar */}
              {compositionSegments.length > 0 && (
                <div className="space-y-2">
                  <div className="h-2.5 w-full rounded-sm overflow-hidden flex bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                    {compositionSegments.map((seg) => (
                      <div
                        key={seg.tag}
                        style={{ width: `${Math.max(1.5, seg.pct)}%` }}
                        className={SEGMENT_COLORS[seg.tag] ?? 'bg-zinc-500/70'}
                        title={`${seg.tag}: ${formatByteSize(seg.bytes)} (${seg.pct.toFixed(1)}%)`}
                      />
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--text-muted)] font-mono tabular-nums">
                    {compositionSegments.map((seg) => (
                      <span key={seg.tag} className="inline-flex items-center gap-1.5">
                        <span
                          className={`inline-block w-2 h-2 rounded-xs ${SEGMENT_COLORS[seg.tag] ?? 'bg-zinc-500/70'}`}
                        />
                        <span className="text-[var(--text-secondary)] font-semibold">{seg.tag}</span>
                        <span>· {formatByteSize(seg.bytes)}</span>
                        <span>({seg.pct.toFixed(1)}%)</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Filter & Search Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                  {TAG_FILTERS.map((tag) => {
                    const active = tagFilter === tag;
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setTagFilter(tag)}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {tag === 'ALL' ? 'All Chunks' : tag}
                      </button>
                    );
                  })}
                </div>
                <div className="relative min-w-[200px] flex-1 max-w-xs">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search tag, label, or CRC..."
                    aria-label="Filter chunks"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] pl-8 pr-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              {/* Chunk Table + Lazy Preview Split */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-7 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
                  <div className="overflow-x-auto max-h-[340px]">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-[var(--bg-surface-2)] border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">
                        <tr>
                          <th className="py-2 px-3 font-medium">#</th>
                          <th className="py-2 px-2 font-medium">Tag</th>
                          <th className="py-2 px-2 font-medium text-right">Offset</th>
                          <th className="py-2 px-2 font-medium text-right">Stored</th>
                          <th className="py-2 px-2 font-medium text-right">Raw</th>
                          <th className="py-2 px-2 font-medium">CRC-32C</th>
                          <th className="py-2 px-3 font-medium text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)] font-mono tabular-nums">
                        {filteredEntries.map((entry) => {
                          const isSelected = selectedEntry?.index === entry.index;
                          const isCorrupt = corruptSet.has(entry.index);
                          return (
                            <tr
                              key={entry.index}
                              className={`h-10 transition-colors ${
                                isSelected
                                  ? 'bg-[var(--bg-active)]'
                                  : 'hover:bg-[var(--bg-surface-2)]/60'
                              }`}
                            >
                              <td className="px-3 text-[var(--text-muted)]">{entry.index}</td>
                              <td className="px-2">
                                <div className="font-semibold text-[var(--text-primary)]">
                                  {entry.tag}
                                </div>
                                {entry.label && (
                                  <div className="font-sans text-[10px] text-[var(--text-muted)] truncate max-w-[160px]">
                                    {entry.label}
                                  </div>
                                )}
                              </td>
                              <td className="px-2 text-right text-[var(--text-secondary)]">
                                {formatHexOffset(entry.offset)}
                              </td>
                              <td className="px-2 text-right text-[var(--text-primary)]">
                                {formatByteSize(entry.storedLen)}
                              </td>
                              <td className="px-2 text-right text-[var(--text-muted)]">
                                {formatByteSize(entry.rawLen)}
                              </td>
                              <td className="px-2 text-[11px]">
                                <span className={isCorrupt ? 'text-rose-400' : 'text-[var(--text-secondary)]'}>
                                  {inspectResult.formatVersion >= 2
                                    ? formatHexCrc(entry.crc32c)
                                    : 'v1-stream'}
                                </span>
                                {isCorrupt && (
                                  <span className="ml-1.5 font-sans text-[10px] text-rose-400">
                                    Corrupt
                                  </span>
                                )}
                              </td>
                              <td className="px-3 text-right">
                                <button
                                  type="button"
                                  data-testid={`stbl-peek-chunk-${entry.index}`}
                                  onClick={() => void handleSelectChunk(entry)}
                                  className="font-sans rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors whitespace-nowrap shrink-0"
                                >
                                  Inspect
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                        {filteredEntries.length === 0 && (
                          <tr>
                            <td colSpan={7} className="py-8 text-center font-sans text-xs text-[var(--text-muted)]">
                              No chunks match the current filter.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* On-demand Lazy Chunk Preview */}
                <div className="lg:col-span-5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3 min-h-[240px]">
                  {!selectedEntry && (
                    <div className="flex flex-col items-center justify-center py-12 text-center text-xs text-[var(--text-muted)]">
                      Select any chunk row to slice, verify CRC-32C, and inspect its payload on demand.
                    </div>
                  )}

                  {selectedEntry && chunkLoading && (
                    <div className="space-y-2.5 py-4">
                      <div className="h-4 w-1/2 rounded bg-[var(--bg-surface-2)] animate-pulse" />
                      <div className="h-28 rounded bg-[var(--bg-surface-2)] animate-pulse" />
                    </div>
                  )}

                  {selectedEntry && chunkError && (
                    <div className="text-xs text-rose-300 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>{chunkError}</span>
                    </div>
                  )}

                  {selectedEntry && chunkData && !chunkLoading && (
                    <>
                      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--border-subtle)]">
                        <div className="min-w-0">
                          <div className="font-mono tabular-nums text-sm font-semibold text-[var(--text-primary)]">
                            {chunkData.tag} #{selectedEntry.index}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            {describeFlags(chunkData.flags)} ·{' '}
                            {chunkData.verified ? 'Verified CRC-32C' : 'Corrupt CRC-32C'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            deferredDownload(
                              `${chunkData.tag.trim().toLowerCase()}-chunk-${selectedEntry.index}.bin`,
                              new Uint8Array(
                                chunkData.verified ? chunkData.rawBytes : chunkData.storedBytes
                              ),
                              'application/octet-stream'
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3 h-3 text-[var(--accent)]" />
                          Save Raw
                        </button>
                      </div>

                      {previewObjectUrl && (
                        <div className="flex items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2">
                          <img
                            src={previewObjectUrl}
                            alt={selectedEntry.label || 'Inspected asset'}
                            referrerPolicy="no-referrer"
                            className="max-h-40 rounded object-contain"
                          />
                        </div>
                      )}

                      {chunkData.parsed !== undefined ? (
                        <pre className="font-mono text-[11px] leading-relaxed text-[var(--text-secondary)] bg-[var(--bg-input)] rounded-md border border-[var(--border-subtle)] p-3 max-h-56 overflow-auto whitespace-pre-wrap break-all">
                          {JSON.stringify(
                            chunkData.parsed,
                            (k, v) =>
                              k === 'bytes' && v instanceof Uint8Array
                                ? `<${v.byteLength} raw bytes>`
                                : v,
                            2
                          ).slice(0, 4000)}
                        </pre>
                      ) : (
                        <pre className="font-mono text-[11px] leading-relaxed text-[var(--text-secondary)] bg-[var(--bg-input)] rounded-md border border-[var(--border-subtle)] p-3 max-h-56 overflow-auto">
                          {formatHexPreview(
                            chunkData.verified ? chunkData.rawBytes : chunkData.storedBytes
                          )}
                        </pre>
                      )}
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
