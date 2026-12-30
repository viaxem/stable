import type { CharacterCard, ChatMessage, ChatThread } from '../types/sable';
import { getThreadDisplayName } from './chatTree';

export interface RootNode {
  id: string;
  threadId: string;
  threadName: string;
  msgId?: string;
  msgIndex: number;
  role: 'user' | 'assistant' | 'system' | 'ellipsis';
  label: string;
  snippet: string;
  swipeIdx?: number;
  swipeCount?: number;
  col: number;
  row: number;
  isActivePath: boolean;
  isActiveSwipe?: boolean;
  isCheckpoint?: boolean;
  isForkHead?: boolean;
  x: number;
  y: number;
  parentId?: string;
}

export type RootEdgeKind = 'vertical' | 'horizontal' | 'fork';

export interface RootEdge {
  from: RootNode;
  to: RootNode;
  kind: RootEdgeKind;
  active: boolean;
}

export const ROOT_W = 196;
export const ROOT_H = 74;
export const ROOT_HGAP = 36;
export const ROOT_VGAP = 42;
const CANVAS_PAD = 32;

function summarizeSnippet(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '(empty)';
  return clean.length > 62 ? `${clean.slice(0, 62)}…` : clean;
}

function getVisibleRpMessages(thread: ChatThread): ChatMessage[] {
  return thread.messages.filter((m) => !m.ooc);
}

function resolveForkSourceMessageId(
  parentThread: ChatThread,
  forkThread: ChatThread
): string | null {
  const rawId = forkThread.forkedFromMessageId;
  if (!rawId) return null;
  const rpMsgs = getVisibleRpMessages(parentThread);
  if (rpMsgs.some((m) => m.id === rawId)) return rawId;
  // If forked right after an OOC message, walk backwards to the nearest RP message.
  const rawIdx = parentThread.messages.findIndex((m) => m.id === rawId);
  if (rawIdx < 0) return null;
  for (let i = rawIdx - 1; i >= 0; i -= 1) {
    if (!parentThread.messages[i].ooc) {
      return parentThread.messages[i].id;
    }
  }
  return null;
}

interface PendingForkPlacement {
  forkThread: ChatThread;
  originNode: RootNode;
  forkStartIdx: number;
  forkStartRow: number;
}

/**
 * Builds a vertical-continuation + horizontal-swipe message tree:
 * - Story turns advance vertically (`|`), dropping directly down from whichever
 *   swipe (`activeSwipeIndex`) the conversation continued from.
 * - Swipes / regens span horizontally (`---`) left-to-right on the same row.
 * - Forked child threads step out to clean non-overlapping columns on the right.
 */
export function computeMessageRootsLayout(
  activeThread: ChatThread,
  scopedThreads: ChatThread[],
  allCharacters: CharacterCard[],
  charName: string
): {
  nodes: RootNode[];
  edges: RootEdge[];
  width: number;
  height: number;
  activeTip?: { x: number; y: number };
} {
  const byId = new Map(scopedThreads.map((t) => [t.id, t]));
  const forksByParent = new Map<string, ChatThread[]>();
  for (const t of scopedThreads) {
    if (t.parentChatId && byId.has(t.parentChatId)) {
      const list = forksByParent.get(t.parentChatId) ?? [];
      list.push(t);
      forksByParent.set(t.parentChatId, list);
    }
  }

  // Walk up to the root ancestor of the active thread so sibling timelines sit together
  let rootThread = activeThread;
  const visitedAnc = new Set<string>([rootThread.id]);
  while (
    rootThread.parentChatId &&
    byId.has(rootThread.parentChatId) &&
    !visitedAnc.has(rootThread.parentChatId)
  ) {
    rootThread = byId.get(rootThread.parentChatId)!;
    visitedAnc.add(rootThread.id);
  }

  const nodes: RootNode[] = [];
  const nodeMap = new Map<string, RootNode>();
  const edges: RootEdge[] = [];
  const visitedThreads = new Set<string>();
  const rowMaxCol = new Map<number, number>();
  let activeTip: { x: number; y: number } | undefined;

  const markCell = (col: number, row: number) => {
    const prev = rowMaxCol.get(row);
    if (prev === undefined || col > prev) {
      rowMaxCol.set(row, col);
    }
  };

  const getMaxColFromRow = (fromRow: number): number => {
    let max = -1;
    for (const [r, c] of rowMaxCol.entries()) {
      if (r >= fromRow && c > max) max = c;
    }
    return max;
  };

  const placeChain = (
    thread: ChatThread,
    startIndex: number,
    initialParentNode: RootNode | undefined,
    initialEdgeKind: RootEdgeKind,
    startRow: number,
    startCol: number,
    isForkStart: boolean
  ) => {
    if (visitedThreads.has(thread.id)) return;
    visitedThreads.add(thread.id);

    const visibleMsgs = getVisibleRpMessages(thread);
    const cpSet = new Set((thread.checkpoints ?? []).map((cp) => cp.messageId));
    const childForks = forksByParent.get(thread.id) ?? [];
    const forksByMsgId = new Map<string, ChatThread[]>();
    for (const f of childForks) {
      const resolvedId = resolveForkSourceMessageId(thread, f) ?? '__end__';
      const arr = forksByMsgId.get(resolvedId) ?? [];
      arr.push(f);
      forksByMsgId.set(resolvedId, arr);
    }

    const total = visibleMsgs.length;
    const isActiveThread = thread.id === activeThread.id;
    const threadLabel = getThreadDisplayName(thread, allCharacters);

    // Keep very long chats responsive by folding middle unturned segments
    const keepIdxSet = new Set<number>();
    for (let i = startIndex; i < total; i += 1) {
      const m = visibleMsgs[i];
      if (
        i < startIndex + 2 ||
        i >= total - 28 ||
        m.swipes.length > 1 ||
        cpSet.has(m.id) ||
        forksByMsgId.has(m.id)
      ) {
        keepIdxSet.add(i);
      }
    }

    let prevNode = initialParentNode;
    let nextEdgeKind: RootEdgeKind = initialEdgeKind;
    let row = startRow;
    let baseCol = startCol;
    let lastWasSkipped = false;
    const pendingForks: PendingForkPlacement[] = [];

    for (let i = startIndex; i < total; i += 1) {
      if (!keepIdxSet.has(i)) {
        if (!lastWasSkipped) {
          const skipCol = Math.max(baseCol, (rowMaxCol.get(row) ?? -1) + 1);
          const skipId = `${thread.id}:skip:${i}`;
          const skipNode: RootNode = {
            id: skipId,
            threadId: thread.id,
            threadName: threadLabel,
            msgIndex: i,
            role: 'ellipsis',
            label: 'Earlier turns folded',
            snippet: 'Click a nearby node to jump',
            col: skipCol,
            row,
            isActivePath: isActiveThread,
            x: CANVAS_PAD + skipCol * (ROOT_W + ROOT_HGAP),
            y: CANVAS_PAD + row * (ROOT_H + ROOT_VGAP),
            parentId: prevNode?.id,
          };
          markCell(skipCol, row);
          nodes.push(skipNode);
          nodeMap.set(skipId, skipNode);
          if (prevNode) {
            edges.push({
              from: prevNode,
              to: skipNode,
              kind: nextEdgeKind,
              active: isActiveThread,
            });
          }
          prevNode = skipNode;
          baseCol = skipCol;
          nextEdgeKind = 'vertical';
          row += 1;
          lastWasSkipped = true;
        }
        continue;
      }
      lastWasSkipped = false;

      const msg = visibleMsgs[i];
      const speaker = msg.role === 'user' ? 'You' : msg.speakerName || charName;
      const swipeCount = Math.max(1, msg.swipes.length);
      const activeSwipeIdx = Math.max(0, Math.min(msg.activeSwipeIndex, swipeCount - 1));
      const rowStartCol = Math.max(baseCol, (rowMaxCol.get(row) ?? -1) + 1);
      const swipeNodes: RootNode[] = [];

      for (let sIdx = 0; sIdx < swipeCount; sIdx += 1) {
        const col = rowStartCol + sIdx;
        const isActiveSwipe = sIdx === activeSwipeIdx;
        const nodeId = `${thread.id}:m:${msg.id}:s:${sIdx}`;
        const label =
          sIdx === 0
            ? `#${i} · ${speaker}`
            : `#${i} · Regen ${sIdx}`;
        const node: RootNode = {
          id: nodeId,
          threadId: thread.id,
          threadName: threadLabel,
          msgId: msg.id,
          msgIndex: i,
          role: msg.role,
          label,
          snippet: summarizeSnippet(msg.swipes[sIdx] ?? ''),
          swipeIdx: sIdx,
          swipeCount,
          col,
          row,
          isActivePath: isActiveThread && isActiveSwipe,
          isActiveSwipe,
          isCheckpoint: isActiveSwipe && cpSet.has(msg.id),
          isForkHead: isForkStart && i === startIndex && sIdx === 0,
          x: CANVAS_PAD + col * (ROOT_W + ROOT_HGAP),
          y: CANVAS_PAD + row * (ROOT_H + ROOT_VGAP),
          parentId: sIdx === 0 ? prevNode?.id : swipeNodes[sIdx - 1]?.id,
        };
        markCell(col, row);
        nodes.push(node);
        nodeMap.set(nodeId, node);
        swipeNodes.push(node);

        if (sIdx === 0 && prevNode) {
          edges.push({
            from: prevNode,
            to: node,
            kind: nextEdgeKind,
            active: isActiveThread,
          });
        } else if (sIdx > 0) {
          edges.push({
            from: swipeNodes[sIdx - 1],
            to: node,
            kind: 'horizontal',
            active: isActiveThread && sIdx <= activeSwipeIdx,
          });
        }
      }

      const activeNode = swipeNodes[activeSwipeIdx] ?? swipeNodes[0];
      if (isActiveThread && activeNode) {
        activeTip = { x: activeNode.x, y: activeNode.y };
      }

      const forksHere = forksByMsgId.get(msg.id) ?? [];
      for (const forkThread of forksHere) {
        const forkRpMsgs = getVisibleRpMessages(forkThread);
        const forkedMsg = forkRpMsgs[i];
        const originSwipeIdx = forkedMsg
          ? Math.max(0, Math.min(forkedMsg.activeSwipeIndex, swipeNodes.length - 1))
          : activeSwipeIdx;
        const originNode = swipeNodes[originSwipeIdx] ?? activeNode;
        pendingForks.push({
          forkThread,
          originNode,
          forkStartIdx: Math.min(i + 1, forkRpMsgs.length),
          forkStartRow: row + 1,
        });
      }

      // Next story message drops directly beneath whichever swipe was active!
      prevNode = activeNode;
      baseCol = activeNode.col;
      nextEdgeKind = 'vertical';
      row += 1;
    }

    // Any forks without a matched messageId
    for (const forkThread of forksByMsgId.get('__end__') ?? []) {
      if (prevNode) {
        pendingForks.push({
          forkThread,
          originNode: prevNode,
          forkStartIdx: 0,
          forkStartRow: row,
        });
      }
    }

    // Lay out child forks after this entire chain finishes so forks cleanly clear all turns below
    for (const item of pendingForks) {
      const forkRpMsgs = getVisibleRpMessages(item.forkThread);
      const forkCol = Math.max(
        item.originNode.col + 1,
        getMaxColFromRow(item.forkStartRow) + 1
      );
      if (item.forkStartIdx < forkRpMsgs.length) {
        placeChain(
          item.forkThread,
          item.forkStartIdx,
          item.originNode,
          'fork',
          item.forkStartRow,
          forkCol,
          true
        );
      } else {
        const emptyId = `${item.forkThread.id}:empty`;
        const forkLabel = getThreadDisplayName(item.forkThread, allCharacters);
        const emptyNode: RootNode = {
          id: emptyId,
          threadId: item.forkThread.id,
          threadName: forkLabel,
          msgIndex: item.forkStartIdx,
          role: 'ellipsis',
          label: forkLabel,
          snippet: 'New branch ready',
          col: forkCol,
          row: item.forkStartRow,
          isActivePath: item.forkThread.id === activeThread.id,
          isForkHead: true,
          x: CANVAS_PAD + forkCol * (ROOT_W + ROOT_HGAP),
          y: CANVAS_PAD + item.forkStartRow * (ROOT_H + ROOT_VGAP),
          parentId: item.originNode.id,
        };
        markCell(forkCol, item.forkStartRow);
        nodes.push(emptyNode);
        nodeMap.set(emptyId, emptyNode);
        edges.push({
          from: item.originNode,
          to: emptyNode,
          kind: 'fork',
          active: item.forkThread.id === activeThread.id,
        });
        if (item.forkThread.id === activeThread.id) {
          activeTip = { x: emptyNode.x, y: emptyNode.y };
        }
      }
    }
  };

  placeChain(rootThread, 0, undefined, 'vertical', 0, 0, false);

  const maxX = nodes.reduce((m, n) => Math.max(m, n.x + ROOT_W), 320);
  const maxY = nodes.reduce((m, n) => Math.max(m, n.y + ROOT_H), 260);
  return { nodes, edges, width: maxX + 48, height: maxY + 64, activeTip };
}
