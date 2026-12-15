import type { Track } from '../types';

/**
 * Chọn bài tiếp theo khi hàng đợi đã hết (tự phát tiếp). Chỉ dùng dữ liệu cục bộ:
 * ưu tiên cùng nghệ sĩ, rồi cùng thể loại, rồi cùng album/mọi bài; bỏ qua bài đã có trong hàng đợi.
 * Bài có nhiều sao và được yêu thích có trọng số cao hơn. `rng` trả về số trong [0, 1).
 */
export function pickRelatedTrack(
  library: readonly Track[],
  current: Track | null,
  excludeIds: ReadonlySet<string>,
  rng: () => number = Math.random,
): Track | null {
  const pool = library.filter((track) =>
    track.source === 'local' && !track.isLiveStream && !excludeIds.has(track.id) && (track.rating ?? 3) >= 2);
  if (pool.length === 0) return null;

  const norm = (value: string | undefined) => (value ?? '').trim().toLocaleLowerCase();
  const artist = norm(current?.artist);
  const genre = norm(current?.genre);
  const sameArtist = artist ? pool.filter((track) => norm(track.artist) === artist) : [];
  const sameGenre = genre ? pool.filter((track) => norm(track.genre) === genre) : [];
  const group = sameArtist.length > 0 && rng() < 0.6 ? sameArtist : sameGenre.length > 0 ? sameGenre : pool;

  const weight = (track: Track) => 1 + (track.rating ? track.rating - 2 : 0) + (track.isFavorite ? 1 : 0);
  const total = group.reduce((sum, track) => sum + weight(track), 0);
  let roll = rng() * total;
  for (const track of group) {
    roll -= weight(track);
    if (roll < 0) return track;
  }
  return group[group.length - 1] ?? null;
}
