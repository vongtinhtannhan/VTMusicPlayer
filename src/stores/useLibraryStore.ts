import { create } from 'zustand';
import { loadLibraryRecords, writeLibraryRecords, type LibrarySnapshot } from '../services/libraryRecords';
import type { ActiveTab, Playlist, Track } from '../types';
import { MetadataService } from '../services/metadataService';
import { AudioStorage } from '../services/audioStorage';
import type { ScannedAudio } from '../services/metadataParser';
import { useQueueStore } from './useQueueStore';
import { usePlayerStore } from './usePlayerStore';
import { usePodcastStore } from './usePodcastStore';
import { useStatsStore } from './useStatsStore';
import { startupTab, saveLastTab } from './usePrefsStore';
import { CoverStore } from '../services/coverStore';
import { applyBackup, type RestoreResult } from '../services/backup';
import { isCustomSmartId } from '../services/smartRules';
import { albumKey, artistKey, displayAlbum, displayArtist, type BrowseTarget } from '../utils/libraryGroups';

export type SearchScope = 'all' | 'title' | 'artist' | 'album' | 'genre';

interface LibraryState {
  tracks: Track[];
  playlists: Playlist[];
  activePlaylistId: string | null;
  activeTab: ActiveTab;
  /** Album or artist page opened from the Albums/Artists tab (null = grid). */
  browseTarget: BrowseTarget | null;
  searchQuery: string;
  /** Which field the search box looks at (default: all of them). */
  searchScope: SearchScope;
  selectedGenre: string | null;
  isLoadingFiles: boolean;
  importProgress: { current: number; total: number } | null;
  importResult: { added: number; updated: number; failed: number; errors: string[] } | null;
  saveError: string | null;

  initLibrary: () => Promise<void>;
  importFiles: (files: Array<File | ScannedAudio>, options?: ImportBatchOptions, mode?: { refreshMetadata?: boolean; replaceTrackId?: string }) => Promise<Track[]>;
  clearImportResult: () => void;
  toggleFavorite: (trackId: string) => Promise<void>;
  /** Chấm sao 1–5; 0 hoặc trùng điểm hiện tại = bỏ chấm. */
  setRating: (trackId: string, rating: number) => Promise<void>;
  updateTracksMetadata: (trackIds: string[], updates: Partial<Pick<Track, 'artist' | 'album' | 'genre' | 'year'>>) => Promise<void>;
  restoreFromBackup: (backup: import('../services/backup').LibraryBackup) => Promise<RestoreResult>;
  createPlaylist: (name: string, description?: string) => Promise<Playlist>;
  /** A new playlist holding `trackIds` in order (duplicates dropped), e.g. from an imported M3U. */
  createPlaylistWithTracks: (name: string, trackIds: string[]) => Promise<Playlist>;
  deletePlaylist: (playlistId: string) => Promise<void>;
  addTrackToPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  setActiveTab: (tab: ActiveTab) => void;
  openPlaylist: (playlistId: string) => void;
  openAlbum: (album: string) => void;
  openArtist: (artist: string) => void;
  closeBrowse: () => void;
  setSearchQuery: (query: string) => void;
  setSearchScope: (scope: SearchScope) => void;
  setSelectedGenre: (genre: string | null) => void;
  /** Remove one track; the returned function puts it back (position, playlists, stored audio). */
  removeTrackWithUndo: (trackId: string) => Promise<() => Promise<void>>;
  /** Delete a playlist; the returned function puts it back. */
  deletePlaylistWithUndo: (playlistId: string) => Promise<() => Promise<void>>;
  removeTrack: (trackId: string) => Promise<void>;
  removeTracks: (trackIds: string[]) => Promise<void>;
  removeAlbum: (albumName: string) => Promise<void>;
  removeArtist: (artistName: string) => Promise<void>;
  clearLibrary: () => Promise<void>;
  attachLrcToTrack: (trackId: string, lrcContent: string) => Promise<void>;
  updateTrackMetadata: (trackId: string, updates: Partial<Track>) => Promise<void>;
  applyEnrichment: (trackId: string, original: Track, enriched: Track) => Promise<void>;
  mergeRemoteTracks: (
    remoteTracks: Track[],
    options?: { prune?: boolean; signal?: AbortSignal }
  ) => Promise<{ added: number; updated: number; removed: number; total: number }>;
  removeTracksBySource: (source: 'subsonic') => Promise<void>;
}

export interface ImportBatchOptions {
  sessionId: string;
  batchIndex: number;
  batchCount: number;
  offset: number;
  totalFiles: number;
  preErrors?: string[];
  scanFingerprints?: ReadonlyMap<string, string>;
  /** Paths whose folder was just listed without a lyric file for them: no need to look on disk again. */
  withoutSidecar?: ReadonlySet<string>;
}

const LAST_PLAYLIST_KEY = 'vt_music_last_playlist';
export const SMART_PLAYLIST_IDS = {
  topPlayed: 'smart-top-played',
  hiRes: 'smart-hires',
  recent: 'smart-recent',
  favorites: 'smart-favorites',
} as const;
const smartPlaylistIds = new Set<string>(Object.values(SMART_PLAYLIST_IDS));

function readLastPlaylist(): string | null {
  try {
    return localStorage.getItem(LAST_PLAYLIST_KEY) || null;
  } catch {
    return null;
  }
}

function saveLastPlaylist(playlistId: string | null): void {
  try {
    if (playlistId === null) localStorage.removeItem(LAST_PLAYLIST_KEY);
    else localStorage.setItem(LAST_PLAYLIST_KEY, playlistId);
  } catch (error) {
    console.warn('Failed to save last playlist:', error);
  }
}

const lastPlaylistId = readLastPlaylist();

let libraryWriteQueue: Promise<void> = Promise.resolve();
let libraryInitialization: Promise<void> | undefined;
let lastSaved: LibrarySnapshot | undefined;
let importQueue: Promise<unknown> = Promise.resolve();
const importSessionResults = new Map<string, { added: number; updated: number; failed: number; errors: string[] }>();

// Imports and repairs run in the renderer, so they must leave room for input and painting:
// each store update re-renders every view that lists the library, and a long run of awaited
// work with no macrotask between keeps clicks and scrolling waiting.
const STORE_UPDATE_INTERVAL_MS = 1500;
const PROGRESS_INTERVAL_MS = 200;
const WORK_SLICE_MS = 12;

/** Hand the thread back to the browser (input, paint) before continuing. */
function yieldToUi(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler?.yield) return scheduler.yield();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Yields once the current slice of work has run for WORK_SLICE_MS. */
function createWorkSlicer() {
  let sliceStart = performance.now();
  return async () => {
    if (performance.now() - sliceStart < WORK_SLICE_MS) return;
    await yieldToUi();
    sliceStart = performance.now();
  };
}

function mergeImportResult(
  options: ImportBatchOptions | undefined,
  current: { added: number; updated: number; failed: number; errors: string[] } | null,
  added: number,
  updated: number,
  failed: number,
  errors: string[],
) {
  const previous = options
    ? options.batchIndex > 0 ? importSessionResults.get(options.sessionId) || current : null
    : null;
  const result = {
    added: (previous?.added || 0) + added,
    updated: (previous?.updated || 0) + updated,
    failed: (previous?.failed || 0) + failed,
    errors: [...(previous?.errors || []), ...errors].slice(0, 5),
  };
  if (options && options.batchIndex + 1 < options.batchCount) {
    importSessionResults.set(options.sessionId, result);
  } else if (options) {
    importSessionResults.delete(options.sessionId);
  }
  return result;
}

// Every change rewrites the whole library key, so bursts of changes
// (favourites, imports, background healing) are coalesced into one write.
const PERSIST_DELAY_MS = 300;
let pendingPersist: {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
  timer: number;
} | null = null;

function persistLibrary(): Promise<void> {
  if (pendingPersist) return pendingPersist.promise;
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  const timer = window.setTimeout(() => { void flushLibrary().catch(() => {}); }, PERSIST_DELAY_MS);
  pendingPersist = { promise, resolve, reject, timer };
  return promise;
}

/** Write any pending library change immediately. */
export function flushLibrary(): Promise<void> {
  if (!lastSaved && !pendingPersist) return useLibraryStore.getState().initLibrary();
  const pending = pendingPersist;
  if (!pending) {
    const state = useLibraryStore.getState();
    return state.saveError || state.tracks !== lastSaved?.tracks || state.playlists !== lastSaved?.playlists
      ? writeLibraryNow() : libraryWriteQueue;
  }
  pendingPersist = null;
  window.clearTimeout(pending.timer);
  const write = writeLibraryNow();
  void write.then(pending.resolve, pending.reject);
  return write;
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { void flushLibrary().catch(() => {}); });
}

function writeLibraryNow(): Promise<void> {
  const write = libraryWriteQueue.catch(() => undefined).then(async () => {
    if (!lastSaved) throw new Error('Library storage is not initialized.');
    const { tracks, playlists } = useLibraryStore.getState();
    const next = { tracks, playlists };
    await writeLibraryRecords(lastSaved, next);
    lastSaved = next;
    useLibraryStore.setState({ saveError: null });
  }).catch((err) => {
    console.warn('Failed to persist library to IndexedDB:', err);
    useLibraryStore.setState({ saveError: 'Không thể lưu thay đổi vào thư viện. Hãy thử lưu lại.' });
    throw err;
  });
  libraryWriteQueue = write;
  return write;
}

async function removeFromPlayback(trackIds: string[]): Promise<void> {
  if (trackIds.length === 0) return;

  const queue = useQueueStore.getState();
  const previousTrack = queue.currentTrack;
  const wasPlaying = usePlayerStore.getState().isPlaying;
  if (previousTrack?.source === 'podcast') {
    await usePodcastStore.getState().saveEpisodePosition(previousTrack.id, usePlayerStore.getState().currentTime);
  }

  const transition = queue.removeTracksById(trackIds);
  if (!transition.wasCurrent) return;

  if (transition.currentTrack) {
    await usePlayerStore.getState().playTrack(transition.currentTrack, wasPlaying);
  } else {
    usePlayerStore.getState().stopAndClear();
  }
}

function getImportPath(file: File | ScannedAudio): string {
  return 'native' in file ? file.path : (file as File & { path?: string }).path || file.webkitRelativePath;
}

function getSidecarMatchKey(file: File | ScannedAudio): string {
  const path = getImportPath(file) || file.name;
  return path.replace(/\\/g, '/').replace(/\.[^/.]+$/, '').trim().toLowerCase();
}

function getSidecarBaseName(file: File | ScannedAudio): string {
  return file.name.replace(/\.[^/.]+$/, '').trim().toLowerCase();
}

const normalizeText = (value?: string) => (value || '').trim().toLowerCase();
const titleArtistKey = (track: Pick<Track, 'title' | 'artist'>) =>
  `${normalizeText(track.title)}\u0000${normalizeText(track.artist)}`;

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/**
 * Lookup tables over local tracks for one import call, replacing the per-file
 * linear scans (O(files × library) with toLowerCase on every comparison).
 * Lists keep library order so "first match" behaves as before.
 */
export class ImportIndex {
  private byId = new Map<string, Track>();
  private byPath = new Map<string, Track[]>();
  private byTitleArtist = new Map<string, Track[]>();

  constructor(tracks: readonly Track[]) {
    for (const track of tracks) this.add(track);
  }

  add(track: Track): void {
    if (track.source !== 'local') return;
    this.byId.set(track.id, track);
    if (track.path) pushTo(this.byPath, track.path.toLowerCase(), track);
    pushTo(this.byTitleArtist, titleArtistKey(track), track);
  }

  replace(previous: Track, next: Track): void {
    // Use the record actually indexed (the caller may hold an older copy).
    const indexed = this.byId.get(previous.id) || previous;
    this.byId.delete(previous.id);
    const removeFrom = (map: Map<string, Track[]>, key: string | undefined) => {
      if (!key) return;
      const list = map.get(key);
      const at = list?.findIndex((track) => track.id === previous.id) ?? -1;
      if (!list || at < 0) return;
      list.splice(at, 1);
      if (!list.length) map.delete(key);
    };
    removeFrom(this.byPath, indexed.path?.toLowerCase());
    removeFrom(this.byTitleArtist, titleArtistKey(indexed));
    this.add(next);
  }

  localById(id: string): Track | undefined {
    return this.byId.get(id);
  }

  localByPath(filePath: string): Track[] {
    return this.byPath.get(filePath.toLowerCase()) || [];
  }

  /** Same rules as before: path match when both have a path; otherwise a strong title/artist/album/duration/size match. */
  findExisting(parsed: Track, pathOnly: boolean): Track | undefined {
    if (parsed.path) {
      const byPath = this.localByPath(parsed.path)[0];
      if (byPath) return byPath;
    }
    if (pathOnly || !parsed.size) return undefined;
    const album = normalizeText(parsed.album);
    return (this.byTitleArtist.get(titleArtistKey(parsed)) || []).find((track) =>
      !(parsed.path && track.path) &&
      normalizeText(track.album) === album &&
      track.duration > 0 && parsed.duration > 0 && Math.abs(track.duration - parsed.duration) <= 2 &&
      track.size === parsed.size
    );
  }
}

function mergeHealedTracks(currentTracks: Track[], healedTracks: Track[]): Track[] {
  const healedById = new Map(healedTracks.map((track) => [track.id, track]));
  return currentTracks.map((current) => {
    const repaired = healedById.get(current.id);
    if (!repaired || repaired.path !== current.path || repaired.scanFingerprint !== current.scanFingerprint) return current;

    return {
      ...current,
      size: current.size || repaired.size,
      sampleRate: current.sampleRate || repaired.sampleRate,
      bitsPerSample: current.bitsPerSample || repaired.bitsPerSample,
      channels: current.channels || repaired.channels,
      bitrate: current.bitrate || repaired.bitrate,
      format: current.format || repaired.format,
      codec: current.codec || repaired.codec,
      isLossless: current.isLossless ?? repaired.isLossless,
      isHiRes: current.isHiRes ?? repaired.isHiRes,
      album: current.album === 'Album chưa rõ' ? repaired.album : current.album,
      // Keep a cover the user set meanwhile; otherwise take the recovered one.
      ...(hasUsableCover(current)
        ? {}
        : { coverUrl: '', coverId: repaired.coverId || current.coverId }),
      coverMetadataChecked: current.coverMetadataChecked || repaired.coverMetadataChecked,
      metadataCheck: repaired.metadataCheck,
    };
  });
}

function hasUsableCover(track: Track): boolean {
  return Boolean((track.coverUrl && !track.coverUrl.startsWith('blob:')) || track.coverId);
}

/** Apply migrated covers only where the record still holds the same legacy data URL. */
function mergeMigratedCovers(
  currentTracks: Track[],
  converted: Array<{ id: string; from: string; coverId?: string }>,
): Track[] {
  const byId = new Map(converted.filter((item) => item.coverId).map((item) => [item.id, item]));
  if (!byId.size) return currentTracks;
  return currentTracks.map((track) => {
    const item = byId.get(track.id);
    return item && track.coverUrl === item.from ? { ...track, coverUrl: '', coverId: item.coverId } : track;
  });
}

/** Remove stored covers no library track or stats entry still references. */
/** Covers of removed tracks whose removal can still be undone. */
const undoableCovers = new Set<string>();
const UNDO_KEEP_MS = 30_000;

/** Put `id` back between the neighbours it had in `before`, when it is missing from `list`. */
function reinsertId(list: string[], id: string, before: string[]): string[] {
  if (list.includes(id)) return list;
  const previous = before.slice(0, before.indexOf(id)).reverse().find((other) => list.includes(other));
  const at = previous === undefined ? 0 : list.indexOf(previous) + 1;
  return [...list.slice(0, at), id, ...list.slice(at)];
}

function pruneUnusedCovers(): void {
  const referenced = new Set<string>();
  for (const track of useLibraryStore.getState().tracks) if (track.coverId) referenced.add(track.coverId);
  for (const stat of Object.values(useStatsStore.getState().trackMap)) if (stat.coverId) referenced.add(stat.coverId);
  for (const track of useQueueStore.getState().queue) if (track.coverId) referenced.add(track.coverId);
  for (const coverId of undoableCovers) referenced.add(coverId);
  void CoverStore.prune(referenced);
}

export const useLibraryStore = create<LibraryState>((setStore, getStore) => ({
  tracks: [],
  playlists: [],
  activePlaylistId: lastPlaylistId,
  // Always Home on launch unless the user chose to reopen the last tab (the last playlist is still remembered).
  activeTab: startupTab() as ActiveTab,
  browseTarget: null,
  searchQuery: '',
  searchScope: 'all',
  selectedGenre: null,
  isLoadingFiles: false,
  importProgress: null,
  importResult: null,
  saveError: null,

  initLibrary: () => libraryInitialization ??= (async () => {
    try {
      const snapshot = await loadLibraryRecords();
      lastSaved = snapshot;
      const { tracks: storedTracks, playlists: storedPlaylists } = snapshot;

      const { activePlaylistId, activeTab } = getStore();
      const missingPlaylist = activePlaylistId !== null && !smartPlaylistIds.has(activePlaylistId) && !isCustomSmartId(activePlaylistId)
        && !storedPlaylists.some((playlist) => playlist.id === activePlaylistId);
      if (missingPlaylist) saveLastPlaylist(null);
      setStore({
        tracks: storedTracks,
        playlists: storedPlaylists,
        saveError: null,
        ...(missingPlaylist && {
          activePlaylistId: null,
          activeTab: activeTab === 'playlists' ? 'home' : activeTab,
        }),
      });
      const migrationCandidates = storedTracks.filter((track) =>
        track.source !== 'subsonic' && track.coverUrl?.startsWith('data:'));

      // Repair only local tracks that need attention; process small batches off the UI thread.
      const healCandidates = storedTracks.filter((track) => MetadataService.needsEnrichment(track));

      if (migrationCandidates.length > 0 || healCandidates.length > 0) {
        void (async () => {
          // 1. Move embedded data URL covers out of the track records (one-time migration).
          if (migrationCandidates.length > 0) {
            const batchSize = 8;
            for (let offset = 0; offset < migrationCandidates.length; offset += batchSize) {
              const converted = await Promise.all(
                migrationCandidates.slice(offset, offset + batchSize).map(async (track) => ({
                  id: track.id,
                  from: track.coverUrl!,
                  coverId: await CoverStore.saveDataUrl(track.coverUrl),
                })),
              );
              setStore({ tracks: mergeMigratedCovers(getStore().tracks, converted) });
              const isLastBatch = offset + batchSize >= migrationCandidates.length;
              if (isLastBatch || (offset / batchSize) % 12 === 11) await persistLibrary();
            }
          }

          // 2. Fill in missing specs / covers. Repaired tracks reach the store (and the
          // views) at most every STORE_UPDATE_INTERVAL_MS, not after every batch of 4.
          const batchSize = 4;
          let healed: Track[] = [];
          let lastApplied = performance.now();
          for (let offset = 0; offset < healCandidates.length; offset += batchSize) {
            const batch = await Promise.all(
              healCandidates.slice(offset, offset + batchSize).map((track) => MetadataService.enrichTrack(track))
            );
            healed.push(...batch);
            const isLastBatch = offset + batchSize >= healCandidates.length;
            if (isLastBatch || performance.now() - lastApplied >= STORE_UPDATE_INTERVAL_MS) {
              setStore({ tracks: mergeHealedTracks(getStore().tracks, healed) });
              healed = [];
              lastApplied = performance.now();
              await persistLibrary();
            }
            await yieldToUi();
          }
        })().catch((err) => {
          console.warn('Background track healing error:', err);
        });
      }
    } catch (err) {
      console.warn('Failed to load library from IndexedDB:', err);
      setStore({ saveError: 'Không thể mở thư viện. Hãy thử lại.' });
      throw err;
    }
  })().catch((error) => { libraryInitialization = undefined; throw error; }),

  importFiles: (files, options, mode) => {
    const importTask = importQueue.then(async () => {
    await getStore().initLibrary();
    const audioFiles = files.filter((f) =>
      /\.(mp3|flac|wav|m4a|aac|ogg|oga|opus|wma|alac|aiff|aif|ape|mp4|webm)$/i.test(f.name)
    );
    const lrcFiles = files.filter((f): f is File => !('native' in f) && /\.(lrc|txt)$/i.test(f.name));

    if (audioFiles.length === 0) {
      if (options?.preErrors?.length) {
        setStore((state) => ({
          isLoadingFiles: false,
          importProgress: null,
          importResult: mergeImportResult(options, state.importResult, 0, 0, options.preErrors!.length, options.preErrors!),
        }));
      }
      return [];
    }

    const previousResult = options && options.batchIndex > 0
      ? importSessionResults.get(options.sessionId) || null
      : null;

    setStore({
      isLoadingFiles: true,
      importProgress: { current: options?.offset || 0, total: options?.totalFiles || audioFiles.length },
      importResult: options?.batchIndex === 0 ? null : previousResult,
    });

    const lrcMap = new Map<string, File[]>();
    for (const lrc of lrcFiles) {
      for (const key of new Set([getSidecarMatchKey(lrc), getSidecarBaseName(lrc)])) {
        lrcMap.set(key, [...(lrcMap.get(key) || []), lrc]);
      }
    }

    const newlyAdded: Track[] = [];
    let addedCount = 0;
    let updatedCount = 0;
    let failedCount = options?.preErrors?.length || 0;
    const importErrors: string[] = [...(options?.preErrors || [])].slice(0, 5);

    // Index the library once per call instead of scanning it for every file,
    // and apply results to the store in small batches instead of per file.
    const index = new ImportIndex(getStore().tracks);
    const pendingNew: Track[] = [];
    const pendingUpdates = new Map<string, Array<(current: Track) => Track>>();
    // Results reach the store by time rather than per few files, so a large scan re-renders
    // the library views about once every STORE_UPDATE_INTERVAL_MS instead of constantly.
    const FLUSH_MAX_PENDING = 200;
    let lastFlush = performance.now();
    let lastProgress = 0;
    const slice = createWorkSlicer();

    const flush = async () => {
      lastFlush = performance.now();
      if (!pendingNew.length && !pendingUpdates.size) return;
      const updates = new Map(pendingUpdates);
      pendingUpdates.clear();
      const applied: Track[] = [];
      // A later file in the same batch can update a track that is still pending.
      const additions = pendingNew.splice(0).map((track) => {
        const updaters = updates.get(track.id);
        if (!updaters) return track;
        updates.delete(track.id);
        updatedCount += updaters.length;
        return updaters.reduce((current, update) => update(current), track);
      });
      const nextTracks = updates.size
        ? getStore().tracks.map((track) => {
            const updaters = updates.get(track.id);
            if (!updaters) return track;
            updates.delete(track.id);
            // Merge against the live record so concurrent edits (favourite, tags) survive.
            const merged = updaters.reduce((current, update) => update(current), track);
            applied.push(merged);
            updatedCount += updaters.length;
            return merged;
          })
        : getStore().tracks;
      setStore({ tracks: additions.length ? [...nextTracks, ...additions] : nextTracks });
      addedCount += additions.length;
      newlyAdded.push(...applied, ...additions);
      for (const merged of applied) useQueueStore.getState().refreshTrack(merged);
      // Tracks removed while their file was being imported: drop the blob saved for them.
      await AudioStorage.deleteAudioBlobs(updates.keys());
    };

    try {
      for (let i = 0; i < audioFiles.length; i++) {
        const file = audioFiles[i];
        try {
          const parsed = await MetadataService.parseAudioFile(file);
          if (!file.size || ((mode?.refreshMetadata || mode?.replaceTrackId) && !parsed.duration && !parsed.sampleRate)) {
            throw new Error('Không đọc được dữ liệu âm thanh từ tệp.');
          }
          // Folder scans already write a copy to IndexedDB. Release the in-memory buffer after each batch.
          if (options) {
            parsed.scanFingerprint = options.scanFingerprints?.get(getImportPath(file));
          }
          parsed.metadataCheck = MetadataService.markChecked(parsed);
          // Keep the persistent copy, rather than retaining every File in the library store.
          parsed.fileHandle = undefined;

          const pathMatches = lrcMap.get(getSidecarMatchKey(file)) || [];
          const basenameMatches = (lrcMap.get(getSidecarBaseName(file)) || []).filter((lyric) =>
            !getImportPath(file) || !getImportPath(lyric)
          );
          const matchedLrcFile = pathMatches.length === 1
            ? pathMatches[0]
            : basenameMatches.length === 1
              ? basenameMatches[0]
              : undefined;
          if (matchedLrcFile) {
            try {
              parsed.localLrcText = await matchedLrcFile.text();
            } catch (e) {
              console.warn('Failed to read sidecar lrc file from import batch:', matchedLrcFile.name, e);
            }
          }

          // Automatic sidecar .lrc/.txt file detection next to audio file on local disk (Electron)
          if (!parsed.localLrcText && parsed.path && !options?.withoutSidecar?.has(parsed.path) && window.electronAPI?.readSidecarLyric) {
            try {
              const sidecar = await window.electronAPI.readSidecarLyric(parsed.path);
              if (sidecar?.content) parsed.localLrcText = sidecar.content;
            } catch (e) {
              console.warn('Failed to auto-read sidecar lyric from disk:', parsed.path, e);
            }
          }

          const existing = mode?.replaceTrackId
            ? index.localById(mode.replaceTrackId)
            : index.findExisting(parsed, Boolean(mode?.refreshMetadata));
          if (mode?.replaceTrackId && !existing) throw new Error('Bài hát đã được gỡ khỏi thư viện.');
          if (mode?.replaceTrackId && parsed.path &&
              index.localByPath(parsed.path).some((track) => track.id !== mode.replaceTrackId)) {
            throw new Error('Tệp đã thuộc về một bài hát khác trong thư viện.');
          }

          // Desktop files with a path are streamed from disk; only copy when needed or opted in.
          const offlineFile = !('native' in file) && AudioStorage.shouldStoreCopy(parsed.path) ? file : null;
          if (existing) {
            if (offlineFile) {
              const audioSaved = await AudioStorage.saveAudioBlob(existing.id, offlineFile, file.name);
              if (!audioSaved) throw new Error('Không thể lưu tệp nhạc vào IndexedDB (có thể đã hết dung lượng).');
            }
            const update = (currentExisting: Track): Track => mode?.refreshMetadata || mode?.replaceTrackId ? {
              ...parsed,
              id: currentExisting.id,
              dateAdded: currentExisting.dateAdded,
              isFavorite: currentExisting.isFavorite,
              favoritedAt: currentExisting.favoritedAt,
              rating: currentExisting.rating,
              localLrcText: parsed.localLrcText || currentExisting.localLrcText,
            } : {
              ...currentExisting,
              url: parsed.url,
              path: parsed.path || currentExisting.path,
              fileName: parsed.fileName || currentExisting.fileName,
              fileHandle: parsed.fileHandle,
              scanFingerprint: parsed.scanFingerprint,
              metadataCheck: parsed.metadataCheck,
              coverMetadataChecked: true,
              size: parsed.size || currentExisting.size,
              sampleRate: parsed.sampleRate || currentExisting.sampleRate,
              bitsPerSample: parsed.bitsPerSample || currentExisting.bitsPerSample,
              channels: parsed.channels || currentExisting.channels,
              format: parsed.format || currentExisting.format,
              codec: parsed.codec || currentExisting.codec,
              bitrate: parsed.bitrate || currentExisting.bitrate,
              album: parsed.album !== 'Album chưa rõ' ? parsed.album : currentExisting.album,
              // Art embedded in the file wins (as before); otherwise keep the existing cover.
              ...(parsed.coverId
                ? { coverUrl: '', coverId: parsed.coverId }
                : {
                    coverUrl: currentExisting.coverUrl?.startsWith('blob:') ? '' : currentExisting.coverUrl,
                    coverId: currentExisting.coverId,
                  }),
              localLrcText: parsed.localLrcText || currentExisting.localLrcText,
            };
            pendingUpdates.set(existing.id, [...(pendingUpdates.get(existing.id) || []), update]);
            // Later files in this import must match against the updated record.
            index.replace(existing, update(existing));
          } else {
            if (offlineFile) {
              const audioSaved = await AudioStorage.saveAudioBlob(parsed.id, offlineFile, file.name);
              if (!audioSaved) throw new Error('Không thể lưu tệp nhạc vào IndexedDB (có thể đã hết dung lượng).');
            }
            pendingNew.push(parsed);
            index.add(parsed);
          }
        } catch (err) {
          console.warn('Error parsing file:', file.name, err);
          failedCount += 1;
          const reason = err instanceof Error ? err.message : 'Lỗi không xác định';
          if (importErrors.length < 5) importErrors.push(`${file.name}: ${reason}`);
        }
        const now = performance.now();
        if (pendingNew.length + pendingUpdates.size >= FLUSH_MAX_PENDING || now - lastFlush >= STORE_UPDATE_INTERVAL_MS) {
          await flush();
        }
        if (i + 1 === audioFiles.length || now - lastProgress >= PROGRESS_INTERVAL_MS) {
          lastProgress = now;
          setStore({ importProgress: { current: (options?.offset || 0) + i + 1, total: options?.totalFiles || audioFiles.length } });
        }
        await slice();
      }
    } finally {
      await flush();
      setStore({
        isLoadingFiles: false,
        importProgress: null,
        importResult: mergeImportResult(options, previousResult, addedCount, updatedCount, failedCount, importErrors),
      });
      // Batches of a folder scan already group many files: waiting for the coalescing timer would only add idle time.
      if (addedCount || updatedCount) await (options ? flushLibrary() : persistLibrary());
    }

    return newlyAdded;
    });
    importQueue = importTask.then(() => undefined, () => undefined);
    return importTask;
  },

  clearImportResult: () => setStore({ importResult: null }),

  updateTrackMetadata: async (trackId: string, updates: Partial<Track>) => {
    const { tracks } = getStore();
    const updated = tracks.map((t) => (t.id === trackId ? { ...t, ...updates } : t));
    setStore({ tracks: updated });
    await persistLibrary();
    if ('coverId' in updates || 'coverUrl' in updates) pruneUnusedCovers();
  },

  /**
   * Store the result of a background metadata enrichment. Only fields the
   * enrichment changed are written, and only where the live record still holds
   * the value the enrichment started from, so edits made meanwhile (favourite,
   * tags, cover) are never overwritten by an older snapshot.
   */
  applyEnrichment: async (trackId: string, original: Track, enriched: Track) => {
    let changed = false;
    const tracks = getStore().tracks.map((live) => {
      if (live.id !== trackId || live.path !== original.path || live.scanFingerprint !== original.scanFingerprint) return live;
      const next: Track = { ...live };
      for (const key of Object.keys(enriched) as Array<keyof Track>) {
        if (Object.is(enriched[key], original[key])) continue;
        if (!Object.is(live[key], original[key])) continue;
        (next as unknown as Record<string, unknown>)[key] = enriched[key];
        changed = true;
      }
      return changed ? next : live;
    });
    if (!changed) return;
    setStore({ tracks });
    await persistLibrary();
  },

  attachLrcToTrack: async (trackId: string, lrcContent: string) => {
    const { tracks } = getStore();
    const updated = tracks.map((t) =>
      t.id === trackId ? { ...t, localLrcText: lrcContent } : t
    );
    setStore({ tracks: updated });
    await persistLibrary();
  },

  toggleFavorite: async (trackId: string) => {
    const { tracks } = getStore();
    const updated = tracks.map((t) =>
      t.id === trackId
        ? { ...t, isFavorite: !t.isFavorite, favoritedAt: t.isFavorite ? undefined : Date.now() }
        : t
    );
    setStore({ tracks: updated });
    await persistLibrary();
  },

  setRating: async (trackId, rating) => {
    const value = Math.max(0, Math.min(5, Math.round(rating)));
    const updated = getStore().tracks.map((t) => {
      if (t.id !== trackId) return t;
      if (value === 0 || t.rating === value) {
        const { rating: _removed, ...rest } = t;
        return rest as Track;
      }
      return { ...t, rating: value };
    });
    setStore({ tracks: updated });
    await persistLibrary();
  },

  updateTracksMetadata: async (trackIds, updates) => {
    const ids = new Set(trackIds);
    const clean: Partial<Track> = {};
    for (const key of ['artist', 'album', 'genre'] as const) {
      const value = updates[key];
      if (typeof value === 'string' && value.trim()) clean[key] = value.trim();
    }
    if (typeof updates.year === 'number' && Number.isFinite(updates.year) && updates.year > 0) clean.year = Math.round(updates.year);
    if (ids.size === 0 || Object.keys(clean).length === 0) return;
    setStore({ tracks: getStore().tracks.map((t) => (ids.has(t.id) && t.source === 'local' ? { ...t, ...clean } : t)) });
    await persistLibrary();
  },

  restoreFromBackup: async (backup) => {
    await getStore().initLibrary();
    const { tracks, playlists } = getStore();
    const result = applyBackup(tracks, playlists, backup);
    setStore({ tracks: result.tracks, playlists: result.playlists });
    await persistLibrary();
    return result;
  },

  createPlaylist: async (name: string, description?: string) => {
    await getStore().initLibrary();
    const newPlaylist: Playlist = {
      id: `pl_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      name: name.trim() || 'Playlist mới',
      description,
      trackIds: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    const { playlists } = getStore();
    const updated = [...playlists, newPlaylist];
    setStore({ playlists: updated });
    await persistLibrary();
    return newPlaylist;
  },

  createPlaylistWithTracks: async (name: string, trackIds: string[]) => {
    const playlist = await getStore().createPlaylist(name);
    const known = new Set(getStore().tracks.map((track) => track.id));
    const ids = [...new Set(trackIds)].filter((id) => known.has(id));
    const filled = { ...playlist, trackIds: ids, updatedAt: Date.now() };
    setStore({ playlists: getStore().playlists.map((p) => (p.id === playlist.id ? filled : p)) });
    await persistLibrary();
    return filled;
  },

  deletePlaylist: async (playlistId: string) => {
    const { playlists, activePlaylistId } = getStore();
    const updated = playlists.filter((p) => p.id !== playlistId);
    if (activePlaylistId === playlistId) saveLastPlaylist(null);
    setStore({
      playlists: updated,
      activePlaylistId: activePlaylistId === playlistId ? null : activePlaylistId,
    });
    await persistLibrary();
  },

  addTrackToPlaylist: async (playlistId: string, trackId: string) => {
    const { playlists } = getStore();
    const updated = playlists.map((p) => {
      if (p.id === playlistId && !p.trackIds.includes(trackId)) {
        return {
          ...p,
          trackIds: [...p.trackIds, trackId],
          updatedAt: Date.now(),
        };
      }
      return p;
    });
    setStore({ playlists: updated });
    await persistLibrary();
  },

  removeTrackFromPlaylist: async (playlistId: string, trackId: string) => {
    const { playlists } = getStore();
    const updated = playlists.map((p) => {
      if (p.id === playlistId) {
        return {
          ...p,
          trackIds: p.trackIds.filter((id) => id !== trackId),
          updatedAt: Date.now(),
        };
      }
      return p;
    });
    setStore({ playlists: updated });
    await persistLibrary();
  },

  setActiveTab: (tab: ActiveTab) => {
    if (tab === 'playlists' && !getStore().activePlaylistId) {
      getStore().openPlaylist(SMART_PLAYLIST_IDS.topPlayed);
      return;
    }
    saveLastTab(tab);
    setStore({ activeTab: tab, browseTarget: null });
  },

  openPlaylist: (playlistId: string) => {
    if (!smartPlaylistIds.has(playlistId) && !isCustomSmartId(playlistId) && !getStore().playlists.some((playlist) => playlist.id === playlistId)) return;
    saveLastPlaylist(playlistId);
    saveLastTab('playlists');
    setStore({ activeTab: 'playlists', activePlaylistId: playlistId, browseTarget: null });
  },

  openAlbum: (album) => setStore({
    activeTab: 'albums',
    browseTarget: { type: 'album', album: displayAlbum(album) },
  }),

  openArtist: (artist: string) => setStore({
    activeTab: 'artists',
    browseTarget: { type: 'artist', artist: displayArtist(artist) },
  }),

  closeBrowse: () => setStore({ browseTarget: null }),

  setSearchQuery: (query: string) => setStore({ searchQuery: query }),

  setSearchScope: (scope: SearchScope) => setStore({ searchScope: scope }),

  setSelectedGenre: (genre: string | null) => setStore({ selectedGenre: genre }),

  removeTrack: (trackId) => getStore().removeTracks([trackId]),

  removeTrackWithUndo: async (trackId) => {
    const { tracks, playlists } = getStore();
    const index = tracks.findIndex((track) => track.id === trackId);
    if (index === -1) return async () => {};
    const removed = tracks[index];
    const before = playlists.filter((playlist) => playlist.trackIds.includes(trackId))
      .map((playlist) => [playlist.id, playlist.trackIds] as const);
    // The Blob stays readable after its record is deleted, as long as it is referenced here.
    const blob = await AudioStorage.getAudioBlob(trackId);
    const { coverId } = removed;
    if (coverId) {
      undoableCovers.add(coverId);
      window.setTimeout(() => { undoableCovers.delete(coverId); pruneUnusedCovers(); }, UNDO_KEEP_MS);
    }
    await getStore().removeTracks([trackId]);
    return async () => {
      const now = getStore();
      if (now.tracks.some((track) => track.id === trackId)) return;
      const previousIds = new Map(before);
      setStore({
        tracks: [...now.tracks.slice(0, index), removed, ...now.tracks.slice(index)],
        playlists: now.playlists.map((playlist) => {
          const ids = previousIds.get(playlist.id);
          return ids ? { ...playlist, trackIds: reinsertId(playlist.trackIds, trackId, ids) } : playlist;
        }),
      });
      if (blob) await AudioStorage.saveAudioBlob(trackId, blob, removed.path || removed.fileName);
      await persistLibrary();
    };
  },

  deletePlaylistWithUndo: async (playlistId) => {
    const { playlists } = getStore();
    const index = playlists.findIndex((playlist) => playlist.id === playlistId);
    if (index === -1) return async () => {};
    const removed = playlists[index];
    await getStore().deletePlaylist(playlistId);
    return async () => {
      const now = getStore().playlists;
      if (now.some((playlist) => playlist.id === playlistId)) return;
      setStore({ playlists: [...now.slice(0, index), removed, ...now.slice(index)] });
      await persistLibrary();
    };
  },

  removeTracks: async (trackIds) => {
    const ids = new Set(trackIds);
    if (!ids.size) return;
    const { tracks, playlists } = getStore();
    const updatedTracks = tracks.filter((t) => !ids.has(t.id));

    // Also remove track from all playlists
    const updatedPlaylists = playlists.map((p) => ({
      ...p,
      trackIds: p.trackIds.filter((id) => !ids.has(id)),
    }));

    setStore({ tracks: updatedTracks, playlists: updatedPlaylists });
    await removeFromPlayback(trackIds);
    await persistLibrary();
    await AudioStorage.deleteAudioBlobs(ids);
    pruneUnusedCovers();
  },

  removeAlbum: (albumName) => {
    const key = albumKey(albumName);
    const trackIds = getStore().tracks.filter((track) => albumKey(track.album) === key).map((track) => track.id);
    return getStore().removeTracks(trackIds);
  },

  removeArtist: (artistName) => {
    const key = artistKey(artistName);
    const trackIds = getStore().tracks.filter((track) => artistKey(track.artist) === key).map((track) => track.id);
    return getStore().removeTracks(trackIds);
  },

  clearLibrary: async () => {
    const { tracks, playlists } = getStore();
    const updatedPlaylists = playlists.map((playlist) => ({ ...playlist, trackIds: [] }));
    const trackIds = tracks.map((track) => track.id);
    setStore({ tracks: [], playlists: updatedPlaylists });
    await removeFromPlayback(trackIds);
    await persistLibrary();
    await AudioStorage.deleteAudioBlobs(trackIds);
    pruneUnusedCovers();
  },

  mergeRemoteTracks: async (remoteTracks: Track[], options?: { prune?: boolean; signal?: AbortSignal }) => {
    await getStore().initLibrary();
    options?.signal?.throwIfAborted();
    const { tracks, playlists } = getStore();
    const trackMap = new Map<string, Track>();

    // Index existing tracks
    for (const t of tracks) {
      trackMap.set(t.id, t);
    }

    let added = 0;
    let updated = 0;
    const seen = new Set<string>();

    for (const remote of remoteTracks) {
      seen.add(remote.id);
      const existing = trackMap.get(remote.id);
      if (!existing) {
        trackMap.set(remote.id, remote);
        added++;
        continue;
      }
      const merged: Track = {
        ...existing,
        ...remote,
        isFavorite: existing.isFavorite ?? remote.isFavorite,
        favoritedAt: existing.favoritedAt ?? remote.favoritedAt,
        localLrcText: existing.localLrcText || remote.localLrcText,
      };
      // Keep the same object when nothing changed so unchanged rows are not rewritten to IndexedDB.
      const keys = new Set([...Object.keys(existing), ...Object.keys(merged)]) as Set<keyof Track>;
      let changed = false;
      for (const key of keys) {
        if (existing[key] !== merged[key]) { changed = true; break; }
      }
      if (changed) {
        trackMap.set(remote.id, merged);
        updated++;
      }
    }

    const removedIds: string[] = [];
    if (options?.prune) {
      for (const [id, track] of trackMap) {
        if (track.source === 'subsonic' && !seen.has(id)) removedIds.push(id);
      }
      for (const id of removedIds) trackMap.delete(id);
    }

    if (!added && !updated && !removedIds.length) {
      return { added, updated, removed: 0, total: tracks.length };
    }

    const newTracksList = Array.from(trackMap.values());
    if (removedIds.length) {
      const gone = new Set(removedIds);
      setStore({
        tracks: newTracksList,
        playlists: playlists.map((p) => ({ ...p, trackIds: p.trackIds.filter((id) => !gone.has(id)) })),
      });
      await removeFromPlayback(removedIds);
    } else {
      setStore({ tracks: newTracksList });
    }

    await persistLibrary();

    return { added, updated, removed: removedIds.length, total: newTracksList.length };
  },

  removeTracksBySource: async (source: 'subsonic') => {
    const { tracks, playlists } = getStore();
    const removedIds = new Set<string>();

    const updatedTracks = tracks.filter((t) => {
      if (t.source === source) {
        removedIds.add(t.id);
        return false;
      }
      return true;
    });

    const updatedPlaylists = playlists.map((p) => ({
      ...p,
      trackIds: p.trackIds.filter((id) => !removedIds.has(id)),
    }));

    setStore({ tracks: updatedTracks, playlists: updatedPlaylists });
    await removeFromPlayback([...removedIds]);
    await persistLibrary();
  },
}));
