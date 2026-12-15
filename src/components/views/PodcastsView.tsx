import React, { useState, useEffect, useMemo, useDeferredValue } from 'react';
import {
  Mic,
  Play,
  Pause,
  Plus,
  Trash2,
  Clock,
  Calendar,
  RefreshCw,
  Search,
  CheckCircle2,
  Circle,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import { usePodcastStore, podcastUnplayedCount } from '../../stores/usePodcastStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { usePrefsStore } from '../../stores/usePrefsStore';
import type { PodcastEpisode } from '../../types';
import { formatTime } from '../../utils/format';

const EPISODE_PAGE = 40;
const SPEEDS = [1, 1.25, 1.5, 1.75, 2];

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('vi-VN');
}

function formatUpdated(timestamp?: number): string {
  if (!timestamp) return 'Chưa cập nhật';
  const minutes = Math.round((Date.now() - timestamp) / 60000);
  if (minutes < 1) return 'Vừa cập nhật';
  if (minutes < 60) return `Cập nhật ${minutes} phút trước`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Cập nhật ${hours} giờ trước`;
  return `Cập nhật ${Math.round(hours / 24)} ngày trước`;
}

export const PodcastsView: React.FC = () => {
  const channels = usePodcastStore((s) => s.channels);
  const selectedChannel = usePodcastStore((s) => s.channels.find(({ id }) => id === s.selectedChannelId));
  const selectChannel = usePodcastStore((s) => s.selectChannel);
  const addPodcastFeed = usePodcastStore((s) => s.addPodcastFeed);
  const removePodcastChannel = usePodcastStore((s) => s.removePodcastChannel);
  const playEpisode = usePodcastStore((s) => s.playEpisode);
  const refreshChannel = usePodcastStore((s) => s.refreshChannel);
  const refreshAllChannels = usePodcastStore((s) => s.refreshAllChannels);
  const markEpisodePlayed = usePodcastStore((s) => s.markEpisodePlayed);
  const markChannelPlayed = usePodcastStore((s) => s.markChannelPlayed);
  const isLoading = usePodcastStore((s) => s.isLoading);
  const isRefreshing = usePodcastStore((s) => s.isRefreshing);
  const error = usePodcastStore((s) => s.error);
  const cancelPodcastFeed = usePodcastStore((s) => s.cancelPodcastFeed);

  const currentTrack = useQueueStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const togglePlay = usePlayerStore((s) => s.togglePlay);

  const [isAdding, setIsAdding] = useState(false);
  const [rssUrl, setRssUrl] = useState('');
  const [filter, setFilter] = useState<'all' | 'unplayed'>('all');
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(EPISODE_PAGE);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const deferredQuery = useDeferredValue(query);

  useEffect(() => cancelPodcastFeed, [cancelPodcastFeed]);
  useEffect(() => setVisibleCount(EPISODE_PAGE), [selectedChannel?.id, filter, deferredQuery]);

  const closeAddForm = () => {
    cancelPodcastFeed();
    setIsAdding(false);
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rssUrl.trim()) return;
    const success = await addPodcastFeed(rssUrl.trim());
    if (success) {
      setRssUrl('');
      setIsAdding(false);
    }
  };

  const handlePlayEpisode = async (ep: PodcastEpisode) => {
    if (currentTrack?.id === ep.id) {
      await togglePlay();
    } else {
      await playEpisode(ep);
    }
  };

  const handleRefreshChannel = async () => {
    if (!selectedChannel) return;
    setRefreshingId(selectedChannel.id);
    await refreshChannel(selectedChannel.id);
    setRefreshingId(null);
  };

  const unplayedCounts = useMemo(
    () => new Map(channels.map((ch) => [ch.id, podcastUnplayedCount(ch.episodes)])),
    [channels],
  );

  const episodes = useMemo(() => {
    if (!selectedChannel) return [];
    const q = deferredQuery.trim().toLowerCase();
    return selectedChannel.episodes.filter((ep) =>
      (filter === 'all' || !ep.isCompleted) &&
      (!q || ep.title.toLowerCase().includes(q) || ep.description.toLowerCase().includes(q)));
  }, [selectedChannel, filter, deferredQuery]);

  const playingPodcast = currentTrack?.source === 'podcast' ? currentTrack : null;

  return (
    <div className="flex-1 flex h-full overflow-hidden select-none">
      {/* Channels Sidebar */}
      <div className="w-80 border-r border-white/5 flex flex-col p-6 overflow-y-auto bg-zinc-950/40">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Mic size={20} className="text-rose-400" />
            <h2 className="text-xl font-bold text-white">Kênh Podcast</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => void refreshAllChannels()}
              disabled={isRefreshing}
              className="p-1.5 rounded-lg bg-white/10 text-zinc-300 hover:bg-white/15 transition-colors disabled:opacity-50"
              title="Kiểm tra tập mới ở tất cả các kênh"
              aria-label="Cập nhật tất cả kênh"
            >
              <RefreshCw size={16} className={isRefreshing ? 'animate-spin' : ''} />
            </button>
            <button
              onClick={() => isAdding ? closeAddForm() : setIsAdding(true)}
              className="p-1.5 rounded-lg bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 transition-colors"
              title="Thêm kênh RSS mới"
              aria-label="Thêm kênh RSS mới"
            >
              <Plus size={16} />
            </button>
          </div>
        </div>

        {/* Add RSS Form */}
        {isAdding && (
          <form onSubmit={handleAddSubmit} className="mb-4 p-3 rounded-2xl bg-zinc-900 border border-white/10 space-y-2">
            <label className="block text-[11px] font-semibold text-zinc-300">Đường dẫn RSS Podcast Feed</label>
            <input
              type="url"
              placeholder="https://example.com/podcast.rss"
              value={rssUrl}
              onChange={(e) => setRssUrl(e.target.value)}
              required
              className="w-full px-3 py-1.5 rounded-xl bg-zinc-950 text-xs text-white border border-white/10 outline-none focus:border-rose-500"
            />
            <div className="flex gap-2 pt-1">
              <button
                type="submit"
                disabled={isLoading}
                className="flex-1 py-1.5 rounded-lg bg-rose-500 text-white text-xs font-semibold hover:bg-rose-600 transition-colors disabled:opacity-50"
              >
                {isLoading ? 'Đang nạp...' : 'Thêm kênh'}
              </button>
              <button
                type="button"
                onClick={closeAddForm}
                className="px-3 py-1.5 rounded-lg bg-white/10 text-zinc-300 text-xs hover:bg-white/15"
              >
                Hủy
              </button>
            </div>
          </form>
        )}
        {error && <p role="alert" className="mb-2 text-xs text-rose-400">{error}</p>}

        {/* Channels List */}
        <div className="space-y-2">
          {channels.map((ch) => {
            const isSelected = selectedChannel?.id === ch.id;
            const unplayed = unplayedCounts.get(ch.id) ?? 0;
            return (
              <div
                key={ch.id}
                onClick={() => selectChannel(ch.id)}
                className={`p-3 rounded-2xl flex items-center justify-between cursor-pointer transition-all duration-150 group ${
                  isSelected
                    ? 'bg-rose-500/15 border border-rose-500/25 text-white'
                    : 'bg-zinc-900/30 hover:bg-zinc-900/60 border border-white/5 text-zinc-400 hover:text-white'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-12 h-12 rounded-xl overflow-hidden bg-zinc-800 shrink-0">
                    <img src={ch.coverUrl} alt={ch.title} loading="lazy" className="w-full h-full object-cover" />
                  </div>
                  <div className="min-w-0">
                    <h4 className={`text-xs font-bold truncate ${isSelected ? 'text-white' : 'text-zinc-200'}`}>
                      {ch.title}
                    </h4>
                    <p className="text-[11px] text-zinc-400 truncate">{ch.author}</p>
                    <span className="text-[10px] text-zinc-500">
                      {ch.episodes.length} tập{unplayed > 0 ? ` • ${unplayed} chưa nghe` : ''}
                    </span>
                  </div>
                </div>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    if (window.confirm(`Xóa kênh "${ch.title}"?`)) {
                      removePodcastChannel(ch.id);
                    }
                  }}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 text-zinc-500 hover:text-rose-400 transition-opacity"
                  title="Xóa kênh"
                  aria-label={`Xóa kênh ${ch.title}`}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Episodes List View */}
      <div className="flex-1 flex flex-col p-8 overflow-y-auto">
        {selectedChannel ? (
          <>
            {/* Channel Banner */}
            <div className="flex items-start gap-6 mb-6 pb-6 border-b border-white/5">
              <div className="w-32 h-32 rounded-2xl overflow-hidden shadow-2xl bg-zinc-800 shrink-0 border border-white/10">
                <img src={selectedChannel.coverUrl} alt={selectedChannel.title} className="w-full h-full object-cover" />
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-[10px] font-bold text-rose-400 uppercase tracking-wider">PODCAST CHANNEL</span>
                <h3 className="text-2xl font-extrabold text-white mt-1">{selectedChannel.title}</h3>
                <p className="text-xs font-medium text-zinc-300 mt-0.5">{selectedChannel.author}</p>
                <p className="text-xs text-zinc-400 mt-2 line-clamp-3 leading-relaxed">{selectedChannel.description}</p>
                <div className="flex flex-wrap items-center gap-2 mt-3">
                  <button
                    onClick={() => void handleRefreshChannel()}
                    disabled={refreshingId === selectedChannel.id}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-zinc-200 text-[11px] font-medium transition-colors disabled:opacity-50"
                  >
                    <RefreshCw size={12} className={refreshingId === selectedChannel.id ? 'animate-spin' : ''} />
                    <span>Tìm tập mới</span>
                  </button>
                  <button
                    onClick={() => void markChannelPlayed(selectedChannel.id, true)}
                    className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white text-[11px] transition-colors"
                  >
                    Đánh dấu tất cả đã nghe
                  </button>
                  <span className="text-[11px] text-zinc-500">{formatUpdated(selectedChannel.lastUpdated)}</span>
                </div>
              </div>
            </div>

            {/* Now playing controls for the current podcast */}
            {playingPodcast && <PodcastNowPlaying title={playingPodcast.title} />}

            {/* Filters */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div className="flex p-1 rounded-xl bg-zinc-900/80 border border-white/5">
                {([['all', `Tất cả (${selectedChannel.episodes.length})`], ['unplayed', `Chưa nghe (${unplayedCounts.get(selectedChannel.id) ?? 0})`]] as const).map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => setFilter(id)}
                    aria-pressed={filter === id}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      filter === id ? 'bg-rose-500 text-white shadow-sm' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-64">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm tập..."
                  aria-label="Tìm tập podcast"
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-zinc-900/80 border border-white/10 text-xs text-zinc-200 placeholder-zinc-500 outline-none focus:border-rose-500 transition-colors"
                />
              </div>
            </div>

            {/* Episodes */}
            <div className="space-y-3">
              {episodes.length === 0 && (
                <p className="py-10 text-center text-xs text-zinc-500">
                  {filter === 'unplayed' && !query ? 'Bạn đã nghe hết các tập của kênh này.' : 'Không có tập nào khớp.'}
                </p>
              )}
              {episodes.slice(0, visibleCount).map((ep) => {
                const isCurrent = currentTrack?.id === ep.id;
                const isPlayingThis = isCurrent && isPlaying;
                const hasProgress = !ep.isCompleted && ep.playbackPosition > 5;
                const percent = ep.duration > 0 ? Math.min(100, (ep.playbackPosition / ep.duration) * 100) : 0;
                return (
                  <div
                    key={ep.id}
                    className={`p-4 rounded-2xl border transition-all group ${
                      isCurrent ? 'bg-zinc-900 border-rose-500/30' : 'bg-zinc-900/40 hover:bg-zinc-900 border-white/5 hover:border-white/10'
                    } ${ep.isCompleted && !isCurrent ? 'opacity-60 hover:opacity-100' : ''}`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="min-w-0 flex-1 pr-6">
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500 mb-1">
                          {ep.pubDate && (
                            <span className="flex items-center gap-1">
                              <Calendar size={12} />
                              <span>{formatDate(ep.pubDate)}</span>
                            </span>
                          )}
                          <span className="flex items-center gap-1">
                            <Clock size={12} />
                            <span>{ep.duration > 0 ? formatTime(ep.duration) : 'Chưa rõ thời lượng'}</span>
                          </span>
                          {ep.isCompleted && <span className="text-emerald-400 font-medium">Đã nghe</span>}
                          {hasProgress && (
                            <span className="text-indigo-400 font-medium">
                              Đã nghe đến {formatTime(ep.playbackPosition)}
                            </span>
                          )}
                        </div>
                        <h5 className="font-bold text-sm text-white group-hover:text-rose-400 transition-colors">
                          {ep.title}
                        </h5>
                        <p className="text-xs text-zinc-400 mt-1 line-clamp-2 leading-relaxed">
                          {ep.description}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => void markEpisodePlayed(ep.id, !ep.isCompleted)}
                          className="p-2 rounded-lg text-zinc-500 hover:text-white hover:bg-white/10 transition-colors"
                          title={ep.isCompleted ? 'Đánh dấu chưa nghe' : 'Đánh dấu đã nghe'}
                          aria-label={ep.isCompleted ? 'Đánh dấu chưa nghe' : 'Đánh dấu đã nghe'}
                        >
                          {ep.isCompleted ? <CheckCircle2 size={16} className="text-emerald-400" /> : <Circle size={16} />}
                        </button>
                        <button
                          onClick={() => handlePlayEpisode(ep)}
                          className={`w-12 h-12 rounded-full flex items-center justify-center transition-all shadow-lg hover:scale-105 active:scale-95 ${
                            isPlayingThis
                              ? 'bg-rose-500 text-white shadow-rose-500/25'
                              : 'bg-white text-zinc-950 hover:bg-zinc-200'
                          }`}
                          title={isPlayingThis ? 'Tạm dừng' : 'Phát tập này'}
                          aria-label={isPlayingThis ? 'Tạm dừng' : 'Phát tập này'}
                        >
                          {isPlayingThis ? (
                            <Pause size={18} className="fill-current" />
                          ) : (
                            <Play size={18} className="fill-current ml-0.5" />
                          )}
                        </button>
                      </div>
                    </div>
                    {hasProgress && percent > 0 && (
                      <div className="mt-3 h-1 rounded-full bg-white/10 overflow-hidden" aria-hidden="true">
                        <div className="h-full rounded-full bg-indigo-400" style={{ width: `${percent}%` }} />
                      </div>
                    )}
                  </div>
                );
              })}
              {episodes.length > visibleCount && (
                <button
                  onClick={() => setVisibleCount((count) => count + EPISODE_PAGE)}
                  className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-300 transition-colors"
                >
                  Xem thêm {Math.min(EPISODE_PAGE, episodes.length - visibleCount)} tập ({episodes.length - visibleCount} còn lại)
                </button>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-zinc-500 text-sm">
            Chọn một kênh Podcast để xem các tập
          </div>
        )}
      </div>
    </div>
  );
};

/** Isolated so the once-per-tick time subscription does not re-render the episode list. */
const PodcastNowPlaying: React.FC<{ title: string }> = ({ title }) => {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const playbackRate = usePlayerStore((s) => s.playbackRate);
  const setPlaybackRate = usePlayerStore((s) => s.setPlaybackRate);
  const seek = usePlayerStore((s) => s.seek);
  const skipBack = usePrefsStore((s) => s.podcastSkipBack);
  const skipForward = usePrefsStore((s) => s.podcastSkipForward);

  return (
    <div className="mb-6 p-4 rounded-2xl bg-zinc-900/70 border border-rose-500/20 space-y-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <span className="text-[10px] font-bold text-rose-400 uppercase tracking-wider">Đang nghe</span>
          <p className="text-sm font-semibold text-white truncate">{title}</p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => seek(Math.max(0, currentTime - skipBack))}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10 text-[11px] font-mono"
            title={`Lùi ${skipBack} giây`}
          >
            <RotateCcw size={14} />
            <span>{skipBack}s</span>
          </button>
          <button
            onClick={() => seek(duration > 0 ? Math.min(duration, currentTime + skipForward) : currentTime + skipForward)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10 text-[11px] font-mono"
            title={`Tới ${skipForward} giây`}
          >
            <RotateCw size={14} />
            <span>{skipForward}s</span>
          </button>
        </div>
      </div>
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-1" role="group" aria-label="Tốc độ phát">
          {SPEEDS.map((speed) => (
            <button
              key={speed}
              onClick={() => setPlaybackRate(speed)}
              aria-pressed={playbackRate === speed}
              className={`px-2 py-1 rounded-md text-[11px] font-mono transition-colors ${
                playbackRate === speed ? 'bg-rose-500 text-white' : 'text-zinc-400 hover:text-white hover:bg-white/10'
              }`}
            >
              {speed}x
            </button>
          ))}
        </div>
        <span className="text-[11px] font-mono text-zinc-400">
          {formatTime(currentTime)} / {formatTime(duration)}
        </span>
      </div>
    </div>
  );
};
