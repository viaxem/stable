import type { ChatMessage, ChatThread } from '../types/sable';

/**
 * Number of older immutable messages packed into each sealed frozen page.
 * Active threads always keep `1 .. THREAD_PAGE_SIZE` messages inside the hot tail
 * (or `0` when the thread is empty), making append-only turn saves O(1).
 */
export const THREAD_PAGE_SIZE = 48;

export interface ThreadPageRecord {
  id: string;
  threadId: string;
  pageIndex: number;
  messages: ChatMessage[];
}

export interface ThreadTailRecord {
  id: string;
  _paged: 1;
  pageCount: number;
  totalMessages: number;
  thread: ChatThread;
}

export function isThreadTailRecord(value: unknown): value is ThreadTailRecord {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    rec._paged === 1 &&
    typeof rec.id === 'string' &&
    typeof rec.pageCount === 'number' &&
    Number.isInteger(rec.pageCount) &&
    rec.pageCount >= 0 &&
    Boolean(rec.thread && typeof rec.thread === 'object')
  );
}

export function makeThreadPageKey(threadId: string, pageIndex: number): string {
  return `${threadId}:p:${pageIndex}`;
}

export function parseThreadPageKey(
  key: string
): { threadId: string; pageIndex: number } | null {
  const sep = key.lastIndexOf(':p:');
  if (sep <= 0) return null;
  const suffix = key.slice(sep + 3);
  if (!/^\d+$/.test(suffix)) return null;
  const pageIndex = Number(suffix);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) return null;
  return {
    threadId: key.slice(0, sep),
    pageIndex,
  };
}

export function isThreadPageKeyForThread(key: string, threadId: string): boolean {
  if (!threadId) return false;
  const parsed = parseThreadPageKey(key);
  return parsed !== null && parsed.threadId === threadId;
}

export function computeSealedPageCount(
  messageCount: number,
  pageSize = THREAD_PAGE_SIZE
): number {
  if (messageCount <= pageSize) return 0;
  return Math.floor((messageCount - 1) / pageSize);
}

/**
 * Splits a clean (non-stub) thread into immutable sealed pages + compact hot tail.
 * Threads with <= `pageSize` messages produce zero sealed pages and remain compact.
 */
export function splitThreadIntoPages(
  thread: ChatThread,
  pageSize = THREAD_PAGE_SIZE
): { pages: ThreadPageRecord[]; tailRecord: ThreadTailRecord } {
  const allMessages = Array.isArray(thread.messages) ? thread.messages : [];
  const pageCount = computeSealedPageCount(allMessages.length, pageSize);
  const pages: ThreadPageRecord[] = [];
  for (let p = 0; p < pageCount; p++) {
    const start = p * pageSize;
    pages.push({
      id: makeThreadPageKey(thread.id, p),
      threadId: thread.id,
      pageIndex: p,
      messages: allMessages.slice(start, start + pageSize),
    });
  }
  const tailMessages = allMessages.slice(pageCount * pageSize);
  const tailRecord: ThreadTailRecord = {
    id: thread.id,
    _paged: 1,
    pageCount,
    totalMessages: allMessages.length,
    thread: {
      ...thread,
      messages: tailMessages,
    },
  };
  return { pages, tailRecord };
}

/**
 * Computes which sealed pages must be written or deleted after an immutable thread update.
 * Pure appends and streaming updates inside the hot tail return `dirtyPageIndices = []`.
 */
export function computeDirtyPageIndices(
  prevSealedRefs: readonly ChatMessage[] | undefined,
  nextMessages: readonly ChatMessage[],
  prevPageCount: number,
  nextPageCount: number,
  pageSize = THREAD_PAGE_SIZE
): { dirtyPageIndices: number[]; deletedPageIndices: number[] } {
  const dirtyPageIndices: number[] = [];
  const deletedPageIndices: number[] = [];

  for (let p = 0; p < nextPageCount; p++) {
    if (!prevSealedRefs || p >= prevPageCount) {
      dirtyPageIndices.push(p);
      continue;
    }
    const start = p * pageSize;
    const end = start + pageSize;
    if (prevSealedRefs.length < end) {
      dirtyPageIndices.push(p);
      continue;
    }
    let changed = false;
    for (let i = start; i < end; i++) {
      if (prevSealedRefs[i] !== nextMessages[i]) {
        changed = true;
        break;
      }
    }
    if (changed) {
      dirtyPageIndices.push(p);
    }
  }

  for (let p = nextPageCount; p < prevPageCount; p++) {
    deletedPageIndices.push(p);
  }

  return { dirtyPageIndices, deletedPageIndices };
}

export interface ReassembledThreadResult {
  thread: ChatThread;
  missingPageIndices: number[];
  recoveredPartial: boolean;
  unexpectedPageIndices?: number[];
  duplicatePageIndices?: number[];
  countMismatch?: boolean;
}

/**
 * Reassembles a `ChatThread` recovering all available sealed pages + the hot tail
 * in chronological order if any archived page is missing, duplicated, unexpected,
 * or damaged on disk.
 */
export function reassemblePagedThreadRecoverable(
  tailRecord: ThreadTailRecord,
  pages: ThreadPageRecord[]
): ReassembledThreadResult {
  const pageByIndex = new Map<number, ThreadPageRecord>();
  const unexpectedPageIndices: number[] = [];
  const duplicatePageIndices: number[] = [];

  for (const page of pages) {
    if (
      !page ||
      !Number.isInteger(page.pageIndex) ||
      page.pageIndex < 0 ||
      page.pageIndex >= tailRecord.pageCount
    ) {
      unexpectedPageIndices.push(
        page && Number.isFinite(page.pageIndex) ? page.pageIndex : -1
      );
      continue;
    }
    if (pageByIndex.has(page.pageIndex)) {
      duplicatePageIndices.push(page.pageIndex);
      continue;
    }
    pageByIndex.set(page.pageIndex, page);
  }

  const fullMessages: ChatMessage[] = [];
  const missingPageIndices: number[] = [];
  for (let p = 0; p < tailRecord.pageCount; p++) {
    const page = pageByIndex.get(p);
    if (!page || !Array.isArray(page.messages)) {
      missingPageIndices.push(p);
      continue;
    }
    for (let i = 0; i < page.messages.length; i++) {
      fullMessages.push(page.messages[i]);
    }
  }
  const tailMsgs = Array.isArray(tailRecord.thread.messages) ? tailRecord.thread.messages : [];
  for (let i = 0; i < tailMsgs.length; i++) {
    fullMessages.push(tailMsgs[i]);
  }

  const countMismatch =
    missingPageIndices.length === 0 &&
    typeof tailRecord.totalMessages === 'number' &&
    Number.isInteger(tailRecord.totalMessages) &&
    tailRecord.totalMessages >= 0 &&
    fullMessages.length !== tailRecord.totalMessages;

  return {
    thread: {
      ...tailRecord.thread,
      messages: fullMessages,
    },
    missingPageIndices,
    recoveredPartial:
      missingPageIndices.length > 0 ||
      unexpectedPageIndices.length > 0 ||
      duplicatePageIndices.length > 0 ||
      countMismatch,
    unexpectedPageIndices,
    duplicatePageIndices,
    countMismatch,
  };
}

/**
 * Reassembles a full `ChatThread` from its hot tail record and sealed frozen pages.
 * Throws if any page is unexpected, duplicated, missing, or fails the message-count check
 * so history can never be silently truncated or corrupted.
 */
export function reassemblePagedThread(
  tailRecord: ThreadTailRecord,
  pages: ThreadPageRecord[]
): ChatThread {
  const res = reassemblePagedThreadRecoverable(tailRecord, pages);
  if (res.unexpectedPageIndices && res.unexpectedPageIndices.length > 0) {
    throw new Error(
      `Unexpected archived page #${res.unexpectedPageIndices[0]} for chat thread "${tailRecord.id}" — aborted read safely.`
    );
  }
  if (res.duplicatePageIndices && res.duplicatePageIndices.length > 0) {
    throw new Error(
      `Duplicate archived page #${res.duplicatePageIndices[0]} for chat thread "${tailRecord.id}" — aborted read safely.`
    );
  }
  if (res.missingPageIndices.length > 0) {
    throw new Error(
      `Missing archived page #${res.missingPageIndices[0]} for chat thread "${tailRecord.id}" — aborted read safely.`
    );
  }
  if (res.countMismatch) {
    throw new Error(
      `Message count mismatch for chat thread "${tailRecord.id}" (expected ${tailRecord.totalMessages}, got ${res.thread.messages.length}) — aborted read safely.`
    );
  }
  return res.thread;
}

// ---------------------------------------------------------------------------
// Bounded RAM paging helpers (100k-message memory ceiling)
// ---------------------------------------------------------------------------

/** Threads with <= 10 sealed pages (~480 messages) load fully into RAM with zero paging overhead. */
export const PAGED_RAM_THRESHOLD_PAGES = 10;
/** Trailing sealed pages loaded immediately when opening a huge thread. */
export const PAGED_RAM_WINDOW_PAGES = 6;
/** Maximum sealed pages kept in RAM simultaneously before trimming far-end pages. */
export const PAGED_RAM_MAX_LOADED_PAGES = 16;

export interface TailPageWindowRange {
  windowed: boolean;
  startPage: number;
  endPage: number;
  pageCount: number;
  unloadedEarlierCount: number;
}

/**
 * Determines whether a thread should open in bounded-RAM windowed mode
 * and computes the trailing `[startPage, endPage)` sealed page range.
 */
export function computeTailWindowRange(
  pageCount: number,
  options?: {
    thresholdPages?: number;
    windowPages?: number;
    pageSize?: number;
  }
): TailPageWindowRange {
  const safeCount = Number.isInteger(pageCount) && pageCount > 0 ? pageCount : 0;
  const threshold = options?.thresholdPages ?? PAGED_RAM_THRESHOLD_PAGES;
  const windowPages = Math.max(1, options?.windowPages ?? PAGED_RAM_WINDOW_PAGES);
  const pageSize = options?.pageSize ?? THREAD_PAGE_SIZE;

  if (safeCount <= threshold) {
    return {
      windowed: false,
      startPage: 0,
      endPage: safeCount,
      pageCount: safeCount,
      unloadedEarlierCount: 0,
    };
  }
  const startPage = Math.max(0, safeCount - windowPages);
  return {
    windowed: true,
    startPage,
    endPage: safeCount,
    pageCount: safeCount,
    unloadedEarlierCount: startPage * pageSize,
  };
}

/**
 * Splits a windowed thread slice whose `messages[0]` corresponds to global
 * page index `loadedStartPage` into globally indexed sealed pages + tail record,
 * preserving all unloaded prefix pages `[0, loadedStartPage)` untouched on disk.
 */
export function splitThreadWindowIntoPages(
  thread: ChatThread,
  loadedStartPage: number,
  pageSize = THREAD_PAGE_SIZE
): { pages: ThreadPageRecord[]; tailRecord: ThreadTailRecord } {
  const safeStart = Number.isInteger(loadedStartPage) && loadedStartPage > 0 ? loadedStartPage : 0;
  const allMessages = Array.isArray(thread.messages) ? thread.messages : [];
  const localPageCount = computeSealedPageCount(allMessages.length, pageSize);
  const pages: ThreadPageRecord[] = [];
  for (let p = 0; p < localPageCount; p++) {
    const start = p * pageSize;
    const globalIndex = safeStart + p;
    pages.push({
      id: makeThreadPageKey(thread.id, globalIndex),
      threadId: thread.id,
      pageIndex: globalIndex,
      messages: allMessages.slice(start, start + pageSize),
    });
  }
  const tailMessages = allMessages.slice(localPageCount * pageSize);
  const totalPageCount = safeStart + localPageCount;
  const totalMessages = safeStart * pageSize + allMessages.length;
  const tailRecord: ThreadTailRecord = {
    id: thread.id,
    _paged: 1,
    pageCount: totalPageCount,
    totalMessages,
    thread: {
      ...thread,
      messages: tailMessages,
    },
  };
  return { pages, tailRecord };
}

/**
 * Prepends freshly loaded earlier pages to a windowed thread's message list,
 * keeping `loadedStartPage` and `unloadedEarlierCount` strictly consistent.
 */
export function prependWindowPages(
  currentLoadedStartPage: number,
  currentMessages: ChatMessage[],
  olderPages: ThreadPageRecord[],
  pageSize = THREAD_PAGE_SIZE
): {
  nextLoadedStartPage: number;
  nextUnloadedEarlierCount: number;
  nextMessages: ChatMessage[];
  prependedCount: number;
} {
  const safeStart = Math.max(0, Math.floor(currentLoadedStartPage));
  const byIdx = new Map<number, ThreadPageRecord>();
  for (const p of olderPages) {
    if (p && Number.isInteger(p.pageIndex) && p.pageIndex >= 0 && p.pageIndex < safeStart) {
      byIdx.set(p.pageIndex, p);
    }
  }
  // Prepend only the contiguous suffix directly touching `safeStart`
  const prefixMessages: ChatMessage[] = [];
  let newStart = safeStart;
  while (newStart > 0 && byIdx.has(newStart - 1)) {
    newStart -= 1;
  }
  for (let p = newStart; p < safeStart; p++) {
    const page = byIdx.get(p);
    if (page && Array.isArray(page.messages)) {
      for (let i = 0; i < page.messages.length; i++) {
        prefixMessages.push(page.messages[i]);
      }
    }
  }
  if (prefixMessages.length === 0) {
    return {
      nextLoadedStartPage: safeStart,
      nextUnloadedEarlierCount: safeStart * pageSize,
      nextMessages: currentMessages,
      prependedCount: 0,
    };
  }
  return {
    nextLoadedStartPage: newStart,
    nextUnloadedEarlierCount: newStart * pageSize,
    nextMessages: [...prefixMessages, ...currentMessages],
    prependedCount: prefixMessages.length,
  };
}

