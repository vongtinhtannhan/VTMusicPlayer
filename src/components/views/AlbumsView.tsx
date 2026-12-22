import React, { useMemo, useState } from 'react';
import { PagedGrid } from '../ui/PagedGrid';
import { Play, Disc3, Trash2, Heart } from 'lucide-react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { useFavoriteAlbumsStore } from '../../stores/useFavoriteAlbumsStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import type { Track } from '../../types';
import { TrackCover } from '../ui/TrackCover';
import { albumKey, createGroupCache, groupAlbums, VARIOUS_ARTISTS } from '../../utils/libraryGroups';
import { CollectionDetailView } from './CollectionDetailView';
import { AlphabetFilter } from '../ui/AlphabetFilter';
import { alphaBucket, compareVi, sortableTitle } from '../../utils/search';

export const AlbumsView: React.FC = () => {
  const tracks = useLibraryStore((s) => s.tracks);
  const browseTarget = useLibraryStore((s) => s.browseTarget);
  const openAlbum = useLibraryStore((s) => s.openAlbum);
  const openArtist = useLibraryStore((s) => s.openArtist);
  const removeAlbum = useLibraryStore((s) => s.removeAlbum);
  const setQueue = useQueueStore((s) => s.setQueue);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const favoriteAlbums = useFavoriteAlbumsStore((s) => s.favorites);
  const toggleFavoriteAlbum = useFavoriteAlbumsStore((s) => s.toggleFavorite);
  const [onlyFavorites, setOnlyFavorites] = useState(false);

  const [albumsOf] = useState(() => createGroupCache(
    (list) => groupAlbums(list).sort((a, b) => compareVi(sortableTitle(a.album), sortableTitle(b.album))),
    (track) => albumKey(track.album),
  ));
  const albums = useMemo(() => albumsOf(tracks), [tracks, albumsOf]);
  const favoriteKeys = useMemo(() => new Set(favoriteAlbums.map((f) => f.key)), [favoriteAlbums]);
  const favoriteCount = useMemo(() => albums.filter((a) => favoriteKeys.has(a.key)).length, [albums, favoriteKeys]);
  const scopedAlbums = useMemo(
    () => (onlyFavorites ? albums.filter((a) => favoriteKeys.has(a.key)) : albums),
    [albums, favoriteKeys, onlyFavorites],
  );
  const [letter, setLetter] = useState<string | null>(null);
  const availableLetters = useMemo(() => new Set(scopedAlbums.map((a) => alphaBucket(a.album))), [scopedAlbums]);
  const visibleAlbums = useMemo(() => {
    return scopedAlbums.filter((a) => !letter || alphaBucket(a.album) === letter);
  }, [scopedAlbums, letter]);

  if (browseTarget?.type === 'album') return <CollectionDetailView target={browseTarget} />;

  const handlePlayAlbum = async (albumTracks: Track[]) => {
    if (albumTracks.length > 0) {
      setQueue(albumTracks, 0);
      await playTrack(albumTracks[0]);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6 select-none">
      <div className="mb-6 pb-4 border-b border-white/5">
        <h2 className="text-3xl font-bold tracking-tight text-white">Album</h2>
        <p className="text-xs text-zinc-400 mt-1">{letter ? `${visibleAlbums.length}/${scopedAlbums.length}` : scopedAlbums.length} {onlyFavorites ? 'album yêu thích' : 'album trong thư viện'} • Bấm vào album để xem danh sách bài hát</p>
        {albums.length > 0 && (
          <div role="tablist" aria-label="Lọc album" className="mt-4 inline-flex rounded-full border border-white/10 bg-zinc-900/60 p-1 text-xs font-semibold">
            <button
              type="button"
              role="tab"
              aria-selected={!onlyFavorites}
              onClick={() => { setOnlyFavorites(false); setLetter(null); }}
              className={`rounded-full px-4 py-1.5 transition-colors ${!onlyFavorites ? 'bg-white/10 text-white' : 'text-zinc-400 hover:text-white'}`}
            >
              Tất cả
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={onlyFavorites}
              onClick={() => { setOnlyFavorites(true); setLetter(null); }}
              className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 transition-colors ${onlyFavorites ? 'bg-rose-500/20 text-rose-300' : 'text-zinc-400 hover:text-white'}`}
            >
              <Heart size={12} className={onlyFavorites ? 'fill-current' : ''} />
              Yêu thích ({favoriteCount})
            </button>
          </div>
        )}
      </div>

      {scopedAlbums.length > 0 && <AlphabetFilter available={availableLetters} selected={letter} onSelect={setLetter} />}

      {albums.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-zinc-500">
          <Disc3 size={48} className="text-zinc-600 mb-3" />
          <p className="text-sm">Chưa có album nào. Hãy thêm nhạc vào thư viện.</p>
        </div>
      ) : onlyFavorites && scopedAlbums.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-zinc-500">
          <Heart size={44} className="text-zinc-600 mb-3" />
          <p className="text-sm">Chưa có album yêu thích. Bấm biểu tượng trái tim trên album để thêm.</p>
        </div>
      ) : visibleAlbums.length === 0 ? (
        <div className="py-20 text-center text-sm text-zinc-500">Không có album nào khớp bộ lọc.</div>
      ) : (
        <PagedGrid items={visibleAlbums} resetKey={`${onlyFavorites}-${letter}`} className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5" renderItem={(item) => {
            const isFavorite = favoriteKeys.has(item.key);
            return (
            <div
              key={item.key}
              role="button"
              tabIndex={0}
              className="group p-3.5 rounded-2xl bg-zinc-900/40 hover:bg-zinc-900 border border-white/5 hover:border-white/10 transition-all duration-200 cursor-pointer flex flex-col relative focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-400"
              onClick={() => openAlbum(item.album)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') openAlbum(item.album);
              }}
              title={`Mở album ${item.album}`}
            >
              {/* Cover Art with Floating Play and Delete Button */}
              <div className="relative aspect-square rounded-xl overflow-hidden bg-zinc-800 mb-3 shadow-md">
                <TrackCover
                  track={item.coverTrack}
                  size={200}
                  alt={item.album}
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  fallback={
                    <div className="w-full h-full flex items-center justify-center text-zinc-600 bg-gradient-to-br from-zinc-800 to-zinc-900">
                      <Disc3 size={36} />
                    </div>
                  }
                />

                {/* Favourite Album Button */}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleFavoriteAlbum(item.album);
                  }}
                  onKeyDown={(e) => e.stopPropagation()}
                  className={`absolute top-2.5 left-2.5 p-2 rounded-full bg-black/60 backdrop-blur-md shadow-md transition-all duration-200 hover:scale-110 hover:bg-black/90 focus-visible:opacity-100 ${
                    isFavorite ? 'text-rose-500 opacity-100' : 'text-zinc-300 hover:text-rose-400 opacity-0 group-hover:opacity-100'
                  }`}
                  title={isFavorite ? 'Bỏ yêu thích album' : 'Yêu thích album'}
                  aria-label={isFavorite ? `Bỏ yêu thích album ${item.album}` : `Yêu thích album ${item.album}`}
                  aria-pressed={isFavorite}
                >
                  <Heart size={13} className={isFavorite ? 'fill-current' : ''} />
                </button>

                {/* Delete Album Button */}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    void removeAlbum(item.album).catch(() => {});
                  }}
                  className="absolute top-2.5 right-2.5 p-2 rounded-full bg-black/60 backdrop-blur-md text-zinc-400 hover:text-rose-400 hover:bg-black/90 shadow-md opacity-0 group-hover:opacity-100 transition-all duration-200 hover:scale-110"
                  title="Xóa album khỏi thư viện"
                >
                  <Trash2 size={13} />
                </button>

                {/* Play Button Overlay */}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handlePlayAlbum(item.tracks);
                  }}
                  className="absolute right-2.5 bottom-2.5 w-10 h-10 rounded-full bg-gradient-to-tr from-rose-500 to-indigo-500 text-white flex items-center justify-center shadow-lg shadow-rose-500/30 opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200 hover:scale-105"
                  title="Phát album"
                >
                  <Play size={16} className="fill-current ml-0.5" />
                </button>
              </div>

              {/* Album info */}
              <h3 className="font-semibold text-xs text-white truncate">{item.album}</h3>
              {item.artist === null ? (
                <span className="mt-0.5 truncate text-[11px] text-zinc-400">{VARIOUS_ARTISTS}</span>
              ) : (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (item.artist !== null) openArtist(item.artist);
                  }}
                  className="text-[11px] text-zinc-400 truncate mt-0.5 text-left hover:text-white hover:underline"
                  title={`Xem nghệ sĩ ${item.artist}`}
                >
                  {item.artist}
                </button>
              )}
              <span className="text-[10px] text-zinc-500 mt-2">
                {item.year ? `${item.year} • ` : ''}{item.tracks.length} bài hát
              </span>
            </div>
            );
        }} />
      )}
    </div>
  );
};
