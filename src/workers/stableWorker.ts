import {
  compressRecordForIdb,
  decodeStblBundle,
  decompressRecordFromIdb,
  encodeStblBundle,
} from '../core/stbl';
import { MemorySlabSession, recallMemoryDigests } from '../core/memoryRecall';
import { assemblePrompt } from '../core/promptBuilder';
import {
  decryptSecretsWithPassphrase,
  encryptSecretsWithPassphrase,
} from '../core/secretVault';
import { WorkerThreadSlabPool } from '../core/slabSync';
import {
  collectTransferables,
  createWorkerError,
  createWorkerSuccess,
  type RecallMemoryDeltaResult,
  type WorkerRequestEnvelope,
} from '../core/workerProtocol';

const slabPool = new WorkerThreadSlabPool();
const slabSessions = new Map<string, MemorySlabSession>();

function getOrCreateSlabSession(threadId: string): MemorySlabSession {
  let session = slabSessions.get(threadId);
  if (!session) {
    session = new MemorySlabSession();
  } else {
    slabSessions.delete(threadId);
  }
  slabSessions.set(threadId, session);
  const liveKeys = new Set(slabPool.keys());
  if (slabSessions.size > Math.max(4, liveKeys.size)) {
    for (const key of slabSessions.keys()) {
      if (key !== threadId && !liveKeys.has(key)) {
        slabSessions.delete(key);
      }
    }
  }
  return session;
}

const postToMain = (message: unknown, transfer?: Transferable[]) => {
  const scope = self as unknown as {
    postMessage: (msg: unknown, options?: { transfer?: Transferable[] }) => void;
  };
  if (transfer && transfer.length > 0) {
    const unique = Array.from(new Set(transfer));
    scope.postMessage(message, { transfer: unique });
  } else {
    scope.postMessage(message);
  }
};

self.onmessage = async (event: MessageEvent<WorkerRequestEnvelope>) => {
  const msg = event.data;
  if (!msg || typeof msg.id !== 'number' || !msg.task) return;

  try {
    switch (msg.task.type) {
      case 'compress-record': {
        const result = await compressRecordForIdb(msg.task.record, msg.task.minBytes ?? 512);
        const transfers =
          result && typeof result === 'object' && 'data' in result
            ? collectTransferables((result as { data: unknown }).data)
            : [];
        postToMain(createWorkerSuccess(msg.id, result), transfers);
        return;
      }
      case 'decompress-record': {
        const result = await decompressRecordFromIdb(msg.task.envelope);
        postToMain(createWorkerSuccess(msg.id, result));
        return;
      }
      case 'encode-stbl': {
        const encoded = await encodeStblBundle(msg.task.input);
        postToMain(createWorkerSuccess(msg.id, encoded), collectTransferables(encoded));
        return;
      }
      case 'decode-stbl': {
        const decoded = await decodeStblBundle(msg.task.buffer, {
          expectedKind: msg.task.expectedKind,
          recoverPartial: msg.task.recoverPartial,
        });
        const transfers: Transferable[] = [];
        for (const asset of decoded.assets) {
          transfers.push(...collectTransferables(asset.bytes));
          transfers.push(...collectTransferables(asset.sha256));
        }
        for (const extra of decoded.extraChunks) {
          transfers.push(...collectTransferables(extra.bytes));
        }
        postToMain(createWorkerSuccess(msg.id, decoded), transfers);
        return;
      }
      case 'recall-memory': {
        const result = recallMemoryDigests(msg.task.params);
        postToMain(createWorkerSuccess(msg.id, result));
        return;
      }
      case 'recall-memory-delta': {
        const applied = slabPool.applyPatch(msg.task.patch);
        if (!applied.ok) {
          slabSessions.delete(msg.task.patch.threadId);
          const response: RecallMemoryDeltaResult = { needsFullSync: true };
          postToMain(createWorkerSuccess(msg.id, response));
          return;
        }
        const session = getOrCreateSlabSession(msg.task.patch.threadId);
        const result = recallMemoryDigests({
          ...msg.task.params,
          messages: applied.messages,
          digests: applied.digests,
          session,
        });
        const response: RecallMemoryDeltaResult = { needsFullSync: false, result };
        postToMain(createWorkerSuccess(msg.id, response));
        return;
      }
      case 'evict-thread-slab': {
        slabPool.evict(msg.task.threadId);
        if (msg.task.threadId === undefined) {
          slabSessions.clear();
        } else {
          slabSessions.delete(msg.task.threadId);
        }
        postToMain(createWorkerSuccess(msg.id, { ok: true }));
        return;
      }
      case 'assemble-prompt-preview': {
        const prompt = assemblePrompt(msg.task.params);
        postToMain(createWorkerSuccess(msg.id, prompt));
        return;
      }
      case 'encrypt-secret-vault': {
        const record = await encryptSecretsWithPassphrase(
          msg.task.entries,
          msg.task.passphrase,
          msg.task.iterations
        );
        postToMain(createWorkerSuccess(msg.id, record));
        return;
      }
      case 'decrypt-secret-vault': {
        const entries = await decryptSecretsWithPassphrase(
          msg.task.record,
          msg.task.passphrase
        );
        postToMain(createWorkerSuccess(msg.id, entries));
        return;
      }
      default: {
        postToMain(createWorkerError(msg.id, 'Unsupported worker task.'));
      }
    }
  } catch (err) {
    postToMain(createWorkerError(msg.id, err));
  }
};
