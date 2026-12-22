import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StarRating } from '../ui/StarRating';
import { CoverFade } from '../ui/CoverFade';
import { useSeekBar } from '../ui/useSeekBar';
import { accentAlpha, accentPalette } from '../../utils/accent';
import { openNowPlaying } from '../../utils/coverTransition';
import { pop } from '../../utils/motion';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  Volume2,
  VolumeX,
  Volume1,
  ListMusic,
  Heart,
  Music,
  Sparkles,
  Sliders,
  Moon,
  Minimize2,
  Gauge,
  Info,
  Mic2,
  Smartphone,
  Disc,
  X,
  Cable,
} from 'lucide-react';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { useLyricsStore } from '../../stores/useLyricsStore';
import { useFloatingLyricStore } from '../../stores/useFloatingLyricStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { formatTime, formatAudioSummary, getAudioQualityInfo } from '../../utils/format';
import { AudioVisualizer } from '../ui/AudioVisualizer';
import { LazyAudioSpecsModal } from '../modals/LazyAudioSpecsModal';
import { AudioOutputModal } from '../modals/AudioOutputModal';
import { activeAudioOutput, useAudioOutputStore } from '../../stores/useAudioOutputStore';
import { hasTrackCover, useTrackCoverUrl } from '../../utils/trackMedia';

interface PlayerBarProps {
  onToggleQueue: () => void;
  isQueueOpen: boolean;
  onOpenEqualizer: () => void;
  onOpenSleepTimer: () => void;
  onOpenVisualizer?: () => void;
  onOpenRemote?: () => void;
}

/** Width of the range thumb in index.css. */
const THUMB_PX = 12;

function PlaybackTimeline({ disabled, accent }: { disabled: boolean; accent: string }) {
  const palette = useMemo(() => accentPalette(accent), [accent]);
  const { shown, duration, fraction, scrubbing, inputProps } = useSeekBar();
  const abLoop = usePlayerStore((s) => s.abLoop);
  // Pointer position over the bar: x in px and the time a click there would seek to.
  const [hover, setHover] = useState<{ x: number; time: number } | null>(null);
  const onHover = (event: React.PointerEvent<HTMLInputElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.min(rect.width, Math.max(0, event.clientX - rect.left));
    // The range input maps its value between the centres of its thumb's end positions.
    const along = (x - THUMB_PX / 2) / Math.max(1, rect.width - THUMB_PX);
    setHover({ x, time: Math.min(1, Math.max(0, along)) * duration });
  };
  const percentAt = (seconds: number) => `${Math.min(100, (seconds / duration) * 100)}%`;
  return (
    <div className="w-full flex items-center gap-3 text-[11px] text-zinc-400 font-mono">
      <span className={`w-10 text-right ${scrubbing ? 'text-white' : ''}`}>{formatTime(shown)}</span>
      <div className="relative flex-1 flex items-center">
        <div className="w-full h-1 bg-white/10 rounded-full overflow-hidden">
          <div className="h-full rounded-full origin-left"
            style={{ transform: `scaleX(${fraction})`, background: `linear-gradient(90deg, ${palette.base}, ${palette.light})`, boxShadow: `0 0 10px ${accentAlpha(accent, 0.55)}` }} />
        </div>
        {/* Đoạn lặp A–B */}
        {duration > 0 && abLoop.a !== null && (
          <>
            {abLoop.b !== null && (
              <div aria-hidden className="pointer-events-none absolute h-1 rounded-full bg-amber-300/45"
                style={{ left: percentAt(abLoop.a), width: percentAt(abLoop.b - abLoop.a) }} />
            )}
            {([['A', abLoop.a], ['B', abLoop.b]] as const).map(([label, at]) => at !== null && (
              <div key={label} aria-hidden data-ab-marker={label} className="pointer-events-none absolute h-2.5 w-0.5 -translate-x-1/2 rounded-full bg-amber-300"
                style={{ left: percentAt(at) }}>
                <span className="absolute bottom-full left-1/2 -translate-x-1/2 text-[8px] font-bold leading-none text-amber-300">{label}</span>
              </div>
            ))}
          </>
        )}
        {hover && !disabled && duration > 0 && (
          <div aria-hidden data-seek-tip className="pointer-events-none absolute bottom-3 left-0 z-10" style={{ transform: `translateX(${hover.x}px)` }}>
            <span className="vt-seek-tip block -translate-x-1/2 rounded-md border border-white/10 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-white shadow-lg">
              {formatTime(scrubbing ? shown : hover.time)}
            </span>
          </div>
        )}
        <input {...inputProps} disabled={disabled} onPointerMove={onHover} onPointerLeave={() => setHover(null)}
          className="absolute inset-x-0 -inset-y-2 h-5 w-full opacity-0 cursor-pointer disabled:cursor-not-allowed" />
      </div>
      <span className="w-10">{formatTime(duration)}</span>
    </div>
  );
}

export const PlayerBar: React.FC<PlayerBarProps> = ({
  onToggleQueue,
  isQueueOpen,
  onOpenEqualizer,
  onOpenSleepTimer,
  onOpenVisualizer,
  onOpenRemote,
}) => {
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const volume = usePlayerStore((s) => s.volume);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const repeatMode = usePlayerStore((s) => s.repeatMode);
  const playbackRate = usePlayerStore((s) => s.playbackRate);
  const setPlaybackRate = usePlayerStore((s) => s.setPlaybackRate);
  const dominantColor = usePlayerStore((s) => s.dominantColor);
  const playbackError = usePlayerStore((s) => s.playbackError);
  const clearPlaybackError = usePlayerStore((s) => s.clearPlaybackError);
  const sleepTimerRemaining = usePlayerStore((s) => s.sleepTimerRemaining);
  const sleepAtTrackEnd = usePlayerStore((s) => s.sleepAtTrackEnd);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  const toggleRepeat = usePlayerStore((s) => s.toggleRepeat);
  const abLoop = usePlayerStore((s) => s.abLoop);
  const cycleAbLoop = usePlayerStore((s) => s.cycleAbLoop);
  const playNext = usePlayerStore((s) => s.playNext);
  const playPrevious = usePlayerStore((s) => s.playPrevious);
  const initAudioListeners = usePlayerStore((s) => s.initAudioListeners);
  const toggleMiniPlayer = usePlayerStore((s) => s.toggleMiniPlayer);

  const currentTrack = useQueueStore((s) => s.currentTrack);
  const isShuffled = useQueueStore((s) => s.isShuffled);
  const toggleShuffle = useQueueStore((s) => s.toggleShuffle);

  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const setRating = useLibraryStore((s) => s.setRating);
  // The queue holds copies of tracks, so read the favourite flag from the library (the source of truth).
  const currentTrackId = currentTrack?.id;
  const libraryTrack = useLibraryStore((s) => currentTrackId ? s.tracks.find((t) => t.id === currentTrackId) : undefined);
  const currentRating = libraryTrack?.rating ?? 0;
  const isCurrentFavorite = Boolean(libraryTrack?.isFavorite);
  const openAlbum = useLibraryStore((s) => s.openAlbum);
  const openArtist = useLibraryStore((s) => s.openArtist);
  const toggleLyricsView = useLyricsStore((s) => s.toggleLyricsView);
  const isLyricsOpen = useLyricsStore((s) => s.isLyricsOpen);
  const isFloatingLyricOpen = useFloatingLyricStore((s) =>
    window.electronAPI?.toggleDesktopLyricWindow ? s.isExternalWindowOpen : s.isOpen);
  const toggleFloatingLyric = useFloatingLyricStore((s) => s.toggleExternalWindow);

  const [isSpeedMenuOpen, setIsSpeedMenuOpen] = useState(false);
  const [isAudioSpecsOpen, setIsAudioSpecsOpen] = useState(false);
  const [isAudioOutputOpen, setIsAudioOutputOpen] = useState(false);
  const outputStatus = useAudioOutputStore((s) => s.status);
  const outputSnapshot = useAudioOutputStore((s) => s.snapshot);
  const nativeControls = outputStatus.mode === 'exclusive' || outputStatus.mode === 'opening';
  const output = activeAudioOutput(outputStatus, outputSnapshot);
  const outputLabel = outputStatus.mode === 'fallback' ? outputStatus.reason
    : output?.name || 'Thiết bị và đường tín hiệu';
  const trackCover = useTrackCoverUrl(currentTrack, 144);
  const accent = useMemo(() => accentPalette(dominantColor), [dominantColor]);

  useEffect(() => {
    initAudioListeners();
  }, [initAudioListeners]);

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number.parseFloat(e.target.value);
    setVolume(val);
  };

  const speedRef = useRef<HTMLDivElement>(null);
  const formatRate = (rate: number) => `${Number(rate.toFixed(2))}x`;

  // The speed slider closes on an outside click or Esc.
  useEffect(() => {
    if (!isSpeedMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!speedRef.current?.contains(e.target as Node)) setIsSpeedMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setIsSpeedMenuOpen(false); }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [isSpeedMenuOpen]);

  return (
    <footer className="playerbar-container h-24 px-6 bg-zinc-950/90 border-t border-white/5 backdrop-blur-2xl flex items-center justify-between z-30 select-none relative">
      {/* Dynamic Ambient Glow from Dominant Color */}
      <div aria-hidden className="absolute inset-0 overflow-hidden pointer-events-none">
        <div
          className="absolute inset-0 opacity-20 blur-3xl vt-color-follow"
          style={{
            ['--vt-c' as string]: dominantColor,
            background: 'radial-gradient(circle at 50% 100%, var(--vt-c), transparent 70%)',
          }}
        />
      </div>

      {/* Track Info (Left) */}
      <div className="playerbar-left flex items-center gap-4 relative z-10">
        {currentTrack ? (
          <>
            <button
              type="button"
              onClick={() => openNowPlaying()}
              data-bar-cover
              title="Mở màn hình Đang phát"
              data-preload="nowPlaying"
              aria-label="Mở màn hình Đang phát"
              className="relative group shrink-0 w-14 h-14 rounded-xl overflow-hidden bg-zinc-900 border border-white/10 shadow-md"
            >
              <CoverFade
                src={trackCover}
                pending={hasTrackCover(currentTrack)}
                alt={currentTrack.album}
                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                fallback={
                  <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-900 text-zinc-500">
                    <Music size={22} />
                  </div>
                }
              />
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p
                  onClick={() => setIsAudioSpecsOpen(true)}
                  className="font-semibold text-sm text-white truncate hover:underline cursor-pointer"
                  title="Bấm để xem thông số kỹ thuật âm thanh"
                >
                  {currentTrack.title}
                </p>
                {/* Audio Quality / Format Badge */}
                {(() => {
                  const quality = getAudioQualityInfo(currentTrack);
                  return (
                    <button
                      onClick={() => setIsAudioSpecsOpen(true)}
                      className={`playerbar-badge text-[9px] px-2 py-0.5 rounded-full font-extrabold uppercase tracking-wider border transition-all hover:scale-105 active:scale-95 shrink-0 ${quality.colorClass}`}
                      title={`${quality.label} • Bấm để xem chi tiết thông số âm thanh`}
                    >
                      {quality.badge}
                    </button>
                  );
                })()}
              </div>

              {currentTrack.source === 'local' || currentTrack.source === 'subsonic' ? (
                <p className="text-xs text-zinc-400 truncate mt-0.5">
                  <button
                    onClick={() => openArtist(currentTrack.artist)}
                    className="hover:underline hover:text-white"
                    title="Xem tất cả bài hát của nghệ sĩ"
                  >
                    {currentTrack.artist}
                  </button>
                  {currentTrack.album && (
                    <>
                      <span className="mx-1 text-zinc-600">•</span>
                      <button
                        onClick={() => openAlbum(currentTrack.album)}
                        className="hover:underline hover:text-white"
                        title="Mở album"
                      >
                        {currentTrack.album}
                      </button>
                    </>
                  )}
                </p>
              ) : (
                <p className="text-xs text-zinc-400 truncate mt-0.5">{currentTrack.artist}</p>
              )}

              {playbackError && (
                <div className="flex min-w-0 items-center gap-1 text-[10px] text-rose-300" role="alert">
                  <span className="truncate">{playbackError}</span>
                  <button
                    onClick={clearPlaybackError}
                    className="shrink-0 rounded p-0.5 text-rose-200 hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-300"
                    aria-label="Đóng thông báo lỗi phát nhạc"
                    title="Đóng thông báo"
                  >
                    <X size={12} />
                  </button>
                </div>
              )}

              {/* Technical Audio Specs Line (Format, Bitrate, kHz, Size) */}
              {!currentTrack.isLiveStream && (
                <div
                  onClick={() => setIsAudioSpecsOpen(true)}
                  className="playerbar-technical flex items-center gap-1.5 text-[10px] font-mono text-zinc-400 hover:text-white cursor-pointer transition-colors mt-0.5 group/specs truncate"
                  title="Thông số âm thanh: Định dạng, Bitrate, Tần số lấy mẫu, Dung lượng. Bấm để mở bảng chi tiết."
                >
                  <span className="truncate">{formatAudioSummary(currentTrack)}</span>
                  <Info
                    size={11}
                    className="shrink-0 opacity-0 group-hover/specs:opacity-100 transition-opacity text-rose-400"
                  />
                </div>
              )}
            </div>

            {currentTrack.source === 'local' && (
              <StarRating
                rating={currentRating}
                size={13}
                label={currentTrack.title}
                onChange={(value) => void setRating(currentTrack.id, value).catch(() => {})}
                className="playerbar-rating shrink-0"
              />
            )}
            {!currentTrack.isLiveStream && (
              <button
                onClick={(e) => {
                  if (!isCurrentFavorite) pop(e.currentTarget.firstElementChild);
                  void toggleFavorite(currentTrack.id).catch(() => {});
                }}
                className={`p-2 rounded-full transition-colors ${
                  isCurrentFavorite
                    ? 'text-rose-500 hover:text-rose-400'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
                aria-label={isCurrentFavorite ? 'Bỏ yêu thích' : 'Thêm vào yêu thích'}
                title={isCurrentFavorite ? 'Bỏ yêu thích' : 'Thêm vào yêu thích'}
              >
                <Heart
                  size={18}
                  className={isCurrentFavorite ? 'fill-current' : ''}
                />
              </button>
            )}
          </>
        ) : (
          <div className="flex items-center gap-3 text-zinc-500">
            <div className="w-14 h-14 rounded-xl bg-zinc-900/50 border border-white/5 flex items-center justify-center">
              <Music size={20} />
            </div>
            <div className="text-xs">
              <p className="font-medium text-zinc-400">Chưa phát bài nào</p>
              <p className="text-zinc-600">Chọn bài hát hoặc podcast để bắt đầu</p>
            </div>
          </div>
        )}
      </div>

      {/* Main Playback Controls (Center) */}
      <div className="playerbar-center flex flex-col items-center justify-center px-4 relative z-10">
        <div className="playerbar-transport flex items-center gap-4 mb-2">
          {/* Shuffle */}
          <button
            onClick={toggleShuffle}
            disabled={Boolean(currentTrack?.isLiveStream)}
            className={`p-1.5 rounded-full transition-colors ${
              isShuffled
                ? 'text-rose-400 hover:text-rose-300'
                : 'text-zinc-400 hover:text-zinc-200'
            } disabled:opacity-20`}
            title="Xáo trộn bài hát"
          >
            <Shuffle size={17} />
          </button>

          {/* Previous */}
          <button
            onClick={playPrevious}
            disabled={!currentTrack || Boolean(currentTrack?.isLiveStream)}
            className="p-1.5 rounded-full text-zinc-300 hover:text-white transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
            title="Bài trước đó"
          >
            <SkipBack size={20} />
          </button>

          {/* Play / Pause Button */}
          <button
            onClick={togglePlay}
            disabled={!currentTrack}
            className={`w-11 h-11 rounded-full text-white flex items-center justify-center shadow-lg ${isPlaying ? 'vt-playing-glow' : ''} hover:scale-105 active:scale-95 transition-all duration-150 disabled:opacity-40 disabled:cursor-not-allowed`}
            style={{
              background: `linear-gradient(135deg, ${accent.light}, ${accent.base} 45%, ${accent.shift})`,
              boxShadow: `0 6px 22px ${accentAlpha(dominantColor, 0.5)}`,
            }}
            title={isPlaying ? 'Tạm dừng' : 'Phát'}
          >
            {isPlaying ? (
              <Pause size={20} className="fill-current" />
            ) : (
              <Play size={20} className="fill-current ml-0.5" />
            )}
          </button>

          {/* Next */}
          <button
            onClick={() => playNext()}
            disabled={!currentTrack || Boolean(currentTrack?.isLiveStream)}
            className="p-1.5 rounded-full text-zinc-300 hover:text-white transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
            title="Bài tiếp theo"
          >
            <SkipForward size={20} />
          </button>

          {/* Repeat */}
          <button
            onClick={toggleRepeat}
            disabled={Boolean(currentTrack?.isLiveStream)}
            className={`p-1.5 rounded-full transition-colors ${
              repeatMode !== 'off'
                ? 'text-rose-400 hover:text-rose-300'
                : 'text-zinc-400 hover:text-zinc-200'
            } disabled:opacity-20`}
            title={`Lặp lại: ${repeatMode}`}
          >
            {repeatMode === 'one' ? <Repeat1 size={17} /> : <Repeat size={17} />}
          </button>

          {/* Lặp đoạn A–B */}
          {!currentTrack?.isLiveStream && currentTrack?.source !== 'radio' && (
            <button
              onClick={cycleAbLoop}
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tracking-wide transition-colors ${
                abLoop.a !== null ? 'text-rose-400 bg-rose-500/15 hover:text-rose-300' : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title={abLoop.a === null ? 'Lặp đoạn A–B: bấm để đặt điểm A'
                : abLoop.b === null ? 'Bấm để đặt điểm B và bắt đầu lặp' : 'Bấm để tắt lặp đoạn A–B'}
              aria-label="Lặp đoạn A–B"
              aria-pressed={abLoop.a !== null}
            >
              {abLoop.a === null ? 'A–B' : abLoop.b === null ? 'A–' : 'A–B ✕'}
            </button>
          )}

          {/* Visualizer bars */}
          <div className="playerbar-optional playerbar-viz ml-2 pl-2 border-l border-white/10 hidden sm:block">
            <AudioVisualizer barCount={10} className="h-4" />
          </div>
        </div>

        {/* Seekbar or Live Radio indicator */}
        {currentTrack?.isLiveStream ? (
          <div className="flex items-center gap-2 text-xs font-semibold text-rose-400">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping inline-block" />
            <span>ĐANG PHÁT TRỰC TUYẾN (LIVE AUDIO STREAM)</span>
          </div>
        ) : (
          <PlaybackTimeline disabled={!currentTrack} accent={dominantColor} />
        )}
      </div>

      {/* Auxiliary Controls (Right) */}
      <div className="playerbar-right flex items-center justify-end gap-2.5 relative z-10">
        {/* Playback Speed selector */}
        <div ref={speedRef} className="playerbar-optional relative">
          <button
            onClick={() => setIsSpeedMenuOpen(!isSpeedMenuOpen)}
            aria-haspopup="dialog"
            aria-expanded={isSpeedMenuOpen}
            disabled={nativeControls}
            className={`px-2 py-1 rounded-lg text-[11px] font-bold font-mono transition-all flex items-center gap-1 ${
              playbackRate !== 1.0
                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                : 'text-zinc-400 hover:text-white hover:bg-white/5'
            }`}
            title="Tốc độ phát lại"
          >
            <Gauge size={13} />
            <span>{nativeControls ? '1x' : formatRate(playbackRate)}</span>
          </button>

          {isSpeedMenuOpen && !nativeControls && (
            <div
              role="dialog"
              aria-label="Tốc độ phát lại"
              className="vt-speed-pop absolute bottom-11 right-0 z-50 w-60 rounded-2xl border border-white/10 bg-zinc-900/95 p-3.5 shadow-2xl backdrop-blur-xl"
            >
              <div className="mb-2.5 flex items-baseline justify-between">
                <span className="text-xs font-semibold text-zinc-300">Tốc độ phát</span>
                <span className="font-mono text-lg font-bold tabular-nums text-white">{formatRate(playbackRate)}</span>
              </div>
              <div className="group flex items-center gap-2">
                <span className="text-[10px] text-zinc-500" aria-hidden>Chậm</span>
                <input
                  type="range"
                  min={0.5}
                  max={2}
                  step={0.05}
                  value={playbackRate}
                  onChange={(e) => setPlaybackRate(Number.parseFloat(e.target.value))}
                  aria-label="Tốc độ phát"
                  aria-valuetext={formatRate(playbackRate)}
                  className="vt-speed-range min-w-0 flex-1"
                  style={{ ['--vt-fill' as string]: `${((playbackRate - 0.5) / 1.5) * 100}%` }}
                />
                <span className="text-[10px] text-zinc-500" aria-hidden>Nhanh</span>
              </div>
              <div className="mt-2 flex items-center justify-between text-[10px] font-mono text-zinc-500">
                <span>0.5x</span>
                <button
                  onClick={() => setPlaybackRate(1)}
                  disabled={playbackRate === 1}
                  className="rounded-md px-2 py-0.5 text-zinc-300 hover:bg-white/10 hover:text-white disabled:opacity-40"
                >
                  Đặt lại 1x
                </button>
                <span>2x</span>
              </div>
            </div>
          )}
        </div>

        {/* Equalizer Modal toggle */}
        <button
          onClick={onOpenEqualizer}
          data-preload="equalizer"
          disabled={nativeControls}
          className="playerbar-optional p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-white/5 transition-all"
          title="Bộ cân bằng âm thanh (Equalizer)"
        >
          <Sliders size={18} />
        </button>

        {/* Sleep Timer Modal toggle */}
        <button
          onClick={onOpenSleepTimer}
          data-preload="sleep"
          className={`playerbar-optional px-2.5 py-1.5 rounded-xl transition-all relative flex items-center gap-1 ${
            sleepTimerRemaining !== null || sleepAtTrackEnd
              ? 'text-indigo-400 bg-indigo-500/15 border border-indigo-500/30'
              : 'text-zinc-400 hover:text-white hover:bg-white/5'
          }`}
          title={sleepAtTrackEnd ? 'Sẽ dừng khi hết bài này' : 'Hẹn giờ tắt nhạc (Sleep Timer)'}
        >
          <Moon size={17} />
          {sleepAtTrackEnd && (
            <span className="text-[10px] font-bold text-indigo-300">Hết bài</span>
          )}
          {sleepTimerRemaining !== null && (
            <span className="text-[10px] font-mono font-bold text-indigo-300">
              {formatTime(sleepTimerRemaining)}
            </span>
          )}
          {sleepTimerRemaining !== null && (
            <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-indigo-500 rounded-full animate-ping" />
          )}
        </button>

        {/* Web Remote toggle */}
        {onOpenRemote && (
          <button
            onClick={onOpenRemote}
            data-preload="remote"
            className="playerbar-optional p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-white/5 transition-all"
            title="Điều khiển từ xa bằng điện thoại (Web Remote)"
          >
            <Smartphone size={18} />
          </button>
        )}

        {/* Ambient Visualizer toggle */}
        {onOpenVisualizer && (
          <button
            onClick={onOpenVisualizer}
            data-preload="visualizer"
            className="playerbar-optional p-2 rounded-xl text-zinc-400 hover:text-rose-400 hover:bg-white/5 transition-all"
            title="Chế độ Ambient & Sóng nhạc Visualizer"
          >
            <Disc size={18} />
          </button>
        )}
        <button
          onClick={() => toggleMiniPlayer(true)}
          className="playerbar-optional p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-white/5 transition-all"
          title="Thu nhỏ thành Mini Player (Phím N)"
          data-preload="mini"
        >
          <Minimize2 size={18} />
        </button>

        {/* Floating Desktop Lyric toggle */}
        <button
          onClick={() => toggleFloatingLyric()}
          className={`playerbar-optional p-2 rounded-xl transition-all ${
            isFloatingLyricOpen
              ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30 shadow-sm shadow-rose-500/20'
              : 'text-zinc-400 hover:text-white hover:bg-white/5'
          }`}
          title="VT Lyric Bar"
          aria-label="VT Lyric Bar"
        >
          <Sparkles size={18} />
        </button>

        {/* Synced Lyrics Fullscreen toggle */}
        <button
          onClick={() => toggleLyricsView()}
          disabled={!currentTrack || Boolean(currentTrack?.isLiveStream) || currentTrack.source === 'podcast'}
          className={`playerbar-optional p-2 rounded-xl transition-all ${
            isLyricsOpen
              ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
              : 'text-zinc-400 hover:text-white hover:bg-white/5'
          } ${!currentTrack ? 'opacity-40 cursor-not-allowed' : ''}`}
          title="Xem lời bài hát toàn màn hình (Phím L)"
          data-preload="lyrics"
        >
          <Mic2 size={18} />
        </button>

        <button
          onClick={() => setIsAudioOutputOpen(true)}
          className={`p-1.5 rounded-lg hover:bg-white/10 ${outputStatus.mode === 'exclusive' ? 'text-emerald-300' : outputStatus.mode === 'fallback' ? 'text-amber-300' : 'text-zinc-400'}`}
          aria-label="Thiết bị và đường tín hiệu"
          title={outputLabel}
        >
          <Cable size={18} />
        </button>

        {/* Queue Drawer toggle */}
        <button
          onClick={onToggleQueue}
          className={`p-2 rounded-xl transition-all ${
            isQueueOpen
              ? 'bg-white/10 text-white'
              : 'text-zinc-400 hover:text-white hover:bg-white/5'
          }`}
          title="Danh sách chờ"
          data-preload="queue"
        >
          <ListMusic size={18} />
        </button>

        {/* Volume Controls */}
        <div className={`flex items-center gap-2 group w-24 ${nativeControls ? 'opacity-50' : ''}`}
          title={nativeControls ? 'Điều chỉnh âm lượng trên DAC hoặc ampli' : 'Âm lượng'}>
          <button
            onClick={toggleMute}
            disabled={nativeControls}
            aria-label={isMuted ? 'Bật tiếng' : 'Tắt tiếng'}
            className="text-zinc-400 hover:text-white transition-colors"
          >
            {isMuted || volume === 0 ? (
              <VolumeX size={18} />
            ) : volume < 0.5 ? (
              <Volume1 size={18} />
            ) : (
              <Volume2 size={18} />
            )}
          </button>
          <div className="relative flex-1 group flex items-center">
            <div className="w-full h-1 bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-white rounded-full"
                style={{ width: `${isMuted ? 0 : volume * 100}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={isMuted ? 0 : volume}
              disabled={nativeControls}
              aria-label="Âm lượng"
              onChange={handleVolumeChange}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </div>
        </div>
      </div>

      {/* Audio Technical Specs Modal */}
      <LazyAudioSpecsModal
        track={currentTrack}
        isOpen={isAudioSpecsOpen}
        onClose={() => setIsAudioSpecsOpen(false)}
      />
      {isAudioOutputOpen && <AudioOutputModal onClose={() => setIsAudioOutputOpen(false)} />}
    </footer>
  );
};
