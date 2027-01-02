const CACHE_NAME = 'stable-shell-v0.1.2-alpha';
const FONT_CACHE_NAME = 'stable-fonts-v1';
const MEDIA_CACHE_NAME = 'stable-media-v1';
const META_CACHE_NAME = 'stable-meta-v1';
const MAX_FONT_ENTRIES = 24;
const MAX_MEDIA_ENTRIES = 50;
const MAX_OPAQUE_MEDIA_ENTRIES = 15;
const MAX_STATIC_ENTRIES = 80;
const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
const MEDIA_CFG_KEY = '/__stable_media_cfg__';
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
];

let offlineMediaCacheEnabled = false;
let configLoadedPromise = null;
let mediaConfigEpoch = 0;
let mediaCacheEpoch = 0;
let fontCacheEpoch = 0;
const PRECACHE_URL_SET = new Set(PRECACHE_URLS);

async function readResponseWithinLimit(resp, maxBytes) {
  const reader = resp.body && typeof resp.body.getReader === 'function' ? resp.body.getReader() : null;
  if (!reader) {
    const buf = await resp.arrayBuffer();
    return buf.byteLength <= maxBytes ? buf : null;
  }
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore cancel errors
        }
        return null;
      }
      chunks.push(value);
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return merged.buffer;
}

async function loadMediaCacheConfig() {
  const startEpoch = mediaConfigEpoch;
  try {
    const cache = await caches.open(META_CACHE_NAME);
    const resp = await cache.match(MEDIA_CFG_KEY);
    if (resp && startEpoch === mediaConfigEpoch) {
      const data = await resp.json();
      if (startEpoch === mediaConfigEpoch) {
        offlineMediaCacheEnabled = Boolean(data && data.enabled);
      }
    }
    return offlineMediaCacheEnabled;
  } catch {
    if (startEpoch === mediaConfigEpoch) {
      configLoadedPromise = null;
    }
    return offlineMediaCacheEnabled;
  }
}

async function saveMediaCacheConfig(enabled) {
  mediaConfigEpoch += 1;
  offlineMediaCacheEnabled = Boolean(enabled);
  configLoadedPromise = Promise.resolve(offlineMediaCacheEnabled);
  try {
    const cache = await caches.open(META_CACHE_NAME);
    await cache.put(
      MEDIA_CFG_KEY,
      new Response(JSON.stringify({ enabled: offlineMediaCacheEnabled }), {
        headers: { 'Content-Type': 'application/json' },
      })
    );
  } catch {
    // Ignore cache config write errors
  }
}

function isHtmlResponse(resp) {
  const ct = (resp.headers.get('content-type') || '').toLowerCase();
  return ct.includes('text/html');
}

async function trimCache(cacheName, maxEntries, protectedPaths) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxEntries) {
      const candidates = protectedPaths
        ? keys.filter((req) => {
            try {
              const p = new URL(req.url).pathname;
              return !protectedPaths.has(p);
            } catch {
              return true;
            }
          })
        : keys;
      const overflow = keys.length - maxEntries;
      if (overflow > 0 && candidates.length > 0) {
        await Promise.all(candidates.slice(0, overflow).map((k) => cache.delete(k)));
      }
    }
  } catch {
    // Ignore cache pruning errors on constrained devices
  }
}

/**
 * Enforces a tighter LRU cap on opaque cross-origin image responses because browsers
 * cannot inspect opaque blob sizes and often pad opaque entries in origin quota.
 */
async function trimMediaCache() {
  try {
    const cache = await caches.open(MEDIA_CACHE_NAME);
    const keys = await cache.keys();
    const matchedList = await Promise.all(keys.map((req) => cache.match(req)));
    const opaqueKeys = [];
    for (let i = 0; i < keys.length; i++) {
      const matched = matchedList[i];
      if (matched && matched.type === 'opaque') {
        opaqueKeys.push(keys[i]);
      }
    }
    if (opaqueKeys.length > MAX_OPAQUE_MEDIA_ENTRIES) {
      const overflow = opaqueKeys.length - MAX_OPAQUE_MEDIA_ENTRIES;
      await Promise.all(opaqueKeys.slice(0, overflow).map((k) => cache.delete(k)));
    }
    await trimCache(MEDIA_CACHE_NAME, MAX_MEDIA_ENTRIES);
  } catch {
    // Ignore cache pruning errors on constrained devices
  }
}

function offlineResponse(message) {
  return new Response(message, {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map(async (url) => {
            const resp = await fetch(url, { cache: 'reload' });
            if (resp.ok) {
              await cache.put(url, resp);
            }
          })
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      loadMediaCacheConfig(),
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((k) => k.startsWith('stable-shell-') && k !== CACHE_NAME)
              .map((k) => caches.delete(k))
          )
        ),
    ]).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SET_MEDIA_CACHE_CONFIG') {
    event.waitUntil(saveMediaCacheConfig(Boolean(data.enabled)));
  } else if (data.type === 'CLEAR_MEDIA_CACHE') {
    mediaCacheEpoch += 1;
    event.waitUntil(
      caches.delete(MEDIA_CACHE_NAME).finally(() => {
        if (event.ports && event.ports[0]) {
          event.ports[0].postMessage({ cleared: true });
        }
      })
    );
  } else if (data.type === 'CLEAR_ALL_CACHES') {
    mediaCacheEpoch += 1;
    fontCacheEpoch += 1;
    event.waitUntil(
      Promise.all([caches.delete(MEDIA_CACHE_NAME), caches.delete(FONT_CACHE_NAME)]).finally(() => {
        if (event.ports && event.ports[0]) {
          event.ports[0].postMessage({ cleared: true });
        }
      })
    );
  } else if (data.type === 'GET_MEDIA_CACHE_COUNT') {
    event.waitUntil(
      caches
        .open(MEDIA_CACHE_NAME)
        .then((cache) => cache.keys())
        .then((keys) => {
          if (event.ports && event.ports[0]) {
            event.ports[0].postMessage({ count: keys.length });
          }
        })
        .catch(() => {
          if (event.ports && event.ports[0]) {
            event.ports[0].postMessage({ count: 0 });
          }
        })
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return;

  // Bounded CacheFirst for Google Fonts stylesheets & font files
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    const putFontEpoch = fontCacheEpoch;
    event.respondWith(
      caches.open(FONT_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) {
          const cloneForRefresh = cached.clone();
          event.waitUntil(
            (async () => {
              if (putFontEpoch !== fontCacheEpoch) return;
              await cache.delete(request);
              if (putFontEpoch === fontCacheEpoch) {
                await cache.put(request, cloneForRefresh);
              }
            })().catch(() => {})
          );
          return cached;
        }
        try {
          const resp = await fetch(request);
          if (putFontEpoch === fontCacheEpoch && ((resp.status === 200 && !isHtmlResponse(resp)) || resp.type === 'opaque')) {
            await cache.put(request, resp.clone());
            if (putFontEpoch === fontCacheEpoch) {
              await trimCache(FONT_CACHE_NAME, MAX_FONT_ENTRIES);
            }
          }
          return resp;
        } catch {
          return cached || offlineResponse('Font unavailable offline.');
        }
      })
    );
    return;
  }

  // Opt-in bounded LRU cache for viewed external images
  const isExternalHttpImage =
    url.origin !== self.location.origin &&
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    request.destination === 'image';

  if (isExternalHttpImage) {
    event.respondWith(
      (async () => {
        if (!configLoadedPromise) {
          configLoadedPromise = loadMediaCacheConfig();
        }
        await configLoadedPromise;
        if (!offlineMediaCacheEnabled) {
          return fetch(request);
        }
        const cache = await caches.open(MEDIA_CACHE_NAME);
        const cached = await cache.match(request);
        if (cached) {
          const touchEpoch = mediaCacheEpoch;
          const cloneForRefresh = cached.clone();
          // Move entry to end of Cache keys for LRU eviction without stalling response
          event.waitUntil(
            (async () => {
              if (!offlineMediaCacheEnabled || touchEpoch !== mediaCacheEpoch) return;
              await cache.delete(request);
              if (offlineMediaCacheEnabled && touchEpoch === mediaCacheEpoch) {
                await cache.put(request, cloneForRefresh);
              }
            })().catch(() => {})
          );
          return cached;
        }
        const putEpoch = mediaCacheEpoch;
        try {
          const resp = await fetch(request);
          const contentLen = Number(resp.headers.get('content-length') || 0);
          const headerWithinLimit = !Number.isFinite(contentLen) || contentLen <= MAX_MEDIA_BYTES;
          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          const isNullBodyStatus =
            resp.status === 204 ||
            resp.status === 205 ||
            resp.status === 304 ||
            (resp.status >= 100 && resp.status < 200);
          const isImageResp =
            resp.type === 'opaque' ||
            (resp.ok && !isNullBodyStatus && !isHtmlResponse(resp) && (!ct || ct.startsWith('image/')));
          if (isImageResp && headerWithinLimit && offlineMediaCacheEnabled && putEpoch === mediaCacheEpoch) {
            if (resp.type === 'opaque') {
              await cache.put(request, resp.clone());
              if (offlineMediaCacheEnabled && putEpoch === mediaCacheEpoch) {
                await trimMediaCache();
              } else {
                await cache.delete(request).catch(() => {});
              }
            } else {
              const boundedBuf = await readResponseWithinLimit(resp.clone(), MAX_MEDIA_BYTES).catch(() => null);
              if (boundedBuf && offlineMediaCacheEnabled && putEpoch === mediaCacheEpoch) {
                const headers = new Headers(resp.headers);
                headers.delete('content-encoding');
                headers.set('content-length', String(boundedBuf.byteLength));
                await cache.put(
                  request,
                  new Response(boundedBuf, { status: resp.status, statusText: resp.statusText, headers })
                );
                if (offlineMediaCacheEnabled && putEpoch === mediaCacheEpoch) {
                  await trimMediaCache();
                } else {
                  await cache.delete(request).catch(() => {});
                }
              }
            }
          }
          return resp;
        } catch {
          return Response.error();
        }
      })()
    );
    return;
  }

  if (url.origin !== self.location.origin || url.pathname === '/api' || url.pathname.startsWith('/api/')) return;

  // Navigation requests: network-first with safe HTML guard and offline fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((resp) => {
          if (resp.ok && isHtmlResponse(resp)) {
            const clone = resp.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone)).catch(() => {})
            );
          }
          return resp;
        })
        .catch(async () => {
          const cached = (await caches.match('/index.html')) || (await caches.match('/'));
          return cached || offlineResponse('Offline — please reconnect to load Stable.');
        })
    );
    return;
  }

  // Web app manifest: network-first so updates propagate promptly while keeping offline fallback
  if (url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      fetch(request)
        .then((resp) => {
          if (resp.status === 200 && !isHtmlResponse(resp)) {
            const clone = resp.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {})
            );
          }
          return resp;
        })
        .catch(async () => {
          const cached = (await caches.match(request)) || (await caches.match('/manifest.webmanifest'));
          return cached || offlineResponse('Manifest unavailable offline.');
        })
    );
    return;
  }

  // Built assets & root PWA icons: cache-first with HTML-poisoning guard
  // Mirror Vite precache exclusions so heavy lazy ML/WASM/worker bundles stay out of shell cache
  const isExcludedHeavyAsset =
    url.pathname.includes('rustBlueprint-') ||
    url.pathname.includes('ttsWorker') ||
    url.pathname.includes('kokoro') ||
    url.pathname.includes('transformers') ||
    url.pathname.includes('phonemizer') ||
    url.pathname.includes('ort.') ||
    url.pathname.includes('ort-') ||
    url.pathname.includes('onnx') ||
    url.pathname.endsWith('.wasm') ||
    url.pathname.endsWith('.onnx') ||
    url.pathname.endsWith('.map');
  const isStaticAsset =
    !isExcludedHeavyAsset &&
    (url.pathname.startsWith('/assets/') ||
      url.pathname.startsWith('/src/assets/') ||
      url.pathname.endsWith('.png') ||
      url.pathname.endsWith('.webp') ||
      url.pathname.endsWith('.jpg') ||
      url.pathname.endsWith('.jpeg') ||
      url.pathname.endsWith('.svg') ||
      url.pathname.endsWith('.woff2'));

  if (isStaticAsset) {
    event.respondWith(
      caches.match(request).then(async (cached) => {
        if (cached) {
          if (!PRECACHE_URL_SET.has(url.pathname)) {
            const cloneForRefresh = cached.clone();
            event.waitUntil(
              caches
                .open(CACHE_NAME)
                .then(async (cache) => {
                  await cache.delete(request);
                  await cache.put(request, cloneForRefresh);
                })
                .catch(() => {})
            );
          }
          return cached;
        }
        try {
          const resp = await fetch(request);
          if (resp.status === 200 && !isHtmlResponse(resp)) {
            const clone = resp.clone();
            event.waitUntil(
              caches
                .open(CACHE_NAME)
                .then(async (cache) => {
                  await cache.put(request, clone);
                  await trimCache(CACHE_NAME, MAX_STATIC_ENTRIES, PRECACHE_URL_SET);
                })
                .catch(() => {})
            );
          }
          return resp;
        } catch {
          return offlineResponse('Asset unavailable offline.');
        }
      })
    );
  }
});
