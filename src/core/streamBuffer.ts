/**
 * Framework-agnostic, rAF-throttled external streaming buffer store.
 *
 * Isolates high-frequency LLM text & reasoning token deltas completely outside
 * React's root state tree so only the active streaming message bubble leaf
 * (via `useSyncExternalStore`) reconciles during generation.
 *
 * Also supports lightweight frame-tick listeners for near-bottom auto-scroll
 * without triggering parent component renders or prompt rebuilds.
 */

export interface StreamBufferSnapshot {
  threadId: string;
  messageId: string;
  runId: number;
  text: string;
  reasoning: string;
  active: boolean;
}

type Listener = () => void;
type FrameListener = (threadId: string, messageId: string) => void;

interface SlotState {
  threadId: string;
  messageId: string;
  runId: number;
  text: string;
  reasoning: string;
  active: boolean;
  dirty: boolean;
  snapshot: StreamBufferSnapshot;
  listeners: Set<Listener>;
}

const EMPTY_SNAPSHOT: StreamBufferSnapshot = Object.freeze({
  threadId: '',
  messageId: '',
  runId: 0,
  text: '',
  reasoning: '',
  active: false,
});

function defaultScheduleFrame(cb: () => void): number {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    return window.requestAnimationFrame(cb);
  }
  return setTimeout(cb, 16) as unknown as number;
}

function defaultCancelFrame(handle: number): void {
  if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(handle);
    return;
  }
  clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
}

export class StreamBufferStore {
  private readonly slots = new Map<string, SlotState>();
  private readonly frameListeners = new Set<FrameListener>();
  private rafHandle: number | null = null;
  private readonly scheduleFrame: (cb: () => void) => number;
  private readonly cancelFrame: (handle: number) => void;

  constructor(options?: {
    scheduleFrame?: (cb: () => void) => number;
    cancelFrame?: (handle: number) => void;
  }) {
    this.scheduleFrame = options?.scheduleFrame ?? defaultScheduleFrame;
    this.cancelFrame = options?.cancelFrame ?? defaultCancelFrame;
  }

  private getOrCreateSlot(messageId: string): SlotState {
    let slot = this.slots.get(messageId);
    if (!slot) {
      slot = {
        threadId: '',
        messageId,
        runId: 0,
        text: '',
        reasoning: '',
        active: false,
        dirty: false,
        snapshot: EMPTY_SNAPSHOT,
        listeners: new Set(),
      };
      this.slots.set(messageId, slot);
    }
    return slot;
  }

  private emitSlot(slot: SlotState): void {
    slot.snapshot = Object.freeze({
      threadId: slot.threadId,
      messageId: slot.messageId,
      runId: slot.runId,
      text: slot.text,
      reasoning: slot.reasoning,
      active: slot.active,
    });
    slot.dirty = false;
    for (const listener of slot.listeners) {
      listener();
    }
  }

  private scheduleFlush(): void {
    if (this.rafHandle !== null) return;
    this.rafHandle = this.scheduleFrame(() => {
      this.rafHandle = null;
      this.flush();
    });
  }

  /**
   * Begins (or resets) a live streaming slot for `(threadId, messageId, runId)`.
   */
  begin(threadId: string, messageId: string, runId: number): void {
    const slot = this.getOrCreateSlot(messageId);
    slot.threadId = threadId;
    slot.messageId = messageId;
    slot.runId = runId;
    slot.text = '';
    slot.reasoning = '';
    slot.active = true;
    this.emitSlot(slot);
  }

  /**
   * Updates buffered text and/or reasoning for an active run and schedules a
   * single animation-frame flush. Ignored if `runId` does not match the slot.
   */
  update(
    messageId: string,
    runId: number,
    patch: { text?: string; reasoning?: string }
  ): void {
    const slot = this.slots.get(messageId);
    if (!slot || !slot.active || slot.runId !== runId) return;
    if (patch.text !== undefined) slot.text = patch.text;
    if (patch.reasoning !== undefined) slot.reasoning = patch.reasoning;
    slot.dirty = true;
    this.scheduleFlush();
  }

  /**
   * Flushes all dirty slots synchronously and notifies subscribed leaves and
   * frame-tick auto-scroll listeners.
   */
  flush(): void {
    if (this.rafHandle !== null) {
      this.cancelFrame(this.rafHandle);
      this.rafHandle = null;
    }
    const notified: Array<{ threadId: string; messageId: string }> = [];
    for (const slot of this.slots.values()) {
      if (!slot.dirty) continue;
      this.emitSlot(slot);
      notified.push({ threadId: slot.threadId, messageId: slot.messageId });
    }
    if (notified.length > 0 && this.frameListeners.size > 0) {
      for (const item of notified) {
        for (const listener of this.frameListeners) {
          listener(item.threadId, item.messageId);
        }
      }
    }
  }

  /**
   * Ends and clears a streaming slot (guarded by `runId` so stale runs cannot
   * clobber a newer generation on the same message).
   */
  clear(messageId: string, runId?: number): void {
    const slot = this.slots.get(messageId);
    if (!slot) return;
    if (runId !== undefined && slot.runId !== runId) return;
    slot.active = false;
    slot.dirty = false;
    slot.text = '';
    slot.reasoning = '';
    slot.snapshot = EMPTY_SNAPSHOT;
    for (const listener of slot.listeners) {
      listener();
    }
    if (slot.listeners.size === 0) {
      this.slots.delete(messageId);
    }
  }

  /**
   * Returns a stable immutable snapshot for `useSyncExternalStore`.
   */
  getSnapshot(messageId: string | null | undefined): StreamBufferSnapshot {
    if (!messageId) return EMPTY_SNAPSHOT;
    const slot = this.slots.get(messageId);
    return slot ? slot.snapshot : EMPTY_SNAPSHOT;
  }

  /**
   * Subscribes strictly to updates for a single `messageId`.
   */
  subscribe(messageId: string, listener: Listener): () => void {
    const slot = this.getOrCreateSlot(messageId);
    slot.listeners.add(listener);
    return () => {
      const current = this.slots.get(messageId);
      if (!current) return;
      current.listeners.delete(listener);
      if (!current.active && !current.dirty && current.listeners.size === 0) {
        this.slots.delete(messageId);
      }
    };
  }

  /**
   * Subscribes to post-flush frame notifications (e.g., for auto-scrolling).
   */
  subscribeFrame(listener: FrameListener): () => void {
    this.frameListeners.add(listener);
    return () => {
      this.frameListeners.delete(listener);
    };
  }

  /**
   * Helper returning any active streaming slot count (useful for unit tests).
   */
  getActiveCount(): number {
    let n = 0;
    for (const slot of this.slots.values()) {
      if (slot.active) n++;
    }
    return n;
  }
}

export const streamBufferStore = new StreamBufferStore();
