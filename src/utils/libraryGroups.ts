import type { Track } from '../types';
import { hasTrackCover } from './trackMedia';

export const UNKNOWN_ALBUM = 'Album chưa rõ';
export const UNKNOWN_ARTIST = 'Nghệ sĩ chưa rõ';
export const VARIOUS_ARTISTS = 'Nhiều nghệ sĩ';

export type BrowseTarget =
  | { type: 'album'; album: string }
  | { type: 'artist'; artist: string };

export const displayAlbum = (album?: string | null) => album?.trim() || UNKNOWN_ALBUM;
export const displayArtist = (artist?: string | null) => artist?.trim() || UNKNOWN_ARTIST;

/** Grouping keys ignore case and surrounding spaces, like removeAlbum/removeArtist. */
export const artistKey = (artist?: string | null) => displayArtist(artist).toLowerCase();
export const albumKey = (album?: string | null) => displayAlbum(album).toLowerCase();

export interface AlbumGroup {
  key: string;
  album: string;
  artist: string | null;
  year?: number;
  coverTrack?: Track;
  tracks: Track[];
}

export interface ArtistGroup {
  key: string;
  artist: string;
  coverTrack?: Track;
  tracks: Track[];
}

/** Disc order: track number first (tracks without one go last), then title. */
export const compareAlbumTracks = (a: Track, b: Track) => {
  const na = a.trackNumber && a.trackNumber > 0 ? a.trackNumber : Number.MAX_SAFE_INTEGER;
  const nb = b.trackNumber && b.trackNumber > 0 ? b.trackNumber : Number.MAX_SAFE_INTEGER;
  if (na !== nb) return na - nb;
  return a.title.localeCompare(b.title);
};

export function groupAlbums(tracks: Track[]): AlbumGroup[] {
  const map = new Map<string, AlbumGroup>();
  for (const track of tracks) {
    const key = albumKey(track.album);
    let group = map.get(key);
    if (!group) {
      group = { key, album: displayAlbum(track.album), artist: displayArtist(track.artist), tracks: [] };
      map.set(key, group);
    }
    if (group.artist !== null && artistKey(group.artist) !== artistKey(track.artist)) group.artist = null;
    group.tracks.push(track);
    if (!group.coverTrack && hasTrackCover(track)) group.coverTrack = track;
    if (!group.year && track.year) group.year = track.year;
  }
  for (const group of map.values()) group.tracks.sort(compareAlbumTracks);
  return Array.from(map.values());
}

export function groupArtists(tracks: Track[]): ArtistGroup[] {
  const map = new Map<string, ArtistGroup>();
  for (const track of tracks) {
    const key = artistKey(track.artist);
    let group = map.get(key);
    if (!group) {
      group = { key, artist: displayArtist(track.artist), tracks: [] };
      map.set(key, group);
    }
    group.tracks.push(track);
    if (!group.coverTrack && hasTrackCover(track)) group.coverTrack = track;
  }
  return Array.from(map.values());
}
