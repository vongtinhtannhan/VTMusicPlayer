import type { IAudioMetadata } from 'music-metadata';

export type BrowserMetadata = Pick<IAudioMetadata, 'common' | 'format'>;

export interface NativeAudioMetadata {
  size: number;
  mtimeMs: number;
  ctimeMs: number;
  metadata: { common: Partial<BrowserMetadata['common']>; format: BrowserMetadata['format'] };
}

export interface ReplayGainTags {
  tagTrackGain: number;
  tagTrackPeak?: number;
  tagAlbumGain?: number;
  tagAlbumPeak?: number;
}

export interface NativeLoudnessMetadata {
  size: number;
  tags: ReplayGainTags | null;
  parsed: boolean;
}

export interface ScannedAudio {
  name: string;
  path: string;
  size: number;
  native: NativeAudioMetadata;
}

export interface MetadataParseOptions {
  duration?: boolean;
  skipCovers?: boolean;
}

interface ParseRequest {
  id: number;
  blob: Blob;
  options: MetadataParseOptions;
}

interface ParseResponse {
  id: number;
  metadata?: BrowserMetadata;
  error?: string;
}

interface PendingParse {
  resolve: (metadata: BrowserMetadata) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

const PARSE_TIMEOUT_MS = 60_000;
let parseWorker: Worker | null = null;
let nextRequestId = 1;
let parseQueue: Promise<void> = Promise.resolve();
const pendingParses = new Map<number, PendingParse>();

function rejectPendingParses(error: Error): void {
  for (const pending of pendingParses.values()) {
    clearTimeout(pending.timeout);
    pending.reject(error);
  }
  pendingParses.clear();
}

function getParseWorker(): Worker {
  if (parseWorker) return parseWorker;

  const worker = new Worker(new URL('../workers/musicMetadata.worker.ts', import.meta.url), {
    type: 'module',
  });
  worker.onmessage = (event: MessageEvent<ParseResponse>) => {
    const pending = pendingParses.get(event.data.id);
    if (!pending) return;

    clearTimeout(pending.timeout);
    pendingParses.delete(event.data.id);
    if (event.data.error || !event.data.metadata) {
      pending.reject(new Error(event.data.error || 'Metadata parser returned no result.'));
    } else {
      pending.resolve(event.data.metadata);
    }
  };
  worker.onerror = (event) => {
    event.preventDefault();
    parseWorker?.terminate();
    parseWorker = null;
    rejectPendingParses(new Error(event.message || 'Metadata parser worker crashed.'));
  };
  worker.onmessageerror = () => {
    parseWorker?.terminate();
    parseWorker = null;
    rejectPendingParses(new Error('Could not read metadata parser response.'));
  };
  parseWorker = worker;
  return worker;
}

function parseInWorker(blob: Blob, options: MetadataParseOptions): Promise<BrowserMetadata> {
  const id = nextRequestId++;
  const worker = getParseWorker();

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      parseWorker?.terminate();
      parseWorker = null;
      rejectPendingParses(new Error('Metadata parsing exceeded the 60 second limit.'));
    }, PARSE_TIMEOUT_MS);

    pendingParses.set(id, { resolve, reject, timeout });
    try {
      worker.postMessage({ id, blob, options } satisfies ParseRequest);
    } catch (error) {
      clearTimeout(timeout);
      pendingParses.delete(id);
      reject(error instanceof Error ? error : new Error('Could not send audio file to metadata parser.'));
    }
  });
}

/** Parse audio tags off the renderer thread, one file at a time, with bounded parser allocations. */
export function parseAudioMetadata(
  blob: Blob,
  options: MetadataParseOptions = {},
): Promise<BrowserMetadata> {
  const task = parseQueue.catch(() => undefined).then(() => parseInWorker(blob, options));
  parseQueue = task.then(() => undefined, () => undefined);
  return task;
}
