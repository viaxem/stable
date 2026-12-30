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

