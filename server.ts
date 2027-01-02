import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { registerAudioRoutes } from './server/audio';
import { readRustBlueprintJsonBuffer, readTackRoomModulesJsonBuffer } from './server/blueprint';
import {
  APP_VERSION,
  HOST,
  IS_PROD,
  PORT,
  UPSTREAM_STREAM_MAX_DURATION_MS,
  isCloudRunEnv,
} from './server/config';
import { registerEmbeddingRoutes } from './server/embeddings';
import { registerGeminiRoutes } from './server/gemini';
import { registerAnthropicRoutes, registerOpenAiRoutes } from './server/providers';
import {
  checkApiAuth,
  checkRateLimit,
  checkVaultRateLimit,
  releaseInflightBodyBytes,
  tryReserveInflightBodyBytes,
} from './server/security';
import { mountStaticOrVite } from './server/static';
import { registerVaultRoutes } from './server/vault';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function createStableApp(options?: { prod?: boolean }) {
  const prodMode = options?.prod ?? IS_PROD;
  const app = express();
  const httpServer = http.createServer(app);
  httpServer.headersTimeout = 10_000;
  httpServer.requestTimeout = 120_000;
  httpServer.keepAliveTimeout = 5_000;
  app.disable('x-powered-by');

  const isCloudRun = isCloudRunEnv();
  const rawTrustProxy = (process.env.TRUST_PROXY || '').trim().toLowerCase();
  const hasTrustProxy =
    rawTrustProxy === 'true' ||
    (/^\d+$/.test(rawTrustProxy) && Number(rawTrustProxy) > 0) ||
    Boolean(isCloudRun && rawTrustProxy !== 'false' && rawTrustProxy !== '0');
  if (rawTrustProxy === 'false' || rawTrustProxy === '0') {
    app.set('trust proxy', false);
  } else if (/^\d+$/.test(rawTrustProxy)) {
    app.set('trust proxy', Number(rawTrustProxy));
  } else if (rawTrustProxy === 'true' || isCloudRun) {
    app.set('trust proxy', 1);
  }

  // Baseline security headers & production CSP
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(), payment=(), usb=(), bluetooth=()');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    if (req.path === '/api' || req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    if (prodMode) {
      if (isCloudRun || req.secure) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      }
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; connect-src 'self' https: http://127.0.0.1:* http://localhost:*; worker-src 'self' blob:; frame-src 'none'; frame-ancestors 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'"
      );
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, version: APP_VERSION });
  });

  // Auth / Host allowlist / CSRF / rate limit / content-type / bounded body parsers
  app.use(
    '/api',
    (req, res, next) => {
      if (req.path === '/health') return next();
      if (!checkApiAuth(req, res, hasTrustProxy, isCloudRun)) return;

      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      if (!checkRateLimit(ip)) {
        res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
        return;
      }
      if (req.path === '/vault' || req.path.startsWith('/vault/')) {
        if (!checkVaultRateLimit(ip)) {
          res.status(429).json({
            error: 'Too many vault sync requests. Please wait a moment and try again.',
          });
          return;
        }
      }

      const isMutating = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
      if (isMutating) {
        const isVaultPush = req.method === 'POST' && req.path === '/vault/push';
        if (isVaultPush) {
          if (!req.is('application/octet-stream')) {
            res.status(415).json({ error: 'Content-Type must be application/octet-stream.' });
            return;
          }
        } else {
          const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
          const isJson = ct === 'application/json' || (ct.startsWith('application/') && ct.endsWith('+json'));
          if (!isJson) {
            res.status(415).json({ error: 'Content-Type must be application/json.' });
            return;
          }
        }
      }
      next();
    },
    (req, res, next) => {
      const isMutating = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
      if (!isMutating) return next();

      const isVaultPush = req.method === 'POST' && req.path === '/vault/push';
      const isAudioTranscribe = req.method === 'POST' && req.path === '/audio/transcriptions';
      const isChatRoute =
        req.method === 'POST' &&
        (req.path === '/chat/gemini' ||
          req.path === '/chat/anthropic' ||
          req.path === '/chat/openai');
      const isEmbeddingsRoute = req.method === 'POST' && req.path === '/embeddings';
      const routeLimitBytes = isVaultPush
        ? 32 * 1024 * 1024
        : isChatRoute
          ? 24 * 1024 * 1024
          : isAudioTranscribe
            ? 16 * 1024 * 1024
            : isEmbeddingsRoute
              ? 8 * 1024 * 1024
              : 4 * 1024 * 1024;

      const rawContentLenHeader = req.headers['content-length'];
      const rawContentLen =
        typeof rawContentLenHeader === 'string' && rawContentLenHeader.trim() !== ''
          ? Number(rawContentLenHeader.trim())
          : NaN;
      const reserveBytes =
        Number.isFinite(rawContentLen) && rawContentLen >= 0
          ? Math.min(Math.ceil(rawContentLen), routeLimitBytes)
          : routeLimitBytes;
      if (Number.isFinite(rawContentLen) && rawContentLen > routeLimitBytes) {
        res.status(413).json({ error: 'Request payload exceeds route size limit.' });
        return;
      }
      if (!tryReserveInflightBodyBytes(reserveBytes)) {
        res.status(503).json({ error: 'Server memory budget busy. Please retry shortly.' });
        return;
      }

      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        releaseInflightBodyBytes(reserveBytes);
      };
      res.once('finish', release);
      res.once('close', release);
      const wrapNext = (err?: unknown) => {
        // Release the body-parser reservation once parsing completes (not for the whole SSE stream).
        release();
        next(err);
      };

      if (isVaultPush) {
        req.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15_000);
        res.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15_000);
        express.raw({ type: 'application/octet-stream', limit: '32mb' })(req, res, wrapNext);
        return;
      }
      const jsonTypes = ['application/json', 'application/*+json'];
      if (isAudioTranscribe) {
        req.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15_000);
        res.setTimeout(UPSTREAM_STREAM_MAX_DURATION_MS + 15_000);
        express.json({ type: jsonTypes, limit: '16mb' })(req, res, wrapNext);
        return;
      }
      if (isChatRoute) {
        express.json({ type: jsonTypes, limit: '24mb' })(req, res, wrapNext);
        return;
      }
      if (isEmbeddingsRoute) {
        express.json({ type: jsonTypes, limit: '8mb' })(req, res, wrapNext);
        return;
      }
      express.json({ type: jsonTypes, limit: '4mb' })(req, res, wrapNext);
    }
  );

  app.get('/api/rust-blueprint', (_req, res) => {
    try {
      const jsonBuf = readRustBlueprintJsonBuffer(__dirname);
      if (!jsonBuf) {
        res.status(404).json({ error: 'Rust server blueprint files not found.' });
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(200).send(jsonBuf);
    } catch {
      res.status(500).json({ error: 'Failed to read Rust server blueprint files.' });
    }
  });

  app.get('/api/modules', (_req, res) => {
    try {
      const jsonBuf = readTackRoomModulesJsonBuffer(__dirname);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(200).send(jsonBuf);
    } catch {
      res.status(500).json({ error: 'Failed to scan /modules directory.' });
    }
  });

  registerGeminiRoutes(app);
  registerAnthropicRoutes(app);
  registerOpenAiRoutes(app);
  registerAudioRoutes(app);
  registerEmbeddingRoutes(app);
  registerVaultRoutes(app, __dirname);

  app.all('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  await mountStaticOrVite(app, __dirname, prodMode);

  return { app, httpServer };
}

export async function startServer() {
  const { httpServer } = await createStableApp({ prod: IS_PROD });
  httpServer.listen(PORT, HOST, () => {
    console.log(
      `Stable v${APP_VERSION} server listening on http://${HOST}:${PORT} (${IS_PROD ? 'production' : 'development'})`
    );
  });
}

const isMainModule =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  startServer().catch((err) => {
    console.error('Failed to start Stable server:', err);
    process.exit(1);
  });
}
