import React, { useState, useEffect } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Maximize2,
  Volume2,
  VolumeX,
  Volume1,
  Music,
  Pin,
  Sparkles,
  Minus,
} from 'lucide-react';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useAudioOutputStore } from '../../stores/useAudioOutputStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { useFloatingLyricStore } from '../../stores/useFloatingLyricStore';
import { formatTime, getAudioQualityInfo } from '../../utils/format';
import { useTrackCoverUrl } from '../../utils/trackMedia';
import { accentAlpha, accentPalette } from '../../utils/accent';

interface MiniPlayerViewProps {
  onOpenEqualizer?: () => void;
}

/** Time, progress bar and length: the only part of the mini player that follows the playback position. */
function MiniProgress({ disabled }: { disabled: boolean }) {
  const dominant = usePlayerStore((s) => s.dominantColor);
  const palette = accentPalette(dominant);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const seek = usePlayerStore((s) => s.seek);
  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  return (
    <>
      <span className="text-[9px] font-mono text-zinc-400 shrink-0 w-6 text-right">
        {formatTime(currentTime)}
      </span>

      {/* Progress Slider */}
      <div className="relative flex-1 group flex items-center">
        <div className="w-full h-1 bg-white/10 rounded-full overflow-hidden">
          <div
            className="h-full w-full origin-left rounded-full transition-transform duration-300 ease-linear"
            style={{ transform: `scaleX(${progress})`, background: `linear-gradient(90deg, ${palette.base}, ${palette.light})` }}
          />
        </div>
        <input
          type="range"
          min={0}
          max={duration || 100}
          step={0.1}
          value={currentTime}
          onChange={(e) => seek(Number.parseFloat(e.target.value))}
          disabled={disabled}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
        />
      </div>

      <span className="text-[9px] font-mono text-zinc-400 shrink-0 w-6">
        {formatTime(duration)}
      </span>
    </>
  );
}

export const MiniPlayerView: React.FC<MiniPlayerViewProps> = () => {
  const toggleMiniPlayer = usePlayerStore((s) => s.toggleMiniPlayer);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playNext = usePlayerStore((s) => s.playNext);
  const playPrevious = usePlayerStore((s) => s.playPrevious);
  const volume = usePlayerStore((s) => s.volume);
  const outputMode = useAudioOutputStore((s) => s.status.mode);
  const nativeControls = outputMode === 'exclusive' || outputMode === 'opening';
  const setVolume = usePlayerStore((s) => s.setVolume);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  const dominantColor = usePlayerStore((s) => s.dominantColor);
  const accent = accentPalette(dominantColor);

  const currentTrack = useQueueStore((s) => s.currentTrack);
  const coverUrl = useTrackCoverUrl(currentTrack, 144);

  const isFloatingLyricOpen = useFloatingLyricStore((s) =>
    window.electronAPI?.toggleDesktopLyricWindow ? s.isExternalWindowOpen : s.isOpen);
  const toggleFloatingLyric = useFloatingLyricStore((s) => s.toggleExternalWindow);

  const [isPinned, setIsPinned] = useState(true);

  // Sync pin status on mount
  useEffect(() => {
    if (window.electronAPI?.isAlwaysOnTop) {
      window.electronAPI.isAlwaysOnTop().then((pinned) => {
        setIsPinned(Boolean(pinned));
      });
    }
  }, []);

  const handleTogglePin = async () => {
    const next = !isPinned;
    setIsPinned(next);
    if (window.electronAPI?.setAlwaysOnTop) {
      const active = await window.electronAPI.setAlwaysOnTop(next);
      setIsPinned(Boolean(active));
    }
  };

  const handleMinimize = () => {
    if (window.electronAPI?.minimizeWindow) {
      window.electronAPI.minimizeWindow();
    }
  };

  const hasTrack = Boolean(currentTrack);

  /** Double-clicking the card (not a control) returns to the full window. */
  const handleDoubleClick = (event: React.MouseEvent) => {
    if ((event.target as Element).closest('button, input, a')) return;
    toggleMiniPlayer(false);
  };

  return (
    <div
      onDoubleClick={handleDoubleClick}
      className="w-full h-full flex flex-col justify-between bg-zinc-950/95 backdrop-blur-xl text-white select-none relative overflow-hidden p-2.5 border border-white/10 shadow-2xl"
      style={{
        // @ts-expect-error custom app region
        WebkitAppRegion: 'drag',
      }}
    >
      {/* Dynamic Background Glow */}
      <div
        className="absolute inset-0 pointer-events-none opacity-20 blur-xl transition-all duration-700"
        style={{
          background: `radial-gradient(circle at 50% 50%, ${dominantColor || '#e11d48'}, transparent 80%)`,
        }}
      />

      {/* Row 1: Track Info + Play Controls + Action Buttons */}
      <div className="flex items-center justify-between gap-2 z-10 min-w-0">
        {/* Left: Album Cover & Title/Artist */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div
            className="relative shrink-0 h-10 w-[54px]"
            style={{
              // @ts-expect-error custom app region
              WebkitAppRegion: 'no-drag',
            }}
          >
            {/* Record behind the cover: it slides out and spins while playing */}
            <div
              aria-hidden="true"
              className={`absolute top-0 left-3 h-10 w-10 rounded-full shadow-md transition-transform duration-500 ${
                isPlaying ? 'translate-x-1.5' : ''
              }`}
              style={{
                background:
                  'radial-gradient(circle closest-side, transparent 52%, #0c0c0e 53% 68%, rgba(255,255,255,0.08) 69%, #0c0c0e 70.5% 84%, rgba(255,255,255,0.08) 85%, #0c0c0e 86.5% 96%, #2b2b31 98%, #050506 100%)',
              }}
            >
              <div className={`absolute inset-[24%] rounded-full overflow-hidden bg-zinc-700 ${isPlaying ? 'vt-mini-record-spin' : ''}`}>
                {coverUrl && <img src={coverUrl} alt="" className="h-full w-full object-cover" draggable={false} />}
              </div>
              <div className="absolute inset-[46%] rounded-full bg-zinc-950" />
            </div>
            <div className="relative h-10 w-10 rounded-lg overflow-hidden bg-zinc-900 border border-white/10 shadow-md">
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt={currentTrack?.album || ''}
                  draggable={false}
                  className={`w-full h-full object-cover transition-[filter] duration-500 ${
                    hasTrack && !isPlaying ? 'saturate-50 brightness-90' : ''
                  }`}
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-zinc-800 text-zinc-500">
                  <Music size={14} />
                </div>
              )}
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h4 className="font-bold text-xs text-white truncate leading-tight">
                {currentTrack?.title || 'VT Music Pro'}
              </h4>
              {currentTrack && (
                <span
                  className={`text-[7px] font-black uppercase px-1 py-0.2 rounded border shrink-0 ${
                    getAudioQualityInfo(currentTrack).colorClass
                  }`}
                >
                  {getAudioQualityInfo(currentTrack).badge}
                </span>
              )}
            </div>
            <p className="flex items-center gap-1.5 text-[10px] text-zinc-400 leading-tight mt-0.5 min-w-0">
              <span className="truncate">{currentTrack?.artist || 'Chế độ Mini Player'}</span>
              {isPlaying && (
                <span aria-hidden="true" className="flex h-2.5 shrink-0 items-end gap-px text-rose-400">
                  {[0, 0.3, 0.6].map((delay) => (
                    <i key={delay} className="vt-mini-bar block h-full w-0.5 rounded-full bg-current" style={{ animationDelay: `${delay}s` }} />
                  ))}
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Center: Playback Controls */}
        <div
          className="flex items-center gap-1 shrink-0"
          style={{
            // @ts-expect-error custom app region
            WebkitAppRegion: 'no-drag',
          }}
        >
          <button
            onClick={playPrevious}
            disabled={!currentTrack}
            className="p-1 text-zinc-400 hover:text-white transition-colors disabled:opacity-30"
            title="Bài trước"
          >
            <SkipBack size={13} />
          </button>

          <button
            onClick={togglePlay}
            disabled={!currentTrack}
            className="w-7 h-7 rounded-full text-white flex items-center justify-center hover:scale-105 active:scale-95 transition-all disabled:opacity-40"
            style={{ background: `linear-gradient(135deg, ${accent.light}, ${accent.base} 45%, ${accent.shift})`, boxShadow: `0 4px 12px ${accentAlpha(dominantColor, 0.45)}` }}
            title={isPlaying ? 'Tạm dừng' : 'Phát'}
          >
            {isPlaying ? (
              <Pause size={12} className="fill-current" />
            ) : (
              <Play size={12} className="fill-current ml-0.5" />
            )}
          </button>

          <button
            onClick={() => playNext()}
            disabled={!currentTrack}
            className="p-1 text-zinc-400 hover:text-white transition-colors disabled:opacity-30"
            title="Bài tiếp theo"
          >
            <SkipForward size={13} />
          </button>
        </div>

        {/* Right: Pin Top + Floating Lyric + Window Controls */}
        <div
          className="flex items-center gap-1 shrink-0 pl-1 border-l border-white/5"
          style={{
            // @ts-expect-error custom app region
            WebkitAppRegion: 'no-drag',
          }}
        >
          {/* Always on top Pin button */}
          <button
            onClick={handleTogglePin}
            className={`px-1.5 py-1 rounded-md text-[10px] font-semibold flex items-center gap-1 transition-all ${
              isPinned
                ? 'bg-rose-500 text-white shadow-sm shadow-rose-500/30'
                : 'bg-white/5 text-zinc-400 hover:text-white hover:bg-white/10'
            }`}
            title={isPinned ? 'Đang Ghim Top (Click để bỏ ghim)' : 'Ghim trên cùng (Always on top)'}
          >
            <Pin size={11} className={isPinned ? 'fill-current' : ''} />
            <span className="hidden sm:inline">{isPinned ? 'Ghim' : 'Ghim'}</span>
          </button>

          {/* Floating Lyric Bar toggle */}
          <button
            onClick={() => toggleFloatingLyric()}
            className={`p-1 rounded-md transition-colors ${
              isFloatingLyricOpen
                ? 'text-rose-400 bg-rose-500/15'
                : 'text-zinc-400 hover:text-white hover:bg-white/10'
            }`}
            title="Lời bài hát nổi (Floating Lyric)"
          >
            <Sparkles size={12} />
          </button>

          {/* Minimize Window */}
          <button
            onClick={handleMinimize}
            className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
            title="Thu nhỏ xuống Taskbar"
          >
            <Minus size={12} />
          </button>

          {/* Restore / Maximize to Full Player */}
          <button
            onClick={() => toggleMiniPlayer(false)}
            className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
            title="Mở rộng giao diện đầy đủ"
          >
            <Maximize2 size={12} />
          </button>
        </div>
      </div>

      {/* Row 2: Progress Bar + Time + Volume Slider */}
      <div
        className="flex items-center gap-2 z-10 shrink-0 mt-1"
        style={{
          // @ts-expect-error custom app region
          WebkitAppRegion: 'no-drag',
        }}
      >
        <MiniProgress disabled={!currentTrack} />

        {/* Mini Volume Control */}
        <div className="flex items-center gap-1 pl-1 border-l border-white/5 shrink-0">
          <button
            onClick={toggleMute}
            disabled={nativeControls}
            className="p-0.5 text-zinc-400 hover:text-white transition-colors"
            title={isMuted ? 'Bật tiếng' : 'Tắt tiếng'}
          >
            {isMuted || volume === 0 ? (
              <VolumeX size={11} />
            ) : volume < 0.5 ? (
              <Volume1 size={11} />
            ) : (
              <Volume2 size={11} />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={isMuted ? 0 : volume}
            disabled={nativeControls}
            onChange={(e) => setVolume(Number.parseFloat(e.target.value))}
            className="w-12 h-1 accent-rose-500 cursor-pointer bg-white/10 rounded-full"
            title={nativeControls ? 'Âm lượng điều chỉnh trên DAC hoặc ampli' : `Âm lượng: ${Math.round(volume * 100)}%`}
          />
        </div>
      </div>
    </div>
  );
};
