import React, { useState, useEffect } from 'react';
import {
  X,
  Folder,
  Server,
  Keyboard,
  Info,
  Trash2,
  CheckCircle2,
  AudioLines,
  Radio,
  History,
  Languages,
  Home,
  Mic,
  RefreshCw,
} from 'lucide-react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useSubsonicStore } from '../../stores/useSubsonicStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useLyricsStore } from '../../stores/useLyricsStore';
import { usePrefsStore, type EffectsLevel } from '../../stores/usePrefsStore';
import { usePodcastStore } from '../../stores/usePodcastStore';
import { useRadioStore } from '../../stores/useRadioStore';
import { clearSavedSession } from '../../services/sessionPersistence';
import { ScrobbleService, type ScrobbleLog } from '../../services/scrobbleService';
import type { ScrobbleConfig } from '../../types';
// 128 px copy: the logo is shown at 40-64 px (the 1024 px original is ~1.5 MB).
import appLogo from '../../assets/logo-128.png';
import { AudioStorage } from '../../services/audioStorage';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type SubTab = 'general' | 'playback' | 'lyrics' | 'scrobble' | 'library' | 'media' | 'subsonic' | 'shortcuts' | 'about';

const SUB_TABS: Array<{ id: SubTab; label: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: 'general', label: 'Chung (Khởi động)', icon: Home },
  { id: 'playback', label: 'Phát nhạc (Playback)', icon: AudioLines },
  { id: 'lyrics', label: 'Dịch lời bài hát (Lyrics)', icon: Languages },
  { id: 'scrobble', label: 'Scrobble (Last.fm)', icon: Radio },
  { id: 'library', label: 'Thư viện nhạc', icon: Folder },
  { id: 'media', label: 'Podcast & Radio', icon: Mic },
  { id: 'subsonic', label: 'Máy chủ Subsonic', icon: Server },
  { id: 'shortcuts', label: 'Phím tắt', icon: Keyboard },
  { id: 'about', label: 'Giới thiệu', icon: Info },
];

const Toggle: React.FC<{ checked: boolean; onChange: (checked: boolean) => void; label: string }> = ({ checked, onChange, label }) => (
  <label className="relative inline-flex items-center cursor-pointer shrink-0">
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="sr-only peer"
      aria-label={label}
    />
    <div className="w-11 h-6 bg-zinc-800 peer-focus-visible:ring-2 peer-focus-visible:ring-rose-400 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-rose-500" />
  </label>
);

const SettingRow: React.FC<{ title: string; description: string; children: React.ReactNode }> = ({ title, description, children }) => (
  <div className="flex items-center justify-between gap-4">
    <div>
      <h5 className="text-xs font-bold text-white">{title}</h5>
      <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">{description}</p>
    </div>
    {children}
  </div>
);

const SelectField: React.FC<{ value: number; options: number[]; unit: string; onChange: (value: number) => void; label: string }> = ({ value, options, unit, onChange, label }) => (
  <select
    value={value}
    onChange={(e) => onChange(Number(e.target.value))}
    aria-label={label}
    className="shrink-0 px-2.5 py-1.5 rounded-lg bg-zinc-950 text-xs text-white border border-white/10 outline-none focus:border-rose-500"
  >
    {options.map((option) => <option key={option} value={option}>{option} {unit}</option>)}
  </select>
);

const EFFECT_LEVELS: ReadonlyArray<readonly [EffectsLevel, string, string]> = [
  ['full', 'Đầy đủ', 'Nền điện ảnh chuyển động, ánh sáng theo nhịp nhạc và các hiệu ứng chuyển cảnh.'],
  ['light', 'Nhẹ', 'Nền tĩnh theo màu bìa, bỏ chuyển động nền và làm mờ nặng. Phù hợp máy yếu hoặc muốn tiết kiệm pin.'],
  ['off', 'Tắt', 'Giao diện phẳng, không hiệu ứng nền và chuyển cảnh. Nhẹ nhất cho máy.'],
] as const;

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose }) => {
  const [activeSubTab, setActiveSubTab] = useState<SubTab>('general');

  const prefs = usePrefsStore();
  const setPref = usePrefsStore((s) => s.setPref);
  const playbackRate = usePlayerStore((s) => s.playbackRate);
  const setPlaybackRate = usePlayerStore((s) => s.setPlaybackRate);
  const preservesPitch = usePlayerStore((s) => s.preservesPitch);
  const setPreservesPitch = usePlayerStore((s) => s.setPreservesPitch);
  const refreshAllChannels = usePodcastStore((s) => s.refreshAllChannels);
  const isRefreshingPodcasts = usePodcastStore((s) => s.isRefreshing);
  const podcastChannelCount = usePodcastStore((s) => s.channels.length);
  const removedRadioDefaults = useRadioStore((s) => s.removedDefaults.length);
  const radioFavoriteCount = useRadioStore((s) => s.favorites.length);
  const radioCustomCount = useRadioStore((s) => s.custom.length);
  const restoreRadioDefaults = useRadioStore((s) => s.restoreDefaults);
  const [sessionCleared, setSessionCleared] = useState(false);

  const tracks = useLibraryStore((s) => s.tracks);
  const clearLibrary = useLibraryStore((s) => s.clearLibrary);
  const subsonicConfig = useSubsonicStore((s) => s.config);

  const crossfadeSeconds = usePlayerStore((s) => s.crossfadeSeconds);
  const setCrossfadeSeconds = usePlayerStore((s) => s.setCrossfadeSeconds);

  // Lyrics translation settings
  const isTranslationEnabled = useLyricsStore((s) => s.isTranslationEnabled);
  const setTranslationEnabled = useLyricsStore((s) => s.setTranslationEnabled);
  const useFallbackLyrics = useLyricsStore((s) => s.useFallbackSources);
  const setUseFallbackLyrics = useLyricsStore((s) => s.setUseFallbackSources);

  // Scrobble state
  const [scrobbleConfig, setScrobbleConfig] = useState<ScrobbleConfig>({
    lastFmEnabled: false,
    lastFmUsername: '',
    lastFmApiKey: '',
    listenBrainzEnabled: false,
    listenBrainzToken: '',
    scrobbleThresholdPercent: 50,
  });
  const [scrobbleLogs, setScrobbleLogs] = useState<ScrobbleLog[]>([]);
  const [offlineCopies, setOfflineCopies] = useState(() => AudioStorage.isOfflineCopyEnabled());
  const [backupState, setBackupState] = useState<{ busy: boolean; kind: 'ok' | 'error'; text: string; reload?: boolean } | null>(null);
  const backupInput = React.useRef<HTMLInputElement>(null);
  const [releaseState, setReleaseState] = useState<{ running: boolean; message: string }>({ running: false, message: '' });

  useEffect(() => {
    if (isOpen) {
      ScrobbleService.init().then((cfg) => setScrobbleConfig(cfg));
      ScrobbleService.getLogs().then((logs) => setScrobbleLogs(logs));
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSaveScrobble = async () => {
    try {
      await ScrobbleService.saveConfig(scrobbleConfig);
      alert('Đã lưu cấu hình Scrobble thành công!');
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Không thể lưu cấu hình Scrobble.');
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Cài đặt ứng dụng" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-4 animate-in fade-in duration-200 select-none">
      <div className="w-full max-w-2xl bg-zinc-950 border border-white/10 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        {/* Modal Header */}
        <div className="px-6 py-5 border-b border-white/5 flex items-center justify-between">
          <h3 className="font-bold text-base text-white">Cài đặt ứng dụng</h3>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body: Left Sub-tabs & Right Panel */}
        <div className="flex flex-1 min-h-[380px] overflow-hidden">
          {/* Sub tabs */}
          <div className="w-52 border-r border-white/5 p-3 space-y-1 bg-zinc-950/60 overflow-y-auto" role="tablist" aria-orientation="vertical">
            {SUB_TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                role="tab"
                aria-selected={activeSubTab === id}
                onClick={() => setActiveSubTab(id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                  activeSubTab === id
                    ? 'bg-white/10 text-white font-semibold'
                    : 'text-zinc-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <Icon size={15} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {/* Tab Content */}
          <div className="flex-1 p-6 overflow-y-auto">
            {activeSubTab === 'general' && (
              <div className="space-y-6">
                <div>
                  <h4 className="font-semibold text-sm text-white mb-1">Khi mở ứng dụng</h4>
                  <p className="text-xs text-zinc-400">Chọn trang hiển thị đầu tiên và những gì được nhớ giữa các lần mở.</p>
                </div>

                <div className="p-4 rounded-2xl bg-zinc-900/60 border border-white/5 space-y-3">
                  <h5 className="text-xs font-bold text-white">Trang hiển thị khi khởi động</h5>
                  <div className="flex p-1 rounded-xl bg-zinc-950 border border-white/5 w-fit" role="group" aria-label="Trang khởi động">
                    {([['home', 'Luôn mở Trang chủ'], ['last', 'Tab dùng lần trước']] as const).map(([id, label]) => (
                      <button
                        key={id}
                        onClick={() => setPref('startupTab', id)}
                        aria-pressed={prefs.startupTab === id}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                          prefs.startupTab === id ? 'bg-rose-500 text-white shadow-sm' : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-zinc-900/60 border border-white/5 space-y-3">
                  <div>
                    <h5 className="text-xs font-bold text-white">Hiệu ứng nền</h5>
                    <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                      {EFFECT_LEVELS.find(([id]) => id === prefs.effects)?.[2]}
                    </p>
                  </div>
                  <div className="flex p-1 rounded-xl bg-zinc-950 border border-white/5 w-fit" role="group" aria-label="Hiệu ứng nền">
                    {EFFECT_LEVELS.map(([id, label]) => (
                      <button
                        key={id}
                        onClick={() => setPref('effects', id)}
                        aria-pressed={prefs.effects === id}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                          prefs.effects === id ? 'bg-rose-500 text-white shadow-sm' : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-zinc-900/60 border border-white/5 space-y-4">
                  <SettingRow
                    title="Nhớ danh sách phát trước đó"
                    description="Mở lại hàng đợi, bài đang nghe dở và vị trí phát lần trước. Nhạc luôn ở trạng thái tạm dừng cho tới khi bạn bấm phát."
                  >
                    <Toggle checked={prefs.restoreQueue} onChange={(v) => setPref('restoreQueue', v)} label="Nhớ danh sách phát trước đó" />
                  </SettingRow>
                  <SettingRow
                    title="Nhớ cài đặt phát nhạc"
                    description="Giữ âm lượng, tốc độ phát, chế độ lặp, phát ngẫu nhiên và thời lượng crossfade giữa các lần mở."
                  >
                    <Toggle checked={prefs.rememberPlayback} onChange={(v) => setPref('rememberPlayback', v)} label="Nhớ cài đặt phát nhạc" />
                  </SettingRow>
                  <SettingRow
                    title="Phát liền mạch (Gapless)"
                    description="Nạp sẵn bài kế tiếp và cho phát ngay khi bài hiện tại hết, không cắt phần đuôi — hữu ích với album live hoặc nhạc liền mạch. Điểm nối có thể lệch vài chục mili giây; không áp dụng cho chế độ Exclusive, radio và podcast."
                  >
                    <Toggle checked={prefs.gapless} onChange={(v) => setPref('gapless', v)} label="Phát liền mạch" />
                  </SettingRow>
                  <SettingRow
                    title="Tự phát tiếp khi hết hàng đợi"
                    description="Khi bài cuối kết thúc, tự chọn một bài liên quan trong thư viện (cùng nghệ sĩ hoặc thể loại, ưu tiên bài nhiều sao) để nghe tiếp."
                  >
                    <Toggle checked={prefs.autoplayRelated} onChange={(v) => setPref('autoplayRelated', v)} label="Tự phát tiếp khi hết hàng đợi" />
                  </SettingRow>
                  <SettingRow
                    title="Đóng cửa sổ khi đang phát: thu nhỏ thành Mini Player"
                    description="Bấm nút đóng lúc đang nghe nhạc sẽ chuyển sang Mini Player ở góc màn hình thay vì ẩn xuống khay hay thoát. Mini Player nhớ vị trí bạn kéo tới."
                  >
                    <Toggle checked={prefs.miniOnClose} onChange={(v) => setPref('miniOnClose', v)} label="Đóng cửa sổ thì thu nhỏ thành Mini Player" />
                  </SettingRow>
                  <div className="flex items-center gap-3 pt-1">
                    <button
                      onClick={async () => {
                        await clearSavedSession();
                        setSessionCleared(true);
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium transition-colors"
                    >
                      Quên phiên đã lưu
                    </button>
                    {sessionCleared && <span className="text-[11px] text-zinc-400" role="status">Đã xóa phiên đã lưu.</span>}
                  </div>
                </div>
              </div>
            )}

            {activeSubTab === 'media' && (
              <div className="space-y-6">
                <div>
                  <h4 className="font-semibold text-sm text-white mb-1">Podcast &amp; Radio</h4>
                  <p className="text-xs text-zinc-400">Cập nhật tập mới, tua nhanh và quản lý danh sách đài.</p>
                </div>

                <div className="p-4 rounded-2xl bg-zinc-900/60 border border-white/5 space-y-4">
                  <h5 className="text-xs font-bold text-rose-400 uppercase tracking-wider">Podcast</h5>
                  <SettingRow
                    title="Tự tìm tập mới khi mở ứng dụng"
                    description="Kiểm tra nguồn RSS của các kênh (tối đa 30 phút một lần mỗi kênh). Chỉ tải danh sách tập, không tải âm thanh."
                  >
                    <Toggle checked={prefs.podcastAutoRefresh} onChange={(v) => setPref('podcastAutoRefresh', v)} label="Tự tìm tập mới" />
                  </SettingRow>
                  <SettingRow title="Nút lùi" description="Số giây lùi lại khi bấm nút lùi trong trình nghe podcast.">
                    <SelectField value={prefs.podcastSkipBack} options={[5, 10, 15, 30]} unit="giây" onChange={(v) => setPref('podcastSkipBack', v)} label="Số giây lùi" />
                  </SettingRow>
                  <SettingRow title="Nút tới" description="Số giây tua tới khi bấm nút tới.">
                    <SelectField value={prefs.podcastSkipForward} options={[15, 30, 45, 60]} unit="giây" onChange={(v) => setPref('podcastSkipForward', v)} label="Số giây tới" />
                  </SettingRow>
                  <SettingRow title="Tính là đã nghe" description="Tập được đánh dấu đã nghe khi còn ít hơn số giây này là hết.">
                    <SelectField value={prefs.podcastPlayedThreshold} options={[10, 30, 60, 120]} unit="giây" onChange={(v) => setPref('podcastPlayedThreshold', v)} label="Ngưỡng đã nghe" />
                  </SettingRow>
                  <div className="flex items-center gap-3">
                    <button
                      disabled={isRefreshingPodcasts || podcastChannelCount === 0}
                      onClick={() => void refreshAllChannels()}
                      className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium transition-colors disabled:opacity-50"
                    >
                      <RefreshCw size={13} className={isRefreshingPodcasts ? 'animate-spin' : ''} />
                      <span>Cập nhật {podcastChannelCount} kênh ngay</span>
                    </button>
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-zinc-900/60 border border-white/5 space-y-3">
                  <h5 className="text-xs font-bold text-rose-400 uppercase tracking-wider">Radio</h5>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-400">Đài tự thêm:</span>
                    <span className="font-semibold text-white">{radioCustomCount}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-400">Đài yêu thích:</span>
                    <span className="font-semibold text-white">{radioFavoriteCount}</span>
                  </div>
                  <button
                    disabled={removedRadioDefaults === 0}
                    onClick={restoreRadioDefaults}
                    className="px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium transition-colors disabled:opacity-50"
                  >
                    {removedRadioDefaults > 0 ? `Khôi phục ${removedRadioDefaults} đài mặc định đã xóa` : 'Không có đài mặc định nào bị xóa'}
                  </button>
                </div>
              </div>
            )}

            {activeSubTab === 'playback' && (
              <div className="space-y-6">
                <div>
                  <h4 className="font-semibold text-sm text-white mb-1">Hiệu ứng phát âm thanh</h4>
                  <p className="text-xs text-zinc-400">
                    Chỉnh thời lượng làm mờ âm lượng khi đổi bài.
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-zinc-900/60 border border-white/5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h5 className="text-xs font-semibold text-white">Crossfade khi chuyển bài</h5>
                      <p className="text-[11px] text-zinc-400">
                        Bài kế tiếp bắt đầu trong lúc bài cũ nhỏ dần (equal-power), cả khi bấm Next.
                        Bỏ qua với bài liền nhau cùng album, lặp 1 bài, radio/podcast và WASAPI Exclusive.
                      </p>
                    </div>
                    <span className="font-mono text-xs font-bold text-rose-400">
                      {crossfadeSeconds === 0 ? 'Tắt' : `${crossfadeSeconds} giây`}
                    </span>
                  </div>

                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={1}
                    value={crossfadeSeconds}
                    onChange={(e) => setCrossfadeSeconds(Number.parseInt(e.target.value, 10))}
                    className="w-full cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] font-mono text-zinc-500">
                    <span>0s (Tắt)</span>
                    <span>3s (Khuyên dùng)</span>
                    <span>10s</span>
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-zinc-900/60 border border-white/5 space-y-3">
                  <SettingRow
                    title="Chất lượng phát từ máy chủ Subsonic"
                    description="Bitrate tối đa (kbps) khi nghe nhạc từ máy chủ. Mặc định là nguyên gốc. Chọn mức thấp hơn sẽ để máy chủ chuyển mã sang MP3 (cần bật transcoding ở máy chủ), giúp tiết kiệm dữ liệu. Áp dụng từ bài được tải tiếp theo."
                  >
                    <select
                      value={prefs.subsonicMaxBitRate}
                      onChange={(e) => setPref('subsonicMaxBitRate', Number.parseInt(e.target.value, 10))}
                      aria-label="Bitrate phát từ Subsonic"
                      className="bg-zinc-950 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-rose-500/50"
                    >
                      <option value={0}>Nguyên gốc</option>
                      {[320, 256, 192, 160, 128, 96, 64].map((kbps) => (
                        <option key={kbps} value={kbps}>{kbps} kbps</option>
                      ))}
                    </select>
                  </SettingRow>
                </div>

                <div className="p-4 rounded-2xl bg-zinc-900/60 border border-white/5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h5 className="text-xs font-semibold text-white">Tốc độ phát</h5>
                      <p className="text-[11px] text-zinc-400">Áp dụng cho mọi bài; podcast thường nghe ở 1.25x–1.5x.</p>
                    </div>
                    <span className="font-mono text-xs font-bold text-rose-400">{playbackRate.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={2}
                    step={0.05}
                    value={playbackRate}
                    onChange={(e) => setPlaybackRate(Number.parseFloat(e.target.value))}
                    aria-label="Tốc độ phát"
                    className="w-full cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] font-mono text-zinc-500">
                    <span>0.5x</span>
                    <button onClick={() => setPlaybackRate(1)} className="hover:text-white transition-colors">1.0x (Đặt lại)</button>
                    <span>2.0x</span>
                  </div>
                  <SettingRow title="Giữ nguyên cao độ" description="Khi đổi tốc độ, giọng không bị cao hoặc trầm đi.">
                    <Toggle checked={preservesPitch} onChange={setPreservesPitch} label="Giữ nguyên cao độ" />
                  </SettingRow>
                </div>
              </div>
            )}

            {activeSubTab === 'lyrics' && (
              <div className="space-y-6">
                <div>
                  <h4 className="font-semibold text-sm text-white mb-1">Dịch thuật Lời bài hát (Lyric Translation)</h4>
                  <p className="text-xs text-zinc-400">
                    Tự động dịch lời song ngữ hiển thị ngay bên dưới câu hát Karaoke.
                  </p>
                </div>

                <div className="p-5 rounded-2xl bg-zinc-900/60 border border-white/5">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <h5 className="text-xs font-bold text-white">Nguồn lời dự phòng &amp; karaoke từng từ</h5>
                      <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                        Ngoài LRCLIB, hỏi thêm BetterLyrics (thường có thời gian từng từ), rồi LyricsPlus và Kugou
                        (Kugou chỉ có trên bản desktop) khi LRCLIB không có lời đồng bộ. Chỉ gửi tên bài, ca sĩ, album và thời lượng.
                      </p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={useFallbackLyrics}
                        onChange={(e) => void setUseFallbackLyrics(e.target.checked)}
                        className="sr-only peer"
                        aria-label="Nguồn lời dự phòng"
                      />
                      <div className="w-11 h-6 bg-zinc-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-rose-500" />
                    </label>
                  </div>
                </div>

                <div className="p-5 rounded-2xl bg-zinc-900/60 border border-white/5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h5 className="text-xs font-bold text-white flex items-center gap-2">
                        <Languages size={15} className="text-rose-400" />
                        <span>Bật dịch lời bài hát tự động</span>
                      </h5>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        Hiển thị phụ đề dịch thuật bên dưới từng dòng lời bài hát
                      </p>
                    </div>

                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isTranslationEnabled}
                        onChange={(e) => setTranslationEnabled(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-zinc-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-rose-500" />
                    </label>
                  </div>

                  {/* Explanation card */}
                  <div className="p-3.5 rounded-xl bg-zinc-950 border border-white/5 space-y-2 text-xs">
                    <span className="font-semibold text-rose-400 uppercase tracking-wider text-[10px]">
                      Quy tắc dịch thông minh:
                    </span>
                    <div className="flex items-start gap-2 text-zinc-300">
                      <span className="text-emerald-400 font-bold">•</span>
                      <span>
                        Nếu bài hát là <strong>Tiếng Anh</strong> ➔ Tự động dịch sang <strong>Tiếng Việt</strong>.
                      </span>
                    </div>
                    <div className="flex items-start gap-2 text-zinc-300">
                      <span className="text-emerald-400 font-bold">•</span>
                      <span>
                        Nếu bài hát là <strong>Tiếng Việt</strong> (hoặc Hàn, Nhật, Trung...) ➔ Tự động dịch sang <strong>Tiếng Anh</strong>.
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeSubTab === 'scrobble' && (
              <div className="space-y-5">
                <div>
                  <h4 className="font-semibold text-sm text-white mb-1">Đồng bộ Scrobble âm nhạc</h4>
                  <p className="text-xs text-zinc-400">
                    Tính thời gian nghe thực tế. Gửi lên ListenBrainz khi đạt ít nhất 50% bài hoặc 4 phút. Last.fm hiện cần phiên xác thực để gửi.
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-zinc-900/60 border border-white/5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">Kích hoạt Last.fm Scrobble</span>
                    <input
                      type="checkbox"
                      checked={scrobbleConfig.lastFmEnabled}
                      onChange={(e) =>
                        setScrobbleConfig({ ...scrobbleConfig, lastFmEnabled: e.target.checked })
                      }
                      className="cursor-pointer"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Tên người dùng Last.fm</label>
                    <input
                      type="text"
                      placeholder="Username"
                      value={scrobbleConfig.lastFmUsername}
                      onChange={(e) =>
                        setScrobbleConfig({ ...scrobbleConfig, lastFmUsername: e.target.value })
                      }
                      className="w-full px-3 py-1.5 rounded-xl bg-zinc-950 text-xs text-white border border-white/10 outline-none focus:border-rose-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-zinc-400 mb-1">Last.fm API Key</label>
                    <input
                      type="password"
                      placeholder="••••••••••••••••"
                      value={scrobbleConfig.lastFmApiKey}
                      onChange={(e) =>
                        setScrobbleConfig({ ...scrobbleConfig, lastFmApiKey: e.target.value })
                      }
                      className="w-full px-3 py-1.5 rounded-xl bg-zinc-950 text-xs text-white border border-white/10 outline-none focus:border-rose-500"
                    />
                  </div>
                  <button
                    onClick={handleSaveScrobble}
                    className="px-4 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold transition-colors"
                  >
                    Lưu thiết lập Scrobble
                  </button>
                </div>

                {/* Scrobble History */}
                <div>
                  <h5 className="text-xs font-bold text-white mb-2 flex items-center gap-1.5">
                    <History size={14} className="text-zinc-400" />
                    <span>Lịch sử đã Scrobble gần đây</span>
                  </h5>
                  {scrobbleLogs.length === 0 ? (
                    <p className="text-xs text-zinc-500 italic">Chưa có bài hát nào được ghi nhận.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                      {scrobbleLogs.slice(0, 10).map((log) => (
                        <div
                          key={log.id}
                          className="p-2 rounded-xl bg-zinc-900/40 border border-white/5 flex items-center justify-between text-xs"
                        >
                          <div className="truncate pr-2">
                            <span className="font-semibold text-white">{log.trackTitle}</span>
                            <span className="text-zinc-400"> • {log.artist}</span>
                          </div>
                          <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono shrink-0 ${
                            log.status === 'success'
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : log.status === 'failed'
                                ? 'bg-rose-500/15 text-rose-400'
                                : 'bg-amber-500/15 text-amber-400'
                          }`} title={log.message}>
                            {log.service} · {log.status === 'success' ? 'Đã gửi' : log.status === 'failed' ? 'Lỗi' : 'Chờ xác thực'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeSubTab === 'library' && (
              <div className="space-y-6">
                <div>
                  <h4 className="font-semibold text-sm text-white mb-1">Quản lý thư viện cục bộ</h4>
                  <p className="text-xs text-zinc-400">
                    Ứng dụng lưu trữ danh mục bài hát trong cơ sở dữ liệu IndexedDB trên máy tính.
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-zinc-900/60 border border-white/5 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-400">Số lượng bài hát đã quét:</span>
                    <span className="font-semibold text-white">{tracks.length} bài</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-400">Định dạng hỗ trợ:</span>
                    <span className="font-mono text-zinc-300">MP3, FLAC, WAV, M4A, AAC, OGG, LRC</span>
                  </div>
                </div>

                {AudioStorage.canStreamFromDisk() && (
                  <div className="p-4 rounded-2xl bg-zinc-900/60 border border-white/5 space-y-3">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <h5 className="text-xs font-bold text-white">Lưu bản sao nhạc trong ứng dụng (offline)</h5>
                        <p className="text-[11px] text-zinc-400 mt-0.5">
                          Tắt: phát thẳng từ tệp gốc trên ổ đĩa, không tốn thêm dung lượng. Bật: chép từng tệp khi nhập,
                          vẫn phát được nếu tệp gốc bị di chuyển hoặc ổ đĩa bị rút.
                        </p>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={offlineCopies}
                          onChange={(e) => {
                            AudioStorage.setOfflineCopyEnabled(e.target.checked);
                            setOfflineCopies(e.target.checked);
                          }}
                          className="sr-only peer"
                          aria-label="Lưu bản sao nhạc trong ứng dụng"
                        />
                        <div className="w-11 h-6 bg-zinc-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-rose-500" />
                      </label>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        disabled={releaseState.running}
                        onClick={async () => {
                          if (!window.confirm('Xóa các bản sao nhạc đã lưu trong ứng dụng cho những bài còn tệp gốc trên ổ đĩa? Tệp gốc không bị ảnh hưởng; bài nào không tìm thấy tệp gốc sẽ giữ nguyên bản sao.')) return;
                          setReleaseState({ running: true, message: 'Đang kiểm tra…' });
                          const removed = await AudioStorage.releaseOfflineCopies(tracks, (done, total) =>
                            setReleaseState({ running: true, message: `Đang kiểm tra ${done}/${total}…` }));
                          setReleaseState({ running: false, message: `Đã giải phóng ${removed} bản sao.` });
                        }}
                        className="px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium transition-colors disabled:opacity-50"
                      >
                        Giải phóng bản sao không cần thiết
                      </button>
                      {releaseState.message && (
                        <span className="text-[11px] text-zinc-400" role="status">{releaseState.message}</span>
                      )}
                    </div>
                  </div>
                )}

                <div className="p-4 rounded-2xl bg-zinc-900/60 border border-white/5 space-y-3">
                  <div>
                    <h5 className="text-xs font-bold text-white">Sao lưu &amp; khôi phục dữ liệu cá nhân</h5>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      Lưu playlist, smart playlist, yêu thích, số sao (cả bài Subsonic), thẻ đã sửa, lời bài hát đính kèm, kênh podcast và cài đặt (gồm bộ chỉnh âm) vào một tệp JSON.
                      Không gồm tệp nhạc, ảnh bìa, thông tin đăng nhập Subsonic/Scrobble. Thống kê nghe nhạc có mục xuất riêng trong VT Wrapped.
                      Khi khôi phục, bài hát được nhận diện theo đường dẫn tệp; hãy thêm lại thư mục nhạc và đồng bộ Subsonic trước.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      disabled={backupState?.busy}
                      onClick={async () => {
                        setBackupState({ busy: true, kind: 'ok', text: 'Đang tạo bản sao lưu…' });
                        try {
                          const { exportLibraryBackup } = await import('../../services/backupIo');
                          const done = await exportLibraryBackup();
                          setBackupState({ busy: false, kind: 'ok', text: `Đã sao lưu ${done.tracks} bài và ${done.playlists} playlist.${done.omittedEntries ? ` ${done.omittedEntries} mục trong playlist không sao lưu được vì bài không còn trong thư viện.` : ''}` });
                        } catch (error) {
                          setBackupState({ busy: false, kind: 'error', text: error instanceof Error ? error.message : 'Sao lưu thất bại.' });
                        }
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium transition-colors disabled:opacity-50"
                    >
                      Sao lưu ra tệp…
                    </button>
                    <button
                      disabled={backupState?.busy}
                      onClick={() => backupInput.current?.click()}
                      className="px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium transition-colors disabled:opacity-50"
                    >
                      Khôi phục từ tệp…
                    </button>
                    <input
                      ref={backupInput}
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        if (!window.confirm('Khôi phục sẽ gộp dữ liệu trong tệp vào thư viện hiện tại (số sao, yêu thích, thẻ đã sửa sẽ được ghi đè theo tệp) và ghi đè cài đặt. Tiếp tục?')) return;
                        setBackupState({ busy: true, kind: 'ok', text: 'Đang khôi phục…' });
                        try {
                          const { importLibraryBackup } = await import('../../services/backupIo');
                          const r = await importLibraryBackup(file);
                          setBackupState({
                            busy: false,
                            kind: 'ok',
                            text: `Đã khôi phục ${r.matchedTracks} bài (${r.unmatchedTracks} bài không còn trong thư viện), thêm ${r.playlistsAdded} playlist, gộp ${r.playlistsMerged} playlist${r.missingPlaylistEntries ? ` (thiếu ${r.missingPlaylistEntries} mục)` : ''}, ${r.smartPlaylists} smart playlist, ${r.settingsRestored} mục cài đặt. Tải lại ứng dụng để áp dụng cài đặt.`,
                            reload: r.settingsRestored > 0,
                          });
                        } catch (error) {
                          setBackupState({ busy: false, kind: 'error', text: error instanceof Error ? error.message : 'Khôi phục thất bại.' });
                        }
                      }}
                    />
                    {backupState && (
                      <span className={`text-[11px] ${backupState.kind === 'error' ? 'text-rose-400' : 'text-zinc-400'}`} role="status">{backupState.text}</span>
                    )}
                    {backupState?.reload && (
                      <button onClick={() => window.location.reload()} className="px-3.5 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-semibold transition-colors">
                        Tải lại ngay
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <button
                    onClick={async () => {
                      if (window.confirm('Bạn có chắc chắn muốn xóa toàn bộ danh mục bài hát?')) {
                        await clearLibrary().catch(() => {});
                      }
                    }}
                    className="flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 border border-rose-500/20 text-xs font-medium transition-colors"
                  >
                    <Trash2 size={14} />
                    <span>Làm trống thư viện (Xóa tất cả bài)</span>
                  </button>
                </div>
              </div>
            )}

            {activeSubTab === 'subsonic' && (
              <div className="space-y-4">
                <div>
                  <h4 className="font-semibold text-sm text-white mb-1">Trạng thái máy chủ Subsonic</h4>
                  <p className="text-xs text-zinc-400">
                    Tương thích với Navidrome và các máy chủ âm nhạc chuẩn OpenSubsonic.
                  </p>
                </div>

                {subsonicConfig.connected ? (
                  <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 space-y-2">
                    <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold">
                      <CheckCircle2 size={16} />
                      <span>Đã kết nối thành công</span>
                    </div>
                    <p className="text-xs text-zinc-300">
                      Địa chỉ: <span className="font-mono">{subsonicConfig.url}</span>
                    </p>
                    <p className="text-xs text-zinc-300">
                      Tài khoản: <span className="font-semibold">{subsonicConfig.username}</span>
                    </p>
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-zinc-900 border border-white/5 text-xs text-zinc-400">
                    Chưa kết nối máy chủ nào. Bạn có thể kết nối tại tab "Navidrome Server" ở thanh điều hướng bên trái.
                  </div>
                )}
              </div>
            )}

            {activeSubTab === 'shortcuts' && (
              <div className="space-y-4">
                <div>
                  <h4 className="font-semibold text-sm text-white mb-1">Phím tắt bàn phím</h4>
                  <p className="text-xs text-zinc-400">Điều khiển trình phát nhạc nhanh bằng bàn phím (kể cả khi chạy ngầm trong Desktop Electron).</p>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-900/60 border border-white/5">
                    <span className="text-zinc-300">Phát / Tạm dừng</span>
                    <kbd className="px-2 py-0.5 rounded bg-white/10 text-zinc-200 font-mono text-[11px]">Space / Ctrl+Alt+Space</kbd>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-900/60 border border-white/5">
                    <span className="text-zinc-300">Bài kế tiếp / lùi</span>
                    <kbd className="px-2 py-0.5 rounded bg-white/10 text-zinc-200 font-mono text-[11px]">Ctrl+Alt+→ / Ctrl+Alt+←</kbd>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-900/60 border border-white/5">
                    <span className="text-zinc-300">Tua tới / lùi 5 giây</span>
                    <kbd className="px-2 py-0.5 rounded bg-white/10 text-zinc-200 font-mono text-[11px]">← / →</kbd>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-900/60 border border-white/5">
                    <span className="text-zinc-300">Tăng / giảm âm lượng</span>
                    <kbd className="px-2 py-0.5 rounded bg-white/10 text-zinc-200 font-mono text-[11px]">↑ / ↓</kbd>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-900/60 border border-white/5">
                    <span className="text-zinc-300">Bật / Tắt lời bài hát Karaoke</span>
                    <kbd className="px-2 py-0.5 rounded bg-white/10 text-zinc-200 font-mono text-[11px]">L</kbd>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-900/60 border border-white/5">
                    <span className="text-zinc-300">Bật / Tắt chế độ Mini Player</span>
                    <kbd className="px-2 py-0.5 rounded bg-white/10 text-zinc-200 font-mono text-[11px]">N</kbd>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-900/60 border border-white/5">
                    <span className="text-zinc-300">Bật / Tắt âm thanh (Mute)</span>
                    <kbd className="px-2 py-0.5 rounded bg-white/10 text-zinc-200 font-mono text-[11px]">M</kbd>
                  </div>
                </div>
              </div>
            )}

            {activeSubTab === 'about' && (
              <div className="space-y-4">
                <div className="flex items-center gap-4">
                  <img
                    src={appLogo}
                    alt="VT Music Player Pro"
                    className="w-16 h-16 rounded-2xl object-cover shadow-xl border border-white/10 shadow-purple-500/20"
                  />
                  <div>
                    <h4 className="font-bold text-base text-white">VT Music Player Pro</h4>
                    <p className="text-xs text-rose-400 font-semibold mt-0.5">Phiên bản {__APP_VERSION__}</p>
                    <p className="text-[11px] text-zinc-400 mt-1">
                      Tác giả: <strong className="text-white">Vong Tình Tán Nhân</strong> •{' '}
                      <a
                        href="https://vppdangngoan.shop"
                        target="_blank"
                        rel="noreferrer"
                        className="text-indigo-400 hover:text-indigo-300 underline font-semibold"
                      >
                        VPP Đặng Ngoan (vppdangngoan.shop)
                      </a>
                    </p>
                  </div>
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Phần mềm nghe nhạc & Podcasts chất lượng cao trên PC, lấy cảm hứng và hoàn thiện toàn bộ kiến trúc từ dự án mã nguồn mở{' '}
                  <strong className="text-white">Aonsoku</strong>.
                </p>
                <div className="p-3.5 rounded-xl bg-zinc-900/60 border border-white/5 space-y-1.5 text-xs text-zinc-400">
                  <p>• Trình phát âm thanh Web Audio Engine độ nét cao & Tốc độ phát (0.5x - 2.0x)</p>
                  <p>• Kênh Podcasts chuyên sâu ghi nhớ tiến trình nghe</p>
                  <p>• Dịch song ngữ lời bài hát tự động (Anh ⇄ Việt)</p>
                  <p>• Bộ cân bằng 10 dải tần (10-Band Equalizer & Bass Boost)</p>
                  <p>• Lời bài hát thời gian thực (LRCLIB API, Tệp .lrc cục bộ, Xuất tệp .lrc)</p>
                  <p>• Chế độ Mini Player thu nhỏ đĩa xoay vinyl độc quyền</p>
                  <p>• Phát sóng đài Radio Internet trực tuyến 24/7</p>
                  <p>• Chuyển bài mượt mà Crossfade & Hẹn giờ tắt nhạc Sleep Timer</p>
                  <p>• Tự động đổi màu giao diện động theo đĩa nhạc (Dynamic Color Palette)</p>
                  <p>• Chỉnh sửa thẻ bài hát ID3 Tag Editor & Scrobble (Last.fm / ListenBrainz)</p>
                  <p>• Discord Rich Presence & Phím tắt toàn cục chạy ngầm (Global Hotkeys)</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
