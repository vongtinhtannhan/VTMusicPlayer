import React, { useEffect, useMemo, useRef, useState } from 'react';
import { beginLoading } from '../../stores/useLoadingTasks';
import { WindowedRows } from '../ui/WindowedRows';
import { Play, Plus, Trash2, ListMusic, Music, Flame, Sparkles, Clock, Heart, Disc, Upload, Download, X, Pencil, Star, Shuffle } from 'lucide-react';
import { SmartPlaylistEditorModal } from '../modals/SmartPlaylistEditorModal';
import { useSmartPlaylistStore } from '../../stores/useSmartPlaylistStore';
import { countSmartPlaylist, evaluateSmartPlaylist, usesPlayCount, type CustomSmartPlaylist } from '../../services/smartRules';
import { decodeM3u, exportM3u, matchM3u, parseM3u, playlistNameFromFile } from '../../services/m3u';
import { SMART_PLAYLIST_IDS, useLibraryStore } from '../../stores/useLibraryStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { askText } from '../../stores/usePromptStore';
import { offerUndo } from '../../stores/useToastStore';
import { useStatsStore, type TrackPlayStat } from '../../stores/useStatsStore';
import type { Track } from '../../types';
import { formatTime, formatAudioSummary, getAudioQualityInfo } from '../../utils/format';
import { TrackCover } from '../ui/TrackCover';

interface SmartPlaylistDef {
  id: string;
  name: string;
  badge: string;
  description: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  colorClass: string;
  /** Depends on play counts, so it is worth recomputing after a listen. */
  usesPlays: boolean;
  getTracks: (tracks: Track[], trackMap: PlayStats) => Track[];
  /** Length of getTracks() without sorting the library. */
  count: (tracks: Track[]) => number;
}

type PlayStats = Record<string, TrackPlayStat>;
const NO_STATS: PlayStats = {};

const isHiRes = (t: Track) => Boolean(
  t.isHiRes ||
  (t.bitsPerSample && t.bitsPerSample >= 24) ||
  (t.sampleRate && t.sampleRate >= 88200) ||
  t.format === 'DSD');
const isFavorite = (t: Track) => Boolean(t.isFavorite);
const countWhere = (tracks: Track[], test: (track: Track) => boolean) =>
  tracks.reduce((total, track) => total + (test(track) ? 1 : 0), 0);

const SMART_PLAYLISTS: SmartPlaylistDef[] = [
  {
    id: SMART_PLAYLIST_IDS.topPlayed,
    name: 'Nghe nhiều nhất (Top Played)',
    badge: 'HOT',
    description: '25 bài hát có lượt nghe và thời lượng thưởng thức nhiều nhất trong thư viện',
    icon: Flame,
    colorClass: 'text-amber-400 bg-amber-500/15 border-amber-500/30',
    usesPlays: true,
    count: (allTracks) => Math.min(25, allTracks.length),
    getTracks: (allTracks, trackMap) => {
      return [...allTracks]
        .sort((a, b) => (trackMap[b.id]?.count || 0) - (trackMap[a.id]?.count || 0))
        .slice(0, 25);
    },
  },
  {
    id: SMART_PLAYLIST_IDS.hiRes,
    name: 'Hi-Res Lossless (24-bit / 96k+)',
    badge: 'HI-RES',
    description: 'Tuyển tập toàn bộ bản ghi âm chuẩn Audiophile chất lượng phòng thu',
    icon: Sparkles,
    colorClass: 'text-emerald-400 bg-emerald-500/15 border-emerald-500/30',
    usesPlays: false,
    count: (allTracks) => countWhere(allTracks, isHiRes),
    getTracks: (allTracks) => allTracks.filter(isHiRes),
  },
  {
    id: SMART_PLAYLIST_IDS.recent,
    name: 'Mới thêm gần đây (Recently Added)',
    badge: 'NEW',
    description: '30 bài hát được nhập vào thư viện gần đây nhất',
    icon: Clock,
    colorClass: 'text-blue-400 bg-blue-500/15 border-blue-500/30',
    usesPlays: false,
    count: (allTracks) => Math.min(30, allTracks.length),
    getTracks: (allTracks) => {
      return [...allTracks].sort((a, b) => (b.dateAdded || 0) - (a.dateAdded || 0)).slice(0, 30);
    },
  },
  {
    id: SMART_PLAYLIST_IDS.favorites,
    name: 'Yêu thích tuyển chọn (Favorites)',
    badge: 'FAV',
    description: 'Tất cả các bài hát bạn đã thả tim yêu thích',
    icon: Heart,
    colorClass: 'text-rose-400 bg-rose-500/15 border-rose-500/30',
    usesPlays: false,
    count: (allTracks) => countWhere(allTracks, isFavorite),
    getTracks: (allTracks) => allTracks.filter(isFavorite),
  },
];

export const PlaylistsView: React.FC = () => {
  const playlists = useLibraryStore((s) => s.playlists);
  const tracks = useLibraryStore((s) => s.tracks);
  const activePlaylistId = useLibraryStore((s) => s.activePlaylistId);
  const openPlaylist = useLibraryStore((s) => s.openPlaylist);
  const createPlaylist = useLibraryStore((s) => s.createPlaylist);
  const deletePlaylistWithUndo = useLibraryStore((s) => s.deletePlaylistWithUndo);
  const removeTrackFromPlaylist = useLibraryStore((s) => s.removeTrackFromPlaylist);
  const createPlaylistWithTracks = useLibraryStore((s) => s.createPlaylistWithTracks);
  const m3uInput = useRef<HTMLInputElement>(null);
  const [m3uNotice, setM3uNotice] = useState<{ kind: 'info' | 'warn' | 'error'; text: string; details?: string[] } | null>(null);
  const setQueue = useQueueStore((s) => s.setQueue);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const trackMap = useStatsStore((s) => s.trackMap);

  const customSmart = useSmartPlaylistStore((s) => s.items);
  const removeCustomSmart = useSmartPlaylistStore((s) => s.remove);
  const [editingSmart, setEditingSmart] = useState<CustomSmartPlaylist | 'new' | null>(null);

  const selectedPlaylist = playlists.find((playlist) => playlist.id === activePlaylistId);
  const smartPlaylists = useMemo(() => [
    ...SMART_PLAYLISTS.map((playlist) => ({
      ...playlist,
      custom: undefined as CustomSmartPlaylist | undefined,
    })),
    ...customSmart.map((def) => ({
      id: def.id,
      name: def.name,
      badge: 'TÙY CHỈNH',
      description: `${def.rules.length} điều kiện (${def.match === 'all' ? 'khớp tất cả' : 'khớp bất kỳ'})`,
      icon: Star,
      colorClass: 'text-amber-400 bg-amber-500/15 border-amber-500/30',
      custom: def as CustomSmartPlaylist | undefined,
      usesPlays: usesPlayCount(def),
      count: (all: Track[], stats: PlayStats) => countSmartPlaylist(all, def, (id) => stats[id]?.count || 0),
      getTracks: (all: Track[], stats: PlayStats, seed: number) =>
        evaluateSmartPlaylist(all, def, (id) => stats[id]?.count || 0, undefined, seed),
    })),
  ], [customSmart]);
  const activeSmart = selectedPlaylist ? undefined
    : smartPlaylists.find((playlist) => playlist.id === activePlaylistId) ?? smartPlaylists[0];
  const activeSmartId = activeSmart?.id;
  // A random playlist gets a new order each time it is opened or reshuffled, and keeps it in between.
  const [shuffleRound, setShuffleRound] = useState(0);
  const seed = useMemo(() => 1 + Math.floor(Math.random() * 0x7ffffffe), [activeSmartId, shuffleRound]);
  const activeStats = activeSmart?.usesPlays ? trackMap : NO_STATS;
  const smartTracks = useMemo(() => activeSmart?.getTracks(tracks, activeStats, seed), [activeSmart, tracks, activeStats, seed]);

  // Only the open playlist is built. The other ones just show how many tracks they have, which is
  // counted when the app is idle; the previous numbers stay up meanwhile.
  const [counts, setCounts] = useState<Record<string, number>>({});
  const countStats = smartPlaylists.some((playlist) => playlist.custom && playlist.usesPlays) ? trackMap : NO_STATS;
  useEffect(() => {
    const idle = window.requestIdleCallback(() => {
      setCounts(Object.fromEntries(smartPlaylists.map((playlist) => [playlist.id, playlist.count(tracks, countStats)])));
    }, { timeout: 1000 });
    return () => window.cancelIdleCallback(idle);
  }, [smartPlaylists, tracks, countStats]);

  const currentTracks = useMemo(() => {
    if (smartTracks) return smartTracks;
    if (!selectedPlaylist?.trackIds.length) return [];
    const tracksById = new Map(tracks.map((track) => [track.id, track]));
    return selectedPlaylist.trackIds.map((id) => tracksById.get(id)).filter((track) => track !== undefined);
  }, [smartTracks, selectedPlaylist, tracks]);

  const handleCreateNew = async () => {
    const name = await askText({ title: 'Tên danh sách phát mới', initial: 'Tuyển tập yêu thích' });
    if (name) {
      const pl = await createPlaylist(name).catch(() => null);
      if (!pl) return;
      openPlaylist(pl.id);
    }
  };

  const handleImportM3u = async (file: File | undefined) => {
    if (!file) return;
    const done = beginLoading('Đang nhập danh sách phát M3U…');
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error('Tệp quá lớn để là một playlist.');
      const { entries, streams } = parseM3u(decodeM3u(new Uint8Array(await file.arrayBuffer())));
      if (entries.length === 0 && streams === 0) throw new Error('Không tìm thấy bài hát nào trong tệp này.');
      const { trackIds, missing } = matchM3u(entries, tracks);
      const name = playlistNameFromFile(file.name);
      const playlist = await createPlaylistWithTracks(name, trackIds);
      openPlaylist(playlist.id);
      const notes: string[] = [];
      if (missing.length) notes.push(`${missing.length} bài không có trong thư viện`);
      if (streams) notes.push(`${streams} luồng web bị bỏ qua`);
      setM3uNotice({
        kind: notes.length ? 'warn' : 'info',
        text: `Đã nhập "${name}": ${playlist.trackIds.length} bài${notes.length ? ` (${notes.join(', ')})` : ''}.`,
        details: missing.slice(0, 20).map((entry) => entry.title || entry.location),
      });
    } catch (error) {
      setM3uNotice({ kind: 'error', text: error instanceof Error ? error.message : 'Không đọc được tệp M3U.' });
    } finally {
      done();
    }
  };

  const handleExportM3u = () => {
    const { text, skipped } = exportM3u(currentTracks);
    const name = (activeSmart ? activeSmart.name : selectedPlaylist?.name) || 'Playlist';
    const url = URL.createObjectURL(new Blob([text], { type: 'audio/x-mpegurl' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${name.replace(/[\\/:*?"<>|]/g, '_')}.m3u8`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setM3uNotice(skipped
      ? { kind: 'warn', text: `Đã xuất ${currentTracks.length - skipped} bài; ${skipped} bài không có đường dẫn tệp trên máy (nhạc stream hoặc lưu trong trình duyệt) bị bỏ qua.` }
      : { kind: 'info', text: `Đã xuất ${currentTracks.length} bài ra M3U8.` });
  };

  const handlePlayAll = async () => {
    if (currentTracks.length > 0) {
      setQueue(currentTracks, 0);
      await playTrack(currentTracks[0]);
    }
  };

  return (
    <div className="flex-1 flex h-full overflow-hidden select-none">
      {editingSmart && (
        <SmartPlaylistEditorModal
          initial={editingSmart === 'new' ? undefined : editingSmart}
          onClose={() => setEditingSmart(null)}
          onSaved={(saved) => openPlaylist(saved.id)}
        />
      )}
      {/* Left Column: Playlists Sidebar */}
      <div className="w-80 border-r border-white/5 flex flex-col p-5 overflow-y-auto space-y-6">
        {/* Smart Playlists Section */}
        <div>
          <div className="flex items-center gap-2 text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-2.5 px-2">
            <Sparkles size={13} className="text-rose-400" />
            <span className="flex-1">Danh sách phát thông minh</span>
            <button
              onClick={() => setEditingSmart('new')}
              className="p-1 rounded-lg bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 transition-colors"
              title="Tạo smart playlist theo điều kiện của bạn"
              aria-label="Tạo smart playlist"
            >
              <Plus size={14} />
            </button>
          </div>

          <div className="space-y-1">
            {smartPlaylists.map((sp) => {
              const isSelected = activeSmart?.id === sp.id;
              const Icon = sp.icon;

              return (
                <div key={sp.id} className="group flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => openPlaylist(sp.id)}
                  aria-current={isSelected ? 'true' : undefined}
                  className={`flex min-w-0 flex-1 items-center justify-between px-3 py-2.5 rounded-xl cursor-pointer text-xs transition-all ${
                    isSelected
                      ? 'bg-rose-500/15 text-white font-semibold border border-rose-500/20 shadow-sm'
                      : 'hover:bg-white/5 text-zinc-400 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5 truncate">
                    <Icon size={15} className={isSelected ? 'text-rose-400' : 'text-zinc-500'} />
                    <span className="truncate">{sp.name}</span>
                  </div>
                  <span className="text-[10px] font-mono text-zinc-500 font-bold bg-white/5 px-2 py-0.5 rounded-full">
                    {isSelected ? currentTracks.length : counts[sp.id] ?? '…'}
                  </span>
                </button>
                {sp.custom && (
                  <div className="flex shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                    <button onClick={() => setEditingSmart(sp.custom!)} className="p-1 text-zinc-500 hover:text-white" title="Sửa" aria-label={`Sửa ${sp.name}`}><Pencil size={12} /></button>
                    <button
                      onClick={() => {
                        if (!window.confirm(`Xóa smart playlist "${sp.name}"?`)) return;
                        removeCustomSmart(sp.id);
                        if (activePlaylistId === sp.id) openPlaylist(SMART_PLAYLIST_IDS.topPlayed);
                      }}
                      className="p-1 text-zinc-500 hover:text-rose-400" title="Xóa" aria-label={`Xóa ${sp.name}`}
                    ><Trash2 size={12} /></button>
                  </div>
                )}
                </div>
              );
            })}
          </div>
        </div>

        {/* User Playlists Section */}
        <div>
          <div className="flex items-center justify-between mb-2.5 px-2">
            <div className="flex items-center gap-2 text-[11px] font-bold text-zinc-400 uppercase tracking-wider">
              <ListMusic size={13} className="text-zinc-400" />
              <span>Playlist của tôi</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => m3uInput.current?.click()}
                className="p-1 rounded-lg bg-white/5 text-zinc-300 hover:bg-white/10 transition-colors"
                title="Nhập playlist M3U / M3U8"
                aria-label="Nhập playlist M3U"
              >
                <Upload size={14} />
              </button>
              <button
                onClick={handleCreateNew}
                className="p-1 rounded-lg bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 transition-colors"
                title="Tạo playlist mới"
              >
                <Plus size={14} />
              </button>
              <input
                ref={m3uInput}
                type="file"
                accept=".m3u,.m3u8,audio/x-mpegurl,application/vnd.apple.mpegurl"
                className="hidden"
                onChange={(e) => { void handleImportM3u(e.target.files?.[0]); e.target.value = ''; }}
              />
            </div>
          </div>

          {playlists.length === 0 ? (
            <div className="text-xs text-zinc-500 italic px-2 py-3">
              Chưa có playlist tự tạo. Bấm "+" để tạo playlist mới.
            </div>
          ) : (
            <div className="space-y-1">
              {playlists.map((pl) => {
                const isSelected = selectedPlaylist?.id === pl.id;
                return (
                  <div
                    key={pl.id}
                    className={`flex items-center justify-between rounded-xl text-xs transition-colors group ${
                      isSelected
                        ? 'bg-rose-500/15 text-white font-semibold border border-rose-500/20'
                        : 'hover:bg-white/5 text-zinc-400 hover:text-white'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => openPlaylist(pl.id)}
                      aria-current={isSelected ? 'true' : undefined}
                      className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2.5 text-left"
                    >
                      <ListMusic size={15} className={isSelected ? 'text-rose-400' : 'text-zinc-500'} />
                      <span className="truncate">{pl.name}</span>
                    </button>

                    <div className="flex items-center gap-2 pr-3">
                      <span className="text-[10px] font-mono text-zinc-500">
                        {pl.trackIds.length}
                      </span>
                      <button
                        onClick={() => void deletePlaylistWithUndo(pl.id)
                          .then((undo) => offerUndo('Đã xóa playlist', `"${pl.name}" (${pl.trackIds.length} bài). Các bài hát vẫn còn trong thư viện.`, undo))
                          .catch(() => {})}
                        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1 hover:text-rose-400 text-zinc-500 transition-opacity"
                        title="Xóa playlist"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right Column: Playlist Content */}
      <div className="flex-1 flex flex-col p-8 overflow-y-auto">
        <div className="flex items-end justify-between mb-6 pb-6 border-b border-white/5">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30">
                {activeSmart ? activeSmart.badge : 'PLAYLIST TỰ TẠO'}
              </span>
            </div>
            <h3 className="text-3xl font-extrabold text-white mt-1.5">
              {activeSmart ? activeSmart.name : selectedPlaylist?.name || 'Playlist'}
            </h3>
            <p className="text-xs text-zinc-400 mt-1">
              {activeSmart ? activeSmart.description : `${currentTracks.length} bài hát trong danh sách`}
              {' • '}
              <span className="font-mono font-semibold text-zinc-300">{currentTracks.length} bài hát</span>
            </p>
          </div>

          {currentTracks.length > 0 && (
            <div className="flex items-center gap-2">
            {activeSmart?.custom?.sort === 'random' && (
              <button
                onClick={() => setShuffleRound((round) => round + 1)}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-white/5 border border-white/10 text-zinc-200 text-xs font-semibold hover:bg-white/10 transition-colors"
                title="Xếp lại theo một thứ tự ngẫu nhiên khác"
              >
                <Shuffle size={14} />
                <span>Xáo lại</span>
              </button>
            )}
            <button
              onClick={handleExportM3u}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-white/5 border border-white/10 text-zinc-200 text-xs font-semibold hover:bg-white/10 transition-colors"
              title="Xuất ra M3U8 để dùng trong trình phát khác"
            >
              <Download size={14} />
              <span>Xuất M3U</span>
            </button>
            <button
              onClick={handlePlayAll}
              className="flex items-center gap-2 px-6 py-2.5 rounded-full bg-gradient-to-r from-rose-500 to-indigo-500 text-white font-semibold text-xs shadow-lg shadow-rose-500/25 hover:scale-105 active:scale-95 transition-all"
            >
              <Play size={16} className="fill-current" />
              <span>Phát tất cả</span>
            </button>
            </div>
          )}
        </div>

        {m3uNotice && (
          <div
            role="status"
            className={`-mt-3 mb-5 rounded-xl border px-3 py-2 text-xs flex items-start justify-between gap-3 ${
              m3uNotice.kind === 'error' ? 'border-red-500/30 bg-red-500/10 text-red-200'
                : m3uNotice.kind === 'warn' ? 'border-amber-500/30 bg-amber-500/10 text-amber-100'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100'
            }`}
          >
            <div className="min-w-0">
              <div>{m3uNotice.text}</div>
              {m3uNotice.details && m3uNotice.details.length > 0 && (
                <details className="mt-1 text-[11px] opacity-80">
                  <summary className="cursor-pointer">Các bài không tìm thấy</summary>
                  <ul className="mt-1 space-y-0.5">
                    {m3uNotice.details.map((line, i) => <li key={i} className="truncate">{line}</li>)}
                  </ul>
                </details>
              )}
            </div>
            <button onClick={() => setM3uNotice(null)} aria-label="Đóng thông báo" className="opacity-70 hover:opacity-100">
              <X size={13} />
            </button>
          </div>
        )}

        {currentTracks.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center py-20 text-zinc-500">
            <Music size={40} className="text-zinc-600 mb-2" />
            <p className="text-sm font-medium">Danh sách này chưa có bài hát nào phù hợp.</p>
            <p className="text-xs text-zinc-600 mt-1">
              Hãy thêm nhạc hoặc nghe nhiều hơn để kích hoạt danh sách thông minh.
            </p>
          </div>
        ) : (
          <WindowedRows count={currentTracks.length} height={64} renderRow={(i) => {
              const track = currentTracks[i];
              const quality = getAudioQualityInfo(track);
              return (
                <div
                  key={track.id}
                  onClick={() => {
                    setQueue(currentTracks, i);
                    playTrack(track);
                  }}
                  className="flex items-center justify-between px-4 py-2.5 rounded-2xl hover:bg-white/5 cursor-pointer text-xs text-zinc-300 group transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span className="font-mono text-zinc-500 w-6 text-center shrink-0">{i + 1}</span>
                    <div className="w-10 h-10 rounded-xl overflow-hidden bg-zinc-800 shrink-0 shadow-md">
                      <TrackCover
                        track={track}
                        size={96}
                        alt={track.album}
                        className="w-full h-full object-cover"
                        fallback={
                          <div className="w-full h-full flex items-center justify-center text-zinc-600">
                            <Music size={16} />
                          </div>
                        }
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="font-semibold text-white truncate">{track.title}</p>
                      <p className="text-[11px] text-zinc-400 truncate">{track.artist} • {track.album}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 shrink-0">
                    <span
                      className={`text-[9px] font-extrabold uppercase px-2 py-0.5 rounded-full border ${quality.colorClass}`}
                    >
                      {quality.badge}
                    </span>
                    <span className="font-mono text-zinc-400 text-xs w-12 text-right">
                      {formatTime(track.duration)}
                    </span>
                    {selectedPlaylist && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void removeTrackFromPlaylist(selectedPlaylist.id, track.id).catch(() => {});
                        }}
                        className="opacity-0 group-hover:opacity-100 p-1 text-zinc-500 hover:text-rose-400 transition-opacity"
                        title="Xóa khỏi playlist này"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              );
          }} />
        )}
      </div>
    </div>
  );
};
