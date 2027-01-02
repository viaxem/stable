import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeInlineStyle, parseScopedHudCss } from './safeHtml';
import { resolveBackdropStyle, detectMoodFromText } from './vnExpressions';
import { executeStScript, type StScriptHandlers } from './stScript';
import { downloadTokenizerFamily } from './bpeTokenizer';

function makeHandlers(vars: Record<string, string> = {}) {
  const globals: Record<string, string> = {};
  const notifications: string[] = [];
  const handlers: StScriptHandlers = {
    send: () => {},
    continueReply: () => {},
    impersonate: () => {},
    setNote: () => {},
    swipe: () => {},
    searchLore: () => [],
    getVar: (k) => vars[k] ?? '',
    setVar: (k, v) => {
      vars[k] = v;
    },
    deleteVar: (k) => {
      delete vars[k];
    },
    getGlobalVar: (k) => globals[k] ?? '',
    setGlobalVar: (k, v) => {
      globals[k] = v;
    },
    notify: (msg) => notifications.push(msg),
  };
  return { handlers, vars, notifications };
}

describe('deep audit regression & PoC verification', () => {
  it('blocks CSS comment obfuscation bypasses in inline styles and HUD CSS', () => {
    const bypass = sanitizeInlineStyle(
      'background: url/*bypass*/(https://tracker.invalid/px); color: red'
    );
    assert.equal(bypass.background, undefined);
    assert.equal(bypass.color, 'red');

    const nested = sanitizeInlineStyle('background: u/*a/*b*/c*/rl(https://tracker.invalid/px)');
    assert.equal(nested.background, undefined);

    const unclosed = sanitizeInlineStyle('background: url(/*unclosed');
    assert.equal(unclosed.background, undefined);

    const hudUnclosed = parseScopedHudCss('.box { color: red; /* dangling');
    assert.equal(hudUnclosed.length, 0);

    const hudBypass = parseScopedHudCss('.box { background: url/*x*/(https://evil.invalid/px); }');
    assert.equal(hudBypass.length, 0);
  });

  it('rejects SVG data URIs, unsafe idb-asset URIs, and honors forbidExternalMedia in VN backdrops', () => {
    const svg = resolveBackdropStyle('data:image/svg+xml;base64,PHN2Zy8+');
    assert.equal(svg.imageUrl, undefined);
    assert.ok(svg.background);

    const badIdb = resolveBackdropStyle('idb-asset://../evil');
    assert.equal(badIdb.imageUrl, undefined);

    const goodIdb = resolveBackdropStyle('idb-asset://scene_01.webp');
    assert.equal(goodIdb.imageUrl, 'idb-asset://scene_01.webp');

    const blockedExternal = resolveBackdropStyle('https://cdn.example.com/bg.png', {
      forbidExternalMedia: true,
    });
    assert.equal(blockedExternal.imageUrl, undefined);
    assert.ok(blockedExternal.background);

    const allowedExternal = resolveBackdropStyle('https://cdn.example.com/bg.png', {
      forbidExternalMedia: false,
    });
    assert.equal(allowedExternal.imageUrl, 'https://cdn.example.com/bg.png');

    const rasterData = resolveBackdropStyle('data:image/png;base64,iVBORw0KGgo=');
    assert.equal(rasterData.imageUrl, 'data:image/png;base64,iVBORw0KGgo=');

    assert.equal(detectMoodFromText('*She smiles warmly and laughs.*'), 'happy');
  });

  it('evaluates STScript quoted operators safely, guards deep negation, and caps exponential string growth', async () => {
    const { handlers: h1, notifications: n1 } = makeHandlers();
    await executeStScript('/if "a || b" == "a || b" {: /toast MATCHED :} {: /toast NO :}', h1);
    assert.deepEqual(n1, ['MATCHED']);

    const { handlers: h2, notifications: n2 } = makeHandlers();
    await executeStScript('/if "x && y" == "x && y" {: /toast OK :} {: /toast FAIL :}', h2);
    assert.deepEqual(n2, ['OK']);

    const { handlers: h3, notifications: n3 } = makeHandlers();
    await executeStScript('/if "hello contains world" == "hello contains world" {: /toast YES :}', h3);
    assert.deepEqual(n3, ['YES']);

    // Deep unary negation must not overflow the call stack
    const { handlers: h4 } = makeHandlers();
    const deepBang = '!'.repeat(200) + '1';
    const deepRes = await executeStScript(`/if ${deepBang} {: /toast YES :}`, h4);
    assert.equal(deepRes.abortedReason, undefined);

    // Exponential doubling must abort cleanly at the 32 KB string cap
    const { handlers: h5, vars: v5 } = makeHandlers({ x: 'AAAAAAAAAAAAAAAA' });
    const bombRes = await executeStScript('/times 40 {: /addvar x {{var::x}} :}', h5);
    assert.ok(bombRes.abortedReason && bombRes.abortedReason.includes('32768'));
    assert.ok((v5.x ?? '').length <= 32_768);
  });

  it('keeps heavy ML/WASM/worker chunks out of SW static cache and enforces status === 200', () => {
    const sw = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');
    assert.ok(sw.includes("const CACHE_NAME = 'stable-shell-v0.1.2-alpha';"));
    for (const token of [
      "url.pathname.includes('ttsWorker')",
      "url.pathname.includes('kokoro')",
      "url.pathname.includes('transformers')",
      "url.pathname.includes('phonemizer')",
      "url.pathname.includes('ort.')",
      "url.pathname.includes('ort-')",
      "url.pathname.endsWith('.wasm')",
      "url.pathname.endsWith('.onnx')",
      "url.pathname.endsWith('.map')",
    ]) {
      assert.ok(sw.includes(token), `sw.js must exclude ${token}`);
    }
    assert.ok(sw.includes('resp.status === 200 && !isHtmlResponse(resp)'));
    assert.ok(sw.includes('await Promise.all(keys.map((req) => cache.match(req)))'));
  });

  it('separates speech cancel_synth from downloads and configures idle model unload in TTS worker', () => {
    const audioSvc = fs.readFileSync(path.resolve(process.cwd(), 'src/services/audioService.ts'), 'utf8');
    const ttsWorker = fs.readFileSync(path.resolve(process.cwd(), 'src/workers/ttsWorker.ts'), 'utf8');

    assert.ok(audioSvc.includes("ttsWorkerInstance.postMessage({ type: 'cancel_synth' })"));
    assert.ok(!/stopAllSpeech[\s\S]{0,400}postMessage\(\{\s*type:\s*'cancel'\s*\}\)/.test(audioSvc));
    assert.ok(ttsWorker.includes("msg.type === 'cancel_synth'"));
    assert.ok(ttsWorker.includes("msg.type === 'unload'"));
    assert.ok(ttsWorker.includes('const IDLE_UNLOAD_MS = 90_000;'));
    assert.ok(ttsWorker.includes('const MAX_TTS_ASSET_BYTES = 250 * 1024 * 1024;'));
    assert.ok(ttsWorker.includes('releasePiperSessionEntry(entry)'));
  });

  it('enforces download size cap in bpeTokenizer', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response('ok', {
        status: 200,
        headers: { 'content-length': String(32 * 1024 * 1024) },
      })) as typeof fetch;
    try {
      await assert.rejects(() => downloadTokenizerFamily('cl100k'), /maximum allowed size/i);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
