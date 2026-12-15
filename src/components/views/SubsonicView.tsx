import React, { useState, useMemo, useRef, useCallback, useDeferredValue, useEffect, useLayoutEffect, memo } from 'react';
import {
  Server,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  LogOut,
  Play,
  Music,
  Zap,
  HardDrive,
  Clock,
  Search,
  Disc3,
  ListMusic,
  ExternalLink,
  Layers,
  Sparkles,
  Info,
} from 'lucide-react';
import { useSubsonicStore } from '../../stores/useSubsonicStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { LazyAudioSpecsModal } from '../modals/LazyAudioSpecsModal';
import { TrackCover } from '../ui/TrackCover';
import { useVirtualRange } from '../../utils/useVirtualRange';
import { groupAlbums, VARIOUS_ARTISTS } from '../../utils/libraryGroups';
import type { Track } from '../../types';
import {
  formatTime,
  formatSampleRate,
  getAudioQualityInfo,
  formatFileSize,
} from '../../utils/format';

// 56px row (h-14) + 4px bottom margin.
const ROW_HEIGHT = 60;
const getAlbumColumns = () => {
  const w = window.innerWidth;
  return w >= 1280 ? 6 : w >= 1024 ? 5 : w >= 768 ? 4 : w >= 640 ? 3 : 2;
};
const albumCollator =new Intl.Collator(undefined, { sensitivity: 'base' });
type AlbumItem = ReturnType<typeof groupAlbums>[number];

interface SongRowProps {
  track: Track;
  index: number;
  isCurrent: boolean;
  isPlaying: boolean;
  onPlay: (track: Track, index: number) => void;
  onInspect: (track: Track) => void;
}

const SongRow = memo(function SongRow({ track, index, isCurrent, isPlaying, onPlay, onInspect }: SongRowProps) {
  const quality = getAudioQualityInfo(track);
  return (
    <div
      onDoubleClick={() => onPlay(track, index)}
      className={`grid grid-cols-[40px_minmax(180px,2fr)_minmax(120px,1.2fr)_minmax(160px,1.2fr)_80px_60px] gap-4 items-center h-14 mb-1 px-4 rounded-xl text-xs transition-colors duration-150 group ${
        isCurrent
          ? 'bg-rose-500/10 text-white font-medium border border-rose-500/20'
          : 'hover:bg-white/5 text-zinc-300'
      }`}
    >
      {/* Index / Play Button */}
      <div className="text-center font-mono text-zinc-500 flex items-center justify-center">
        <span className="group-hover:hidden">
          {isCurrent && isPlaying ? (
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse block" />
          ) : (
            index + 1
          )}
        </span>
        <button
          onClick={() => onPlay(track, index)}
          className="hidden group-hover:flex items-center justify-center text-white"
        >
          <Play size={14} className="fill-current" />
        </button>
      </div>

      {/* Title + Artist + Cover */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-9 h-9 rounded-lg overflow-hidden bg-zinc-800 shrink-0 border border-white/5">
          <TrackCover
            track={track}
            size={64}
            alt={track.album}
            className="w-full h-full object-cover"
            fallback={
              <div className="w-full h-full flex items-center justify-center text-zinc-600">
                <Music size={14} />
              </div>
            }
          />
        </div>
        <div className="min-w-0">
          <p className={`truncate font-semibold ${isCurrent ? 'text-rose-400' : 'text-white'}`}>{track.title}</p>
          <p className="text-[11px] text-zinc-400 truncate">{track.artist}</p>
        </div>
      </div>

      {/* Album */}
      <div className="truncate text-zinc-400 text-xs">{track.album}</div>

      {/* Quality badge & Specs */}
      <div
        onClick={() => onInspect(track)}
        className="flex items-center gap-2 cursor-pointer group/spec truncate"
        title="Bấm để xem chi tiết thông số kỹ thuật âm thanh"
      >
        <span
          className={`text-[9px] font-extrabold uppercase px-2 py-0.5 rounded-full border shrink-0 ${quality.colorClass}`}
        >
          {quality.badge}
        </span>
        <span className="text-[11px] font-mono text-zinc-400 truncate group-hover/spec:text-white transition-colors">
          {track.format}
          {track.sampleRate ? ` • ${formatSampleRate(track.sampleRate)}` : ''}
          {track.size ? ` • ${formatFileSize(track.size)}` : ''}
        </span>
      </div>

      {/* Duration */}
      <div className="text-right font-mono text-zinc-400 text-xs">{formatTime(track.duration)}</div>

      {/* Action buttons */}
      <div className="flex items-center justify-center">
        <button
          onClick={() => onInspect(track)}
          className="p-1 rounded-lg text-zinc-500 hover:text-white hover:bg-white/10 transition-colors"
          title="Thông số âm thanh"
        >
          <Info size={14} />
        </button>
      </div>
    </div>
  );
});

const AlbumCard = memo(function AlbumCard({ album, onPlay }: { album: AlbumItem; onPlay: (tracks: Track[]) => void }) {
  return (
    <div
      onClick={() => onPlay(album.tracks)}
      // Off-screen cards skip layout and paint.
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 260px' }}
      className="group p-3.5 rounded-2xl bg-zinc-900/40 hover:bg-white/5 border border-white/5 transition-colors duration-200 cursor-pointer flex flex-col"
    >
      <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-zinc-800 mb-3 shadow-lg">
        <TrackCover track={album.coverTrack} size={200} alt={album.album}
          className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
          fallback={<div className="grid size-full place-items-center text-zinc-600"><Disc3 size={32} /></div>}
        />
        <button
          onClick={(e) => {
            e.stopPropagation();
            onPlay(album.tracks);
          }}
          className="absolute right-2.5 bottom-2.5 p-3 rounded-full bg-rose-500 text-white shadow-xl opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 hover:scale-110 active:scale-95 transition-all duration-200"
          title="Phát album này"
        >
          <Play size={16} className="fill-current ml-0.5" />
        </button>
      </div>

      <h4 className="font-semibold text-xs text-white truncate group-hover:text-rose-400 transition-colors">
        {album.album}
      </h4>
      <p className="text-[11px] text-zinc-400 truncate mt-0.5">{album.artist ?? VARIOUS_ARTISTS}</p>
      <div className="flex items-center justify-between text-[10px] text-zinc-500 mt-2 pt-2 border-t border-white/5 font-mono">
        <span>{album.tracks.length} bài hát</span>
        {album.year ? <span>{album.year}</span> : null}
      </div>
    </div>
  );
});

export const SubsonicView: React.FC = () => {
  const config = useSubsonicStore((s) => s.config);
  const isConnecting = useSubsonicStore((s) => s.isConnecting);
  const isSyncing = useSubsonicStore((s) => s.isSyncing);
  const syncProgress = useSubsonicStore((s) => s.syncProgress);
  const syncStats = useSubsonicStore((s) => s.syncStats);
  const error = useSubsonicStore((s) => s.error);
  const connect = useSubsonicStore((s) => s.connect);
  const disconnect = useSubsonicStore((s) => s.disconnect);
  const syncLibrary = useSubsonicStore((s) => s.syncLibrary);

  const libraryTracks = useLibraryStore((s) => s.tracks);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const setQueue = useQueueStore((s) => s.setQueue);
  const currentTrack = useQueueStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const togglePlay = usePlayerStore((s) => s.togglePlay);

  const [url, setUrl] = useState(config.url || '');
  const [username, setUsername] = useState(config.username || '');
  const [password, setPassword] = useState(config.password || config.token || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'songs' | 'albums'>('songs');
  const [inspectingTrack, setInspectingTrack] = useState<Track | null>(null);
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);

  // Filter tracks that belong to Navidrome from the local database
  const subsonicTracks = useMemo(() => {
    return libraryTracks.filter((t) => t.source === 'subsonic');
  }, [libraryTracks]);

  const subsonicAlbums = useMemo(
    () => groupAlbums(subsonicTracks).sort((a, b) => albumCollator.compare(a.album, b.album)),
    [subsonicTracks],
  );

  // Lower-cased search text is built once per library change, not per keystroke,
  // and filtering runs at lower priority so typing stays responsive.
  const searchKeys = useMemo(
    () => subsonicTracks.map((t) => `${t.title}\u0000${t.artist}\u0000${t.album}`.toLowerCase()),
    [subsonicTracks],
  );
  const deferredQuery = useDeferredValue(searchQuery);
  const filteredTracks = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return subsonicTracks;
    return subsonicTracks.filter((_, index) => searchKeys[index].includes(q));
  }, [subsonicTracks, searchKeys, deferredQuery]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const showSongList = config.connected && viewMode === 'songs' && subsonicTracks.length > 0;
  const visibleRange = useVirtualRange(scrollRef, listRef, filteredTracks.length, ROW_HEIGHT, 8, showSongList);

  // Album grid: columns follow the same breakpoints as before; rows are windowed like the song list.
  const [albumColumns, setAlbumColumns] = useState(getAlbumColumns);
  const [albumPitch, setAlbumPitch] = useState(280);
  const albumListRef = useRef<HTMLDivElement>(null);
  const showAlbumGrid = config.connected && viewMode === 'albums' && subsonicAlbums.length > 0;
  const albumRowCount = Math.ceil(subsonicAlbums.length / albumColumns);
  const albumRange = useVirtualRange(scrollRef, albumListRef, albumRowCount, albumPitch, 2, showAlbumGrid);

  useEffect(() => {
    const onResize = () => setAlbumColumns(getAlbumColumns());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Card height depends on the width, so measure a rendered row (height + 20px gap) as the pitch.
  useLayoutEffect(() => {
    const row = albumListRef.current?.children[1] as HTMLElement | undefined;
    if (!showAlbumGrid || !row) return;
    const pitch = row.offsetHeight + 20;
    if (pitch > 20 && Math.abs(pitch - albumPitch) > 1) setAlbumPitch(pitch);
  });

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url || !username) return;
    const ok = await connect(url, username, password);
    if (ok) {
      // If first time connecting and no tracks synced, trigger sync
      if (subsonicTracks.length === 0) {
        await syncLibrary('incremental');
      }
    }
  };

  const handlePlaySong = async (track: Track, index: number) => {
    if (currentTrack?.id === track.id) {
      await togglePlay();
    } else {
      setQueue(filteredTracks, index);
      await playTrack(track);
    }
  };

  // Stable callbacks so memoised rows do not re-render when unrelated state changes.
  const playSongRef = useRef(handlePlaySong);
  playSongRef.current = handlePlaySong;
  const onPlay = useCallback((track: Track, index: number) => void playSongRef.current(track, index), []);
  const onInspect = useCallback((track: Track) => setInspectingTrack(track), []);

  const handlePlayAlbum = async (albumTracks: Track[]) => {
    if (albumTracks.length > 0) {
      setQueue(albumTracks, 0);
      await playTrack(albumTracks[0]);
    }
  };

  const formattedLastSync = useMemo(() => {
    const ts = config.syncInfo?.lastSyncTimestamp;
    if (!ts) return 'Chưa đồng bộ lần nào';
    const d = new Date(ts);
    return `${d.toLocaleDateString('vi-VN')} lúc ${d.toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
    })}`;
  }, [config.syncInfo?.lastSyncTimestamp]);

  return (
    <div ref={scrollRef} className="flex-1 overflow-y-auto px-8 py-6 select-none">
      {/* View Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6 pb-5 border-b border-white/5">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-gradient-to-tr from-rose-500/20 to-indigo-500/20 border border-white/10 text-rose-400">
              <Server size={24} />
            </div>
            <div>
              <h2 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
                <span>Máy chủ Navidrome / Subsonic</span>
                {config.connected && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Online
                  </span>
                )}
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Đồng bộ thư viện vào database máy tính • Lần sau chỉ cập nhật bài hát mới (Fast Incremental Sync)
              </p>
            </div>
          </div>
        </div>

        {/* Global Search inside Navidrome */}
        {config.connected && subsonicTracks.length > 0 && (
          <div className="relative w-full md:w-72">
            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              placeholder="Tìm kiếm nhạc Navidrome..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-4 py-2 rounded-xl bg-zinc-900/80 border border-white/10 text-xs text-zinc-200 placeholder-zinc-500 outline-none focus:border-rose-500 transition-colors"
            />
          </div>
        )}
      </div>

      {!config.connected ? (
        /* ================= Connection Form ================= */
        <div className="max-w-xl mx-auto my-6 p-8 rounded-3xl bg-zinc-900/40 border border-white/10 shadow-2xl backdrop-blur-2xl animate-in fade-in duration-300">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2.5 rounded-2xl bg-rose-500/20 text-rose-400">
              <Server size={22} />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Kết nối máy chủ âm nhạc cá nhân</h3>
              <p className="text-xs text-zinc-400">
                Hỗ trợ Navidrome, Gonic, Airsonic, LMS hoặc Subsonic chuẩn API 1.16+
              </p>
            </div>
          </div>

          {error && (
            <div className="my-4 p-3 rounded-xl bg-rose-500/15 border border-rose-500/25 text-rose-300 text-xs flex items-center gap-2 animate-in fade-in">
              <AlertCircle size={16} className="shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleConnect} className="space-y-4 mt-5">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-zinc-300">
                  Địa chỉ máy chủ (Server URL)
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setUrl('http://localhost:4533')}
                    className="text-[10px] text-zinc-400 hover:text-rose-400 transition-colors"
                  >
                    localhost:4533
                  </button>
                </div>
              </div>
              <input
                type="text"
                placeholder="http://localhost:4533 hoặc https://music.yourdomain.com"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                required
                className="w-full px-4 py-2.5 rounded-xl bg-zinc-950 text-xs text-white border border-white/10 focus:border-rose-500 outline-none transition-colors"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Tài khoản (Username)
                </label>
                <input
                  type="text"
                  placeholder="admin"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  className="w-full px-4 py-2.5 rounded-xl bg-zinc-950 text-xs text-white border border-white/10 focus:border-rose-500 outline-none transition-colors"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Mật khẩu (Password)
                </label>
                <input
                  type="password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full px-4 py-2.5 rounded-xl bg-zinc-950 text-xs text-white border border-white/10 focus:border-rose-500 outline-none transition-colors"
                />
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 text-[11px] text-indigo-300/90 leading-relaxed">
              💡 <strong>Cơ chế tự lưu Database:</strong> Khi kết nối, phần mềm sẽ nhập toàn bộ danh sách bài hát từ Navidrome vào database nội bộ (IndexedDB). Lần mở ứng dụng tiếp theo không cần quét lại từ đầu, nghe nhạc ngay lập tức.
            </div>

            <button
              type="submit"
              disabled={isConnecting}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-rose-500 to-indigo-500 text-white font-semibold text-xs shadow-lg shadow-rose-500/25 hover:brightness-110 active:scale-95 transition-all duration-150 disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
            >
              {isConnecting ? (
                <>
                  <RefreshCw size={14} className="animate-spin" />
                  <span>Đang kiểm tra kết nối...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={15} />
                  <span>Kết nối & Nhập nhạc vào Database</span>
                </>
              )}
            </button>
          </form>
          {subsonicTracks.length > 0 && (
            <button type="button" onClick={() => setShowDisconnectConfirm(true)}
              className="mt-4 w-full rounded-xl border border-rose-500/25 px-4 py-2 text-xs text-rose-300 hover:bg-rose-500/10">
              Xóa bài hát máy chủ đã lưu để đổi kết nối…
            </button>
          )}
        </div>
      ) : (
        /* ================= Connected Dashboard ================= */
        <div className="space-y-6 animate-in fade-in duration-300">
          {/* Top Status & Sync Action Hub */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Server Card */}
            <div className="p-5 rounded-2xl bg-zinc-900/50 border border-white/5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Máy chủ máy chủ
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-medium">
                    {config.version ? `v${config.version}` : 'Online'}
                  </span>
                </div>
                <h3 className="text-base font-bold text-white truncate">
                  {config.serverName || 'Navidrome Server'}
                </h3>
                <p className="text-xs text-zinc-400 truncate mt-0.5">{config.url}</p>
                <p className="text-xs text-zinc-500 mt-1">
                  Đăng nhập: <span className="text-zinc-300 font-mono">{config.username}</span>
                </p>
              </div>

              <div className="mt-4 pt-3 border-t border-white/5 flex items-center justify-between">
                <span className="text-[11px] text-zinc-500">
                  {config.lastScanStatus?.scanning ? 'Server đang quét tệp...' : 'Server sẵn sàng'}
                </span>
                <button
                  onClick={() => setShowDisconnectConfirm(true)}
                  className="flex items-center gap-1 text-[11px] text-zinc-400 hover:text-rose-400 transition-colors"
                >
                  <LogOut size={12} />
                  <span>Ngắt kết nối</span>
                </button>
              </div>
            </div>

            {/* Database Storage Stats Card */}
            <div className="p-5 rounded-2xl bg-zinc-900/50 border border-white/5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Dữ liệu trong Database
                  </span>
                  <HardDrive size={14} className="text-rose-400" />
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-extrabold text-white">
                    {subsonicTracks.length}
                  </span>
                  <span className="text-xs text-zinc-400">bài hát</span>
                </div>
                <p className="text-xs text-zinc-400 mt-1">
                  Từ <strong>{subsonicAlbums.length}</strong> album đã đồng bộ
                </p>
              </div>

              <div className="mt-4 pt-3 border-t border-white/5 flex items-center gap-1.5 text-[11px] text-zinc-400">
                <Clock size={12} />
                <span className="truncate">Cập nhật: {formattedLastSync}</span>
              </div>
            </div>

            {/* Actions Card (Fast Sync vs Full Rescan) */}
            <div className="p-5 rounded-2xl bg-zinc-900/50 border border-white/5 flex flex-col justify-between gap-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 mb-1 block">
                  Cơ chế đồng bộ
                </span>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Lần sau bạn chỉ cần bấm <strong>Cập nhật thay đổi</strong> để nạp các bài hát mới mà không mất công quét lại toàn bộ.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                {/* Fast Incremental Sync Button */}
                <button
                  onClick={() => syncLibrary('incremental')}
                  disabled={isSyncing}
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-rose-500 to-indigo-500 hover:brightness-110 active:scale-95 text-white font-semibold text-xs shadow-lg shadow-rose-500/20 transition-all disabled:opacity-50 cursor-pointer"
                  title="Chỉ nạp bài hát và album mới thêm trên Navidrome"
                >
                  <Zap size={14} className={isSyncing ? 'animate-bounce' : 'fill-current'} />
                  <span>Cập nhật thay đổi</span>
                </button>

                {/* Full Rescan Button */}
                <button
                  onClick={() => syncLibrary('full')}
                  disabled={isSyncing}
                  className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 active:scale-95 text-zinc-200 text-xs font-medium transition-all disabled:opacity-50 cursor-pointer"
                  title="Quét lại toàn bộ thư viện Navidrome từ đầu"
                >
                  <RefreshCw size={13} className={isSyncing ? 'animate-spin' : ''} />
                  <span>Quét lại tất cả</span>
                </button>
              </div>
            </div>
          </div>

          {/* Sync Progress Bar Banner (Shown when syncing) */}
          {isSyncing && syncProgress && (
            <div className="p-4 rounded-2xl bg-zinc-900 border border-rose-500/30 shadow-xl animate-in slide-in-from-top-2">
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="font-semibold text-white flex items-center gap-2">
                  <RefreshCw size={14} className="animate-spin text-rose-400" />
                  <span>{syncProgress.step}</span>
                </span>
                <span className="font-mono text-rose-400 font-bold">{syncProgress.percent}%</span>
              </div>
              <div className="w-full h-2 bg-zinc-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-rose-500 via-pink-500 to-indigo-500 transition-all duration-300 rounded-full"
                  style={{ width: `${syncProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {/* Sync Stats Banner */}
          {syncStats && !isSyncing && (
            <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs flex items-center justify-between animate-in fade-in">
              <div className="flex items-center gap-2">
                <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
                <span>
                  Đồng bộ thành công!{' '}
                  {syncStats.added > 0 ? (
                    <strong>Đã thêm {syncStats.added} bài hát mới. </strong>
                  ) : (
                    <span>Thư viện đã là mới nhất. </span>
                  )}
                  {syncStats.updated > 0 && <span>Cập nhật {syncStats.updated} bài hát. </span>}
                  {(syncStats.removed ?? 0) > 0 && <span>Đã gỡ {syncStats.removed} bài không còn trên máy chủ. </span>}
                  Tổng cộng: <strong>{syncStats.total}</strong> bài hát ({syncStats.durationSeconds}s).
                </span>
              </div>
            </div>
          )}

          {/* View Mode Tabs (Songs vs Albums) */}
          <div className="flex items-center justify-between pt-2">
            <div className="flex p-1 rounded-xl bg-zinc-900/80 border border-white/5">
              <button
                onClick={() => setViewMode('songs')}
                className={`flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  viewMode === 'songs'
                    ? 'bg-rose-500 text-white shadow-sm'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <ListMusic size={14} />
                <span>Danh sách bài hát ({subsonicTracks.length})</span>
              </button>
              <button
                onClick={() => setViewMode('albums')}
                className={`flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  viewMode === 'albums'
                    ? 'bg-rose-500 text-white shadow-sm'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Disc3 size={14} />
                <span>Album ({subsonicAlbums.length})</span>
              </button>
            </div>

            {filteredTracks.length > 0 && (
              <button
                onClick={() => handlePlaySong(filteredTracks[0], 0)}
                className="flex items-center gap-2 px-4 py-1.5 rounded-full bg-gradient-to-r from-rose-500 to-indigo-500 text-white text-xs font-semibold shadow-md shadow-rose-500/20 hover:brightness-110 active:scale-95 transition-all"
              >
                <Play size={13} className="fill-current" />
                <span>Phát danh sách</span>
              </button>
            )}
          </div>

          {/* ================= Content View ================= */}
          {subsonicTracks.length === 0 ? (
            <div className="py-16 text-center border-2 border-dashed border-white/10 rounded-3xl bg-zinc-900/20">
              <Sparkles size={36} className="text-zinc-500 mx-auto mb-3" />
              <h4 className="text-base font-bold text-white mb-1">
                Chưa có bài hát nào từ Navidrome trong Database
              </h4>
              <p className="text-xs text-zinc-400 max-w-md mx-auto mb-5 leading-relaxed">
                Bấm nút dưới đây để bắt đầu nhập toàn bộ danh mục âm nhạc từ máy chủ vào cơ sở dữ liệu nội bộ.
              </p>
              <button
                onClick={() => syncLibrary('full')}
                disabled={isSyncing}
                className="px-6 py-2.5 rounded-full bg-gradient-to-r from-rose-500 to-indigo-500 text-white text-xs font-semibold shadow-lg shadow-rose-500/20 hover:scale-105 active:scale-95 transition-all"
              >
                {isSyncing ? 'Đang đồng bộ...' : 'Bắt đầu đồng bộ thư viện'}
              </button>
            </div>
          ) : viewMode === 'songs' ? (
            /* ================= Songs List View ================= */
            <div>
              {/* Table header */}
              <div className="grid grid-cols-[40px_minmax(180px,2fr)_minmax(120px,1.2fr)_minmax(160px,1.2fr)_80px_60px] gap-4 px-4 py-2 text-[11px] font-semibold text-zinc-500 uppercase tracking-wider border-b border-white/5 mb-1">
                <span className="text-center">#</span>
                <span>Tiêu đề</span>
                <span>Album</span>
                <span>Chất lượng & Thông số</span>
                <span className="text-right">Thời lượng</span>
                <span className="text-center">Chi tiết</span>
              </div>

              {/* Only rows near the viewport are mounted; spacers keep the scroll height. */}
              <div ref={listRef}>
                <div style={{ height: visibleRange.start * ROW_HEIGHT }} />
                {filteredTracks.slice(visibleRange.start, visibleRange.end).map((track, offset) => {
                  const idx = visibleRange.start + offset;
                  const isCurrent = currentTrack?.id === track.id;
                  return (
                    <SongRow
                      key={track.id}
                      track={track}
                      index={idx}
                      isCurrent={isCurrent}
                      isPlaying={isCurrent && isPlaying}
                      onPlay={onPlay}
                      onInspect={onInspect}
                    />
                  );
                })}
                <div style={{ height: Math.max(0, filteredTracks.length - visibleRange.end) * ROW_HEIGHT }} />
              </div>
            </div>
          ) : (
            /* ================= Albums Grid View ================= */
            <div ref={albumListRef}>
              <div style={{ height: albumRange.start * albumPitch }} />
              {Array.from({ length: albumRange.end - albumRange.start }, (_, offset) => {
                const row = albumRange.start + offset;
                return (
                  <div
                    key={row}
                    className="grid gap-5 mb-5"
                    style={{ gridTemplateColumns: `repeat(${albumColumns}, minmax(0, 1fr))` }}
                  >
                    {subsonicAlbums.slice(row * albumColumns, (row + 1) * albumColumns).map((album) => (
                      <AlbumCard key={album.key} album={album} onPlay={handlePlayAlbum} />
                    ))}
                  </div>
                );
              })}
              <div style={{ height: Math.max(0, albumRowCount - albumRange.end) * albumPitch }} />
            </div>
          )}
        </div>
      )}

      {/* Disconnect Confirmation Modal */}
      {showDisconnectConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-md bg-zinc-950 border border-white/10 rounded-3xl p-6 shadow-2xl flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-2xl bg-amber-500/20 text-amber-400">
                <LogOut size={20} />
              </div>
              <div>
                <h3 className="font-bold text-sm text-white">Xác nhận ngắt kết nối</h3>
                <p className="text-xs text-zinc-400">Bạn muốn làm gì với các bài hát đã đồng bộ?</p>
              </div>
            </div>

            <p className="text-xs text-zinc-300 leading-relaxed">
              Bạn có thể chỉ đăng xuất khỏi máy chủ nhưng vẫn giữ lại các bài hát đã lưu trong Database, hoặc xóa sạch chúng khỏi thư viện.
            </p>

            <div className="flex flex-col gap-2 pt-2">
              <button
                onClick={async () => {
                  await disconnect(false);
                  setShowDisconnectConfirm(false);
                }}
                className="w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors"
              >
                Chỉ ngắt kết nối (Giữ bài hát trong thư viện)
              </button>
              <button
                onClick={async () => {
                  await disconnect(true);
                  setShowDisconnectConfirm(false);
                }}
                className="w-full py-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-xs font-semibold border border-rose-500/30 transition-colors"
              >
                Ngắt kết nối & Xóa sạch bài hát Navidrome khỏi Database
              </button>
              <button
                onClick={() => setShowDisconnectConfirm(false)}
                className="w-full py-2 rounded-xl text-zinc-500 hover:text-zinc-300 text-xs transition-colors"
              >
                Hủy bỏ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Audio Specs Modal */}
      <LazyAudioSpecsModal
        track={inspectingTrack}
        isOpen={Boolean(inspectingTrack)}
        onClose={() => setInspectingTrack(null)}
      />
    </div>
  );
};
