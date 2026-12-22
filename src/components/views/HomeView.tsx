import React, { useMemo, useState } from 'react';
import { Disc3, Music2, Play } from 'lucide-react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { useStatsStore } from '../../stores/useStatsStore';
import { useFavoriteAlbumsStore } from '../../stores/useFavoriteAlbumsStore';
import type { Track } from '../../types';
import { albumKey, createGroupCache, groupAlbums, UNKNOWN_ALBUM, VARIOUS_ARTISTS, type AlbumGroup } from '../../utils/libraryGroups';
import { TrackCover } from '../ui/TrackCover';
import { HomeHero } from './HomeHero';

const SECTION_LIMIT = 6;
const dateFormat = new Intl.DateTimeFormat('vi-VN');
const countFormat = new Intl.NumberFormat('vi-VN');
const listens = (count: number) => `${countFormat.format(count)} lượt nghe`;
/** Favourites saved before `favoritedAt` existed rank last with score 1 and show no date. */
const LEGACY_FAVORITE_SCORE = 1;
const favoritedOn = (time: number) => time > LEGACY_FAVORITE_SCORE ? `Yêu thích ${dateFormat.format(time)}` : 'Đã yêu thích';

function rank<T>(items: readonly T[], scoreFor: (item: T) => number) {
  const top: { item: T; score: number }[] = [];
  for (const item of items) {
    const score = scoreFor(item);
    if (score <= 0 || !Number.isFinite(score)) continue;
    if (top.length === SECTION_LIMIT && score <= top[SECTION_LIMIT - 1].score) continue;
    const index = top.findIndex((entry) => entry.score < score);
    top.splice(index === -1 ? top.length : index, 0, { item, score });
    if (top.length > SECTION_LIMIT) top.pop();
  }
  return top;
}

interface SectionProps {
  id: string;
  title: string;
  empty: string;
  children?: React.ReactNode;
}

function HomeSection({ id, title, empty, children }: SectionProps) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-lg font-bold tracking-tight text-white">{title}</h2>
      {children ?? (
        <p className="rounded-xl border border-dashed border-white/10 px-4 py-5 text-sm text-zinc-400">{empty}</p>
      )}
    </section>
  );
}

function AlbumCards({ items, describe, openAlbum }: {
  items: { item: AlbumGroup; score: number }[];
  describe: (score: number) => string;
  openAlbum: (album: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {items.map(({ item: album, score }) => (
        <button
          key={album.key}
          type="button"
          title={`${album.album} · ${album.artist ?? VARIOUS_ARTISTS}`}
          onClick={() => openAlbum(album.album)}
          className="group min-w-0 rounded-xl border border-white/5 bg-white/[0.03] p-2.5 text-left transition-colors hover:border-white/15 hover:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-rose-400"
        >
          <div className="mb-2.5 grid aspect-square place-items-center overflow-hidden rounded-lg bg-zinc-800">
            <TrackCover track={album.coverTrack} size={200}
              className="h-full w-full object-cover motion-safe:transition-transform motion-safe:group-hover:scale-105"
              fallback={<Disc3 aria-hidden size={32} className="text-zinc-500" />}
            />
          </div>
          <span className="block truncate text-sm font-semibold text-white">{album.album}</span>
          <span className="mt-0.5 block truncate text-xs text-zinc-400">{album.artist ?? VARIOUS_ARTISTS}</span>
          <span className="mt-1.5 block text-xs text-zinc-400">{describe(score)}</span>
        </button>
      ))}
    </div>
  );
}

function TrackCards({ items, describe, playTrack }: {
  items: { item: Track; score: number }[];
  describe: (score: number) => string;
  playTrack: (tracks: Track[], index: number) => void;
}) {
  const queue = items.map(({ item }) => item);
  return (
    <div className="grid grid-cols-1 gap-2 md:grid-cols-2 2xl:grid-cols-3">
      {items.map(({ item: track, score }, index) => (
        <button
          key={track.id}
          type="button"
          aria-label={`Phát ${track.title} · ${track.artist}`}
          title={`${track.title} · ${track.artist}`}
          onClick={() => playTrack(queue, index)}
          className="group flex min-w-0 items-center gap-3 rounded-xl border border-white/5 bg-white/[0.03] p-2.5 text-left transition-colors hover:border-white/15 hover:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-rose-400"
        >
          <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-lg bg-zinc-800">
            <TrackCover track={track} size={48} className="h-full w-full object-cover"
              fallback={<Music2 aria-hidden size={17} className="text-zinc-500" />}
            />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-white">{track.title}</span>
            <span className="block truncate text-xs text-zinc-400">{track.artist} · {describe(score)}</span>
          </span>
          <Play aria-hidden size={16} className="shrink-0 text-zinc-400 group-hover:text-rose-300" />
        </button>
      ))}
    </div>
  );
}

export function HomeView() {
  const tracks = useLibraryStore((state) => state.tracks);
  const openAlbum = useLibraryStore((state) => state.openAlbum);
  const trackMap = useStatsStore((state) => state.trackMap);
  const favoriteAlbumList = useFavoriteAlbumsStore((state) => state.favorites);
  const music = useMemo(() => tracks.filter((track) => track.source === 'local' || track.source === 'subsonic'), [tracks]);
  const [albumsOf] = useState(() => createGroupCache(
    (list) => groupAlbums(list).filter((album) => album.album !== UNKNOWN_ALBUM), (track) => albumKey(track.album)));
  const albums = useMemo(() => albumsOf(music), [music, albumsOf]);
  const recentTracks = useMemo(() => rank(music, (track) => track.dateAdded), [music]);
  const recentAlbums = useMemo(() => rank(albums, (album) => album.tracks.reduce(
    (latest, track) => Math.max(latest, track.dateAdded || 0), 0,
  )), [albums]);
  const favoriteAlbums = useMemo(() => {
    const favoritedAt = new Map(favoriteAlbumList.map((favorite) => [favorite.key, favorite.addedAt]));
    return rank(albums, (album) => favoritedAt.get(album.key) ?? 0);
  }, [albums, favoriteAlbumList]);
  const favoriteTracks = useMemo(() => rank(music, (track) => (
    track.isFavorite ? track.favoritedAt || LEGACY_FAVORITE_SCORE : 0
  )), [music]);
  const popularTracks = useMemo(() => rank(music, (track) => trackMap[track.id]?.count ?? 0), [music, trackMap]);
  const popularAlbums = useMemo(() => rank(albums, (album) => album.tracks.reduce(
    (count, track) => count + (trackMap[track.id]?.count ?? 0), 0,
  )), [albums, trackMap]);

  const playFromSection = (queue: Track[], index: number) => {
    useQueueStore.getState().setQueue(queue, index);
    void usePlayerStore.getState().playTrack(queue[index]);
  };

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[1600px] space-y-7 px-5 py-6 lg:px-8">
        <HomeHero albumCount={albums.length} />
        <HomeSection id="home-favorite-albums" title="Album yêu thích mới nhất" empty="Bấm biểu tượng trái tim trên một album để thêm vào danh sách yêu thích.">
          {favoriteAlbums.length ? <AlbumCards items={favoriteAlbums} describe={favoritedOn} openAlbum={openAlbum} /> : null}
        </HomeSection>
        <HomeSection id="home-favorite-tracks" title="Ca khúc yêu thích mới nhất" empty="Bấm biểu tượng trái tim trên một ca khúc để thêm vào danh sách yêu thích.">
          {favoriteTracks.length ? <TrackCards items={favoriteTracks} describe={favoritedOn} playTrack={playFromSection} /> : null}
        </HomeSection>
        <HomeSection id="home-recent-albums" title="Album mới thêm" empty="Chưa có album mới trong thư viện.">
          {recentAlbums.length ? <AlbumCards items={recentAlbums} describe={dateFormat.format} openAlbum={openAlbum} /> : null}
        </HomeSection>
        <HomeSection id="home-recent-tracks" title="Ca khúc mới thêm" empty="Thêm nhạc vào thư viện để xem ca khúc mới tại đây.">
          {recentTracks.length ? <TrackCards items={recentTracks} describe={dateFormat.format} playTrack={playFromSection} /> : null}
        </HomeSection>
        <HomeSection id="home-popular-albums" title="Album nghe nhiều" empty="Album sẽ xuất hiện khi các ca khúc trong album có lượt nghe.">
          {popularAlbums.length ? <AlbumCards items={popularAlbums} describe={listens} openAlbum={openAlbum} /> : null}
        </HomeSection>
        <HomeSection id="home-popular-tracks" title="Ca khúc nghe nhiều" empty="Chưa có lượt nghe được ghi nhận.">
          {popularTracks.length ? <TrackCards items={popularTracks} describe={listens} playTrack={playFromSection} /> : null}
        </HomeSection>
      </div>
    </div>
  );
}
