// Loudness of library tracks for volume levelling: ReplayGain tags when the file has them,
// otherwise an EBU R128 measurement of the decoded audio. Results are cached in IndexedDB,
// keyed by track id and dropped when the file changes. Nothing leaves this computer.

import { createStore, entries, set } from 'idb-keyval';
import type { Track } from '../types';
import { AudioStorage } from './audioStorage';
import { parseAudioMetadata, type ReplayGainTags } from './metadataParser';
import { combinedLoudness, normalizationGainDb } from './loudness/ebur128';
import { MeterWorkerLost, measureLoudness } from './loudness/meterClient';
import { runAudioAnalysis } from './audioAnalysisQueue';

export type LoudnessMode = 'track' | 'album';

export interface LoudnessEntry {
  stamp: string;
  source: 'tags' | 'measured' | 'failed';
  lufs: number | null;
  peak: number;
  blocks: number;
  tagTrackGain?: number;
  tagTrackPeak?: number;
  tagAlbumGain?: number;
  tagAlbumPeak?: number;
  at: number;
}

export interface LoudnessGain {
  gainDb: number;
  source: 'tags' | 'measured' | 'album-tags' | 'album-measured';
  lufs: number | null;
}

const store = createStore('vt-loudness', 'entries');
const cache = new Map<string, LoudnessEntry>();
let loading: Promise<void> | null = null;

// Decoding holds the whole file as PCM, so very large or long files are left out.
const MAX_DECODE_BYTES = 200 * 1024 * 1024;
const MAX_DECODE_SECONDS = 60 * 60;
// decodeAudioData keeps every source channel as Float32 at the context's rate: a 60-minute stereo
// file is ~690 MB even at 24 kHz. The rate is lowered with length, and longer files are skipped.
export const MAX_DECODE_PCM_BYTES = 256 * 1024 * 1024;
const DECODE_RATES = [48000, 24000, 16000];
// Lowest common bitrate (128 kbps); estimates the length of a file whose duration is unknown.
const MIN_BYTES_PER_SECOND = 16_000;

/**
 * Highest decode rate whose PCM (all channels, Float32) fits the memory budget, or null when even
 * the lowest does not. The meter's K-weighting filters are designed for whatever rate it gets.
 */
export function loudnessDecodeRate(durationSeconds: number, channels: number | undefined, fileBytes: number): number | null {
  const seconds = Number.isFinite(durationSeconds) && durationSeconds > 0
    ? durationSeconds
    : Math.max(0, fileBytes) / MIN_BYTES_PER_SECOND;
  if (seconds > MAX_DECODE_SECONDS) return null;
  const count = Number.isInteger(channels) && channels! > 0 ? channels! : 2;
  return DECODE_RATES.find((rate) => seconds * rate * count * Float32Array.BYTES_PER_ELEMENT <= MAX_DECODE_PCM_BYTES) ?? null;
}
// A typical modern master; used until a track has been measured.
const TYPICAL_LUFS = -9;

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

function stampOf(track: Track): string {
  return [track.scanFingerprint ?? '', track.size ?? '', Math.round(track.duration || 0)].join('|');
}

const normalize = (value: string | undefined) => (value ?? '').trim().toLocaleLowerCase();
const albumKey = (track: Track) => normalize(track.album) ? `${normalize(track.album)}\u0000${normalize(track.artist)}` : '';

// Measurable tracks per album, built once per library array (the store replaces it on change).
const albumIndexes = new WeakMap<readonly Track[], Map<string, Track[]>>();

function albumTracks(library: readonly Track[], key: string): Track[] {
  let index = albumIndexes.get(library);
  if (!index) {
    index = new Map();
    for (const item of library) {
      if (!LoudnessService.canAnalyze(item)) continue;
      const itemKey = albumKey(item);
      if (!itemKey) continue;
      const list = index.get(itemKey);
      if (list) list.push(item);
      else index.set(itemKey, [item]);
    }
    albumIndexes.set(library, index);
  }
  return index.get(key) ?? [];
}

async function measure(blob: Blob, rate: number): Promise<{ lufs: number | null; peak: number; blocks: number }> {
  const context = new OfflineAudioContext(1, 1, rate);
  const buffer = await context.decodeAudioData(await blob.arrayBuffer());
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  // Metered in a worker; the samples are transferred there, not copied.
  const result = await measureLoudness(buffer.sampleRate, channels);
  return { lufs: result.integratedLufs, peak: result.samplePeak, blocks: result.gatedBlocks };
}

async function readTags(blob: Blob): Promise<ReplayGainTags | null> {
  try {
    const { common } = await parseAudioMetadata(blob, { skipCovers: true });
    const trackGain = common.replaygain_track_gain?.dB;
    if (trackGain === undefined || !Number.isFinite(trackGain)) return null;
    return {
      tagTrackGain: trackGain,
      tagTrackPeak: common.replaygain_track_peak?.ratio,
      tagAlbumGain: common.replaygain_album_gain?.dB,
      tagAlbumPeak: common.replaygain_album_peak?.ratio,
    };
  } catch {
    return null;
  }
}

async function analyzeNow(track: Track): Promise<LoudnessEntry | null> {
  let blob = await AudioStorage.getStoredAudioSource(track);
  let tags: ReplayGainTags | null = null;
  const duration = track.duration || 0;
  const decodeRate = (bytes: number) => loudnessDecodeRate(duration, track.channels, bytes);
  const readAudioLoudness = window.electronAPI?.readAudioLoudness;
  if (blob) {
    tags = await readTags(blob);
  } else if (track.path) {
    if (readAudioLoudness) {
      const metadata = await readAudioLoudness(track.path);
      // Unavailable files and transient worker failures can be retried.
      if (!metadata?.size) return null;
      tags = metadata.tags;
      // Check the memory budget before reading the whole file over IPC.
      if (!tags && decodeRate(metadata.size) !== null && metadata.size <= MAX_DECODE_BYTES) {
        blob = await AudioStorage.readDiskAudio(track.path, MAX_DECODE_BYTES);
        if (!blob) return null;
        if (!metadata.parsed) tags = await readTags(blob);
      }
    } else {
      blob = await AudioStorage.readDiskAudio(track.path);
      if (!blob) return null;
      tags = await readTags(blob);
    }
  } else {
    return null;
  }
  const stamp = stampOf(track);
  let entry: LoudnessEntry;
  if (tags) {
    entry = { stamp, source: 'tags', lufs: null, peak: tags.tagTrackPeak ?? 0, blocks: 0, ...tags, at: Date.now() };
  } else if (!blob || blob.size > MAX_DECODE_BYTES || decodeRate(blob.size) === null) {
    entry = { stamp, source: 'failed', lufs: null, peak: 0, blocks: 0, at: Date.now() };
  } else {
    try {
      const measured = await measure(blob, decodeRate(blob.size)!);
      entry = { stamp, source: measured.lufs === null ? 'failed' : 'measured', ...measured, at: Date.now() };
    } catch (error) {
      // A crashed or stalled meter says nothing about the file: try again later.
      if (error instanceof MeterWorkerLost) return null;
      entry = { stamp, source: 'failed', lufs: null, peak: 0, blocks: 0, at: Date.now() };
    }
  }
  cache.set(track.id, entry);
  await set(track.id, entry, store).catch(() => {});
  notify();
  return entry;
}

// One analysis at a time; priority requests (the playing / next track) go first.
const queue: Track[] = [];
const waiting = new Map<string, Promise<LoudnessEntry | null>>();
const resolvers = new Map<string, (entry: LoudnessEntry | null) => void>();
let running = false;

async function drain() {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0) {
      const track = queue.shift()!;
      let entry: LoudnessEntry | null = null;
      try {
        entry = await runAudioAnalysis(() => analyzeNow(track), undefined, true);
      } catch {
        entry = null;
      }
      const resolve = resolvers.get(track.id);
      resolvers.delete(track.id);
      waiting.delete(track.id);
      resolve?.(entry);
    }
  } finally {
    running = false;
  }
}

let sweepTimer: ReturnType<typeof setTimeout> | null = null;
let sweepSource: (() => readonly Track[]) | null = null;
let sweepEnabled: () => boolean = () => true;
let sweepIndex = 0;
const SWEEP_RETRY_MS = 30_000;
const SWEEP_IDLE_MS = 5 * 60_000;
const sweepRetryAt = new Map<string, number>();

function scheduleSweep(delayMs: number) {
  if (sweepTimer || !sweepSource) return;
  sweepTimer = setTimeout(() => {
    sweepTimer = null;
    void sweepStep();
  }, delayMs);
}

async function sweepStep() {
  if (!sweepSource || !sweepEnabled()) {
    scheduleSweep(60_000);
    return;
  }
  // Leave the queue to playback requests while they are pending.
  if (running || queue.length > 0) {
    scheduleSweep(2_000);
    return;
  }
  const tracks = sweepSource();
  const now = Date.now();
  let delay = SWEEP_IDLE_MS;
  for (let offset = 0; offset < tracks.length; offset++) {
    const index = (sweepIndex + offset) % tracks.length;
    const track = tracks[index];
    if (!LoudnessService.canAnalyze(track) || LoudnessService.lookup(track)) continue;
    const retryIn = (sweepRetryAt.get(track.id) ?? 0) - now;
    if (retryIn > 0) {
      delay = Math.min(delay, retryIn);
      continue;
    }
    sweepIndex = (index + 1) % tracks.length;
    sweepRetryAt.delete(track.id);
    const entry = await LoudnessService.request(track);
    if (!entry) sweepRetryAt.set(track.id, Date.now() + SWEEP_RETRY_MS);
    scheduleSweep(400);
    return;
  }
  for (const [id, retryAt] of sweepRetryAt) {
    if (retryAt <= now) sweepRetryAt.delete(id);
  }
  scheduleSweep(delay);
}

export class LoudnessService {
  static async init(): Promise<void> {
    loading ??= entries<string, LoudnessEntry>(store).then((rows) => {
      for (const [id, entry] of rows) cache.set(id, entry);
      notify();
    }).catch(() => {});
    return loading;
  }

  static subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  static canAnalyze(track: Track | null | undefined): track is Track {
    return Boolean(track && track.source === 'local');
  }

  /** The cached result for this exact file, if any. */
  static lookup(track: Track): LoudnessEntry | null {
    const entry = cache.get(track.id);
    return entry && entry.stamp === stampOf(track) ? entry : null;
  }

  /** Analyse a track (or return the cached result). `priority` puts it ahead of the sweep. */
  static request(track: Track, priority = false): Promise<LoudnessEntry | null> {
    const cached = this.lookup(track);
    if (cached) return Promise.resolve(cached);
    if (!this.canAnalyze(track)) return Promise.resolve(null);
    const pending = waiting.get(track.id);
    if (pending) {
      if (priority) {
        const index = queue.findIndex((queued) => queued.id === track.id);
        if (index > 0) queue.unshift(...queue.splice(index, 1));
      }
      return pending;
    }
    const promise = new Promise<LoudnessEntry | null>((resolve) => resolvers.set(track.id, resolve));
    waiting.set(track.id, promise);
    if (priority) queue.unshift(track);
    else queue.push(track);
    void this.init().then(drain);
    return promise;
  }

  /** Measure the rest of the library in the background, one track at a time. */
  static startBackgroundSweep(tracks: () => readonly Track[], enabled: () => boolean): void {
    sweepSource = tracks;
    sweepEnabled = enabled;
    scheduleSweep(15_000);
  }

  /** How many of `tracks` have a usable loudness. */
  static analyzedCount(tracks: readonly Track[]): number {
    return tracks.reduce((count, track) => {
      const entry = this.lookup(track);
      return count + (entry && entry.source !== 'failed' ? 1 : 0);
    }, 0);
  }

  /** Levelling gain for `track`, or null when its loudness is not known yet. */
  static gainFor(track: Track, mode: LoudnessMode, targetLufs: number, library: readonly Track[]): LoudnessGain | null {
    const entry = this.lookup(track);
    if (!entry || entry.source === 'failed') return null;

    if (mode === 'album') {
      if (entry.tagAlbumGain !== undefined) {
        const gainDb = normalizationGainDb({ targetLufs, tagGainDb: entry.tagAlbumGain, peak: entry.tagAlbumPeak ?? entry.tagTrackPeak });
        if (gainDb !== null) return { gainDb, source: 'album-tags', lufs: null };
      }
      const key = albumKey(track);
      if (key && entry.source === 'measured') {
        // Only once every track of the album has a result: a partial album would give each track
        // a different "album" gain as the rest is measured, which is what album mode avoids.
        const results = albumTracks(library, key).map((item) => this.lookup(item));
        const complete = results.every(Boolean);
        const siblings = results
          .filter((item): item is LoudnessEntry => item?.source === 'measured' && item.lufs !== null);
        if (complete && siblings.length > 1) {
          const lufs = combinedLoudness(siblings.map((item) => ({ lufs: item.lufs!, blocks: item.blocks })));
          const peak = Math.max(...siblings.map((item) => item.peak));
          const gainDb = normalizationGainDb({ targetLufs, lufs, peak });
          if (gainDb !== null) return { gainDb, source: 'album-measured', lufs };
        }
      }
    }

    const gainDb = entry.source === 'tags'
      ? normalizationGainDb({ targetLufs, tagGainDb: entry.tagTrackGain, peak: entry.tagTrackPeak })
      : normalizationGainDb({ targetLufs, lufs: entry.lufs, peak: entry.peak });
    return gainDb === null ? null : { gainDb, source: entry.source === 'tags' ? 'tags' : 'measured', lufs: entry.lufs };
  }

  /** Queue the not-yet-measured tracks of `track`'s album, so album mode can apply next time. */
  static requestAlbum(track: Track, library: readonly Track[]): void {
    const key = albumKey(track);
    if (!key) return;
    for (const item of albumTracks(library, key)) {
      if (!this.lookup(item)) void this.request(item);
    }
  }

  /**
   * Gain for a track that has not been measured (yet): the median of the measured library, so an
   * unknown track starts near the level of the others instead of at full master loudness.
   */
  static provisionalGainDb(targetLufs: number): number {
    const gains: number[] = [];
    for (const entry of cache.values()) {
      const gain = entry.source === 'tags'
        ? normalizationGainDb({ targetLufs, tagGainDb: entry.tagTrackGain })
        : entry.source === 'measured' ? normalizationGainDb({ targetLufs, lufs: entry.lufs }) : null;
      if (gain !== null) gains.push(gain);
    }
    if (gains.length < 5) return Math.min(0, targetLufs - TYPICAL_LUFS);
    gains.sort((a, b) => a - b);
    return Math.min(0, gains[Math.floor(gains.length / 2)]);
  }
}
