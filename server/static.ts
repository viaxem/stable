import fs from 'fs';
import path from 'path';
import express from 'express';
import { PRECOMPRESSED_MIME } from './config';

function acceptsEncoding(header: string, target: 'br' | 'gzip'): boolean {
  const parts = header.toLowerCase().split(',');
  for (const raw of parts) {
    const [tokenRaw, ...params] = raw.trim().split(';');
    if (tokenRaw.trim() !== target) continue;
    let q = 1;
    for (const p of params) {
      const m = /^q\s*=\s*([0-9.]+)$/.exec(p.trim());
      if (m) {
        const parsed = Number(m[1]);
        q = Number.isFinite(parsed) ? parsed : 0;
      }
    }
    return q > 0;
  }
  return false;
}

export async function mountStaticOrVite(
  app: express.Express,
  rootDir: string,
  prodMode: boolean
): Promise<void> {
  if (!prodMode) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        allowedHosts: true,
      },
      appType: 'spa',
    });

    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) return next();
        const patched = result.code.replace(
          /let wsTransport = createWebSocketModuleRunnerTransport\([\s\S]*?wsTransport\.send\(data\);\s*\}\s*\};/,
          `return {
            async connect(handlers) { handlers?.onMessage?.({ type: 'connected' }); },
            async disconnect() {},
            async send() {},
          };`
        );
        res.setHeader('Content-Type', 'application/javascript');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
    return;
  }

  const rawDistDir = process.env.DIST_DIR?.trim();
  const distDir = rawDistDir ? path.resolve(rawDistDir) : path.resolve(rootDir, 'dist');

  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const rawPath = req.path;
    if (rawPath === '/sw.js' || rawPath.endsWith('.br') || rawPath.endsWith('.gz')) {
      return next();
    }
    const ext = path.extname(rawPath).toLowerCase();
    const mime = PRECOMPRESSED_MIME[ext];
    if (!mime) return next();
    let decodedRel: string;
    try {
      decodedRel = decodeURIComponent(rawPath).replace(/^\/+/, '');
    } catch {
      return next();
    }
    if (!decodedRel) return next();
    const targetPath = path.resolve(distDir, decodedRel);
    if (!targetPath.startsWith(distDir + path.sep)) return next();
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    let sidecarPath: string | null = null;
    let encoding: 'br' | 'gzip' | null = null;
    if (acceptsEncoding(acceptEnc, 'br') && fs.existsSync(`${targetPath}.br`)) {
      sidecarPath = `${targetPath}.br`;
      encoding = 'br';
    } else if (acceptsEncoding(acceptEnc, 'gzip') && fs.existsSync(`${targetPath}.gz`)) {
      sidecarPath = `${targetPath}.gz`;
      encoding = 'gzip';
    }
    if (!sidecarPath || !encoding) return next();
    const base = path.basename(targetPath);
    const rel = path.relative(distDir, targetPath).replace(/\\/g, '/');
    if (base === 'index.html' || base === 'manifest.webmanifest') {
      res.setHeader('Cache-Control', 'no-cache');
    } else if (rel.startsWith('assets/') && !targetPath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=86400');
    }
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Encoding', encoding);
    res.setHeader('Vary', 'Accept-Encoding');
    if (req.method === 'HEAD') {
      try {
        res.setHeader('Content-Length', String(fs.statSync(sidecarPath).size));
      } catch {
        return next();
      }
      res.status(200).end();
      return;
    }
    res.sendFile(sidecarPath);
  });

  app.use(
    express.static(distDir, {
      maxAge: '1d',
      index: false,
      setHeaders(res, filePath) {
        const base = path.basename(filePath);
        const rel = path.relative(distDir, filePath).replace(/\\/g, '/');
        if (base === 'sw.js' || base === 'index.html' || base === 'manifest.webmanifest') {
          res.setHeader('Cache-Control', 'no-cache');
        } else if (rel.startsWith('assets/') && !filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );

  app.all('/assets/*', (_req, res) => {
    res.status(404).send('Asset not found.');
  });

  app.get('*', (req, res) => {
    const indexHtml = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexHtml)) {
      res.status(404).send('Build output not found. Run npm run build first.');
      return;
    }
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    res.setHeader('Cache-Control', 'no-cache');
    if (acceptsEncoding(acceptEnc, 'br') && fs.existsSync(`${indexHtml}.br`)) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Encoding', 'br');
      res.setHeader('Vary', 'Accept-Encoding');
      res.sendFile(`${indexHtml}.br`);
      return;
    }
    if (acceptsEncoding(acceptEnc, 'gzip') && fs.existsSync(`${indexHtml}.gz`)) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.sendFile(`${indexHtml}.gz`);
      return;
    }
    res.sendFile(indexHtml);
  });
}
