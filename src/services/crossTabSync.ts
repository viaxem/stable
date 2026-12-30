/**
 * Zero-dependency cross-tab coordination using native Web Locks API and BroadcastChannel.
 * Gracefully degrades to no-ops in insecure HTTP contexts, older browsers, or Node tests.
 */

const DB_LOCK_NAME = 'stable_idb_mutation_lock';
const ACTIVE_TAB_LOCK_NAME = 'stable_active_tab_lease_v1';
const SYNC_CHANNEL_NAME = 'stable_db_sync_v1';

export type CrossTabDbEvent =
  | { type: 'DATA_IMPORTED'; at: number; senderId?: string }
  | { type: 'DATA_CLEARED'; at: number; senderId?: string };

export type CrossTabControlEvent =
  | { type: 'TAKEOVER_REQUEST'; at: number; senderId?: string }
  | { type: 'ACTIVE_TAB_RELEASED'; at: number; senderId?: string };

type LockMode = 'exclusive' | 'shared';

export interface ActiveLockManagerLike {
  request<T>(
    name: string,
    options: { mode?: LockMode; ifAvailable?: boolean; signal?: AbortSignal },
    callback: (lock: unknown | null) => Promise<T> | T
  ): Promise<T>;
}

export interface ActiveTabLease {
  acquired: boolean;
  supported: boolean;
  release: () => Promise<void>;
}

function generateTabInstanceId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fallback below
  }
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const TAB_INSTANCE_ID = generateTabInstanceId();

export function getTabInstanceId(): string {
  return TAB_INSTANCE_ID;
}

/**
 * Returns true only for messages originating from a different tab instance.
 * BroadcastChannel suppresses delivery only to the exact sending channel object,
 * so fresh sender instances in the same tab otherwise echo back to local listeners.
 */
export function isRemoteCrossTabMessage(
  data: unknown,
  selfId: string = TAB_INSTANCE_ID
): data is { type: string; at: number; senderId?: string } {
  if (!data || typeof data !== 'object') return false;
  const rec = data as { type?: unknown; at?: unknown; senderId?: unknown };
  if (typeof rec.type !== 'string' || typeof rec.at !== 'number') return false;
  if (typeof rec.senderId !== 'string' || !rec.senderId || rec.senderId === selfId) return false;
  return true;
}

function getLockManager(): ActiveLockManagerLike | null {
  if (typeof navigator === 'undefined') return null;
  const locks = (navigator as unknown as { locks?: ActiveLockManagerLike }).locks;
  return locks && typeof locks.request === 'function' ? locks : null;
}

/**
 * Serializes cross-tab IndexedDB mutations via `navigator.locks`.
 * Automatically releases if a tab crashes or closes mid-operation.
 * Avoid calling `withDbLock` re-entrantly with `'exclusive'` mode.
 */
const DB_LOCK_ACQUIRE_TIMEOUT_MS = 30_000;
const LEASE_ACQUIRE_TIMEOUT_MS = 5_000;

export async function withDbLock<T>(mode: LockMode, fn: () => Promise<T>): Promise<T> {
  const manager = getLockManager();
  if (!manager) {
    return fn();
  }
  const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ac
    ? setTimeout(() => {
        ac.abort(new Error('IndexedDB coordination lock acquisition timed out.'));
      }, DB_LOCK_ACQUIRE_TIMEOUT_MS)
    : null;
  try {
    return await manager.request(
      DB_LOCK_NAME,
      ac ? { mode, signal: ac.signal } : { mode },
      () => {
        if (timer) clearTimeout(timer);
        return fn();
      }
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Claims an exclusive tab-lifetime lease via `navigator.locks` (`ifAvailable: true`)
 * so two open tabs cannot silently overwrite IndexedDB metadata/characters or GC each other's assets.
 */
export async function acquireActiveTabLease(
  lockManagerOverride?: ActiveLockManagerLike | null,
  options?: { safetyTimeoutMs?: number }
): Promise<ActiveTabLease> {
  const manager = lockManagerOverride !== undefined ? lockManagerOverride : getLockManager();
  if (!manager) {
    return {
      acquired: true,
      supported: false,
      release: async () => {},
    };
  }

  const timeoutMs = options?.safetyTimeoutMs ?? LEASE_ACQUIRE_TIMEOUT_MS;

  return new Promise<ActiveTabLease>((resolveLease) => {
    let settled = false;
    let releaseDone: (() => void) | null = null;
    let released = false;

    const safetyTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolveLease({
          acquired: true,
          supported: false,
          release: async () => {},
        });
      }
    }, timeoutMs);

    const lockPromise = manager
      .request(ACTIVE_TAB_LOCK_NAME, { mode: 'exclusive', ifAvailable: true }, (lock) => {
        clearTimeout(safetyTimer);
        if (!lock) {
          if (!settled) {
            settled = true;
            resolveLease({
              acquired: false,
              supported: true,
              release: async () => {},
            });
          }
          return Promise.resolve();
        }
        return new Promise<void>((resolveHold) => {
          releaseDone = resolveHold;
          if (!settled) {
            settled = true;
            resolveLease({
              acquired: true,
              supported: true,
              release: async () => {
                if (!released) {
                  released = true;
                  releaseDone?.();
                }
                await lockPromise.catch(() => {});
              },
            });
          } else {
            // safetyTimer already resolved a fallback lease — release immediately to avoid leaking a zombie lock
            released = true;
            resolveHold();
          }
        });
      })
      .catch(() => {
        clearTimeout(safetyTimer);
        if (!settled) {
          settled = true;
          resolveLease({
            acquired: true,
            supported: false,
            release: async () => {},
          });
        }
      });
  });
}

let sharedSenderChannel: BroadcastChannel | null = null;

function postSyncMessage(payload: CrossTabDbEvent | CrossTabControlEvent): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    if (!sharedSenderChannel) {
      sharedSenderChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    }
    sharedSenderChannel.postMessage({ ...payload, senderId: TAB_INSTANCE_ID });
  } catch {
    try {
      sharedSenderChannel?.close();
    } catch {
      // ignore close errors
    }
    sharedSenderChannel = null;
  }
}

/**
 * Notifies sibling tabs in the same origin after a destructive backup import or reset.
 */
export function broadcastDbEvent(type: CrossTabDbEvent['type']): void {
  postSyncMessage({ type, at: Date.now() });
}

export function broadcastTabControlEvent(type: CrossTabControlEvent['type']): void {
  postSyncMessage({ type, at: Date.now() });
}

/**
 * Subscribes to cross-tab database events. Returns an unsubscribe cleanup callback.
 */
export function subscribeDbEvents(handler: (event: CrossTabDbEvent) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') {
    return () => {};
  }
  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    channel.onmessage = (msg: MessageEvent<unknown>) => {
      if (!isRemoteCrossTabMessage(msg.data, TAB_INSTANCE_ID)) return;
      if (msg.data.type === 'DATA_IMPORTED' || msg.data.type === 'DATA_CLEARED') {
        handler({ type: msg.data.type, at: msg.data.at, senderId: msg.data.senderId });
      }
    };
  } catch {
    return () => {};
  }
  return () => {
    try {
      channel?.close();
    } catch {
      // Ignore close errors
    }
  };
}

/**
 * Subscribes to active-tab lease control events (`TAKEOVER_REQUEST` / `ACTIVE_TAB_RELEASED`).
 */
export function subscribeTabControlEvents(
  handler: (event: CrossTabControlEvent) => void
): () => void {
  if (typeof BroadcastChannel === 'undefined') {
    return () => {};
  }
  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    channel.onmessage = (msg: MessageEvent<unknown>) => {
      if (!isRemoteCrossTabMessage(msg.data, TAB_INSTANCE_ID)) return;
      if (msg.data.type === 'TAKEOVER_REQUEST' || msg.data.type === 'ACTIVE_TAB_RELEASED') {
        handler({ type: msg.data.type, at: msg.data.at, senderId: msg.data.senderId });
      }
    };
  } catch {
    return () => {};
  }
  return () => {
    try {
      channel?.close();
    } catch {
      // Ignore close errors
    }
  };
}
