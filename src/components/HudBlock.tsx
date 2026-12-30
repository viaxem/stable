import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, SlidersHorizontal } from 'lucide-react';
import { parseScopedHudBlock, type SafeHtmlAst } from '../core/safeHtml';
import { SafeMedia } from './SafeMedia';

interface HudBlockProps {
  rawContent: string;
  label?: string;
  variables?: Record<string, string>;
  forbidExternalMedia?: boolean;
  onImageClick?: (src: string, alt: string) => void;
  defaultOpen?: boolean;
}

function getHudTagClass(tag: string): string | undefined {
  switch (tag) {
    case 'table':
      return 'w-full border-collapse text-xs my-1.5';
    case 'th':
      return 'text-left font-semibold border-b border-[var(--border-subtle)] px-2 py-1 text-[var(--text-primary)]';
    case 'td':
      return 'border-b border-[var(--border-subtle)]/60 px-2 py-1 text-[var(--text-secondary)]';
    case 'hr':
      return 'my-2 border-0 border-t border-[var(--border-subtle)]';
    case 'details':
      return 'my-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 px-2.5 py-1.5';
    case 'summary':
      return 'cursor-pointer text-xs font-medium text-[var(--text-primary)] select-none';
    case 'a':
      return 'text-[var(--accent)] underline hover:opacity-80';
    case 'code':
      return 'font-mono text-[0.88em] rounded px-1 py-0.5 bg-[var(--bg-surface)] border border-[var(--border-subtle)]';
    case 'pre':
      return 'font-mono text-[0.85em] rounded p-2 bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-x-auto';
    default:
      return undefined;
  }
}

function renderHudAst(
  nodes: SafeHtmlAst[],
  keyPrefix: string,
  onImageClick?: (src: string, alt: string) => void
): React.ReactNode[] {
  return nodes.map((node, i) => {
    const key = `${keyPrefix}-${i}`;
    if (node.kind === 'text') return node.text;

    if (node.attrs['data-testid'] === 'blocked-external-media') {
      return (
        <span
          key={key}
          data-testid="blocked-external-media"
          className="my-1 inline-flex items-center gap-1 rounded border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] italic text-[var(--text-muted)]"
        >
          {renderHudAst(node.children, key, onImageClick)}
        </span>
      );
    }

    if (node.tag === 'img' && typeof node.attrs.src === 'string') {
      return (
        <SafeMedia
          key={key}
          rawUrl={node.attrs.src}
          alt={typeof node.attrs.alt === 'string' ? node.attrs.alt : ''}
          onImageClick={onImageClick}
          style={node.style}
        />
      );
    }

    if (node.tag === 'video') {
      const directSrc = typeof node.attrs.src === 'string' ? node.attrs.src : '';
      if (!directSrc) return null;
      return (
        <SafeMedia
          key={key}
          rawUrl={directSrc}
          forceVideo
          onImageClick={onImageClick}
          style={node.style}
        />
      );
    }

    const props: Record<string, unknown> = {
      key,
      ...node.attrs,
    };
    const cls = getHudTagClass(node.tag);
    if (cls) props.className = cls;
    if (node.style && Object.keys(node.style).length > 0) {
      props.style = node.style;
    }
    if (node.tag === 'a') {
      props.onClick = (e: React.MouseEvent) => e.stopPropagation();
    }
    if (node.tag === 'br' || node.tag === 'hr') {
      return React.createElement(node.tag, props);
    }
    return React.createElement(
      node.tag,
      props,
      ...renderHudAst(node.children, key, onImageClick)
    );
  });
}

/**
 * Pure-React renderer for fenced ```hud / ```status blocks.
 * Scoped `<style>` rules and `{{getvar::key}}` bindings are parsed inertly and
 * applied directly to React element `style` props — zero `<style>` injection
 * and zero `dangerouslySetInnerHTML`.
 */
export const HudBlock: React.FC<HudBlockProps> = React.memo(({
  rawContent,
  label = 'Status',
  variables,
  forbidExternalMedia,
  onImageClick,
  defaultOpen = true,
}) => {
  const [open, setOpen] = useState(defaultOpen);

  const parsed = useMemo(
    () => parseScopedHudBlock(rawContent, { variables, forbidExternalMedia }),
    [rawContent, variables, forbidExternalMedia]
  );

  if (parsed.ast.length === 0) return null;

  return (
    <div
      data-testid="hud-block"
      className="stable-hud my-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)]/85 overflow-hidden text-xs leading-normal text-[var(--text-secondary)]"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full min-h-[36px] flex items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-[var(--bg-hover)]/60 transition-colors"
      >
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
          <SlidersHorizontal className="w-3 h-3 text-[var(--accent)]" />
          <span>{label}</span>
        </span>
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        )}
      </button>
      {open && (
        <div className="px-3 pb-3 pt-1.5 border-t border-[var(--border-subtle)]/70 min-w-0 overflow-x-auto">
          {renderHudAst(parsed.ast, 'hud', onImageClick)}
        </div>
      )}
    </div>
  );
});
