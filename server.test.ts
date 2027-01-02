import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createStableApp } from './server';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startTestServer(prod: boolean) {
  const { httpServer } = await createStableApp({ prod });
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve, reject) => httpServer.close((err) => (err ? reject(err) : resolve()))),
  };
}

describe('Express server HTTP & optimization checks (prod mode)', () => {
  let baseUrl = '';
  let close: () => Promise<void>;
  let tempVaultDir = '';
  const prevVaultEnv = process.env.STABLE_VAULT_DIR;

  before(async () => {
    tempVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stable-vault-test-'));
    process.env.STABLE_VAULT_DIR = tempVaultDir;
    const srv = await startTestServer(true);
    baseUrl = srv.baseUrl;
    close = srv.close;
  });

  after(async () => {
    if (close) await close();
    if (prevVaultEnv === undefined) delete process.env.STABLE_VAULT_DIR;
    else process.env.STABLE_VAULT_DIR = prevVaultEnv;
    if (tempVaultDir) {
      fs.rmSync(tempVaultDir, { recursive: true, force: true });
    }
  });

  it('GET /api/health returns ok, version 0.1.2-alpha, and microphone=(self) policy', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(String(res.headers.get('permissions-policy') || ''), /microphone=\(self\)/);
    const body = (await res.json()) as { ok: boolean; version: string };
    assert.equal(body.ok, true);
    assert.equal(body.version, '0.1.2-alpha');
  });

  it('GET /api/rust-blueprint returns Cargo.toml and main.rs strings', async () => {
    const res = await fetch(`${baseUrl}/api/rust-blueprint`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { cargoToml: string; mainRs: string };
    assert.ok(typeof body.cargoToml === 'string' && body.cargoToml.includes('[package]'));
    assert.ok(typeof body.mainRs === 'string' && body.mainRs.includes('build_app_router'));
  });

  it('rejects untrusted Host headers and enforces strict Cloud Run APP_URL allowlist', async () => {
    const sendWithHost = (hostHeader: string) =>
      new Promise<{ status: number }>((resolve, reject) => {
        import('node:http').then(({ default: http }) => {
          const req = http.request(
            `${baseUrl}/api/rust-blueprint`,
            { headers: { Host: hostHeader } },
            (resp) => {
              resp.resume();
              resolve({ status: resp.statusCode ?? 0 });
            }
          );
          req.on('error', reject);
          req.end();
        });
      });

    const evilRes = await sendWithHost('evil.example.com');
    assert.equal(evilRes.status, 403);

    const prevAppUrl = process.env.APP_URL;
    const prevKService = process.env.K_SERVICE;
    try {
      delete process.env.APP_URL;
      delete process.env.K_SERVICE;
      const nonCloudRunRes = await sendWithHost('arbitrary-tenant.run.app');
      assert.equal(nonCloudRunRes.status, 403);

      process.env.APP_URL = 'https://ais-dev-abc123.europe-west2.run.app';
      const matchingDev = await sendWithHost('ais-dev-abc123.europe-west2.run.app');
      assert.equal(matchingDev.status, 200);
      const matchingPre = await sendWithHost('ais-pre-abc123.europe-west2.run.app');
      assert.equal(matchingPre.status, 200);
      const otherTenant = await sendWithHost('other-tenant.europe-west2.run.app');
      assert.equal(otherTenant.status, 403);
    } finally {
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
      if (prevKService === undefined) delete process.env.K_SERVICE;
      else process.env.K_SERVICE = prevKService;
    }
  });

  it('blocks loopback and link-local SSRF targets on /api/models/openai and audio routes', async () => {
    for (const target of ['http://127.0.0.1:8080/v1', 'http://169.254.169.254/latest/meta-data/']) {
      const res = await fetch(`${baseUrl}/api/models/openai`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: target }),
      });
      assert.equal(res.status, 400, `Expected 400 for ${target}`);
      const body = (await res.json()) as { error?: string };
      assert.ok(typeof body.error === 'string' && body.error.length > 0);

      const ttsRes = await fetch(`${baseUrl}/api/audio/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: target, input: 'hello world' }),
      });
      assert.equal(ttsRes.status, 400);

      const sttRes = await fetch(`${baseUrl}/api/audio/transcriptions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: target, audioBase64: 'AQID' }),
      });
      assert.equal(sttRes.status, 400);
    }

    const emptySpeech = await fetch(`${baseUrl}/api/audio/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'https://api.openai.com/v1', input: '   ' }),
    });
    assert.equal(emptySpeech.status, 400);

    const emptyStt = await fetch(`${baseUrl}/api/audio/transcriptions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'https://api.openai.com/v1', audioBase64: '' }),
    });
    assert.equal(emptyStt.status, 400);
  });

  it('handles encrypted vault sync status, push, optimistic revision conflict, and pull', async () => {
    const emptyStatusRes = await fetch(`${baseUrl}/api/vault/status`);
    assert.equal(emptyStatusRes.status, 200);
    const emptyStatus = (await emptyStatusRes.json()) as { exists: boolean; revision: number };
    assert.equal(emptyStatus.exists, false);
    assert.equal(emptyStatus.revision, 0);

    // Rejects invalid / non-SSYN payload
    const badPush = await fetch(`${baseUrl}/api/vault/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array([1, 2, 3, 4]),
    });
    assert.equal(badPush.status, 400);

    // Build valid SSYN v1 header + 64 random-like bytes
    const sampleEnvelope = new Uint8Array(64);
    sampleEnvelope.set([0x53, 0x53, 0x59, 0x4e, 1], 0);
    sampleEnvelope.fill(0xab, 5);

    const push1 = await fetch(`${baseUrl}/api/vault/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Stable-Vault-Revision': '0',
        'X-Stable-Vault-Device': 'dev_test1234',
      },
      body: sampleEnvelope,
    });
    assert.equal(push1.status, 200);
    const push1Json = (await push1.json()) as { ok: boolean; revision: number; deviceId: string | null };
    assert.equal(push1Json.ok, true);
    assert.equal(push1Json.revision, 1);
    assert.equal(push1Json.deviceId, 'dev_test1234');

    // Stale revision must conflict with 409
    const stalePush = await fetch(`${baseUrl}/api/vault/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Stable-Vault-Revision': '0',
      },
      body: sampleEnvelope,
    });
    assert.equal(stalePush.status, 409);

    const pullRes = await fetch(`${baseUrl}/api/vault/pull`);
    assert.equal(pullRes.status, 200);
    assert.equal(pullRes.headers.get('x-stable-vault-revision'), '1');
    assert.equal(pullRes.headers.get('x-stable-vault-device'), 'dev_test1234');
    const pulledBytes = new Uint8Array(await pullRes.arrayBuffer());
    assert.deepEqual(pulledBytes, sampleEnvelope);

    // Must write using Rust canonical filenames
    assert.ok(fs.existsSync(path.join(tempVaultDir, 'vault.stblsync')));
    assert.ok(fs.existsSync(path.join(tempVaultDir, 'vault.meta.json')));
  });

  it('reads legacy vault filenames, aligns missing-meta revisions, and serializes concurrent reads/writes', async () => {
    const primarySnap = path.join(tempVaultDir, 'vault.stblsync');
    const primaryMeta = path.join(tempVaultDir, 'vault.meta.json');
    const legacySnap = path.join(tempVaultDir, 'sync-snapshot.stblsync');
    const legacyMeta = path.join(tempVaultDir, 'sync-meta.json');
    for (const f of [primarySnap, primaryMeta, legacySnap, legacyMeta]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }

    const legacyEnv = new Uint8Array(64);
    legacyEnv.set([0x53, 0x53, 0x59, 0x4e, 1], 0);
    legacyEnv.fill(0xcd, 5);
    fs.writeFileSync(legacySnap, legacyEnv);
    fs.writeFileSync(
      legacyMeta,
      JSON.stringify({ revision: 5, sizeBytes: legacyEnv.byteLength, updatedAt: 1700000000000, deviceId: 'legacy_dev1' })
    );

    const statusLegacy = (await (await fetch(`${baseUrl}/api/vault/status`)).json()) as {
      exists: boolean;
      revision: number;
      deviceId: string | null;
    };
    assert.equal(statusLegacy.exists, true);
    assert.equal(statusLegacy.revision, 5);
    assert.equal(statusLegacy.deviceId, 'legacy_dev1');

    // Stale push against legacy revision 5 must conflict with currentRevision: 5
    const conflictLegacy = await fetch(`${baseUrl}/api/vault/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Stable-Vault-Revision': '4' },
      body: legacyEnv,
    });
    assert.equal(conflictLegacy.status, 409);
    const conflictBody = (await conflictLegacy.json()) as { currentRevision: number };
    assert.equal(conflictBody.currentRevision, 5);

    // Pushing with expected revision 5 writes primary vault.stblsync at revision 6
    const push6 = await fetch(`${baseUrl}/api/vault/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Stable-Vault-Revision': '5' },
      body: legacyEnv,
    });
    assert.equal(push6.status, 200);
    assert.equal(((await push6.json()) as { revision: number }).revision, 6);
    assert.ok(fs.existsSync(primarySnap));
    assert.ok(fs.existsSync(primaryMeta));

    // Missing meta with existing primary snapshot defaults to revision 1 everywhere (next push -> 2)
    fs.unlinkSync(primaryMeta);
    const noMetaStatus = (await (await fetch(`${baseUrl}/api/vault/status`)).json()) as { revision: number };
    assert.equal(noMetaStatus.revision, 1);
    const noMetaConflict = await fetch(`${baseUrl}/api/vault/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Stable-Vault-Revision': '0' },
      body: legacyEnv,
    });
    assert.equal(noMetaConflict.status, 409);
    const noMetaPush = await fetch(`${baseUrl}/api/vault/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Stable-Vault-Revision': '1' },
      body: legacyEnv,
    });
    assert.equal(noMetaPush.status, 200);
    assert.equal(((await noMetaPush.json()) as { revision: number }).revision, 2);

    // Concurrent status/pull/push serialize cleanly without bogus busy errors
    const nextEnv = new Uint8Array(64);
    nextEnv.set([0x53, 0x53, 0x59, 0x4e, 1], 0);
    nextEnv.fill(0xef, 5);
    const [rStatus, rPull, rPush] = await Promise.all([
      fetch(`${baseUrl}/api/vault/status`),
      fetch(`${baseUrl}/api/vault/pull`),
      fetch(`${baseUrl}/api/vault/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Stable-Vault-Revision': '2' },
        body: nextEnv,
      }),
    ]);
    assert.equal(rStatus.status, 200);
    assert.equal(rPull.status, 200);
    assert.equal(rPush.status, 200);
    assert.equal(((await rPush.json()) as { revision: number }).revision, 3);
  });

  it('serves precompressed .br/.gz sidecars with proper headers and excludes sw.js', async () => {
    const distDir = path.resolve(__dirname, 'dist');
    const assetsDir = path.join(distDir, 'assets');
    if (!fs.existsSync(assetsDir)) {
      throw new Error('dist/assets missing — run npm run build before running server.test.ts');
    }
    const brJs = fs.readdirSync(assetsDir).find((f) => f.endsWith('.js.br'));
    assert.ok(brJs, 'Expected at least one precompressed .js.br file in dist/assets');
    const jsName = brJs.slice(0, -3);

    // Fetch raw HTTP response so undici doesn't transparently strip Content-Encoding
    const rawGet = async (urlPath: string, acceptEncoding: string) => {
      const { default: http } = await import('node:http');
      return new Promise<{ status: number; headers: Record<string, string | string[] | undefined> }>(
        (resolve, reject) => {
          const req = http.request(
            `${baseUrl}${urlPath}`,
            { headers: { 'Accept-Encoding': acceptEncoding } },
            (resp) => {
              resp.resume();
              resp.on('end', () => resolve({ status: resp.statusCode ?? 0, headers: resp.headers }));
            }
          );
          req.on('error', reject);
          req.end();
        }
      );
    };

    const brRes = await rawGet(`/assets/${jsName}`, 'br, gzip');
    assert.equal(brRes.status, 200);
    assert.equal(brRes.headers['content-encoding'], 'br');
    assert.equal(brRes.headers['vary'], 'Accept-Encoding');
    assert.match(String(brRes.headers['content-type'] || ''), /application\/javascript/i);
    assert.equal(brRes.headers['cache-control'], 'public, max-age=31536000, immutable');

    const gzRes = await rawGet(`/assets/${jsName}`, 'gzip');
    assert.equal(gzRes.status, 200);
    assert.equal(gzRes.headers['content-encoding'], 'gzip');
    assert.equal(gzRes.headers['vary'], 'Accept-Encoding');

    const swRes = await rawGet('/sw.js', 'br, gzip');
    assert.equal(swRes.status, 200);
    assert.equal(swRes.headers['content-encoding'], undefined, 'sw.js must not be served precompressed');
    assert.equal(swRes.headers['cache-control'], 'no-cache');

    const missingRes = await rawGet('/assets/definitely-missing-file.js', 'br, gzip');
    assert.equal(missingRes.status, 404);
  });

  it('blocks SSRF targets and validates inputs on /api/test/anthropic and /api/chat/anthropic', async () => {
    for (const target of ['http://127.0.0.1:8080', 'http://169.254.169.254/latest/meta-data/']) {
      const testRes = await fetch(`${baseUrl}/api/test/anthropic`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: target, apiKey: 'sk-ant-test' }),
      });
      assert.equal(testRes.status, 400, `Expected 400 on /api/test/anthropic for ${target}`);

      const chatRes = await fetch(`${baseUrl}/api/chat/anthropic`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: target,
          apiKey: 'sk-ant-test',
          model: 'claude-sonnet-4-20250514',
          messages: [{ role: 'user', content: 'Hi' }],
        }),
      });
      assert.equal(chatRes.status, 400, `Expected 400 on /api/chat/anthropic for ${target}`);
    }

    const noKeyRes = await fetch(`${baseUrl}/api/test/anthropic`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'https://api.anthropic.com', apiKey: '' }),
    });
    assert.equal(noKeyRes.status, 400);

    const noKeyChatRes = await fetch(`${baseUrl}/api/chat/anthropic`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: 'https://api.anthropic.com',
        apiKey: '',
        model: 'claude-sonnet-5-6',
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    });
    assert.equal(noKeyChatRes.status, 400);

    const noKeyModelsRes = await fetch(`${baseUrl}/api/models/anthropic`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'https://api.anthropic.com', apiKey: '' }),
    });
    assert.equal(noKeyModelsRes.status, 400);

    const ssrfAnthropicModels = await fetch(`${baseUrl}/api/models/anthropic`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'http://127.0.0.1:8080', apiKey: 'sk-ant-test' }),
    });
    assert.equal(ssrfAnthropicModels.status, 400);

    const badGeminiOverride = await fetch(`${baseUrl}/api/models/gemini`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ overrideApiKey: 'bad\r\ninjection' }),
    });
    assert.equal(badGeminiOverride.status, 400);
  });

  it('rejects deprecated and malformed Gemini model IDs on /api/chat/gemini', async () => {
    for (const badModel of ['gemini-1.5-pro', 'gemini-2.0-flash', 'gemini-pro', 'gpt-4o']) {
      const res = await fetch(`${baseUrl}/api/chat/gemini`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: badModel,
          messages: [{ role: 'user', content: 'Hello' }],
        }),
      });
      assert.equal(res.status, 400, `Expected 400 for model "${badModel}"`);
      const body = (await res.json()) as { error?: string };
      assert.ok(typeof body.error === 'string' && body.error.length > 0);
    }
  });

  it('returns 404 JSON for unknown /api routes', async () => {
    const res = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(res.status, 404);
    const body = (await res.json()) as { error?: string };
    assert.ok(body.error);
  });

  it('keeps /api responses uncompressed, rejects oversized Content-Length with 413, and enforces vault rate limit', async () => {
    const bpStatus = await new Promise<{ status: number; contentEncoding: string | undefined }>((resolve, reject) => {
      const req = http.request(
        `${baseUrl}/api/rust-blueprint`,
        { headers: { 'Accept-Encoding': 'br, gzip' } },
        (res) => {
          res.resume();
          resolve({
            status: res.statusCode ?? 0,
            contentEncoding: typeof res.headers['content-encoding'] === 'string' ? res.headers['content-encoding'] : undefined,
          });
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(bpStatus.status, 200);
    assert.equal(bpStatus.contentEncoding, undefined, '/api JSON must not be dynamically compressed');

    const oversizedStatus = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        `${baseUrl}/api/test/gemini`,
        {
          method: 'POST',
          agent: false,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': String(5 * 1024 * 1024),
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }
      );
      req.on('error', reject);
      req.end('{}');
    });
    assert.equal(oversizedStatus, 413, 'Declared Content-Length above 4 MiB route cap must return 413');

    let saw429 = false;
    for (let i = 0; i < 35; i++) {
      const res = await fetch(`${baseUrl}/api/vault/status`);
      if (res.status === 429) {
        saw429 = true;
        break;
      }
    }
    assert.equal(saw429, true, 'Dedicated vault rate limit must return 429');

    const healthAfter = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthAfter.status, 200);
  });

  it('scans /modules JSON manifests safely on /api/modules', async () => {
    const res = await new Promise<{ status: number; contentEncoding: string | undefined; body: string }>(
      (resolve, reject) => {
        const req = http.request(
          `${baseUrl}/api/modules`,
          { agent: false, headers: { 'Accept-Encoding': 'br, gzip' } },
          (resp) => {
            const chunks: Buffer[] = [];
            resp.on('data', (c: Buffer) => chunks.push(c));
            resp.on('end', () => {
              resolve({
                status: resp.statusCode ?? 0,
                contentEncoding:
                  typeof resp.headers['content-encoding'] === 'string'
                    ? resp.headers['content-encoding']
                    : undefined,
                body: Buffer.concat(chunks).toString('utf8'),
              });
            });
          }
        );
        req.on('error', reject);
        req.end();
      }
    );
    assert.equal(res.status, 200);
    assert.equal(res.contentEncoding, undefined);
    const parsed = JSON.parse(res.body) as { modules?: Array<{ filename: string; manifest: { id: string } }> };
    assert.ok(Array.isArray(parsed.modules));
  });

  it('accepts *+json Content-Type, returns 404 for missing static files with extensions, and supports vault ETag 304', async () => {
    const plusJsonRes = await fetch(`${baseUrl}/api/test/gemini`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/vnd.stable+json' },
      body: JSON.stringify({ model: 'gemini-1.5-pro' }),
    });
    assert.equal(plusJsonRes.status, 400, '*+json must pass the 415 content-type check');

    const missingFont = await fetch(`${baseUrl}/missing-font.woff2`);
    assert.equal(missingFont.status, 404);
    const missingJs = await fetch(`${baseUrl}/missing-root.js`);
    assert.equal(missingJs.status, 404);

    // Ensure vault exists and check ETag / 304
    const pull1 = await fetch(`${baseUrl}/api/vault/pull`);
    if (pull1.status === 200) {
      const etag = pull1.headers.get('etag');
      assert.ok(etag && etag.startsWith('"v'), 'Vault pull must emit deterministic ETag');
      await pull1.arrayBuffer();
      const pull304 = await fetch(`${baseUrl}/api/vault/pull`, {
        headers: { 'If-None-Match': etag },
      });
      assert.equal(pull304.status, 304);
      assert.equal(pull304.headers.get('etag'), etag);
      assert.equal((await pull304.arrayBuffer()).byteLength, 0);
    }
  });

  it('validates strict base64/data-URI audio and frames multi-byte UTF-8 SSE chunks accurately', async () => {
    const { decodeBase64Capped } = await import('./server/audio');
    const { pumpUpstreamSseLines } = await import('./server/http');
    const { Readable } = await import('node:stream');

    assert.equal(decodeBase64Capped('not-valid-base64!!!', 1024), null);
    assert.equal(decodeBase64Capped('abc', 1024), null);
    const fromDataUri = decodeBase64Capped('data:audio/webm;base64,AQIDBA==', 1024);
    assert.ok(fromDataUri);
    assert.deepEqual([...fromDataUri], [1, 2, 3, 4]);
    assert.equal(decodeBase64Capped('AQIDBA==', 3), null);

    // Split a 4-byte emoji (🚀) and CJK text across 3-byte chunks to ensure byte-level framing never corrupts UTF-8
    const ssePayload = Buffer.from('data: {"delta":"hello 🚀 世界"}\r\n\r\ndata: {"delta":"ok"}\n\n', 'utf8');
    const chunks: Buffer[] = [];
    for (let i = 0; i < ssePayload.length; i += 3) {
      chunks.push(ssePayload.subarray(i, i + 3));
    }
    const lines: string[] = [];
    const ac = new AbortController();
    const res = await pumpUpstreamSseLines({
      upstream: Readable.from(chunks) as unknown as http.IncomingMessage,
      res: { destroyed: false } as unknown as Parameters<typeof pumpUpstreamSseLines>[0]['res'],
      signal: ac.signal,
      onLine: (line) => {
        if (line) lines.push(line);
      },
      shouldStop: () => false,
    });
    assert.equal(res.overflow, false);
    assert.equal(res.timedOut, false);
    assert.deepEqual(lines, ['data: {"delta":"hello 🚀 世界"}', 'data: {"delta":"ok"}']);
  });

  it('rejects symlinks escaping DIST_DIR when indexing precompressed static assets', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const express = (await import('express')).default;
    const { mountStaticOrVite } = await import('./server/static');

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stable-static-test-'));
    const outsideDir = path.join(tmpRoot, 'outside');
    const distDir = path.join(tmpRoot, 'dist');
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
    const secretFile = path.join(outsideDir, 'secret.js');
    fs.writeFileSync(secretFile, 'console.log("SECRET");');
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><title>ok</title>');
    try {
      fs.symlinkSync(secretFile, path.join(distDir, 'assets', 'leak.js'));
    } catch {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
      return;
    }

    const prevDist = process.env.DIST_DIR;
    process.env.DIST_DIR = distDir;
    const app = express();
    await mountStaticOrVite(app, tmpRoot, true);
    const srv = app.listen(0, '127.0.0.1');
    try {
      await new Promise<void>((resolve) => srv.once('listening', resolve));
      const addr = srv.address();
      assert.ok(addr && typeof addr === 'object');
      const leakRes = await fetch(`http://127.0.0.1:${addr.port}/assets/leak.js`);
      assert.equal(leakRes.status, 404, 'Symlink escaping DIST_DIR must not be indexed');
      const okRes = await fetch(`http://127.0.0.1:${addr.port}/index.html`);
      assert.equal(okRes.status, 200);
    } finally {
      srv.close();
      if (prevDist === undefined) delete process.env.DIST_DIR;
      else process.env.DIST_DIR = prevDist;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('pins jsDelivr CSP, returns 502 on malformed upstream JSON, and releases chunked body reservations after parse', async () => {
    const { classifyProxyErrorStatus } = await import('./server/http');
    assert.equal(classifyProxyErrorStatus(new SyntaxError('Unexpected token < in JSON')), 502);

    const { httpServer } = await createStableApp({ prod: true });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const addr = httpServer.address();
    assert.ok(addr && typeof addr === 'object');
    const port = addr.port;

    try {
      const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
      const csp = healthRes.headers.get('content-security-policy') || '';
      assert.ok(
        csp.includes('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/'),
        'CSP script-src must pin Transformers.js dist prefix'
      );
      assert.ok(!/cdn\.jsdelivr\.net[;\s]/.test(csp), 'CSP must not allow bare cdn.jsdelivr.net');

      // Issue 4 sequential/concurrent chunked chat requests (each reserves 24 MiB against 64 MiB cap)
      const sendChunkedChat = () =>
        new Promise<number>((resolve, reject) => {
          const req = http.request(
            {
              hostname: '127.0.0.1',
              port,
              path: '/api/chat/gemini',
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Transfer-Encoding': 'chunked',
                Origin: `http://127.0.0.1:${port}`,
              },
            },
            (res) => {
              res.resume();
              res.on('end', () => resolve(res.statusCode ?? 0));
            }
          );
          req.on('error', reject);
          req.write('{}');
          req.end();
        });

      const statuses = await Promise.all([
        sendChunkedChat(),
        sendChunkedChat(),
        sendChunkedChat(),
        sendChunkedChat(),
      ]);
      for (const s of statuses) {
        assert.notEqual(s, 503, 'Chunked body budget must not remain exhausted after parse');
      }
    } finally {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });
});
