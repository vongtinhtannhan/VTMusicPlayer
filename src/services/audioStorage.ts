import { createStore, get, set, del, delMany } from 'idb-keyval';
import type { Track } from '../types';
import { useSubsonicStore } from '../stores/useSubsonicStore';

// Dedicated IndexedDB store for binary audio blobs
const audioBlobStore = createStore('vt_music_audio_blobs_db', 'audio_files');

// The media element owns the current URL. A second URL is allowed only
// while preparing its replacement so the current audio keeps playing.
const playbackUrls = new Map<string, { trackId: string; outdated: boolean }>();
let loadedPlaybackUrl = '';

function releaseUnusedUrls(keep: string, alsoKeep = '') {
  for (const url of playbackUrls.keys()) {
    if (url === keep || (alsoKeep && url === alsoKeep)) continue;
    URL.revokeObjectURL(url);
    playbackUrls.delete(url);
  }
}

function createLiveBlobUrl(trackId: string, source: Blob, mime: string): string {
  releaseUnusedUrls(loadedPlaybackUrl);
  const normalized = source.type === mime ? source : source.slice(0, source.size, mime);
  const liveUrl = URL.createObjectURL(normalized);
  playbackUrls.set(liveUrl, { trackId, outdated: false });
  return liveUrl;
}

function invalidateTrackUrl(trackId: string) {
  for (const entry of playbackUrls.values()) {
    if (entry.trackId === trackId) entry.outdated = true;
  }
}

/**
 * Maps audio file extension or format to the standard MIME type recognized by Chromium/Web Audio
 */
export function getStandardMimeType(fileNameOrFormat = ''): string {
  const ext = fileNameOrFormat.split('.').pop()?.toLowerCase() || fileNameOrFormat.toLowerCase();
  switch (ext) {
    case 'm4a':
    case 'mp4':
    case 'alac':
      return 'audio/mp4';
    case 'aac':
      return 'audio/aac';
    case 'mp3':
    case 'mpeg':
      return 'audio/mpeg';
    case 'flac':
      return 'audio/flac';
    case 'wav':
    case 'wave':
      return 'audio/wav';
    case 'ogg':
    case 'oga':
      return 'audio/ogg';
    case 'opus':
      return 'audio/opus';
    case 'wma':
      return 'audio/x-ms-wma';
    case 'aiff':
    case 'aif':
      return 'audio/aiff';
    case 'webm':
      return 'audio/webm';
    default:
      return 'audio/mpeg';
  }
}

const OFFLINE_COPY_KEY = 'vt_offline_audio_copies';

// Chromium remembers a failed media URL for the rest of the session, so after an
// error (file missing, drive unplugged) the next attempt uses a fresh URL.
const mediaRetries = new Map<string, number>();

export function mediaFileUrl(filePath: string): string {
  const retry = mediaRetries.get(filePath);
  return `vtmedia://track/${encodeURIComponent(filePath)}${retry ? `?r=${retry}` : ''}`;
}

export class AudioStorage {
  /** Called when the media element fails; the next vtmedia:// URL for that file differs. */
  public static reportMediaError(url: string | null | undefined): void {
    if (!url?.startsWith('vtmedia://track/')) return;
    try {
      const filePath = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
      mediaRetries.set(filePath, (mediaRetries.get(filePath) || 0) + 1);
    } catch {
      /* malformed URL: nothing to retry */
    }
  }

  /** Desktop app with direct disk playback (vtmedia://). */
  public static canStreamFromDisk(): boolean {
    return Boolean(window.electronAPI?.checkMediaFile);
  }

  /** Keep an IndexedDB copy of each imported file (opt-in on desktop). */
  public static isOfflineCopyEnabled(): boolean {
    try {
      return localStorage.getItem(OFFLINE_COPY_KEY) === 'true';
    } catch {
      return false;
    }
  }

  public static setOfflineCopyEnabled(enabled: boolean): void {
    try {
      localStorage.setItem(OFFLINE_COPY_KEY, String(enabled));
    } catch {
      /* storage unavailable: keep default */
    }
  }

  /** A copy is needed when the file cannot be re-read from disk later. */
  public static shouldStoreCopy(filePath?: string): boolean {
    return !filePath || !this.canStreamFromDisk() || this.isOfflineCopyEnabled();
  }

  public static async getStoredAudioSource(track: Track): Promise<Blob | undefined> {
    const stored = await this.getAudioBlob(track.id);
    if (stored?.size) return stored;
    if (track.fileHandle?.size) return track.fileHandle;
    return undefined;
  }

  public static async readDiskAudio(filePath: string, maxBytes?: number): Promise<Blob | undefined> {
    try {
      const buffer = await window.electronAPI?.readFileBuffer?.(filePath, maxBytes);
      return buffer?.byteLength ? new Blob([buffer], { type: getStandardMimeType(filePath) }) : undefined;
    } catch {
      return undefined;
    }
  }

  /** Audio bytes from the IndexedDB copy, or read from disk when there is none. */
  public static async getAudioSource(track: Track): Promise<Blob | undefined> {
    const stored = await this.getStoredAudioSource(track);
    return stored ?? (track.path ? this.readDiskAudio(track.path) : undefined);
  }

  /**
   * Delete IndexedDB copies of local tracks whose file is still reachable on disk.
   * Returns how many copies were removed.
   */
  public static async releaseOfflineCopies(tracks: readonly Track[], onProgress?: (done: number, total: number) => void): Promise<number> {
    const check = window.electronAPI?.checkMediaFile;
    if (!check) return 0;
    const candidates = tracks.filter((track) => track.source === 'local' && track.path);
    let removed = 0;
    for (const [index, track] of candidates.entries()) {
      try {
        if (await check(track.path!) && (await get<Blob>(track.id, audioBlobStore))) {
          await this.deleteAudioBlob(track.id);
          removed++;
        }
      } catch {
        /* keep the copy when anything is uncertain */
      }
      onProgress?.(index + 1, candidates.length);
    }
    return removed;
  }

  /**
   * Keep `url` (the active deck) alive and release the others, except `fadingUrl`: the
   * previous track's URL while its crossfade tail is still playing.
   */
  public static retainPlaybackUrl(url: string, fadingUrl = ''): void {
    loadedPlaybackUrl = url;
    releaseUnusedUrls(url, fadingUrl);
  }

  /**
   * Save an audio File or Blob to IndexedDB for permanent offline persistence.
   * Automatically normalizes MIME type to ensure compatibility with Chromium/Electron decoders.
   */
  public static async saveAudioBlob(trackId: string, blob: Blob | File, hintName?: string): Promise<boolean> {
    try {
      const mime = getStandardMimeType(hintName || (blob as File).name || (blob as any).path || '');
      const normalized = blob.type === mime ? blob : blob.slice(0, blob.size, mime);
      await set(trackId, normalized, audioBlobStore);
      invalidateTrackUrl(trackId);
      return true;
    } catch (e) {
      console.warn('Failed to save audio blob to IndexedDB:', trackId, e);
      return false;
    }
  }

  /**
   * Retrieve an audio Blob from IndexedDB by trackId.
   */
  public static async getAudioBlob(trackId: string): Promise<Blob | undefined> {
    try {
      return await get<Blob>(trackId, audioBlobStore);
    } catch (e) {
      console.warn('Failed to get audio blob from IndexedDB:', trackId, e);
      return undefined;
    }
  }

  /**
   * Delete an audio Blob from IndexedDB when a track is deleted.
   */
  public static async deleteAudioBlob(trackId: string): Promise<void> {
    try {
      await del(trackId, audioBlobStore);
      invalidateTrackUrl(trackId);
    } catch (e) {
      console.warn('Failed to delete audio blob from IndexedDB:', trackId, e);
    }
  }

  /** Delete many blobs in a single IndexedDB transaction. */
  public static async deleteAudioBlobs(trackIds: Iterable<string>): Promise<void> {
    const ids = [...new Set(trackIds)];
    if (!ids.length) return;
    try {
      await delMany(ids, audioBlobStore);
    } catch (e) {
      console.warn('Failed to delete audio blobs from IndexedDB:', e);
    }
    for (const id of ids) invalidateTrackUrl(id);
  }

  /**
   * Ensure a track has a valid, working audio URL.
   * Always applies standard MIME types (e.g. audio/mp4 for .m4a) so HTMLAudioElement never rejects the source.
   */
  public static async resolveTrackUrl(track: Track, isCurrent = () => true): Promise<string> {
    // 1. If it's a remote live stream or podcast, return as-is
    if (track.source === 'radio' || track.source === 'podcast') {
      return track.url;
    }

    // 1b. If it's a Subsonic/Navidrome track, ensure active fresh authentication params
    if (track.source === 'subsonic') {
      return useSubsonicStore.getState().getStreamUrl(track.id) || '';
    }

    if (!isCurrent()) return '';

    // Desktop: stream the original file from disk (fast start, no copy in RAM or IndexedDB).
    if (track.path && window.electronAPI?.checkMediaFile) {
      try {
        if (await window.electronAPI.checkMediaFile(track.path)) {
          return isCurrent() ? mediaFileUrl(track.path) : '';
        }
      } catch {
        /* fall back to the stored copy */
      }
      if (!isCurrent()) return '';
    }

    for (const [url, entry] of playbackUrls) {
      if (entry.trackId === track.id && !entry.outdated) return url;
    }

    const storedBlob = await this.getAudioBlob(track.id);
    if (!isCurrent()) return '';
    const source = storedBlob?.size ? storedBlob : track.fileHandle;
    if (source?.size) {
      const hint = track.path || track.fileName || track.format;
      const mime = hint ? getStandardMimeType(hint) : source.type || 'audio/mpeg';
      return createLiveBlobUrl(track.id, source, mime);
    }

    // 4b. Local file recovery in Electron: read directly from disk if stored blob was missing or corrupt!
    if (track.path && window.electronAPI?.readFileBuffer) {
      try {
        const buffer = await window.electronAPI.readFileBuffer(track.path);
        if (!isCurrent()) return '';
        if (buffer && buffer.byteLength > 0) {
          const mime = getStandardMimeType(track.path);
          const freshBlob = new Blob([buffer], { type: mime });
          if (this.shouldStoreCopy(track.path)) await this.saveAudioBlob(track.id, freshBlob, track.path);
          return isCurrent() ? createLiveBlobUrl(track.id, freshBlob, mime) : '';
        }
      } catch (err) {
        console.warn('Failed to recover audio from disk:', track.path, err);
      }
    }

    // 5. Fallback to existing track.url
    const fallback = track.url || '';
    return fallback.startsWith('blob:') ? '' : fallback;
  }
}
