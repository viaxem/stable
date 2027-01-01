/**
 * Pure message windowing helpers for keeping long chat threads responsive.
 * Works cleanly with native CSS `content-visibility: auto` paint virtualization
 * and scroll-height-anchored prepend pagination.
 */

export const MIN_CHAT_WINDOW_SIZE = 60;
export const DEFAULT_CHAT_WINDOW_SIZE = 60;
export const CHAT_WINDOW_STEP = 60;
export const AUTO_LOAD_TOP_THRESHOLD_PX = 240;

/** Preset choices for initial visible messages in chat (0 = All). */
export const CHAT_WINDOW_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 60, label: '60 messages' },
  { value: 120, label: '120 messages' },
  { value: 200, label: '200 messages' },
  { value: 500, label: '500 messages' },
  { value: 0, label: 'All messages' },
];

/**
 * Normalizes a persisted or user-entered chat window size.
 * Returns `0` for "All", otherwise clamps finite values to `>= 60`.
 */
export function normalizeChatWindowSize(value: unknown): number {
  if (value === 0 || value === '0' || value === 'all' || value === Number.POSITIVE_INFINITY) {
    return 0;
  }
  const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(num)) return DEFAULT_CHAT_WINDOW_SIZE;
  if (num < 0) return MIN_CHAT_WINDOW_SIZE;
  if (num === 0) return 0;
  return Math.max(MIN_CHAT_WINDOW_SIZE, Math.floor(num));
}

/**
 * Resolves the effective initial visible message count for a thread of length `totalMessages`.
 */
export function resolveEffectiveWindowSize(
  setting: number | undefined,
  totalMessages: number
): number {
  const normalized = normalizeChatWindowSize(setting);
  if (normalized === 0) {
    return Number.isFinite(totalMessages) && totalMessages > 0 ? Math.floor(totalMessages) : DEFAULT_CHAT_WINDOW_SIZE;
  }
  return normalized;
}

export interface ChatWindowRange {
  start: number;
  end: number;
  hiddenEarlier: number;
  hiddenLater: number;
  visibleCount: number;
}

/**
 * Computes a clamped `[start, end)` window anchored to the bottom of a message list.
 */
export function computeTailChatWindow(
  totalMessages: number,
  visibleCount: number
): ChatWindowRange {
  const safeTotal =
    Number.isFinite(totalMessages) && totalMessages > 0 ? Math.floor(totalMessages) : 0;
  const safeVisible =
    Number.isFinite(visibleCount) && visibleCount >= 1
      ? Math.floor(visibleCount)
      : visibleCount === Number.POSITIVE_INFINITY
        ? Math.max(1, safeTotal)
        : 1;
  const start = Math.max(0, safeTotal - safeVisible);
  return {
    start,
    end: safeTotal,
    hiddenEarlier: start,
    hiddenLater: 0,
    visibleCount: safeTotal - start,
  };
}

/**
 * Expands `currentVisibleCount` only as far as needed to ensure `targetIndex`
 * (0-based from start of conversation) is visible with a small buffer above it.
 */
export function expandWindowForIndex(
  totalMessages: number,
  currentVisibleCount: number,
  targetIndex: number,
  paddingAbove = 10
): number {
  const safeTotal =
    Number.isFinite(totalMessages) && totalMessages > 0 ? Math.floor(totalMessages) : 0;
  const safeCurrent =
    Number.isFinite(currentVisibleCount) && currentVisibleCount >= 0
      ? Math.floor(currentVisibleCount)
      : DEFAULT_CHAT_WINDOW_SIZE;
  if (
    safeTotal === 0 ||
    !Number.isFinite(targetIndex) ||
    targetIndex < 0 ||
    targetIndex >= safeTotal
  ) {
    return safeCurrent;
  }
  const safePad =
    Number.isFinite(paddingAbove) && paddingAbove > 0 ? Math.floor(paddingAbove) : 0;
  const neededFromEnd = safeTotal - Math.floor(targetIndex) + safePad;
  return Math.max(safeCurrent, Math.min(safeTotal, neededFromEnd));
}

/**
 * Computes the next scrollTop after prepending older messages so the user's
 * visual anchor never jumps upward.
 */
export function computeAnchoredScrollTop(
  prevScrollHeight: number,
  prevScrollTop: number,
  nextScrollHeight: number
): number {
  const safePrevTop =
    Number.isFinite(prevScrollTop) && prevScrollTop > 0 ? prevScrollTop : 0;
  if (!Number.isFinite(prevScrollHeight) || !Number.isFinite(nextScrollHeight)) {
    return safePrevTop;
  }
  const delta = nextScrollHeight - prevScrollHeight;
  if (delta <= 0) return safePrevTop;
  return Math.max(0, safePrevTop + delta);
}

/**
 * True when the message container is scrolled close enough to the top edge
 * to automatically load another chunk of earlier messages.
 */
export function shouldAutoLoadEarlier(
  scrollTop: number,
  hiddenEarlierCount: number,
  thresholdPx = AUTO_LOAD_TOP_THRESHOLD_PX
): boolean {
  if (!Number.isFinite(scrollTop) || !Number.isFinite(hiddenEarlierCount)) return false;
  const safeThreshold = Number.isFinite(thresholdPx) ? thresholdPx : AUTO_LOAD_TOP_THRESHOLD_PX;
  return hiddenEarlierCount > 0 && scrollTop <= safeThreshold;
}

export type EmptySendAction = 'continue' | 'retry-user';

/**
 * Decides what sending an empty message in RP mode should do based on the
 * trailing non-OOC turn:
 * - If the latest non-OOC message belongs to `user`, re-trigger generation
 *   against it (`'retry-user'`) without duplicating the user bubble.
 * - Otherwise (assistant spoke last or thread is empty), generate a silent
 *   continuation (`'continue'`) without inserting a fake `<continue>` bubble.
 */
export function resolveEmptySendAction(
  messages: ReadonlyArray<{ role: 'user' | 'assistant' | 'system'; ooc?: boolean }>
): EmptySendAction {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.ooc) continue;
    if (m.role === 'user') return 'retry-user';
    if (m.role === 'assistant') return 'continue';
  }
  return 'continue';
}

// ---------------------------------------------------------------------------
// Bidirectional sliding-window virtualization (20-up / 20-down DOM culling)
// ---------------------------------------------------------------------------

export const SLIDING_OVERSCAN_BEFORE = 20;
export const SLIDING_OVERSCAN_AFTER = 20;
export const SLIDING_HYSTERESIS_BUFFER = 14;
export const SLIDING_ACTIVATE_CHUNK_COUNT = 48;
export const DEFAULT_ESTIMATED_ROW_HEIGHT_PX = 180;

export interface SlidingWindowOverscan {
  enabled: boolean;
  before: number;
  after: number;
}

export interface SlidingChatWindowRange {
  start: number;
  end: number;
  firstVisible: number;
  lastVisible: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
  totalHeightPx: number;
}

export interface ComputeSlidingWindowParams {
  offsets: Float64Array;
  totalChunks: number;
  scrollTop: number;
  viewportHeight: number;
  overscanBefore?: number;
  overscanAfter?: number;
  hysteresis?: number;
  prevStart?: number;
  prevEnd?: number;
  pinnedChunkIndex?: number | null;
  anchorBottom?: boolean;
}

/**
 * Resolves sliding-window overscan counts from the user's `chatWindowSize`
 * setting. `0` ("All messages") disables sliding DOM culling; default (`60`)
 * mounts `20` messages above and `20` messages below the visible viewport.
 */
export function resolveSlidingOverscan(
  windowSetting: number | undefined
): SlidingWindowOverscan {
  const normalized = normalizeChatWindowSize(windowSetting);
  if (normalized === 0) {
    return { enabled: false, before: 0, after: 0 };
  }
  if (normalized <= DEFAULT_CHAT_WINDOW_SIZE) {
    return {
      enabled: true,
      before: SLIDING_OVERSCAN_BEFORE,
      after: SLIDING_OVERSCAN_AFTER,
    };
  }
  const scaled = Math.max(SLIDING_OVERSCAN_BEFORE, Math.floor(normalized / 3));
  return {
    enabled: true,
    before: scaled,
    after: scaled,
  };
}

/**
 * Fast deterministic row-height estimate (including trailing row gap) used
 * before a message has ever been measured on screen so scrollbar proportions
 * remain realistic even in 100,000-message threads.
 */
export function estimateMessageHeightPx(
  textLength: number,
  options?: {
    hasAttachments?: boolean;
    hasCheckpoint?: boolean;
    compact?: boolean;
    gapPx?: number;
  }
): number {
  const compact = Boolean(options?.compact);
  const gapPx = Number.isFinite(options?.gapPx) ? Math.max(0, options!.gapPx!) : compact ? 8 : 16;
  const safeLen = Number.isFinite(textLength) && textLength > 0 ? textLength : 0;
  const charsPerLine = compact ? 64 : 56;
  const linePx = compact ? 20 : 22;
  const baseChrome = compact ? 58 : 72;
  const estLines = Math.max(1, Math.ceil(safeLen / charsPerLine));
  const textHeight = Math.min(1150, estLines * linePx);
  const attachmentBonus = options?.hasAttachments ? 210 : 0;
  const checkpointBonus = options?.hasCheckpoint ? 36 : 0;
  return Math.max(64, Math.min(1450, baseChrome + textHeight + attachmentBonus + checkpointBonus)) + gapPx;
}

/**
 * Builds cumulative top-offset prefix sums (`length = chunkCount + 1`) so
 * viewport lookup runs in O(log N) (~17 comparisons for 100,000 chunks).
 */
export function buildChunkOffsets(
  chunkCount: number,
  getHeight: (idx: number) => number,
  reuseBuffer?: Float64Array
): Float64Array {
  const safeCount = Number.isFinite(chunkCount) && chunkCount > 0 ? Math.floor(chunkCount) : 0;
  const needed = safeCount + 1;
  const offsets =
    reuseBuffer && reuseBuffer.length === needed ? reuseBuffer : new Float64Array(needed);
  offsets[0] = 0;
  let running = 0;
  for (let i = 0; i < safeCount; i++) {
    const h = getHeight(i);
    running += Number.isFinite(h) && h > 0 ? h : DEFAULT_ESTIMATED_ROW_HEIGHT_PX;
    offsets[i + 1] = running;
  }
  return offsets;
}

/**
 * O(log N) binary search returning the chunk index spanning `targetPx`.
 */
export function findChunkAtOffset(
  offsets: Float64Array,
  chunkCount: number,
  targetPx: number
): number {
  const safeCount = Number.isFinite(chunkCount) && chunkCount > 0 ? Math.floor(chunkCount) : 0;
  if (safeCount === 0) return 0;
  if (!Number.isFinite(targetPx) || targetPx <= 0) return 0;
  const totalHeight = offsets[safeCount] ?? 0;
  if (targetPx >= totalHeight) return safeCount - 1;

  let lo = 0;
  let hi = safeCount - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (offsets[mid] <= targetPx) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

/**
 * Computes a bidirectional `[start, end)` sliding window centered around the
 * current scroll viewport (`overscanBefore` up, `overscanAfter` down) with
 * boundary hysteresis so gentle scrolling avoids unnecessary React re-slices.
 */
export function computeSlidingChatWindow(
  params: ComputeSlidingWindowParams
): SlidingChatWindowRange {
  const total =
    Number.isFinite(params.totalChunks) && params.totalChunks > 0
      ? Math.floor(params.totalChunks)
      : 0;
  if (total === 0) {
    return {
      start: 0,
      end: 0,
      firstVisible: 0,
      lastVisible: 0,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      totalHeightPx: 0,
    };
  }

  const { offsets } = params;
  const totalHeightPx = offsets[total] ?? 0;
  const overscanBefore = Math.max(1, Math.floor(params.overscanBefore ?? SLIDING_OVERSCAN_BEFORE));
  const overscanAfter = Math.max(1, Math.floor(params.overscanAfter ?? SLIDING_OVERSCAN_AFTER));
  const hysteresis = Math.max(0, Math.floor(params.hysteresis ?? SLIDING_HYSTERESIS_BUFFER));
  const viewportHeight =
    Number.isFinite(params.viewportHeight) && params.viewportHeight > 0
      ? params.viewportHeight
      : 720;
  const safeScrollTop =
    Number.isFinite(params.scrollTop) && params.scrollTop > 0 ? params.scrollTop : 0;

  let firstVisible: number;
  let lastVisible: number;

  if (params.anchorBottom) {
    lastVisible = total - 1;
    const bottomEdge = Math.max(0, totalHeightPx - viewportHeight);
    firstVisible = findChunkAtOffset(offsets, total, bottomEdge);
  } else if (
    params.pinnedChunkIndex !== undefined &&
    params.pinnedChunkIndex !== null &&
    Number.isFinite(params.pinnedChunkIndex) &&
    params.pinnedChunkIndex >= 0 &&
    params.pinnedChunkIndex < total
  ) {
    const target = Math.floor(params.pinnedChunkIndex);
    firstVisible = target;
    lastVisible = Math.min(total - 1, target + 4);
  } else {
    firstVisible = findChunkAtOffset(offsets, total, safeScrollTop);
    lastVisible = findChunkAtOffset(offsets, total, safeScrollTop + viewportHeight);
  }

  const desiredStart = Math.max(0, firstVisible - overscanBefore);
  const desiredEnd = Math.min(total, lastVisible + 1 + overscanAfter);

  let start = desiredStart;
  let end = desiredEnd;

  const canReusePrev =
    !params.anchorBottom &&
    params.pinnedChunkIndex == null &&
    params.prevStart !== undefined &&
    params.prevEnd !== undefined &&
    params.prevStart >= 0 &&
    params.prevEnd > params.prevStart &&
    params.prevEnd <= total;

  if (canReusePrev) {
    const pStart = params.prevStart!;
    const pEnd = params.prevEnd!;
    const topSafe = pStart === 0 || firstVisible >= pStart + Math.min(hysteresis, overscanBefore);
    const bottomSafe =
      pEnd === total || lastVisible + 1 <= pEnd - Math.min(hysteresis, overscanAfter);
    if (topSafe && bottomSafe) {
      start = pStart;
      end = pEnd;
    }
  }

  const topSpacerPx = offsets[start] ?? 0;
  const bottomSpacerPx = Math.max(0, totalHeightPx - (offsets[end] ?? totalHeightPx));

  return {
    start,
    end,
    firstVisible,
    lastVisible,
    topSpacerPx,
    bottomSpacerPx,
    totalHeightPx,
  };
}
