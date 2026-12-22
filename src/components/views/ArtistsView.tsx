import React, { useMemo, useState } from 'react';
import { PagedGrid } from '../ui/PagedGrid';
import { Play, Mic2, Trash2 } from 'lucide-react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import type { Track } from '../../types';
import { TrackCover } from '../ui/TrackCover';
import { artistKey, compareAlbumTracks, createGroupCache, groupArtists } from '../../utils/libraryGroups';
import { CollectionDetailView } from './CollectionDetailView';
import { AlphabetFilter } from '../ui/AlphabetFilter';
import { alphaBucket, compareVi, sortableTitle } from '../../utils/search';

export const ArtistsView: React.FC = () => {
  const tracks = useLibraryStore((s) => s.tracks);
  const browseTarget = useLibraryStore((s) => s.browseTarget);
  const openArtist = useLibraryStore((s) => s.openArtist);
  const removeArtist = useLibraryStore((s) => s.removeArtist);
  const setQueue = useQueueStore((s) => s.setQueue);
  const playTrack = usePlayerStore((s) => s.playTrack);

  // Group tracks by artist; the first track with art provides the avatar.
  const [artistsOf] = useState(() => createGroupCache(
    (list) => groupArtists(list).sort((a, b) => compareVi(sortableTitle(a.artist), sortableTitle(b.artist))),
    (track) => artistKey(track.artist),
  ));
  const artists = useMemo(() => artistsOf(tracks), [tracks, artistsOf]);
  const [letter, setLetter] = useState<string | null>(null);
  const availableLetters = useMemo(() => new Set(artists.map((a) => alphaBucket(a.artist))), [artists]);
  const visibleArtists = useMemo(() => {
    return artists.filter((a) => !letter || alphaBucket(a.artist) === letter);
  }, [artists, letter]);

  if (browseTarget?.type === 'artist') return <CollectionDetailView target={browseTarget} />;

  const handlePlayArtist = async (artistTracks: Track[]) => {
    if (artistTracks.length > 0) {
      const ordered = artistTracks
        .slice()
        .sort((a, b) => (a.album || '').localeCompare(b.album || '') || compareAlbumTracks(a, b));
      setQueue(ordered, 0);
      await playTrack(ordered[0]);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6 select-none">
      <div className="mb-6 pb-4 border-b border-white/5">
        <h2 className="text-3xl font-bold tracking-tight text-white">Nghệ sĩ</h2>
        <p className="text-xs text-zinc-400 mt-1">{letter ? `${visibleArtists.length}/${artists.length}` : artists.length} nghệ sĩ trong thư viện • Bấm vào nghệ sĩ để xem album và bài hát</p>
      </div>

      {artists.length > 0 && <AlphabetFilter available={availableLetters} selected={letter} onSelect={setLetter} />}

      {artists.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-zinc-500">
          <Mic2 size={48} className="text-zinc-600 mb-3" />
          <p className="text-sm">Chưa có nghệ sĩ nào.</p>
        </div>
      ) : visibleArtists.length === 0 ? (
        <div className="py-20 text-center text-sm text-zinc-500">Không có nghệ sĩ nào khớp bộ lọc.</div>
      ) : (
        <PagedGrid items={visibleArtists} resetKey={letter} className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-6" renderItem={(item) => (
            <div
              key={item.key}
              role="button"
              tabIndex={0}
              className="group p-4 rounded-2xl bg-zinc-900/40 hover:bg-zinc-900 border border-white/5 hover:border-white/10 transition-all duration-200 cursor-pointer flex flex-col items-center text-center relative focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-400"
              onClick={() => openArtist(item.artist)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') openArtist(item.artist);
              }}
              title={`Xem nghệ sĩ ${item.artist}`}
            >
              {/* Delete Artist Button */}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  void removeArtist(item.tracks[0].artist).catch(() => {});
                }}
                className="absolute top-2.5 right-2.5 p-2 rounded-full bg-black/60 backdrop-blur-md text-zinc-400 hover:text-rose-400 hover:bg-black/90 shadow-md opacity-0 group-hover:opacity-100 transition-all duration-200 hover:scale-110 z-10"
                title="Xóa nghệ sĩ khỏi thư viện"
              >
                <Trash2 size={13} />
              </button>

              {/* Circular Avatar */}
              <div className="relative w-32 h-32 rounded-full overflow-hidden bg-zinc-800 mb-3 shadow-lg group-hover:shadow-rose-500/10 transition-all">
                <TrackCover
                  track={item.coverTrack}
                  size={128}
                  alt={item.artist}
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  fallback={
                    <div className="w-full h-full flex items-center justify-center text-zinc-600 bg-gradient-to-br from-zinc-800 to-zinc-900">
                      <Mic2 size={36} />
                    </div>
                  }
                />
                {/* Floating Play Button */}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handlePlayArtist(item.tracks);
                  }}
                  className="absolute inset-0 m-auto w-10 h-10 rounded-full bg-gradient-to-tr from-rose-500 to-indigo-500 text-white flex items-center justify-center shadow-lg opacity-0 group-hover:opacity-100 transition-all duration-200 hover:scale-110"
                  title="Phát tất cả bài hát của nghệ sĩ"
                >
                  <Play size={16} className="fill-current ml-0.5" />
                </button>
              </div>

              <h3 className="font-semibold text-xs text-white truncate max-w-full">{item.artist}</h3>
              <p className="text-[11px] text-zinc-400 mt-1">{item.tracks.length} bài hát</p>
            </div>
        )} />
      )}
    </div>
  );
};
