import { create } from 'zustand';
import { get, set } from 'idb-keyval';
import type { LyricsData, Track } from '../types';
import { LRCLibService } from '../services/lrclibService';
import { TranslationService } from '../services/translationService';
import { findOnlineLyrics } from '../services/lyrics/onlineLyrics';
import { useLibraryStore } from './useLibraryStore';

interface LyricsState {
  lyricsData: LyricsData | null;
  isLoading: boolean;
  isTranslating: boolean;
  translationFailed: boolean;
  error: string | null;
  activeLineIndex: number;
  isLyricsOpen: boolean;
  lyricsCache: Map<string, LyricsData>;

  // Karaoke controls
  lyricOffset: number; // in seconds (-5.0 to +5.0)
  karaokeViewMode: 'apple' | 'karaoke_dual';

  // Translation feature
  isTranslationEnabled: boolean;
  // Ask BetterLyrics / LyricsPlus / Kugou besides LRCLIB (word-timed karaoke when available)
  useFallbackSources: boolean;

  initLyricsSettings: () => Promise<void>;
  setTranslationEnabled: (enabled: boolean) => Promise<void>;
  toggleTranslation: () => Promise<void>;
  setUseFallbackSources: (enabled: boolean) => Promise<void>;
  translateCurrentLyrics: () => Promise<void>;

  fetchLyricsForTrack: (track: Track) => Promise<void>;
  updateActiveLine: (currentTime: number) => void;
  toggleLyricsView: (open?: boolean) => void;
  setLyricOffset: (offset: number) => void;
  adjustLyricOffset: (delta: number) => void;
  setKaraokeViewMode: (mode: 'apple' | 'karaoke_dual') => void;
  clearLyrics: () => void;
  loadCustomLrcFile: (file: File, currentTrack: Track) => Promise<boolean>;
  saveManualLyrics: (currentTrack: Track, text: string) => Promise<void>;
}

const STORAGE_KEY_TRANSLATION = 'vt_music_lyrics_translation_enabled';
const STORAGE_KEY_FALLBACKS = 'vt_music_lyrics_fallback_sources';
let activeLyricsRequest = 0;
let activeTranslation: AbortController | undefined;
function cancelTranslation(): void {
  activeTranslation?.abort();
  activeTranslation = undefined;
}
let settingsInitialization: Promise<void> | undefined;
let translationSettingRevision = 0;
let fallbackSettingRevision = 0;

// Lyrics cache (LRU) also stores translated results, so replaying a song does
// not call the translation service again. Local lyrics are keyed by track id +
// content so an edited .lrc is not served stale.
const LYRICS_CACHE_LIMIT = 200;
let activeCacheKey: string | null = null;
// Last playback position seen, so an offset change applies while paused too.
let lastPlaybackTime = 0;
const localCacheKey = (trackId: string, text: string) => JSON.stringify(['local', trackId, text]);

function cacheGet(cache: Map<string, LyricsData>, key: string): LyricsData | undefined {
  const value = cache.get(key);
  if (value) {
    cache.delete(key);
    cache.set(key, value);
  }
  return value;
}

function cachePut(cache: Map<string, LyricsData>, key: string, value: LyricsData): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > LYRICS_CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
}

// Tracks with no lyric file next to them: skip the disk lookup (IPC + readdir)
// on every replay. Entries expire so a .lrc added later is still found.
const SIDECAR_MISS_TTL_MS = 10 * 60_000;
const sidecarMisses = new Map<string, number>();
const isKnownSidecarMiss = (filePath: string) => {
  const at = sidecarMisses.get(filePath);
  if (at === undefined) return false;
  if (Date.now() - at < SIDECAR_MISS_TTL_MS) return true;
  sidecarMisses.delete(filePath);
  return false;
};

export const useLyricsStore = create<LyricsState>((setStore, getStore) => ({
  lyricsData: null,
  isLoading: false,
  isTranslating: false,
  translationFailed: false,
  error: null,
  activeLineIndex: -1,
  isLyricsOpen: false,
  lyricsCache: new Map(),
  lyricOffset: 0,
  karaokeViewMode: 'apple',
  isTranslationEnabled: true, // Default enabled as requested
  useFallbackSources: true,

  initLyricsSettings: () => settingsInitialization ??= (async () => {
    const translationRevision = translationSettingRevision;
    const fallbackRevision = fallbackSettingRevision;
    try {
      const saved = await get<boolean>(STORAGE_KEY_TRANSLATION);
      if (typeof saved === 'boolean' && translationRevision === translationSettingRevision) {
        setStore({ isTranslationEnabled: saved });
      }
      const fallbacks = await get<boolean>(STORAGE_KEY_FALLBACKS);
      if (typeof fallbacks === 'boolean' && fallbackRevision === fallbackSettingRevision) setStore({ useFallbackSources: fallbacks });
    } catch (e) {
      console.warn('Failed to load lyrics translation setting:', e);
    }
  })(),

  setTranslationEnabled: async (enabled: boolean) => {
    translationSettingRevision++;
    if (!enabled) cancelTranslation();
    setStore({ isTranslationEnabled: enabled, ...(!enabled ? { isTranslating: false, translationFailed: false } : {}) });
    await set(STORAGE_KEY_TRANSLATION, enabled);
    if (enabled && getStore().lyricsData) {
      await getStore().translateCurrentLyrics();
    }
  },

  setUseFallbackSources: async (enabled: boolean) => {
    fallbackSettingRevision++;
    setStore({ useFallbackSources: enabled });
    await set(STORAGE_KEY_FALLBACKS, enabled).catch(() => {});
  },

  toggleTranslation: async () => {
    const nextState = !getStore().isTranslationEnabled;
    await getStore().setTranslationEnabled(nextState);
  },

  translateCurrentLyrics: async () => {
    const { lyricsData, isTranslating } = getStore();
    if (!lyricsData || !lyricsData.parsedLines || lyricsData.parsedLines.length === 0 || isTranslating) {
      return;
    }

    // Check if already translated
    if (lyricsData.parsedLines.some((l) => l.translation)) {
      return;
    }

    setStore({ isTranslating: true, translationFailed: false });
    const requestId = activeLyricsRequest;
    const controller = new AbortController();
    activeTranslation = controller;

    try {
      const { translatedLines, detectedLang, targetLang, failed } =
        await TranslationService.translateLyrics(lyricsData.parsedLines, undefined, controller.signal);

      if (requestId !== activeLyricsRequest || controller.signal.aborted) return;
      if (failed) {
        setStore({ isTranslating: false, translationFailed: true });
        return;
      }
      const translated: LyricsData = {
        ...lyricsData,
        parsedLines: translatedLines,
        detectedLang,
        targetLang,
      };
      if (activeCacheKey) cachePut(getStore().lyricsCache, activeCacheKey, translated);
      setStore({
        lyricsData: translated,
        isTranslating: false,
      });
    } catch (err) {
      if (!controller.signal.aborted) console.warn('Translate current lyrics error:', err);
      if (requestId === activeLyricsRequest && activeTranslation === controller) setStore({ isTranslating: false, translationFailed: true });
    } finally {
      if (activeTranslation === controller) activeTranslation = undefined;
    }
  },

  fetchLyricsForTrack: async (track: Track) => {
    cancelTranslation();
    const requestId = ++activeLyricsRequest;
    activeCacheKey = null;
    setStore({ lyricsData: null, isLoading: true, isTranslating: false, translationFailed: false, error: null, activeLineIndex: -1 });
    await getStore().initLyricsSettings();
    if (requestId !== activeLyricsRequest) return;

    // 1. Priority 1: Check if track has local sidecar .lrc text
    if (track.localLrcText && track.localLrcText.trim()) {
      activeCacheKey = localCacheKey(track.id, track.localLrcText);
      const cachedLocal = cacheGet(getStore().lyricsCache, activeCacheKey);
      if (cachedLocal) {
        setStore({ lyricsData: cachedLocal, isLoading: false, error: null, activeLineIndex: -1 });
        if (getStore().isTranslationEnabled) await getStore().translateCurrentLyrics();
        return;
      }
      const parsedLines = LRCLibService.parseLRC(track.localLrcText);
      const localData: LyricsData = {
        trackName: track.title,
        artistName: track.artist,
        albumName: track.album,
        duration: track.duration,
        instrumental: false,
        syncedLyrics: track.localLrcText,
        parsedLines,
        source: 'local_file',
      };
      setStore({ lyricsData: localData, isLoading: false, error: null, activeLineIndex: -1 });

      if (getStore().isTranslationEnabled) {
        await getStore().translateCurrentLyrics();
      }
      return;
    }

    // Priority 1b: Auto-discover sidecar .lrc/.txt file placed next to music file on local disk (Electron)
    const diskPath = track.path || (track.fileHandle as unknown as { path?: string })?.path;
    if (diskPath && window.electronAPI?.readSidecarLyric && !isKnownSidecarMiss(diskPath)) {
      try {
        const sidecar = await window.electronAPI.readSidecarLyric(diskPath);
        if (requestId !== activeLyricsRequest) return;
        if (!sidecar?.content) sidecarMisses.set(diskPath, Date.now());
        if (sidecar?.content) {
          const lrcContent = sidecar.content;
          // Do not mutate the queue's track object. Refreshing it here would give
          // currentTrack a new identity and trigger a second lyrics fetch, so only
          // the library copy is updated (queues built from it pick this up).
          // Persist to local library so it is permanently cached in IndexedDB
          await useLibraryStore.getState().attachLrcToTrack(track.id, lrcContent);
          if (requestId !== activeLyricsRequest) return;

          const parsedLines = LRCLibService.parseLRC(lrcContent);
          const localData: LyricsData = {
            trackName: track.title,
            artistName: track.artist,
            albumName: track.album,
            duration: track.duration,
            instrumental: false,
            syncedLyrics: lrcContent,
            plainLyrics: parsedLines.length === 0 ? lrcContent : undefined,
            parsedLines,
            source: 'local_file',
          };
          activeCacheKey = localCacheKey(track.id, lrcContent);
          setStore({ lyricsData: localData, isLoading: false, error: null, activeLineIndex: -1 });

          if (getStore().isTranslationEnabled) {
            await getStore().translateCurrentLyrics();
          }
          return;
        }
      } catch (err) {
        console.warn('Error reading on-disk sidecar lyric file:', err);
      }
    }

    // 2. Priority 2: In-memory cache
    const cacheKey = JSON.stringify(['online', track.title.trim().toLowerCase(), track.artist.trim().toLowerCase(),
      track.album?.trim().toLowerCase(), track.duration, getStore().useFallbackSources]);
    const cached = cacheGet(getStore().lyricsCache, cacheKey);
    activeCacheKey = cacheKey;

    if (cached) {
      setStore({ lyricsData: cached, isLoading: false, error: null, activeLineIndex: -1 });
      if (getStore().isTranslationEnabled && !cached.parsedLines.some((l) => l.translation)) {
        await getStore().translateCurrentLyrics();
      }
      return;
    }

    // 3. Priority 3: Fetch online (LRCLIB, plus fallback services when enabled)
    try {
      const data = await findOnlineLyrics(track, getStore().useFallbackSources);
      if (requestId !== activeLyricsRequest) return;

      if (data) {
        cachePut(getStore().lyricsCache, cacheKey, data);
        setStore({ lyricsData: data, isLoading: false, error: null });

        if (getStore().isTranslationEnabled) {
          await getStore().translateCurrentLyrics();
        }
      } else {
        setStore({ lyricsData: null, isLoading: false, error: 'Không tìm thấy lời bài hát' });
      }
    } catch {
      if (requestId === activeLyricsRequest) {
        setStore({ lyricsData: null, isLoading: false, error: 'Lỗi khi tải lời bài hát' });
      }
    }
  },

  loadCustomLrcFile: async (file: File, currentTrack: Track) => {
    cancelTranslation();
    setStore({ isTranslating: false, translationFailed: false });
    const requestId = ++activeLyricsRequest;
    activeCacheKey = null;
    try {
      const lrcContent = await file.text();
      if (requestId !== activeLyricsRequest) return false;
      const parsedLines = LRCLibService.parseLRC(lrcContent);
      const data: LyricsData = {
        trackName: currentTrack.title,
        artistName: currentTrack.artist,
        albumName: currentTrack.album,
        duration: currentTrack.duration,
        instrumental: false,
        syncedLyrics: lrcContent,
        plainLyrics: parsedLines.length === 0 ? lrcContent : undefined,
        parsedLines,
        source: 'local_file',
      };

      setStore({ lyricsData: data, isLoading: false, error: null, activeLineIndex: -1 });
      await useLibraryStore.getState().attachLrcToTrack(currentTrack.id, lrcContent);
      if (requestId !== activeLyricsRequest) return false;

      if (getStore().isTranslationEnabled) {
        await getStore().translateCurrentLyrics();
      }
      return true;
    } catch (e) {
      console.warn('Error reading custom lrc file:', e);
      if (requestId === activeLyricsRequest) {
        setStore({ error: 'Không thể đọc hoặc lưu tệp lời bài hát này.' });
      }
      return false;
    }
  },

  saveManualLyrics: async (currentTrack: Track, text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    cancelTranslation();
    setStore({ isTranslating: false, translationFailed: false });
    const requestId = ++activeLyricsRequest;
    activeCacheKey = null;

    const parsedLines = LRCLibService.parseLRC(trimmed);
    const data: LyricsData = {
      trackName: currentTrack.title,
      artistName: currentTrack.artist,
      albumName: currentTrack.album,
      duration: currentTrack.duration,
      instrumental: false,
      syncedLyrics: parsedLines.length > 0 ? trimmed : undefined,
      plainLyrics: parsedLines.length === 0 ? trimmed : undefined,
      parsedLines,
      source: 'manual',
    };

    setStore({ lyricsData: data, isLoading: false, error: null, activeLineIndex: -1 });
    await useLibraryStore.getState().attachLrcToTrack(currentTrack.id, trimmed);
    if (requestId !== activeLyricsRequest) return;

    if (getStore().isTranslationEnabled) {
      await getStore().translateCurrentLyrics();
    }
  },

  updateActiveLine: (currentTime: number) => {
    lastPlaybackTime = currentTime;
    const { lyricsData, activeLineIndex, lyricOffset } = getStore();
    if (!lyricsData || !lyricsData.parsedLines || lyricsData.parsedLines.length === 0) return;

    const compensatedTime = Math.max(0, currentTime + lyricOffset);
    const newIndex = LRCLibService.findActiveLineIndex(lyricsData.parsedLines, compensatedTime);
    if (newIndex !== activeLineIndex) {
      setStore({ activeLineIndex: newIndex });
    }
  },

  setLyricOffset: (offset: number) => {
    setStore({ lyricOffset: Math.max(-5, Math.min(5, offset)) });
    getStore().updateActiveLine(lastPlaybackTime);
  },

  adjustLyricOffset: (delta: number) => {
    getStore().setLyricOffset(Number((getStore().lyricOffset + delta).toFixed(2)));
  },

  setKaraokeViewMode: (mode: 'apple' | 'karaoke_dual') => {
    setStore({ karaokeViewMode: mode });
  },

  toggleLyricsView: (open?: boolean) => {
    setStore((state) => ({
      isLyricsOpen: typeof open === 'boolean' ? open : !state.isLyricsOpen,
    }));
  },

  clearLyrics: () => {
    cancelTranslation();
    activeLyricsRequest++;
    activeCacheKey = null;
    setStore({ lyricsData: null, isLoading: false, isTranslating: false, translationFailed: false, activeLineIndex: -1, error: null });
  },
}));
