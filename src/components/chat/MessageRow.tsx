import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PortalMenu } from '../PortalMenu';
import {
  Bookmark,
  BookPlus,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Dices,
  Edit3,
  EyeOff,
  GitBranch,
  MoreHorizontal,
  Pin,
  RotateCcw,
  Star,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  BackendConfig,
  ChatCheckpoint,
  ChatMessage,
  MacroContext,
  UserSettings,
} from '../../types/sable';
import { getActiveMessageText } from '../../core/coreUtils';
import { getCachedMessageDisplay } from '../../core/messageDisplayCache';
import { DEFAULT_REASONING_CONFIG } from '../../core/seedData';
import { getActiveDiceRollConfig, type TackRoomSettings } from '../../core/tackRoom';
import { mergeRegexRules } from '../../core/tackRoomRuntime';
import { AvatarPortrait, getAvatarShapeClass, isPolygonAvatarShape } from '../AvatarPortrait';
import { AttachmentThumb } from '../ChatComposer';
import { ColorfulEditor } from '../ColorfulEditor';
import { DiceRollTopStrip } from './DiceRollMarkers';
import type { FindHighlightOptions } from '../ProseText';
import { StreamingMessageBody } from '../StreamingMessageBody';

export interface MemoizedMessageRowProps {
  msg: ChatMessage;
  messageIndex: number;
  checkpoint?: ChatCheckpoint;
  hasMessagesAfterCheckpoint?: boolean;
  isSearchMatch?: boolean;
  findHighlight?: FindHighlightOptions;
  activeLayoutId?: string;
  disableContentVisibility?: boolean;
  threadId: string;
  isLastAssistant: boolean;
  canDeleteMessage: boolean;
  isStreaming: boolean;
  isStreamingRow: boolean;
  isEditing: boolean;
  editingDraft: string;
  characterName: string;
  characterAvatar: string;
  personaName: string;
  personaAvatar: string;
  macroCtx: MacroContext;
  lastMessageAt?: number;
  settings: UserSettings;
  reasoningCfg: typeof DEFAULT_REASONING_CONFIG;
  effectiveTackRoom?: TackRoomSettings;
  effectiveRegexRules?: import('../../types/sable').RegexRule[];
  onStartEdit: (msgId: string, rawText: string) => void;
  onEditingDraftChange: (val: string) => void;
  onCancelEdit: () => void;
  onSaveEdit: (msgId: string, rawText: string) => void;
  onForkAtMessage: (msgId: string) => void;
  onCreateCheckpoint?: (msgId: string) => void;
  onRemoveCheckpoint?: (checkpointId: string) => void;
  onRespawnCheckpoint?: (checkpointId: string) => void;
  onCopyMessage: (resolvedText: string) => void;
  onDeleteMessage: (msgId: string) => void;
  onSwipeMessage: (msgId: string, delta: -1 | 1) => void;
  onDeleteSwipe?: (msgId: string, swipeIdx?: number) => void;
  onToggleStarSwipe?: (msgId: string, swipeIdx?: number) => void;
  onCompareSwipes?: (msg: ChatMessage) => void;
  onTogglePinMessage?: (msgId: string) => void;
  onToggleOocPersist?: (msgId: string) => void;
  onDraftLore?: (resolvedText: string) => void;
  isSpeaking?: boolean;
  onToggleSpeak?: (msgId: string, resolvedText: string) => void;
  onRegenerateLast: (backendOverride?: Partial<BackendConfig>) => void;
  onZoomImage: (img: { src: string; alt: string }) => void;
  tackRoomCallbacks?: import('../TackRoomBlocks').TackRoomBlocksCallbacks;
}

export const MemoizedMessageRow = React.memo<MemoizedMessageRowProps>(
  ({
    msg,
    messageIndex,
    checkpoint,
    hasMessagesAfterCheckpoint = false,
    isSearchMatch = false,
    findHighlight,
    activeLayoutId,
    disableContentVisibility = false,
    threadId,
    isLastAssistant,
    canDeleteMessage,
    isStreaming,
    isStreamingRow,
    isEditing,
    editingDraft,
    characterName,
    characterAvatar,
    personaName,
    personaAvatar,
    macroCtx,
    lastMessageAt,
    settings,
    reasoningCfg,
    effectiveTackRoom,
    effectiveRegexRules: effectiveRegexRulesProp,
    onStartEdit,
    onEditingDraftChange,
    onCancelEdit,
    onSaveEdit,
    onForkAtMessage,
    onCreateCheckpoint,
    onRemoveCheckpoint,
    onRespawnCheckpoint,
    onCopyMessage,
    onDeleteMessage,
    onSwipeMessage,
    onDeleteSwipe,
    onToggleStarSwipe,
    onCompareSwipes,
    onTogglePinMessage,
    onToggleOocPersist,
    onDraftLore,
    isSpeaking = false,
    onToggleSpeak,
    onRegenerateLast,
    onZoomImage,
    tackRoomCallbacks,
  }) => {
    const [confirmDelete, setConfirmDelete] = useState(false);
    const deleteConfirmRef = useRef<HTMLDivElement>(null);
    const [moreMenuOpen, setMoreMenuOpen] = useState(false);
    const moreMenuBtnRef = useRef<HTMLButtonElement>(null);
    const [gestureMenuAnchor, setGestureMenuAnchor] = useState<{
      el: HTMLElement | null;
      point: { x: number; y: number } | null;
    } | null>(null);
    const [swipePreviewX, setSwipePreviewX] = useState(0);
    const longPressTimerRef = useRef<number | null>(null);
    const pointerStartRef = useRef<{ x: number; y: number; pointerType: string } | null>(null);
    const isGesturesMode = settings.bubbleToolsMode === 'gestures';
    const showBubbleNames = settings.showBubbleNames !== false;
    const setGestureMenuPos = (pos: { x: number; y: number } | null) => {
      if (!pos) setGestureMenuAnchor(null);
    };
    useEffect(() => {
      return () => {
        if (longPressTimerRef.current !== null) {
          window.clearTimeout(longPressTimerRef.current);
        }
      };
    }, []);
    useEffect(() => {
      if (!confirmDelete) return;
      const onDown = (e: MouseEvent) => {
        if (deleteConfirmRef.current && !deleteConfirmRef.current.contains(e.target as Node)) {
          setConfirmDelete(false);
        }
      };
      document.addEventListener('mousedown', onDown);
      return () => document.removeEventListener('mousedown', onDown);
    }, [confirmDelete]);
    const isOoc = Boolean(msg.ooc);
    const isUser = msg.role === 'user';
    const rawText = getActiveMessageText(msg);
    const isSwipeStarred = Boolean(msg.starredSwipes?.includes(msg.activeSwipeIndex));
    const activeStats = msg.swipesStats?.[msg.activeSwipeIndex];

    const metaParts: string[] = [];
    if (msg.editedAt) metaParts.push('edited');
    if (settings.showTimestamps) {
      metaParts.push(
        new Date(msg.createdAt).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        })
      );
    }
    if (!isUser && settings.showGenStats && activeStats) {
      const statBits: string[] = [];
      if (activeStats.tps !== undefined) statBits.push(`${activeStats.tps} tok/s`);
      if (activeStats.tokens !== undefined) statBits.push(`${activeStats.tokens}t`);
      if (activeStats.ttftMs !== undefined) statBits.push(`${activeStats.ttftMs}ms`);
      if (statBits.length > 0) metaParts.push(statBits.join(' · '));
    }
    const metaText = metaParts.join(' · ');

    const reasoningEnabled = reasoningCfg.requestReasoning !== false;
    const storedReasoning =
      !isUser && reasoningEnabled
        ? (msg.swipesReasoning?.[msg.activeSwipeIndex] ?? '').trim()
        : '';
    const resolvedTackRoom = effectiveTackRoom ?? settings.tackRoom;
    const effectiveRegexRules = useMemo(
      () => effectiveRegexRulesProp ?? mergeRegexRules(settings.regexRules, resolvedTackRoom),
      [effectiveRegexRulesProp, settings.regexRules, resolvedTackRoom]
    );
    const displayCache = useMemo(
      () =>
        getCachedMessageDisplay({
          msgId: msg.id,
          swipeIndex: msg.activeSwipeIndex ?? 0,
          rawText,
          isUser,
          macroCtx,
          lastMessageAt,
          reasoningEnabled,
          autoParseReasoning: Boolean(reasoningCfg.autoParse),
          reasoningPrefix: reasoningCfg.prefix,
          reasoningSuffix: reasoningCfg.suffix,
          regexRules: effectiveRegexRules,
        }),
      [
        msg.id,
        msg.activeSwipeIndex,
        rawText,
        isUser,
        macroCtx,
        lastMessageAt,
        reasoningEnabled,
        reasoningCfg.autoParse,
        reasoningCfg.prefix,
        reasoningCfg.suffix,
        effectiveRegexRules,
      ]
    );
    const resolvedText = displayCache.resolvedText;
    const parsed = {
      thinking: displayCache.thinking,
      content: displayCache.content,
      isUnclosed: displayCache.isUnclosed,
    };
    const combinedThinking = [storedReasoning, parsed.thinking].filter(Boolean).join('\n\n').trim();
    const rawDisplayBody = displayCache.content;
    const displayBody = displayCache.displayBody;
    const activeDiceRolls = !isOoc && resolvedTackRoom?.enabled
      ? msg.swipesDiceRolls?.[msg.activeSwipeIndex] ?? null
      : null;
    const activeDiceCfg = useMemo(
      () => (activeDiceRolls && activeDiceRolls.length > 0 ? getActiveDiceRollConfig(resolvedTackRoom) : null),
      [activeDiceRolls, resolvedTackRoom]
    );
    const dicePlacement = activeDiceCfg?.markerPlacement ?? 'inline';
    const showDiceMarkers = Boolean(
      activeDiceCfg && activeDiceCfg.showRollBadges && dicePlacement !== 'off' && activeDiceRolls && activeDiceRolls.length > 0
    );
    const showTopDiceStrip = showDiceMarkers && (dicePlacement === 'both' || dicePlacement === 'top');
    const showInlineDiceDividers = showDiceMarkers && (dicePlacement === 'both' || dicePlacement === 'inline');
    const unanchoredDiceRolls = showDiceMarkers && activeDiceRolls
      ? activeDiceRolls.filter((r) => typeof r.anchorCharOffset !== 'number')
      : [];
    const footerDiceRolls = showDiceMarkers && activeDiceRolls
      ? dicePlacement === 'footer'
        ? activeDiceRolls
        : dicePlacement === 'inline'
          ? unanchoredDiceRolls
          : []
      : [];

    const avatarSrc = isOoc ? '' : isUser ? personaAvatar : characterAvatar;
    const displayName = isOoc && !isUser ? 'OOC' : isUser ? personaName : (msg.speakerName || characterName);

    const openGestureMenuFromBubble = (el: HTMLElement | null, point?: { x: number; y: number } | null) => {
      setConfirmDelete(false);
      setGestureMenuAnchor({ el, point: point ?? null });
    };

    const clearLongPress = () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    };

    const handleArticleContextMenu = (e: React.MouseEvent<HTMLElement>) => {
      if (!isGesturesMode || isEditing || isStreamingRow) return;
      e.preventDefault();
      openGestureMenuFromBubble(e.currentTarget, { x: e.clientX, y: e.clientY });
    };

    const handleArticlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
      if (!isGesturesMode || isEditing || isStreamingRow) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, input, textarea, select')) return;
      const articleEl = e.currentTarget;
      pointerStartRef.current = { x: e.clientX, y: e.clientY, pointerType: e.pointerType };
      if (e.pointerType !== 'mouse') {
        clearLongPress();
        longPressTimerRef.current = window.setTimeout(() => {
          longPressTimerRef.current = null;
          openGestureMenuFromBubble(articleEl, null);
        }, 400);
      }
    };

    const handleArticlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
      const start = pointerStartRef.current;
      if (!start || !isGesturesMode || isEditing) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (Math.hypot(dx, dy) > 10) {
        clearLongPress();
      }
      if (!isOoc && !isUser && msg.swipes.length > 1 && !isStreaming) {
        if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.8) {
          setSwipePreviewX(Math.max(-36, Math.min(36, dx * 0.35)));
        } else if (Math.abs(dy) > Math.abs(dx)) {
          setSwipePreviewX(0);
        }
      }
    };

    const handleArticlePointerEnd = (e: React.PointerEvent<HTMLElement>) => {
      clearLongPress();
      const start = pointerStartRef.current;
      pointerStartRef.current = null;
      setSwipePreviewX(0);
      if (!start || !isGesturesMode || isEditing || isStreaming) return;
      if (!isOoc && !isUser && msg.swipes.length > 1) {
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        if (Math.abs(dx) >= 64 && Math.abs(dx) > Math.abs(dy) * 1.8) {
          onSwipeMessage(msg.id, dx < 0 ? 1 : -1);
        }
      }
    };

    return (
      <article
        id={`chat-msg-${msg.id}`}
        data-testid={`message-${msg.role}`}
        onContextMenu={handleArticleContextMenu}
        onPointerDown={handleArticlePointerDown}
        onPointerMove={handleArticlePointerMove}
        onPointerUp={handleArticlePointerEnd}
        onPointerCancel={handleArticlePointerEnd}
        style={
          swipePreviewX !== 0
            ? { transform: `translate3d(${swipePreviewX}px, 0, 0)` }
            : undefined
        }
        className={`stable-msg-row ${
          isUser ? 'stable-msg-user' : 'stable-msg-assistant'
        } group min-w-0 rounded-xl transition-[background-color,transform] duration-150 ${
          isOoc
            ? isUser
              ? 'bg-indigo-950/50 border border-indigo-400/25 px-3.5 py-2.5 ml-3 sm:ml-8'
              : 'px-1.5 py-1'
            : isUser
              ? 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-4 py-3 ml-4 sm:ml-10'
              : 'py-1.5'
        } ${
          isSearchMatch ? 'ring-1 ring-[var(--accent)] bg-[var(--bg-active)]/40 px-2.5' : ''
        } ${
          !disableContentVisibility &&
          !isEditing &&
          !isLastAssistant &&
          !isSearchMatch &&
          !isStreamingRow
            ? '[content-visibility:auto] [contain-intrinsic-size:auto_180px] [contain:layout_style]'
            : '[contain:layout_style]'
        }`}
      >
        {checkpoint && (
          <div
            data-testid="message-checkpoint-marker"
            className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-[var(--accent)]/40 bg-[var(--bg-active)]/70 px-2.5 py-1 text-[11px]"
          >
            <div className="flex items-center gap-1.5 min-w-0 text-[var(--accent)] font-medium">
              <Bookmark className="w-3 h-3 fill-current shrink-0" />
              <span className="truncate">Checkpoint · {checkpoint.name}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {hasMessagesAfterCheckpoint && onRespawnCheckpoint && (
                <button
                  type="button"
                  disabled={isStreaming}
                  onClick={() => onRespawnCheckpoint(checkpoint.id)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-40"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  Respawn
                </button>
              )}
              {onRemoveCheckpoint && (
                <button
                  type="button"
                  onClick={() => onRemoveCheckpoint(checkpoint.id)}
                  aria-label="Remove checkpoint marker"
                  className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--danger)]"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        )}

        <div
          className={
            settings.avatarPlacement === 'side' &&
            settings.avatarShape !== 'none' &&
            (settings.avatarScale ?? 100) > 0
              ? 'flex items-start gap-2.5 min-w-0'
              : 'min-w-0'
          }
        >
          {settings.avatarPlacement === 'side' && settings.avatarShape !== 'none' && (
            <div className="shrink-0 pt-0.5">
              {isOoc && !isUser ? (
                <div className="w-7 h-7 rounded-full border border-indigo-400/45 bg-indigo-500/20 text-indigo-300 flex items-center justify-center">
                  <EyeOff className="w-3.5 h-3.5" />
                </div>
              ) : avatarSrc ? (
                <button
                  type="button"
                  aria-label={`Expand ${displayName} portrait`}
                  onClick={() => onZoomImage({ src: avatarSrc, alt: displayName })}
                  className={`${
                    isPolygonAvatarShape(settings.avatarShape)
                      ? 'rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]'
                      : `${getAvatarShapeClass(settings.avatarShape)} focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]`
                  } cursor-zoom-in transition-transform hover:scale-[1.03]`}
                >
                  <AvatarPortrait
                    src={avatarSrc}
                    name={displayName}
                    shape={settings.avatarShape}
                    fitMode={settings.avatarFitMode}
                    borderStyle={settings.avatarBorderStyle}
                    size="sm"
                    scale={settings.avatarScale ?? 100}
                    forbidExternalMedia={settings.forbidExternalMedia}
                  />
                </button>
              ) : (
                <AvatarPortrait
                  src={isOoc && isUser ? personaAvatar : avatarSrc}
                  name={displayName}
                  shape={settings.avatarShape}
                  fitMode={settings.avatarFitMode}
                  borderStyle={settings.avatarBorderStyle}
                  size="sm"
                  scale={settings.avatarScale ?? 100}
                  forbidExternalMedia={settings.forbidExternalMedia}
                />
              )}
            </div>
          )}

          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-2 min-w-0">
                {settings.avatarPlacement !== 'side' &&
                  settings.avatarShape !== 'none' &&
                  (settings.avatarScale ?? 100) > 0 &&
                  (isOoc && !isUser ? (
                    <div className="w-5 h-5 rounded-full border border-indigo-400/45 bg-indigo-500/20 text-indigo-300 flex items-center justify-center shrink-0">
                      <EyeOff className="w-3 h-3" />
                    </div>
                  ) : avatarSrc ? (
                    <button
                      type="button"
                      aria-label={`Expand ${displayName} portrait`}
                      onClick={() => onZoomImage({ src: avatarSrc, alt: displayName })}
                      className={`shrink-0 ${
                        isPolygonAvatarShape(settings.avatarShape)
                          ? 'rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]'
                          : `${getAvatarShapeClass(settings.avatarShape)} focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]`
                      } cursor-zoom-in transition-transform hover:scale-[1.03]`}
                    >
                      <AvatarPortrait
                        src={avatarSrc}
                        name={displayName}
                        shape={settings.avatarShape}
                        fitMode={settings.avatarFitMode}
                        borderStyle={settings.avatarBorderStyle}
                        size="sm"
                        scale={settings.avatarScale ?? 100}
                        forbidExternalMedia={settings.forbidExternalMedia}
                      />
                    </button>
                  ) : (
                    <AvatarPortrait
                      src={isOoc && isUser ? personaAvatar : avatarSrc}
                      name={displayName}
                      shape={settings.avatarShape}
                      fitMode={settings.avatarFitMode}
                      borderStyle={settings.avatarBorderStyle}
                      size="sm"
                      scale={settings.avatarScale ?? 100}
                      forbidExternalMedia={settings.forbidExternalMedia}
                      className="shrink-0"
                    />
                  ))}
                {showBubbleNames && (
                  <span
                    className={`stable-msg-name font-display text-sm font-semibold truncate ${
                      isOoc && !isUser ? 'text-indigo-200' : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {displayName}
                  </span>
                )}
                {isOoc && isUser && (
                  <span className="rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide bg-indigo-500/20 text-indigo-300 border border-indigo-400/35 shrink-0">
                    OOC
                  </span>
                )}
                {isOoc && msg.oocPersist && (
                  <span
                    title="Persistent OOC note — stays active for the AI even when OOC mode is off"
                    className="rounded px-1.5 py-0.5 text-[9px] font-medium bg-indigo-500/25 text-indigo-200 border border-indigo-400/45 shrink-0"
                  >
                    AI-pinned
                  </span>
                )}
                {!isOoc && msg.pinned && (
                  <Pin
                    aria-label="Pinned message"
                    className="w-3 h-3 text-[var(--accent)] fill-current shrink-0"
                  />
                )}
                {!isOoc && isUser && activeLayoutId === 'relay' && (
                  <CheckCheck
                    aria-label="Delivered"
                    className="w-3.5 h-3.5 text-[#53bdeb] shrink-0"
                  />
                )}
                {!isOoc && settings.showMessageIds && (
                  <span
                    data-testid="message-id-badge"
                    className="font-mono-tabular text-[11px] text-[var(--text-muted)] shrink-0"
                  >
                    #{messageIndex}
                  </span>
                )}
                {metaText && (
                  <span className="text-[11px] text-[var(--text-muted)] truncate">{metaText}</span>
                )}
              </div>

              {!isGesturesMode && (
              <div className="stable-msg-actions flex items-center gap-0.5 sm:opacity-80 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                {Boolean(settings.enableVoiceAndAudio) && onToggleSpeak && (
                  <button
                    type="button"
                    onClick={() => onToggleSpeak(msg.id, displayBody || resolvedText)}
                    aria-label={isSpeaking ? 'Stop reading aloud' : 'Read message aloud'}
                    title={isSpeaking ? 'Stop TTS' : 'Read aloud'}
                    className={`min-h-[32px] min-w-[32px] sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center p-1 rounded-md hover:bg-[var(--bg-hover)] ${
                      isSpeaking
                        ? 'text-[var(--accent)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {isSpeaking ? (
                      <VolumeX className="w-3.5 h-3.5" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
                {isOoc && onToggleOocPersist && (
                  <button
                    type="button"
                    onClick={() => onToggleOocPersist(msg.id)}
                    aria-label={
                      msg.oocPersist
                        ? 'Stop persisting OOC note for AI'
                        : 'Persist OOC note for AI even when OOC mode is off'
                    }
                    aria-pressed={Boolean(msg.oocPersist)}
                    title={
                      msg.oocPersist
                        ? 'Persistent for AI (click to unpin)'
                        : 'Persist for AI even when OOC mode is off'
                    }
                    className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium border transition-colors ${
                      msg.oocPersist
                        ? 'border-indigo-400/60 bg-indigo-500/25 text-indigo-200'
                        : 'border-transparent text-[var(--text-muted)] hover:text-indigo-200 hover:bg-indigo-500/15'
                    }`}
                  >
                    <Pin className={`w-3 h-3 ${msg.oocPersist ? 'fill-current' : ''}`} />
                    <span className="hidden sm:inline">Persist</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isStreamingRow}
                  onClick={() => onCopyMessage(resolvedText)}
                  aria-label="Copy message"
                  title="Copy"
                  className="min-h-[34px] min-w-[34px] sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center p-1.5 sm:p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={isStreamingRow}
                  onClick={() => onStartEdit(msg.id, rawText)}
                  aria-label="Edit message"
                  title="Edit"
                  className="min-h-[34px] min-w-[34px] sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center p-1.5 sm:p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
                {(!isOoc || canDeleteMessage) && (
                  <>
                    <button
                      ref={moreMenuBtnRef}
                      type="button"
                      disabled={isStreamingRow}
                      aria-label="More message actions"
                      aria-haspopup="menu"
                      aria-expanded={moreMenuOpen}
                      title="More actions"
                      onClick={() => {
                        setConfirmDelete(false);
                        setMoreMenuOpen((v) => !v);
                      }}
                      className={`min-h-[34px] min-w-[34px] sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center p-1.5 sm:p-1 rounded-md hover:bg-[var(--bg-hover)] disabled:opacity-40 ${
                        moreMenuOpen
                          ? 'text-[var(--accent)] bg-[var(--bg-hover)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <MoreHorizontal className="w-3.5 h-3.5" />
                    </button>
                    {moreMenuOpen && (
                      <PortalMenu
                        anchorEl={moreMenuBtnRef.current}
                        open={moreMenuOpen}
                        ariaLabel="More message actions"
                        onClose={() => {
                          setMoreMenuOpen(false);
                          setConfirmDelete(false);
                        }}
                        align="end"
                        widthHint={184}
                      >
                        <div className="p-1 text-xs space-y-0.5">
                          {!isOoc && onTogglePinMessage && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setMoreMenuOpen(false);
                                onTogglePinMessage(msg.id);
                              }}
                              className="w-full min-h-[38px] flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                            >
                              <Pin
                                className={`w-3.5 h-3.5 ${
                                  msg.pinned
                                    ? 'text-[var(--accent)] fill-current'
                                    : 'text-[var(--text-muted)]'
                                }`}
                              />
                              <span>{msg.pinned ? 'Unpin' : 'Pin'}</span>
                            </button>
                          )}
                          {!isOoc && onCreateCheckpoint && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setMoreMenuOpen(false);
                                if (checkpoint && onRemoveCheckpoint) {
                                  onRemoveCheckpoint(checkpoint.id);
                                } else {
                                  onCreateCheckpoint(msg.id);
                                }
                              }}
                              className="w-full min-h-[38px] flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                            >
                              <Bookmark
                                className={`w-3.5 h-3.5 ${
                                  checkpoint
                                    ? 'text-[var(--accent)] fill-current'
                                    : 'text-[var(--text-muted)]'
                                }`}
                              />
                              <span>{checkpoint ? 'Remove Checkpoint' : 'Checkpoint'}</span>
                            </button>
                          )}
                          {!isOoc && onDraftLore && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setMoreMenuOpen(false);
                                onDraftLore(displayBody || resolvedText);
                              }}
                              className="w-full min-h-[38px] flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                            >
                              <BookPlus className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                              <span>Add to Lorebook</span>
                            </button>
                          )}
                          {!isOoc && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setMoreMenuOpen(false);
                                onForkAtMessage(msg.id);
                              }}
                              className="w-full min-h-[38px] flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                            >
                              <GitBranch className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                              <span>Branch</span>
                            </button>
                          )}
                          {canDeleteMessage && (
                            <>
                              <div className="my-1 h-px bg-[var(--border-subtle)]" />
                              {confirmDelete ? (
                                <div className="flex items-center justify-between gap-1.5 rounded-lg bg-[var(--danger-bg)] px-2.5 py-1.5">
                                  <span className="font-medium text-[var(--danger)] text-[11px]">
                                    Delete?
                                  </span>
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      aria-label="Confirm delete message"
                                      onClick={() => {
                                        setConfirmDelete(false);
                                        setMoreMenuOpen(false);
                                        onDeleteMessage(msg.id);
                                      }}
                                      className="rounded bg-[var(--danger)] px-2 py-1 text-[10px] font-semibold text-white hover:opacity-90"
                                    >
                                      Yes
                                    </button>
                                    <button
                                      type="button"
                                      aria-label="Cancel delete message"
                                      onClick={() => setConfirmDelete(false)}
                                      className="rounded px-1.5 py-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                    >
                                      No
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  role="menuitem"
                                  aria-label="Delete message"
                                  onClick={() => setConfirmDelete(true)}
                                  className="w-full min-h-[38px] flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Delete</span>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </PortalMenu>
                    )}
                  </>
                )}
              </div>
              )}
            </div>

            {isEditing ? (
              <div className="space-y-2 mt-1.5 min-w-0">
                <ColorfulEditor
                  rows={4}
                  autoFocus
                  value={editingDraft}
                  onChange={onEditingDraftChange}
                  settings={settings}
                  ariaLabel="Edit raw message template"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Supports {'{user}'}, {'{sub}'}, {'{obj}'}, {'{poss}'}, {'{poss_p}'}, {'{ref}'} · &lt;...&gt; hidden in chat
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={onCancelEdit}
                      className="px-2.5 py-1 rounded-lg text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => onSaveEdit(msg.id, editingDraft)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-fg)]"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Save
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div
                className={
                  !isUser
                    ? `min-w-0 ${settings.avatarShape === 'none' || settings.avatarPlacement === 'side' ? 'pl-0' : 'pl-0 sm:pl-8'} space-y-2`
                    : 'min-w-0'
                }
              >
                {(() => {
                  const activeAttachments = msg.swipesAttachments?.[msg.activeSwipeIndex] ?? [];
                  if (activeAttachments.length === 0) return null;
                  return (
                    <div
                      data-testid="message-attachments"
                      className="mb-2 flex flex-wrap gap-2"
                    >
                      {activeAttachments.map((att) => (
                        <div
                          key={att.id}
                          className="w-28 h-28 sm:w-36 sm:h-36 rounded-lg overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-input)] shrink-0"
                        >
                          <AttachmentThumb
                            attachment={att}
                            className="w-full h-full object-cover"
                            onClick={(src, alt) => onZoomImage?.({ src, alt })}
                          />
                        </div>
                      ))}
                    </div>
                  );
                })()}
                {showTopDiceStrip && activeDiceRolls && activeDiceCfg && (
                  <DiceRollTopStrip rolls={activeDiceRolls} config={activeDiceCfg} />
                )}

                <StreamingMessageBody
                  threadId={threadId}
                  messageId={msg.id}
                  activeSwipeIndex={msg.activeSwipeIndex}
                  isUser={isUser}
                  isStreamingRow={isStreamingRow}
                  characterName={characterName}
                  macroCtx={macroCtx}
                  settings={settings}
                  reasoningCfg={reasoningCfg}
                  committedThinking={combinedThinking}
                  committedRawDisplayBody={rawDisplayBody}
                  committedDisplayBody={displayBody}
                  committedIsUnclosed={parsed.isUnclosed}
                  rawMessageText={showInlineDiceDividers ? rawText : undefined}
                  diceRolls={showInlineDiceDividers && activeDiceRolls ? activeDiceRolls : undefined}
                  diceConfig={showInlineDiceDividers && activeDiceCfg ? activeDiceCfg : undefined}
                  effectiveRegexRules={effectiveRegexRules}
                  findHighlight={findHighlight}
                  tackRoomCallbacks={tackRoomCallbacks}
                  onZoomImage={onZoomImage}
                />

                {footerDiceRolls.length > 0 && activeDiceCfg && (
                  <div
                    data-testid="message-dice-rolls"
                    className="mt-2 flex flex-wrap gap-1.5"
                  >
                    {footerDiceRolls.map((rec) => {
                      const tone =
                        rec.outcome === 'crit'
                          ? 'border-emerald-500/60 bg-emerald-500/12 text-[var(--text-primary)]'
                          : rec.outcome === 'success'
                            ? 'border-emerald-500/40 bg-emerald-500/8 text-[var(--text-primary)]'
                            : rec.outcome === 'fumble'
                              ? 'border-[var(--danger)]/60 bg-[var(--danger-bg)] text-[var(--danger)]'
                              : rec.outcome === 'fail'
                                ? 'border-amber-500/50 bg-amber-500/10 text-[var(--text-primary)]'
                                : 'border-[var(--border-strong)] bg-[var(--bg-surface-2)] text-[var(--text-primary)]';
                      const totalTone =
                        rec.outcome === 'crit' || rec.outcome === 'success'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : rec.outcome === 'fumble'
                            ? 'text-[var(--danger)]'
                            : rec.outcome === 'fail'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-[var(--accent)]';
                      return (
                        <div
                          key={rec.id}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] ${tone}`}
                        >
                          <Dices className={`w-3 h-3 shrink-0 ${totalTone}`} />
                          {rec.label && (
                            <span className="font-semibold truncate max-w-[140px]">
                              {rec.label}
                            </span>
                          )}
                          <span className="font-mono text-[10px] opacity-80">
                            {rec.expression}
                          </span>
                          <span className={`font-mono-tabular font-bold ${totalTone}`}>
                            {rec.total}
                          </span>
                          {rec.dc !== undefined && (
                            <span className="font-mono-tabular text-[10px] opacity-80">
                              / DC {rec.dc}
                            </span>
                          )}
                          {activeDiceCfg.showBreakdown && rec.rolls.length > 0 && (
                            <span className="font-mono-tabular text-[10px] opacity-75">
                              [{rec.rolls.join(', ')}
                              {rec.explodedRolls?.length ? ` +${rec.explodedRolls.join('+')}` : ''}]
                              {rec.modifier !== 0
                                ? rec.modifier > 0
                                  ? `+${rec.modifier}`
                                  : rec.modifier
                                : ''}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {!isOoc && !isUser && (msg.swipes.length > 1 || isLastAssistant) && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                    {msg.swipes.length > 1 && (
                      <div className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={isStreaming}
                          onClick={() => onSwipeMessage(msg.id, -1)}
                          aria-label="Previous swipe"
                          className="p-1 rounded hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <span
                          data-testid="swipe-counter"
                          className="font-mono-tabular text-[11px] min-w-[32px] text-center"
                        >
                          {msg.activeSwipeIndex + 1} / {msg.swipes.length}
                        </span>
                        <button
                          type="button"
                          disabled={isStreaming}
                          onClick={() => onSwipeMessage(msg.id, 1)}
                          aria-label="Next swipe"
                          className="p-1 rounded hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                        {onToggleStarSwipe && (
                          <button
                            type="button"
                            disabled={isStreaming}
                            onClick={() => onToggleStarSwipe(msg.id, msg.activeSwipeIndex)}
                            aria-label={isSwipeStarred ? 'Unstar swipe' : 'Star swipe'}
                            title={isSwipeStarred ? 'Unstar swipe' : 'Star favorite swipe'}
                            className={`p-1 rounded hover:bg-[var(--bg-hover)] disabled:opacity-40 ${
                              isSwipeStarred
                                ? 'text-amber-400'
                                : 'text-[var(--text-muted)] hover:text-amber-400'
                            }`}
                          >
                            <Star className={`w-3 h-3 ${isSwipeStarred ? 'fill-current' : ''}`} />
                          </button>
                        )}
                        {settings.showCompareSwipesButton !== false && onCompareSwipes && (
                          <button
                            type="button"
                            disabled={isStreaming}
                            onClick={() => onCompareSwipes(msg)}
                            aria-label="Compare swipes side by side"
                            title="Compare swipes"
                            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                          >
                            <Columns2 className="w-3 h-3" />
                          </button>
                        )}
                        {onDeleteSwipe && (
                          <button
                            type="button"
                            disabled={isStreaming || msg.swipes.length <= 1}
                            onClick={() => onDeleteSwipe(msg.id, msg.activeSwipeIndex)}
                            aria-label="Delete this swipe"
                            title="Delete this swipe"
                            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-hover)] disabled:opacity-35"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    )}

                    {!isGesturesMode && isLastAssistant && (
                      <button
                        type="button"
                        disabled={isStreaming}
                        onClick={() => onRegenerateLast()}
                        aria-label="Regenerate reply as new swipe"
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] disabled:opacity-40 transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Regenerate
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <PortalMenu
          open={Boolean(isGesturesMode && gestureMenuAnchor)}
          anchorEl={gestureMenuAnchor?.el ?? null}
          anchorPoint={gestureMenuAnchor?.point ?? null}
          align={isUser ? 'end' : 'start'}
          widthHint={224}
          ariaLabel="Message tools menu"
          className="w-56 p-1.5 text-xs space-y-0.5 backdrop-blur-md"
          onClose={() => {
            setGestureMenuAnchor(null);
            setConfirmDelete(false);
          }}
        >
            {isLastAssistant && !isOoc && (
              <div className="space-y-0.5 pb-1 mb-1 border-b border-[var(--border-subtle)]">
                <button
                  type="button"
                  role="menuitem"
                  disabled={isStreaming}
                  onClick={() => {
                    setGestureMenuPos(null);
                    onRegenerateLast();
                  }}
                  className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--accent)] font-medium hover:bg-[var(--bg-hover)] disabled:opacity-40"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>Regenerate</span>
                </button>
              </div>
            )}

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setGestureMenuPos(null);
                onStartEdit(msg.id, rawText);
              }}
              className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Edit3 className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              <span>Edit</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setGestureMenuPos(null);
                onCopyMessage(resolvedText);
              }}
              className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <Copy className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              <span>Copy</span>
            </button>
            {Boolean(settings.enableVoiceAndAudio) && onToggleSpeak && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setGestureMenuPos(null);
                  onToggleSpeak(msg.id, displayBody || resolvedText);
                }}
                className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                {isSpeaking ? (
                  <VolumeX className="w-3.5 h-3.5 text-[var(--accent)]" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                )}
                <span>{isSpeaking ? 'Stop Reading' : 'Read Aloud'}</span>
              </button>
            )}
            {!isOoc && onTogglePinMessage && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setGestureMenuPos(null);
                  onTogglePinMessage(msg.id);
                }}
                className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Pin className={`w-3.5 h-3.5 ${msg.pinned ? 'text-[var(--accent)] fill-current' : 'text-[var(--text-muted)]'}`} />
                <span>{msg.pinned ? 'Unpin' : 'Pin'}</span>
              </button>
            )}
            {!isOoc && onDraftLore && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setGestureMenuPos(null);
                  onDraftLore(displayBody || resolvedText);
                }}
                className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <BookPlus className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <span>Add to Lorebook</span>
              </button>
            )}
            {!isOoc && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setGestureMenuPos(null);
                  onForkAtMessage(msg.id);
                }}
                className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <GitBranch className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <span>Fork Branch</span>
              </button>
            )}
            {!isOoc && onCreateCheckpoint && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setGestureMenuPos(null);
                  if (checkpoint && onRemoveCheckpoint) onRemoveCheckpoint(checkpoint.id);
                  else onCreateCheckpoint(msg.id);
                }}
                className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              >
                <Bookmark className={`w-3.5 h-3.5 ${checkpoint ? 'text-[var(--accent)] fill-current' : 'text-[var(--text-muted)]'}`} />
                <span>{checkpoint ? 'Remove Checkpoint' : 'Set Checkpoint'}</span>
              </button>
            )}
            {!isOoc && !isUser && msg.swipes.length > 1 && (
              <div className="pt-1 mt-1 border-t border-[var(--border-subtle)] space-y-0.5">
                {onToggleStarSwipe && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setGestureMenuPos(null);
                      onToggleStarSwipe(msg.id, msg.activeSwipeIndex);
                    }}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <Star className={`w-3.5 h-3.5 ${isSwipeStarred ? 'text-amber-400 fill-current' : 'text-[var(--text-muted)]'}`} />
                    <span>{isSwipeStarred ? 'Unstar Swipe' : 'Star Swipe'}</span>
                  </button>
                )}
                {settings.showCompareSwipesButton !== false && onCompareSwipes && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setGestureMenuPos(null);
                      onCompareSwipes(msg);
                    }}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <Columns2 className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <span>Compare Swipes</span>
                  </button>
                )}
              </div>
            )}
            {canDeleteMessage && (
              <div className="pt-1 mt-1 border-t border-[var(--border-subtle)]">
                {confirmDelete ? (
                  <div className="flex items-center justify-between gap-1 rounded-lg bg-[var(--danger-bg)] px-2.5 py-1.5">
                    <span className="text-[11px] font-medium text-[var(--danger)]">Delete?</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDelete(false);
                          setGestureMenuPos(null);
                          onDeleteMessage(msg.id);
                        }}
                        className="rounded bg-[var(--danger)] px-2 py-0.5 text-[11px] font-semibold text-white"
                      >
                        Yes
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="rounded px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]"
                      >
                        No
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => setConfirmDelete(true)}
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                )}
              </div>
            )}
        </PortalMenu>
      </article>
    );
  }
);
