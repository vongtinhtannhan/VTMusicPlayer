// M3U / M3U8 playlists: read (UTF-8 with or without BOM, else Latin-1; absolute or relative paths
// with either slash; file:// URLs), match entries to library tracks by path, and write extended
// M3U8 for other players.

import type { Track } from '../types';

export interface M3uEntry {
  /** Path as written in the file, file:// decoded, slashes normalised to "/". */
  location: string;
  title?: string;
  seconds?: number;
}

export interface M3uParse {
  entries: M3uEntry[];
  /** http(s) and other web streams, which a local library cannot hold. */
  streams: number;
}

/** UTF-8 when the bytes are valid UTF-8 (BOM or not), else Latin-1 (old Windows playlists). */
export function decodeM3u(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('latin1').decode(bytes);
  }
}

const normalise = (path: string) => path.replace(/\\/g, '/').replace(/\/{2,}/g, '/');

function fileUrlToPath(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') return null;
    let path = decodeURIComponent(parsed.pathname);
    // file:///C:/Music → C:/Music ; file://server/share → //server/share
    if (/^\/[a-zA-Z]:\//.test(path)) path = path.slice(1);
    else if (parsed.host) path = `//${parsed.host}${path}`;
    return path;
  } catch {
    return null;
  }
}

export function parseM3u(text: string): M3uParse {
  const entries: M3uEntry[] = [];
  let streams = 0;
  let pending: { title?: string; seconds?: number } = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const info = /^#EXTINF:\s*(-?\d+(?:\.\d+)?)[^,]*,(.*)$/i.exec(line);
      if (info) {
        const seconds = Number(info[1]);
        pending = { title: info[2].trim() || undefined, seconds: seconds > 0 ? seconds : undefined };
      }
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(line) && !/^file:/i.test(line)) {
      streams++;
      pending = {};
      continue;
    }
    const location = /^file:/i.test(line) ? fileUrlToPath(line) : line;
    if (location) entries.push({ location: normalise(location), ...pending });
    pending = {};
  }
  return { entries, streams };
}

const isAbsolute = (path: string) => /^([a-zA-Z]:\/|\/)/.test(path);
const comparable = (path: string) => normalise(path).toLocaleLowerCase();

export interface M3uMatch {
  trackIds: string[];
  missing: M3uEntry[];
}

/**
 * Library tracks for each entry: the same absolute path, else the one track whose path ends with
 * the entry's relative path (the playlist's folder is unknown to a browser), else the one track
 * with that file name. Paths compare case-insensitively (Windows drives).
 */
export function matchM3u(entries: readonly M3uEntry[], tracks: readonly Track[]): M3uMatch {
  const local = tracks.filter((track) => track.path || track.fileName);
  const byPath = new Map<string, Track>();
  const byName = new Map<string, Track[]>();
  for (const track of local) {
    if (track.path) byPath.set(comparable(track.path), track);
    const name = comparable(track.path?.split(/[\\/]/).pop() || track.fileName || '');
    if (name) {
      const named = byName.get(name);
      if (named) named.push(track);
      else byName.set(name, [track]);
    }
  }
  const trackIds: string[] = [];
  const missing: M3uEntry[] = [];
  for (const entry of entries) {
    const wanted = comparable(entry.location).replace(/^\.\//, '');
    let found = byPath.get(wanted);
    const filename = wanted.split('/').pop() || '';
    const named = byName.get(filename);
    if (!found && !isAbsolute(wanted)) {
      const tail = `/${wanted.replace(/^(\.\.\/)+/, '')}`;
      const pool = filename ? (named ?? []) : local;
      const candidates = pool.filter((track) => track.path && comparable(track.path).endsWith(tail));
      if (candidates.length === 1) found = candidates[0];
    }
    if (!found) {
      if (named?.length === 1) found = named[0];
    }
    if (found) trackIds.push(found.id);
    else missing.push(entry);
  }
  return { trackIds, missing };
}

/** Extended M3U8: UTF-8, #EXTINF with length and "artist - title", absolute paths. */
export function exportM3u(tracks: readonly Track[]): { text: string; skipped: number } {
  const lines = ['#EXTM3U'];
  let skipped = 0;
  for (const track of tracks) {
    if (!track.path) {
      skipped++;
      continue;
    }
    const name = [track.artist, track.title].filter(Boolean).join(' - ').replace(/[\r\n]+/g, ' ');
    lines.push(`#EXTINF:${Math.round(track.duration || -1)},${name}`);
    lines.push(track.path);
  }
  return { text: lines.join('\r\n') + '\r\n', skipped };
}

/** Playlist name from a file name: "Road Trip.m3u8" → "Road Trip". */
export const playlistNameFromFile = (fileName: string) =>
  fileName.replace(/^.*[\\/]/, '').replace(/\.m3u8?$/i, '').trim() || 'Playlist nhập';
