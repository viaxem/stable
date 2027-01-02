import type {
  IdbCompressedEnvelope,
  StblDecodedBundle,
  StblEncodeInput,
} from '../core/stbl';
import type { MemoryRecallResult } from '../core/memoryRecall';
import { ThreadSlabSyncMirror } from '../core/slabSync';
import {
  decryptSecretsWithPassphrase,
  encryptSecretsWithPassphrase,
  type EncryptedSecretVaultRecord,
} from '../core/secretVault';
import type { AssembledPrompt, SecretEntry } from '../types/sable';
import {
  collectTransferables,
  createWorkerRequest,
  isWorkerResponseEnvelope,
  type AssemblePromptWorkerParams,
  type RecallMemoryDeltaResult,
  type RecallMemoryWorkerParams,
  type StableWorkerTask,
} from '../core/workerProtocol';

const WORKER_RPC_TIMEOUT_MS = 60_000;
const WORKER_OFFLOAD_MIN_BYTES = 8 * 1024;
const WORKER_RECALL_MIN_WORKLOAD = 40;

let workerInstance: Worker | null = null;
let workerDisabled = false;
let nextRequestId = 1;
let latestPromptPreviewSeq = 0;
const slabSyncMirror = new ThreadSlabSyncMirror();
const slabInFlightThreads = new Set<string>();
const slabEvictEpochs = new Map<string, number>();
let globalSlabEvictEpoch = 0;
const pendingRequests = new Map<
  number,
  {
    resolve: (value: unknown) => void;
    reject: (reason?: unknown) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();

function rejectAllPending(error: Error): void {
  for (const [, entry] of pendingRequests) {
    clearTimeout(entry.timer);
    entry.reject(error);
  }
  pendingRequests.clear();
}

class WorkerTaskExecutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkerTaskExecutionError';
  }
}

function getWorker(): Worker | null {
  if (workerDisabled) return null;
  if (typeof Worker === 'undefined') return null;
  if (workerInstance) return workerInstance;

  try {
    const worker = new Worker(new URL('../workers/stableWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<unknown>) => {
      const data = event.data;
      if (!isWorkerResponseEnvelope(data)) return;
      const entry = pendingRequests.get(data.id);
      if (!entry) return;
      pendingRequests.delete(data.id);
      clearTimeout(entry.timer);
      if (data.ok) {
        entry.resolve(data.result);
      } else {
        entry.reject(new WorkerTaskExecutionError(data.error));
      }
    };
    worker.onmessageerror = () => {
      slabSyncMirror.evict();
      rejectAllPending(new Error('Background worker message serialization failed — falling back to main thread.'));
    };
    worker.onerror = () => {
      workerInstance?.terminate();
      workerInstance = null;
      workerDisabled = true;
      slabSyncMirror.evict();
      rejectAllPending(new Error('Background worker unavailable — fell back to main thread.'));
    };
    workerInstance = worker;
    return workerInstance;
  } catch {
    workerDisabled = true;
    return null;
  }
}

function runWorkerTask<TResult>(
  task: StableWorkerTask,
  transfers: Transferable[] = []
): Promise<TResult> {
  const worker = getWorker();
  if (!worker) {
    return Promise.reject(new Error('Worker unavailable'));
  }

  return new Promise<TResult>((resolve, reject) => {
    const id = nextRequestId++;
    const timer = setTimeout(() => {
      if (pendingRequests.has(id)) {
        pendingRequests.delete(id);
        reject(new Error('Background worker task timed out.'));
      }
    }, WORKER_RPC_TIMEOUT_MS);

    pendingRequests.set(id, {
      resolve: (v) => resolve(v as TResult),
      reject,
      timer,
    });

    try {
      worker.postMessage(createWorkerRequest(id, task), transfers);
    } catch (err) {
      pendingRequests.delete(id);
      clearTimeout(timer);
      reject(err);
    }
  });
}

const REAL_CODEC_ERROR_RE =
  /corrupt|checksum|crc|magic|unsupported|exceeds|expected|trailing|duplicate|truncated|too small|too long|safety limit|invalid|utf-8|empty asset|encoding|deflate-raw/i;

function estimateApproxBytes(value: unknown, budget: number, depth: number, visited: WeakSet<object>): number {
  if (budget <= 0 || value === null || value === undefined) return 0;
  const t = typeof value;
  if (t === 'string') return (value as string).length;
  if (t === 'number' || t === 'boolean') return 8;
  if (t !== 'object') return 0;
  if (value instanceof Uint8Array) return value.byteLength;
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (depth >= 6) return 16;
  const obj = value as object;
  if (visited.has(obj)) return 0;
  visited.add(obj);

  let total = 0;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      total += estimateApproxBytes(value[i], budget - total, depth + 1, visited);
      if (total >= budget) return total;
    }
    return total;
  }
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    total += k.length + 4 + estimateApproxBytes(rec[k], budget - total, depth + 1, visited);
    if (total >= budget) return total;
  }
  return total;
}

/**
 * Fast bounded O(N) size heuristic to avoid running a full `JSON.stringify` on
 * the main thread just to decide whether to offload a record to the worker.
 */
function shouldOffloadCompress(record: unknown): boolean {
  if (!record || typeof record !== 'object') return false;
  const rec = record as Record<string, unknown>;
  if (Array.isArray(rec.messages)) {
    if (rec.messages.length >= 16) return true;
    let approx = 0;
    for (const m of rec.messages) {
      if (m && typeof m === 'object' && Array.isArray((m as Record<string, unknown>).swipes)) {
        for (const s of (m as { swipes: unknown[] }).swipes) {
          if (typeof s === 'string') approx += s.length;
        }
      }
      if (approx >= WORKER_OFFLOAD_MIN_BYTES) return true;
    }
    return false;
  }
  return estimateApproxBytes(record, WORKER_OFFLOAD_MIN_BYTES, 0, new WeakSet()) >= WORKER_OFFLOAD_MIN_BYTES;
}

/**
 * Compresses an IndexedDB record in a background Web Worker when large enough
 * to benefit from off-main-thread deflate-raw compression.
 */
export async function workerCompressRecord<T>(
  record: T,
  minBytes = 512
): Promise<T | IdbCompressedEnvelope> {
  const shouldOffload =
    typeof Worker !== 'undefined' && !workerDisabled && shouldOffloadCompress(record);
  if (!shouldOffload) {
    const { compressRecordForIdb } = await import('../core/stbl');
    return compressRecordForIdb(record, minBytes);
  }
  try {
    return await runWorkerTask<T | IdbCompressedEnvelope>({
      type: 'compress-record',
      record,
      minBytes,
    });
  } catch {
    const { compressRecordForIdb } = await import('../core/stbl');
    return compressRecordForIdb(record, minBytes);
  }
}

/**
 * Decompresses a deflate-raw IndexedDB record off the main thread when large.
 */
export async function workerDecompressRecord<T>(
  envelope: IdbCompressedEnvelope
): Promise<T> {
  if (
    typeof Worker === 'undefined' ||
    workerDisabled ||
    envelope.rawBytes < WORKER_OFFLOAD_MIN_BYTES
  ) {
    const { decompressRecordFromIdb } = await import('../core/stbl');
    return decompressRecordFromIdb<T>(envelope);
  }
  try {
    const copy = new Uint8Array(envelope.data);
    return await runWorkerTask<T>(
      {
        type: 'decompress-record',
        envelope: { ...envelope, data: copy },
      },
      collectTransferables(copy)
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (err instanceof WorkerTaskExecutionError && REAL_CODEC_ERROR_RE.test(msg)) {
      throw err;
    }
    const { decompressRecordFromIdb } = await import('../core/stbl');
    return decompressRecordFromIdb<T>(envelope);
  }
}

/**
 * Encodes a `.stbl` binary bundle off the main thread with automatic fallback.
 */
export async function workerEncodeStbl<TMeta>(
  input: StblEncodeInput<TMeta>
): Promise<Uint8Array> {
  if (typeof Worker === 'undefined' || workerDisabled) {
    const { encodeStblBundle } = await import('../core/stbl');
    return encodeStblBundle(input);
  }
  try {
    return await runWorkerTask<Uint8Array>({
      type: 'encode-stbl',
      input: input as StblEncodeInput<unknown>,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (err instanceof WorkerTaskExecutionError && REAL_CODEC_ERROR_RE.test(msg)) {
      throw err;
    }
    const { encodeStblBundle } = await import('../core/stbl');
    return encodeStblBundle(input);
  }
}

/**
 * Decodes and CRC-verifies a `.stbl` binary bundle off the main thread.
 */
export async function workerDecodeStbl<TMeta = unknown>(
  buffer: Uint8Array | ArrayBuffer,
  expectedKindOrOptions?:
    | 'workspace'
    | 'character'
    | 'lorebook'
    | { expectedKind?: 'workspace' | 'character' | 'lorebook'; recoverPartial?: boolean }
): Promise<StblDecodedBundle<TMeta>> {
  const opts =
    typeof expectedKindOrOptions === 'string'
      ? { expectedKind: expectedKindOrOptions }
      : expectedKindOrOptions ?? {};
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (typeof Worker === 'undefined' || workerDisabled) {
    const { decodeStblBundle } = await import('../core/stbl');
    return decodeStblBundle<TMeta>(bytes, opts);
  }
  try {
    // Copy so caller's buffer isn't detached if fallback is needed
    const copy = new Uint8Array(bytes);
    return await runWorkerTask<StblDecodedBundle<TMeta>>(
      {
        type: 'decode-stbl',
        buffer: copy,
        expectedKind: opts.expectedKind,
        recoverPartial: opts.recoverPartial,
      },
      collectTransferables(copy)
    );
  } catch (err) {
    // Re-throw real CRC/format corruption errors instead of hiding them
    const msg = err instanceof Error ? err.message : '';
    if (err instanceof WorkerTaskExecutionError && REAL_CODEC_ERROR_RE.test(msg)) {
      throw err;
    }
    const { decodeStblBundle } = await import('../core/stbl');
    return decodeStblBundle<TMeta>(bytes, opts);
  }
}

/**
 * Runs hybrid BM25 + Int8 vector memory recall off the main thread when the
 * candidate set is large enough to benefit from worker offload.
 */
export async function workerRecallMemory(
  params: RecallMemoryWorkerParams
): Promise<MemoryRecallResult> {
  const workload = (params.digests?.length ?? 0) + (params.messages?.length ?? 0);
  if (typeof Worker === 'undefined' || workerDisabled || workload < WORKER_RECALL_MIN_WORKLOAD) {
    const { recallMemoryDigests } = await import('../core/memoryRecall');
    return recallMemoryDigests(params);
  }
  try {
    return await runWorkerTask<MemoryRecallResult>({
      type: 'recall-memory',
      params,
    });
  } catch {
    const { recallMemoryDigests } = await import('../core/memoryRecall');
    return recallMemoryDigests(params);
  }
}

/**
 * Runs hybrid memory recall via the stateful per-thread worker slab pool using
 * compact delta patches so untouched ChatMessage/SceneDigest object identity
 * stays hot in the worker's WeakMap caches. Auto-retries once with a full
 * reset on cold worker / epoch drift, and falls back to the main thread on
 * any error or small workload.
 */
export async function workerRecallThreadMemory(
  threadId: string,
  params: RecallMemoryWorkerParams
): Promise<MemoryRecallResult> {
  const messages = params.messages ?? [];
  const digests = params.digests ?? [];
  const workload = digests.length + messages.length;
  if (!threadId || typeof Worker === 'undefined' || workerDisabled || workload < WORKER_RECALL_MIN_WORKLOAD) {
    if (threadId && slabSyncMirror.has(threadId)) {
      workerEvictThreadSlab(threadId);
    }
    const { recallMemoryDigests } = await import('../core/memoryRecall');
    return recallMemoryDigests(params);
  }

  const scalarParams: Omit<RecallMemoryWorkerParams, 'messages' | 'digests'> = {
    mode: params.mode,
    queryText: params.queryText,
    excludeAfterIndex: params.excludeAfterIndex,
    topK: params.topK,
    maxTokens: params.maxTokens,
    recentQueryCount: params.recentQueryCount,
    userName: params.userName,
    charName: params.charName,
  };

  if (slabInFlightThreads.has(threadId)) {
    const { recallMemoryDigests } = await import('../core/memoryRecall');
    return recallMemoryDigests(params);
  }

  const startGlobalEpoch = globalSlabEvictEpoch;
  const startThreadEpoch = slabEvictEpochs.get(threadId) ?? 0;
  slabInFlightThreads.add(threadId);
  try {
    const patch = slabSyncMirror.buildPatch(threadId, messages, digests, false);
    const resp = await runWorkerTask<RecallMemoryDeltaResult>({
      type: 'recall-memory-delta',
      patch,
      params: scalarParams,
    });
    if (
      globalSlabEvictEpoch !== startGlobalEpoch ||
      (slabEvictEpochs.get(threadId) ?? 0) !== startThreadEpoch
    ) {
      slabSyncMirror.evict(threadId);
      const { recallMemoryDigests } = await import('../core/memoryRecall');
      return recallMemoryDigests(params);
    }
    if (!resp.needsFullSync) {
      return resp.result;
    }

    // Worker evicted thread or drifted epoch — retry exactly once with fullReset
    const fullPatch = slabSyncMirror.buildPatch(threadId, messages, digests, true);
    const retryResp = await runWorkerTask<RecallMemoryDeltaResult>({
      type: 'recall-memory-delta',
      patch: fullPatch,
      params: scalarParams,
    });
    if (
      globalSlabEvictEpoch !== startGlobalEpoch ||
      (slabEvictEpochs.get(threadId) ?? 0) !== startThreadEpoch
    ) {
      slabSyncMirror.evict(threadId);
      const { recallMemoryDigests } = await import('../core/memoryRecall');
      return recallMemoryDigests(params);
    }
    if (!retryResp.needsFullSync) {
      return retryResp.result;
    }
    slabSyncMirror.evict(threadId);
    const { recallMemoryDigests } = await import('../core/memoryRecall');
    return recallMemoryDigests(params);
  } catch {
    slabSyncMirror.evict(threadId);
    const { recallMemoryDigests } = await import('../core/memoryRecall');
    return recallMemoryDigests(params);
  } finally {
    slabInFlightThreads.delete(threadId);
  }
}

/**
 * Evicts a thread's warm slab from both the main-thread sync mirror and the
 * background worker pool (or clears all slabs when `threadId` is omitted).
 */
export function workerEvictThreadSlab(threadId?: string): void {
  if (threadId === undefined) {
    globalSlabEvictEpoch += 1;
    slabEvictEpochs.clear();
  } else {
    slabEvictEpochs.set(threadId, (slabEvictEpochs.get(threadId) ?? 0) + 1);
  }
  slabSyncMirror.evict(threadId);
  if (!workerInstance || workerDisabled) return;
  try {
    runWorkerTask<{ ok: true }>({
      type: 'evict-thread-slab',
      threadId,
    }).catch(() => {});
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Offloads heavy prompt preview assembly (large histories or lorebooks) to the
 * background worker. Uses a monotonic sequence token so out-of-order replies
 * are discarded cleanly instead of overwriting newer edits.
 */
export async function workerAssemblePromptPreview(
  params: AssemblePromptWorkerParams
): Promise<{ stale: boolean; prompt?: AssembledPrompt }> {
  const seq = ++latestPromptPreviewSeq;
  if (typeof Worker === 'undefined' || workerDisabled) {
    const { assemblePrompt } = await import('../core/promptBuilder');
    return { stale: false, prompt: assemblePrompt(params) };
  }
  try {
    const prompt = await runWorkerTask<AssembledPrompt>({
      type: 'assemble-prompt-preview',
      params,
    });
    if (seq !== latestPromptPreviewSeq) {
      return { stale: true };
    }
    return { stale: false, prompt };
  } catch {
    if (seq !== latestPromptPreviewSeq) {
      return { stale: true };
    }
    const { assemblePrompt } = await import('../core/promptBuilder');
    return { stale: false, prompt: assemblePrompt(params) };
  }
}

export async function workerEncryptSecretVault(
  entries: SecretEntry[],
  passphrase: string,
  iterations?: number
): Promise<EncryptedSecretVaultRecord> {
  if (typeof Worker === 'undefined' || workerDisabled) {
    return encryptSecretsWithPassphrase(entries, passphrase, iterations);
  }
  try {
    return await runWorkerTask<EncryptedSecretVaultRecord>({
      type: 'encrypt-secret-vault',
      entries,
      passphrase,
      iterations,
    });
  } catch (err) {
    if (err instanceof WorkerTaskExecutionError) {
      throw err;
    }
    return encryptSecretsWithPassphrase(entries, passphrase, iterations);
  }
}

export async function workerDecryptSecretVault(
  record: EncryptedSecretVaultRecord,
  passphrase: string
): Promise<SecretEntry[]> {
  if (typeof Worker === 'undefined' || workerDisabled) {
    return decryptSecretsWithPassphrase(record, passphrase);
  }
  try {
    return await runWorkerTask<SecretEntry[]>({
      type: 'decrypt-secret-vault',
      record,
      passphrase,
    });
  } catch (err) {
    if (err instanceof WorkerTaskExecutionError) {
      throw err;
    }
    return decryptSecretsWithPassphrase(record, passphrase);
  }
}

export async function workerParseTiktokenTable(
  rawText: string,
  family?: string
): Promise<{ ranks: Map<string, number>; vocabSize: number }> {
  if (typeof Worker === 'undefined' || workerDisabled) {
    const { parseTiktokenRankTable } = await import('../core/bpeTokenizer');
    return parseTiktokenRankTable(rawText);
  }
  try {
    return await runWorkerTask<{ ranks: Map<string, number>; vocabSize: number }>({
      type: 'parse-tiktoken-table',
      rawText,
      family,
    });
  } catch {
    const { parseTiktokenRankTable } = await import('../core/bpeTokenizer');
    return parseTiktokenRankTable(rawText);
  }
}

export async function workerCountBpeTokens(
  family: string,
  text: string
): Promise<number | null> {
  if (typeof Worker === 'undefined' || workerDisabled) {
    return null;
  }
  try {
    return await runWorkerTask<number>({
      type: 'count-bpe-tokens',
      family,
      text,
    });
  } catch {
    return null;
  }
}
