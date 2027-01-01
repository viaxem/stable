import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  GitBranch,
  LocateFixed,
  Maximize2,
  MessageSquare,
  RotateCcw,
  Users,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AvatarShape, CharacterCard, ChatThread } from '../types/sable';
import { formatRelativeTime } from '../core/characters';
import { getChatTreeThreads, getThreadDisplayName } from '../core/chatTree';
import {
  ROOT_H,
  ROOT_W,
  computeMessageRootsLayout,
} from '../core/chatTreeLayout';
import { getActiveMessageText } from '../core/coreUtils';
import { AvatarPortrait, StackedRoomAvatars } from './AvatarPortrait';

interface ChatTreeCanvasProps {
  activeThread: ChatThread;
  activeCharacter: CharacterCard;
  allThreads: ChatThread[];
  allCharacters: CharacterCard[];
  avatarShape: AvatarShape;
  forbidExternalMedia?: boolean;
  onSelectThread: (threadId: string) => void;
  onJumpToMessage?: (msgId: string, swipeIdx?: number, threadId?: string) => void;
  onRespawnThread?: (threadId: string, checkpointId?: string) => void;
}

interface ThreadNode {
  thread: ChatThread;
  x: number;
  y: number;
  depth: number;
  parentId?: string;
}

const NODE_W = 244;
const NODE_H = 114;
const H_GAP = 72;
const V_GAP = 32;

function computeThreadLayout(
  scopedThreads: ChatThread[],
  activeIsGroup: boolean
): {
  nodes: ThreadNode[];
  edges: Array<{ from: ThreadNode; to: ThreadNode }>;
  width: number;
  height: number;
} {
  const byId = new Map(scopedThreads.map((t) => [t.id, t]));
  const childrenMap = new Map<string, ChatThread[]>();
  const roots: ChatThread[] = [];

  for (const t of scopedThreads) {
    if (t.parentChatId && byId.has(t.parentChatId)) {
      const list = childrenMap.get(t.parentChatId) ?? [];
      list.push(t);
      childrenMap.set(t.parentChatId, list);
    } else {
      roots.push(t);
    }
  }

  roots.sort((a, b) => {
    if (!activeIsGroup && Boolean(a.isGroup) !== Boolean(b.isGroup)) {
      return a.isGroup ? 1 : -1;
    }
    return b.updatedAt - a.updatedAt;
  });

  for (const [, list] of childrenMap) {
    list.sort((a, b) => a.updatedAt - b.updatedAt);
  }

  const positioned: ThreadNode[] = [];
  const nodeById = new Map<string, ThreadNode>();
  let cursorRow = 0;

  const placeSubtree = (thread: ChatThread, depth: number): number => {
    const kids = childrenMap.get(thread.id) ?? [];
    let y: number;

    if (kids.length === 0) {
      y = 32 + cursorRow * (NODE_H + V_GAP);
      cursorRow += 1;
    } else {
      const childYs = kids.map((k) => placeSubtree(k, depth + 1));
      y = Math.round((childYs[0] + childYs[childYs.length - 1]) / 2);
    }

    const x = 32 + depth * (NODE_W + H_GAP);
    const node: ThreadNode = {
      thread,
      x,
      y,
      depth,
      parentId: thread.parentChatId && byId.has(thread.parentChatId) ? thread.parentChatId : undefined,
    };
    positioned.push(node);
    nodeById.set(thread.id, node);
    return y;
  };

  let prevWasGroup: boolean | null = null;
  for (const r of roots) {
    if (!activeIsGroup && prevWasGroup !== null && prevWasGroup !== Boolean(r.isGroup)) {
      cursorRow += 0.45;
    }
    placeSubtree(r, 0);
    prevWasGroup = Boolean(r.isGroup);
  }

  const edges: Array<{ from: ThreadNode; to: ThreadNode }> = [];
  for (const node of positioned) {
    if (node.parentId) {
      const parent = nodeById.get(node.parentId);
      if (parent) edges.push({ from: parent, to: node });
    }
  }

  const maxX = positioned.reduce((m, n) => Math.max(m, n.x + NODE_W), 320);
  const maxY = positioned.reduce((m, n) => Math.max(m, n.y + NODE_H), 220);

  return { nodes: positioned, edges, width: maxX + 48, height: maxY + 48 };
}

export const ChatTreeCanvas: React.FC<ChatTreeCanvasProps> = ({
  activeThread,
  activeCharacter,
  allThreads,
  allCharacters,
  avatarShape,
  forbidExternalMedia = false,
  onSelectThread,
  onJumpToMessage,
  onRespawnThread,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const panRafRef = useRef<number | null>(null);
  const pendingPanRef = useRef<{ x: number; y: number } | null>(null);
  const cancelPendingPan = () => {
    if (panRafRef.current !== null) {
      cancelAnimationFrame(panRafRef.current);
      panRafRef.current = null;
    }
    if (pendingPanRef.current) {
      const next = pendingPanRef.current;
      pendingPanRef.current = null;
      setPan(next);
    }
  };
  useEffect(() => {
    return () => {
      if (panRafRef.current !== null) cancelAnimationFrame(panRafRef.current);
    };
  }, []);
  const [viewMode, setViewMode] = useState<'roots' | 'branches'>('roots');
  const [pan, setPan] = useState({ x: 16, y: 12 });
  const [zoom, setZoom] = useState(1);
  const panRef = useRef(pan);
  panRef.current = pan;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    active: boolean;
    startDist: number;
    startZoom: number;
    anchorWorldX: number;
    anchorWorldY: number;
  }>({ active: false, startDist: 0, startZoom: 1, anchorWorldX: 0, anchorWorldY: 0 });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  }>({ active: false, startX: 0, startY: 0, originX: 0, originY: 0, moved: false });

  const scopedThreads = useMemo(
    () => getChatTreeThreads(allThreads, activeThread, activeCharacter.id),
    [allThreads, activeThread, activeCharacter.id]
  );

  const threadLayout = useMemo(
    () => computeThreadLayout(scopedThreads, Boolean(activeThread.isGroup)),
    [scopedThreads, activeThread.isGroup]
  );

  const rootsLayout = useMemo(
    () => computeMessageRootsLayout(activeThread, scopedThreads, allCharacters, activeCharacter.name),
    [activeThread, scopedThreads, allCharacters, activeCharacter.name]
  );

  const activeWidth = viewMode === 'roots' ? rootsLayout.width : threadLayout.width;
  const activeHeight = viewMode === 'roots' ? rootsLayout.height : threadLayout.height;

  const fitView = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    if (viewMode === 'roots') {
      // Keep message roots readable and scrolled toward the active bottom tip when tall or wide
      const scaleX = (rect.width - 32) / Math.max(1, rootsLayout.width);
      const nextZoom = Math.max(0.45, Math.min(1, scaleX));
      const scaledW = rootsLayout.width * nextZoom;
      let nextX = Math.max(12, Math.round((rect.width - scaledW) / 2));
      if (scaledW > rect.width - 24 && rootsLayout.activeTip) {
        const tipCenter = (rootsLayout.activeTip.x + ROOT_W / 2) * nextZoom;
        nextX = Math.min(
          16,
          Math.max(Math.round(rect.width - scaledW - 16), Math.round(rect.width / 2 - tipCenter))
        );
      }
      const overflowY = rootsLayout.height * nextZoom - rect.height;
      const nextY = overflowY > 0 ? Math.round(-overflowY + 12) : 16;
      setZoom(Number(nextZoom.toFixed(2)));
      setPan({ x: nextX, y: nextY });
      return;
    }

    const pad = 28;
    const scaleX = (rect.width - pad) / Math.max(1, threadLayout.width);
    const scaleY = (rect.height - pad) / Math.max(1, threadLayout.height);
    const nextZoom = Math.max(0.45, Math.min(1, Math.min(scaleX, scaleY)));
    const nextX = Math.max(12, Math.round((rect.width - threadLayout.width * nextZoom) / 2));
    const nextY = Math.max(12, Math.round((rect.height - threadLayout.height * nextZoom) / 2));
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({ x: nextX, y: nextY });
  }, [viewMode, rootsLayout.width, rootsLayout.height, rootsLayout.activeTip, threadLayout.width, threadLayout.height]);

  const jumpToActiveTip = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const z = zoomRef.current;
    if (viewMode === 'roots' && rootsLayout.activeTip) {
      const cx = (rootsLayout.activeTip.x + ROOT_W / 2) * z;
      const cy = (rootsLayout.activeTip.y + ROOT_H / 2) * z;
      setPan({ x: Math.round(rect.width / 2 - cx), y: Math.round(rect.height / 2 - cy) });
      return;
    }
    const activeNode = threadLayout.nodes.find((n) => n.thread.id === activeThread.id);
    if (activeNode) {
      const cx = (activeNode.x + NODE_W / 2) * z;
      const cy = (activeNode.y + NODE_H / 2) * z;
      setPan({ x: Math.round(rect.width / 2 - cx), y: Math.round(rect.height / 2 - cy) });
    }
  }, [viewMode, rootsLayout.activeTip, threadLayout.nodes, activeThread.id]);

  useEffect(() => {
    const id = requestAnimationFrame(fitView);
    return () => cancelAnimationFrame(id);
  }, [fitView, activeThread.id, viewMode]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.08 : -0.08;
        setZoom((z) => Math.max(0.45, Math.min(1.6, Number((z + delta).toFixed(2)))));
      } else {
        setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
      }
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  const singleCount = scopedThreads.filter((t) => !t.isGroup).length;
  const roomCount = scopedThreads.filter((t) => t.isGroup).length;
  const regenCount = activeThread.messages.reduce((sum, m, idx) => {
    if (idx === 0 && m.role === 'assistant') return sum;
    return sum + Math.max(0, m.swipes.length - 1);
  }, 0);

  return (
    <div className="flex-1 min-h-0 flex flex-col w-full h-full">
      {/* Compact Edge-to-Edge Toolbar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 sm:px-4 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5 shrink-0">
            <button
              type="button"
              data-testid="tree-mode-roots"
              onClick={() => setViewMode('roots')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                viewMode === 'roots'
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <MessageSquare className="w-3 h-3" />
              Roots
            </button>
            <button
              type="button"
              data-testid="tree-mode-branches"
              onClick={() => setViewMode('branches')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                viewMode === 'branches'
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <GitBranch className="w-3 h-3" />
              Branches
            </button>
          </div>

          <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--accent)] border border-[var(--accent)]/40 rounded px-1.5 py-0.5 shrink-0">
            beta
          </span>

          <div className="hidden sm:block min-w-0">
            <div className="text-[11px] text-[var(--text-muted)] truncate">
              {viewMode === 'roots'
                ? `${activeThread.messages.length} turns · ${regenCount} regen branch${regenCount === 1 ? '' : 'es'} · pinch to zoom`
                : `${singleCount} chat${singleCount === 1 ? '' : 's'} · ${roomCount} room${roomCount === 1 ? '' : 's'} · pinch to zoom`}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.15).toFixed(2))))}
            aria-label="Zoom out canvas"
            className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="px-1.5 font-mono-tabular text-[11px] text-[var(--text-muted)] min-w-[42px] text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
            aria-label="Zoom in canvas"
            className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={jumpToActiveTip}
            aria-label="Jump to active tip"
            title="Center on active message/thread"
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <LocateFixed className="w-3 h-3 text-[var(--accent)]" />
            Tip
          </button>
          <button
            type="button"
            onClick={fitView}
            aria-label="Fit tree to view"
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <Maximize2 className="w-3 h-3" />
            Fit
          </button>
        </div>
      </div>

      {/* Edge-to-Edge Interactive Board */}
      <div
        ref={containerRef}
        data-testid="chat-tree-canvas"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

          if (activePointersRef.current.size === 2) {
            const pts = Array.from(activePointersRef.current.values());
            const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            const rect = e.currentTarget.getBoundingClientRect();
            const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
            const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
            pinchRef.current = {
              active: true,
              startDist: Math.max(12, dist),
              startZoom: zoomRef.current,
              anchorWorldX: (midX - panRef.current.x) / zoomRef.current,
              anchorWorldY: (midY - panRef.current.y) / zoomRef.current,
            };
            dragRef.current.active = false;
            dragRef.current.moved = true;
            return;
          }

          dragRef.current = {
            active: true,
            startX: e.clientX,
            startY: e.clientY,
            originX: panRef.current.x,
            originY: panRef.current.y,
            moved: false,
          };
        }}
        onPointerMove={(e) => {
          if (activePointersRef.current.has(e.pointerId)) {
            activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          }

          if (pinchRef.current.active && activePointersRef.current.size >= 2) {
            const pts = Array.from(activePointersRef.current.values());
            const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            const nextZoom = Math.max(
              0.35,
              Math.min(2.2, Number((pinchRef.current.startZoom * (dist / pinchRef.current.startDist)).toFixed(3)))
            );
            const rect = e.currentTarget.getBoundingClientRect();
            const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
            const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
            const nextPan = {
              x: midX - pinchRef.current.anchorWorldX * nextZoom,
              y: midY - pinchRef.current.anchorWorldY * nextZoom,
            };
            setZoom(nextZoom);
            setPan(nextPan);
            return;
          }

          if (!dragRef.current.active) return;
          const dx = e.clientX - dragRef.current.startX;
          const dy = e.clientY - dragRef.current.startY;
          if (Math.abs(dx) > 4 || Math.abs(dy) > 4) dragRef.current.moved = true;
          pendingPanRef.current = {
            x: dragRef.current.originX + dx,
            y: dragRef.current.originY + dy,
          };
          if (panRafRef.current === null) {
            panRafRef.current = requestAnimationFrame(() => {
              panRafRef.current = null;
              const next = pendingPanRef.current;
              pendingPanRef.current = null;
              if (next) setPan(next);
            });
          }
        }}
        onPointerUp={(e) => {
          activePointersRef.current.delete(e.pointerId);
          if (activePointersRef.current.size < 2) {
            pinchRef.current.active = false;
          }
          dragRef.current.active = false;
          cancelPendingPan();
          if ((e.currentTarget as HTMLElement).hasPointerCapture?.(e.pointerId)) {
            (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
          }
        }}
        onPointerCancel={(e) => {
          activePointersRef.current.delete(e.pointerId);
          pinchRef.current.active = false;
          dragRef.current.active = false;
          cancelPendingPan();
          if ((e.currentTarget as HTMLElement).hasPointerCapture?.(e.pointerId)) {
            (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
          }
        }}
        onPointerLeave={() => {
          if (!containerRef.current?.matches(':active')) {
            dragRef.current.active = false;
          }
        }}
        className="relative flex-1 min-h-0 w-full overflow-hidden bg-[var(--bg-input)] cursor-grab active:cursor-grabbing select-none touch-none"
        style={{
          backgroundImage:
            'radial-gradient(color-mix(in srgb, var(--text-muted) 26%, transparent) 1px, transparent 1px)',
          backgroundSize: `${Math.round(20 * zoom)}px ${Math.round(20 * zoom)}px`,
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
      >
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
            width: activeWidth,
            height: activeHeight,
          }}
          className="relative"
        >
          {viewMode === 'roots' ? (
            <>
              <svg width={activeWidth} height={activeHeight} className="absolute inset-0 pointer-events-none">
                {rootsLayout.edges.map(({ from, to, kind, active }) => {
                  let d = '';
                  let endX = to.x + ROOT_W / 2;
                  let endY = to.y;

                  if (kind === 'horizontal') {
                    const x1 = from.x + ROOT_W;
                    const y1 = from.y + ROOT_H / 2;
                    endX = to.x;
                    endY = to.y + ROOT_H / 2;
                    d = `M ${x1} ${y1} L ${endX} ${endY}`;
                  } else if (kind === 'fork') {
                    const x1 = from.x + ROOT_W / 2;
                    const y1 = from.y + ROOT_H;
                    endX = to.x + ROOT_W / 2;
                    endY = to.y;
                    const midY = Math.round((y1 + endY) / 2);
                    d = `M ${x1} ${y1} L ${x1} ${midY} L ${endX} ${midY} L ${endX} ${endY}`;
                  } else {
                    const x1 = from.x + ROOT_W / 2;
                    const y1 = from.y + ROOT_H;
                    endX = to.x + ROOT_W / 2;
                    endY = to.y;
                    if (Math.abs(x1 - endX) < 1) {
                      d = `M ${x1} ${y1} L ${endX} ${endY}`;
                    } else {
                      const cy = (y1 + endY) / 2;
                      d = `M ${x1} ${y1} C ${x1} ${cy}, ${endX} ${cy}, ${endX} ${endY}`;
                    }
                  }

                  return (
                    <g key={`${from.id}->${to.id}`}>
                      {active && (
                        <path
                          d={d}
                          fill="none"
                          stroke="var(--accent)"
                          strokeWidth={6}
                          opacity={0.18}
                          strokeLinecap="round"
                        />
                      )}
                      <path
                        d={d}
                        fill="none"
                        stroke={active ? 'var(--accent)' : 'var(--border-strong)'}
                        strokeWidth={active ? 2.4 : 1.5}
                        strokeDasharray={kind === 'fork' ? '4 3' : undefined}
                        opacity={active ? 0.96 : 0.7}
                      />
                      <circle
                        cx={endX}
                        cy={endY}
                        r={active ? 3.5 : 2.8}
                        fill={active ? 'var(--accent)' : 'var(--text-muted)'}
                      />
                    </g>
                  );
                })}
              </svg>

              {rootsLayout.nodes.map((node) => {
                const isEllipsis = node.role === 'ellipsis';
                return (
                  <button
                    key={node.id}
                    type="button"
                    disabled={isEllipsis && !node.isForkHead}
                    style={{ left: node.x, top: node.y, width: ROOT_W, height: ROOT_H }}
                    onClick={() => {
                      if (dragRef.current.moved) return;
                      if (node.msgId && onJumpToMessage) {
                        onJumpToMessage(node.msgId, node.swipeIdx, node.threadId);
                      } else {
                        onSelectThread(node.threadId);
                      }
                    }}
                    className={`absolute rounded-xl border px-2.5 py-2 text-left transition-colors flex flex-col justify-between shadow-md ${
                      isEllipsis
                        ? 'border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)]/70 text-[var(--text-muted)]'
                        : node.isActivePath
                          ? node.role === 'user'
                            ? 'border-[var(--accent)]/70 bg-[var(--bg-surface)] hover:border-[var(--accent)]'
                            : 'border-[var(--accent)] bg-[var(--bg-active)] hover:brightness-105'
                          : 'border-[var(--border-strong)] bg-[var(--bg-surface)]/90 opacity-85 hover:opacity-100 hover:border-[var(--accent)]/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5 min-w-0">
                      <span className="font-mono-tabular text-[10px] font-semibold text-[var(--accent)] truncate">
                        {node.label}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {node.isCheckpoint && (
                          <Bookmark className="w-3 h-3 text-[var(--accent)] fill-current" />
                        )}
                        {node.isForkHead && (
                          <span className="text-[9px] uppercase font-semibold text-[var(--text-muted)]">
                            Fork
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="text-[11px] leading-snug text-[var(--text-secondary)] line-clamp-2">
                      {node.snippet}
                    </p>
                  </button>
                );
              })}
            </>
          ) : (
            <>
              <svg width={activeWidth} height={activeHeight} className="absolute inset-0 pointer-events-none">
                {threadLayout.edges.map(({ from, to }) => {
                  const x1 = from.x + NODE_W;
                  const y1 = from.y + NODE_H / 2;
                  const x2 = to.x;
                  const y2 = to.y + NODE_H / 2;
                  const cx = (x1 + x2) / 2;
                  const isActiveEdge = to.thread.id === activeThread.id || from.thread.id === activeThread.id;
                  return (
                    <g key={`${from.thread.id}->${to.thread.id}`}>
                      <path
                        d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                        fill="none"
                        stroke={isActiveEdge ? 'var(--accent)' : 'var(--border-strong)'}
                        strokeWidth={isActiveEdge ? 2.2 : 1.5}
                        strokeDasharray={to.thread.forkedFromMessageId ? undefined : '4 3'}
                        opacity={isActiveEdge ? 0.95 : 0.75}
                      />
                      <circle
                        cx={x2}
                        cy={y2}
                        r={3.5}
                        fill={isActiveEdge ? 'var(--accent)' : 'var(--text-muted)'}
                      />
                    </g>
                  );
                })}
              </svg>

              {threadLayout.nodes.map(({ thread, x, y }) => {
                const isActive = thread.id === activeThread.id;
                const isRoom = Boolean(thread.isGroup);
                const title = getThreadDisplayName(thread, allCharacters);
                const members = isRoom
                  ? (thread.groupMemberIds ?? [])
                      .map((id) => allCharacters.find((c) => c.id === id))
                      .filter((c): c is CharacterCard => Boolean(c))
                  : [];
                const checkpoints = thread.checkpoints ?? [];
                const lastMsg = thread.messages[thread.messages.length - 1];
                const snippet = lastMsg
                  ? getActiveMessageText(lastMsg).slice(0, 72)
                  : thread._summaryOnly && thread.lastMessagePreview
                    ? thread.lastMessagePreview.slice(0, 72)
                    : 'Empty chat';
                const msgCount = thread._summaryOnly
                  ? (thread.messageCount ?? 0)
                  : thread.messages.length;

                return (
                  <div
                    key={thread.id}
                    style={{ left: x, top: y, width: NODE_W, minHeight: NODE_H }}
                    className={`absolute rounded-xl border p-2.5 shadow-lg transition-colors flex flex-col justify-between ${
                      isActive
                        ? 'border-[var(--accent)] bg-[var(--bg-active)] ring-2 ring-[var(--accent)]/30'
                        : 'border-[var(--border-strong)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/70'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (dragRef.current.moved) return;
                        onSelectThread(thread.id);
                      }}
                      className="text-left w-full space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${
                            isRoom
                              ? 'bg-[var(--accent)]/20 text-[var(--accent)]'
                              : 'bg-[var(--bg-surface-2)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {isRoom ? (
                            <>
                              <Users className="w-2.5 h-2.5" />
                              Room ({members.length})
                            </>
                          ) : (
                            'Single'
                          )}
                        </span>
                        <div className="flex items-center gap-1.5 text-[10px] font-mono-tabular text-[var(--text-muted)]">
                          <span>{msgCount} msgs</span>
                          <span>·</span>
                          <span>{formatRelativeTime(thread.updatedAt)}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 min-w-0">
                        {isRoom && members.length > 0 ? (
                          <StackedRoomAvatars
                            members={members}
                            shape={avatarShape}
                            size="xs"
                            forbidExternalMedia={forbidExternalMedia}
                          />
                        ) : (() => {
                          const threadChar =
                            allCharacters.find((c) => c.id === thread.characterId) ?? activeCharacter;
                          return (
                            <AvatarPortrait
                              src={threadChar.avatar}
                              name={threadChar.name}
                              shape={avatarShape}
                              size="xs"
                              forbidExternalMedia={forbidExternalMedia}
                              className="shrink-0"
                            />
                          );
                        })()}
                        <div className="min-w-0 flex-1">
                          <div className="font-display text-xs font-semibold text-[var(--text-primary)] truncate">
                            {title}
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)] truncate">
                            {snippet}
                          </div>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center justify-between gap-1.5 pt-1.5 mt-1 border-t border-[var(--border-subtle)]/70">
                      {checkpoints.length > 0 ? (
                        <div className="flex items-center gap-1 min-w-0 overflow-hidden">
                          <Bookmark className="w-3 h-3 text-[var(--accent)] shrink-0 fill-current" />
                          <span className="text-[10px] font-medium text-[var(--accent)] truncate">
                            {checkpoints[checkpoints.length - 1].name}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[10px] text-[var(--text-muted)] truncate">
                          {thread.parentChatId ? 'Branched timeline' : isActive ? 'Current timeline' : 'Root timeline'}
                        </span>
                      )}

                      {checkpoints.length > 0 && onRespawnThread && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRespawnThread(thread.id, checkpoints[checkpoints.length - 1].id);
                          }}
                          title="Auto-fork current messages and rewind to checkpoint"
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--accent)]/50 bg-[var(--bg-input)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-fg)] shrink-0 transition-colors"
                        >
                          <RotateCcw className="w-2.5 h-2.5" />
                          Respawn
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
