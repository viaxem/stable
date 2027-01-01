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

interface StaticSidecar {
  filePath: string;
  size: number;
  etag: string;
}

interface StaticAssetEntry {
  urlPath: string;
  mime: string;
  cacheControl: string;
  raw?: StaticSidecar;
  br?: StaticSidecar;
  gz?: StaticSidecar;
}

function makeWeakEtag(size: number, mtimeMs: number, suffix: string): string {
  return `W/"${size.toString(16)}-${Math.trunc(mtimeMs).toString(16)}${suffix}"`;
}

function ifNoneMatchHit(header: string | string[] | undefined, etag: string): boolean {
  if (!header) return false;
  const raw = Array.isArray(header) ? header.join(',') : header;
  if (raw.trim() === '*') return true;
  const bare = etag.startsWith('W/') ? etag.slice(2) : etag;
  for (const part of raw.split(',')) {
    const token = part.trim();
    if (!token) continue;
    const tokenBare = token.startsWith('W/') ? token.slice(2) : token;
    if (token === etag || tokenBare === bare) return true;
  }
  return false;
}

function buildStaticAssetIndex(distDir: string): Map<string, StaticAssetEntry> {
  const index = new Map<string, StaticAssetEntry>();
  if (!fs.existsSync(distDir)) return index;

  const statIfFile = (p: string): fs.Stats | null => {
    try {
      const s = fs.statSync(p);
      return s.isFile() ? s : null;
    } catch {
      return null;
    }
  };

  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      if (entry.name.endsWith('.br') || entry.name.endsWith('.gz')) continue;

      const ext = path.extname(entry.name).toLowerCase();
      const mime = PRECOMPRESSED_MIME[ext];
      if (!mime) continue;

      const rel = path.relative(distDir, fullPath).replace(/\\/g, '/');
      const urlPath = `/${rel}`;
      const isSw = urlPath === '/sw.js';
      const base = path.basename(fullPath);

      let cacheControl: string;
      if (isSw || base === 'index.html' || base === 'manifest.webmanifest') {
        cacheControl = 'no-cache';
      } else if (rel.startsWith('assets/') && !fullPath.endsWith('.html')) {
        cacheControl = 'public, max-age=31536000, immutable';
      } else {
        cacheControl = 'public, max-age=86400';
      }

      const rawStat = statIfFile(fullPath);
      const item: StaticAssetEntry = { urlPath, mime, cacheControl };
      if (rawStat) {
        item.raw = {
          filePath: fullPath,
          size: rawStat.size,
          etag: makeWeakEtag(rawStat.size, rawStat.mtimeMs, ''),
        };
      }
      if (!isSw) {
        const brPath = `${fullPath}.br`;
        const brStat = statIfFile(brPath);
        if (brStat) {
          item.br = {
            filePath: brPath,
            size: brStat.size,
            etag: makeWeakEtag(brStat.size, brStat.mtimeMs, '-br'),
          };
        }
        const gzPath = `${fullPath}.gz`;
        const gzStat = statIfFile(gzPath);
        if (gzStat) {
          item.gz = {
            filePath: gzPath,
            size: gzStat.size,
            etag: makeWeakEtag(gzStat.size, gzStat.mtimeMs, '-gz'),
          };
        }
      }
      if (item.raw || item.br || item.gz) {
        index.set(urlPath, item);
      }
    }
  };

  walk(distDir);
  return index;
}

function sendIndexedAsset(
  req: express.Request,
  res: express.Response,
  entry: StaticAssetEntry,
  sidecar: StaticSidecar,
  encoding: 'br' | 'gzip' | null
): void {
  res.setHeader('Cache-Control', entry.cacheControl);
  res.setHeader('Content-Type', entry.mime);
  res.setHeader('ETag', sidecar.etag);
  if (encoding) {
    res.setHeader('Content-Encoding', encoding);
    res.setHeader('Vary', 'Accept-Encoding');
  } else if (entry.br || entry.gz) {
    res.setHeader('Vary', 'Accept-Encoding');
  }
  if (ifNoneMatchHit(req.headers['if-none-match'], sidecar.etag)) {
    res.status(304).end();
    return;
  }
  res.setHeader('Content-Length', String(sidecar.size));
  if (req.method === 'HEAD') {
    res.status(200).end();
    return;
  }
  const stream = fs.createReadStream(sidecar.filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.status(404).end('Asset not found.');
    } else if (!res.destroyed && !res.writableEnded) {
      res.destroy();
    }
  });
  stream.pipe(res);
}

function hasMissingStaticExtension(urlPath: string): boolean {
  const slash = urlPath.lastIndexOf('/');
  const lastSeg = slash >= 0 ? urlPath.slice(slash + 1) : urlPath;
  if (!lastSeg || lastSeg.startsWith('.')) return false;
  const dot = lastSeg.lastIndexOf('.');
  if (dot <= 0 || dot === lastSeg.length - 1) return false;
  const ext = lastSeg.slice(dot).toLowerCase();
  return ext !== '.html' && ext !== '.htm';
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
  const assetIndex = buildStaticAssetIndex(distDir);
  const indexEntry = assetIndex.get('/index.html');

  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const rawPath = req.path;
    if (rawPath.endsWith('.br') || rawPath.endsWith('.gz')) {
      return next();
    }
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(rawPath);
    } catch {
      return next();
    }
    const entry = assetIndex.get(decodedPath);
    if (!entry) return next();

    const acceptEnc = String(req.headers['accept-encoding'] || '');
    if (entry.br && acceptsEncoding(acceptEnc, 'br')) {
      sendIndexedAsset(req, res, entry, entry.br, 'br');
      return;
    }
    if (entry.gz && acceptsEncoding(acceptEnc, 'gzip')) {
      sendIndexedAsset(req, res, entry, entry.gz, 'gzip');
      return;
    }
    if (entry.raw) {
      sendIndexedAsset(req, res, entry, entry.raw, null);
      return;
    }
    next();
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
    if (hasMissingStaticExtension(req.path)) {
      res.status(404).send('File not found.');
      return;
    }
    if (!indexEntry) {
      res.status(404).send('Build output not found. Run npm run build first.');
      return;
    }
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    if (indexEntry.br && acceptsEncoding(acceptEnc, 'br')) {
      sendIndexedAsset(req, res, indexEntry, indexEntry.br, 'br');
      return;
    }
    if (indexEntry.gz && acceptsEncoding(acceptEnc, 'gzip')) {
      sendIndexedAsset(req, res, indexEntry, indexEntry.gz, 'gzip');
      return;
    }
    if (indexEntry.raw) {
      sendIndexedAsset(req, res, indexEntry, indexEntry.raw, null);
      return;
    }
    res.status(404).send('Build output not found. Run npm run build first.');
  });
}
