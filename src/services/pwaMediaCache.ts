export const MEDIA_CACHE_NAME = 'stable-media-v1';
export const FONT_CACHE_NAME = 'stable-fonts-v1';
export const MAX_MEDIA_CACHE_ENTRIES = 50;
export const MAX_OPAQUE_MEDIA_ENTRIES = 15;
export const MAX_FONT_CACHE_ENTRIES = 24;

export interface OfflineCacheStats {
  imageCount: number;
  opaqueCount: number;
  fontCount: number;
  readableImageBytes: number;
}

export async function syncOfflineMediaCacheSetting(enabled: boolean): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const msg = { type: 'SET_MEDIA_CACHE_CONFIG', enabled: Boolean(enabled) };
    if (navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage(msg);
      return;
    }
    const reg = await navigator.serviceWorker.getRegistration();
    const target = reg?.active || reg?.waiting || reg?.installing;
    target?.postMessage(msg);
  } catch {
    // Ignore when service worker is unavailable (e.g. non-secure context or dev)
  }
}

export async function getOfflineMediaCacheCount(): Promise<number> {
  if (typeof window === 'undefined' || !('caches' in window)) return 0;
  try {
    const exists = await window.caches.has(MEDIA_CACHE_NAME);
    if (!exists) return 0;
    const cache = await window.caches.open(MEDIA_CACHE_NAME);
    const keys = await cache.keys();
    return keys.length;
  } catch {
    return 0;
  }
}

export async function getOfflineCacheStats(): Promise<OfflineCacheStats> {
  const empty: OfflineCacheStats = {
    imageCount: 0,
    opaqueCount: 0,
    fontCount: 0,
    readableImageBytes: 0,
  };
  if (typeof window === 'undefined' || !('caches' in window)) return empty;

  let imageCount = 0;
  let opaqueCount = 0;
  let fontCount = 0;
  let readableImageBytes = 0;

  try {
    if (await window.caches.has(MEDIA_CACHE_NAME)) {
      const cache = await window.caches.open(MEDIA_CACHE_NAME);
      const keys = await cache.keys();
      imageCount = keys.length;
      for (const req of keys) {
        const resp = await cache.match(req);
        if (!resp) continue;
        if (resp.type === 'opaque') {
          opaqueCount += 1;
        } else {
          const cl = Number(resp.headers.get('content-length') || 0);
          if (Number.isFinite(cl) && cl > 0) {
            readableImageBytes += cl;
          } else {
            try {
              const blob = await resp.clone().blob();
              readableImageBytes += blob.size;
            } catch {
              // Ignore unreadable cached entry
            }
          }
        }
      }
    }
  } catch {
    // Ignore cache read errors
  }

  try {
    if (await window.caches.has(FONT_CACHE_NAME)) {
      const cache = await window.caches.open(FONT_CACHE_NAME);
      const keys = await cache.keys();
      fontCount = keys.length;
    }
  } catch {
    // Ignore font cache read errors
  }

  return { imageCount, opaqueCount, fontCount, readableImageBytes };
}

export async function clearOfflineMediaCache(): Promise<number> {
  const prevCount = await getOfflineMediaCacheCount();
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      await window.caches.delete(MEDIA_CACHE_NAME);
    } catch {
      // Ignore cache delete errors
    }
  }
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const target =
        navigator.serviceWorker.controller ??
        (await navigator.serviceWorker.getRegistration())?.active;
      target?.postMessage({ type: 'CLEAR_MEDIA_CACHE' });
    } catch {
      // Ignore
    }
  }
  return prevCount;
}

export async function clearAllOfflineCaches(): Promise<{ images: number; fonts: number }> {
  const stats = await getOfflineCacheStats();
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      await Promise.all([
        window.caches.delete(MEDIA_CACHE_NAME),
        window.caches.delete(FONT_CACHE_NAME),
      ]);
    } catch {
      // Ignore cache delete errors
    }
  }
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const target =
        navigator.serviceWorker.controller ??
        (await navigator.serviceWorker.getRegistration())?.active;
      target?.postMessage({ type: 'CLEAR_ALL_CACHES' });
    } catch {
      // Ignore
    }
  }
  return { images: stats.imageCount, fonts: stats.fontCount };
}
