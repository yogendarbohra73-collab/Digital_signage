import type { PlaybackEventPayload, TvManifest } from '../types/signage';
import { api } from './api';

const DB_NAME = 'screencraft-tv-offline';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const STORE_QUEUE = 'playback_queue';
const MEDIA_CACHE_NAME = 'screencraft-media-v1';

interface TvCredentials {
  deviceId: string;
  deviceToken: string;
  pairingCode: string;
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV);
      }
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, { autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openOfflineDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore storage errors in restricted contexts
  }
}

async function idbDelete(key: string): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function saveTvCredentials(creds: TvCredentials): Promise<void> {
  await idbSet('tv_credentials', creds);
}

export async function loadTvCredentials(): Promise<TvCredentials | null> {
  return idbGet<TvCredentials>('tv_credentials');
}

export async function clearTvCredentials(): Promise<void> {
  await idbDelete('tv_credentials');
}

export async function loadCachedManifest(): Promise<TvManifest | null> {
  return idbGet<TvManifest>('tv_manifest');
}

/**
 * Downloads all images/videos referenced by the new manifest (including published
 * advertisements) into Cache Storage BEFORE replacing the stored manifest or pruning
 * previously cached assets, ensuring uninterrupted offline playback.
 */
export async function cacheManifestAtomically(
  manifest: TvManifest
): Promise<{ cachedUrls: string[]; failedUrls: string[]; cachedCount: number }> {
  const urlsToCache = new Set<string>();
  for (const item of manifest.mediaItems) {
    if (item.url && item.type !== 'text') urlsToCache.add(item.url);
  }
  for (const ad of manifest.advertisements) {
    if (ad.mediaUrl && ad.type !== 'text') urlsToCache.add(ad.mediaUrl);
  }

  const cachedUrls: string[] = [];
  const failedUrls: string[] = [];

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(MEDIA_CACHE_NAME);

      for (const url of urlsToCache) {
        try {
          const existing = await cache.match(url);
          if (existing && existing.ok) {
            cachedUrls.push(url);
            continue;
          }
          const resp = await fetch(url, { credentials: 'same-origin' });
          if (resp.ok) {
            await cache.put(url, resp.clone());
            cachedUrls.push(url);
          } else {
            failedUrls.push(url);
          }
        } catch {
          failedUrls.push(url);
        }
      }

      // Only prune obsolete entries if every replacement downloaded cleanly
      if (failedUrls.length === 0) {
        const keys = await cache.keys();
        for (const req of keys) {
          const reqPath = new URL(req.url).pathname;
          if (!urlsToCache.has(reqPath) && !urlsToCache.has(req.url)) {
            await cache.delete(req);
          }
        }
      }
    } catch {
      // Cache API unavailable; continue with IndexedDB manifest save
    }
  }

  // Commit manifest to IndexedDB
  await idbSet('tv_manifest', manifest);
  return {
    cachedUrls,
    failedUrls,
    cachedCount: cachedUrls.length,
  };
}

/**
 * Resolves a media URL from the local Cache Storage into a Blob URL if available,
 * enabling seamless offline playback when internet connectivity is lost.
 */
export async function resolveCachedMediaBlobUrl(url: string): Promise<string | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(MEDIA_CACHE_NAME);
    const match = await cache.match(url);
    if (!match || !match.ok) return null;
    const blob = await match.blob();
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export async function queueOfflinePlaybackEvent(event: PlaybackEventPayload): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      tx.objectStore(STORE_QUEUE).add(event);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function flushOfflinePlaybackQueue(deviceToken: string): Promise<number> {
  try {
    const db = await openOfflineDb();
    const entries = await new Promise<{ key: IDBValidKey; value: PlaybackEventPayload }[]>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_QUEUE, 'readonly');
        const store = tx.objectStore(STORE_QUEUE);
        const results: { key: IDBValidKey; value: PlaybackEventPayload }[] = [];
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            results.push({ key: cursor.key, value: cursor.value as PlaybackEventPayload });
            cursor.continue();
          } else {
            resolve(results);
          }
        };
        cursorReq.onerror = () => reject(cursorReq.error);
      }
    );

    if (entries.length === 0) return 0;

    await api.logTvPlaybackEvents(
      deviceToken,
      entries.map((e) => e.value)
    );

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      const store = tx.objectStore(STORE_QUEUE);
      for (const entry of entries) {
        store.delete(entry.key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    return entries.length;
  } catch {
    return 0;
  }
}
