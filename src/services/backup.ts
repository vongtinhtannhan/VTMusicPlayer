import type { Playlist, Track } from '../types';
import { sanitizeSmartPlaylists, type CustomSmartPlaylist } from './smartRules';

/**
 * Sao lưu / khôi phục dữ liệu người dùng (không gồm tệp nhạc và ảnh bìa).
 * Id bài hát là ngẫu nhiên theo từng lần nhập, nên bản sao lưu nhận diện bài bằng
 * đường dẫn tệp (ưu tiên) hoặc dấu vân tay tiêu đề + nghệ sĩ + album + thời lượng.
 * Mô-đun thuần: không đụng store hay IndexedDB.
 */
export const BACKUP_FORMAT = 'vt-music-backup';
export const BACKUP_VERSION = 1;

/** Khóa localStorage được sao lưu. Cố ý loại cấu hình Subsonic và Scrobble (chứa mật khẩu / session). */
export const BACKUP_SETTING_KEYS = [
  'vt_music_prefs',
  'vt_music_favorite_albums',
  'vt_music_radio_stations',
  'vt_music_radio_meta',
  'vt_now_playing_cover_style',
  'vt_desktop_lyric_settings',
  'vt_music_play_modes',
  'vt-songs-sort',
] as const;

/** Khóa IndexedDB (idb-keyval, kho mặc định) được sao lưu, kèm kiểu dữ liệu phải có. */
const DB_SETTINGS: Record<string, 'object' | 'array' | 'boolean'> = {
  vt_music_equalizer: 'object',
  vt_music_audio_effects: 'object',
  vt_music_peq: 'object',
  vt_music_floating_lyric_settings: 'object',
  vt_music_lyrics_translation_enabled: 'boolean',
  vt_music_lyrics_fallback_sources: 'boolean',
  vt_music_podcast_channels: 'array',
  vt_music_podcast_positions: 'object',
  vt_music_podcast_completed: 'object',
};
/** Tiến độ nghe từng tập podcast: mỗi tập một khóa. */
const PODCAST_PROGRESS_PREFIX = 'vt_music_podcast_progress_';

/** Khóa IndexedDB có được sao lưu / khôi phục không. */
export const isBackupDbKey = (key: unknown): key is string =>
  typeof key === 'string' && (Object.hasOwn(DB_SETTINGS, key) || key.startsWith(PODCAST_PROGRESS_PREFIX));

const EQ_BANDS = 10;
const EQ_LIMIT_DB = 12;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Giá trị đã kiểm tra, hoặc undefined nếu không dùng được (tệp hỏng hay bị sửa tay). */
function cleanDbSetting(key: string, value: unknown): unknown {
  const shape = DB_SETTINGS[key] ?? 'object';
  if (shape === 'boolean') return typeof value === 'boolean' ? value : undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value) !== (shape === 'array')) return undefined;
  if (key === 'vt_music_podcast_channels') {
    return (value as Array<{ id?: unknown; episodes?: unknown } | null>)
      .filter((channel) => typeof channel?.id === 'string' && Array.isArray(channel.episodes));
  }
  if (key === 'vt_music_equalizer') {
    const { gains } = value as { gains?: unknown };
    if (!Array.isArray(gains) || gains.length !== EQ_BANDS) return undefined;
    return { ...value, gains: gains.map((gain) => finite(gain) ? Math.max(-EQ_LIMIT_DB, Math.min(EQ_LIMIT_DB, gain)) : 0) };
  }
  if (key === 'vt_music_audio_effects') {
    const cleaned: Record<string, unknown> = { ...value };
    for (const name of ['tubeDrive', 'spatialWidth']) {
      const level = cleaned[name];
      if (finite(level)) cleaned[name] = Math.max(0, Math.min(100, level));
      else delete cleaned[name];
    }
    return cleaned;
  }
  return value;
}

/** Các trường người dùng có thể đã chỉnh trên từng bài. */
const USER_FIELDS = [
  'isFavorite', 'favoritedAt', 'rating',
  'title', 'artist', 'album', 'genre', 'year', 'trackNumber',
] as const;
/** Với bài Subsonic, thẻ do máy chủ quyết định nên chỉ giữ đánh giá của người dùng. */
const REMOTE_USER_FIELDS = ['isFavorite', 'favoritedAt', 'rating'] as const;

export interface BackupTrack {
  key: string;
  /** Khóa dự phòng khi đường dẫn thay đổi (ổ đĩa khác). */
  fallbackKey: string;
  fields: Partial<Pick<Track, typeof USER_FIELDS[number]>>;
  localLrcText?: string;
}

export interface BackupPlaylist {
  id: string;
  name: string;
  description?: string;
  createdAt: number;
  updatedAt: number;
  refs: Array<{ key: string; fallbackKey: string }>;
}

export interface LibraryBackup {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: number;
  appVersion?: string;
  tracks: BackupTrack[];
  playlists: BackupPlaylist[];
  smartPlaylists: CustomSmartPlaylist[];
  settings: Record<string, string>;
  /** Cài đặt nằm trong IndexedDB (có từ bản 1.3.8; tệp cũ không có). */
  dbSettings: Record<string, unknown>;
  /** Số mục playlist không sao lưu được (bài đã mất hoặc không thuộc thư viện). */
  omittedEntries?: number;
}

export function trackKey(track: Track): string {
  // Id Subsonic chứa địa chỉ máy chủ và tên đăng nhập; chỉ giữ id bài trên máy chủ.
  if (track.source === 'subsonic') return `s:${track.id.split(':').at(-1)!.replace(/^subsonic_/, '')}`;
  return track.path ? `p:${track.path.toLowerCase()}` : fallbackKey(track);
}

export function fallbackKey(track: Track): string {
  const norm = (value: string | undefined) => (value ?? '').trim().toLowerCase();
  return `${track.source === 'subsonic' ? 'sf' : 'f'}:${norm(track.title)}|${norm(track.artist)}|${norm(track.album)}|${Math.round(track.duration || 0)}`;
}

const isBackedUp = (track: Track) => track.source === 'local' || track.source === 'subsonic';

export function buildBackup(
  tracks: readonly Track[],
  playlists: readonly Playlist[],
  smartPlaylists: readonly CustomSmartPlaylist[],
  settings: Record<string, string>,
  appVersion?: string,
  now = Date.now(),
  dbSettings: Record<string, unknown> = {},
): LibraryBackup {
  const byId = new Map(tracks.map((track) => [track.id, track]));
  const backupTracks: BackupTrack[] = [];
  for (const track of tracks) {
    if (!isBackedUp(track)) continue;
    const remote = track.source === 'subsonic';
    const fields: BackupTrack['fields'] = {};
    for (const name of remote ? REMOTE_USER_FIELDS : USER_FIELDS) {
      const value = track[name];
      if (value !== undefined && value !== null && value !== '') (fields as Record<string, unknown>)[name] = value;
    }
    const entry: BackupTrack = { key: trackKey(track), fallbackKey: fallbackKey(track), fields };
    if (track.localLrcText) entry.localLrcText = track.localLrcText;
    // Danh mục trên máy chủ có thể rất lớn; bài chưa được chấm hay sửa thì không có gì để giữ.
    if (remote && !fields.isFavorite && !fields.rating && !entry.localLrcText) continue;
    backupTracks.push(entry);
  }
  let omittedEntries = 0;
  const backupPlaylists: BackupPlaylist[] = playlists.map((playlist) => ({
    id: playlist.id,
    name: playlist.name,
    description: playlist.description,
    createdAt: playlist.createdAt,
    updatedAt: playlist.updatedAt,
    refs: playlist.trackIds.flatMap((id) => {
      const track = byId.get(id);
      if (track && isBackedUp(track)) return [{ key: trackKey(track), fallbackKey: fallbackKey(track) }];
      omittedEntries++;
      return [];
    }),
  }));
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: now,
    appVersion,
    tracks: backupTracks,
    playlists: backupPlaylists,
    smartPlaylists: [...smartPlaylists],
    settings,
    dbSettings,
    omittedEntries,
  };
}

/** Kiểm tra và làm sạch dữ liệu đọc từ tệp. Ném lỗi (tiếng Việt) nếu không phải bản sao lưu hợp lệ. */
export function parseBackup(text: string): LibraryBackup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Tệp không phải JSON hợp lệ.');
  }
  const raw = data as Partial<LibraryBackup> | null;
  if (!raw || typeof raw !== 'object' || raw.format !== BACKUP_FORMAT) throw new Error('Đây không phải tệp sao lưu của VT Music Player.');
  if (typeof raw.version !== 'number' || raw.version > BACKUP_VERSION) throw new Error('Tệp sao lưu được tạo bởi phiên bản mới hơn của ứng dụng.');
  const str = (value: unknown, max = 500) => (typeof value === 'string' ? value.slice(0, max) : undefined);
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

  const tracks: BackupTrack[] = [];
  for (const item of Array.isArray(raw.tracks) ? raw.tracks : []) {
    if (!item || typeof item.key !== 'string') continue;
    const f = (item.fields ?? {}) as Record<string, unknown>;
    const fields: BackupTrack['fields'] = {};
    if (typeof f.isFavorite === 'boolean') fields.isFavorite = f.isFavorite;
    if (num(f.favoritedAt) !== undefined) fields.favoritedAt = num(f.favoritedAt);
    const rating = num(f.rating);
    if (rating !== undefined && rating >= 1 && rating <= 5) fields.rating = Math.round(rating);
    for (const name of ['title', 'artist', 'album', 'genre'] as const) {
      const value = str(f[name], 300);
      if (value) fields[name] = value;
    }
    if (num(f.year) !== undefined) fields.year = num(f.year);
    if (num(f.trackNumber) !== undefined) fields.trackNumber = num(f.trackNumber);
    tracks.push({
      key: item.key.slice(0, 2000),
      fallbackKey: typeof item.fallbackKey === 'string' ? item.fallbackKey.slice(0, 2000) : '',
      fields,
      localLrcText: str(item.localLrcText, 500_000),
    });
  }

  const playlists: BackupPlaylist[] = [];
  for (const item of Array.isArray(raw.playlists) ? raw.playlists : []) {
    if (!item || typeof item.id !== 'string' || typeof item.name !== 'string') continue;
    playlists.push({
      id: item.id.slice(0, 100),
      name: item.name.slice(0, 200),
      description: str(item.description, 1000),
      createdAt: num(item.createdAt) ?? Date.now(),
      updatedAt: num(item.updatedAt) ?? Date.now(),
      refs: (Array.isArray(item.refs) ? item.refs : []).flatMap((ref) =>
        ref && typeof ref.key === 'string'
          ? [{ key: ref.key.slice(0, 2000), fallbackKey: typeof ref.fallbackKey === 'string' ? ref.fallbackKey.slice(0, 2000) : '' }]
          : []),
    });
  }

  const settings: Record<string, string> = {};
  const allowed = new Set<string>(BACKUP_SETTING_KEYS);
  if (raw.settings && typeof raw.settings === 'object') {
    for (const [key, value] of Object.entries(raw.settings)) {
      if (allowed.has(key) && typeof value === 'string' && value.length < 2_000_000) settings[key] = value;
    }
  }

  const dbSettings: Record<string, unknown> = {};
  if (raw.dbSettings && typeof raw.dbSettings === 'object') {
    for (const [key, value] of Object.entries(raw.dbSettings)) {
      const cleaned = isBackupDbKey(key) ? cleanDbSetting(key, value) : undefined;
      if (cleaned !== undefined) dbSettings[key] = cleaned;
    }
  }

  return {
    format: BACKUP_FORMAT,
    version: raw.version,
    createdAt: num(raw.createdAt) ?? Date.now(),
    appVersion: str(raw.appVersion, 40),
    tracks,
    playlists,
    smartPlaylists: sanitizeSmartPlaylists(raw.smartPlaylists),
    settings,
    dbSettings,
  };
}

export interface RestoreResult {
  tracks: Track[];
  playlists: Playlist[];
  matchedTracks: number;
  unmatchedTracks: number;
  playlistsAdded: number;
  playlistsMerged: number;
  missingPlaylistEntries: number;
}

/**
 * Áp dụng bản sao lưu lên thư viện hiện tại (chế độ gộp):
 * - thông tin người dùng của bài khớp được ghi đè bằng bản sao lưu;
 * - playlist cùng id được gộp thêm bài còn thiếu, playlist mới được thêm;
 * - bài không còn trong thư viện bị bỏ qua và được đếm lại.
 */
export function applyBackup(tracks: readonly Track[], playlists: readonly Playlist[], backup: LibraryBackup): RestoreResult {
  const byKey = new Map<string, Track>();
  const byFallback = new Map<string, Track>();
  for (const track of tracks) {
    if (!isBackedUp(track)) continue;
    if (track.path || track.source === 'subsonic') byKey.set(trackKey(track), track);
    if (!byFallback.has(fallbackKey(track))) byFallback.set(fallbackKey(track), track);
  }
  // Tên/nghệ sĩ có thể đã được người dùng sửa, nên cũng lập chỉ mục theo bản gốc không cần thiết:
  // dự phòng chỉ dùng khi đường dẫn không khớp.
  const resolve = (ref: { key: string; fallbackKey: string }): Track | undefined =>
    byKey.get(ref.key) ?? (ref.fallbackKey ? byFallback.get(ref.fallbackKey) : undefined) ?? byFallback.get(ref.key);

  const patches = new Map<string, BackupTrack>();
  let unmatched = 0;
  for (const entry of backup.tracks) {
    const track = resolve(entry);
    if (track) patches.set(track.id, entry);
    else unmatched++;
  }
  const nextTracks = tracks.map((track) => {
    const patch = patches.get(track.id);
    if (!patch) return track;
    const next: Track = { ...track, ...patch.fields };
    if (patch.localLrcText && !track.localLrcText) next.localLrcText = patch.localLrcText;
    return next;
  });

  const existing = new Map(playlists.map((playlist) => [playlist.id, playlist]));
  const merged = new Map(existing);
  let added = 0;
  let mergedCount = 0;
  let missing = 0;
  for (const entry of backup.playlists) {
    const ids: string[] = [];
    for (const ref of entry.refs) {
      const track = resolve(ref);
      if (track) ids.push(track.id);
      else missing++;
    }
    const current = existing.get(entry.id);
    if (current) {
      const union = [...new Set([...current.trackIds, ...ids])];
      if (union.length !== current.trackIds.length) {
        merged.set(entry.id, { ...current, trackIds: union, updatedAt: Date.now() });
        mergedCount++;
      }
    } else {
      merged.set(entry.id, {
        id: entry.id,
        name: entry.name,
        description: entry.description,
        trackIds: [...new Set(ids)],
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      });
      added++;
    }
  }

  return {
    tracks: nextTracks,
    playlists: [...merged.values()],
    matchedTracks: patches.size,
    unmatchedTracks: unmatched,
    playlistsAdded: added,
    playlistsMerged: mergedCount,
    missingPlaylistEntries: missing,
  };
}
