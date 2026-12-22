import type { Track } from '../types';

/** Smart playlist do người dùng tự định nghĩa. Mô-đun thuần, không phụ thuộc store. */
export type SmartField =
  | 'rating' | 'genre' | 'year' | 'artist' | 'album' | 'title'
  | 'plays' | 'favorite' | 'quality' | 'dateAdded' | 'duration';

export type SmartOp = 'eq' | 'neq' | 'gte' | 'lte' | 'contains' | 'notContains' | 'is' | 'withinDays';

export interface SmartRule {
  field: SmartField;
  op: SmartOp;
  value: string | number | boolean;
}

export type SmartSort = 'none' | 'rating' | 'plays' | 'dateAdded' | 'title' | 'random';

export interface CustomSmartPlaylist {
  id: string;
  name: string;
  match: 'all' | 'any';
  rules: SmartRule[];
  sort: SmartSort;
  /** 0 = không giới hạn. */
  limit: number;
  createdAt: number;
}

export const CUSTOM_SMART_PREFIX = 'smart-custom-';
export const isCustomSmartId = (id: string | null | undefined): boolean => !!id && id.startsWith(CUSTOM_SMART_PREFIX);

export const FIELD_OPS: Record<SmartField, SmartOp[]> = {
  rating: ['gte', 'lte', 'eq'],
  genre: ['contains', 'notContains', 'eq'],
  year: ['gte', 'lte', 'eq'],
  artist: ['contains', 'notContains', 'eq'],
  album: ['contains', 'notContains', 'eq'],
  title: ['contains', 'notContains'],
  plays: ['gte', 'lte', 'eq'],
  favorite: ['is'],
  quality: ['is'],
  dateAdded: ['withinDays'],
  duration: ['gte', 'lte'],
};

export type QualityTier = 'hires' | 'lossless' | 'lossy';

export function qualityTier(track: Track): QualityTier {
  if (track.isHiRes || (track.bitsPerSample ?? 0) >= 24 || (track.sampleRate ?? 0) >= 88200) return 'hires';
  if (track.isLossless) return 'lossless';
  return 'lossy';
}

const norm = (value: unknown): string => String(value ?? '').toLocaleLowerCase('vi');

function compareNumber(actual: number, op: SmartOp, expected: number): boolean {
  if (!Number.isFinite(expected)) return false;
  switch (op) {
    case 'gte': return actual >= expected;
    case 'lte': return actual <= expected;
    case 'eq': return actual === expected;
    case 'neq': return actual !== expected;
    default: return false;
  }
}

function compareText(actual: string, op: SmartOp, expected: string): boolean {
  const a = norm(actual);
  const e = norm(expected).trim();
  if (!e) return false;
  switch (op) {
    case 'eq': return a === e;
    case 'neq': return a !== e;
    case 'contains': return a.includes(e);
    case 'notContains': return !a.includes(e);
    default: return false;
  }
}

export function matchesRule(track: Track, rule: SmartRule, plays: (id: string) => number, now: number): boolean {
  const { field, op, value } = rule;
  switch (field) {
    case 'rating': return compareNumber(track.rating ?? 0, op, Number(value));
    case 'year': return track.year ? compareNumber(track.year, op, Number(value)) : false;
    case 'plays': return compareNumber(plays(track.id), op, Number(value));
    case 'duration': return compareNumber(track.duration || 0, op, Number(value) * 60);
    case 'genre': return compareText(track.genre ?? '', op, String(value));
    case 'artist': return compareText(track.artist, op, String(value));
    case 'album': return compareText(track.album, op, String(value));
    case 'title': return compareText(track.title, op, String(value));
    case 'favorite': return !!track.isFavorite === (value === true || value === 'true');
    case 'quality': return qualityTier(track) === value;
    case 'dateAdded': {
      const days = Number(value);
      return Number.isFinite(days) && days > 0 && now - (track.dateAdded || 0) <= days * 86_400_000;
    }
    default: return false;
  }
}

/** Số lượt nghe theo id bài. */
export type PlayCounter = (id: string) => number;

function shuffled<T>(items: T[], seed: number): T[] {
  // Xáo trộn xác định theo seed để danh sách không nhảy loạn mỗi lần render.
  const out = items.slice();
  let state = seed >>> 0 || 1;
  for (let i = out.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function matcher(def: Pick<CustomSmartPlaylist, 'match' | 'rules'>, plays: PlayCounter, now: number): (track: Track) => boolean {
  const rules = def.rules.filter((rule) => rule.value !== '' && rule.value !== undefined);
  return (track) => {
    if (track.source === 'radio') return false;
    if (rules.length === 0) return true;
    const test = (rule: SmartRule) => matchesRule(track, rule, plays, now);
    return def.match === 'any' ? rules.some(test) : rules.every(test);
  };
}

/** Whether play counts can change this playlist (otherwise listening never needs to recompute it). */
export function usesPlayCount(def: Pick<CustomSmartPlaylist, 'rules' | 'sort'>): boolean {
  return def.sort === 'plays' || def.rules.some((rule) => rule.field === 'plays');
}

/** Number of tracks in a smart playlist, without building or sorting it. */
export function countSmartPlaylist(
  tracks: readonly Track[],
  def: Pick<CustomSmartPlaylist, 'match' | 'rules' | 'limit'>,
  plays: PlayCounter,
  now = Date.now(),
): number {
  const matches = matcher(def, plays, now);
  let count = 0;
  for (const track of tracks) {
    if (matches(track) && ++count === def.limit) break;
  }
  return count;
}

export function evaluateSmartPlaylist(
  tracks: readonly Track[],
  def: Pick<CustomSmartPlaylist, 'match' | 'rules' | 'sort' | 'limit'>,
  plays: PlayCounter,
  now = Date.now(),
  seed = 1,
): Track[] {
  let result = tracks.filter(matcher(def, plays, now));
  switch (def.sort) {
    case 'rating': result = result.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)); break;
    case 'plays': result = result.sort((a, b) => plays(b.id) - plays(a.id)); break;
    case 'dateAdded': result = result.sort((a, b) => (b.dateAdded || 0) - (a.dateAdded || 0)); break;
    case 'title': result = result.sort((a, b) => a.title.localeCompare(b.title, 'vi')); break;
    case 'random': result = shuffled(result, seed); break;
    default: break;
  }
  return def.limit > 0 ? result.slice(0, def.limit) : result;
}

/** Làm sạch dữ liệu đọc từ localStorage hoặc tệp sao lưu. */
export function sanitizeSmartPlaylists(input: unknown): CustomSmartPlaylist[] {
  if (!Array.isArray(input)) return [];
  const sorts: SmartSort[] = ['none', 'rating', 'plays', 'dateAdded', 'title', 'random'];
  const out: CustomSmartPlaylist[] = [];
  for (const raw of input.slice(0, 100)) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== 'string' || !item.id.startsWith(CUSTOM_SMART_PREFIX) || typeof item.name !== 'string') continue;
    const rules: SmartRule[] = [];
    for (const r of Array.isArray(item.rules) ? item.rules.slice(0, 20) : []) {
      if (!r || typeof r !== 'object') continue;
      const rule = r as Record<string, unknown>;
      const field = rule.field as SmartField;
      const op = rule.op as SmartOp;
      if (!(field in FIELD_OPS) || !FIELD_OPS[field].includes(op)) continue;
      const value = rule.value;
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue;
      rules.push({ field, op, value: typeof value === 'string' ? value.slice(0, 200) : value });
    }
    out.push({
      id: item.id,
      name: item.name.slice(0, 80) || 'Smart playlist',
      match: item.match === 'any' ? 'any' : 'all',
      rules,
      sort: sorts.includes(item.sort as SmartSort) ? (item.sort as SmartSort) : 'none',
      limit: Number.isFinite(item.limit) ? Math.max(0, Math.min(5000, Math.floor(item.limit as number))) : 0,
      createdAt: Number.isFinite(item.createdAt) ? (item.createdAt as number) : Date.now(),
    });
  }
  return out;
}
