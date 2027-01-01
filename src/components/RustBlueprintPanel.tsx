import React, { useEffect, useState } from 'react';
import { Archive, ChevronDown, ChevronRight, Copy, Download, Server } from 'lucide-react';
import { buildZipArchive } from '../core/zipExport';

export interface RustBlueprintFileEntry {
  path: string;
  content: string;
  sizeBytes?: number;
}

interface RustBlueprintPayload {
  cargoToml: string;
  mainRs: string;
  files?: RustBlueprintFileEntry[];
}

interface RustBlueprintPanelProps {
  onDownloadFile: (filename: string, content: string) => void;
  onNotify: (msg: string) => void;
}

function formatKb(bytes?: number, content?: string): string {
  const n = typeof bytes === 'number' && Number.isFinite(bytes) ? bytes : (content?.length ?? 0);
  return `${(n / 1024).toFixed(1)} KB`;
}

/**
 * Collapsible inspector for the modular Rust `axum` companion server blueprint.
 * Supports browsing every module returned in `files[]` with fallback to
 * `Cargo.toml` and `src/main.rs` on older server builds.
 */
export const RustBlueprintPanel: React.FC<RustBlueprintPanelProps> = ({
  onDownloadFile,
  onNotify,
}) => {
  const [open, setOpen] = useState(false);
  const [payload, setPayload] = useState<RustBlueprintPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activePath, setActivePath] = useState<string>('Cargo.toml');
  const [exportingZip, setExportingZip] = useState(false);

  const handleExportAllZip = async () => {
    const list = payload?.files ?? [];
    if (list.length === 0 || exportingZip) return;
    setExportingZip(true);
    try {
      const zipBytes = await buildZipArchive(
        list.map((f) => ({ path: f.path, content: f.content })),
        { rootFolder: 'stable-rust-server' }
      );
      const blob = new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'stable-rust-server.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      onNotify(`Exported ${list.length} files as stable-rust-server.zip`);
    } catch {
      onNotify('Could not build .zip archive in this browser.');
    } finally {
      setExportingZip(false);
    }
  };

  useEffect(() => {
    if (!open || payload || error) return;
    let cancelled = false;
    void (async () => {
      try {
        const { getAccessToken } = await import('../services/storage');
        const token = getAccessToken();
        const headers: Record<string, string> = {};
        if (token) headers['x-stable-token'] = token;
        const resp = await fetch('/api/rust-blueprint', { headers });
        if (
          resp.status === 401 &&
          resp.headers.get('x-stable-auth-required') === '1' &&
          typeof window !== 'undefined'
        ) {
          window.dispatchEvent(new CustomEvent('stable:auth-required'));
        }
        if (!resp.ok) throw new Error('unavailable');
        const data = (await resp.json()) as Partial<RustBlueprintPayload>;
        if (cancelled) return;
        if (typeof data.cargoToml === 'string' && typeof data.mainRs === 'string') {
          const files =
            Array.isArray(data.files) && data.files.length > 0
              ? data.files.filter(
                  (f): f is RustBlueprintFileEntry =>
                    Boolean(f && typeof f.path === 'string' && typeof f.content === 'string')
                )
              : [
                  { path: 'Cargo.toml', content: data.cargoToml, sizeBytes: data.cargoToml.length },
                  { path: 'src/main.rs', content: data.mainRs, sizeBytes: data.mainRs.length },
                ];
          setPayload({ cargoToml: data.cargoToml, mainRs: data.mainRs, files });
          setActivePath(files[0]?.path ?? 'Cargo.toml');
        } else {
          setError(
            'Rust blueprint files are only served by a local Stable server (not static-only hosts).'
          );
        }
      } catch {
        if (!cancelled) {
          setError(
            'Rust blueprint files are served by the Stable Node/Rust backend and are unavailable on static-only hosts.'
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, payload, error]);

  const files = payload?.files ?? [];
  const activeFile = files.find((f) => f.path === activePath) ?? files[0] ?? null;

  return (
    <section
      aria-label="Rust Server Blueprint"
      className="border-t border-[var(--border-subtle)] pt-5"
    >
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
        <button
          type="button"
          data-testid="toggle-rust-blueprint"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-hover)] transition-colors"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Server className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <div className="min-w-0">
              <div className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Rust Server Blueprint
              </div>
              <div className="text-[11px] text-[var(--text-muted)] truncate">
                Modular <code className="font-mono">axum</code> companion crate (
                {files.length > 0 ? `${files.length} files` : 'Cargo.toml & src/*.rs'}).
              </div>
            </div>
          </div>
          {open ? (
            <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          )}
        </button>

        {open && (
          <div className="border-t border-[var(--border-subtle)] p-4 bg-[var(--bg-input)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-[var(--text-muted)]">
                Compile a tiny <code className="font-mono text-[var(--accent)]">axum</code> server
                (~5 MB RAM) to serve Stable&apos;s built <code className="font-mono">dist/</code>{' '}
                bundle and proxy endpoints with zero Node runtime.
              </p>
              {files.length > 0 && (
                <button
                  type="button"
                  data-testid="export-rust-blueprint-zip"
                  disabled={exportingZip}
                  onClick={() => void handleExportAllZip()}
                  className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent)]/60 bg-[var(--bg-active)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Archive className="w-3.5 h-3.5 text-[var(--accent)]" />
                  {exportingZip ? 'Packing...' : `Export all (.zip)`}
                </button>
              )}
            </div>

            {error ? (
              <p className="text-xs text-[var(--text-muted)] py-2">{error}</p>
            ) : !activeFile ? (
              <p className="text-xs text-[var(--text-muted)] py-2">Loading blueprint files...</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-3">
                <div
                  role="tablist"
                  aria-label="Rust crate modules"
                  className="flex md:flex-col gap-1 overflow-x-auto md:overflow-y-auto md:max-h-72 pb-1 md:pb-0"
                >
                  {files.map((entry) => {
                    const selected = entry.path === activeFile.path;
                    return (
                      <button
                        key={entry.path}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => setActivePath(entry.path)}
                        className={`shrink-0 flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-mono transition-colors ${
                          selected
                            ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                            : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <span className="truncate">{entry.path}</span>
                        <span className="tabular-nums text-[10px] text-[var(--text-muted)] shrink-0">
                          {formatKb(entry.sizeBytes, entry.content)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="min-w-0 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono text-[var(--accent)] truncate">
                      {activeFile.path}
                    </span>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                        {formatKb(activeFile.sizeBytes, activeFile.content)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(activeFile.content);
                          onNotify(`Copied ${activeFile.path}`);
                        }}
                        className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Copy
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const base = activeFile.path.split('/').pop() || 'file.rs';
                          onDownloadFile(base, activeFile.content);
                        }}
                        className="inline-flex items-center gap-1 text-[var(--accent)] hover:opacity-80"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download
                      </button>
                    </div>
                  </div>
                  <pre className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-[11px] font-mono text-[var(--text-secondary)] overflow-x-auto max-h-72">
                    {activeFile.content}
                  </pre>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
