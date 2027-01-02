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
import { countBpeTokens, parseTiktokenRankTable } from '../core/bpeTokenizer';
import {
  collectTransferables,
  createWorkerError,
  createWorkerSuccess,
  type RecallMemoryDeltaResult,
  type WorkerRequestEnvelope,
} from '../core/workerProtocol';

const slabPool = new WorkerThreadSlabPool();
const slabSessions = new Map<string, MemorySlabSession>();
const workerTokenizerTables = new Map<string, Map<string, number>>();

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
        const buffersToTransfer: Uint8Array[] = [];
        for (const asset of decoded.assets) {
          buffersToTransfer.push(asset.bytes, asset.sha256);
        }
        for (const extra of decoded.extraChunks) {
          buffersToTransfer.push(extra.bytes);
        }
        postToMain(createWorkerSuccess(msg.id, decoded), collectTransferables(buffersToTransfer));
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
      case 'parse-tiktoken-table': {
        const parsed = parseTiktokenRankTable(msg.task.rawText);
        if (msg.task.family && parsed.ranks.size > 0) {
          workerTokenizerTables.set(msg.task.family, parsed.ranks);
        }
        postToMain(createWorkerSuccess(msg.id, parsed));
        return;
      }
      case 'count-bpe-tokens': {
        const table = workerTokenizerTables.get(msg.task.family);
        if (!table) {
          postToMain(createWorkerError(msg.id, `Tokenizer table "${msg.task.family}" is not cached in worker.`));
          return;
        }
        const count = countBpeTokens(msg.task.text, table, msg.task.family);
        postToMain(createWorkerSuccess(msg.id, count));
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
