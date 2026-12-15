import React, { useMemo, useState, useDeferredValue } from 'react';
import { Radio, Play, Pause, Plus, Trash2, Star, Pencil, Search, RotateCcw } from 'lucide-react';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { useRadioStore, listStations, isBuiltInStation } from '../../stores/useRadioStore';
import type { RadioStation, Track } from '../../types';

const DEFAULT_COVER = 'https://images.unsplash.com/photo-1598488035139-bdbb2231ce04?w=400&q=80';

type Filter = 'all' | 'favorites' | 'recent';

function isStreamUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

interface StationForm {
  name: string;
  url: string;
  genre: string;
  coverUrl: string;
}

const EMPTY_FORM: StationForm = { name: '', url: '', genre: '', coverUrl: '' };

export const RadioView: React.FC = () => {
  const custom = useRadioStore((s) => s.custom);
  const removedDefaults = useRadioStore((s) => s.removedDefaults);
  const favorites = useRadioStore((s) => s.favorites);
  const recent = useRadioStore((s) => s.recent);
  const addStation = useRadioStore((s) => s.addStation);
  const updateStation = useRadioStore((s) => s.updateStation);
  const removeStation = useRadioStore((s) => s.removeStation);
  const restoreDefaults = useRadioStore((s) => s.restoreDefaults);
  const toggleFavorite = useRadioStore((s) => s.toggleFavorite);
  const markPlayed = useRadioStore((s) => s.markPlayed);

  const [form, setForm] = useState<StationForm>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [genre, setGenre] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);

  const currentTrack = useQueueStore((s) => s.currentTrack);
  const setQueue = useQueueStore((s) => s.setQueue);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const playbackError = usePlayerStore((s) => s.playbackError);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const togglePlay = usePlayerStore((s) => s.togglePlay);

  const stations = useMemo(() => listStations(custom, removedDefaults), [custom, removedDefaults]);

  // Genre chips come from the first word group of each station's genre.
  const genres = useMemo(() => {
    const counts = new Map<string, number>();
    for (const station of stations) {
      const main = station.genre.split('/')[0].trim();
      if (main) counts.set(main, (counts.get(main) ?? 0) + 1);
    }
    return [...counts.keys()].sort((a, b) => a.localeCompare(b));
  }, [stations]);

  const visible = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    let list = stations;
    if (filter === 'favorites') list = list.filter(({ id }) => favorites.includes(id));
    if (filter === 'recent') {
      const byId = new Map(list.map((station) => [station.id, station]));
      list = recent.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
    }
    if (genre) list = list.filter((station) => station.genre.split('/')[0].trim() === genre);
    if (q) {
      list = list.filter((station) =>
        `${station.name} ${station.genre} ${station.description ?? ''}`.toLowerCase().includes(q));
    }
    return list;
  }, [stations, filter, genre, deferredQuery, favorites, recent]);

  const handlePlayStation = async (station: RadioStation) => {
    const radioTrack: Track = {
      id: station.id,
      title: station.name,
      artist: station.genre,
      album: 'Internet Live Radio',
      // The genre drives the automatic visualizer effect.
      genre: station.genre,
      duration: 0,
      source: 'radio',
      url: station.url,
      coverUrl: station.coverUrl,
      isLiveStream: true,
      dateAdded: Date.now(),
    };

    if (currentTrack?.id === station.id) {
      await togglePlay();
    } else {
      markPlayed(station.id);
      setQueue([radioTrack], 0);
      await playTrack(radioTrack);
    }
  };

  const openForm = (station?: RadioStation) => {
    setFormError('');
    setEditingId(station?.id ?? null);
    setForm(station
      ? { name: station.name, url: station.url, genre: station.genre, coverUrl: station.coverUrl === DEFAULT_COVER ? '' : station.coverUrl }
      : EMPTY_FORM);
    setIsFormOpen(true);
  };

  const closeForm = () => {
    setIsFormOpen(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const name = form.name.trim();
    const url = form.url.trim();
    const coverUrl = form.coverUrl.trim();
    if (!name || !url) return;
    if (!isStreamUrl(url)) {
      setFormError('Địa chỉ luồng phát phải bắt đầu bằng http:// hoặc https://');
      return;
    }
    if (coverUrl && !isStreamUrl(coverUrl)) {
      setFormError('Địa chỉ ảnh bìa phải bắt đầu bằng http:// hoặc https://');
      return;
    }
    const fields = { name, url, genre: form.genre.trim() || 'Internet Radio', coverUrl: coverUrl || DEFAULT_COVER };
    if (editingId) updateStation(editingId, fields);
    else addStation({ ...fields, description: 'Đài phát thanh cá nhân tự thêm' });
    closeForm();
  };

  const filters: Array<[Filter, string]> = [
    ['all', `Tất cả (${stations.length})`],
    ['favorites', `Yêu thích (${favorites.filter((id) => stations.some((s) => s.id === id)).length})`],
    ['recent', 'Nghe gần đây'],
  ];

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6 select-none">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 mb-5 pb-4 border-b border-white/5">
        <div>
          <div className="flex items-center gap-2">
            <Radio size={28} className="text-rose-400" />
            <h2 className="text-3xl font-bold tracking-tight text-white">Đài Radio Trực Tuyến</h2>
          </div>
          <p className="text-xs text-zinc-400 mt-1">
            Nghe các kênh phát thanh trực tiếp 24/7 từ khắp nơi trên thế giới
          </p>
        </div>

        <button
          onClick={() => (isFormOpen ? closeForm() : openForm())}
          className="flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 text-white font-medium text-xs transition-colors"
        >
          <Plus size={15} />
          <span>Thêm đài mới</span>
        </button>
      </div>

      {playbackError && currentTrack?.source === 'radio' && (
        <p role="alert" className="mb-4 px-4 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300">
          {playbackError} Luồng phát có thể đã ngừng hoạt động hoặc bị chặn.
        </p>
      )}

      {/* Add / edit form */}
      {isFormOpen && (
        <form
          onSubmit={handleSubmit}
          className="mb-8 p-5 rounded-2xl bg-zinc-900/80 border border-white/10 space-y-3 max-w-lg animate-in fade-in"
        >
          <h4 className="text-sm font-semibold text-white">{editingId ? 'Sửa đài phát' : 'Thêm luồng Radio tùy chỉnh'}</h4>
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1" htmlFor="radio-name">Tên đài phát</label>
            <input
              id="radio-name"
              type="text"
              placeholder="Ví dụ: My Chill Radio"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 text-xs text-white border border-white/10 outline-none focus:border-rose-500"
            />
          </div>
          <div>
            <label className="block text-[11px] text-zinc-400 mb-1" htmlFor="radio-url">Địa chỉ luồng phát (Stream URL)</label>
            <input
              id="radio-url"
              type="url"
              placeholder="http://example.com/stream.mp3"
              value={form.url}
              onChange={(e) => setForm({ ...form, url: e.target.value })}
              required
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 text-xs text-white border border-white/10 outline-none focus:border-rose-500"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1" htmlFor="radio-genre">Thể loại</label>
              <input
                id="radio-genre"
                type="text"
                placeholder="Ví dụ: Jazz, Metal, News"
                value={form.genre}
                onChange={(e) => setForm({ ...form, genre: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 text-xs text-white border border-white/10 outline-none focus:border-rose-500"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1" htmlFor="radio-cover">Ảnh bìa (tùy chọn)</label>
              <input
                id="radio-cover"
                type="url"
                placeholder="https://..."
                value={form.coverUrl}
                onChange={(e) => setForm({ ...form, coverUrl: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 text-xs text-white border border-white/10 outline-none focus:border-rose-500"
              />
            </div>
          </div>
          <p className="text-[10px] text-zinc-500">
            Thể loại cũng quyết định hiệu ứng hình ảnh tự động trong trình hiển thị sóng nhạc.
          </p>
          {formError && <p role="alert" className="text-xs text-rose-400">{formError}</p>}
          <div className="flex gap-2 pt-2">
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-rose-500 text-white text-xs font-semibold hover:bg-rose-600 transition-colors"
            >
              {editingId ? 'Lưu thay đổi' : 'Lưu đài phát'}
            </button>
            <button
              type="button"
              onClick={closeForm}
              className="px-4 py-2 rounded-xl bg-white/10 text-zinc-300 text-xs hover:bg-white/15 transition-colors"
            >
              Hủy
            </button>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex p-1 rounded-xl bg-zinc-900/80 border border-white/5">
          {filters.map(([id, label]) => (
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
            placeholder="Tìm đài phát..."
            aria-label="Tìm đài phát"
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-zinc-900/80 border border-white/10 text-xs text-zinc-200 placeholder-zinc-500 outline-none focus:border-rose-500 transition-colors"
          />
        </div>
      </div>

      {genres.length > 1 && (
        <div className="flex flex-wrap gap-1.5 mb-5" role="group" aria-label="Lọc theo thể loại">
          {genres.map((item) => (
            <button
              key={item}
              onClick={() => setGenre(genre === item ? null : item)}
              aria-pressed={genre === item}
              className={`px-3 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                genre === item
                  ? 'bg-rose-500/20 border-rose-500/40 text-rose-200'
                  : 'bg-white/5 border-white/5 text-zinc-400 hover:text-white'
              }`}
            >
              {item}
            </button>
          ))}
        </div>
      )}

      {visible.length === 0 && (
        <p className="py-16 text-center text-xs text-zinc-500">
          {filter === 'favorites' ? 'Chưa có đài yêu thích. Bấm biểu tượng ngôi sao trên một đài để thêm.'
            : filter === 'recent' ? 'Bạn chưa nghe đài nào gần đây.'
              : 'Không có đài nào khớp.'}
        </p>
      )}

      {/* Stations Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5">
        {visible.map((st) => {
          const isCurrent = currentTrack?.id === st.id;
          const isFavorite = favorites.includes(st.id);
          const builtIn = isBuiltInStation(st.id);
          return (
            <div
              key={st.id}
              className={`group p-4 rounded-2xl bg-zinc-900/40 hover:bg-zinc-900 border transition-all duration-200 cursor-pointer flex flex-col relative ${
                isCurrent ? 'border-rose-500/40 bg-zinc-900/80' : 'border-white/5 hover:border-white/10'
              }`}
              onClick={() => handlePlayStation(st)}
            >
              {/* Cover Art with Live Pulse */}
              <div className="relative aspect-video rounded-xl overflow-hidden bg-zinc-800 mb-3 shadow-md">
                <img
                  src={st.coverUrl}
                  alt={st.name}
                  loading="lazy"
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
                {/* Live Badge */}
                <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full bg-rose-600/90 text-white font-bold text-[10px] tracking-wider uppercase flex items-center gap-1 shadow-md">
                  <span className={`w-1.5 h-1.5 rounded-full bg-white ${isCurrent && isPlaying ? 'animate-ping' : ''}`} />
                  <span>{isCurrent && isLoading ? 'ĐANG KẾT NỐI' : 'TRỰC TIẾP'}</span>
                </div>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleFavorite(st.id);
                  }}
                  aria-pressed={isFavorite}
                  aria-label={isFavorite ? `Bỏ yêu thích ${st.name}` : `Yêu thích ${st.name}`}
                  title={isFavorite ? 'Bỏ yêu thích' : 'Thêm vào yêu thích'}
                  className={`absolute top-2 right-2 p-1.5 rounded-full bg-black/50 backdrop-blur-sm transition-colors ${
                    isFavorite ? 'text-amber-300' : 'text-white/70 hover:text-white'
                  }`}
                >
                  <Star size={14} className={isFavorite ? 'fill-current' : ''} />
                </button>

                {/* Floating Play Button */}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handlePlayStation(st);
                  }}
                  aria-label={isCurrent && isPlaying ? `Tạm dừng ${st.name}` : `Phát ${st.name}`}
                  className={`absolute right-3 bottom-3 w-10 h-10 rounded-full bg-gradient-to-tr from-rose-500 to-indigo-500 text-white flex items-center justify-center shadow-lg transition-all duration-200 hover:scale-105 ${
                    isCurrent ? 'opacity-100' : 'opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 focus:opacity-100'
                  }`}
                >
                  {isCurrent && isPlaying ? (
                    <Pause size={16} className="fill-current" />
                  ) : (
                    <Play size={16} className="fill-current ml-0.5" />
                  )}
                </button>
              </div>

              {/* Station Info */}
              <div className="flex-1 flex flex-col justify-between">
                <div>
                  <h3 className={`font-semibold text-sm truncate ${isCurrent ? 'text-rose-400' : 'text-white'}`}>
                    {st.name}
                  </h3>
                  <span className="inline-block mt-1 text-[10px] px-2 py-0.5 rounded bg-white/5 text-zinc-400 font-medium">
                    {st.genre}
                  </span>
                  {st.description && (
                    <p className="text-[11px] text-zinc-500 line-clamp-2 mt-2 leading-relaxed">
                      {st.description}
                    </p>
                  )}
                </div>

                <div className="pt-3 flex justify-end gap-1">
                  {!builtIn && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        openForm(st);
                      }}
                      className="p-1 text-zinc-500 hover:text-white transition-colors"
                      title="Sửa đài này"
                      aria-label={`Sửa ${st.name}`}
                    >
                      <Pencil size={13} />
                    </button>
                  )}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (window.confirm(`Xóa đài "${st.name}" khỏi danh sách?`)) removeStation(st.id);
                    }}
                    className="p-1 text-zinc-500 hover:text-rose-400 transition-colors"
                    title="Xóa đài này"
                    aria-label={`Xóa ${st.name}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {removedDefaults.length > 0 && (
        <div className="mt-8 flex justify-center">
          <button
            onClick={restoreDefaults}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] text-zinc-400 hover:text-white transition-colors"
          >
            <RotateCcw size={12} />
            <span>Khôi phục {removedDefaults.length} đài mặc định đã xóa</span>
          </button>
        </div>
      )}
    </div>
  );
};
