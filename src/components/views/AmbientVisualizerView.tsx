import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Maximize2,
  Minimize2,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Disc,
  Disc3,
  CassetteTape,
  ChevronLeft,
  ChevronRight,
  Radio,
  Sparkles,
  Waves,
  Zap,
  Activity,
  Wand2,
  Flame,
  Flower2,
  Wind,
} from 'lucide-react';
import { audioEngine } from '../../services/audioEngine';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { useLyricsStore } from '../../stores/useLyricsStore';
import { formatTime } from '../../utils/format';
import { useTrackCoverUrl } from '../../utils/trackMedia';
import { Analyzer, makePalette, type Anchor } from './ambient/core';
import { accentAlpha, accentPalette } from '../../utils/accent';
import { CinematicBackdrop } from '../ui/CinematicBackdrop';
import { createEffect, type VisualMode } from './ambient/effects';

interface AmbientVisualizerViewProps {
  isOpen: boolean;
  onClose: () => void;
}

const MODE_OPTIONS: Array<{ id: VisualMode | 'auto'; label: string; icon: React.ComponentType<{ size?: number }> }> = [
  { id: 'auto', label: 'Tự động', icon: Wand2 },
  { id: 'circular', label: 'Đĩa than 3D', icon: Disc3 },
  { id: 'cassette', label: 'Băng Cát-sét', icon: CassetteTape },
  { id: 'galaxy', label: 'Dải Ngân Hà', icon: Sparkles },
  { id: 'aurora', label: 'Cực quang', icon: Wind },
  { id: 'ocean', label: 'Sóng biển', icon: Waves },
  { id: 'sakura', label: 'Hoa anh đào', icon: Flower2 },
  { id: 'pulse', label: 'Xung nhịp', icon: Zap },
  { id: 'led', label: 'LED Rock', icon: Activity },
  { id: 'fire', label: 'Lửa Metal', icon: Flame },
  { id: 'bars', label: 'Sóng phổ quang', icon: Radio },
];

/** Keyboard key of a toolbar entry: "A" for auto, then 1-9 and 0 for the ten effects. */
const modeKey = (index: number) => (index === 0 ? 'A' : String(index % 10));

const normalizeGenre = (value: string) =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase();

/** Pick the effect that suits a track's genre (Vietnamese and English tags). */
export function modeForGenre(genre?: string): VisualMode {
  const g = normalizeGenre(genre || '');
  if (!g) return 'circular';
  const has = (...keys: string[]) => keys.some((k) => g.includes(k));
  if (has('metal', 'heavy', 'thrash', 'death', 'hard rock', 'djent', 'hardcore punk')) return 'fire';
  if (has('electro', 'edm', 'dance', 'house', 'techno', 'trance', 'dubstep', 'drum', 'hardstyle', 'hardcore', 'hip hop', 'hip-hop', 'rap', 'r&b', 'rnb', 'remix')) return 'pulse';
  if (has('rock', 'punk', 'grunge', 'hard', 'alternative', 'emo')) return 'led';
  if (has('lofi', 'lo-fi', 'chill', 'lounge', 'reggae', 'bossa', 'relax', 'tropical', 'new age', 'surf')) return 'ocean';
  if (has('classical', 'piano', 'acoustic', 'jazz', 'blues', 'soul', 'ambient', 'instrumental', 'soundtrack', 'ost', 'folk')) return 'aurora';
  if (has('ballad', 'tinh ca', 'j-pop', 'jpop', 'k-pop', 'kpop', 'c-pop', 'cpop', 'mandopop', 'anime', 'city pop', 'vocaloid')) return 'sakura';
  if (has('bolero', 'tru tinh', 'nhac vang', 'oldies', 'retro', 'country', 'cai luong', 'que huong', 'nhac xua', 'tien chien')) return 'cassette';
  if (has('pop', 'indie', 'nhac tre', 'disco', 'funk')) return 'galaxy';
  return 'circular';
}

const COVER_MODES: VisualMode[] = ['galaxy', 'aurora', 'pulse', 'led', 'bars', 'fire', 'sakura', 'ocean'];

export const AmbientVisualizerView: React.FC<AmbientVisualizerViewProps> = ({ isOpen, onClose }) => {
  const currentTrack = useQueueStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const currentTime = usePlayerStore((s) => isOpen ? s.currentTime : 0);
  const coverUrl = useTrackCoverUrl(isOpen ? currentTrack : null, 500);
  const backdropUrl = useTrackCoverUrl(isOpen ? currentTrack : null, 96);
  const duration = usePlayerStore((s) => s.duration);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playNext = usePlayerStore((s) => s.playNext);
  const playPrevious = usePlayerStore((s) => s.playPrevious);
  const seek = usePlayerStore((s) => s.seek);
  const volume = usePlayerStore((s) => s.volume);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const isMuted = usePlayerStore((s) => s.isMuted);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  const dominantColor = usePlayerStore((s) => s.dominantColor);
  const accent = accentPalette(dominantColor);

  const lyricsData = useLyricsStore((s) => s.lyricsData);
  const activeLineIndex = useLyricsStore((s) => s.activeLineIndex);
  const isTranslationEnabled = useLyricsStore((s) => s.isTranslationEnabled);

  const [selectedMode, setSelectedMode] = useState<VisualMode | 'auto'>('auto');
  const mode: VisualMode = selectedMode === 'auto' ? modeForGenre(currentTrack?.genre) : selectedMode;
  const [showControls, setShowControls] = useState(true);
  /** Bumped by a keyboard switch to flash the effect name, as the toolbar may be hidden then. */
  const [announce, setAnnounce] = useState(0);

  const stepMode = (delta: number) => {
    setSelectedMode((current) => {
      const i = MODE_OPTIONS.findIndex((option) => option.id === current);
      return MODE_OPTIONS[(i + delta + MODE_OPTIONS.length) % MODE_OPTIONS.length].id;
    });
  };
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [coverError, setCoverError] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const vinylRef = useRef<HTMLDivElement | null>(null);
  const coverRef = useRef<HTMLDivElement | null>(null);
  const glowRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const colorRef = useRef(dominantColor);
  const playingRef = useRef(isPlaying);
  colorRef.current = dominantColor;
  playingRef.current = isPlaying;
  const idleTimeoutRef = useRef<number | null>(null);

  // Reset cover error whenever the track changes
  useEffect(() => {
    setCoverError(false);
  }, [currentTrack?.id]);

  // Auto-hide controls when mouse is still
  const handleMouseMove = () => {
    setShowControls(true);
    if (idleTimeoutRef.current) clearTimeout(idleTimeoutRef.current);
    idleTimeoutRef.current = window.setTimeout(() => {
      setShowControls(false);
    }, 3500);
  };

  const toggleFullscreenMode = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  // Visualizer shortcuts. Capture phase, so they win over the app's own 1-7 (switch page) while this covers it.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('textarea, input:not([type="range"]), select, [contenteditable="true"]')) return;
      const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1];
      let handled = true;
      if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
        stepMode(e.code === 'BracketLeft' ? -1 : 1);
        setAnnounce((n) => n + 1);
      } else if (digit !== undefined) {
        setSelectedMode(MODE_OPTIONS[digit === '0' ? 10 : Number(digit)].id);
        setAnnounce((n) => n + 1);
      } else if (e.code === 'KeyA') {
        setSelectedMode('auto');
        setAnnounce((n) => n + 1);
      } else if (e.code === 'KeyF') {
        toggleFullscreenMode();
      } else {
        handled = false;
      }
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen]);

  useEffect(() => {
    if (!announce) return;
    const timer = window.setTimeout(() => setAnnounce(0), 1400);
    return () => clearTimeout(timer);
  }, [announce]);

  // Real-time canvas visualizer: 60 fps loop, spectrum analysis shared by every effect.
  useEffect(() => {
    if (!isOpen) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const effect = createEffect(mode);
    const analyzer = new Analyzer();
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let palKey = colorRef.current;
    let pal = makePalette(palKey);
    let raf = 0;
    let last = performance.now();
    let clock = 0;
    let lastDraw = 0;
    let lastBeat = -1;
    const cine = rootRef.current?.querySelector<HTMLElement>('.vt-cine');

    const anchorFor = (): Anchor | null => {
      const el = mode === 'circular' ? vinylRef.current : COVER_MODES.includes(mode) ? coverRef.current : null;
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, r: el.offsetWidth / 2 };
    };

    const tick = (now: number) => {
      raf = 0;
      if (document.hidden) return;
      const playing = playingRef.current;
      // Paused: keep gentle idle motion at 30 fps instead of burning a full frame rate.
      if (!playing && !motion.matches && now - lastDraw < 32) {
        raf = requestAnimationFrame(tick);
        return;
      }
      lastDraw = now;
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      clock += dt;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const { data, sampleRate } = audioEngine.getHdSpectrum();
      analyzer.update(data, dt, now, sampleRate);
      if (colorRef.current !== palKey) {
        palKey = colorRef.current;
        pal = makePalette(palKey);
      }

      if (effect.trail > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.globalAlpha = 1 - Math.pow(1 - effect.trail, dt * 60);
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      } else {
        ctx.clearRect(0, 0, w, h);
      }

      ctx.save();
      effect.draw(ctx, { w, h, dt, t: clock, a: analyzer, pal, anchor: anchorFor(), playing });
      ctx.restore();

      // The backdrop glow and the cover breathe with the beat.
      // Only the backdrop reads --vt-beat; 0.05 steps keep style recalculation to when it visibly changes.
      // Light / Off keep the backdrop still, so there is nothing to drive.
      const full = (document.documentElement.dataset.fx ?? 'full') === 'full';
      const beat = full ? Math.round((playing ? Math.min(1, analyzer.kick * 0.8 + analyzer.level * 0.4) : 0) * 20) / 20 : 0;
      if (beat !== lastBeat) {
        lastBeat = beat;
        cine?.style.setProperty('--vt-beat', String(beat));
      }
      if (glowRef.current) glowRef.current.style.opacity = String(0.2 + analyzer.kick * 0.3 + analyzer.level * 0.25);
      if (coverRef.current && COVER_MODES.includes(mode)) {
        coverRef.current.style.transform = `scale(${1 + analyzer.kick * 0.05 + analyzer.bass * 0.02})`;
      }

      if (!motion.matches) raf = requestAnimationFrame(tick);
    };

    const start = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (document.hidden) return;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    };
    const onResize = () => { if (motion.matches) start(); };
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', start);
    motion.addEventListener('change', start);
    start();

    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (coverRef.current) coverRef.current.style.transform = '';
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', start);
      motion.removeEventListener('change', start);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [isOpen, mode]);

  if (!isOpen) return null;

  const accentGlow = dominantColor || 'rgba(244,63,94,0.5)';
  const currentLine =
    lyricsData?.parsedLines && activeLineIndex >= 0
      ? lyricsData.parsedLines[activeLineIndex]
      : null;

  return (
    <div
      ref={rootRef}
      onMouseMove={handleMouseMove}
      role="dialog" aria-modal="true" aria-label="Trình hiển thị sóng nhạc" tabIndex={-1}
      className="fixed inset-0 z-[200] bg-zinc-950 text-white select-none overflow-hidden flex flex-col justify-between animate-in fade-in duration-500"
    >
      <CinematicBackdrop coverUrl={backdropUrl} color={dominantColor} playing={isPlaying} letterbox reactive />

      {/* Dynamic Ambient Glow Backdrop (opacity follows the beat) */}
      <div
        ref={glowRef}
        className="absolute inset-0 pointer-events-none blur-3xl scale-125"
        style={{
          opacity: 0.3,
          background: `radial-gradient(circle at 50% 45%, ${dominantColor || '#e11d48'}, transparent 70%)`,
        }}
      />

      {/* Real-time Web Audio Canvas */}
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none z-0" />

      {/* Vignette keeps the focus on the centre */}
      <div className="absolute inset-0 pointer-events-none z-[1] bg-[radial-gradient(ellipse_at_center,transparent_52%,rgba(0,0,0,0.7)_100%)]" />

      {announce > 0 && (
        <div role="status" className="vt-speed-pop pointer-events-none absolute left-1/2 top-24 z-30 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/15 bg-black/70 px-4 py-2 text-sm font-semibold text-white shadow-2xl" style={{ transformOrigin: 'top center' }}>
          {selectedMode === 'auto' ? 'Tự động · ' : ''}{MODE_OPTIONS.find((option) => option.id === mode)?.label}
        </div>
      )}

      {/* Top Floating Control Bar */}
      <div
        className={`w-full flex items-center justify-between gap-3 p-6 z-20 transition-opacity duration-300 ${
          showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex shrink-0 items-center gap-2">
          <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
          <span className="hidden whitespace-nowrap font-extrabold text-xs tracking-widest uppercase text-white/80 lg:inline">
            VT AMBIENT VISUALIZER
          </span>
        </div>

        {/* Mode Selector: icons only, the chosen one also shows its name, so everything fits without scrolling. */}
        <div
          role="toolbar"
          aria-label="Chọn hiệu ứng"
          className="flex min-w-0 flex-wrap items-center justify-center gap-0.5 rounded-2xl border border-white/10 bg-black/40 p-1 backdrop-blur-md"
        >
          <button onClick={() => stepMode(-1)} className="rounded-xl p-2 text-zinc-400 hover:bg-white/10 hover:text-white" title="Hiệu ứng trước (phím [)" aria-label="Hiệu ứng trước">
            <ChevronLeft size={15} />
          </button>
          {MODE_OPTIONS.map(({ id, label, icon: Icon }, i) => {
            const active = selectedMode === id;
            const hint = `${label} (phím ${modeKey(i)})`;
            return (
              <button
                key={id}
                onClick={() => setSelectedMode(id)}
                aria-pressed={active}
                aria-label={label}
                title={id === 'auto' ? `Tự chọn hiệu ứng theo thể loại bài hát (phím A)` : hint}
                className={`flex shrink-0 items-center rounded-xl p-2 text-xs font-semibold transition-colors ${
                  active ? 'gap-1.5 px-3 text-white' : 'text-zinc-400 hover:bg-white/10 hover:text-white'
                }`}
                style={active ? { background: `linear-gradient(135deg, ${accent.base}, ${accent.shift})`, boxShadow: `0 4px 14px ${accentAlpha(dominantColor, 0.45)}`, textShadow: '0 1px 2px rgba(0,0,0,0.55)' } : undefined}
              >
                <Icon size={15} />
                {active && <span className="whitespace-nowrap">{label}</span>}
              </button>
            );
          })}
          <button onClick={() => stepMode(1)} className="rounded-xl p-2 text-zinc-400 hover:bg-white/10 hover:text-white" title="Hiệu ứng tiếp theo (phím ])" aria-label="Hiệu ứng tiếp theo">
            <ChevronRight size={15} />
          </button>
        </div>

        {/* Fullscreen & Close Actions */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            onClick={toggleFullscreenMode}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/15 text-white transition-colors"
            title={isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình (phím F)'}
          >
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>

          <button
            onClick={onClose}
            className="p-2 rounded-xl bg-white/10 hover:bg-rose-500 text-white transition-colors"
            title="Đóng chế độ Visualizer"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Centerpiece: Spinning Vinyl or Cassette */}
      <div className="flex-1 flex flex-col items-center justify-center z-10 p-4">
        {mode === 'circular' && (
          <div className="relative flex items-center justify-center">
            {/* Vinyl Record */}
            <div
              ref={vinylRef}
              className={`w-64 h-64 sm:w-80 sm:h-80 rounded-full bg-zinc-950 border-4 border-zinc-800 shadow-[0_0_60px_rgba(0,0,0,0.95)] flex items-center justify-center overflow-hidden transition-transform ${
                isPlaying ? 'animate-[spin_18s_linear_infinite]' : ''
              }`}
            >
              {/* Grooves texture */}
              <div className="absolute inset-4 rounded-full border border-white/5 pointer-events-none" />
              <div className="absolute inset-8 rounded-full border border-white/5 pointer-events-none" />
              <div className="absolute inset-12 rounded-full border border-white/5 pointer-events-none" />
              <div className="absolute inset-16 rounded-full border border-white/5 pointer-events-none" />

              {/* Center Artwork / Vintage LP Label */}
              <div className="w-32 h-32 sm:w-40 sm:h-40 rounded-full overflow-hidden border-4 border-zinc-950 relative shadow-inner bg-gradient-to-tr from-zinc-900 to-zinc-800 flex items-center justify-center">
                {coverUrl && !coverError ? (
                  <img
                    src={coverUrl}
                    alt=""
                    onError={() => setCoverError(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-tr from-rose-950/80 via-zinc-900 to-indigo-950/80 flex flex-col items-center justify-center text-center p-2 text-zinc-400 select-none">
                    <Disc size={28} className="text-rose-400/80 mb-1" />
                    <span className="text-[10px] font-bold text-zinc-300 truncate max-w-[85%]">
                      {currentTrack?.title || 'VT Music'}
                    </span>
                    <span className="text-[8px] text-zinc-500 uppercase tracking-widest mt-0.5">
                      Vinyl LP
                    </span>
                  </div>
                )}
                {/* Spindle hole */}
                <div className="absolute inset-0 m-auto w-5 h-5 rounded-full bg-zinc-950 border-2 border-zinc-800 shadow-inner" />
              </div>
            </div>
          </div>
        )}

        {/* Vintage Cassette Tape Mode */}
        {mode === 'cassette' && (
          <div className="relative flex items-center justify-center animate-in zoom-in-95 duration-300">
            {/* Retro Cassette Body */}
            <div className="w-[320px] h-[200px] sm:w-[420px] sm:h-[260px] rounded-2xl bg-zinc-900 border-4 border-zinc-800 shadow-[0_0_60px_rgba(0,0,0,0.9)] p-4 flex flex-col justify-between relative overflow-hidden">
              {/* Screws at 4 corners */}
              <span className="absolute top-2 left-2 text-[10px] text-zinc-600 font-mono">+</span>
              <span className="absolute top-2 right-2 text-[10px] text-zinc-600 font-mono">+</span>
              <span className="absolute bottom-2 left-2 text-[10px] text-zinc-600 font-mono">+</span>
              <span className="absolute bottom-2 right-2 text-[10px] text-zinc-600 font-mono">+</span>

              {/* Cassette Top Header Label Sticker */}
              <div className="h-16 sm:h-20 rounded-xl bg-zinc-100 p-2.5 flex flex-col justify-between text-zinc-950 shadow-inner relative overflow-hidden border border-zinc-300">
                <div className="absolute top-0 inset-x-0 h-1.5 bg-gradient-to-r from-red-500 via-amber-500 to-indigo-600" />
                <div className="flex items-center justify-between text-[9px] font-mono font-bold tracking-wider text-zinc-700">
                  <span className="bg-zinc-900 text-white px-1.5 py-0.2 rounded">SIDE A</span>
                  <span className="uppercase">{currentTrack?.format || 'TYPE I'} NORMAL BIAS</span>
                  <span>90 MIN</span>
                </div>
                <div className="truncate">
                  <p className="font-extrabold text-xs sm:text-sm text-zinc-950 truncate font-mono">
                    {currentTrack?.title || 'Mixtape 2026'}
                  </p>
                  <p className="text-[10px] text-zinc-600 truncate font-mono">
                    {currentTrack?.artist || 'VT Vintage Cassette'}
                  </p>
                </div>
              </div>

              {/* Tape Window with Dual Rotating Reels */}
              <div className="my-auto h-20 sm:h-24 rounded-xl bg-zinc-950/80 border-2 border-zinc-700/60 p-2 flex items-center justify-around relative overflow-hidden backdrop-blur-sm">
                <div className="absolute inset-x-12 top-1/2 -translate-y-1/2 flex justify-between text-[8px] font-mono text-zinc-600 pointer-events-none">
                  <span>100</span>
                  <span>50</span>
                  <span>0</span>
                </div>

                {/* Left Reel */}
                <div className="relative flex items-center justify-center">
                  <div
                    className="rounded-full bg-amber-950 border border-amber-900 transition-all duration-300"
                    style={{
                      width: `${Math.max(44, 76 - (duration > 0 ? (currentTime / duration) * 30 : 0))}px`,
                      height: `${Math.max(44, 76 - (duration > 0 ? (currentTime / duration) * 30 : 0))}px`,
                    }}
                  />
                  <div
                    className={`absolute w-11 h-11 rounded-full border-2 border-white bg-white/95 flex items-center justify-center shadow ${
                      isPlaying ? 'animate-[spin_4s_linear_infinite]' : ''
                    }`}
                  >
                    <div className="w-5 h-5 rounded-full bg-zinc-950 border border-zinc-700 flex items-center justify-center">
                      <div className="w-1.5 h-1.5 rounded-full bg-white" />
                    </div>
                    <div className="absolute w-full h-1 bg-zinc-900" />
                    <div className="absolute w-1 h-full bg-zinc-900" />
                  </div>
                </div>

                {/* Center Tape Head Window */}
                <div className="w-12 h-10 rounded border border-zinc-800 bg-zinc-900 flex flex-col items-center justify-center text-[7px] font-mono text-zinc-500">
                  <span className="text-rose-400 font-bold">STEREO</span>
                  <span>HEAD</span>
                </div>

                {/* Right Reel */}
                <div className="relative flex items-center justify-center">
                  <div
                    className="rounded-full bg-amber-950 border border-amber-900 transition-all duration-300"
                    style={{
                      width: `${Math.max(44, 46 + (duration > 0 ? (currentTime / duration) * 30 : 0))}px`,
                      height: `${Math.max(44, 46 + (duration > 0 ? (currentTime / duration) * 30 : 0))}px`,
                    }}
                  />
                  <div
                    className={`absolute w-11 h-11 rounded-full border-2 border-white bg-white/95 flex items-center justify-center shadow ${
                      isPlaying ? 'animate-[spin_4s_linear_infinite]' : ''
                    }`}
                  >
                    <div className="w-5 h-5 rounded-full bg-zinc-950 border border-zinc-700 flex items-center justify-center">
                      <div className="w-1.5 h-1.5 rounded-full bg-white" />
                    </div>
                    <div className="absolute w-full h-1 bg-zinc-900" />
                    <div className="absolute w-1 h-full bg-zinc-900" />
                  </div>
                </div>
              </div>

              {/* Bottom Guide */}
              <div className="mx-auto w-3/4 h-5 rounded-t-lg bg-zinc-800/80 border-t border-x border-zinc-700 flex items-center justify-around px-4">
                <div className="w-2.5 h-2.5 rounded-full bg-zinc-950 border border-zinc-700" />
                <div className="w-8 h-1 rounded bg-zinc-900" />
                <div className="w-2.5 h-2.5 rounded-full bg-zinc-950 border border-zinc-700" />
              </div>
            </div>
          </div>
        )}

        {/* Round cover artwork for the particle / wave / pulse / LED / bar effects */}
        {COVER_MODES.includes(mode) && (
          <div className="relative flex items-center justify-center animate-in zoom-in-95 duration-500">
            <div
              ref={coverRef}
              className="w-48 h-48 sm:w-56 sm:h-56 rounded-full overflow-hidden border-4 border-white/20 relative will-change-transform"
              style={{ boxShadow: `0 0 60px ${mode === 'galaxy' ? 'rgba(168,85,247,0.5)' : accentGlow}` }}
            >
              {coverUrl && !coverError ? (
                <img
                  src={coverUrl}
                  alt=""
                  onError={() => setCoverError(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full bg-gradient-to-tr from-purple-950 via-zinc-900 to-indigo-950 flex flex-col items-center justify-center text-center p-3 text-zinc-400">
                  <Sparkles size={36} className="text-purple-400 mb-2" />
                  <span className="text-xs font-bold text-white truncate max-w-[90%]">
                    {currentTrack?.title || 'VT Music'}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Song Info & Live Lyrics Line - Positioned comfortably below spectrum rays */}
        <div className="mt-14 sm:mt-16 text-center max-w-2xl px-4 z-10 space-y-2">
          <h2 className="text-xl sm:text-3xl font-extrabold text-white drop-shadow-lg tracking-tight truncate">
            {currentTrack?.title || 'Chưa phát bài nào'}
          </h2>
          <p className="text-sm sm:text-base font-semibold text-zinc-300 drop-shadow truncate">
            {currentTrack?.artist || 'VT Music Player Pro'}
            {currentTrack?.album ? ` • ${currentTrack.album}` : ''}
          </p>

          {/* Currently synced lyric line */}
          {currentLine && (
            <div className="pt-2 animate-in fade-in">
              <p className="text-base sm:text-xl font-bold text-amber-300 drop-shadow-[0_0_12px_rgba(251,191,36,0.6)]">
                {currentLine.text}
              </p>
              {isTranslationEnabled && currentLine.translation && (
                <p className="text-xs sm:text-sm italic text-emerald-300/90 mt-1">
                  {currentLine.translation}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Floating Playback Controls (Auto-hiding) */}
      <div
        className={`w-full max-w-xl mx-auto px-6 py-4 mb-6 rounded-3xl bg-zinc-950/80 border border-white/10 backdrop-blur-2xl shadow-2xl z-20 transition-all duration-300 ${
          showControls ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-6 pointer-events-none'
        }`}
      >
        {/* Progress seek bar */}
        <div className="flex items-center gap-3 text-xs font-mono text-zinc-400 mb-3">
          <span className="w-9 text-right">{formatTime(currentTime)}</span>
          <div className="relative flex-1 group flex items-center">
            <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full rounded-full"
                style={{ width: `${duration > 0 ? (currentTime / duration) * 100 : 0}%`, background: `linear-gradient(90deg, ${accent.base}, ${accent.light})`, boxShadow: `0 0 10px ${accentAlpha(dominantColor, 0.6)}` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.1}
              value={currentTime}
              onChange={(e) => seek(Number.parseFloat(e.target.value))}
              disabled={!currentTrack}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </div>
          <span className="w-9">{formatTime(duration)}</span>
        </div>

        {/* Control Buttons */}
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4">
          <div className="flex items-center gap-2 justify-self-start">
            <button
              onClick={toggleMute}
              className="p-2 text-zinc-400 hover:text-white transition-colors"
            >
              {isMuted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={isMuted ? 0 : volume}
              onChange={(e) => setVolume(Number.parseFloat(e.target.value))}
              className="w-24 h-1 cursor-pointer bg-white/10 rounded-full"
              style={{ accentColor: accent.base }}
            />
          </div>

          <div className="flex items-center gap-4">
            <button
              onClick={playPrevious}
              disabled={!currentTrack}
              className="p-2 text-zinc-300 hover:text-white transition-colors disabled:opacity-30"
            >
              <SkipBack size={20} />
            </button>

            <button
              onClick={togglePlay}
              disabled={!currentTrack}
              className="w-12 h-12 rounded-full text-white flex items-center justify-center hover:scale-105 active:scale-95 transition-all"
              style={{ background: `linear-gradient(135deg, ${accent.light}, ${accent.base} 45%, ${accent.shift})`, boxShadow: `0 8px 24px ${accentAlpha(dominantColor, 0.5)}` }}
            >
              {isPlaying ? (
                <Pause size={20} className="fill-current" />
              ) : (
                <Play size={20} className="fill-current ml-0.5" />
              )}
            </button>

            <button
              onClick={() => playNext()}
              disabled={!currentTrack}
              className="p-2 text-zinc-300 hover:text-white transition-colors disabled:opacity-30"
            >
              <SkipForward size={20} />
            </button>
          </div>

          <span className="justify-self-end rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-mono font-semibold tracking-wide text-zinc-300">
            {currentTrack?.format || 'AUDIO'}
          </span>
        </div>
      </div>
    </div>
  );
};
