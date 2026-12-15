import { create } from 'zustand';
import { del, delMany, get, getMany, setMany } from 'idb-keyval';
import type { Track } from '../types';
import { CoverStore } from '../services/coverStore';
import { HISTORY_LIMIT, mergeStats, type PlayEvent, type StatsSnapshot } from '../services/statsAnalytics';

export interface TrackPlayStat {
  id: string;
  title: string;
  artist: string;
  album?: string;
  coverUrl?: string; // remote URL only; embedded art is referenced by coverId
  coverId?: string;
  count: number;
  lastPlayed: number;
}

export interface ArtistStat {
  name: string;
  count: number;
}

interface StatsState {
  totalPlays: number;
  totalSeconds: number;
  trackMap: Record<string, TrackPlayStat>;
  artistMap: Record<string, number>;
  /** Nhật ký từng lượt nghe (phục vụ thống kê theo giờ, ngày, thể loại...). */
  history: PlayEvent[];

  initStats: () => Promise<void>;
  recordTrackPlay: (track: Track, listenedSeconds: number) => Promise<void>;
  addListenTime: (seconds: number, trackId?: string) => void;
  importStats: (incoming: StatsSnapshot<TrackPlayStat>, mode: 'merge' | 'replace') => Promise<void>;
  getTopTracks: (limit?: number) => TrackPlayStat[];
  getTopArtists: (limit?: number) => ArtistStat[];
  clearStats: () => Promise<void>;
}

/** Single-key format used before the split below; read once and migrated. */
const LEGACY_STATS_KEY = 'vt_music_listening_stats';
// Stats are stored in parts so a save writes only what changed: the totals, the per-track map
// (only when a play is recorded), and the history in fixed chunks of absolute play numbers
// (usually just the last chunk). Listening time used to rewrite up to 30,000 events every ~6 s.
const SUMMARY_KEY = 'vt_music_stats_summary';
const TRACKS_KEY = 'vt_music_stats_tracks';
export const STATS_HISTORY_CHUNK = 1000;
const historyChunkKey = (chunk: number) => `vt_music_stats_history_${chunk}`;

interface StatsSummaryRecord {
  v: 2;
  totalPlays: number;
  totalSeconds: number;
  artistMap: Record<string, number>;
  /** Absolute number of the first event in `history` (older events were trimmed). */
  historyBase: number;
  historyLength: number;
}

/** A recorded play is saved soon; extra listening time on the same play can wait. */
const PLAY_PERSIST_DELAY_MS = 1000;
export const LISTEN_PERSIST_DELAY_MS = 30_000;
let statsPersist: { timer: number; due: number; promise: Promise<void>; resolve: () => void } | null = null;
let statsWriteQueue: Promise<void> = Promise.resolve();
// Absolute number of state.history[0]; grows as the oldest events are trimmed.
let historyBase = 0;
// What storage holds now, compared by reference to find the parts that changed.
let lastSaved: { historyBase: number; history: PlayEvent[]; trackMap: Record<string, TrackPlayStat> } | null = null;
// Writes wait for the saved stats to load, so an early save cannot replace them.
let statsLoaded = false;

function chunkRange(chunk: number, base: number, length: number): [number, number] {
  return [Math.max(chunk * STATS_HISTORY_CHUNK, base), Math.min((chunk + 1) * STATS_HISTORY_CHUNK, base + length)];
}

function chunksOf(base: number, length: number): number[] {
  if (length <= 0) return [];
  const first = Math.floor(base / STATS_HISTORY_CHUNK);
  const last = Math.floor((base + length - 1) / STATS_HISTORY_CHUNK);
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

async function writeStatsNow(): Promise<void> {
  if (!statsLoaded) return;
  const { totalPlays, totalSeconds, trackMap, artistMap, history } = useStatsStore.getState();
  const base = historyBase;
  const saved = lastSaved;
  const entries: [IDBValidKey, unknown][] = [];
  if (!saved || saved.trackMap !== trackMap) entries.push([TRACKS_KEY, trackMap]);
  const live = chunksOf(base, history.length);
  for (const chunk of live) {
    const [lo, hi] = chunkRange(chunk, base, history.length);
    let changed = !saved;
    if (saved) {
      const [savedLo, savedHi] = chunkRange(chunk, saved.historyBase, saved.history.length);
      changed = lo !== savedLo || hi !== savedHi;
      for (let at = lo; !changed && at < hi; at++) {
        changed = history[at - base] !== saved.history[at - saved.historyBase];
      }
    }
    if (changed) entries.push([historyChunkKey(chunk), history.slice(lo - base, hi - base)]);
  }
  const summary: StatsSummaryRecord = {
    v: 2, totalPlays, totalSeconds, artistMap, historyBase: base, historyLength: history.length,
  };
  entries.push([SUMMARY_KEY, summary]);
  // One transaction: the summary never points at chunks that were not written.
  await setMany(entries);
  if (saved) {
    const kept = new Set(live);
    const stale = chunksOf(saved.historyBase, saved.history.length).filter((chunk) => !kept.has(chunk));
    if (stale.length) await delMany(stale.map(historyChunkKey)).catch(() => {});
  }
  lastSaved = { historyBase: base, history, trackMap };
}

function queueStatsWrite(): Promise<void> {
  const write = statsWriteQueue.then(writeStatsNow).catch((e) => console.warn('Failed to persist stats:', e));
  statsWriteQueue = write;
  return write;
}

function scheduleStatsPersist(delayMs = PLAY_PERSIST_DELAY_MS): Promise<void> {
  const due = Date.now() + delayMs;
  if (statsPersist) {
    if (statsPersist.due <= due) return statsPersist.promise;
    window.clearTimeout(statsPersist.timer);
    statsPersist.due = due;
    statsPersist.timer = window.setTimeout(() => { void flushStats(); }, delayMs);
    return statsPersist.promise;
  }
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  const timer = window.setTimeout(() => { void flushStats(); }, delayMs);
  statsPersist = { timer, due, promise, resolve };
  return promise;
}

export async function flushStats(): Promise<void> {
  const pending = statsPersist;
  if (!pending) return statsWriteQueue;
  statsPersist = null;
  window.clearTimeout(pending.timer);
  await queueStatsWrite();
  pending.resolve();
}

function cancelPendingStatsPersist(): void {
  const pending = statsPersist;
  if (!pending) return;
  statsPersist = null;
  window.clearTimeout(pending.timer);
  pending.resolve();
}

async function loadSavedStats(): Promise<{
  totalPlays?: number;
  totalSeconds?: number;
  trackMap?: Record<string, TrackPlayStat>;
  artistMap?: Record<string, number>;
  history?: PlayEvent[];
  historyBase?: number;
  legacy: boolean;
} | undefined> {
  const summary = await get<StatsSummaryRecord>(SUMMARY_KEY);
  if (summary?.v === 2) {
    const base = Number.isSafeInteger(summary.historyBase) && summary.historyBase >= 0 ? summary.historyBase : 0;
    const length = Number.isSafeInteger(summary.historyLength) && summary.historyLength > 0 ? summary.historyLength : 0;
    const chunks = chunksOf(base, length);
    const [trackMap, ...parts] = await getMany([TRACKS_KEY, ...chunks.map(historyChunkKey)]);
    const history = parts.flatMap((part) => (Array.isArray(part) ? part as PlayEvent[] : []));
    return { ...summary, trackMap: trackMap as Record<string, TrackPlayStat> | undefined, history, historyBase: base, legacy: false };
  }
  const legacy = await get<{
    totalPlays?: number;
    totalSeconds?: number;
    trackMap?: Record<string, TrackPlayStat>;
    artistMap?: Record<string, number>;
    history?: PlayEvent[];
  }>(LEGACY_STATS_KEY);
  return legacy ? { ...legacy, legacy: true } : undefined;
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { void flushStats(); });
}

export const useStatsStore = create<StatsState>((setStore, getStore) => ({
  totalPlays: 0,
  totalSeconds: 0,
  trackMap: {},
  artistMap: {},
  history: [],

  initStats: async () => {
    if (statsLoaded) return;
    try {
      const saved = await loadSavedStats();

      if (!saved) {
        statsLoaded = true;
        lastSaved = { historyBase: 0, history: [], trackMap: {} };
        // Plays recorded while the (empty) stats were loading.
        if (getStore().history.length || getStore().totalSeconds) await queueStatsWrite();
      } else {
        const storedTrackMap = saved.trackMap || {};
        let trackMap = storedTrackMap;
        for (const [id, stat] of Object.entries(storedTrackMap)) {
          if (stat.coverUrl && /\/rest\/getCoverArt\.view\?/i.test(stat.coverUrl)) {
            if (trackMap === storedTrackMap) trackMap = { ...storedTrackMap };
            trackMap[id] = { ...stat, coverUrl: '' };
          }
        }
        const history = Array.isArray(saved.history) ? saved.history : [];
        historyBase = saved.historyBase ?? 0;
        setStore({
          totalPlays: saved.totalPlays || 0,
          totalSeconds: saved.totalSeconds || 0,
          trackMap,
          artistMap: saved.artistMap || {},
          history,
        });
        statsLoaded = true;
        if (saved.legacy) {
          // Move the single-key format to the split one, then drop the old copy.
          lastSaved = null;
          await queueStatsWrite();
          if (lastSaved) await del(LEGACY_STATS_KEY).catch(() => {});
        } else {
          lastSaved = { historyBase, history, trackMap: storedTrackMap };
          if (trackMap !== storedTrackMap) await queueStatsWrite();
        }

        // Migrate embedded data URL covers to CoverStore in the background.
        const legacy = Object.values(trackMap).filter((stat) => /^(data|blob):/i.test(stat.coverUrl || ''));
        if (legacy.length) {
          void (async () => {
            const converted = new Map<string, string | undefined>();
            for (const stat of legacy) {
              converted.set(stat.id, stat.coverUrl?.startsWith('data:')
                ? await CoverStore.saveDataUrl(stat.coverUrl)
                : undefined);
            }
            const state = getStore();
            const nextMap = { ...state.trackMap };
            for (const [id, coverId] of converted) {
              const stat = nextMap[id];
              if (stat && /^(data|blob):/i.test(stat.coverUrl || '')) {
                nextMap[id] = { ...stat, coverUrl: '', coverId: coverId || stat.coverId };
              }
            }
            setStore({ trackMap: nextMap });
            await scheduleStatsPersist();
          })().catch((err) => console.warn('Stats cover migration failed:', err));
        }
      }
    } catch (e) {
      console.warn('Failed to load listening stats:', e);
    }
  },

  recordTrackPlay: async (track: Track, listenedSeconds: number) => {
    // Ignore short skips. The player already waits for min(30 s, half the track); a track shorter
    // than 20 s must still be able to count, so the floor here is half its length at most.
    const minimum = Math.min(10, track?.duration > 0 ? track.duration / 2 : 10);
    if (!track || !(listenedSeconds >= minimum)) return;

    const state = getStore();
    const newTrackMap = { ...state.trackMap };
    const newArtistMap = { ...state.artistMap };

    // Never copy image data into stats: keep remote URLs, reference stored art by id.
    const isSubsonic = track.source === 'subsonic';
    const safeCoverUrl = !isSubsonic && /^https?:/i.test(track.coverUrl || '') ? track.coverUrl : '';
    const safeCoverId = isSubsonic || safeCoverUrl ? undefined : track.coverId;
    const currentStat = newTrackMap[track.id] || {
      id: track.id,
      title: track.title,
      artist: track.artist,
      album: track.album,
      count: 0,
      lastPlayed: Date.now(),
    };

    newTrackMap[track.id] = {
      ...currentStat,
      title: track.title,
      artist: track.artist,
      album: track.album,
      coverUrl: safeCoverUrl || (safeCoverId ? '' : currentStat.coverUrl),
      coverId: safeCoverId || (safeCoverUrl ? undefined : currentStat.coverId),
      count: currentStat.count + 1,
      lastPlayed: Date.now(),
    };

    const artistName = track.artist || 'Nghệ sĩ chưa rõ';
    newArtistMap[artistName] = (newArtistMap[artistName] || 0) + 1;

    const newTotalPlays = state.totalPlays + 1;
    const newTotalSeconds = state.totalSeconds + listenedSeconds;

    const event: PlayEvent = {
      t: Date.now(),
      id: track.id,
      title: track.title,
      artist: track.artist,
      album: track.album || undefined,
      genre: track.genre || undefined,
      sec: listenedSeconds,
    };
    const dropped = Math.max(0, state.history.length - HISTORY_LIMIT + 1);
    const history = dropped > 0
      ? [...state.history.slice(dropped), event]
      : [...state.history, event];
    historyBase += dropped;

    setStore({
      totalPlays: newTotalPlays,
      totalSeconds: newTotalSeconds,
      trackMap: newTrackMap,
      artistMap: newArtistMap,
      history,
    });

    await scheduleStatsPersist();
  },

  addListenTime: (seconds, trackId) => {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    setStore((state) => {
      let history = state.history;
      // Cộng phần nghe thêm vào lượt gần nhất của bài đó.
      const last = history[history.length - 1];
      if (trackId && last && last.id === trackId) {
        history = [...history.slice(0, -1), { ...last, sec: last.sec + seconds }];
      }
      return { totalSeconds: state.totalSeconds + seconds, history };
    });
    // Saved with the next play, on quit/pagehide (flushStats), or after this delay at the latest.
    void scheduleStatsPersist(LISTEN_PERSIST_DELAY_MS);
  },

  importStats: async (incoming, mode) => {
    const state = getStore();
    const next = mode === 'replace'
      ? incoming
      : mergeStats<TrackPlayStat>(
        { totalPlays: state.totalPlays, totalSeconds: state.totalSeconds, trackMap: state.trackMap, artistMap: state.artistMap, history: state.history },
        incoming,
      );
    setStore({
      totalPlays: next.totalPlays,
      totalSeconds: next.totalSeconds,
      trackMap: next.trackMap,
      artistMap: next.artistMap,
      history: next.history,
    });
    void scheduleStatsPersist();
    await flushStats();
  },

  getTopTracks: (limit = 10) => {
    const list = Object.values(getStore().trackMap);
    return list.sort((a, b) => b.count - a.count).slice(0, limit);
  },

  getTopArtists: (limit = 10) => {
    const map = getStore().artistMap;
    const list: ArtistStat[] = Object.entries(map).map(([name, count]) => ({ name, count }));
    return list.sort((a, b) => b.count - a.count).slice(0, limit);
  },

  clearStats: async () => {
    cancelPendingStatsPersist();
    setStore({
      totalPlays: 0,
      totalSeconds: 0,
      trackMap: {},
      artistMap: {},
      history: [],
    });
    historyBase = 0;
    await queueStatsWrite();
  },
}));
