import React, { useEffect, useRef, useState } from 'react';
import {
  Bold,
  Check,
  Code,
  Eye,
  Heading2,
  Italic,
  List,
  Minus,
  PenLine,
  Quote,
  X,
} from 'lucide-react';
import { estimateTokensCalibrated as estimateTokens } from '../core/tokenEstimator';
import {
  containsSafeHtmlTags,
  parseCreatorNotesHtml,
  type SafeHtmlAst,
} from '../core/safeHtml';
import { parseInlineMarkdown, type InlineMdNode } from '../core/inlineMarkdown';
import { SafeMedia } from './SafeMedia';

interface RichTextEditorModalProps {
  title: string;
  initialValue: string;
  placeholder?: string;
  monospace?: boolean;
  forbidExternalMedia?: boolean;
  onSave: (value: string) => void;
  onClose: () => void;
}

function renderMediaNode(params: {
  rawUrl: string;
  alt?: string;
  href?: string;
  forceVideo?: boolean;
  forbidExternalMedia: boolean;
  onImageClick?: (src: string, alt: string) => void;
  key: string;
}): React.ReactNode {
  return (
    <SafeMedia
      key={params.key}
      rawUrl={params.rawUrl}
      alt={params.alt}
      href={params.href}
      forceVideo={params.forceVideo}
      forbidExternalMedia={params.forbidExternalMedia}
      onImageClick={params.onImageClick}
    />
  );
}

function getSafeTagClass(tag: string, hasImageClick: boolean): string | undefined {
  switch (tag) {
    case 'h1':
    case 'h2':
      return 'font-display text-base font-semibold text-[var(--text-primary)] pt-1';
    case 'h3':
      return 'font-display text-sm font-semibold text-[var(--text-primary)] pt-1';
    case 'h4':
    case 'h5':
    case 'h6':
      return 'font-display text-xs font-semibold text-[var(--text-primary)] pt-0.5';
    case 'hr':
      return 'border-[var(--border-subtle)] my-2';
    case 'blockquote':
      return 'border-l-2 border-[var(--accent)]/60 pl-2.5 italic text-[var(--text-muted)] my-1';
    case 'details':
      return 'my-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 px-2.5 py-1.5';
    case 'summary':
      return 'cursor-pointer font-medium text-[var(--text-primary)] select-none';
    case 'a':
      return 'text-[var(--accent)] underline hover:opacity-80 break-all';
    case 'code':
      return 'rounded bg-[var(--bg-surface-2)] px-1 py-0.5 font-mono text-[11px] text-[var(--accent)]';
    case 'pre':
      return 'my-1.5 overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] p-2 font-mono text-[11px]';
    case 'strong':
    case 'b':
      return 'font-semibold text-[var(--text-primary)]';
    case 'em':
    case 'i':
      return 'italic text-[var(--accent-soft)]';
    case 'ul':
      return 'list-disc pl-4 space-y-0.5 my-1';
    case 'ol':
      return 'list-decimal pl-4 space-y-0.5 my-1';
    case 'table':
      return 'my-1.5 w-full border-collapse text-[11px]';
    case 'th':
      return 'border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] px-2 py-1 text-left font-semibold text-[var(--text-primary)]';
    case 'td':
      return 'border border-[var(--border-subtle)] px-2 py-1';
    case 'img':
      return `my-1.5 block max-w-full max-h-72 rounded-lg border border-[var(--border-subtle)] object-contain ${
        hasImageClick ? 'cursor-zoom-in hover:border-[var(--accent)] transition-colors' : ''
      }`;
    case 'video':
      return 'my-1.5 block max-w-full max-h-72 rounded-lg border border-[var(--border-subtle)] bg-black/30';
    case 'mark':
      return 'rounded bg-[var(--bg-active)] px-0.5 text-[var(--text-primary)]';
    default:
      return undefined;
  }
}

function renderSafeHtmlAst(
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
          className="my-1.5 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-2.5 py-1.5 text-[11px] italic text-[var(--text-muted)]"
        >
          {renderSafeHtmlAst(node.children, key, onImageClick)}
        </span>
      );
    }

    const props: Record<string, unknown> = {
      key,
      ...node.attrs,
    };
    const cls = getSafeTagClass(node.tag, Boolean(onImageClick));
    if (cls) props.className = cls;
    if (node.style && Object.keys(node.style).length > 0) {
      props.style = node.style;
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
      const sourceChild = node.children.find(
        (c): c is Extract<SafeHtmlAst, { kind: 'element' }> =>
          c.kind === 'element' && c.tag === 'source' && typeof c.attrs.src === 'string'
      );
      const videoSrc = directSrc || (sourceChild ? String(sourceChild.attrs.src) : '');
      if (videoSrc) {
        return (
          <SafeMedia
            key={key}
            rawUrl={videoSrc}
            forceVideo
            onImageClick={onImageClick}
            style={node.style}
          />
        );
      }
      return null;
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
      ...renderSafeHtmlAst(node.children, key, onImageClick)
    );
  });
}

function renderInlineAstNodes(
  ast: InlineMdNode[],
  keyPrefix: string,
  forbidExternalMedia: boolean,
  onImageClick?: (src: string, alt: string) => void
): React.ReactNode[] {
  return ast.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.kind) {
      case 'text':
        return node.text;
      case 'code':
        return (
          <code
            key={key}
            className="rounded bg-[var(--bg-surface-2)] px-1 py-0.5 font-mono text-[11px] text-[var(--accent)]"
          >
            {node.text}
          </code>
        );
      case 'bold':
        return (
          <strong key={key} className="font-semibold text-[var(--text-primary)]">
            {renderInlineAstNodes(node.children, key, forbidExternalMedia, onImageClick)}
          </strong>
        );
      case 'italic':
        return (
          <em key={key} className="italic text-[var(--accent-soft)]">
            {renderInlineAstNodes(node.children, key, forbidExternalMedia, onImageClick)}
          </em>
        );
      case 'quote':
        return (
          <span key={key} className="text-[var(--text-primary)]">
            &ldquo;
            {renderInlineAstNodes(node.children, key, forbidExternalMedia, onImageClick)}
            &rdquo;
          </span>
        );
      case 'link':
        return (
          <a
            key={key}
            href={node.href}
            target={node.href.startsWith('#') ? undefined : '_blank'}
            rel={node.href.startsWith('#') ? undefined : 'noopener noreferrer'}
            onClick={(e) => e.stopPropagation()}
            className="text-[var(--accent)] underline hover:opacity-80 break-all"
          >
            {renderInlineAstNodes(node.children, key, forbidExternalMedia, onImageClick)}
          </a>
        );
      case 'media':
        return renderMediaNode({
          rawUrl: node.rawUrl,
          alt: node.alt,
          href: node.href,
          forceVideo: node.forceVideo,
          forbidExternalMedia,
          onImageClick,
          key,
        });
    }
  });
}

function renderInlineMarkdown(
  line: string,
  keyPrefix: string,
  options?: {
    forbidExternalMedia?: boolean;
    onImageClick?: (src: string, alt: string) => void;
    depth?: number;
  }
): React.ReactNode[] {
  const forbidExternalMedia = Boolean(options?.forbidExternalMedia);
  const onImageClick = options?.onImageClick;
  const ast = parseInlineMarkdown(line, options?.depth ?? 0);
  return renderInlineAstNodes(ast, keyPrefix, forbidExternalMedia, onImageClick);
}

export const SimpleMarkdownPreview: React.FC<{
  content: string;
  emptyText?: string;
  forbidExternalMedia?: boolean;
  onImageClick?: (src: string, alt: string) => void;
}> = ({
  content,
  emptyText = 'Nothing written yet.',
  forbidExternalMedia = false,
  onImageClick,
}) => {
  if (!content.trim()) {
    return <p className="text-xs italic text-[var(--text-muted)]">{emptyText}</p>;
  }
  if (containsSafeHtmlTags(content) && typeof DOMParser !== 'undefined') {
    const ast = parseCreatorNotesHtml(content, { forbidExternalMedia });
    return (
      <div className="relative overflow-hidden break-words space-y-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
        {renderSafeHtmlAst(ast, 'sh', onImageClick)}
      </div>
    );
  }
  const inlineOpts = { forbidExternalMedia, onImageClick };
  const lines = content.split('\n');
  return (
    <div className="space-y-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1.5" />;
        if (/^---+$/.test(trimmed)) {
          return <hr key={i} className="border-[var(--border-subtle)] my-2" />;
        }
        if (trimmed.startsWith('### ')) {
          return (
            <h4 key={i} className="font-display text-xs font-semibold text-[var(--text-primary)] pt-1">
              {renderInlineMarkdown(trimmed.slice(4), `h3-${i}`, inlineOpts)}
            </h4>
          );
        }
        if (trimmed.startsWith('## ')) {
          return (
            <h3 key={i} className="font-display text-sm font-semibold text-[var(--text-primary)] pt-1">
              {renderInlineMarkdown(trimmed.slice(3), `h2-${i}`, inlineOpts)}
            </h3>
          );
        }
        if (trimmed.startsWith('# ')) {
          return (
            <h2 key={i} className="font-display text-base font-semibold text-[var(--text-primary)] pt-1">
              {renderInlineMarkdown(trimmed.slice(2), `h1-${i}`, inlineOpts)}
            </h2>
          );
        }
        if (trimmed.startsWith('> ')) {
          return (
            <blockquote
              key={i}
              className="border-l-2 border-[var(--accent)]/60 pl-2.5 italic text-[var(--text-muted)]"
            >
              {renderInlineMarkdown(trimmed.slice(2), `bq-${i}`, inlineOpts)}
            </blockquote>
          );
        }
        if (/^[-*]\s+/.test(trimmed)) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span className="text-[var(--accent)] leading-relaxed">&bull;</span>
              <span className="flex-1">
                {renderInlineMarkdown(trimmed.replace(/^[-*]\s+/, ''), `li-${i}`, inlineOpts)}
              </span>
            </div>
          );
        }
        return <div key={i}>{renderInlineMarkdown(line, `p-${i}`, inlineOpts)}</div>;
      })}
    </div>
  );
};

export const RichTextEditorModal: React.FC<RichTextEditorModalProps> = ({
  title,
  initialValue,
  placeholder,
  monospace = false,
  forbidExternalMedia = false,
  onSave,
  onClose,
}) => {
  const [value, setValue] = useState(initialValue);
  const [markdownPreview, setMarkdownPreview] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!markdownPreview) {
      textareaRef.current?.focus();
    }
  }, [markdownPreview]);

  const applyWrap = (prefix: string, suffix = '', fallback = 'text') => {
    const el = textareaRef.current;
    if (!el) return;
    setMarkdownPreview(false);
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const selected = value.slice(start, end);
    const inner = selected || fallback;
    const next = `${value.slice(0, start)}${prefix}${inner}${suffix}${value.slice(end)}`;
    setValue(next);
    requestAnimationFrame(() => {
      el.focus();
      const selStart = start + prefix.length;
      el.setSelectionRange(selStart, selStart + inner.length);
    });
  };

  const applyLinePrefix = (prefix: string) => {
    const el = textareaRef.current;
    if (!el) return;
    setMarkdownPreview(false);
    const start = el.selectionStart ?? value.length;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const next = `${value.slice(0, lineStart)}${prefix}${value.slice(lineStart)}`;
    setValue(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + prefix.length);
    });
  };

  const insertToken = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) return;
    setMarkdownPreview(false);
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = `${value.slice(0, start)}${snippet}${value.slice(end)}`;
    setValue(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + snippet.length, start + snippet.length);
    });
  };

  const tokens = estimateTokens(value);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${title}`}
      data-testid="expanded-field-editor-modal"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-5"
      onClick={onClose}
    >
      <div
        className="stable-modal-panel w-full max-w-3xl h-[88dvh] flex flex-col rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-header)]">
          <div className="min-w-0 flex items-baseline gap-2">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)] truncate">
              {title}
            </h2>
            <span className="font-mono-tabular text-[11px] text-[var(--text-muted)] shrink-0">
              {tokens} {tokens === 1 ? 'token' : 'tokens'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title} editor`}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Formatting Toolbar + Markdown Toggle */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-2)]">
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              title="Bold"
              aria-label="Bold"
              onClick={() => applyWrap('**', '**', 'bold')}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Bold className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Italic"
              aria-label="Italic"
              onClick={() => applyWrap('*', '*', 'italic')}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Italic className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Quote"
              aria-label="Quote"
              onClick={() => applyWrap('"', '"', 'dialogue')}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Quote className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Monospace / Code"
              aria-label="Code"
              onClick={() => applyWrap('`', '`', 'code')}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Code className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Heading"
              aria-label="Heading"
              onClick={() => applyLinePrefix('## ')}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Heading2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Bullet list"
              aria-label="Bullet list"
              onClick={() => applyLinePrefix('- ')}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="Divider"
              aria-label="Divider"
              onClick={() => insertToken('\n---\n')}
              className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>

            <span className="h-4 w-px bg-[var(--border-subtle)] mx-1" aria-hidden="true" />

            <button
              type="button"
              onClick={() => insertToken('{{char}}')}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] hover:text-[var(--accent)]"
            >
              {'{{char}}'}
            </button>
            <button
              type="button"
              onClick={() => insertToken('{{user}}')}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] hover:text-[var(--accent)]"
            >
              {'{{user}}'}
            </button>
          </div>

          <button
            type="button"
            data-testid="expanded-editor-markdown-toggle"
            aria-pressed={markdownPreview}
            onClick={() => setMarkdownPreview((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              markdownPreview
                ? 'border-[var(--accent)] bg-[var(--bg-active)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {markdownPreview ? (
              <>
                <PenLine className="w-3 h-3" />
                Write
              </>
            ) : (
              <>
                <Eye className="w-3 h-3" />
                Markdown
              </>
            )}
          </button>
        </div>

        {/* Editor or Markdown Preview */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 bg-[var(--bg-input)]">
          {markdownPreview ? (
            <div data-testid="expanded-editor-preview" className="min-h-full">
              <SimpleMarkdownPreview
                content={value}
                emptyText={`Nothing in ${title.toLowerCase()} yet.`}
                forbidExternalMedia={forbidExternalMedia}
              />
            </div>
          ) : (
            <textarea
              ref={textareaRef}
              data-testid="expanded-editor-textarea"
              value={value}
              placeholder={placeholder}
              onChange={(e) => setValue(e.target.value)}
              className={`w-full h-full min-h-[260px] resize-none bg-transparent text-xs sm:text-sm leading-relaxed text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none ${
                monospace ? 'font-mono' : ''
              }`}
            />
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-header)]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="expanded-editor-done-btn"
            onClick={() => onSave(value)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <Check className="w-3.5 h-3.5" />
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
