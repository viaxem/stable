import type { ChatMessage, SceneDigest } from '../types/sable';
import { fnv1a32 } from './coreUtils';

export const MAX_WARM_SLABS = 4;

export interface SlabDeltaPatch {
  threadId: string;
  baseEpoch: number;
  nextEpoch: number;
  fullReset: boolean;
  upsertTurns: ChatMessage[];
  removeTurnIds: string[];
  orderedTurnIds: string[];
  upsertDigests: SceneDigest[];
  removeDigestIds: string[];
}

interface CachedTurnSig {
  ref: ChatMessage;
  role: string;
  activeSwipeIndex: number;
  ooc: boolean;
  pinned: boolean;
  speakerName: string;
  activeText: string;
  sig: string;
}

interface CachedDigestSig {
  ref: SceneDigest;
  rangeStart: number;
  rangeEnd: number;
  pinned: boolean;
  title: string;
  text: string;
  vec: string | undefined;
  neuralVec: string | undefined;
  neuralModel: string;
  kwSig: string;
  sig: string;
}

interface MirrorState {
  epoch: number;
  turnSigs: Map<string, string>;
  turnCache: Map<string, CachedTurnSig>;
  digestSigs: Map<string, string>;
  digestCache: Map<string, CachedDigestSig>;
  orderedTurnIds: string[];
}

interface WorkerThreadEntry {
  epoch: number;
  turnsById: Map<string, ChatMessage>;
  digestsById: Map<string, SceneDigest>;
  orderedTurnIds: string[];
}

/**
 * Computes a deterministic content + metadata signature for a ChatMessage so
 * edits, active swipe switches, pin toggles, OOC flips, and speaker renames
 * always emit an exact delta patch.
 */
export function computeTurnSyncSignature(msg: ChatMessage): string {
  const swipes = Array.isArray(msg.swipes) ? msg.swipes : [];
  const activeText = swipes[msg.activeSwipeIndex] ?? '';
  const textHash = fnv1a32(activeText).toString(36);
  return `${msg.role}:${msg.activeSwipeIndex}:${msg.ooc ? 1 : 0}:${msg.pinned ? 1 : 0}:${msg.speakerName ?? ''}:${activeText.length}:${textHash}`;
}

/**
 * Computes a deterministic signature for a SceneDigest covering text, vector,
 * pin, range, title, and keywords.
 */
export function computeDigestSyncSignature(d: SceneDigest): string {
  const textHash = fnv1a32(d.text).toString(36);
  const vecHash = d.vec ? fnv1a32(d.vec).toString(36) : '0';
  const neuralVecHash = d.neuralVec ? fnv1a32(d.neuralVec).toString(36) : '0';
  const neuralModel = d.neuralModel ?? '';
  const kwSig = (d.keywords ?? []).join(',');
  return `${d.rangeStart}-${d.rangeEnd}:${d.pinned ? 1 : 0}:${d.title ?? ''}:${d.text.length}:${textHash}:${vecHash}:${neuralVecHash}:${neuralModel}:${fnv1a32(kwSig).toString(36)}`;
}

/**
 * Main-thread delta mirror tracker with LRU eviction matching the worker pool.
 * Emits minimal `SlabDeltaPatch` diffs between consecutive recall requests.
 */
export class ThreadSlabSyncMirror {
  private readonly maxEntries: number;
  private readonly entries = new Map<string, MirrorState>();

  constructor(maxEntries = MAX_WARM_SLABS) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  private touchLru(threadId: string, state: MirrorState): void {
    this.entries.delete(threadId);
    this.entries.set(threadId, state);
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }

  /**
   * Computes a patch against the last known state for `threadId`.
   * If `forceFull` is true or no mirror state exists yet, emits a `fullReset` patch.
   */
  buildPatch(
    threadId: string,
    messages: readonly ChatMessage[],
    digests: readonly SceneDigest[],
    forceFull = false
  ): SlabDeltaPatch {
    const prev = !forceFull ? this.entries.get(threadId) : undefined;
    const nextTurnSigs = new Map<string, string>();
    const nextTurnCache = new Map<string, CachedTurnSig>();
    const nextDigestSigs = new Map<string, string>();
    const nextDigestCache = new Map<string, CachedDigestSig>();
    const orderedTurnIds: string[] = new Array(messages.length);
    const upsertTurns: ChatMessage[] = [];
    const removeTurnIds: string[] = [];
    const upsertDigests: SceneDigest[] = [];
    const removeDigestIds: string[] = [];

    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      orderedTurnIds[i] = m.id;
      const swipes = Array.isArray(m.swipes) ? m.swipes : [];
      const activeText = swipes[m.activeSwipeIndex] ?? '';
      const ooc = Boolean(m.ooc);
      const pinned = Boolean(m.pinned);
      const speakerName = m.speakerName ?? '';
      const prevEntry = prev?.turnCache.get(m.id);
      let cached: CachedTurnSig;
      let sig: string;
      if (
        prevEntry &&
        prevEntry.ref === m &&
        prevEntry.role === m.role &&
        prevEntry.activeSwipeIndex === m.activeSwipeIndex &&
        prevEntry.ooc === ooc &&
        prevEntry.pinned === pinned &&
        prevEntry.speakerName === speakerName &&
        prevEntry.activeText === activeText
      ) {
        cached = prevEntry;
        sig = prevEntry.sig;
      } else {
        const textHash = fnv1a32(activeText).toString(36);
        sig = `${m.role}:${m.activeSwipeIndex}:${ooc ? 1 : 0}:${pinned ? 1 : 0}:${speakerName}:${activeText.length}:${textHash}`;
        cached = {
          ref: m,
          role: m.role,
          activeSwipeIndex: m.activeSwipeIndex,
          ooc,
          pinned,
          speakerName,
          activeText,
          sig,
        };
      }
      nextTurnCache.set(m.id, cached);
      nextTurnSigs.set(m.id, sig);
      if (!prev || prev.turnSigs.get(m.id) !== sig) {
        upsertTurns.push(m);
      }
    }

    if (prev) {
      for (const oldId of prev.turnSigs.keys()) {
        if (!nextTurnSigs.has(oldId)) {
          removeTurnIds.push(oldId);
        }
      }
    }

    for (let i = 0; i < digests.length; i++) {
      const d = digests[i];
      const pinned = Boolean(d.pinned);
      const title = d.title ?? '';
      const kwSig = (d.keywords ?? []).join(',');
      const neuralModel = d.neuralModel ?? '';
      const prevEntry = prev?.digestCache.get(d.id);
      let cached: CachedDigestSig;
      let sig: string;
      if (
        prevEntry &&
        prevEntry.ref === d &&
        prevEntry.rangeStart === d.rangeStart &&
        prevEntry.rangeEnd === d.rangeEnd &&
        prevEntry.pinned === pinned &&
        prevEntry.title === title &&
        prevEntry.text === d.text &&
        prevEntry.vec === d.vec &&
        prevEntry.neuralVec === d.neuralVec &&
        prevEntry.neuralModel === neuralModel &&
        prevEntry.kwSig === kwSig
      ) {
        cached = prevEntry;
        sig = prevEntry.sig;
      } else {
        const textHash = fnv1a32(d.text).toString(36);
        const vecHash = d.vec ? fnv1a32(d.vec).toString(36) : '0';
        const neuralVecHash = d.neuralVec ? fnv1a32(d.neuralVec).toString(36) : '0';
        sig = `${d.rangeStart}-${d.rangeEnd}:${pinned ? 1 : 0}:${title}:${d.text.length}:${textHash}:${vecHash}:${neuralVecHash}:${neuralModel}:${fnv1a32(kwSig).toString(36)}`;
        cached = {
          ref: d,
          rangeStart: d.rangeStart,
          rangeEnd: d.rangeEnd,
          pinned,
          title,
          text: d.text,
          vec: d.vec,
          neuralVec: d.neuralVec,
          neuralModel,
          kwSig,
          sig,
        };
      }
      nextDigestCache.set(d.id, cached);
      nextDigestSigs.set(d.id, sig);
      if (!prev || prev.digestSigs.get(d.id) !== sig) {
        upsertDigests.push(d);
      }
    }

    if (prev) {
      for (const oldId of prev.digestSigs.keys()) {
        if (!nextDigestSigs.has(oldId)) {
          removeDigestIds.push(oldId);
        }
      }
    }

    const baseEpoch = prev ? prev.epoch : 0;
    const orderChanged =
      !prev ||
      prev.orderedTurnIds.length !== orderedTurnIds.length ||
      prev.orderedTurnIds.some((id, idx) => id !== orderedTurnIds[idx]);
    const hasChanges =
      !prev ||
      orderChanged ||
      upsertTurns.length > 0 ||
      removeTurnIds.length > 0 ||
      upsertDigests.length > 0 ||
      removeDigestIds.length > 0;
    const nextEpoch = hasChanges ? baseEpoch + 1 : baseEpoch;

    this.touchLru(threadId, {
      epoch: nextEpoch,
      turnSigs: nextTurnSigs,
      turnCache: nextTurnCache,
      digestSigs: nextDigestSigs,
      digestCache: nextDigestCache,
      orderedTurnIds,
    });

    return {
      threadId,
      baseEpoch,
      nextEpoch,
      fullReset: !prev,
      upsertTurns,
      removeTurnIds,
      orderedTurnIds,
      upsertDigests,
      removeDigestIds,
    };
  }

  /**
   * Drops sync mirror state for one thread (or all threads if omitted).
   */
  evict(threadId?: string): void {
    if (threadId === undefined) {
      this.entries.clear();
      return;
    }
    this.entries.delete(threadId);
  }

  has(threadId: string): boolean {
    return this.entries.has(threadId);
  }

  size(): number {
    return this.entries.size;
  }
}

/**
 * Worker-side stateful LRU cache holding warm per-thread object graphs so
 * untouched ChatMessage and SceneDigest references stay identical across turns—
 * keeping `memoryRecall.ts`'s WeakMap entry caches (`SLAB_TURN_CACHE` and
 * `SLAB_DIGEST_CACHE`) 100% hot while eliminating full-array `structuredClone`.
 */
export class WorkerThreadSlabPool {
  private readonly maxEntries: number;
  private readonly pool = new Map<string, WorkerThreadEntry>();

  constructor(maxEntries = MAX_WARM_SLABS) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  private touchLru(threadId: string, entry: WorkerThreadEntry): void {
    this.pool.delete(threadId);
    this.pool.set(threadId, entry);
    while (this.pool.size > this.maxEntries) {
      const oldestKey = this.pool.keys().next().value;
      if (oldestKey === undefined) break;
      this.pool.delete(oldestKey);
    }
  }

  /**
   * Applies an incoming delta patch. Returns `{ ok: true, messages, digests }`
   * or `{ ok: false, needsFullSync: true }` if the thread is cold or epochs drift.
   */
  applyPatch(
    patch: SlabDeltaPatch
  ):
    | { ok: true; messages: ChatMessage[]; digests: SceneDigest[]; epoch: number }
    | { ok: false; needsFullSync: true } {
    if (
      !Array.isArray(patch.upsertTurns) ||
      !Array.isArray(patch.orderedTurnIds) ||
      !Array.isArray(patch.upsertDigests) ||
      !Array.isArray(patch.removeTurnIds) ||
      !Array.isArray(patch.removeDigestIds) ||
      patch.upsertTurns.length > 20_000 ||
      patch.orderedTurnIds.length > 50_000 ||
      patch.removeTurnIds.length > 50_000 ||
      patch.upsertDigests.length > 5_000 ||
      patch.removeDigestIds.length > 5_000
    ) {
      return { ok: false, needsFullSync: true };
    }

    let entry = this.pool.get(patch.threadId);

    if (patch.fullReset) {
      entry = {
        epoch: 0,
        turnsById: new Map(),
        digestsById: new Map(),
        orderedTurnIds: [],
      };
    } else if (!entry || entry.epoch !== patch.baseEpoch) {
      return { ok: false, needsFullSync: true };
    }

    for (let i = 0; i < patch.removeTurnIds.length; i++) {
      entry.turnsById.delete(patch.removeTurnIds[i]);
    }
    for (let i = 0; i < patch.upsertTurns.length; i++) {
      const msg = patch.upsertTurns[i];
      entry.turnsById.set(msg.id, msg);
    }

    for (let i = 0; i < patch.removeDigestIds.length; i++) {
      entry.digestsById.delete(patch.removeDigestIds[i]);
    }
    for (let i = 0; i < patch.upsertDigests.length; i++) {
      const dig = patch.upsertDigests[i];
      entry.digestsById.set(dig.id, dig);
    }

    const orderedMessages: ChatMessage[] = [];
    for (let i = 0; i < patch.orderedTurnIds.length; i++) {
      const id = patch.orderedTurnIds[i];
      const msg = entry.turnsById.get(id);
      if (!msg) {
        // Defensive guard: missing referenced turn ID demands a clean resync
        this.pool.delete(patch.threadId);
        return { ok: false, needsFullSync: true };
      }
      orderedMessages.push(msg);
    }

    entry.orderedTurnIds = patch.orderedTurnIds.slice();
    entry.epoch = patch.nextEpoch;
    this.touchLru(patch.threadId, entry);

    const digests = Array.from(entry.digestsById.values());
    return { ok: true, messages: orderedMessages, digests, epoch: entry.epoch };
  }

  evict(threadId?: string): void {
    if (threadId === undefined) {
      this.pool.clear();
      return;
    }
    this.pool.delete(threadId);
  }

  size(): number {
    return this.pool.size;
  }

  keys(): string[] {
    return Array.from(this.pool.keys());
  }
}
