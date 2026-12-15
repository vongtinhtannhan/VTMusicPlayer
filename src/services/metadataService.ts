import type { Track } from '../types';
import { AudioHeaderParser } from './audioHeaderParser';
import { AudioStorage, getStandardMimeType } from './audioStorage';
import { parseAudioMetadata, type NativeAudioMetadata, type ScannedAudio } from './metadataParser';
import { CoverStore } from './coverStore';

const METADATA_VERSION = 1;
const pendingEnrichment = new Map<string, Promise<Track>>();

function fingerprint(track: Track) {
  return track.scanFingerprint ?? JSON.stringify([track.path, track.size]);
}

export class MetadataService {
  public static needsEnrichment(track: Track): boolean {
    if (track.source !== 'local') return false;
    const check = track.metadataCheck;
    if (check?.version === METADATA_VERSION && check.fingerprint === fingerprint(track)) return false;
    return !track.sampleRate || !track.bitsPerSample || !track.size || !track.channels || track.album === 'Album chưa rõ' ||
      !track.coverMetadataChecked || Boolean(track.coverUrl?.startsWith('blob:'));
  }

  public static markChecked(track: Track, fileStamp = track.metadataCheck?.fileStamp): Track['metadataCheck'] {
    return {
      version: METADATA_VERSION,
      fingerprint: fingerprint(track),
      fileStamp,
      bitDepth: track.bitsPerSample ? 'known' : track.isLossless === false && track.codec
        ? 'not-applicable' : 'unknown',
    };
  }

  public static async parseAudioFile(input: File | ScannedAudio): Promise<Track> {
    const file = 'native' in input ? undefined : input;
    const id = `track_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const filePath = (file && await window.electronAPI?.getPathForFile?.(file)) ||
      (input as { path?: string }).path || '';
    const size = input.size;
    const fileExt = input.name.split('.').pop()?.toUpperCase() || 'AUDIO';
    const directSpecs = file ? await AudioHeaderParser.parseFile(file) : null;
    let mmMetadata: NativeAudioMetadata['metadata'] | null = 'native' in input ? input.native.metadata : null;
    if (file) {
      try {
        mmMetadata = await parseAudioMetadata(file, { duration: true, skipCovers: false });
      } catch {
        try {
          mmMetadata = await parseAudioMetadata(file, { duration: true, skipCovers: true });
        } catch (error) {
          console.warn('Could not parse audio metadata:', error);
        }
      }
    }

    const common = mmMetadata?.common;
    const format = mmMetadata?.format;

    // Store embedded art once in CoverStore (deduplicated by content hash);
    // the track only keeps the id.
    let coverId: string | undefined;
    if (common?.picture && common.picture.length > 0) {
      const pic = common.picture[0];
      coverId = await CoverStore.saveBytes(new Uint8Array(pic.data), pic.format || 'image/jpeg');
    }
    if (!coverId && directSpecs?.coverUrl) {
      coverId = await CoverStore.saveDataUrl(directSpecs.coverUrl);
    }

    // Determine Title & Artist with fallback to filename
    let title = common?.title?.trim() || directSpecs?.title;
    let artist = common?.artist?.trim() || common?.artists?.[0]?.trim() || directSpecs?.artist;
    let album = common?.album?.trim() || directSpecs?.album;

    if (!title || !artist) {
      const cleanedName = input.name.replace(/\.[^/.]+$/, '');
      if (cleanedName.includes(' - ')) {
        const parts = cleanedName.split(' - ');
        if (!artist) artist = parts[0].trim();
        if (!title) title = parts.slice(1).join(' - ').trim();
      } else {
        if (!title) title = cleanedName;
        if (!artist) artist = 'Nghệ sĩ chưa rõ';
      }
    }

    if (!album) {
      album = 'Album chưa rõ';
    }

    // Audio format & container
    let formatName = directSpecs?.format || fileExt;
    if (format?.container) {
      const c = format.container.toUpperCase();
      if (c.includes('MPEG')) formatName = 'MP3';
      else if (c.includes('FLAC')) formatName = 'FLAC';
      else if (c.includes('WAV')) formatName = 'WAV';
      else if (c.includes('OGG')) formatName = 'OGG';
      else if (c.includes('QUICKTIME') || c.includes('MP4') || c.includes('M4A')) {
        formatName = fileExt === 'ALAC' ? 'ALAC' : fileExt === 'M4A' ? 'M4A' : 'AAC';
      } else {
        formatName = c;
      }
    }

    const codec = directSpecs?.codec || format?.codec || formatName;

    // Duration (try mm, then directSpecs, then HTMLAudioElement)
    let duration = format?.duration || directSpecs?.duration || 0;
    if ((!duration || duration <= 0) && file) {
      duration = await this.getDurationFromFile(file);
    }

    // Sample Rate (Hz), Bit Depth (bits), Channels
    const sampleRate = directSpecs?.sampleRate || format?.sampleRate || 0;
    const bitsPerSample = directSpecs?.bitsPerSample || format?.bitsPerSample || 0;
    const channels = directSpecs?.channels || format?.numberOfChannels || 0;

    // Bitrate calculation
    let bitrate = format?.bitrate || directSpecs?.bitrate;
    if (!bitrate && duration > 0 && size > 0) {
      bitrate = Math.round((size * 8) / duration);
    }

    // Lossless & Hi-Res verification
    const isLossless = Boolean(
      directSpecs?.isLossless ||
        format?.lossless ||
        ['FLAC', 'ALAC', 'WAV', 'AIFF', 'APE', 'DSD', 'DSF'].includes(formatName) ||
        codec.toUpperCase().includes('FLAC') ||
        codec.toUpperCase().includes('ALAC') ||
        codec.toUpperCase().includes('PCM')
    );

    const isHiRes = Boolean(
      directSpecs?.isHiRes ||
      (bitsPerSample >= 24 && sampleRate >= 48000) ||
      sampleRate > 48000
    );

    const track: Track = {
      id,
      title: title || 'Bài hát không tên',
      artist: artist || 'Nghệ sĩ chưa rõ',
      album,
      year: common?.year || directSpecs?.year,
      genre: common?.genre?.[0] || directSpecs?.genre,
      trackNumber: common?.track?.no || undefined,
      duration,
      bitrate,
      format: formatName,
      codec,
      size,
      sampleRate,
      bitsPerSample,
      channels,
      isLossless,
      isHiRes,
      coverUrl: '',
      coverId,
      source: 'local',
      url: '',
      path: filePath || undefined,
      fileName: input.name,
      fileHandle: file,
      dateAdded: Date.now(),
      isFavorite: false,
      coverMetadataChecked: true,
    };
    const stamp = 'native' in input
      ? JSON.stringify([input.native.size, input.native.mtimeMs, input.native.ctimeMs]) : undefined;
    track.metadataCheck = this.markChecked(track, stamp);
    return track;
  }

  /**
   * Enrich / auto-repair a track if its audio specs (sampleRate, bitsPerSample, etc.) are missing.
   */
  public static enrichTrack(track: Track, options: { force?: boolean; priority?: boolean } = {}): Promise<Track> {
    if (track.source !== 'local' || (!options.force && !this.needsEnrichment(track))) return Promise.resolve(track);
    const key = JSON.stringify([track.id, fingerprint(track)]);
    const pending = pendingEnrichment.get(key);
    if (pending) return pending;
    const task = this.readEnrichment(track, options.priority).catch((error) => {
      console.warn('Failed to enrich track specs:', error);
      return track;
    }).finally(() => pendingEnrichment.delete(key));
    pendingEnrichment.set(key, task);
    return task;
  }

  public static async enrichForPlayback(track: Track): Promise<Track> {
    if (this.needsEnrichment(track)) return this.enrichTrack(track, { priority: true });
    const lastStamp = track.metadataCheck?.fileStamp;
    if (!track.path || !lastStamp) return track;
    const stamp = await window.electronAPI?.getMediaFileStamp?.(track.path).catch(() => null);
    return stamp && stamp !== lastStamp ? this.enrichTrack(track, { priority: true, force: true }) : track;
  }

  private static async readEnrichment(track: Track, priority?: boolean): Promise<Track> {
    const name = track.fileName || track.path?.split(/[\\/]/).pop() || `audio.${track.format || ''}`;
    const nativeReader = window.electronAPI?.readAudioMetadata;
    let input: File | ScannedAudio | undefined = track.fileHandle;
    if (!input && track.path && nativeReader) {
      const native = await nativeReader(track.path, undefined, priority);
      if (native) input = { name, path: track.path, size: native.size, native };
      else {
        const offline = await AudioStorage.getAudioBlob(track.id);
        if (offline?.size) input = new File([offline], name);
      }
    } else if (!input) {
      const blob = await AudioStorage.getAudioSource(track);
      if (blob?.size) input = new File([blob], name);
    }
    if (!input) return track;
    const parsed = await this.parseAudioFile(input);
    const merged: Track = {
      ...track,
      format: parsed.format || track.format,
      codec: parsed.codec || track.codec,
      size: parsed.size || track.size,
      sampleRate: parsed.sampleRate || track.sampleRate,
      bitsPerSample: parsed.bitsPerSample || track.bitsPerSample,
      channels: parsed.channels || track.channels,
      duration: track.duration || parsed.duration,
      bitrate: parsed.bitrate || track.bitrate,
      isLossless: parsed.isLossless || track.isLossless || false,
      isHiRes: parsed.isHiRes || track.isHiRes || false,
      album: track.album === 'Album chưa rõ' ? parsed.album : track.album,
      artist: track.artist === 'Nghệ sĩ chưa rõ' ? parsed.artist : track.artist,
      title: (!track.title?.trim() || track.title === 'Bài hát không tên') ? parsed.title : track.title,
      coverMetadataChecked: true,
      ...(!track.coverId && (!track.coverUrl || track.coverUrl.startsWith('blob:'))
        ? { coverId: parsed.coverId, coverUrl: '' } : {}),
    };
    merged.metadataCheck = this.markChecked(merged, parsed.metadataCheck?.fileStamp);
    return merged;
  }

  private static getDurationFromFile(file: File): Promise<number> {
    return new Promise((resolve) => {
      const mime = getStandardMimeType(file.name);
      const normalizedBlob = file.type === mime ? file : file.slice(0, file.size, mime);
      const tempAudio = new Audio();
      tempAudio.preload = 'metadata';
      const objectUrl = URL.createObjectURL(normalizedBlob);
      let settled = false;
      // Some broken files never fire loadedmetadata or error; the serialized
      // import queue would otherwise wait forever.
      const timeout = window.setTimeout(() => finish(0), 8000);
      const finish = (duration: number) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        tempAudio.onloadedmetadata = null;
        tempAudio.onerror = null;
        tempAudio.removeAttribute('src');
        tempAudio.load();
        URL.revokeObjectURL(objectUrl);
        resolve(Number.isFinite(duration) && duration > 0 ? duration : 0);
      };

      tempAudio.onloadedmetadata = () => finish(tempAudio.duration);
      tempAudio.onerror = () => finish(0);
      tempAudio.src = objectUrl;
    });
  }
}
