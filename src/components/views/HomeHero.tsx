import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Disc3, FolderPlus, ListMusic, ListOrdered, Music, Pause, Play, Users } from 'lucide-react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { openNowPlaying } from '../../utils/coverTransition';
import { artistKey, createGroupCache, groupArtists } from '../../utils/libraryGroups';
import { greetingFor, withAlpha } from '../../utils/turntable';
import { formatTime, getAudioQualityInfo } from '../../utils/format';
import { pickAndScanMusicFolder } from '../../utils/fileScanner';
import { TrackCover } from '../ui/TrackCover';
import type { Track } from '../../types';

const UP_NEXT = 3;
const count = new Intl.NumberFormat('vi-VN');

/** Re-reads the hour every few minutes so the greeting follows a long session. */
function useHour(): number {
  const [hour, setHour] = useState(() => new Date().getHours());
  useEffect(() => {
    const timer = window.setInterval(() => setHour(new Date().getHours()), 5 * 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return hour;
}

const coverFallback = (size: string) => (
  <span className={`${size} grid place-items-center bg-zinc-800 text-zinc-500`}><Music size={18} /></span>
);

export function HomeHero({ albumCount }: { albumCount: number }) {
  const hour = useHour();
  const tracks = useLibraryStore((s) => s.tracks);
  const playlists = useLibraryStore((s) => s.playlists);
  const setActiveTab = useLibraryStore((s) => s.setActiveTab);
  const openAlbum = useLibraryStore((s) => s.openAlbum);
  const importFiles = useLibraryStore((s) => s.importFiles);
  const queue = useQueueStore((s) => s.queue);
  const currentIndex = useQueueStore((s) => s.currentIndex);
  const currentTrack = useQueueStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const dominantColor = usePlayerStore((s) => s.dominantColor);
  const [artistsOf] = useState(() => createGroupCache(groupArtists, (track) => artistKey(track.artist)));
  const artistCount = useMemo(() => artistsOf(tracks.filter((t) => t.source === 'local' || t.source === 'subsonic')).length, [tracks, artistsOf]);

  const item: Track | null = currentTrack ?? queue[0] ?? null;
  const waiting = !currentTrack && Boolean(queue[0]);
  const start = currentTrack ? currentIndex + 1 : waiting ? 1 : 0;
  const upNext = queue.slice(start, start + UP_NEXT).map((track, i) => ({ track, index: start + i }));
  const kicker = currentTrack ? (isPlaying ? 'Đang phát' : 'Tạm dừng') : 'Hàng đợi đang chờ';
  const libraryEmpty = tracks.length === 0;

  const playOrPause = () => {
    const player = usePlayerStore.getState();
    if (waiting && queue[0]) {
      useQueueStore.getState().setCurrentIndex(0);
      void player.playTrack(queue[0]);
    } else {
      void player.togglePlay();
    }
  };
  const playAt = (index: number, track: Track) => {
    useQueueStore.getState().setCurrentIndex(index);
    void usePlayerStore.getState().playTrack(track);
  };
  const addFolder = () => {
    if (window.electronAPI?.selectMusicFolder) void pickAndScanMusicFolder(importFiles).catch(console.warn);
    else setActiveTab('library');
  };

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <h1 className="text-3xl font-black tracking-tight text-white">{greetingFor(hour)}</h1>
        {!libraryEmpty && (
          <p className="text-xs text-zinc-400">
            {count.format(tracks.length)} bài · {count.format(albumCount)} album · {count.format(artistCount)} nghệ sĩ · {count.format(playlists.length)} playlist
          </p>
        )}
      </header>

      {item ? (
        <section
          aria-label={kicker}
          className="relative overflow-hidden rounded-3xl border border-white/10 bg-zinc-900/60 p-5 grid gap-5 md:grid-cols-[auto_1fr] xl:grid-cols-[auto_1fr_minmax(260px,340px)]"
        >
          <div aria-hidden className="absolute inset-0 pointer-events-none opacity-60"
            style={{ background: `radial-gradient(ellipse at 0% 0%, ${withAlpha(currentTrack ? dominantColor : 'rgb(99,102,241)', 0.35)}, transparent 65%)` }} />
          <button
            onClick={() => openNowPlaying()}
            className="relative w-36 h-36 rounded-2xl overflow-hidden shadow-xl shadow-black/40 border border-white/10 group"
            aria-label="Mở màn hình Đang phát"
            title="Mở màn hình Đang phát"
          >
            <TrackCover track={item} size={160} className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105" fallback={coverFallback('w-full h-full')} />
          </button>
          <div className="relative min-w-0 flex flex-col justify-center">
            <span className="text-[11px] font-bold uppercase tracking-wider text-rose-300">{kicker}</span>
            <h2 className="mt-1 text-2xl font-black text-white truncate" title={item.title}>{item.title}</h2>
            <p className="text-sm text-zinc-300 truncate">
              {item.artist}
              {item.album && <>
                <span className="text-zinc-500"> · </span>
                <button className="text-zinc-400 hover:text-white hover:underline" onClick={() => openAlbum(item.album)}>{item.album}</button>
              </>}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button onClick={playOrPause}
                className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-white text-zinc-950 text-xs font-bold hover:scale-105 active:scale-95 transition-transform">
                {currentTrack && isPlaying ? <Pause size={15} className="fill-current" /> : <Play size={15} className="fill-current" />}
                {currentTrack && isPlaying ? 'Tạm dừng' : 'Phát'}
              </button>
              <button onClick={() => openNowPlaying()}
                className="flex items-center gap-2 px-4 py-2.5 rounded-full bg-white/10 text-white text-xs font-semibold hover:bg-white/15">
                <Disc3 size={15} /> Đang phát
              </button>
              {currentTrack && (
                <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${getAudioQualityInfo(currentTrack).colorClass}`}>
                  {getAudioQualityInfo(currentTrack).badge}
                </span>
              )}
            </div>
          </div>
          {upNext.length > 0 && (
            <div className="relative min-w-0 md:col-span-2 xl:col-span-1">
              <div className="flex items-center justify-between mb-1.5">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">Tiếp theo</h3>
                <button onClick={() => openNowPlaying('queue')} className="flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white">
                  <ListOrdered size={12} /> Hàng đợi
                </button>
              </div>
              <div className="space-y-0.5">
                {upNext.map(({ track, index }) => (
                  <button key={track.queueEntryId ?? `${track.id}-${index}`} onClick={() => playAt(index, track)}
                    className="w-full flex items-center gap-2.5 p-1.5 rounded-xl hover:bg-white/5 text-left"
                    aria-label={`Phát ${track.title} của ${track.artist}`}>
                    <div className="size-9 shrink-0 overflow-hidden rounded-lg">
                      <TrackCover track={track} size={40} className="size-full object-cover" fallback={coverFallback('size-full')} />
                    </div>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-white">{track.title}</span>
                      <span className="block truncate text-[11px] text-zinc-400">{track.artist}</span>
                    </span>
                    <span className="text-[11px] font-mono text-zinc-500">{formatTime(track.duration || 0)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      ) : libraryEmpty ? (
        <section className="rounded-3xl border border-white/10 bg-zinc-900/60 p-5 flex flex-wrap items-center gap-4">
          <FolderPlus size={32} className="text-rose-300" />
          <div className="flex-1 min-w-[200px]">
            <h2 className="text-base font-bold text-white">Thư viện đang trống</h2>
            <p className="text-xs text-zinc-400">Thêm thư mục nhạc, VT sẽ tự tìm bài hát, album và ảnh bìa.</p>
          </div>
          <button onClick={addFolder} className="px-5 py-2.5 rounded-full bg-white text-zinc-950 text-xs font-bold hover:scale-105 transition-transform">
            Thêm thư mục nhạc
          </button>
        </section>
      ) : (
        <section className="rounded-3xl border border-white/10 bg-zinc-900/60 p-5 flex flex-wrap items-center gap-4">
          <Disc3 size={32} className="text-zinc-400" />
          <div className="flex-1 min-w-[200px]">
            <h2 className="text-base font-bold text-white">Chưa phát bài nào</h2>
            <p className="text-xs text-zinc-400">Chọn một album hoặc bài hát bên dưới để bắt đầu.</p>
          </div>
          <button onClick={() => setActiveTab('albums')} className="px-5 py-2.5 rounded-full bg-white/10 text-white text-xs font-semibold hover:bg-white/15">
            Xem album
          </button>
        </section>
      )}

      {!libraryEmpty && (
        <div className="grid gap-3 sm:grid-cols-2">
          {([
            ['playlists', ListMusic, 'Danh sách phát', playlists.length ? `${count.format(playlists.length)} playlist` : 'Tạo playlist đầu tiên'],
            ['artists', Users, 'Nghệ sĩ', `${count.format(artistCount)} nghệ sĩ`],
          ] as const).map(([tab, Icon, name, detail]) => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className="flex items-center gap-3 p-3.5 rounded-2xl border border-white/5 bg-zinc-900/50 hover:bg-zinc-800/70 text-left transition-colors">
              <span className="w-10 h-10 rounded-xl bg-rose-500/15 text-rose-300 grid place-items-center"><Icon size={20} /></span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-semibold text-white">{name}</span>
                <span className="block text-xs text-zinc-400">{detail}</span>
              </span>
              <ChevronRight size={18} className="text-zinc-500" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
