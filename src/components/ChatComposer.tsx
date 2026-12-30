import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Loader2, Mic, MicOff, Send, Square, Terminal, X } from 'lucide-react';
import type { MediaCompressionPreset, MessageAttachment } from '../types/sable';
import { compressAvatarFileToBlob } from '../core/media';
import { SLASH_COMMAND_LIST } from '../core/slashCommands';
import { estimateTokensCalibrated } from '../core/tokenEstimator';
import { storeBlobAsAsset, useResolvedAssetUrl } from '../services/assetStore';

const MAX_ATTACHMENTS_PER_MESSAGE = 6;
const SLASH_NEEDS_ARG = new Set(['/send', '/setvar', '/getvar', '/note', '/swipe', '/lore']);

function formatCompactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const AttachmentThumb: React.FC<{
  attachment: MessageAttachment;
  className?: string;
  onClick?: (resolvedUrl: string, alt: string) => void;
}> = ({ attachment, className = 'w-full h-full object-cover', onClick }) => {
  const resolvedUrl = useResolvedAssetUrl(attachment.assetRef);
  if (!resolvedUrl) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[var(--bg-surface-2)] text-[9px] text-[var(--text-muted)]">
        IMG
      </div>
    );
  }
  const alt = attachment.name || 'Attached image';
  return (
    <img
      src={resolvedUrl}
      alt={alt}
      loading="lazy"
      onClick={onClick ? () => onClick(resolvedUrl, alt) : undefined}
      className={`${className} ${onClick ? 'cursor-zoom-in' : ''}`}
    />
  );
};

export interface StarCommandDef {
  trigger: string;
  label: string;
  description: string;
  disabled?: boolean;
  disabledReason?: string;
  needsArg?: boolean;
  run: (arg: string) => void;
}

export interface ChatComposerHandle {
  setText: (value: string | ((prev: string) => string)) => void;
  getText: () => string;
  focus: () => void;
  openAttachImage: () => void;
}

interface ChatComposerProps {
  threadId: string;
  starCommands: StarCommandDef[];
  sendOnEnter: boolean;
  isStreaming: boolean;
  oocMode: boolean;
  oocBusy: boolean;
  isOocStreaming: boolean;
  hasStopOoc: boolean;
  modelKey?: string;
  onStopStreaming: () => void;
  onStopOocStreaming?: () => void;
  onSubmitText: (text: string, attachments?: MessageAttachment[]) => void;
  onNotify: (msg: string) => void;
  leftMenuSlot: React.ReactNode;
  detachLeftMenu?: boolean;
  isRecording?: boolean;
  isTranscribing?: boolean;
  onToggleRecording?: () => void;
  allowAttachments?: boolean;
  mediaCompressionPreset?: MediaCompressionPreset;
  onAttachmentStateChange?: (meta: { count: number; max: number; attaching: boolean }) => void;
}

const draftStorageKey = (tid: string) => `stable.draft.${tid}`;

/**
 * Isolated composer island so typing, draft persistence, textarea auto-resize,
 * history recall, and `*\` command autocomplete never re-render ChatView's
 * message list or memoized rows.
 */
export const ChatComposer = React.memo(
  forwardRef<ChatComposerHandle, ChatComposerProps>(function ChatComposer(
    {
      threadId,
      starCommands,
      sendOnEnter,
      isStreaming,
      oocMode,
      oocBusy,
      isOocStreaming,
      hasStopOoc,
      modelKey,
      onStopStreaming,
      onStopOocStreaming,
      onSubmitText,
      onNotify,
      leftMenuSlot,
      detachLeftMenu = false,
      isRecording = false,
      isTranscribing = false,
      onToggleRecording,
      allowAttachments = true,
      mediaCompressionPreset = 'preserve',
      onAttachmentStateChange,
    },
    ref
  ) {
    const inputHistoryRef = useRef<string[]>([]);
    const historyCursorRef = useRef<number>(-1);
    const historyScratchRef = useRef<string>('');
    const draftsByThreadRef = useRef<Record<string, string>>({});
    const attachmentsByThreadRef = useRef<Record<string, MessageAttachment[]>>({});
    const prevThreadIdRef = useRef<string>(threadId);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [attachments, setAttachments] = useState<MessageAttachment[]>([]);
    const attachmentsRef = useRef<MessageAttachment[]>([]);
    useLayoutEffect(() => {
      attachmentsRef.current = attachments;
    }, [attachments]);
    const [attaching, setAttaching] = useState(false);
    const [dragOver, setDragOver] = useState(false);

    const [text, setText] = useState(() => {
      try {
        return window.localStorage.getItem(draftStorageKey(threadId)) ?? '';
      } catch {
        return '';
      }
    });
    const textRef = useRef(text);
    useLayoutEffect(() => {
      textRef.current = text;
    }, [text]);

    const [cmdDismissedToken, setCmdDismissedToken] = useState<string | null>(null);
    const [cmdActiveIdx, setCmdActiveIdx] = useState(0);

    useImperativeHandle(
      ref,
      () => ({
        setText: (value) => {
          setText((prev) => {
            const next = typeof value === 'function' ? value(prev) : value;
            textRef.current = next;
            return next;
          });
        },
        getText: () => textRef.current,
        focus: () => textareaRef.current?.focus(),
        openAttachImage: () => {
          if (!allowAttachments || oocMode) return;
          fileInputRef.current?.click();
        },
      }),
      [allowAttachments, oocMode]
    );

    // Swap drafts & pending attachments cleanly when switching threads
    useEffect(() => {
      if (prevThreadIdRef.current !== threadId) {
        const prevId = prevThreadIdRef.current;
        draftsByThreadRef.current[prevId] = textRef.current;
        attachmentsByThreadRef.current[prevId] = attachmentsRef.current;
        try {
          if (textRef.current.trim()) {
            window.localStorage.setItem(draftStorageKey(prevId), textRef.current);
          } else {
            window.localStorage.removeItem(draftStorageKey(prevId));
          }
        } catch {
          // ignore quota errors
        }
        prevThreadIdRef.current = threadId;
        let nextDraft = draftsByThreadRef.current[threadId];
        if (nextDraft === undefined) {
          try {
            nextDraft = window.localStorage.getItem(draftStorageKey(threadId)) ?? '';
          } catch {
            nextDraft = '';
          }
        }
        setText(nextDraft);
        setAttachments(attachmentsByThreadRef.current[threadId] ?? []);
        historyCursorRef.current = -1;
        setCmdDismissedToken(null);
      }
    }, [threadId]);

    useEffect(() => {
      attachmentsByThreadRef.current[threadId] = attachments;
      onAttachmentStateChange?.({
        count: attachments.length,
        max: MAX_ATTACHMENTS_PER_MESSAGE,
        attaching,
      });
    }, [attachments, attaching, onAttachmentStateChange, threadId]);

    const addImageFiles = useCallback(
      async (rawFiles: File[]) => {
        if (!allowAttachments || oocMode) return;
        const images = rawFiles.filter((f) => f.type.startsWith('image/'));
        if (images.length === 0) return;
        const current = attachmentsRef.current;
        const remaining = MAX_ATTACHMENTS_PER_MESSAGE - current.length;
        if (remaining <= 0) {
          onNotify(`Maximum ${MAX_ATTACHMENTS_PER_MESSAGE} images per message.`);
          return;
        }
        const batch = images.slice(0, remaining);
        if (images.length > remaining) {
          onNotify(
            `Only attached ${remaining} image${remaining === 1 ? '' : 's'} (max ${MAX_ATTACHMENTS_PER_MESSAGE} per message).`
          );
        }
        setAttaching(true);
        try {
          const added: MessageAttachment[] = [];
          for (const file of batch) {
            const compressed = await compressAvatarFileToBlob(file, mediaCompressionPreset);
            const mime = compressed.type || file.type || 'image/webp';
            const assetRef = await storeBlobAsAsset(compressed, 'attachment', mime);
            added.push({
              id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
              assetRef,
              mime,
              name: file.name || 'image',
              sizeBytes: compressed.size,
            });
          }
          if (added.length > 0) {
            setAttachments((prev) => [...prev, ...added].slice(0, MAX_ATTACHMENTS_PER_MESSAGE));
          }
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Failed to attach image.');
        } finally {
          setAttaching(false);
        }
      },
      [allowAttachments, oocMode, mediaCompressionPreset, onNotify]
    );

    // Debounced draft persistence for active thread
    useEffect(() => {
      draftsByThreadRef.current[threadId] = text;
      const t = window.setTimeout(() => {
        try {
          if (text.trim()) {
            window.localStorage.setItem(draftStorageKey(threadId), text);
          } else {
            window.localStorage.removeItem(draftStorageKey(threadId));
          }
        } catch {
          // ignore
        }
      }, 180);
      return () => window.clearTimeout(t);
    }, [text, threadId]);

    // Auto-resize textarea height cleanly
    useEffect(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = `${Math.min(144, Math.max(38, el.scrollHeight))}px`;
    }, [text]);

    type UnifiedCommandItem =
      | {
          kind: 'star';
          trigger: string;
          label: string;
          description: string;
          disabled?: boolean;
          disabledReason?: string;
          needsArg?: boolean;
          star: StarCommandDef;
        }
      | {
          kind: 'slash';
          trigger: string;
          label: string;
          description: string;
          disabled?: boolean;
          disabledReason?: string;
          needsArg?: boolean;
        };

    const slashCommandItems = useMemo<UnifiedCommandItem[]>(
      () =>
        SLASH_COMMAND_LIST.map((item) => ({
          kind: 'slash',
          trigger: item.cmd,
          label: item.cmd,
          description: item.hint,
          needsArg: SLASH_NEEDS_ARG.has(item.cmd),
        })),
      []
    );

    const activeCommandMatch = useMemo(() => {
      const starMatch = text.match(/(?:^|\s)(\*\\[^\s]*)$/);
      if (starMatch) {
        const token = starMatch[1];
        if (cmdDismissedToken === token) return null;
        const q = token.slice(2).toLowerCase();
        const starItems: UnifiedCommandItem[] = starCommands
          .filter(
            (c) =>
              !q ||
              c.trigger.slice(2).toLowerCase().includes(q) ||
              c.label.toLowerCase().includes(q)
          )
          .map((c) => ({
            kind: 'star',
            trigger: c.trigger,
            label: c.label,
            description: c.description,
            disabled: c.disabled,
            disabledReason: c.disabledReason,
            needsArg: c.needsArg,
            star: c,
          }));
        // When user typed bare "*\", also surface "/" slash commands below so both syntaxes stay discoverable.
        const combined =
          q.length === 0 ? [...starItems, ...slashCommandItems] : starItems;
        return { kind: 'star' as const, token, list: combined };
      }

      const slashMatch = text.match(/(?:^|\|\s*)(\/[a-zA-Z]*)$/);
      if (slashMatch) {
        const token = slashMatch[1];
        if (cmdDismissedToken === token) return null;
        const q = token.slice(1).toLowerCase();
        const list = slashCommandItems.filter(
          (item) =>
            !q ||
            item.trigger.slice(1).toLowerCase().includes(q) ||
            item.description.toLowerCase().includes(q)
        );
        return { kind: 'slash' as const, token, list };
      }

      return null;
    }, [text, cmdDismissedToken, starCommands, slashCommandItems]);

    useEffect(() => {
      setCmdActiveIdx(0);
    }, [activeCommandMatch?.token]);

    const executeExactStarCommand = useCallback(
      (rawInput: string): boolean => {
        const trimmed = rawInput.trim();
        if (!trimmed.startsWith('*\\')) return false;
        const spaceIdx = trimmed.search(/\s/);
        const head = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
        const arg = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();
        const match = starCommands.find((c) => c.trigger.toLowerCase() === head);
        if (!match) return false;
        if (match.disabled) {
          onNotify(match.disabledReason || `${match.trigger} is unavailable right now.`);
          return true;
        }
        setText('');
        draftsByThreadRef.current[threadId] = '';
        match.run(arg);
        return true;
      },
      [starCommands, threadId, onNotify]
    );

    const handleSelectCommand = useCallback(
      (cmd: UnifiedCommandItem, mode: 'run' | 'fill' = 'run') => {
        if (cmd.disabled && mode === 'run') {
          onNotify(cmd.disabledReason || `${cmd.trigger} is unavailable.`);
          return;
        }
        if (cmd.kind === 'slash') {
          const replaceSlash = (nextToken: string) =>
            textRef.current.replace(/(?:^|\|\s*)(\/[a-zA-Z]*)$/, (full, tok) =>
              full.slice(0, full.length - tok.length) + nextToken
            );
          if (mode === 'fill' || cmd.needsArg) {
            const nextVal = textRef.current.match(/(?:^|\s)(\*\\[^\s]*)$/)
              ? textRef.current.replace(/(?:^|\s)(\*\\[^\s]*)$/, (full, tok) =>
                  full.slice(0, full.length - tok.length) + `${cmd.trigger} `
                )
              : replaceSlash(`${cmd.trigger} `);
            setText(nextVal);
            setCmdDismissedToken(null);
            textareaRef.current?.focus();
            return;
          }
          const finalSlashText = textRef.current.match(/(?:^|\s)(\*\\[^\s]*)$/)
            ? cmd.trigger
            : replaceSlash(cmd.trigger);
          setText('');
          draftsByThreadRef.current[threadId] = '';
          setCmdDismissedToken(null);
          onSubmitText(finalSlashText);
          return;
        }
        if (mode === 'fill') {
          const nextVal = textRef.current.replace(/(?:^|\s)(\*\\[^\s]*)$/, (full, tok) =>
            full.slice(0, full.length - tok.length) + `${cmd.trigger} `
          );
          setText(nextVal);
          setCmdDismissedToken(null);
          textareaRef.current?.focus();
          return;
        }
        setText('');
        draftsByThreadRef.current[threadId] = '';
        setCmdDismissedToken(null);
        cmd.star.run('');
      },
      [threadId, onNotify, onSubmitText]
    );

    const handleSend = useCallback(() => {
      const current = textRef.current;
      const pendingAttachments = oocMode ? [] : attachmentsRef.current;
      if (pendingAttachments.length === 0 && executeExactStarCommand(current)) return;
      onSubmitText(current, pendingAttachments.length > 0 ? pendingAttachments : undefined);
      if (current.trim() || pendingAttachments.length > 0) {
        if (current.trim()) {
          const hist = inputHistoryRef.current;
          if (hist[hist.length - 1] !== current) {
            hist.push(current);
            if (hist.length > 50) hist.shift();
          }
        }
        historyCursorRef.current = -1;
        historyScratchRef.current = '';
        setText('');
        draftsByThreadRef.current[threadId] = '';
        if (pendingAttachments.length > 0) {
          setAttachments([]);
          attachmentsByThreadRef.current[threadId] = [];
        }
        try {
          window.localStorage.removeItem(draftStorageKey(threadId));
        } catch {
          // ignore
        }
      }
    }, [executeExactStarCommand, onSubmitText, oocMode, threadId]);

    const wordCount = useMemo(() => {
      const t = text.trim();
      return t ? t.split(/\s+/).length : 0;
    }, [text]);

    return (
      <>
        {/* Unified *\ and / Floating Command Menu */}
        {activeCommandMatch && (
          <div
            role="listbox"
            aria-label="Available commands"
            data-testid="star-command-menu"
            className="absolute bottom-full left-0 right-0 mb-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-2xl z-40 max-h-60 overflow-y-auto space-y-0.5"
          >
            <div className="px-2.5 py-1 flex items-center justify-between text-[10px] text-[var(--text-muted)] border-b border-[var(--border-subtle)] mb-1">
              <span className="inline-flex items-center gap-1 font-medium">
                <Terminal className="w-3 h-3 text-[var(--accent)]" />
                Commands (*\ and /)
              </span>
              <span className="truncate">↑↓ navigate · Enter run/fill · Tab fill · Esc close</span>
            </div>
            {activeCommandMatch.list.length === 0 ? (
              <div className="px-3 py-2 text-xs text-[var(--text-muted)]">
                No command matching &ldquo;{activeCommandMatch.token}&rdquo;
              </div>
            ) : (
              activeCommandMatch.list.map((cmd, idx) => {
                const highlighted = idx === cmdActiveIdx;
                return (
                  <button
                    key={`${cmd.kind}-${cmd.trigger}`}
                    type="button"
                    role="option"
                    aria-selected={highlighted}
                    aria-disabled={cmd.disabled}
                    onMouseEnter={() => setCmdActiveIdx(idx)}
                    onClick={() => handleSelectCommand(cmd, 'run')}
                    className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                      cmd.disabled
                        ? 'opacity-45 cursor-not-allowed text-[var(--text-muted)]'
                        : highlighted
                          ? 'bg-[var(--bg-active)] text-[var(--text-primary)]'
                          : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <code className="font-mono text-[11px] font-semibold text-[var(--accent)] shrink-0">
                        {cmd.trigger}
                      </code>
                      <span className="text-[11px] text-[var(--text-secondary)] truncate">
                        {cmd.disabled && cmd.disabledReason
                          ? cmd.disabledReason
                          : cmd.description}
                      </span>
                    </div>
                    {cmd.needsArg && !cmd.disabled && (
                      <span className="text-[10px] text-[var(--text-muted)] font-mono shrink-0">
                        {cmd.kind === 'slash' ? '<arg>' : '[label]'}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        )}

        {allowAttachments && !oocMode && attachments.length > 0 && (
          <div
            data-testid="composer-attachments-strip"
            className="flex flex-wrap items-center gap-2 pb-1"
          >
            {attachments.map((att) => (
              <div
                key={att.id}
                className="relative group w-16 h-16 rounded-lg overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-input)] shrink-0"
                title={att.name || 'Attached image'}
              >
                <AttachmentThumb attachment={att} />
                {att.sizeBytes ? (
                  <span className="absolute bottom-0 inset-x-0 bg-black/65 px-1 py-0.5 text-[9px] font-mono-tabular text-white/90 text-center truncate">
                    {formatCompactBytes(att.sizeBytes)}
                  </span>
                ) : null}
                <button
                  type="button"
                  aria-label={`Remove ${att.name || 'attachment'}`}
                  onClick={() =>
                    setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                  }
                  className="absolute top-0.5 right-0.5 rounded-full bg-black/75 p-0.5 text-white hover:bg-[var(--danger)] transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className={detachLeftMenu ? 'flex items-end gap-2' : ''}>
          {detachLeftMenu && <div className="shrink-0 mb-0.5">{leftMenuSlot}</div>}
        <div
          onDragOver={(e) => {
            if (!allowAttachments || oocMode) return;
            if (Array.from(e.dataTransfer.types).includes('Files')) {
              e.preventDefault();
              setDragOver(true);
            }
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            setDragOver(false);
            if (!allowAttachments || oocMode) return;
            const files = Array.from(e.dataTransfer.files ?? []);
            if (files.some((f) => f.type.startsWith('image/'))) {
              e.preventDefault();
              void addImageFiles(files);
            }
          }}
          className={`stable-composer-box ${detachLeftMenu ? 'flex-1 min-w-0' : ''} flex items-end gap-1.5 rounded-xl border p-1 transition-colors ${
            dragOver
              ? 'border-[var(--accent)] bg-[var(--bg-active)]/40'
              : oocMode
                ? 'border-indigo-400/50 bg-indigo-950/25 focus-within:border-indigo-400'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] focus-within:border-[var(--accent)]'
          }`}
        >
          {!detachLeftMenu && leftMenuSlot}

          {allowAttachments && !oocMode && (
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                void addImageFiles(files);
              }}
            />
          )}

          <textarea
            ref={textareaRef}
            rows={1}
            value={text}
            onChange={(e) => {
              const nextVal = e.target.value;
              setText(nextVal);
              if (cmdDismissedToken && !nextVal.endsWith(cmdDismissedToken)) {
                setCmdDismissedToken(null);
              }
            }}
            onKeyDown={(e) => {
              if (activeCommandMatch) {
                const list = activeCommandMatch.list;
                if (e.key === 'ArrowDown' && list.length > 0) {
                  e.preventDefault();
                  setCmdActiveIdx((i) => (i + 1) % list.length);
                  return;
                }
                if (e.key === 'ArrowUp' && list.length > 0) {
                  e.preventDefault();
                  setCmdActiveIdx((i) => (i - 1 + list.length) % list.length);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setCmdDismissedToken(activeCommandMatch.token);
                  return;
                }
                if (e.key === 'Tab' && list.length > 0) {
                  e.preventDefault();
                  const picked = list[cmdActiveIdx] ?? list[0];
                  handleSelectCommand(picked, 'fill');
                  return;
                }
                if (e.key === 'Enter' && !e.shiftKey && list.length > 0) {
                  e.preventDefault();
                  const picked = list[cmdActiveIdx] ?? list[0];
                  handleSelectCommand(picked, 'run');
                  return;
                }
              }
              const el = e.currentTarget;
              const hist = inputHistoryRef.current;
              if (
                hist.length > 0 &&
                ((e.altKey && e.key === 'ArrowUp') ||
                  (e.key === 'ArrowUp' && !textRef.current && el.selectionStart === 0))
              ) {
                e.preventDefault();
                if (historyCursorRef.current === -1) {
                  historyScratchRef.current = textRef.current;
                  historyCursorRef.current = hist.length - 1;
                } else if (historyCursorRef.current > 0) {
                  historyCursorRef.current -= 1;
                }
                setText(hist[historyCursorRef.current] ?? '');
                return;
              }
              if (e.altKey && e.key === 'ArrowDown' && historyCursorRef.current !== -1) {
                e.preventDefault();
                if (historyCursorRef.current < hist.length - 1) {
                  historyCursorRef.current += 1;
                  setText(hist[historyCursorRef.current] ?? '');
                } else {
                  historyCursorRef.current = -1;
                  setText(historyScratchRef.current);
                }
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey && sendOnEnter) {
                e.preventDefault();
                handleSend();
              }
            }}
            onPaste={(e) => {
              if (!allowAttachments || oocMode) return;
              const items = Array.from(e.clipboardData?.items ?? []);
              const imageFiles: File[] = [];
              for (const item of items) {
                if (item.kind === 'file' && item.type.startsWith('image/')) {
                  const file = item.getAsFile();
                  if (file) imageFiles.push(file);
                }
              }
              if (imageFiles.length > 0) {
                e.preventDefault();
                void addImageFiles(imageFiles);
              }
            }}
            placeholder={
              oocMode
                ? 'Out of character... (hidden from RP)'
                : dragOver
                  ? 'Drop images to attach...'
                  : 'Message...'
            }
            aria-label="Message composer"
            className="flex-1 max-h-36 min-h-[38px] resize-none bg-transparent px-2 py-2 text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
          />

          {onToggleRecording && !oocMode && (
            <button
              type="button"
              disabled={isTranscribing}
              onClick={onToggleRecording}
              aria-pressed={isRecording}
              aria-label={
                isRecording
                  ? 'Stop voice dictation'
                  : isTranscribing
                    ? 'Transcribing audio...'
                    : 'Dictate message with microphone'
              }
              title={
                isRecording
                  ? 'Stop recording'
                  : isTranscribing
                    ? 'Transcribing speech...'
                    : 'Voice dictation (Whisper STT)'
              }
              className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border transition-colors shrink-0 disabled:opacity-50 ${
                isRecording
                  ? 'border-red-400/70 bg-red-500/20 text-red-300'
                  : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {isRecording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
          )}

          {isStreaming && !oocMode ? (
            <button
              type="button"
              onClick={onStopStreaming}
              aria-label="Stop generating"
              className="min-h-[36px] px-3 rounded-lg bg-[var(--bg-active)] text-xs font-semibold text-[var(--accent)] inline-flex items-center gap-1.5 shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Stop
            </button>
          ) : oocMode && (isOocStreaming || oocBusy) && hasStopOoc ? (
            <button
              type="button"
              onClick={onStopOocStreaming}
              aria-label="Stop OOC reply"
              className="min-h-[36px] px-3 rounded-lg bg-indigo-500/20 border border-indigo-400/40 text-xs font-semibold text-indigo-200 inline-flex items-center gap-1.5 shrink-0 hover:bg-indigo-500/30"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Stop
            </button>
          ) : (
            <button
              type="button"
              disabled={oocMode && oocBusy}
              onClick={handleSend}
              aria-label={oocMode ? 'Send OOC message' : 'Send message'}
              className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50 ${
                oocMode
                  ? 'bg-indigo-500 text-white hover:bg-indigo-400'
                  : 'bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              <span>{oocMode ? (oocBusy || isOocStreaming ? '...' : 'OOC') : 'Send'}</span>
            </button>
          )}
        </div>
        </div>

        {(text.trim().length > 0 || isRecording || isTranscribing) && (
          <div className="flex items-center justify-between px-1 text-[10px] font-mono-tabular text-[var(--text-muted)]">
            <span>
              {isRecording
                ? 'Listening… click mic to transcribe'
                : isTranscribing
                  ? 'Transcribing audio…'
                  : `${wordCount} words · ~${estimateTokensCalibrated(text, modelKey)} tok`}
            </span>
            <span>Type *\ or / for commands</span>
          </div>
        )}
      </>
    );
  })
);
