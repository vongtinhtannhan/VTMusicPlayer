import { getMany, keys, setMany } from 'idb-keyval';
import { buildBackup, BACKUP_SETTING_KEYS, isBackupDbKey, parseBackup, type RestoreResult } from './backup';
import { useLibraryStore, flushLibrary } from '../stores/useLibraryStore';
import { useSmartPlaylistStore } from '../stores/useSmartPlaylistStore';

/** Phần phụ thuộc trình duyệt / store của tính năng sao lưu; logic thuần nằm trong backup.ts. */
function readSettings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of BACKUP_SETTING_KEYS) {
    try {
      const value = localStorage.getItem(key);
      if (value !== null) out[key] = value;
    } catch { /* bỏ qua khóa không đọc được */ }
  }
  return out;
}

async function readDbSettings(): Promise<Record<string, unknown>> {
  const wanted = (await keys()).filter(isBackupDbKey);
  const values = await getMany(wanted);
  return Object.fromEntries(wanted.map((key, i) => [key, values[i]]).filter(([, value]) => value !== undefined));
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportLibraryBackup(): Promise<{ tracks: number; playlists: number; omittedEntries: number }> {
  await useLibraryStore.getState().initLibrary();
  const { tracks, playlists } = useLibraryStore.getState();
  const backup = buildBackup(tracks, playlists, useSmartPlaylistStore.getState().items, readSettings(), __APP_VERSION__, undefined, await readDbSettings());
  const stamp = new Date().toISOString().slice(0, 10);
  download(`vt-music-sao-luu-${stamp}.json`, JSON.stringify(backup));
  return { tracks: backup.tracks.length, playlists: backup.playlists.length, omittedEntries: backup.omittedEntries ?? 0 };
}

export interface ImportSummary extends Pick<RestoreResult, 'matchedTracks' | 'unmatchedTracks' | 'playlistsAdded' | 'playlistsMerged' | 'missingPlaylistEntries'> {
  settingsRestored: number;
  smartPlaylists: number;
}

/** Khôi phục: gộp thông tin bài + playlist, ghi lại cài đặt. Cần tải lại ứng dụng để cài đặt có hiệu lực. */
export async function importLibraryBackup(file: File): Promise<ImportSummary> {
  if (file.size > 100 * 1024 * 1024) throw new Error('Tệp sao lưu quá lớn.');
  const backup = parseBackup(await file.text());
  const result = await useLibraryStore.getState().restoreFromBackup(backup);
  await flushLibrary();

  const smart = useSmartPlaylistStore.getState();
  const known = new Set(smart.items.map((item) => item.id));
  const incoming = backup.smartPlaylists.filter((item) => !known.has(item.id));
  if (incoming.length) smart.replaceAll([...smart.items, ...incoming]);

  let restored = 0;
  for (const [key, value] of Object.entries(backup.settings)) {
    try { localStorage.setItem(key, value); restored++; } catch { /* hết dung lượng */ }
  }
  const dbEntries = Object.entries(backup.dbSettings);
  if (dbEntries.length) await setMany(dbEntries);
  return {
    matchedTracks: result.matchedTracks,
    unmatchedTracks: result.unmatchedTracks,
    playlistsAdded: result.playlistsAdded,
    playlistsMerged: result.playlistsMerged,
    missingPlaylistEntries: result.missingPlaylistEntries,
    settingsRestored: restored + dbEntries.length,
    smartPlaylists: incoming.length,
  };
}

