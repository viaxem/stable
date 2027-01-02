import assert from 'node:assert/strict';
import test from 'node:test';
import { safeJsonParse, sanitizeHeaderValue, isUnsafeObjectKey } from './coreUtils';
import {
  getKokoroCacheStatus,
  isPiperVoiceCached,
  listCachedNeuralVoiceItems,
  type NeuralCacheSummary,
} from './voicePipeline';

test('safeJsonParse strips __proto__, constructor, and prototype at every depth', () => {
  const payload = '{"ok":1,"__proto__":{"polluted":true},"nested":{"constructor":{"bad":1},"prototype":{"x":2},"keep":"yes"}}';
  const parsed = safeJsonParse<Record<string, unknown>>(payload);
  assert.equal(parsed.ok, 1);
  assert.equal(Object.hasOwn(parsed, '__proto__'), false);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  const nested = parsed.nested as Record<string, unknown>;
  assert.equal(nested.keep, 'yes');
  assert.equal(Object.hasOwn(nested, 'constructor'), false);
  assert.equal(Object.hasOwn(nested, 'prototype'), false);
});

test('sanitizeHeaderValue strips CR, LF, and NUL control characters', () => {
  assert.equal(sanitizeHeaderValue('  tok\r\nInjected: bad\0value  '), 'tokInjected: badvalue');
  assert.equal(sanitizeHeaderValue('clean-token-123'), 'clean-token-123');
});

test('isUnsafeObjectKey flags prototype pollution keys', () => {
  assert.equal(isUnsafeObjectKey('__proto__'), true);
  assert.equal(isUnsafeObjectKey('constructor'), true);
  assert.equal(isUnsafeObjectKey('prototype'), true);
  assert.equal(isUnsafeObjectKey('safe_key'), false);
});

test('Kokoro & Piper cache helpers detect downloaded base packs and voices accurately', () => {
  const summary: NeuralCacheSummary = {
    cachedUrls: [],
    totalBytes: 90 * 1024 * 1024,
    hasKokoroModel: true,
    hasKokoroFp32Model: false,
    hasKokoroQ8Model: true,
    cachedVoices: ['kokoro:af_heart', 'piper:en_US-lessac-medium'],
  };

  // WASM plan matches Q8 pack + af_heart cached
  const wasmCached = getKokoroCacheStatus(summary, 'af_heart', 'wasm', false);
  assert.equal(wasmCached.baseCached, true);
  assert.equal(wasmCached.voiceCached, true);
  assert.equal(wasmCached.fullyCached, true);

  // Switching to uncached Kokoro voice keeps baseCached true, fullyCached false
  const wasmNewVoice = getKokoroCacheStatus(summary, 'am_adam', 'wasm', false);
  assert.equal(wasmNewVoice.baseCached, true);
  assert.equal(wasmNewVoice.voiceCached, false);
  assert.equal(wasmNewVoice.fullyCached, false);

  // WebGPU plan expects FP32 pack which is not cached yet
  const gpuPlan = getKokoroCacheStatus(summary, 'af_heart', 'webgpu', true);
  assert.equal(gpuPlan.baseCached, false);
  assert.equal(gpuPlan.fullyCached, false);

  // Piper cached checks
  assert.equal(isPiperVoiceCached(summary, 'en_US-lessac-medium'), true);
  assert.equal(isPiperVoiceCached(summary, 'en_US-amy-medium'), false);

  // Inventory lists model pack + both cached voices
  const items = listCachedNeuralVoiceItems(summary);
  assert.equal(items.length, 3);
  assert.equal(items[0].kind, 'model');
  assert.equal(items[0].removable, false);
  assert.equal(items[1].kind, 'voice');
  assert.equal(items[1].removable, true);
  assert.equal(items[2].engine, 'piper');
});
