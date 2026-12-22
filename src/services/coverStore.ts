import { createStore, del, get, keys, setMany } from 'idb-keyval';

/**
 * Cover art storage kept outside the Track records.
 *
 * Each image is stored once, keyed by a content hash (`cv_<sha1>`), so all
 * tracks of an album share one entry. Two variants are kept:
 *  - `full`:  the original embedded image (now-playing, lyrics, media session)
 *  - `thumb`: a small WebP (≤ THUMB_SIZE px) for lists and the player bar
 *
 * Renderers get short-lived object URLs from an in-memory LRU cache.
 */

export type CoverVariant = 'full' | 'thumb';

const coverDb = createStore('vt_music_covers_db', 'covers');
const THUMB_SIZE = 192;
const MAX_COVER_BYTES = 16 * 1024 * 1024;
const CACHE_LIMIT: Record<CoverVariant, number> = { thumb: 600, full: 24 };
// Covers saved recently may belong to a track that is still being imported.
const PRUNE_GRACE_MS = 15 * 60_000;

const urlCache: Record<CoverVariant, Map<string, string>> = { thumb: new Map(), full: new Map() };
const pendingLoads = new Map<string, Promise<string>>();
const pendingSaves = new Map<string, Promise<string | undefined>>();
const missing = new Set<string>();
const recentlySaved = new Map<string, number>();
// Known to be in storage: the other songs of an album need no lookup of their own.
const stored = new Set<string>();
const listeners = new Map<string, Set<() => void>>();

const storageKey = (id: string, variant: CoverVariant) => `${id}:${variant}`;

function notify(id: string, variant: CoverVariant) {
  for (const listener of listeners.get(storageKey(id, variant)) ?? []) listener();
}

function trimCache(variant: CoverVariant) {
  const cache = urlCache[variant];
  for (const [id, url] of cache) {
    if (cache.size <= CACHE_LIMIT[variant]) break;
    if (listeners.has(storageKey(id, variant))) continue;
    cache.delete(id);
    URL.revokeObjectURL(url);
  }
}

async function sha1Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function makeThumbnail(blob: Blob): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, THUMB_SIZE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && blob.size <= 48 * 1024) {
      bitmap.close();
      return blob;
    }
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return blob;
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    return await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 });
  } catch {
    // Undecodable image: keep the original so behaviour matches the old data URL.
    return blob;
  }
}

/** Decode a `data:image/...;base64,` URL without fetch (blocked by the app CSP). */
export function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; mime: string } | null {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match || !match[2]) return null;
  try {
    const binary = atob(match[3]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return { bytes, mime: match[1] || 'image/jpeg' };
  } catch {
    return null;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export const CoverStore = {
  /** Store image bytes; returns the shared cover id, or undefined if unusable. */
  saveBytes(bytes: Uint8Array, mime = 'image/jpeg'): Promise<string | undefined> {
    if (!bytes?.byteLength || bytes.byteLength > MAX_COVER_BYTES) return Promise.resolve(undefined);
    return (async () => {
      const id = `cv_${await sha1Hex(bytes)}`;
      recentlySaved.set(id, Date.now());
      if (stored.has(id)) return id;
      const inFlight = pendingSaves.get(id);
      if (inFlight) return inFlight;
      const task = (async () => {
        try {
          const fullKey = storageKey(id, 'full');
          const thumbKey = storageKey(id, 'thumb');
          const [existingFull, existingThumb] = await Promise.all([
            get(fullKey, coverDb), get(thumbKey, coverDb),
          ]);
          if (!existingFull || !existingThumb) {
            const full = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime || 'image/jpeg' });
            const thumb = await makeThumbnail(full);
            await setMany([[fullKey, full], [thumbKey, thumb]], coverDb);
          }
          stored.add(id);
          const refreshFull = missing.delete(fullKey);
          const refreshThumb = missing.delete(thumbKey);
          if (refreshFull) void this.load(id, 'full');
          if (refreshThumb) void this.load(id, 'thumb');
          return id;
        } catch (err) {
          console.warn('Failed to store cover art:', err);
          return undefined;
        } finally {
          pendingSaves.delete(id);
        }
      })();
      pendingSaves.set(id, task);
      return task;
    })();
  },

  saveDataUrl(dataUrl: string | undefined): Promise<string | undefined> {
    const decoded = dataUrl ? dataUrlToBytes(dataUrl) : null;
    return decoded ? this.saveBytes(decoded.bytes, decoded.mime) : Promise.resolve(undefined);
  },

  /** Cached object URL, or '' when it still has to be loaded. Safe to call during render. */
  peek(id: string, variant: CoverVariant): string {
    return urlCache[variant].get(id) || '';
  },

  load(id: string, variant: CoverVariant): Promise<string> {
    const cache = urlCache[variant];
    const cached = cache.get(id);
    if (cached) {
      cache.delete(id);
      cache.set(id, cached);
      return Promise.resolve(cached);
    }
    const key = storageKey(id, variant);
    if (missing.has(key)) return Promise.resolve('');
    const pending = pendingLoads.get(key);
    if (pending) return pending;
    const task = (async () => {
      try {
        let blob = await get<Blob>(key, coverDb);
        if (!blob) {
          // A concurrent save may have committed after this read started.
          const saving = pendingSaves.get(id);
          if (saving && await saving) blob = await get<Blob>(key, coverDb);
        }
        if (!blob) {
          missing.add(key);
          return '';
        }
        const url = URL.createObjectURL(blob);
        cache.set(id, url);
        notify(id, variant);
        trimCache(variant);
        return url;
      } catch {
        return '';
      } finally {
        pendingLoads.delete(key);
      }
    })();
    pendingLoads.set(key, task);
    return task;
  },

  async getBlob(id: string, variant: CoverVariant): Promise<Blob | undefined> {
    try {
      return await get<Blob>(storageKey(id, variant), coverDb);
    } catch {
      return undefined;
    }
  },

  /** Small data URL for consumers outside the renderer (Web Remote). */
  async getThumbDataUrl(id: string): Promise<string> {
    const blob = await this.getBlob(id, 'thumb');
    return blob ? blobToDataUrl(blob).catch(() => '') : '';
  },

  subscribe(id: string, variant: CoverVariant, listener: () => void): () => void {
    const key = storageKey(id, variant);
    const active = listeners.get(key) ?? new Set();
    active.add(listener);
    listeners.set(key, active);
    return () => {
      active.delete(listener);
      if (!active.size) {
        listeners.delete(key);
        trimCache(variant);
      }
    };
  },

  /** Delete stored covers that no record references any more. */
  async prune(referenced: ReadonlySet<string>): Promise<number> {
    const now = Date.now();
    for (const [id, savedAt] of recentlySaved) {
      if (now - savedAt > PRUNE_GRACE_MS) recentlySaved.delete(id);
    }
    let removed = 0;
    try {
      for (const key of await keys<string>(coverDb)) {
        const id = String(key).replace(/:(full|thumb)$/, '');
        if (referenced.has(id) || recentlySaved.has(id) || pendingSaves.has(id) ||
            listeners.has(storageKey(id, 'full')) || listeners.has(storageKey(id, 'thumb'))) continue;
        stored.delete(id);
        await del(key, coverDb);
        for (const variant of ['full', 'thumb'] as const) {
          const url = urlCache[variant].get(id);
          if (url) {
            urlCache[variant].delete(id);
            URL.revokeObjectURL(url);
            notify(id, variant);
          }
        }
        removed++;
      }
    } catch (err) {
      console.warn('Cover prune failed:', err);
    }
    return removed;
  },
};
