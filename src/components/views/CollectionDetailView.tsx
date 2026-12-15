import React, { useMemo, useState } from 'react';
import { WindowedRows } from '../ui/WindowedRows';
import { PagedGrid } from '../ui/PagedGrid';
import { ArrowLeft, Play, Pause, Shuffle, Disc3, Mic2, Music, Heart, Clock, Image as ImageIcon, Tags } from 'lucide-react';
import { BatchTagEditorModal } from '../modals/BatchTagEditorModal';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useFavoriteAlbumsStore } from '../../stores/useFavoriteAlbumsStore';
import type { Track } from '../../types';
import { formatTime } from '../../utils/format';
import { TrackCover } from '../ui/TrackCover';
import { AlbumShareModal } from '../modals/AlbumShareModal';
import type { AlbumShareInfo } from '../../services/albumShareImage';
import {
  albumKey,
  artistKey,
  groupAlbums,
  VARIOUS_ARTISTS,
  type BrowseTarget,
} from '../../utils/libraryGroups';

const formatTotal = (seconds: number) => {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  return h > 0 ? `${h} giờ ${m} phút` : `${m} phút`;
};

const shuffled = <T,>(items: T[]) => {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

export const CollectionDetailView: React.FC<{ target: BrowseTarget }> = ({ target }) => {
  const tracks = useLibraryStore((s) => s.tracks);
  const closeBrowse = useLibraryStore((s) => s.closeBrowse);
  const openAlbum = useLibraryStore((s) => s.openAlbum);
  const openArtist = useLibraryStore((s) => s.openArtist);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const setQueue = useQueueStore((s) => s.setQueue);
  const currentTrack = useQueueStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const togglePlay = usePlayerStore((s) => s.togglePlay);

  const isAlbum = target.type === 'album';
  const albumIsFavorite = useFavoriteAlbumsStore((s) => target.type === 'album' && s.favorites.some((f) => f.key === albumKey(target.album)));
  const toggleFavoriteAlbum = useFavoriteAlbumsStore((s) => s.toggleFavorite);
  const [shareInfo, setShareInfo] = useState<AlbumShareInfo | null>(null);
  const [batchEditing, setBatchEditing] = useState(false);

  const { list, albums, coverTrack, year, albumArtist } = useMemo(() => {
    if (target.type === 'album') {
      const key = albumKey(target.album);
      const [album] = groupAlbums(tracks.filter((track) => albumKey(track.album) === key));
      return { list: album?.tracks ?? [], albums: [], coverTrack: album?.coverTrack, year: album?.year, albumArtist: album?.artist };
    }
    const key = artistKey(target.artist);
    const own = tracks.filter((t) => artistKey(t.artist) === key);
    const albums = groupAlbums(own).sort((a, b) => (b.year || 0) - (a.year || 0) || a.album.localeCompare(b.album));
    const list = albums.flatMap((a) => a.tracks);
    return { list, albums, coverTrack: albums.find((a) => a.coverTrack)?.coverTrack, year: undefined };
  }, [tracks, target]);

  const totalDuration = list.reduce((sum, t) => sum + (t.duration || 0), 0);
  const listIsPlaying = !!currentTrack && list.some((t) => t.id === currentTrack.id) && isPlaying;

  const playFrom = async (queue: Track[], index: number) => {
    if (queue.length === 0) return;
    const track = queue[index];
    if (currentTrack?.id === track.id && queue === list) {
      await togglePlay();
      return;
    }
    setQueue(queue, index);
    await playTrack(track);
  };

  const title = target.type === 'album' ? target.album : target.artist;

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6 select-none">
      <button
        onClick={closeBrowse}
        className="mb-5 inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-400 hover:text-white transition-colors"
      >
        <ArrowLeft size={14} />
        {isAlbum ? 'Tất cả album' : 'Tất cả nghệ sĩ'}
      </button>

      {/* Header */}
      <div className="flex flex-wrap items-end gap-6 mb-8 pb-6 border-b border-white/5">
        <div
          className={`w-44 h-44 shrink-0 overflow-hidden bg-zinc-800 shadow-2xl shadow-black/50 ${
            isAlbum ? 'rounded-2xl' : 'rounded-full'
          }`}
        >
          <TrackCover
            track={coverTrack}
            size={360}
            alt={title}
            className="w-full h-full object-cover"
            fallback={
              <div className="w-full h-full flex items-center justify-center text-zinc-600 bg-gradient-to-br from-zinc-800 to-zinc-900">
                {isAlbum ? <Disc3 size={56} /> : <Mic2 size={56} />}
              </div>
            }
          />
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-widest text-rose-400">
            {isAlbum ? 'Album' : 'Nghệ sĩ'}
          </p>
          <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white mt-1 break-words">{title}</h2>
          <p className="text-xs text-zinc-400 mt-2 flex flex-wrap items-center gap-x-1.5">
            {target.type === 'album' && (
              <>
                {albumArtist && <>
                  <button onClick={() => openArtist(albumArtist)} className="font-semibold text-zinc-200 hover:text-white hover:underline">
                    {albumArtist}
                  </button>
                  <span className="text-zinc-600">•</span>
                </>}
                {albumArtist === null && <>
                  <span>{VARIOUS_ARTISTS}</span>
                  <span className="text-zinc-600">•</span>
                </>}
                {year && (
                  <>
                    <span>{year}</span>
                    <span className="text-zinc-600">•</span>
                  </>
                )}
              </>
            )}
            {!isAlbum && (
              <>
                <span>{albums.length} album</span>
                <span className="text-zinc-600">•</span>
              </>
            )}
            <span>{list.length} bài hát</span>
            <span className="text-zinc-600">•</span>
            <span>{formatTotal(totalDuration)}</span>
          </p>

          {list.length > 0 && (
            <div className="flex items-center gap-2.5 mt-5">
              <button
                onClick={() => (listIsPlaying ? togglePlay() : playFrom(list, 0))}
                className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-gradient-to-r from-rose-500 to-indigo-500 hover:brightness-110 active:scale-95 text-white font-semibold text-xs shadow-lg shadow-rose-500/20 transition-all"
              >
                {listIsPlaying ? <Pause size={16} className="fill-current" /> : <Play size={16} className="fill-current" />}
                <span>{listIsPlaying ? 'Tạm dừng' : 'Phát tất cả'}</span>
              </button>
              <button
                onClick={() => playFrom(shuffled(list), 0)}
                className="flex items-center gap-2 px-4 py-2.5 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-200 hover:text-white font-semibold text-xs transition-all"
              >
                <Shuffle size={14} />
                <span>Phát ngẫu nhiên</span>
              </button>
              {isAlbum && (
                <button
                  onClick={() => toggleFavoriteAlbum(title)}
                  aria-pressed={albumIsFavorite}
                  className={`flex items-center gap-2 px-4 py-2.5 rounded-full border font-semibold text-xs transition-all ${
                    albumIsFavorite
                      ? 'bg-rose-500/15 border-rose-500/30 text-rose-300 hover:bg-rose-500/25'
                      : 'bg-zinc-900 hover:bg-zinc-800 border-white/10 text-zinc-200 hover:text-white'
                  }`}
                  title={albumIsFavorite ? 'Bỏ album khỏi danh sách yêu thích' : 'Thêm album vào danh sách yêu thích'}
                >
                  <Heart size={14} className={albumIsFavorite ? 'fill-current' : ''} />
                  <span>{albumIsFavorite ? 'Đã yêu thích' : 'Yêu thích'}</span>
                </button>
              )}
              {list.some((t) => t.source === 'local') && (
                <button
                  onClick={() => setBatchEditing(true)}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-200 hover:text-white font-semibold text-xs transition-all"
                  title={isAlbum ? 'Sửa nghệ sĩ, album, thể loại, năm cho cả album' : 'Sửa album, thể loại, năm cho mọi bài của nghệ sĩ'}
                >
                  <Tags size={14} />
                  <span>Sửa thẻ hàng loạt</span>
                </button>
              )}
              {isAlbum && (
                <button
                  onClick={() => setShareInfo({ album: title, artist: albumArtist ?? null, year, tracks: list, coverTrack })}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-200 hover:text-white font-semibold text-xs transition-all"
                  title="Tạo ảnh chia sẻ gồm ảnh bìa, thông tin album và danh sách bài hát"
                >
                  <ImageIcon size={14} />
                  <span>Tạo ảnh chia sẻ</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {list.length === 0 && (
        <div className="flex flex-col items-center justify-center py-16 text-zinc-500">
          <Music size={40} className="text-zinc-600 mb-3" />
          <p className="text-sm">Không còn bài hát nào trong mục này.</p>
        </div>
      )}

      {/* Artist: album shelf */}
      {!isAlbum && albums.length > 0 && (
        <section className="mb-8">
          <h3 className="text-sm font-bold text-white mb-3">Album</h3>
          <PagedGrid items={albums} className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4" renderItem={(album) => (
              <button
                key={album.key}
                onClick={() => openAlbum(album.album)}
                className="group p-3 rounded-2xl bg-zinc-900/40 hover:bg-zinc-900 border border-white/5 hover:border-white/10 transition-all text-left"
              >
                <div className="aspect-square rounded-xl overflow-hidden bg-zinc-800 mb-2.5">
                  <TrackCover
                    track={album.coverTrack}
                    size={200}
                    alt={album.album}
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                    fallback={
                      <div className="w-full h-full flex items-center justify-center text-zinc-600 bg-gradient-to-br from-zinc-800 to-zinc-900">
                        <Disc3 size={32} />
                      </div>
                    }
                  />
                </div>
                <p className="font-semibold text-xs text-white truncate">{album.album}</p>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  {album.year ? `${album.year} • ` : ''}{album.tracks.length} bài hát
                </p>
              </button>
          )} />
        </section>
      )}

      {/* Track list */}
      {list.length > 0 && (
        <section>
          {!isAlbum && <h3 className="text-sm font-bold text-white mb-3">Bài hát</h3>}
          <div className="grid grid-cols-[40px_minmax(0,1fr)_minmax(0,0.8fr)_60px_32px] gap-4 px-4 py-2 text-[11px] font-semibold text-zinc-500 uppercase tracking-wider border-b border-white/5 mb-1">
            <span className="text-center">#</span>
            <span>Tiêu đề</span>
            <span>{isAlbum ? '' : 'Album'}</span>
            <span className="text-right"><Clock size={13} className="inline-block" /></span>
            <span />
          </div>
          <WindowedRows count={list.length} height={56} renderRow={(index) => {
            const track = list[index];
            const isCurrent = currentTrack?.id === track.id;
            return (
              <div
                key={track.id}
                onDoubleClick={() => playFrom(list, index)}
                className={`group grid grid-cols-[40px_minmax(0,1fr)_minmax(0,0.8fr)_60px_32px] gap-4 items-center px-4 py-2 rounded-xl text-xs transition-colors [content-visibility:auto] [contain-intrinsic-size:auto_52px] ${
                  isCurrent ? 'bg-rose-500/10 text-white border border-rose-500/20' : 'hover:bg-white/5 text-zinc-300 border border-transparent'
                }`}
              >
                <div className="text-center font-mono text-zinc-500 flex items-center justify-center">
                  <span className="group-hover:hidden">
                    {isCurrent && isPlaying ? (
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse block" />
                    ) : isAlbum && track.trackNumber ? (
                      track.trackNumber
                    ) : (
                      index + 1
                    )}
                  </span>
                  <button
                    onClick={() => playFrom(list, index)}
                    className="hidden group-hover:flex items-center justify-center text-white"
                    aria-label={`Phát ${track.title}`}
                  >
                    {isCurrent && isPlaying ? <Pause size={14} className="fill-current" /> : <Play size={14} className="fill-current ml-0.5" />}
                  </button>
                </div>

                <div className="flex items-center gap-3 min-w-0">
                  {!isAlbum && (
                    <div className="w-9 h-9 rounded-lg overflow-hidden bg-zinc-900 border border-white/5 shrink-0">
                      <TrackCover
                        track={track}
                        size={96}
                        alt={track.album}
                        className="w-full h-full object-cover"
                        fallback={<div className="w-full h-full flex items-center justify-center text-zinc-600"><Music size={14} /></div>}
                      />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className={`truncate font-semibold ${isCurrent ? 'text-rose-400' : 'text-white'}`}>{track.title}</p>
                    {isAlbum && (
                      <button
                        onClick={() => openArtist(track.artist)}
                        className="text-[11px] text-zinc-500 hover:text-white hover:underline truncate max-w-full text-left"
                      >
                        {track.artist}
                      </button>
                    )}
                  </div>
                </div>

                <div className="truncate text-zinc-400 min-w-0">
                  {!isAlbum && (
                    <button
                      onClick={() => openAlbum(track.album)}
                      className="truncate max-w-full hover:text-white hover:underline text-left"
                    >
                      {track.album}
                    </button>
                  )}
                </div>

                <div className="text-right font-mono text-zinc-400">{formatTime(track.duration)}</div>

                <button
                  onClick={() => void toggleFavorite(track.id).catch(() => {})}
                  className={`p-1 transition-colors ${
                    track.isFavorite ? 'text-rose-500' : 'text-zinc-600 hover:text-zinc-300 opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
                  }`}
                  aria-label={track.isFavorite ? `Bỏ yêu thích ${track.title}` : `Yêu thích ${track.title}`}
                >
                  <Heart size={14} className={track.isFavorite ? 'fill-current' : ''} />
                </button>
              </div>
            );
          }} />
        </section>
      )}

      {shareInfo && <AlbumShareModal info={shareInfo} onClose={() => setShareInfo(null)} />}
      {batchEditing && (
        <BatchTagEditorModal
          tracks={list}
          title={title}
          onClose={() => setBatchEditing(false)}
          onSaved={(changes) => {
            // Màn hình này duyệt theo tên; đổi tên thì chuyển sang tên mới để không bị trống.
            if (isAlbum && changes.album) openAlbum(changes.album);
            else if (!isAlbum && changes.artist) openArtist(changes.artist);
          }}
        />
      )}
    </div>
  );
};
