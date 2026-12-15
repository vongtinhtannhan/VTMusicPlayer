import React, { useMemo, useRef, useState } from 'react';
import {
  X,
  Flame,
  Clock,
  Headphones,
  Award,
  Music,
  Trash2,
  TrendingUp,
  Download,
  Upload,
  FileSpreadsheet,
  CalendarDays,
  Moon,
  Zap,
} from 'lucide-react';
import { useStatsStore, type TrackPlayStat } from '../../stores/useStatsStore';
import { TrackCover } from '../ui/TrackCover';
import {
  computeInsights,
  historyToCsv,
  parseStatsFile,
  serializeStats,
  type Insights,
  type RankedItem,
  type StatsRange,
  type StatsSnapshot,
} from '../../services/statsAnalytics';

interface StatsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const RANGES: Array<{ id: StatsRange; label: string }> = [
  { id: '7d', label: '7 ngày' },
  { id: '30d', label: '30 ngày' },
  { id: '365d', label: '1 năm' },
  { id: 'all', label: 'Tất cả' },
];

const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const WEEKDAY_FULL = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];

function formatDuration(sec: number): string {
  if (sec < 60) return `${Math.round(sec)} giây`;
  if (sec < 3600) return `${Math.round(sec / 60)} phút`;
  return `${(sec / 3600).toFixed(1)} giờ`;
}

function downloadFile(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const BarChart: React.FC<{
  values: number[];
  labels: string[];
  titles: string[];
  highlight?: number | null;
  /** Chỉ hiện nhãn mỗi n cột. */
  labelEvery?: number;
}> = ({ values, labels, titles, highlight, labelEvery = 1 }) => {
  const max = Math.max(1, ...values);
  return (
    <div className="flex items-end gap-[3px] h-24" role="img" aria-label="Biểu đồ cột">
      {values.map((value, i) => (
        <div key={i} className="flex-1 min-w-0 h-full flex flex-col justify-end items-center gap-1" title={titles[i]}>
          <div
            className={`w-full rounded-t-sm transition-all ${highlight === i ? 'bg-rose-400' : 'bg-rose-500/40 hover:bg-rose-500/70'}`}
            style={{ height: `${value > 0 ? Math.max(4, (value / max) * 100) : 0}%` }}
          />
          <span className="text-[9px] text-zinc-500 h-3 leading-3 whitespace-nowrap">
            {i % labelEvery === 0 ? labels[i] : ''}
          </span>
        </div>
      ))}
    </div>
  );
};

const RankList: React.FC<{ title: string; items: RankedItem[]; empty?: string }> = ({ title, items, empty }) => {
  const max = items[0]?.plays || 1;
  return (
    <div className="p-3.5 rounded-2xl bg-zinc-900/50 border border-white/5">
      <h4 className="text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-2.5">{title}</h4>
      {items.length === 0 ? (
        <p className="text-[11px] text-zinc-500">{empty || 'Chưa có dữ liệu.'}</p>
      ) : (
        <ol className="space-y-1.5">
          {items.map((item, i) => (
            <li key={`${item.name}-${i}`} className="relative flex items-center gap-2 text-xs rounded-lg overflow-hidden px-2 py-1">
              <div
                className="absolute inset-y-0 left-0 bg-gradient-to-r from-rose-500/15 to-transparent pointer-events-none"
                style={{ width: `${(item.plays / max) * 100}%` }}
              />
              <span className="w-4 text-center font-mono text-[10px] text-zinc-500 z-10">{i + 1}</span>
              <div className="min-w-0 flex-1 z-10">
                <p className="truncate text-white font-medium">{item.name}</p>
                {item.subtitle && <p className="truncate text-[10px] text-zinc-500">{item.subtitle}</p>}
              </div>
              <span className="z-10 font-mono text-[11px] text-rose-400 shrink-0">{item.plays}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};

const StatCard: React.FC<{ icon: React.ReactNode; label: string; value: string; hint?: string }> = ({ icon, label, value, hint }) => (
  <div className="p-3 rounded-2xl bg-zinc-900/60 border border-white/5 flex flex-col min-w-0">
    <div className="flex items-center gap-1.5 text-zinc-400 text-[11px] mb-1">
      {icon}
      <span className="truncate">{label}</span>
    </div>
    <span className="font-extrabold text-lg text-white font-mono truncate">{value}</span>
    {hint && <span className="text-[10px] text-zinc-500 mt-0.5 truncate">{hint}</span>}
  </div>
);

export const StatsModal: React.FC<StatsModalProps> = ({ isOpen, onClose }) => {
  const totalPlays = useStatsStore((s) => s.totalPlays);
  const totalSeconds = useStatsStore((s) => s.totalSeconds);
  const trackMap = useStatsStore((s) => s.trackMap);
  const artistMap = useStatsStore((s) => s.artistMap);
  const history = useStatsStore((s) => s.history);
  const clearStats = useStatsStore((s) => s.clearStats);
  const importStats = useStatsStore((s) => s.importStats);

  const [range, setRange] = useState<StatsRange>('30d');
  const [pending, setPending] = useState<{ name: string; data: StatsSnapshot<TrackPlayStat> } | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const insights: Insights = useMemo(() => {
    const base = computeInsights(history, range);
    if (range !== 'all') return base;
    // "Tất cả": số liệu cũ (trước khi có nhật ký) vẫn được tính đầy đủ.
    const legacyTracks = Object.values(trackMap)
      .sort((a, b) => b.count - a.count)
      .slice(0, 8)
      .map((t) => ({ id: t.id, name: t.title, subtitle: t.artist, plays: t.count, seconds: 0 }));
    const legacyArtists = Object.entries(artistMap)
      .map(([name, plays]) => ({ name, plays, seconds: 0 }))
      .sort((a, b) => b.plays - a.plays)
      .slice(0, 8);
    return {
      ...base,
      plays: Math.max(totalPlays, base.plays),
      seconds: Math.max(totalSeconds, base.seconds),
      distinctTracks: Math.max(Object.keys(trackMap).length, base.distinctTracks),
      distinctArtists: Math.max(Object.keys(artistMap).length, base.distinctArtists),
      topTracks: legacyTracks.length ? legacyTracks : base.topTracks,
      topArtists: legacyArtists.length ? legacyArtists : base.topArtists,
    };
  }, [history, range, trackMap, artistMap, totalPlays, totalSeconds]);

  if (!isOpen) return null;

  const hasHistory = history.length > 0;
  const topTrackStat = (id: string): TrackPlayStat | undefined => trackMap[id];
  const topTracks = insights.topTracks;
  const maxPlayCount = topTracks[0]?.plays || 1;
  const stamp = new Date().toISOString().slice(0, 10);

  const handleExport = () => {
    const state = useStatsStore.getState();
    downloadFile(
      `vt-music-thong-ke-${stamp}.json`,
      serializeStats({
        totalPlays: state.totalPlays,
        totalSeconds: state.totalSeconds,
        trackMap: state.trackMap,
        artistMap: state.artistMap,
        history: state.history,
      }),
      'application/json',
    );
    setMessage({ kind: 'ok', text: 'Đã xuất tệp thống kê.' });
  };

  const handleExportCsv = () => {
    downloadFile(`vt-music-lich-su-nghe-${stamp}.csv`, historyToCsv(history), 'text/csv;charset=utf-8');
    setMessage({ kind: 'ok', text: `Đã xuất ${history.length} lượt nghe ra CSV.` });
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > 60 * 1024 * 1024) throw new Error('Tệp quá lớn.');
      const data = parseStatsFile(await file.text()) as StatsSnapshot<TrackPlayStat>;
      setPending({ name: file.name, data });
      setMessage(null);
    } catch (error) {
      setPending(null);
      setMessage({ kind: 'error', text: error instanceof Error ? error.message : 'Không đọc được tệp.' });
    }
  };

  const applyImport = async (mode: 'merge' | 'replace') => {
    if (!pending) return;
    try {
      await importStats(pending.data, mode);
      setMessage({ kind: 'ok', text: mode === 'merge' ? 'Đã gộp thống kê từ tệp.' : 'Đã thay thế thống kê bằng tệp.' });
    } catch (error) {
      setMessage({ kind: 'error', text: error instanceof Error ? error.message : 'Nhập thất bại.' });
    }
    setPending(null);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Thống kê nghe nhạc" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200 select-none">
      <div className="w-full max-w-3xl bg-zinc-950 border border-white/10 rounded-3xl shadow-2xl p-6 flex flex-col max-h-[92vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-white/5 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-gradient-to-tr from-amber-500 to-rose-500 text-white shadow-lg shadow-rose-500/20">
              <Flame size={18} />
            </div>
            <div>
              <h3 className="font-bold text-base text-white">Thống kê thói quen nghe nhạc (VT Wrapped)</h3>
              <p className="text-xs text-zinc-400">Khung giờ, ngày trong tuần, thể loại, chuỗi ngày nghe và nhiều hơn nữa</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Đóng" className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors">
            <X size={18} />
          </button>
        </div>

        {/* Range selector */}
        <div className="flex p-1 rounded-xl bg-zinc-900 border border-white/5 w-fit my-4 shrink-0" role="group" aria-label="Khoảng thời gian">
          {RANGES.map(({ id, label }) => (
            <button
              key={id}
              onClick={() => setRange(id)}
              aria-pressed={range === id}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                range === id ? 'bg-rose-500 text-white shadow-sm' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Summary cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 shrink-0">
          <StatCard icon={<Headphones size={13} className="text-rose-400" />} label="Lượt nghe" value={String(insights.plays)} hint={`${insights.distinctTracks} bài khác nhau`} />
          <StatCard icon={<Clock size={13} className="text-amber-400" />} label="Thời lượng" value={formatDuration(insights.seconds)} hint={insights.avgSecondsPerPlay ? `TB ${formatDuration(insights.avgSecondsPerPlay)}/lượt` : undefined} />
          <StatCard icon={<Award size={13} className="text-indigo-400" />} label="Nghệ sĩ Top #1" value={insights.topArtists[0]?.name || 'Chưa rõ'} hint={insights.topArtists[0] ? `${insights.topArtists[0].plays} lượt • ${insights.distinctArtists} nghệ sĩ` : undefined} />
          <StatCard icon={<CalendarDays size={13} className="text-emerald-400" />} label="Ngày có nghe" value={hasHistory ? String(insights.activeDays) : '—'} hint={hasHistory ? `TB ${formatDuration(insights.avgSecondsPerActiveDay)}/ngày` : undefined} />
          <StatCard icon={<Zap size={13} className="text-amber-300" />} label="Chuỗi ngày liên tiếp" value={hasHistory ? `${insights.currentStreak} ngày` : '—'} hint={hasHistory ? `Dài nhất: ${insights.longestStreak} ngày` : undefined} />
          <StatCard icon={<Clock size={13} className="text-sky-400" />} label="Giờ nghe nhiều nhất" value={insights.peakHour === null ? '—' : `${insights.peakHour}h`} hint={insights.peakHour === null ? undefined : `${insights.peakHour}:00 – ${insights.peakHour}:59`} />
          <StatCard icon={<CalendarDays size={13} className="text-fuchsia-400" />} label="Ngày nghe nhiều nhất" value={insights.peakWeekday === null ? '—' : WEEKDAY_FULL[insights.peakWeekday]} />
          <StatCard icon={<Moon size={13} className="text-violet-400" />} label="Nghe đêm (22h–5h)" value={insights.plays && hasHistory ? `${Math.round(insights.nightShare * 100)}%` : '—'} hint={insights.nightShare > 0.4 ? 'Cú đêm chính hiệu 🦉' : undefined} />
        </div>

        {!hasHistory && (
          <p className="mt-3 text-[11px] text-amber-300/80 bg-amber-500/5 border border-amber-500/10 rounded-xl px-3 py-2">
            Biểu đồ theo giờ, ngày và thể loại sẽ có dữ liệu từ các lượt nghe mới kể từ phiên bản này. Số liệu cũ vẫn được giữ ở mục “Tất cả”.
          </p>
        )}

        {/* Charts */}
        {hasHistory && (
          <div className="grid md:grid-cols-2 gap-3 mt-4 shrink-0">
            <div className="p-3.5 rounded-2xl bg-zinc-900/50 border border-white/5 md:col-span-2">
              <h4 className="text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-3">
                Lượt nghe theo ngày ({insights.daily.length} ngày gần nhất)
              </h4>
              <BarChart
                values={insights.daily.map((d) => d.plays)}
                labels={insights.daily.map((d) => d.day.slice(8))}
                titles={insights.daily.map((d) => `${d.day.split('-').reverse().join('/')}: ${d.plays} lượt • ${formatDuration(d.seconds)}`)}
                labelEvery={insights.daily.length > 10 ? 5 : 1}
              />
            </div>
            <div className="p-3.5 rounded-2xl bg-zinc-900/50 border border-white/5">
              <h4 className="text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-3">Theo giờ trong ngày</h4>
              <BarChart
                values={insights.byHour}
                labels={insights.byHour.map((_, h) => String(h))}
                titles={insights.byHour.map((v, h) => `${h}h: ${v} lượt`)}
                highlight={insights.peakHour}
                labelEvery={3}
              />
            </div>
            <div className="p-3.5 rounded-2xl bg-zinc-900/50 border border-white/5">
              <h4 className="text-[11px] font-bold text-zinc-300 uppercase tracking-wider mb-3">Theo ngày trong tuần</h4>
              <BarChart
                values={insights.byWeekday}
                labels={WEEKDAYS}
                titles={insights.byWeekday.map((v, d) => `${WEEKDAY_FULL[d]}: ${v} lượt`)}
                highlight={insights.peakWeekday}
              />
            </div>
          </div>
        )}

        {/* Top tracks */}
        <div className="mt-4">
          <h4 className="text-xs font-bold text-zinc-300 uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
            <TrendingUp size={13} className="text-rose-400" />
            <span>Bài hát nghe nhiều nhất</span>
          </h4>
          {topTracks.length > 0 ? (
            <div className="space-y-2">
              {topTracks.map((item, index) => {
                const stat = topTrackStat(item.id);
                const percent = Math.round((item.plays / maxPlayCount) * 100);
                return (
                  <div key={item.id} className="p-2.5 rounded-xl bg-zinc-900/40 border border-white/5 flex items-center gap-3 relative overflow-hidden">
                    <div className="absolute inset-y-0 left-0 bg-gradient-to-r from-rose-500/10 to-indigo-500/5 pointer-events-none rounded-xl" style={{ width: `${percent}%` }} />
                    <span className={`w-6 text-center font-black text-xs font-mono shrink-0 z-10 ${index === 0 ? 'text-amber-400' : index === 1 ? 'text-zinc-300' : index === 2 ? 'text-amber-600' : 'text-zinc-600'}`}>
                      #{index + 1}
                    </span>
                    <div className="w-9 h-9 rounded-lg overflow-hidden bg-zinc-800 shrink-0 border border-white/10 z-10">
                      {stat ? (
                        <TrackCover
                          track={stat}
                          size={96}
                          alt={item.name}
                          className="w-full h-full object-cover"
                          fallback={<div className="w-full h-full flex items-center justify-center text-zinc-600"><Music size={14} /></div>}
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-zinc-600"><Music size={14} /></div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0 z-10">
                      <p className="font-bold text-xs text-white truncate">{item.name}</p>
                      <p className="text-[11px] text-zinc-400 truncate">{item.subtitle}</p>
                    </div>
                    <div className="text-right z-10">
                      <span className="font-mono text-xs font-bold text-rose-400">{item.plays}</span>
                      <span className="text-[10px] text-zinc-500 ml-1">lượt</span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="p-8 text-center rounded-2xl bg-zinc-900/30 border border-white/5 text-zinc-500 text-xs">
              Chưa có dữ liệu trong khoảng này. Hãy phát vài bài hát để hệ thống ghi nhận!
            </div>
          )}
        </div>

        <div className="grid md:grid-cols-3 gap-3 mt-4">
          <RankList title="Nghệ sĩ" items={insights.topArtists.slice(0, 6)} />
          <RankList title="Album" items={insights.topAlbums.slice(0, 6)} empty="Cần dữ liệu từ lượt nghe mới." />
          <RankList title="Thể loại" items={insights.topGenres.slice(0, 6)} empty="Cần dữ liệu từ lượt nghe mới." />
        </div>

        {/* Export / import */}
        <div className="mt-5 p-3.5 rounded-2xl bg-zinc-900/50 border border-white/5 space-y-3 shrink-0">
          <div>
            <h4 className="text-[11px] font-bold text-zinc-300 uppercase tracking-wider">Sao lưu &amp; chuyển thống kê</h4>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              Xuất ra tệp JSON để sao lưu hoặc mang sang máy khác. Khi nhập, “Gộp” giữ giá trị lớn hơn nên nhập lại cùng một tệp không làm số liệu bị nhân đôi.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={handleExport} className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium transition-colors">
              <Download size={13} /> Xuất thống kê (JSON)
            </button>
            <button onClick={handleExportCsv} disabled={!hasHistory} className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium transition-colors disabled:opacity-40">
              <FileSpreadsheet size={13} /> Lịch sử nghe (CSV)
            </button>
            <button onClick={() => fileRef.current?.click()} className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium transition-colors">
              <Upload size={13} /> Nhập từ tệp…
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                void handleFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>

          {pending && (
            <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/20 space-y-2" role="alert">
              <p className="text-xs text-indigo-100">
                <span className="font-semibold">{pending.name}</span>: {pending.data.totalPlays} lượt nghe, {Object.keys(pending.data.trackMap).length} bài, {pending.data.history.length} mục lịch sử.
              </p>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => void applyImport('merge')} className="px-3.5 py-1.5 rounded-xl bg-white text-zinc-950 text-xs font-semibold hover:bg-zinc-200 transition-colors">
                  Gộp vào thống kê hiện tại
                </button>
                <button onClick={() => void applyImport('replace')} className="px-3.5 py-1.5 rounded-xl bg-rose-500/20 border border-rose-500/30 text-rose-200 text-xs font-semibold hover:bg-rose-500/30 transition-colors">
                  Thay thế toàn bộ
                </button>
                <button onClick={() => setPending(null)} className="px-3.5 py-1.5 rounded-xl text-zinc-400 hover:text-white text-xs transition-colors">
                  Hủy
                </button>
              </div>
            </div>
          )}

          {message && (
            <p role="status" className={`text-[11px] ${message.kind === 'ok' ? 'text-emerald-300' : 'text-rose-300'}`}>
              {message.text}
            </p>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between pt-4 border-t border-white/5 shrink-0 mt-4">
          {confirmClear ? (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-zinc-400">Xóa toàn bộ thống kê?</span>
              <button
                onClick={() => {
                  void clearStats();
                  setConfirmClear(false);
                }}
                className="px-3 py-1.5 rounded-xl bg-rose-500 text-white font-semibold hover:bg-rose-400 transition-colors"
              >
                Xóa
              </button>
              <button onClick={() => setConfirmClear(false)} className="px-3 py-1.5 rounded-xl text-zinc-400 hover:text-white transition-colors">
                Hủy
              </button>
            </div>
          ) : (
            <button
              onClick={() => setConfirmClear(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-zinc-500 hover:text-rose-400 text-xs transition-colors"
            >
              <Trash2 size={13} />
              <span>Xóa dữ liệu thống kê</span>
            </button>
          )}

          <button onClick={onClose} className="px-5 py-2 rounded-xl bg-white text-zinc-950 text-xs font-semibold hover:bg-zinc-200 transition-colors">
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
