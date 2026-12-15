// Phân tích thống kê nghe nhạc: thuần hàm, không phụ thuộc store để dễ kiểm thử.

export interface PlayEvent {
  /** Thời điểm bắt đầu tính lượt nghe (ms). */
  t: number;
  id: string;
  title: string;
  artist: string;
  album?: string;
  genre?: string;
  /** Số giây đã nghe trong lượt này. */
  sec: number;
}

export interface TrackStatLike {
  id: string;
  title: string;
  artist: string;
  album?: string;
  coverUrl?: string;
  coverId?: string;
  count: number;
  lastPlayed: number;
}

export interface StatsSnapshot<T extends TrackStatLike = TrackStatLike> {
  totalPlays: number;
  totalSeconds: number;
  trackMap: Record<string, T>;
  artistMap: Record<string, number>;
  history: PlayEvent[];
}

export type StatsRange = '7d' | '30d' | '365d' | 'all';

export const HISTORY_LIMIT = 30000;
const DAY_MS = 86_400_000;

export interface RankedItem {
  name: string;
  subtitle?: string;
  plays: number;
  seconds: number;
}

export interface Insights {
  plays: number;
  seconds: number;
  distinctTracks: number;
  distinctArtists: number;
  activeDays: number;
  avgSecondsPerActiveDay: number;
  avgSecondsPerPlay: number;
  currentStreak: number;
  longestStreak: number;
  byHour: number[]; // 24
  byWeekday: number[]; // 7, 0 = Chủ nhật
  peakHour: number | null;
  peakWeekday: number | null;
  /** Lượt nghe theo ngày, cũ → mới, phủ đúng số ngày của khoảng (tối đa 30 cột cuối). */
  daily: Array<{ day: string; plays: number; seconds: number }>;
  topTracks: Array<RankedItem & { id: string }>;
  topArtists: RankedItem[];
  topAlbums: RankedItem[];
  topGenres: RankedItem[];
  /** Tỉ lệ lượt nghe vào ban đêm (22h–5h). */
  nightShare: number;
}

export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function rangeStart(range: StatsRange, now: number): number {
  if (range === 'all') return 0;
  const days = range === '7d' ? 7 : range === '30d' ? 30 : 365;
  return startOfDay(now) - (days - 1) * DAY_MS;
}

function rank(map: Map<string, RankedItem>, limit: number): RankedItem[] {
  return [...map.values()]
    .sort((a, b) => b.plays - a.plays || b.seconds - a.seconds || a.name.localeCompare(b.name))
    .slice(0, limit);
}

function bump(map: Map<string, RankedItem>, key: string, name: string, subtitle: string | undefined, sec: number) {
  const item = map.get(key);
  if (item) {
    item.plays += 1;
    item.seconds += sec;
  } else {
    map.set(key, { name, subtitle, plays: 1, seconds: sec });
  }
}

export function computeInsights(history: readonly PlayEvent[], range: StatsRange, now = Date.now(), limit = 8): Insights {
  const from = rangeStart(range, now);
  const events = history.filter((e) => e.t >= from && e.t <= now + DAY_MS);

  const byHour = new Array<number>(24).fill(0);
  const byWeekday = new Array<number>(7).fill(0);
  const days = new Map<string, { plays: number; seconds: number }>();
  const tracks = new Map<string, RankedItem & { id: string }>();
  const artists = new Map<string, RankedItem>();
  const albums = new Map<string, RankedItem>();
  const genres = new Map<string, RankedItem>();
  let seconds = 0;
  let night = 0;

  for (const e of events) {
    const date = new Date(e.t);
    const hour = date.getHours();
    byHour[hour] += 1;
    byWeekday[date.getDay()] += 1;
    if (hour >= 22 || hour < 5) night += 1;
    seconds += e.sec;
    const key = dayKey(e.t);
    const day = days.get(key) || { plays: 0, seconds: 0 };
    day.plays += 1;
    day.seconds += e.sec;
    days.set(key, day);

    const track = tracks.get(e.id);
    if (track) {
      track.plays += 1;
      track.seconds += e.sec;
    } else {
      tracks.set(e.id, { id: e.id, name: e.title, subtitle: e.artist, plays: 1, seconds: e.sec });
    }
    bump(artists, (e.artist || '').toLowerCase(), e.artist || 'Nghệ sĩ chưa rõ', undefined, e.sec);
    if (e.album) bump(albums, `${e.album.toLowerCase()}\u0000${(e.artist || '').toLowerCase()}`, e.album, e.artist, e.sec);
    if (e.genre) bump(genres, e.genre.toLowerCase(), e.genre, undefined, e.sec);
  }

  // Chuỗi ngày nghe liên tiếp.
  const sortedDays = [...days.keys()].sort();
  let longest = 0;
  let run = 0;
  let prev = 0;
  for (const key of sortedDays) {
    const [y, m, d] = key.split('-').map(Number);
    const stamp = new Date(y, m - 1, d).getTime();
    run = prev && Math.round((stamp - prev) / DAY_MS) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = stamp;
  }
  // Chuỗi hiện tại: tính lùi từ hôm nay (hoặc hôm qua nếu hôm nay chưa nghe).
  let current = 0;
  let cursor = startOfDay(now);
  if (!days.has(dayKey(cursor))) cursor -= DAY_MS;
  while (days.has(dayKey(cursor))) {
    current += 1;
    cursor -= DAY_MS;
  }

  const chartDays = Math.min(30, range === '7d' ? 7 : 30);
  const daily: Insights['daily'] = [];
  for (let i = chartDays - 1; i >= 0; i--) {
    const key = dayKey(startOfDay(now) - i * DAY_MS);
    const day = days.get(key);
    daily.push({ day: key, plays: day?.plays ?? 0, seconds: day?.seconds ?? 0 });
  }

  const peak = (arr: number[]) => {
    const max = Math.max(...arr);
    return max > 0 ? arr.indexOf(max) : null;
  };

  return {
    plays: events.length,
    seconds,
    distinctTracks: tracks.size,
    distinctArtists: artists.size,
    activeDays: days.size,
    avgSecondsPerActiveDay: days.size ? seconds / days.size : 0,
    avgSecondsPerPlay: events.length ? seconds / events.length : 0,
    currentStreak: current,
    longestStreak: longest,
    byHour,
    byWeekday,
    peakHour: peak(byHour),
    peakWeekday: peak(byWeekday),
    daily,
    topTracks: ([...tracks.values()] as Array<RankedItem & { id: string }>)
      .sort((a, b) => b.plays - a.plays || b.seconds - a.seconds)
      .slice(0, limit),
    topArtists: rank(artists, limit),
    topAlbums: rank(albums, limit),
    topGenres: rank(genres, limit),
    nightShare: events.length ? night / events.length : 0,
  };
}

// ---------- Xuất / nhập ----------

export const STATS_FILE_FORMAT = 'vt-music-stats';
export const STATS_FILE_VERSION = 2;

export function serializeStats(snapshot: StatsSnapshot, now = Date.now()): string {
  const { totalPlays, totalSeconds, trackMap, artistMap, history } = snapshot;
  // Không xuất dữ liệu ảnh; chỉ giữ URL từ xa / mã ảnh.
  const safeTracks: Record<string, TrackStatLike> = {};
  for (const [id, stat] of Object.entries(trackMap)) {
    safeTracks[id] = { ...stat, coverUrl: /^https?:/i.test(stat.coverUrl || '') ? stat.coverUrl : '' };
  }
  return JSON.stringify({
    format: STATS_FILE_FORMAT,
    version: STATS_FILE_VERSION,
    exportedAt: new Date(now).toISOString(),
    totalPlays,
    totalSeconds,
    trackMap: safeTracks,
    artistMap,
    history,
  });
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Đọc và kiểm tra tệp thống kê; ném lỗi tiếng Việt nếu không hợp lệ. */
export function parseStatsFile(text: string): StatsSnapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Tệp không phải JSON hợp lệ.');
  }
  const obj = raw as Record<string, unknown> | null;
  if (!obj || typeof obj !== 'object' || obj.format !== STATS_FILE_FORMAT) {
    throw new Error('Đây không phải tệp thống kê của VT Music Player.');
  }
  if (num(obj.version) > STATS_FILE_VERSION) {
    throw new Error('Tệp được tạo bởi phiên bản mới hơn. Hãy cập nhật ứng dụng.');
  }

  const trackMap: Record<string, TrackStatLike> = {};
  const rawTracks = (obj.trackMap && typeof obj.trackMap === 'object' ? obj.trackMap : {}) as Record<string, Record<string, unknown>>;
  for (const [id, s] of Object.entries(rawTracks)) {
    if (!s || typeof s !== 'object') continue;
    trackMap[id] = {
      id,
      title: str(s.title),
      artist: str(s.artist),
      album: str(s.album) || undefined,
      coverUrl: /^https?:/i.test(str(s.coverUrl)) ? str(s.coverUrl) : '',
      coverId: str(s.coverId) || undefined,
      count: Math.floor(num(s.count)),
      lastPlayed: num(s.lastPlayed),
    };
  }

  const artistMap: Record<string, number> = {};
  const rawArtists = (obj.artistMap && typeof obj.artistMap === 'object' ? obj.artistMap : {}) as Record<string, unknown>;
  for (const [name, count] of Object.entries(rawArtists)) artistMap[name] = Math.floor(num(count));

  const history: PlayEvent[] = [];
  if (Array.isArray(obj.history)) {
    for (const e of obj.history as Array<Record<string, unknown>>) {
      if (!e || typeof e !== 'object' || !num(e.t) || !str(e.id)) continue;
      history.push({
        t: num(e.t),
        id: str(e.id),
        title: str(e.title),
        artist: str(e.artist),
        album: str(e.album) || undefined,
        genre: str(e.genre) || undefined,
        sec: num(e.sec),
      });
    }
  }

  return {
    totalPlays: Math.floor(num(obj.totalPlays)),
    totalSeconds: num(obj.totalSeconds),
    trackMap,
    artistMap,
    history: history.slice(-HISTORY_LIMIT),
  };
}

/**
 * Gộp hai bộ thống kê theo kiểu "lấy giá trị lớn hơn": nhập lại cùng một bản sao lưu
 * không làm số liệu tăng gấp đôi. Lịch sử được hợp nhất và loại trùng.
 */
export function mergeStats<T extends TrackStatLike>(current: StatsSnapshot<T>, incoming: StatsSnapshot<T>): StatsSnapshot<T> {
  const trackMap: Record<string, T> = { ...current.trackMap };
  for (const [id, stat] of Object.entries(incoming.trackMap)) {
    const mine = trackMap[id];
    if (!mine) {
      trackMap[id] = stat;
    } else {
      trackMap[id] = {
        ...(stat.lastPlayed > mine.lastPlayed ? stat : mine),
        count: Math.max(mine.count, stat.count),
        lastPlayed: Math.max(mine.lastPlayed, stat.lastPlayed),
        coverUrl: mine.coverUrl || stat.coverUrl,
        coverId: mine.coverId || stat.coverId,
      };
    }
  }

  const artistMap: Record<string, number> = { ...current.artistMap };
  for (const [name, count] of Object.entries(incoming.artistMap)) {
    artistMap[name] = Math.max(artistMap[name] || 0, count);
  }

  const seen = new Set<string>();
  const history: PlayEvent[] = [];
  for (const e of [...current.history, ...incoming.history]) {
    const key = `${e.t}|${e.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    history.push(e);
  }
  history.sort((a, b) => a.t - b.t);

  return {
    totalPlays: Math.max(current.totalPlays, incoming.totalPlays),
    totalSeconds: Math.max(current.totalSeconds, incoming.totalSeconds),
    trackMap,
    artistMap,
    history: history.slice(-HISTORY_LIMIT),
  };
}

function csvCell(value: string | number | undefined): string {
  const text = String(value ?? '');
  // Chống chèn công thức khi mở bằng Excel.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function historyToCsv(history: readonly PlayEvent[]): string {
  const rows = ['Thời gian,Bài hát,Nghệ sĩ,Album,Thể loại,Giây đã nghe'];
  for (const e of history) {
    rows.push([
      new Date(e.t).toISOString(), e.title, e.artist, e.album, e.genre, Math.round(e.sec),
    ].map(csvCell).join(','));
  }
  return '﻿' + rows.join('\r\n');
}
