import test from 'node:test';
import assert from 'node:assert/strict';
import type { SceneDigest } from '../types/stable';
import {
  cosineInt8Arbitrary,
  decodeInt8Base64,
  encodeInt8Base64,
  quantizeEmbeddingToInt8,
} from '../services/embeddingsService';
import { recallMemoryDigests, sanitizeSceneDigests } from './memoryRecall';
import { computeDigestSyncSignature } from './slabSync';
import { decodeMemoryDigestChunk, encodeMemoryDigestChunk } from './stblChunks';

test('symmetric Int8 quantization and base64 round-trip retain >0.995 cosine similarity', () => {
  const vecA = new Array(256).fill(0).map((_, i) => Math.sin(i * 0.17) + Math.cos(i * 0.05) * 0.4);
  const vecB = vecA.map((v, i) => v + Math.sin(i * 1.1) * 0.08);
  const qA = quantizeEmbeddingToInt8(vecA);
  const qB = quantizeEmbeddingToInt8(vecB);
  assert.equal(qA.length, 256);

  // Full float32 cosine
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    na += vecA[i] * vecA[i];
    nb += vecB[i] * vecB[i];
  }
  const exactCos = dot / Math.sqrt(na * nb);
  const roundTripped = decodeInt8Base64(encodeInt8Base64(qA));
  assert.ok(roundTripped !== null);
  const quantCos = cosineInt8Arbitrary(roundTripped, qB);
  assert.ok(Math.abs(exactCos - quantCos) < 0.005, `expected cosine drift <0.005, got ${Math.abs(exactCos - quantCos)}`);
});

test('sanitizeSceneDigests preserves valid neuralVec + neuralModel and drops corrupted values', () => {
  const q = quantizeEmbeddingToInt8([0.5, -0.5, 0.25, 0.9]);
  const b64 = encodeInt8Base64(q);
  const out = sanitizeSceneDigests([
    {
      id: 'd1',
      rangeStart: 0,
      rangeEnd: 5,
      text: 'The captain hid the ledger beneath the floorboards.',
      keywords: ['ledger'],
      neuralVec: b64,
      neuralModel: 'gemini-embedding-2',
      createdAt: 1000,
    },
    {
      id: 'd2',
      rangeStart: 6,
      rangeEnd: 10,
      text: 'A rainy evening by the pier.',
      keywords: [],
      neuralVec: '!!!not-valid-base64!!!',
      neuralModel: 'gemini-embedding-2',
      createdAt: 2000,
    },
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].neuralVec, b64);
  assert.equal(out[0].neuralModel, 'gemini-embedding-2');
  assert.equal(out[1].neuralVec, undefined);
  assert.equal(out[1].neuralModel, undefined);
});

test('STBL MEM1 chunk round-trips neuralVec and neuralModel losslessly', () => {
  const b64 = encodeInt8Base64(quantizeEmbeddingToInt8([1, 0, -1, 0.5, -0.25, 0.75]));
  const digests: SceneDigest[] = [
    {
      id: 'm1',
      rangeStart: 0,
      rangeEnd: 9,
      title: 'Midnight Pact',
      text: 'Signed the silent treaty.',
      keywords: ['treaty'],
      neuralVec: b64,
      neuralModel: 'gemini-embedding-2',
      createdAt: 42000,
      pinned: true,
    },
    {
      id: 'm2',
      rangeStart: 10,
      rangeEnd: 19,
      text: 'Plain legacy digest without neural vector.',
      keywords: ['legacy'],
      createdAt: 43000,
    },
  ];
  const { mem1 } = encodeMemoryDigestChunk([{ threadId: 't1', digests }], false);
  const decoded = decodeMemoryDigestChunk(mem1).get('t1');
  assert.ok(decoded && decoded.length === 2);
  assert.equal(decoded[0].neuralVec, b64);
  assert.equal(decoded[0].neuralModel, 'gemini-embedding-2');
  assert.equal(decoded[0].pinned, true);
  assert.equal(decoded[1].neuralVec, undefined);
  assert.equal(decoded[1].neuralModel, undefined);
});

test('computeDigestSyncSignature changes when neuralVec or neuralModel updates', () => {
  const base: SceneDigest = {
    id: 'sig1',
    rangeStart: 0,
    rangeEnd: 4,
    text: 'Morning tea in the courtyard.',
    keywords: ['tea'],
    createdAt: 1000,
  };
  const b64 = encodeInt8Base64(quantizeEmbeddingToInt8([0.2, 0.8, -0.1, 0.4]));
  const s0 = computeDigestSyncSignature(base);
  const s1 = computeDigestSyncSignature({ ...base, neuralVec: b64, neuralModel: 'gemini-embedding-2' });
  const s2 = computeDigestSyncSignature({ ...base, neuralVec: b64, neuralModel: 'text-embedding-3-small' });
  assert.notEqual(s0, s1);
  assert.notEqual(s1, s2);
});

test('recallMemoryDigests RRF neural fusion promotes zero-lexical-overlap paraphrases and respects model filter', () => {
  const targetVec = new Array(16).fill(0).map((_, i) => (i < 4 ? 1 : 0));
  const noiseVec = new Array(16).fill(0).map((_, i) => (i >= 8 && i < 12 ? 1 : 0));
  const queryVec = quantizeEmbeddingToInt8(targetVec);

  const digests: SceneDigest[] = [
    {
      id: 'paraphrase-target',
      rangeStart: 0,
      rangeEnd: 4,
      title: 'Crimson Blossom',
      text: 'She secretly tucked a scarlet petal inside his coat pocket.',
      keywords: ['scarlet', 'petal'],
      neuralVec: encodeInt8Base64(quantizeEmbeddingToInt8(targetVec)),
      neuralModel: 'gemini-embedding-2',
      createdAt: 1000,
    },
    {
      id: 'distractor-a',
      rangeStart: 5,
      rangeEnd: 9,
      title: 'Harbor Fog',
      text: 'Iron anchors groaned beneath the heavy harbor mist.',
      keywords: ['anchor', 'harbor'],
      neuralVec: encodeInt8Base64(quantizeEmbeddingToInt8(noiseVec)),
      neuralModel: 'gemini-embedding-2',
      createdAt: 2000,
    },
  ];

  // Query shares zero lexical tokens with 'paraphrase-target'
  const withNeural = recallMemoryDigests({
    mode: 'hybrid',
    digests,
    messages: [],
    queryText: 'unspoken affection memento',
    topK: 2,
    maxTokens: 256,
    queryNeuralVec: queryVec,
    neuralModel: 'gemini-embedding-2',
  });
  assert.ok(withNeural.items.length >= 1);
  assert.equal(withNeural.items[0].id, 'paraphrase-target');
  assert.ok((withNeural.items[0].neuralScore ?? 0) > 0.95);

  // Model mismatch isolates neural score to 0 cleanly
  const wrongModel = recallMemoryDigests({
    mode: 'hybrid',
    digests,
    messages: [],
    queryText: 'unspoken affection memento',
    topK: 2,
    maxTokens: 256,
    queryNeuralVec: queryVec,
    neuralModel: 'different-model',
  });
  assert.equal(wrongModel.items[0]?.neuralScore ?? 0, 0);
});
