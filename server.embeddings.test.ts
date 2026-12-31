import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createStableApp } from './server';

async function withServer(
  envPatch: Record<string, string | undefined>,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(envPatch)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const { httpServer } = await createStableApp({ prod: true });
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const addr = httpServer.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      httpServer.close((err) => (err ? reject(err) : resolve()))
    );
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('/api/embeddings rejects invalid payloads and blocks SSRF loopback OpenAI baseUrl', async () => {
  await withServer({ ALLOW_INSECURE_HTTP_UPSTREAM: undefined }, async (baseUrl) => {
    const emptyTexts = await fetch(`${baseUrl}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'openai', model: 'text-embedding-3-small', texts: [] }),
    });
    assert.equal(emptyTexts.status, 400);

    const ssrfResp = await fetch(`${baseUrl}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai',
        baseUrl: 'http://169.254.169.254/latest/meta-data',
        model: 'text-embedding-3-small',
        texts: ['hello world'],
      }),
    });
    assert.ok(
      ssrfResp.status >= 400 && ssrfResp.status < 500,
      `expected 4xx SSRF block, got ${ssrfResp.status}`
    );

    const badProvider = await fetch(`${baseUrl}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'bogus', texts: ['hi'] }),
    });
    assert.equal(badProvider.status, 400);
  });
});

test('/api/vault/status reports ephemeralWarning on cloud env without explicit STABLE_VAULT_DIR', async () => {
  await withServer({ K_SERVICE: 'stable-test', STABLE_VAULT_DIR: undefined }, async (baseUrl) => {
    const resp = await fetch(`${baseUrl}/api/vault/status`);
    assert.equal(resp.status, 200);
    const data = (await resp.json()) as { ephemeralWarning?: boolean; exists?: boolean };
    assert.equal(typeof data.exists, 'boolean');
    assert.equal(data.ephemeralWarning, true);
  });
});

test('/api/rust-blueprint returns modular files[] including Cargo.toml and src/*.rs', async () => {
  await withServer({}, async (baseUrl) => {
    const resp = await fetch(`${baseUrl}/api/rust-blueprint`);
    assert.equal(resp.status, 200);
    const data = (await resp.json()) as {
      cargoToml: string;
      mainRs: string;
      files: Array<{ path: string; content: string; sizeBytes: number }>;
    };
    assert.ok(data.cargoToml.includes('[package]'));
    assert.ok(data.mainRs.includes('async fn main'));
    assert.ok(
      Array.isArray(data.files) && data.files.length >= 10,
      `expected >=10 rust files, got ${data.files?.length}`
    );
    const paths = new Set(data.files.map((f) => f.path));
    assert.ok(paths.has('Cargo.toml'));
    assert.ok(paths.has('src/main.rs'));
    assert.ok(paths.has('src/embeddings.rs'));
    assert.ok(paths.has('src/vault.rs'));
    assert.ok(paths.has('src/security.rs'));
  });
});
