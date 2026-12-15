import { getMany } from 'idb-keyval';
import type { Playlist, Track } from '../types';

export interface LibrarySnapshot {
  tracks: Track[];
  playlists: Playlist[];
}

interface TrackRecord {
  id: string;
  localPath?: string;
  track: Track;
}

const DATABASE = 'vt-music-library';
const LEGACY_KEYS = ['vt_music_tracks', 'vt_music_playlists'];
const TRACKS = 'tracks';
const SETTINGS = 'settings';
const ORDER = 'track-order';
const PLAYLISTS = 'playlists';
let opening: Promise<IDBDatabase> | undefined;

function openLibrary(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(TRACKS, { keyPath: 'id' }).createIndex('localPath', 'localPath');
      request.result.createObjectStore(SETTINGS);
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); opening = undefined; };
      resolve(db);
    };
  }).catch((error) => { opening = undefined; throw error; });
  return opening;
}

function settled(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Library transaction aborted.'));
  });
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function trackRecord(track: Track): TrackRecord {
  const { fileHandle: _file, queueEntryId: _queue, ...record } = track;
  if (record.source === 'subsonic') {
    record.url = '';
    record.coverUrl = '';
    record.coverArtId ||= record.id.replace(/^subsonic_/, '');
  }
  return { id: record.id, localPath: record.source === 'local' ? record.path : undefined, track: record };
}

async function readSnapshot(db: IDBDatabase): Promise<LibrarySnapshot | null> {
  const tx = db.transaction([TRACKS, SETTINGS]);
  const settings = tx.objectStore(SETTINGS);
  const [records, order, playlists] = await Promise.all([
    result<TrackRecord[]>(tx.objectStore(TRACKS).getAll()),
    result<string[] | undefined>(settings.get(ORDER)),
    result<Playlist[] | undefined>(settings.get(PLAYLISTS)),
  ]);
  if (!order) return null;
  const byId = new Map(records.map(({ id, track }) => [id, track]));
  return {
    tracks: order.flatMap((id) => {
      const track = byId.get(id);
      return track ? [track] : [];
    }),
    playlists: playlists ?? [],
  };
}

export async function loadLibraryRecords(): Promise<LibrarySnapshot> {
  const db = await openLibrary();
  const existing = await readSnapshot(db);
  if (existing) return existing;
  const [tracks, playlists] = await getMany<Track[] | Playlist[]>(LEGACY_KEYS) as [Track[] | undefined, Playlist[] | undefined];
  const tx = db.transaction([TRACKS, SETTINGS], 'readwrite', { durability: 'strict' });
  const done = settled(tx);
  const settings = tx.objectStore(SETTINGS);
  const marker = settings.get(ORDER);
  marker.onsuccess = () => {
    if (marker.result !== undefined) return;
    try {
      const rows = tx.objectStore(TRACKS);
      for (const track of tracks ?? []) rows.put(trackRecord(track));
      settings.put((tracks ?? []).map(({ id }) => id), ORDER);
      settings.put(playlists ?? [], PLAYLISTS);
    } catch {
      tx.abort();
    }
  };
  // The legacy data remains in place. An aborted transaction can be retried.
  await done;
  const migrated = await readSnapshot(db);
  if (!migrated) throw new Error('Library migration did not commit.');
  return migrated;
}

export async function writeLibraryRecords(previous: LibrarySnapshot, next: LibrarySnapshot): Promise<void> {
  if (previous.tracks === next.tracks && previous.playlists === next.playlists) return;
  const db = await openLibrary();
  const tx = db.transaction([TRACKS, SETTINGS], 'readwrite', { durability: 'strict' });
  const done = settled(tx);
  try {
    if (previous.tracks !== next.tracks) {
      const rows = tx.objectStore(TRACKS);
      const old = new Map(previous.tracks.map((track) => [track.id, track]));
      const ids = next.tracks.map(({ id }) => id);
      for (const track of next.tracks) {
        if (old.get(track.id) !== track) rows.put(trackRecord(track));
        old.delete(track.id);
      }
      for (const id of old.keys()) rows.delete(id);
      if (previous.tracks.length !== ids.length || ids.some((id, index) => id !== previous.tracks[index].id)) {
        tx.objectStore(SETTINGS).put(ids, ORDER);
      }
    }
    if (previous.playlists !== next.playlists) tx.objectStore(SETTINGS).put(next.playlists, PLAYLISTS);
  } catch (error) {
    tx.abort();
    await done.catch(() => {});
    throw error;
  }
  await done;
}
