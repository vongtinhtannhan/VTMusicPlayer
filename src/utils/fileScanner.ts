import { AudioStorage, getStandardMimeType } from '../services/audioStorage';
import type { ScannedAudio } from '../services/metadataParser';
import type { ImportBatchOptions } from '../stores/useLibraryStore';
import type { MusicFolderScan, Track } from '../types';

export function normalizeMusicPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').toLowerCase();
}

export function musicParentFolder(filePath: string): string {
  const separator = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  if (separator < 0) return '';
  const isRoot = separator === 0 || (separator === 2 && /^[a-z]:/i.test(filePath));
  return filePath.slice(0, isRoot ? separator + 1 : separator);
}

export function isMusicPathInside(folder: string, filePath: string): boolean {
  const prefix = normalizeMusicPath(folder).replace(/\/+$/, '') + '/';
  return normalizeMusicPath(filePath).startsWith(prefix);
}

/** Metadata requests in flight during a scan. The worker parses one file at a time and queues up to 16. */
const NATIVE_READS = 4;

type ImportScannedFiles = (files: Array<File | ScannedAudio>, options: ImportBatchOptions) => Promise<unknown>;

/**
 * Utility for recursive folder scanning (including all subdirectories)
 * Supports both HTML5 DataTransfer (drag & drop) and Electron Native Folder Dialog.
 */

interface WebkitFileSystemEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (file: File) => void, error?: (err: any) => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: WebkitFileSystemEntry[]) => void, error?: (err: any) => void) => void;
  };
}

/**
 * Recursively extract all files from HTML5 Drag and Drop DataTransfer
 * Handles any depth of nested folders.
 */
export async function getFilesFromDataTransfer(dataTransfer: DataTransfer): Promise<File[]> {
  const files: File[] = [];
  const items = dataTransfer.items;

  if (items && items.length > 0 && typeof (items[0] as any).webkitGetAsEntry === 'function') {
    const queue: WebkitFileSystemEntry[] = [];
    for (let i = 0; i < items.length; i++) {
      const entry = (items[i] as any).webkitGetAsEntry() as WebkitFileSystemEntry | null;
      if (entry) queue.push(entry);
    }

    while (queue.length > 0) {
      const entry = queue.shift();
      if (!entry) continue;

      if (entry.isFile && entry.file) {
        await new Promise<void>((resolve) => {
          entry.file!(
            (file) => {
              files.push(file);
              resolve();
            },
            () => resolve()
          );
        });
      } else if (entry.isDirectory && entry.createReader) {
        const reader = entry.createReader();
        const readAllEntries = async (): Promise<void> => {
          const entries: WebkitFileSystemEntry[] = await new Promise((resolve) => {
            reader.readEntries(
              (ents) => resolve(ents || []),
              () => resolve([])
            );
          });
          if (entries.length > 0) {
            queue.push(...entries);
            // Chromium returns at most 100 entries per call, so loop until empty
            await readAllEntries();
          }
        };
        await readAllEntries();
      }
    }
  } else if (dataTransfer.files) {
    files.push(...Array.from(dataTransfer.files));
  }

  return files;
}

/**
 * Open native Electron folder dialog and recursively import all audio and lyric files from all subdirectories.
 */
export async function pickAndScanMusicFolder(
  importFiles: ImportScannedFiles
): Promise<number> {
  if (!window.electronAPI?.selectMusicFolder || !window.electronAPI?.readFileBuffer) {
    return 0;
  }

  const result = await window.electronAPI.selectMusicFolder();
  return result ? (await importScannedMusic(result, importFiles)).processed : 0;
}

export async function importScannedMusic(
  scan: MusicFolderScan,
  importFiles: ImportScannedFiles,
  knownTracks: readonly Track[] = [],
): Promise<{ processed: number; unchanged: number }> {
  const api = window.electronAPI;
  const token = scan.token;
  const readKnownFile = api?.readKnownLibraryFile;
  const readFileBuffer = token
    ? readKnownFile && ((filePath: string) => readKnownFile(token, filePath))
    : api?.readFileBuffer;
  if (!readFileBuffer) return { processed: 0, unchanged: 0 };
  const { files: scannedList } = scan;
  const allAudio = scannedList.filter((f) => f.isAudio);
  const lyricList = scannedList.filter((f) => f.isLyric && f.size <= 1_000_000);

  // Same rule as the main process: letter case and spaces around the name do not matter.
  const normalizeSidecarKey = (filePath: string) => filePath
    .replace(/\\/g, '/')
    .replace(/\.[^/.]+$/, '')
    .replace(/\/\s+(?=[^/]*$)/, '/')
    .trim()
    .toLowerCase();
  const pathExtension = (fileName: string) => fileName.slice(fileName.lastIndexOf('.')).toLowerCase();
  const lyricsByAudioPath = new Map<string, (typeof lyricList)[number]>();
  for (const lyric of lyricList) {
    const key = normalizeSidecarKey(lyric.path);
    const existing = lyricsByAudioPath.get(key);
    if (!existing || pathExtension(lyric.name) === '.lrc') lyricsByAudioPath.set(key, lyric);
  }

  const existingFingerprints = new Map(knownTracks.flatMap((track) =>
    track.source === 'local' && track.path && track.scanFingerprint
      ? [[normalizeMusicPath(track.path), track.scanFingerprint] as const]
      : []));
  const unreliableLyrics = new Set(scan.errors.filter((path) => /\.(lrc|txt)$/i.test(path)).map(normalizeSidecarKey));
  const fingerprintFor = (item: (typeof allAudio)[number]) =>
    Number.isFinite(item.mtimeMs) && Number.isFinite(item.ctimeMs)
      ? [item.size, item.mtimeMs, item.ctimeMs]
      : null;
  const fingerprints = new Map<string, string>();
  const audioList = allAudio.filter((audio) => {
    const key = normalizeSidecarKey(audio.path);
    const audioStat = fingerprintFor(audio);
    const lyric = lyricsByAudioPath.get(key);
    const lyricStat = lyric ? fingerprintFor(lyric) : null;
    if (!audioStat || (lyric && !lyricStat) || unreliableLyrics.has(key)) return true;
    const fingerprint = JSON.stringify([1, audioStat, lyric ? [normalizeMusicPath(lyric.path), lyricStat] : null]);
    fingerprints.set(audio.path, fingerprint);
    return existingFingerprints.get(normalizeMusicPath(audio.path)) !== fingerprint;
  });
  const readMetadata = api?.readAudioMetadata;
  const useNative = Boolean(readMetadata && !AudioStorage.isOfflineCopyEnabled() && AudioStorage.canStreamFromDisk());

  const batches: Array<typeof audioList> = [];
  let batchBytes = 0;
  for (const item of audioList) {
    let batch = batches.at(-1);
    // Native reads hold only tags and cover bytes, so they can go in larger batches: each batch
    // ends with a store update and a library write. File reads keep whole files in memory.
    if (!batch || batch.length >= (useNative ? 48 : 8) || (!useNative && batchBytes + item.size > 32 * 1024 * 1024)) {
      batch = [];
      batches.push(batch);
      batchBytes = 0;
    }
    batch.push(item);
    batchBytes += item.size;
  }

  const sessionId = `folder_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const prepare = async (audioBatch: typeof audioList) => {
    const batchItems = new Set(audioBatch);
    for (const audio of audioBatch) {
      const sidecar = lyricsByAudioPath.get(normalizeSidecarKey(audio.path));
      if (sidecar) batchItems.add(sidecar);
    }
    const items = [...batchItems];
    const converted = new Array<File | ScannedAudio | undefined>(items.length);
    const preErrors: string[] = [];
    const verifiedSizes = new Set<string>();

    const readItem = async (item: (typeof scannedList)[number], index: number) => {
      try {
        if (item.isAudio && useNative && readMetadata) {
          const native = await readMetadata(item.path, token);
          if (!native) {
            preErrors.push(`${item.name}: Không đọc được thông tin âm thanh từ đĩa.`);
            return;
          }
          converted[index] = { name: item.name, path: item.path, size: native.size, native };
          if (native.size === item.size && native.mtimeMs === item.mtimeMs && native.ctimeMs === item.ctimeMs) {
            verifiedSizes.add(item.path);
          }
          return;
        }
        const buffer = await readFileBuffer(item.path);
        if (!buffer) {
          if (item.isAudio) preErrors.push(`${item.name}: Không đọc được tệp từ đĩa.`);
          return;
        }
        const mime = item.isLyric ? 'text/plain' : getStandardMimeType(item.name);
        const file = new File([buffer], item.name, { type: mime });
        Object.defineProperty(file, 'path', { value: item.path, writable: false });
        converted[index] = file;
        if (buffer.byteLength === item.size) verifiedSizes.add(item.path);
      } catch (e) {
        console.warn('Failed to read selected file:', item.path, e);
        if (item.isAudio) preErrors.push(`${item.name}: Không đọc được tệp từ đĩa.`);
      }
    };
    // Overlapping requests keep the metadata worker busy; whole files are read one at a time.
    let nextItem = 0;
    await Promise.all(Array.from({ length: useNative ? NATIVE_READS : 1 }, async () => {
      while (nextItem < items.length) {
        const index = nextItem++;
        await readItem(items[index], index);
      }
    }));

    const scanFingerprints = new Map<string, string>();
    for (const audio of audioBatch) {
      const fingerprint = fingerprints.get(audio.path);
      const sidecar = lyricsByAudioPath.get(normalizeSidecarKey(audio.path));
      if (fingerprint && verifiedSizes.has(audio.path) && (!sidecar || verifiedSizes.has(sidecar.path))) {
        scanFingerprints.set(audio.path, fingerprint);
      }
    }
    const withoutSidecar = new Set(audioBatch.flatMap((audio) => {
      const key = normalizeSidecarKey(audio.path);
      return lyricsByAudioPath.has(key) || unreliableLyrics.has(key) ? [] : [audio.path];
    }));
    const files = converted.filter((file) => file !== undefined);
    return { files, preErrors, scanFingerprints, withoutSidecar };
  };

  let offset = 0;
  let upcoming: ReturnType<typeof prepare> | undefined;
  for (const [batchIndex, audioBatch] of batches.entries()) {
    const { files, preErrors, scanFingerprints, withoutSidecar } = await (upcoming ?? prepare(audioBatch));
    // Read the next batch while this one is saved. Tags only: two batches of whole files would double the memory held.
    const following = batches[batchIndex + 1];
    upcoming = useNative && following ? prepare(following) : undefined;
    upcoming?.catch(() => undefined);
    await importFiles(files, {
      sessionId,
      batchIndex,
      batchCount: batches.length,
      offset,
      totalFiles: audioList.length,
      preErrors,
      scanFingerprints,
      withoutSidecar,
    });
    offset += audioBatch.length;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  return { processed: audioList.length, unchanged: allAudio.length - audioList.length };
}
