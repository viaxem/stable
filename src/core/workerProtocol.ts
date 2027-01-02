import type { StblDecodedBundle, StblEncodeInput } from './stbl';
import type { IdbCompressedEnvelope } from './stbl';
import type { SlabDeltaPatch } from './slabSync';
import type { assemblePrompt } from './promptBuilder';
import type { MemoryRecallResult } from './memoryRecall';
import type { EncryptedSecretVaultRecord } from './secretVault';
import type { ChatMessage, MemoryRecallMode, SceneDigest, SecretEntry } from '../types/sable';

export type AssemblePromptWorkerParams = Parameters<typeof assemblePrompt>[0];

export interface RecallMemoryWorkerParams {
  mode: MemoryRecallMode;
  digests?: SceneDigest[];
  messages?: ChatMessage[];
  queryText?: string;
  excludeAfterIndex?: number;
  topK?: number;
  maxTokens?: number;
  recentQueryCount?: number;
  userName?: string;
  charName?: string;
}

export type RecallMemoryDeltaResult =
  | { needsFullSync: true }
  | { needsFullSync: false; result: MemoryRecallResult };

export type StableWorkerTask =
  | {
      type: 'compress-record';
      record: unknown;
      minBytes?: number;
    }
  | {
      type: 'decompress-record';
      envelope: IdbCompressedEnvelope;
    }
  | {
      type: 'encode-stbl';
      input: StblEncodeInput<unknown>;
    }
  | {
      type: 'decode-stbl';
      buffer: Uint8Array;
      expectedKind?: 'workspace' | 'character' | 'lorebook';
      recoverPartial?: boolean;
    }
  | {
      type: 'recall-memory';
      params: RecallMemoryWorkerParams;
    }
  | {
      type: 'recall-memory-delta';
      patch: SlabDeltaPatch;
      params: Omit<RecallMemoryWorkerParams, 'messages' | 'digests'>;
    }
  | {
      type: 'evict-thread-slab';
      threadId?: string;
    }
  | {
      type: 'assemble-prompt-preview';
      params: AssemblePromptWorkerParams;
    }
  | {
      type: 'encrypt-secret-vault';
      entries: SecretEntry[];
      passphrase: string;
      iterations?: number;
    }
  | {
      type: 'decrypt-secret-vault';
      record: EncryptedSecretVaultRecord;
      passphrase: string;
    }
  | {
      type: 'parse-tiktoken-table';
      rawText: string;
      family?: string;
    }
  | {
      type: 'count-bpe-tokens';
      family: string;
      text: string;
    };

export interface WorkerRequestEnvelope {
  id: number;
  task: StableWorkerTask;
}

export type WorkerResponseEnvelope =
  | {
      id: number;
      ok: true;
      result: unknown;
    }
  | {
      id: number;
      ok: false;
      error: string;
    };

export type DecodedStblWorkerResult<TMeta = unknown> = StblDecodedBundle<TMeta>;

export function createWorkerRequest(
  id: number,
  task: StableWorkerTask
): WorkerRequestEnvelope {
  return { id, task };
}

export function createWorkerSuccess(
  id: number,
  result: unknown
): WorkerResponseEnvelope {
  return { id, ok: true, result };
}

export function createWorkerError(
  id: number,
  error: unknown
): WorkerResponseEnvelope {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Worker task failed.';
  return { id, ok: false, error: message };
}

export function isWorkerResponseEnvelope(
  value: unknown
): value is WorkerResponseEnvelope {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  if (typeof obj.id !== 'number' || !Number.isFinite(obj.id) || typeof obj.ok !== 'boolean') {
    return false;
  }
  if (obj.ok) return 'result' in obj;
  return typeof obj.error === 'string';
}

/**
 * Returns transferable ArrayBuffers for zero-copy structured cloning when safe.
 * Accepts a standalone `Uint8Array` or an array of `Uint8Array`s and skips
 * shared, empty, or subarray-sliced buffers that could detach sibling views
 * or throw in postMessage.
 */
export function collectTransferables(value: unknown): Transferable[] {
  const pushIfSafe = (item: unknown, seen: Set<ArrayBuffer>, out: Transferable[]) => {
    if (
      item instanceof Uint8Array &&
      item.byteLength > 0 &&
      item.buffer instanceof ArrayBuffer &&
      item.byteOffset === 0 &&
      item.byteLength === item.buffer.byteLength &&
      !seen.has(item.buffer)
    ) {
      seen.add(item.buffer);
      out.push(item.buffer);
    }
  };
  if (value instanceof Uint8Array) {
    const out: Transferable[] = [];
    pushIfSafe(value, new Set(), out);
    return out;
  }
  if (Array.isArray(value)) {
    const seen = new Set<ArrayBuffer>();
    const out: Transferable[] = [];
    for (let i = 0; i < value.length; i++) {
      pushIfSafe(value[i], seen, out);
    }
    return out;
  }
  return [];
}
