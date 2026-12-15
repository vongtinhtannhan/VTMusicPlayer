import { create } from 'zustand';
import { get, set } from 'idb-keyval';
import type { SubsonicServerConfig, Track } from '../types';
import { md5 } from '../services/md5';
import { useLibraryStore } from './useLibraryStore';
import { usePrefsStore } from './usePrefsStore';

export interface SyncProgress {
  step: string;
  current: number;
  total: number;
  percent: number;
}

export interface SyncStats {
  added: number;
  updated: number;
  removed?: number;
  total: number;
  durationSeconds: number;
  syncedAt: number;
}

interface SubsonicState {
  config: SubsonicServerConfig;
  isConnecting: boolean;
  isSyncing: boolean;
  syncMode: 'incremental' | 'full' | null;
  syncProgress: SyncProgress | null;
  syncStats: SyncStats | null;
  error: string | null;

  initSubsonic: () => Promise<void>;
  connect: (url: string, username: string, passwordOrToken: string) => Promise<boolean>;
  disconnect: (removeTracksFromLibrary?: boolean) => Promise<void>;
  /** `stable` reuses the fixed cover salt so the resulting URL is identical across launches. */
  getAuthParams: (stable?: boolean) => URLSearchParams;
  getStreamUrl: (trackId: string) => string | null;
  getCoverArtUrl: (coverId: string, size?: number, trackId?: string) => string | null;
  checkServerScanStatus: () => Promise<{ scanning: boolean; count?: number; lastScan?: string } | null>;
  syncLibrary: (mode?: 'incremental' | 'full') => Promise<SyncStats | null>;
}

const STORAGE_KEY_SUBSONIC = 'vt_music_subsonic_config';
const COVER_CACHE_LIMIT = 3000;
const coverArtUrlCache = new Map<string, string>();

const FETCH_TIMEOUT_MS = 20000;
const FETCH_RETRIES = 2;
const SEARCH_PAGE_SIZE = 500;
const SEARCH_PAGE_BATCH = 4;
const ALBUM_CONCURRENCY = 6;
const PROGRESS_INTERVAL_MS = 120;
let activeSync: AbortController | undefined;
let activeConnect: AbortController | undefined;
let connectionRevision = 0;
let connectionWrites: Promise<unknown> = Promise.resolve();
let subsonicInitialization: Promise<void> | undefined;

function serializeConnectionWrite<T>(write: () => Promise<T>): Promise<T> {
  const task = connectionWrites.then(write);
  connectionWrites = task.catch(() => undefined);
  return task;
}

function sourceIdentity(config: Pick<SubsonicServerConfig, 'url' | 'username'>): string {
  return encodeURIComponent(JSON.stringify([config.url, config.username]));
}

function scopedTrackId(config: SubsonicServerConfig, rawId: string): string {
  return `subsonic_v2:${sourceIdentity(config)}:${encodeURIComponent(rawId)}`;
}

function rawTrackId(id: string, config: SubsonicServerConfig): string | null {
  if (id.startsWith('subsonic_v2:')) {
    const prefix = `subsonic_v2:${sourceIdentity(config)}:`;
    if (!id.startsWith(prefix)) return null;
    try { return decodeURIComponent(id.slice(prefix.length)); } catch { return null; }
  }
  return id.startsWith('subsonic_') ? id.slice('subsonic_'.length) : null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

class SubsonicApiError extends Error {}

function randomSalt(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Cover art sizes are bucketed so the server resizes (and the browser caches) few variants. */
function bucketCoverSize(size: number): number {
  if (size <= 64) return 64;
  if (size <= 128) return 128;
  if (size <= 256) return 256;
  return 512;
}

async function persistConfig(config: SubsonicServerConfig): Promise<void> {
  const { password: _password, token: _token, salt: _salt, ...publicConfig } = config;
  await set(STORAGE_KEY_SUBSONIC, publicConfig);
}

/**
 * Fetch a Subsonic endpoint with a timeout and a couple of retries for network failures.
 * `buildUrl` runs per attempt so every attempt gets a fresh auth salt.
 * API-level errors (status != ok) are not retried.
 */
async function fetchSubsonic(buildUrl: () => string, retries = FETCH_RETRIES, signal?: AbortSignal): Promise<Json> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    signal?.throwIfAborted();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      const res = await fetch(buildUrl(), { signal: requestSignal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      signal?.throwIfAborted();
      const body = data?.['subsonic-response'];
      if (!body || body.status !== 'ok') {
        throw new SubsonicApiError(body?.error?.message || 'Subsonic error');
      }
      return body;
    } catch (err) {
      signal?.throwIfAborted();
      lastError = err;
      if (err instanceof SubsonicApiError) throw err;
      if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

/**
 * Concurrency helper to execute async tasks in parallel with a concurrency limit.
 */
async function asyncPool<T, R>(
  limit: number,
  items: T[],
  fn: (item: T, index: number) => Promise<R>,
  onProgress?: (completed: number, total: number) => void
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  const executing = new Set<Promise<void>>();
  let completed = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const p = Promise.resolve().then(() => fn(item, i)).then((res) => {
      results[i] = res;
      completed++;
      if (onProgress) onProgress(completed, items.length);
    });

    const wrap = p.then(() => {
      executing.delete(wrap);
    });
    executing.add(wrap);

    if (executing.size >= limit) {
      await Promise.race(executing);
    }
  }

  await Promise.all(executing);
  return results;
}

/** Format a Subsonic song object into a VT Music Track. */
function mapSubsonicSongToTrack(s: Json, isNavidrome: boolean, previousDateAdded?: number): Track {
  const id = String(s.id);
  const suffix = ((s.suffix as string) || '').toUpperCase();
  const bitRate = s.bitRate ? Number(s.bitRate) : undefined;
  const size = s.size ? Number(s.size) : undefined;
  const sampleRate = s.samplingRate ? Number(s.samplingRate) : undefined;
  const bitsPerSample = s.bitDepth ? Number(s.bitDepth) : undefined;
  const channels = s.channelCount ? Number(s.channelCount) : undefined;
  const isLossless = ['FLAC', 'ALAC', 'WAV', 'AIFF'].includes(suffix);
  const isHiRes = Boolean(
    (bitsPerSample && bitsPerSample >= 24 && sampleRate && sampleRate >= 48000) ||
      (sampleRate && sampleRate > 48000)
  );

  const albumId = s.albumId ? String(s.albumId) : undefined;
  // Navidrome resolves "al-<albumId>" to the album artwork, so every track of an
  // album shares one image URL instead of requesting one image per track.
  const coverArtId = isNavidrome && albumId ? `al-${albumId}` : (s.coverArt as string) || id;
  const created = s.created ? new Date(s.created as string).getTime() : NaN;

  return {
    id: `subsonic_${id}`,
    title: (s.title as string) || 'Không có tên',
    artist: (s.artist as string) || 'Nghệ sĩ chưa rõ',
    album: (s.album as string) || 'Album chưa rõ',
    albumId,
    year: s.year ? Number(s.year) : undefined,
    duration: (s.duration as number) || 0,
    trackNumber: s.track ? Number(s.track) : undefined,
    genre: s.genre as string,
    coverUrl: '',
    coverArtId,
    source: 'subsonic',
    url: '',
    bitrate: bitRate,
    format: suffix || 'MP3',
    codec: (s.contentType as string) || suffix || 'MP3',
    size,
    sampleRate,
    bitsPerSample,
    channels,
    isLossless,
    isHiRes,
    dateAdded: Number.isFinite(created) ? created : previousDateAdded ?? Date.now(),
    isFavorite: Boolean(s.starred),
  };
}

function authParams(config: SubsonicServerConfig, stable = false): URLSearchParams {
  const salt = stable && config.coverSalt ? config.coverSalt : Math.random().toString(36).substring(2, 12);
  const params = new URLSearchParams({
    u: config.username,
    v: '1.16.1',
    c: 'VTMusicPlayer',
    f: 'json',
  });

  if (config.password) {
    const token = md5(config.password + salt);
    params.append('t', token);
    params.append('s', salt);
  } else if (config.token) {
    params.append('p', config.token);
  }

  return params;
}

function parseScanStatus(body: Json) {
  const scanStatus = body.scanStatus;
  if (scanStatus) {
    return {
      scanning: Boolean(scanStatus.scanning),
      count: scanStatus.count ? Number(scanStatus.count) : undefined,
      lastScan: scanStatus.lastScan as string,
    };
  }
  return null;
}

export const useSubsonicStore = create<SubsonicState>((setStore, getStore) => ({
  config: {
    url: '',
    username: '',
    connected: false,
  },
  isConnecting: false,
  isSyncing: false,
  syncMode: null,
  syncProgress: null,
  syncStats: null,
  error: null,

  initSubsonic: () => subsonicInitialization ??= (async () => {
    const revision = connectionRevision;
    try {
      const saved = await get<SubsonicServerConfig>(STORAGE_KEY_SUBSONIC);
      if (revision !== connectionRevision) return;
      if (saved && saved.url && saved.username) {
        const storedCredentials = await window.electronAPI?.readProtectedCredentials?.();
        if (revision !== connectionRevision) return;
        const legacySecret = saved.password || saved.token || '';
        let secret = storedCredentials?.subsonic || '';

        if (!secret && legacySecret) {
          if (window.electronAPI?.storeProtectedCredential) {
            const savedSecurely = await serializeConnectionWrite(async () => revision === connectionRevision &&
              window.electronAPI!.storeProtectedCredential!('subsonic', legacySecret));
            if (savedSecurely) secret = legacySecret;
          } else {
            secret = legacySecret;
          }
        }

        const config: SubsonicServerConfig = {
          ...saved,
          password: secret || undefined,
          token: undefined,
          salt: undefined,
          coverSalt: saved.coverSalt || randomSalt(),
          connected: Boolean(saved.connected && secret),
        };
        if (revision !== connectionRevision) return;
        setStore({ config });
        await serializeConnectionWrite(async () => {
          if (revision === connectionRevision) await persistConfig(config);
        });

        // Background ping to confirm connectivity
        if (config.connected) {
          getStore()
            .checkServerScanStatus()
            .then((scanStatus) => {
              if (scanStatus && revision === connectionRevision && getStore().config === config) {
                setStore((state) => ({
                  config: {
                    ...state.config,
                    lastScanStatus: scanStatus,
                  },
                }));
              }
            })
            .catch(() => {
              // Silently ignore offline on initial start
            });
        }
      }
    } catch (err) {
      console.warn('Failed to load Subsonic config from IndexedDB:', err);
    }
  })(),

  getAuthParams: (stable = false) => {
    const { config } = getStore();
    return authParams(config, stable);
  },

  getStreamUrl: (trackId: string) => {
    const { config } = getStore();
    if (!config.connected || !config.url) return null;

    const rawId = rawTrackId(trackId, config);
    if (rawId === null || (!trackId.startsWith('subsonic_v2:') &&
        !useLibraryStore.getState().tracks.some((track) => track.source === 'subsonic' && track.id === trackId))) return null;
    const params = getStore().getAuthParams();
    params.set('id', rawId);
    params.set('estimateContentLength', 'true');
    // 0 = bản gốc. Có giới hạn thì máy chủ chuyển mã xuống bitrate đó (cần bật transcoding ở máy chủ).
    const maxBitRate = usePrefsStore.getState().subsonicMaxBitRate;
    if (maxBitRate > 0) {
      params.set('maxBitRate', String(maxBitRate));
      params.set('format', 'mp3');
    }
    return `${config.url}/rest/stream.view?${params.toString()}`;
  },

  getCoverArtUrl: (coverId: string, size = 500, trackId?: string) => {
    const { config } = getStore();
    if (!config.connected || !config.url) return null;
    if (!trackId || rawTrackId(trackId, config) === null || (!trackId.startsWith('subsonic_v2:') &&
        !useLibraryStore.getState().tracks.some((track) => track.source === 'subsonic' && track.id === trackId))) return null;

    const rawId = coverId.startsWith('subsonic_') ? coverId.replace('subsonic_', '') : coverId;
    const bucket = bucketCoverSize(size);
    const cacheKey = `${config.url}|${config.username}|${rawId}|${bucket}`;
    const cachedUrl = coverArtUrlCache.get(cacheKey);
    if (cachedUrl) return cachedUrl;

    // Fixed salt: the URL is identical on every launch, so the HTTP cache keeps hitting.
    const params = getStore().getAuthParams(true);
    params.set('id', rawId);
    params.set('size', bucket.toString());
    const coverUrl = `${config.url}/rest/getCoverArt.view?${params.toString()}`;
    if (coverArtUrlCache.size >= COVER_CACHE_LIMIT) {
      const oldest = coverArtUrlCache.keys().next().value;
      if (oldest !== undefined) coverArtUrlCache.delete(oldest);
    }
    coverArtUrlCache.set(cacheKey, coverUrl);
    return coverUrl;
  },

  checkServerScanStatus: async () => {
    const { config } = getStore();
    if (!config.connected || !config.url) return null;

    try {
      const body = await fetchSubsonic(
        () => `${config.url}/rest/getScanStatus.view?${authParams(config).toString()}`,
        0
      );
      return parseScanStatus(body);
    } catch {
      return null;
    }
  },

  connect: async (rawUrl: string, username: string, passwordOrToken: string) => {
    activeConnect?.abort();
    const request = new AbortController();
    activeConnect = request;
    const revision = ++connectionRevision;
    const current = () => revision === connectionRevision && !request.signal.aborted;
    activeSync?.abort();
    activeSync = undefined;
    setStore({ isConnecting: true, isSyncing: false, syncMode: null, syncProgress: null, error: null });

    let url = rawUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      setStore({ isConnecting: false, error: 'Hãy ghi rõ https:// hoặc http:// cho máy chủ. Chỉ dùng http:// nếu máy chủ nằm trong mạng tin cậy.' });
      return false;
    }
    try {
      const parsedUrl = new URL(url);
      if (!['http:', 'https:'].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) {
        throw new Error('invalid server URL');
      }
      url = `${parsedUrl.origin}${parsedUrl.pathname.replace(/\/$/, '')}`;
    } catch {
      setStore({ isConnecting: false, error: 'Địa chỉ máy chủ không hợp lệ.' });
      return false;
    }

    // A retained library has one owner. Preserve legacy IDs and references rather than
    // silently reassigning them to another server/account. Unknown legacy ownership
    // must be cleared explicitly before a new connection can be made.
    let previousOwner = getStore().config;
    try {
      await useLibraryStore.getState().initLibrary();
      const savedOwner = await get<SubsonicServerConfig>(STORAGE_KEY_SUBSONIC);
      if (!current()) return false;
      previousOwner = getStore().config.url ? getStore().config : savedOwner ?? previousOwner;
      if (!getStore().config.url && previousOwner.url) {
        const { password: _password, token: _token, salt: _salt, ...ownerConfig } = previousOwner;
        setStore({ config: { ...ownerConfig, connected: false } });
      }
    } catch {
      if (current()) setStore({ isConnecting: false, error: 'Không đọc được thư viện đã lưu. Hãy thử kết nối lại.' });
      return false;
    }
    if (useLibraryStore.getState().tracks.some((track) => track.source === 'subsonic') &&
        (previousOwner.url !== url || previousOwner.username !== username.trim())) {
      setStore({ isConnecting: false, error: 'Thư viện còn bài hát của máy chủ hoặc tài khoản trước. Hãy xóa bài hát máy chủ đã lưu trước khi đổi kết nối.' });
      return false;
    }

    const salt = Math.random().toString(36).substring(2, 12);
    const token = md5(passwordOrToken.trim() + salt);

    // Try token+salt auth first, with fallback to plain password
    const testWithToken = async (useTokenAuth: boolean) => {
      const params = new URLSearchParams({
        u: username.trim(),
        v: '1.16.1',
        c: 'VTMusicPlayer',
        f: 'json',
      });

      if (useTokenAuth) {
        params.append('t', token);
        params.append('s', salt);
      } else {
        params.append('p', passwordOrToken.trim());
      }

      const pingUrl = `${url}/rest/ping.view?${params.toString()}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      try {
        const res = await fetch(pingUrl, { signal: AbortSignal.any([request.signal, controller.signal]) });
        return await res.json();
      } finally {
        clearTimeout(timer);
      }
    };

    try {
      let data = await testWithToken(true);
      if (!current()) return false;

      // If token auth failed with code 40 (Wrong username or password) or 10, try plain password
      if (data?.['subsonic-response']?.status !== 'ok') {
        data = await testWithToken(false);
        if (!current()) return false;
      }

      if (data?.['subsonic-response']?.status === 'ok') {
        coverArtUrlCache.clear();
        const rawType = data['subsonic-response'].type as string | undefined;
        const serverType = rawType || 'Navidrome / Subsonic';
        const serverVersion = data['subsonic-response'].version || '1.16.1';

        const previous = getStore().config;
        const sameServer = previous.url === url && previous.username === username.trim();
        const config: SubsonicServerConfig = {
          url,
          username: username.trim(),
          password: passwordOrToken.trim(),
          coverSalt: (sameServer && previous.coverSalt) || randomSalt(),
          isNavidrome: String(rawType || '').toLowerCase() === 'navidrome',
          connected: true,
          serverName: serverType,
          version: serverVersion,
          syncInfo: (sameServer && previous.syncInfo) || {
            syncedTrackCount: 0,
            syncedAlbumCount: 0,
          },
        };

        const committed = await serializeConnectionWrite(async () => {
          if (!current()) return false;
          if (useLibraryStore.getState().tracks.some((track) => track.source === 'subsonic') &&
              (previousOwner.url !== url || previousOwner.username !== username.trim())) {
            setStore({ isConnecting: false, error: 'Thư viện đã thay đổi. Hãy xóa bài hát máy chủ đã lưu trước khi đổi kết nối.' });
            return false;
          }
          if (window.electronAPI?.storeProtectedCredential) {
            const savedSecurely = await window.electronAPI.storeProtectedCredential('subsonic', passwordOrToken.trim());
            if (!current()) return false;
            if (!savedSecurely) throw new Error('Không thể mã hóa thông tin đăng nhập trên thiết bị này.');
          }
          await persistConfig(config);
          if (!current()) return false;
          activeSync?.abort();
          activeSync = undefined;
          setStore({ config, isConnecting: false, isSyncing: false, syncMode: null, syncProgress: null, syncStats: null, error: null });
          return true;
        });
        if (!committed || !current()) return false;

        // Fetch scan status
        const scanStatus = await getStore().checkServerScanStatus();
        if (current() && scanStatus && getStore().config === config) {
          const updatedConfig = { ...config, lastScanStatus: scanStatus };
          setStore({ config: updatedConfig });
          await serializeConnectionWrite(async () => {
            if (current()) await persistConfig(updatedConfig);
          });
        }

        return current();
      }

      const errMsg =
        data?.['subsonic-response']?.error?.message ||
        'Không thể xác thực với máy chủ Navidrome. Vui lòng kiểm tra lại tài khoản hoặc mật khẩu.';
      setStore({ isConnecting: false, error: errMsg });
      return false;
    } catch (err) {
      if (!current()) return false;
      console.warn('Subsonic connection error:', err);
      setStore({
        isConnecting: false,
        error: 'Không thể kết nối tới máy chủ. Vui lòng kiểm tra địa chỉ URL (vd: http://localhost:4533) và mạng.',
      });
      return false;
    }
  },

  disconnect: async (removeTracksFromLibrary = false) => {
    ++connectionRevision;
    activeConnect?.abort();
    activeConnect = undefined;
    activeSync?.abort();
    activeSync = undefined;
    coverArtUrlCache.clear();
    const config: SubsonicServerConfig = {
      url: getStore().config.url,
      username: getStore().config.username,
      connected: false,
    };
    setStore({
      config,
      isConnecting: false,
      isSyncing: false,
      syncMode: null,
      syncProgress: null,
      syncStats: null,
      error: null,
    });
    await serializeConnectionWrite(async () => {
      await persistConfig(config);
      await window.electronAPI?.storeProtectedCredential?.('subsonic', '');
      if (removeTracksFromLibrary) await useLibraryStore.getState().removeTracksBySource('subsonic');
    });
  },

  syncLibrary: async (mode = 'incremental') => {
    const { config, isSyncing, isConnecting } = getStore();
    if (!config.connected || !config.url || isSyncing || isConnecting) return null;

    const controller = new AbortController();
    activeSync = controller;
    const { signal } = controller;
    const startTime = Date.now();
    const baseUrl = config.url;
    setStore({ isSyncing: true, syncMode: mode, error: null });

    // Progress is throttled: thousands of store updates would re-render the UI for nothing.
    let lastProgressAt = 0;
    const report = (progress: SyncProgress, force = false) => {
      if (signal.aborted) return;
      const now = Date.now();
      if (!force && now - lastProgressAt < PROGRESS_INTERVAL_MS) return;
      lastProgressAt = now;
      setStore({ syncProgress: progress });
    };

    const call = (endpoint: string, extra: Record<string, string> = {}, retries = FETCH_RETRIES) =>
      fetchSubsonic(() => {
        const params = authParams(config);
        for (const [key, value] of Object.entries(extra)) params.set(key, value);
        return `${baseUrl}/rest/${endpoint}.view?${params.toString()}`;
      }, retries, signal);

    try {
      const existingTracks = useLibraryStore.getState().tracks.filter((t) => t.source === 'subsonic');
      const previousSync = config.syncInfo;

      // Navidrome-only optimisations (shared album artwork) need to know the server type.
      let isNavidrome = config.isNavidrome;
      if (isNavidrome === undefined) {
        try {
          const ping = await call('ping', {}, 0);
          isNavidrome = String(ping.type || '').toLowerCase() === 'navidrome';
        } catch {
          isNavidrome = undefined;
        }
      }
      const navidrome = Boolean(isNavidrome);
      const existingByRawId = new Map(existingTracks.flatMap((track) => {
        const raw = rawTrackId(track.id, config);
        return raw === null ? [] : [[raw, track] as const];
      }));
      const mapSong = (s: Json) => {
        const existing = existingByRawId.get(String(s.id));
        return { ...mapSubsonicSongToTrack(s, navidrome, existing?.dateAdded),
          id: existing?.id ?? scopedTrackId(config, String(s.id)) };
      };

      const finish = async (
        stats: SyncStats,
        syncInfo: NonNullable<SubsonicServerConfig['syncInfo']>
      ): Promise<SyncStats> => {
        signal.throwIfAborted();
        const updatedConfig: SubsonicServerConfig = {
          ...getStore().config,
          isNavidrome: isNavidrome ?? getStore().config.isNavidrome,
          syncInfo,
        };
        await serializeConnectionWrite(async () => {
          signal.throwIfAborted();
          await persistConfig(updatedConfig);
        });
        signal.throwIfAborted();
        setStore({ config: updatedConfig, isSyncing: false, syncMode: null, syncProgress: null, syncStats: stats });
        return stats;
      };

      report({ step: 'Đang kiểm tra thay đổi trên máy chủ...', current: 0, total: 100, percent: 5 }, true);
      const scan = await call('getScanStatus', {}, 0).then(parseScanStatus, () => null);
      signal.throwIfAborted();

      // ========================================================
      // 1. NOTHING CHANGED ON THE SERVER: only refresh starred songs
      // ========================================================
      const unchanged =
        mode === 'incremental' &&
        existingTracks.length > 0 &&
        scan &&
        !scan.scanning &&
        previousSync?.lastScan &&
        scan.lastScan === previousSync.lastScan &&
        scan.count === previousSync.lastScanCount;

      if (unchanged) {
        let added = 0;
        let updated = 0;
        try {
          const starredBody = await call('getStarred2');
          const starred = starredBody.starred2?.song;
          if (Array.isArray(starred) && starred.length > 0) {
            const result = await useLibraryStore.getState().mergeRemoteTracks(starred.map(mapSong), { signal });
            added = result.added;
            updated = result.updated;
          }
        } catch (e) {
          signal.throwIfAborted();
          console.warn('Sync starred error:', e);
        }
        return await finish(
          {
            added,
            updated,
            removed: 0,
            total: useLibraryStore.getState().tracks.filter((t) => t.source === 'subsonic').length,
            durationSeconds: Number(((Date.now() - startTime) / 1000).toFixed(1)),
            syncedAt: Date.now(),
          },
          { ...previousSync, syncedTrackCount: existingTracks.length, syncedAlbumCount: previousSync?.syncedAlbumCount ?? 0, lastSyncTimestamp: Date.now(), lastSyncDurationMs: Date.now() - startTime }
        );
      }

      // ========================================================
      // 2. FETCH ALL SONGS: paged search3 (a few dozen requests), album crawl as fallback
      // ========================================================
      const collected: Track[] = [];
      let complete = true;
      let albumCount = 0;

      const crawlViaSearch = async (query: string): Promise<Json[]> => {
        const songs: Json[] = [];
        let offset = 0;
        let done = false;
        while (!done) {
          const pages = await Promise.all(
            Array.from({ length: SEARCH_PAGE_BATCH }, (_, i) =>
              call('search3', {
                query,
                artistCount: '0',
                albumCount: '0',
                songCount: String(SEARCH_PAGE_SIZE),
                songOffset: String(offset + i * SEARCH_PAGE_SIZE),
              })
            )
          );
          for (const body of pages) {
            const list = body.searchResult3?.song;
            const page: Json[] = Array.isArray(list) ? list : [];
            for (const song of page) songs.push(song);
            if (page.length < SEARCH_PAGE_SIZE) done = true;
          }
          offset += SEARCH_PAGE_BATCH * SEARCH_PAGE_SIZE;
          report({
            step: `Đang tải danh sách bài hát (${songs.length})...`,
            current: songs.length,
            total: 0,
            percent: Math.min(90, 10 + Math.round(songs.length / 400)),
          });
        }
        return songs;
      };

      let rawSongs: Json[] | null = null;
      for (const query of ['', '""']) {
        try {
          const songs = await crawlViaSearch(query);
          if (songs.length > 0) {
            rawSongs = songs;
            break;
          }
        } catch (e) {
          signal.throwIfAborted();
          console.warn('search3 crawl unavailable, falling back to album crawl:', e);
          break;
        }
      }

      if (rawSongs) {
        const albumIds = new Set<string>();
        for (const s of rawSongs) {
          collected.push(mapSong(s));
          if (s.albumId) albumIds.add(String(s.albumId));
        }
        albumCount = albumIds.size;
      } else {
        // Fallback: page the album list, then fetch each album with a small concurrency pool.
        report({ step: 'Đang tải danh sách album từ Navidrome...', current: 0, total: 0, percent: 5 }, true);
        const albums: string[] = [];
        const pageSize = 500;
        for (let offset = 0; ; offset += pageSize) {
          const body = await call('getAlbumList2', {
            type: 'alphabeticalByArtist',
            size: String(pageSize),
            offset: String(offset),
          });
          const list: Json[] = Array.isArray(body.albumList2?.album) ? body.albumList2.album : [];
          for (const a of list) albums.push(String(a.id));
          if (list.length < pageSize) break;
        }

        let failures = 0;
        await asyncPool(
          ALBUM_CONCURRENCY,
          albums,
          async (albumId) => {
            try {
              const body = await call('getAlbum', { id: albumId });
              const songList = body.album?.song;
              if (Array.isArray(songList)) {
                for (const s of songList) collected.push(mapSong(s));
              }
            } catch (e) {
              signal.throwIfAborted();
              failures++;
              console.warn(`Error fetching album ${albumId}:`, e);
            }
          },
          (completed, total) =>
            report({
              step: `Đang tải bài hát: ${completed}/${total} album (${collected.length} bài hát)...`,
              current: completed,
              total,
              percent: Math.min(95, Math.round(15 + (completed / total) * 75)),
            })
        );
        complete = failures === 0;
        albumCount = albums.length;
      }

      signal.throwIfAborted();
      if (collected.length === 0) {
        setStore({
          isSyncing: false,
          syncProgress: null,
          error: 'Không tìm thấy album hoặc bài hát nào trên máy chủ Navidrome.',
        });
        return null;
      }

      // ========================================================
      // 3. MERGE INTO THE LOCAL DATABASE (unchanged rows are not rewritten)
      // ========================================================
      report(
        { step: `Đang lưu ${collected.length} bài hát vào Database...`, current: albumCount, total: albumCount, percent: 98 },
        true
      );

      // Remove songs deleted on the server, but never on a partial or suspiciously small result.
      const suspiciouslySmall = existingTracks.length >= 20 && collected.length < existingTracks.length * 0.5;
      const prune = complete && !scan?.scanning && !suspiciouslySmall;
      const mergeResult = await useLibraryStore.getState().mergeRemoteTracks(collected, { prune, signal });

      return await finish(
        {
          added: mergeResult.added,
          updated: mergeResult.updated,
          removed: mergeResult.removed,
          total: collected.length,
          durationSeconds: Number(((Date.now() - startTime) / 1000).toFixed(1)),
          syncedAt: Date.now(),
        },
        {
          lastSyncTimestamp: Date.now(),
          syncedTrackCount: collected.length,
          syncedAlbumCount: albumCount,
          lastSyncDurationMs: Date.now() - startTime,
          // Only remember the scan marker for a complete sync, so an incomplete one is retried next time.
          lastScan: complete && scan && !scan.scanning ? scan.lastScan : undefined,
          lastScanCount: complete && scan && !scan.scanning ? scan.count : undefined,
        }
      );
    } catch (err) {
      if (signal.aborted) return null;
      console.error('Error during Subsonic sync:', err);
      setStore({
        isSyncing: false,
        syncProgress: null,
        error: 'Có lỗi xảy ra trong quá trình đồng bộ thư viện từ Navidrome.',
      });
      return null;
    } finally {
      if (activeSync === controller) activeSync = undefined;
    }
  },
}));
