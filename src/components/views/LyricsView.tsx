import React, { memo, useEffect, useRef, useState, useCallback } from 'react';
import {
  X,
  Sparkles,
  Music,
  Loader2,
  RefreshCw,
  FileText,
  Upload,
  Download,
  Mic2,
  SlidersHorizontal,
  Languages,
  Save,
} from 'lucide-react';
import { useLyricsStore } from '../../stores/useLyricsStore';
import type { LyricLine } from '../../types';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { useFloatingLyricStore } from '../../stores/useFloatingLyricStore';
import { LyricManagerModal } from '../modals/LyricManagerModal';
import { useTrackCoverUrl } from '../../utils/trackMedia';
import { LazyAudioSpecsModal } from '../modals/LazyAudioSpecsModal';
import { formatTime, formatAudioSummary, getAudioQualityInfo } from '../../utils/format';
import { lineProgress, lineSeekTime } from '../../services/lyrics/parsers';
import { KaraokeText } from '../ui/KaraokeText';
import { CinematicBackdrop } from '../ui/CinematicBackdrop';
import { accentPalette } from '../../utils/accent';
import { scrollIntoContainer } from '../../utils/scrollIntoContainer';

interface LyricRowProps {
  line: LyricLine;
  distance: number;
  isActive: boolean;
  time: number;
  progress: number;
  showTranslation: boolean;
  onSeek: (seconds: number) => void;
  activeRef?: React.MutableRefObject<HTMLDivElement | null>;
}

/** One line of the flowing lyrics view. Memoised: the view re-renders 4x a second, a line only when it changes. */
const LyricRow = memo(function LyricRow({ line, distance, isActive, time, progress, showTranslation, onSeek, activeRef }: LyricRowProps) {
  // Depth of field only near the sung line; far lines are faded out by the mask anyway and a filter per line is costly.
  const blur = distance > 0 && distance <= 5 ? Math.min(distance * 0.7, 3.2) : 0;
  return (
    <div
      ref={activeRef}
      onClick={() => onSeek(line.time)}
      style={isActive ? undefined : { ['--vt-blur' as string]: `${blur}px`, opacity: Math.max(0.22, 0.62 - distance * 0.07) }}
      className={`vt-lyric-line cursor-pointer px-4 py-2.5 rounded-2xl group ${
        isActive ? 'vt-lyric-active scale-105' : 'hover:scale-100 hover:!opacity-95'
      }`}
    >
      <KaraokeText
        text={line.text}
        words={line.words}
        time={time}
        progress={progress}
        isActive={isActive}
        className={
          isActive
            ? 'text-2xl sm:text-3xl md:text-4xl font-black tracking-wide leading-relaxed drop-shadow-[0_4px_16px_rgba(0,0,0,0.9)]'
            : 'text-lg sm:text-xl font-medium tracking-normal text-zinc-400 hover:text-zinc-200'
        }
        activeColorClass="text-amber-400 font-black"
        inactiveColorClass={isActive ? 'text-white' : 'text-zinc-400 group-hover:text-zinc-200'}
      />

      {showTranslation && line.translation && (
        <p
          className={`text-sm sm:text-base font-medium italic mt-1.5 transition-colors ${
            isActive ? 'text-amber-200/90 font-semibold' : 'text-zinc-500 group-hover:text-zinc-400'
          }`}
        >
          {line.translation}
        </p>
      )}

      <span className="hidden group-hover:inline-block ml-3 text-[10px] font-mono text-zinc-500 font-normal">
        {formatTime(line.time)}
      </span>
    </div>
  );
});

export const LyricsView: React.FC = () => {
  const isLyricsOpen = useLyricsStore((s) => s.isLyricsOpen);
  const toggleLyricsView = useLyricsStore((s) => s.toggleLyricsView);
  const lyricsData = useLyricsStore((s) => s.lyricsData);
  const isLoading = useLyricsStore((s) => s.isLoading);
  const isTranslating = useLyricsStore((s) => s.isTranslating);
  const translationFailed = useLyricsStore((s) => s.translationFailed);
  const error = useLyricsStore((s) => s.error);
  const activeLineIndex = useLyricsStore((s) => s.activeLineIndex);
  const lyricOffset = useLyricsStore((s) => s.lyricOffset);
  const adjustLyricOffset = useLyricsStore((s) => s.adjustLyricOffset);
  const setLyricOffset = useLyricsStore((s) => s.setLyricOffset);
  const karaokeViewMode = useLyricsStore((s) => s.karaokeViewMode);
  const setKaraokeViewMode = useLyricsStore((s) => s.setKaraokeViewMode);
  const isTranslationEnabled = useLyricsStore((s) => s.isTranslationEnabled);
  const toggleTranslation = useLyricsStore((s) => s.toggleTranslation);
  const fetchLyricsForTrack = useLyricsStore((s) => s.fetchLyricsForTrack);
  const loadCustomLrcFile = useLyricsStore((s) => s.loadCustomLrcFile);

  const isFloatingLyricOpen = useFloatingLyricStore((s) =>
    window.electronAPI?.toggleDesktopLyricWindow ? s.isExternalWindowOpen : s.isOpen);
  const toggleFloatingLyric = useFloatingLyricStore((s) => s.toggleExternalWindow);

  const currentTrack = useQueueStore((s) => s.currentTrack);
  const currentTime = usePlayerStore((s) => isLyricsOpen ? s.currentTime : 0);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const dominantColor = usePlayerStore((s) => s.dominantColor);
  const seek = usePlayerStore((s) => s.seek);
  // Reads the offset on click, so memoised lyric rows need not re-render when it changes.
  const seekToLine = useCallback((time: number) => seek(lineSeekTime(time, useLyricsStore.getState().lyricOffset)), [seek]);
  // A thumbnail is enough for a 48 px image and a heavily blurred backdrop.
  const coverUrl = useTrackCoverUrl(isLyricsOpen ? currentTrack : null, 144);

  const [isManagerOpen, setIsManagerOpen] = useState(false);
  const [showOffsetControls, setShowOffsetControls] = useState(false);
  const [isSpecsModalOpen, setIsSpecsModalOpen] = useState(false);
  const [isSavedDisk, setIsSavedDisk] = useState(false);
  const [saveDiskError, setSaveDiskError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const activeLineRef = useRef<HTMLDivElement | null>(null);

  const handleSaveToDisk = async () => {
    if (!currentTrack?.path || !window.electronAPI?.saveSidecarLyric || !lyricsData) return;
    const content = lyricsData.syncedLyrics || lyricsData.plainLyrics;
    if (!content) return;
    const res = await window.electronAPI.saveSidecarLyric({
      audioFilePath: currentTrack.path,
      lrcContent: content,
    });
    if (res?.ok) {
      setSaveDiskError(null);
      setIsSavedDisk(true);
      setTimeout(() => setIsSavedDisk(false), 3000);
    } else {
      setSaveDiskError(res?.error || 'Không lưu được tệp .lrc.');
      setTimeout(() => setSaveDiskError(null), 4000);
    }
  };

  // Smooth scroll active lyric line into center view (Apple Music Mode)
  useEffect(() => {
    if (activeLineRef.current && isLyricsOpen && karaokeViewMode === 'apple') {
      scrollIntoContainer(activeLineRef.current, { behavior: 'smooth', block: 'center' });
    }
  }, [activeLineIndex, isLyricsOpen, karaokeViewMode]);

  if (!isLyricsOpen) return null;

  // Handle Drag & Drop .lrc file directly onto Lyrics view
  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files[0] && currentTrack) {
      await loadCustomLrcFile(e.dataTransfer.files[0], currentTrack);
    }
  };

  const handleExportLrc = () => {
    if (!lyricsData || !currentTrack) return;
    const content = lyricsData.syncedLyrics || lyricsData.plainLyrics;
    if (!content) return;

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentTrack.artist} - ${currentTrack.title}.lrc`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Calculate real-time karaoke fill sweep progress for active line (0% to 100%)
  const getLineProgress = (lineIndex: number): number => {
    if (!lyricsData || !lyricsData.parsedLines || lineIndex < 0) return 0;
    if (lineIndex < activeLineIndex) return 100;
    if (lineIndex > activeLineIndex) return 0;

    const line = lyricsData.parsedLines[lineIndex];
    if (!line) return 0;

    // Word-timed lyrics fill word by word; others sweep evenly over the line.
    return lineProgress(line, currentTime + lyricOffset);
  };

  const translationBadgeText = translationFailed
    ? 'Không dịch được · tắt rồi bật để thử lại'
    : lyricsData?.detectedLang === 'en'
      ? 'Dịch: Anh ➔ Việt'
      : lyricsData?.detectedLang
      ? `Dịch: ${lyricsData.detectedLang.toUpperCase()} ➔ Anh`
      : 'Dịch song ngữ';

  return (
    <div
      onDrop={handleDrop}
      onDragOver={(e) => e.preventDefault()}
      role="dialog" aria-modal="true" aria-label="Lời bài hát" tabIndex={-1}
      className="vt-color-follow fixed inset-0 z-50 flex flex-col bg-zinc-950/95 backdrop-blur-3xl animate-in fade-in duration-500 select-none overflow-hidden"
      style={{ ['--vt-c' as string]: accentPalette(dominantColor).base }}
    >
      {/* Cinematic backdrop: Ken Burns cover, drifting colour orbs, light fan, grain */}
      <CinematicBackdrop coverUrl={coverUrl} color={dominantColor} playing={isPlaying} />

      {/* Top Header */}
      <div className="relative z-10 px-8 py-5 flex flex-wrap items-center justify-between gap-y-3 gap-x-4 border-b border-white/5 bg-zinc-950/30 backdrop-blur-md">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl overflow-hidden bg-zinc-900 border border-white/10 shadow-lg shrink-0">
            {coverUrl ? (
              <img
                src={coverUrl}
                alt={currentTrack?.album || ''}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-zinc-600">
                <Music size={20} />
              </div>
            )}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-white truncate max-w-md">
                {currentTrack?.title}
              </h3>
              {lyricsData?.source === 'local_file' && (
                <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  Tệp .lrc trên máy
                </span>
              )}
              {lyricsData?.source === 'manual' && (
                <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-blue-500/20 text-blue-400 border border-blue-500/30">
                  Lời tự nhập
                </span>
              )}
              {lyricsData?.source === 'lrclib' && (
                <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-rose-500/20 text-rose-400 border border-rose-500/30">
                  LRCLIB Online
                </span>
              )}
              {(lyricsData?.source === 'betterlyrics' || lyricsData?.source === 'lyricsplus' || lyricsData?.source === 'kugou') && (
                <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-rose-500/20 text-rose-400 border border-rose-500/30">
                  {lyricsData.source === 'betterlyrics' ? 'BetterLyrics' : lyricsData.source === 'lyricsplus' ? 'LyricsPlus' : 'Kugou'} Online
                </span>
              )}
              {lyricsData?.parsedLines.some((line) => line.words?.length) && (
                <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  Karaoke từng từ
                </span>
              )}
              {isTranslationEnabled && (
                <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 flex items-center gap-1">
                  {isTranslating ? <Loader2 size={10} className="animate-spin" /> : null}
                  <span>{translationBadgeText}</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <p className="text-xs text-zinc-400">
                {currentTrack?.artist} • {currentTrack?.album}
              </p>
              {currentTrack && !currentTrack.isLiveStream && (
                <div
                  onClick={() => setIsSpecsModalOpen(true)}
                  className="flex items-center gap-1.5 text-[10px] font-mono text-zinc-400 hover:text-white cursor-pointer group/spec truncate transition-colors border-l border-white/10 pl-2"
                  title="Bấm để xem chi tiết thông số kỹ thuật âm thanh"
                >
                  {(() => {
                    const quality = getAudioQualityInfo(currentTrack);
                    return (
                      <span
                        className={`text-[9px] font-extrabold uppercase px-1.5 py-0.2 rounded-full border ${quality.colorClass}`}
                      >
                        {quality.badge}
                      </span>
                    );
                  })()}
                  <span className="truncate">{formatAudioSummary(currentTrack)}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 whitespace-nowrap">
          {/* Quick Translation Toggle Button */}
          <button
            onClick={() => toggleTranslation()}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              isTranslationEnabled
                ? 'bg-gradient-to-r from-rose-500 to-indigo-500 text-white shadow-md shadow-rose-500/20'
                : 'bg-white/10 text-zinc-400 hover:text-white'
            }`}
            title="Bật/Tắt dịch lời bài hát (Anh ⇄ Việt)"
          >
            <Languages size={14} className={isTranslating ? 'animate-spin' : ''} />
            <span>{isTranslating ? 'Đang Dịch…' : isTranslationEnabled ? 'Dịch: Bật' : 'Dịch Lời'}</span>
          </button>

          {/* Mode Switcher: Apple Music vs Classic Karaoke */}
          <div className="flex p-1 rounded-xl bg-zinc-900/80 border border-white/5">
            <button
              onClick={() => setKaraokeViewMode('apple')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                karaokeViewMode === 'apple'
                  ? 'bg-rose-500 text-white shadow-sm'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Dòng chảy
            </button>
            <button
              onClick={() => setKaraokeViewMode('karaoke_dual')}
              className={`flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                karaokeViewMode === 'karaoke_dual'
                  ? 'bg-rose-500 text-white shadow-sm'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Mic2 size={13} />
              <span>Karaoke 2 Dòng</span>
            </button>
          </div>

          {/* Sync Offset Button */}
          <button
            onClick={() => setShowOffsetControls(!showOffsetControls)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition-colors ${
              showOffsetControls || lyricOffset !== 0
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                : 'bg-white/10 text-white hover:bg-white/15'
            }`}
            title="Căn chỉnh độ trễ lời bài hát"
          >
            <SlidersHorizontal size={13} />
            <span>Khớp lời {lyricOffset !== 0 ? `(${lyricOffset > 0 ? `+${lyricOffset}` : lyricOffset}s)` : ''}</span>
          </button>

          {/* Add / Manage Lyrics from PC Button */}
          <button
            onClick={() => setIsManagerOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-all"
            title="Thêm hoặc thay đổi lời bài hát từ máy tính"
          >
            <Upload size={13} />
            <span>Thêm lời từ máy</span>
          </button>

          {/* Toggle Floating Lyric Bar Button */}
          <button
            onClick={() => toggleFloatingLyric()}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              isFloatingLyricOpen
                ? 'bg-rose-500 text-white shadow-md shadow-rose-500/20'
                : 'bg-white/10 text-zinc-300 hover:text-white hover:bg-white/15'
            }`}
            title="Khung hiển thị lời bài hát nổi trên màn hình (Floating Lyric)"
          >
            <Sparkles size={13} />
            <span>Khung lời nổi</span>
          </button>

          {/* Save .LRC directly to disk next to audio file (Electron) */}
          {currentTrack?.path && window.electronAPI?.saveSidecarLyric && lyricsData && (lyricsData.syncedLyrics || lyricsData.plainLyrics) && (
            <button
              onClick={handleSaveToDisk}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                isSavedDisk
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : saveDiskError
                    ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                    : 'bg-white/10 hover:bg-white/15 text-white'
              }`}
              title={saveDiskError ?? 'Lưu tệp .lrc ngay cạnh file nhạc trên ổ cứng để dùng offline'}
            >
              <Save size={13} />
              <span role={saveDiskError ? 'alert' : undefined}>
                {isSavedDisk ? 'Đã lưu cạnh file!' : saveDiskError ? 'Không lưu được' : 'Lưu file .lrc vào đĩa'}
              </span>
            </button>
          )}

          {/* Export / Download .LRC button */}
          {lyricsData && (lyricsData.syncedLyrics || lyricsData.plainLyrics) && (
            <button
              onClick={handleExportLrc}
              className="p-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white transition-colors"
              title="Xuất file .lrc về máy tính"
            >
              <Download size={16} />
            </button>
          )}

          {/* Refresh Lyrics */}
          {currentTrack && (
            <button
              onClick={() => fetchLyricsForTrack(currentTrack)}
              disabled={isLoading}
              className="p-2.5 rounded-xl text-zinc-400 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-50"
              title="Tìm lại trên LRCLIB"
            >
              <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
            </button>
          )}

          {/* Close Lyrics View */}
          <button
            onClick={() => toggleLyricsView(false)}
            className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors ml-1"
            title="Đóng lời bài hát"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {/* Sync Offset Floating Bar */}
      {showOffsetControls && (
        <div className="relative z-20 px-8 py-2.5 bg-zinc-900/90 border-b border-white/5 flex items-center justify-between animate-in slide-in-from-top-2 text-xs">
          <div className="flex items-center gap-2 text-zinc-300">
            <span className="font-semibold text-amber-400">Căn chỉnh độ trễ Karaoke:</span>
            <span>Nếu lời chạy quá nhanh hoặc quá chậm so với giọng hát, hãy bấm chỉnh:</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => adjustLyricOffset(-0.5)}
              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white font-mono"
            >
              -0.5s
            </button>
            <button
              onClick={() => adjustLyricOffset(-0.1)}
              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white font-mono"
            >
              -0.1s
            </button>
            <span className="font-mono font-bold text-amber-300 px-2 min-w-[50px] text-center">
              {lyricOffset > 0 ? `+${lyricOffset}` : lyricOffset}s
            </span>
            <button
              onClick={() => adjustLyricOffset(0.1)}
              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white font-mono"
            >
              +0.1s
            </button>
            <button
              onClick={() => adjustLyricOffset(0.5)}
              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white font-mono"
            >
              +0.5s
            </button>
            <button
              onClick={() => setLyricOffset(0)}
              className="ml-2 px-2.5 py-1 rounded-lg bg-zinc-800 text-zinc-400 hover:text-white"
            >
              Đặt lại 0s
            </button>
          </div>
        </div>
      )}

      {/* Main Lyrics Area. The fade mask sits on a wrapper, not on the scroller (Chromium can leave
          rows of a masked scrolling box unpainted). */}
      <div className={`relative z-10 flex min-h-0 flex-1 flex-col ${karaokeViewMode === 'apple' ? '[mask-image:linear-gradient(to_bottom,transparent,black_14%,black_80%,transparent)]' : ''}`}>
      <div
        ref={containerRef}
        className={`relative z-10 flex-1 overflow-y-auto px-6 sm:px-16 md:px-28 lg:px-44 select-none ${
          karaokeViewMode === 'karaoke_dual'
            ? 'flex flex-col justify-center items-center py-8 overflow-hidden'
            : isLoading || error || !lyricsData || (!lyricsData.parsedLines?.length && !lyricsData.plainLyrics)
            ? 'flex flex-col justify-center items-center py-12'
            : 'pt-[35vh] pb-[45vh] text-center'
        }`}
      >
        {isLoading ? (
          <div className="flex flex-col items-center justify-center my-auto text-zinc-400 gap-3">
            <Loader2 size={36} className="animate-spin text-rose-500" />
            <p className="text-sm font-medium">Đang tìm lời bài hát...</p>
          </div>
        ) : error || !lyricsData ? (
          <div className="flex flex-col items-center justify-center my-auto text-zinc-500 gap-3">
            <Sparkles size={44} className="text-zinc-600 mb-1" />
            <h4 className="text-lg font-bold text-zinc-200">
              {error || 'Chưa có lời cho bài hát này'}
            </h4>
            <p className="text-xs text-zinc-400 max-w-sm leading-relaxed">
              Bạn có thể dễ dàng tải tệp <code className="text-rose-400">.lrc</code> từ máy tính hoặc dán trực tiếp lời bài hát vào để hát karaoke ngay.
            </p>
            <div className="flex gap-3 mt-2">
              <button
                onClick={() => setIsManagerOpen(true)}
                className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-gradient-to-r from-rose-500 to-indigo-500 text-white text-xs font-semibold shadow-lg shadow-rose-500/20 hover:scale-105 active:scale-95 transition-all"
              >
                <Upload size={14} />
                <span>Nạp file .lrc từ máy</span>
              </button>
            </div>
          </div>
        ) : karaokeViewMode === 'karaoke_dual' && lyricsData.parsedLines.length > 0 ? (
          /* ================= CLASSIC 2-LINE KARAOKE STAGE ================= */
          <div className="w-full max-w-4xl mx-auto px-4 py-8 flex flex-col justify-center gap-12 sm:gap-16 animate-in zoom-in-95 duration-200">
            {(() => {
              const currentLineIdx = activeLineIndex >= 0 ? activeLineIndex : 0;
              const nextLineIdx = currentLineIdx + 1 < lyricsData.parsedLines.length ? currentLineIdx + 1 : -1;

              const isEven = currentLineIdx % 2 === 0;
              const line1Idx = isEven ? currentLineIdx : nextLineIdx;
              const line2Idx = isEven ? nextLineIdx : currentLineIdx;

              const line1 = line1Idx >= 0 ? lyricsData.parsedLines[line1Idx] : null;
              const line2 = line2Idx >= 0 ? lyricsData.parsedLines[line2Idx] : null;

              const isLine1Active = isEven && activeLineIndex >= 0;
              const isLine2Active = !isEven && activeLineIndex >= 0;

              const prog1 = line1Idx >= 0 ? getLineProgress(line1Idx) : 0;
              const prog2 = line2Idx >= 0 ? getLineProgress(line2Idx) : 0;

              return (
                <div className="space-y-12 sm:space-y-16">
                  {/* Line 1 (Dòng trên - Left aligned) */}
                  <div
                    onClick={() => line1 && seekToLine(line1.time)}
                    className={`cursor-pointer transition-all duration-200 text-left pl-4 sm:pl-10 ${
                      isLine1Active ? 'vt-lyric-active scale-102' : 'opacity-70 hover:opacity-95'
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-2.5">
                      {isLine1Active ? (
                        <span className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase px-2.5 py-0.5 rounded-full bg-amber-500/25 text-amber-300 border border-amber-500/40 shadow-sm animate-pulse">
                          <Mic2 size={11} />
                          <span>Đang hát</span>
                        </span>
                      ) : (
                        <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-white/10 text-zinc-300 border border-white/10">
                          {line1 ? formatTime(line1.time) : 'Chuẩn bị'}
                        </span>
                      )}
                    </div>

                    <div className="min-h-[50px] flex items-center">
                      <KaraokeText
                        text={line1?.text || ''}
                        words={line1?.words}
                        time={currentTime + lyricOffset}
                        progress={prog1}
                        isActive={isLine1Active}
                        className="text-2xl sm:text-4xl md:text-5xl font-black tracking-wide leading-tight drop-shadow-[0_4px_16px_rgba(0,0,0,0.9)]"
                        activeColorClass="text-amber-400 font-black"
                        inactiveColorClass={isLine1Active ? 'text-white' : 'text-zinc-200/90'}
                      />
                    </div>

                    {/* Translated subtitle line 1 */}
                    {isTranslationEnabled && line1?.translation && (
                      <p className="text-base sm:text-xl font-semibold italic text-amber-200/90 mt-2.5 drop-shadow-md">
                        {line1.translation}
                      </p>
                    )}
                  </div>

                  {/* Line 2 (Dòng dưới - Right aligned) */}
                  <div
                    onClick={() => line2 && seekToLine(line2.time)}
                    className={`cursor-pointer transition-all duration-200 text-right pr-4 sm:pr-10 ${
                      isLine2Active ? 'vt-lyric-active scale-102' : 'opacity-70 hover:opacity-95'
                    }`}
                  >
                    <div className="flex items-center justify-end gap-2 mb-2.5">
                      {isLine2Active ? (
                        <span className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase px-2.5 py-0.5 rounded-full bg-amber-500/25 text-amber-300 border border-amber-500/40 shadow-sm animate-pulse">
                          <Mic2 size={11} />
                          <span>Đang hát</span>
                        </span>
                      ) : (
                        <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-white/10 text-zinc-300 border border-white/10">
                          {line2 ? formatTime(line2.time) : 'Chuẩn bị'}
                        </span>
                      )}
                    </div>

                    <div className="min-h-[50px] flex items-center justify-end">
                      <KaraokeText
                        text={line2?.text || ''}
                        words={line2?.words}
                        time={currentTime + lyricOffset}
                        progress={prog2}
                        isActive={isLine2Active}
                        className="text-2xl sm:text-4xl md:text-5xl font-black tracking-wide leading-tight drop-shadow-[0_4px_16px_rgba(0,0,0,0.9)]"
                        activeColorClass="text-amber-400 font-black"
                        inactiveColorClass={isLine2Active ? 'text-white' : 'text-zinc-200/90'}
                      />
                    </div>

                    {/* Translated subtitle line 2 */}
                    {isTranslationEnabled && line2?.translation && (
                      <p className="text-base sm:text-xl font-semibold italic text-amber-200/90 mt-2.5 drop-shadow-md">
                        {line2.translation}
                      </p>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        ) : lyricsData.parsedLines.length > 0 ? (
          /* ================= APPLE MUSIC SMOOTH SCROLLING WITH SWEEP & TRANSLATION ================= */
          <div className="space-y-8 max-w-3xl mx-auto">
            {lyricsData.parsedLines.map((line, idx) => {
              const isActive = idx === activeLineIndex;
              return (
                <LyricRow
                  key={`${line.time}_${idx}`}
                  line={line}
                  distance={isActive ? 0 : Math.abs(idx - activeLineIndex)}
                  isActive={isActive}
                  // Only the sung line follows the clock; every other line keeps stable props and is not re-rendered.
                  time={isActive ? currentTime + lyricOffset : 0}
                  progress={getLineProgress(idx)}
                  showTranslation={isTranslationEnabled}
                  onSeek={seekToLine}
                  activeRef={isActive ? activeLineRef : undefined}
                />
              );
            })}
          </div>
        ) : lyricsData.plainLyrics ? (
          /* Unsynced Plain Text Lyrics */
          <div className="whitespace-pre-line text-lg sm:text-xl text-zinc-300 font-medium leading-relaxed max-w-xl mx-auto my-auto">
            {lyricsData.plainLyrics}
          </div>
        ) : (
          <div className="text-zinc-500 text-sm my-auto">Không có dữ liệu lời bài hát.</div>
        )}
      </div>
      </div>

      {/* Footer Info & Instructions */}
      <div className="relative z-10 py-3 px-8 text-[11px] text-zinc-400 border-t border-white/5 bg-zinc-950/60 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
          <span>Kéo & thả tệp <strong>.lrc</strong> vào màn hình để gán lời • Hỗ trợ dịch song ngữ <strong>Anh ⇄ Việt</strong></span>
        </div>
        <div className="flex items-center gap-4">
          <span>Bấm câu hát để tua nhạc</span>
          <span>•</span>
          <span>Phím tắt: <strong>L</strong> (bật/tắt)</span>
        </div>
      </div>

      {/* Lyric Manager Modal (Upload / Paste) */}
      <LyricManagerModal
        track={currentTrack}
        isOpen={isManagerOpen}
        onClose={() => setIsManagerOpen(false)}
      />

      {/* Audio Specs Inspector Modal */}
      <LazyAudioSpecsModal
        track={currentTrack}
        isOpen={isSpecsModalOpen}
        onClose={() => setIsSpecsModalOpen(false)}
      />
    </div>
  );
};
