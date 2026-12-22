import { CinematicBackdrop } from '../ui/CinematicBackdrop';
import { accentAlpha, accentPalette } from '../../utils/accent';
import React, { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ChevronDown, Disc3, Image as ImageIcon, ListMusic, Maximize2, MicVocal, Music, Pause, Play, Repeat, Repeat1,
  Shuffle, SkipBack, SkipForward,
} from 'lucide-react';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { useLyricsStore } from '../../stores/useLyricsStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useNowPlayingStore } from '../../stores/useNowPlayingStore';
import { closeNowPlaying, isCoverTransitionRunning } from '../../utils/coverTransition';
import { hasTrackCover, useTrackCoverUrl } from '../../utils/trackMedia';
import {
  formatTime, getAudioQualityInfo, formatSampleRate, formatBitDepth, formatBitrate, formatChannels, formatFileSize,
} from '../../utils/format';
import { lineProgress, lineSeekTime } from '../../services/lyrics/parsers';
import { CoverFade } from '../ui/CoverFade';
import { KaraokeText } from '../ui/KaraokeText';
import { TrackCover } from '../ui/TrackCover';
import { WaveProgress } from '../ui/WaveProgress';
import { audioEngine } from '../../services/audioEngine';
import { trackDisplayArtist, trackDisplayTitle } from '../../utils/trackText';
import type { Track } from '../../types';
import {
  ARM, LABEL_RADIUS, PIVOT, RECORD, REST_ANGLE, angleAroundPivot, armAngle, fractionAtAngle,
  END_ANGLE, START_ANGLE, withAlpha,
} from '../../utils/turntable';
import { scrollIntoContainer } from '../../utils/scrollIntoContainer';

const UP_NEXT_LIMIT = 50;

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Platter speed in degrees per second (a slow, readable spin rather than a true 33⅓ rpm). */
const SPIN_SPEED = 110;

/** A pie slice of the record between two screen angles, for the fixed light reflections. */
function wedge(fromDeg: number, toDeg: number, radius = RECORD.r): string {
  const at = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    return `${(RECORD.x + radius * Math.cos(rad)).toFixed(2)} ${(RECORD.y + radius * Math.sin(rad)).toFixed(2)}`;
  };
  return `M${RECORD.x} ${RECORD.y} L${at(fromDeg)} A${radius} ${radius} 0 0 1 ${at(toDeg)} Z`;
}

/**
 * The record: a platter that spins up and coasts down, light reflections that stay put while the
 * grooves turn under them, a halo and neon rim that breathe with the bass, and a tonearm you can
 * drag to seek.
 */
// Only the tonearm follows the playback position, so it subscribes on its own and the record
// itself (grooves, gradients, filters) renders only when the track, colour or state changes.
const Turntable = memo(function Turntable({ coverUrl, color, playing, hasTrack, duration, onSeek }: {
  coverUrl: string;
  color: string;
  playing: boolean;
  hasTrack: boolean;
  duration: number;
  onSeek: (seconds: number) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const disc = useRef<SVGGElement>(null);
  const motion = useRef({ angle: 0, speed: 0, bass: 0 });
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const [dragFraction, setDragFraction] = useState<number | null>(null);
  const clipId = useId().replace(/:/g, '');

  // One animation loop drives the spin (with inertia) and the bass level; it stops itself once
  // the record has coasted to a halt, and restarts when playback does.
  useEffect(() => {
    const reduce = prefersReducedMotion();
    const m = motion.current;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const on = playingRef.current;
      const target = on && !reduce ? SPIN_SPEED : 0;
      m.speed += (target - m.speed) * Math.min(1, dt * (target > m.speed ? 2.2 : 1.1));
      if (target === 0 && m.speed < 1) m.speed = 0;
      m.angle = (m.angle + m.speed * dt) % 360;
      disc.current?.setAttribute('transform', `rotate(${m.angle.toFixed(2)} ${RECORD.x} ${RECORD.y})`);

      let level = 0;
      if (on && !reduce) {
        const bins = audioEngine.getFrequencyData();
        const low = bins.length ? (bins[0] + bins[1] + bins[2]) / 3 : 0;
        level = Math.min(1, Math.max(0, (low - 110) / 120));
      }
      m.bass += (level - m.bass) * (level > m.bass ? 0.45 : 0.07);
      stage.current?.style.setProperty('--bass', m.bass.toFixed(3));

      if (!on && m.speed === 0 && m.bass < 0.005) return;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const fractionFromPointer = (event: React.PointerEvent) => {
    const el = svg.current;
    const matrix = el?.getScreenCTM();
    if (!el || !matrix) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const a = Math.min(END_ANGLE, Math.max(START_ANGLE, angleAroundPivot(point.x, point.y)));
    return fractionAtAngle(a);
  };

  const grooves = useMemo(() => {
    const radii: number[] = [];
    for (let r = LABEL_RADIUS + 2.5; r < RECORD.r - 1; r += 1.35) radii.push(r);
    return radii;
  }, []);
  const strobe = useMemo(() => Array.from({ length: 96 }, (_, i) => (i / 96) * Math.PI * 2), []);
  const platterR = RECORD.r + 2.6;

  return (
    <div ref={stage} className="relative w-full aspect-square select-none" style={{ ['--bass' as string]: 0 }}>
      {/* Halo behind the record, in the cover's colour, swelling with the bass */}
      <div aria-hidden className="absolute rounded-full pointer-events-none"
        style={{
          left: `${RECORD.x - RECORD.r - 8}%`, top: `${RECORD.y - RECORD.r - 8}%`,
          width: `${(RECORD.r + 8) * 2}%`, height: `${(RECORD.r + 8) * 2}%`,
          background: `radial-gradient(circle, ${withAlpha(color, 0.6)} 35%, ${withAlpha(color, 0.22)} 55%, transparent 70%)`,
          filter: 'blur(22px)',
          opacity: playing ? 'calc(0.45 + var(--bass) * 0.55)' : 0.25,
          transform: 'scale(calc(0.96 + var(--bass) * 0.16))',
          transition: 'opacity 600ms ease',
        }} />

      <svg ref={svg} viewBox="0 0 100 100" className="relative w-full h-full overflow-visible" role="img" aria-label="Mâm đĩa than">
        <defs>
          <clipPath id={`label-${clipId}`}>
            <circle cx={RECORD.x} cy={RECORD.y} r={LABEL_RADIUS} />
          </clipPath>
          <radialGradient id={`vinyl-${clipId}`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#1c1c20" />
            <stop offset="100%" stopColor="#09090b" />
          </radialGradient>
          <radialGradient id={`platter-${clipId}`} cx="50%" cy="45%" r="55%">
            <stop offset="80%" stopColor="#3f3f46" />
            <stop offset="100%" stopColor="#18181b" />
          </radialGradient>
          {/* Reflections fade in past the label and fade out toward the rim */}
          <radialGradient id={`shine-${clipId}`} gradientUnits="userSpaceOnUse" cx={RECORD.x} cy={RECORD.y} r={RECORD.r}>
            <stop offset={LABEL_RADIUS / RECORD.r} stopColor="white" stopOpacity="0" />
            <stop offset={(LABEL_RADIUS + 3) / RECORD.r} stopColor="white" stopOpacity="0.16" />
            <stop offset="0.8" stopColor="white" stopOpacity="0.07" />
            <stop offset="1" stopColor="white" stopOpacity="0.02" />
          </radialGradient>
          <radialGradient id={`tint-${clipId}`} gradientUnits="userSpaceOnUse" cx={RECORD.x} cy={RECORD.y} r={RECORD.r}>
            <stop offset={LABEL_RADIUS / RECORD.r} stopColor={color} stopOpacity="0" />
            <stop offset="0.6" stopColor={color} stopOpacity="0.22" />
            <stop offset="1" stopColor={color} stopOpacity="0.05" />
          </radialGradient>
          <radialGradient id={`gloss-${clipId}`} cx="35%" cy="30%" r="60%">
            <stop offset="0%" stopColor="white" stopOpacity="0.28" />
            <stop offset="100%" stopColor="white" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`metal-${clipId}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#e4e4e7" />
            <stop offset="100%" stopColor="#71717a" />
          </linearGradient>
          <filter id={`glow-${clipId}`} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="0.9" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>

        {/* Plinth shadow and platter */}
        <circle cx={RECORD.x} cy={RECORD.y + 1.6} r={platterR + 0.4} fill="black" opacity="0.5" />
        <circle cx={RECORD.x} cy={RECORD.y} r={platterR} fill={`url(#platter-${clipId})`} stroke="rgba(255,255,255,0.14)" strokeWidth="0.3" />

        {/* Everything that turns: strobe dots on the platter rim, the vinyl and its label */}
        <g ref={disc}>
          {strobe.map((a) => (
            <circle key={a} cx={RECORD.x + (RECORD.r + 1.35) * Math.cos(a)} cy={RECORD.y + (RECORD.r + 1.35) * Math.sin(a)}
              r="0.3" fill="white" opacity="0.4" />
          ))}
          <circle cx={RECORD.x} cy={RECORD.y} r={RECORD.r} fill={`url(#vinyl-${clipId})`} />
          {grooves.map((r, i) => (
            <circle key={r} cx={RECORD.x} cy={RECORD.y} r={r} fill="none"
              stroke="white" strokeOpacity={i % 6 === 5 ? 0.02 : 0.05} strokeWidth="0.25" />
          ))}
          {/* Gaps between songs on the side */}
          {[25, 31.5, 37].map((r) => (
            <circle key={r} cx={RECORD.x} cy={RECORD.y} r={r} fill="none" stroke="black" strokeOpacity="0.7" strokeWidth="0.55" />
          ))}
          {coverUrl ? (
            <image key={coverUrl} className="vt-cover-in" href={coverUrl} x={RECORD.x - LABEL_RADIUS} y={RECORD.y - LABEL_RADIUS}
              width={LABEL_RADIUS * 2} height={LABEL_RADIUS * 2} preserveAspectRatio="xMidYMid slice"
              clipPath={`url(#label-${clipId})`} />
          ) : (
            <circle cx={RECORD.x} cy={RECORD.y} r={LABEL_RADIUS} fill={color} opacity="0.85" />
          )}
          <circle cx={RECORD.x} cy={RECORD.y} r={LABEL_RADIUS} fill="none" stroke="rgba(0,0,0,0.55)" strokeWidth="0.6" />
          {/* A mark on the label so the spin is visible even on plain art */}
          <rect x={RECORD.x - 0.35} y={RECORD.y - LABEL_RADIUS + 1.5} width="0.7" height="3" rx="0.35" fill="white" opacity="0.45" />
        </g>

        {/* Fixed light: two white reflections opposite each other and a band of the cover's colour */}
        <g pointerEvents="none" style={{ mixBlendMode: 'screen' }}>
          <path d={wedge(-62, -38)} fill={`url(#shine-${clipId})`} />
          <path d={wedge(118, 142)} fill={`url(#shine-${clipId})`} />
          <path d={wedge(-30, -8)} fill={`url(#tint-${clipId})`} />
          <path d={wedge(150, 172)} fill={`url(#tint-${clipId})`} />
        </g>
        <circle cx={RECORD.x} cy={RECORD.y} r={LABEL_RADIUS} fill={`url(#gloss-${clipId})`} pointerEvents="none" />

        {/* Neon rim that brightens on the beat */}
        <circle cx={RECORD.x} cy={RECORD.y} r={RECORD.r - 0.2} fill="none" stroke={color} strokeWidth="0.7"
          filter={`url(#glow-${clipId})`} pointerEvents="none"
          style={{ opacity: playing ? 'calc(0.25 + var(--bass) * 0.75)' : 0.15, transition: 'opacity 400ms ease' }} />
        <circle cx={RECORD.x} cy={RECORD.y} r="1.1" fill="#d4d4d8" stroke="#3f3f46" strokeWidth="0.3" />

        {/* Tonearm: base, counterweight, tube, headshell; drawn along +x, then turned about the pivot. */}
        <circle cx={PIVOT.x} cy={PIVOT.y} r="6.2" fill="#27272a" stroke="rgba(255,255,255,0.12)" strokeWidth="0.4" />
        <Tonearm duration={duration} hasTrack={hasTrack} playing={playing} glowId={`glow-${clipId}`}
          dragFraction={dragFraction} onDrag={setDragFraction} onSeek={onSeek} fractionFromPointer={fractionFromPointer} />
        <circle cx={PIVOT.x} cy={PIVOT.y} r="2.4" fill={`url(#metal-${clipId})`} />
      </svg>
      {dragFraction !== null && (
        <div className="absolute top-2 right-2 px-2 py-1 rounded-lg bg-black/70 text-xs font-mono text-white">
          {formatTime(dragFraction * duration)} / {formatTime(duration)}
        </div>
      )}
    </div>
  );
});

/** The tonearm: shows the playback position and can be dragged (or moved with the arrow keys) to seek. */
function Tonearm({ duration, hasTrack, playing, glowId, dragFraction, onDrag: setDragFraction, onSeek, fractionFromPointer }: {
  duration: number;
  hasTrack: boolean;
  playing: boolean;
  glowId: string;
  dragFraction: number | null;
  onDrag: (fraction: number | null) => void;
  onSeek: (seconds: number) => void;
  fractionFromPointer: (event: React.PointerEvent) => number | null;
}) {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const fraction = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const canSeek = hasTrack && duration > 0;
  const shown = dragFraction ?? fraction;
  const angle = !hasTrack ? REST_ANGLE : armAngle(shown);
  return (
        <g
          role="slider"
          tabIndex={canSeek ? 0 : -1}
          aria-label="Cần đọc: kéo để tua"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(shown * duration)}
          aria-valuetext={`${formatTime(shown * duration)} / ${formatTime(duration)}`}
          aria-disabled={!canSeek}
          className={`outline-none ${canSeek ? 'cursor-grab active:cursor-grabbing' : ''}`}
          style={{
            transform: `translate(${PIVOT.x}px, ${PIVOT.y}px) rotate(${angle}deg)`,
            transformBox: 'view-box',
            transformOrigin: '0 0',
            transition: dragFraction === null && !prefersReducedMotion() ? 'transform 700ms cubic-bezier(.2,.8,.2,1)' : 'none',
          }}
          onPointerDown={(e) => {
            if (!canSeek) return;
            (e.currentTarget as Element).setPointerCapture(e.pointerId);
            setDragFraction(fractionFromPointer(e));
          }}
          onPointerMove={(e) => {
            if (dragFraction === null) return;
            const f = fractionFromPointer(e);
            if (f !== null) setDragFraction(f);
          }}
          onPointerUp={() => {
            if (dragFraction !== null) onSeek(dragFraction * duration);
            setDragFraction(null);
          }}
          onPointerCancel={() => setDragFraction(null)}
          onKeyDown={(e) => {
            if (!canSeek) return;
            const step = e.shiftKey ? 15 : 5;
            if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); onSeek(Math.min(duration, fraction * duration + step)); }
            if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); onSeek(Math.max(0, fraction * duration - step)); }
          }}
        >
          {/* Wide invisible grip so the thin arm is easy to catch */}
          <rect x="-4" y="-4" width={ARM + 8} height="8" fill="transparent" />
          <rect x="-10" y="-2.2" width="6" height="4.4" rx="1" fill="#3f3f46" stroke="rgba(255,255,255,0.15)" strokeWidth="0.3" />
          {/* Solid strokes: a gradient on a zero-height line has an empty bounding box and draws nothing. */}
          <line x1="0" y1="0.35" x2={ARM - 6} y2="0.35" stroke="#3f3f46" strokeWidth="1.7" strokeLinecap="round" />
          <line x1="0" y1="0" x2={ARM - 6} y2="0" stroke="#d4d4d8" strokeWidth="1.3" strokeLinecap="round" />
          <line x1="2" y1="-0.3" x2={ARM - 8} y2="-0.3" stroke="white" strokeOpacity="0.6" strokeWidth="0.3" strokeLinecap="round" />
          <rect x={ARM - 7} y="-1.6" width="8.5" height="3.2" rx="0.8" fill="#52525b" stroke="rgba(255,255,255,0.2)" strokeWidth="0.3"
            transform={`rotate(18 ${ARM - 2} 0)`} />
          {playing && hasTrack && (
            <circle cx={ARM} cy="0.6" r="1.7" fill="#fb7185" opacity="0.8" filter={`url(#${glowId})`} className="vt-stylus-led" />
          )}
          <circle cx={ARM} cy="0.6" r="0.55" fill={playing && hasTrack ? '#fff1f2' : '#fda4af'} />
        </g>
  );
}

/**
 * Overflow-hidden boxes can still be scrolled by focus or scrollIntoView, which shifts the
 * whole Now Playing layout (header cut off, empty band at the bottom). Snap them back.
 */
function keepUnscrolled(event: React.UIEvent<HTMLElement>) {
  const box = event.currentTarget;
  if (event.target !== box || box.scrollTop === 0 || getComputedStyle(box).overflowY !== 'hidden') return;
  box.scrollTop = 0;
}

const LyricsPanel: React.FC = () => {
  const lyricsData = useLyricsStore((s) => s.lyricsData);
  const isLoading = useLyricsStore((s) => s.isLoading);
  const activeLineIndex = useLyricsStore((s) => s.activeLineIndex);
  const lyricOffset = useLyricsStore((s) => s.lyricOffset);
  const isTranslationEnabled = useLyricsStore((s) => s.isTranslationEnabled);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const seek = usePlayerStore((s) => s.seek);
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    scrollIntoContainer(activeRef.current, { block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [activeLineIndex]);

  if (isLoading) return <p className="text-sm text-zinc-400 m-auto">Đang tìm lời bài hát…</p>;
  const lines = lyricsData?.parsedLines ?? [];
  if (!lines.length) {
    return lyricsData?.plainLyrics ? (
      <div className="whitespace-pre-line text-lg leading-relaxed text-zinc-300">{lyricsData.plainLyrics}</div>
    ) : (
      <p className="text-sm text-zinc-500 m-auto">Chưa có lời cho bài này.</p>
    );
  }
  const time = currentTime + lyricOffset;
  return (
    <div className="space-y-5 py-[30vh]">
      {lines.map((line, i) => {
        const active = i === activeLineIndex;
        return (
          <button
            key={`${line.time}-${i}`}
            ref={active ? activeRef : undefined}
            onClick={() => seek(lineSeekTime(line.time, lyricOffset))}
            className={`block w-full text-left transition-all duration-300 ${active ? '' : 'opacity-45 hover:opacity-80'}`}
          >
            <KaraokeText
              text={line.text}
              progress={active ? lineProgress(line, time) : i < activeLineIndex ? 100 : 0}
              isActive={active}
              words={line.words}
              time={time}
              className={active ? 'text-2xl xl:text-3xl font-black leading-snug' : 'text-xl xl:text-2xl font-bold leading-snug'}
              activeColorClass="text-white"
              inactiveColorClass={active ? 'text-white/35' : 'text-white/70'}
            />
            {isTranslationEnabled && line.translation && <span className="mt-1 block text-sm italic text-zinc-400">{line.translation}</span>}
          </button>
        );
      })}
    </div>
  );
};

/** The progress wave is the only part of the controls that changes with the playback position. */
function NowPlayingProgress(props: { duration: number; playing: boolean; disabled: boolean; accent: string; onSeek: (seconds: number) => void }) {
  const currentTime = usePlayerStore((s) => s.currentTime);
  return <WaveProgress current={currentTime} {...props} />;
}

const QueuePanel = memo(function QueuePanel() {
  const queue = useQueueStore((s) => s.queue);
  const currentIndex = useQueueStore((s) => s.currentIndex);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const upNext = queue.slice(currentIndex + 1, currentIndex + 1 + UP_NEXT_LIMIT);

  const playAt = (index: number, track: Track) => {
    useQueueStore.getState().setCurrentIndex(index);
    void playTrack(track);
  };

  if (!upNext.length) return <p className="text-sm text-zinc-500 m-auto">Không còn bài nào trong hàng đợi.</p>;
  return (
    <div className="space-y-1">
      <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-2">
        Tiếp theo · {queue.length - currentIndex - 1} bài
      </div>
      {upNext.map((track, i) => {
        const index = currentIndex + 1 + i;
        const title = trackDisplayTitle(track);
        const artist = trackDisplayArtist(track);
        return (
          <button
            key={track.queueEntryId ?? `${track.id}-${index}`}
            onClick={() => playAt(index, track)}
            title={`${title} · ${artist}`}
            className="w-full flex items-center gap-3 p-2 rounded-xl hover:bg-white/10 text-left"
          >
            <span className="w-6 text-right text-xs font-mono text-zinc-500">{i + 1}</span>
            <div className="size-10 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
              <TrackCover track={track} size={40} className="size-full object-cover"
                fallback={<span className="grid size-full place-items-center text-zinc-500"><Music size={16} /></span>} />
            </div>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-zinc-50">{title}</span>
              <span className="block truncate text-xs text-zinc-300/80">{artist}</span>
            </span>
            <span className="text-xs font-mono text-zinc-500">{formatTime(track.duration || 0)}</span>
          </button>
        );
      })}
    </div>
  );
});

/** Technical details of the file, as [label, value] lines; unknown values are left out. */
function trackSpecLines(track?: Track | null): Array<[string, string]> {
  if (!track || track.isLiveStream) return [];
  const known = (value: string) => (value === '--' || value === 'Chưa xác định' ? '' : value);
  const join = (...parts: string[]) => parts.filter(Boolean).join(' · ');
  const lines: Array<[string, string]> = [
    ['Định dạng', join(track.format ?? '', known(formatSampleRate(track.sampleRate)))],
    ['Độ sâu bit và tốc độ bit', join(known(formatBitDepth(track.bitsPerSample)), known(formatBitrate(track.bitrate)))],
    ['Kênh và dung lượng', join(known(formatChannels(track.channels)), known(formatFileSize(track.size)))],
  ];
  return lines.filter(([, value]) => value);
}

export const NowPlayingView: React.FC = () => {
  const close = closeNowPlaying;
  // The browser animates the page change when the cover flies in from the player bar.
  const [entrance] = useState(() => (isCoverTransitionRunning() ? '' : 'animate-in fade-in duration-300'));
  const tab = useNowPlayingStore((s) => s.tab);
  const setTab = useNowPlayingStore((s) => s.setTab);
  const coverStyle = useNowPlayingStore((s) => s.coverStyle);
  const toggleCoverStyle = useNowPlayingStore((s) => s.toggleCoverStyle);

  const track = useQueueStore((s) => s.currentTrack);
  const isShuffled = useQueueStore((s) => s.isShuffled);
  const toggleShuffle = useQueueStore((s) => s.toggleShuffle);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const duration = usePlayerStore((s) => s.duration);
  const dominantColor = usePlayerStore((s) => s.dominantColor);
  const repeatMode = usePlayerStore((s) => s.repeatMode);
  const { togglePlay, playNext, playPrevious, seek, toggleRepeat } = usePlayerStore.getState();
  const openAlbum = useLibraryStore((s) => s.openAlbum);
  const openArtist = useLibraryStore((s) => s.openArtist);
  const backdropUrl = useTrackCoverUrl(track, 96);
  // The thumbnail (usually in memory already) stands in until the full image is read.
  const coverUrl = useTrackCoverUrl(track, 600) || backdropUrl;
  const accent = useMemo(() => accentPalette(dominantColor), [dominantColor]);
  const quality = useMemo(() => getAudioQualityInfo(track), [track]);
  const specLines = useMemo(() => trackSpecLines(track), [track]);
  const tabsId = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close]);

  const goTo = (fn: () => void) => { useNowPlayingStore.getState().close(); fn(); };
  const RepeatIcon = repeatMode === 'one' ? Repeat1 : Repeat;
  const iconButton = 'p-2.5 rounded-full text-zinc-300 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-40';

  return (
    <div role="dialog" aria-modal="true" aria-label="Đang phát" onScroll={keepUnscrolled} className={`fixed inset-0 z-50 flex flex-col overflow-hidden bg-zinc-950 text-white select-none ${entrance}`}>
      {/* Backdrop: Ken Burns cover, drifting colour orbs, light fan, grain */}
      <CinematicBackdrop coverUrl={backdropUrl} color={dominantColor} playing={isPlaying} />

      {/* Header */}
      <header className="relative z-10 flex items-center justify-between gap-3 px-6 pt-4">
        <div role="tablist" aria-label="Nội dung bên phải" className="flex gap-1 p-1 rounded-full bg-black/30 border border-white/10">
          {([['lyrics', 'Lời bài hát', MicVocal], ['queue', 'Hàng đợi', ListMusic]] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              role="tab"
              id={`${tabsId}-${id}`}
              aria-selected={tab === id}
              aria-controls={`${tabsId}-panel`}
              onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                tab === id ? 'bg-white text-zinc-950' : 'text-zinc-300 hover:text-white'
              }`}
            >
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>
        <button onClick={close} className="p-2 rounded-full hover:bg-white/10 text-zinc-200" aria-label="Thu nhỏ (Esc)" title="Thu nhỏ (Esc)">
          <ChevronDown size={22} />
        </button>
        <div className="flex items-center gap-1">
          <button onClick={toggleCoverStyle} className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs text-zinc-300 hover:text-white hover:bg-white/10"
            title={coverStyle === 'vinyl' ? 'Hiện ảnh bìa vuông' : 'Hiện đĩa than'}>
            {coverStyle === 'vinyl' ? <ImageIcon size={14} /> : <Disc3 size={14} />}
            {coverStyle === 'vinyl' ? 'Ảnh bìa' : 'Đĩa than'}
          </button>
          <button onClick={() => goTo(() => useLyricsStore.getState().toggleLyricsView(true))}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs text-zinc-300 hover:text-white hover:bg-white/10" title="Lời bài hát toàn màn hình">
            <Maximize2 size={14} /> Karaoke
          </button>
        </div>
      </header>

      <div onScroll={keepUnscrolled} className="relative z-10 flex-1 min-h-0 overflow-y-auto lg:overflow-hidden grid grid-cols-1 lg:grid-cols-[minmax(320px,520px)_1fr] gap-8 xl:gap-16 px-6 lg:px-12 pb-6 pt-4">
        {/* Left: record + controls */}
        <section className="flex flex-col justify-center min-h-0 gap-4 max-w-[520px] w-full mx-auto">
          <div data-now-playing-cover className="vt-cover-float w-full max-w-[min(460px,46vh)] mx-auto" data-paused={isPlaying ? 'false' : 'true'}>
            {coverStyle === 'vinyl' ? (
              <Turntable coverUrl={coverUrl} color={dominantColor} playing={isPlaying} hasTrack={Boolean(track)}
                duration={duration} onSeek={seek} />
            ) : (
              <div className="relative aspect-square rounded-3xl overflow-hidden shadow-2xl shadow-black/60 bg-zinc-900 grid place-items-center border border-white/10">
                <CoverFade src={coverUrl} pending={hasTrackCover(track)} alt={track?.album ?? ''} className="w-full h-full object-cover"
                  fallback={<Music size={64} className="text-zinc-600" />} />
              </div>
            )}
          </div>

          <div className="flex items-end gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                {track ? (isPlaying ? 'Đang phát' : 'Tạm dừng') : 'Chưa phát bài nào'}
              </span>
            </div>
            <h2 className="text-2xl xl:text-3xl font-black tracking-tight truncate" title={track ? trackDisplayTitle(track) : undefined}>
              {track ? trackDisplayTitle(track) : 'Chọn một bài để bắt đầu'}
            </h2>
            {track && (
              <p className="text-sm text-zinc-300 truncate">
                <button className="hover:underline" onClick={() => goTo(() => openArtist(track.artist))}>{trackDisplayArtist(track)}</button>
                {track.album && <>
                  <span className="text-zinc-500"> · </span>
                  <button className="hover:underline text-zinc-400" onClick={() => goTo(() => openAlbum(track.album))}>{track.album}</button>
                </>}
              </p>
            )}
          </div>
          {track && (
            <div className="shrink-0 flex flex-col items-end gap-1.5">
              <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${quality.colorClass}`}>{quality.badge}</span>
              {specLines.length > 0 && (
                <dl className="hidden sm:block text-right font-mono text-[11px] leading-relaxed text-zinc-400" aria-label="Thông tin tệp nhạc">
                  {specLines.map(([label, value]) => (
                    <div key={label}>
                      <dt className="sr-only">{label}</dt>
                      <dd className="whitespace-nowrap" title={label}>{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          )}
          </div>

          <NowPlayingProgress duration={duration} playing={isPlaying} disabled={!track} accent={dominantColor} onSeek={seek} />

          <div className="flex items-center justify-between">
            <button onClick={toggleShuffle} className={`${iconButton} ${isShuffled ? 'text-rose-300' : ''}`}
              aria-pressed={isShuffled} title="Phát ngẫu nhiên"><Shuffle size={18} /></button>
            <button onClick={() => void playPrevious()} className={iconButton} disabled={!track} title="Bài trước"><SkipBack size={22} className="fill-current" /></button>
            <button onClick={() => void togglePlay()} disabled={!track}
              className={`w-16 h-16 rounded-full text-white grid place-items-center hover:scale-105 active:scale-95 transition-transform disabled:opacity-40 ${isPlaying ? 'vt-playing-glow' : ''}`}
              style={{ background: `linear-gradient(135deg, ${accent.light}, ${accent.base} 45%, ${accent.shift})`, boxShadow: `0 10px 34px ${accentAlpha(dominantColor, 0.55)}` }}
              aria-label={isPlaying ? 'Tạm dừng' : 'Phát'}>
              {isPlaying ? <Pause size={26} className="fill-current" /> : <Play size={26} className="fill-current ml-1" />}
            </button>
            <button onClick={() => void playNext()} className={iconButton} disabled={!track} title="Bài tiếp"><SkipForward size={22} className="fill-current" /></button>
            <button onClick={toggleRepeat} className={`${iconButton} ${repeatMode !== 'off' ? 'text-rose-300' : ''}`}
              title={repeatMode === 'one' ? 'Lặp 1 bài' : repeatMode === 'all' ? 'Lặp tất cả' : 'Không lặp'}><RepeatIcon size={18} /></button>
          </div>

        </section>

        {/* Right: lyrics or queue */}
        {/* The fade mask sits on a wrapper, not on the scroller: Chromium can leave rows of a
            masked scrolling box unpainted (blank but still clickable). */}
        <div className="flex flex-col min-h-0 max-h-[70vh] lg:max-h-none [mask-image:linear-gradient(to_bottom,transparent,black_8%,black_92%,transparent)]">
          <section id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-${tab}`}
            className="flex flex-col flex-1 min-h-0 overflow-y-auto pr-2">
            {tab === 'lyrics' ? <LyricsPanel /> : <div className="py-6"><QueuePanel /></div>}
          </section>
        </div>
      </div>
    </div>
  );
};
