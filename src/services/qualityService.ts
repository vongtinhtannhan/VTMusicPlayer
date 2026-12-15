// Lossless quality check: decodes a whole track at its own sample rate and asks whether it is
// the lossless file it claims to be. Results are cached in IndexedDB keyed by track id and
// dropped when the file changes. Nothing is uploaded and no file is changed.

import { createStore, entries, set } from 'idb-keyval';
import type { Track } from '../types';
import { AudioStorage } from './audioStorage';
import { parseAudioMetadata, type BrowserMetadata, type NativeAudioMetadata } from './metadataParser';
import type { Measured } from './quality/analyzer';
import { analyzeQuality } from './quality/workerClient';
import { runAudioAnalysis } from './audioAnalysisQueue';
import { decide, evaluate, type Confidence, type Evidence, type Verdict } from './quality/verdict';

/** Bumped when measurements or thresholds change, so cached results are redone. */
export const ANALYZER_VERSION = 1;
// Conservative working-set estimate: encoded input/copies + decoded PCM + the
// channels transferred to the worker. Decoder internals are outside this estimate.
const MAX_DECODE_BYTES = 900 * 1024 * 1024;
const MAX_ENCODED_BYTES = 200 * 1024 * 1024;

export interface QualityReport {
  kind: 'report';
  verdict: Verdict;
  confidence: Confidence;
  evidence: Evidence[];
  measured: Measured;
  codec?: string;
}

/** The file is a lossy format to begin with: there is nothing lossless to verify. */
export interface LossyFile {
  kind: 'lossy';
  codec: string;
  bitrate?: number;
}

export type QualityResult = QualityReport | LossyFile;

interface CacheEntry {
  stamp: string;
  version: number;
  result: QualityResult;
}

export interface BatchState {
  running: boolean;
  done: number;
  total: number;
  current: string | null;
  failed: number;
}

const store = createStore('vt-quality', 'results');
const cache = new Map<string, CacheEntry>();
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const resultListeners = new Set<(trackId?: string) => void>();
let resultVersion = 0;
const notify = () => listeners.forEach((listener) => listener());
function notifyResult(trackId?: string): void {
  resultVersion++;
  resultListeners.forEach((listener) => listener(trackId));
  notify();
}

const stampOf = (track: Track) => [track.scanFingerprint ?? '', track.size ?? '', Math.round(track.duration || 0)].join('|');

export class QualityCheckError extends Error {}

function abortError() {
  return new DOMException('Đã hủy kiểm tra.', 'AbortError');
}

function checkBudget(format: BrowserMetadata['format'], encodedBytes: number, track: Track): number {
  const rate = format.sampleRate || track.sampleRate || 0;
  const channels = format.numberOfChannels || track.channels || 0;
  const duration = format.duration || track.duration || 0;
  if (!Number.isFinite(rate) || rate <= 0 || !Number.isInteger(channels) || channels <= 0 ||
      !Number.isFinite(duration) || duration <= 0) {
    throw new QualityCheckError('Thiếu thời lượng, tần số lấy mẫu hoặc số kênh để tính bộ nhớ giải mã.');
  }
  const samples = Math.ceil(duration * rate);
  const pcmBytes = samples * channels * Float32Array.BYTES_PER_ELEMENT;
  const workerBytes = samples * Math.min(2, channels) * Float32Array.BYTES_PER_ELEMENT;
  if (!Number.isFinite(encodedBytes) || encodedBytes <= 0 || encodedBytes > MAX_ENCODED_BYTES ||
      encodedBytes * 3 + pcmBytes + workerBytes + 32 * 1024 * 1024 > MAX_DECODE_BYTES) {
    throw new QualityCheckError('Tệp vượt giới hạn bộ nhớ để giải mã toàn bộ.');
  }
  return rate;
}

async function runCheck(
  track: Track,
  options: { spectrogram: boolean; onProgress?: (fraction: number) => void; signal?: AbortSignal },
): Promise<QualityResult> {
  const { signal, onProgress } = options;
  if (signal?.aborted) throw abortError();
  let blob = await AudioStorage.getStoredAudioSource(track);
  let native: NativeAudioMetadata | null = null;
  if (!blob && track.path && window.electronAPI?.readAudioMetadata) {
    native = await window.electronAPI.readAudioMetadata(track.path, undefined, true);
    if (signal?.aborted) throw abortError();
    if (!native) throw new QualityCheckError('Không đọc được thông tin âm thanh từ đĩa.');
    if (native.metadata.format.lossless === false) {
      const format = native.metadata.format;
      return { kind: 'lossy', codec: [format.container, format.codec].filter(Boolean).join(' / ') || track.format || 'không rõ', bitrate: format.bitrate };
    }
    checkBudget(native.metadata.format, native.size, track);
  }
  if (!blob) {
    if (!native && track.size && track.size > MAX_ENCODED_BYTES) throw new QualityCheckError('Tệp vượt giới hạn bộ nhớ để đọc âm thanh.');
    blob = track.path ? await AudioStorage.readDiskAudio(track.path, MAX_ENCODED_BYTES) : undefined;
  }
  if (!blob?.size) throw new QualityCheckError('Không đọc được tệp nhạc (tệp đã bị di chuyển hoặc ổ đĩa chưa kết nối?).');
  if (blob.size > MAX_ENCODED_BYTES) throw new QualityCheckError('Tệp vượt giới hạn bộ nhớ để đọc âm thanh.');
  if (signal?.aborted) throw abortError();

  // The container's own description, not the library's guess: the real rate and bit depth.
  const { format } = native?.metadata ?? await parseAudioMetadata(blob, { skipCovers: true, duration: true });
  if (signal?.aborted) throw abortError();
  const codec = [format.container, format.codec].filter(Boolean).join(' / ') || track.format || 'không rõ';
  if (format.lossless === false) return { kind: 'lossy', codec, bitrate: format.bitrate };

  const rate = checkBudget(format, blob.size, track);
  onProgress?.(0);

  // Decode at the file's own rate so nothing is resampled and samples stay bit-exact.
  let decoded: { data: Float32Array[]; sampleRate: number };
  try {
    decoded = await (async () => {
      const context = new OfflineAudioContext(1, 1, rate);
      const encoded = await blob.arrayBuffer();
      if (signal?.aborted) throw abortError();
      const buffer = await context.decodeAudioData(encoded);
      if (signal?.aborted) throw abortError();
      checkBudget({ ...format, sampleRate: buffer.sampleRate, numberOfChannels: buffer.numberOfChannels,
        duration: buffer.duration || format.duration }, blob.size, track);
      return { sampleRate: buffer.sampleRate,
        // This buffer is analysis-only and is never read again after transfer.
        data: Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, c) => buffer.getChannelData(c)) };
    })();
  } catch (error) {
    if (signal?.aborted) throw abortError();
    if (error instanceof QualityCheckError) throw error;
    throw new QualityCheckError(`Trình phát không giải mã được định dạng này (${codec}).`);
  }
  if (signal?.aborted) throw abortError();
  const declaredBits = format.bitsPerSample && format.bitsPerSample <= 24 ? format.bitsPerSample : null;
  const measured = await analyzeQuality(decoded.data, decoded.sampleRate, decoded.sampleRate === rate ? declaredBits : null,
    options.spectrogram, onProgress, signal);
  onProgress?.(1);
  const evidence = evaluate(measured);
  return { kind: 'report', ...decide(measured, evidence), evidence, measured, codec };
}

let batch: BatchState = { running: false, done: 0, total: 0, current: null, failed: 0 };
let batchAbort: AbortController | null = null;

export class QualityService {
  static async init(): Promise<void> {
    loading ??= entries<string, CacheEntry>(store).then((rows) => {
      for (const [id, entry] of rows) cache.set(id, entry);
      notifyResult();
    }).catch(() => {});
    return loading;
  }

  static subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  static canCheck(track: Track | null | undefined): track is Track {
    return Boolean(track && track.source === 'local');
  }

  /** Cached result for this exact file and analyzer version. */
  static lookup(track: Track): QualityResult | null {
    const entry = cache.get(track.id);
    return entry && entry.stamp === stampOf(track) && entry.version === ANALYZER_VERSION ? entry.result : null;
  }

  static async check(
    track: Track,
    options: { spectrogram?: boolean; onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
  ): Promise<QualityResult> {
    await this.init();
    const result = await runAudioAnalysis(() => runCheck(track, { ...options, spectrogram: options.spectrogram ?? true }), options.signal);
    if (options.signal?.aborted) throw abortError();
    // The time × frequency map is large; the cache keeps everything else.
    const cached: QualityResult = result.kind === 'report'
      ? { ...result, measured: { ...result.measured, spectrogram: null } }
      : result;
    const entry: CacheEntry = { stamp: stampOf(track), version: ANALYZER_VERSION, result: cached };
    cache.set(track.id, entry);
    const saving = set(track.id, entry, store).catch(() => {});
    notifyResult(track.id);
    await saving;
    return result;
  }

  static getBatch(): BatchState {
    return batch;
  }

  /** Check every track that has no valid result yet, one at a time. */
  static async runBatch(tracks: readonly Track[]): Promise<void> {
    if (batch.running) return;
    await this.init();
    if (batch.running) return;
    const todo = tracks.filter((track) => this.canCheck(track) && !this.lookup(track));
    const controller = new AbortController();
    batchAbort = controller;
    batch = { running: true, done: 0, total: todo.length, current: null, failed: 0 };
    notify();
    for (const track of todo) {
      if (controller.signal.aborted) break;
      batch = { ...batch, current: track.title };
      notify();
      try {
        await this.check(track, { spectrogram: false, signal: controller.signal });
      } catch (error) {
        if (controller.signal.aborted) break;
        if (!(error instanceof DOMException)) batch = { ...batch, failed: batch.failed + 1 };
      }
      batch = { ...batch, done: batch.done + 1 };
      notify();
    }
    batch = { ...batch, running: false, current: null };
    batchAbort = null;
    notify();
  }

  static cancelBatch(): void {
    batchAbort?.abort();
  }

  /** An external store scoped to the tracks visible in this library summary. */
  static trackSummary(tracks: readonly Track[]) {
    type Category = Verdict | 'lossy';
    type Counts = Partial<Record<Category, number>>;
    const byId = new Map(tracks.map((track) => [track.id, track]));
    const previous = new Map<string, Category>();
    let counts: Counts = {};
    let seenVersion = -1;

    function category(track: Track): Category | undefined {
      const result = QualityService.lookup(track);
      return result?.kind === 'lossy' ? 'lossy' : result?.verdict;
    }

    function getSnapshot(): Counts {
      if (seenVersion !== resultVersion) {
        const next: Counts = {};
        previous.clear();
        for (const track of byId.values()) {
          const value = category(track);
          if (!value) continue;
          previous.set(track.id, value);
          next[value] = (next[value] ?? 0) + 1;
        }
        counts = next;
        seenVersion = resultVersion;
      }
      return counts;
    }

    return {
      getSnapshot,
      subscribe(listener: () => void) {
        getSnapshot();
        const onResult = (trackId?: string) => {
          if (trackId === undefined || seenVersion !== resultVersion - 1) {
            if (seenVersion !== resultVersion) {
              getSnapshot();
              listener();
            }
            return;
          }
          seenVersion = resultVersion;
          const track = byId.get(trackId);
          if (!track) return;
          const old = previous.get(trackId);
          const next = category(track);
          if (old === next) return;

          counts = { ...counts };
          if (old) {
            const remaining = (counts[old] ?? 0) - 1;
            if (remaining) counts[old] = remaining;
            else delete counts[old];
          }
          if (next) {
            counts[next] = (counts[next] ?? 0) + 1;
            previous.set(trackId, next);
          } else {
            previous.delete(trackId);
          }
          listener();
        };
        resultListeners.add(onResult);
        return () => { resultListeners.delete(onResult); };
      },
    };
  }
}
