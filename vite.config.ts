import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import { defineConfig } from 'vite';

const PRECOMPRESS_EXTS = new Set(['.js', '.css', '.html', '.svg', '.json', '.webmanifest']);
const PRECOMPRESS_MIN_BYTES = 1024;

function precompressDir(dir: string): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      precompressDir(full);
      continue;
    }
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!PRECOMPRESS_EXTS.has(ext) || entry.name === 'sw.js') continue;
    const raw = fs.readFileSync(full);
    if (raw.byteLength < PRECOMPRESS_MIN_BYTES) continue;
    const maxMode = process.env.STABLE_PRECOMPRESS_LEVEL === 'max';
    const br = zlib.brotliCompressSync(raw, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: maxMode ? 9 : 5 },
    });
    if (br.byteLength < raw.byteLength) {
      fs.writeFileSync(`${full}.br`, br);
    }
    const gz = zlib.gzipSync(raw, { level: maxMode ? 9 : 6 });
    if (gz.byteLength < raw.byteLength) {
      fs.writeFileSync(`${full}.gz`, gz);
    }
  }
}

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SW_PRECACHE_EXTS = new Set(['.js', '.css', '.woff2', '.svg', '.png', '.webp', '.jpg', '.jpeg']);
const ROOT_PRECACHE_FILES = [
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
];

function collectPrecacheFiles(dir: string, distDir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectPrecacheFiles(full, distDir, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!SW_PRECACHE_EXTS.has(ext) || entry.name.endsWith('.map')) continue;
      const rel = `/${path.relative(distDir, full).replace(/\\/g, '/')}`;
      out.push(rel);
    }
  }
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." still resolve in production builds,
      // and injects a deterministic content-hashed precache list into dist/sw.js.
      // Runs synchronously in-process with zero worker threads (Termux-safe).
      {
        name: 'copy-assets-and-stamp-sw',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }

          const swPath = path.join(distDir, 'sw.js');
          if (!fs.existsSync(swPath)) return;

          const precacheSet = new Set<string>(['/']);
          for (const rootFile of ROOT_PRECACHE_FILES) {
            const abs = path.join(distDir, rootFile.slice(1));
            if (fs.existsSync(abs)) precacheSet.add(rootFile);
          }
          const assetUrls: string[] = [];
          collectPrecacheFiles(path.join(distDir, 'assets'), distDir, assetUrls);
          collectPrecacheFiles(distAssets, distDir, assetUrls);
          for (const url of assetUrls) {
            if (
              url.includes('rustBlueprint-') ||
              url.includes('ttsWorker') ||
              url.includes('kokoro') ||
              url.includes('transformers') ||
              url.includes('phonemizer') ||
              url.includes('ort.') ||
              url.includes('ort-') ||
              url.includes('onnx')
            ) {
              continue;
            }
            precacheSet.add(url);
          }

          const precacheList = Array.from(precacheSet).sort();
          const hasher = crypto.createHash('sha256');
          for (const url of precacheList) {
            hasher.update(url);
            const diskFile = url === '/' ? path.join(distDir, 'index.html') : path.join(distDir, url.slice(1));
            if (fs.existsSync(diskFile) && fs.statSync(diskFile).isFile()) {
              hasher.update(fs.readFileSync(diskFile));
            }
          }
          const pkgJsonPath = path.resolve(ROOT_DIR, 'package.json');
          const version = fs.existsSync(pkgJsonPath)
            ? String((JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as { version?: string }).version || '0.1.2-alpha')
            : '0.1.2-alpha';
          const buildHash = hasher.digest('hex').slice(0, 8);
          const cacheName = `stable-shell-v${version}-${buildHash}`;

          const rawSw = fs.readFileSync(swPath, 'utf8');
          const stampedSw = rawSw
            .replace(/const CACHE_NAME = '[^']*';/, `const CACHE_NAME = '${cacheName}';`)
            .replace(
              /const PRECACHE_URLS = \[[\s\S]*?\];/,
              `const PRECACHE_URLS = ${JSON.stringify(precacheList, null, 2)};`
            );
          fs.writeFileSync(swPath, stampedSw, 'utf8');
          if (process.env.STABLE_FAST_BUILD !== '1') {
            precompressDir(distDir);
          }
        },
      },
      {
        name: 'shared-es-worker',
        apply: 'build',
        enforce: 'pre',
        transform(code: string, id: string) {
          if (!id.replace(/\\/g, '/').endsWith('/src/services/workerClient.ts')) return null;
          const target = "new Worker(new URL('../workers/stableWorker.ts', import.meta.url), {";
          if (!code.includes(target)) return null;
          const refId = this.emitFile({
            type: 'chunk',
            id: path.resolve(ROOT_DIR, 'src/workers/stableWorker.ts'),
            fileName: undefined,
          });
          return {
            code: code.replace(target, `new Worker(import.meta.ROLLUP_FILE_URL_${refId}, {`),
            map: null,
          };
        },
      },
    ],
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(ROOT_DIR, '.'),
      },
    },
    worker: {
      format: 'es' as const,
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/lucide-react')) {
              return 'vendor-icons';
            }
            const normId = id.replace(/\\/g, '/');
            if (normId.endsWith('/src/services/storage/streamingClient.ts')) {
              return 'streamingClient';
            }
            if (/\/src\/services\/storage\/(themes|normalization|shared|cssPrivacy)\.ts$/.test(normId)) {
              return 'storage-core';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
